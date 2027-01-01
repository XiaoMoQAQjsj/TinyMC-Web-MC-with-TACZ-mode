#!/usr/bin/env python3
"""全量枪械运行时加载回归：逐把懒加载 71 把枪的 3D 资源、贴图、基础属性与瞄准镜元数据。"""
import json, sys
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]

def main():
    errs = []
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, executable_path='/usr/local/bin/chromium',
                              args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        page = b.new_page(viewport={'width': 960, 'height': 540})
        page.on('pageerror', lambda e: errs.append('PAGEERR ' + str(e)))
        page.goto('http://127.0.0.1:8922/index.html', wait_until='domcontentloaded', timeout=120000)
        page.wait_for_function("() => window.game && game.ui && game.ui.screen", timeout=120000)
        page.wait_for_timeout(1000)
        page.evaluate("()=>{ try{game.ui.close()}catch(e){}; game.settings.touch=false; game.createWorld('allguns','1234','creative',true); game.ui.chat.length=0; }")
        page.wait_for_timeout(1500)
        ids = page.evaluate("()=>Object.keys(self.__TACZ_GUN_ITEMS||{})")
        print('gun_items', len(ids))
        bad = []
        for idx, gid in enumerate(ids):
            r = page.evaluate("""async (gid)=>{
              try {
                var st=makeStack(gid); if(!st) return {gid:gid,err:'no stack'};
                game.player.inv.slots[0]=st; game.player.inv.sel=0;
                var D=__TACZ_DEBUG_GUN(); if(!D) return {gid:gid,err:'no debug'};
                var t0=Date.now();
                while(Date.now()-t0<8000){ var m=__TACZ_DEBUG_GUN(); if(m && m.md && (m.md.loaded || m.md.failed)) break; await new Promise(r=>setTimeout(r,40)); }
                var M=__TACZ_DEBUG_GUN(), md=M&&M.md;
                var R=__TACZ_DEBUG_REFIT(gid); var s=R&&R.stats;
                if(!md) return {gid:gid,err:'md null'};
                if(!md.loaded || !md.luts || !(md.np>0) || md.failed) return {gid:gid,err:'model not loaded', md:{loaded:!!md.loaded,luts:!!md.luts,np:md.np,failed:!!md.failed}};
                if(!md.hands || md.hands.left==null || md.hands.right==null) return {gid:gid,err:'hands missing'};
                if(!s || !(s.mag>=1) || !(s.dmg>0) || !(s.rpm>=60) || !(s.aimInacc>=0) || !(s.moveInacc>=0) || !(s.hip>=0) || !(s.sneak>=0)) return {gid:gid,err:'bad stats',s:s};
                return {gid:gid,ok:true,np:md.np,nb:md.nb};
              } catch(e){ return {gid:gid,err:String(e)}; }
            }""", gid)
            if not r.get('ok'):
                bad.append(r)
                print('FAIL', gid, json.dumps(r, ensure_ascii=False)[:240])
            elif idx % 10 == 0:
                print('ok', idx, gid, r.get('np'))
        print('TOTAL', len(ids), 'FAIL', len(bad), 'PAGEERRS', len(errs))
        if errs: print('pageerrs', errs[:5])
        ok = (len(ids) >= 71 and not bad and not errs)
        print('RESULT', 'PASS' if ok else 'FAIL')
        b.close()
        return 0 if ok else 1

if __name__ == '__main__':
    sys.exit(main())
