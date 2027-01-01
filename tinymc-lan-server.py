#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
TinyMC 局域网启动器（纯 Python，零第三方库）

用法（把本脚本和 index.html / payload.bin 放在同一个文件夹）：
    python tinymc-lan-server.py
    python tinymc-lan-server.py --port 8780 --max 8
    python tinymc-lan-server.py --no-open      # 不自动开浏览器
    python tinymc-lan-server.py --http         # 只用 HTTP（旧模式；默认同时开 HTTP + HTTPS）
    python tinymc-lan-server.py --https-port 8781  # 指定 HTTPS 端口（默认 HTTP 端口 + 1）

它做三件事：
  1. 把当前文件夹的 index.html / payload.bin 用 HTTP 和 HTTPS 同时发出去
     （HTTP 兼容老环境；手机陀螺仪需要 HTTPS，首次运行会自动生成本地 CA 和服务器证书）
  2. 提供房间列表接口 /api/p2p/list（游戏里的「局域网房间」用）
  3. 在同一端口跑联机信令（手写 WebSocket，不用 pip 装任何东西）

启动后会打印局域网地址，并自动用默认浏览器打开本机地址。
"""

import argparse
import base64
import datetime
import hashlib
import ipaddress
import json
import os
import random
import re
import shutil
import socket
import ssl
import struct
import subprocess
import sys
import tempfile
import threading
import time
import webbrowser
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs, unquote

ROOT = os.path.dirname(os.path.abspath(__file__))
CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
START = time.time()

CONFIG = {
    "port": 8780,
    "host": "0.0.0.0",
    "max": 8,        # 每间最多几人（含房主）
    "limit": 64,     # 同时最多几间
    "grace": 30,     # 房主断开后房间保留几秒
}

# HTTPS：本地 CA + 服务器证书。证书只用于局域网，私钥不会离开这台机器。
CERT_DIR = os.path.join(ROOT, "tinymc-certs")
CA_CERT = os.path.join(CERT_DIR, "ca.crt")
CA_KEY = os.path.join(CERT_DIR, "ca.key")
SERVER_CERT = os.path.join(CERT_DIR, "server.crt")
SERVER_KEY = os.path.join(CERT_DIR, "server.key")
SERVER_CHAIN = os.path.join(CERT_DIR, "server-chain.crt")
USING_HTTPS = False
CERT_ERROR = ""

LOCK = threading.Lock()
ROOMS = {}   # code -> {"code","host":Peer|None,"guests":{id:Peer},"created":ms}
PEERS = set()


# 单文件发布版：整张页面压在这份 .py 末尾，运行时不落盘、直接喂给浏览器；
# 只有 payload.bin 留在脚本同级目录，页面用相对路径 fetch('payload.bin') 拿到它。
INLINE_SEP = b"\n#__TINYMC_DATA_DO_NOT_EDIT__\n#"
_INLINE_PAGE = None


def _tail_b64():
    """这份 .py 末尾的数据段（base64 文本），没有就 None。"""
    here = os.path.abspath(__file__)
    size = os.path.getsize(here)
    with open(here, "rb") as f:
        f.seek(max(0, size - (1 << 26)))
        tail = f.read()
    i = tail.rfind(INLINE_SEP)
    if i < 0:
        return None
    blob = tail[i + len(INLINE_SEP):]
    del tail
    return b"".join(blob.split())


def inline_page():
    """末尾内联了整张页面就解出来（只在内存里，不写文件），没有就 None。"""
    global _INLINE_PAGE
    if _INLINE_PAGE is not None:
        return _INLINE_PAGE
    blob = _tail_b64()
    if not blob:
        return None
    try:
        obj = zlib.decompressobj()
        out = [obj.decompress(base64.b64decode(blob))]
        out.append(obj.flush())
        _INLINE_PAGE = b"".join(out)
        return _INLINE_PAGE
    except Exception as e:
        log("内联页面解压失败：", e)
        return None


_MODBOOT = None


def _tacz_fs_state():
    """检测文件夹模式的 TaCZ 美术素材 / 拓展包 / 导入元数据。"""
    d = os.path.join(ROOT, "mods", "tacz")
    out = {"fsArt": False, "meta": {}, "packs": [], "textures": {}}
    try:
        gdir = os.path.join(d, "assets", "guns")
        tdir = os.path.join(d, "textures")
        guns = [f for f in os.listdir(gdir) if f.endswith(".json")] if os.path.isdir(gdir) else []
        texs = [f for f in os.listdir(tdir) if f.endswith(".png")] if os.path.isdir(tdir) else []
        out["fsArt"] = bool(guns) and bool([t for t in texs if t.startswith("g_") or t in ("ak47.png", "deagle.png", "awm.png", "glock18.png")])
    except Exception:
        out["fsArt"] = False
    for fn, key in (("meta.json", "meta"), ("packs.json", "packs")):
        fp = os.path.join(d, fn)
        if os.path.isfile(fp):
            try:
                with open(fp, encoding="utf-8") as f:
                    out[key] = json.load(f)
            except Exception:
                pass
    if not isinstance(out["packs"], list):
        out["packs"] = []
    return out


def mods_boot():
    """把脚本同级 mods/ 目录里的模组写进 localStorage['TinyMC-usermods']。
    v52：每次按磁盘内容重建（脚本导入素材后刷新即可生效）；同时注入 TaCZ 素材状态/拓展包与缓存预加载脚本。"""
    base = os.path.join(ROOT, "mods")
    if not os.path.isdir(base):
        return b""
    mods = []
    tacz_state = _tacz_fs_state()
    for name in sorted(os.listdir(base)):
        d = os.path.join(base, name)
        mf = os.path.join(d, "mod.json")
        if not os.path.isfile(mf):
            continue
        try:
            with open(mf, encoding="utf-8") as f:
                meta = json.load(f)
        except Exception as e:
            log("模组 %s 的 mod.json 读不了：%s" % (name, e))
            continue
        mid = str(meta.get("id") or name)
        if not re.match(r"^[a-z][a-z0-9_]{1,31}$", mid):
            log("模组 id 不合规，跳过：%s" % mid)
            continue

        def rd(rel):
            f = os.path.join(d, rel)
            if not os.path.isfile(f):
                return ""
            with open(f, encoding="utf-8") as fp:
                return fp.read()

        entry = meta.get("entry") or {}
        data_js = rd(entry.get("data") or "data.js")
        code_js = rd(entry.get("code") or "code.js")
        if not data_js and not code_js:
            log("模组 %s 没有 data.js / code.js，跳过" % mid)
            continue
        tex = {}
        if mid == "tacz" and not tacz_state["fsArt"]:
            # 页面缓存导入模式：文件夹没有美术素材，不注入贴图（图标由浏览器缓存 meta 提供）
            tex = {}
        else:
            tdir = os.path.join(d, "textures")
            if os.path.isdir(tdir):
                for fn in sorted(os.listdir(tdir)):
                    if fn.lower().endswith(".png"):
                        with open(os.path.join(tdir, fn), "rb") as fp:
                            tex[fn] = base64.b64encode(fp.read()).decode("ascii")
        mods.append({"id": mid, "name": meta.get("name", mid), "dataJs": data_js,
                     "codeJs": code_js, "textures": tex})
        log("  模组：%s（%s）数据 %d 字，代码 %d 字，贴图 %d 张%s"
            % (meta.get("name", mid), mid, len(data_js), len(code_js), len(tex),
               ("，文件夹美术=%s" % tacz_state["fsArt"]) if mid == "tacz" else ""))
    if not mods:
        return b""
    fs_art = bool(tacz_state["fsArt"])
    fs_meta = tacz_state["meta"] if isinstance(tacz_state["meta"], dict) else {}
    fs_packs = tacz_state["packs"] if isinstance(tacz_state["packs"], list) else []
    add_json = json.dumps(mods, ensure_ascii=False).replace("</", "<\\/")
    inject = {
        "fsArt": fs_art, "fsMeta": fs_meta, "fsPacks": fs_packs,
    }
    js = (
        "<script>(function(){try{"
        "var K='TinyMC-usermods',L=[];try{L=JSON.parse(localStorage.getItem(K)||'[]')||[];}catch(e){}"
        "if(!Array.isArray(L))L=[];var ADD=" + add_json + ";var ids={};for(var i=0;i<ADD.length;i++)ids[ADD[i].id]=1;"
        "L=L.filter(function(m){return m&&!ids[m.id];});for(var j=0;j<ADD.length;j++)L.push(ADD[j]);"
        "localStorage.setItem(K,JSON.stringify(L));"
        "var INJ=" + json.dumps(inject, ensure_ascii=False).replace("</", "<\\/") + ";"
        "var FS_ART=!!INJ.fsArt;window.__TACZ_FS_ART__=FS_ART;window.__TACZ_FS_META__=INJ.fsMeta||{};window.__TACZ_FS_PACKS__=INJ.fsPacks||[];"
        "var CM=null;try{CM=JSON.parse(localStorage.getItem('tinymc-tacz-cache-v1')||'null');}catch(e){}"
        "if(!CM||typeof CM!=='object')CM=null;"
        "window.__TACZ_CACHE_META__=CM;"
        "var packs=(INJ.fsPacks||[]).concat((CM&&CM.extraPacks)||[]);window.__TACZ_EXTRA_PACKS__=packs;"
        "var icons={};for(var pi=0;pi<packs.length;pi++){var ic=(packs[pi]&&packs[pi].icons)||{};for(var k in ic)icons[k]=ic[k];}"
        "if(CM&&CM.icons){for(var k2 in CM.icons)icons[k2]=CM.icons[k2];}"
        "window.__TACZ_EXTRA_ICONS__=icons;"
        "var CACHE_MODE=!!(CM&&CM.baseSource==='cache'&&!FS_ART);"
        "window.__TACZ_CACHE_MODE__=CACHE_MODE;window.__TACZ_NO_LAN__=CACHE_MODE;"
        "window.__TACZ_CACHE_READY_PROMISE__=new Promise(function(resolve){"
        "  if(!CM||!window.indexedDB){resolve();return;}"
        "  try{var req=indexedDB.open('tinymc-tacz-cache',1);"
        "   req.onupgradeneeded=function(){try{var db=req.result;if(!db.objectStoreNames.contains('files'))db.createObjectStore('files');}catch(e){}};"
        "   req.onerror=function(){resolve();};"
        "   req.onsuccess=function(){var db=req.result;"
        "    try{if(!db.objectStoreNames.contains('files')){resolve();return;}"
        "     var tx=db.transaction('files','readonly');var st=tx.objectStore('files');var kr=st.getAllKeys();var vr=st.getAll();"
        "     tx.oncomplete=function(){try{var map={};var ks=kr.result||[],vs=vr.result||[];for(var q=0;q<ks.length;q++){var kk=ks[q],vv=vs[q];if(typeof kk==='string'&&kk.indexOf('assets/')===0&&vv instanceof Blob){try{map[kk]=URL.createObjectURL(vv);}catch(e3){}}}window.__TACZ_CACHE_URLS=map;}catch(e4){}resolve();};"
        "     tx.onerror=function(){resolve();};"
        "    }catch(e5){resolve();}"
        "   };"
        "  }catch(e6){resolve();}"
        "});"
        "}catch(e){console.warn('[TinyMC 模组] 注入失败：',e);}"
        "})();</script>"
    )
    return js.encode("utf-8")


def _save_uploaded_file(data, suffix):
    fd, path = tempfile.mkstemp(prefix="tacz_upload_", suffix=suffix)
    with os.fdopen(fd, "wb") as f:
        f.write(data)
    return path


def _parse_multipart(body, content_type):
    """极简 multipart/form-data 解析（只处理文件字段）。"""
    m = re.search(r'boundary=(?:"([^"]+)"|([^;\s]+))', content_type or "")
    if not m:
        return {}
    boundary = (m.group(1) or m.group(2)).encode("latin1")
    sep = b"--" + boundary
    out = {}
    for part in body.split(sep):
        if not part or part in (b"--", b"--\r\n", b"\r\n"):
            continue
        if part.startswith(b"\r\n"):
            part = part[2:]
        if part.endswith(b"\r\n"):
            part = part[:-2]
        h, _, val = part.partition(b"\r\n\r\n")
        if not _:
            continue
        hs = h.decode("utf-8", "ignore")
        nm = re.search(r'name="([^"]+)"', hs)
        if not nm:
            continue
        out[nm.group(1)] = val
    return out

def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def new_code(n=6):
    for _ in range(60):
        code = "".join(random.choice(CODE_CHARS) for _ in range(n))
        if code not in ROOMS:
            return code
    return "%06X" % random.randint(0, 0xFFFFFF)


def clean_code(v):
    return "".join(c for c in str(v or "").upper() if c.isalnum())[:12]


# ==========================================================================
# WebSocket 最小实现（文本帧 + ping/pong + close，够联机用）
# ==========================================================================
def ws_accept(key):
    return base64.b64encode(
        hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()
    ).decode()


def ws_send(peer, text):
    payload = text.encode("utf-8")
    n = len(payload)
    if n < 126:
        head = struct.pack("!BB", 0x81, n)
    elif n < 65536:
        head = struct.pack("!BBH", 0x81, 126, n)
    else:
        head = struct.pack("!BBQ", 0x81, 127, n)
    try:
        peer.w.write(head + payload)
        peer.w.flush()
        return True
    except (OSError, ValueError):
        return False


def ws_send_json(peer, obj):
    return ws_send(peer, json.dumps(obj, ensure_ascii=False))


def read_exact(stream, n):
    if n <= 0:
        return b""
    buf = b""
    while len(buf) < n:
        chunk = stream.read(n - len(buf))
        if not chunk:
            return None
        buf += chunk
    return buf


def ws_recv(peer):
    """读一个完整文本消息；连接结束返回 None。"""
    while True:
        head = read_exact(peer.r, 2)
        if head is None:
            return None
        b0, b1 = head[0], head[1]
        opcode = b0 & 0x0F
        masked = b1 & 0x80
        n = b1 & 0x7F
        if n == 126:
            ext = read_exact(peer.r, 2)
            if ext is None:
                return None
            n = struct.unpack("!H", ext)[0]
        elif n == 127:
            ext = read_exact(peer.r, 8)
            if ext is None:
                return None
            n = struct.unpack("!Q", ext)[0]
        if n > 8 * 1024 * 1024:
            return None
        mask = read_exact(peer.r, 4) if masked else b""
        if masked and mask is None:
            return None
        data = read_exact(peer.r, n) if n else b""
        if data is None:
            return None
        if masked:
            data = bytes(data[i] ^ mask[i & 3] for i in range(len(data)))

        if opcode == 0x8:                       # close
            return None
        if opcode == 0x9:                       # ping -> pong
            try:
                peer.w.write(struct.pack("!BB", 0x8A, 0) + data)
                peer.w.flush()
            except (OSError, ValueError):
                return None
            continue
        if opcode == 0xA:                       # pong
            continue
        if opcode in (0x1, 0x0):                # text（不做分片重组：客户端只发短 JSON）
            return data.decode("utf-8", "ignore")


# ==========================================================================
# 房间与信令
# ==========================================================================
class Peer:
    def __init__(self, sock, reader, writer):
        self.sock = sock
        self.r = reader
        self.w = writer
        self.role = None      # host / guest
        self.code = None
        self.pid = None
        self.name = ""


def send(p, obj):
    if p is None or p.sock is None:
        return False
    return ws_send_json(p, obj)


def drop_room(room, why):
    with LOCK:
        if ROOMS.get(room["code"]) is room:
            ROOMS.pop(room["code"], None)
    log("房间 %s 关闭（%s）" % (room["code"], why))


def arm_grace(room):
    threading.Timer(CONFIG["grace"], grace_expired, args=(room,)).start()


def grace_expired(room):
    with LOCK:
        if room["code"] not in ROOMS:
            return
        if room["host"] is not None:
            return
        guests = list(room["guests"].values())
    for g in guests:
        send(g, {"t": "closed"})
        close_peer(g)
    drop_room(room, "房主离开超时")


def close_peer(p):
    try:
        p.sock.close()
    except OSError:
        pass
    p.sock = None


def on_host(p, msg):
    code = clean_code(msg.get("code")) or new_code()
    with LOCK:
        room = ROOMS.get(code)
        busy = bool(room and room["host"] is not None and room["host"] is not p)
        if not busy:
            if room is None:
                if len(ROOMS) >= CONFIG["limit"]:
                    send(p, {"t": "error", "reason": "服务器上的房间已满，请稍后再试"})
                    return
                room = {"code": code, "host": None, "guests": {}, "created": int(time.time() * 1000)}
                ROOMS[code] = room
            room["host"] = p
    if busy:
        send(p, {"t": "error", "reason": "这个邀请码已经被别的房间占用了，换一个再开"})
        return
    p.role, p.code, p.name = "host", code, str(msg.get("name") or "Host")[:16]
    send(p, {"t": "hosted", "ice": {"iceServers": [], "relayOnly": False}})
    log("房间 %s 开好（房主 %s），共 %d 间" % (code, p.name, len(ROOMS)))


def on_join(p, msg):
    code = clean_code(msg.get("code"))
    with LOCK:
        room = ROOMS.get(code)
        if room is None:
            reason = "没有这个房间：邀请码不对，或者房主已经关掉了"
            host = None
        elif room["host"] is None:
            reason = "房主暂时不在线，等房主重新开房间再进"
            host = None
        elif len(room["guests"]) + 1 >= CONFIG["max"]:
            reason = "房间满了（最多 %d 人）" % CONFIG["max"]
            host = None
        else:
            reason = None
            pid = "p%08x" % random.randint(0, 0xFFFFFFFF)
            p.role, p.code, p.pid = "guest", code, pid
            p.name = str(msg.get("name") or "Player")[:16]
            room["guests"][pid] = p
            host = room["host"]

    if reason:
        send(p, {"t": "error", "reason": reason})
        return
    send(p, {"t": "joined", "host": host.name or "Host",
             "ice": {"iceServers": [], "relayOnly": False}})
    send(host, {"t": "peer", "id": pid, "name": p.name})
    log("房间 %s 来客人 %s（%d/%d）" % (code, p.name, len(room["guests"]) + 1, CONFIG["max"]))


def on_signal(p, msg):
    with LOCK:
        room = ROOMS.get(p.code)
        if not room:
            return
        if p.role == "host":
            g = room["guests"].get(str(msg.get("to")))
            target = g
        elif p.role == "guest":
            target = room["host"]
            if target is not None:
                send(target, {"t": "signal", "from": p.pid, "data": msg.get("data")})
                return
            return
        else:
            return
    if target:
        send(target, {"t": "signal", "data": msg.get("data")})


def on_leave(p, msg):
    with LOCK:
        room = ROOMS.get(p.code)
        if not room:
            return
        if p.role == "host":
            kicked = room["guests"].pop(str(msg.get("id")), None)
            remaining = True
        else:
            kicked = room["guests"].pop(p.pid, None)
            host = room["host"]
            remaining = False
    if p.role != "host" and host is not None:
        send(host, {"t": "gone", "id": p.pid})
    if kicked:
        send(kicked, {"t": "gone"})
        close_peer(kicked)
        with LOCK:
            PEERS.discard(kicked)


def on_disconnect(p):
    room = None
    host_room = False
    with LOCK:
        if p.code:
            room = ROOMS.get(p.code)
        if room:
            if p.role == "host" and room["host"] is p:
                room["host"] = None
                host_room = True
            elif p.role == "guest" and room["guests"].get(p.pid) is p:
                room["guests"].pop(p.pid, None)
                if room["host"] is not None:
                    send(room["host"], {"t": "gone", "id": p.pid})
    if host_room and room:
        if not room["guests"]:
            drop_room(room, "房里没人了")
        else:
            log("房间 %s 房主断开，宽限 %d 秒" % (room["code"], CONFIG["grace"]))
            arm_grace(room)


def handle_ws(p):
    try:
        while True:
            text = ws_recv(p)
            if text is None:
                break
            try:
                msg = json.loads(text)
            except ValueError:
                continue
            if not isinstance(msg, dict):
                continue
            t = msg.get("t")
            if t == "host":
                on_host(p, msg)
            elif t == "join":
                on_join(p, msg)
            elif t == "signal":
                on_signal(p, msg)
            elif t == "leave":
                on_leave(p, msg)
            elif t == "ping":
                send(p, {"t": "pong"})
    except (OSError, ValueError):
        pass
    finally:
        on_disconnect(p)
        close_peer(p)
        with LOCK:
            PEERS.discard(p)


# ==========================================================================
# HTTP
# ==========================================================================
MIME = {
    ".html": "text/html; charset=utf-8",
    ".bin": "application/octet-stream",
    ".js": "text/javascript; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/plain; charset=utf-8",
    ".ico": "image/x-icon",
}
ALLOWED_FILES = ("index.html", "config.js", "payload.bin", "使用说明.txt", "使用说明.md", "tinymc-lan-server.py")


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "TinyMCLan/1.0"

    def log_message(self, fmt, *args):
        pass

    # ---------- 小工具 ----------
    def cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET,HEAD,POST,OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type,Rage,Range")

    def json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.cors()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def send_html(self, html):
        body = html.encode("utf-8")
        self.send_response(200)
        self.cors()
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def serve_ca(self):
        if not (USING_HTTPS and os.path.isfile(CA_CERT)):
            return self.json(404, {"error": "当前是 HTTP 模式，没有 CA 证书"})
        with open(CA_CERT, "rb") as f:
            body = f.read()
        self.send_response(200)
        self.cors()
        self.send_header("Content-Type", "application/x-x509-ca-cert")
        self.send_header("Content-Disposition", 'attachment; filename="TinyMC-Local-CA.crt"')
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass

    # ---------- GET / HEAD ----------
    def do_GET(self):
        u = urlparse(self.path)
        path = u.path
        q = parse_qs(u.query)

        if path == "/p2p" and self.headers.get("Upgrade", "").lower() == "websocket":
            return self.handle_upgrade()

        if path == "/api/p2p/list":
            now = int(time.time() * 1000)
            with LOCK:
                lst = [{
                    "code": r["code"],
                    "name": (r["host"].name or "玩家") + " 的世界",
                    "owner": r["host"].name or "玩家",
                    "players": len(r["guests"]) + 1,
                    "max": CONFIG["max"],
                    "gamemode": "survival",
                    "started": r["created"],
                    "state": "running",
                } for r in ROOMS.values() if r["host"] is not None]
            lst.sort(key=lambda x: -x["started"])
            return self.json(200, {"rooms": lst, "capacity": {"max": CONFIG["max"]}, "updated": now})

        if path == "/api/p2p/has":
            code = clean_code(q.get("code", [""])[0])
            with LOCK:
                r = ROOMS.get(code)
                alive = bool(r and r["host"] is not None)
                players = (len(r["guests"]) + 1) if alive else 0
            return self.json(200, {"has": alive, "players": players, "max": CONFIG["max"]})

        if path in ("/api/health", "/health"):
            with LOCK:
                guests = sum(len(r["guests"]) for r in ROOMS.values())
                rooms = len(ROOMS)
            return self.json(200, {"ok": True, "rooms": rooms, "guests": guests,
                                   "maxPlayers": CONFIG["max"], "uptime": int(time.time() - START)})

        if path == "/api/gate":
            return self.json(200, {"follow": False, "triple": False, "requireAccount": False,
                                   "videos": [], "aiVideos": [], "jump": {}})

        if path in ("/trust", "/证书", "/cert"):
            return self.send_html(_trust_page())

        if path in ("/tinymc-ca.crt", "/ca.crt"):
            return self.serve_ca()

        if path in ("/api/public", "/api/capacity"):
            with LOCK:
                lst = [{"code": r["code"], "name": (r["host"].name or "玩家") + " 的世界",
                        "owner": r["host"].name or "玩家", "players": len(r["guests"]) + 1,
                        "max": CONFIG["max"], "gamemode": "survival", "started": r["created"]}
                       for r in ROOMS.values() if r["host"] is not None]
            if path == "/api/public":
                return self.json(200, {"rooms": lst, "capacity": {"max": CONFIG["max"]}})
            return self.json(200, {"max": CONFIG["max"]})

        if path == "/api/tacz/status":
            st = _tacz_fs_state()
            return self.json(200, {"ok": True, "fsArt": st["fsArt"], "meta": st["meta"], "packs": len(st["packs"])})

        if path in ("/api/languages", "/Languages/index.json"):
            return self.list_languages()

        if path.startswith("/Languages/"):
            return self.serve_language(path[len("/Languages/"):])
        if path.startswith("/mods/"):
            return self.serve_mod(path[len("/mods/"):])

        if path in ("/", "/index.html"):
            page = inline_page()
            if page is None:
                f = os.path.join(ROOT, "index.html")
                if os.path.isfile(f):
                    with open(f, "rb") as fp:
                        page = fp.read()
            if page is not None:
                return self.send_inline(page)

        return self.serve_file(path)

    # ---------- 语言包（Languages/：xxx.lang / xxx.properties） ----------
    LANG_EXT = (".lang", ".properties")

    def _lang_dir(self):
        return os.path.realpath(os.path.join(ROOT, "Languages"))

    def list_languages(self):
        base = self._lang_dir()
        out = []
        try:
            names = sorted(os.listdir(base))
        except OSError:
            names = []
        for fn in names:
            if not fn.lower().endswith(self.LANG_EXT):
                continue
            path = os.path.join(base, fn)
            if not os.path.isfile(path):
                continue
            code = fn.rsplit(".", 1)[0].lower().replace("-", "_")
            if code == "template":
                continue
            name = ""
            try:
                with open(path, encoding="utf-8", errors="ignore") as f:
                    head = f.read(4096)
                for line in head.splitlines():
                    ls = line.strip()
                    if ls.lower().startswith("# name:") or ls.lower().startswith("! name:"):
                        name = ls.split(":", 1)[1].strip()
                        break
            except OSError:
                pass
            out.append({"code": code, "file": "Languages/" + fn, "name": name or code})
        return self.json(200, {"languages": out, "files": [o["file"] for o in out]})

    def serve_language(self, rel):
        rel = unquote(rel)
        base = self._lang_dir()
        full = os.path.realpath(os.path.join(base, rel.replace("\\", "/")))
        if not (full == base or full.startswith(base + os.sep)):
            return self.json(403, {"error": "forbidden"})
        if not os.path.isfile(full):
            return self.json(404, {"error": "not found"})
        if not full.lower().endswith(self.LANG_EXT):
            return self.json(403, {"error": "bad type"})
        with open(full, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.cors()
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError):
                pass
        return

    MOD_EXT = {".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
               ".png": "image/png", ".ogg": "audio/ogg", ".mp3": "audio/mpeg", ".txt": "text/plain; charset=utf-8"}

    def serve_mod(self, rel):
        rel = unquote(rel)
        base = os.path.realpath(os.path.join(ROOT, "mods"))
        full = os.path.realpath(os.path.join(base, rel.replace("\\", "/")))
        if not (full == base or full.startswith(base + os.sep)):
            return self.json(403, {"error": "forbidden"})
        if not os.path.isfile(full):
            return self.json(404, {"error": "not found"})
        ext = os.path.splitext(full)[1].lower()
        if ext not in self.MOD_EXT:
            return self.json(403, {"error": "bad type"})
        with open(full, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.cors()
        self.send_header("Content-Type", self.MOD_EXT[ext])
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if self.command == "HEAD":
            return
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def with_mods(self, page):
        b = mods_boot()
        if not b:
            return page
        i = page.find(b"<head>")
        if i < 0:
            return page
        j = i + 6
        return page[:j] + b + page[j:]

    def send_inline(self, page):
        page = self.with_mods(page)
        etag = '"page-%d"' % len(page)
        if self.headers.get("If-None-Match") == etag:
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        self.send_response(200)
        self.cors()
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("ETag", etag)
        self.send_header("Content-Length", str(len(page)))
        self.end_headers()
        if self.command == "HEAD":
            return
        try:
            self.wfile.write(page)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def serve_file(self, path):
        name = "index.html" if path == "/" else path.lstrip("/")
        if name not in ALLOWED_FILES:
            return self.json(404, {"error": "not found"})
        full = os.path.join(ROOT, name)
        if not os.path.isfile(full):
            return self.json(404, {"error": "缺少文件 " + name})

        size = os.path.getsize(full)
        etag = '"%s"' % hashlib.sha1(("%d-%d" % (size, os.path.getmtime(full))).encode()).hexdigest()[:16]

        if self.headers.get("If-None-Match") == etag:
            self.send_response(304)
            self.send_header("ETag", etag)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return

        start, end, code = 0, size - 1, 200
        rng = self.headers.get("Range")
        if rng and rng.startswith("bytes="):
            parts = rng[6:].split("-")
            try:
                if parts[0] == "":
                    start = max(0, size - int(parts[1]))
                else:
                    start = int(parts[0])
                    if parts[1] != "":
                        end = min(size - 1, int(parts[1]))
                if start > end or start >= size:
                    self.send_response(416)
                    self.send_header("Content-Range", "bytes */%d" % size)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                code = 206
            except (ValueError, IndexError):
                start, end, code = 0, size - 1, 200

        length = end - start + 1
        self.send_response(code)
        self.cors()
        self.send_header("Content-Type", MIME.get(os.path.splitext(full)[1].lower(), "application/octet-stream"))
        self.send_header("Cache-Control", "public, max-age=0, must-revalidate")
        self.send_header("ETag", etag)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(length))
        if code == 206:
            self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, size))
        self.end_headers()
        if self.command == "HEAD":
            return
        left = length
        with open(full, "rb") as f:
            f.seek(start)
            while left > 0:
                chunk = f.read(min(65536, left))
                if not chunk:
                    break
                try:
                    self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    return
                left -= len(chunk)

    def _send_bytes(self, code, data, ctype):
        self.send_response(code)
        self.cors()
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def _read_body(self, max_size=420 * 1024 * 1024):
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except Exception:
            n = 0
        if n <= 0:
            return b""
        if n > max_size:
            raise ValueError("上传文件过大")
        chunks = []
        left = n
        while left > 0:
            b = self.rfile.read(min(left, 1024 * 1024))
            if not b:
                break
            chunks.append(b)
            left -= len(b)
        return b"".join(chunks)

    def do_POST(self):
        u = urlparse(self.path)
        path = u.path
        q = parse_qs(u.query)
        if path == "/api/tacz/import":
            kind = (q.get("kind", ["official"])[0] or "official").lower()
            if kind not in ("official", "addon"):
                return self.json(400, {"error": "未知的导入类型"})
            ctype = self.headers.get("Content-Type", "")
            tmp_files = []
            tmp_out = None
            try:
                body = self._read_body()
                if len(body) < 1024:
                    return self.json(400, {"error": "上传的文件为空或过小"})
                base_jar = None
                if "multipart/form-data" in ctype:
                    parts = _parse_multipart(body, ctype)
                    raw = parts.get("file")
                    raw_base = parts.get("base")
                    if not raw:
                        return self.json(400, {"error": "没有收到上传文件"})
                    suffix = ".jar" if kind == "official" else ".zip"
                    pack_tmp = _save_uploaded_file(raw, suffix)
                    tmp_files.append(pack_tmp)
                    if kind == "official":
                        jar_path = pack_tmp
                    else:
                        pack_path = pack_tmp
                        if raw_base and len(raw_base) > 1024:
                            bj = _save_uploaded_file(raw_base, ".jar")
                            tmp_files.append(bj)
                            base_jar = bj
                else:
                    if kind == "official":
                        jar_path = _save_uploaded_file(body, ".jar")
                        tmp_files.append(jar_path)
                    else:
                        pack_path = _save_uploaded_file(body, ".zip")
                        tmp_files.append(pack_path)
                sys.path.insert(0, os.path.join(ROOT, "tacz_kit"))
                import extract_core as ec
                tmp_out = tempfile.mkdtemp(prefix="tacz_conv_")
                bundle = os.path.join(tmp_out, "bundle")
                if kind == "official":
                    log("页面导入：开始转换官方 TaCZ jar ...")
                    meta = ec.convert_official(jar_path, bundle, mod_dir=os.path.join(ROOT, "mods", "tacz"))
                    zpath = os.path.join(tmp_out, "bundle.zip")
                    ec.zip_bundle(bundle, zpath)
                    with open(zpath, "rb") as f:
                        zbytes = f.read()
                    log("页面导入：官方转换完成，版本 %s，模型 %d 个，压缩包 %.1f MB" % (
                        meta.get("version"), len(meta.get("models") or []), len(zbytes) / 1048576.0))
                else:
                    log("页面导入：开始转换拓展包 ...")
                    delta = ec.convert_addon(pack_path, bundle, mod_dir=os.path.join(ROOT, "mods", "tacz"), base_jar=base_jar)
                    info = delta.get("info") or {}
                    _dm = (delta or {}).get("meta") or {}
                    if not delta or not (_dm.get("gunMeta") or _dm.get("melee")):
                        return self.json(400, {"error": "拓展包内没有可导入的枪械/近战武器内容"})
                    zpath = os.path.join(tmp_out, "bundle.zip")
                    ec.zip_bundle(bundle, zpath)
                    with open(zpath, "rb") as f:
                        zbytes = f.read()
                    log("页面导入：拓展包转换完成，%s，枪 %d 把，刀 %d 把，压缩包 %.1f MB" % (
                        info.get("name") or "未命名", info.get("gunCount", 0), info.get("meleeCount", 0), len(zbytes) / 1048576.0))
                return self._send_bytes(200, zbytes, "application/zip")
            except Exception as e:
                msg = str(e)
                try:
                    import extract_core as ec2
                    if isinstance(e, ec2.PackError):
                        return self.json(400, {"error": msg})
                except Exception:
                    pass
                log("页面导入失败：", e)
                return self.json(500, {"error": "转换失败：" + msg})
            finally:
                for f in tmp_files:
                    try: os.unlink(f)
                    except Exception: pass
                if tmp_out:
                    shutil.rmtree(tmp_out, ignore_errors=True)
        return self.json(404, {"error": "not found"})

    def do_HEAD(self):
        self.do_GET()

    # ---------- WebSocket 握手 ----------
    def handle_upgrade(self):
        key = self.headers.get("Sec-WebSocket-Key")
        if not key:
            self.send_error(400)
            return
        self.send_response(101)
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", ws_accept(key))
        self.end_headers()
        try:
            self.wfile.flush()
        except (OSError, ValueError):
            return
        self.close_connection = True
        p = Peer(self.connection, self.rfile, self.wfile)
        with LOCK:
            PEERS.add(p)
        handle_ws(p)


# ==========================================================================
# 启动
# ==========================================================================
def _usable(ip):
    return (bool(ip) and not ip.startswith("127.") and not ip.startswith("169.254.")
            and not ip.startswith("255.") and ip != "0.0.0.0" and ip.count(".") == 3)


def _parse_fib_trie(text):
    """Termux / Android 上通常没有 ip 命令，但 /proc/net/fib_trie 里有本机地址。"""
    found = []
    lines = text.splitlines()
    for i, line in enumerate(lines):
        m = re.match(r"^\s*\|--\s*(\d+\.\d+\.\d+\.\d+)\s*$", line)
        if m and i + 1 < len(lines) and "/32 host LOCAL" in lines[i + 1]:
            found.append(m.group(1))
    return found


def _netlink_ips():
    """Linux/Android 通用：直接问内核要网卡地址（netlink RTM_GETADDR），不依赖 ip/ifconfig 命令。"""
    if not sys.platform.startswith("linux"):
        return []
    try:
        AF_NETLINK, NETLINK_ROUTE = 16, 0
        RTM_GETADDR, RTM_NEWADDR, NLM_F_REQUEST, NLM_F_DUMP = 22, 20, 1, 0x300
        s = socket.socket(AF_NETLINK, socket.SOCK_RAW, NETLINK_ROUTE)
        s.settimeout(0.5)
        s.send((RTM_GETADDR, NLM_F_REQUEST | NLM_F_DUMP))
        out = []
        while True:
            data = s.recv(65535)
            # struct nlmsghdr: len(4) type(2) flags(2) seq(4) pid(4) = 16 字节
            hdr_type = int.from_bytes(data[4:6], "little")
            hdr_len = int.from_bytes(data[0:4], "little")
            if hdr_type == 3:  # NLMSG_DONE
                break
            if hdr_type != RTM_NEWADDR:
                continue
            # struct ifaddrmsg: family(1) prefixlen(1) flags(1) scope(1) index(4) = 8 字节
            body = data[16:16 + hdr_len]
            if len(body) < 8 or body[0] != socket.AF_INET:
                continue
            # 后面是 rtattr 列表：rtattr.len(2) type(2) data...
            off = 8
            while off + 4 <= hdr_len - 16:
                alen = int.from_bytes(body[off:off + 2], "little")
                atype = int.from_bytes(body[off + 2:off + 4], "little")
                if alen < 4:
                    break
                if atype == 2:  # IFA_LOCAL
                    raw = body[off + 4:off + alen]
                    if len(raw) >= 4:
                        out.append(socket.inet_ntoa(raw[:4]))
                off += (alen + 3) & ~3
        s.close()
        return out
    except Exception:
        return []


def _ipconfig_ips():
    """Windows：解析 ipconfig 里的 IPv4 地址。"""
    out = []
    for cmd in (["ipconfig"], ["ipconfig", "/all"]):
        try:
            r = subprocess.run(cmd, capture_output=True, text=True, timeout=5, errors="ignore")
        except Exception:
            continue
        if r.stdout:
            # 中文系统是「IPv4 地址」，英文是「IPv4 Address」，日文「IPv4 アドレス」
            out += re.findall(r"IPv4[ \t]*[^:：]*[:：][ \t]*(\d+\.\d+\.\d+\.\d+)", r.stdout)
        if out:
            break
    if not out:
        # 再试一次 netsh（ipconfig 被裁掉或输出异常时）
        try:
            r = subprocess.run(["netsh", "interface", "ipv4", "show", "addresses"],
                               capture_output=True, text=True, timeout=5, errors="ignore")
            if r.stdout:
                out += re.findall(r"IP[ \t]*[^:：]*[:：][ \t]*(\d+\.\d+\.\d+\.\d+)", r.stdout)
        except Exception:
            pass
    return out


def local_ips():
    """尽量找出这台机器在局域网里的 IPv4 地址（多个来源，合并去重）。"""
    ips = []

    # 1) Linux / Android：内核 netlink（最可靠，Termux 也适用）
    ips += _netlink_ips()

    # 2) Android / Termux：/proc/net/fib_trie
    try:
        with open("/proc/net/fib_trie") as f:
            ips += _parse_fib_trie(f.read())
    except Exception:
        pass

    # 3) 通用：hostname -I
    try:
        out = subprocess.run(["hostname", "-I"], capture_output=True, text=True, timeout=3).stdout
        ips += out.split()
    except Exception:
        pass

    # 4) ip 命令（装了 iproute2 才有）/ macOS 的 ifconfig
    for cmd in (["ip", "-4", "-o", "addr", "show"], ["ifconfig"]):
        try:
            out = subprocess.run(cmd, capture_output=True, text=True, timeout=3).stdout
        except Exception:
            continue
        ips += re.findall(r"inet\s+(?:addr:)?(\d+\.\d+\.\d+\.\d+)", out)

    # 5) Windows：ipconfig
    if sys.platform.startswith("win"):
        ips += _ipconfig_ips()

    # 6) 通用：hostname 反查（有些系统只有这条路）
    try:
        for r in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ips.append(r[4][0])
    except Exception:
        pass

    # 7) 兜底：连一下公网 DNS，看内核给的这个 socket 用的是哪个本地地址（离线会失败，失败就算了）
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(0.3)
        s.connect(("8.8.8.8", 53))
        ips.append(s.getsockname()[0])
        s.close()
    except Exception:
        pass

    # 去重、过滤回环/链路本地，优先常见家用网段
    uniq = []
    for ip in ips:
        ip = ip.strip()
        if _usable(ip) and ip not in uniq:
            uniq.append(ip)
    uniq.sort(key=lambda x: (0 if x.startswith(("192.168.", "10.", "172.")) else 1, x))
    return uniq


_VIRT = re.compile(r"(docker|veth|br-|virbr|vmnet|vboxnet|virtualbox|vmware|hyper-v|vethernet|"
                   r"loopback|tun|tap|utun|ppp|zt|tailscale|wg|warp|ham|wsl|bridge|awdl|llw|anpi)", re.I)


def _iface_ips():
    """Linux / macOS：网卡名 -> IPv4（if_nameindex + ioctl，比查命令稳，Termux 也能用）。"""
    out = []
    if not (sys.platform.startswith("linux") or sys.platform == "darwin"):
        return out
    try:
        import fcntl
        for _idx, name in socket.if_nameindex():
            try:
                s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
                packed = fcntl.ioctl(s.fileno(), 0x8915, struct.pack("256s", name[:15].encode()))
                s.close()
                ip = socket.inet_ntoa(packed[20:24])
                if _usable(ip):
                    out.append((name, ip))
            except Exception:
                pass
    except Exception:
        pass
    return out


def _getifaddrs_ips():
    """Linux / Android / macOS：用 libc 的 getifaddrs 枚举网卡地址。

    安卓上跑在 IDE 里（Pydroid、AIDE、QPython…）时：netlink 常被 SELinux 拦、
    /proc/net/fib_trie 读不到、ip/ifconfig 命令也不一定有，而 libc 的 getifaddrs
    只是读内核已经维护好的接口表，不需要 root、不需要网络、不需要外部命令，
    是这几条路里最稳的一条。
    """
    if not (sys.platform.startswith("linux") or sys.platform == "darwin"):
        return []
    try:
        import ctypes
    except Exception:
        return []
    libc = None
    for cand in ("libc.so", "libc.so.6", "libc", "libSystem.B.dylib"):
        try:
            libc = ctypes.CDLL(cand, use_errno=True)
            break
        except Exception:
            libc = None
    if libc is None:
        try:
            import ctypes.util
            libc = ctypes.CDLL(ctypes.util.find_library("c"), use_errno=True)
        except Exception:
            return []
    try:
        getifaddrs, freeifaddrs = libc.getifaddrs, libc.freeifaddrs
    except Exception:
        return []

    class sockaddr(ctypes.Structure):
        _fields_ = [("sa_family", ctypes.c_ushort), ("sa_data", ctypes.c_ubyte * 14)]

    class sockaddr_in(ctypes.Structure):
        _fields_ = [("sin_family", ctypes.c_ushort), ("sin_port", ctypes.c_ushort),
                    ("sin_addr", ctypes.c_ubyte * 4), ("sin_zero", ctypes.c_ubyte * 8)]

    class ifaddrs(ctypes.Structure):
        pass

    # struct ifaddrs（Linux）：next, name, flags, addr, netmask, ifu/dstaddr, data
    ifaddrs._fields_ = [("ifa_next", ctypes.POINTER(ifaddrs)),
                        ("ifa_name", ctypes.c_char_p),
                        ("ifa_flags", ctypes.c_uint),
                        ("ifa_addr", ctypes.POINTER(sockaddr)),
                        ("ifa_netmask", ctypes.POINTER(sockaddr)),
                        ("ifa_ifu", ctypes.POINTER(sockaddr)),
                        ("ifa_data", ctypes.c_void_p)]

    ptr = ctypes.POINTER(ifaddrs)()
    try:
        if getifaddrs(ctypes.byref(ptr)) != 0:
            return []
    except Exception:
        return []
    out = []
    try:
        cur = ptr
        seen = 0
        while cur and seen < 512:
            seen += 1
            it = cur.contents
            cur = it.ifa_next
            if not bool(it.ifa_addr):
                continue
            if it.ifa_addr.contents.sa_family != socket.AF_INET:
                continue
            flags = it.ifa_flags
            if not (flags & 0x1):       # IFF_UP
                continue
            if flags & 0x8:             # IFF_LOOPBACK
                continue
            sa = ctypes.cast(it.ifa_addr, ctypes.POINTER(sockaddr_in)).contents
            ip = socket.inet_ntoa(bytes(bytearray(sa.sin_addr)))
            name = (it.ifa_name or b"").decode("utf-8", "ignore")
            if _usable(ip):
                out.append((name, ip))
    finally:
        try:
            freeifaddrs(ptr)
        except Exception:
            pass
    return out


def _android_ips():
    """安卓：没有 ip 命令时，system_properties 里还留着 Wi-Fi / 有线的 DHCP 地址。"""
    if "ANDROID_ROOT" not in os.environ and "ANDROID_DATA" not in os.environ:
        return []
    out = []
    keys = ("dhcp.wlan0.ipaddress", "dhcp.eth0.ipaddress", "dhcp.wlan1.ipaddress",
            "dhcp.rmnet_data0.ipaddress", "net.dns1")
    for k in keys:
        for run in (lambda c: subprocess.run(c, capture_output=True, text=True, timeout=3,
                                             errors="ignore").stdout,
                    lambda c: os.popen(" ".join(c)).read()):
            try:
                txt = run(["getprop", k]) or ""
            except Exception:
                continue
            for ip in re.findall(r"\d+\.\d+\.\d+\.\d+", txt):
                if _usable(ip):
                    out.append(("wlan0" if "wlan" in k else "?", ip))
            break
    return out


def _win_iface_ips(text=None):
    """Windows：ipconfig 的每个网卡段落 -> (网卡名, IPv4)。（text 只为测试时喂样例）"""
    out = []
    if text is None:
        if not sys.platform.startswith("win"):
            return out
        try:
            r = subprocess.run(["ipconfig"], capture_output=True, text=True, timeout=6, errors="ignore")
            text = r.stdout or ""
        except Exception:
            return out
    name = "?"
    for line in text.splitlines():
        t = line.strip()
        if not t:
            continue
        # 段落标题，例如「无线局域网适配器 WLAN:」「Ethernet adapter Ethernet:」
        if t.endswith(":") and "." not in t and not re.search(r"\d+\.\d+\.\d+\.\d+", t):
            name = t[:-1].strip()
            continue
        m = re.search(r"(?:IPv4|IP)[ \t]*[^:：]*[:：][ \t]*(\d+\.\d+\.\d+\.\d+)", t)
        if m and _usable(m.group(1)):
            out.append((name, m.group(1)))
    return out


def _score(name, ip):
    """家用网段优先，虚拟网卡/VPN 靠后（不是排除：只有一个地址时照样用它）。"""
    if ip.startswith("192.168."):
        s = 100
    elif ip.startswith("10."):
        s = 85
    elif re.match(r"172\.(1[6-9]|2\d|3[01])\.", ip):
        s = 75
    elif ip.startswith("100."):
        s = 15          # 运营商 CGNAT / Tailscale 那类地址
    else:
        s = 45
    if _VIRT.search(name or ""):
        s -= 60
    return s


def local_ifaces():
    """[(网卡名, IP, 分数)]，从高到低。几个来源合并，同一个 IP 留分最高的那条。"""
    got = []
    got += _getifaddrs_ips()
    got += _iface_ips()
    got += _android_ips()
    got += _win_iface_ips()
    for ip in local_ips():
        got.append(("?", ip))
    best = {}
    for name, ip in got:
        if not _usable(ip):
            continue
        sc = _score(name, ip)
        if ip not in best or sc > best[ip][1]:
            best[ip] = (name, sc)
    return sorted(((n, ip, sc) for ip, (n, sc) in best.items()), key=lambda t: -t[2])


def _cert_hosts(extra_ip=""):
    """证书要覆盖的地址：本机回环 + 所有探测到的局域网 IP。"""
    hosts = ["127.0.0.1", "::1"]
    try:
        for _name, ip, _score in local_ifaces():
            if ip and ip not in hosts:
                hosts.append(ip)
    except Exception:
        pass
    extra = (extra_ip or "").strip()
    if extra and extra not in hosts:
        hosts.append(extra)
    return hosts


def _run_openssl(args, timeout=40):
    kwargs = {}
    if os.name == "nt":
        kwargs["creationflags"] = 0x08000000  # CREATE_NO_WINDOW
    return subprocess.run(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          timeout=timeout, **kwargs)


def _write_private(path, data):
    with open(path, "wb") as f:
        f.write(data)
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass


def _make_ca_cryptography():
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([
        x509.NameAttribute(NameOID.COMMON_NAME, "TinyMC Local CA"),
        x509.NameAttribute(NameOID.ORGANIZATION_NAME, "TinyMC LAN"),
    ])
    now = datetime.datetime.now(datetime.timezone.utc)
    builder = (x509.CertificateBuilder()
               .subject_name(name).issuer_name(name)
               .public_key(key.public_key())
               .serial_number(x509.random_serial_number())
               .not_valid_before(now - datetime.timedelta(days=1))
               .not_valid_after(now + datetime.timedelta(days=3650))
               .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
               .add_extension(x509.KeyUsage(
                   digital_signature=True, content_commitment=False, key_encipherment=False,
                   data_encipherment=False, key_agreement=False, key_cert_sign=True,
                   crl_sign=True, encipher_only=False, decipher_only=False), critical=True)
               .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()),
                              critical=False))
    cert = builder.sign(key, hashes.SHA256())
    with open(CA_CERT, "wb") as f:
        f.write(cert.public_bytes(serialization.Encoding.PEM))
    _write_private(CA_KEY, key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.TraditionalOpenSSL,
        serialization.NoEncryption()))


def _make_leaf_cryptography(hosts):
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID, ExtendedKeyUsageOID

    with open(CA_KEY, "rb") as f:
        ca_key = serialization.load_pem_private_key(f.read(), password=None)
    with open(CA_CERT, "rb") as f:
        ca_cert = x509.load_pem_x509_certificate(f.read())

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([
        x509.NameAttribute(NameOID.COMMON_NAME, "TinyMC LAN"),
        x509.NameAttribute(NameOID.ORGANIZATION_NAME, "TinyMC LAN"),
    ])
    now = datetime.datetime.now(datetime.timezone.utc)
    san = [x509.DNSName("localhost")]
    seen = set()
    for ip in hosts:
        try:
            addr = ipaddress.ip_address(ip)
        except ValueError:
            continue
        if str(addr) in seen:
            continue
        seen.add(str(addr))
        san.append(x509.IPAddress(addr))
    builder = (x509.CertificateBuilder()
               .subject_name(name).issuer_name(ca_cert.subject)
               .public_key(key.public_key())
               .serial_number(x509.random_serial_number())
               .not_valid_before(now - datetime.timedelta(days=1))
               .not_valid_after(now + datetime.timedelta(days=395))
               .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
               .add_extension(x509.KeyUsage(
                   digital_signature=True, content_commitment=False, key_encipherment=True,
                   data_encipherment=False, key_agreement=False, key_cert_sign=False,
                   crl_sign=False, encipher_only=False, decipher_only=False), critical=True)
               .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]),
                              critical=False)
               .add_extension(x509.SubjectAlternativeName(san), critical=False)
               .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(
                   ca_key.public_key()), critical=False)
               .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()),
                              critical=False))
    cert = builder.sign(ca_key, hashes.SHA256())
    with open(SERVER_CERT, "wb") as f:
        f.write(cert.public_bytes(serialization.Encoding.PEM))
    with open(SERVER_CHAIN, "wb") as f:
        f.write(cert.public_bytes(serialization.Encoding.PEM))
        f.write(ca_cert.public_bytes(serialization.Encoding.PEM))
    _write_private(SERVER_KEY, key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.TraditionalOpenSSL,
        serialization.NoEncryption()))


def _make_ca_openssl():
    cnf = os.path.join(CERT_DIR, "ca.cnf")
    with open(cnf, "w", encoding="utf-8") as f:
        f.write("""[req]
distinguished_name=dn
x509_extensions=v3_ca
prompt=no
[dn]
CN=TinyMC Local CA
O=TinyMC LAN
[v3_ca]
basicConstraints=critical,CA:TRUE,pathlen:0
keyUsage=critical,keyCertSign,cRLSign
subjectKeyIdentifier=hash
""")
    r = _run_openssl(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                      "-keyout", CA_KEY, "-out", CA_CERT, "-days", "3650",
                      "-sha256", "-config", cnf])
    if r.returncode != 0:
        raise RuntimeError((r.stderr or b"").decode("utf-8", "ignore")[-500:])


def _make_leaf_openssl(hosts):
    cnf = os.path.join(CERT_DIR, "leaf.cnf")
    lines = ["[req]", "distinguished_name=dn", "prompt=no",
             "[dn]", "CN=TinyMC LAN", "O=TinyMC LAN",
             "[v3_leaf]", "basicConstraints=critical,CA:FALSE",
             "keyUsage=critical,digitalSignature,keyEncipherment",
             "extendedKeyUsage=serverAuth", "subjectAltName=@alt_names",
             "[alt_names]", "DNS.1=localhost"]
    n = 1
    for ip in hosts:
        try:
            ipaddress.ip_address(ip)
        except ValueError:
            continue
        if ip == "127.0.0.1" or ip == "::1" or ip in hosts:
            n += 1
            lines.append("IP.%d=%s" % (n, ip))
    with open(cnf, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    csr = os.path.join(CERT_DIR, "server.csr")
    r = _run_openssl(["openssl", "req", "-new", "-newkey", "rsa:2048", "-nodes",
                      "-keyout", SERVER_KEY, "-out", csr, "-config", cnf])
    if r.returncode != 0:
        raise RuntimeError((r.stderr or b"").decode("utf-8", "ignore")[-500:])
    r = _run_openssl(["openssl", "x509", "-req", "-in", csr, "-CA", CA_CERT,
                      "-CAkey", CA_KEY, "-CAcreateserial", "-out", SERVER_CERT,
                      "-days", "395", "-sha256", "-extfile", cnf,
                      "-extensions", "v3_leaf"])
    if r.returncode != 0:
        raise RuntimeError((r.stderr or b"").decode("utf-8", "ignore")[-500:])
    with open(SERVER_CHAIN, "wb") as out:
        with open(SERVER_CERT, "rb") as f:
            out.write(f.read())
        with open(CA_CERT, "rb") as f:
            out.write(f.read())


def _make_fallback_cert():
    """没有任何证书工具时的兜底：只覆盖 localhost/127.0.0.1/::1。"""
    cert_pem = b"""-----BEGIN CERTIFICATE-----
MIIDUjCCAjqgAwIBAgIUD4RM6likVlwqvvCtQoX9MUpIkbwwDQYJKoZIhvcNAQEL
BQAwIDEeMBwGA1UEAwwVVGlueU1DIExvY2FsIEZhbGxiYWNrMB4XDTI2MTIyNzAz
NTUwN1oXDTM2MTIyNDAzNTUwN1owIDEeMBwGA1UEAwwVVGlueU1DIExvY2FsIEZh
bGxiYWNrMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA2HaaCG3MFHFt
1X3RPViAXeJkBm1+LtFbRIo3xSb0SyQB9K1g9BzXpGOOe/bhHxuDsyS1sIbjwwSp
eUovJGnm+dTL+vRMQerlAaHU22KiB6pW/oT4+UFnD09D2Ju1CF08eh7hsGoqu3OC
XEaVk0E2y+xzKa/4WRpJSEkbg+ynVfxZ7yoHAJ7JrUIfFk9ZXupi1tkGpHocf/B2
ZB01UPKKq/rPXxMdmst3I2+ajUQ7tkb/ispjsSv84yjIHdvxBYljg0jHDrJnOxNp
RApn4yvmgp5oVkkufeK8yQZzGB11zYCuPMCqo0FnQBFaOyCwC84ef9QxKiHbocZO
K7QRmm27LwIDAQABo4GDMIGAMAwGA1UdEwEB/wQCMAAwDgYDVR0PAQH/BAQDAgWg
MBMGA1UdJQQMMAoGCCsGAQUFBwMBMCwGA1UdEQQlMCOCCWxvY2FsaG9zdIcEfwAA
AYcQAAAAAAAAAAAAAAAAAAAAATAdBgNVHQ4EFgQU5EWqoh8Q3U16lMf8QEPf6r1S
5A8wDQYJKoZIhvcNAQELBQADggEBANVOVh3WUSminuMTuC+5nAFwXQGVXOV/6FQF
wRzqQ9RKs3Cw3O2JqZyy3PF/L9LlP+t0LAIy7TfOYH2SpfiCMPDwnm4n4jgfPHCP
aEHzK4mTqroi/4AEhpTHHP+Az6vUkfnS4LOG2zu39ewTsNt4YluFvNDyT4EuKaJr
hms0Rpe0XE2UNq9fiqa+VEL99CFlGbEL3JXxUJrUkK+HIazOY6p+hlOGSjsty9O+
siPMowOwaPjvRn2UYBOpYAIp4vfghD9eFbnlDDo5e1y2Yj87UdLMAYCmAQkGk9Um
W2PJOE1PAQyXujcxmZ2HeuwDxdDsXOjiOhpDvvP3SE/uy8udpLE=
-----END CERTIFICATE-----
"""
    key_pem = b"""-----BEGIN PRIVATE KEY-----
MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQDYdpoIbcwUcW3V
fdE9WIBd4mQGbX4u0VtEijfFJvRLJAH0rWD0HNekY4579uEfG4OzJLWwhuPDBKl5
Si8kaeb51Mv69ExB6uUBodTbYqIHqlb+hPj5QWcPT0PYm7UIXTx6HuGwaiq7c4Jc
RpWTQTbL7HMpr/hZGklISRuD7KdV/FnvKgcAnsmtQh8WT1le6mLW2Qakehx/8HZk
HTVQ8oqr+s9fEx2ay3cjb5qNRDu2Rv+KymOxK/zjKMgd2/EFiWODSMcOsmc7E2lE
CmfjK+aCnmhWSS594rzJBnMYHXXNgK48wKqjQWdAEVo7ILALzh5/1DEqIduhxk4r
tBGabbsvAgMBAAECggEAEBVj5Ytu9fflns7N7L52L0Oihf29ufHRU7rnYO0/ipO+
13TIdurrtOm2zQwvdvW+5+Eq5NZo9vUSOJJkBVMfF+IRU/Cx99XhtSjWnYRrIKGt
/BRaQX70DuWnV2FeZqQy2aoQv+Brk2kGPx/5fisCzM0hU3AhRlGXL1lLQ5aialeG
QnRjoCYRzsiZSNwcedzvw99wQz3QUtzg265qY5QKR/6miQgRJTm9JiyJRgzXJpCA
5l4QXcFXXepGn5LpWHBLO+dqfYvvbbD1AdklnZVh26dbWM9ZfNqxF8QURqK4Q+Gy
+7nBSk8wHxDbKdh9ot2ZGa1Da7F/E5pC8Bq0fqpurQKBgQDx2nCe/+H60201LTZz
mqGpX1KEx35yJ+SWuz1BCNTYnLcTTvd8D/V3nMjEHpaGq68zAvd8L1XRykSMdZjn
sJSfDCkVfluwKAS3Aigo9b5xGylD3gvTc6A2nSVZT6xm2G3h2EY0JZdaTDaDKLWB
Q10Kgf0fgW/w4t1uBFNVOg7YxQKBgQDlH/eEGcckBoXeMGq1WWIcLlxPnv8a/yme
LY1wRf2U0+NQ1R3bJWC3YBSO9LtCn4WO7D0Pu/8rDrYZVefhb/9F1b7p8wv8MzzR
Y+qHH4dn8ZsZeSz2uMN8gBc/cIqPpgh5nyLnM7+9gLJfskGSprsMgwntaapVGA3i
XnCOCni7YwKBgGkAQmb1hwHj6wTsRTi5iLhFF0loZ0Bei4LZdcWXdPk6SM2MOixV
rWep3Qwwj3+WaDEId7QlxOeZHluw7pqgclX+7JNVUa9QIIPn3tGxp2XpueeqLo42
I/eyEDYPPjVEf6hOwmP/cg+VCRG2id6+BVX7i46zHouBo0sRe7CDzVBVAoGAGk/P
dsYXDlYJbXiV6Hl5QM86HpKdrRX8S4PjqC8BbePfSNsQcKgcMTLBaaFFF+OFzOHo
KTRnmyQ3WTV6SXM5F2XyZJ9akv23UDxvJFFElXUzYHt/5F1XZaa4BLsBznk8o+rY
cUCKFlL/KOopiZPICynJLBBkVR1MCuDZgBZHww0CgYEA6cBKUcqyi+Pu0KWL2z1H
VDX+XJ07i28wfxhuX76yNVceWTYqHB1e6XnpcabUTTDls6i+Q2PBR5WXUVIdn8il
danHQW6DjrX49chITeGYCVa2xql/I/7jTnZmJLbdS7v4Mfrml0cid3M1vyYy/JFf
xO84JYy16e1ijPIWTfH7DqM=
-----END PRIVATE KEY-----
"""
    with open(SERVER_CERT, "wb") as f:
        f.write(cert_pem)
    with open(SERVER_CHAIN, "wb") as f:
        f.write(cert_pem)
    _write_private(SERVER_KEY, key_pem)


def _cert_covers_hosts(hosts):
    """有 cryptography 时检查现有服务器证书是否覆盖当前所有 IP。"""
    try:
        from cryptography import x509
        with open(SERVER_CERT, "rb") as f:
            cert = x509.load_pem_x509_certificate(f.read())
        # 过期或快过期的证书也重签，避免“能复用但浏览器不认”。
        try:
            if cert.not_valid_after_utc <= datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(days=7):
                return False
        except AttributeError:
            if cert.not_valid_after <= datetime.datetime.utcnow() + datetime.timedelta(days=7):
                return False
        san = cert.extensions.get_extension_for_class(x509.SubjectAlternativeName).value
        have = set()
        for name in san:
            if isinstance(name, x509.IPAddress):
                have.add(str(name.value))
        need = set()
        for ip in hosts:
            try:
                need.add(str(ipaddress.ip_address(ip)))
            except ValueError:
                pass
        return need.issubset(have)
    except Exception:
        return False


def ensure_tls(extra_ip=""):
    """生成/复用本地 CA 和服务器证书，返回 (cert, key, ca) 或 None。"""
    global CERT_ERROR
    try:
        os.makedirs(CERT_DIR, exist_ok=True)
        hosts = _cert_hosts(extra_ip)
        have_ca = os.path.isfile(CA_CERT) and os.path.isfile(CA_KEY)
        # 优先 cryptography（如果用户环境正好有）；没有就用系统 openssl；再没有就兜底。
        try:
            import cryptography  # noqa: F401
            has_crypto = True
        except Exception:
            has_crypto = False
        has_openssl = shutil.which("openssl") is not None
        if has_crypto:
            if not have_ca:
                _make_ca_cryptography()
            if not _cert_covers_hosts(hosts):
                _make_leaf_cryptography(hosts)
        elif has_openssl:
            if not have_ca:
                _make_ca_openssl()
            _make_leaf_openssl(hosts)
        else:
            _make_fallback_cert()
            CERT_ERROR = "没有 cryptography/openssl，只能用兜底证书（局域网 IP 可能仍提示不安全）"
        # 服务器证书 + CA 链
        cert = SERVER_CHAIN if os.path.isfile(SERVER_CHAIN) else SERVER_CERT
        if not (os.path.isfile(cert) and os.path.isfile(SERVER_KEY)):
            raise RuntimeError("证书文件没有生成成功")
        return cert, SERVER_KEY, (CA_CERT if os.path.isfile(CA_CERT) else "")
    except Exception as e:
        CERT_ERROR = str(e)
        return None


def _trust_page():
    return """<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>TinyMC 本地证书</title>
<style>body{font:16px/1.75 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;
max-width:640px;margin:40px auto;padding:0 20px;color:#222;background:#fff}h1{font-size:22px}
code{background:#f2f2f2;padding:2px 5px;border-radius:4px}a{color:#0a58ca}.box{background:#f7f7f7;
border:1px solid #ddd;border-radius:10px;padding:14px 16px;margin:16px 0}</style>
<h1>TinyMC 本地 HTTPS 证书</h1>
<p>手机陀螺仪需要 HTTPS。第一次打开会提示证书不安全，这是正常的：证书是本机生成的，不是公网 CA。</p>
<div class="box"><b>Android</b><br>下载并安装 <a href="/tinymc-ca.crt">TinyMC 根证书</a>：设置 → 安全 → 加密与凭据 → 安装证书 → CA 证书。</div>
<div class="box"><b>iPhone / iPad</b><br>用 Safari 打开 <a href="/tinymc-ca.crt">TinyMC 根证书</a> 并安装描述文件；再到 设置 → 通用 → 关于本机 → 证书信任设置，打开 TinyMC Local CA 的完全信任。</div>
<div class="box"><b>装完后</b><br>回到游戏地址，刷新页面；地址栏应不再提示不安全，陀螺仪就能授权。</div>
<p>不想装证书也可以：第一次提示时点“继续访问”，部分浏览器仍能用；如果陀螺仪仍提示需要 HTTPS，就必须装上面的根证书。</p>
</html>"""


def main():
    global USING_HTTPS, CERT_ERROR
    ap = argparse.ArgumentParser(description="TinyMC 局域网启动器（纯 Python）")
    ap.add_argument("--port", type=int, default=CONFIG["port"])
    ap.add_argument("--host", default=CONFIG["host"])
    ap.add_argument("--max", type=int, default=CONFIG["max"])
    ap.add_argument("--limit", type=int, default=CONFIG["limit"])
    ap.add_argument("--grace", type=int, default=CONFIG["grace"])
    ap.add_argument("--no-open", action="store_true", help="不自动打开浏览器")
    ap.add_argument("--http", action="store_true", help="只用 HTTP（旧模式；默认 HTTP 和 HTTPS 同时开）")
    ap.add_argument("--https-port", type=int, default=0, help="HTTPS 端口（默认：HTTP 端口 + 1）")
    ap.add_argument("--ip", default="", help="手动指定要显示的局域网 IP（自动探测失败时用）")
    ap.add_argument("--diag", action="store_true", help="打印每个探测渠道各自找到几个地址（排查用）")
    args = ap.parse_args()

    CONFIG.update(port=args.port, host=args.host, max=max(2, args.max),
                  limit=max(1, args.limit), grace=max(0, args.grace))

    page = inline_page()
    if page is not None:
        print("  页面已内联在这个 .py 里，只用同级目录的 payload.bin")
        if not os.path.isfile(os.path.join(ROOT, "payload.bin")):
            print("⚠ 同级目录缺 payload.bin，页面会加载不出来")
            print("  把 payload.bin 和本脚本放在同一个文件夹再运行。\n")
    else:
        missing = [f for f in ("index.html", "payload.bin") if not os.path.isfile(os.path.join(ROOT, f))]
        if missing:
            print("⚠ 这个文件夹里缺少：%s" % "、".join(missing))
            print("  把本脚本和 index.html、payload.bin 放在同一个文件夹再运行。\n")

    want = CONFIG["port"]
    manual_port = (ap.get_default("port") != want)
    httpd = None
    last = None
    for cand in range(want, want + (1 if manual_port else 20)):
        try:
            httpd = ThreadingHTTPServer((CONFIG["host"], cand), Handler)
            CONFIG["port"] = cand
            break
        except OSError as e:
            last = e
    if httpd is None:
        print("启动失败：端口 %d 被占用了（%s）" % (want, last))
        print("换个端口再试：python %s --port %d" % (os.path.basename(__file__), want + 1))
        sys.exit(1)
    if CONFIG["port"] != want:
        print("  （端口 %d 被占用，改用 %d）" % (want, CONFIG["port"]))
    httpd.daemon_threads = True

    # HTTP 始终保留（兼容老环境）；默认再同时开一个 HTTPS 端口。
    httpsd = None
    https_port = 0
    cafile = ""
    if args.http:
        USING_HTTPS = False
        print("  ⚠ 这次只用 HTTP 启动：手机浏览器会禁用陀螺仪。")
    else:
        tls = ensure_tls(args.ip)
        if tls:
            certfile, keyfile, cafile = tls
            try:
                ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
                try:
                    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
                except Exception:
                    pass
                ctx.load_cert_chain(certfile, keyfile)
                https_want = args.https_port or (CONFIG["port"] + 1)
                if https_want == CONFIG["port"] or https_want < 1 or https_want > 65535:
                    https_want = CONFIG["port"] + 1
                last_https = None
                for hcand in range(https_want, min(65535, https_want + 19) + 1):
                    try:
                        httpsd = ThreadingHTTPServer((CONFIG["host"], hcand), Handler)
                        https_port = hcand
                        break
                    except OSError as he:
                        last_https = he
                if httpsd is not None:
                    if https_port != https_want:
                        print("  （HTTPS 端口 %d 被占用，改用 %d）" % (https_want, https_port))
                    httpsd.daemon_threads = True
                    httpsd.socket = ctx.wrap_socket(httpsd.socket, server_side=True)
                    USING_HTTPS = True
                else:
                    CERT_ERROR = "HTTPS 端口 %d 被占用了（%s）" % (https_want, last_https)
                    USING_HTTPS = False
            except Exception as e:
                CERT_ERROR = "TLS 初始化失败：%s" % e
                USING_HTTPS = False
                if httpsd is not None:
                    try:
                        httpsd.server_close()
                    except Exception:
                        pass
                    httpsd = None
                https_port = 0
        else:
            USING_HTTPS = False
        if not USING_HTTPS:
            print("  ⚠ HTTPS 没开起来：%s" % (CERT_ERROR or "未知错误"))
            print("    已只保留 HTTP；手机陀螺仪会不可用。")
            print("    想重试：删掉 tinymc-certs 文件夹再启动；或安装 openssl 后重试。")

    http_url = "http://127.0.0.1:%d/" % CONFIG["port"]
    https_url = ("https://127.0.0.1:%d/" % https_port) if USING_HTTPS else ""
    # 本机自动打开用 HTTP（兼容性最好）；HTTPS 地址同时打印供需要陀螺仪的手机用。
    url = http_url
    print()
    print("  TinyMC 局域网服务器已启动%s" % ("（HTTP + HTTPS 同时可用）" if USING_HTTPS else "（HTTP）"))
    print("  ------------------------------------------")
    lan = local_ifaces()
    if args.diag:
        def _cnt(fn):
            try:
                return len(fn())
            except Exception as e:
                return "出错(%s)" % e
        print("  [诊断] getifaddrs=%s netlink=%s fib_trie=%s 外部命令=%s android=%s"
              % (_cnt(_getifaddrs_ips), _cnt(lambda: _netlink_ips()),
                 _cnt(lambda: _parse_fib_trie(open("/proc/net/fib_trie").read())),
                 _cnt(local_ips), _cnt(_android_ips)))
    manual = (args.ip or "").strip()
    if manual:
        if not _usable(manual):
            print("  --ip 给的地址不像局域网 IPv4：%s" % manual)
        else:
            lan = [("手动指定", manual, 999)] + [x for x in lan if x[1] != manual]
    if lan:
        name, ip, _sc = lan[0]
        print("  局域网 HTTP ： http://%s:%d/%s" % (ip, CONFIG["port"], ("  （%s）" % name) if name != "?" else ""))
        if USING_HTTPS:
            print("  局域网 HTTPS： https://%s:%d/%s" % (ip, https_port, ("  （%s）" % name) if name != "?" else ""))
        if len(lan) > 1:
            print("  这个地址发给朋友（同一 Wi-Fi / 同一热点下才能连）：")
            for n, ip2, _s in lan[1:5]:
                print("            HTTP  http://%s:%d%s" % (ip2, CONFIG["port"], ("  （%s）" % n) if n != "?" else ""))
                if USING_HTTPS:
                    print("            HTTPS https://%s:%d%s" % (ip2, https_port, ("  （%s）" % n) if n != "?" else ""))
    else:
        print("  局域网： 没找到本机 IP —— 这台机器可能没连 Wi-Fi/网线，或者地址是自动分配失败的那种")
        print("          1) 先确认连着 Wi-Fi（手机别开飞行模式、电脑别只插着网线却没连）")
        print("          2) 手动指定，看到自己 IP 就这样启动：")
        print("             python %s --ip 192.168.1.23" % os.path.basename(__file__))
        print("          3) 自己 IP 在哪看：Windows「设置 → 网络和 Internet → WLAN → 硬件属性 → IPv4 地址」，")
        print("             Android「设置 → WLAN → 当前网络 → IP 地址」，iPhone 点 Wi-Fi 右边的 i，")
        print("             macOS「系统设置 → 网络 → Wi-Fi → 详细信息」，Linux 用 ip addr")
        try:
            names = "、".join(n for _i, n in socket.if_nameindex()) or "（读不到）"
        except Exception:
            names = "（读不到）"
        print("          这台机器上认到的网卡：%s" % names)
        print("          （上面没有 wlan/eth/en 之类，说明系统没把网卡报出来：换成手动 --ip 最快）")
        print("          想知道是哪条路断了：加 --diag 再跑一次，会打印每个渠道各找到几个地址")
    print("  本机 HTTP ： %s" % http_url)
    if USING_HTTPS:
        print("  本机 HTTPS： %s" % https_url)
    if USING_HTTPS:
        if cafile:
            print("  证书：   %s/tinymc-ca.crt" % http_url.rstrip("/"))
            print("  第一次打开 HTTPS 会提示“不安全”，这是本机证书：点“继续访问”即可。")
            print("  如果手机陀螺仪仍提示需要 HTTPS：打开上面的证书链接安装一次根证书。")
            print("    Android：设置 → 安全 → 加密与凭据 → 安装证书 → CA 证书")
            print("    iPhone：Safari 下载 → 设置 → 通用 → VPN 与设备管理 安装")
            print("            再 设置 → 通用 → 关于本机 → 证书信任设置 → 打开 TinyMC Local CA")
            print("    装完刷新 HTTPS 游戏页面，地址栏不再提示不安全，陀螺仪就能授权。")
        else:
            print("  ⚠ 当前用的是内置兜底证书，只能保证本机 localhost 可用；")
            print("    手机访问局域网 IP 可能仍提示不安全，陀螺仪也可能无法授权。")
            print("    建议安装 cryptography（pip install cryptography）或 openssl 后删掉 tinymc-certs 重试。")
    print("  每间最多 %d 人；同时最多 %d 间；房主断开保留 %d 秒" % (CONFIG["max"], CONFIG["limit"], CONFIG["grace"]))
    print("  按 Ctrl+C 停止")
    try:
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "局域网地址.txt"), "w", encoding="utf-8") as f:
            f.write("TinyMC 局域网地址\n\n")
            if lan:
                for n, ip2, _s in lan[:5]:
                    f.write("HTTP ： %s\n" % ("http://%s:%d/%s" % (ip2, CONFIG["port"], ("  （%s）" % n) if n != "?" else "")))
                    if USING_HTTPS:
                        f.write("HTTPS： %s\n" % ("https://%s:%d/%s" % (ip2, https_port, ("  （%s）" % n) if n != "?" else "")))
                f.write("\n上面第一条发给朋友（同一 Wi-Fi 下）。HTTP 兼容性最好；需要手机陀螺仪时用 HTTPS。\n")
            else:
                f.write("没找到本机 IP。用 --ip 手动指定，例如：\n")
                f.write("python %s --ip 192.168.1.23\n" % os.path.basename(__file__))
            f.write("\n本机 HTTP ： %s\n" % http_url)
            if USING_HTTPS:
                f.write("本机 HTTPS： %s\n" % https_url)
                f.write("手机装根证书：%s/tinymc-ca.crt\n" % http_url.rstrip("/"))
        print("  （地址也写进了这个文件夹的「局域网地址.txt」）")
    except Exception:
        pass
    if lan:
        print("  手机上自己玩用「本机」地址；朋友要用「局域网」那个地址（同一 Wi-Fi）。")
    print("  ------------------------------------------")
    print()

    def open_browser():
        # Termux 里 webbrowser 通常打不开（没有注册的浏览器），优先用 termux-open-url
        for cmd in (["termux-open-url", url],):
            try:
                subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                return
            except Exception:
                pass
        try:
            webbrowser.open(url)
        except Exception:
            pass

    if not args.no_open:
        threading.Timer(1.0, open_browser).start()

    if httpsd is not None:
        threading.Thread(target=httpsd.serve_forever, name="tinymc-https", daemon=True).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n正在关闭…")
        try:
            httpd.shutdown()
        except Exception:
            pass
        if httpsd is not None:
            try:
                httpsd.shutdown()
            except Exception:
                pass


if __name__ == "__main__":
    main()

#__TINYMC_DATA_DO_NOT_EDIT__
##eNq1PGt328aV3/0rJmxdAg4JkZQsy6SkNHGSTbZx4xOr221VbQ5IDsmxQAAFQMmMqnOcun4osaI0sfN02rwcu9lYttM8FD/i/7IrUNQn/4W9dwaPAUgpsk/XiSVg5s7Mfd87MxeefKxu1byuTUnLaxvT+ybxFzF0szmVeaWVP/LrDLZRvQ6/
#2tTTSa2lOy71pjIdr5GfwF635jDbI65Tm8rULLPBmtoJNzM9OSI6IojpfSMHSP/+h/7tL3pvXNla/+TB3Q/8y9f8tXeIrXcNS69rVWaSzR9e91dW/Zu3/DPnt+68v3XxWu/891uX/+6v/81fW93+4vyDuxe2X73vn1ndvnS/9+532+9+Qwr7
#yYGRfUqjY9Y8ZplEUcnSPkIWdId4BTJFbOo0LKetmzWqmdaiolagd5GZdWtRe/nlmaMvH3vpxX976ZnjxwE2nsSueTni0ZOemE3MV4W/UwSY1mlT09P+2KFO9zg1aM2zHCX7swYzjKyaI7YM1KTeMwbFx6e6z9eVLEzMYVq7ArV0l2Y5poTA
#CIA9qnstra2fVAq54JmZSrEAb7/utKvUQYxV8qc/kYIajGMNogDGKqKtuV7XoNoiq3u4MMBqnvUsO0nrSlElj5Ps/mw8yFaJrSHtRyzTA5zC1R2rY9bFOukRLfKLXwTsslupsfhWiXjY3o1u0DLqAN180rZK2hqo25Oe57Bqx6NKVneYnl/Q
#jQ4FSWZz5Dj0mE0lhZ1gwPJOclZKOZLtXf8M9K9//2+gjoLRiBxbAOxgyecBdwfWGdAqQjynGzyJIdTYsyAFrx6jhkoc6nUcsyLN49Jaks/KgOKSPGi0SkYIiL2gyoNrHWc3LIRiygMWARwHPQGyQ5t+FkzQU6BFVpRAnUiZFGQCFskkGVWH
#szbSzBKoCJJ0gBQ14Pd4QU0x/cHd89kABpSJbF1968HdlRDJZVLTvVqLKBTYvozCzMVEBwvr9fozC0DiC8wFRQMDyFLHsRzQilhodCep1XdjF8yTFFkdpiH1gDV15tqG3oUJslXDqs1nK9CV1Pjs9iffbn/0af8vH/Quf+Wfu7198X3wd0iu
#QrU2dV29SZG32Sy3JPLLoAvkRE29HfZpsBDzlOwIPNqWrXDgcgBrMBOMQEioQpaTbDsZs81zOhSIWVbR8cV+OfDouNpUZoHRRdtyvAypCRqmMlwBpup0gdVonr/kmMk8pht5t6YbdKqYA2fE2p129N5xqcNf9Cq8m1YunDbfYN5UzVqgTmY6
#sa7XAq7na5ZhOdLSP6OjpYnRKsJ6zDPo9Awzu0ePTI6INwgpKIdpIK/sWJYnxJrPV5vlYGQF3hrw1uB/8K3O2vIr8i56D4brtRqsLkOJlpLc1LSMujwQeXxgqWqdzLvsFfBE5arl1IEL0IJdGE9zVaveXWrrTpOZ5UKlRVmz5ZVBmfcjBO/k
#GFT12nyTW34ZFFRBekCunDdBQwMbkIsNw1ost1i9TgMP0gDW5Rt6mxndcl63bYPm3S5YRTv3FJA6f1SvHeevzwJcLnMMEH0Wgjw5fiSTyxxlNcdyrYZHfqc/R1km5+qmmwdRspA1i7Q6z7y8p9v5FiBvIAFCaGXPAWBwIMCnSgQo9ICHxbJp
#mbRCBloC1v2s2lyyLZehsZYbGI0qzAT3C3waxg4+BMgTDNthYGCe5YZBT1bwBwjfodwflAHpTtus6ECCmWfAELeMIqaOoPREx/VYo5sPNDHsa+p2uThun6zY4HJQyKUJ+yQpleAHKHtN4a+PE2ouKK7eoHlgh57n6IAeeJ7VDgMyOok8Xzyc
#+hWAq9OT5WLAEM2wmtZSJNPyRKFAaobetpVRWCRXLGkHFxZz4/CsjhRJh+XblmmBAGo0d/zZo/Ccf4k2O4bu5I5S07By4JJcy9DdXAQnMDGo56FIoAUJ0grjtC16hFxDFZekwOUWijhuz9cMZktqX9mlS9DFDFhaTMcZ4rZ0cOeRXhCim6yt
#c3k5zKVEO+RCqKqyWr5KX2Hg5yGeaIdy2mgOMhdgcCvUJs3Tm2jZgn/C4vKeBcIrgPC4jYCV0jJyERrSPBgdAx5wjFAmwHzRInFFKCL4ElXAce3HEF3u2BCsaxDqd6QAWLxXMngSlNJxhxow4QKtyGSNARXcNZcx4o6OA5m5Q+MLi2rkZcZk
#rbUDCQiJ4DsB5WB1EklbiMrR66zjJm1QNvShLoj7wFiSCVqmmaAmNE0eNmVPGFBRGMAg7RljTE8O6g3HUbBL5LlaEXiOGqE7Ej66QEZi3AQybqKAjEt4D9lPVEG4OFUl7SS4VYFMvUUa8oI7jNIwnRvQowFDLNG2jCupLvFJFgWzxguFStJC
#ee8C5sXw24R8xmG1sqdX0Qngu8udJmTFSz8JmZxZWBSzZWsqgxckBcgGgW35QH4lDX0H5AL5mKNjJc5RropxgEoYH7AynKGojaeISovTQvZ4XaKNHnQJRTMLWmLHCZhqDb1Ol8KeAifcBT1dGkAhksQQP+c0q7pSOngwF/7ViiU1YTjFyHAG
#YUcPqiklPnxYskEgneDyIdaQaS6FKscVOcXHMc7HCeRjOEWRBx/0aMl1uK2n7YUjWMjhf2AMIWq7UjCGFMAMdcey84GzrhodRwHZqyHSpFWKUhpQiImkro8P8Delw9E0dpwYSeNHBxTkUGq+RaAjX4U4O1/mP/PYEM0Ke0XPMgfDgOwNDyMX
#xwe4yKW1By4dUofzOqk4Y+owPgREDg1CcSCWczpmtsBavQrsz1yYzbYYZg+SEgUkl/UaBomlODDxJwgd9HdKMZRfI0qaUymUQRuYQTmc6eiMMXkp8xwHlfYRcxyJ5uKAYgzQjyE3nRVB6sJ3LUvJABIFNpTr4LoD3mzkAGTw+TzpXfvSv7UG
#G7LepW82N770X/u4f+8e7Nhgayr2bb2Vt/27p3rvfuffvNV77wbCv/nXrQ/+IoYfGEHH4lgecDVpvDtkpCE5B4dntZV0ji/Ev9fMdbekdThjZL4tx7QQzW4BFUvC/RxE2wjs73BsJ+XRyCgEwmKTlHZ6xSjZiFMhD3wJAV8vPDjwJG91PMLM
#Bu4rqYzIcK8wtqf4CfrDp0J2MLMzmAzKTgATQzJakkwejXJHo5+YUPfsdAciyBBHkLLuFK1DE/ViOkfFhqRbqABb+QZ3aGYU4wnpURBNc5G/gLYgwD7M1i/czYU8L7cwRVzalSUlNTkk8Fy7jwH+7+rafjlPuw1Hb1OXoLYtFfbnxgr7JXco
#FEwpqMuHoA9Tz8HOw4U6hb0mn69N60wniuUwIFOoMR5oODrz1JyCwVp3bTBR0AfoLI+NjKpC4dL+Ac1ZnNHgBjbHfXAOt7+yAyGPsTZODwnacpBw1LtayKJ8uPJQ57Pnsbh/lrHa60ARNhIeeM9rSnQOGxg4Z+Fn/Y3T/q1TeD3w/Re9j89t
#f/oeGSH+2j/F5cGDuxf89RX/zDX/wu3NjVP9b7/vr/8DnLXwysPkZehm3a3pNlXBF9WJgqnrTkJD3qQcr2Mt7uRihzhj9Lpiv47HAzm+WQdbjg4TQ8cjYurYjjEVHJWqitOFsZ2heKBW1WDu8M9PzR3G65+cHtMBVZUDCLYEWmzrJjWWHvKw
#hUO4nu54Ij4VQjcnb8cOloBrY7iZVeW1wn2xAOS7xjhZ5nvfAWhdAhad4nwldrTB2coYbpy1MVj3UClaNjpOkILHeDLR5eEihGYYtkKERDIf75IK8sa9lAzLMVf5fiA5SdDBjU8aw0UfZGpC4OM/pSaJfO6nj6zEwmCWM1aX9K+e3f70r/76
#D/7718AuNzde6199q3d5pX/6O//D13oXVrbfWseEitur/+OpzY3XhV2CjW79+QdhnXjeB862vhRYAefFhGBgynvjsclSw7Ha8XZuB8+P1rXsWRFcUYLj/JP9uO3QBnXcvEPrnRqt59tWcLiCr4ET4CqSi4Qf5y+SNMJTDSmuhr3LeMYuzqfl
#q0//zBV/7bM41fz8g/6N6/1r6Oe23rjhf3oa8szNjeu9d85Bzrl5/6PehVfFKzq8M9/566cFfO+9H7c+v91//RZ0Ja49FTW89Pz9c2SKjPzXK60RpnnU9RTF1BdYU/csR8O73U5w+RC34vHsC1JPNqtGN2JPw2RLma17f8XU+NwFzIKPAl9q
#jt7wMmWSiV4gkyNdqwNbEXCZMGEmRzLivsc/d9b//BwCH3MoZAwgeuz0b6711t4EaoAHoCagLP7V17cvn+p/8Sqqz717vY2N3vm1/rd/6d1+E0fPMLtMvBYlTbwiMSmtQ5i3SN1aNPECmTAPFIe6gEMNVKjBHNfDdQD3rTuXQVlBEXtnPgWG
#bt5ZBbS27lzdunNdiOR/Tn3BV2jhvB5sJucJcwkeHuQI+H7DILgCIK5pGsedj/I/v9X/5goOfEH0kobODFpHiO1zq/0bl7DvJeo5XWzq3/i+99prvZXXe5dvQ6zr3z/X++gKEC+uN0iw07i1Jujm/DIwFyNBWsy5y3P0MgnGAJJRfMtbpsHX
#2frwm94bVzBenuHIPYOhCYJfd1Hn/dsf/c1ff6/3zg+xJMnW1yubGx9t3rvsv/0qjvmNaTUarMZ0QwJq6CaxHesEOHg+D5eV/+aNrYvXyL/rC/pxUQzQW1ntn74nWBQg+r+n/oyzSkAMZfXHDkSLOgqRC1DAapLm8DmEBoDcgIH9U2/6909v
#XV/xfzwjMz6Se47YgmmLkHlwUd17219Z7X271r96HrzX1sr53uWvkPfvXkVV2FjtXbwB1hbc2F39zH/jdcAWZQVsfOdmNNB/8w0h04CWmRaQEOg6UuNZFrEMTkzHBGc0z1XVBpPSSCDHjl1HOUJGhJkIXknqTZ2ZguDLX279/cr2xff7N24I
#AcyboNiE32nGHBF3pwhwxDJNjLSDxuSvfrJ5bw0o81+7Bvbav/EROpHz3wM1YGe9rz4BB43/37zlX7m3eftsSBCaF2sgei1wBsBJHdjaAM62SMft6IbRJS1q2K6WXjCl0mJiWFMocqTXgIu81IBW4/V2aN2yYg+s5392c/vv//TfurB18U7/
#m2vboGxrNzbvXAH+iCX9s2eQ8PUft+6tg9Pq3zwtL+zy3Q+KoOnodovVXEiFTFKlWN9iNkEhwZUdh40X8HaQ2M2Nd7YuXdi8+0H/3JfAYPDV/vX3uGTe99duwprg6yA+yguCPzHAV0GQJa6+APPrHQixEFVqnKmWCXQDweKyVfIvIuWV1Rys
#rwkCcTMDxQ3c6//+uXTzjFTUorjqEr/OBljw8i6ZmiJmx4iqEYhbCZ+ennXnOExFlFFEN+qLujGv4K2rGlfFME++TK9BKuHRGYfS3wIsdTh0jvzaqtNn+Wmidvy5F3/78swz/zmTE8vDrxwxmIvTzM6JhHCxBY6UQOiCNuZpJmQ+OIOiQt6K
#oJrdcVuKGR0vO0ThqEwVKmySAxjUbHqtCnv8cVW++MdFsH+WzWkmzPgfWEySI/NYp8JrWDTPYW0lcf0/jx1Pz87P4e/Hfv+cOjgDDtcguhl6jSrzOQ4d1jLsi0tFgOcE+ZEsHXoS4ssTw9uV7CyveTH0KjXmsliLEbIoIvoEEH1iEiYPaT6B
#NPMVdVgPOmZPzGGRQ7qQhk8aVts8PavH9AVj3J3GIIH6XFB3sJzSud8++cKvYF1UFcSUF1CE2gHKUe8e54Y/BeqXDcIqEBaBDNZ1PP3i0aC2Au2A1qUSDyVQ6Wg0bkFVoabJNsCVCwRIo3sdMlA1MTkSlMNhP/yqswXC6lOZahNr3uAN6xvA
#pfNG2E1msEohhsLslzcFjbD9cN2pDGacmajKgc+SBgnS0cz08EwsGhU/hIvy7VCMRzAfz2AzHCB4dCyDAnTgYKo6NMUCn0p6JBLXYcEeZypTSLToJ6cysOWS2yCUIdT0JONLYj0SMoxNJ/GNkdOhuyrwxwqqzLScSk6OVKcnXSBMAEA2Ml3Y
#D0KCFmlCO+IdswWl+DD9UGnn5IidYCZmhBki7j2n95hYDiURwrrAiT8I3usGdbxQPVqlaTnJBMUrBT12OO6oy7XODtrFFQDvdHjKSbC0E7SOt2emRfYCvOPvSWUJVHcEdVdSaxGiYREJcx6qQ22ftKcfLqtFdGVMw8OiNLJyDhuhHKIpYYP7
#YiDtJzLacGB4kTD9cKnr5Eg0MN7UDZQGZmEbBZsFh9W8bLh7+nmippTxOrIgxO5UfQZAQdDFCdBSYI6fhzV8OcLNVTQF1ZJYTIrpJW8LCg5zQdXoz4OC03A+MAHRCg8IhQotGvAJW/A2iTfwKjj+DooWNcFzPBt4ONEBD9gaNM88fwyLaWe5
#XmYfyuCyucFBj5DPDpvmobLUoXg8Uto5bKa955BZGDwnCe95vEkC3vLSiN0LVTHGgcDSVYtTUd1isgoVL9C5UWHcxSAMKgfBNiyEhLVmWJtaHW/IUkRGTYmeHydFlezn6hCmJjF4qmQSgWbDkXMyXIyUQ9vWAk3itZwjo+OiLlQ8FmI9RJVG
#pB1R1Lsz/gioCa+OBqsb4gIEi05LhXDGaBhMdazmYZV0zOhhxbBo7LzudHiprB2kv5VUtWuQMNq71nzb4X0ruoV0cbdcnc0rvXcs5U4UcnN38vAF12G5dZpF6IgULJ8fYNCMytNw8QwgFeHA0mXjlUfmbFzRnGaPKGnOEW8I25MkzFdheyFJ
#2CTTU6RYGJs4eGg82jFB60jUmKqoJ0efkirkg+GlsWisxEMxC/bhuF+F4wJAk7eKxgSKeNqkBOXEIaphdfFUahv4RMjuCL4cwgYlbgbVndBEIstRE6qRrn/GQ89Qz7gExX0g7tR2BUaz3q0/aY9YwSzaRfxJ6YlcTy2fomSjMTsWbgcM5RX0
#MN9TninCWZiVCCeD4gu61RBuyC6lZjCYU64+51Xj8o4i7WAHrsqy0TYFsOBZXFbd81JAEz+pBj+J2yolmEvWmBMWOBAQkufKn7Ug1WATTNpXMh5jCCOThIOH/pvgfho1ckq04yZYdu04HV7rTxGTLpLfMNObeNJx9C7YUo5YjUYYuva0zBJO
#hQ5JCdfic2AVNMw0BIXAdQZ2A4OFhPF6cQS/PuJ3GeIWo/fud0GOCfnrrT+L2A+G1vt6pfftxoO75yHOi6gOkZy0rSoDDTrhEv/VDyDGY97x8fcP7q5gJsITdExP7t3y314VyeM++ZMDyY15gACeMlhdpAuVGDJu6hwFi5GC6ZBeBZgh3WrC
#zjk8HgM9YG0wVZct0DI3FhC7xl1bMtQtSwcSqQ8soEXR3a5Zi1UFtwKJXAITdKtBnqY1q23jHhGgIBxQvS2SCnBktAHo1rMxJdxDZf8/jmDjDzTkJGZ56MceXE344VKONC1PaLsHexsjVsfgKMvEXfaRVsecd3f80osfy4htgBZ8vJav4ZDk
#RyOJuUDm8nugsDGjuIb6q5d675zbvPMdcAiyRJERY54qMsO7HwsOgUKCfmJB6vgY8c+fhZTXP/dxb/1boY/AT9jV+GdXRXYdLRDF5OxeDtdjWqSTJv49Hdgr/J4cRg/2oOEK3oKBJpgw6xXmZN8dDCLT06SkkgNkdMiKtcBD1NhOK9aEq5Au
#waOvshKL19hcJQVUBf7h+VgCqfAQb2T2D+4fnD+YcyPNHN6IyYOTQzCgZCvcxfz4A6gv/Oxd/JHvUf4btsYgG3/1Vf/MWfAb/vV3t776YnPja7wX/fCbrUvvR0VnkO+n0WPomHXPqiqAaQIBgTmmj2maOhODvhcmChVOBo8PEAWPTwCLY1B4
#R8Z2JmZPzEE/duDnn0fAFz3pKSeS6HBM0+gIj84PajsTCXg0QtCOzkRqWxAZL3JYyiVE4n+kxYy6QgczZml0kJsLBXyCKLjSiNBHVLHxCUh7xgoJZB7dLgjR8ZaJs/uYY7UZTBJ7XAcDmLTtcHLiSy1pghDzZXEqufQvsFWUJzhnVByOW4Ni
#HMhKH9nK0Px7RADXrHmw2pZjLXJinsFLJyUrHIiIb+BxnpuZOUbw6zMc4EIg6riYmUqf7YngJfxq8FUqwuKZKcQnPOlQsoHR5F/gks+qIiPnaUqME47ChAn9ZviMw1/iMw2au8Pb8XB9AFhJCCy4V+AfxSVmCXaMHrUj1olJ+ZF1chKBI8Jq
#dUhaVcJrkJMQkvJzQL6HSs0SmEHcP8QcggiGafBuOh3tDg9O4JeSIBfeYlhNpQgvYki0ezlAisUULtGmdrD5UY0jtssB/Q6Oj6oSr11NR2f1VKfRSAtN4mXKs+lVdcCxwJRVrdr16AspZkbWtk+K+NUO5qRSXhyXaomkQXg1Ka7DiChykRJq
#KLTMFuZ4FlQ4WWyETcWwaaKq/ktsO5DRIdl/iZ1Zal9R7bjdtFPAK2laD4LDUwYElVlAck4FS8YcTlE1m9l0BnxApyn4PCTTU7LNV/DgMDV3HRklFpANLxdsBTDvakOTSLwAVe94C++2peRrF8vkaQDG8EhZ6u4Qo+S7NATbySZxL8F1SEAN
#GiRHEexR6h9ikPzLdITMS5RMkzE0qtC+ko5FJhhH/ussLFKJyPwPj+XIITR/geMIOVgaK01MFApo9KWSupOBRk+SPQDDJPBgV5eI8WnlCw/okvoX2VuA7OFDUdejEo86wf+xCqHOM5CMobai1mX5v00B2+Y6b0BzTaTlOEzjBfkvNpQs/ycv
#YMMyid+5DwTA4HOASzd7q+u9j+/6d/EUGjDd+mQ9m6ABqCpKn+Tvepby0FlDcTyZN+h2eHoS159hDhp9JVWcEEXc2cERIQyAF7KPis9EEp9ol2TZ1FQGmxcd5lHO98G+mmHBcsO++pd3kMGpI0XPGn9A/4T0XCZUlbe3/N528PY2uLYdEf/e
#yf8BcH7+4Q==
