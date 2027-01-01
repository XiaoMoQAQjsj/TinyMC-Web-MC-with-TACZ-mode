#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""打 v50 三包：成品包 / 源码包 / 最终版（两个文件夹同包）。"""
import os, shutil, zipfile, sys

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = '/home/user/Doubao/chats/38460104294729218'
VER = 'v50'
NAME = 'TinyMC-TACZ'
STAGE = '/tmp/pack_v50'

FILES = ['index.html', 'config.js', 'payload.shell.html', 'payload.bin', 'README.md',
         '构建说明.txt', '使用说明.txt', 'tinymc-lan-server.py', 'server.js', 'payload_tool.py']
DIRS = ['mods', 'Languages']
SRC_FILES = []
SRC_DIRS = ['src', 'tests', 'tools']


def copy_into(dst):
    os.makedirs(dst, exist_ok=True)
    for f in FILES:
        p = os.path.join(BASE, f)
        if os.path.exists(p):
            shutil.copy2(p, os.path.join(dst, f))
    for d in DIRS:
        p = os.path.join(BASE, d)
        if os.path.isdir(p):
            shutil.copytree(p, os.path.join(dst, d), dirs_exist_ok=True)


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
    copy_into(src_dir)
    for d in SRC_DIRS:
        p = os.path.join(BASE, d)
        if os.path.isdir(p):
            shutil.copytree(p, os.path.join(src_dir, d), dirs_exist_ok=True)
    for f in ('payload.page.html', 'payload.shell.html'):
        pass
    size_src = zip_dir(src_dir, os.path.join(OUT, 'TinyMC-TACZ-源码包-%s.zip' % VER))

    final_dir = os.path.join(STAGE, 'final')
    os.makedirs(final_dir, exist_ok=True)
    shutil.copytree(bin_dir, os.path.join(final_dir, os.path.basename(bin_dir)))
    shutil.copytree(src_dir, os.path.join(final_dir, os.path.basename(src_dir)))
    size_final = zip_dir(final_dir, os.path.join(OUT, 'TinyMC-TACZ-最终版-%s.zip' % VER))
    print('成品包 %.1f MB' % (size_bin / 1048576))
    print('源码包 %.1f MB' % (size_src / 1048576))
    print('最终版 %.1f MB' % (size_final / 1048576))


if __name__ == '__main__':
    main()