#!/usr/bin/env python3
import json
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
 b=p.chromium.launch(headless=True,executable_path='/usr/local/bin/chromium',args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required','--disable-dev-shm-usage'])
 page=b.new_page(viewport={'width':960,'height':540}); errs=[]; page.on('pageerror',lambda e:errs.append(str(e)))
 page.goto('http://127.0.0.1:8922/index.html',wait_until='domcontentloaded',timeout=120000)
 page.wait_for_function("()=>window.game&&game.ui&&window.__TACZ_DATA_READY&&typeof LocalHost!=='undefined'&&game.state==='title'&&DB.ok",timeout=120000)
 page.wait_for_timeout(300)
 page.evaluate("()=>{try{game.ui.close()}catch(e){};game.settings.touch=false;game.settings.shaders=0;game.noLockPause=true;game.createWorld('v45tabs','1234','creative',true);}")
 page.wait_for_function("()=>game.state==='play'",timeout=60000); page.wait_for_timeout(600)
 r=page.evaluate("""()=>{game.ui.open(new CreativeScreen(game));var s=game.ui.screen;var tabs=s.tabs();
  var out={tacz:[],pages:s.pages()};
  for(var i=0;i<tabs.length;i++){var id=tabs[i].id||'';if(id.indexOf('tacz:')!==0)continue;
    s.setPage(s.tabPage(i));s.setTab(i);out.tacz.push({name:tabs[i].name,items:s.items.length,shown:s.tabShown(i),page:s.tabPage(i),first:s.items.slice(0,3).map(function(x){return x&&x.id;})});}
  var melee=tabs.findIndex(function(t){return (t.id||'').indexOf('tacz:melee')===0;}); out.meleeIdx=melee;
  if(melee>=0){s.setPage(s.tabPage(melee));s.setTab(melee);out.meleeItems=s.items.map(function(x){return ITEMS[x.id]&&ITEMS[x.id].key;}).filter(Boolean);out.meleeShown=s.tabShown(melee);}
  var rpg=tabs.findIndex(function(t){return t.name==='其他';}); if(rpg>=0){s.setPage(s.tabPage(rpg));s.setTab(rpg);out.targetInOther=s.items.some(function(x){return ITEMS[x.id]&&ITEMS[x.id].key==='tacz_target';});}
  // recipe ui contains knife recipes
  out.knifeRecipes=(self.__TACZ_RECIPE_UI||[]).filter(function(r){return r.result&&r.result.indexOf('tacz_knife_')===0;}).length;
  out.knifeRecipeSample=(self.__TACZ_RECIPE_UI||[]).find(function(r){return r.result==='tacz_knife_karambit';});
  return out;}""")
 print('TABS',json.dumps(r,ensure_ascii=False))
 print('PASS' if (len(r['tacz'])==12 and any(x['name']=='近战武器' and x['items']==20 and x['shown'] for x in r['tacz']) and r.get('meleeShown') and len(r.get('meleeItems',[]))==20 and r.get('targetInOther') and r['knifeRecipes']==20 and not errs) else 'FAIL', errs[:3])
 b.close()
