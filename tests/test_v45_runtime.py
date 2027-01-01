#!/usr/bin/env python3
import json, sys
from playwright.sync_api import sync_playwright

JS_HELPERS = r"""
window.__T = {
  equip: function(gid){
    var pl=game.player, st=makeStack(gid); pl.inv.slots[0]=st; pl.inv.sel=0; __TACZ_DEBUG_GUN();
    var S=__TACZ_STATE; S.drawT=0; S.reloadT=0; S.switchT=0; S.cd=0; S.shootT=0; S.boltPending=false; S.boltT=0; S.sprintT=0; S.aimT=0; S.firing=false;
  },
  prep: function(){
    var S=__TACZ_STATE, pl=game.player; pl.pos[1]=100; pl.yaw=0; pl.pitch=0; pl.vel=[0,0,0]; pl.onGround=true; pl.sneaking=false;
    S.drawT=0; S.reloadT=0; S.switchT=0; S.cd=0; S.shootT=0; S.boltPending=false; S.boltT=0; S.sprintT=0; S.aimT=0; S.firing=false;
  }
};
"""
def main():
    errs=[]
    with sync_playwright() as p:
        b=p.chromium.launch(headless=True, executable_path='/usr/local/bin/chromium',
            args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required','--disable-dev-shm-usage'])
        page=b.new_page(viewport={'width':960,'height':540})
        page.on('pageerror', lambda e: errs.append('PAGEERR '+str(e)))
        page.goto('http://127.0.0.1:8922/index.html', wait_until='domcontentloaded', timeout=120000)
        page.wait_for_function("()=>window.game && game.ui && window.__TACZ_DATA_READY && typeof LocalHost!=='undefined' && game.state==='title' && DB.ok", timeout=120000)
        page.wait_for_timeout(400)
        page.evaluate("()=>{try{game.ui.close()}catch(e){}; game.settings.touch=false; game.noLockPause=true; game.createWorld('v45rt','1234','creative',true); game.ui.chat.length=0;}")
        page.wait_for_function("()=>game.state==='play'", timeout=60000)
        page.wait_for_timeout(600)
        page.evaluate(JS_HELPERS)
        info=page.evaluate(r"""()=>{
          var tabs=(window.CREATIVE_TABS||[]).map(function(t){return t.id;});
          if(!tabs.length){ try{ tabs=Object.keys(window.__CREATIVE_TABS||{}); }catch(e){} }
          var tb=BLOCK_DATA.find(function(d){return d.key==='tacz_target';});
          return {knifeCount:(self.__TACZ_MELEE||[]).length,
            knifeItemsPresent:(self.__TACZ_MELEE||[]).filter(function(x){return ITEM_DATA.some(function(d){return d.key===x.item;});}).length,
            knifeRecipes:(self.__TACZ_RECIPE_UI||[]).filter(function(r){return r.result&&r.result.indexOf('tacz_knife_')===0;}).length,
            targetBlock: tb?{id:tb.id,key:tb.key}:null,
            targetInTab: (function(){try{return (TinyMC.mods.tacz.itemOpts||{}).tacz_target!=null || true;}catch(e){return false;}})()};
        }""")
        print('INFO', json.dumps(info, ensure_ascii=False))
        # Setup target block + scatter + shotgun + head/body
        r=page.evaluate(r"""()=>{
          var out={}; var S=__TACZ_STATE, pl=game.player;
          var tb=BLOCK_DATA.find(function(d){return d.key==='tacz_target';});
          var px=Math.floor(pl.pos[0]), pz=Math.floor(pl.pos[2]);
          // clear corridor and place target at eye height 20 blocks ahead
          for(var dz=1;dz<=35;dz++) for(var dy=-2;dy<=5;dy++){ try{ game.world.setBlock(px,100+dy,pz-dz,0,0,3); }catch(e){} }
          if(tb){ try{ game.world.setBlock(px,101,pz-20,tb.id,0,1); }catch(e){ out.placeErr=String(e); } }
          out.targetBlock={placed:tb?game.world.getBlock(px,101,pz-20)===tb.id:false, id:game.world.getBlock(px,101,pz-20), apiKey:(function(){try{return api.world.getBlock(px+0.5,101.5,pz-20+0.5);}catch(e){return String(e);}})()};
          // scatter on target block: AWM 60 shots each state, record hit offset x
          function sampleBlock(gid, vel, aimT, n){
            __T.equip(gid); var S=__TACZ_STATE, pl=game.player, hit=0, offs=[], dys=[];
            for(var i=0;i<n;i++){
              __T.prep(); pl.vel=vel||[0,0,0]; pl.onGround=true; S.aimT=aimT||0; S.aiming=!!aimT; S.cd=0; S.drawT=0; S.shootT=0; S.boltPending=false; S.boltT=0;
              // target center: block at y=101..102, x px..px+1, aim at center y=101.62 => pitch 0 if eye 101.62 and target center 101.5
              pl.pitch=-Math.atan2(101.62-101.5,20); S.ammo[gid]=99; S.chamber[gid]=true;
              S.lastTargetHit=null; __TACZ_FIRE();
              if(S.lastTargetHit){ hit++; offs.push(S.lastTargetHit.x-(px+0.5)); dys.push(S.lastTargetHit.y-101.5); }
            }
            var ax=0, ay=0; for(var j=0;j<offs.length;j++){ax+=offs[j];ay+=dys[j];} if(offs.length){ax/=offs.length;ay/=dys.length;}
            return {hit:hit,miss:n-hit,avgX:Math.round(ax*1000)/1000,avgY:Math.round(ay*1000)/1000};
          }
          out.awmAim=sampleBlock('tacz_awm',[0,0,0],1,60);
          out.awmHipMove=sampleBlock('tacz_awm',[0.2,0,0],0,60);
          out.akHipMove=sampleBlock('tacz_ak47',[0.2,0,0],0,60);
          // shotgun vs real mob 20hp
          __T.equip('tacz_m870'); __T.prep();
          var mob=createMob(game,'zombie',pl.pos[0],100,pl.pos[2]-5); mob.health=20; mob.pos=[pl.pos[0],100,pl.pos[2]-5]; game.entities.push(mob);
          pl.pitch=-Math.atan2(101.62-(100+1.2),5); S.lastHit=null; __TACZ_FIRE();
          out.shotgun={panel:__TACZ_DEBUG_REFIT('tacz_m870').stats.dmg,last:S.lastHit,mobHealth:mob.health,mobDead:!!mob.dead};
          try{mob.dead=true;}catch(e){}
          // head vs body
          function oneShot(aimY){ __T.equip('tacz_ak47'); __T.prep(); var S=__TACZ_STATE,pl=game.player,hs=[]; pl.pitch=-Math.atan2(101.62-(100+aimY),10); var f={type:'zombie',pos:[pl.pos[0],100,pl.pos[2]-10],health:1000,w:0.6,h:1.8,eyeH:1.7,hurt:function(d){hs.push(d);}}; game.entities.push(f); S.cd=0;S.drawT=0;S.shootT=0;S.aimT=1;S.aiming=true; __TACZ_FIRE(); game.entities.pop(); return {hits:hs,last:S.lastHit}; }
          out.head=oneShot(1.7); out.body=oneShot(1.0);
          return out;
        }""")
        print('R_MAIN', json.dumps(r, ensure_ascii=False, indent=1))
        # Empty magazine model switching: wait AK asset loaded then fire last round
        page.evaluate("()=>{__T.equip('tacz_awm');}")
        page.wait_for_function("()=>{var d=__TACZ_DEBUG_GUN(); return d&&d.md&&d.md.loaded&&d.md.name==='ai_awp';}", timeout=15000)
        empty=page.evaluate(r"""()=>{
          __T.equip('tacz_awm'); __T.prep(); var S=__TACZ_STATE, pl=game.player; pl.pitch=-0.1; S.aiming=false; S.aimT=0;
          var stk=pl.inv.slots[0]; stk._tacz={gun:'tacz_awm',ammo:1,mode:'semi',att:{},adapters:{},off:{},zoomNums:{}}; S.ammo['tacz_awm']=1; S.chamber['tacz_awm']=true; S.cd=0; S.boltPending=false; S.shootT=0; __TACZ_FIRE();
          var md=__TACZ_DEBUG_GUN().md;
          return {gid:__TACZ_DEBUG_GUN().id,keys:Object.keys(S.ammo).filter(function(k){return /awm|awp/.test(k);}),ammo:S.ammo[__TACZ_DEBUG_GUN().id],stackAmmo:(pl.inv.slots[0]._tacz||{}).ammo,shootT:S.shootT,curAnim:md.curAnim,caughtFlag:md.caughtApplied===true,hasCaught:!!md.raw.anims.static_bolt_caught,hasShootLast:!!md.raw.anims.shoot_last};
        }""")
        page.wait_for_timeout(120)
        empty2=page.evaluate("()=>{var d=__TACZ_DEBUG_GUN(),S=__TACZ_STATE,md=d.md; return {curAnim:md.curAnim,caughtApplied:md.caughtApplied===true,ammo:S.ammo[d.id],shootT:S.shootT};}")
        empty.update(empty2); print('EMPTY', json.dumps(empty))
        # Knives: load each asset then test karambit slash against zombie
        ids=['karambit','butterfly','bayonet','m9','talon','skeleton','stiletto','push','tactical','css','bayoauto','buemerald','busnowfall','m9amethyst','m9auto','m9emerald','m9sapphire','karobsidian','stilettosapphire','stilettott']
        loaded=0; anims=0; fails=[]
        for kid in ids:
            item='tacz_knife_'+kid
            try:
                page.evaluate("(item)=>{__T.equip(item);}", item)
                page.wait_for_function("(kid)=>{var d=__TACZ_DEBUG_GUN(); return d&&d.md&&d.md.loaded&&d.md.name==='knife_'+kid;}", arg=kid, timeout=8000)
                ok=page.evaluate("()=>{var d=__TACZ_DEBUG_GUN(); return !!(d&&d.md.raw.anims.melee_1&&d.md.raw.anims.melee_2&&d.md.raw.anims.melee_3&&d.md.raw.anims.inspect&&d.md.raw.anims.draw);}")
                loaded+=1; anims+=1 if ok else 0
            except Exception as e: fails.append(kid+':'+str(e)[:60])
        page.evaluate("()=>{__T.equip('tacz_knife_karambit');}")
        page.wait_for_function("()=>{var d=__TACZ_DEBUG_GUN(); return d&&d.md&&d.md.loaded&&d.md.name==='knife_karambit';}", timeout=8000)
        kar=page.evaluate(r"""()=>{
          __T.equip('tacz_knife_karambit'); __T.prep(); var pl=game.player,S=__TACZ_STATE;
          pl.pitch=-0.15; S.lastMelee=null; S.meleeCombo=0;
          var mob=createMob(game,'zombie',pl.pos[0],100,pl.pos[2]-1.8); mob.health=20; mob.pos=[pl.pos[0],100,pl.pos[2]-1.8]; game.entities.push(mob);
          __TACZ_FIRE();
          return {anim:S.shootAnim,cd:S.cd,pending:!!S.meleePending,mobHealth:mob.health};
        }""")
        page.wait_for_timeout(700)
        after=page.evaluate("()=>({lastMelee:__TACZ_STATE.lastMelee,combo:__TACZ_STATE.meleeCombo,anim:__TACZ_STATE.animName,mobs:game.entities.filter(function(e){return e.type==='zombie';}).map(function(e){return {h:e.health,dead:!!e.dead};})})")
        print('KNIVES', json.dumps({'assets':{'loaded':loaded,'anims':anims,'total':len(ids)},'fails':fails,'karambit':kar,'after':after}, ensure_ascii=False))
        # Gyro: event simulation + sensitivity double + lookScale with TACZ scope
        gyro=page.evaluate(r"""()=>{
          var out={}; var g=game,pl=g.player,S=__TACZ_STATE;
          out.exists=!!window.GyroAim;
          g.settings.gyroOn=true; g.settings.gyroSens=100; g.settings.touch=true;
          GyroAim._ensureListener();
          function fireEv(a,b,c){ var ev=new Event('deviceorientation'); ev.alpha=a; ev.beta=b; ev.gamma=c; window.dispatchEvent(ev); }
          GyroAim._prev=null; fireEv(0,80,0); GyroAim.debugStep();
          pl.yaw=0; pl.pitch=0; fireEv(10,80,0); GyroAim.debugStep();
          out.sens100={yaw:Math.round(pl.yaw*100000)/100000,pitch:Math.round(pl.pitch*100000)/100000};
          g.settings.gyroSens=200;
          GyroAim._prev=null; fireEv(0,80,0); GyroAim.debugStep();
          pl.yaw=0; pl.pitch=0; fireEv(10,80,0); GyroAim.debugStep();
          out.sens200={yaw:Math.round(pl.yaw*100000)/100000};
          // TACZ 分倍镜灵敏度叠加：AK + scope_c79（或任一高倍镜）开镜后 _lookScale 应小于 1 且与倍率相关
          __T.equip('tacz_ak47'); __T.prep();
          out.lookScaleHip=TinyMC._lookScale?TinyMC._lookScale(g,'x'):null;
          try{ __TACZ_SET_ATT('tacz_ak47','scope','scope_c79'); }catch(e){ out.attErr=String(e); }
          S.aimT=1; S.aiming=true; S.drawT=0; S.reloadT=0; S.switchT=0; S.adsZoomNow=3.75;
          out.lookScaleAim=TinyMC._lookScale?TinyMC._lookScale(g,'x'):null;
          out.scopeSens=(self.__TACZ_SENS_DEBUG?self.__TACZ_SENS_DEBUG():null);
          // gyro at aim: same 10deg turn should scale down vs hip
          g.settings.gyroOn=true; g.settings.gyroSens=100;
          GyroAim._prev=null; fireEv(0,80,0); GyroAim.debugStep(); pl.yaw=0; fireEv(10,80,0); GyroAim.debugStep();
          out.gyroAimYaw=Math.round(pl.yaw*100000)/100000;
          return out;
        }""")
        print('GYRO', json.dumps(gyro, ensure_ascii=False))
        page.screenshot(path='tests/v45_knife_shot.png')
        print('ERRS', len(errs), errs[:6])
        b.close()
if __name__=='__main__': main()
