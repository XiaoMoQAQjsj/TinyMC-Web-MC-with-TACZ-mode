#!/usr/bin/env node
'use strict';
/**
 * TinyMC 局域网联机服务器（零依赖，只用 Node 自带模块）
 *
 * 一个进程干三件事：
 *   1. 静态托管 index.html / payload.bin（游戏页面）
 *   2. 本地房间的信令（房间号、SDP/ICE 转发；世界数据走 WebRTC 直连，不经过这里）
 *   3. 房间列表接口 /api/p2p/list（游戏里「多人游戏 → 局域网房间」用）
 *
 * 依赖：Node >= 18（WebSocket 服务端是这里手写的，不需要 npm install）
 *
 * 用法：
 *   node server.js
 *   node server.js --port 8780 --max 8
 *   环境变量：PORT / HOST / ROOM_MAX / ROOM_GRACE
 *
 * 然后在浏览器打开 http://<这台机器的局域网IP>:8780
 */

const http = require('node:http');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// ============================ 配置 ============================
function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  return i > -1 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}

const CONFIG = {
  port: Number(arg('port', process.env.PORT || 8780)),
  // 默认监听所有网卡（局域网里的其他设备才连得上）
  host: arg('host', process.env.HOST || '0.0.0.0'),
  // 每个房间最多几个人（含房主）。游戏里的上限也读服务端的这个值
  roomMax: Number(arg('max', process.env.ROOM_MAX || 8)),
  // 同时最多几个房间
  roomLimit: Number(arg('limit', process.env.ROOM_LIMIT || 64)),
  // 房主断开后房间保留多久（毫秒），方便房主刷新重连
  roomGrace: Number(arg('grace', process.env.ROOM_GRACE || 30000)),
  // 纯局域网不需要 STUN/TURN；要让外网也能连，再配 ICE_SERVERS
  iceServers: (() => {
    try {
      return process.env.ICE_SERVERS ? JSON.parse(process.env.ICE_SERVERS) : [];
    } catch (e) {
      return [];
    }
  })(),
  // 静态页面的目录（index.html、payload.bin 放在 server.js 同一个目录）
  root: __dirname
};
// ==============================================================

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 去掉 I O 0 1

function log(...a) {
  console.log(new Date().toLocaleTimeString('zh-CN', { hour12: false }), ...a);
}

function newCode(len = 6) {
  for (let t = 0; t < 60; t++) {
    let s = '';
    for (let i = 0; i < len; i++) s += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
    if (!rooms.has(s)) return s;
  }
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

const cleanCode = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);

// ============================ 房间表 ============================
// code -> { code, host, guests:Map(id->peer), createdAt, graceTimer, world }
const rooms = new Map();

function roomStats() {
  let guests = 0;
  for (const r of rooms.values()) guests += r.guests.size;
  return { rooms: rooms.size, guests };
}

function dropRoom(room, why) {
  if (!rooms.has(room.code)) return;
  clearTimeout(room.graceTimer);
  rooms.delete(room.code);
  log(`房间 ${room.code} 关闭（${why}）`);
}

function armGrace(room) {
  clearTimeout(room.graceTimer);
  room.graceTimer = setTimeout(() => {
    if (rooms.get(room.code) !== room) return;
    for (const g of room.guests.values()) sendJSON(g, { t: 'closed' });
    for (const g of room.guests.values()) closePeer(g);
    dropRoom(room, '房主离开超时');
  }, CONFIG.roomGrace);
  room.graceTimer.unref && room.graceTimer.unref();
}

// ============================ WebSocket（手写 RFC6455） ============================
// 只要能收发 JSON 文本帧：握手、分片、ping/pong、close，够用了

function wsAccept(key) {
  return crypto
    .createHash('sha1')
    .update(String(key) + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');
}

class Peer {
  constructor(socket) {
    this.socket = socket;
    this.buf = Buffer.alloc(0);
    this.frag = [];
    this.fragOp = 0;
    this.closed = false;
    this.alive = true;
    this.role = null; // 'host' | 'guest'
    this.room = null;
    this.id = null;
    this.name = '';
    this.onmessage = null;
    this.onclose = null;
  }

  sendText(str) {
    if (this.closed || this.socket.destroyed) return false;
    const payload = Buffer.from(str, 'utf8');
    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.from([0x81, len]);
    } else if (len < 65536) {
      header = Buffer.from([0x81, 126, 0, 0]);
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.from([0x81, 127, 0, 0, 0, 0, 0, 0, 0, 0]);
      header.writeUInt32BE(Math.floor(len / 4294967296), 2);
      header.writeUInt32BE(len % 4294967296, 6);
    }
    try {
      this.socket.write(Buffer.concat([header, payload]));
      return true;
    } catch (e) {
      return false;
    }
  }

  sendControl(opcode, data) {
    if (this.closed || this.socket.destroyed) return;
    const payload = data || Buffer.alloc(0);
    const header = Buffer.from([0x80 | opcode, payload.length]);
    try {
      this.socket.write(Buffer.concat([header, payload]));
    } catch (e) {}
  }

  ping() {
    this.alive = false;
    this.sendControl(0x9, Buffer.alloc(0));
  }

  terminate() {
    try {
      this.socket.destroy();
    } catch (e) {}
    this.fireClose();
  }

  close(code = 1000) {
    this.sendControl(0x8, Buffer.alloc(0));
    try {
      this.socket.end();
    } catch (e) {}
    setTimeout(() => this.terminate(), 200);
  }

  fireClose() {
    if (this.closed) return;
    this.closed = true;
    if (this.onclose) {
      try {
        this.onclose();
      } catch (e) {}
    }
  }

  feed(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    while (this.buf.length >= 2) {
      const b0 = this.buf[0],
        b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        const hi = this.buf.readUInt32BE(2),
          lo = this.buf.readUInt32BE(6);
        len = hi * 4294967296 + lo;
        off = 10;
      }
      if (len > 4 * 1024 * 1024) {
        this.terminate();
        return;
      }
      const need = off + (masked ? 4 : 0) + len;
      if (this.buf.length < need) return;
      let maskKey = null;
      if (masked) {
        maskKey = this.buf.subarray(off, off + 4);
        off += 4;
      }
      const payload = this.buf.subarray(off, off + len);
      this.buf = this.buf.subarray(need);
      let data = payload;
      if (masked) {
        data = Buffer.from(payload);
        for (let i = 0; i < data.length; i++) data[i] ^= maskKey[i & 3];
      }
      this.handleFrame(fin, opcode, data);
    }
  }

  handleFrame(fin, opcode, data) {
    if (opcode === 0x8) {
      this.close();
      return;
    }
    if (opcode === 0x9) {
      this.sendControl(0xa, data);
      this.alive = true;
      return;
    }
    if (opcode === 0xa) {
      this.alive = true;
      return;
    }
    if (opcode === 0x1 || opcode === 0x2 || opcode === 0x0) {
      if (opcode !== 0x0) {
        this.frag = [];
        this.fragOp = opcode;
      }
      this.frag.push(data);
      if (!fin) return;
      const text = Buffer.concat(this.frag).toString('utf8');
      this.frag = [];
      if (this.fragOp === 0x1 && this.onmessage) {
        try {
          this.onmessage(text);
        } catch (e) {}
      }
    }
  }
}

// ============================ 信令逻辑 ============================
function sendJSON(peer, obj) {
  if (!peer || peer.closed) return false;
  return peer.sendText(JSON.stringify(obj));
}

function onHost(peer, msg) {
  const code = cleanCode(msg.code) || newCode();
  let room = rooms.get(code);
  if (room && room.host && room.host !== peer) {
    sendJSON(peer, { t: 'error', reason: '这个邀请码已经被别的房间占用了，换一个再开' });
    return;
  }
  if (!room) {
    if (rooms.size >= CONFIG.roomLimit) {
      sendJSON(peer, { t: 'error', reason: '服务器上的房间已满，请稍后再试' });
      return;
    }
    room = {
      code,
      host: null,
      guests: new Map(),
      createdAt: Date.now(),
      graceTimer: null,
      world: String(msg.world || '').slice(0, 32)
    };
    rooms.set(code, room);
  }
  clearTimeout(room.graceTimer);
  room.host = peer;
  peer.role = 'host';
  peer.room = code;
  peer.name = String(msg.name || 'Host').slice(0, 16);
  sendJSON(peer, { t: 'hosted', ice: { iceServers: CONFIG.iceServers, relayOnly: false } });
  log(`房间 ${code} 开好（房主 ${peer.name}），共 ${rooms.size} 间`);
}

function onJoin(peer, msg) {
  const code = cleanCode(msg.code);
  const room = rooms.get(code);
  if (!room) {
    sendJSON(peer, { t: 'error', reason: '没有这个房间：邀请码不对，或者房主已经关掉了' });
    return;
  }
  if (!room.host || room.host.closed) {
    sendJSON(peer, { t: 'error', reason: '房主暂时不在线，等房主重新开房间再进' });
    return;
  }
  // 房间人数：房主 + 客人，上限 roomMax
  if (room.guests.size + 1 >= CONFIG.roomMax) {
    sendJSON(peer, { t: 'error', reason: `房间满了（最多 ${CONFIG.roomMax} 人）` });
    return;
  }
  const id = 'p' + crypto.randomBytes(5).toString('hex');
  peer.role = 'guest';
  peer.room = code;
  peer.id = id;
  peer.name = String(msg.name || 'Player').slice(0, 16);
  room.guests.set(id, peer);
  sendJSON(peer, { t: 'joined', host: room.host.name || 'Host', ice: { iceServers: CONFIG.iceServers, relayOnly: false } });
  sendJSON(room.host, { t: 'peer', id, name: peer.name });
  log(`房间 ${code} 来客人 ${peer.name}（${room.guests.size + 1}/${CONFIG.roomMax}）`);
}

function onSignal(peer, msg) {
  const room = rooms.get(peer.room);
  if (!room) return;
  if (peer.role === 'host') {
    const g = room.guests.get(String(msg.to));
    if (g) sendJSON(g, { t: 'signal', data: msg.data });
  } else if (peer.role === 'guest') {
    if (room.host) sendJSON(room.host, { t: 'signal', from: peer.id, data: msg.data });
  }
}

function onLeave(peer, msg) {
  const room = rooms.get(peer.room);
  if (!room) return;
  if (peer.role === 'host') {
    const id = String(msg.id);
    const g = room.guests.get(id);
    if (g) {
      room.guests.delete(id);
      sendJSON(g, { t: 'gone' });
      closePeer(g);
    }
  } else if (peer.role === 'guest') {
    room.guests.delete(peer.id);
    if (room.host) sendJSON(room.host, { t: 'gone', id: peer.id });
  }
}

function onDisconnect(peer) {
  const room = peer.room ? rooms.get(peer.room) : null;
  if (!room) return;
  if (peer.role === 'host' && room.host === peer) {
    room.host = null;
    if (!room.guests.size) dropRoom(room, '房里没人了');
    else {
      log(`房间 ${room.code} 房主断开，宽限 ${Math.round(CONFIG.roomGrace / 1000)} 秒`);
      armGrace(room);
    }
  } else if (peer.role === 'guest') {
    if (room.guests.get(peer.id) === peer) {
      room.guests.delete(peer.id);
      if (room.host) sendJSON(room.host, { t: 'gone', id: peer.id });
    }
  }
}

function closePeer(peer) {
  try {
    peer.close();
  } catch (e) {}
}

function handleMessage(peer, text) {
  let msg;
  try {
    msg = JSON.parse(text);
  } catch (e) {
    return;
  }
  if (!msg || typeof msg !== 'object') return;
  switch (msg.t) {
    case 'host':
      onHost(peer, msg);
      break;
    case 'join':
      onJoin(peer, msg);
      break;
    case 'signal':
      onSignal(peer, msg);
      break;
    case 'leave':
      onLeave(peer, msg);
      break;
    case 'ping':
      sendJSON(peer, { t: 'pong' });
      break;
    default:
      break;
  }
}

// ============================ HTTP ============================
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.bin': 'application/octet-stream',
  '.js': 'text/javascript; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.ico': 'image/x-icon'
};

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Rage,Range');
}

function json(res, code, obj) {
  cors(res);
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

// 只放行白名单文件，避免目录穿越
const STATIC = new Set(['/', '/index.html', '/payload.bin']);

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? '/index.html' : pathname;
  if (!STATIC.has(rel)) return json(res, 404, { error: 'not found' });
  const file = path.join(CONFIG.root, rel.replace(/^\//, ''));
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return json(res, 404, { error: '缺少文件 ' + rel });
    const ext = path.extname(file).toLowerCase();
    const etag = '"' + crypto.createHash('sha1').update(String(st.size) + '-' + st.mtimeMs).digest('hex').slice(0, 16) + '"';
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag });
      return res.end();
    }
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'public, max-age=0, must-revalidate',
      ETag: etag,
      'Accept-Ranges': 'bytes'
    };
    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(range).trim());
      if (m) {
        let start = m[1] === '' ? NaN : Number(m[1]);
        let end = m[2] === '' ? NaN : Number(m[2]);
        if (isNaN(start)) {
          // bytes=-N：最后 N 字节
          const n = Number(m[2]);
          start = Math.max(0, st.size - n);
          end = st.size - 1;
        } else if (isNaN(end) || end >= st.size) end = st.size - 1;
        if (start > end || start >= st.size) {
          res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
          return res.end();
        }
        headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
        headers['Content-Length'] = end - start + 1;
        res.writeHead(206, headers);
        if (req.method === 'HEAD') return res.end();
        return fs.createReadStream(file, { start, end }).pipe(res);
      }
    }
    headers['Content-Length'] = st.size;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  } catch (e) {
    res.writeHead(400);
    return res.end();
  }
  if (req.method === 'OPTIONS') {
    cors(res);
    res.writeHead(204);
    return res.end();
  }
  const p = url.pathname.replace(/\/+$/, '') || '/';

  if (p === '/api/p2p/has') {
    const code = cleanCode(url.searchParams.get('code'));
    const room = rooms.get(code);
    const alive = !!(room && room.host && !room.host.closed);
    return json(res, 200, {
      has: alive,
      players: alive ? room.guests.size + 1 : 0,
      max: CONFIG.roomMax
    });
  }

  if (p === '/api/p2p/list') {
    const list = [];
    for (const room of rooms.values()) {
      if (!room.host || room.host.closed) continue; // 房主不在的屋子不列（宽限期只给重连用）
      list.push({
        code: room.code,
        name: (room.host.name || '玩家') + ' 的世界',
        owner: room.host.name || '玩家',
        players: room.guests.size + 1,
        max: CONFIG.roomMax,
        gamemode: 'survival',
        started: room.createdAt,
        state: 'running'
      });
    }
    list.sort((a, b) => b.started - a.started);
    return json(res, 200, {
      rooms: list,
      capacity: { max: CONFIG.roomMax },
      updated: Date.now()
    });
  }

  if (p === '/api/health' || p === '/health') {
    return json(res, 200, {
      ok: true,
      ...roomStats(),
      maxPlayers: CONFIG.roomMax,
      uptime: Math.round(process.uptime()),
      memMB: Math.round(process.memoryUsage().rss / 1048576)
    });
  }

  if (p === '/api/gate') {
    // 本地模式：没有任何解锁要求，老客户端来问也不会被拦住
    return json(res, 200, { follow: false, triple: false, requireAccount: false, videos: [], aiVideos: [], jump: {} });
  }

  if (p === '/api/public' || p === '/api/capacity') {
    const list = [];
    for (const room of rooms.values()) {
      if (!room.host || room.host.closed) continue;
      list.push({ code: room.code, name: (room.host.name || '玩家') + ' 的世界', owner: room.host.name || '玩家', players: room.guests.size + 1, max: CONFIG.roomMax, gamemode: 'survival', started: room.createdAt });
    }
    if (p === '/api/public') return json(res, 200, { rooms: list, capacity: { max: CONFIG.roomMax } });
    return json(res, 200, { max: CONFIG.roomMax, sizes: { [CONFIG.roomMax]: CONFIG.roomMax } });
  }

  if (p === '/api/index') {
    return json(res, 200, { name: 'TinyMC 局域网服务器', endpoints: ['ws /p2p', 'GET /api/p2p/list', 'GET /api/p2p/has?code=', 'GET /api/health', 'GET /index.html', 'GET /payload.bin'] });
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    return serveStatic(req, res, p);
  }

  return json(res, 404, { error: 'not found' });
});

// ============================ 升级到 WebSocket ============================
server.on('upgrade', (req, socket, head) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch (e) {
    socket.destroy();
    return;
  }
  if (url.pathname.replace(/\/+$/, '') !== '/p2p') {
    socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
    socket.destroy();
    return;
  }
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
    socket.destroy();
    return;
  }
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      'Sec-WebSocket-Accept: ' +
      wsAccept(key) +
      '\r\n\r\n'
  );
  socket.setNoDelay(true);
  socket.setTimeout(0);

  const peer = new Peer(socket);
  peers.add(peer);
  peer.onmessage = text => handleMessage(peer, text);
  peer.onclose = () => {
    peers.delete(peer);
    onDisconnect(peer);
  };
  socket.on('data', chunk => peer.feed(chunk));
  socket.on('error', () => {
    peer.fireClose();
  });
  socket.on('close', () => {
    peer.fireClose();
  });
  if (head && head.length) peer.feed(head);
});

const peers = new Set();

// 心跳：15 秒 ping 一次，45 秒没回 pong 就断（手机切后台常见）
const heartbeat = setInterval(() => {
  for (const p of peers) {
    if (p.closed) continue;
    if (!p.alive) {
      p.terminate();
      continue;
    }
    p.ping();
  }
}, 15000);
heartbeat.unref();

// 清理：房主早就没了、房里也没人的空壳房间
const cleaner = setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (!room.host && !room.guests.size && now - room.createdAt > CONFIG.roomGrace) dropRoom(room, '空房间清理');
  }
}, 30000);
cleaner.unref();

// ============================ 启动 ============================
server.listen(CONFIG.port, CONFIG.host, () => {
  const addrs = [];
  if (CONFIG.host === '0.0.0.0') {
    for (const list of Object.values(os.networkInterfaces())) for (const it of list || []) if (it.family === 'IPv4' && !it.internal) addrs.push(it.address);
  }
  console.log('');
  console.log('  TinyMC 局域网服务器已启动');
  console.log('  ------------------------------------------');
  if (addrs.length) {
    for (const a of addrs) console.log('  打开： http://' + a + ':' + CONFIG.port);
  } else {
    console.log('  打开： http://' + CONFIG.host + ':' + CONFIG.port);
  }
  console.log('  每间最多 ' + CONFIG.roomMax + ' 人；同时最多 ' + CONFIG.roomLimit + ' 间');
  console.log('  房主断开后房间保留 ' + Math.round(CONFIG.roomGrace / 1000) + ' 秒');
  console.log('  ------------------------------------------');
  const missing = ['index.html', 'payload.bin'].filter(f => !fs.existsSync(path.join(CONFIG.root, f)));
  if (missing.length) console.log('  ⚠ 缺少文件：' + missing.join('、') + '（页面打不开）');
  console.log('');
});

function shutdown(sig) {
  log(sig + '：正在关闭…');
  for (const p of peers) {
    sendJSON(p, { t: 'closed' });
    closePeer(p);
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('uncaughtException', e => log('未捕获异常：', (e && e.stack) || e));
