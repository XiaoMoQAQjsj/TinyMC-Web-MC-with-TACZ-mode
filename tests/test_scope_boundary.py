#!/usr/bin/env python3
"""TACZ 倍镜/混合镜边界测试：覆盖原版 renderScope/renderBoth/renderSight 的异常状态切换。
用法: python3 tests/test_scope_boundary.py [http://127.0.0.1:8922/index.html] [输出目录]
"""
import json, os, sys
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8922/index.html'
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, 'scope_boundary_out')
os.makedirs(OUT, exist_ok=True)
META = {}
ATTGUNS = {}
GUNS = [('ak47','tacz_ak47'),('ai_awp','tacz_awm'),('deagle','tacz_deagle'),('g18c','tacz_glock18')]
MODEL_ITEM = {}

def pick_gun(aid):
    for key, lst in ATTGUNS.items():
        if aid in (lst or []):
            gid = MODEL_ITEM.get(key)
            if gid: return key, gid
    for key, gid in GUNS:
        if aid in ATTGUNS.get(key, []): return key, gid
    return None

class Runner:
    def __init__(self, page):
        self.pg = page; self.res = []; self.errs = []
    def clear(self):
        self.pg.evaluate("() => { try{ if(game.ui.screen && game.ui.screen.constructor.name==='PauseScreen') game.ui.close(); }catch(e){}; try{ game.ui.chat=[]; game.ui.toasts=[]; game.ui.pinned=null; }catch(e){} }")
    def state(self):
        return self.pg.evaluate("""() => { var s=window.__TACZ_STATE; return {aimT:+(s.aimT||0), aiming:!!s.aiming, lens:s.scopeLensScreen||null, order:s.lastDrawOrder||'', firstPerson:s.firstPerson, att:s.att ? JSON.parse(JSON.stringify(s.att)) : null, screen: game.ui && game.ui.screen ? game.ui.screen.constructor.name : null}; }""")
    def check(self, name, cond, detail=''):
        self.res.append({'name': name, 'pass': bool(cond), 'detail': detail})
        print(('PASS ' if cond else 'FAIL ') + name + (' | ' + str(detail) if detail else ''))
    def setup_gun(self, slot, gid, scope):
        r = self.pg.evaluate("""({slot,gid,scope}) => {
          try {
            var st=makeStack(gid); game.player.inv.slots[slot]=st; game.player.inv.sel=slot;
            if (scope) return {ok:!!window.__TACZ_INSTALL_ATT(gid,scope)};
            window.__TACZ_SET_ATT(gid,'scope',null); return {ok:true};
          } catch(e){ return {err:String(e),stack:e.stack}; }
        }""", {'slot': slot, 'gid': gid, 'scope': scope})
        if scope:
            for _ in range(80):
                i = self.pg.evaluate("(aid)=>window.__TACZ_ATT3D_INFO(aid)", scope)
                if i and i.get('geoLoaded') and i.get('texLoaded') and not i.get('loading'): break
                self.pg.wait_for_timeout(120); self.clear()
        return r
    def ads_on(self, wait=1200):
        self.pg.evaluate("() => { game.rawMouse=game.rawMouse||[false,false,false]; game.rawMouse[2]=true; }")
        self.pg.wait_for_timeout(wait); self.clear(); self.pg.wait_for_timeout(100)
    def ads_off(self, wait=650):
        self.pg.evaluate("() => { game.rawMouse=game.rawMouse||[false,false,false]; game.rawMouse[2]=false; }")
        self.pg.wait_for_timeout(wait); self.clear(); self.pg.wait_for_timeout(100)
    def shot(self, name):
        p = os.path.join(OUT, name + '.png'); self.pg.screenshot(path=p); return p

def main():
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, executable_path='/usr/local/bin/chromium', args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
        page = b.new_page(viewport={'width':1280,'height':720})
        errs = []
        page.on('pageerror', lambda e: errs.append('PAGEERR ' + str(e)))
        page.on('console', lambda m: errs.append('CONSOLE ' + m.text[:200]) if m.type == 'error' and ('Failed to load resource' not in m.text and '区块线程出错' not in m.text) else None)
        page.goto(URL, wait_until='domcontentloaded', timeout=120000)
        page.wait_for_function("() => window.game && game.ui && game.ui.screen && window.__TACZ_DATA_READY", timeout=120000)
        page.wait_for_timeout(800)
        global META, ATTGUNS, MODEL_ITEM
        META = page.evaluate("() => window.__TACZ_ATT3D_META || {}")
        ATTGUNS = page.evaluate("() => window.__TACZ_ATT_GUNS || {}")
        MODEL_ITEM = page.evaluate("() => { var o={}; var gi=self.__TACZ_GUN_ITEMS||{}; for(var item in gi) o[gi[item]]=item; return o; }")
        for k,g in GUNS: MODEL_ITEM.setdefault(k,g)
        page.evaluate("() => { try{ if(game.ui.screen) game.ui.close(); }catch(e){} }")
        page.wait_for_timeout(300)
        page.evaluate("() => { game.settings.touch=false; game.createWorld('scope_boundary','12345','creative',true); game.rawMouse=game.rawMouse||[false,false,false]; }")
        page.wait_for_timeout(1500)
        R = Runner(page); R.clear()
        page.evaluate("() => { __TACZ_SET_RES && __TACZ_SET_RES(1280,720); }")

        # 0) 基础准备：AK+ACOG 在槽0，AWM+8x 在槽1
        R.setup_gun(0, 'tacz_ak47', 'scope_acog_ta31')
        R.setup_gun(1, 'tacz_awm', 'scope_standard_8x')
        page.evaluate("() => { game.player.inv.sel=0; }")
        page.wait_for_timeout(500); R.clear()

        # 1) 腰射基线：没有镜片圆/裁剪状态
        R.ads_off()
        st = R.state()
        R.check('hip_baseline_no_lens', st['aimT'] < 0.05 and st['lens'] is None, st)
        R.shot('01_hip_ak_acog')

        # 2) 部分开镜 -> 全开镜
        page.evaluate("() => { game.rawMouse[2]=true; }")
        samples = []
        for _ in range(20):
            page.wait_for_timeout(30)
            s = R.state(); samples.append(round(s['aimT'], 3))
            if s.get('lens') and s['aimT'] > 0.35 and not os.path.exists(os.path.join(OUT, '02_partial_ads.png')):
                R.shot('02_partial_ads')
            if s['aimT'] >= 0.97: break
        page.wait_for_timeout(250); R.clear()
        st = R.state()
        R.check('partial_ads_progress', any(0.05 < x < 0.95 for x in samples), samples)
        R.check('full_ads_acog_lens', st['aimT'] > 0.95 and st['lens'] and st['order'] == 'scope-model', st)
        R.shot('03_full_ads_acog')

        # 3) 开镜中途松手取消：必须完全归位、无镜片残留
        R.ads_off(700)
        st = R.state()
        R.check('cancel_mid_ads_reset', st['aimT'] < 0.05 and st['lens'] is None, st)
        R.shot('04_after_cancel')

        # 4) 快速松手再开镜（跨越取消边界）
        page.evaluate("() => { game.rawMouse[2]=true; }")
        for _ in range(40):
            page.wait_for_timeout(30); s = R.state()
            if s['aimT'] > 0.45: break
        page.evaluate("() => { game.rawMouse[2]=false; }"); page.wait_for_timeout(90)
        page.evaluate("() => { game.rawMouse[2]=true; }")
        page.wait_for_timeout(900); R.clear()
        st = R.state()
        R.check('reenter_ads_during_cancel', st['aimT'] > 0.95 and st['lens'] and st['order'] == 'scope-model', st)

        # 5) 开镜中切枪：切枪应干净退出开镜并清空镜片状态，再开镜走新枪的倍镜
        page.evaluate("() => { game.player.inv.sel=1; game.rawMouse[2]=false; }")
        page.wait_for_timeout(450); R.clear()
        st = R.state()
        R.check('switch_gun_mid_ads_reset', st['aimT'] < 0.05 and st['lens'] is None, st)
        R.ads_on(1000)
        st = R.state()
        R.check('re_ads_after_switch_awm8x', st['aimT'] > 0.95 and st['lens'] and st['order'] == 'scope-model' and st['att']['tacz_awm']['scope'] == 'scope_standard_8x', st)
        R.shot('05_mid_ads_switch_awm')
        R.ads_off(450)
        page.evaluate("() => { game.player.inv.sel=0; }")
        page.wait_for_timeout(350); R.clear()
        R.ads_on(1000)
        st = R.state()
        R.check('switch_back_ak_acog', st['aimT'] > 0.95 and st['lens'] and st['order'] == 'scope-model', st)

        # 6) 开镜中热换倍镜：ACOG -> Elcan -> HAMR -> 8x -> ACOG
        ok_swaps = []
        for aid in ['scope_elcan_4x','scope_hamr','scope_vudu','scope_lpvo_1_6','scope_amg_10','scope_acog_ta31']:
            ok = page.evaluate("(a)=>{ try{ return !!__TACZ_INSTALL_ATT('tacz_ak47',a); }catch(e){ return false; } }", aid)
            if ok:
                for _ in range(60):
                    i = page.evaluate("(a)=>window.__TACZ_ATT3D_INFO(a)", aid)
                    if i and i.get('geoLoaded') and i.get('texLoaded') and not i.get('loading'): break
                    page.wait_for_timeout(100); R.clear()
            page.wait_for_timeout(520); R.clear(); page.wait_for_timeout(100); R.clear()
            s = R.state()
            good = ok and s['aimT'] > 0.9 and s['lens'] is not None and s['order'] == 'scope-model' and s.get('att',{}).get('tacz_ak47',{}).get('scope') == aid
            ok_swaps.append((aid, good, s))
            if aid == 'scope_hamr': R.shot('06_mid_ads_hamr')
        R.check('hot_swap_scopes_mid_ads', all(x[1] for x in ok_swaps), [(x[0], x[1], x[2].get('order')) for x in ok_swaps])
        R.ads_off(700)
        st = R.state(); R.check('hot_swap_release_clean', st['aimT'] < 0.05 and st['lens'] is None, st)

        # 7) 开镜中切第三/第二视角再回第一视角
        R.ads_on(1000)
        page.evaluate("() => { game.perspective=2; }")
        page.wait_for_timeout(350); R.clear()
        st = R.state()
        R.check('third_person_mid_ads_hides', st['firstPerson'] is False and st['aimT'] < 0.05 and st['lens'] is None, st)
        R.shot('07_third_person')
        page.evaluate("() => { game.perspective=0; game.rawMouse[2]=true; }")
        page.wait_for_timeout(1100); R.clear()
        st = R.state()
        R.check('return_first_person_scope', st['firstPerson'] is True and st['aimT'] > 0.95 and st['lens'] and st['order'] == 'scope-model', st)
        R.ads_off(700)

        # 8) 开镜中卸下倍镜回机瞄，再装回
        R.ads_on(1000)
        page.evaluate("() => { __TACZ_SET_ATT('tacz_ak47','scope',null); }")
        page.wait_for_timeout(400); R.clear()
        st = R.state()
        R.check('remove_scope_mid_ads', st['lens'] is None, st)
        R.shot('08_removed_scope_mid_ads')
        R.ads_off(600)
        page.evaluate("() => { __TACZ_INSTALL_ATT('tacz_ak47','scope_acog_ta31'); }")
        for _ in range(60):
            i = page.evaluate("() => __TACZ_ATT3D_INFO('scope_acog_ta31')")
            if i and i.get('geoLoaded') and i.get('texLoaded'): break
            page.wait_for_timeout(100)
        R.ads_on(1000)
        st = R.state(); R.check('reinstall_scope_after_remove', st['aimT'] > 0.95 and st['lens'] and st['order'] == 'scope-model', st)

        # 9) 开镜中开火：镜头与分划保持；换弹会退出开镜，必须清空镜片状态且换弹后重新开镜正常
        page.evaluate("() => { try{ __TACZ_FIRE(); }catch(e){} }")
        page.wait_for_timeout(160); R.clear()
        st = R.state()
        R.check('fire_while_ads', st['lens'] is not None and st['order'] == 'scope-model', st)
        page.evaluate("() => { try{ __TACZ_RELOAD(false); game.rawMouse[2]=false; }catch(e){} }")
        page.wait_for_timeout(360); R.clear()
        st = R.state()
        R.check('reload_exits_ads_clean', st['firstPerson'] is True and st['aimT'] < 0.05 and st['lens'] is None, st)
        R.shot('09_reload_not_ads')
        page.wait_for_timeout(2800); R.clear()
        R.ads_on(1000); st = R.state()
        R.check('ads_again_after_reload', st['aimT'] > 0.95 and st['lens'] and st['order'] == 'scope-model', st)
        R.ads_off(700)

        # 10) 改枪界面打开/关闭后恢复
        try:
            scr = page.evaluate("() => { var s=__TACZ_OPEN_GUNSMITH(); return s ? s.constructor.name : null; }")
        except Exception as e:
            scr = None
        page.wait_for_timeout(500)
        R.shot('10_gunsmith')
        page.evaluate("() => { try{ if(game.ui.screen) game.ui.close(); }catch(e){} }")
        page.wait_for_timeout(500); R.clear()
        R.ads_on(1000); st = R.state()
        R.check('after_gunsmith_scope', st['aimT'] > 0.95 and st['lens'] and st['order'] == 'scope-model', {'screen': scr, **st})
        R.ads_off(700)

        # 11) 全部 19 个 scope:true 附件逐一半镜/全镜/取消，检查镜头每次重建且取消后完全清空
        all_ok = []; all_fail = []
        for aid, am in META.items():
            if not am.get('scope'): continue
            g = pick_gun(aid)
            if not g:
                all_fail.append((aid, 'no gun')); continue
            key, gid = g
            R.setup_gun(0, gid, aid)
            R.ads_off(350)
            hip = R.state()
            R.ads_on(950)
            full = R.state()
            R.ads_off(450)
            post = R.state()
            good = hip['lens'] is None and full['aimT'] > 0.95 and full['lens'] is not None and full['order'] == 'scope-model' and post['lens'] is None
            (all_ok if good else all_fail).append((aid, gid, hip['lens'], full['order'], full['lens'], post['lens']))
        R.check('all_scope_true_hip_ads_cancel', len(all_fail) == 0, {'ok': len(all_ok), 'fail': all_fail})

        # 12) 无 JS 报错
        R.check('no_js_errors', len(errs) == 0, errs[:10])
        b.close()
        passed = sum(1 for x in R.res if x['pass']); total = len(R.res)
        print('SUMMARY', passed, '/', total)
        out = {'url': URL, 'passed': passed, 'total': total, 'results': R.res, 'console_errors': errs}
        json.dump(out, open(os.path.join(OUT, 'scope_boundary_results.json'), 'w'), ensure_ascii=False, indent=1)
        sys.exit(0 if passed == total else 1)

if __name__ == '__main__':
    main()
