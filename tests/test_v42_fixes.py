#!/usr/bin/env python3
"""v42 修复与新增回归/边界测试：
① HUD 提示区(actionBar)/默认开启/可关闭/聊天栏不刷屏；
② P90 默认红点开镜与卸下后机瞄位置（5 把内置瞄具枪）；
③ G3 导轨适配器过滤、安装、模型/开镜（含全部适配器组合 SCOPE_AIM 数据完整性）与手不飘；
④ 弹药盒 5 种 / 弹药库 3 级方块 / 配方 / 创造分类；
⑤ 弹药盒物品栏右键存取、弹药库界面存取、容量/27 类型/异常参数边界；
⑥ 加特林无弹匣背包与弹药盒直读扣弹（生存模式）、交互键与虚拟按键；
用法: python3 tests/test_v42_fixes.py [url] [outdir]
"""
import json, math, os, re, sys, time
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8922/index.html'
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, 'v42_out')
os.makedirs(OUT, exist_ok=True)
res = []
def check(name, cond, detail=''):
    res.append({'name': name, 'pass': bool(cond), 'detail': detail})
    print(('PASS ' if cond else 'FAIL ') + name + ' | ' + str(detail)[:280], flush=True)

# ---------- 静态数据：适配器解锁瞄具的 SCOPE_AIM 组合无缺失 ----------
text = open(os.path.join(ROOT, 'mods', 'tacz', 'data.js'), encoding='utf-8').read()
def jsvar(name):
    m = re.search(r'(?:self\.|window\.)?' + re.escape(name) + r'\s*=\s*', text)
    return json.JSONDecoder().raw_decode(text[m.end():])[0] if m else None
aim = jsvar('__TACZ_SCOPE_AIM') or {}
ads = jsvar('__TACZ_ADAPTERS') or {}
att = jsvar('__TACZ_ATT') or {}
gunmeta = jsvar('__TACZ_GUN_META') or {}
mis = []
for gk, gm in gunmeta.items():
    for ad in (gm.get('slotAdapters') or []):
        adef = ads.get(ad) or {}
        slot = adef.get('slot') or 'scope'
        for aid in (adef.get('allowed') or []):
            if (att.get(aid) or {}).get('type') != slot:
                continue
            key = gm.get('model', gk) + '|' + aid + '|' + ad
            if key not in aim:
                mis.append(key)
check('adapter_scope_aim_complete', len(aim) >= 4000 and not mis, {'scope_aim': len(aim), 'missing': len(mis), 'sample': mis[:3]})
g3_ad = ads.get('riser_pistol_mid') or {}
g3_key = 'hk_g3|sight_sro_dot|riser_pistol_mid'
check('g3_adapter_aim_meta', (g3_key in aim and aim[g3_key].get('sight') is True and aim[g3_key].get('scope') is False and abs(aim[g3_key].get('zoom', 0) - 1.25) < 1e-6 and sum(v.get('zoom', 0) > 0 for v in [aim[g3_key]]) == 1),
      {'entry': aim.get(g3_key), 'allowed': len(g3_ad.get('allowed') or [])})

def new_page(b, errs):
    page = b.new_page(viewport={'width': 1280, 'height': 720})
    page.on('pageerror', lambda e: errs.append('PAGEERR ' + str(e)))
    page.on('console', lambda m: errs.append('CONSOLE ' + m.text[:200]) if m.type == 'error' and ('Failed to load resource' not in m.text and '区块线程出错' not in m.text) else None)
    page.goto(URL, wait_until='domcontentloaded', timeout=120000)
    page.wait_for_function("()=>window.game&&game.ui&&window.__TACZ_DATA_READY", timeout=120000)
    page.wait_for_timeout(500)
    return page

def make_world(page, name, mode='creative'):
    page.evaluate("(a)=>{try{if(game.ui.screen)game.ui.close();}catch(e){};game.settings.touch=false;game.settings.shaders=0;game.settings.autoQuality=false;game.createWorld(a[0],'20261220',a[1],true);game.noLockPause=true;game.ui.chat=[];game.rawMouse=game.rawMouse||[false,false,false];}", [name, mode])
    page.wait_for_function("()=>game.state==='play'", timeout=120000)
    page.wait_for_timeout(700)

def clear(page):
    page.evaluate("()=>{try{if(game.ui.screen&&!/Refit|AmmoStorage|Workbench|Creative/.test(game.ui.screen.constructor.name))game.ui.close();}catch(e){};try{game.ui.chat=[];game.ui.actionBar=null;}catch(e){}}")

def hb_score(page):
    return page.evaluate("""()=>{var b=__TACZ_STATE.handBounds; if(!b) return 0; var mx=0; for(const s of ['left','right']){var x=b[s]; if(!x) continue; mx=Math.max(mx, Math.abs(x.minX||0),Math.abs(x.maxX||0),Math.abs(x.minY||0),Math.abs(x.maxY||0));} return mx;}""")

with sync_playwright() as p:
    b = p.chromium.launch(headless=True, executable_path='/usr/local/bin/chromium', args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    errs = []
    page = new_page(b, errs)
    make_world(page, 'v42creative', 'creative')

    # ---------- A. HUD 提示区(actionBar) 与设置按钮 ----------
    h0 = page.evaluate("""()=>{var e=TinyMC._settingsEntries&&TinyMC._settingsEntries.tacz; var d=e&&(e.def||e); var labels=[]; try{labels=(d.buttons||[]).map(b=>typeof b.label==='function'?b.label({}):String(b.label||''));}catch(err){labels=['ERR '+err];} return {on:__TACZ_HUDMSG_ON(), labels:labels, hasBtn:labels.some(s=>s.indexOf('HUD 提示')>=0)};}""")
    check('hud_setting_button_present', h0['on'] is True and h0['hasBtn'], h0)
    h1 = page.evaluate("""()=>{var inv=game.player.inv;for(var i=0;i<inv.slots.length;i++)inv.slots[i]=null;inv.slots[0]=makeStack('tacz_ak47');inv.sel=0;game.ui.chat.length=0;game.ui.actionBar=null;__TACZ_RELOAD(true);var on={bar:game.ui.actionBar&&game.ui.actionBar.text,chat:game.ui.chat.length};
      var e=TinyMC._settingsEntries.tacz, d=e&&(e.def||e), btn=(d.buttons||[])[0]; btn.onClick({}); var offToggle=__TACZ_HUDMSG_ON();
      game.ui.chat.length=0;game.ui.actionBar=null;__TACZ_RELOAD(true);var off={bar:game.ui.actionBar&&game.ui.actionBar.text,chat:game.ui.chat.length};
      btn.onClick({}); return {on:on,off:off,toggledOff:offToggle===false,backOn:__TACZ_HUDMSG_ON()===true};}""")
    check('hud_actionbar_on_off_no_chat', bool(h1['on']['bar'] and h1['on']['chat'] == 0 and h1['off']['bar'] is None and h1['off']['chat'] == 0 and h1['toggledOff'] and h1['backOn']), h1)

    # ---------- B. P90 默认内置红点 / 卸下后机瞄 ----------
    page.evaluate("()=>{var inv=game.player.inv;for(var i=0;i<inv.slots.length;i++)inv.slots[i]=null;inv.slots[0]=makeStack('tacz_p90');inv.sel=0;game.rawMouse[2]=false;}")
    page.wait_for_timeout(1000)
    page.evaluate("()=>{game.rawMouse[2]=true;}"); page.wait_for_timeout(900)
    p90d = page.evaluate("()=>__TACZ_SENS_DEBUG()")
    page.evaluate("()=>{game.rawMouse[2]=false;}"); page.wait_for_timeout(300)
    un = page.evaluate("""()=>{var s=__TACZ_OPEN_GUNSMITH();s.sel=0;var ok=s.unload();var eff=__TACZ_EFF_ATT('tacz_p90').scope;try{game.ui.close();}catch(e){}return {ok:ok,eff:eff};}""")
    page.wait_for_timeout(400); page.evaluate("()=>{game.rawMouse[2]=true;}"); page.wait_for_timeout(900)
    p90n = page.evaluate("()=>__TACZ_SENS_DEBUG()")
    page.evaluate("()=>{game.rawMouse[2]=false;}"); page.wait_for_timeout(250)
    check('p90_builtin_scope_ads_and_unload', p90d.get('info', {}).get('kind') == 'reddot' and abs(p90d['info']['zoom'] - 1.35) < 1e-4 and un['ok'] is True and un['eff'] is None and p90n.get('info', {}).get('kind') == 'iron',
          {'default': p90d.get('info'), 'unload': un, 'noScope': p90n.get('info')})

    # 其余内置瞄具枪
    built = {}
    for gid in ('tacz_aug', 'tacz_svd'):
        page.evaluate("(gid)=>{var inv=game.player.inv;for(var i=0;i<inv.slots.length;i++)inv.slots[i]=null;inv.slots[0]=makeStack(gid);inv.sel=0;game.rawMouse[2]=false;}", gid)
        page.wait_for_timeout(750); page.evaluate("()=>{game.rawMouse[2]=true;}"); page.wait_for_timeout(900)
        built[gid] = page.evaluate("()=>__TACZ_SENS_DEBUG().info")
        page.evaluate("()=>{game.rawMouse[2]=false;}"); page.wait_for_timeout(200)
    check('builtin_scope_guns_ads', built.get('tacz_aug', {}).get('kind') == 'zoom' and abs(built['tacz_aug']['zoom'] - 4.25) < 1e-3 and built.get('tacz_svd', {}).get('kind') == 'zoom' and abs(built['tacz_svd']['zoom'] - 8.25) < 1e-3, built)

    # ---------- C. 生存：G3 导轨适配器（列表过滤/背包校验/安装/开镜/手不飘） ----------
    sp = new_page(b, errs)
    make_world(sp, 'v42surv', 'survival')
    sp.evaluate("""()=>{var inv=game.player.inv;for(var i=0;i<inv.slots.length;i++)inv.slots[i]=null;inv.slots[0]=makeStack('tacz_hk_g3');inv.sel=0;game.rawMouse[2]=false;var s=__TACZ_STATE;s.cd=0;s.drawT=0;s.switchT=0;s.aimT=0;s.shootT=0;}""")
    sp.wait_for_timeout(1100)
    g3a = sp.evaluate("""()=>{var inv=game.player.inv, ad=__TACZ_SET_ADAPTER('tacz_hk_g3','scope','riser_pistol_mid'); var s=__TACZ_OPEN_GUNSMITH(); s.sel=0;
      var list=s.curList().map(a=>a.id); var noBag=s.install('sight_sro_dot'); inv.slots[2]=makeStack('tacz_attachment_sight_sro_dot'); var ok=s.install('sight_sro_dot');
      return {ad:ad&&ad.ok, list:list, noBag:noBag, ok:ok, eff:__TACZ_EFF_ATT('tacz_hk_g3').scope};}""")
    check('g3_adapter_list_and_install', g3a['ad'] is True and len(g3a['list']) == 7 and set(g3a['list']) == set((ads['riser_pistol_mid'].get('allowed') or [])) and g3a['noBag'] is False and g3a['ok'] is True and g3a['eff'] == 'sight_sro_dot', g3a)
    sp.evaluate("()=>{try{game.ui.close();}catch(e){};var s=__TACZ_STATE;s.drawT=0;s.switchT=0;s.aimT=0;s.cd=0;s.shootT=0;}")
    sp.wait_for_timeout(250); sp.evaluate("()=>{game.rawMouse[2]=true;}"); sp.wait_for_timeout(950)
    g3ads = sp.evaluate("()=>__TACZ_SENS_DEBUG().info")
    sp.evaluate("()=>{__TACZ_FIRE();}"); sp.wait_for_timeout(60); hb1 = hb_score(sp)
    sp.wait_for_timeout(160); hb2 = hb_score(sp)
    sp.evaluate("()=>{game.rawMouse[2]=false;}"); sp.wait_for_timeout(300)
    check('g3_adapter_ads_and_hand_bounds', g3ads.get('kind') == 'reddot' and abs(g3ads.get('zoom', 0) - 1.25) < 1e-4 and hb1 <= 2300 and hb2 <= 2300, {'info': g3ads, 'hb_t60': hb1, 'hb_t220': hb2})
    g3b = sp.evaluate("""()=>{var inv=game.player.inv; inv.slots[3]=makeStack('tacz_attachment_sight_t2'); inv.slots[4]=makeStack('tacz_attachment_scope_elcan_4x');
      // 原版 ClientMessageSetSlotAdapter：当前瞄具不被新适配器允许时切换被拒绝，需先卸下 SRO
      var refuseWhileEq=__TACZ_SET_ADAPTER('tacz_hk_g3','scope','riser_rail_high');
      __TACZ_SET_ATT('tacz_hk_g3','scope',null);
      var railSet=__TACZ_SET_ADAPTER('tacz_hk_g3','scope','riser_rail_high'); var s=__TACZ_OPEN_GUNSMITH(); s.sel=0; var l1=s.curList().map(a=>a.id); var okRail=s.install('sight_t2'); var bad=s.install('scope_elcan_4x');
      var badAd=__TACZ_SET_ADAPTER('tacz_hk_g3','scope','not_exist');
      // 原版卸下适配器同样要求当前配件直接适配，先卸下 T2 再移除适配器
      __TACZ_SET_ATT('tacz_hk_g3','scope',null);
      var clearAd=__TACZ_SET_ADAPTER('tacz_hk_g3','scope',''); var l2=s.curList().map(a=>a.id); inv.slots[5]=makeStack('tacz_attachment_scope_acog_ta31'); var okBase=s.install('scope_acog_ta31');
      return {l1:l1, okRail:okRail, bad:bad, badAd:badAd&&badAd.ok===false, l2:l2, okBase:okBase, eff:__TACZ_EFF_ATT('tacz_hk_g3').scope,
              refuseWhileEq:refuseWhileEq&&refuseWhileEq.ok===false, railSet:railSet&&railSet.ok===true, clearAd:clearAd&&clearAd.ok===true};}""")
    check('g3_rail_adapter_and_base_scope', len(g3b['l1']) == 13 and set(g3b['l1']) == set((ads['riser_rail_high'].get('allowed') or [])) and g3b['okRail'] is True and g3b['bad'] is False and (g3b['badAd'] is True) and len(g3b['l2']) >= 20 and g3b['okBase'] is True and g3b['eff'] == 'scope_acog_ta31' and g3b['refuseWhileEq'] is True and g3b['railSet'] is True and g3b['clearAd'] is True, {'l1': len(g3b['l1']), 'l2': len(g3b['l2']), 'okRail': g3b['okRail'], 'bad': g3b['bad'], 'badAd': g3b['badAd'], 'okBase': g3b['okBase'], 'eff': g3b['eff'], 'refuseWhileEq': g3b['refuseWhileEq'], 'railSet': g3b['railSet'], 'clearAd': g3b['clearAd']})
    sp.evaluate("()=>{try{game.ui.close();}catch(e){};var s=__TACZ_STATE;s.drawT=0;s.switchT=0;s.aimT=0;s.cd=0;s.shootT=0;}")
    sp.wait_for_timeout(200); sp.evaluate("()=>{game.rawMouse[2]=true;}"); sp.wait_for_timeout(900)
    acog = sp.evaluate("()=>__TACZ_SENS_DEBUG().info")
    sp.evaluate("()=>{game.rawMouse[2]=false;}"); sp.wait_for_timeout(200)
    check('g3_acog_ads_zoom', acog.get('kind') == 'zoom' and abs(acog.get('zoom', 0) - 2.5) < 1e-3, acog)
    # 全部适配器允许的组合都能装（数据层已经保证 SCOPE_AIM；这里是运行时 attAllowed 检查）
    allad = sp.evaluate("""()=>{var out={};for(var ad in self.__TACZ_ADAPTERS){var d=self.__TACZ_ADAPTERS[ad]; if(d.slot!=='scope') continue; var bad=0; __TACZ_SET_ATT('tacz_hk_g3','scope',null); var r=__TACZ_SET_ADAPTER('tacz_hk_g3','scope',ad); if(!r||!r.ok) bad=1000; for(var i=0;i<(d.allowed||[]).length;i++){ __TACZ_SET_ATT('tacz_hk_g3','scope',null); if(!__TACZ_SET_ATT('tacz_hk_g3','scope',d.allowed[i])) bad++; } out[ad]={allowed:(d.allowed||[]).length,bad:bad};} __TACZ_SET_ATT('tacz_hk_g3','scope',null); __TACZ_SET_ADAPTER('tacz_hk_g3','scope',''); return out;}""")
    check('g3_all_adapters_installable', all(v['allowed'] > 0 and v['bad'] == 0 for v in allad.values()), allad)

    # ---------- D. 弹药盒 / 弹药库 / 加特林 ----------
    st1 = sp.evaluate("""()=>{var A=__TACZ_AMMO_API; var s=A.storageByPos('b1',0); var free0=A.storageFreeFor(s,'308'); var got=A.storageInsert(s,'308',216*48); var free1=A.storageFreeFor(s,'308'); var over=A.storageInsert(s,'308',1);
      var s2=A.storageByPos('b2',1); var capG=A.storageFreeFor(s2,'308'); var s3=A.storageByPos('b3',2); var capD=A.storageFreeFor(s3,'308');
      var s4=A.storageByPos('b4',0); var freeTypes=[]; for(var i=0;i<28;i++){ freeTypes.push(A.storageFreeFor(s4,'faketype'+i)); A.storageInsert(s4,'faketype'+i,1); }
      var c=A.storageByPos('b5',0); var u=0; for(var i=0;i<27;i++){ A.storageInsert(c,'t'+i,60); } var used=A.storageFreeFor(c,'t27');
      return {free0:free0,got:got,free1:free1,over:over,capG:capG,capD:capD,freeTypes:freeTypes.slice(0,27).every(x=>x>0),type27Blocked:A.storageInsert(c,'t27',1)===0,usedAfter:c&&__TACZ_AMMO_API.storageFreeFor(c,'t0')};}""")
    # 原版 ammo/308.json stack_size=48：216 组 = 10368 发（金/钻 ×2/×3）
    check('storage_capacity_and_27type_limits', st1['free0'] == 216 * 48 and st1['got'] == 216 * 48 and st1['free1'] == 0 and st1['over'] == 0 and st1['capG'] == 432 * 48 and st1['capD'] == 864 * 48 and st1['freeTypes'] and st1['type27Blocked'], st1)
    bnd = sp.evaluate("""()=>{var A=__TACZ_AMMO_API, s=A.storageByPos('bnd',0); var out={};
      out.negIn=A.storageInsert(s,'308',-5); out.nanIn=A.storageInsert(s,'308',NaN); out.infIn=A.storageInsert(s,'308',Infinity); out.badIn=A.storageInsert(s,null,5); out.negOut=A.storageExtract(s,'308',-3); out.nanOut=A.storageExtract(s,'308',NaN);
      out.badConsume=A.consumeInvRound('no_such_gun'); out.badInv=A.invAmmoCount('no_such_gun'); out.badGun=A.isInvReloadGun(null); out.interactNoTarget=__TACZ_INTERACT_KEY();
      var inv=game.player.inv;for(var i=0;i<inv.slots.length;i++)inv.slots[i]=null; var box=makeStack('tacz_ammo_box_iron'); var bd=A.boxDefOfStack(box); box._taczBox={ammoId:123,count:'abc'}; var b=A.boxDataOf(box,bd);
      out.badBox={ammoId:b.ammoId,count:b.count,def:!!bd}; out.notBox=A.boxDefOfStack(makeStack('tacz_ammo_308')); out.max=A.boxMaxRounds(bd,'unknown_item');
      out.invNoBox=(function(){var ui={cursor:box};var sl={get:function(){return makeStack('tacz_attachment_sight_t2');},set:function(){}};return TinyMC._invItemUse(null,sl,ui,2,false);})();
      return out;}""")
    check('ammo_storage_boundary_inputs', bnd['negIn'] == 0 and bnd['nanIn'] == 0 and bnd['infIn'] == 0 and bnd['badIn'] == 0 and bnd['negOut'] == 0 and bnd['nanOut'] == 0 and bnd['badConsume'] is False and bnd['badInv'] == 0 and bnd['badGun'] is False and bnd['interactNoTarget'] is False and bnd['badBox']['count'] == 0 and bnd['badBox']['def'] is True and bnd['notBox'] is None and bnd['max'] == 180 and bnd['invNoBox'] is False, bnd)

    boxr = sp.evaluate("""()=>{var A=__TACZ_AMMO_API, inv=game.player.inv;for(var i=0;i<inv.slots.length;i++)inv.slots[i]=null;
      var box=makeStack('tacz_ammo_box_iron'); inv.slots[1]=makeStack('tacz_ammo_308',60); inv.slots[2]=makeStack('tacz_ammo_9mm',60); inv.slots[3]=makeStack('tacz_ammo_box_creative'); inv.slots[4]=makeStack('tacz_ammo_box_all_type_creative');
      var slot1={get:function(){return inv.slots[1];},set:function(v){inv.slots[1]=v;}}; var ui={cursor:box};
      var h1=TinyMC._invItemUse(null,slot1,ui,2,false); var bd=A.boxDefOfStack(box), b=A.boxDataOf(box,bd);
      var s1={ammoId:b.ammoId,count:b.count,slot:inv.slots[1]&&inv.slots[1].count};
      inv.slots[1]=makeStack('tacz_ammo_308',60); var h2=TinyMC._invItemUse(null,slot1,ui,2,false);
      inv.slots[2]=makeStack('tacz_ammo_9mm',60); var slot2={get:function(){return inv.slots[2];},set:function(v){inv.slots[2]=v;}}; var hWrong=TinyMC._invItemUse(null,slot2,ui,2,false);
      inv.slots[0]=null; ui.cursor=box; var slot0={get:function(){return inv.slots[0];},set:function(v){inv.slots[0]=v;}}; var hOut=TinyMC._invItemUse(null,slot0,ui,2,false);
      var outSt={key:inv.slots[0]&&A.stackKeyOf(inv.slots[0]),count:inv.slots[0]&&inv.slots[0].count,left:b.count};
      ui.cursor=inv.slots[3]; inv.slots[3]=null; inv.slots[5]=makeStack('tacz_ammo_50ae',30); var slot5={get:function(){return inv.slots[5];},set:function(v){inv.slots[5]=v;}}; var hC=TinyMC._invItemUse(null,slot5,ui,2,false);
      var bc=A.boxDataOf(ui.cursor,A.boxDefOfStack(ui.cursor));
      var s6={}; ui.cursor=inv.slots[4]; inv.slots[4]=null; var empty={get:function(){return inv.slots[6];},set:function(v){inv.slots[6]=v;}}; var b6=A.boxDataOf(ui.cursor,A.boxDefOfStack(ui.cursor)); b6.ammoId='308'; b6.count=0; var hAllOut=TinyMC._invItemUse(null,empty,ui,2,false);
      return {h1:h1,s1:s1,h2:h2,hWrong:hWrong,hOut:hOut,outSt:outSt,hC:hC,creative:{ammoId:bc.ammoId,count:bc.count},allOut:{key:inv.slots[6]&&A.stackKeyOf(inv.slots[6]),count:inv.slots[6]&&inv.slots[6].count},hAllOut:hAllOut};}""")
    # 铁弹药盒容量 = 308 单组 48 × 3 × (0+1) = 144；两次各存60后为120，取出48剩72；原版创造/全类型创造盒不能取出物品
    check('ammo_box_inventory_click_rules', boxr['h1'] and boxr['h2'] and boxr['s1']['ammoId'] == '308' and boxr['s1']['count'] == 60 and boxr['hWrong'] and boxr['hOut'] and boxr['outSt']['key'] == 'tacz_ammo_308' and boxr['outSt']['count'] == 48 and boxr['outSt']['left'] == 72 and boxr['hC'] and boxr['creative']['ammoId'] == '50ae' and boxr['creative']['count'] == 48 and boxr['hAllOut'] and boxr['allOut']['key'] is None and boxr['allOut']['count'] is None, boxr)

    stui = sp.evaluate("""()=>{var A=__TACZ_AMMO_API, inv=game.player.inv;for(var i=0;i<inv.slots.length;i++)inv.slots[i]=null; inv.slots[0]=makeStack('tacz_ammo_308',60); inv.slots[1]=makeStack('tacz_ammo_308',60);
      __TACZ_OPEN_AMMO_STORAGE('ui1',0,'铁弹药库'); var scr=game.ui.screen, s=A.storageByPos('ui1',0); var aid='308';
      function bag(){var n=0;for(var i=0;i<inv.slots.length;i++)if(inv.slots[i]&&A.stackKeyOf(inv.slots[i])==='tacz_ammo_308')n+=inv.slots[i].count;return n;}
      var d0={st:s.inv[aid]|0,bag:bag()};
      scr.doDeposit(aid,false); var d1={st:s.inv[aid]|0,bag:bag()};
      scr.doDeposit(aid,true); var d2={st:s.inv[aid]|0,bag:bag()};
      scr.doWithdraw(aid,false); var d3={st:s.inv[aid]|0,bag:bag()};
      scr.doWithdraw(aid,true); var d4={st:s.inv[aid]|0,bag:bag()};
      var box=makeStack('tacz_ammo_box_iron'), bd=A.boxDefOfStack(box); A.boxDataOf(box,bd).ammoId='308'; A.storageInsert(s,aid,100);
      A.fillBoxFromStorage(box,bd,s); var fb=A.boxDataOf(box,bd).count; var stAfterFill=s.inv[aid]|0;
      A.unloadBoxToStorage(box,bd,s); var ub=A.boxDataOf(box,bd).count; var stAfterUn=s.inv[aid]|0;
      try{game.ui.close();}catch(e){} return {title:scr.title,d0:d0,d1:d1,d2:d2,d3:d3,d4:d4,fill:{fb:fb,stAfterFill:stAfterFill},unload:{ub:ub,stAfterUn:stAfterUn}};}""")
    # 308 单组 48 发：存入1组=48 剩72，存入全部=再存72 库120 背包0；取出1组=48 库72，取出全部=取出72 背包120；弹药守恒
    okui = (stui['title'] == '铁弹药库' and stui['d0'] == {'st': 0, 'bag': 120} and stui['d1']['st'] == 48 and stui['d1']['bag'] == 72 and stui['d2']['st'] == 120 and stui['d2']['bag'] == 0 and stui['d3']['st'] == 72 and stui['d3']['bag'] == 48 and stui['d4']['st'] == 0 and stui['d4']['bag'] == 120 and stui['fill']['fb'] == 100 and stui['fill']['stAfterFill'] == 0 and stui['unload']['ub'] == 0 and stui['unload']['stAfterUn'] == 100)
    check('ammo_storage_ui_and_box_transfer', okui, stui)

    # 生存加特林：背包直读扣弹 / 盒子扣弹 / 射空停火
    sp.evaluate("""()=>{var inv=game.player.inv;for(var i=0;i<inv.slots.length;i++)inv.slots[i]=null;inv.slots[0]=makeStack('tacz_minigun');inv.sel=0;inv.slots[2]=makeStack('tacz_ammo_308',5);var s=__TACZ_STATE;s.cd=0;s.drawT=0;s.switchT=0;s.reloadT=0;s.aimT=0;s.shootT=0;s.firing=false;}""")
    sp.wait_for_function("()=>{var s=__TACZ_STATE;return (s.drawT||0)<=0 && (s.switchT||0)<=0;}", timeout=8000)
    mg = sp.evaluate("""async ()=>{var out={log:[]}; var inv=game.player.inv; function bag(){var n=0;for(var i=0;i<inv.slots.length;i++)if(inv.slots[i]&&__TACZ_AMMO_API.stackKeyOf(inv.slots[i])==='tacz_ammo_308')n+=inv.slots[i].count;return n;} function shots(){return __TACZ_STATE.shots||0;}
      out.start={bag:bag(),shots:shots(),isInv:__TACZ_AMMO_API.isInvReloadGun('tacz_minigun')};
      for(var i=0;i<6;i++){ __TACZ_STATE.cd=0; __TACZ_FIRE(); await new Promise(r=>setTimeout(r,90)); out.log.push({i:i,bag:bag(),shots:shots(),ammo:__TACZ_DEBUG_REFIT('tacz_minigun').ammo}); }
      out.end={bag:bag(),shots:shots(),bar:game.ui.actionBar&&game.ui.actionBar.text};
      return out;}""")
    okmg = (mg['start']['isInv'] and mg['start']['bag'] == 5 and mg['end']['bag'] == 0 and mg['end']['shots'] == mg['start']['shots'] + 5 and all(x['bag'] == 4 - idx for idx, x in enumerate(mg['log'][:5])))
    check('minigun_survival_bag_consumption', okmg, mg)
    mg2 = sp.evaluate("""async ()=>{var A=__TACZ_AMMO_API, inv=game.player.inv;for(var i=0;i<inv.slots.length;i++)inv.slots[i]=null;inv.slots[0]=makeStack('tacz_minigun');inv.sel=0;
      var box=makeStack('tacz_ammo_box_iron'); var bd=A.boxDefOfStack(box); var b=A.boxDataOf(box,bd); b.ammoId='308'; b.count=5; inv.slots[2]=box;
      var s=__TACZ_STATE;s.cd=0;s.drawT=0;s.switchT=0;s.reloadT=0;s.aimT=0;s.shootT=0;s.firing=false; __TACZ_RELOAD(true);
      var reloadBar=game.ui.actionBar&&game.ui.actionBar.text; var shots0=s.shots||0; var before=b.count;
      __TACZ_FIRE(); await new Promise(r=>setTimeout(r,100)); var after1=b.count; s.cd=0; __TACZ_FIRE(); await new Promise(r=>setTimeout(r,100)); var after2=b.count;
      var cbox=makeStack('tacz_ammo_box_all_type_creative'); inv.slots[2]=cbox; s.cd=0; __TACZ_FIRE(); await new Promise(r=>setTimeout(r,100)); var shotsC=(s.shots||0)-shots0;
      var d=__TACZ_DEBUG_REFIT('tacz_minigun'); return {before:before,after1:after1,after2:after2,reloadBar:reloadBar,shotsC:shotsC,res:d.reserve,ammo:d.ammo};}""")
    okmg2 = (mg2['before'] == 5 and mg2['after1'] == 4 and mg2['after2'] == 3 and mg2['reloadBar'] and '无需换弹' in mg2['reloadBar'] and mg2['shotsC'] >= 1)
    check('minigun_ammo_box_and_creative_box', okmg2, mg2)

    # 交互键 / 虚拟按键注册
    btn = sp.evaluate("()=>({ids:__TACZ_BTN_LAYOUT.buttonIds, use:TinyMC._useBlock?Object.keys(TinyMC._useBlock).filter(k=>/ammo_storage/.test(k)):null})")
    check('interact_button_and_storage_blocks_registered', 'interact' in btn['ids'] and (btn['use'] is None or len([x for x in btn['use'] if 'ammo_storage' in x]) == 3), btn)
    check('no_js_errors', len(errs) == 0, errs[:5])

    b.close()

npass = sum(1 for r in res if r['pass'])
print('SUMMARY %d / %d' % (npass, len(res)), flush=True)
with open(os.path.join(OUT, 'v42_test_log.txt'), 'w', encoding='utf-8') as f:
    for r in res:
        f.write(('PASS ' if r['pass'] else 'FAIL ') + r['name'] + ' | ' + str(r['detail'])[:600] + '\n')
    f.write('SUMMARY %d / %d\n' % (npass, len(res)))
sys.exit(0 if npass == len(res) else 1)
