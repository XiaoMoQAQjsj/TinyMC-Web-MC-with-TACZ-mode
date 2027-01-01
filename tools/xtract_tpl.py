#!/usr/bin/env python3
"""抽出带中文的模板字符串（`...${x}...`），把表达式换成 {0} {1}，方便做整句翻译与运行时匹配。"""
import json, re, glob
CJK = re.compile(r'[\u4e00-\u9fff]')

def scan(src, fn):
    out=[]; i=0; n=len(src); line=1
    while i<n:
        c=src[i]
        if c=='\n': line+=1; i+=1; continue
        if c=='/' and i+1<n and src[i+1]=='/':
            j=src.find('\n',i); i=n if j<0 else j; continue
        if c=='/' and i+1<n and src[i+1]=='*':
            j=src.find('*/',i+2); seg=src[i:(n if j<0 else j+2)]; line+=seg.count('\n'); i=n if j<0 else j+2; continue
        if c in '\'"':
            q=c; j=i+1
            while j<n:
                if src[j]=='\\': j+=2; continue
                if src[j]==q: break
                if src[j]=='\n': line+=1
                j+=1
            i=j+1; continue
        if c=='`':
            j=i+1; parts=[]; buf=[]; exprs=[]
            while j<n:
                d=src[j]
                if d=='\\': buf.append(src[j:j+2]); j+=2; continue
                if d=='`': break
                if d=='$' and j+1<n and src[j+1]=='{':
                    parts.append(''.join(buf)); buf=[]
                    j+=2; depth=1; start=j
                    while j<n and depth:
                        e=src[j]
                        if e=='\n': line+=1; j+=1; continue
                        if e=='\\': j+=2; continue
                        if e in '\'"':
                            qq=e; j+=1
                            while j<n:
                                if src[j]=='\\': j+=2; continue
                                if src[j]==qq: break
                                if src[j]=='\n': line+=1
                                j+=1
                            j+=1; continue
                        if e=='`':
                            j+=1
                            while j<n:
                                if src[j]=='\\': j+=2; continue
                                if src[j]=='`': break
                                if src[j]=='\n': line+=1
                                j+=1
                            j+=1; continue
                        if e=='{': depth+=1
                        elif e=='}':
                            depth-=1
                            if depth==0:
                                exprs.append(src[start:j].strip()); j+=1; break
                        j+=1
                    continue
                if d=='\n': line+=1
                buf.append(d); j+=1
            parts.append(''.join(buf))
            full=''.join(p+('{%d}'%k if k<len(exprs) else '') for k,p in enumerate(parts))
            if CJK.search(full):
                out.append({'tpl':full,'exprs':exprs,'file':fn,'line':line})
            i=j+1; continue
        i+=1
    return out

out=[]
for fn in sorted(glob.glob('src/js/*.js'))+sorted(glob.glob('src/misc/*.js')):
    out+=scan(open(fn,encoding='utf-8',errors='ignore').read(),fn)
json.dump(out,open('tools/zh_templates.json','w',encoding='utf-8'),ensure_ascii=False,indent=0)
print('templates',len(out),'unique',len({x['tpl'] for x in out}))
