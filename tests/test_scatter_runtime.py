#!/usr/bin/env python3
"""原版散射/距离伤害/多弹丸/爆头/穿透/跑射延迟实测（确定性随机）。"""
import json, sys
from playwright.sync_api import sync_playwright

def main():
    errs = []
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, executable_path='/usr/local/bin/chromium',
                              args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        page = b.new_page(viewport={'width': 960, 'height': 540})
        page.on('pageerror', lambda e: errs.append('PAGEERR ' + str(e)))
        page.goto('http://127.0.0.1:8922/index.html', wait_until='domcontentloaded', timeout=120000)
        page.wait_for_function("() => window.game && game.ui && game.ui.screen", timeout=120000)
        page.wait_for_timeout(1000)
        page.evaluate("()=>{ try{game.ui.close()}catch(e){}; game.settings.touch=false; game.noLockPause=true; game.createWorld('scatter36','1234','creative',true); game.ui.chat.length=0; }")
        page.wait_for_function("()=>game.state==='play'", timeout=60000)
        page.wait_for_timeout(500)
        r = page.evaluate("""()=>{
          var OR=Math.random; Math.random=()=>0.5;
          var out={};
          function equip(gid){ var st=makeStack(gid); game.player.inv.slots[0]=st; game.player.inv.sel=0; __TACZ_DEBUG_GUN(); var S=__TACZ_STATE; S.drawT=0; S.reloadT=0; S.cd=0; S.shootT=0; S.boltPending=false; S.boltT=0; S.aimT=0; return __TACZ_DEBUG_REFIT(gid).stats; }
          function fireAt(dist,w,h,aimY,opts){
            opts=opts||{};
            var S=__TACZ_STATE, pl=game.player;
            pl.pos[1]=100; pl.yaw=0; pl.pitch=0; pl.onGround=true;
            if(opts.vel!=null) pl.vel=opts.vel; else pl.vel=[0,0,0];
            pl.sneaking=!!opts.sneak;
            if(opts.air!=null) pl.onGround=!opts.air;
            var px=pl.pos[0], pz=pl.pos[2], hits=[];
            var fake={type:'zombie',pos:[px,opts.y!=null?opts.y:100,pz-dist],health:1000,w:w,h:h,hurt:function(d){hits.push(d);}};
            game.entities.push(fake);
            var eyeY=pl.pos[1]+1.62; pl.pitch=-Math.atan2(eyeY-((opts.y!=null?opts.y:100)+aimY),dist);
            S.drawT=0; S.reloadT=0; S.cd=0; S.shootT=0; S.boltPending=false; S.boltT=0;
            if(opts.aimT!=null) S.aimT=opts.aimT;
            __TACZ_FIRE();
            game.entities.pop();
            return {hits:hits,last:S.lastHit};
          }
          equip('tacz_ak47');
          out.stand=fireAt(20,1,2,1.0).last;
          out.move=fireAt(20,1,2,1.0,{vel:[0.2,0,0]}).last;
          out.sneak=fireAt(20,1,2,1.0,{sneak:true}).last;
          out.aim=fireAt(20,1,2,1.0,{aimT:1}).last;
          out.airStand=fireAt(20,1,2,1.0,{air:true}).last;
          out.airMove=fireAt(20,1,2,1.0,{air:true,vel:[0.2,0,0]}).last;
          out.d20=fireAt(20,1,2,1.0).hits[0];
          out.d40=fireAt(40,1,4,1.0).hits[0];
          out.d70=fireAt(70,1,4,1.0).hits[0];
          out.head=fireAt(20,1,2,1.72).hits[0];
          // M870 pellets
          equip('tacz_m870'); var sm=__TACZ_DEBUG_REFIT('tacz_m870').stats; var sg=fireAt(10,2,3,1.5);
          out.shotgun={panel:sm.dmg,count:sg.hits.length,sum:Math.round(sg.hits.reduce((a,b)=>a+b,0)*100)/100};
          // AWM pierce: two aligned targets
          equip('tacz_awm'); var S=__TACZ_STATE, pl=game.player, px=pl.pos[0], pz=pl.pos[2]; pl.pos[1]=100; pl.yaw=0; pl.vel=[0,0,0]; pl.sneaking=false; pl.onGround=true;
          var h1=[],h2=[]; var f1={type:'zombie',pos:[px,100,pz-15],health:1000,w:1,h:2,hurt:function(d){h1.push(d);}}; var f2={type:'zombie',pos:[px,100,pz-25],health:1000,w:1,h:2,hurt:function(d){h2.push(d);}};
          game.entities.push(f1,f2); pl.pitch=-Math.atan2(101.62-101.0,15); S.drawT=0;S.cd=0;S.shootT=0;S.boltPending=false; S.aimT=0; __TACZ_FIRE(); game.entities.pop(); game.entities.pop();
          out.pierce={n1:h1.length,n2:h2.length};
          // attachment modifiers
          equip('tacz_ak47'); var b0=__TACZ_DEBUG_REFIT('tacz_ak47').stats;
          __TACZ_SET_ATT('tacz_ak47','muzzle','muzzle_brake_cyclone_d2'); __TACZ_SET_ATT('tacz_ak47','scope','scope_c79'); __TACZ_SET_ATT('tacz_ak47','stock','stock_sba3');
          var b1=__TACZ_DEBUG_REFIT('tacz_ak47').stats;
          out.attBase={hip:b0.hip,move:b0.moveInacc,sneak:b0.sneak,lie:b0.lieInacc,aim:b0.aimInacc};
          out.attMod={hip:b1.hip,move:b1.moveInacc,sneak:b1.sneak,lie:b1.lieInacc,aim:b1.aimInacc};
          Math.random=OR;
          return out;
        }""")
        print(json.dumps(r, ensure_ascii=False, indent=1))
        checks = [
            ('stand_inacc', r['stand']['inaccuracy'] == 4.5 and r['stand']['state'] == 'stand'),
            ('move_inacc', r['move']['inaccuracy'] == 5 and r['move']['state'] == 'move'),
            ('sneak_inacc', r['sneak']['inaccuracy'] == 2.5 and r['sneak']['state'] == 'sneak'),
            ('aim_inacc', r['aim']['inaccuracy'] == 0.15 and r['aim']['state'] == 'aim'),
            ('air_stand', r['airStand']['inaccuracy'] == 4.5 and r['airStand']['state'] == 'stand'),
            ('air_move', r['airMove']['inaccuracy'] == 5 and r['airMove']['state'] == 'move'),
            ('distance_falloff', r['d20'] == 9 and r['d40'] == 7.5 and r['d70'] == 6),
            ('headshot', r['head'] == 13.5),
            ('shotgun_total', r['shotgun']['count'] == 9 and r['shotgun']['sum'] == r['shotgun']['panel'] == 36),
            ('pierce_two_targets', r['pierce']['n1'] == 1 and r['pierce']['n2'] == 1),
            ('att_spread_mods', all(abs(r['attMod'][k] - r['attBase'][k]) > 1e-6 for k in r['attBase'])),
            ('no_js_errors', len(errs) == 0),
        ]
        ok = True
        for name, good in checks:
            print(('PASS ' if good else 'FAIL ') + name); ok = ok and good
        # sprint lock: sprint_time 内禁止开火，计时结束后恢复（同一帧内设置并触发，避免慢渲染下计时先衰减完）
        rsp = page.evaluate("()=>{var S=__TACZ_STATE;game.player.sprinting=false;S.drawT=0;S.cd=0;S.shootT=0;S.reloadT=0;S.boltPending=false;S.aimT=0;S.sprintT=0.2;var a0=S.ammo['tacz_ak47'];__TACZ_FIRE();return {a0:a0,a1:S.ammo['tacz_ak47']};}")
        a0, a1 = rsp['a0'], rsp['a1']
        try:
            page.wait_for_function("()=>{var S=__TACZ_STATE;return (S.sprintT||0)<=0.0001 && (S.switchT||0)<=0.0001 && (S.drawT||0)<=0.0001 && (S.boltT||0)<=0.0001 && (S.inspectT||0)<=0.0001 && (S.cd||0)<=0.0001 && (S.reloadT||0)<=0.0001;}", timeout=4000)
        except Exception as e:
            print('sprint decay wait failed', str(e)[:120])
        stt = page.evaluate("()=>({sprintT:__TACZ_STATE.sprintT,cd:__TACZ_STATE.cd,reloadT:__TACZ_STATE.reloadT,switchT:__TACZ_STATE.switchT,drawT:__TACZ_STATE.drawT,boltT:__TACZ_STATE.boltT,inspectT:__TACZ_STATE.inspectT})")
        page.evaluate("()=>{ __TACZ_FIRE(); }")
        a2 = page.evaluate("()=>__TACZ_STATE.ammo['tacz_ak47']")
        good = (a1 == a0 and a2 == a0 - 1)
        print(('PASS ' if good else 'FAIL ') + 'sprint_delay ' + json.dumps({'a0': a0, 'a1': a1, 'a2': a2, 'stt': stt}))
        ok = ok and good
        b.close()
        return 0 if ok else 1

if __name__ == '__main__':
    sys.exit(main())
