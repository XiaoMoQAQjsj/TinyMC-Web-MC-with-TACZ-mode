import os, json
from playwright.sync_api import sync_playwright
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)), 'pip_out'); os.makedirs(OUT, exist_ok=True)
URL='http://127.0.0.1:8922/index.html'
with sync_playwright() as p:
    b=p.chromium.launch(headless=True, executable_path='/usr/local/bin/chromium', args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
    page=b.new_page(viewport={'width':1280,'height':720})
    errs=[]; logs=[]
    page.on('pageerror', lambda e: errs.append('PAGEERR '+str(e)))
    page.on('console', lambda m: logs.append(m.type+' '+m.text[:200]) if m.type in ('error','warning') else None)
    page.goto(URL, wait_until='domcontentloaded', timeout=120000)
    page.wait_for_function("() => window.game && game.ui && game.ui.screen && window.__TACZ_DATA_READY", timeout=120000)
    page.wait_for_timeout(900)
    page.evaluate("()=>{try{game.ui.close()}catch(e){}; game.settings.touch=false; game.createWorld('pipsmoke','20261219','creative',true); game.ui.chat.length=0;}")
    page.wait_for_timeout(1600)
    page.evaluate("()=>{try{ if(game.ui.screen && game.ui.screen.constructor.name==='PauseScreen') game.ui.close(); }catch(e){}; game.ui.chat=[]; game.ui.toasts=[]; }")
    page.wait_for_timeout(500)
    page.evaluate("""()=>{
      var g=game,w=g.world,pl=g.player,ID=k=>BID[k];
      g.worldTime=6000; g.weather=0; g.rainTarget=0; g.weatherTimer=99999;
      function fill(x0,x1,y,z0,z1,k){ for(var x=x0;x<=x1;x++) for(var z=z0;z<=z1;z++) w.setBlock(x,y,z,ID(k),0,1); }
      fill(-11,11,179,-34,6,'smooth_stone');
      for(var z=-30;z<=2;z++){ w.setBlock(-9,180,z,ID('iron_block'),0,1); w.setBlock(9,180,z,ID('iron_block'),0,1); }
      function board(cx,cz,cy){ for(var dx=-2;dx<=2;dx++) for(var dy=-2;dy<=2;dy++){ var md=Math.max(Math.abs(dx),Math.abs(dy)); w.setBlock(cx+dx,cy+dy,cz,ID(md===2?'white_wool':(md===1?'red_wool':'gold_block')),0,1); } }
      board(0,-24,182); board(-6,-16,182); board(6,-16,182);
      var inv=pl.inv; inv.slots[0]=makeStack('tacz_ak12'); inv.slots[1]=makeStack('tacz_awm'); inv.slots[2]=makeStack('tacz_ak47');
      pl.pos=[0,180,0]; pl.vel=[0,0,0]; pl.yaw=0; pl.pitch=-0.04; pl.onGround=true;
      g.rawMouse=g.rawMouse||[false,false,false]; g.rawMouse[0]=false; g.rawMouse[2]=false;
    }""")
    page.wait_for_timeout(900)
    def equip(slot,gid,scope):
        r=page.evaluate("""({slot,gid,scope})=>{var inv=game.player.inv; game.rawMouse[2]=false; inv.sel=slot; __TACZ_DEBUG_GUN(); var ok=__TACZ_SET_ATT(gid,'scope',scope); __TACZ_DEBUG_REFIT(gid); return ok;}""", {'slot':slot,'gid':gid,'scope':scope})
        for _ in range(80):
            info=page.evaluate("(aid)=>{var i=__TACZ_ATT3D_INFO(aid); return i?{g:i.geoLoaded,t:i.texLoaded,l:i.loading}:null;}", scope)
            if info and info['g'] and info['t'] and not info['l']: break
            page.wait_for_timeout(120)
        page.wait_for_timeout(500)
        return r
    print('equip', equip(0,'tacz_ak12','scope_acog_ta31'))
    page.evaluate("()=>{ game.player.yaw=0; game.player.pitch=-0.04; game.rawMouse[2]=true; }")
    page.wait_for_timeout(1400)
    page.evaluate("()=>{ try{ if(game.ui.screen) game.ui.close(); }catch(e){}; game.ui.chat=[]; game.ui.toasts=[]; }")
    page.wait_for_timeout(200)
    st=page.evaluate("""()=>{var s=__TACZ_STATE; return {aimT:s.aimT,zoom:s.adsZoomNow,modAdsZoom:game.modAdsZoom,curFov:game.curFov,scopeNorm:s.scopeLensNorm||null,lens:s.scopeLensScreen||null,pip:{active:!!(window.__PIP&&__PIP.active)}, piOn: !(game.settings.taczScopePip===false)};}""")
    print('STATE', st)
    # expose internal PIP via debug hook? not exposed; inspect via adding debug in evaluate unavailable closure. Use screenshot.
    page.screenshot(path=OUT+'/ak_acog.png')
    print('ERR', errs[:5])
    print('LOGS', logs[:8])
    # toggle setting off via game.settings and ADS still on: should fallback
    page.evaluate("()=>{ game.settings.taczScopePip=false; }")
    page.wait_for_timeout(700)
    st2=page.evaluate("()=>{var s=__TACZ_STATE; return {aimT:s.aimT,zoom:s.adsZoomNow,modAdsZoom:game.modAdsZoom,curFov:game.curFov,scopeNorm:s.scopeLensNorm||null};}")
    print('OFF', st2)
    page.screenshot(path=OUT+'/ak_acog_off.png')
    b.close()
