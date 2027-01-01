#!/usr/bin/env python3
"""TACZ 开镜时序/流畅度边界测试：校验原版 aim_time、SecondOrderDynamics 6ms 步进节奏与取消开镜归位。
用法: python3 tests/test_ads_timing.py [http://127.0.0.1:8922/index.html] [输出目录]
"""
import json, os, sys
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8922/index.html'
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, 'ads_timing_out')
os.makedirs(OUT, exist_ok=True)
# 原版 TACZ 1.2.0-hotfix2 data/<gun>_data.json 的 aim_time（秒）
BASE_ADS = {'tacz_ak47': 0.22, 'tacz_deagle': 0.20, 'tacz_awm': 0.33, 'tacz_glock18': 0.16}
CASES = [('tacz_ak47', None), ('tacz_ak47', 'scope_acog_ta31'), ('tacz_deagle', None),
         ('tacz_awm', None), ('tacz_awm', 'scope_standard_8x'), ('tacz_glock18', None)]

def main():
    res, errs = [], []
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, executable_path='/usr/local/bin/chromium',
                             args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        page = b.new_page(viewport={'width': 1280, 'height': 720})
        page.on('pageerror', lambda e: errs.append('PAGEERR ' + str(e)))
        page.on('console', lambda m: errs.append('CONSOLE ' + m.text[:200]) if m.type == 'error' and 'Failed to load resource' not in m.text and '区块线程出错' not in m.text else None)
        page.goto(URL, wait_until='domcontentloaded', timeout=120000)
        page.wait_for_function("() => window.game && game.ui && game.ui.screen && window.__TACZ_DATA_READY", timeout=120000)
        page.wait_for_timeout(700)
        page.evaluate("() => { try{ if(game.ui.screen) game.ui.close(); }catch(e){} }")
        page.evaluate("() => { game.settings.touch=false; game.createWorld('ads_timing','12345','creative',true); game.noLockPause=true; }")
        page.wait_for_timeout(1500)
        def check(name, ok, detail=''):
            res.append({'name': name, 'pass': bool(ok), 'detail': detail})
            print(('PASS ' if ok else 'FAIL ') + name + (' | ' + str(detail) if detail else ''))
        def first(ds, pred):
            for d in ds:
                if pred(d): return d['t']
            return None
        def first_aim(ds, thr=0.99):
            # 真实帧间隔下按相邻两帧线性插值，避免软件光栅低帧率造成的整帧采样偏差
            prev = None
            for d in ds:
                if d['aim'] >= thr:
                    if prev is not None and d['t'] > prev['t'] and d['aim'] > prev['aim']:
                        return prev['t'] + (thr - prev['aim']) / (d['aim'] - prev['aim']) * (d['t'] - prev['t'])
                    return d['t']
                prev = d
            return None
        for gid, scope in CASES:
            info = page.evaluate("""({gid,scope})=>{ var st=makeStack(gid); game.player.inv.slots[0]=st; game.player.inv.sel=0; __TACZ_SET_ATT(gid,'scope',scope||null); return {ads: __TACZ_DEBUG_REFIT(gid).stats.ads}; }""", {'gid': gid, 'scope': scope})
            page.wait_for_timeout(1100)
            if scope: page.wait_for_timeout(400)
            tag = gid + ('+' + scope if scope else '')
            if not scope:
                check('base_aim_time_' + gid, abs(info['ads'] - BASE_ADS[gid]) < 1e-6, {'got': info['ads'], 'src': BASE_ADS[gid]})
            page.evaluate("""() => { window.__REC=[]; window.__REC_ON=true; window.__recStart=performance.now(); function loop(ts){ if(!window.__REC_ON)return; var s=window.__TACZ_STATE; window.__REC.push({t:ts-window.__recStart, aim:+(s.aimT||0), ak:+(s.adsAk||0), zoom:+(s.adsZoomNow||1)}); requestAnimationFrame(loop);} requestAnimationFrame(loop); }""")
            page.evaluate("() => { game.rawMouse=game.rawMouse||[false,false,false]; game.rawMouse[2]=true; }")
            page.wait_for_timeout(900)
            ds = page.evaluate("() => { window.__REC_ON=false; game.rawMouse[2]=false; return window.__REC; }")
            zmax = max(d['zoom'] for d in ds)
            t_aim = first_aim(ds)
            t_ak = first(ds, lambda d: d['ak'] >= 0.99)
            t_z = first(ds, lambda d: abs(d['zoom'] - zmax) <= 0.01 * zmax)
            dts = sorted([ds[i]['t'] - ds[i-1]['t'] for i in range(1, len(ds)) if ds[i]['t'] > ds[i-1]['t']])
            med_dt = dts[len(dts)//2] if dts else 16.7
            tol_prog = 180 + max(0.0, min(200.0, med_dt - 60.0))
            check('ads_progress_' + tag, t_aim is not None and t_aim <= info['ads'] * 1000 + tol_prog,
                  {'ads': info['ads'], 'aim99_ms': round(t_aim, 1) if t_aim is not None else None})
            check('ads_dynamics_fast_' + tag, t_ak is not None and t_z is not None and max(t_ak, t_z) <= info['ads'] * 1000 + 320,
                  {'ak99_ms': round(t_ak, 1) if t_ak is not None else None, 'zoom99_ms': round(t_z, 1) if t_z is not None else None, 'limit': info['ads'] * 1000 + 320})
            # 取消开镜：沿真实帧继续采样至归位
            page.evaluate("""() => { window.__REC=[]; window.__REC_ON=true; window.__recStart=performance.now(); function loop(ts){ if(!window.__REC_ON)return; var s=window.__TACZ_STATE; window.__REC.push({t:ts-window.__recStart, aim:+(s.aimT||0), ak:+(s.adsAk||0), zoom:+(s.adsZoomNow||1)}); requestAnimationFrame(loop);} requestAnimationFrame(loop); }""")
            page.wait_for_timeout(650)
            cs = page.evaluate("() => { window.__REC_ON=false; return window.__REC; }")
            t_off = first(cs, lambda d: d['aim'] <= 0.01 and d['ak'] <= 0.02 and d['zoom'] <= 1.02)
            check('ads_cancel_fast_' + tag, t_off is not None and t_off <= info['ads'] * 1000 + 400,
                  {'off_ms': round(t_off, 1) if t_off is not None else None})
            page.wait_for_timeout(300)
        check('no_js_errors', len(errs) == 0, errs[:5])
        b.close()
    ok = sum(1 for r in res if r['pass'])
    print('SUMMARY %d / %d' % (ok, len(res)))
    with open(os.path.join(OUT, 'ads_timing_results.json'), 'w', encoding='utf-8') as f:
        json.dump({'results': res, 'errors': errs}, f, ensure_ascii=False, indent=2)
    sys.exit(0 if ok == len(res) else 1)

if __name__ == '__main__':
    main()
