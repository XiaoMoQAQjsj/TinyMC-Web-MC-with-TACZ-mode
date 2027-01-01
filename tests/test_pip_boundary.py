#!/usr/bin/env python3
"""v37 镜内放大（PiP）+ 原版 ScopeLens + 光影兼容 + 模组设置开关 边界测试。
用法: python3 tests/test_pip_boundary.py [http://127.0.0.1:8922/index.html] [输出目录]
覆盖：默认/关闭/异常配置值、设置按钮切换与持久化、全部 24 个带镜框倍镜（含 11 个 scope_lens）、
红点/袖珍瞄具不走 PiP、镜片合成异常参数、第三视角/开镜中卸镜/光影开关、像素级镜内放大验证。
"""
import json, os, sys
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8922/index.html'
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, 'pip_boundary_out')
os.makedirs(OUT, exist_ok=True)

class Runner:
    def __init__(self, page):
        self.pg = page; self.res = []; self.errs = []
        page.on('pageerror', lambda e: self.errs.append('PAGEERR ' + str(e)))
        page.on('console', lambda m: self.errs.append('CONSOLE ' + m.text[:240]) if m.type == 'error' and ('Failed to load resource' not in m.text and '区块线程出错' not in m.text) else None)
    def check(self, name, cond, detail=''):
        self.res.append({'name': name, 'pass': bool(cond), 'detail': str(detail)[:400]})
        print(('PASS ' if cond else 'FAIL ') + name + (' | ' + str(detail)[:240] if detail else ''), flush=True)
    def clear(self):
        self.pg.evaluate("() => { try{ if(game.ui.screen && game.ui.screen.constructor.name==='PauseScreen') game.ui.close(); }catch(e){}; try{ game.ui.chat=[]; game.ui.toasts=[]; game.ui.pinned=null; }catch(e){} }")
    def info(self):
        return self.pg.evaluate("() => __TACZ_PIP_INFO()")
    def st(self):
        return self.pg.evaluate("""() => { var s=window.__TACZ_STATE; return {aimT:+(s.aimT||0), aiming:!!s.aiming, zoom:+(s.adsZoomNow||1), latched:!!s.__latched, norm:s.scopeLensNorm||null, lens:s.scopeLensScreen||null, att:s.att?JSON.parse(JSON.stringify(s.att)):{}, screen: game.ui&&game.ui.screen?game.ui.screen.constructor.name:null}; }""")
    def ads_on_wait(self, need_latch=True, timeout=3500):
        self.pg.evaluate("() => { game.rawMouse=game.rawMouse||[false,false,false]; game.rawMouse[2]=true; }")
        elapsed = 0; last = None
        while elapsed < timeout:
            self.pg.wait_for_timeout(120); elapsed += 120
            self.clear()
            last = self.pg.evaluate("""() => { var s=window.__TACZ_STATE, i=__TACZ_PIP_INFO(); return {aimT:+(s.aimT||0), info:i, fov:game.curFov, mz:game.modAdsZoom, latched:!!i.latched, lensOk:game.__modLensOk}; }""")
            if last['aimT'] >= 0.97 and (last['info']['draws'] > 0 or not need_latch or not last['info']['active']):
                if not need_latch or last['info']['latched']: break
        return last
    def ads_off_wait(self, timeout=1800):
        self.pg.evaluate("() => { game.rawMouse=game.rawMouse||[false,false,false]; game.rawMouse[2]=false; }")
        elapsed = 0; last = None
        while elapsed < timeout:
            self.pg.wait_for_timeout(100); elapsed += 100
            self.clear()
            last = self.pg.evaluate("() => ({aimT:+((window.__TACZ_STATE||{}).aimT||0), info:__TACZ_PIP_INFO()})")
            if last['aimT'] <= 0.02: break
        self.pg.wait_for_timeout(250); self.clear()
        return last
    def equip(self, slot, gid, att_id, slot_kind='scope'):
        self.pg.evaluate("""({slot,gid})=>{ try{ if(game.ui.screen) game.ui.close(); }catch(e){}; var s=makeStack(gid); game.player.inv.slots[slot]=s; game.player.inv.sel=slot; __TACZ_DEBUG_GUN(); }""", {'slot': slot, 'gid': gid})
        if att_id:
            ok = self.pg.evaluate("""({gid,aid,kind})=>{ try{ if(kind==='scope' && window.__TACZ_INSTALL_ATT) return !!window.__TACZ_INSTALL_ATT(gid,aid); if(window.__TACZ_SET_ATT) { __TACZ_SET_ATT(gid,kind,aid); __TACZ_DEBUG_REFIT(gid); return true; } return false; }catch(e){ return 'ERR '+e; } }""", {'gid': gid, 'aid': att_id, 'kind': slot_kind})
        else:
            ok = True
            self.pg.evaluate("""({gid})=>{ try{ __TACZ_SET_ATT(gid,'scope',null); __TACZ_DEBUG_REFIT(gid); }catch(e){} }""", {'gid': gid})
        for _ in range(70):
            i = self.pg.evaluate("(aid)=>{ var i=window.__TACZ_ATT3D_INFO?window.__TACZ_ATT3D_INFO(aid):null; return i?{g:i.geoLoaded,t:i.texLoaded,l:i.loading}:{g:true,t:true,l:false}; }", att_id) if att_id else {'g': True, 't': True, 'l': False}
            if i and i.get('g') and i.get('t') and not i.get('l'): break
            self.pg.wait_for_timeout(120); self.clear()
        self.pg.wait_for_timeout(350); self.clear()
        return ok
    def shot(self, name):
        p = os.path.join(OUT, name + '.png'); self.pg.screenshot(path=p); return p

def red_pixels_in_circle(path, cx, cy, r):
    try:
        from PIL import Image
        import numpy as np
        im = Image.open(path).convert('RGB'); a = np.asarray(im).astype(int)
        h, w, _ = a.shape
        yy, xx = np.ogrid[:h, :w]
        m = (xx - cx) ** 2 + (yy - cy) ** 2 <= r * r
        r_, g_, b_ = a[:, :, 0], a[:, :, 1], a[:, :, 2]
        red = (r_ > 110) & (r_ > g_ * 1.6) & (r_ > b_ * 1.6) & m
        return int(red.sum())
    except Exception:
        return -1

def main():
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, executable_path='/usr/local/bin/chromium', args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
        page = b.new_page(viewport={'width': 1280, 'height': 720})
        R = Runner(page)
        page.goto(URL, wait_until='domcontentloaded', timeout=120000)
        page.wait_for_function("() => window.game && game.ui && game.ui.screen && window.__TACZ_DATA_READY", timeout=120000)
        page.wait_for_timeout(800)
        page.evaluate("""()=>{ try{ if(game.ui.screen) game.ui.close(); }catch(e){}; game.settings.touch=false; game.settings.shaders=0; game.createWorld('pip_boundary','12345','creative',true); game.ui.chat=[]; }""")
        page.wait_for_timeout(1500)
        R.clear()
        # 简单靶场：平地 + 正前方 5x5 靶板（红/金/白），验证镜内放大像素
        page.evaluate("""()=>{
          var g=game,w=g.world,pl=g.player,ID=k=>BID[k];
          g.worldTime=6000; g.weather=0; g.rainTarget=0; g.weatherTimer=99999;
          function fill(x0,x1,y,z0,z1,k){ for(var x=x0;x<=x1;x++) for(var z=z0;z<=z1;z++) w.setBlock(x,y,z,ID(k),0,1); }
          fill(-11,11,179,-34,6,'smooth_stone');
          for(var z=-30;z<=2;z++){ w.setBlock(-9,180,z,ID('iron_block'),0,1); w.setBlock(9,180,z,ID('iron_block'),0,1); }
          function board(cx,cz,cy){ for(var dx=-2;dx<=2;dx++) for(var dy=-2;dy<=2;dy++){ var md=Math.max(Math.abs(dx),Math.abs(dy)); w.setBlock(cx+dx,cy+dy,cz,ID(md===2?'white_wool':(md===1?'red_wool':'gold_block')),0,1); } }
          board(0,-24,182); board(-6,-16,182); board(6,-16,182);
          pl.pos=[0,180,0]; pl.vel=[0,0,0]; pl.yaw=0; pl.pitch=-0.04; pl.onGround=true;
          g.rawMouse=g.rawMouse||[false,false,false]; g.rawMouse[0]=false; g.rawMouse[2]=false; g.perspective=0;
        }""")
        page.wait_for_timeout(500); R.clear()
        META = page.evaluate("() => window.__TACZ_ATT3D_META || {}")
        ATTGUNS = page.evaluate("() => window.__TACZ_ATT_GUNS || {}")
        MODEL_ITEM = page.evaluate("() => { var o={}; var gi=self.__TACZ_GUN_ITEMS||{}; for(var item in gi) o[gi[item]]=item; return o; }")
        for k, gid in [('ak47','tacz_ak47'),('ai_awp','tacz_awm'),('deagle','tacz_deagle'),('g18c','tacz_glock18')]: MODEL_ITEM.setdefault(k, gid)
        lens_ids = sorted([k for k in META if META[k] and META[k].get('scope_lens')])
        R.check('meta_scope_lens_11', len(lens_ids) == 11 and 'scope_acog_ta31' in lens_ids, lens_ids)

        # ---- 1) 默认开启 + 模组设置按钮 + 持久化 ----
        page.evaluate("() => { try{ delete game.settings.taczScopePip; }catch(e){}; }")
        R.equip(0, 'tacz_ak12', 'scope_acog_ta31', 'scope')
        page.evaluate("() => { game.player.yaw=0; game.player.pitch=-0.04; }")
        page.wait_for_timeout(500); R.clear()
        R.ads_off_wait()
        R.shot('pip_01_hip_ref')
        st = R.ads_on_wait(True, 3500)
        R.check('default_on_pip_active', st['latched'] and st['info']['active'] and st['info']['draws'] > 0 and st['info']['drawnSeq'] == st['info']['seq'], st)
        R.check('pip_main_world_1x', abs(st['fov'] - 70) < 0.6 and abs(st['mz'] - 1) < 1e-3, {'fov': st['fov'], 'mz': st['mz']})
        R.check('pip_lens_cfg_acog', page.evaluate("() => { var c=__TACZ_PIP_CFG('scope_acog_ta31'); return c.distortion===0.05 && c.aberration===0.007 && c.edgeWidth===0.35 && c.vignetteStrength===1 && c.vignetteWidth===0.35 && c.visionMode===0 && c.tint.every(function(x){return x>=0 && x<=1;}) && (Math.abs(c.tint[0]-1)+Math.abs(c.tint[1]-1)+Math.abs(c.tint[2]-1)>0.01); }"), page.evaluate("() => __TACZ_PIP_CFG('scope_acog_ta31')"))
        R.shot('pip_02_ak_acog_pip_on')
        # 像素验证：镜片圆内靶板红块面积应大于腰射同圆区域（真实镜内放大）
        norm = page.evaluate("() => __TACZ_STATE.scopeLensNorm")
        cx, cy, rr = 640, 360, 150
        red_on = red_pixels_in_circle(os.path.join(OUT, 'pip_02_ak_acog_pip_on.png'), cx, cy, rr)
        red_hip = red_pixels_in_circle(os.path.join(OUT, 'pip_01_hip_ref.png'), cx, cy, rr)
        R.check('pip_visual_center_magnified', red_on > red_hip * 1.35 and red_on > 1500, {'lens_red_px': red_on, 'hip_red_px': red_hip, 'norm': norm})

        # ---- 2) 模组设置按钮切换 + saveSettings + 关闭回退整屏放大 ----
        btns = page.evaluate("() => { var l=TinyMC.modSettingsList ? TinyMC.modSettingsList() : []; for(var s of l){ if(s.title && s.title.indexOf('TACZ')>=0) return s.buttons.map(function(b){return typeof b.label==='function'?b.label():b.label;}); } return []; }")
        has_btn = any(str(x).startswith('镜内放大：开启') for x in btns)
        R.check('mod_settings_button_label', has_btn, btns)
        saved0 = page.evaluate("""() => { window.__SAVE_CNT=0; var o=game.saveSettings; game.saveSettings=function(){ window.__SAVE_CNT++; return o.apply(this,arguments); }; var l=TinyMC.modSettingsList(); for(var s of l){ if(s.title&&s.title.indexOf('TACZ')>=0){ for(var b of s.buttons){ var lb=typeof b.label==='function'?b.label():b.label; if(String(lb).indexOf('镜内放大')===0){ b.onClick({screen:null}); return window.__SAVE_CNT; } } } } return -1; }""")
        page.wait_for_timeout(700); R.clear()
        st_off = page.evaluate("() => ({pip: game.settings.taczScopePip, info: __TACZ_PIP_INFO(), mz: game.modAdsZoom, fov: game.curFov, zoom: __TACZ_STATE.adsZoomNow})")
        R.check('settings_click_off_and_saved', saved0 == 1 and st_off['pip'] is False, st_off)
        R.check('pip_off_fallback_global_zoom', (not st_off['info']['active']) and st_off['mz'] > 2.0 and st_off['fov'] < 45, st_off)
        page.wait_for_timeout(400); R.shot('pip_03_ak_acog_off_global_zoom')
        btns2 = page.evaluate("() => { var l=TinyMC.modSettingsList ? TinyMC.modSettingsList() : []; for(var s of l){ if(s.title && s.title.indexOf('TACZ')>=0) return s.buttons.map(function(b){return typeof b.label==='function'?b.label():b.label;}); } return []; }")
        R.check('mod_settings_label_switches_off', any(str(x).startswith('镜内放大：关闭') for x in btns2), btns2)
        # 再点一次开回
        page.evaluate("""() => { var l=TinyMC.modSettingsList(); for(var s of l){ if(s.title&&s.title.indexOf('TACZ')>=0){ for(var b of s.buttons){ var lb=typeof b.label==='function'?b.label():b.label; if(String(lb).indexOf('镜内放大')===0){ b.onClick({screen:null}); return; } } } } }""")
        page.wait_for_timeout(900); R.clear(); page.wait_for_timeout(500); R.clear()
        st_on = page.evaluate("() => ({pip: game.settings.taczScopePip, info: __TACZ_PIP_INFO(), mz: game.modAdsZoom, fov: game.curFov})")
        R.check('settings_click_back_on', st_on['pip'] is True and st_on['info']['active'] and abs(st_on['mz'] - 1) < 1e-3 and abs(st_on['fov'] - 70) < 0.8, st_on)

        # ---- 3) 旧配置/异常配置值解析 ----
        vals = [(False, False), (0, False), ('0', False), ('off', False), ('false', False), (True, True), (1, True), ('1', True), ('on', True), (None, True)]
        parse_ok = True; parse_detail = {}
        for val, expect_on in vals:
            r = page.evaluate("""({val}) => { if(val===null) delete game.settings.taczScopePip; else game.settings.taczScopePip=val; return true; }""", {'val': val})
            page.wait_for_timeout(650); R.clear(); page.wait_for_timeout(250); R.clear()
            cur = page.evaluate("() => ({info:__TACZ_PIP_INFO(), mz:game.modAdsZoom, fov:game.curFov})")
            is_on = cur['info']['active'] and abs(cur['mz'] - 1) < 1e-3
            parse_detail[str(val)] = {'on': bool(is_on), 'fov': round(cur['fov'], 2), 'mz': round(cur['mz'], 2)}
            if bool(is_on) != expect_on: parse_ok = False
        R.check('setting_value_parsing_compat', parse_ok, parse_detail)
        page.evaluate("() => { delete game.settings.taczScopePip; }")
        page.wait_for_timeout(700); R.clear(); page.wait_for_timeout(300); R.clear()

        # ---- 4) 红点/全息不走 PiP ----
        sight_ids = ['sight_rmr_dot', 'sight_t1', 'sight_coyote']
        for aid in sight_ids:
            gun = None
            for key, lst in ATTGUNS.items():
                if aid in (lst or []) and MODEL_ITEM.get(key): gun = MODEL_ITEM[key]; break
            if not gun:
                gun = 'tacz_ak12'
            R.ads_off_wait(1200)
            R.equip(0, gun, aid, 'scope')
            page.evaluate("() => { game.player.yaw=0; game.player.pitch=-0.04; }")
            st = R.ads_on_wait(False, 2600)
            # 等 600ms 后读取，红点/全息只可能有整屏 FOV 放大，不应进入 PiP，也不应该有镜片合成
            page.wait_for_timeout(600); R.clear()
            chk = page.evaluate("() => ({info:__TACZ_PIP_INFO(), mz:game.modAdsZoom, fov:game.curFov, zoom:__TACZ_STATE.adsZoomNow, aim:__TACZ_STATE.aimT})")
            R.check('non_scope_no_pip_' + aid, (not chk['info']['active']) and chk['info']['draws'] == st['info']['draws'] and abs(chk['mz'] - chk['zoom']) < 0.02 and (chk['zoom'] <= 1.01 or chk['fov'] < 69.0), {'gun': gun, 'mz': round(chk['mz'], 3), 'fov': round(chk['fov'], 2), 'zoom': round(chk['zoom'], 3), 'draws': chk['info']['draws']})
        R.ads_off_wait(1200)

        # ---- 5) 全部 24 个倍镜类瞄具（带镜框/镜片几何，含 11 个 scope_lens 与 13 个默认参数）逐个开镜 ----
        def pick_gun(aid):
            for key, lst in ATTGUNS.items():
                if aid in (lst or []) and MODEL_ITEM.get(key): return MODEL_ITEM[key]
            for key, gid in [('ak47','tacz_ak47'),('ai_awp','tacz_awm'),('deagle','tacz_deagle'),('g18c','tacz_glock18')]:
                if aid in (ATTGUNS.get(key) or []): return gid
            return 'tacz_ak12'
        all_ok = True; detail = {}
        ring_scope_ids = sorted([k for k in META if META[k] and META[k].get('scope')])
        R.check('meta_ring_scopes_24', len(ring_scope_ids) == 24 and 'sight_uh1' in ring_scope_ids and 'scope_98k' in ring_scope_ids and len(set(lens_ids) & set(ring_scope_ids)) == 11, {'n': len(ring_scope_ids), 'extra': sorted(set(ring_scope_ids) - set(lens_ids))})
        for i, aid in enumerate(ring_scope_ids):
            gun = pick_gun(aid)
            R.ads_off_wait(1200)
            R.equip(0, gun, aid, 'scope')
            page.evaluate("() => { game.player.yaw=0; game.player.pitch=-0.04; }")
            base_info = R.info()
            st = R.ads_on_wait(True, 4200)
            page.wait_for_timeout(450); R.clear(); page.wait_for_timeout(120); R.clear()
            cur = page.evaluate("() => ({info:__TACZ_PIP_INFO(), mz:game.modAdsZoom, fov:game.curFov, zoom:__TACZ_STATE.adsZoomNow, aim:__TACZ_STATE.aimT, latched:!!__TACZ_PIP_INFO().latched})")
            ok = cur['info']['active'] and cur['info']['lastAid'] == aid and cur['info']['draws'] > base_info['draws'] and abs(cur['mz'] - 1) < 1e-3 and abs(cur['fov'] - 70) < 1.2
            detail[aid] = {'gun': gun, 'ok': bool(ok), 'mz': round(cur['mz'], 3), 'fov': round(cur['fov'], 2), 'draws': cur['info']['draws'], 'aim': round(cur['aim'], 2), 'active': cur['info']['active']}
            if not ok: all_ok = False
            if aid in ('scope_standard_8x', 'scope_acog_ta31', 'scope_c79', 'scope_reap_ir', 'sight_uh1', 'sight_apm4s', 'scope_98k'):
                R.shot('pip_scope_' + aid)
        R.check('all_24_ring_scopes_pip', all_ok, detail)
        # 卸镜后不应残留 PiP
        R.ads_off_wait(1200)

        # ---- 6) 配置边界：伪造附件，极端/非法 scope_lens 字段 ----
        cfg_detail = page.evaluate("""() => {
          var m = window.__TACZ_ATT3D_META; var orig = m['__fake_pip_boundary'];
          try {
            m['__fake_pip_boundary'] = { scope_lens: { distortion: 99, aberration: -3, edge_width: 99, vignette_strength: -2, vignette_width: 99, tint: 'zz', tint_strength: 99, vision_mode: 'night_vision_green', vision_gain: 99, vision_noise: -5 } };
            var c1 = __TACZ_PIP_CFG('__fake_pip_boundary');
            m['__fake_pip_boundary_b'] = { scope_lens: { distortion: -9, aberration: 9, edge_width: -1, vignette_strength: 9, vignette_width: -1, tint: '#abc', tint_strength: -9, vision_mode: 'bogus_mode', vision_gain: 0, vision_noise: 9 } };
            var c2 = __TACZ_PIP_CFG('__fake_pip_boundary_b');
            var c3 = __TACZ_PIP_CFG('__fake_nonexistent_aid_xyz');
            var c4 = __TACZ_PIP_CFG(null);
            return { c1: c1, c2: c2, c3: c3, c4: c4 };
          } catch (e) { return { err: String(e) }; } finally { if (orig === undefined) delete m['__fake_pip_boundary']; else m['__fake_pip_boundary'] = orig; delete m['__fake_pip_boundary_b']; }
        }""")
        c1 = cfg_detail.get('c1', {}); c2 = cfg_detail.get('c2', {}); c3 = cfg_detail.get('c3', {})
        okb = (not cfg_detail.get('err')) and c1.get('distortion') == 0.2 and c1.get('aberration') == 0 and c1.get('edgeWidth') == 2 and c1.get('vignetteStrength') == 0 and c1.get('vignetteWidth') == 2 and c1.get('visionMode') == 1 and c1.get('visionGain') == 12 and c1.get('visionNoise') == 0
        okb = okb and c2.get('distortion') == 0 and c2.get('aberration') == 0.03 and c2.get('edgeWidth') == 0 and c2.get('vignetteStrength') == 1 and c2.get('vignetteWidth') == 0 and c2.get('visionMode') == 0 and c2.get('visionGain') == 1 and c2.get('visionNoise') == 0.2
        okb = okb and c3.get('distortion') == 0.05 and c3.get('visionMode') == 0 and isinstance(c3.get('tint'), list)
        R.check('lens_cfg_clamps_and_defaults', okb, cfg_detail)

        # ---- 7) 核心合成 API 极端参数（不应崩溃/污染主画面，随后仍能正常渲染） ----
        api_detail = page.evaluate("""() => {
          var r = game.renderer, out = {};
          try { out.init = !!game._lensGLInit(r); } catch (e) { out.initErr = String(e); }
          var L = r.__lensGL;
          function t(name, fn) { try { out[name] = fn(); } catch (e) { out[name + '_err'] = String(e); } }
          t('nullInfo', function(){ return game._lensComposite(r, { cropFrac: 0.5 }, null); });
          t('zeroR', function(){ return game._lensComposite(r, { cropFrac: 0.5 }, { dest: { x: 0.5, y: 0.5, r: 0 }, lens: { tint: [1,1,1] } }); });
          t('nanDest', function(){ return game._lensComposite(r, { cropFrac: 0.5 }, { dest: { x: NaN, y: 0.5, r: 0.2 }, lens: { tint: [1,1,1] } }); });
          t('offScreen', function(){ return game._lensComposite(r, { cropFrac: 0.5 }, { dest: { x: 50, y: 50, r: 0.2 }, lens: { tint: [1,1,1] } }); });
          t('badCrop', function(){ return game._lensBlitToFBO(r, NaN); });
          t('cropNeg', function(){ return game._lensBlitToFBO(r, -99); });
          t('cropHuge', function(){ return game._lensBlitToFBO(r, 999); });
          if (L) { out.size = L.size; out.count = L.count; }
          return out;
        }""")
        okapi = (api_detail.get('init') is True and api_detail.get('nullInfo') is False and api_detail.get('zeroR') is False and api_detail.get('nanDest') is False and api_detail.get('offScreen') is False and not any('_err' in k for k in api_detail))
        R.check('core_lens_composite_boundary', okapi, api_detail)

        # ---- 8) 第三视角 / 菜单 / 开镜中卸镜：PiP 必须让位，恢复后能用 ----
        R.ads_off_wait(1200)
        R.equip(0, 'tacz_ak12', 'scope_acog_ta31', 'scope')
        page.evaluate("() => { game.player.yaw=0; game.player.pitch=-0.04; }")
        R.ads_on_wait(True, 3600)
        page.evaluate("() => { game.perspective=1; }")
        page.wait_for_timeout(800); R.clear(); page.wait_for_timeout(200); R.clear()
        tp = page.evaluate("() => ({info:__TACZ_PIP_INFO(), mz:game.modAdsZoom, aim:__TACZ_STATE.aimT})")
        R.check('third_person_no_pip', (not tp['info']['active']) and tp['aim'] == 0 and tp['mz'] == 1, tp)
        page.evaluate("() => { game.perspective=0; game.rawMouse[2]=false; }")
        page.wait_for_timeout(1600); R.clear()
        # 开镜中把枪改成无镜（卸掉 scope）
        R.ads_on_wait(True, 3600)
        page.evaluate("() => { try{ __TACZ_SET_ATT('tacz_ak12','scope',null); __TACZ_DEBUG_REFIT('tacz_ak12'); }catch(e){} }")
        page.wait_for_timeout(800); R.clear(); page.wait_for_timeout(200); R.clear()
        ns = page.evaluate("() => ({info:__TACZ_PIP_INFO(), mz:game.modAdsZoom, fov:game.curFov, att:(__TACZ_STATE.att||{})['tacz_ak12']})")
        R.check('unequip_scope_mid_ads_no_pip', (not ns['info']['active']) and ns['fov'] < 70 and ns['mz'] > 1.01, {'info_active': ns['info']['active'], 'mz': round(ns['mz'], 3), 'fov': round(ns['fov'], 2), 'scope': (ns['att'] or {}).get('scope')})
        page.evaluate("() => { game.rawMouse[2]=false; }")
        page.wait_for_timeout(1200); R.clear()
        R.equip(0, 'tacz_ak12', 'scope_acog_ta31', 'scope')
        page.wait_for_timeout(300)
        st_re = R.ads_on_wait(True, 3600); page.wait_for_timeout(400); R.clear()
        re = page.evaluate("() => ({info:__TACZ_PIP_INFO(), mz:game.modAdsZoom, fov:game.curFov, aim:__TACZ_STATE.aimT})")
        R.check('re_equip_scope_pip_again', re['info']['active'] and abs(re['mz'] - 1) < 1e-3 and abs(re['fov'] - 70) < 1.2, re)

        # ---- 9) 内置光影开启：第二视图走 ShaderPack 后处理 + blit 到 lensFB，TAA 历史不被污染 ----
        page.evaluate("() => { game.settings.shaders=2; }")
        page.wait_for_timeout(1200); R.clear(); page.wait_for_timeout(500); R.clear()
        fx_on = page.evaluate("() => ({info:__TACZ_PIP_INFO(), fxOk:!!(game.renderer.fx&&game.renderer.fx.ok), histOK: !!game.renderer.fx && game.renderer.fx.histOK !== false, shaders:game.settings.shaders, mz:game.modAdsZoom, fov:game.curFov, aim:__TACZ_STATE.aimT})")
        R.shot('pip_04_acog_shader2')
        R.check('pip_with_shader_pack', fx_on['fxOk'] and fx_on['info']['active'] and fx_on['info']['draws'] > 0 and abs(fx_on['mz'] - 1) < 1e-3 and abs(fx_on['fov'] - 70) < 1.2, fx_on)
        # 光影 + PiP 关闭：应回退整屏放大且不崩溃
        page.evaluate("() => { game.settings.taczScopePip=false; }")
        page.wait_for_timeout(800); R.clear(); page.wait_for_timeout(300); R.clear()
        fx_off = page.evaluate("() => ({info:__TACZ_PIP_INFO(), mz:game.modAdsZoom, fov:game.curFov, fxOk:!!(game.renderer.fx&&game.renderer.fx.ok)})")
        R.check('shader_pack_pip_off_fallback', (not fx_off['info']['active']) and fx_off['mz'] > 2.0 and fx_off['fov'] < 45, fx_off)
        page.evaluate("() => { game.settings.taczScopePip=true; game.settings.shaders=0; game.rawMouse[2]=false; }")
        page.wait_for_timeout(900); R.clear()

        # ---- 10) 热成像模式配置校验（原版无热成像纹理时按原版 ThermalReady=0 回退染色普通画面） ----
        th = page.evaluate("() => ({reap:__TACZ_PIP_CFG('scope_reap_ir').visionMode, xl50:__TACZ_PIP_CFG('scope_xl50').visionMode, fmp13:__TACZ_PIP_CFG('sight_infitac_fmp13').visionMode})")
        R.check('thermal_scope_configs', th.get('reap') == 3 and th.get('xl50') == 3 and th.get('fmp13') == 5, th)

        R.check('no_js_errors', len(R.errs) == 0, R.errs[:4])
        ok = sum(1 for r in R.res if r['pass'])
        print('SUMMARY %d / %d' % (ok, len(R.res)))
        with open(os.path.join(OUT, 'pip_boundary_results.json'), 'w', encoding='utf-8') as f:
            json.dump({'url': URL, 'r': R.res, 'errors': R.errs}, f, ensure_ascii=False, indent=1)
        b.close()
        sys.exit(0 if ok == len(R.res) else 1)

if __name__ == '__main__':
    main()
