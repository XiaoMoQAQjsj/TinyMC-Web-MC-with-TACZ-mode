#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""payload.bin <-> src/ 分文件的互转工具（无损往返，不加密、纯文本切分）。

页面里的每一段脚本前面都有一行标记：

    /* ==== js/world.js ==== */
    ...这一段脚本...

`index.html` 里的加载器会把 payload.bin（gzip 过的整页 HTML）解压后写进文档。
这个工具就是把那份整页 HTML 按标记切回 src/js/*.js、src/misc/*.js，
并把“外壳”（标记之间的 HTML/CSS/内联块）存成 payload.shell.html。

用法：

    python3 payload_tool.py split      # payload.bin -> src/ + payload.shell.html
    python3 payload_tool.py merge      # src/ + payload.shell.html -> payload.bin
    python3 payload_tool.py check      # 只检查 src/ 与 payload.bin 是否一致

split 会做一次“切完再拼回去”的逐字节比对，不一致就报错；
merge 会做一次“拼完再切回去”的逐段比对，防止某段被改坏。
"""

from __future__ import print_function

import gzip
import hashlib
import struct
import zlib
import os
import re
import sys
import time

BASE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(BASE, "src")
SHELL = os.path.join(BASE, "payload.shell.html")
PAYLOAD = os.path.join(BASE, "payload.bin")
PAGE = os.path.join(BASE, "payload.page.html")

MARKER = re.compile(r"/\* ==== ([^*\n]+?) ==== \*/\n")

# misc 段的标记是中文/描述性文字，按出现顺序对应这几个文件名
MISC_ORDER = [
    "mods_data.js",
    "tconstruct_bundle_inline.js",
    "farmersdelight_bundle_inline.js",
    "mods_code.js",
    "TinyMC_标题背景动画_原创.js",
    "fflate_zip_解包.js",
    "TinyMC_模组导入.js",
    "TinyMC_tacz_import.js",
]


def log(msg=""):
    print(msg, flush=True)


def read_payload():
    """读 payload.bin：gzip 就解压，没压缩就直接用。"""
    with open(PAYLOAD, "rb") as f:
        raw = f.read()
    if raw[:2] == b"\x1f\x8b":
        return gzip.decompress(raw).decode("utf-8")
    return raw.decode("utf-8")


def split_segments(html):
    """返回 (segments, shell)。segments 是 [(标记名, 段正文)]，shell 是剥掉段正文后的整页。"""
    markers = list(MARKER.finditer(html))
    if not markers:
        sys.exit("页面里一个分段标记都没找到，不像是 TinyMC 的 payload")
    segments, shells = [], []
    pos = 0
    misc_i = 0
    for m in markers:
        start = m.end()
        end = html.find("</script>", start)
        if end < 0:
            sys.exit("%s 这一段的 </script> 找不到" % m.group(1))
        shells.append(html[pos:start])
        name = m.group(1)
        if name.startswith("js/"):
            rel = name
        else:
            if misc_i >= len(MISC_ORDER):
                sys.exit("misc 段比预想的多：%s" % name)
            rel = "misc/" + MISC_ORDER[misc_i]
            misc_i += 1
        segments.append((rel, html[start:end]))
        pos = end
    shells.append(html[pos:])
    return segments, "".join(shells)


def _assemble(shell, segments):
    """真正的拼装：逐标记替换正文。"""
    markers = list(MARKER.finditer(shell))
    if len(markers) != len(segments):
        sys.exit("标记数 %d 与源文件数 %d 不一致" % (len(markers), len(segments)))
    chunks, pos = [], 0
    for (rel, body), m in zip(segments, markers):
        start = m.end()
        end = shell.find("</script>", start)
        if end < 0:
            sys.exit("%s 标记后面没有 </script>" % m.group(1))
        chunks.append(shell[pos:start])
        if "</script>" in body:
            sys.exit("%s 的正文里有 </script>，会切断脚本" % rel)
        chunks.append(body)
        pos = end
    chunks.append(shell[pos:])
    return "".join(chunks)


def cmd_split():
    t0 = time.time()
    page = read_payload()
    log("整页 %.1f MB" % (len(page) / 1048576.0))
    segments, shell = split_segments(page)
    js_n = sum(1 for rel, _ in segments if rel.startswith("js/"))
    log("分段 %d 段（js %d / misc %d）" % (len(segments), js_n, len(segments) - js_n))

    if os.path.isdir(SRC):
        import shutil
        shutil.rmtree(SRC)
    os.makedirs(SRC)
    total = 0
    for rel, body in segments:
        path = os.path.join(SRC, rel)
        d = os.path.dirname(path)
        if not os.path.isdir(d):
            os.makedirs(d)
        with open(path, "w", encoding="utf-8", newline="") as f:
            f.write(body)
        total += len(body.encode("utf-8"))

    with open(SHELL, "w", encoding="utf-8", newline="") as f:
        f.write(shell)
    with open(PAGE, "w", encoding="utf-8", newline="") as f:
        f.write(page)

    # 立刻验证：拿刚写出的文件拼回去，必须与整页逐字节相同
    again = []
    for rel, _ in segments:
        with open(os.path.join(SRC, rel), encoding="utf-8", newline="") as f:
            again.append((rel, f.read()))
    rebuilt = _assemble(shell, again)
    if rebuilt != page:
        sys.exit("自检失败：拆开再拼回去和原页面不一致")
    log("自检通过：拆分 -> 重组与整页逐字节一致")
    log("源文件 %.1f MB，外壳 %.1f MB" % (total / 1048576.0, len(shell.encode("utf-8")) / 1048576.0))
    log("写出 src/（%d 个文件）、payload.shell.html、payload.page.html，用时 %.1fs"
        % (len(segments), time.time() - t0))


def load_src(segments_from_shell):
    """按外壳里的标记顺序读 src/ 下的文件。"""
    out = []
    misc_i = 0
    for name in segments_from_shell:
        if name.startswith("js/"):
            rel = name
        else:
            rel = "misc/" + MISC_ORDER[misc_i]
            misc_i += 1
        path = os.path.join(SRC, rel)
        if not os.path.isfile(path):
            sys.exit("缺少源文件：%s" % rel)
        with open(path, encoding="utf-8", newline="") as f:
            out.append((rel, f.read()))
    return out


def _merge_and_verify():
    if not os.path.isfile(SHELL):
        sys.exit("没有 payload.shell.html，先跑 split")
    with open(SHELL, encoding="utf-8", newline="") as f:
        shell = f.read()
    names = [m.group(1) for m in MARKER.finditer(shell)]
    segments = load_src(names)
    page = _assemble(shell, segments)
    # 反向自检：按同样规则再切一次，看每一段是否就是文件内容
    back, _ = split_segments(page)
    for (rel, body), (rel2, body2) in zip(segments, back):
        if rel != rel2 or body != body2:
            sys.exit("自检失败：%s 重组后内容对不上" % rel)
    return page


def pack_like_original(data):
    """按原 payload.bin 的 gzip 头压回去（文件名、OS、XFL 都照抄）。

    这样内容没改时 merge 的结果和原文件逐字节相同，cmp 一跑就知道有没有改坏。
    """
    head = b""
    try:
        with open(PAYLOAD, "rb") as f:
            raw = f.read(1024)
        if raw[:2] == b"\x1f\x8b":
            flg, n = raw[3], 10
            if flg & 4:                                    # FEXTRA
                n += 2 + (raw[n] | (raw[n + 1] << 8))
            if flg & 8:                                    # FNAME
                n = raw.index(b"\x00", n) + 1
            if flg & 16:                                   # FCOMMENT
                n = raw.index(b"\x00", n) + 1
            if flg & 2:                                    # FHCRC
                n += 2
            head = raw[:n]
    except Exception:
        head = b""
    if not head:
        head = b"\x1f\x8b\x08\x00\x00\x00\x00\x00\x02\x03"
    co = zlib.compressobj(9, zlib.DEFLATED, -15)           # 裸 deflate，外层头自己写
    body = co.compress(data) + co.flush()
    return head + body + struct.pack("<II", zlib.crc32(data) & 0xFFFFFFFF, len(data) & 0xFFFFFFFF)


def cmd_merge():
    t0 = time.time()
    page = _merge_and_verify()
    data = page.encode("utf-8")
    log("自检通过：源文件 -> 整页 %.1f MB" % (len(data) / 1048576.0))
    packed = pack_like_original(data)
    tmp = PAYLOAD + ".tmp"
    with open(tmp, "wb") as f:
        f.write(packed)
    os.replace(tmp, PAYLOAD)
    with open(PAGE, "w", encoding="utf-8", newline="") as f:
        f.write(page)
    log("写出 payload.bin：%.2f MB，用时 %.1fs" % (len(packed) / 1048576.0, time.time() - t0))
    log("（index.html 直接加载它；刷新页面即可看到改动）")


def cmd_check():
    page = read_payload()
    merged = _merge_and_verify()
    same = "一致" if merged == page else "不一致"
    log("src/ 与 payload.bin 的内容：%s" % same)
    if merged != page:
        log("  payload.bin %.1f MB / src 重组 %.1f MB" % (len(page) / 1048576.0, len(merged) / 1048576.0))
        log("  想让两边一致：要么 merge 重新生成 payload.bin，要么 split 从 payload.bin 重新拆")
        return 1
    log("  md5 %s" % hashlib.md5(page.encode("utf-8")).hexdigest())
    return 0


def main():
    cmd = (sys.argv[1] if len(sys.argv) > 1 else "").lower()
    if cmd in ("split", "拆"):
        cmd_split()
    elif cmd in ("merge", "build", "打包"):
        cmd_merge()
    elif cmd in ("check", "检查"):
        sys.exit(cmd_check())
    else:
        print(__doc__)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
