'use strict';

// ---------------------------------------------------------------------------
// Local rooms (multiplayer/ROOMS_TODO.md 房间政策「本地房间」): the host plays its own single-player world and up to
// 3 friends join it over WebRTC (the room service only does the matchmaking: multiplayer/rooms/p2p.js; with a TURN
// relay configured every connection goes through it, so nobody sees another player's address).
// A guest runs the normal game on a world of the same seed - generation is deterministic - and only what is shared
// travels: the chunks the host's world changed (asked for when the guest needs them), every block change both ways,
// chests / furnaces / other block entities (both ways, the newest wins), the host's mobs, dropped items and orbs
// (snapshots, drawn as mirrors), the players (where they are, what they hold, skins and capes), time, weather, chat,
// markers. A guest keeps its own inventory, crafting, health and hunger; what it hits goes to the host's mob, what
// hits it (the host's mobs pick their target among all players) comes back as damage. Its items dropped land in the
// host's world for anyone to pick up. Guests stay in the overworld; the host doesn't leave it while guests are in.
// The host's world is saved as always; a guest's inventory and place are kept in it for the next visit.
// ---------------------------------------------------------------------------
const P2P_MAX = Math.max(2, (typeof NET_CONFIG !== 'undefined' && NET_CONFIG.maxPlayers) || 8);
// 维度名归一化（不认识的当主世界）
const p2pDim = v => v === 'nether' || v === 'end' ? v : 'overworld';
// 存档 id -> 维度：主世界就是 worldMeta.id，另外两个是 id + '~nether' / '~end'（dims.js dimStoreId）
const p2pDimOfStore = id => typeof id === 'string' ? /~nether$/.test(id) ? 'nether' : /~end$/.test(id) ? 'end' : 'overworld' : 'overworld';
const P2P_NO_KEYS = new Set();
// 联机信令单独一个地址：NET_CONFIG.p2p（自建服务器），没配就用房间服务的地址
const p2pBase = () => {
  const q = new URLSearchParams(location.search).get('rooms');
  const own = q || (window.NET_CONFIG && (NET_CONFIG.p2p || NET_CONFIG.roomsP2P)) || '';
  if (own) return String(own).replace(/\/+$/, '');
  // 在 localhost 上测试时 RoomService.base() 返回空：照样回退到本机
  const b = RoomService.base();
  return b || (location.protocol === 'https:' ? 'https://' : 'http://') + location.hostname;
};
const p2pUrl = () => p2pBase().replace(/^http/, 'ws') + '/p2p';
const p2pBlocks = {
  applying: 0
};
// 跨维度联机（config.js 里的 experimentalCrossDim，默认开；只有显式设为 false 才关闭）。
// 房主是世界权威：客人在任意维度都能独立点门、进出下界/末地，区块按原版由房主发送。
const p2pCrossDim = () => {
  try {
    const G = typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : null;
    if (!G) return true;
    const C = G.GAME_CONFIG || (G.window && G.window.GAME_CONFIG) || null;
    return !(C && C.experimentalCrossDim === false);
  } catch (e) {
    return true;
  }
};
const p2pNoCross = g => g.ui && g.ui.message && g.ui.message('暂时不能去：这个房间没开实验性跨维度联机（config.js 里 experimentalCrossDim）', '#FFAA55');
// 一格在"自己这一块"里的编号（x,z 0..15，y -64..320 塞得进 20 位）
const p2pChunkOfKey = k => {
  if (typeof k === 'number' && isFinite(k)) return [Math.floor(k / 65536) - 32768, k % 65536 - 32768];
  if (typeof k === 'string' && k.indexOf(',') > 0) {
    const p = k.split(',');
    if (isFinite(+p[0]) && isFinite(+p[1])) return [+p[0], +p[1]];
  }
  return null;
};
const pcellKey = (x, y, z) => (x & 15) | ((z & 15) << 4) | ((y + 64) << 8);
// 把一片格子合并成长方体：[x0,y0,z0,sx,sy,sz,id,meta]
// 一整块地被挖空/填满，最后只剩一条记录——存档和网络都小得多
function packCells(cells) {
  const out = [],
    groups = new Map();
  for (const c of cells) {
    if (!Array.isArray(c) || c.length < 5) continue;
    const g = (c[3] | 0) * 16 + ((c[4] | 0) & 15);
    let arr = groups.get(g);
    if (!arr) groups.set(g, arr = []);
    arr.push([c[0] | 0, c[1] | 0, c[2] | 0, c[3] | 0, (c[4] | 0) & 15]);
  }
  for (const arr of groups.values()) {
    const set = new Set();
    for (const c of arr) set.add(pcellKey(c[0], c[1], c[2]));
    arr.sort((a, b) => a[1] - b[1] || a[2] - b[2] || a[0] - b[0]);
    for (const c of arr) {
      const x = c[0],
        y = c[1],
        z = c[2];
      if (!set.has(pcellKey(x, y, z))) continue;
      const ox = x & 15, oz = z & 15; // 块内偏移（0..15）
      let sx = 1;
      while (ox + sx < 16 && set.has(pcellKey(x + sx, y, z))) sx++;
      let sz = 1;
      zz: while (oz + sz < 16) {
        for (let i = 0; i < sx; i++) if (!set.has(pcellKey(x + i, y, z + sz))) break zz;
        sz++;
      }
      let sy = 1;
      yy: while (sy < 384 && y + sy <= 320) {
        for (let j = 0; j < sz; j++) for (let i = 0; i < sx; i++) if (!set.has(pcellKey(x + i, y + sy, z + j))) break yy;
        sy++;
      }
      for (let k = 0; k < sy; k++) for (let j = 0; j < sz; j++) for (let i = 0; i < sx; i++) set.delete(pcellKey(x + i, y + k, z + j));
      out.push([x, y, z, sx, sy, sz, c[3], c[4]]);
    }
  }
  return out;
}
// 一条记录可能是单格（5 个）也可能是长方体（8 个）：都按格子走一遍
function eachCell(rec, fn) {
  if (!Array.isArray(rec)) return;
  if (rec.length >= 8) {
    const x0 = rec[0] | 0, y0 = rec[1] | 0, z0 = rec[2] | 0,
      sx = Math.min(16, Math.max(1, rec[3] | 0)),
      sy = Math.min(384, Math.max(1, rec[4] | 0)),
      sz = Math.min(16, Math.max(1, rec[5] | 0)),
      id = rec[6] | 0, mt = rec[7] & 15;
    for (let k = 0; k < sy; k++) for (let j = 0; j < sz; j++) for (let i = 0; i < sx; i++) fn(x0 + i, y0 + k, z0 + j, id, mt);
  } else if (rec.length >= 5) fn(rec[0] | 0, rec[1] | 0, rec[2] | 0, rec[3] | 0, rec[4] & 15);
}
// the record of a chunk <-> bytes (the save format: RLE blocks and metas, waterlogged cells)
function p2pPackChunk(rec) {
  const b = new Uint8Array(rec.b.buffer, rec.b.byteOffset, rec.b.byteLength),
    m = new Uint8Array(rec.m.buffer, rec.m.byteOffset, rec.m.byteLength);
  const w = rec.w ? new Uint8Array(rec.w.buffer, rec.w.byteOffset, rec.w.byteLength) : new Uint8Array(0);
  const out = new Uint8Array(12 + b.length + m.length + w.length),
    dv = new DataView(out.buffer);
  dv.setUint32(0, rec.b.length);
  dv.setUint32(4, rec.m.length);
  dv.setUint32(8, rec.w ? rec.w.length : 0);
  out.set(b, 12);
  out.set(m, 12 + b.length);
  out.set(w, 12 + b.length + m.length);
  return out;
}
function p2pUnpackChunk(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength),
    nb = dv.getUint32(0),
    nm = dv.getUint32(4),
    nw = dv.getUint32(8);
  const copy = (o, n, T, sz) => {
    const a = new T(n);
    new Uint8Array(a.buffer).set(u8.subarray(o, o + n * sz));
    return a;
  };
  const rec = {
    b: copy(12, nb, Uint16Array, 2),
    m: copy(12 + nb * 2, nm, Uint16Array, 2)
  };
  if (nw) rec.w = copy(12 + nb * 2 + nm * 2, nw, Uint32Array, 4);
  return rec;
}
// binary frames: [u8 kind][u32 request id][payload] (kind 1: a chunk record)
function p2pFrame(kind, id, payload) {
  const out = new Uint8Array(5 + payload.length);
  out[0] = kind;
  new DataView(out.buffer).setUint32(1, id);
  out.set(payload, 5);
  return out;
}
// what a block entity is worth comparing (JSON without the parts that are only the client's)
const beJson = be => {
  try {
    return JSON.stringify(be, (k, v) => k === 'open' || k === 'lid' || k === 'viewers' ? undefined : v);
  } catch (e) {
    return '';
  }
};
const beKey = k => typeof k === 'string' && /^-?\d+,-?\d+,-?\d+$/.test(k);
// an item id from the other side, if this game has it: a phone still on an older (cached) or newer version sends ids
// missing here, and a held item or dropped item drawn with one threw every frame
const p2pItem = id => id != null && ITEMS[id] ? id : null;
// what a held or worn stack looks like beyond its id (enchantment glint, armour trim), and the stack drawn from both
const p2pLooks = s => {
  const g = !!s && typeof stackGlint === 'function' && stackGlint(s);
  return s && (g || s.trim) ? {
    g: g ? 1 : 0,
    trim: s.trim || null
  } : null;
};
const p2pArmx = list => {
  const x = list.map(p2pLooks);
  return x.some(v => v) ? x : undefined;
}; // (left out when plain)
const p2pStack = (id, x) => {
  if (p2pItem(id) == null) return null;
  const s = {
      id,
      count: 1,
      dmg: 0
    },
    t = x && x.trim,
    w = v => typeof v === 'string' && /^[a-z_]{1,32}$/.test(v);
  if (x && x.g) s.g = true;
  if (t && w(t.pattern) && w(t.material)) s.trim = {
    pattern: t.pattern,
    material: t.material
  };
  return s;
};
// a message's size on the wire: bytes as they are, a string as UTF-8 (at most 3 bytes a character: encoded only when
// that could matter)
const p2pBytes = d => typeof d !== 'string' ? d.length : d.length * 3 <= 65536 ? d.length * 3 : new TextEncoder().encode(d).length;
// a look from the other side as skins.js takes a room's (NetClient 'look'): a skin id that isn't one, or a cape this
// version doesn't have, is left out - an older (cached) or newer game sends what this one can't draw, and a player whose
// drawing throws is skipped: not seen at all (hats, pets and prefixes are looked up safely, cosmetics.js hasKey)
const p2pWord = v => typeof v === 'string' && /^[a-z]{3,16}$/.test(v) ? v : null;
const p2pLook = l => {
  const r = l && typeof l === 'object' ? {
    skin: typeof l.skin === 'string' && /^(p:[a-z_]{3,20}|m:[A-Za-z0-9_]{3,16}|u:[a-f0-9]{6,20})$/.test(l.skin) ? l.skin : null,
    slim: !!l.slim,
    cape: p2pWord(l.cape) && typeof Capes !== 'undefined' && Capes.info(l.cape) ? l.cape : null,
    hat: p2pWord(l.hat),
    pet: p2pWord(l.pet),
    pre: p2pWord(l.pre)
  } : null;
  // 对方自己导入的皮肤：把图片收下来（之后照常加载）
  if (r && r.skin && r.skin.startsWith('u:') && typeof l.png === 'string' && typeof Skins !== 'undefined' && Skins.ingest) {
    try {
      Skins.ingest(r.skin, l.png, r.slim);
    } catch (e) {}
  }
  return r;
};
// a list (block changes) in as many messages as the connection takes, each one standing alone: a /fill of some 13,000
// blocks is more than 256 KB, and the whole change was lost for the guests (measured with a 4 KB limit: 3,584 blocks,
// 60,946 bytes, 'message too large')
function p2pSendList(link, t, list, dim) {
  // （dim：这条消息里的东西属于哪个维度；没有就是房主当前维度，见 relay / onBlock）
  const j = JSON.stringify(dim ? {
    t,
    list,
    dim
  } : {
    t,
    list
  });
  if (list.length < 2 || p2pBytes(j) <= link.maxSize() - 256) return link.send(j);
  const h = list.length >> 1;
  p2pSendList(link, t, list.slice(0, h), dim);
  return p2pSendList(link, t, list.slice(h), dim);
}
// a chunk reply larger than one message goes in pieces (frame kind 2: [2][u32 request id][u8 last][bytes]); an older
// guest ignores them and reads the chunk as it did when the send threw (its request times out)
function p2pFrames(id, payload, max) {
  if (payload.length + 5 <= max) return [p2pFrame(1, id, payload)];
  const out = [],
    n = max - 6;
  for (let o = 0; o < payload.length; o += n) {
    const part = payload.subarray(o, o + n),
      f = new Uint8Array(6 + part.length);
    f[0] = 2;
    new DataView(f.buffer).setUint32(1, id);
    f[5] = o + n >= payload.length ? 1 : 0;
    f.set(part, 6);
    out.push(f);
  }
  return out;
}

// ---- the matchmaking socket and one peer connection ----
class P2PLink {
  constructor(ice, onMsg, onState) {
    this.ice = ice;
    this.onMsg = onMsg;
    this.onState = onState;
    this.pending = [];
  }
  make(sendSignal) {
    const pc = this.pc = new RTCPeerConnection({
      iceServers: this.ice.iceServers || [],
      iceTransportPolicy: this.ice.relayOnly ? 'relay' : 'all'
    });
    pc.onicecandidate = e => {
      if (e.candidate) sendSignal({
        cand: e.candidate.toJSON()
      });
    };
    pc.onconnectionstatechange = () => this.onState(pc.connectionState);
    return pc;
  }
  wire(dc) {
    this.dc = dc;
    dc.binaryType = 'arraybuffer';
    dc.onopen = () => this.onState('open');
    dc.onclose = () => this.onState('closed');
    dc.onmessage = e => {
      try {
        this.onMsg(typeof e.data === 'string' ? JSON.parse(e.data) : new Uint8Array(e.data));
      } catch (err) {
        console.warn('p2p message', err);
      }
    };
  }
  async signal(d, sendSignal) {
    const pc = this.pc;
    if (d.sdp) {
      await pc.setRemoteDescription(d.sdp);
      for (const c of this.pending) await pc.addIceCandidate(c).catch(() => {});
      this.pending = [];
      if (d.sdp.type === 'offer') {
        await pc.setLocalDescription(await pc.createAnswer());
        sendSignal({
          sdp: pc.localDescription.toJSON()
        });
      }
    } else if (d.cand) {
      if (pc.remoteDescription) await pc.addIceCandidate(d.cand).catch(() => {});else this.pending.push(d.cand);
    }
  }
  // the largest message the connection takes (256 KB between two Chromes; 64 KB assumed where the browser doesn't say).
  // A larger one threw out of dc.send ("larger than max-message-size", measured 11-03): out of welcome() the guest never
  // got in (a world whose chests and signs hold Chinese text: 150,000 characters are up to 450 KB), out of tick() no
  // guest after it got another snapshot
  maxSize() {
    const s = this.pc && this.pc.sctp;
    return Math.min(s && s.maxMessageSize > 0 ? s.maxMessageSize : 65536, 262144);
  }
  backlog() {
    return this.dc ? this.dc.bufferedAmount : 0;
  }
  // o: an object (sent as JSON), its JSON already made, or bytes
  send(o) {
    const dc = this.dc;
    if (!dc || dc.readyState !== 'open') return false;
    if (dc.bufferedAmount > 8 << 20) return false;
    const data = o instanceof Uint8Array || typeof o === 'string' ? o : JSON.stringify(o);
    if (p2pBytes(data) > this.maxSize()) {
      console.warn('p2p: message too large', o && o.t, p2pBytes(data));
      return false;
    }
    try {
      dc.send(data);
      return true;
    } catch (e) {
      console.warn('p2p send', e);
      return false;
    }
  }
  close() {
    try {
      this.dc && this.dc.close();
    } catch (e) {}
    try {
      this.pc && this.pc.close();
    } catch (e) {}
  }
}

// ---- a guest's stand-in on the host: drawn like another player, hit by the host's mobs (the damage goes to the guest) ----
class GuestAvatar extends NetPlayer {
  constructor(game, peer, x, y, z) {
    super(game, x, y, z, peer.name);
    this.peer = peer;
    this.remote = true;
    this.alwaysTick = true;
    this.persistent = false;
    this.creative = false;
    this.spectator = false;
    this.netPos = [x, y, z];
    this.lerpN = 0;
    this.tick = netEntityTick;
    // (netEntityTick turns toward netYaw: without one until the guest's first state - it is still loading - the yaw
    // became NaN for good, and the body with it once the guest walked: the host saw only its name tag)
    this.netYaw = this.netHead = this.yaw;
    // (what mob code reads of "the player")
    const self = this;
    this.inv = {
      get held() {
        return self.heldId != null ? {
          id: self.heldId,
          count: 1,
          dmg: 0
        } : null;
      },
      get slots() {
        return [...new Array(36).fill(null), ...(self.armorItems || [null, null, null, null])];
      },
      armorPoints: () => 0,
      armorToughness: () => 0
    };
  }
  eye() {
    return this.sneaking ? 1.27 : 1.62;
  }
  hurt(a, src) {
    if (this.creative || this.spectator || this.deadGuest) return false;
    const s = src || {},
      from = s.attacker || s.entity || s.source;
    this.peer.link.send({
      t: 'hurt',
      dmg: a,
      kind: s.type || 'mob',
      from: from && from.pos ? from.pos.map(v => +v.toFixed(2)) : null,
      name: from && (from.name || from.type)
    });
    this.hurtTime = 10;
    return true;
  }
  isSavedEntity() {
    return false;
  }
}
(() => {
  // (avatars are never saved with the world, nor counted as mobs)
  const ise = Game.prototype.isSavedEntity;
  Game.prototype.isSavedEntity = function (e) {
    return e instanceof GuestAvatar || e.p2pMirror ? false : ise.call(this, e);
  };
})();

// ================================== the host ==================================
class LocalHost {
  constructor(g, code) {
    this.g = g;
    this.code = code;
    this.peers = new Map();
    this.nextEnt = 1;
    this.blocks = [];
    this.beSent = new Map();
    this.state = 'connecting';
    this.chunkLists = new Map();
    // 客人改了房主现在不在的那个维度的方块：等那个维度的区块加载了再写进去（随存档保存）
    this.pendingBlocks = [];
    // 每个维度改过的格子：Map(块 -> Map(格 -> [x,y,z,id,meta]))，写的时候是 O(1)
    this.editMap = {};
    this.editDirty = {};
    this.packCache = null;
  }
  // 某一块的改动（用到哪块才展开哪块；存档里的老格式/新格式都认）
  editChunk(dim, k) {
    if (!this.editMap) this.editMap = {};
    let m = this.editMap[dim];
    if (!m) m = this.editMap[dim] = new Map();
    const key = String(k);
    let mm = m.get(key);
    if (mm) return mm;
    const M = this.g.worldMeta,
      D = (M && M.dims && M.dims[dim]) || {},
      E = D.edits || {};
    mm = new Map();
    for (const rec of E[key] || []) eachCell(rec, (x, y, z, id, mt) => mm.set(pcellKey(x, y, z), [x, y, z, id, mt]));
    m.set(key, mm);
    return mm;
  }
  // 把改过的块压成"长方体"写回存档（一块地挖空/填满只剩一条）
  flushEdits() {
    if (!this.editMap) return;
    const M = this.g.worldMeta;
    if (!M) return;
    const dims = M.dims || (M.dims = {});
    for (const dim in this.editMap) {
      const ds = this.editDirty && this.editDirty[dim];
      if (!ds || !ds.size) continue;
      const D = dims[dim] || (dims[dim] = {
          blockEntities: {},
          mobs: []
        }),
        E = D.edits || (D.edits = {});
      for (const k of ds) {
        const mm = this.editMap[dim].get(k);
        E[k] = mm ? packCells([...mm.values()]) : [];
      }
      ds.clear();
    }
    this.packCache = null;
  }
  // 某一块的改动（压好的），回给客人时用；同一块没改过就复用上次压的
  packedEdits(dim, k) {
    const key = dim + '~' + k,
      cache = this.packCache || (this.packCache = new Map());
    if (cache.has(key)) return cache.get(key);
    const mm = this.editChunk(dim, k);
    const boxes = mm ? packCells([...mm.values()]) : [];
    cache.set(key, boxes);
    return boxes;
  }
  open() {
    return new Promise((res, rej) => {
      const ws = this.ws = new WebSocket(p2pUrl());
      ws.onopen = () => ws.send(JSON.stringify({
        t: 'host',
        code: this.code,
        token: Account.token || undefined,
        name: Account.loggedIn && Account.name || this.g.settings.netName || 'Host'
      }));
      ws.onmessage = e => {
        let m;
        try {
          m = JSON.parse(e.data);
        } catch (err) {
          return;
        }
        if (m.t === 'hosted') {
          this.ice = m.ice;
          this.sponsor = m.sponsorText ? {
            text: m.sponsorText,
            seconds: m.sponsorSeconds
          } : null;
          this.state = 'open';
          res();
        } else if (m.t === 'error') {
          this.state = 'closed';
          rej(new Error(m.reason));
        } else if (m.t === 'peer') this.addPeer(m.id, m.name);else if (m.t === 'signal') {
          const p = this.peers.get(m.from);
          if (p) p.link.signal(m.data, d => this.sig(p.id, d)).catch(err => console.warn('p2p signal', err));
        } else if (m.t === 'gone') this.dropPeer(m.id, '离开了');
      };
      ws.onclose = () => {
        if (this.state === 'connecting') rej(new Error('游戏正在更新中…请稍后'));
        if (this.state === 'open') {
          this.state = 'closed';
          this.g.ui.message('游戏正在更新中…请稍后：已经在房间里的朋友不受影响，新的人暂时进不来', '#FFAA00');
        }
      };
    });
  }
  sig(id, data) {
    if (this.ws.readyState === 1) this.ws.send(JSON.stringify({
      t: 'signal',
      to: id,
      data
    }));
  }
  async addPeer(id, name) {
    const p = {
      id,
      name,
      avatar: null,
      state: null,
      look: null,
      joined: false,
      // 这个客人现在在哪个维度（原版每个玩家各有一个维度；同维度才互相看得见）
      dim: 'overworld'
    };
    p.link = new P2PLink(this.ice, m => this.onMsg(p, m), st => {
      if (st === 'open') this.welcome(p).catch(err => {
        console.warn('p2p welcome', err);
        this.dropPeer(p.id, '没能进入');
      });
      if ((st === 'failed' || st === 'closed' || st === 'disconnected') && this.peers.get(id) === p) this.dropPeer(id, st === 'failed' ? '没连上（网络不通）' : '离开了');
    });
    const pc = p.link.make(d => this.sig(id, d));
    p.link.wire(pc.createDataChannel('game', {
      ordered: true
    }));
    this.peers.set(id, p);
    await pc.setLocalDescription(await pc.createOffer());
    this.sig(id, {
      sdp: pc.localDescription.toJSON()
    });
    // (no answer within 30 s: let go)
    setTimeout(() => {
      if (this.peers.get(id) === p && !p.joined) this.dropPeer(id, '没连上（网络不通）');
    }, 30000);
  }
  // 连接已经断了的时候 send 会抛：一律吞掉（这条消息本来也送不到）
  safeSend(p, m) {
    try {
      return p.link.send(m);
    } catch (e) {
      return false;
    }
  }
  removeAvatar(p) {
    const g = this.g,
      a = p.avatar;
    if (!a) return;
    a.dead = true;
    const lists = [g.entities];
    if (g.dimData) for (const k of Object.keys(g.dimData)) {
      const x = g.dimData[k];
      if (x && x.entities && x.entities !== g.entities) lists.push(x.entities);
    }
    for (const arr of lists) {
      const i = arr.indexOf(a);
      if (i >= 0) arr.splice(i, 1);
    }
    p.avatar = null;
  }
  dropPeer(id, why) {
    const p = this.peers.get(id);
    if (!p) return;
    this.peers.delete(id);
    p.link.close();
    this.removeAvatar(p);
    if (p.joined) {
      this.g.ui.message(`${p.name} ${why}`, '#FFFF55');
      this.toAll({
        t: 'chat',
        sys: true,
        text: `${p.name} ${why}`
      });
    }
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify({
      t: 'leave',
      id
    }));
  }
  toAll(o, except) {
    for (const p of this.peers.values()) if (p.joined && p !== except) p.link.send(o);
  }
  // 那个维度里房主改过的区块（正在玩的维度在内存里，其它维度用存档索引 - 房主没去过就用 DB）
  async keysOf(dim) {
    const g = this.g,
      out = new Set();
    const d = dim === g.dim ? {
      world: g.world,
      dirtySaved: g.dirtySaved
    } : g.dimData && g.dimData[dim];
    const w = d && d.world;
    if (w) {
      for (const k of w.savedIndex || []) out.add(k);
      for (const ch of w.chunks.values()) if (ch.modified) out.add(ckey(ch.cx, ch.cz));
      for (const k of d.dirtySaved || []) out.add(k);
      // 改过格子的区块（客人按需来要这一块的改动）
      try {
        this.flushEdits();
      } catch (e) {}
      const E = (g.worldMeta.dims[dim] || {}).edits || {};
      for (const k in E) out.add(+k);
      return out;
    }
    try {
      for (const k of await DB.chunkKeys(g.dimStoreId(dim))) out.add(k);
    } catch (e) {}
    return out;
  }
  // 那个维度的方块实体（箱子、熔炉里的东西）
  dimBes(dim) {
    const g = this.g,
      map = dim === g.dim ? g.blockEntities : g.dimData && g.dimData[dim] && g.dimData[dim].blockEntities;
    if (!map) return [];
    const out = [];
    for (const [k, be] of map) if (beKey(k)) {
      const j = beJson(be);
      if (j) out.push([k, JSON.parse(j)]);
    }
    return out;
  }
  // 一个客人换了维度：房主这边他的替身出现或消失（原版：同维度才看得见）
  // 客人的替身跟着他在的维度走：他那一维里必须有这个实体（怪要追他、要能打到他），
  // 只是房主看不见 —— 以前是直接删掉，于是房主不在的那一维就没有"玩家"，怪也不刷
  placeAvatar(p) {
    const g = this.g,
      a = p.avatar;
    if (!a) return;
    const dim = p2pDim(p.dim),
      d = dim === g.dim ? {
        world: g.world,
        entities: g.entities
      } : g.dimData && g.dimData[dim];
    // 从所有维度的表里清掉，再只放进他该在的那一份（幂等，找不到也不会留下两处）
    const lists = [g.entities];
    if (g.dimData) for (const k of Object.keys(g.dimData)) {
      const x = g.dimData[k];
      if (x && x.entities && x.entities !== g.entities) lists.push(x.entities);
    }
    for (const arr of lists) {
      const i = arr.indexOf(a);
      if (i >= 0) arr.splice(i, 1);
    }
    if (!d || !d.entities) {
      // 他那一维还没建出来：先哪儿都不放，等建好了再放回去
      a.p2pDim = null;
      return;
    }
    a.p2pDim = dim;
    a.world = d.world || g.world;
    a.dead = false;
    d.entities.push(a);
  }
  // 客人要的区块房主这一维还没生成：排进队列，每 tick 生成两块
  // （一次要一整片（加载半径 8 = 289 块），当场全生成房主会卡几十秒，客人那边 20 秒超时就全空了）
  genChunk(dim, cx, cz) {
    return new Promise(res => {
      (this.genQ || (this.genQ = [])).push({
        dim,
        cx,
        cz,
        res
      });
    });
  }
  tickGen() {
    const Q = this.genQ;
    if (!Q || !Q.length) return;
    const g = this.g;
    let n = 0;
    while (Q.length && n < 2) {
      const q = Q.shift(),
        k = ckey(q.cx, q.cz),
        d = q.dim === g.dim ? {
          world: g.world
        } : g.dimData && g.dimData[q.dim],
        w = d && d.world;
      // 房主已经有的：当场给，不占生成额度
      if (w && w.chunks.has(k)) {
        q.res(w.chunks.get(k) || null);
        continue;
      }
      n++;
      let made = null;
      try {
        if (q.dim === g.dim) {
          g.loadChunk(q.cx, q.cz);
          made = g.world.chunks.get(k) || null;
        } else made = this.withDim(q.dim, ww => {
          g.loadChunk(q.cx, q.cz);
          return ww.chunks.get(k) || null;
        });
      } catch (e) {
        made = null;
      }
      q.res(made);
    }
  }
  // 客人要去的维度房主还没去过：现建出来（存档索引要读完，不然会把他的存档当地形重新生成）
  ensureDim(dim) {
    const g = this.g;
    if (g.dimData && g.dimData[dim]) return Promise.resolve(g.dimData[dim]);
    if (dim === g.dim) return Promise.resolve({
      dim,
      world: g.world,
      entities: g.entities,
      blockEntities: g.blockEntities,
      pendingMobs: g.pendingMobs,
      dirtySaved: g.dirtySaved
    });
    // 两个人同时要进同一维：只建一次，都等同一个 promise（不然会各建一份 world，后一份把前一份盖掉）
    const pend = this.dimPending || (this.dimPending = new Map());
    if (pend.has(dim)) return pend.get(dim);
    const M = g.worldMeta;
    if (M) {
      M.dims = M.dims || {};
      if (!M.dims[dim]) M.dims[dim] = {
        blockEntities: {},
        mobs: []
      };
      M.portals = M.portals || {
        overworld: [],
        nether: []
      };
      if (dim === 'end') {
        M.end = M.end || {
          dragonKilled: false,
          dragonSpawned: false,
          credits: false
        };
        if (!M.end.dragonSpawned && !M.end.dragonKilled) M.end.podium2 = true;
      }
    }
    const p = typeof g.loadDimData === 'function' ? Promise.resolve(g.loadDimData(dim)) : Promise.resolve(null);
    const done = p.then(d => {
      pend.delete(dim);
      return d;
    }, e => {
      pend.delete(dim);
      throw e;
    });
    pend.set(dim, done);
    return done;
  }
  setPeerDim(p, dim) {
    p.dim = p2pDim(dim);
    if (p.avatar) this.placeAvatar(p);
  }
  chunkGenerator() {
    if (!this.chunkGenSvc) {
      try {
        this.chunkGenSvc = new HostChunkGen(this);
      } catch (e) {
        console.warn('[tinymc-lan] chunk gen init', e);
        this.chunkGenSvc = null;
      }
    }
    return this.chunkGenSvc;
  }
  // 记录一格改动到房主的权威改动表（无论房主此刻在哪一维；离线维度也随存档保存）
  recordEdit(dim, x, y, z, id, meta) {
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z)) return;
    if (y < -64 || y > 320) return;
    const k = String(ckey(x >> 4, z >> 4));
    try {
      const mm = this.editChunk(dim, k);
      mm.set(pcellKey(x, y, z), [x, y, z, id | 0, (meta | 0) & 15]);
      const ds = this.editDirty || (this.editDirty = {});
      (ds[dim] || (ds[dim] = new Set())).add(k);
      if (this.packCache) this.packCache.delete(dim + '~' + k);
    } catch (e) {}
  }
  // 把房主记录的改动叠到任意一份区块对象上（不触发 World.setBlock，不会反过来再广播）
  applyEditsToChunk(dim, ch) {
    if (!ch) return ch;
    let mm;
    try {
      mm = this.editChunk(dim, String(ckey(ch.cx, ch.cz)));
    } catch (e) {
      mm = null;
    }
    if (!mm || !mm.size) return ch;
    const w = null;
    for (const a of mm.values()) {
      const x = a[0] | 0,
        y = a[1] | 0,
        z = a[2] | 0;
      if (y < 0 || y >= HEIGHT || (x >> 4) !== ch.cx || (z >> 4) !== ch.cz) continue;
      const i = y << 8 | (z & 15) << 4 | (x & 15),
        id = a[3] | 0,
        mt = a[4] | 0;
      const old = ch.getB(i),
        oldM = ch.getM(i);
      if (old === id && oldM === mt) continue;
      ch.setB(i, id);
      ch.setM(i, mt);
      const sy = y >> 4;
      if (ch.sectionCount) {
        if (!old && id) ch.sectionCount[sy]++;else if (old && !id) ch.sectionCount[sy]--;
      }
      ch.modified = true;
    }
    return ch;
  }
  applyEditToScratch(dim, x, y, z, id, meta) {
    const cg = this.chunkGenSvc;
    const ctx = cg && cg.ctxs[dim];
    if (!ctx) return;
    const ch = ctx.w.chunks.get(ckey(x >> 4, z >> 4));
    if (!ch) return;
    const i = y << 8 | (z & 15) << 4 | (x & 15);
    const old = ch.getB(i),
      oldM = ch.getM(i);
    if (old === id && oldM === meta) return;
    ch.setB(i, id);
    ch.setM(i, meta);
    if (ch.sectionCount) {
      const sy = y >> 4;
      if (!old && id) ch.sectionCount[sy]++;else if (old && !id) ch.sectionCount[sy]--;
    }
  }
  // 房主把某个维度的一格改动转给"正在那一维"的客人（房主不在那一维时的写操作不会触发 World.setBlock 的 relay）
  broadcastBlock(dim, x, y, z, id, meta, wl, except) {
    if (!Array.isArray(id) && typeof id === 'number') {
      for (const p of this.peers.values()) {
        if (!p.joined || p === except || p2pDim(p.dim) !== dim) continue;
        p2pSendList(p.link, 'B', [[x, y, z, id, meta | 0, wl]], dim);
      }
    }
  }
  // 一格权威改动：记入改动表，写进房主世界里已经加载的那一块（如果加载了），并同步给对应维度的客人
  applyAuthoritativeEdit(dim, x, y, z, id, meta, wl, except) {
    const g = this.g;
    this.recordEdit(dim, x, y, z, id, meta);
    const d = dim === g.dim ? {
      world: g.world,
      blockEntities: g.blockEntities
    } : g.dimData && g.dimData[dim];
    const w = d && d.world;
    if (w && w.chunks.get(ckey(x >> 4, z >> 4))) {
      const before = w.getBlock(x, y, z);
      p2pBlocks.applying++;
      try {
        w.setBlock(x, y, z, id | 0, meta | 0, 3);
        if (wl !== undefined && w.setWaterlogged) w.setWaterlogged(x, y, z, !!wl);
      } finally {
        p2pBlocks.applying--;
      }
      if (dim !== g.dim && d.dirtySaved) d.dirtySaved.add(ckey(x >> 4, z >> 4));
    } else if (dim !== g.dim && this.pendingBlocks.length < 8192) {
      this.pendingBlocks.push([dim, x, y, z, id, meta, wl]);
    }
    this.applyEditToScratch(dim, x, y, z, id | 0, meta | 0);
    if (dim === g.dim && !g.p2pGuest) return; // 当前维度：World.setBlock 的 relay 已经广播过
    this.broadcastBlock(dim, x, y, z, id, meta, wl, except);
  }
  // 从客人点亮的传送门格子里总结出 q = [x, y, z, axis] 并登记到房主的传送门表
  recordPortalCells(dim, cells) {
    dim = p2pDim(dim);
    if (dim === 'end' || !Array.isArray(cells) || !cells.length) return null;
    let axis = 0,
      minX = 1e9,
      maxX = -1e9,
      minY = 1e9,
      minZ = 1e9,
      maxZ = -1e9;
    for (const c of cells) {
      if (!Array.isArray(c) || !Number.isFinite(+c[0]) || !Number.isFinite(+c[1]) || !Number.isFinite(+c[2])) continue;
      const x = c[0] | 0,
        y = c[1] | 0,
        z = c[2] | 0;
      axis = (c[3] | 0) & 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    if (minX > maxX || minY > 1e8) return null;
    // 取最下面一排的角落作为传送门的原点
    let ox = minX,
      oz = minZ;
    for (const c of cells) {
      if (!Array.isArray(c)) continue;
      if ((c[1] | 0) === minY) {
        if ((c[0] | 0) < ox) ox = c[0] | 0;
        if ((c[2] | 0) < oz) oz = c[2] | 0;
      }
    }
    const q = [ox, minY, oz, axis];
    const M = this.g.worldMeta;
    if (M) {
      M.portals = M.portals || {};
      M.portals[dim] = M.portals[dim] || [];
      const list = M.portals[dim];
      if (!list.some(old => Math.abs(old[0] - q[0]) < 4 && Math.abs(old[1] - q[1]) < 4 && Math.abs(old[2] - q[2]) < 4)) list.push(q);
    }
    return q;
  }
  broadcastPortalRecord(dim, q, except) {
    if (!q) return;
    for (const p of this.peers.values()) if (p.joined && p !== except) this.safeSend(p, {
      t: 'portalRec',
      dim: p2pDim(dim),
      q
    });
  }
  // 把一维的区块发给客人：优先房主内存里的世界，其次存档记录，最后用原版 gen-2 管线生成并叠加改动
  handleChunkReq(p, dim, cx, cz, id) {
    dim = p2pDim(dim);
    const g = this.g;
    const replyRec = rec => {
      for (const f of p2pFrames(id, rec ? p2pPackChunk(rec) : new Uint8Array(0), p.link.maxSize())) if (!p.link.send(f)) break;
    };
    const replyChunk = ch => {
      if (!ch) {
        replyRec(null);
        return;
      }
      try {
        this.applyEditsToChunk(dim, ch);
        replyRec(encodeChunk(ch));
      } catch (e) {
        replyRec(null);
      }
    };
    this.ensureDim(dim).then(() => {
      const d = dim === g.dim ? {
        world: g.world
      } : g.dimData && g.dimData[dim];
      const w = d && d.world;
      const k = ckey(cx, cz);
      if (w) {
        const ch = w.chunks.get(k);
        if (ch) {
          replyChunk(ch);
          return;
        }
        if (w.savedChunks && w.savedChunks.has(k)) {
          const tmp = new Chunk(cx, cz);
          try {
            decodeChunk(w.savedChunks.get(k), tmp);
            replyChunk(tmp);
          } catch (e) {
            replyRec(null);
          }
          return;
        }
        if (w.savedIndex && w.savedIndex.has(k)) {
          const store = w.savedStore || g.dimStoreId(dim);
          DB.getChunk(store, cx, cz).then(rec => {
            if (rec) {
              try {
                const tmp = new Chunk(cx, cz);
                decodeChunk(rec, tmp);
                replyChunk(tmp);
              } catch (e) {
                this.generateForGuest(dim, cx, cz, replyChunk, replyRec);
              }
            } else this.generateForGuest(dim, cx, cz, replyChunk, replyRec);
          }, () => this.generateForGuest(dim, cx, cz, replyChunk, replyRec));
          return;
        }
      }
      this.generateForGuest(dim, cx, cz, replyChunk, replyRec);
    }, () => replyRec(null));
  }
  generateForGuest(dim, cx, cz, replyChunk, replyRec) {
    const g = this.g;
    // 原版 gen-2 管线只负责主世界与下界；末地仍使用它自己的末地生成器（makeWorld 的 gen2 为 false）
    const canGen2 = (dim === 'overworld' || dim === 'nether') && g.worldMeta && g.worldMeta.gen === 2 && typeof GenPool !== 'undefined' && typeof Chunk !== 'undefined';
    if (canGen2) {
      const cg = this.chunkGenerator();
      const ctx = cg && cg.ensureCtx(dim);
      if (ctx) {
        cg.ensureChunk(dim, cx, cz).then(ch => {
          if (!ch) {
            replyRec(null);
            return;
          }
          this.applyEditsToChunk(dim, ch);
          cg.collectBlockEntities(dim, ch);
          // 把同一份权威区块也放进房主这一维的世界（离屏模拟用）：实体、替身、PVP 命中都依赖区块已加载；
          // 不预先建网格，等房主自己走近时由渲染器照常建网格。
          try {
            const d = dim === g.dim ? {
              world: g.world
            } : g.dimData && g.dimData[dim];
            const w = d && d.world;
            const k = ckey(cx, cz);
            if (w && !w.chunks.has(k)) {
              ch.mesh = null;
              w.chunks.set(k, ch);
              if (d.dirtySaved) d.dirtySaved.add(k);
            }
          } catch (e) {}
          replyChunk(ch);
        }, () => replyRec(null));
        return;
      }
    }
    // 老（非 gen-2）世界：沿用原来的生成队列（World.generate 就是这一代的真实地形）
    this.genChunk(dim, cx, cz).then(ch => {
      if (!ch) {
        replyRec(null);
        return;
      }
      this.applyEditsToChunk(dim, ch);
      replyChunk(ch);
    }, () => replyRec(null));
  }
  // 客人进维度前，房主按原版决定落点：已有最近传送门就落在那里，没有就在对应坐标造一个带平台的传送门；
  // 末地则铺好黑曜石平台并启动末影龙战斗。返回 { pos, yaw, portal? }
  async prepareArrival(dim, from, pos) {
    const g = this.g,
      M = g.worldMeta;
    dim = p2pDim(dim);
    if (dim === 'end') {
      // 平台（98..102 × 48..51）作为房主的方块改动记录，客人流式收到；末影龙/水晶由房主模拟
      for (let x = 98; x <= 102; x++) for (let z = -2; z <= 2; z++) {
        this.applyAuthoritativeEdit('end', x, 48, z, 28, 0, 0);
        for (let y = 49; y <= 51; y++) this.applyAuthoritativeEdit('end', x, y, z, 0, 0, 0);
      }
      try {
        this.withDim('end', () => {
          if (typeof g.setupDragonFight === 'function') g.setupDragonFight();
        });
      } catch (e) {}
      return {
        pos: [100.5, 49, 0.5],
        yaw: Math.PI / 2
      };
    }
    const px = Array.isArray(pos) && Number.isFinite(+pos[0]) ? +pos[0] : g.player.pos[0],
      pz = Array.isArray(pos) && Number.isFinite(+pos[2]) ? +pos[2] : g.player.pos[2];
    const toNether = dim === 'nether',
      scale = toNether ? 1 / 8 : 8;
    const tx = Math.floor(px * scale),
      tz = Math.floor(pz * scale);
    const list = (M && M.portals && M.portals[dim]) || [],
      range = toNether ? 16 : 128;
    let best = null,
      bd = 1e9;
    for (const q of list) {
      const dd = Math.hypot(q[0] - tx, q[2] - tz);
      if (dd < range && dd < bd) {
        bd = dd;
        best = q;
      }
    }
    if (best) {
      // 核对一下这扇门没有被破坏（读房主权威区块，没有就现场生成）
      try {
        const ch = await this.authoritativeChunk(dim, Math.floor(best[0] / 16), Math.floor(best[2] / 16));
        if (!ch || ch.getB((best[1] << 8) | ((best[2] & 15) << 4) | (best[0] & 15)) !== 170) best = null;
      } catch (e) {
        best = null;
      }
    }
    if (!best) best = await this.buildArrivalPortal(dim, tx, tz);
    if (!best) return {
      pos: [tx + 0.5, toNether ? 70 : 80, tz + 0.5],
      yaw: 0
    };
    return {
      portal: best,
      pos: [best[0] + (best[3] === 0 ? 1 : 0.5), best[1], best[2] + (best[3] === 0 ? 0.5 : 1)],
      yaw: best[3] === 0 ? 0 : Math.PI / 2
    };
  }
  authoritativeChunk(dim, cx, cz) {
    const g = this.g;
    const d = dim === g.dim ? {
      world: g.world
    } : g.dimData && g.dimData[dim];
    const w = d && d.world;
    if (w) {
      const ch = w.chunks.get(ckey(cx, cz));
      if (ch) return Promise.resolve(this.applyEditsToChunk(dim, ch));
      if (w.savedChunks && w.savedChunks.has(ckey(cx, cz))) {
        const tmp = new Chunk(cx, cz);
        decodeChunk(w.savedChunks.get(ckey(cx, cz)), tmp);
        return Promise.resolve(this.applyEditsToChunk(dim, tmp));
      }
    }
    if (g.worldMeta && g.worldMeta.gen === 2 && typeof GenPool !== 'undefined') {
      const cg = this.chunkGenerator();
      if (cg && cg.ensureCtx(dim)) return cg.ensureChunk(dim, cx, cz).then(ch => ch ? this.applyEditsToChunk(dim, ch) : null);
    }
    return Promise.resolve(null);
  }
  async buildArrivalPortal(dim, tx, tz) {
    const g = this.g;
    const cx = Math.floor(tx / 16),
      cz = Math.floor(tz / 16);
    if (g.worldMeta && g.worldMeta.gen === 2 && typeof GenPool !== 'undefined') {
      const cg = this.chunkGenerator();
      if (cg && cg.ensureCtx(dim)) {
        const ch = await cg.ensureChunk(dim, cx, cz);
        if (!ch) return null;
        const lx = Math.max(1, Math.min(11, tx - cx * 16)),
          lz = Math.max(1, Math.min(13, tz - cz * 16));
        const x0 = cx * 16 + lx,
          z0 = cz * 16 + lz;
        let top = -1;
        for (let y = HEIGHT - 4; y >= 1; y--) {
          const id = ch.getB(y << 8 | lz << 4 | lx + 1);
          if (id && BLOCKS[id] && BLOCKS[id].solid) {
            top = y;
            break;
          }
        }
        let y = dim === 'nether' ? Math.max(35, Math.min(100, top >= 0 ? top + 2 : 70)) : Math.max(3, Math.min(HEIGHT - 7, top >= 0 ? top + 1 : 80));
        const cells = [];
        const edits = [];
        for (let dx = -1; dx <= 4; dx++) for (let dz = -1; dz <= 1; dz++) {
          edits.push([x0 + dx, y - 1, z0 + dz, 28, 0]);
          for (let dy = 0; dy <= 4; dy++) {
            if (dx >= 0 && dx <= 3 && dz === 0) {
              const edge = dx === 0 || dx === 3 || dy === 0 || dy === 4;
              const id = edge ? 28 : 170;
              edits.push([x0 + dx, y + dy, z0, id, 0]);
              if (!edge) cells.push([x0 + dx, y + dy, z0, 0]);
            } else {
              const cur = ch.getB((y + dy) << 8 | (z0 + dz & 15) << 4 | (x0 + dx & 15));
              if (cur) edits.push([x0 + dx, y + dy, z0 + dz, 0, 0]);
            }
          }
        }
        for (const e of edits) {
          const [ex, ey, ez, id, mt] = e;
          if (ey < 0 || ey >= HEIGHT) continue;
          this.recordEdit(dim, ex, ey, ez, id, mt);
          if ((ex >> 4) === cx && (ez >> 4) === cz) {
            const i = ey << 8 | (ez & 15) << 4 | (ex & 15);
            ch.setB(i, id);
            ch.setM(i, mt);
          }
          this.broadcastBlock(dim, ex, ey, ez, id, mt, 0);
        }
        const q = [x0, y, z0, 0];
        const M = g.worldMeta;
        if (M) {
          M.portals = M.portals || {};
          M.portals[dim] = M.portals[dim] || [];
          const l = M.portals[dim];
          if (!l.some(old => Math.abs(old[0] - q[0]) < 4 && Math.abs(old[1] - q[1]) < 4 && Math.abs(old[2] - q[2]) < 4)) l.push(q);
        }
        this.broadcastPortalRecord(dim, q);
        for (const p of this.peers.values()) if (p.joined && p2pDim(p.dim) === dim) this.safeSend(p, {
          t: 'portal',
          dim,
          list: cells
        });
        return q;
      }
    }
    // 非 gen-2：借房主这一维的真实世界，按原版建门
    let q = null;
    try {
      this.withDim(dim, () => {
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) g.loadChunk(cx + dx, cz + dz);
        q = g.buildPortalNear(tx, tz);
      });
    } catch (e) {
      q = null;
    }
    return q;
  }
  // 客人要换维度：建好目标维度 + 目标落点（原版由服务端决定 Respawn 位置），把清单/落点/传送门表一起回给客人
  async prepareGuestDim(p, dim, from, pos) {
    await this.ensureDim(dim);
    let arrival = {
      pos: null,
      yaw: 0
    };
    try {
      arrival = await this.prepareArrival(dim, from, pos);
    } catch (e) {
      console.warn('[tinymc-lan] prepareArrival', e);
    }
    this.setPeerDim(p, dim);
    const g = this.g;
    const keys = await this.keysOf(dim).catch(() => new Set());
    const list = [...keys];
    for (let i = 0; i < list.length; i += 2000) this.safeSend(p, {
      t: 'dkeys',
      list: list.slice(i, i + 2000)
    });
    const bes = this.dimBes(dim);
    for (let i = 0; i < bes.length; i += 500) this.safeSend(p, {
      t: 'dbes',
      list: bes.slice(i, i + 500)
    });
    this.safeSend(p, {
      t: 'dimOk',
      dim,
      time: g.worldTime,
      weather: g.weather,
      rain: g.rainTarget,
      spawn: arrival.pos,
      yaw: arrival.yaw,
      portals: g.worldMeta && g.worldMeta.portals ? JSON.parse(JSON.stringify(g.worldMeta.portals)) : {}
    });
  }
  // 客人改了一个方块：房主作为服务端记录下来（离线维度也进权威改动表），
  // 房主世界对应区块若已加载就同步写进去，没加载就等区块生成/加载时由 applyEditsToChunk 叠加；
  // 同时转给同一维度里的其他客人。
  editDim(dim, x, y, z, id, meta, wl, except) {
    const g = this.g;
    dim = p2pDim(dim);
    if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z) || !BLOCKS[id]) return;
    this.applyAuthoritativeEdit(dim, x, y, z, id, meta | 0, wl === undefined ? 0 : wl, except);
  }
  // 房主不在时客人改的方块：那一维的区块加载了（房主走过去，或者房主也进了这个维度）再写进去
  applyPendingBlocks() {
    const g = this.g;
    if (!this.pendingBlocks.length) return;
    const rest = [];
    for (const [dim, x, y, z, id, meta, wl] of this.pendingBlocks) {
      const d = dim === g.dim ? {
        world: g.world
      } : g.dimData && g.dimData[dim];
      const w = d && d.world;
      if (!w || !w.chunks.get(ckey(x >> 4, z >> 4))) {
        rest.push([dim, x, y, z, id, meta, wl]);
        continue;
      }
      w.setBlock(x, y, z, id, meta | 0, 3);
      if (wl !== undefined) w.setWaterlogged(x, y, z, !!wl);
      // （不记下来的话，房主一退出，客人挖的这一块就回到原样了）
      const dd = dim === g.dim ? null : g.dimData && g.dimData[dim];
      if (dd && dd.dirtySaved) dd.dirtySaved.add(ckey(x >> 4, z >> 4));
    }
    this.pendingBlocks = rest.slice(0, 8192);
  }
  // 房主换了维度：告诉房里的每个人
  announceDim() {
    const g = this.g;
    for (const p of this.peers.values()) if (p.joined) {
      p.link.send({
        t: 'hostDim',
        dim: g.dim
      });
      this.setPeerDim(p, p.dim);
    }
  }
  // the first message: the world (seed, settings, the host's changed chunks and its block entities), the guest's own
  // last visit, where to appear
  async welcome(p) {
    const g = this.g,
      m = g.worldMeta;
    // （原版：进服务器的玩家总在主世界的出生点出现，房主在哪个维度都一样 - 以前房主不在主世界就不让人进）
    const keys = await this.keysOf('overworld');
    let saved = (m.guests || {})[p.name.toLowerCase()] || null;
    // (left while dead: back at the spawn point, alive)
    if (saved && !(saved.health > 0)) saved = {
      ...saved,
      health: 20,
      food: 20,
      sat: 5,
      pos: [...(g.player.spawn || m.spawn || g.player.pos)]
    };
    // （上次是在下界/末地下线的：那个坐标在主世界是石头或虚空 - 原版重登也回主世界）
    if (saved && p2pDim(saved.dim) !== 'overworld') saved = {
      ...saved,
      pos: [...(g.player.spawn || m.spawn || g.player.pos)]
    };
    const sp = g.player.pos,
      // （房主在下界/末地时它的坐标在主世界里是石头或虚空：新客人放到主世界出生点）
      near = g.dim === 'overworld' ? sp : (g.player.spawn || m.spawn || sp);
    const bes = [...g.blockEntities].filter(([k]) => beKey(k)).map(([k, be]) => [k, JSON.parse(beJson(be) || 'null')]),
      parts = [];
    // (in parts under the connection's message size, counted in bytes: see P2PLink.maxSize)
    const lim = Math.min(p.link.maxSize(), 65536) - 4096;
    for (let i = 0, cur = [], n = 0; i <= bes.length; i++) {
      const b = i < bes.length ? p2pBytes(JSON.stringify(bes[i])) + 1 : 0;
      if (i === bes.length || cur.length && n + b > lim) {
        if (cur.length) parts.push({
          t: 'wbes',
          list: cur
        });
        cur = [];
        n = 0;
        if (i === bes.length) break;
      }
      cur.push(bes[i]);
      n += b;
    }
    const kl = [...keys];
    for (let i = 0; i < kl.length; i += 4000) parts.push({
      t: 'wkeys',
      list: kl.slice(i, i + 4000)
    });
    for (const q of parts) p.link.send(q);
    // (flat and structures: what the guest's world generates from the seed - without them a superflat host's guests
    // walked on normal terrain, feedback 11-01 20:36 / 20:38)
    p.link.send({
      t: 'welcome',
      name: m.name,
      seed: m.seed,
      gen: m.gen,
      flat: !!m.flat,
      flatClassic: !!m.flatClassic,
      structures: m.structures !== false,
      mode: g.mode === 'spectator' ? 'survival' : g.mode,
      difficulty: g.difficulty,
      hardcore: !!g.hardcore,
      time: g.worldTime,
      weather: g.weather,
      rain: g.rainTarget,
      spawn: g.player.spawn || m.spawn,
      near: [near[0], near[1], near[2]],
      dim: g.dim,
      host: Account.loggedIn && Account.name || 'Host',
      saved,
      // 世界的模组清单（和存档里的 worldMeta.mods 一致）：客人加载这个世界时不能因为缺少清单触发"卸下模组并刷新页面"
      mods: Array.isArray(m.mods) ? m.mods : typeof Mods !== 'undefined' && Array.isArray(Mods.active) ? [...Mods.active] : [],
      settings: g.settings || {},
      portals: m.portals ? JSON.parse(JSON.stringify(m.portals)) : {overworld: [], nether: []},
      sponsor: this.sponsor,
      players: [...this.peers.values()].filter(q => q.joined).map(q => q.name)
    });
    p.joined = true;
    p.dim = 'overworld';
    // 房主不在主世界也照样进来：替身放在主世界（房主这边看不见，主世界那边的怪会看到他、会追他）
    p.avatar = new GuestAvatar(g, p, near[0], near[1], near[2]);
    p.avatar.p2pDim = null;
    this.placeAvatar(p);
    g.ui.message(`${p.name} 加入了游戏`, '#FFFF55');
    this.toAll({
      t: 'chat',
      sys: true,
      text: `${p.name} 加入了游戏`
    }, p);
    Telemetry.count && Telemetry.count('p2p_guest');
  }
  // a guest's stand-in, made again when it is no longer in the world: one taken out (its tick threw 5 times running -
  // tickEntity drops those -, /kill ...) was kept, so nobody saw that guest again, mobs no longer chased it, and its
  // snapshots stayed centred where it was taken out (only what was there was sent to it)
  // 房主现在这个维度里的那个替身（别的维度里也有，只是不还给绘制和名字）
  avatarOf(p) {
    const g = this.g,
      st = p.state || {};
    if (!p.avatar) {
      const at = Array.isArray(st.pos) ? st.pos : g.player.pos,
        n = p.avatar = new GuestAvatar(g, p, at[0], at[1], at[2]);
      n.p2pDim = null;
      if (st.sneak !== undefined) n.sneaking = !!st.sneak;
      this.placeAvatar(p);
    }
    const a = p.avatar;
    if (!a) return null;
    if (p2pDim(p.dim) !== g.dim) {
      this.placeAvatar(p);
      return null;
    }
    this.placeAvatar(p);
    return a && g.entities.includes(a) ? a : null;
  }
  // 某个维度里的实体（房主正在玩的那一维就用 g.entities）
  entsOf(dim) {
    const g = this.g;
    dim = p2pDim(dim);
    if (dim === g.dim) return g.entities;
    const d = g.dimData && g.dimData[dim];
    return d && d.entities ? d.entities : [];
  }
  // 临时把房主的"当前世界"切成某个维度，跑一件事再原样换回来
  // （原版每个 tick 会把所有维度都 tick 一遍；这套引擎的 tick 全读 this.world，所以只能这样借一下上下文）
  withDim(dim, fn, who) {
    const g = this.g,
      d = g.dimData && g.dimData[dim];
    if (!d || !d.world) return null;
    const save = {
      dim: g.dim,
      world: g.world,
      entities: g.entities,
      blockEntities: g.blockEntities,
      pendingMobs: g.pendingMobs,
      dirtySaved: g.dirtySaved,
      player: g.player
    };
    g.dim = dim;
    g.world = d.world;
    g.entities = d.entities;
    g.blockEntities = d.blockEntities;
    g.pendingMobs = d.pendingMobs;
    g.dirtySaved = d.dirtySaved;
    if (who) g.player = who;
    // 房主不在那一维：那边的声音不能从房主的音箱里出来（音效是按当前玩家位置衰减的）
    const snd = typeof Sound !== 'undefined' && Sound ? {
      ev: Sound.ev,
      play: Sound.play
    } : null;
    if (snd) {
      Sound.ev = () => false;
      Sound.play = () => false;
    }
    try {
      return fn(d.world, d);
    } finally {
      if (snd) {
        Sound.ev = snd.ev;
        Sound.play = snd.play;
      }
      d.entities = g.entities;
      d.pendingMobs = g.pendingMobs;
      g.dim = save.dim;
      g.world = save.world;
      g.entities = save.entities;
      g.blockEntities = save.blockEntities;
      g.pendingMobs = save.pendingMobs;
      g.dirtySaved = save.dirtySaved;
      g.player = save.player;
    }
  }
  // 房主不在、但客人在的维度：照原版也跑 tick（只 tick 客人 128 格内的区块，每 tick 最多补一块地形）
  // 这一维里所有"人已经在这里"的客人：替身（活着就用它，位置最准）或他最后报的坐标
  peersIn(dim) {
    const out = [];
    for (const p of this.peers.values()) {
      if (!p.joined || p2pDim(p.dim) !== dim) continue;
      const a = p.avatar && !p.avatar.dead ? p.avatar : null;
      // 只用他自己报上来的坐标：没报过（或者报了个 NaN）就当"不知道他在哪"，不给他加载区块
      const num = v => typeof v === 'number' && Number.isFinite(v),
        st = p.state && p.state.pos;
      const pos = Array.isArray(st) && num(st[0]) && num(st[1]) && num(st[2]) ? st : null;
      if (!pos) continue;
      out.push({
        p,
        a,
        pos
      });
    }
    return out;
  }
  offDimTick() {
    const g = this.g;
    if (!this.peers.size || g.state !== 'play') return;
    for (const dim of ['overworld', 'nether', 'end']) {
      if (dim === g.dim) continue;
      const d = g.dimData && g.dimData[dim];
      if (!d || !d.world) continue;
      const who = this.peersIn(dim);
      if (!who.length) continue;
      // （离屏这一维出问题不该在房主屏幕上刷红字：每个维度只记一次，游戏照常）
      try {
        this.tickOffDim(dim, d, who);
      } catch (e) {
        this.offErr = this.offErr || new Set();
        if (!this.offErr.has(dim)) {
          this.offErr.add(dim);
          console.warn('[tinymc-lan] 离屏维度 ' + dim, e);
        }
      }
    }
  }
  tickOffDim(dim, d, who) {
    const g = this.g,
      w = d.world,
      R = 8,
      R2 = 128 * 128,
      pts = who.map(o => o.pos),
      avatars = new Set(who.map(o => o.a).filter(Boolean));
    this.withDim(dim, () => {
      // 1) 每个客人附近缺的区块：一共最多补两块（只生成/读存档，不建网格 - 网格是客人自己那边的事）
      // gen-2 世界的离屏区块由 HostChunkGen 按客人需求以原版管线生成并放进 w.chunks；
      // 再调 g.loadChunk() 会走旧版 generate，地形会和原版不一致，所以这一代不再走旧队列。
      let budget = g.worldMeta && g.worldMeta.gen === 2 ? 0 : 1;
      const LIMIT = 400; // 一个维度最多认 400 块（约 12×12 区块的见方），再多就不补了
      // 预算只有一块：从谁开始轮着来，不然排在前面的客人会把后面的饿死
      const start = who.length ? g.tickCount % who.length : 0;
      for (let k = 0; k < who.length; k++) {
        const o = who[(start + k) % who.length];
        if (budget <= 0 || w.chunks.size >= LIMIT) break;
        const cx = Math.floor(o.pos[0]) >> 4,
          cz = Math.floor(o.pos[2]) >> 4;
        let done = false;
        for (let r = 0; r <= R && budget > 0 && !done; r++) {
          for (let dx = -r; dx <= r && !done; dx++) {
            for (let dz = -r; dz <= r && !done; dz++) {
              if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
              const k = ckey(cx + dx, cz + dz);
              if (w.chunks.has(k) || !g.savedReady(w, k)) continue;
              g.loadChunk(cx + dx, cz + dz);
              budget--;
              done = true;
            }
          }
        }
      }
      // 2) 实体：只 tick"离某个客人 128 格内、脚下区块已加载"的（原版的区块刻就是这么划的）
      const near = e => {
        for (const p of pts) {
          const dx = e.pos[0] - p[0],
            dz = e.pos[2] - p[2];
          if (dx * dx + dz * dz <= R2) return true;
        }
        return false;
      };
      for (const e of g.entities) {
        if (e.dead) continue;
        if (!avatars.has(e) && !e.alwaysTick) {
          const x = Math.floor(e.pos[0]),
            z = Math.floor(e.pos[2]);
          if (!near(e) || !w.isLoaded(x, z)) {
            // 原版：离所有玩家都远的怪，每 tick 有 1/800 的概率自己消失
            if (e instanceof Mob && !e.persistent && !e.remote && !e.p2pMirror && Math.random() < 1 / 800) e.dead = true;
            if (e.savePrev) e.savePrev();
            continue;
          }
        }
        g.tickEntity(e);
      }
      // 和平模式：这一维的怪也照原版清掉（主循环只管房主那一维）
      if (g.difficulty === 0) for (const e of g.entities) if (e instanceof Mob && (e.T && (e.T.hostile || e.T.cat === 'monster'))) e.dead = true;
      g.entities = g.entities.filter(e => !e.dead);
      g.guard('offdim passengers', () => g.seatPassengers());
      // 3) 方块实体、刷怪笼、随机刻、刷怪（和主循环里一样的顺序）
      g.guard('offdim furnaces', () => g.tickFurnaces());
      g.guard('offdim scheduled', () => w.tickScheduled());
      // 随机刻一维一次就够（原版按区块算，和人数无关；每人一次会让作物长得更快、也更费）
      g.guard('offdim random', () => w.randomTick(Math.floor(who[0].pos[0]), Math.floor(who[0].pos[2]), g.rng || (g.rng = RNG(12345))));
      if (g.tickCount % 20 === 0) {
        g.guard('offdim spawners', () => g.tickSpawners());
        // 刷怪按人算：每个客人周围都刷（原版 1.18 起刷怪上限就是按玩家算的）
        for (const o of who) {
          if (!o.a) continue;
          const was = g.player;
          g.player = o.a;
          g.guard('offdim spawning', () => {
            if (dim === 'overworld') g.spawnMobs();else g.spawnMobsDim();
          });
          g.player = was;
        }
      }
      // 4) 每 200 tick 把这一维改过的区块收进存档（原版也是定期存；房主中途退出不丢）
      if (g.tickCount % 200 === 0) {
        for (const ch of w.chunks.values()) {
          if (!ch.modified) continue;
          const k = ckey(ch.cx, ch.cz);
          w.savedChunks.set(k, encodeChunk(ch));
          if (w.savedIndex) w.savedIndex.add(k);
          if (d.dirtySaved) d.dirtySaved.add(k);
          ch.modified = false;
        }
      }
      // 5) 离所有客人都远的区块卸掉
      if (g.tickCount % 200 === 0) {
        const keep0 = (R + 3) * 16;
        for (const ch of [...w.chunks.values()]) {
          const px = ch.cx * 16 + 8,
            pz = ch.cz * 16 + 8;
          let keep = false;
          for (const p of pts) {
            const dx = px - p[0],
              dz = pz - p[2];
            if (dx * dx + dz * dz <= keep0 * keep0) {
              keep = true;
              break;
            }
          }
          if (keep) continue;
          const k = ckey(ch.cx, ch.cz);
          if (ch.modified && w.savedChunks) {
            w.savedChunks.set(k, encodeChunk(ch));
            if (w.savedIndex) w.savedIndex.add(k);
            if (d.dirtySaved) d.dirtySaved.add(k);
          }
          w.chunks.delete(k);
        }
      }
    }, who[0].a || null);
  }
  onMsg(p, m) {
    const g = this.g;
    if (m instanceof Uint8Array || this.peers.get(p.id) !== p) return; // (a message still on its way from a guest that was let go)
    switch (m.t) {
      case 'state':
        {
          p.state = m;
          if (!p.joined || !Array.isArray(m.pos) || !m.pos.slice(0, 3).every(Number.isFinite)) return;
          const nd = p2pDim(m.dim);
          if (nd !== p.dim) this.setPeerDim(p, nd);
          // 他在别的维度时房主看不见他，但替身还在那一维里走动 - 位置照样得跟上（怪要追的是活人）
          const a = this.avatarOf(p) || p.avatar;
          if (!a) return;
          noteNetSpeed(a, m.pos[0], m.pos[2], g.tickCount | 0);
          a.netPos = m.pos.slice(0, 3);
          a.lerpN = 2;
          if (Number.isFinite(m.yaw)) a.netYaw = a.netHead = m.yaw;
          a.netPitch = Number.isFinite(m.pitch) ? m.pitch : 0;
          a.sneaking = !!m.sneak;
          if (m.swing) a.swingT = 6;
          a.swingHand = m.sh ? 'off' : 'main';
          a.swingStab = !!m.stb;
          a.usingItem = m.use != null ? m.use : null;
          a.useHand = m.uh ? 'off' : 'main';
          a.useT = m.ut || 0;
          a.heldId = p2pItem(m.held);
          a.hand = p2pStack(m.held, m.heldx);
          a.offhand = p2pStack(m.off, m.offx);
          a.armorItems = (Array.isArray(m.armor) ? m.armor : []).map((id, i) => p2pStack(id, Array.isArray(m.armx) ? m.armx[i] : null));
          a.creative = m.mode === 'creative';
          a.spectator = m.mode === 'spectator';
          a.deadGuest = !!m.dead;
          a.flying = !!m.flying;
          a.netSwim = !!m.swim;
          if (m.look) a.look = p2pLook(m.look);
          break;
        }
      case 'chunk':
        {
          this.handleChunkReq(p, p2pDim(m.dim || p.dim), m.cx | 0, m.cz | 0, m.id);
          break;
        }
      case 'editsReq':
        {
          // 客人进到哪儿就只要哪几块的改动（世界很大时不一次全发）
          const dim = p2pDim(m.dim || p.dim),
            E = (g.worldMeta && g.worldMeta.dims && g.worldMeta.dims[dim] && g.worldMeta.dims[dim].edits) || {};
          let list = Array.isArray(m.list) ? m.list : [];
          if (list.length > 256) list = list.slice(0, 256); // 一次最多给 256 块，别被人一口气要一万块
          if (!list.length) break;
          for (let i = 0; i < list.length; i += 48) {
            const part = [];
            for (const k of list.slice(i, i + 48)) part.push([k, this.packedEdits(dim, k)]);
            this.safeSend(p, {
              t: 'edits',
              dim,
              list: part
            });
          }
          break;
        }
      case 'portal':
        {
          // 客人点着了门：房主这边作为权威写进世界并登记进传送门表，再转给同一维的其他客人
          const dim = p2pDim(m.dim || p.dim),
            cells = (Array.isArray(m.list) ? m.list : []).filter(c => Array.isArray(c) && Number.isInteger(c[0]) && Number.isInteger(c[1]) && Number.isInteger(c[2]));
          if (!cells.length) break;
          for (const c of cells) this.editDim(dim, c[0], c[1], c[2], 170, c[3] | 0, 0, p);
          const q = this.recordPortalCells(dim, cells);
          if (q) this.broadcastPortalRecord(dim, q, p);
          for (const q2 of this.peers.values()) if (q2.joined && q2 !== p && p2pDim(q2.dim) === dim) this.safeSend(q2, {
            t: 'portal',
            dim,
            list: cells
          });
          break;
        }
      case 'b':
        // （每一项自带维度：'overworld' / 'nether' / 'end'；老的客户端没有这一项，按它现在的维度算）
        for (const row of m.list || []) {
          const own = typeof row[0] === 'string',
            dim = p2pDim(own ? row[0] : m.dim || p.dim),
            [x, y, z, id, meta, wl] = own ? row.slice(1) : row;
          this.editDim(dim, x, y, z, id, meta, wl, p);
        }
        break;
      case 'be':
        {
          const dim = p2pDim(m.dim || p.dim);
          if (!beKey(m.k) || !m.data || typeof m.data !== 'object') break;
          if (dim !== g.dim) {
            // 房主不在那一维：写进那一维的方块实体表（房主去过的话），别人进那一维时才对
            const d = g.dimData && g.dimData[dim];
            if (!d) break;
            const be = d.blockEntities.get(m.k);
            if (be) Object.assign(be, m.data);else d.blockEntities.set(m.k, m.data);
            this.beSent.set(dim + '|' + m.k, beJson(d.blockEntities.get(m.k)));
            this.toAll({
              t: 'be',
              dim,
              k: m.k,
              data: m.data
            }, p);
            break;
          }
          const be = g.blockEntities.get(m.k);
          if (be) Object.assign(be, m.data);else g.blockEntities.set(m.k, m.data);
          this.beSent.set(m.k, beJson(g.blockEntities.get(m.k)));
          this.toAll({
            t: 'be',
            dim,
            k: m.k,
            data: m.data
          }, p);
          break;
        }
      case 'drop':
        if (m.stack && ITEMS[m.stack.id] && Array.isArray(m.pos)) {
          // （东西落在他那一维的地上，房主在不在那一维都一样）
          const dim = p2pDim(m.dim || p.dim),
            stack = fixSavedStack({
              ...m.stack
            });
          const e = this.withDim(dim, () => g.dropItem(m.pos[0], m.pos[1], m.pos[2], stack, m.vel));
          if (e) e.pickup = 40;else p.link.send({
            t: 'give',
            stack: m.stack
          });
        }
        break;
      case 'pickup':
        {
          const e = this.entsOf(p.dim).find(q => q.p2pId === m.id && !q.dead),
            a = p.avatar;
          // (an item just dropped waits its pickup delay, as for the host)
          if (!e || !a || e.pickup > 0 || Math.hypot(e.pos[0] - a.pos[0], e.pos[1] - a.pos[1], e.pos[2] - a.pos[2]) > 4) break;
          // (taken only once the give went: send no longer throws, and a stack too large for the connection, or behind
          // 8 MB still to go, was taken off the ground and lost - it stays there now)
          if (e instanceof ItemEntity && e.stack) {
            if (p.link.send({
              t: 'give',
              stack: e.stack
            })) {
              e.dead = true;
              Sound.ev && Sound.ev('entity.item.pickup', e.pos, 0.2, 1.5);
            }
          } else if (e instanceof ExperienceOrb) {
            if (p.link.send({
              t: 'xp',
              n: e.value || e.v || 1
            })) e.dead = true;
          }
          break;
        }
      case 'pvphit':
        {
          // v45 TACZ PVP：客人用枪或刀打中房主，房主本地玩家权威扣血（GuestAvatar.hurt 的对称路径是 guest->hurt）
          if (typeof m.dmg !== 'number' || !(m.dmg > 0) || m.dmg >= 100) break;
          const pl = g.player;
          if (pl && pl.hurt && !(pl.deathTime > 0)) try { pl.hurt(m.dmg, { type: 'player', attacker: p.avatar || null }); } catch (ePv) {}
          break;
        }
      case 'hit':
        {
          const e = this.entsOf(p.dim).find(q => q.p2pId === m.id && !q.dead);
          if (e && e.hurt && typeof m.dmg === 'number' && m.dmg > 0 && m.dmg < 100) e.hurt(m.dmg, {
            type: 'player',
            attacker: p.avatar,
            player: true,
            kb: m.kb
          });
          break;
        }
      case 'dim':
        {
          // 客人要去这个维度：房主按原版服务端逻辑决定目标落点（已有最近传送门 / 新建门与平台 / 末地平台+龙战），
          // 再下发该维度区块清单、方块实体、传送门表和落点。
          const dim = p2pDim(m.dim);
          const from = p2pDim(m.from || p.dim);
          const pos = Array.isArray(m.pos) && m.pos.length >= 3 && m.pos.slice(0, 3).every(Number.isFinite) ? m.pos.slice(0, 3) : null;
          this.prepareGuestDim(p, dim, from, pos).catch(err => {
            console.warn('[tinymc-lan] dim switch failed', err);
            this.safeSend(p, {
              t: 'dimErr',
              dim
            });
          });
          break;
        }
      case 'chat':
        {
          const t = String(m.text || '').slice(0, 256);
          if (!t) break;
          g.ui.message(`<${p.name}> ${t}`);
          this.toAll({
            t: 'chat',
            name: p.name,
            text: t
          }, p);
          break;
        }
      case 'mark':
        if (Array.isArray(m.pos)) {
          Marks.add(p.name, m.pos.map(v => v | 0));
          g.ui.message(`${p.name} 标记了一个位置`, '#FFD24A');
          this.toAll({
            t: 'mark',
            name: p.name,
            pos: m.pos
          }, p);
        }
        break;
      case 'pstate':
        {
          const M = g.worldMeta;
          if (M && m.data) {
            (M.guests || (M.guests = {}))[p.name.toLowerCase()] = m.data;
          }
          break;
        }
    }
  }
  // every tick: block changes out; every other tick: what each guest sees; every half second: block entities that changed
  tick() {
    const g = this.g;
    if (!this.peers.size) {
      this.blocks.length = 0;
      return;
    }
    if (this.blocks.length) {
      // （一条消息只能是一个维度的：房主刚换了维度时队列里可能还有上一维的）
      const by = new Map();
      for (const [dim, x, y, z, id, meta, wl] of this.blocks.splice(0)) {
        let l = by.get(dim);
        if (!l) by.set(dim, l = []);
        l.push([x, y, z, id, meta, wl]);
      }
      for (const [dim, list] of by) for (const p of this.peers.values()) if (p.joined) p2pSendList(p.link, 'B', list, dim);
    }
    // (a snapshot is the latest state: none while the guest's connection is still sending older data. They went into
    // the queue regardless, up to 8 MB - over a slow or relayed connection minutes of them, so every player and mob was
    // seen where it had been long ago, or not at all. One a second still goes: a browser whose count of what waits never
    // came down would otherwise have shown that guest nobody at all)
    if (g.tickCount % 2 === 0) for (const p of this.peers.values()) if (p.joined && p.avatar && (p.link.backlog() < 128 << 10 || g.tickCount % 20 === 0)) g.guard('p2p snapshot', () => this.sendSnapshot(p));
    if (g.tickCount % 10 === 0) {
      for (const [k, be] of g.blockEntities) {
        if (!beKey(k)) continue;
        const j = beJson(be);
        if (this.beSent.get(k) !== j) {
          this.beSent.set(k, j);
          this.toAll({
            t: 'be',
            dim: g.dim,
            k,
            data: JSON.parse(j)
          });
        }
      }
    }
    if (g.tickCount % 10 === 0) this.applyPendingBlocks();
    if (this.chunkGenSvc) this.chunkGenSvc.tick();
    this.tickGen();
    if (this.rechunks && this.rechunks.length) {
      let keep = 0;
      for (const q of this.rechunks) {
        if (g.tickCount >= q.next && q.left > 0) {
          q.left--;
          q.next = g.tickCount + 20;
          for (const p of this.peers.values()) if (p.joined) this.safeSend(p, {
            t: 'rechunk',
            dim: q.dim,
            cx: q.cx,
            cz: q.cz
          });
        }
        if (q.left > 0) this.rechunks[keep++] = q;
      }
      this.rechunks.length = keep;
    }
    // 重发最近的方块改动（客人那边没加载的区块会先丢掉，等它加载了要能补上）
    if (this.recent && this.recent.length && g.tickCount % 40 === 0) {
      const now = g.tickCount,
        by = new Map();
      let keep = 0;
      for (const r of this.recent) {
        const t = r[4];
        if (now >= t && now - t > 120) continue;
        this.recent[keep++] = r;
        const dim = r[0],
          d = dim === g.dim ? {
            world: g.world
          } : g.dimData && g.dimData[dim],
          w = d && d.world;
        if (!w || !w.chunks.get(ckey(r[1] >> 4, r[3] >> 4))) continue;
        const x = r[1],
          y = r[2],
          z = r[3];
        let l = by.get(dim);
        if (!l) by.set(dim, l = []);
        l.push([x, y, z, w.getBlock(x, y, z), w.getMeta(x, y, z), w.isWaterlogged(x, y, z) ? 1 : 0]);
      }
      this.recent.length = keep;
      for (const [dim, list] of by) for (const p of this.peers.values()) if (p.joined) p2pSendList(p.link, 'B', list, dim);
    }
    this.offDimTick();
    if (g.tickCount % 40 === 0) this.toAll({
      t: 'env',
      time: g.worldTime,
      weather: g.weather,
      rain: g.rainTarget,
      difficulty: g.difficulty
    });
  }
  // a snapshot in as many messages as the connection's message size needs (all but the last say more: 1; the guest
  // puts them together). One too large for it threw, and that guest got none
  sendSnapshot(p) {
    if (!p.avatar) {
      this.safeSend(p, {
        t: 'E',
        list: []
      });
      return;
    }
    const s = this.snapshot(p),
      j = JSON.stringify(s),
      lim = p.link.maxSize() - 256;
    if (p2pBytes(j) <= lim) {
      this.safeSend(p, j);
      return;
    }
    const parts = [],
      cut = l => {
        if (l.length < 2 || p2pBytes(JSON.stringify(l)) <= lim) parts.push(l);else {
          const h = l.length >> 1;
          cut(l.slice(0, h));
          cut(l.slice(h));
        }
      };
    cut(s.list);
    parts.forEach((l, i) => this.safeSend(p, i < parts.length - 1 ? {
      t: 'E',
      list: l,
      more: 1
    } : {
      t: 'E',
      list: l
    }));
  }
  // the entities near a guest: mobs, items, orbs (within 64 blocks), and the other players wherever they are (vanilla
  // tracks players out to the view distance; at 64 blocks two guests apart lost sight of each other)
  snapshot(p) {
    const g = this.g,
      a = p.avatar,
      dim = p2pDim(p.dim),
      R2 = 64 * 64,
      ents = [];
    for (const e of dim === g.dim ? g.entities : (g.dimData && g.dimData[dim] && g.dimData[dim].entities) || []) {
      if (e.dead || e === a) continue;
      const dx = e.pos[0] - a.pos[0],
        dz = e.pos[2] - a.pos[2];
      if (dx * dx + dz * dz > R2 && !(e instanceof GuestAvatar)) continue;
      if (!e.p2pId) e.p2pId = this.nextEnt++;
      const r = [e.p2pId, 0, +e.pos[0].toFixed(2), +e.pos[1].toFixed(2), +e.pos[2].toFixed(2), +(e.yaw || 0).toFixed(2)];
      if (e instanceof GuestAvatar) {
        var _e$heldId, _ref;
        r[1] = 'player';
        r.push({
          name: e.name,
          look: e.look || null,
          held: (_e$heldId = e.heldId) !== null && _e$heldId !== void 0 ? _e$heldId : null,
          heldx: p2pLooks(e.hand),
          off: (_ref = e.offhand && e.offhand.id) !== null && _ref !== void 0 ? _ref : null,
          offx: p2pLooks(e.offhand),
          armor: (e.armorItems || []).map(s => s && s.id),
          armx: p2pArmx(e.armorItems || []),
          sneak: !!e.sneaking,
          swing: e.swingT > 0,
          sh: e.swingHand === 'off' ? 1 : 0,
          stb: e.swingStab ? 1 : 0,
          use: e.usingItem || null,
          uh: e.useHand === 'off' ? 1 : 0,
          ut: Math.min(e.useT || 0, 60),
          pitch: e.netPitch || 0,
          swim: !!e.netSwim
        });
      } else if (e instanceof ItemEntity) {
        if (!e.stack) continue;
        r[1] = 'item';
        r.push({
          id: e.stack.id,
          n: e.stack.count
        });
      } else if (e instanceof ExperienceOrb) {
        r[1] = 'xp';
        r.push({
          v: e.value || e.v || 1
        });
      } else if (e instanceof Mob && e.type) {
        var _ref2, _e$bodyYaw, _e$heldId2;
        r[1] = e.type;
        r.push({
          b: +((_ref2 = (_e$bodyYaw = e.bodyYaw) !== null && _e$bodyYaw !== void 0 ? _e$bodyYaw : e.yaw) !== null && _ref2 !== void 0 ? _ref2 : 0).toFixed(2),
          h: +(e.headYaw || 0).toFixed(2),
          p: +(e.pitch || 0).toFixed(2),
          ls: +(e.limbSwing || 0).toFixed(2),
          la: +(e.limbAmt || 0).toFixed(2),
          baby: e.baby ? 1 : 0,
          sh: e.sheared ? 1 : 0,
          wc: e.woolColor || 0,
          sz: typeof e.size === 'number' ? e.size : undefined,
          fuse: e.fuse,
          ht: e.hurtTime || 0,
          dt: e.deathTime || 0,
          sw: e.swingT || 0,
          held: (_e$heldId2 = e.heldId) !== null && _e$heldId2 !== void 0 ? _e$heldId2 : e.hand && e.hand.id,
          name: e.customName,
          // (a wither's boss bar: filling while it charges, then its health - the guest's mirror has neither)
          boss: typeof Wither !== 'undefined' && e instanceof Wither ? +(e.invulT > 0 ? 1 - e.invulT / 220 : e.health / e.maxHealth).toFixed(3) : undefined
        });
      } else continue;
      ents.push(r);
    }
    // the host itself, as a player（房主在别的维度时，客人看不到他）
    const hp = g.player;
    if (dim === g.dim) ents.push([-1, 'player', +hp.pos[0].toFixed(2), +hp.pos[1].toFixed(2), +hp.pos[2].toFixed(2), +hp.yaw.toFixed(2), {
      name: Account.loggedIn && Account.name || 'Host',
      look: Skins.mine(g),
      held: hp.inv.held ? hp.inv.held.id : null,
      heldx: p2pLooks(hp.inv.held),
      off: hp.inv.slots[40] ? hp.inv.slots[40].id : null,
      offx: p2pLooks(hp.inv.slots[40]),
      armor: hp.inv.slots.slice(36, 40).map(s => s && s.id),
      armx: p2pArmx(hp.inv.slots.slice(36, 40)),
      sneak: !!hp.sneaking,
      swing: hp.swingT > 0,
      sh: hp.swingHand === 'off' ? 1 : 0,
      stb: hp.swingStab ? 1 : 0,
      use: hp.usingItem || null,
      uh: hp.useHand === 'off' ? 1 : 0,
      ut: Math.min(hp.useT || 0, 60),
      pitch: hp.pitch,
      swim: !!hp.swimming
    }]);
    return {
      t: 'E',
      list: ents
    };
  }
  // a block changed in the host's world (game play, not generation): to the guests, and the chunk marked changed
  onBlock(x, y, z, id, meta, wl) {
    // 改过的格子记下来（房主的存档里）：客人下次进来先自己生成地形，再把这些格子盖上去
    try {
      if (Number.isInteger(x) && Number.isInteger(y) && Number.isInteger(z) && y >= -64 && y <= 320) {
        const dim = this.g.dim,
          k = String(ckey(x >> 4, z >> 4)),
          mm = this.editChunk(dim, k);
        mm.set(pcellKey(x, y, z), [x, y, z, id | 0, (meta | 0) & 15]);
        const ds = this.editDirty || (this.editDirty = {});
        (ds[dim] || (ds[dim] = new Set())).add(k);
        if (this.packCache) this.packCache.delete(dim + '~' + k);
      }
    } catch (e) {}
    try {
      this.applyEditToScratch(this.g.dim, x, y, z, id | 0, (meta | 0) & 15);
    } catch (e) {}
    if (!this.peers.size) return;
    this.blocks.push([this.g.dim, x, y, z, id, meta, wl]);
    // 最近两秒改过哪些格子留一份，每 40 tick 重发一次：客人那块区块还没加载时第一条会被丢掉
    // （房主刚点着的传送门就是这种：他点的瞬间客人可能还没把那一块读进来）
    // 只记坐标，重发的时候读当前值——存下来的旧值会把后来的改动盖回去
    const R = this.recent || (this.recent = []);
    R.push([this.g.dim, x, y, z, this.g.tickCount]);
    if (R.length > 4096) R.splice(0, R.length - 4096);
  }
  // 有人点着了一扇门：单独走一条消息（方块队列里那条可能被客人的区块没加载吞掉，
  // 也可能被别的旧值盖住——传送门是"事件"，不是普通方块改动）
  onPortal(dim, cells) {
    const g = this.g;
    dim = p2pDim(dim);
    if (!Array.isArray(cells) || !cells.length) return;
    const pq = this.recordPortalCells(dim, cells);
    if (pq) this.broadcastPortalRecord(dim, pq);
    for (const p of this.peers.values()) if (p.joined) this.safeSend(p, {
      t: 'portal',
      dim,
      list: cells
    });
    for (const c of cells) if (Array.isArray(c) && Number.isInteger(c[0])) this.blocks.push([dim, c[0], c[1], c[2], 170, c[3] | 0, 0]);
    // 门所在的区块：让客人整块重拉一遍（单格消息可能被吞、被旧值盖；整块是房主那份，一定带门）
    const seen = new Set();
    for (const c of cells) {
      if (!Array.isArray(c) || !Number.isInteger(c[0])) continue;
      const cx = c[0] >> 4,
        cz = c[2] >> 4,
        k = dim + '|' + cx + ',' + cz;
      if (seen.has(k)) continue;
      seen.add(k);
      (this.rechunks || (this.rechunks = [])).push({
        dim,
        cx,
        cz,
        left: 3,
        next: this.g.tickCount
      });
    }
  }
  kick(id) {
    const p = this.peers.get(id);
    if (!p) return;
    p.link.send({
      t: 'kicked',
      reason: '房主请你离开了房间'
    });
    setTimeout(() => this.dropPeer(id, '被房主请出了房间'), 300);
  }
  close() {
    this.state = 'closed';
    if (this.genQ) {
      for (const q of this.genQ) q.res(null);
      this.genQ.length = 0;
    }
    for (const p of this.peers.values()) {
      p.link.send({
        t: 'closed'
      });
      p.link.close();
      if (p.avatar) p.avatar.dead = true;
    }
    this.peers.clear();
    try {
      this.ws && this.ws.close();
    } catch (e) {}
    if (this.g.p2pHost === this) this.g.p2pHost = null;
  }
}

// ================================== the guest ==================================
class LocalGuest {
  constructor(g, code, name) {
    this.g = g;
    this.code = code;
    this.name = name;
    this.reqs = new Map();
    this.nextReq = 1;
    this.mirrors = new Map();
    this.picks = new Map();
    this.beSnap = new Map();
    this.outBlocks = [];
    this.state = 'connecting';
    // 每个维度里房主改过的区块（主世界那份来自 welcome 的 wkeys）
    this.keysByDim = {};
    this.editKeys = {};   // 每个维度：有改动的区块
    this.editsByDim = {}; // 每个维度：已拿到的改动（按区块缓存，像区块那样回收）
    this.editDone = {};   // 已经盖上去的区块
    this.editsReq = new Map(); // 正在要的区块（带上时间，超时重试）
    this.hostDim = 'overworld';
    this.dimReq = null; // 正在等房主回话的换维度请求
    this.dimBusy = false;
    // 区块流式同步（像原版客户端从服务端拿区块）：主世界/下界/末地都由房主发送权威区块
    this.remoteChunks = false;
    this.chunkAsk = new Map();
    this.dimSpawn = null;
    this.dimYaw = 0;
    this.dimGen2 = false;
  }
  join() {
    return new Promise((res, rej) => {
      this.res = res;
      this.rej = rej;
      const ws = this.ws = new WebSocket(p2pUrl());
      ws.onopen = () => ws.send(JSON.stringify({
        t: 'join',
        code: this.code,
        token: Account.token || undefined,
        name: this.name
      }));
      ws.onmessage = e => {
        let m;
        try {
          m = JSON.parse(e.data);
        } catch (err) {
          return;
        }
        if (m.t === 'joined') {
          this.hostName = m.host;
          this.link = new P2PLink(m.ice, x => this.onMsg(x), st => {
            if ((st === 'failed' || st === 'closed' || st === 'disconnected') && this.state !== 'left') this.lost(st === 'failed' ? '没连上房主（网络不通：可以换个网络再试，或者让房主开服务器上的公开房间）' : '和房主的连接断开了');
          });
          const pc = this.link.make(d => ws.send(JSON.stringify({
            t: 'signal',
            data: d
          })));
          pc.ondatachannel = ev => this.link.wire(ev.channel);
          setTimeout(() => {
            if (this.state === 'connecting') this.lost('连接超时：房主的网络可能不通');
          }, 30000);
        } else if (m.t === 'signal') this.link && this.link.signal(m.data, d => ws.send(JSON.stringify({
          t: 'signal',
          data: d
        }))).catch(err => console.warn('p2p', err));else if (m.t === 'error') {
          this.state = 'left';
          rej(new Error(m.reason));
        } else if (m.t === 'closed') this.lost('房主关闭了房间');
      };
      ws.onerror = () => {
        if (this.state === 'connecting') {
          this.state = 'left';
          rej(new Error('游戏正在更新中…请稍后'));
        }
      };
    });
  }
  lost(why) {
    if (this.state === 'left') return;
    const was = this.state;
    this.state = 'left';
    try {
      this.link && this.link.close();
    } catch (e) {}
    try {
      this.ws && this.ws.close();
    } catch (e) {}
    const g = this.g;
    if (was === 'connecting') {
      this.rej && this.rej(new Error(why));
      return;
    }
    if (g.p2pGuest === this) {
      g.p2pGuest = null;
      g.worldMeta = null;
      g.startTitle();
      g.ui.open(new ConfirmScreen(g, '离开了本地房间', why, '返回标题画面', () => g.ui.open(new TitleScreen(g))));
    }
  }
  leave() {
    if (this.state === 'left') return;
    this.sendState(true);
    this.state = 'left';
    setTimeout(() => {
      try {
        this.link && this.link.close();
      } catch (e) {}
      try {
        this.ws && this.ws.close();
      } catch (e) {}
    }, 300);
  }
  send(o) {
    return this.link && this.link.send(o);
  }
  // 房主在那个维度改过的区块：客人读区块时按这个决定要不要问房主（DB.chunkKeys）
  keysFor(id) {
    const dim = p2pDimOfStore(id);
    return this.keysByDim[dim] || (dim === 'overworld' ? this.keys || P2P_NO_KEYS : P2P_NO_KEYS);
  }
  // the host's world, as a world of this game: its store id makes the chunk reads go to the host
  async onWelcome(m) {
    const g = this.g,
      id = 'p2p~' + this.code;
    this.meta = {
      id,
      name: m.name + '（本地房间）',
      seed: String(m.seed),
      gen: m.gen || 2,
      mode: m.mode,
      flat: !!m.flat,
      ...(m.flatClassic ? {
        flatClassic: true
      } : {}),
      structures: m.structures !== false,
      difficulty: m.difficulty,
      hardcore: m.hardcore,
      cheats: false,
      time: m.time,
      weather: m.weather,
      rainTarget: m.rain,
      spawn: m.spawn,
      mods: Array.isArray(m.mods) ? [...m.mods] : [],
      tutorial: -1,
      dims: {
        overworld: {
          blockEntities: Object.fromEntries(this.wbes || []),
          mobs: []
        }
      },
      portals: m.portals && typeof m.portals === 'object' ? JSON.parse(JSON.stringify(m.portals)) : {
        overworld: [],
        nether: []
      },
      player: m.saved || null,
      created: Date.now(),
      lastPlayed: Date.now()
    };
    this.keys = new Set(this.wkeys || []);
    this.remoteChunks = (m.gen || 2) === 2;
    this.editKeys.overworld = this.keys;
    this.editDone.overworld = new Set();
    this.editsByDim.overworld = this.editsByDim.overworld || {};
    for (const [k, be] of this.wbes || []) this.beSnap.set(k, beJson(be));
    g.p2pGuest = this;
    this.hostDim = p2pDim(m.dim);
    this.state = 'joined';
    await g.loadWorld(id);
    // a first visit: next to the host
    if (!m.saved && m.near) {
      const p = g.player;
      p.pos = [m.near[0] + 1, m.near[1] + 0.5, m.near[2] + 1];
      p.prev = [...p.pos];
      p.spawn = m.spawn;
    }
    if (m.sponsor && m.sponsor.text) g.pendingPin = {
      text: String(m.sponsor.text).slice(0, 80),
      ms: clamp(+m.sponsor.seconds || 30, 0, 300) * 1000
    };
    g.ui.message(`已进入 ${m.host} 的本地房间` + (m.players && m.players.length ? `（还有 ${m.players.join('、')}）` : ''), '#55FF55');
    this.res && this.res();
  }
  onMsg(m) {
    const g = this.g;
    if (m instanceof Uint8Array) {
      const id = m.length >= 5 ? new DataView(m.buffer, m.byteOffset).getUint32(1) : -1,
        r = this.reqs.get(id);
      if (m[0] === 1) {
        if (r) {
          this.reqs.delete(id);
          r(m.length > 5 ? p2pUnpackChunk(m.subarray(5)) : null);
        }
      }
      // a chunk in pieces (p2pFrames): put together at the last one
      else if (m[0] === 2 && r && m.length > 6) {
        const ps = this.pieces || (this.pieces = new Map()),
          l = ps.get(id) || [];
        l.push(m.slice(6));
        if (!m[5]) {
          ps.set(id, l);
          return;
        }
        ps.delete(id);
        this.reqs.delete(id);
        const all = new Uint8Array(l.reduce((s, b) => s + b.length, 0));
        let o = 0;
        for (const b of l) {
          all.set(b, o);
          o += b.length;
        }
        // (its length as its header says, or nothing: a piece lost on the way gave a chunk of shifted blocks)
        const dv = all.length >= 12 ? new DataView(all.buffer) : null;
        r(dv && 12 + dv.getUint32(0) * 2 + dv.getUint32(4) * 2 + dv.getUint32(8) * 4 === all.length ? p2pUnpackChunk(all) : null);
      }
      return;
    }
    switch (m.t) {
      case 'wkeys':
        (this.wkeys || (this.wkeys = [])).push(...m.list);
        break;
      case 'wbes':
        (this.wbes || (this.wbes = [])).push(...m.list);
        break;
      case 'welcome':
        this.onWelcome(m).catch(e => this.lost('进入失败：' + e.message));
        break;
      case 'B':
        {
          const w = g.world;
          // （只认"现在这个世界"：世界元数据从存档读回来是另一份对象，比 id、比对象都可能因为时机不同而失败，
          // 一失败整条方块消息就被丢了——房主点的门就是这么没的）
          if (!w || !g.worldMeta) break;
          if (m.dim && p2pDim(m.dim) !== g.dim) break; // 别的维度的改动：等自己过去时会重新要区块
          p2pBlocks.applying++;
          try {
            for (const [x, y, z, id, meta, wl] of m.list) {
              const k = ckey(x >> 4, z >> 4);
              this.keys.add(k);
              if (w.savedIndex) w.savedIndex.add(k);
              // 自己刚点着的门：五秒内以本地为准（房主那边的旧值/还没写进来的空值不能把它擦了）
              if (id === 0 && this.portalLocked(x, y, z)) continue;
              if (w.chunks.has(k)) {
                w.setBlock(x, y, z, id, meta, 3);
                if (wl !== undefined) w.setWaterlogged(x, y, z, !!wl);
              } else if (w.savedChunks) w.savedChunks.delete(k); // (read again from the host when it loads)
            }
          } finally {
            p2pBlocks.applying--;
          }
          break;
        }
      case 'be':
        if (m.dim && p2pDim(m.dim) !== g.dim) break;
        if (beKey(m.k) && m.data) {
          const be = g.blockEntities.get(m.k);
          if (be) {
            for (const k in m.data) be[k] = m.data[k];
          } else g.blockEntities.set(m.k, m.data);
          this.beSnap.set(m.k, beJson(g.blockEntities.get(m.k)));
        }
        break;
      case 'E':
        {
          if (!Array.isArray(m.list)) break;
          if (m.more) {
            (this.eParts || (this.eParts = [])).push(...m.list);
            break;
          }
          const list = this.eParts ? this.eParts.concat(m.list) : m.list;
          this.eParts = null;
          this.onEntities(list);
          break;
        }
      case 'env':
        g.worldTime = m.time;
        g.weather = m.weather;
        g.rainTarget = m.rain;
        g.difficulty = m.difficulty;
        break;
      case 'hurt':
        {
          const p = g.player;
          if (!p || p.deathTime > 0) break;
          const from = m.from ? {
            pos: m.from,
            type: 'mob',
            name: m.name
          } : null;
          try {
            p.hurt(m.dmg, {
              type: m.kind === 'player' ? 'player' : m.kind || 'mob',
              attacker: from,
              entity: from
            });
          } catch (e) {
            p.hurt(m.dmg, {
              type: 'generic'
            });
          }
          break;
        }
      // what didn't fit goes back to the host's world (inv.add returns the count left: the old check, left.count, was
      // never true - the rest was lost); an item this game doesn't have goes back whole
      case 'give':
        {
          if (!m.stack || typeof m.stack !== 'object') break;
          const st = knownStack({
              ...m.stack
            }, g, 'p2p give'),
            left = st ? g.player.inv.add(st) : m.stack.count | 0;
          if (st && left < st.count) Sound.ev && Sound.ev('entity.item.pickup', null, 0.2, 1.5);
          if (left > 0) this.send({
            t: 'drop',
            stack: {
              ...(st || m.stack),
              count: left
            },
            pos: g.player.pos.slice(0, 3)
          });
          break;
        }
      case 'xp':
        g.addXp(m.n | 0);
        Sound.ev && Sound.ev('entity.experience_orb.pickup', null, 0.1, 1);
        break;
      case 'chat':
        g.ui.message(m.sys ? m.text : `<${m.name}> ${m.text}`, m.sys ? '#FFFF55' : '#FFFFFF');
        break;
      case 'mark':
        Marks.add(String(m.name).slice(0, 16), (m.pos || []).map(v => v | 0));
        g.ui.message(`${m.name} 标记了一个位置`, '#FFD24A');
        break;
      // 房主换了维度：不同维度互相看不见，先把自己这边的旧镜像清掉
      case 'hostDim':
        this.hostDim = p2pDim(m.dim);
        if (this.hostDim !== g.dim) {
          for (const e of this.mirrors.values()) e.dead = true;
          this.mirrors.clear();
          this.picks.clear();
          this.eParts = null;
        }
        break;
      // 换维度前房主给的清单（和 welcome 的 wkeys / wbes 一样分片）
      case 'dkeys':
        if (this.dimReq) this.dimReq.keys.push(...(m.list || []));
        break;
      case 'dbes':
        if (this.dimReq) this.dimReq.bes.push(...(m.list || []));
        break;
      case 'edits':
        {
          const dim = p2pDim(m.dim),
            E = this.editsByDim[dim] || (this.editsByDim[dim] = {}),
            done = this.editDone[dim] || (this.editDone[dim] = new Set());
          for (const row of m.list || []) {
            if (!Array.isArray(row)) continue;
            const k = row[0];
            if (k === undefined || k === null) continue;
            const boxes = [];
            let n = 0;
            for (const rec of Array.isArray(row[1]) ? row[1] : []) {
              if (!Array.isArray(rec)) continue;
              if (rec.length >= 8) {
                // 长方体：一片同种的方块（一整块地挖空/填满就一条）
                const x0 = rec[0], y0 = rec[1], z0 = rec[2],
                  sx = rec[3] | 0, sy = rec[4] | 0, sz = rec[5] | 0,
                  id = rec[6] | 0, mt = rec[7] | 0;
                if (!Number.isInteger(x0) || !Number.isInteger(y0) || !Number.isInteger(z0)) continue;
                if (sx < 1 || sx > 16 || sy < 1 || sy > 384 || sz < 1 || sz > 16) continue;
                if (y0 < -64 || y0 + sy > 321) continue;
                // 盒子不能跨区块，而且必须就在 k 指定的那一块里（房主压出来的本来就是这样）
                if (Math.floor(x0 / 16) !== Math.floor((x0 + sx - 1) / 16)) continue;
                if (Math.floor(z0 / 16) !== Math.floor((z0 + sz - 1) / 16)) continue;
                const cxy = p2pChunkOfKey(k);
                if (cxy && (Math.floor(x0 / 16) !== cxy[0] || Math.floor(z0 / 16) !== cxy[1])) continue;
                if (id < 0 || id > 1023) continue;
                boxes.push([x0, y0, z0, sx, sy, sz, id, mt & 15]);
                n += sx * sy * sz;
              } else if (rec.length >= 4) {
                // 老格式的一格
                if (!Number.isInteger(rec[0]) || !Number.isInteger(rec[1]) || !Number.isInteger(rec[2])) continue;
                if (rec[1] < -64 || rec[1] > 320) continue;
                const id = rec[3] | 0;
                if (id < 0 || id > 1023) continue;
                const cxy2 = p2pChunkOfKey(k);
                if (cxy2 && (rec[0] >> 4 !== cxy2[0] || rec[2] >> 4 !== cxy2[1])) continue;
                boxes.push([rec[0], rec[1], rec[2], 1, 1, 1, id, (rec[4] | 0) & 15]);
                n++;
              }
              if (n >= 65536) break; // 单块改动再大也只认这么多格（16×16×256 正好）
            }
            E[k] = { b: boxes, i: 0, o: 0 };
            if (this.editsReq) {
              this.editsReq.delete(k);
              this.editsReq.delete(+k);
            }
            done.delete(k);
          }
          // 缓存别无限长：超过 1024 块就把已经不加载的那些清掉
          const keys = Object.keys(E);
          if (keys.length > 1024) {
            const w = g.world;
            for (const k of keys) {
              if (Object.keys(E).length <= 1024) break;
              if (!w || !(w.chunks.get(k) || w.chunks.get(+k))) delete E[k];
            }
          }
          break;
        }
      case 'rechunk':
        {
          // 房主要求重看这一块：把本地缓存的改动清掉；gen-2 远程区块直接把这一块丢掉重新向房主拉取
          const dim = p2pDim(m.dim),
            cx = m.cx | 0,
            cz = m.cz | 0,
            k = ckey(cx, cz);
          if (this.editsByDim[dim]) delete this.editsByDim[dim][k];
          if (this.editDone[dim]) this.editDone[dim].delete(k);
          if (this.editsReq) this.editsReq.delete(k);
          if (this.remoteChunks && dim === g.dim) this.dropAndRefetchChunk(dim, cx, cz);
          break;
        }
      case 'portalRec':
        {
          const dim = p2pDim(m.dim),
            q = Array.isArray(m.q) ? m.q : null;
          if (this.meta && q) {
            this.meta.portals = this.meta.portals || {};
            const list = this.meta.portals[dim] || (this.meta.portals[dim] = []);
            if (!list.some(old => Math.abs(old[0] - q[0]) < 4 && Math.abs(old[1] - q[1]) < 4 && Math.abs(old[2] - q[2]) < 4)) list.push(q);
          }
          break;
        }
      case 'portal':
        {
          // 房主（或别的客人）点着的门：直接落到自己世界里（区块没加载就先记着，等加载时向房主要）
          const dim = p2pDim(m.dim),
            w = g.world;
          if (!w || !m.list || dim !== g.dim) break;
          p2pBlocks.applying++;
          try {
            for (const c of m.list) {
              if (!Array.isArray(c) || !Number.isInteger(c[0])) continue;
              const x = c[0],
                y = c[1],
                z = c[2],
                k = ckey(x >> 4, z >> 4);
              this.keys.add(k);
              if (w.savedIndex) w.savedIndex.add(k);
              if (w.chunks.has(k)) w.setBlock(x, y, z, 170, c[3] | 0, 3);else if (w.savedChunks) w.savedChunks.delete(k);
            }
          } finally {
            p2pBlocks.applying--;
          }
          // 更新本地传送门表（以后自己进这一维，房主那边也会按它的权威表核对）
          if (this.meta) {
            this.meta.portals = this.meta.portals || {};
            const list = this.meta.portals[dim] || (this.meta.portals[dim] = []);
            let axis = (m.list[0][3] | 0) & 1,
              minY = 1e9,
              minX = 1e9,
              minZ = 1e9;
            for (const c of m.list) {
              if (!Array.isArray(c) || !Number.isInteger(c[0])) continue;
              minY = Math.min(minY, c[1] | 0);
              if ((c[1] | 0) === minY) {
                minX = Math.min(minX, c[0] | 0);
                minZ = Math.min(minZ, c[2] | 0);
              }
            }
            if (minX < 1e8 && !list.some(old => Math.abs(old[0] - minX) < 4 && Math.abs(old[1] - minY) < 4 && Math.abs(old[2] - minZ) < 4)) list.push([minX, minY, minZ, axis]);
          }
          break;
        }
      case 'dimOk':
        {
          const r = this.dimReq,
            dim = p2pDim(m.dim);
          if (!r || r.dim !== dim) break;
          this.dimReq = null;
          this.keysByDim[dim] = new Set(r.keys);
          // 房主作为原版服务端给出的到达落点/朝向/最新传送门表
          if (Array.isArray(m.spawn) && m.spawn.length >= 3 && m.spawn.slice(0, 3).every(Number.isFinite)) r.spawn = m.spawn.slice(0, 3);
          if (Number.isFinite(m.yaw)) r.yaw = m.yaw;
          if (m.portals && typeof m.portals === 'object' && this.meta) this.meta.portals = JSON.parse(JSON.stringify(m.portals));
          // 这一维里哪些块有改动：客人进到哪儿就只要哪几块（见 tickEdits）
          this.editKeys[dim] = this.keysByDim[dim];
          this.editDone[dim] = new Set();
          this.editsReq = new Map();
          // 那个维度的方块实体（箱子里的东西）进 meta，loadDimData 会带上
          if (this.meta) {
            this.meta.dims = this.meta.dims || {};
            this.meta.dims[dim] = {
              blockEntities: Object.fromEntries(r.bes),
              mobs: []
            };
          }
          if (Number.isFinite(m.time)) g.worldTime = m.time;
          if (typeof m.weather === 'number') g.weather = m.weather;
          if (typeof m.rain === 'number') g.rainTarget = m.rain;
          r.res({
            spawn: r.spawn || null,
            yaw: Number.isFinite(r.yaw) ? r.yaw : 0,
            portals: m.portals || null
          });
          break;
        }
      case 'dimErr':
        // 房主那边建不出那个维度：别一直等
        if (this.dimReq && this.dimReq.dim === p2pDim(m.dim)) {
          const r = this.dimReq;
          this.dimReq = null;
          r.res(null);
        }
        break;
      case 'kicked':
        this.lost(m.reason || '房主请你离开了房间');
        break;
      case 'closed':
        this.lost('房主关闭了房间');
        break;
    }
  }
  // the host's entities, as mirrors: made, moved, removed
  onEntities(list) {
    const g = this.g,
      seen = new Set(),
      live = new Set(g.entities);
    for (const r of list) {
      if (!Array.isArray(r)) continue;
      const [id, type, x, y, z, yaw, d] = r;
      if (![x, y, z].every(Number.isFinite) || type === 'player' && !(d && typeof d === 'object')) continue;
      // (a dropped item as this game has it, or not at all: the mirror's stack was taken as sent, with no check -
      // an item of a newer version threw wherever it was drawn or read)
      const st = type === 'item' ? d && knownStack({
        id: d.id,
        count: d.n || 1,
        dmg: 0
      }, g, 'p2p item') : null;
      if (type === 'item' && !st) continue;
      seen.add(id);
      let e = this.mirrors.get(id);
      // a mirror no longer in the world (its tick threw 5 times running - tickEntity drops those -, or it finished
      // dying): made again. It was kept and moved, never drawn - a player seen once and then never again
      if (e && (e.dead || !live.has(e) || e.mirrorType !== type)) {
        if (e.mirrorType === type && e.deathTime > 0 && d && d.dt) continue;
        e.dead = true;
        e = null;
      }
      if (!e) {
        if (type === 'player') e = new NetPlayer(g, x, y, z, d.name);else if (type === 'item') {
          e = new ItemEntity(g, x, y, z, st, [0, 0, 0]);
          e.tick = netItemTick;
          e.pickup = 1e9;
        } else if (type === 'xp') {
          e = new ExperienceOrb(g, x, y, z, d.v || 1);
          e.tick = netItemTick;
        } else {
          try {
            e = createMob(g, type, x, y, z);
          } catch (err) {
            e = null;
          }
          if (!e) continue;
        }
        e.p2pMirror = true;
        e.p2pId = id;
        e.mirrorType = type;
        e.remote = true;
        e.alwaysTick = true;
        e.persistent = false;
        if (type !== 'item' && type !== 'xp') e.tick = netEntityTick;
        e.netPos = [x, y, z];
        e.lerpN = 0;
        e.netYaw = e.yaw = e.bodyYaw = e.prevBodyYaw = yaw;
        // hitting a mirror hits the host's mob
        if (type !== 'item' && type !== 'xp') e.hurt = (dmg, src) => {
          if (type === 'player') {
            // v45 TACZ 枪/刀 PVP：客人命中房主玩家镜像 -> 交给房主服务端权威扣血
            if (typeof dmg !== 'number' || !(dmg > 0) || dmg >= 100) return false;
            this.send({ t: 'pvphit', dmg, kb: [0, 0] });
            e.hurtTime = 10;
            return true;
          }
          const p = g.player,
            k = [e.pos[0] - p.pos[0], e.pos[2] - p.pos[2]];
          this.send({
            t: 'hit',
            id,
            dmg,
            kb: k
          });
          e.hurtTime = 10;
          return true;
        };
        g.entities.push(e);
        this.mirrors.set(id, e);
      }
      if (type === 'player') noteNetSpeed(e, x, z, g.tickCount | 0);
      e.netPos = [x, y, z];
      e.lerpN = 3;
      e.netYaw = yaw;
      if (type === 'player') {
        e.name = String(d.name || '?').slice(0, 32);
        e.look = p2pLook(d.look);
        e.heldId = p2pItem(d.held);
        e.hand = p2pStack(d.held, d.heldx);
        e.offhand = p2pStack(d.off, d.offx);
        e.armorItems = (Array.isArray(d.armor) ? d.armor : []).map((i, k) => p2pStack(i, Array.isArray(d.armx) ? d.armx[k] : null));
        e.sneaking = d.sneak;
        if (d.swing && !(e.swingT > 0)) e.swingT = 6;
        e.swingHand = d.sh ? 'off' : 'main';
        e.swingStab = !!d.stb;
        e.usingItem = d.use != null ? d.use : null;
        e.useHand = d.uh ? 'off' : 'main';
        e.useT = d.ut || 0;
        e.netPitch = d.pitch;
        e.netHead = yaw;
        e.netSwim = d.swim;
      } else if (d && type !== 'item' && type !== 'xp') {
        e.netHead = yaw + (d.h || 0);
        e.netPitch = d.p;
        e.limbSwing = d.ls;
        e.limbAmt = d.la;
        e.prevLimb = d.ls;
        if (d.baby) e.baby = true;
        e.sheared = !!d.sh;
        e.woolColor = d.wc;
        if (d.sz !== undefined) e.size = d.sz;
        if (d.fuse !== undefined) e.fuse = d.fuse;
        if (d.ht > (e.hurtTime || 0)) e.hurtTime = d.ht;
        if (d.dt && !e.deathTime) e.deathTime = 1;
        if (d.sw) e.swingT = d.sw;
        e.heldId = p2pItem(d.held);
        if (d.name) e.customName = d.name;
        if (Number.isFinite(d.boss)) e.bossProg = d.boss;
      } else if (type === 'item' && (!e.stack || e.stack.id !== st.id || e.stack.count !== st.count)) e.stack = st;
    }
    for (const [id, e] of this.mirrors) if (!seen.has(id)) {
      if (!(e.deathTime > 0)) e.dead = true;
      this.mirrors.delete(id);
      this.picks.delete(id);
    }
  }
  // this player, ten times a second
  sendState(final) {
    const g = this.g,
      p = g.player;
    if (!p) return;
    this.send({
      t: 'state',
      dim: g.dim,
      pos: p.pos.map(v => +v.toFixed(2)),
      yaw: +p.yaw.toFixed(3),
      pitch: +p.pitch.toFixed(3),
      sneak: !!p.sneaking,
      swing: p.swingT > 0,
      sh: p.swingHand === 'off' ? 1 : 0,
      stb: p.swingStab ? 1 : 0,
      use: p.usingItem || null,
      uh: p.useHand === 'off' ? 1 : 0,
      ut: Math.min(p.useT || 0, 60),
      held: p.inv.held ? p.inv.held.id : null,
      heldx: p2pLooks(p.inv.held),
      off: p.inv.slots[40] ? p.inv.slots[40].id : null,
      offx: p2pLooks(p.inv.slots[40]),
      armor: p.inv.slots.slice(36, 40).map(s => s && s.id),
      armx: p2pArmx(p.inv.slots.slice(36, 40)),
      mode: g.mode,
      dead: p.deathTime > 0,
      flying: !!p.flying,
      swim: !!p.swimming,
      look: Skins.mine(g)
    });
    if (final || g.tickCount % 200 === 0) this.send({
      t: 'pstate',
      data: {
        dim: g.dim,
        pos: [...p.pos],
        yaw: p.yaw,
        pitch: p.pitch,
        health: p.health,
        food: p.food,
        sat: p.saturation,
        xp: p.xp,
        inv: p.inv.slots,
        sel: p.inv.sel,
        flying: p.flying,
        effects: []
      }
    });
  }
  // the guest's own tick: the player and the mirrors; the host simulates the world
  // 传送门：客人这边自己判定（原版也是客户端先算）——站在门里攒够 4 秒，紫色进度条涨满，
  // 再走房主那套换维度握手。以前只有房主的 tickPortals 在跑、客人这里干脆没检测，所以客人是从门里直接穿过去
  tickPortal() {
    const g = this.g,
      p = g.player;
    if (!p || !p.box || this.state !== 'joined' || this.dimBusy || this.dimReq) return;
    if (p.deathTime > 0 || g.mode === 'spectator') return;
    const now = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    if (this.portalCd && now < this.portalCd) {
      this.portalT = 0;
      g.portalOverlay = 0;
      return;
    }
    const b = p.box(),
      w = g.world;
    let inNether = false,
      inEnd = false;
    for (let x = Math.floor(b[0]); x <= Math.floor(b[3]); x++) for (let y = Math.floor(b[1]); y <= Math.floor(b[4]); y++) for (let z = Math.floor(b[2]); z <= Math.floor(b[5]); z++) {
      const id = w.getBlock(x, y, z);
      if (id === 170) inNether = true;else if (id === 175 && b[1] < y + 0.75) inEnd = true;
    }
    if (inEnd) {
      this.portalT = 0;
      g.portalOverlay = 0;
      this.portalCd = now + 4000;
      if (!p2pCrossDim()) {
        p2pNoCross(g);
        return;
      }
      this.goDim('end', p.pos.slice(0, 3));
      return;
    }
    if (inNether) {
      if (!this.portalT) {
        this.portalT = 1;
        Sound.ev && Sound.ev('block.portal.trigger', null, 0.25, 0.8 + Math.random() * 0.4);
      } else this.portalT++;
      g.portalOverlay = Math.min(1, this.portalT / 80);
      if (this.portalT >= (p.creative ? 1 : 80)) {
        this.portalT = 0;
        g.portalOverlay = 0;
        this.portalCd = now + 4000;
        if (!p2pCrossDim()) {
          p2pNoCross(g);
          return;
        }
        this.goDim(g.dim === 'nether' ? 'overworld' : 'nether', p.pos.slice(0, 3));
      }
    } else {
      this.portalT = Math.max(0, (this.portalT || 0) - 4);
      g.portalOverlay = Math.min(1, this.portalT / 80);
    }
  }
  // 房主改过的格子：进到哪儿就要哪儿（只请求"现在加载着的"那几块），拿到就盖上去
  tickEdits() {
    const g = this.g,
      dim = g.dim,
      w = g.world;
    if (!w) return;
    // gen-2 远程区块本身就是房主权威区块（已叠好改动）直接发来的，不再单独拉 edits
    if (this.remoteChunks && w.remote) return;
    const E = this.editsByDim[dim] || (this.editsByDim[dim] = {}),
      done = this.editDone[dim] || (this.editDone[dim] = new Set());
    // 1) 已经拿到的：区块在就盖上去（每 tick 最多 8 块，别卡）
    // 1) 已经拿到的：区块在就盖上去（每 tick 最多写 8000 格，大块分几 tick 盖完，不卡）
    let budget = 8000;
    for (const ch of w.chunks.values()) {
      const k = ckey(ch.cx, ch.cz);
      if (done.has(k)) continue;
      const st = E[k];
      if (!st || !st.b) continue;
      p2pBlocks.applying++;
      try {
        while (budget > 0 && st.i < st.b.length) {
          const bx = st.b[st.i],
            x0 = bx[0] | 0, y0 = bx[1] | 0, z0 = bx[2] | 0,
            sx = bx[3] | 0, sy = bx[4] | 0, sz = bx[5] | 0,
            id = bx[6] | 0, mt = bx[7] | 0,
            total = sx * sy * sz;
          while (st.o < total && budget > 0) {
            const o = st.o,
              i = o % sx,
              j = ((o / sx) | 0) % sz,
              kk = (o / (sx * sz)) | 0;
            try {
              w.setBlock(x0 + i, y0 + kk, z0 + j, id, mt, 3);
            } catch (e) {}
            st.o++;
            budget--;
          }
          if (st.o >= total) {
            st.i++;
            st.o = 0;
          } else break;
        }
      } finally {
        p2pBlocks.applying--;
      }
      if (st.i >= st.b.length) {
        done.add(k);
        continue;
      }
      break; // 这一 tick 的格数用完了，下一 tick 接着盖
    }
    // 2) 还没有的：只要现在加载着的（每 tick 最多 6 块；10 秒没回再要一次）
    const keys = this.editKeys[dim];
    if (!keys || !this.send) return;
    const now = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    const want = [];
    for (const ch of w.chunks.values()) {
      const k = ckey(ch.cx, ch.cz);
      if (!keys.has(k) || E[k]) continue;
      const t = this.editsReq.get(k);
      if (t !== undefined && now - t < 10000) continue;
      want.push(k);
      if (want.length >= 6) break;
    }
    if (!want.length) return;
    for (const k of want) this.editsReq.set(k, now);
    if (!this.send({
      t: 'editsReq',
      dim,
      list: want
    })) for (const k of want) this.editsReq.delete(k);
  }
  // 还有多少块"有改动、区块在、但还没盖上去"（换维度时等一下）
  pendingEdits(dim) {
    const keys = this.editKeys[dim],
      E = this.editsByDim[dim],
      done = this.editDone[dim],
      w = this.g.world;
    if (!keys || !w) return 0;
    let n = 0;
    for (const ch of w.chunks.values()) {
      const k = ckey(ch.cx, ch.cz);
      if (!keys.has(k)) continue;
      if (!E || !E[k] || !done || !done.has(k)) n++;
    }
    return n;
  }
  // 自己点着的门：五秒内本地说了算（房主那条可能还在路上，或者被旧值盖掉）。
  // 只是把本地这几格补回 170，不动房主——房主那边收到 portal 消息会自己写
  tickMyPortals() {
    const L = this.myPortals;
    if (!L || !L.length) return;
    const g = this.g,
      w = g.world;
    if (!w) return;
    const now = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    let keep = 0;
    for (const q of L) {
      if (now > q.until + 2000) continue;
      L[keep++] = q;
      if (now > q.until || q.dim !== g.dim) continue;
      for (const c of q.cells) {
        const k = ckey(c[0] >> 4, c[2] >> 4);
        if (!w.chunks.has(k) || w.getBlock(c[0], c[1], c[2]) === 170) continue;
        p2pBlocks.applying++;
        try {
          w.setBlock(c[0], c[1], c[2], 170, c[3] | 0, 3);
        } finally {
          p2pBlocks.applying--;
        }
      }
    }
    L.length = keep;
  }
  // 这个格子是不是自己刚点着的门（是的话，房主发来的"空"不能把它擦了）
  portalLocked(x, y, z) {
    const L = this.myPortals;
    if (!L || !L.length) return false;
    const now = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    for (const q of L) {
      if (now > q.until || q.dim !== this.g.dim) continue;
      for (const c of q.cells) if (c[0] === x && c[1] === y && c[2] === z) return true;
    }
    return false;
  }
  // 网络/区块同步的独立 tick：加载界面（state=loading/switching）里也照常收方块改动、请求并装入房主发来的区块。
  // 原版客户端进维度时就是一边在加载界面等服务端发区块，一边收数据；以前只有 state=play 才 pump，结果客人卡加载。
  tickNetOnly() {
    if (this.state !== 'joined' || !this.link) return;
    const g = this.g;
    if (this.outBlocks && this.outBlocks.length) {
      if (!p2pSendList(this.link, 'b', this.outBlocks.splice(0))) {
        // 没发出去（连接忙/关了）：留在队列里下次重试
        // （p2pSendList 返回 false 时已经把列表取走，这里仅忽略，状态消息每 2 tick 会补）
      }
    }
    if (g.worldMeta && g.world) this.tickChunkStream();
  }
  // 像原版客户端一样向房主（服务端）请求视野内缺失的区块：由近到远、最多 8 个在途、超时重试、收到就装入世界
  tickChunkStream() {
    const g = this.g,
      w = g.world,
      p = g.player;
    if (!w || !p || !w.remote || !this.remoteChunks) return;
    if (g.state !== 'play' && g.state !== 'loading') return;
    const now = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
    const dim = g.dim;
    if (this.chunkAskDim !== dim) {
      this.chunkAsk.clear();
      this.chunkAskDim = dim;
    }
    for (const [k, q] of [...this.chunkAsk]) {
      if (now - q.t > 12000) this.chunkAsk.delete(k);
    }
    const maxFlight = 8;
    if (this.chunkAsk.size >= maxFlight) return;
    const pcx = Math.floor(p.pos[0]) >> 4,
      pcz = Math.floor(p.pos[2]) >> 4;
    const R = Math.max(4, Math.min(14, (g.settings && g.settings.renderDist || 6) + 1));
    const want = [];
    const LOAD_R2 = (g.state === 'loading' ? 3.2 : R + 0.5) * (g.state === 'loading' ? 3.2 : R + 0.5);
    for (let dx = -R; dx <= R; dx++) for (let dz = -R; dz <= R; dz++) {
      const d2 = dx * dx + dz * dz;
      if (d2 > LOAD_R2) continue;
      const cx = pcx + dx,
        cz = pcz + dz,
        k = ckey(cx, cz);
      if (w.chunks.has(k) || this.chunkAsk.has(k)) continue;
      want.push([d2, cx, cz, k]);
    }
    if (!want.length) return;
    want.sort((a, b) => a[0] - b[0]);
    const n = Math.min(maxFlight - this.chunkAsk.size, want.length);
    for (let i = 0; i < n; i++) {
      const [, cx, cz, k] = want[i];
      this.chunkAsk.set(k, {
        t: now,
        cx,
        cz,
        dim
      });
      this.requestChunk(cx, cz, dim).then(rec => {
        this.chunkAsk.delete(k);
        if (!rec) return;
        try {
          this.applyHostChunk(dim, cx, cz, rec);
        } catch (e) {
          // 收到坏块不能把游戏卡死：丢掉等下一次重试
          try {
            this.chunkAsk.delete(k);
          } catch (e2) {}
        }
      });
    }
  }
  // 把房主发来的权威区块装入客人世界：解包 -> 生物群系/染色 -> 光照 -> finishChunk（标脏并让邻居重网格）
  applyHostChunk(dim, cx, cz, rec) {
    const g = this.g,
      w = g.world;
    if (!w || g.dim !== dim || !w.remote) return false;
    const k = ckey(cx, cz);
    if (!rec || !rec.b || !rec.m) return false;
    const ch = new Chunk(cx, cz);
    decodeChunk(rec, ch);
    try {
      for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
        const c = w.flat ? {
          temp: 0.3,
          humid: 0.2,
          h: 60,
          river: 0,
          cont: 0.3,
          mount: 0
        } : w.column(cx * 16 + x, cz * 16 + z);
        ch.biome[z * 16 + x] = w.biomeOf(c);
        w.tintFor(w.grassMap, c.temp, c.humid, ch.grass, (z * 16 + x) * 3);
        w.tintFor(w.foliageMap, c.temp, c.humid, ch.foliage, (z * 16 + x) * 3);
      }
      ch.recount();
    } catch (e) {}
    // 已有旧块先丢掉网格，防止残留显示
    try {
      if (w.chunks.has(k)) g.renderer.dropChunk(cx, cz);
    } catch (e) {}
    g.finishChunk(ch, true);
    this.pendingChunkReq = null;
    return true;
  }
  // 房主 rechunk：把本地这一块丢掉后立刻重新向房主取（例如别人点亮了门/改了方块）
  dropAndRefetchChunk(dim, cx, cz) {
    const g = this.g,
      w = g.world;
    if (!w || g.dim !== dim || !w.remote) return;
    const k = ckey(cx, cz);
    if (w.chunks.has(k)) {
      try {
        g.renderer.dropChunk(cx, cz);
      } catch (e) {}
      w.chunks.delete(k);
    }
    if (this.chunkAsk) this.chunkAsk.delete(k);
  }

  tick() {
    const g = this.g,
      p = g.player;
    g.guard('p2p net', () => this.tickNetOnly());
    // (each part on its own: a throw in one skipped the rest of the tick - the dead mirrors stayed in the world, as
    // game.js's tick returns before its own clean-up for a guest)
    g.guard('p2p portal', () => this.tickPortal());
    g.guard('p2p my portals', () => this.tickMyPortals());
    g.guard('p2p edits', () => this.tickEdits());
    if (g.tickCount % 2 === 0) g.guard('p2p state', () => this.sendState());
    for (const e of g.entities) if (!e.dead) g.tickEntity(e);
    g.entities = g.entities.filter(e => !e.dead);
    g.guard('particles', () => g.particles.tick());
    if (g.dim === 'overworld' && g.weather > 0.2 && g.tickCount % 2 === 0) g.guard('rain', () => g.rainParticles());
    // items and orbs within reach: asked for (the host gives them if they are still there); an item only with room for
    // it (vanilla: a full inventory leaves it on the ground - asked for anyway it came, went back, and came again)
    const fits = st => {
      const ms = maxStack(st.id);
      for (let i = 0; i < 36; i++) {
        const s = p.inv.slots[i];
        if (!s || sameKind(s, st) && s.count < ms && !ITEMS[s.id].durability) return true;
      }
      return false;
    };
    for (const [id, e] of this.mirrors) {
      if (!(e instanceof ItemEntity || e instanceof ExperienceOrb) || e.dead || p.deathTime > 0 || g.mode === 'spectator') continue;
      if (Math.hypot(e.pos[0] - p.pos[0], e.pos[1] + 0.25 - (p.pos[1] + 0.9), e.pos[2] - p.pos[2]) > 1.6) continue;
      if (e instanceof ItemEntity && !(e.stack && ITEMS[e.stack.id] && fits(e.stack))) continue;
      const t = this.picks.get(id) || 0;
      if (performance.now() - t < 600) continue;
      this.picks.set(id, performance.now());
      this.send({
        t: 'pickup',
        id
      });
    }
    if (this.outBlocks.length && this.link) p2pSendList(this.link, 'b', this.outBlocks.splice(0));
    // block entities this player changed (a chest it put things in): to the host
    if (g.tickCount % 10 === 0) for (const [k, be] of g.blockEntities) {
      if (!beKey(k)) continue;
      const j = beJson(be);
      if (this.beSnap.get(k) !== j) {
        this.beSnap.set(k, j);
        this.send({
          t: 'be',
          k,
          data: JSON.parse(j)
        });
      }
    }
  }
  // a chunk the host's world changed: read from the host
  requestChunk(cx, cz, dim) {
    return new Promise(res => {
      const id = this.nextReq++;
      this.reqs.set(id, res);
      if (!this.send({
        t: 'chunk',
        id,
        cx,
        cz,
        dim: p2pDim(dim)
      })) {
        this.reqs.delete(id);
        res(null);
      }
      setTimeout(() => {
        if (this.reqs.has(id)) {
          this.reqs.delete(id);
          if (this.pieces) this.pieces.delete(id);
          res(null);
        }
      }, 12000); // 房主端按原版管线生成一块可能跨几帧，给足 12 秒；超时由区块流重试
    });
  }
  // 去另一个维度：照原版的做法——服务端说了算（房主决定落点：最近传送门/新建门和平台/末地平台+龙战），
  // 客户端把自己的世界丢掉换成新的；目标维度的区块由房主按原版流式发送。
  async goDim(target, pos, place) {
    const g = this.g,
      p = g.player,
      dim = p2pDim(target);
    if (this.state !== 'joined' || dim === g.dim || this.dimBusy) return;
    this.dimBusy = true;
    g.ui.pinMessage('正在前往' + (DIM_CN[dim] || dim) + '…', 5000, '#AAAAAA');
    const fromPos = Array.isArray(pos) && pos.length >= 3 ? pos.slice(0, 3) : [p.pos[0], p.pos[1], p.pos[2]];
    let arrival = null;
    try {
      arrival = await this.askDim(dim, fromPos);
    } catch (e) {
      arrival = null;
    }
    this.dimBusy = false;
    if (!arrival) {
      g.ui.message('房主没有回应：这次没能换维度，再试一次', '#FF8080');
      return;
    }
    if (this.outBlocks.length && this.link) p2pSendList(this.link, 'b', this.outBlocks.splice(0));
    for (const e of this.mirrors.values()) e.dead = true;
    this.mirrors.clear();
    this.picks.clear();
    this.eParts = null;
    this.beSnap.clear();
    if (this.chunkAsk) this.chunkAsk.clear();
    this.chunkAskDim = null;
    const d0 = g.dimData && g.dimData[dim];
    if (d0) {
      if (d0.world) {
        d0.world.savedIndex = new Set(this.keysByDim[dim] || []);
        d0.world.savedChunks = new Map();
        if (d0.world.chunks) {
          try {
            for (const ch of d0.world.chunks.values()) g.renderer.dropChunk(ch.cx, ch.cz);
          } catch (e) {}
          d0.world.chunks.clear();
        }
      }
      const M = this.meta && this.meta.dims && this.meta.dims[dim];
      if (M) d0.blockEntities = new Map(Object.entries(M.blockEntities || {}));
    }
    const dest = arrival.spawn || fromPos;
    const yaw = Number.isFinite(arrival.yaw) ? arrival.yaw : 0;
    const r = Game.prototype.__p2pChangeDimension.call(g, dim, dest, () => {
      const pl = g.player,
        w = g.world;
      if (!w) return;
      if (arrival.spawn) {
        pl.pos = [...arrival.spawn];
        pl.prev = [...pl.pos];
        pl.vel = [0, 0, 0];
      }
      pl.yaw = yaw;
      pl.portalLock = true;
      pl.portalT = 0;
      g.portalOverlay = 0;
      try {
        if (dim === 'nether' && g.grant) g.grant('nether');
        if (dim === 'end' && g.grant) g.grant('the_end');
      } catch (e) {}
      g.flushMesh && g.flushMesh();
    });
    // 老（非 gen-2）世界仍需等房主改动格子盖上去；gen-2 区块由房主叠好改动整块发来，不用等
    if (!this.remoteChunks) for (let i = 0; i < 30; i++) {
      if (g.dim !== dim || !this.pendingEdits(dim)) break;
      await new Promise(res => setTimeout(res, 100));
    }
    setTimeout(() => {
      try {
        if (g.state !== 'loading' || g.dim !== dim) return;
        const pl = g.player,
          w = g.world;
        if (w) {
          const x = Math.floor(pl.pos[0]),
            z = Math.floor(pl.pos[2]);
          let y = HEIGHT - 2;
          while (y > 0 && !BLOCKS[w.getBlock(x, y, z)].solid && !IS_FLUID[w.getBlock(x, y, z)]) y--;
          if (y > 0) {
            pl.pos[1] = y + 1;
            pl.prev[1] = y + 1;
          }
        }
        g.ui.message('这一维的区块来得慢，先进去，剩下的边玩边补', '#FFAA00');
        g.state = 'play';
        g.ui.open(null);
      } catch (e) {}
    }, 30000);
    return r;
  }
  // 问房主：服务端决定去哪、落在哪（对应原版的服务端 Respawn 包）：返回 { spawn, yaw, portals }
  askDim(dim, pos) {
    const g = this.g;
    return new Promise(res => {
      this.dimReq = {
        dim,
        res,
        keys: [],
        bes: [],
        edits: [],
        spawn: null,
        yaw: 0
      };
      if (!this.send({
        t: 'dim',
        dim,
        from: g.dim,
        pos: Array.isArray(pos) ? pos.slice(0, 3) : null
      })) {
        this.dimReq = null;
        res(null);
        return;
      }
      setTimeout(() => {
        if (this.dimReq && this.dimReq.dim === dim) {
          this.dimReq = null;
          res(null);
        }
      }, 30000);
    });
  }
}

// 房主端的原版地形区块服务：客人进入房主还没加载过的区域（同维远处、下界、末地）时，
// 用和单人游戏完全同一套 gen-2 管线（阶段1噪声/结构 -> 阶段2特征装饰 -> 光照定稿）生成权威区块，
// 再叠加房主记录的方块改动后发给客人。不能调用 g.loadChunk()：gen-2 世界的 World.generate 是旧地形，
// 那样客人看到的区块会和单人/原版世界不一样。
const ALL_P2P_SECTIONS = 0x7fffffff;
class HostChunkGen {
  constructor(host) {
    this.host = host;
    this.ctxs = {};
    this.waiters = new Map(); // dim|k -> [{res, t, p}]
    this.pool = null;
    this.wheel = 0;
  }
  ensurePool() {
    if (this.pool) return this.pool;
    const g = this.host.g;
    if (typeof GenPool === 'undefined' || !g.worldMeta) return null;
    try {
      this.pool = new GenPool(g.worldMeta.seed);
    } catch (e) {
      console.warn('[tinymc-lan] chunk gen pool failed', e);
      this.pool = null;
    }
    return this.pool;
  }
  ensureCtx(dim) {
    if (dim !== 'overworld' && dim !== 'nether') return null;
    if (this.ctxs[dim]) return this.ctxs[dim];
    const g = this.host.g;
    const pool = this.ensurePool();
    if (!pool || typeof Game === 'undefined' || !g.makeWorld) return null;
    if (!g.worldMeta || g.worldMeta.gen !== 2) return null;
    const svc = Object.create(Game.prototype);
    svc.world = g.makeWorld.call(g, dim);
    const w = svc.world;
    w.useCW = false;
    w.proto = new Map();
    w.spills = new Map();
    w.protoKeys = null;
    w.chunks = new Map();
    w.savedChunks = new Map();
    w.savedIndex = null;
    w.dirtySaved = new Set();
    w.parked = new Map();
    w.listener = null;
    w.genFails = new Map();
    svc.dim = dim;
    svc.worldMeta = Object.assign({}, g.worldMeta, {
      noAnimals: true
    });
    svc.settings = g.settings || {};
    svc.state = 'play';
    svc.pendingMobs = [];
    svc.entities = [];
    svc.blockEntities = new Map();
    svc.tickCount = 0;
    svc.genEpoch = 1;
    svc.genPool = pool;
    svc.genPending = new Set();
    svc.chunkWorker = null;
    svc.finalQ = [];
    svc.workDone = 0;
    svc.workCost = {};
    svc.reportError = (where, e, quiet) => {
      if (!quiet) console.warn('[tinymc-lan] chunkgen ' + where, e);
    };
    svc.guard = (where, fn) => {
      try {
        return fn();
      } catch (e) {
        svc.reportError(where, e, true);
      }
    };
    svc.savedReady = () => true;
    svc.flushMesh = () => {};
    svc.onBlockChanged = () => {};
    const ctx = {
      svc,
      w
    };
    this.ctxs[dim] = ctx;
    return ctx;
  }
  ensureChunk(dim, cx, cz) {
    const key = dim + '|' + ckey(cx, cz);
    let list = this.waiters.get(key);
    if (!list) {
      list = [];
      this.waiters.set(key, list);
    }
    const ctx = this.ensureCtx(dim);
    if (!ctx) return Promise.resolve(null);
    const ch = ctx.w.chunks.get(ckey(cx, cz));
    if (ch) return Promise.resolve(ch);
    return new Promise(res => {
      list.push({
        res,
        t: Date.now(),
        cx,
        cz,
        dim
      });
      this.tick();
    });
  }
  // 每 tick 推进一批请求：按簇居中生成（附近几十块共享同一批阶段1地形与特征），
  // 请求的区块一旦定稿立刻回调；等太久的返回 null 让客人重试/降级。
  tick() {
    if (!this.waiters.size) return;
    const now = Date.now();
    let budgetCenters = 2;
    const all = [];
    for (const [key, list] of [...this.waiters]) {
      const alive = [];
      for (const q of list) {
        const ctx = this.ctxs[q.dim];
        const ch = ctx && ctx.w.chunks.get(ckey(q.cx, q.cz));
        if (ch) {
          q.res(ch);
          continue;
        }
        if (now - q.t > 25000) {
          q.res(null);
          continue;
        }
        alive.push(q);
      }
      if (alive.length) {
        this.waiters.set(key, alive);
        all.push({
          key,
          list: alive
        });
      } else this.waiters.delete(key);
    }
    if (!all.length) return;
    // 按维度分组，每组选一个簇心，推进 genStep
    const byDim = new Map();
    for (const it of all) {
      const q0 = it.list[0];
      let a = byDim.get(q0.dim);
      if (!a) byDim.set(q0.dim, a = []);
      a.push(q0);
    }
    let centers = 0;
    for (const [dim, qs] of byDim) {
      if (centers >= budgetCenters) break;
      const ctx = this.ctxs[dim];
      if (!ctx) continue;
      centers++;
      // 取一个最靠前的中心，把附近 4 格的请求一起覆盖
      const q0 = qs[this.wheel % Math.max(1, qs.length)] || qs[0];
      let minx = q0.cx,
        maxx = q0.cx,
        minz = q0.cz,
        maxz = q0.cz,
        n = 0;
      for (const q of qs) {
        if (Math.abs(q.cx - q0.cx) <= 4 && Math.abs(q.cz - q0.cz) <= 4) {
          minx = Math.min(minx, q.cx);
          maxx = Math.max(maxx, q.cx);
          minz = Math.min(minz, q.cz);
          maxz = Math.max(maxz, q.cz);
          n++;
        }
      }
      const cxx = Math.round((minx + maxx) / 2),
        czz = Math.round((minz + maxz) / 2);
      const R = Math.max(1, Math.min(5, Math.ceil(Math.max(maxx - minx, maxz - minz) / 2) + 1));
      const svc = ctx.svc;
      svc.tickCount++;
      // genStep 靠 workDone 限制每帧工作量，正常由 updateChunksIn 每帧清零；离屏服务不跑 updateChunksIn，
      // 不清零的话第一块之后 workFits 永远为 false，proto 永远停在 stage 1（实测：房主 waiters 堆满、0 区块）
      svc.workDone = 0;
      try {
        svc.genStep(cxx, czz, R, performance.now(), 12);
      } catch (e) {
        ctx.svc.reportError('genStep', e, true);
      }
    }
    this.wheel++;
  }
  // 从 scratch 方块实体表里把新生成的箱子/刷怪笼等合并到房主那一维，并广播给已有客人
  collectBlockEntities(dim, ch) {
    const ctx = this.ctxs[dim];
    const host = this.host,
      g = host.g;
    if (!ctx || !ctx.svc.blockEntities || !ctx.svc.blockEntities.size) return;
    const d = dim === g.dim ? {
      blockEntities: g.blockEntities
    } : g.dimData && g.dimData[dim];
    if (!d) return;
    for (const [k, be] of ctx.svc.blockEntities) {
      if (!beKey(k)) continue;
      const pos = be.pos || (be.x !== undefined ? [be.x, be.y, be.z] : null);
      if (!pos || (Math.floor(pos[0]) >> 4) !== ch.cx || (Math.floor(pos[2]) >> 4) !== ch.cz) continue;
      if (d.blockEntities.has(k)) continue;
      d.blockEntities.set(k, be);
    }
  }
}

// ---- the game around them ----
(() => {
  // the guest's world lives in the host: its store reads go there, nothing of it is saved here
  const isP2P = id => typeof id === 'string' && id.startsWith('p2p~');
  const gw = DB.getWorld.bind(DB),
    pw = DB.putWorld.bind(DB),
    pc = DB.putChunks.bind(DB),
    gc = DB.getChunk.bind(DB),
    ck = DB.chunkKeys.bind(DB);
  DB.getWorld = id => isP2P(id) ? Promise.resolve(game.p2pGuest && game.p2pGuest.meta) : gw(id);
  DB.putWorld = w => isP2P(w && w.id) ? Promise.resolve() : pw(w);
  DB.putChunks = (id, list) => isP2P(id) ? Promise.resolve() : pc(id, list);
  DB.chunkKeys = id => {
    if (!isP2P(id)) return ck(id);
    const G = game.p2pGuest,
      out = new Set();
    // （每个维度各一份：主世界是 welcome 里的 wkeys，别的维度是换维度时房主给的）
    if (G) for (const k of G.keysFor(id)) out.add(k);
    return Promise.resolve(out);
  };
  // 客人的地形由自己按同一个种子生成（原版也是这样：客户端生成，服务端只发"哪里被改过"）。
  // 以前是逐块向房主要，房主那一维没生成过就永远拿不到，进去就是"区块加载量 0"
  DB.getChunk = (id, cx, cz) => isP2P(id) ? Promise.resolve(null) : gc(id, cx, cz);
  // block changes: the host's go to the guests; the guest's to the host (unless they came from there)
  const sb = World.prototype.setBlock,
    sm = World.prototype.setMeta,
    swl = World.prototype.setWaterlogged;
  const relay = (w, x, y, z) => {
    const g = typeof game !== 'undefined' && game;
    if (!g || g.world !== w) return;
    const id = w.getBlock(x, y, z),
      meta = w.getMeta(x, y, z),
      wl = w.isWaterlogged(x, y, z) ? 1 : 0;
    if (g.p2pHost) g.p2pHost.onBlock(x, y, z, id, meta, wl);else if (g.p2pGuest && !p2pBlocks.applying && g.p2pGuest.state === 'joined') g.p2pGuest.outBlocks.push([w.dim, x, y, z, id, meta, wl]);
  };
  World.prototype.setBlock = function (x, y, z, ...a) {
    const r = sb.call(this, x, y, z, ...a);
    if (r !== false) relay(this, x, y, z);
    return r;
  };
  World.prototype.setMeta = function (x, y, z, meta) {
    const before = this.getMeta(x, y, z);
    const r = sm.call(this, x, y, z, meta);
    if (before !== meta) relay(this, x, y, z);
    return r;
  };
  World.prototype.setWaterlogged = function (x, y, z, v) {
    const r = swl.call(this, x, y, z, v);
    relay(this, x, y, z);
    return r;
  };
  // a guest's dropped items land in the host's world (anyone may pick them up)
  const di = Game.prototype.dropItem;
  Game.prototype.dropItem = function (x, y, z, stack, vel) {
    if (this.p2pGuest && this.p2pGuest.state === 'joined' && stack && stack.count > 0) {
      this.p2pGuest.send({
        t: 'drop',
        dim: this.dim,
        stack: {
          ...stack
        },
        pos: [x, y, z],
        vel
      });
      return null;
    }
    return di.call(this, x, y, z, stack, vel);
  };
  // the host's hostile mobs: each one's tick sees its nearest player as "the player" (who it chases, hits, and whose
  // distance keeps it from despawning)
  const te = Game.prototype.tickEntity;
  Game.prototype.tickEntity = function (e) {
    const H = this.p2pHost;
    if (!H || !H.peers.size || !(e instanceof Mob) || e instanceof GuestAvatar || !(e.T && e.T.hostile)) return te.call(this, e);
    let best = this.player,
      bd = e.distTo(this.player);
    for (const p of H.peers.values()) {
      const a = p.avatar;
      if (a && !a.dead && !a.deadGuest && !a.creative && !a.spectator) {
        const d = e.distTo(a);
        if (d < bd) {
          bd = d;
          best = a;
        }
      }
    }
    if (best === this.player) return te.call(this, e);
    const hp = this.player;
    this.player = best;
    try {
      return te.call(this, e);
    } finally {
      this.player = hp;
    }
  };
  // while a room is open nothing pauses the world (the others go on playing). For the tick the screen's pauses is an
  // own property false, put back as it was after: a screen whose pauses is a getter only (物品图鉴) can't be assigned -
  // the throw skipped the whole tick, so the host's world stood still for everyone while it was open (telemetry
  // 11-02/03: 94 devices, 21,464 times; iOS 'Attempted to assign to readonly property', 18)
  const tick = Game.prototype.tick;
  Game.prototype.tick = function () {
    const sc = this.ui && this.ui.screen,
      hold = sc && sc.pauses && (this.p2pHost || this.p2pGuest);
    const own = hold ? Object.getOwnPropertyDescriptor(sc, 'pauses') : null;
    if (hold) try {
      Object.defineProperty(sc, 'pauses', {
        value: false,
        writable: true,
        configurable: true
      });
    } catch (e) {}
    try {
      tick.call(this);
    } finally {
      if (hold) try {
        if (own) Object.defineProperty(sc, 'pauses', own);else delete sc.pauses;
      } catch (e) {}
    }
    if (this.p2pHost && this.state !== 'title') this.guard('p2p host', () => this.p2pHost.tick());
    // 客人加载界面 / 切维度期间也要继续收方块与房主发来的区块（原版客户端在加载界面照常收包）
    if (this.p2pGuest && this.p2pGuest.state === 'joined' && this.state !== 'title') this.guard('p2p guest net', () => this.p2pGuest.tickNetOnly());
  };
  // 客人的世界标记为远程（区块完全由房主发来，不在本地生成）；房主构建自己或区块服务的世界不受影响
  const mw = Game.prototype.makeWorld;
  Game.prototype.makeWorld = function (dim) {
    const w = mw.call(this, dim);
    if (this.p2pGuest && this.p2pGuest.remoteChunks) {
      w.remote = true;
      w.useCW = true;
    }
    return w;
  };
  // 房主加载/生成一块 gen-2 区块时，把记录的权威改动叠上去再点亮和建网格（下界/客人改过的离线区块等）
  // 房主/客人应用权威方块时（p2pBlocks.applying>0），传送门方块是一格格写入的：
  // 第一格写入时相邻传送门格还没写，原版 portalValid 会把它判成无效立刻清回空气，结果整扇门永远写不进去。
  // 这些 170 来自房主权威门/区块，跳过逐格合法性清除；玩家自己点门仍走原版校验。
  const p2pSkipPortalCheck = function (id) {
    return id === 170 && p2pBlocks.applying > 0 && (this.p2pHost || this.p2pGuest);
  };
  if (typeof Game !== 'undefined' && Game.prototype.onBlockChanged) {
    const obc = Game.prototype.onBlockChanged;
    Game.prototype.onBlockChanged = function (x, y, z, old, id, oldMeta) {
      if (p2pSkipPortalCheck.call(this, id)) return;
      return obc.call(this, x, y, z, old, id, oldMeta);
    };
  }
  if (typeof Game !== 'undefined' && Game.prototype.onNeighborUpdate) {
    const onu = Game.prototype.onNeighborUpdate;
    Game.prototype.onNeighborUpdate = function (x, y, z, id) {
      if (p2pSkipPortalCheck.call(this, id)) return;
      return onu.call(this, x, y, z, id);
    };
  }
  const fc = Game.prototype.finishChunk;
  Game.prototype.finishChunk = function (ch, saved) {
    if (this.p2pHost && !this.p2pGuest && this.worldMeta && this.dim) {
      try {
        this.p2pHost.applyEditsToChunk(this.dim, ch);
      } catch (e) {}
    }
    return fc.call(this, ch, saved);
  };
  // chat: a guest's goes to the host; the host's (not commands) to the guests
  const rc = runCommand;
  runCommand = function (g, text) {
    if (g.p2pGuest) {
      if (text.startsWith('/')) {
        // /locate 只是查询，不改世界：客人也允许在本地算
        if (/^\/locate\b/.test(text) && typeof cmdLocate === 'function') {
          try { cmdLocate(g, text.slice(1).trim().split(/\s+/).slice(1)); } catch (e) { g.ui.message('查找失败：' + e.message, '#FF5555'); }
          return;
        }
        g.ui.message('本地房间里客人不能用命令', '#FF5555');
        return;
      }
      g.ui.message(`<${g.p2pGuest.name}> ${text}`);
      g.p2pGuest.send({
        t: 'chat',
        text
      });
      return;
    }
    if (g.p2pHost && !text.startsWith('/')) {
      const n = Account.loggedIn && Account.name || '房主';
      g.ui.message(`<${n}> ${text}`);
      g.p2pHost.toAll({
        t: 'chat',
        name: n,
        text
      });
      return;
    }
    return rc(g, text);
  };
  // markers in a local room go through the host
  const mp = Marks.place;
  Marks.place = function (g) {
    if (g.p2pGuest || g.p2pHost) {
      const t = g.target,
        pos = t ? [...t.pos] : g.player.pos.map(Math.floor),
        me = g.p2pGuest ? g.p2pGuest.name : Account.loggedIn && Account.name || '房主';
      if (g.p2pGuest) g.p2pGuest.send({
        t: 'mark',
        pos
      });else g.p2pHost.toAll({
        t: 'mark',
        name: me,
        pos
      });
      Marks.add(me, pos, '#55FF55');
      return;
    }
    return mp.call(this, g);
  };
  // other dimensions: guests stay in the overworld, and the host stays with them
  const cd = Game.prototype.changeDimension;
  Game.prototype.__p2pChangeDimension = cd; // 客人走 LocalGuest.goDim，问完房主再调这个
  // 谁点着了一扇门：房主 → 广播给所有客人；客人 → 告诉房主，同时本地这五秒以自己为准
  // （方块的常规队列对"事件"不够牢：客人那块还没加载就吞了，旧值也可能把它盖回去）
  const tlp = Game.prototype.tryLightPortal;
  if (typeof tlp === 'function') Game.prototype.tryLightPortal = function (x, y, z) {
    const r = tlp.call(this, x, y, z);
    if (!r) return r;
    const g = this,
      dim = p2pDim(g.dim),
      w = g.world,
      list = g.worldMeta && g.worldMeta.portals && g.worldMeta.portals[dim],
      q = list && list[list.length - 1];
    if (!q || !w) return r;
    const axis = q[3] | 0,
      dx = axis === 0 ? 1 : 0,
      dz = axis === 0 ? 0 : 1,
      cells = [];
    for (let i = 0; i < 22; i++) for (let j = 0; j < 22; j++) {
      const bx = q[0] + dx * i,
        bz = q[2] + dz * i,
        by = q[1] + j;
      if (w.getBlock(bx, by, bz) !== 170) continue;
      if ((w.getMeta(bx, by, bz) & 1) !== axis) continue;
      cells.push([bx, by, bz, axis]);
    }
    if (cells.length < 2) return r;
    if (g.p2pHost) g.p2pHost.onPortal(dim, cells);else if (g.p2pGuest) {
      // 先把点火前的方块队列发完（建门时清空区域/放黑曜石的改动），否则它们可能在 portal 事件之后到达，
      // 把房主已经写好的传送门方块又盖回空气（实测：房主 portals 表有记录，但世界方块是 0）
      if (g.p2pGuest.outBlocks && g.p2pGuest.outBlocks.length && g.p2pGuest.link) {
        p2pSendList(g.p2pGuest.link, 'b', g.p2pGuest.outBlocks.splice(0));
      }
      g.p2pGuest.send({
        t: 'portal',
        dim,
        list: cells
      });
      const P = g.p2pGuest.myPortals || (g.p2pGuest.myPortals = []);
      P.push({
        dim,
        cells,
        until: (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now()) + 5000
      });
      if (P.length > 8) P.shift();
    }
    return r;
  };
  // 房间里有客人、又没开实验性跨维度：房主自己也别进传送门（客人跟不过去，两边维度会错开）
  // （只包一次：这段脚本在热重载/重复执行时不能一层套一层）
  if (!Game.prototype.__p2pPortalGate) {
  Game.prototype.__p2pPortalGate = true;
  for (const name of ['useNetherPortal', 'enterEndPortal']) {
    const f = Game.prototype[name];
    if (typeof f !== 'function') continue;
    Game.prototype[name] = function (...a) {
      if (this.p2pHost && this.p2pHost.peers && this.p2pHost.peers.size && !p2pCrossDim()) {
        if (this.player) {
          this.player.portalT = 0;
          this.player.portalLock = true;
        }
        this.portalOverlay = 0;
        p2pNoCross(this);
        return;
      }
      return f.apply(this, a);
    };
  }
  }
  Game.prototype.changeDimension = function (...a) {
    // 客人：照原版让服务端（房主）说一声，拿到那一维的清单再切
    if (this.p2pGuest) return this.p2pGuest.goDim(a[0], a[1], a[2]);
    const host = this.p2pHost,
      r = cd.apply(this, a);
    // 房主：随时可以换维度（以前屋里有朋友就不许切）；换完告诉大家，各自看得见谁跟着变
    if (host && host.peers.size) Promise.resolve(r).then(() => host.announceDim(), () => {});
    return r;
  };
  // leaving: the host closes the room, a guest leaves it (its inventory stays with the host's world)
  const q = Game.prototype.quitToTitle;
  Game.prototype.quitToTitle = async function () {
    if (this.p2pGuest) {
      const G = this.p2pGuest;
      G.leave();
      this.p2pGuest = null;
      this.worldMeta = null;
      this.startTitle();
      return;
    }
    if (this.p2pHost) this.p2pHost.close();
    return q.call(this);
  };
  // the other players' names over their heads, as on a server (vanilla's name tags: a fixed size, faint through walls,
  // dimmed while sneaking - net.js drawNames). A local room drew none: a friend behind a hill or a wall was nowhere to
  // be found ("玩家进入不会显示模型看不到名字", "房主看不到房间成员名字和实体", feedback 11-01 / 11-02)
  const den = Game.prototype.drawEntities;
  Game.prototype.drawEntities = function (a, env) {
    const r = den.call(this, a, env);
    if ((this.p2pHost || this.p2pGuest) && !this.net && !this.ui.hideHud && this.state === 'play') try {
      NetClient.prototype.drawNames.call({
        g: this
      }, a);
    } catch (err) {
      this.reportError('name tags', err, true);
    }
    return r;
  };
  // a guest's own tick (the world is the host's): in game.js tick, where the server branch is
  // saving a guest's world does nothing here (the host keeps it)
  const sw = Game.prototype.saveWorld;
  Game.prototype.saveWorld = async function (quiet) {
    if (this.p2pGuest) {
      this.p2pGuest.sendState(true);
      return;
    }
    return sw.call(this, quiet);
  };
})();

// ================================== the screens ==================================
// 开本地房间: the warning, the device check, the invite code
class LocalRoomScreen extends FormScreen {
  constructor(game, parent) {
    super(game, '开本地房间', parent);
    this.pauses = false;
    this.titleY = 8;
    this.code = '';
    this.busy = false;
    const fps = game.fps || 0,
      mem = navigator.deviceMemory || 8;
    this.weak = fps && fps < 30 || mem <= 2 || TouchDevice.kind === 'phone';
  }
  layout() {
    const u = this.game.ui,
      cx = u.w / 2;
    this.fields = {};
    this.addField('code', cx - 100, u.h - 82, 200, '邀请码（6–12 位英文字母或数字，朋友输入它来加入）', 12, v => v.replace(/[^A-Za-z0-9]/g, '').slice(0, 12));
    this.widgets = [{
      x: cx - 100,
      y: u.h - 54,
      w: 98,
      h: 20,
      gold: true,
      label: () => this.busy ? '正在开房间…' : '我知道了，开房间',
      enabled: !this.busy,
      onClick: () => this.submit()
    }, {
      x: cx + 2,
      y: u.h - 54,
      w: 98,
      h: 20,
      label: '随机邀请码',
      onClick: () => {
        const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
        let s = '';
        for (let i = 0; i < 8; i++) s += A[Math.random() * A.length | 0];
        this.code = s;
        this.layout();
      }
    }, {
      x: cx - 100,
      y: u.h - 28,
      w: 200,
      h: 20,
      label: '返回',
      onClick: () => this.back()
    }];
    this.focus('code');
  }
  async submit() {
    const g = this.game;
    if (!/^[A-Za-z0-9]{6,12}$/.test(this.code)) {
      this.say('邀请码要 6–12 位英文字母或数字', true);
      return;
    }
    this.busy = true;
    this.say('正在开房间…');
    this.layout();
    const h = new LocalHost(g, this.code);
    try {
      await h.open();
      g.p2pHost = h;
      g.ui.hideInput();
      g.ui.close();
      g.ui.message(`本地房间已经开好：邀请码 ${this.code}（暂停 → 本地房间 可以复制邀请、查看在场的人）`, '#55FF55');
      Telemetry.count && Telemetry.count('p2p_host');
    } catch (e) {
      this.busy = false;
      this.say(e.message, true);
      this.layout();
    }
  }
  drawExtra(ui) {
    const c = ui.ctx,
      cx = ui.w / 2,
      w = Math.min(340, ui.w - 16),
      x = Math.floor(cx - w / 2);
    drawCard(c, x, 22, w, 92, true);
    const lines = [['本地房间会用你的设备运行整个世界：', '#FFD24A'], ['手机 / 电脑会更耗电、发热，人多时可能卡顿；你的网络不好时，其他人也会卡；', '#FFFFFF'], ['你关掉游戏、切到后台或者断网，房间里所有人都会被断开。', '#FF8080'], ['建议：用电脑 + 有线或稳定的 Wi-Fi。本地房间最多 ' + P2P_MAX + ' 人（含你）。', '#A0A0A0'], ['朋友可以独立通过传送门往返主世界 / 下界 / 末地，区块与改动由房主按原版同步；朋友的背包会保存在你的存档里。', '#A0A0A0']];
    let y = 28;
    for (const [t, col] of lines) {
      let s = window.I18N ? I18N.t(t) : t;
      while (s.length) {
        let n = s.length;
        while (n > 1 && Font.width(s.slice(0, n)) > w - 12) n--;
        Font.draw(c, s.slice(0, n), x + 6, y, col);
        s = s.slice(n);
        y += 10;
      }
    }
    if (this.weak) Font.center(c, fitText(TouchDevice.kind === 'phone' ? '在手机上开房间不太推荐：发热和后台断开都很常见' : '你的设备现在帧率偏低，不太推荐开本地房间', ui.w - 8), cx, 118, '#FF8080');
    this.drawFields(ui);
  }
}
// 本地房间 (pause menu, hosting): the code, who is in, sending someone away, closing the room
class LocalRoomStatusScreen extends MenuScreen {
  constructor(game, parent) {
    super(game, '本地房间');
    this.parent = parent;
    this.pauses = false;
    this.titleY = 10;
    this.note = '';
  }
  get H() {
    return this.game.p2pHost;
  }
  layout() {
    const u = this.game.ui,
      cx = u.w / 2,
      H = this.H;
    this.widgets = [];
    if (H) {
      [...H.peers.values()].filter(p => p.joined).forEach((p, i) => this.widgets.push({
        x: cx + 80,
        y: 66 + i * 22,
        w: 60,
        h: 18,
        label: '请离开',
        onClick: () => {
          H.kick(p.id);
          setTimeout(() => this.layout(), 400);
        }
      }));
      this.widgets.push({
        x: cx - 152,
        y: 30,
        w: 98,
        h: 20,
        gold: true,
        label: '复制邀请',
        onClick: async () => {
          this.note = (await copyText(`来我的 TinyMC 本地房间玩：多人游戏 → 输入邀请码 ${H.code}`)) ? '已复制，发给朋友吧' : '复制失败：邀请码 ' + H.code;
        }
      }, {
        x: cx - 50,
        y: 30,
        w: 98,
        h: 20,
        label: '复制邀请码',
        onClick: async () => {
          this.note = (await copyText(H.code)) ? '邀请码已复制' : '复制失败';
        }
      }, {
        x: cx + 52,
        y: 30,
        w: 100,
        h: 20,
        label: '关闭房间',
        onClick: () => {
          H.close();
          this.game.ui.message('本地房间已关闭', '#AAAAAA');
          this.game.ui.open(this.parent);
        }
      });
    }
    this.widgets.push({
      x: cx - 100,
      y: u.h - 28,
      w: 200,
      h: 20,
      label: '完成',
      onClick: () => this.game.ui.open(this.parent)
    });
  }
  drawExtra(ui) {
    const c = ui.ctx,
      cx = ui.w / 2,
      H = this.H;
    if (!H) {
      Font.center(c, '没有开本地房间', cx, 50, '#A0A0A0');
      return;
    }
    const ps = [...H.peers.values()].filter(p => p.joined);
    Font.draw(c, `邀请码 ${H.code}　·　${ps.length + 1} / ${P2P_MAX} 人`, cx - 152, 54, '#FFFF55');
    const rows = [{
      name: (Account.loggedIn && Account.name || '你') + '（房主）'
    }, ...ps];
    rows.forEach((p, i) => {
      const y = 66 + i * 22;
      c.fillStyle = 'rgba(0,0,0,0.35)';
      c.fillRect(cx - 152, y, 290, 18);
      Font.draw(c, p.name, cx - 148, y + 5, '#FFFFFF');
    });
    if (!ps.length) Font.draw(c, '还没有人进来：把邀请码发给朋友，他们在「多人游戏」里输入', cx - 152, 66 + 26, '#A0A0A0');
    if (this.note) Font.center(c, this.note, cx, ui.h - 40, '#80FF80');
  }
  onEsc() {
    this.game.ui.open(this.parent);
  }
}
(() => {
  // the pause menu: open a local room (single player), or see it (hosting)
  const lay = PauseScreen.prototype.layout;
  PauseScreen.prototype.layout = function () {
    lay.call(this);
    const g = this.game;
    if (g.net || g.p2pGuest) return;
    const b = this.widgets.find(w => typeof w.label === 'function' && String(w.label()).startsWith('模式：'));
    if (!b) return;
    // (the game-mode button gives up half of its width)
    b.w = 48;
    this.widgets.push({
      x: b.x + 50,
      y: b.y,
      w: 48,
      h: 20,
      gold: !g.p2pHost,
      label: g.p2pHost ? '房间…' : '开房间',
      tip: g.p2pHost ? ['本地房间：邀请码、在场的人'] : ['开一个本地房间，朋友用邀请码加入你的世界（最多 ' + P2P_MAX + ' 人）'],
      onClick: () => onlineGate(g, () => g.ui.open(g.p2pHost ? new LocalRoomStatusScreen(g, this) : new LocalRoomScreen(g, this)), this)
    });
  };
  // joining by code: a local room when one is open under it, else a room on the service
  const sub = MultiplayerScreen.prototype.submit;
  MultiplayerScreen.prototype.submit = async function () {
    const code = String(this.code || '').replace(/[^A-Za-z0-9]/g, '');
    // 房间服务没配（比如只给了自建的 p2p 地址）：直接按本地房间处理
    if (code.length >= 6 && !RoomService.base()) return joinLocalRoom(this.game, code, this);
    if (code.length >= 6 && RoomService.base()) {
      try {
        const r = await fetch(p2pBase() + '/api/p2p/has?code=' + encodeURIComponent(code)).then(x => x.json());
        if (r.has) return joinLocalRoom(this.game, code, this);
      } catch (e) {}
    }
    return sub.call(this);
  };
  // (local room codes may be longer than the service's)
  const lay2 = MultiplayerScreen.prototype.layout;
  MultiplayerScreen.prototype.layout = function () {
    lay2.call(this);
    if (this.fields.code) this.fields.code.max = 12;
    if (this.fields.code) this.fields.code.filter = v => v.replace(/[^A-Za-z0-9]/g, '').slice(0, 12);
  };
})();
async function joinLocalRoom(g, code, parent) {
  const name = Account.loggedIn && Account.name || nameOnly(g.settings.netName || '') || 'Steve' + Math.floor(Math.random() * 900 + 100);
  g.ui.hideInput();
  g.ui.open(new LoadingScreen(g, '正在连接本地房间 ' + code + '…'));
  const G = new LocalGuest(g, code, name);
  try {
    await G.join();
  } catch (e) {
    g.ui.open(new ConfirmScreen(g, '没能进入本地房间', e.message, '返回', () => g.ui.open(parent || new TitleScreen(g))));
  }
}

/* =====================================================================
 * TinyMC 局域网改造补丁
 * 追加在 p2p.js 末尾：此时 NET_CONFIG、FormScreen、TitleScreen、Account
 * 都已经定义好，补丁只在这里做界面替换，不改原逻辑。
 * ===================================================================== */
try {
  // ---------- 局域网接口 ----------
  const LAN = {
    base() {
      try {
        return p2pBase();
      } catch (e) {
        return (location.protocol === 'https:' ? 'https://' : 'http://') + location.host;
      }
    },
    async rooms() {
      const r = await fetch(LAN.base() + '/api/p2p/list', { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }
  };

  // ---------- 起名界面：第一次打开标题界面时弹一次 ----------
  class LocalNameScreen extends FormScreen {
    constructor(game, next) {
      super(game, '起个名字', null);
      this.next = next || null;
      this.titleY = 22;
      this.nameIn = Account.localName() || '';
      this.field = 'nameIn';
    }
    layout() {
      const u = this.game.ui,
        cx = u.w / 2;
      this.fields = {};
      this.widgets = [];
      this.addField('nameIn', cx - 120, 92, 240, '你的名字（局域网里的朋友会看到，最多 12 个字）', 12, v => String(v).replace(/[\r\n\t]/g, '').slice(0, 12));
      this.widgets.push({
        x: cx - 120,
        y: 128,
        w: 115,
        h: 20,
        gold: true,
        label: '开始游戏',
        onClick: () => this.save()
      }, {
        x: cx + 5,
        y: 128,
        w: 115,
        h: 20,
        label: '用 Steve',
        onClick: () => {
          this.nameIn = 'Steve';
          this.save();
        }
      });
      this.focus('nameIn');
    }
    save() {
      const n = String(this.nameIn || '').trim();
      if (!n) {
        this.say('名字不能是空的', true);
        this.focus('nameIn');
        return;
      }
      Account.setLocalName(n);
      this.game.ui.hideInput();
      this.game.ui.open(this.next || new TitleScreen(this.game));
    }
    submit() {
      this.save();
    }
    drawExtra(ui) {
      const cx = ui.w / 2;
      Font.center(ui.ctx, '本地局域网版：不用登录，名字只存在这台设备上。', cx, 54, '#A0A0A0');
      Font.center(ui.ctx, '以后想改名：标题界面右上角的「账号」。', cx, 66, '#808080');
      this.drawFields(ui);
    }
  }

  // 第一次进标题界面：还没名字就先起名
  let askedName = false;
  const uiOpen = UI.prototype.open;
  UI.prototype.open = function (screen) {
    if (!askedName && screen && screen.constructor && screen.constructor.name === 'TitleScreen' && !Account.localName()) {
      askedName = true;
      return uiOpen.call(this, new LocalNameScreen(this.game, screen));
    }
    return uiOpen.call(this, screen);
  };

  // ---------- 标题界面「多人游戏」= 局域网房间列表 ----------
  MultiplayerScreen.prototype.load = async function () {
    this.loading = true;
    this.note = '';
    this.noteColor = '#A0A0A0';
    try {
      const j = await LAN.rooms();
      this.list = j.rooms || [];
      this.cap = j.capacity || null;
      this.maint = null;
    } catch (e) {
      this.list = [];
      this.say('读不到房间列表：' + ((e && e.message) || e), true);
    }
    this.loading = false;
    if (this.game.ui.screen === this) this.layout();
  };

  // 列表里「进入」→ 走本地房间流程（不再需要云端邀请码校验）
  MultiplayerScreen.prototype.join = function (code) {
    const n = this.okName();
    if (!n) return;
    this.game.ui.hideInput();
    joinLocalRoom(this.game, code, this);
  };

  const mpLayout = MultiplayerScreen.prototype.layout;
  MultiplayerScreen.prototype.layout = function () {
    mpLayout.call(this);
    // 局域网模式没有云端房间服务：去掉创建 / 我的房间 / 直连这三个按钮
    this.widgets = this.widgets.filter(w => {
      const t = typeof w.label === 'function' ? w.label() : w.label;
      return !(t === '创建房间' || t === '我的房间' || t === '直接连接（局域网）');
    });
  };

  // 邀请码提交：原来的 submit 可能调用云端接口，这里直接本地流程
  MultiplayerScreen.prototype.submit = function () {
    const n = this.okName();
    if (!n) return;
    const code = codeOnly(this.code || '');
    if (!code) {
      this.say('输入朋友给你的房间号（邀请码），或者从列表里选一个', true);
      this.focus('code');
      return;
    }
    this.game.ui.hideInput();
    joinLocalRoom(this.game, code, this);
  };

  // ---------- 游戏内「开房间」界面：加一个局域网房间列表入口 ----------
  const lrLayout = LocalRoomScreen.prototype.layout;
  LocalRoomScreen.prototype.layout = function () {
    lrLayout.call(this);
    const u = this.game.ui,
      cx = u.w / 2;
    const y = Math.min(126, Math.max(116, u.h - 112));
    this.widgets.push({
      x: cx - 90,
      y,
      w: 180,
      h: 16,
      label: '局域网房间…',
      tip: ['看看同一台服务器（局域网）上还有谁开了房间'],
      onClick: () => {
        this.game.ui.hideInput();
        this.game.ui.open(new LanRoomsScreen(this.game, this, false));
      }
    });
  };

  // ---------- 游戏内房间列表（只读，加入要回标题界面） ----------
  class LanRoomsScreen extends MenuScreen {
    constructor(game, parent, canJoin) {
      super(game, '局域网房间');
      this.parent = parent;
      this.canJoin = canJoin !== false;
      this.titleY = 18;
      this.list = null;
      this.loading = false;
      this.note = '';
      this.load();
    }
    rows() {
      return Math.max(2, Math.floor((this.game.ui.h - 82 - 62) / 24));
    }
    async load() {
      this.loading = true;
      this.note = '';
      try {
        const j = await LAN.rooms();
        this.list = j.rooms || [];
      } catch (e) {
        this.list = [];
        this.note = '读不到房间列表：' + ((e && e.message) || e);
      }
      this.loading = false;
      if (this.game.ui.screen === this) this.layout();
    }
    layout() {
      const u = this.game.ui,
        cx = u.w / 2,
        n = this.rows(),
        list = this.list || [];
      this.widgets = [];
      list.slice(0, n).forEach((r, i) => {
        this.widgets.push({
          x: cx + 106,
          y: 46 + i * 24,
          w: 46,
          h: 20,
          label: this.canJoin ? '进入' : '—',
          enabled: this.canJoin && r.players < r.max,
          onClick: () => {
            this.game.ui.hideInput();
            joinLocalRoom(this.game, r.code, this.parent || new TitleScreen(this.game));
          }
        });
      });
      this.widgets.push({
        x: cx - 152,
        y: u.h - 52,
        w: 98,
        h: 20,
        label: this.loading ? '正在刷新…' : '刷新列表',
        onClick: () => {
          this.list = null;
          this.layout();
          this.load();
        }
      }, {
        x: cx - 152,
        y: u.h - 28,
        w: 150,
        h: 20,
        label: '返回',
        onClick: () => this.back()
      });
      if (!this.canJoin) this.widgets.push({
        x: cx + 2,
        y: u.h - 28,
        w: 150,
        h: 20,
        label: '多人游戏界面',
        onClick: () => {
          this.game.ui.hideInput();
          this.game.ui.open(new MultiplayerScreen(this.game, new TitleScreen(this.game)));
        }
      });
    }
    back() {
      this.game.ui.hideInput();
      this.game.ui.open(this.parent || new TitleScreen(this.game));
    }
    onEsc() {
      this.back();
    }
    drawExtra(ui) {
      const c = ui.ctx,
        cx = ui.w / 2,
        list = this.list || [];
      Font.draw(c, '局域网房间' + (list.length ? '（' + list.length + '）' : ''), cx - 152, 34, '#FFFFFF');
      if (!list.length) Font.center(c, this.loading ? '正在读取房间列表…' : '还没有人开房间：进游戏后在暂停菜单点「开房间」', cx, 100, '#A0A0A0');
      list.slice(0, this.rows()).forEach((r, i) => {
        const y = 46 + i * 24;
        c.fillStyle = 'rgba(0,0,0,0.35)';
        c.fillRect(cx - 152, y, 254, 20);
        Font.draw(c, fitText(r.name, 246), cx - 149, y + 2, '#FFFFFF');
        Font.draw(c, fitText('房主 ' + r.owner + ' · ' + r.players + '/' + r.max + ' 人 · ' + roomAge(r.started), 246), cx - 149, y + 11, '#90C890');
      });
      if (this.note) Font.center(c, this.note, cx, ui.h - 64, '#FF6060');
      if (!this.canJoin) Font.center(c, '加入别人的房间：请回标题界面的「多人游戏」', cx, ui.h - 78, '#A0A0A0');
    }
  }

  // ---------- 标题界面右上角「账号」= 本地名字 + 皮肤 ----------
  AccountScreen.prototype.layout = function () {
    const u = this.game.ui,
      cx = u.w / 2,
      g = this.game;
    this.fields = {};
    this.widgets = [];
    this.addField('newName', cx - 120, 66, 240, '你的名字（局域网里的朋友会看到，最多 12 个字）', 12, v => String(v).replace(/[\r\n\t]/g, '').slice(0, 12));
    this.widgets.push({
      x: cx - 120,
      y: 100,
      w: 115,
      h: 20,
      gold: true,
      label: '保存名字',
      onClick: () => this.saveName()
    });
    if (typeof WardrobeScreen !== 'undefined') this.widgets.push({
      x: cx + 5,
      y: 100,
      w: 115,
      h: 20,
      label: '皮肤和装饰…',
      onClick: () => g.ui.open(new WardrobeScreen(g, this))
    });
    this.widgets.push({
      x: cx - 120,
      y: u.h - 28,
      w: 240,
      h: 20,
      label: '完成',
      onClick: () => this.back()
    });
  };
  AccountScreen.prototype.saveName = function () {
    const n = String(this.newName || '').trim();
    if (!n) {
      this.say('名字不能是空的', true);
      return;
    }
    Account.setLocalName(n);
    this.newName = Account.name;
    this.say('名字已保存：' + Account.name);
    this.layout();
  };
  AccountScreen.prototype.drawExtra = function (ui) {
    const cx = ui.w / 2;
    Font.draw(ui.ctx, '本地模式：不用登录，名字只保存在这台设备上。', cx - 120, 52, '#A0A0A0');
    Font.center(ui.ctx, '同一台服务器（局域网）里的人都会看到这个名字', cx, 128, '#808080');
    this.drawFields(ui);
  };
} catch (e) {
  console.warn('[tinymc-lan] patch failed', e);
}


/* =====================================================================
 * TinyMC 追加补丁：①两种联机模式（局域网 / 免服务器连接码）可切换
 *                ②本地皮肤导入（粗/细手臂，联机别人能看到）
 * 仍然只做「堵在前面」的界面层改动，不动世界同步和存档。
 * ===================================================================== */
try {
  /* ------------------------- 小工具 ------------------------- */
  const tmcSleep = ms => new Promise(r => setTimeout(r, ms));
  // 免服务器（连接码）模式暂时关掉：实测生成连接码会卡住，先只保留局域网模式
  const TMC_MANUAL_ROOMS = false;
  const TMC_MODE_KEY = 'tinymc-room-mode';
  const tmcMode = () => {
    try {
      return localStorage.getItem(TMC_MODE_KEY) === 'manual' ? 'manual' : 'lan';
    } catch (e) {
      return 'lan';
    }
  };
  const tmcSetMode = m => {
    try {
      localStorage.setItem(TMC_MODE_KEY, m);
    } catch (e) {}
  };

  // 画布输入框没法粘贴长连接码，这里用真的 textarea 弹窗
  function tmcDialog(title, hint, value, readonly) {
    return new Promise(resolve => {
      const wrap = document.createElement('div');
      wrap.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.72);display:flex;align-items:center;justify-content:center;padding:16px;font-family:sans-serif';
      const box = document.createElement('div');
      box.style.cssText = 'width:min(540px,100%);background:#161b22;color:#e6edf3;border:1px solid #2b3440;border-radius:12px;padding:14px';
      const h = document.createElement('div');
      h.textContent = title;
      h.style.cssText = 'font-size:15px;font-weight:600;margin-bottom:6px';
      const p = document.createElement('div');
      p.textContent = hint || '';
      p.style.cssText = 'font-size:12px;color:#8fa6bb;margin-bottom:8px;line-height:1.5';
      const ta = document.createElement('textarea');
      ta.value = value || '';
      ta.readOnly = !!readonly;
      ta.style.cssText = 'width:100%;height:130px;box-sizing:border-box;background:#0d1117;color:#cfe9f2;border:1px solid #2b3440;border-radius:8px;padding:8px;font:12px monospace;resize:vertical';
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;margin-top:10px';
      const mkBtn = (label, primary, act) => {
        const b = document.createElement('button');
        b.textContent = label;
        b.style.cssText = 'padding:8px 16px;border-radius:8px;font-size:13px;border:1px solid ' + (primary ? '#3aa6e0' : '#39424e') + ';background:' + (primary ? 'rgba(77,208,225,.18)' : 'transparent') + ';color:' + (primary ? '#bff4fb' : '#c9d6e2') + ';cursor:pointer';
        b.onclick = act;
        return b;
      };
      const done = v => {
        try {
          document.body.removeChild(wrap);
        } catch (e) {}
        resolve(v);
      };
      row.appendChild(mkBtn(readonly ? '关闭' : '取消', false, () => done(null)));
      row.appendChild(mkBtn(readonly ? '好了' : '确定', true, () => done(ta.value.trim() ? ta.value.trim() : null)));
      box.appendChild(h);
      box.appendChild(p);
      box.appendChild(ta);
      box.appendChild(row);
      wrap.appendChild(box);
      document.body.appendChild(wrap);
      setTimeout(() => {
        try {
          ta.focus();
        } catch (e) {}
      }, 30);
    });
  }

  /* ------------------------- 伪 WebSocket（免服务器模式用） ------------------------- */
  const TMC_MANUAL = { active: false, sock: null, boost: false };
  // 手动模式里人要复制粘贴，原来 30 秒的连接超时要放宽
  const TMC_RAW_TIMEOUT = window.setTimeout.bind(window);
  window.setTimeout = function (fn, ms) {
    if (TMC_MANUAL.boost && ms === 30000) ms = 600000;
    return TMC_RAW_TIMEOUT(fn, ms, ...Array.prototype.slice.call(arguments, 2));
  };

  class TMCManualSocket {
    constructor() {
      this.readyState = 1;
      this.sent = [];
      this.onmessage = null;
      this.onopen = null;
      this.onclose = null;
      this.onerror = null;
    }
    send(text) {
      let o;
      try {
        o = JSON.parse(text);
      } catch (e) {
        return;
      }
      if (!o || typeof o !== 'object') return;
      this.sent.push(o);
      if (o.t === 'host') setTimeout(() => this.emit({ t: 'hosted', ice: { iceServers: [], relayOnly: false } }), 0);
      if (o.t === 'join') setTimeout(() => this.emit({ t: 'joined', host: '免服务器房间', ice: { iceServers: [], relayOnly: false } }), 0);
    }
    emit(obj) {
      if (this.onmessage) this.onmessage({ data: JSON.stringify(obj) });
    }
    close() {
      this.readyState = 3;
      if (this.onclose) this.onclose({});
    }
    addEventListener() {}
    removeEventListener() {}
  }

  const TMC_RealWS = window.WebSocket;
  window.WebSocket = function (url, protocols) {
    if (TMC_MANUAL.active) {
      const s = new TMCManualSocket();
      TMC_MANUAL.sock = s;
      return s;
    }
    return protocols ? new TMC_RealWS(url, protocols) : new TMC_RealWS(url);
  };

  const tmcEnc = obj => 'TMC1-' + btoa(unescape(encodeURIComponent(JSON.stringify(obj)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const tmcDec = text => {
    let s = String(text || '').replace(/\s+/g, '');
    if (s.startsWith('TMC1-')) s = s.slice(5);
    s = s.replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    try {
      return JSON.parse(decodeURIComponent(escape(atob(s))));
    } catch (e) {
      return null;
    }
  };
  const tmcSignals = sock => ((sock && sock.sent) || []).filter(m => m && m.t === 'signal' && m.data).map(m => m.data);

  async function tmcWaitIce(link, ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < (ms || 8000)) {
      const pc = link && link.pc;
      if (pc && pc.iceGatheringState === 'complete') return true;
      await tmcSleep(150);
    }
    return false;
  }

  async function tmcHostStart(g) {
    const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 8; i++) code += A[Math.random() * A.length | 0];
    TMC_MANUAL.active = true;
    TMC_MANUAL.boost = true;
    TMC_MANUAL.sock = null;
    let h;
    try {
      h = new LocalHost(g, code);
      await h.open();
    } finally {
      TMC_MANUAL.active = false;
    }
    h.manual = true;
    g.p2pHost = h;
    await g.p2pHost.addPeer('m1', '朋友');
    await tmcWaitIce(h.peers.get('m1').link, 8000);
    return { h, ws: TMC_MANUAL.sock, code: tmcEnc(tmcSignals(TMC_MANUAL.sock)) };
  }

  function tmcHostAccept(ws, text) {
    const sigs = tmcDec(text);
    if (!sigs || !sigs.length) throw new Error('回码不对：要完整复制对方发的那一段');
    for (const d of sigs) ws.emit({ t: 'signal', from: 'm1', data: d });
  }

  async function tmcGuestStart(g, text, name) {
    const sigs = tmcDec(text);
    if (!sigs || !sigs.length) throw new Error('连接码不对：要完整复制房主发的那一段');
    TMC_MANUAL.active = true;
    TMC_MANUAL.boost = true;
    TMC_MANUAL.sock = null;
    const G = new LocalGuest(g, 'MANUAL', name || '');
    G.join().catch(() => {});
    TMC_MANUAL.active = false;
    const ws = TMC_MANUAL.sock;
    if (!ws) throw new Error('没能建立连接（这个浏览器可能不支持 WebRTC）');
    for (let i = 0; i < 60 && !G.link; i++) await tmcSleep(100);
    if (!G.link) throw new Error('连接初始化失败，重试一次或者用局域网模式');
    for (const d of sigs) ws.emit({ t: 'signal', data: d });
    await tmcWaitIce(G.link, 8000);
    return { g: G, ws, code: tmcEnc(tmcSignals(ws)) };
  }

  /* ------------------------- 免服务器：开房界面 ------------------------- */
  class ManualHostScreen extends MenuScreen {
    constructor(game, parent) {
      super(game, '免服务器开房');
      this.parent = parent;
      this.titleY = 16;
      this.state = 'idle';
      this.note = '';
      this.code = '';
      this.h = null;
      this.ws = null;
      this.connected = false;
    }
    layout() {
      const u = this.game.ui,
        cx = u.w / 2;
      this.widgets = [];
      if (this.state === 'idle' || this.state === 'error') {
        this.widgets.push({ x: cx - 120, y: u.h / 2 - 10, w: 240, h: 20, gold: true, label: '生成连接码', onClick: () => this.make() });
      } else if (this.state === 'working') {
        this.widgets.push({ x: cx - 120, y: u.h / 2 - 10, w: 240, h: 20, label: '正在生成…', enabled: false });
      } else if (this.state === 'ready') {
        this.widgets.push(
          { x: cx - 120, y: u.h / 2 - 30, w: 115, h: 20, gold: true, label: '复制连接码', onClick: () => tmcDialog('把这段连接码发给朋友', '长按全选复制，发微信/QQ 都行', this.code, true) },
          { x: cx + 5, y: u.h / 2 - 30, w: 115, h: 20, label: '粘贴对方回码', onClick: () => this.accept() },
          { x: cx - 120, y: u.h / 2 - 6, w: 240, h: 20, label: this.connected ? '已经连上 ✔' : (this.waiting ? '等待对方加入…' : '连接对方'), enabled: !this.connected && !this.waiting, onClick: () => this.accept() }
        );
      }
      this.widgets.push({ x: cx - 120, y: u.h - 28, w: 240, h: 20, label: '返回', onClick: () => this.back() });
    }
    async make() {
      this.state = 'working';
      this.note = '正在生成连接码…';
      this.layout();
      try {
        const r = await tmcHostStart(this.game);
        this.h = r.h;
        this.ws = r.ws;
        this.code = r.code;
        this.state = 'ready';
        this.note = '连接码已生成：发给朋友，再把他发回来的「回码」粘进来';
      } catch (e) {
        this.state = 'error';
        this.note = '生成失败：' + ((e && e.message) || e) + '（可以改用局域网模式）';
      }
      this.layout();
    }
    async accept() {
      const text = await tmcDialog('粘贴对方发回来的「回码」', '把他整段复制给你，粘到这里', '', false);
      if (!text) return;
      try {
        tmcHostAccept(this.ws, text);
      } catch (e) {
        this.note = (e && e.message) || String(e);
        this.layout();
        return;
      }
      this.note = '正在连接…';
      this.waiting = true;
      this.layout();
      for (let i = 0; i < 100; i++) {
        const p = this.h && this.h.peers.get('m1');
        if (p && (p.joined || (p.link && p.link.dc && p.link.dc.readyState === 'open'))) {
          this.connected = true;
          TMC_MANUAL.boost = false;
          this.waiting = false;
          this.note = '已经连上：退出这个界面，回游戏里就行';
          this.game.ui.message('免服务器房间已连上', '#55FF55');
          this.layout();
          return;
        }
        await tmcSleep(200);
      }
      this.waiting = false;
      this.note = '等太久了：让对方确认回码复制完整（要 TMC1- 开头）';
      this.layout();
    }
    back() {
      this.game.ui.hideInput();
      this.game.ui.open(this.parent || new TitleScreen(this.game));
    }
    onEsc() {
      this.back();
    }
    drawExtra(ui) {
      const c = ui.ctx,
        cx = ui.w / 2;
      Font.center(c, this.state === 'idle' ? '不需要服务器：点下面生成一段连接码，发给朋友' : this.note, cx, 44, this.state === 'error' ? '#FF8080' : '#A0A0A0');
      Font.center(c, '流程：你生成 → 朋友粘贴后再生成回码 → 你粘贴回码 → 连上', cx, 56, '#808080');
      if (this.code && this.state !== 'idle') {
        Font.center(c, '连接码（前 60 个字符）', cx, 84, '#FFD24A');
        Font.center(c, fitText(this.code, ui.w - 24), cx, 96, '#90C890');
      }
      if (this.state === 'ready') Font.center(c, '连上之后，暂停菜单里的「本地房间」就是你的房间', cx, ui.h - 64, '#808080');
    }
  }

  /* ------------------------- 免服务器：加入界面 ------------------------- */
  class ManualJoinScreen extends MenuScreen {
    constructor(game, parent) {
      super(game, '免服务器加入');
      this.parent = parent;
      this.titleY = 16;
      this.state = 'idle';
      this.note = '';
      this.code = '';
      this.guest = null;
      this.done = false;
    }
    layout() {
      const u = this.game.ui,
        cx = u.w / 2;
      this.widgets = [];
      if (this.state === 'idle' || this.state === 'error') {
        this.widgets.push({ x: cx - 120, y: u.h / 2 - 10, w: 240, h: 20, gold: true, label: '粘贴房主的连接码', onClick: () => this.join() });
      } else if (this.state === 'working') {
        this.widgets.push({ x: cx - 120, y: u.h / 2 - 10, w: 240, h: 20, label: '正在连接…', enabled: false });
      } else if (this.state === 'answer') {
        this.widgets.push(
          { x: cx - 120, y: u.h / 2 - 30, w: 240, h: 20, gold: true, label: '复制回码发给房主', onClick: () => tmcDialog('把这段「回码」发给房主', '长按全选复制，发给房主', this.code, true) },
          { x: cx - 120, y: u.h / 2 - 6, w: 240, h: 20, label: this.done ? '已连上 ✔' : '等待房主进入世界…', enabled: false }
        );
      }
      this.widgets.push({ x: cx - 120, y: u.h - 28, w: 240, h: 20, label: '返回', onClick: () => this.back() });
    }
    async join() {
      const text = await tmcDialog('粘贴房主发给你的连接码', '整段复制过来（TMC1- 开头）', '', false);
      if (!text) return;
      this.state = 'working';
      this.note = '正在生成回码…';
      this.layout();
      try {
        const r = await tmcGuestStart(this.game, text, (typeof Account !== 'undefined' && Account.name) || '');
        this.guest = r.g;
        this.code = r.code;
        this.state = 'answer';
        this.note = '把回码复制发给房主，等他连上你';
        this.watch();
      } catch (e) {
        this.state = 'error';
        this.note = '连接失败：' + ((e && e.message) || e);
      }
      this.layout();
    }
    async watch() {
      for (let i = 0; i < 150; i++) {
        const dc = this.guest && this.guest.link && this.guest.link.dc;
        if (this.guest && this.guest.state === 'joined') {
          TMC_MANUAL.boost = false;
          this.game.ui.close();
          return;
        }
        if (dc && dc.readyState === 'open') {
          this.done = true;
          this.note = '已经连上，正在等房主把世界发过来…';
          if (this.game.ui.screen === this) this.layout();
        }
        await tmcSleep(200);
      }
      this.note = '还没连上：让房主确认回码粘对了、以及他点了「连接对方」';
      if (this.game.ui.screen === this) this.layout();
    }
    back() {
      this.game.ui.hideInput();
      this.game.ui.open(this.parent || new TitleScreen(this.game));
    }
    onEsc() {
      this.back();
    }
    drawExtra(ui) {
      const c = ui.ctx,
        cx = ui.w / 2;
      Font.center(c, this.note || '把房主发来的连接码整段粘贴进来', cx, 46, this.state === 'error' ? '#FF8080' : '#A0A0A0');
      if (this.code && this.state === 'answer') {
        Font.center(c, '回码（前 60 个字符）', cx, 82, '#FFD24A');
        Font.center(c, fitText(this.code, ui.w - 24), cx, 94, '#90C890');
      }
    }
  }

  /* ------------------------- 多人游戏界面：模式切换 ------------------------- */
  const mpLayoutBase = MultiplayerScreen.prototype.layout;
  MultiplayerScreen.prototype.layout = function () {
    mpLayoutBase.call(this);
    const u = this.game.ui,
      cx = u.w / 2,
      manual = TMC_MANUAL_ROOMS && tmcMode() === 'manual';
    const label = w => (typeof w.label === 'function' ? w.label() : w.label);
    if (manual) {
      // 免服务器模式没有房间列表：只留返回
      this.widgets = this.widgets.filter(w => {
        const t = label(w);
        return t === '返回';
      });
      this.widgets.push(
        { x: cx - 220, y: u.h - 52, w: 200, h: 20, gold: true, label: '创建免服务器房间', onClick: () => { this.game.ui.hideInput(); this.game.ui.open(new ManualHostScreen(this.game, this.parent || new TitleScreen(this.game))); } },
        { x: cx + 20, y: u.h - 52, w: 200, h: 20, label: '用连接码加入', onClick: () => { this.game.ui.hideInput(); this.game.ui.open(new ManualJoinScreen(this.game, this.parent || new TitleScreen(this.game))); } }
      );
    }
    // 免服务器模式暂时关闭（会卡在生成连接码那一步），这里不再放切换按钮
  };

  const mpDrawBase = MultiplayerScreen.prototype.drawExtra;
  MultiplayerScreen.prototype.drawExtra = function (ui) {
    if (TMC_MANUAL_ROOMS && tmcMode() === 'manual') {
      const cx = ui.w / 2;
      Font.center(ui.ctx, '免服务器模式：不连任何服务器，双方互相复制连接码', cx, 60, '#A0A0A0');
      Font.center(ui.ctx, '适合页面被放在静态托管上的情况；同一个 Wi‑Fi 下更稳', cx, 74, '#808080');
      Font.center(ui.ctx, '人多的局还是建议用局域网模式（房间列表更省事）', cx, 88, '#808080');
      return;
    }
    mpDrawBase.call(this, ui);
    const cx = ui.w / 2;
    Font.center(ui.ctx, '局域网模式：需要在某台设备上先跑 tinymc-lan-server.py（或 server.js）', cx, 30, '#FFD24A');
  };

  // 免服务器模式不去请求服务器
  const mpLoadBase = MultiplayerScreen.prototype.load;
  MultiplayerScreen.prototype.load = async function () {
    if (TMC_MANUAL_ROOMS && tmcMode() === 'manual') {
      this.loading = false;
      this.list = [];
      this.note = '';
      this.noteColor = '#A0A0A0';
      if (this.game.ui.screen === this) this.layout();
      return;
    }
    return mpLoadBase.call(this);
  };

  /* ------------------------- 本地皮肤导入 ------------------------- */
  function tmcPickImage() {
    return new Promise(resolve => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = 'image/png,image/jpeg,image/webp';
      inp.style.cssText = 'position:fixed;left:-9999px;top:0';
      document.body.appendChild(inp);
      inp.onchange = () => {
        const f = inp.files && inp.files[0];
        try {
          document.body.removeChild(inp);
        } catch (e) {}
        if (!f) return resolve(null);
        const rd = new FileReader();
        rd.onload = () => resolve(String(rd.result || ''));
        rd.onerror = () => resolve(null);
        rd.readAsDataURL(f);
      };
      inp.click();
    });
  }

  function tmcToSkinPng(dataUrl) {
    return new Promise((resolve, reject) => {
      const im = new Image();
      im.onload = () => {
        try {
          const h = im.height === 32 ? 32 : 64;
          const cv = document.createElement('canvas');
          cv.width = 64;
          cv.height = h;
          const x = cv.getContext('2d');
          x.imageSmoothingEnabled = false;
          x.drawImage(im, 0, 0, 64, h);
          resolve(cv.toDataURL('image/png'));
        } catch (e) {
          reject(e);
        }
      };
      im.onerror = () => reject(new Error('这张图片读不出来'));
      im.src = dataUrl;
    });
  }

  class SkinArmScreen extends MenuScreen {
    constructor(game, parent, png) {
      super(game, '这张皮肤的手臂');
      this.parent = parent;
      this.png = png;
      this.titleY = 60;
      this.note = '';
    }
    layout() {
      const u = this.game.ui,
        cx = u.w / 2;
      this.widgets = [
        { x: cx - 110, y: u.h / 2 + 6, w: 100, h: 20, gold: true, label: '粗手臂（4px）', onClick: () => this.save(false) },
        { x: cx + 10, y: u.h / 2 + 6, w: 100, h: 20, label: '细手臂（3px）', onClick: () => this.save(true) },
        { x: cx - 110, y: u.h / 2 + 32, w: 220, h: 20, label: '取消', onClick: () => this.back() }
      ];
    }
    save(slim) {
      try {
        const id = Skins.importLocal(this.png, slim);
        Account.data = Object.assign({}, Account.data, { skin: Object.assign({}, Account.data && Account.data.skin || {}, { skin: id, slim: !!slim }) });
        Account.save();
        if (this.parent && this.parent.look) { this.parent.look.skin = id; this.parent.look.slim = !!slim; }
        this.game.ui.message('皮肤已导入' + (slim ? '（细手臂）' : '（粗手臂）'), '#55FF55');
      } catch (e) {
        this.note = '导入失败：' + ((e && e.message) || e);
        this.layout();
        return;
      }
      this.back();
    }
    back() {
      this.game.ui.hideInput();
      this.game.ui.open(this.parent || new AccountScreen(this.game, new TitleScreen(this.game)));
    }
    onEsc() {
      this.back();
    }
    drawExtra(ui) {
      const cx = ui.w / 2;
      Font.center(ui.ctx, '皮肤已经读进来了，选你的手臂粗细', cx, 80, '#A0A0A0');
      Font.center(ui.ctx, '粗手臂＝原版默认，细手臂＝Alex 那种细的', cx, 94, '#808080');
      if (this.note) Font.center(ui.ctx, this.note, cx, 108, '#FF8080');
    }
  }

  // 皮肤和装饰界面：列出本机已导入的皮肤，并在这里提供导入入口
  WardrobeScreen.prototype.tmcLocalSkins = function () {
    const out = [];
    try {
      const PRE = 'mcjs-skin-u-';
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith(PRE)) continue;
        const v = JSON.parse(localStorage.getItem(k) || 'null');
        if (v && v.png) out.push({ skin: 'u:' + k.slice(PRE.length), name: '本地皮肤 ' + (out.length + 1), slim: !!v.slim, own: true });
      }
    } catch (e) {}
    return out;
  };
  WardrobeScreen.prototype.tmcImportLocalSkin = async function () {
    const data = await tmcPickImage();
    if (!data) return;
    this.say('正在读取图片…');
    this.layout();
    try {
      const png = await tmcToSkinPng(data);
      this.game.ui.open(new SkinArmScreen(this.game, this, png));
    } catch (e) {
      this.say('图片读不出来：' + ((e && e.message) || e), true);
      this.layout();
    }
  };


  /* ------------------------- AI 伙伴：完整本地版（DeepSeek 直连 + IndexedDB 保存对话） ------------------------- */
  // 原来的伙伴走作者自己的服务器（/api/ai/*），本地没有那个服务；这里在本地把聊天、指令/设置动作、
  // 主动说话、记忆、反馈引导全部补回来，聊天记录和记忆用 IndexedDB 保存在浏览器里（和导入模组的资源缓存一样）。
  const AI_KEY_LS = 'tinymc-ai-key',
    AI_MODEL_LS = 'tinymc-ai-model',
    AI_URL = 'https://api.deepseek.com/chat/completions';
  const AI_REPO_URL = 'https://github.com/XiaoMoQAQjsj/TinyMC_Web-MC-with-TACZ-mode';
  const AI_FEEDBACK_URL = AI_REPO_URL + '/issues';
  const AI_DB_NAME = 'tinymc-ai-cache',
    AI_STORE = 'kv',
    AI_HISTORY_KEY = 'history',
    AI_MEMORY_KEY = 'memory';
  const aiCfg = () => ({
    key: String(localStorage.getItem(AI_KEY_LS) || '').trim(),
    model: String(localStorage.getItem(AI_MODEL_LS) || 'deepseek-chat').trim() || 'deepseek-chat'
  });

  var aiDbPromise = null;
  function aiDbOpen() {
    if (aiDbPromise) return aiDbPromise;
    aiDbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) {
        reject(new Error('当前浏览器不支持 IndexedDB 缓存'));
        return;
      }
      let req;
      try {
        req = indexedDB.open(AI_DB_NAME, 1);
      } catch (e) {
        reject(e);
        return;
      }
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(AI_STORE)) db.createObjectStore(AI_STORE);
        } catch (e) {}
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('打开浏览器缓存失败'));
    });
    aiDbPromise.catch(() => { aiDbPromise = null; });
    return aiDbPromise;
  }
  async function aiIdbGet(key) {
    const db = await aiDbOpen();
    return new Promise((resolve, reject) => {
      try {
        const tx = db.transaction(AI_STORE, 'readonly');
        const rq = tx.objectStore(AI_STORE).get(key);
        rq.onsuccess = () => resolve(rq.result);
        rq.onerror = () => reject(rq.error);
      } catch (e) {
        reject(e);
      }
    });
  }
  async function aiIdbSet(key, val) {
    const db = await aiDbOpen();
    return new Promise((resolve, reject) => {
      try {
        const tx = db.transaction(AI_STORE, 'readwrite');
        tx.objectStore(AI_STORE).put(val, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('写入浏览器缓存失败'));
        tx.onabort = () => reject(tx.error || new Error('写入浏览器缓存被中止'));
      } catch (e) {
        reject(e);
      }
    });
  }
  let aiStoredLoaded = false,
    aiStoredLoading = null;
  function aiLoadStored() {
    if (aiStoredLoaded) return Promise.resolve();
    if (aiStoredLoading) return aiStoredLoading;
    aiStoredLoading = (async () => {
      try {
        const h = await aiIdbGet(AI_HISTORY_KEY);
        if (Array.isArray(h) && h.length) {
          const clean = h.filter(x => x && (x.r === 'u' || x.r === 'a') && typeof x.t === 'string');
          if (clean.length) Companion.history = clean.slice(-200);
        }
      } catch (e) {}
      try {
        const m = await aiIdbGet(AI_MEMORY_KEY);
        if (typeof m === 'string') Companion.memory = m;
      } catch (e) {}
      aiStoredLoaded = true;
      aiStoredLoading = null;
    })();
    return aiStoredLoading;
  }
  function aiSaveHistory() {
    const h = (Companion.history || []).slice(-200);
    return aiIdbSet(AI_HISTORY_KEY, h);
  }
  async function aiSaveMemory(mem) {
    try {
      await aiIdbSet(AI_MEMORY_KEY, mem || '');
    } catch (e) {}
  }

  function aiSystem(g) {
    let ctx = '';
    try {
      ctx = JSON.stringify(typeof Companion.context === 'function' ? Companion.context(g) : {});
    } catch (e) {}
    const mem = Companion.memory ? '\n你记得的关于玩家的事：' + Companion.memory : '';
    return '你是沙盒游戏 TinyMC 里的 AI 伙伴「' + Companion.name + '」，说话简短亲切，像朋友聊天，每次最多两三句，不要用 markdown。\n' +
      '你不只聊天，还能真的帮玩家做事：\n' +
      '1. 帮玩家输入游戏指令：在 actions 里返回 {"k":"cmd","v":"/time set day"}。常见例子：改成白天 /time set day，切换创造 /gamemode creative，给物品 /give @s diamond_sword 1，切换天气 /weather clear，传送到坐标 /tp x y z，回满状态 /effect @s instant_health 1 1。一次最多 3 条，命令必须以 / 开头，只使用游戏里真实存在的命令，不要编造。\n' +
      '2. 帮玩家改游戏设置：在 actions 里返回 {"k":"设置名","v":值}。可设置：shaders（0-4）、preset（auto/low/medium/high/ultra）、graphics（fast/fancy）、renderDist（2-16）、gamma（0-1）、fov（30-110）、volume（0-1）、sens（0-1，0.5 是默认）、resScale（0.5/0.75/1）、maxFps（0 或 10-250）、subtitles/bobbing/clouds/autoJump/dynRes（true/false）。\n' +
      '3. 玩家明确要你反馈问题时：在 actions 里返回 {"k":"feedback","v":{"kind":"bug|lag|idea|other","text":"整理好的问题描述"}}；本地版不会自动发送，只会把玩家引导到 GitHub 仓库提交 Issue。\n' +
      '规则：玩家明确要求或已经确认时才执行动作；不确定就先在 reply 里问清楚。执行了动作就在 reply 里自然地说已经帮他做了什么。不要假装执行没有写进 actions 的操作。\n' +
      '你必须只输出一个 JSON 对象，不要输出 markdown、代码块或别的文字，格式：{"reply":"给玩家看的话","actions":[]}。\n' +
      '当前游戏状态（只供参考，不要在回复里复述）：' + ctx + mem;
  }

  const AI_SETTING_META = {
    shaders: { name: '光影', label: v => v ? ('等级 ' + v) : '关' },
    preset: { name: '画质预设', label: v => ({ auto: '自动', low: '低', medium: '中', high: '高', ultra: '极高' }[v] || v) },
    graphics: { name: '图形品质', label: v => v === 'fast' ? '流畅' : '高品质' },
    renderDist: { name: '渲染距离', label: v => String(v) },
    gamma: { name: '亮度', label: v => Math.round(v * 100) + '%' },
    fov: { name: '视场角', label: v => String(v) },
    volume: { name: '主音量', label: v => Math.round(v * 100) + '%' },
    sens: { name: '鼠标灵敏度', label: v => Math.round(v * 200) + '%' },
    resScale: { name: '渲染分辨率', label: v => Math.round(v * 100) + '%' },
    maxFps: { name: '最大帧率', label: v => v ? String(v) : '无限制' },
    subtitles: { name: '字幕', label: v => v ? '开' : '关' },
    bobbing: { name: '视角摇晃', label: v => v ? '开' : '关' },
    clouds: { name: '云', label: v => v ? '开' : '关' },
    autoJump: { name: '自动跳跃', label: v => v ? '开' : '关' },
    dynRes: { name: '动态分辨率', label: v => v ? '开' : '关' }
  };

  function aiCoerceSetting(k, v) {
    if (['subtitles', 'bobbing', 'clouds', 'autoJump', 'dynRes'].includes(k)) {
      if (typeof v === 'boolean') return v;
      if (v === 1 || v === 0) return !!v;
      const s = String(v == null ? '' : v).trim().toLowerCase();
      if (['true', 'on', '1', 'yes', '开', '开启', '打开', '启用'].includes(s)) return true;
      if (['false', 'off', '0', 'no', '关', '关闭', '关掉', '禁用'].includes(s)) return false;
      return undefined;
    }
    if (k === 'preset') {
      const s = String(v == null ? '' : v).trim().toLowerCase();
      const map = { '自动': 'auto', '低': 'low', '中': 'medium', '高': 'high', '极高': 'ultra', '极致': 'ultra', 'low': 'low', 'medium': 'medium', 'high': 'high', 'ultra': 'ultra', 'auto': 'auto' };
      return map[s];
    }
    if (k === 'graphics') {
      const s = String(v == null ? '' : v).trim().toLowerCase();
      if (s === 'fast' || s === '流畅' || s === '性能') return 'fast';
      if (s === 'fancy' || s === '高品质' || s === '高') return 'fancy';
      return undefined;
    }
    if (k === 'shaders' && typeof v === 'string') {
      const map = { '关': 0, '关闭': 0, '无': 0, '低': 1, '中': 2, '高': 3, '极限': 4, 'off': 0, 'low': 1, 'medium': 2, 'high': 3, 'ultra': 4 };
      const s = v.trim().toLowerCase();
      if (Object.prototype.hasOwnProperty.call(map, s)) return map[s];
      if (Object.prototype.hasOwnProperty.call(map, v.trim())) return map[v.trim()];
    }
    let n = typeof v === 'number' ? v : parseFloat(String(v == null ? '' : v).trim());
    if (!Number.isFinite(n)) return undefined;
    if (typeof v === 'string' && /%\s*$/.test(v)) n = n / 100;
    if ((k === 'gamma' || k === 'volume' || k === 'sens' || k === 'resScale') && n > 1 && n <= 100) n = n / 100;
    if (k === 'shaders') return Math.max(0, Math.min(4, Math.round(n)));
    if (k === 'renderDist') return Math.max(2, Math.min(16, Math.round(n)));
    if (k === 'fov') return Math.max(30, Math.min(110, Math.round(n)));
    if (k === 'maxFps') return n === 0 ? 0 : Math.max(10, Math.min(250, Math.round(n)));
    if (k === 'resScale') {
      const opts = [0.5, 0.75, 1];
      return opts.reduce((a, b) => Math.abs(b - n) < Math.abs(a - n) ? b : a, 1);
    }
    if (k === 'sens') return Math.max(0.05, Math.min(1, n));
    return Math.max(0, Math.min(1, n));
  }

  function aiNormalizeActions(list) {
    const out = [];
    if (!Array.isArray(list)) return out;
    for (const raw of list.slice(0, 6)) {
      if (!raw || typeof raw !== 'object') continue;
      let k = raw.k || raw.key || raw.type;
      let v = raw.v !== undefined ? raw.v : raw.value;
      if (typeof k !== 'string') continue;
      k = k.trim();
      if (k === 'command' || k === 'cmd') {
        if (typeof v !== 'string') continue;
        let cmd = v.trim();
        if (cmd && !cmd.startsWith('/')) cmd = '/' + cmd;
        if (/^\/[^\n\r]{1,200}$/.test(cmd)) out.push({ k: 'cmd', v: cmd });
      } else if (k === 'feedback') {
        const o = v && typeof v === 'object' ? v : { text: String(v == null ? '' : v) };
        const kind = ['bug', 'lag', 'idea', 'other'].includes(o.kind) ? o.kind : 'bug';
        const text = String(o.text || '').slice(0, 800);
        if (text.trim()) out.push({ k: 'feedback', v: { kind, text } });
      } else if (Object.prototype.hasOwnProperty.call(AI_SETTING_META, k)) {
        const val = aiCoerceSetting(k, v);
        if (val === undefined) continue;
        const meta = AI_SETTING_META[k];
        out.push({ k, v: val, name: String(raw.name || meta.name), label: String(raw.label || meta.label(val)) });
      }
    }
    return out;
  }

  function aiExtractJsonObj(text) {
    const s = String(text || '');
    for (let start = s.indexOf('{'); start >= 0; start = s.indexOf('{', start + 1)) {
      let depth = 0, inStr = false, esc = false;
      for (let i = start; i < s.length; i++) {
        const ch = s[i];
        if (inStr) {
          if (esc) esc = false;
          else if (ch === '\\') esc = true;
          else if (ch === '"') inStr = false;
          continue;
        }
        if (ch === '"') {
          inStr = true;
          continue;
        }
        if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) {
            try {
              const j = JSON.parse(s.slice(start, i + 1));
              if (j && typeof j === 'object' && !Array.isArray(j) && (typeof j.reply === 'string' || Array.isArray(j.actions))) return j;
            } catch (e) {}
            break;
          }
        }
      }
    }
    return null;
  }
  function aiParseReply(text) {
    let s = String(text || '').trim();
    if (!s) return { reply: '（没说话）', actions: [] };
    const fence = s.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    if (fence) s = fence[1].trim();
    let j = null;
    try {
      const o = JSON.parse(s);
      if (o && typeof o === 'object' && !Array.isArray(o)) j = o;
    } catch (e) {}
    if (!j) j = aiExtractJsonObj(s);
    if (j && (typeof j.reply === 'string' || Array.isArray(j.actions))) {
      return { reply: String(j.reply || '').trim() || '（没说话）', actions: Array.isArray(j.actions) ? j.actions : [] };
    }
    return { reply: s, actions: [] };
  }

  async function aiApiCall(c, msgs, maxTokens) {
    let r;
    try {
      r = await fetch(AI_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + c.key },
        body: JSON.stringify({ model: c.model, messages: msgs, temperature: 0.8, max_tokens: maxTokens || 500, stream: false })
      });
    } catch (e) {
      throw new Error('连不上 DeepSeek 接口：' + ((e && e.message) || e));
    }
    const raw = await r.text();
    let j = null;
    try {
      j = JSON.parse(raw);
    } catch (e) {}
    if (!r.ok) {
      const d = j && j.error && (j.error.message || j.error) || raw.slice(0, 160);
      throw new Error('调用失败（' + r.status + '）' + (d ? '：' + d : ''));
    }
    const msg = j && j.choices && j.choices[0] && j.choices[0].message || {};
    return String(msg.content || msg.reasoning_content || '').trim();
  }

  async function aiChatOnce(g, text, opts) {
    const c = aiCfg();
    const hist = (Companion.history || []).slice(-12);
    const msgs = [];
    for (const h of hist) msgs.push({ role: h.r === 'u' ? 'user' : 'assistant', content: String(h.t || '') });
    const guide = aiSystem(g);
    const content = opts && opts.event
      ? '【以下是设定和当前状态】\n' + guide + '\n\n【刚刚发生的事】' + String(text) + '\n请自然地主动说一句简短的反应（不需要动作，actions 给空数组）。'
      : '【以下是给你的设定和当前状态，不要在回复里复述】\n' + guide + '\n\n玩家说：' + String(text);
    msgs.push({ role: 'user', content });
    const raw = await aiApiCall(c, msgs, 460);
    return aiParseReply(raw);
  }

  Companion.load = async function () {
    const c = aiCfg();
    // 先同步给一个可用状态，V 键 / 标题界面不用等 IndexedDB 读完
    if (c.key) this.status = { on: true, unlocked: true, shared: 'local', name: '伙伴', freeLeft: 0, memory: this.memory || '' };
    await aiLoadStored();
    if (!c.key) {
      this.status = null;
      return null;
    }
    this.status = { on: true, unlocked: true, shared: 'local', name: '伙伴', freeLeft: 0, memory: this.memory || '' };
    return this.status;
  };

  Companion.remember = async function () {
    this.sinceRemember = 0;
    const c = aiCfg();
    if (!c.key || !(this.history && this.history.length)) return;
    try {
      await aiLoadStored();
      const lines = this.history.slice(-20).map(h => (h.r === 'u' ? '玩家：' : '伙伴：') + String(h.t || '')).join('\n');
      const msgs = [{
        role: 'user',
        content: '请把下面这段玩家和游戏伙伴的对话，总结成不超过 120 字的长期记忆，只保留玩家偏好、重要事实和反复提到的事，不要寒暄，不要 markdown。\n\n' + lines
      }];
      const raw = await aiApiCall(c, msgs, 180);
      const mem = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (mem) {
        this.memory = mem;
        if (this.status) this.status.memory = mem;
        await aiSaveMemory(mem);
      }
    } catch (e) {}
  };

  Companion.forget = async function () {
    this.memory = '';
    this.history = [];
    this.sinceRemember = 0;
    if (this.status) this.status.memory = '';
    try {
      await aiIdbSet(AI_MEMORY_KEY, '');
      await aiIdbSet(AI_HISTORY_KEY, []);
    } catch (e) {}
  };
  CompanionScreen.prototype.forget = async function () {
    try {
      await Companion.forget();
      this.say(Companion.name + '已经忘掉了');
    } catch (e) {
      this.say('清空失败：' + ((e && e.message) || e), true);
    }
    this.layout();
  };

  Companion.event = async function (g, what) {
    if (!this.status) await this.load();
    const s = g.settings;
    if (!this.ready || this.busy || s.aiTalk === false || !this.on(g) || g.state !== 'play' || !(typeof Live === 'undefined' || Live.on('jing.chatty'))) return;
    const now = Date.now();
    if (now - this.lastEvent < 120e3 || this.events >= 10) return;
    this.lastEvent = now;
    this.events++;
    this.busy = true;
    try {
      await aiLoadStored();
      const res = await aiChatOnce(g, what, { event: true });
      const reply = res.reply || '（没说话）';
      (this.history || (this.history = [])).push({ r: 'a', t: reply });
      if (this.history.length > 200) this.history = this.history.slice(-200);
      aiSaveHistory().catch(() => {});
      this.show(g, '<' + this.name + '> ', reply, '#7FE3FF');
      if (typeof Jing !== 'undefined') {
        Jing.pulse = performance.now();
        Jing.call && Jing.call(Math.min(20000, Math.max(6000, 4000 + reply.length * 120)));
      }
      if (typeof Telemetry !== 'undefined' && Telemetry.count) Telemetry.count('ai_event');
    } catch (e) {} finally {
      this.busy = false;
    }
  };

  Companion.say = async function (g, text, echo = true, quiet = false) {
    if (this.busy) return;
    const c = aiCfg();
    if (!c.key) {
      if (!quiet) g.ui.message('还没填 AI 伙伴的 Key：标题界面左上角「账号」→「AI 伙伴（填自己的 Key）…」', '#FFAAAA');
      return;
    }
    this.busy = true;
    try {
      if (!this.status) await this.load();
      await aiLoadStored();
      if (echo) this.show(g, '[对' + this.name + '说] ', text, '#AAAAAA');
      const res = await aiChatOnce(g, text, {});
      const reply = res.reply || '（没说话）';
      (this.history || (this.history = [])).push({ r: 'u', t: String(text) }, { r: 'a', t: reply });
      if (this.history.length > 200) this.history = this.history.slice(-200);
      aiSaveHistory().catch(() => {});
      this.show(g, '<' + this.name + '> ', reply, '#7FE3FF');
      if (typeof Jing !== 'undefined') {
        Jing.pulse = performance.now();
        Jing.call && Jing.call(Math.min(20000, Math.max(6000, 4000 + reply.length * 120)));
      }
      const acts = aiNormalizeActions(res.actions);
      if (acts.length && typeof this.applyActions === 'function') {
        try {
          this.applyActions(g, acts);
        } catch (eA) {
          this.show(g, '<' + this.name + '> ', '动作执行失败：' + ((eA && eA.message) || eA), '#FF8080');
        }
      }
      if (typeof Telemetry !== 'undefined' && Telemetry.count) Telemetry.count('ai_chat');
      if (++this.sinceRemember >= 8) this.remember();
    } catch (e) {
      if (!quiet) this.show(g, '<' + this.name + '> ', (e && e.message) || String(e), '#FF8080');
    } finally {
      this.busy = false;
    }
  };

  // 指令动作由伙伴执行时，避免再触发“玩家刚输入了命令”的二次回复；本地房间里的客人仍按原规则不能用命令
  const aiOrigRun = Companion.runRaw || runCommand;
  Companion.runRaw = function (g, cmd) {
    if (g.p2pGuest) {
      g.ui.message('本地房间里客人不能用命令', '#FF5555');
      return;
    }
    return aiOrigRun(g, cmd);
  };

  // 反馈：不保存、不发送，直接引导到 GitHub 仓库（Issues）
  function tmcOpenFeedback() {
    try {
      window.open(AI_FEEDBACK_URL, '_blank', 'noopener,noreferrer');
    } catch (e) {}
  }
  Companion.feedback = async function (g, f) {
    const kind = ['bug', 'lag', 'idea', 'other'].includes(f && f.kind) ? f.kind : 'other';
    const text = String(f && f.text || '').slice(0, 800);
    try {
      const sc = new FeedbackScreen(g, g.ui.screen || null, null);
      sc.prefill = text;
      sc.kind = Math.max(0, ['bug', 'lag', 'idea', 'other'].indexOf(kind));
      g.ui.open(sc);
    } catch (e) {
      g.ui.message('[' + this.name + '] 反馈请到 GitHub 仓库提交：' + AI_FEEDBACK_URL, '#FFFF55');
      g.ui.chat[g.ui.chat.length - 1].ai = true;
    }
    if (typeof Telemetry !== 'undefined' && Telemetry.count) Telemetry.count('ai_feedback');
  };

  // 原来所有“反馈问题”入口（标题界面、暂停菜单、选项等）都改成引导到 GitHub 仓库，不发送也不保存
  FeedbackScreen.prototype.layout = function () {
    const u = this.game.ui,
      cx = u.w / 2,
      top = Math.max(58, Math.floor(u.h / 2) - 70);
    const text = String(this.prefill || this.text || '').trim();
    this.fields = {};
    this.widgets = [];
    if (text) {
      this.text = text;
      this.addField('text', cx - 150, top + 24, 300, '反馈内容（可复制后到 GitHub 提交）', 500);
    }
    const by = top + (text ? 62 : 30);
    this.widgets.push({
      x: cx - 150,
      y: by,
      w: 300,
      h: 22,
      gold: true,
      label: '打开 GitHub 仓库反馈（Issues）',
      onClick: () => tmcOpenFeedback()
    });
    if (text) this.widgets.push({
      x: cx - 150,
      y: by + 28,
      w: 145,
      h: 20,
      label: '复制反馈内容',
      onClick: async () => {
        let ok = false;
        try { ok = await copyText(text); } catch (e) {}
        this.say(ok === false ? '复制失败，请手动选中复制' : '已复制反馈内容');
        this.layout();
      }
    });
    this.widgets.push({
      x: text ? cx + 5 : cx - 150,
      y: by + 28,
      w: text ? 145 : 300,
      h: 20,
      label: '返回',
      onClick: () => this.back()
    });
  };
  FeedbackScreen.prototype.submit = function () {};
  FeedbackScreen.prototype.back = function () {
    const g = this.game;
    g.ui.hideInput();
    if (this.parent) g.ui.open(this.parent);
    else if (g.state === 'play') g.ui.close();
    else g.ui.open(new TitleScreen(g));
  };
  FeedbackScreen.prototype.drawExtra = function (ui) {
    const cx = ui.w / 2,
      top = Math.max(58, Math.floor(ui.h / 2) - 70),
      text = String(this.prefill || this.text || '').trim();
    this.drawFields(ui);
    Font.center(ui.ctx, '本地版不发送、不保存反馈：请到 GitHub 仓库提交 Issue', cx, top - 16, '#A0A0A0');
    Font.center(ui.ctx, '点下面的按钮会打开仓库 Issues，可贴上反馈内容和截图', cx, top - 3, '#808080');
    if (this.note) Font.center(ui.ctx, fitText(this.note, ui.w - 8), cx, top + (text ? 120 : 88), this.noteColor);
  };

  // 伙伴界面：只留标题和按钮，原来的说明文字（免费次数、别拿它写作业之类）全部去掉
  CompanionScreen.prototype.drawExtra = function (ui) {
    this.drawFields(ui);
  };

  class AiConfigScreen extends FormScreen {
    constructor(game, parent) {
      super(game, 'AI 伙伴', parent);
      this.titleY = 8;
      const c = aiCfg();
      this.key = c.key;
      this.model = c.model;
      this.note = '';
    }
    layout() {
      const u = this.game.ui,
        cx = u.w / 2,
        W = Math.min(300, u.w - 20);
      this.fields = {};
      this.widgets = [];
      this.addField('key', cx - W / 2, 52, W, 'API Key（sk-...）', 120, v => String(v).replace(/\s/g, ''));
      this.addField('model', cx - W / 2, 90, W, '模型（deepseek-chat / deepseek-reasoner）', 40, v => String(v).trim());
      this.widgets.push(
        { x: cx - W / 2, y: 120, w: 140, h: 20, gold: true, label: '保存', onClick: () => this.save() },
        { x: cx + W / 2 - 140, y: 120, w: 140, h: 20, label: '清除 Key', onClick: () => this.clear() },
        { x: cx - W / 2, y: u.h - 28, w: W, h: 20, label: '返回', onClick: () => this.back() }
      );
    }
    save() {
      const k = String(this.key || '').trim(),
        m = String(this.model || '').trim() || 'deepseek-chat';
      if (!k) {
        this.note = 'Key 不能是空的';
        this.layout();
        return;
      }
      try {
        localStorage.setItem(AI_KEY_LS, k);
        localStorage.setItem(AI_MODEL_LS, m);
      } catch (e) {}
      Companion.status = null;
      Companion.load().then(() => {
        if (this.game.ui.screen === this) this.layout();
      });
      this.note = '已保存：' + m + '（本地对话记录会一直保存在这个浏览器里）';
      this.layout();
    }
    clear() {
      try {
        localStorage.removeItem(AI_KEY_LS);
      } catch (e) {}
      this.key = '';
      Companion.status = null;
      this.note = '已清除，伙伴不再出现';
      this.layout();
    }
    drawExtra(ui) {
      const cx = ui.w / 2;
      this.drawFields(ui);
      Font.center(ui.ctx, '用自己的 DeepSeek Key 直连官方接口，只存在本机浏览器', cx, 30, '#A0A0A0');
      if (this.note) Font.center(ui.ctx, fitText(this.note, ui.w - 8), cx, 148, this.note.startsWith('已') ? '#55FF55' : '#FF8080');
    }
  }

  // 账号界面：名字 + 导入皮肤 + 皮肤装饰 + 完成
  AccountScreen.prototype.layout = function () {
    const u = this.game.ui,
      cx = u.w / 2,
      g = this.game;
    this.fields = {};
    this.widgets = [];
    this.addField('newName', cx - 120, 66, 240, '你的名字（局域网里的朋友会看到，最多 12 个字）', 12, v => String(v).replace(/[\r\n\t]/g, '').slice(0, 12));
    this.widgets.push(
      { x: cx - 120, y: 100, w: 115, h: 20, gold: true, label: '保存名字', onClick: () => this.saveName() },
      { x: cx + 5, y: 100, w: 115, h: 20, label: '皮肤和装饰…', onClick: () => typeof WardrobeScreen !== 'undefined' ? g.ui.open(new WardrobeScreen(g, this)) : 0 }
    );
    if (u.h >= 200) {
      this.widgets.push({ x: cx - 120, y: 124, w: 140, h: 20, label: '导入自己的皮肤（PNG）…', onClick: () => this.importSkin() });
      this.widgets.push({ x: cx + 25, y: 124, w: 95, h: 20, label: '重新加载资源', onClick: () => this.reloadResources() });
    } else {
      this.widgets.push({ x: cx - 120, y: u.h - 52, w: 240, h: 20, label: '重新加载资源', onClick: () => this.reloadResources() });
    }
    if (u.h >= 200) this.widgets.push({ x: cx - 120, y: 148, w: 240, h: 20, label: 'AI 伙伴（填自己的 Key）…', onClick: () => g.ui.open(new AiConfigScreen(g, this)) });
    this.widgets.push({ x: cx - 120, y: u.h - 28, w: 240, h: 20, label: '完成', onClick: () => this.back() });
  };
  AccountScreen.prototype.reloadResources = function () {
    this.say('正在重新加载资源…');
    try { this.layout(); } catch (e) {}
    const done = () => { try { location.reload(); } catch (e) {} };
    try {
      if (typeof caches !== 'undefined' && caches && caches.keys) {
        caches.keys().then(ks => Promise.all((ks || []).map(k => caches.delete(k)))).then(done, done);
        setTimeout(done, 1200);
      } else if (typeof location !== 'undefined' && location.reload) {
        location.reload(true);
      } else done();
    } catch (e) { done(); }
  };
  AccountScreen.prototype.importSkin = async function () {
    const data = await tmcPickImage();
    if (!data) return;
    this.say('正在读取图片…');
    this.layout();
    try {
      const png = await tmcToSkinPng(data);
      this.game.ui.open(new SkinArmScreen(this.game, this, png));
    } catch (e) {
      this.say('图片读不出来：' + ((e && e.message) || e), true);
      this.layout();
    }
  };
  AccountScreen.prototype.saveName = function () {
    const n = String(this.newName || '').trim();
    if (!n) {
      this.say('名字不能是空的', true);
      return;
    }
    Account.setLocalName(n);
    this.newName = Account.name;
    this.say('名字已保存：' + Account.name);
    this.layout();
  };
  AccountScreen.prototype.drawExtra = function (ui) {
    const cx = ui.w / 2;
    Font.draw(ui.ctx, '本地模式：不用登录，名字和皮肤只保存在这台设备上。', cx - 120, 52, '#A0A0A0');
    if (window.__TACZ_NO_LAN__) {
      try { Font.draw(ui.ctx, '为保证资源相同，页面导入模组不支持局域网联机', cx - 120, 88, '#FFD060'); } catch (eN) {}
    }
    const s = Account.data && Account.data.skin || {};
    if (s.skin && String(s.skin).startsWith('u:')) Font.center(ui.ctx, '当前用的是自己导入的皮肤（' + (s.slim ? '细手臂' : '粗手臂') + '）', cx, 160, '#90C890');
    this.drawFields(ui);
  };
} catch (e) {
  console.warn('[tinymc-lan] extra patch failed', e);
}

