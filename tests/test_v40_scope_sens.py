#!/usr/bin/env python3
"""v40 分倍镜灵敏度 + 设置二级页 + 工作台 quads 回归/边界测试。
覆盖：纯公式边界、滑块插值、非法/越界输入、旧配置兼容、设置页二级分类与滑块注册、
实际持枪开镜的灵敏度乘数（机瞄/红点全息/倍镜/红点与倍镜互不影响）、持久化。
用法: python3 tests/test_v40_scope_sens.py [url] [outdir]
"""
import json, math, os, sys, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8922/index.html'
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, 'v40_out')
os.makedirs(OUT, exist_ok=True)
res = []
def check(name, cond, detail=''):
    res.append((name, bool(cond)))
    print(('PASS ' if cond else 'FAIL ') + name + ' | ' + str(detail)[:300], flush=True)

def new_page(b, errs):
    page = b.new_page(viewport={'width': 1280, 'height': 720})
    page.on('pageerror', lambda e: errs.append('PAGEERR ' + str(e)))
    page.on('console', lambda m: errs.append('CONSOLE ' + m.text[:240]) if m.type == 'error' and ('Failed to load resource' not in m.text and '区块线程出错' not in m.text) else None)
    page.goto(URL, wait_until='domcontentloaded', timeout=120000)
    page.wait_for_function("()=>window.game&&game.ui&&window.__TACZ_DATA_READY", timeout=120000)
    page.wait_for_timeout(500)
    return page

with sync_playwright() as p:
    b = p.chromium.launch(headless=True, executable_path='/usr/local/bin/chromium',
                          args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    errs = []
    page = new_page(b, errs)

    # ---------- A. 纯公式 & 设置清洗边界 ----------
    pure = page.evaluate("""()=>{
      var O={}; try{localStorage.removeItem('tiny_'+'')}catch(e){}
      // 缺少旧配置 / 非法配置：默认全部 100%
      game.settings.taczScopeSens=undefined; O.missing=__TACZ_SCOPE_SENS();
      game.settings.taczScopeSens='bad'; O.badStr=__TACZ_SCOPE_SENS();
      game.settings.taczScopeSens=[1,2,3]; O.badArr=__TACZ_SCOPE_SENS();
      game.settings.taczScopeSens={z8:'abc',z4:null,z2:true,z6:''};
      O.mixed=__TACZ_SCOPE_SENS();
      O.setClampLo=__TACZ_SCOPE_SENS('z8',-5);
      O.setClampHi=__TACZ_SCOPE_SENS('z8',9999);
      O.setNaN=__TACZ_SCOPE_SENS('z8',NaN);
      O.setBool=__TACZ_SCOPE_SENS('z8',true);
      O.setBadKey=__TACZ_SCOPE_SENS('nope',50);
      O.badKeyGet=__TACZ_SCOPE_SENS('nope');
      __TACZ_SCOPE_SENS('z8',100);
      // 纯公式基准（与 Python 精确值比对）
      O.s1=__TACZ_SENS_CALC(1,0,70,1);
      O.s125=__TACZ_SENS_CALC(1.25,1,70,1);
      O.s2=__TACZ_SENS_CALC(2,1,70,1);
      O.s4=__TACZ_SENS_CALC(4,1,70,1);
      O.s8=__TACZ_SENS_CALC(8,1,70,1);
      O.s10=__TACZ_SENS_CALC(10,1,70,1);
      O.half=__TACZ_SENS_CALC(4,0.5,70,2);
      O.zeroMul=__TACZ_SENS_CALC(4,1,70,0);
      O.doubleMul=__TACZ_SENS_CALC(4,1,70,2);
      O.fovLow=__TACZ_SENS_CALC(8,1,50,1); O.fovHigh=__TACZ_SENS_CALC(8,1,90,1);
      // 坏输入/极值：必须有限且非负
      O.bads=[__TACZ_SENS_CALC(NaN,1,70,1),__TACZ_SENS_CALC(-3,1,70,1),__TACZ_SENS_CALC(Infinity,1,70,1),
              __TACZ_SENS_CALC(4,NaN,70,1),__TACZ_SENS_CALC(4,9,0,1),__TACZ_SENS_CALC(4,1,9999,1),
              __TACZ_SENS_CALC(1e9,1,70,1),__TACZ_SENS_CALC(4,1,70,NaN),__TACZ_SENS_CALC(4,1,70,1e9)];
      return O;
    }""")
    eq = lambda a, b, t=1e-4: abs(a - b) <= t
    check('pure_default_and_bad_config', all(v == 100 for v in [pure['missing'][k] for k in pure['missing']]) and all(v == 100 for v in pure['badStr'].values()) and all(v == 100 for v in pure['badArr'].values()) and all(pure['mixed'][k] == 100 for k in pure['mixed']), {'missing': pure['missing'], 'mixed': pure['mixed']})
    check('settings_clamp_and_invalid', pure['setClampLo'] == 0 and pure['setClampHi'] == 200 and pure['setNaN'] == 100 and pure['setBool'] == 100 and pure['badKeyGet'] == 100 and pure['setBadKey'] == 100, {k: pure[k] for k in ('setClampLo','setClampHi','setNaN','setBool','badKeyGet','setBadKey')})
    check('formula_matches_original_tacz', eq(pure['s1'], 1.0) and eq(pure['s125'], 0.853938, 2e-4) and eq(pure['s2'], 0.581176, 2e-4) and eq(pure['s4'], 0.305062, 2e-4) and eq(pure['s8'], 0.154553, 2e-4) and eq(pure['s10'], 0.123841, 2e-4), {k: round(pure[k], 6) for k in ('s1','s125','s2','s4','s8','s10')})
    check('formula_monotonic_and_multiplier', pure['s125'] > pure['s2'] > pure['s4'] > pure['s8'] > pure['s10'] > 0 and eq(pure['zeroMul'], 0) and eq(pure['doubleMul'], pure['s4'] * 2, 2e-4) and eq(pure['half'], pure['s4'] * 1.5, 2e-4) and pure['fovLow'] < pure['fovHigh'], {'half': pure['half'], 'fovLow': pure['fovLow'], 'fovHigh': pure['fovHigh']})
    check('formula_bad_inputs_finite', all(isinstance(x, (int, float)) and math.isfinite(x) and 0 <= x <= 4 for x in pure['bads']), pure['bads'])

    # ---------- B. 插值与互不影响 ----------
    interp = page.evaluate("""()=>{
      ['iron','reddot','z2','z3','z4','z6','z8','z10'].forEach(k=>__TACZ_SCOPE_SENS(k,100));
      __TACZ_SCOPE_SENS('z4',100); __TACZ_SCOPE_SENS('z6',200);
      __TACZ_SCOPE_SENS('z8',50); __TACZ_SCOPE_SENS('z10',150);
      var O={}; O.at4=__TACZ_SCOPE_SENS(4); O.at5=__TACZ_SCOPE_SENS(5); O.at425=__TACZ_SCOPE_SENS(4.25); O.at6=__TACZ_SCOPE_SENS(6);
      O.at8=__TACZ_SCOPE_SENS(8); O.at825=__TACZ_SCOPE_SENS(8.25); O.at10=__TACZ_SCOPE_SENS(10); O.at99=__TACZ_SCOPE_SENS(99); O.atBad=__TACZ_SCOPE_SENS('xxx');
      // 互不影响：只改红点，不应改 z8；只改机瞄，不应改红点
      __TACZ_SCOPE_SENS('reddot',40); O.red=__TACZ_SCOPE_SENS('reddot'); O.afterRedZ8=__TACZ_SCOPE_SENS(8); O.afterRedIron=__TACZ_SCOPE_SENS('iron');
      __TACZ_SCOPE_SENS('iron',60); O.iron=__TACZ_SCOPE_SENS('iron'); O.afterIronRed=__TACZ_SCOPE_SENS('reddot');
      return O;
    }""")
    check('slider_zoom_interpolation', eq(interp['at4'], 1) and eq(interp['at5'], 1.5) and eq(interp['at425'], 1.125) and eq(interp['at6'], 2) and eq(interp['at8'], 0.5) and eq(interp['at825'], 0.625) and eq(interp['at10'], 1.5) and eq(interp['at99'], 1.5) and interp['atBad'] == 100, interp)
    check('sliders_independent', interp['red'] == 40 and eq(interp['afterRedZ8'], 0.5) and interp['afterRedIron'] == 100 and interp['iron'] == 60 and interp['afterIronRed'] == 40, interp)

    # ---------- C. 模组设置二级页面 UI ----------
    page.evaluate("()=>{['iron','reddot','z2','z3','z4','z6','z8','z10'].forEach(k=>__TACZ_SCOPE_SENS(k,100)); game.saveSettings(); game.ui.open(new ModSettingsScreen(game, game.ui.screen));}")
    page.wait_for_timeout(300)
    ui = page.evaluate("""()=>{
      var s=game.ui.screen; var row=s.rows.find(x=>x.e&&x.e.id==='tacz');
      s.clickRow(row,s.area.x+30,row.y+10);
      var main=game.ui.screen; var subRow=main.rows.find(x=>x.type==='subpage');
      main.clickRow(subRow,main.area.x+30,10);
      var sub=game.ui.screen;
      var sliders=sub.rows.filter(x=>x.type==='slider');
      var O={mainTitle:main.title,subCls:sub.constructor.name,subTitle:sub.title,depth:sub.depth,sliders:sliders.map(x=>x.label),btn:sub.rows.filter(x=>x.type==='button').map(x=>x.label)};
      sliders[6].sl.onChange(37); O.afterSlider=__TACZ_SCOPE_SENS('z8'); O.labelAfter=sliders[6].sl.label();
      sliders[6].sl.onChange(9999); O.afterClamp=__TACZ_SCOPE_SENS('z8');
      sub.rows.find(x=>x.type==='button').btn.onClick({game:game,screen:sub}); O.afterReset=__TACZ_SCOPE_SENS();
      sub.back(); O.backCls=game.ui.screen.constructor.name; O.backTitle=game.ui.screen.title;
      return O;
    }""")
    okui = (ui['subCls'] == 'ModSettingsPageScreen' and ui['subTitle'] == '设置倍镜灵敏度' and ui['depth'] == 1 and len(ui['sliders']) == 8 and any('红点' in x and '全息' in x for x in ui['sliders']) and any('2 倍镜' in x for x in ui['sliders']) and any('8 倍镜' in x for x in ui['sliders']) and ui['afterSlider'] == 37 and '37%' in ui['labelAfter'] and ui['afterClamp'] == 200 and all(v == 100 for v in ui['afterReset'].values()) and ui['backCls'] == 'ModSettingsPageScreen' and ui['backTitle'] == 'TACZ 枪械（试验）')
    check('settings_subpage_ui_and_sliders', okui, ui)
    page.evaluate("()=>{try{if(game.ui.screen)game.ui.close();}catch(e){}}")

    # ---------- D. 实际游戏开镜：机瞄 / 红点 / 倍镜 ----------
    page.evaluate("""()=>{
      game.settings.touch=false; game.settings.shaders=0; game.settings.autoQuality=false;
      game.createWorld('v40sens','20261220','creative',true); game.noLockPause=true; game.ui.chat=[];
    }""")
    page.wait_for_function("()=>game.state==='play'", timeout=120000)
    page.wait_for_timeout(700)
    page.evaluate("""()=>{
      var inv=game.player.inv; for(var i=0;i<inv.slots.length;i++)inv.slots[i]=null;
      inv.slots[0]=makeStack('tacz_ak12'); inv.sel=0; game.rawMouse=game.rawMouse||[false,false,false]; game.rawMouse[2]=false;
      __TACZ_SET_ATT('tacz_ak12','scope',null); __TACZ_DEBUG_REFIT('tacz_ak12');
      ['iron','reddot','z2','z3','z4','z6','z8','z10'].forEach(k=>__TACZ_SCOPE_SENS(k,100));
      game.settings.fov=70; game.player.yaw=0; game.player.pitch=-0.05;
    }""")
    page.wait_for_timeout(500)
    # 机瞄
    page.evaluate("()=>{game.rawMouse[2]=true;}")
    page.wait_for_timeout(1500)
    iron = page.evaluate("()=>__TACZ_SENS_DEBUG()")
    page.screenshot(path=os.path.join(OUT, 'sens_iron_ads.png'))
    page.evaluate("()=>{game.rawMouse[2]=false;}")
    page.wait_for_timeout(900)
    idle = page.evaluate("()=>__TACZ_SENS_DEBUG()")
    # 红点/全息
    okred = page.evaluate("()=>!!__TACZ_INSTALL_ATT('tacz_ak12','sight_t2')")
    page.wait_for_timeout(500)
    page.evaluate("()=>{game.rawMouse[2]=true;}")
    page.wait_for_timeout(1500)
    red = page.evaluate("()=>__TACZ_SENS_DEBUG()")
    page.screenshot(path=os.path.join(OUT, 'sens_reddot_ads.png'))
    page.evaluate("()=>{game.rawMouse[2]=false;}")
    page.wait_for_timeout(800)
    # 改变红点滑块会立即影响红点，不影响机瞄；改机瞄不影响红点
    page.evaluate("()=>{__TACZ_SCOPE_SENS('reddot',50); game.rawMouse[2]=true;}")
    page.wait_for_timeout(1500)
    red50 = page.evaluate("()=>__TACZ_SENS_DEBUG()")
    page.evaluate("()=>{game.rawMouse[2]=false;}")
    page.wait_for_timeout(800)
    # 8 倍镜：换 AWM + 8x 镜（AK12 不支持该瞄具，避免误测为机瞄）
    okscope = page.evaluate("()=>{var inv=game.player.inv; inv.slots[0]=makeStack('tacz_awm'); inv.sel=0; __TACZ_DEBUG_GUN(); game.rawMouse[2]=false; return !!__TACZ_INSTALL_ATT('tacz_awm','scope_mk4ert');}")
    page.wait_for_timeout(600)
    page.evaluate("()=>{game.rawMouse[2]=true;}")
    page.wait_for_timeout(1800)
    sc8 = page.evaluate("()=>__TACZ_SENS_DEBUG()")
    page.screenshot(path=os.path.join(OUT, 'sens_8x_ads.png'))
    # 只改 4x/6x 不影响 8x，只改 8x 影响 8x
    page.evaluate("()=>{game.rawMouse[2]=false; __TACZ_SCOPE_SENS('z4',30); __TACZ_SCOPE_SENS('z6',30); __TACZ_SCOPE_SENS('z8',50);}")
    page.wait_for_timeout(900)
    page.evaluate("()=>{game.rawMouse[2]=true;}")
    page.wait_for_timeout(1800)
    sc8_50 = page.evaluate("()=>__TACZ_SENS_DEBUG()")
    page.evaluate("()=>{game.rawMouse[2]=false; __TACZ_SCOPE_SENS('z8',100);}")
    page.wait_for_timeout(900)
    # 2.5x ACOG：2x/3x 插值
    okacog = page.evaluate("()=>{var inv=game.player.inv; inv.slots[0]=makeStack('tacz_ak12'); inv.sel=0; __TACZ_DEBUG_GUN(); var ok=!!__TACZ_INSTALL_ATT('tacz_ak12','scope_acog_ta31'); __TACZ_SCOPE_SENS('z2',100); __TACZ_SCOPE_SENS('z3',200); __TACZ_SCOPE_SENS('z4',100); __TACZ_SCOPE_SENS('z6',100); return ok;}")
    page.wait_for_timeout(500)
    page.evaluate("()=>{game.rawMouse[2]=true;}")
    page.wait_for_timeout(1800)
    acog = page.evaluate("()=>__TACZ_SENS_DEBUG()")
    page.evaluate("()=>{game.rawMouse[2]=false;}")
    page.wait_for_timeout(700)

    check('hook_registered_once', page.evaluate("()=>TinyMC._lookScaleHandlers.length") == 1, page.evaluate("()=>TinyMC._lookScaleHandlers.length"))
    check('ads_idle_scale_is_1', idle['aimT'] < 0.08 and eq(idle['scale'], 1, 0.02), idle)
    check('iron_scope_runtime', iron['info']['kind'] == 'iron' and iron['aimT'] > 0.95 and 0.7 < iron['scale'] < 0.98, iron)
    check('reddot_installed_kind', okred and red['info']['kind'] == 'reddot' and abs(red['info']['zoom'] - 1.5) < 0.01, red)
    check('reddot_slider_live', red50['info']['kind'] == 'reddot' and red['scale'] > 0.1 and eq(red50['scale'], red['scale'] * 0.5, 0.02), {'red': red['scale'], 'red50': red50['scale']})
    check('scope_8x_installed_and_slower', okscope and sc8['info']['kind'] == 'zoom' and abs(sc8['info']['zoom'] - 8) < 0.01 and sc8['aimT'] > 0.95 and sc8['scale'] < iron['scale'] * 0.35 and 0.05 < sc8['scale'] < 0.25, sc8)
    check('scope_8x_slider_live', abs(sc8_50['scale'] - sc8['scale'] * 0.5) < 0.02 and sc8_50['info']['mul'] == 0.5, {'base': sc8['scale'], 'half': sc8_50['scale']})
    check('scope_acog_interpolated_target', okacog and acog['info']['kind'] == 'zoom' and abs(acog['info']['zoom'] - 2.5) < 0.01 and abs(acog['info']['mul'] - 1.5) < 1e-6 and acog['scale'] > sc8['scale'], acog)

    # 保存并刷新持久化
    page.evaluate("()=>{__TACZ_SCOPE_SENS('iron',80);__TACZ_SCOPE_SENS('z8',65);__TACZ_SCOPE_SENS('reddot',45);game.saveSettings();}")
    page.reload(wait_until='domcontentloaded', timeout=120000)
    page.wait_for_function("()=>window.game&&game.ui&&window.__TACZ_DATA_READY", timeout=120000)
    page.wait_for_timeout(500)
    pers = page.evaluate("()=>({iron:__TACZ_SCOPE_SENS('iron'),z8:__TACZ_SCOPE_SENS('z8'),red:__TACZ_SCOPE_SENS('reddot'),z4:__TACZ_SCOPE_SENS('z4')})")
    check('settings_persist_across_reload', pers['iron'] == 80 and pers['z8'] == 65 and pers['red'] == 45 and pers['z4'] == 100, pers)
    page.evaluate("()=>{['iron','reddot','z2','z3','z4','z6','z8','z10'].forEach(k=>__TACZ_SCOPE_SENS(k,100)); game.saveSettings();}")
    check('no_js_errors', len(errs) == 0, errs[:6])
    b.close()

npass = sum(1 for _, ok in res if ok)
print('SUMMARY %d / %d' % (npass, len(res)))
sys.exit(0 if npass == len(res) else 1)
