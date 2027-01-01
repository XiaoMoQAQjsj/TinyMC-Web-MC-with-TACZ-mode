#!/usr/bin/env python3
"""扫描 src/ 下所有脚本，抽出含中文的字符串字面量（带文件与行号），用于翻译覆盖检查。

自己走一遍 JS 词法：跳过注释、正则字面量、模板里的 ${} 表达式，只取字符串/模板的静态部分。
"""
import json, re, glob, sys
CJK = re.compile(r'[\u4e00-\u9fff]')

def scan(src, fn):
    out = []
    i, n, line = 0, len(src), 1
    prev = ''  # 上一个有意义的记号，用来判断 / 是正则还是除号
    while i < n:
        c = src[i]
        if c == '\n': line += 1; i += 1; continue
        if c in ' \t\r': i += 1; continue
        if c == '/' and i + 1 < n and src[i+1] == '/':
            j = src.find('\n', i)
            i = n if j < 0 else j
            continue
        if c == '/' and i + 1 < n and src[i+1] == '*':
            j = src.find('*/', i + 2)
            seg = src[i:(n if j < 0 else j+2)]
            line += seg.count('\n')
            i = n if j < 0 else j + 2
            continue
        if c in '\'"':
            q, j, buf = c, i + 1, []
            while j < n:
                d = src[j]
                if d == '\\':
                    buf.append(src[j:j+2]); j += 2; continue
                if d == q: break
                if d == '\n':
                    line += 1
                buf.append(d); j += 1
            s = ''.join(buf)
            if CJK.search(s): out.append({'s': s, 'file': fn, 'line': line})
            i = j + 1; prev = 'str'
            continue
        if c == '`':
            j, buf = i + 1, []
            while j < n:
                d = src[j]
                if d == '\\':
                    buf.append(src[j:j+2]); j += 2; continue
                if d == '`': break
                if d == '$' and j + 1 < n and src[j+1] == '{':
                    # 静态段先收，表达式整体跳过（按括号配对，字符串/模板/注释都要认）
                    s = ''.join(buf)
                    if CJK.search(s): out.append({'s': s, 'file': fn, 'line': line})
                    buf = []
                    j += 2; depth = 1
                    while j < n and depth:
                        e = src[j]
                        if e == '\n': line += 1; j += 1; continue
                        if e == '\\': j += 2; continue
                        if e in '\'"':
                            qq = e; j += 1
                            while j < n:
                                if src[j] == '\\': j += 2; continue
                                if src[j] == qq: break
                                if src[j] == '\n': line += 1
                                j += 1
                            j += 1; continue
                        if e == '`':
                            j += 1
                            while j < n:
                                if src[j] == '\\': j += 2; continue
                                if src[j] == '`': break
                                if src[j] == '\n': line += 1
                                j += 1
                            j += 1; continue
                        if e == '/':
                            if j+1 < n and src[j+1] == '/':
                                k = src.find('\n', j); j = n if k < 0 else k; continue
                            if j+1 < n and src[j+1] == '*':
                                k = src.find('*/', j+2); seg = src[j:(n if k < 0 else k+2)]
                                line += seg.count('\n'); j = n if k < 0 else k+2; continue
                        if e == '{': depth += 1
                        elif e == '}':
                            depth -= 1
                            if depth == 0: j += 1; break
                        j += 1
                    continue
                if d == '\n': line += 1
                buf.append(d); j += 1
            s = ''.join(buf)
            if CJK.search(s): out.append({'s': s, 'file': fn, 'line': line})
            i = j + 1; prev = 'str'
            continue
        if c == '/':
            # 正则还是除号：看前一个记号
            if prev in ('', 'op', '(', ',', '=', ':', '[', '{', '!', '?', ';', 'return'):
                j = i + 1; inclass = False
                while j < n:
                    d = src[j]
                    if d == '\\': j += 2; continue
                    if d == '\n': break
                    if d == '[': inclass = True
                    elif d == ']': inclass = False
                    elif d == '/' and not inclass:
                        j += 1
                        while j < n and src[j].isalpha(): j += 1
                        break
                    j += 1
                i = j; prev = 'regex'; continue
            i += 1; prev = 'op'; continue
        if c.isalnum() or c in '_$':
            j = i
            while j < n and (src[j].isalnum() or src[j] in '_$'): j += 1
            word = src[i:j]
            prev = 'return' if word == 'return' else 'word'
            i = j; continue
        if c in ')]}': prev = 'word'
        elif c in '([{': prev = 'op'
        else: prev = 'op'
        i += 1
    return out

def main():
    out = []
    files = sorted(glob.glob('src/js/*.js')) + sorted(glob.glob('src/misc/*.js'))
    for fn in files:
        out += scan(open(fn, encoding='utf-8', errors='ignore').read(), fn)
    json.dump(out, open('tools/zh_strings.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
    print('strings', len(out), 'unique', len({x['s'] for x in out}), 'files', len(files))
    # 内置模组（mods/**/*.js）单独扫一份
    mout = []
    mfiles = sorted(glob.glob('mods/**/*.js', recursive=True))
    for fn in mfiles:
        mout += scan(open(fn, encoding='utf-8', errors='ignore').read(), fn)
    json.dump(mout, open('tools/zh_mods.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
    print('mod strings', len(mout), 'unique', len({x['s'] for x in mout}), 'files', len(mfiles))

if __name__ == '__main__': main()
