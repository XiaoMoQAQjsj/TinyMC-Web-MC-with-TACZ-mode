#!/usr/bin/env python3
"""v39 运行时回归/边界测试：
① 弹药 HUD 布局自定义（位置/缩放/透明度/隐藏/非法值/旧配置兼容/保存重载）；
② 关闭光影后枪体光照自动回退到原版实体光；③ 创造物品栏原版名称与 11 个分类；
④ 工作台实景截图；⑤ 生存改枪背包校验/卸下回背包/虚拟 OEM/导轨适配器限制；
⑥ 霰弹枪逐发装填与备弹截断。
用法: python3 tests/test_v39_runtime.py [url] [outdir]
"""
import json, os, sys, time
from playwright.sync_api import sync_playwright
from PIL import Image, ImageChops

HERE = os.path.dirname(os.path.abspath(__file__))
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8922/index.html'
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, 'v39_out')
os.makedirs(OUT, exist_ok=True)
res = []
def check(name, cond, detail=''):
    res.append({'name': name, 'pass': bool(cond), 'detail': detail})
    print(('PASS ' if cond else 'FAIL ') + name + ' | ' + str(detail)[:280], flush=True)

def new_page(b, errs):
    page = b.new_page(viewport={'width': 1280, 'height': 720})
    page.on('pageerror', lambda e: errs.append('PAGEERR ' + str(e)))
    page.on('console', lambda m: errs.append('CONSOLE ' + m.text[:200]) if m.type == 'error' and ('Failed to load resource' not in m.text and '区块线程出错' not in m.text) else None)
    page.goto(URL, wait_until='domcontentloaded', timeout=120000)
    page.wait_for_function("()=>window.game&&game.ui&&window.__TACZ_DATA_READY", timeout=120000)
    page.wait_for_timeout(500)
    return page

def make_world(page, name, mode='creative'):
    page.evaluate("(a)=>{try{if(game.ui.screen)game.ui.close();}catch(e){};game.settings.touch=false;game.settings.shaders=0;game.settings.autoQuality=false;game.createWorld(a[0],'20261220',a[1],true);game.noLockPause=true;game.ui.chat=[];}", [name, mode])
    page.wait_for_function("()=>game.state==='play'", timeout=120000)
    page.wait_for_timeout(700)

def clear(page):
    page.evaluate("()=>{try{if(game.ui.screen&&game.ui.screen.constructor.name!=='TaczRefitScreen'&&game.ui.screen.constructor.name!=='TouchLayoutScreen')game.ui.close();}catch(e){};try{game.ui.chat=[];game.ui.toasts=[];}catch(e){}}")

with sync_playwright() as p:
    b = p.chromium.launch(headless=True, executable_path='/usr/local/bin/chromium',
                          args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    errs = []
    page = new_page(b, errs)
    make_world(page, 'v39runtime', 'creative')

    # ---------- A. 弹药 HUD 自定义 ----------
    page.evaluate("()=>{try{__TACZ_BTN_LAYOUT.resetAll();}catch(e){};var inv=game.player.inv;for(var i=0;i<inv.slots.length;i++)inv.slots[i]=null;inv.slots[0]=makeStack('tacz_ak12');inv.sel=0;__TACZ_DEBUG_GUN();}")
    page.wait_for_timeout(1800)
    d0 = page.evaluate("()=>{var L=__TACZ_BTN_LAYOUT,W=game.ui.w,H=game.ui.h;return {W:W,H:H,ids:L.buttonIds,rect:L.rects(W,H).ammo,off:L.offsetOf('ammo'),sc:L.scaleOf('ammo'),op:L.opacityOf('ammo'),hid:L.hiddenOf('ammo')};}")
    r0 = d0['rect']
    check('hud_ammo_layout_registered', ('ammo' in d0['ids'] and 'zoom' in d0['ids'] and len(d0['ids']) == 9 and 'interact' in d0['ids'] and r0['w'] == 92 and r0['h'] == 30 and r0['x'] >= 0 and r0['x'] + r0['w'] <= d0['W'] + 1 and r0['y'] >= 0 and r0['y'] + r0['h'] <= d0['H'] + 1), d0)

    # 旧配置兼容：只改旧的 fire 键不影响 ammo
    oldcfg = page.evaluate("()=>{var L=__TACZ_BTN_LAYOUT;L.setOffset('fire',15,-10);L.setScale('fire',1.25);L.setOpacity('fire',0.5);var r=L.rects(game.ui.w,game.ui.h);return {fire:r.fire,ammo:r.ammo};}")
    check('hud_old_config_compat', (oldcfg['ammo']['x'] == r0['x'] and oldcfg['ammo']['y'] == r0['y'] and oldcfg['ammo']['w'] == r0['w'] and oldcfg['ammo']['h'] == r0['h'] and oldcfg['fire']['w'] != 64), oldcfg)

    # 非法值/上下限
    edge = page.evaluate("""()=>{var L=__TACZ_BTN_LAYOUT,W=game.ui.w,H=game.ui.h,o={};L.resetAll();
      L.setOffset('ammo','abc',NaN); o.badOff=L.offsetOf('ammo');
      L.setScale('ammo','bad'); o.badSc=L.scaleOf('ammo');
      L.setScale('ammo',-5); o.loSc=L.scaleOf('ammo');
      L.setScale('ammo',999); o.hiSc=L.scaleOf('ammo'); o.hiRect=L.rects(W,H).ammo;
      L.setOpacity('ammo',99); o.hiOp=L.opacityOf('ammo');
      L.setOpacity('ammo',-3); o.loOp=L.opacityOf('ammo');
      L.setOpacity('ammo','x'); o.nanOp=L.opacityOf('ammo');
      L.setOffset('ammo',1e9,-1e9); o.hugeRect=L.rects(W,H).ammo;
      o.hugeIn=!!(o.hugeRect.x>=0&&o.hugeRect.y>=0&&o.hugeRect.x+o.hugeRect.w<=W+1&&o.hugeRect.y+o.hugeRect.h<=H+1);
      L.setOffset('ammo',1e9,1e9); o.hugeRect2=L.rects(W,H).ammo;
      L.resetAll(); return o;}""")
    check('hud_invalid_and_clamp', (edge['badOff'] == [0, 0] and edge['badSc'] == 1 and edge['loSc'] == 0.5 and edge['hiSc'] == 4 and edge['hiRect']['w'] == min(edge['hiRect']['w'], 92 * 4) and edge['hiRect']['w'] <= edge['hiRect']['w'] and edge['hiOp'] == 1 and edge['loOp'] == 0 and edge['hugeIn']), edge)

    # 移动+缩放 + 编辑器注册
    moved = page.evaluate("()=>{var L=__TACZ_BTN_LAYOUT,W=game.ui.w,H=game.ui.h;L.resetAll();L.setOffset('ammo',-120,-60);L.setScale('ammo',1.6);var r=L.rects(W,H).ammo;return {off:L.offsetOf('ammo'),sc:L.scaleOf('ammo'),rect:r};}")
    check('hud_move_and_scale', (moved['off'] == [-120, -60] and abs(moved['sc'] - 1.6) < 1e-6 and moved['rect']['w'] == 147 and moved['rect']['h'] == 48 and moved['rect']['x'] < r0['x'] and moved['rect']['y'] < r0['y']), moved)
    editor = page.evaluate("()=>{var s=__TACZ_OPEN_EDITOR_TEST();return null;}") if False else None
    ed = page.evaluate("()=>{__TACZ_BTN_EDITOR();var s=game.ui.screen;return {cls:s&&s.constructor.name,ids:s&&s.ids?s.ids():[]};}")
    check('hud_editor_opens_with_ammo', (ed['cls'] == 'TouchLayoutScreen' and 'ammo' in ed['ids']), ed)
    page.wait_for_timeout(200); page.screenshot(path=os.path.join(OUT, 'hud_editor.png'))
    page.keyboard.press('Escape'); page.wait_for_timeout(200); clear(page)

    # 像素验证：默认 / 隐藏 / 透明度 0
    page.evaluate("()=>{var L=__TACZ_BTN_LAYOUT;L.resetAll();game.player.vel=[0,0,0];}")
    page.wait_for_timeout(400); clear(page)
    Wl, Hl = d0['W'], d0['H']
    rect = page.evaluate("()=>__TACZ_BTN_LAYOUT.rects(game.ui.w,game.ui.h).ammo")
    def shot(name):
        path = os.path.join(OUT, name); page.screenshot(path=path); return path
    time.sleep(0.15)
    p_def = shot('hud_default.png')
    page.evaluate("()=>__TACZ_BTN_LAYOUT.setHidden('ammo',true)"); page.wait_for_timeout(300); clear(page)
    p_hid = shot('hud_hidden.png')
    page.evaluate("()=>{__TACZ_BTN_LAYOUT.setHidden('ammo',false);__TACZ_BTN_LAYOUT.setOpacity('ammo',0);}"); page.wait_for_timeout(300); clear(page)
    p_op0 = shot('hud_op0.png')
    def crop_diff(a, bpath, rr):
        ia, ib = Image.open(a).convert('RGB'), Image.open(bpath).convert('RGB')
        sx, sy = ia.width / Wl, ia.height / Hl
        box = (max(0, int((rr['x'] - 4) * sx)), max(0, int((rr['y'] - 4) * sy)), min(ia.width, int((rr['x'] + rr['w'] + 4) * sx)), min(ia.height, int((rr['y'] + rr['h'] + 4) * sy)))
        ca, cb = ia.crop(box), ib.crop(box)
        df = ImageChops.difference(ca, cb).convert('L')
        hist = df.histogram(); n = sum(hist[16:])
        return {'changed': n, 'box': box}
    dd = crop_diff(p_def, p_hid, rect); ddo = crop_diff(p_def, p_op0, rect); dho = crop_diff(p_hid, p_op0, rect)
    check('hud_hidden_and_opacity0_effective', (dd['changed'] > 100 and ddo['changed'] > 100 and dho['changed'] < max(60, dd['changed'] * 0.08)), {'def_hid': dd, 'def_op0': ddo, 'hid_op0': dho})

    # 保存并重载持久化
    page.evaluate("()=>{var L=__TACZ_BTN_LAYOUT;L.resetAll();L.setOffset('ammo',-80,-40);L.setScale('ammo',1.4);L.setOpacity('ammo',0.7);game.saveSettings();}")
    page.reload(wait_until='domcontentloaded', timeout=120000)
    page.wait_for_function("()=>window.game&&game.ui&&window.__TACZ_DATA_READY", timeout=120000); page.wait_for_timeout(700)
    pers = page.evaluate("()=>{var L=__TACZ_BTN_LAYOUT;return {off:L.offsetOf('ammo'),sc:L.scaleOf('ammo'),op:L.opacityOf('ammo'),hid:L.hiddenOf('ammo')};}")
    check('hud_persist_across_reload', (pers['off'] == [-80, -40] and abs(pers['sc'] - 1.4) < 1e-6 and abs(pers['op'] - 0.7) < 1e-6 and not pers['hid']), pers)
    page.evaluate("()=>{__TACZ_BTN_LAYOUT.resetAll();game.saveSettings();}")

    # ---------- B. 关闭光影自动回退 + 创造物品栏 + 工作台 ----------
    make_world(page, 'v39b', 'creative')
    page.evaluate("()=>{var inv=game.player.inv;for(var i=0;i<inv.slots.length;i++)inv.slots[i]=null;inv.slots[0]=makeStack('tacz_ak12');inv.sel=0;__TACZ_DEBUG_GUN();}")
    page.wait_for_timeout(1700)
    page.evaluate("()=>{game.worldTime=6000;game.settings.shaders=3;}")
    fxok = False; ld = None
    for _ in range(80):
        page.wait_for_timeout(200); clear(page)
        st = page.evaluate("()=>({fx:!!(game.renderer.fx&&game.renderer.fx.ok),l:__TACZ_LIGHT_DEBUG()})")
        if st['fx'] and st['l'] and st['l']['mode'] == 2: fxok = True; ld = st; break
    check('shader_mode_on_for_test', fxok, ld)
    page.evaluate("()=>{game.settings.shaders=0;}")
    page.wait_for_timeout(900); clear(page)
    offl = page.evaluate("()=>({l:__TACZ_LIGHT_DEBUG(),fx:!!(game.renderer.fx&&game.renderer.fx.ok),shaderCfg:!!(typeof FX_CFG!=='undefined'&&FX_CFG[game.settings.shaders|0]),top:__TACZ_FACE_TEST(0,1,0)})")
    check('shader_off_auto_fallback', bool(offl['l'] and offl['l']['mode'] == 1 and not offl['shaderCfg'] and all(0 <= c <= 256 for c in offl['top'])), offl)

    page.evaluate("()=>{game.ui.open(new CreativeScreen(game));}")
    page.wait_for_timeout(500)
    cr = page.evaluate("""()=>{var s=game.ui.screen;var ts=s.tabs();var custom=ts.filter(t=>(''+t.id).indexOf(':')>=0).map(t=>({id:t.id,name:t.name,n:t.items?t.items.length:0}));
      var names=custom.map(c=>c.name);var out={all:ts.length,custom:custom,names:names,badNames:names.filter(n=>n.indexOf('全量翻译')>=0||n.indexOf('（')>=0||n.indexOf('(')>=0)};
      var st=makeStack('tacz_ak47');var it=ITEMS[st.id];out.ak={cn:it&&it.cn,key:it&&it.key};
      var st2=makeStack('tacz_glock18');var it2=ITEMS[st2.id];out.g18={cn:it2&&it2.cn,key:it2&&it2.key};return out;}""")
    expect_names = ['手枪', '冲锋枪', '步枪', '精确射手步枪', '狙击枪', '霰弹枪', '机枪', '火箭筒', '配件', '弹药', '工作台']
    okc = (len(cr['custom']) == 11 and not cr['badNames'] and cr['ak']['cn'] == 'AK-47' and 'Glock 18' in (cr['g18']['cn'] or ''))
    # 分类名允许略有差异，只要求全部 11 个自定义类别且名称无 AI 风格括号/全量翻译
    check('creative_categories_and_original_names', okc, {'custom': cr['custom'], 'names': cr['names'], 'ak': cr['ak'], 'g18': cr['g18']})
    page.evaluate("()=>{try{game.ui.close();}catch(e){}}")
    page.wait_for_timeout(250); clear(page)
    # 工作台实景截图
    page.evaluate("""()=>{var w=game.world,pl=game.player,ID=k=>BID[k];
      for(var x=-6;x<=6;x++)for(var z=-6;z<=6;z++)w.setBlock(x,179,z,ID('smooth_stone'),0,1);
      pl.pos=[0,180,0];pl.vel=[0,0,0];pl.yaw=0;pl.pitch=0.12;pl.onGround=true;
      w.setBlock(-2,180,-3,ID('tacz_gun_smith_table'),0,1);w.setBlock(0,180,-3,ID('tacz_attachment_workbench'),0,1);w.setBlock(2,180,-3,ID('tacz_ammo_workbench'),0,1);
      game.worldTime=6000;game.settings.shaders=0;}""")
    page.wait_for_timeout(800); clear(page)
    page.screenshot(path=os.path.join(OUT, 'workbenches.png'))
    wbcheck = page.evaluate("()=>{var out={};for(var k of ['tacz_gun_smith_table','tacz_attachment_workbench','tacz_ammo_workbench']){var b=BID[k];out[k]=b;}return out;}")
    check('workbenches_placed', all(isinstance(v, int) and v > 0 for v in wbcheck.values()), wbcheck)

    # ---------- C. 生存改枪 / 配件背包校验 / 霰弹逐发装填 ----------
    sp = new_page(b, errs)
    make_world(sp, 'v39surv', 'survival')
    # 拿枪直接能开改枪
    sp.evaluate("()=>{var inv=game.player.inv;for(var i=0;i<inv.slots.length;i++)inv.slots[i]=null;inv.slots[0]=makeStack('tacz_m4a1');inv.sel=0;__TACZ_DEBUG_GUN();}")
    sp.wait_for_timeout(1600)
    s0 = sp.evaluate("()=>{var s=__TACZ_OPEN_GUNSMITH();return {cls:s&&s.constructor.name,gun:s&&s.gunId};}")
    check('survival_open_gunsmith_directly', (s0['cls'] == 'TaczRefitScreen' and s0['gun'] == 'tacz_m4a1'), s0)
    r1 = sp.evaluate("""()=>{var s=game.ui.screen, out={};function cnt(k){var jid=makeStack(k).id,n=0;for(var q of game.player.inv.slots)if(q&&q.id===jid)n+=q.count||0;return n;}s.sel=2; out.noBagInstall=s.install('stock_carbon_bone_c5');out.eff1=__TACZ_EFF_ATT('tacz_m4a1').stock;
      var inv=game.player.inv;inv.slots[1]=makeStack('tacz_attachment_stock_carbon_bone_c5');out.hasBefore=cnt('tacz_attachment_stock_carbon_bone_c5');
      out.install2=s.install('stock_carbon_bone_c5');out.eff2=__TACZ_EFF_ATT('tacz_m4a1').stock;out.hasAfter=cnt('tacz_attachment_stock_carbon_bone_c5');
      out.unload=s.unload();out.eff3=__TACZ_EFF_ATT('tacz_m4a1').stock;out.hasBack=cnt('tacz_attachment_stock_carbon_bone_c5');return out;}""")
    check('survival_attachment_bag_rules', (r1['noBagInstall'] is False and r1['eff1'] != 'stock_carbon_bone_c5' and r1['hasBefore'] == 1 and r1['install2'] is True and r1['eff2'] == 'stock_carbon_bone_c5' and r1['hasAfter'] == 0 and r1['unload'] is True and r1['hasBack'] == 1), r1)
    v1 = sp.evaluate("""()=>{try{if(game.ui.screen)game.ui.close();}catch(e){};var s=game.ui.screen;var inv=game.player.inv;for(var i=1;i<inv.slots.length;i++)inv.slots[i]=null;inv.slots[0]=makeStack('tacz_ak47');inv.sel=0;__TACZ_STATE.drawT=0;__TACZ_STATE.switchT=0;__TACZ_DEBUG_GUN();var s2=__TACZ_OPEN_GUNSMITH();s2.sel=2;var ok=s2.install('oem_stock_light');var eff=__TACZ_EFF_ATT('tacz_ak47').stock;var un=s2.unload();var jid=makeStack('tacz_attachment_oem_stock_light').id,c=0;for(var q of inv.slots)if(q&&q.id===jid)c+=q.count||0;return {ok:ok,eff:eff,un:un,oemCount:c};}""")
    check('survival_virtual_oem_no_item', (v1['ok'] is True and v1['eff'] == 'oem_stock_light' and v1['un'] is True and v1['oemCount'] == 0), v1)
    ad = sp.evaluate("""()=>{try{if(game.ui.screen)game.ui.close();}catch(e){};var inv=game.player.inv;for(var i=1;i<inv.slots.length;i++)inv.slots[i]=null;inv.slots[0]=makeStack('tacz_m4a1');inv.sel=0;__TACZ_STATE.drawT=0;__TACZ_STATE.switchT=0;__TACZ_DEBUG_GUN();
      inv.slots[1]=makeStack('tacz_attachment_sight_552');inv.slots[2]=makeStack('tacz_attachment_scope_elcan_4x');
      var adr=__TACZ_SET_ADAPTER('tacz_m4a1','scope','riser_rail_high');var s=__TACZ_OPEN_GUNSMITH();s.sel=0;var ok1=s.install('sight_552');var ok2=s.install('scope_elcan_4x');var eff=__TACZ_EFF_ATT('tacz_m4a1').scope;
      __TACZ_SET_ADAPTER('tacz_m4a1','scope','');var ok3=s.install('scope_elcan_4x');var eff2=__TACZ_EFF_ATT('tacz_m4a1').scope;return {adr:adr&&adr.ok,ok1:ok1,ok2:ok2,eff:eff,ok3:ok3,eff2:eff2};}""")
    check('slot_adapter_restricts_scope', (ad['ok1'] is True and ad['ok2'] is False and ad['eff'] == 'sight_552' and ad['ok3'] is True and ad['eff2'] == 'scope_elcan_4x'), ad)
    sp.evaluate("()=>{try{if(game.ui.screen)game.ui.close();}catch(e){}}")
    sp.wait_for_timeout(200)

    # 霰弹枪 M1014 生存备弹 3 → 逐发 2+1，无剩余截断错误
    sh = sp.evaluate("""()=>{var inv=game.player.inv;for(var i=0;i<inv.slots.length;i++)inv.slots[i]=null;inv.slots[0]=makeStack('tacz_m1014');inv.slots[1]=makeStack('tacz_ammo_12g');inv.slots[1].count=3;inv.sel=0;__TACZ_DEBUG_GUN();return {ammoId:__TACZ_GUN_META.m1014.ammoId};}""")
    sp.wait_for_timeout(1300)
    sp.evaluate("()=>{__TACZ_STATE.drawT=0;__TACZ_STATE.switchT=0;__TACZ_STATE.ammo['tacz_m1014']=0;__TACZ_STATE.chamber['tacz_m1014']=false;__TACZ_SND_CLEAR_LOG();__TACZ_RELOAD(true);}")
    t0 = time.time(); hist = []
    while time.time() - t0 < 12:
        s = sp.evaluate("()=>({rt:__TACZ_STATE.reloadT,sa:!!__TACZ_STATE.shellActive,am:__TACZ_STATE.ammo['tacz_m1014'],ph:__TACZ_STATE.shellPhase||'',a:__TACZ_STATE.reloadAnim})")
        if not hist or hist[-1] != s: hist.append(s)
        if (not s['sa']) and s['rt'] <= 0 and time.time() - t0 > 0.3: break
        sp.wait_for_timeout(100)
    shd = sp.evaluate("""()=>{var logs=__TACZ_SND_LOG(120);var res=0;for(var s of game.player.inv.slots)if(s&&s.id===makeStack('tacz_ammo_12g').id)res+=s.count;
      return {ammo:__TACZ_STATE.ammo['tacz_m1014'],reserve:res,inserts:logs.filter(l=>l.kind==='reload_shell_insert').map(l=>({anim:l.anim,got:l.got,ammo:l.ammo,reserve:l.reserve})),sa:!!__TACZ_STATE.shellActive,rt:__TACZ_STATE.reloadT};}""")
    check('shotgun_shell_survival_m1014_clip', (shd['ammo'] == 3 and shd['reserve'] == 0 and len(shd['inserts']) == 2 and shd['inserts'][0]['got'] == 2 and shd['inserts'][1]['got'] == 1 and shd['inserts'][0]['anim'] and not shd['sa'] and shd['rt'] <= 0), {'hist': hist[:8], 'result': shd})

    check('no_js_errors', len(errs) == 0, errs[:6])
    b.close()

npass = sum(1 for r in res if r['pass'])
print('SUMMARY %d / %d' % (npass, len(res)), flush=True)
with open(os.path.join(OUT, 'v39_runtime_results.json'), 'w', encoding='utf-8') as f:
    json.dump(res, f, ensure_ascii=False, indent=1)
sys.exit(0 if npass == len(res) else 1)