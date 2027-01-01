import os, json, time
from playwright.sync_api import sync_playwright
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)), 'pip_out'); os.makedirs(OUT, exist_ok=True)
URL='http://127.0.0.1:8922/index.html'
with sync_playwright() as p:
    b=p.chromium.launch(headless=True, executable_path='/usr/local/bin/chromium', args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
    page=b.new_page(viewport={'width':1280,'height':720})
    errs=[]; logs=[]
    page.on('pageerror', lambda e: errs.append('PAGEERR '+str(e)))
    page.on('console', lambda m: logs.append(m.type+' '+m.text[:240]) if ('PIP' in m.text or m.type=='error') else None)
    page.goto(URL, wait_until='domcontentloaded', timeout=120000)
    page.wait_for_function("() => window.game && game.ui && game.ui.screen && window.__TACZ_DATA_READY", timeout=120000)
    page.wait_for_timeout(900)
    page.evaluate("()=>{try{game.ui.close()}catch(e){}; game.settings.touch=false; game.createWorld('pipfx','20261219','creative',true); game.ui.chat.length=0;}")
    page.wait_for_timeout(1500)
    page.evaluate("()=>{try{ if(game.ui.screen && game.ui.screen.constructor.name==='PauseScreen') game.ui.close(); }catch(e){}; game.ui.chat=[]; game.ui.toasts=[]; }")
    page.wait_for_timeout(500)
    page.evaluate("""()=>{
      var g=game,w=g.world,pl=g.player,ID=k=>BID[k];
      g.worldTime=6000; g.weather=0; g.rainTarget=0; g.weatherTimer=99999;
      for(var x=-11;x<=11;x++) for(var z=-34;z<=6;z++) w.setBlock(x,179,z,ID('smooth_stone'),0,1);
      function board(cx,cz,cy){ for(var dx=-2;dx<=2;dx++) for(var dy=-2;dy<=2;dy++){ var md=Math.max(Math.abs(dx),Math.abs(dy)); w.setBlock(cx+dx,cy+dy,cz,ID(md===2?'white_wool':(md===1?'red_wool':'gold_block')),0,1); } }
      board(0,-24,182); board(-6,-16,182); board(6,-16,182);
      var inv=pl.inv; inv.slots[0]=makeStack('tacz_ak12'); inv.slots[1]=makeStack('tacz_awm'); inv.slots[2]=makeStack('tacz_ak47');
      pl.pos=[0,180,0]; pl.vel=[0,0,0]; pl.yaw=0; pl.pitch=-0.04; pl.onGround=true;
      g.rawMouse=g.rawMouse||[false,false,false]; g.rawMouse[0]=false; g.rawMouse[2]=false;
    }""")
    page.wait_for_timeout(800)
    # settings list check
    print('SETTINGS', page.evaluate("()=>{var L=TinyMC.modSettingsList(); var e=L.filter(x=>/TACZ/.test(x.title||''))[0]; return e?{title:e.title,buttons:(e.buttons||[]).map(b=>({label:typeof b.label==='function'?b.label():b.label})),sliders:(e.sliders||[]).length}:null;}"))
    # equip AK ACOG
    page.evaluate("()=>{var inv=game.player.inv; inv.sel=0; __TACZ_DEBUG_GUN(); __TACZ_SET_ATT('tacz_ak12','scope','scope_acog_ta31'); __TACZ_DEBUG_REFIT('tacz_ak12');}")
    for _ in range(80):
        i=page.evaluate("()=>{var i=__TACZ_ATT3D_INFO('scope_acog_ta31'); return i?{g:i.geoLoaded,t:i.texLoaded,l:i.loading}:null;}")
        if i and i['g'] and i['t'] and not i['l']: break
        page.wait_for_timeout(120)
    page.wait_for_timeout(500)
    page.evaluate("()=>{game.settings.shaders=2;}")
    page.wait_for_timeout(1500)
    page.evaluate("()=>{ game.rawMouse[2]=true; }")
    page.wait_for_timeout(1800)
    page.evaluate("()=>{ try{ if(game.ui.screen) game.ui.close(); }catch(e){}; game.ui.chat=[]; game.ui.toasts=[]; }")
    page.wait_for_timeout(200)
    print('FXSTATE', page.evaluate("()=>{var s=__TACZ_STATE; return {dx:s.aimT,zoom:s.adsZoomNow,modAdsZoom:game.modAdsZoom,curFov:game.curFov,shaders:game.settings.shaders,fxOk:!!(game.renderer.fx&&game.renderer.fx.ok),histOK:game.renderer.fx&&game.renderer.fx.histOK};}"))
    page.screenshot(path=OUT+'/ak_acog_fx2.png')
    # toggle off via settings button onClick (simulate UI entry)
    page.evaluate("()=>{ var L=TinyMC.modSettingsList(); var e=L.filter(x=>/TACZ/.test(x.title||''))[0]; (e.buttons||[]).filter(b=>/镜内放大/.test(typeof b.label==='function'?b.label():b.label))[0].onClick({game:game}); return game.settings.taczScopePip; }")
    page.wait_for_timeout(1000)
    print('TOGGLE_OFF', page.evaluate("()=>({pip:game.settings.taczScopePip,modAdsZoom:game.modAdsZoom,curFov:game.curFov})"))
    page.screenshot(path=OUT+'/ak_acog_fx2_off.png')
    page.evaluate("()=>{ game.rawMouse[2]=false; }")
    page.wait_for_timeout(800)
    page.evaluate("()=>{ game.settings.taczScopePip=true; game.settings.shaders=0; game.rawMouse[2]=true; }")
    page.wait_for_timeout(1600)
    page.screenshot(path=OUT+'/ak_acog_on2.png')
    print('ERR', errs[:5]); print('LOGS', logs[:10])
    b.close()
