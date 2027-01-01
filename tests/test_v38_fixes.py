#!/usr/bin/env python3
"""v38 修复边界测试：① 枪体世界光照（白天/夜晚/火把/光影开/预览/异常输入）；
② 镜内放大（PiP）限制在原倍镜显示框内（遮罩包围盒/圆内/空遮罩/着色器 uniform/回退）。
用法: python3 tests/test_v38_fixes.py [http://127.0.0.1:8922/index.html] [输出目录]
"""
import json, os, sys
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8922/index.html'
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, 'v38_out')
os.makedirs(OUT, exist_ok=True)

res = []
def check(name, cond, detail=''):
    res.append({'name': name, 'pass': bool(cond), 'detail': detail})
    print(('PASS ' if cond else 'FAIL ') + name + ' | ' + str(detail)[:300], flush=True)

with sync_playwright() as p:
    b = p.chromium.launch(headless=True, executable_path='/usr/local/bin/chromium',
                          args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    page = b.new_page(viewport={'width': 1280, 'height': 720})
    errs = []
    page.on('pageerror', lambda e: errs.append('PAGEERR ' + str(e)))
    page.on('console', lambda m: errs.append('CONSOLE ' + m.text[:220]) if m.type == 'error' and ('Failed to load resource' not in m.text and '区块线程出错' not in m.text) else None)
    page.goto(URL, wait_until='domcontentloaded', timeout=120000)
    page.wait_for_function("() => window.game && game.ui && game.ui.screen && window.__TACZ_DATA_READY", timeout=120000)
    page.wait_for_timeout(600)

    def clear():
        page.evaluate("()=>{try{if(game.ui.screen&&game.ui.screen.constructor.name==='PauseScreen')game.ui.close();}catch(e){};try{game.ui.chat=[];game.ui.toasts=[];game.ui.pinned=null;}catch(e){}}")

    page.evaluate("""()=>{try{game.ui.close()}catch(e){};game.settings.touch=false;game.settings.shaders=0;game.settings.autoQuality=false;game.createWorld('v38fix','20261219','creative',true);game.ui.chat=[];game.noLockPause=true;}""")
    page.wait_for_function("()=>game.state==='play'", timeout=120000)
    page.wait_for_timeout(500)
    page.evaluate("""()=>{
      var g=game,w=g.world,pl=g.player,ID=k=>BID[k];
      g.worldTime=6000;g.weather=0;g.rainTarget=0;g.weatherTimer=99999;
      for(var x=-8;x<=8;x++)for(var z=-8;z<=8;z++)w.setBlock(x,179,z,ID('smooth_stone'),0,1);
      pl.pos=[0,180,0];pl.vel=[0,0,0];pl.yaw=0;pl.pitch=-0.04;pl.onGround=true;
      g.rawMouse=g.rawMouse||[false,false,false];g.rawMouse[0]=false;g.rawMouse[2]=false;g.perspective=0;
    }""")
    page.wait_for_timeout(400)

    # ---------- A. PiP 镜框裁切 ----------
    page.evaluate("""()=>{try{if(game.ui.screen)game.ui.close();}catch(e){};var inv=game.player.inv;inv.slots[0]=makeStack('tacz_ak12');inv.sel=0;__TACZ_SET_ATT('tacz_ak12','scope','scope_acog_ta31');__TACZ_DEBUG_REFIT('tacz_ak12');game.rawMouse[2]=false;__TACZ_DEBUG_GUN();}""")
    for _ in range(100):
        page.wait_for_timeout(120); clear()
        i = page.evaluate("()=>{var i=__TACZ_ATT3D_INFO('scope_acog_ta31');return i?{g:i.geoLoaded,t:i.texLoaded,l:i.loading}:null;}")
        if i and i['g'] and i['t'] and not i['l']: break
    page.wait_for_timeout(400)
    page.evaluate("()=>{game.rawMouse[2]=true;}")
    for _ in range(40):
        page.wait_for_timeout(140); clear()
        st = page.evaluate("()=>{var s=window.__TACZ_STATE;return {aim:+(s.aimT||0),info:__TACZ_PIP_INFO()};}")
        if st['aim'] >= 0.97 and st['info']['latched'] and st['info']['draws'] > 0: break
    page.wait_for_timeout(400); clear()
    info = page.evaluate("()=>({pip:__TACZ_PIP_INFO(), l:window.__TACZ_STATE.scopeLensNorm||null})")
    lens = info.get('l') or {}
    info = info['pip']
    m = info.get('mask') or {}
    W, H = 1280, 720
    aspect = W / H
    okm = bool(info.get('active') and m and not m.get('empty') and m.get('pixels', 0) > 500)
    check('mask_exists', okm, {'active': info.get('active'), 'mask': m})
    oky = okm and (0 <= m['x'] < 1 and 0 <= m['y'] < 1 and m['w'] > 0 and m['h'] > 0 and m['x'] + m['w'] <= 1.0001 and m['y'] + m['h'] <= 1.0001 and m['wpx'] <= W and m['hpx'] <= H and m['wpx'] >= 8 and m['hpx'] >= 8)
    check('mask_rect_valid', oky, m)
    okr = okm and (m.get('maxR', 9) <= 1.001)
    check('mask_pixels_inside_circle', okr, {'maxR': m.get('maxR'), 'pixels': m.get('pixels')})
    okb = False
    if okm and lens:
        # 归一化时 x 按宽、y 按高；统一成像素/高度单位检查 bbox 不超出镜片圆包围盒
        cx = lens['x'] * aspect; cy = lens['y']; rr = lens['r']
        x0 = m['x'] * aspect; x1 = (m['x'] + m['w']) * aspect
        y0 = m['y']; y1 = m['y'] + m['h']
        tol = 2.5 / H
        okb = (x0 >= cx - rr - tol and x1 <= cx + rr + tol and y0 >= cy - rr - tol and y1 <= cy + rr + tol)
    check('mask_bbox_within_scope_lens', okb, {'lens': lens, 'mask': {k: m.get(k) for k in ('x', 'y', 'w', 'h', 'wpx', 'hpx')}})
    okclip = okm and (m['pixels'] < m['wpx'] * m['hpx'] * 0.92)
    check('mask_is_clipped_not_full_rect', okclip, {'pixels': m.get('pixels'), 'area': m.get('wpx', 0) * m.get('hpx', 0)})
    glinfo = page.evaluate("""()=>{var r=game.renderer,L=r.__lensGL;if(!L)return null;return {hasMaskTex:!!L.maskTex,uMaskTex:L.u?!!L.u.uMaskTex:false,uMaskRect:L.u?!!L.u.uMaskRect:false,uMaskOn:L.u?!!L.u.uMaskOn:false,srcOk:typeof L.prog==='object'};}""")
    check('lens_gl_mask_uniforms', bool(glinfo and glinfo['hasMaskTex'] and glinfo['uMaskTex'] and glinfo['uMaskRect'] and glinfo['uMaskOn']), glinfo)
    page.screenshot(path=os.path.join(OUT, 'pipa_mask.png'))
    page.wait_for_timeout(100)
    # 核心合成边界：空遮罩/坏遮罩/无遮罩 info 不崩
    edge = page.evaluate("""()=>{
      var r=game.renderer,out={};
      function t(n,fn){try{out[n]=fn();}catch(e){out[n+'_err']=String(e);}}
      var base={cropFrac:0.55}, info={dest:{x:0.5,y:0.5,r:0.23},lens:{tint:[1,1,1]}};
      t('emptyMask',function(){info.mask={empty:true};return game._lensComposite(r,base,info);});
      t('zeroMask',function(){info.mask={empty:false,wpx:0,hpx:0,w:0,h:0,x:0,y:0,data:null};return game._lensComposite(r,base,info);});
      t('nanMask',function(){info.mask={empty:false,wpx:4,hpx:4,w:NaN,h:NaN,x:NaN,y:NaN,data:new Uint8Array(64)};return game._lensComposite(r,base,info);});
      t('nullInfo',function(){return game._lensComposite(r,base,null);});
      return out;
    }""")
    check('lens_composite_mask_boundary', (not any('_err' in k for k in edge)) and edge.get('emptyMask') is False and edge.get('zeroMask') is False and edge.get('nanMask') is False and edge.get('nullInfo') is False, edge)

    # ---------- B. 枪体光照（无光影） ----------
    page.evaluate("()=>{game.rawMouse[2]=false;}")
    for _ in range(25):
        page.wait_for_timeout(120); clear()
        if page.evaluate("()=>{var s=window.__TACZ_STATE;return ((s.aimT||0)<=0.02);}"): break
    page.evaluate("()=>{try{__TACZ_SET_ATT('tacz_ak12','scope',null);__TACZ_DEBUG_REFIT('tacz_ak12');}catch(e){};game.rawMouse[2]=false;}")
    page.wait_for_timeout(700); clear()
    page.evaluate("()=>{game.worldTime=6000;}")
    page.wait_for_timeout(600); clear()
    ld = page.evaluate("()=>({l:__TACZ_LIGHT_DEBUG(),lt:game.player.lightAt(),faces:{top:__TACZ_FACE_TEST(0,1,0),bot:__TACZ_FACE_TEST(0,-1,0),left:__TACZ_FACE_TEST(1,0,0),front:__TACZ_FACE_TEST(0,0,1)},bad1:__TACZ_FACE_TEST(NaN,'x',undefined),bad2:__TACZ_FACE_TEST(0,0,0)})")
    check('vanilla_day_mode1', bool(ld['l'] and ld['l']['mode'] == 1 and ld['l']['si'] == 15 and ld['l']['lr'] > 0.85), ld['l'])
    ft, fb, fl = ld['faces']['top'], ld['faces']['bot'], ld['faces']['left']
    check('vanilla_face_directional_shading', (max(ft) > max(fb) + 20 and len(set(tuple(x) for x in (ft, fb, fl))) == 3 and all(0 <= c <= 256 for c in ft + fb + fl)), ld['faces'])
    check('face_test_bad_inputs_safe', (len(ld['bad1']) == 3 and len(ld['bad2']) == 3 and all(isinstance(v, (int, float)) and v >= 0 and v <= 256 for v in ld['bad1'] + ld['bad2'])), {'bad1': ld['bad1'], 'bad2': ld['bad2']})
    page.screenshot(path=os.path.join(OUT, 'light_vanilla_day.png'))
    page.wait_for_timeout(100)
    # 夜晚（无光影）：skyD 下降 / 面光仍有效
    page.evaluate("()=>{game.worldTime=18000;}")
    page.wait_for_timeout(800); clear()
    ln = page.evaluate("()=>({l:__TACZ_LIGHT_DEBUG(),top:__TACZ_FACE_TEST(0,1,0),fwd:__TACZ_FACE_TEST(0,0,1)})")
    check('vanilla_night_skyD_drops', bool(ln['l'] and ln['l']['mode'] == 1 and ln['l']['skyD'] < 0.5 and all(0 <= c <= 256 for c in ln['top'] + ln['fwd'])), ln)
    page.screenshot(path=os.path.join(OUT, 'light_vanilla_night.png'))
    # 夜晚 火把 -> 暖色
    page.evaluate("()=>{var w=game.world;w.setBlock(2,180,1,BID['torch'],0,1);}")
    page.wait_for_timeout(700); clear()
    lt = page.evaluate("()=>({l:__TACZ_LIGHT_DEBUG(),lt:game.player.lightAt(),top:__TACZ_FACE_TEST(0,1,0),left:__TACZ_FACE_TEST(1,0,0)})")
    check('vanilla_torch_blocklight_and_warm', bool(lt['l'] and lt['l']['bi'] >= 8 and (lt['l']['lr'] > lt['l']['lb'] or lt['top'][0] > lt['top'][2])), lt)
    page.screenshot(path=os.path.join(OUT, 'light_vanilla_torch.png'))
    # 改枪预览：保持物品栏正面光 mode 0，不受夜晚/火把影响
    page.evaluate("()=>{try{__TACZ_OPEN_GUNSMITH();}catch(e){}}")
    page.wait_for_timeout(900); clear()
    pv = page.evaluate("()=>({l:__TACZ_LIGHT_DEBUG(),top:__TACZ_FACE_TEST(0,1,0),side:__TACZ_FACE_TEST(1,0,0)})")
    check('preview_light_mode0', bool(pv['l'] and pv['l']['mode'] == 0 and all(0 <= c <= 256 for c in pv['top'] + pv['side'])), pv)
    page.screenshot(path=os.path.join(OUT, 'gunsmith_preview.png'))
    page.evaluate("()=>{try{game.ui.close();}catch(e){};}")
    page.wait_for_timeout(400); clear()
    page.evaluate("()=>{var w=game.world;w.setBlock(2,180,1,BID['air'],0,1);game.worldTime=6000;}")
    page.wait_for_timeout(400); clear()

    # ---------- C. 枪体光照（光影开启 = fxShade 同式） ----------
    page.evaluate("()=>{game.settings.shaders=3;}")
    okfx = False
    for _ in range(120):
        page.wait_for_timeout(200); clear()
        d = page.evaluate("()=>({fx:!!(game.renderer.fx&&game.renderer.fx.ok),l:__TACZ_LIGHT_DEBUG()})")
        if d['fx'] and d['l'] and d['l']['mode'] == 2: okfx = True; break
    check('shader_mode2_activated', okfx, d)
    sd = page.evaluate("()=>({l:__TACZ_LIGHT_DEBUG(),faces:{top:__TACZ_FACE_TEST(0,1,0),bot:__TACZ_FACE_TEST(0,-1,0),left:__TACZ_FACE_TEST(1,-1,0),right:__TACZ_FACE_TEST(-1,-1,0)},bad:__TACZ_FACE_TEST(Infinity,0,0)})")
    st, sb, sl, sr = sd['faces']['top'], sd['faces']['bot'], sd['faces']['left'], sd['faces']['right']
    okfd = (len(set(tuple(x) for x in (st, sb, sl, sr))) >= 3 and all(0 <= c <= 256 for c in st + sb + sl + sr + sd['bad']))
    check('shader_face_shading_differs', okfd, sd['faces'])
    page.screenshot(path=os.path.join(OUT, 'light_shader_day.png'))
    page.wait_for_timeout(100)
    # 夜晚
    page.evaluate("()=>{game.worldTime=18000;}")
    page.wait_for_timeout(900); clear()
    sn = page.evaluate("()=>({l:__TACZ_LIGHT_DEBUG(),top:__TACZ_FACE_TEST(0,1,0),side:__TACZ_FACE_TEST(1,0,0)})")
    diffday = sum(abs(sn['top'][i] - st[i]) for i in range(3)) + sum(abs(sn['side'][i] - sl[i]) for i in range(3))
    check('shader_night_lighting_changes', bool(sn['l'] and sn['l']['mode'] == 2 and sn['l']['skyD'] < 0.5 and diffday > 12), {'day_top': st, 'night_top': sn['top'], 'skyD': sn['l']['skyD'] if sn['l'] else None, 'diff': diffday})
    page.screenshot(path=os.path.join(OUT, 'light_shader_night.png'))
    # 火把
    page.evaluate("()=>{game.world.setBlock(2,180,1,BID['torch'],0,1);}")
    page.wait_for_timeout(800); clear()
    stt = page.evaluate("()=>({l:__TACZ_LIGHT_DEBUG(),lt:game.player.lightAt(),top:__TACZ_FACE_TEST(0,1,0),side:__TACZ_FACE_TEST(1,0,0),bot:__TACZ_FACE_TEST(0,-1,0)})")
    diffT = sum(abs(stt['top'][i] - sn['top'][i]) for i in range(3)) + sum(abs(stt['side'][i] - sn['side'][i]) for i in range(3))
    warm = (stt['top'][0] >= stt['top'][2] - 2) and (stt['side'][0] >= stt['side'][2] - 2)
    check('shader_torch_changes_and_warms', bool(stt['l'] and stt['l']['mode'] == 2 and stt['l']['bi'] >= 8 and diffT > 10 and warm), {'diffT': diffT, 'top': stt['top'], 'side': stt['side'], 'l': stt['l']})
    page.screenshot(path=os.path.join(OUT, 'light_shader_torch.png'))
    # 非法光影等级 -> 回退 mode1，不崩
    page.evaluate("()=>{game.settings.shaders=99;}")
    page.wait_for_timeout(500); clear()
    badset = page.evaluate("()=>({l:__TACZ_LIGHT_DEBUG(),top:__TACZ_FACE_TEST(0,1,0)})")
    check('invalid_shader_setting_fallback', bool(badset['l'] and badset['l']['mode'] == 1 and all(0 <= c <= 256 for c in badset['top'])), badset)
    page.evaluate("()=>{game.settings.shaders=0;}")
    page.wait_for_timeout(400); clear()

    check('no_js_errors', len(errs) == 0, errs[:5])
    b.close()

npass = sum(1 for r in res if r['pass'])
print('SUMMARY %d / %d' % (npass, len(res)), flush=True)
with open(os.path.join(OUT, 'v38_fixes_results.json'), 'w', encoding='utf-8') as f:
    json.dump(res, f, ensure_ascii=False, indent=1)
sys.exit(0 if npass == len(res) else 1)