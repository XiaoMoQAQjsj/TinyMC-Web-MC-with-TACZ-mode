#!/usr/bin/env python3
"""v42 可调倍率倍镜（原版 10 把多档倍镜）数据、按键、多档循环、触控、持久化与边界测试。
对照原版 ZoomKey.java：仅开镜状态下按 V 切换 zoom 数组档位；同时验证镜内放大(PiP)、灵敏度与视图矩阵同步。
用法: python3 tests/test_v42_zoom.py [url]
"""
import json, os, sys, time
from playwright.sync_api import sync_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8922/index.html'
FAIL = 0
def check(name, cond, detail=''):
    global FAIL
    print(('PASS ' if cond else 'FAIL ') + name + ' | ' + str(detail)[:340], flush=True)
    if not cond: FAIL += 1

def wait_until(pg, expr, timeout=4.0, arg=None):
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            if pg.evaluate(expr, arg):
                return True
        except Exception:
            pass
        time.sleep(0.08)
    return False

def press_v_expect(pg, exp):
    for _ in range(4):
        pg.keyboard.press('v')
        if wait_until(pg, "(e)=>__TACZ_SCOPE_ZOOM_INFO() && __TACZ_SCOPE_ZOOM_INFO().index===e", 1.2, exp):
            return True
        time.sleep(0.15)
    return False

def set_gun(pg, gid='tacz_ak47', scope=None):
    pg.evaluate("""({gid,scope})=>{game.rawMouse=game.rawMouse||[false,false,false];game.rawMouse[2]=false;try{if(game.ui.screen)game.ui.close();}catch(e){}
      var inv=game.player.inv;for(var j=0;j<inv.slots.length;j++)inv.slots[j]=null;inv.slots[0]=makeStack(gid);inv.sel=0;
      var s=__TACZ_STATE;s.zoomNums={};s.aimT=0;s.aiming=false;s.aimToggle=false;s.drawT=0;s.switchT=0;s.cd=0;s.viewM=null;s.viewSig='';s.inspectT=0;
      var ok=__TACZ_SET_ATT(gid,'scope',scope||null);game.ui.chat.length=0;game.ui.toasts=[];game.ui.actionBar=null;return ok;}""", {'gid': gid, 'scope': scope})
    pg.wait_for_timeout(350)

def ads(pg, on=True):
    pg.evaluate("(on)=>{game.rawMouse=game.rawMouse||[false,false,false];game.rawMouse[2]=!!on;}", on)
    if on:
        ok = wait_until(pg, "()=>{var z=__TACZ_SCOPE_ZOOM_INFO();return z&&z.aimed&&__TACZ_STATE.aimT>0.85;}", 4.5)
        pg.wait_for_timeout(650)
        return ok
    ok = wait_until(pg, "()=>{var z=__TACZ_SCOPE_ZOOM_INFO();return z&&!z.aimed&&!__TACZ_STATE.aiming&&!__TACZ_STATE.aimToggle&&__TACZ_STATE.aimT<0.08;}", 4.5)
    pg.wait_for_timeout(200)
    return ok

# aid, gun item id, gun key, zoom list, fov list, meta views, view_invs>=2
SCOPES = [
    ('scope_elcan_4x', 'tacz_ak47', 'ak47', [4.25, 1.25], [35, 55], [2, 2], False),
    ('scope_hamr',     'tacz_ak47', 'ak47', [3.25, 1.25], [40, 60], [2, 1], True),
    ('scope_vudu',     'tacz_ak47', 'ak47', [6.5, 1.35],  [30, 60], [2, 1], True),
    ('scope_xm157',    'tacz_ak47', 'ak47', [4.25, 8.25], [45, 25], [1, 1], False),
    ('scope_lpvo_1_6', 'tacz_ak47', 'ak47', [6.25, 3.25, 1.25], [30, 45, 60], [2, 2, 2], False),
    ('scope_amg_10',   'tacz_ak47', 'ak47', [7.25, 4.25, 1.25], [25, 40, 60], [1, 1, 2], True),
    ('scope_reap_ir',  'tacz_ak47', 'ak47', [2.5, 4], [30, 30], [1], False),
    ('scope_standard_8x', 'tacz_awm', 'ai_awp', [4.5, 10], [40, 25], [2, 2], False),
    ('scope_mk5hd',    'tacz_awm', 'ai_awp', [5, 25, 1.25], [27, 10, 60], [2, 2, 1], True),
    ('scope_xl50',     'tacz_awm', 'ai_awp', [6, 10], [20, 20], [1], False),
]

with sync_playwright() as p:
    b = p.chromium.launch(headless=True, executable_path='/usr/local/bin/chromium', args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(URL, wait_until='domcontentloaded', timeout=120000)
    pg.wait_for_function("()=>window.game&&game.ui&&window.__TACZ_DATA_READY", timeout=120000)
    pg.wait_for_timeout(700)
    pg.evaluate("()=>{game.settings.touch=false;game.settings.shaders=0;game.settings.autoQuality=false;game.noLockPause=true;game.settings.taczScopePip=true;game.rawMouse=game.rawMouse||[false,false,false];game.createWorld('v42zoomtest','20261220','creative',true);}")
    pg.wait_for_function("()=>game.state==='play'", timeout=60000); pg.wait_for_timeout(1400)

    # 1) 数据层：原版 10 把多档倍镜；全部枪械/适配器变体的 vars 档位完整；非多档倍镜不得带 vars
    dat = pg.evaluate("""(scopes)=>{var A=__TACZ_SCOPE_AIM||{},M=__TACZ_ATT3D_META||{},out={};
      for(const sc of scopes){var aid=sc[0],meta=M[aid]||{};var keys=Object.keys(A).filter(k=>k.split('|')[1]===aid);var bad=[];
        for(const k of keys){var e=A[k],vs=e.vars;
          var ok=Array.isArray(vs)&&vs.length===sc[3].length&&Math.abs(e.zoom-sc[3][0])<1e-6&&Math.abs((e.fov==null?sc[4][0]:e.fov)-sc[4][0])<1e-6;
          for(var i=0;ok&&i<vs.length;i++){var v=vs[i];ok=!!v&&Array.isArray(v.m)&&v.m.length===12&&v.m.every(x=>typeof x==='number'&&isFinite(x))&&Math.abs(v.zoom-sc[3][i])<1e-6&&Math.abs(v.fov-sc[4][i])<1e-6;}
          if(!ok)bad.push(k);}
        out[aid]={metaZoom:meta.zoom,metaViews:meta.views,viewsFov:meta.views_fov,viewInvs:(meta.view_invs||[]).length,keys:keys.length,bad:bad.slice(0,3)};}
      return out;}""", [[s[0], s[1], s[2], s[3], s[4], s[5], s[6]] for s in SCOPES])
    for aid, gid, gkey, z, fov, views, need_vi in SCOPES:
        d = dat.get(aid, {})
        mf = d.get('viewsFov') or []
        fovok = mf == fov or (len(mf) == 1 and all(x == fov[0] for x in fov))
        check(f'data_{aid}_meta', d.get('metaZoom') == z and d.get('metaViews') == views and fovok and (not need_vi or d.get('viewInvs', 0) >= 2), d)
        check(f'data_{aid}_vars_all_variants', d.get('keys', 0) >= 18 and not d.get('bad'), d)
    multi = pg.evaluate("""()=>{var M=__TACZ_ATT3D_META||{},A=__TACZ_SCOPE_AIM||{};var ms=Object.keys(M).filter(k=>k.indexOf('scope_')===0&&Array.isArray(M[k].zoom)&&M[k].zoom.length>1);
      var badVars=[];for(const s of ms){var ks=Object.keys(A).filter(k=>k.split('|')[1]===s);for(const k of ks){if(A[k].vars&&A[k].vars.length<2)badVars.push(k);}}
      var nonMulti=Object.keys(A).filter(k=>{var s=k.split('|')[1];return s&&ms.indexOf(s)<0&&A[k].vars&&A[k].vars.length>1;});
      return {multi:ms,badVars:badVars.slice(0,3),nonMulti:nonMulti.slice(0,3)};}""")
    check('exactly_10_multizoom_scopes', sorted(multi['multi']) == sorted([s[0] for s in SCOPES]), multi['multi'])
    check('no_partial_vars_and_no_nonmulti_vars', not multi['badVars'] and not multi['nonMulti'], multi)

    # 2) 运行时：10 把多档倍镜逐档切换、actionBar、灵敏度、viewM 与 PiP
    for aid, gid, gkey, zlist, flist, views, need_vi in SCOPES:
        set_gun(pg, gid, aid)
        okads = ads(pg, True)
        n = len(zlist)
        z0 = pg.evaluate("""({gkey,aid})=>({zi:__TACZ_SCOPE_ZOOM_INFO(),sens:__TACZ_SENS_DEBUG(),pip:__TACZ_PIP_INFO(),vars:(self.__TACZ_SCOPE_AIM[gkey+'|'+aid]||{}).vars||[]})""", {'gkey': gkey, 'aid': aid})
        z0i = z0.get('zi') or {}
        check(f'{aid}_ads_ready', okads and z0i.get('gun') == gid and z0i.get('aimed') and z0i.get('vars') == n and z0i.get('list') == zlist, z0i)
        check(f'{aid}_z0_zoom_fov', z0i.get('index') == 0 and abs((z0i.get('zoom') or 0) - zlist[0]) < 1e-6 and z0i.get('fov') == flist[0] and z0i.get('adsZoomNow') is not None and abs(z0i['adsZoomNow'] - zlist[0]) < 0.12, z0i)
        vars_ = z0.get('vars') or []
        m0 = vars_[0]['m'] if len(vars_) == n else []
        vm0 = z0i.get('viewM') or []
        check(f'{aid}_z0_viewM_matches', len(vm0) == 12 and len(m0) == 12 and max(abs(vm0[i] - m0[i]) for i in range(12)) < 0.03, {'vm0': vm0[:4], 'm0': m0[:4]})
        p0 = z0.get('pip') or {}; s0 = z0.get('sens') or {}; sc0 = s0.get('scale')
        check(f'{aid}_z0_pip_active', bool(p0.get('active') and p0.get('got') and p0.get('drawnSeq', 0) > 0 and p0.get('mask') and not p0['mask'].get('empty')), {k: p0.get(k) for k in ('active', 'got', 'drawnSeq', 'glSize', 'lensAid')})
        check(f'{aid}_z0_sens_info', (s0.get('info') or {}).get('zoom') is not None and abs(s0['info']['zoom'] - zlist[0]) < 1e-6 and abs(s0.get('zoomNow', 0) - zlist[0]) < 0.12 and sc0 is not None, {'info': s0.get('info'), 'scale': sc0, 'zoomNow': s0.get('zoomNow')})
        for ti in range(1, n):
            okv = press_v_expect(pg, ti)
            wait_until(pg, "()=>{var z=__TACZ_SCOPE_ZOOM_INFO();return z&&Math.abs((z.adsZoomNow||0)-z.zoom)<0.03;}", 3.5)
            pg.wait_for_timeout(650)
            zt = pg.evaluate("""({gkey,aid})=>({zi:__TACZ_SCOPE_ZOOM_INFO(),sens:__TACZ_SENS_DEBUG(),pip:__TACZ_PIP_INFO(),bar:game.ui.actionBar&&game.ui.actionBar.text,vars:(self.__TACZ_SCOPE_AIM[gkey+'|'+aid]||{}).vars||[]})""", {'gkey': gkey, 'aid': aid})
            zti = zt.get('zi') or {}
            bar_exp = '倍镜倍率：%gx（%d/%d）' % (zlist[ti], ti + 1, n)
            check(f'{aid}_v_switch_to_z{ti}', okv and zti.get('index') == ti and abs((zti.get('zoom') or 0) - zlist[ti]) < 1e-6 and zti.get('fov') == flist[ti] and abs((zti.get('adsZoomNow') or 0) - zlist[ti]) < 0.16, zti)
            check(f'{aid}_z{ti}_actionbar', (zt.get('bar') or '') == bar_exp, {'bar': zt.get('bar'), 'exp': bar_exp})
            vst = zt.get('vars') or []
            mt = vst[ti]['m'] if len(vst) == n else []
            vmt = zti.get('viewM') or []
            check(f'{aid}_z{ti}_viewM_matches', len(vmt) == 12 and len(mt) == 12 and max(abs(vmt[i] - mt[i]) for i in range(12)) < 0.03, {'vmt': vmt[:4], 'mt': mt[:4]})
            if len(set(views)) > 1 and views[ti] != views[0]:
                check(f'{aid}_z{ti}_view_matrix_switches', len(m0) == 12 and len(mt) == 12 and max(abs(m0[i] - mt[i]) for i in range(12)) > 0.03, {'m0': m0[:4], 'mt': mt[:4]})
            pt = zt.get('pip') or {}; st_ = zt.get('sens') or {}; sct = st_.get('scale')
            check(f'{aid}_z{ti}_pip_still_active', bool(pt.get('active') and pt.get('got') and pt.get('drawnSeq', 0) >= p0.get('drawnSeq', 0)), {k: pt.get(k) for k in ('active', 'got', 'drawnSeq', 'glSize', 'lensAid')})
            check(f'{aid}_z{ti}_sens_info', (st_.get('info') or {}).get('zoom') is not None and abs(st_['info']['zoom'] - zlist[ti]) < 1e-6, {'info': st_.get('info'), 'scale': sct})
            okdir = True
            if zlist[ti] > zlist[0]: okdir = sct is not None and sc0 is not None and sct < sc0 - 0.012
            elif zlist[ti] < zlist[0]: okdir = sct is not None and sc0 is not None and sct > sc0 + 0.012
            check(f'{aid}_z{ti}_sens_scale_tracks_zoom', okdir, {'zoom': [zlist[0], zlist[ti]], 'scale': [sc0, sct]})
        okv2 = press_v_expect(pg, 0)
        wait_until(pg, "()=>{var z=__TACZ_SCOPE_ZOOM_INFO();return z&&Math.abs((z.adsZoomNow||0)-z.zoom)<0.03;}", 3.0)
        pg.wait_for_timeout(350)
        z2 = pg.evaluate("()=>({zi:__TACZ_SCOPE_ZOOM_INFO(),bar:game.ui.actionBar&&game.ui.actionBar.text})")
        check(f'{aid}_v_cycles_back_z0', okv2 and z2['zi']['index'] == 0 and z2['bar'] == ('倍镜倍率：%gx（1/%d）' % (zlist[0], n)), z2)
        okrel = ads(pg, False)
        pg.evaluate("()=>{game.ui.actionBar=null;}")
        before = pg.evaluate("()=>__TACZ_SCOPE_ZOOM_INFO().index")
        pg.keyboard.press('v'); pg.wait_for_timeout(300)
        nf = pg.evaluate("()=>({idx:__TACZ_SCOPE_ZOOM_INFO().index,bar:game.ui.actionBar&&game.ui.actionBar.text,insp:__TACZ_STATE.inspectT||0})")
        check(f'{aid}_v_ignored_when_not_aiming', okrel and nf['idx'] == before and nf['insp'] == 0 and not str(nf.get('bar') or '').startswith('倍镜倍率'), nf)

    # 3) 单档倍镜 / 红点按 V：提示不支持且不改变档位
    for sc, nm in [('scope_acog_ta31', 'single_scope'), ('sight_t2', 'reddot')]:
        set_gun(pg, 'tacz_ak47', sc); ads(pg, True)
        pg.evaluate("()=>{game.ui.actionBar=null;}")
        r = pg.evaluate("()=>{var ret=__TACZ_ZOOM();return {ret:ret,zi:__TACZ_SCOPE_ZOOM_INFO(),bar:game.ui.actionBar&&game.ui.actionBar.text};}")
        check(f'{nm}_cannot_switch_and_message', r['ret'] is False and r['zi']['index'] == 0 and len(r['zi']['list']) == 1 and '该瞄具不支持切换倍率' in (r['bar'] or ''), r)
        ads(pg, False)

    # 4) 默认键位：V=调倍、I=检视（H 为 TinyMC 原生游戏说明、V 为 AI 伙伴保留键，故默认避开）；V 不再触发检视
    set_gun(pg, 'tacz_ak47', 'scope_hamr')
    pg.wait_for_timeout(1000)
    pg.evaluate("()=>{__TACZ_STATE.inspectT=0;__TACZ_STATE.inspectDur=0;__TACZ_STATE.aimT=0;__TACZ_STATE.aiming=false;__TACZ_STATE.aimToggle=false;if(game.ui.screen)game.ui.close();}")
    pg.keyboard.press('i'); pg.wait_for_timeout(300)
    ins = pg.evaluate("()=>({inspectT:__TACZ_STATE.inspectT||0,inspectDur:__TACZ_STATE.inspectDur||0,drawT:__TACZ_STATE.drawT||0,aiming:!!__TACZ_STATE.aiming,screen:game.ui.screen?game.ui.screen.constructor.name:''})")
    check('default_I_starts_inspect', ins['inspectT'] > 0 and ins['inspectDur'] > 0 and not ins['screen'], ins)
    pg.wait_for_timeout(300)

    # 5) 边界：非法 zoomNums 值、缺失/错误容器、界面打开时拦截、保存到手持栈
    set_gun(pg, 'tacz_ak47', 'scope_hamr'); ads(pg, True)
    idxs = pg.evaluate("""()=>{var vals=[-3,999,1.9,0,'bad',NaN,Infinity,-Infinity,null,undefined,{},[],true];var out=[];
      for(var i=0;i<vals.length;i++){__TACZ_STATE.zoomNums['tacz_ak47']={scope_hamr:vals[i]};out.push(__TACZ_SCOPE_ZOOM_INFO().index);}
      return out;}""")
    exp = [0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]
    check('invalid_zoom_values_sanitized', idxs == exp, {'got': idxs, 'exp': exp})
    pg.evaluate("()=>{__TACZ_STATE.zoomNums['tacz_ak47']={scope_hamr:1};}")
    pg.keyboard.press('v'); pg.wait_for_timeout(300)
    saved = pg.evaluate("()=>({idx:__TACZ_SCOPE_ZOOM_INFO().index,stack:game.player.inv.slots[0]._tacz&&game.player.inv.slots[0]._tacz.zoomNums})")
    check('zoom_saved_to_held_stack', saved['idx'] == 0 and isinstance(saved.get('stack'), dict) and saved['stack'].get('scope_hamr') == 0, saved)
    nul = pg.evaluate("""()=>{var out={};__TACZ_STATE.zoomNums=null;out.r1=__TACZ_ZOOM();out.i1=__TACZ_SCOPE_ZOOM_INFO().index;out.obj1=!!(__TACZ_STATE.zoomNums&&typeof __TACZ_STATE.zoomNums==='object'&&!Array.isArray(__TACZ_STATE.zoomNums));
      __TACZ_STATE.zoomNums='junk';out.r2=__TACZ_ZOOM();out.i2=__TACZ_SCOPE_ZOOM_INFO().index;
      __TACZ_STATE.zoomNums={tacz_ak47:[]};out.r3=__TACZ_ZOOM();out.i3=__TACZ_SCOPE_ZOOM_INFO().index;
      game.player.inv.slots[0]._tacz={gun:'tacz_ak47',zoomNums:'bad'};out.r4=__TACZ_ZOOM();out.stack=game.player.inv.slots[0]._tacz&&game.player.inv.slots[0]._tacz.zoomNums;
      return out;}""")
    check('invalid_zoom_containers_recover', nul.get('r1') is True and nul.get('i1') == 1 and nul.get('obj1') is True and nul.get('r2') is True and nul.get('i2') == 1 and nul.get('r3') is True and nul.get('i3') == 1 and nul.get('r4') is True and isinstance(nul.get('stack'), dict) and nul['stack'].get('scope_hamr') == 0, {k: nul.get(k) for k in ('r1', 'i1', 'obj1', 'r2', 'i2', 'r3', 'i3', 'r4', 'stack')})
    scr = pg.evaluate("""()=>{var before=__TACZ_SCOPE_ZOOM_INFO().index;var s=__TACZ_OPEN_GUNSMITH();var ret=__TACZ_ZOOM();var after=__TACZ_SCOPE_ZOOM_INFO().index;try{game.ui.close();}catch(e){}return {has:!!s,ret:ret,before:before,after:after};}""")
    check('zoom_ignored_when_screen_open', scr.get('has') and scr.get('ret') is False and scr.get('before') == scr.get('after'), scr)
    ads(pg, False)

    # 6) 多枪独立持久化：AK47 与 M4A1 各装 HAMR，切槽位后各自档位保留且互不串
    set_gun(pg, 'tacz_ak47', 'scope_hamr'); pg.wait_for_timeout(700)
    ads(pg, True); okv = press_v_expect(pg, 1); ads(pg, False)
    pg.wait_for_timeout(300)
    ak_save = pg.evaluate("()=>{var stk=game.player.inv.slots[0];return {idx:__TACZ_SCOPE_ZOOM_INFO().index,zn:stk&&stk._tacz&&stk._tacz.zoomNums};}")
    check('ak47_zoom_persisted_before_slot_switch', okv and ak_save['idx'] == 1 and isinstance(ak_save.get('zn'), dict) and ak_save['zn'].get('scope_hamr') == 1, ak_save)
    pg.evaluate("""()=>{var inv=game.player.inv;inv.slots[1]=makeStack('tacz_m4a1');inv.sel=1;__TACZ_STATE.drawT=0;__TACZ_STATE.switchT=0;__TACZ_STATE.aimT=0;game.rawMouse[2]=false;}""")
    sw1 = wait_until(pg, "()=>{var z=__TACZ_SCOPE_ZOOM_INFO();return z&&z.gun==='tacz_m4a1';}", 2.5)
    pg.wait_for_timeout(700)
    m4set = pg.evaluate("()=>{var ok=__TACZ_SET_ATT('tacz_m4a1','scope','scope_hamr');return {ok:ok,zi:__TACZ_SCOPE_ZOOM_INFO(),zn:game.player.inv.slots[1]._tacz&&game.player.inv.slots[1]._tacz.zoomNums};}")
    check('m4a1_fresh_zoom_defaults_zero', sw1 and m4set.get('ok') is True and m4set['zi'].get('index') == 0 and m4set['zi'].get('list') == [3.25, 1.25] and m4set['zi'].get('vars') == 2, m4set)
    pg.evaluate("()=>{var inv=game.player.inv;inv.sel=0;__TACZ_STATE.drawT=0;__TACZ_STATE.switchT=0;__TACZ_STATE.aimT=0;}")
    sw2 = wait_until(pg, "()=>{var z=__TACZ_SCOPE_ZOOM_INFO();return z&&z.gun==='tacz_ak47';}", 2.5); pg.wait_for_timeout(500)
    ak_back = pg.evaluate("()=>__TACZ_SCOPE_ZOOM_INFO()")
    pg.evaluate("()=>{game.player.inv.sel=1;__TACZ_STATE.drawT=0;__TACZ_STATE.switchT=0;__TACZ_STATE.aimT=0;}")
    sw3 = wait_until(pg, "()=>{var z=__TACZ_SCOPE_ZOOM_INFO();return z&&z.gun==='tacz_m4a1';}", 2.5); pg.wait_for_timeout(500)
    m4_back = pg.evaluate("()=>__TACZ_SCOPE_ZOOM_INFO()")
    check('zoom_state_independent_per_gun', sw2 and sw3 and ak_back.get('index') == 1 and ak_back.get('zoom') == 1.25 and m4_back.get('index') == 0 and m4_back.get('zoom') == 3.25, {'ak': ak_back, 'm4': m4_back})

    # 7) 触控按钮（新页面 844x390 原生触屏模式启动，贴近真实手机端）：调倍按钮存在、点击切档、隐藏后禁用、单键透明度
    pg2 = b.new_page(viewport={'width': 844, 'height': 390})
    errs2 = []; pg2.on('pageerror', lambda e: errs2.append(str(e)))
    pg2.goto(URL, wait_until='domcontentloaded', timeout=120000)
    pg2.wait_for_function("()=>window.game&&game.ui&&window.__TACZ_DATA_READY", timeout=120000); pg2.wait_for_timeout(600)
    pg2.evaluate("""()=>{game.settings.touch=true;game.settings.shaders=0;game.settings.autoQuality=false;game.noLockPause=true;game.rawMouse=game.rawMouse||[false,false,0];game.createWorld('v42zoomtouch','20261220','creative',true);}""")
    pg2.wait_for_function("()=>game.state==='play'", timeout=60000); pg2.wait_for_timeout(1200)
    pg2.evaluate("""()=>{var w=game.world,pl=game.player,ID=k=>BID[k];for(var x=-6;x<=6;x++)for(var z=-12;z<=4;z++){w.setBlock(x,3,z,ID('smooth_stone'),0,1);for(var y=4;y<=7;y++)w.setBlock(x,y,z,0,0,1);}pl.pos=[0.5,4,0.5];pl.vel=[0,0,0];pl.yaw=0;pl.pitch=0;pl.onGround=true;game.worldTime=6000;
      var inv=game.player.inv;for(var j=0;j<inv.slots.length;j++)inv.slots[j]=null;inv.slots[0]=makeStack('tacz_ak47');inv.sel=0;__TACZ_SET_ATT('tacz_ak47','scope','scope_hamr');var s=__TACZ_STATE;s.zoomNums={};s.aimT=0;s.aiming=false;s.aimToggle=false;s.drawT=0;s.switchT=0;s.cd=0;s.viewM=null;s.viewSig='';game.ui.chat.length=0;game.ui.toasts=[];game.ui.actionBar=null;}""")
    pg2.wait_for_timeout(1100)
    tr = pg2.evaluate("()=>{var r=__TACZ_BTN_LAYOUT.rects(844,390);return {ids:__TACZ_BTN_LAYOUT.buttonIds,label:__TACZ_BTN_LAYOUT.labelOf('zoom'),shape:__TACZ_BTN_LAYOUT.shapeOf('zoom'),zoom:r['zoom'],aim:r['aim']};}")
    check('touch_zoom_button_present', isinstance(tr.get('ids'), list) and 'zoom' in tr['ids'] and tr.get('label') == '调倍' and tr.get('shape') == 'circle' and tr['zoom']['w'] > 20 and 0 <= tr['zoom']['x'] < 844 and 0 <= tr['zoom']['y'] < 390, tr)
    pg2.mouse.click(tr['aim']['cx'], tr['aim']['cy'])
    okaim = wait_until(pg2, "()=>{var z=__TACZ_SCOPE_ZOOM_INFO();return z&&z.aimed&&__TACZ_STATE.aimT>0.85;}", 4.0); pg2.wait_for_timeout(600)
    before = pg2.evaluate("()=>__TACZ_SCOPE_ZOOM_INFO().index")
    pg2.mouse.click(tr['zoom']['cx'], tr['zoom']['cy']); pg2.wait_for_timeout(800)
    after = pg2.evaluate("()=>({idx:__TACZ_SCOPE_ZOOM_INFO().index,bar:game.ui.actionBar&&game.ui.actionBar.text,zoom:__TACZ_SCOPE_ZOOM_INFO().zoom,aimed:__TACZ_SCOPE_ZOOM_INFO().aimed})")
    check('touch_zoom_click_switches', okaim and before == 0 and after['idx'] == 1 and after['zoom'] == 1.25 and after['aimed'] and '倍镜倍率：1.25x（2/2）' in (after.get('bar') or ''), {'aim': okaim, 'before': before, 'after': after})
    op = pg2.evaluate("()=>{__TACZ_BTN_LAYOUT.setOpacity('zoom',0.37);var v=__TACZ_BTN_LAYOUT.opacityOf('zoom');__TACZ_BTN_LAYOUT.setHidden('zoom',true);var h=__TACZ_BTN_LAYOUT.hiddenOf('zoom');return {op:v,hidden:h};}")
    pg2.mouse.click(tr['zoom']['cx'], tr['zoom']['cy']); pg2.wait_for_timeout(600)
    hd = pg2.evaluate("()=>({idx:__TACZ_SCOPE_ZOOM_INFO().index,bar:game.ui.actionBar&&game.ui.actionBar.text})")
    # 设为 0 透明度也能保存并读取（单键独立）
    op0 = pg2.evaluate("()=>{__TACZ_BTN_LAYOUT.setOpacity('zoom',0);return __TACZ_BTN_LAYOUT.opacityOf('zoom');}")
    pg2.evaluate("()=>{__TACZ_BTN_LAYOUT.setHidden('zoom',false);__TACZ_BTN_LAYOUT.setOpacity('zoom',1);}")
    check('touch_zoom_opacity_and_hidden_disabled', abs(op.get('op', 0) - 0.37) < 1e-6 and op.get('hidden') is True and hd['idx'] == 1 and op0 == 0, {'op': op, 'after_hidden_click': hd, 'op0': op0})
    check('touch_no_js_errors', not errs2, errs2[:4])

    # 8) 关闭镜内放大设置不影响调倍
    pg.evaluate("()=>{try{if(game.ui.screen)game.ui.close();}catch(e){}}")
    set_gun(pg, 'tacz_ak47', 'scope_xm157'); ads(pg, True)
    pg.evaluate("()=>{game.settings.taczScopePip=false;}"); pg.wait_for_timeout(700)
    off = pg.evaluate("()=>({idx:__TACZ_SCOPE_ZOOM_INFO().index,zoom:__TACZ_SCOPE_ZOOM_INFO().zoom,pip:__TACZ_PIP_INFO().active})")
    r = pg.evaluate("()=>__TACZ_ZOOM()"); pg.wait_for_timeout(800)
    on2 = pg.evaluate("()=>({idx:__TACZ_SCOPE_ZOOM_INFO().index,zoom:__TACZ_SCOPE_ZOOM_INFO().zoom,pip:__TACZ_PIP_INFO().active,ads:__TACZ_SCOPE_ZOOM_INFO().adsZoomNow})")
    pg.evaluate("()=>{game.settings.taczScopePip=true;}")
    check('zoom_works_with_pip_off', off['idx'] == 0 and off['zoom'] == 4.25 and off['pip'] is False and r is True and on2['idx'] == 1 and on2['zoom'] == 8.25, {'off': off, 'r': r, 'on2': on2})

    check('no_js_errors', not errs, errs[:4])
    b.close()
print('SUMMARY', 'PASS' if FAIL == 0 else ('FAIL %d' % FAIL))
sys.exit(1 if FAIL else 0)
