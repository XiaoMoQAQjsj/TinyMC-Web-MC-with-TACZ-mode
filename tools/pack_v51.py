#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""打 v51 两包：成品包 / 源码包（不生成最终版合并包）。
v51：HTTPS 启动器 + 移除两个 ARR 近战刀包（CS2 / 三角洲）。
"""
import os, re, shutil, zipfile

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = '/home/user/Doubao/chats/38460104294729218'
VER = 'v51'
STAGE = '/tmp/pack_v51'

FILES = ['index.html', 'config.js', 'payload.shell.html', 'payload.bin', 'README.md',
         '构建说明.txt', '使用说明.txt', 'tinymc-lan-server.py', 'server.js', 'payload_tool.py']
DIRS = ['mods', 'Languages']
SRC_DIRS = ['src', 'tests', 'tools']

# 源码包里不携带任何刀包相关脚本/截图（刀包已按版权要求移除）
SKIP_TOOLS = {'convert_delta_knives.py', 'inject_delta_knives.py',
              'inject_cs2_knife_sounds.py', 'strip_knife_hands.py'}
SKIP_TESTS = {'audit_v47_knife_audio.py', 'test_v47_knife_kb_snd.py'}
TEST_IMG_RE = re.compile(
    r'^(calib_|df|df3_|df4_|dfsky_|sweep_|v45_knife|v45_melee|v46_df|v46_fp|v46_final|'
    r'v46_fit|v46_g_|v46_gc_|v46_L|v46_len|v46_lenc|v46_held|v46_nofit|v46_melee|'
    r'v46_vis|v47_|v48_polaris)')


def copy_into(dst, source=False):
    os.makedirs(dst, exist_ok=True)
    for f in FILES:
        p = os.path.join(BASE, f)
        if os.path.exists(p):
            shutil.copy2(p, os.path.join(dst, f))
    for d in DIRS:
        p = os.path.join(BASE, d)
        if os.path.isdir(p):
            shutil.copytree(p, os.path.join(dst, d), dirs_exist_ok=True)
    if source:
        for d in SRC_DIRS:
            p = os.path.join(BASE, d)
            if not os.path.isdir(p):
                continue
            for root, dirs, files in os.walk(p):
                dirs[:] = [x for x in dirs if x not in ('__pycache__', '.git')]
                rel_dir = os.path.relpath(root, p)
                for fn in files:
                    if fn.endswith('.pyc'):
                        continue
                    if d == 'tools' and fn in SKIP_TOOLS:
                        continue
                    if d == 'tests':
                        if fn in SKIP_TESTS:
                            continue
                        if fn.lower().endswith(('.png', '.jpg', '.jpeg')) and TEST_IMG_RE.match(fn):
                            continue
                    fp = os.path.join(root, fn)
                    dp = os.path.join(dst, d, '.' if rel_dir == '.' else rel_dir, fn)
                    os.makedirs(os.path.dirname(dp), exist_ok=True)
                    shutil.copy2(fp, dp)


def zip_dir(src, zpath):
    if os.path.exists(zpath):
        os.remove(zpath)
    with zipfile.ZipFile(zpath, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        base_parent = os.path.dirname(src)
        for root, dirs, files in os.walk(src):
            dirs[:] = [d for d in dirs if d not in ('__pycache__', '.git')]
            for f in files:
                if f.endswith('.pyc'):
                    continue
                full = os.path.join(root, f)
                rel = os.path.relpath(full, base_parent)
                z.write(full, rel)
    return os.path.getsize(zpath)


def main():
    shutil.rmtree(STAGE, ignore_errors=True)
    os.makedirs(STAGE, exist_ok=True)

    bin_dir = os.path.join(STAGE, 'TinyMC-TACZ-成品包-' + VER)
    copy_into(bin_dir)
    size_bin = zip_dir(bin_dir, os.path.join(OUT, 'TinyMC-TACZ-成品包-%s.zip' % VER))

    src_dir = os.path.join(STAGE, 'TinyMC-TACZ-源码包-' + VER)
    copy_into(src_dir, source=True)
    size_src = zip_dir(src_dir, os.path.join(OUT, 'TinyMC-TACZ-源码包-%s.zip' % VER))

    print('成品包 %.1f MB' % (size_bin / 1048576))
    print('源码包 %.1f MB' % (size_src / 1048576))


if __name__ == '__main__':
    main()
