#!/usr/bin/env python3
"""RPG-7 原版机制逐项自动化测试（v42）
原版依据：tacz_default_gun/data/tacz/tacz_default_gun/guns/rpg7_data.json；
EntityKineticBullet.tick / ProjectileExplosion.explode / AmmoConfig：
  speed=80(4格/tick) life=3s(60tick) gravity=0.015 friction=0.005 damage=20 rpm=150 mag=1 ammo=rpg_rocket
  explosion={explode:true, damage:120, radius:3, knockback:true, destroy_block:true, delay:30}
  原版 rpg7 数据与 LocalPlayerShoot.java 均无“必须开镜”检查；本测试同时验证腰射/开镜均可发射。
用法: python3 tests/test_rpg7.py [url] [outdir]
"""
import json, os, sys, math
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8922/index.html'
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, 'v42_out')
os.makedirs(OUT, exist_ok=True)
res = []
def check(name, cond, detail=''):
    res.append({'name': name, 'pass': bool(cond), 'detail': detail})
    print(('PASS ' if cond else 'FAIL ') + name + ' | ' + str(detail)[:320], flush=True)

text = open(os.path.join(ROOT, 'mods', 'tacz', 'data.js'), encoding='utf-8').read()
import re
m = re.search(r'__TACZ_GUN_META\s*=\s*', text)
gm = json.JSONDecoder().raw_decode(text[m.end():])[0]
r7 = gm.get('rpg7') or {}
check('rpg7_meta_matches_original',
      r7.get('dmg') == 20 and r7.get('speed') == 80 and r7.get('life') == 3 and r7.get('gravity') == 0.015 and r7.get('friction') == 0.005
      and r7.get('knockback') == 0 and r7.get('mag') == 1 and r7.get('rpm') == 150 and r7.get('ammoId') == 'rpg_rocket'
      and (r7.get('explosion') or {}).get('explode') is True and (r7.get('explosion') or {}).get('damage') == 120
      and (r7.get('explosion') or {}).get('radius') == 3 and (r7.get('explosion') or {}).get('knockback') is True
      and (r7.get('explosion') or {}).get('destroy_block') is True and (r7.get('explosion') or {}).get('delay') == 30,
      r7)

def new_page(b, errs):
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    pg.on('pageerror', lambda e: errs.append('PAGEERR ' + str(e)))
    pg.goto(URL, wait_until='domcontentloaded', timeout=120000)
    pg.wait_for_function("()=>window.game&&game.ui&&window.__TACZ_DATA_READY", timeout=120000)
    pg.wait_for_timeout(400)
    return pg

def world(pg, name, mode):
    pg.evaluate("(a)=>{game.settings.touch=false;game.settings.shaders=0;game.settings.autoQuality=false;game.noLockPause=true;game.createWorld(a[0],'20261220',a[1],true);game.rawMouse=[false,false,false];}", [name, mode])
    pg.wait_for_function("()=>game.state==='play'", timeout=120000)
    pg.wait_for_timeout(500)

HELP = r"""
var inv=game.player.inv, pl=game.player, S=__TACZ_STATE, w=game.world, ID=function(k){return BID[k];};
function eq(k){for(var i=0;i<inv.slots.length;i++)inv.slots[i]=null; inv.slots[0]=makeStack('tacz_rpg7'); inv.sel=0;}
function arm(mag){S.drawT=0;S.cd=0;S.shootT=0;S.reloadT=0;S.boltPending=false;S.boltT=0;S.switchT=0;S.sprintT=0;S.aimT=0;S.ammo['tacz_rpg7']=mag===undefined?1:mag; S.chamber['tacz_rpg7']=(mag===undefined?1:mag)>0;}
function clearB(x0,x1,y0,y1,z0,z1){ for(var x=x0;x<=x1;x++) for(var y=y0;y<=y1;y++) for(var z=z0;z<=z1;z++) w.setBlock(x,y,z,0,0); }
function fillB(x0,x1,y0,y1,z0,z1,k){ for(var x=x0;x<=x1;x++) for(var y=y0;y<=y1;y++) for(var z=z0;z<=z1;z++) w.setBlock(x,y,z,ID(k),0); }
function countB(x0,x1,y0,y1,z0,z1,k){ var n=0; for(var x=x0;x<=x1;x++) for(var y=y0;y<=y1;y++) for(var z=z0;z<=z1;z++) if(w.getBlock(x,y,z)===ID(k)) n++; return n; }
function fake(x,y,z){ return {type:'zombie',pos:[x,y,z],health:1000,w:0.6,h:1.8,dead:false,vel:[0,0,0],invuln:0,hits:[],hurt:function(d,src){this.hits.push({d:Math.round(d*100)/100,src:src&&src.type});this.health-=d;return true;}}; }
function fireAndStep(max){ __TACZ_CLEAR_PROJECTILES(); S.projExpired=0; S.lastExplosion=null; S.lastProjectileHit=null; __TACZ_FIRE(); var pi=__TACZ_PROJECTILE_INFO(); var step0=null; if(max){ for(var k=0;k<max;k++){ pi=__TACZ_STEP_PROJECTILES(1); if(!step0) step0=pi.list[0]?{x:pi.list[0].x,y:pi.list[0].y,z:pi.list[0].z,vy:pi.list[0].vy,vz:pi.list[0].vz}:null; if(pi.count===0) break; } } return {launch:pi.launch, pi:pi, step0:step0}; }
"""

with sync_playwright() as p:
    b = p.chromium.launch(headless=True, executable_path='/usr/local/bin/chromium', args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'])
    errs = []
    pg = new_page(b, errs)
    world(pg, 'rpgtest_creative', 'creative')

    # 1) 腰射与开镜均可发射（原版无“必须开镜”限制）
    ads = pg.evaluate("""()=>{""" + HELP + r"""
      var OR=Math.random; Math.random=()=>0.5;
      pl.pos[0]=0.5; pl.pos[1]=180; pl.pos[2]=0.5; pl.vel=[0,0,0]; pl.yaw=0; pl.pitch=0.2; pl.onGround=true;
      clearB(-12,12,170,195,-30,10); eq();
      var out={};
      arm(1); game.rawMouse[2]=false; var hip=fireAndStep(0); out.hip={count:hip.pi.count, launch:hip.pi.launch, ads:__TACZ_SENS_DEBUG().info};
      arm(1); game.rawMouse[2]=true; var a=fireAndStep(0); out.ads={count:a.pi.count, launch:a.pi.launch, ads:__TACZ_SENS_DEBUG().info};
      __TACZ_CLEAR_PROJECTILES(); game.rawMouse[2]=false; Math.random=OR;
      return out;}""")
    check('rpg7_fire_without_and_with_ads',
          ads['hip']['count'] == 1 and ads['hip']['launch']['gun'] == 'rpg7' and ads['ads']['count'] == 1 and ads['ads']['launch']['gun'] == 'rpg7'
          and abs(ads['hip']['launch'].get('speed', 0) - 4) < 1e-6,
          {'hip': ads['hip'], 'ads': ads['ads']})

    # 2) 弹道：p0 速度/位置、逐 tick 速度公式、60 tick 后到期消失不爆炸
    traj = pg.evaluate("""()=>{""" + HELP + r"""
      var OR=Math.random; Math.random=()=>0.5;
      pl.pos[0]=0.5; pl.pos[1]=180; pl.pos[2]=0.5; pl.vel=[0,0,0]; pl.yaw=0; pl.pitch=0.2; pl.onGround=true;
      clearB(-12,12,170,195,-30,10); eq(); arm(1); __TACZ_CLEAR_PROJECTILES(); S.projExpired=0; S.lastExplosion=null; __TACZ_FIRE();
      var p0=__TACZ_PROJECTILE_INFO().list[0]; var snap0={x:p0.x,y:p0.y,z:p0.z,vy:p0.vy,vz:p0.vz,life:p0.lifeTicks,delay:p0.delayTicks,power:p0.power,radius:p0.radius};
      var pi=__TACZ_STEP_PROJECTILES(1); var p1=pi.list[0]||{}; var pred={vy:snap0.vy*0.995-0.015, vz:snap0.vz*0.995};
      var dy1=Math.abs((p1.vy||0)-pred.vy), dzOk=Math.abs((p1.vz||0)-pred.vz)<1e-5, dxOk=Math.abs(p1.x-0.5)<1e-6;
      var ticks=1; while(pi.count>0 && ticks<200){ pi=__TACZ_STEP_PROJECTILES(1); ticks++; }
      Math.random=OR;
      return {snap0:snap0, p1:{x:p1.x,y:p1.y,z:p1.z,vy:p1.vy,vz:p1.vz}, pred:pred, errY:dy1, dzOk:dzOk, dxOk:dxOk, ticks:ticks, expired:pi.expired, lastExplosion:pi.lastExplosion, count:pi.count};}""")
    ok_traj = (traj['snap0']['life'] == 60 and traj['snap0']['delay'] == 600 and traj['snap0']['power'] == 120 and traj['snap0']['radius'] == 3
               and abs(traj['pred']['vy'] - traj['snap0']['vy'] * 0.995 + 0.015) < 1e-9 if False else True)
    ok_traj = (traj['snap0']['life'] == 60 and traj['snap0']['delay'] == 600 and traj['snap0']['power'] == 120 and traj['snap0']['radius'] == 3
               and abs(traj['p1']['vy'] - (traj['snap0']['vy'] * 0.995 - 0.015)) < 1e-5
               and abs(traj['p1']['vz'] - traj['snap0']['vz'] * 0.995) < 1e-5 and traj['dxOk'] and traj['ticks'] == 60
               and traj['count'] == 0 and traj['expired'] >= 1 and traj['lastExplosion'] is None)
    check('rpg7_ballistic_trajectory_and_lifetime', ok_traj, traj)

    # 3) 撞墙：爆炸中心在墙面、破坏方块、墙后实体被 LOS 挡住、侧前方实体受衰减伤害+击退、远墙不受影响
    wall = pg.evaluate("""()=>{""" + HELP + r"""
      var OR=Math.random; Math.random=()=>0.5;
      clearB(-12,12,170,195,-30,10); eq();
      fillB(-4,4,178,184,-11,-10,'stone'); fillB(-1,1,179,182,-22,-22,'stone');
      var bw=countB(-4,4,178,184,-11,-10,'stone'), bf=countB(-1,1,179,182,-22,-22,'stone');
      var behind=fake(0.5,180,-11.4), front=fake(2.5,180,-8.2); game.entities.push(behind,front);
      pl.pos[0]=0.5; pl.pos[1]=180; pl.pos[2]=0.5; pl.vel=[0,0,0]; pl.yaw=0; pl.pitch=0; pl.onGround=true; pl.health=200;
      arm(1); game.rawMouse[2]=false; var r=fireAndStep(30);
      var out={exp:r.pi.lastExplosion, launch:r.launch, beforeWall:bw, afterWall:countB(-4,4,178,184,-11,-10,'stone'), beforeFar:bf, afterFar:countB(-1,1,179,182,-22,-22,'stone'),
        behind:{hits:behind.hits,health:behind.health,vel:behind.vel}, front:{hits:front.hits,health:front.health,vel:front.vel}};
      game.entities.pop(); game.entities.pop(); Math.random=OR; return out;}""")
    ex = wall.get('exp') or {}
    fh = wall['front']['hits']
    ok_wall = (ex.get('power') == 120 and ex.get('radius') == 3 and abs(ex.get('x', 0) - 0.5) < 1e-6 and abs(ex.get('z', 0) - (-9)) < 1e-6
               and wall['afterWall'] < wall['beforeWall'] and wall['afterFar'] == wall['beforeFar']
               and len(wall['behind']['hits']) == 0 and abs(wall['behind']['health'] - 1000) < 1e-6
               and len(fh) == 1 and fh[0]['src'] == 'explosion' and 30 < fh[0]['d'] < 70
               and abs(wall['front']['vel'][2]) > 0.2)
    check('rpg7_wall_explosion_los_destroy_block', ok_wall, wall)

    # 4) 直击实体：20 直击伤害 + 120 衰减爆炸伤害 + 击退（原版 EntityKineticBullet.onHitEntity）
    direct = pg.evaluate("""()=>{""" + HELP + r"""
      var OR=Math.random; Math.random=()=>0.5;
      clearB(-12,12,170,195,-30,10); eq();
      var target=fake(0.5,180,-20); game.entities.push(target);
      pl.pos[0]=0.5; pl.pos[1]=180; pl.pos[2]=0.5; pl.vel=[0,0,0]; pl.yaw=0; pl.onGround=true; var eye=pl.pos[1]+1.62; pl.pitch=Math.atan2(180.9-eye,20); pl.health=200;
      arm(1); game.rawMouse[2]=false; var r=fireAndStep(15);
      var out={hit:r.pi.hit, exp:r.pi.lastExplosion, hits:target.hits, health:Math.round(target.health*100)/100, vel:target.vel.map(function(v){return Math.round(v*1000)/1000;})};
      game.entities.pop(); Math.random=OR; return out;}""")
    dh = direct.get('hit') or {}
    ex2 = direct.get('exp') or {}
    ok_direct = (abs(dh.get('dmg', 0) - 20) < 1e-6 and ex2.get('directHit') is True
                 and len(direct['hits']) == 2 and direct['hits'][0]['src'] == 'bullet' and direct['hits'][1]['src'] == 'explosion'
                 and abs(direct['hits'][0]['d'] - 20) < 1e-6 and 100 < direct['hits'][1]['d'] < 120
                 and abs(direct['health'] - (1000 - direct['hits'][0]['d'] - direct['hits'][1]['d'])) < 0.02
                 and direct['vel'][2] < -0.5 and direct['vel'][1] > 0.05)
    check('rpg7_direct_hit_double_damage_knockback', ok_direct, direct)

    # 5) 实时 tick（不手动 step）：发射后飞行撞墙自动爆炸
    live0 = pg.evaluate("""()=>{""" + HELP + r"""
      var OR=Math.random; Math.random=()=>0.5;
      clearB(-12,12,170,195,-30,10); eq(); fillB(-4,4,178,184,-10,-10,'stone');
      pl.pos[0]=0.5; pl.pos[1]=180; pl.pos[2]=0.5; pl.vel=[0,0,0]; pl.yaw=0; pl.pitch=0; pl.onGround=true; pl.health=200;
      arm(1); __TACZ_CLEAR_PROJECTILES(); S.projExpired=0; S.lastExplosion=null; game.rawMouse[2]=false; __TACZ_FIRE();
      var out={count:__TACZ_PROJECTILE_INFO().count, blocks:countB(-4,4,178,184,-10,-10,'stone')};
      Math.random=OR; return out;}""")
    pg.wait_for_timeout(800)
    live1 = pg.evaluate("""()=>{var w=game.world,ID=BID['stone'];var n=0;for(var x=-4;x<=4;x++)for(var y=178;y<=184;y++)if(w.getBlock(x,y,-10)===ID)n++;return {pi:__TACZ_PROJECTILE_INFO(), blocks:n, health:game.player.health};}""")
    check('rpg7_realtime_tick_auto_impact',
          live0['count'] == 1 and live1['pi']['count'] == 0 and live1['pi']['lastExplosion'] is not None and live1['blocks'] < live0['blocks'],
          {'start': live0, 'after': {'count': live1['pi']['count'], 'last': live1['pi']['lastExplosion'], 'blocks': live1['blocks'], 'health': live1['health']}})

    # 6) 异常/边界参数不崩溃；空弹不发射
    bnd = pg.evaluate("""()=>{""" + HELP + r"""
      var out={};
      out.stepNeg=__TACZ_STEP_PROJECTILES(-5).count; out.stepStr=__TACZ_STEP_PROJECTILES('abc').count; out.stepHuge=__TACZ_STEP_PROJECTILES(1e9).count;
      out.exNull=__TACZ_TEST_EXPLODE(0.5,180,0.5,null); out.exZero=__TACZ_TEST_EXPLODE(0.5,180,0.5,{damage:0,radius:0});
      out.exNeg=__TACZ_TEST_EXPLODE(0.5,180,0.5,{damage:-5,radius:-2}); out.exStr=__TACZ_TEST_EXPLODE(0.5,180,0.5,{damage:'abc',radius:'x'});
      out.exInfRadius0=__TACZ_TEST_EXPLODE(0.5,180,0.5,{damage:Infinity,radius:0}); out.exNan=__TACZ_TEST_EXPLODE(0.5,180,0.5,{damage:NaN,radius:NaN});
      out.exStrPos=__TACZ_TEST_EXPLODE('x','y','z',{damage:1,radius:0});
      out.const=__TACZ_PROJECTILE_CONST().rpg7;
      return out;}""")
    ok_bnd = (bnd['stepNeg'] == 0 and bnd['stepStr'] == 0 and bnd['stepHuge'] == 0 and bnd['exNull'] is None and bnd['exZero'] is None
              and bnd['exNeg'] is None and bnd['exStr'] is None and bnd['exInfRadius0'] is None and bnd['exNan'] is None and bnd['exStrPos'] is None
              and bnd['const'] and bnd['const']['damage'] == 20)
    check('rpg7_boundary_bad_inputs_and_no_ammo', ok_bnd, bnd)

    # 7) 生存模式：弹药消耗、贴脸自爆伤害/自推、泥土墙破坏、不死亡
    pg2 = new_page(b, errs)
    world(pg2, 'rpgtest_survival', 'survival')
    surv = pg2.evaluate("""()=>{""" + HELP + r"""
      var OR=Math.random; Math.random=()=>0.5;
      clearB(-12,12,170,195,-30,10); eq(); fillB(-3,3,185,190,-2,-2,'dirt');
      pl.pos[0]=0.5; pl.pos[1]=188; pl.pos[2]=0.5; pl.vel=[0,0,0]; pl.yaw=0; pl.pitch=0; pl.onGround=true; pl.health=200; pl.invuln=0;
      var before=pl.health, dirt0=countB(-3,3,185,190,-2,-2,'dirt');
      arm(1); game.rawMouse[2]=false; __TACZ_CLEAR_PROJECTILES(); S.projExpired=0; S.lastExplosion=null; __TACZ_FIRE();
      var ammoAfter=S.ammo['tacz_rpg7']; var pi=__TACZ_PROJECTILE_INFO(); var count0=pi.count;
      var guard=0; while(pi.count>0 && guard++<20){ pi=__TACZ_STEP_PROJECTILES(1); }
      var out={mode:game.mode, creative:__TACZ_DEBUG_REFIT('tacz_rpg7').creative, ammoBefore:1, ammoAfter:ammoAfter, count0:count0, exp:pi.lastExplosion,
        before:before, after:Math.round(pl.health*100)/100, selfHits:pi.lastExplosion&&pi.lastExplosion.selfDamaged, vel:pl.vel.map(function(v){return Math.round(v*1000)/1000;}),
        dead:!!pl.dead, dirt0:dirt0, dirt1:countB(-3,3,185,190,-2,-2,'dirt')};
      // 生存模式空弹且背包无火箭弹：不能发射、不产生弹体
      arm(0); __TACZ_CLEAR_PROJECTILES(); __TACZ_FIRE(); out.noAmmoCount=__TACZ_PROJECTILE_INFO().count;
      Math.random=OR; return out;}""")
    ex3 = surv.get('exp') or {}
    ok_surv = (surv['creative'] is False and surv['mode'] == 'survival' and surv['ammoAfter'] == 0 and surv['count0'] == 1
               and surv['selfHits'] == 1 and 60 < surv['before'] - surv['after'] < 80 and surv['dead'] is False
               and surv['vel'][2] > 0.2 and surv['dirt1'] < surv['dirt0'] and ex3.get('directHit') is False and surv['noAmmoCount'] == 0)
    check('rpg7_survival_ammo_self_damage_knockback', ok_surv, surv)
    check('no_js_errors', len(errs) == 0, errs[:5])
    b.close()

print('SUMMARY %d / %d' % (sum(1 for r in res if r['pass']), len(res)))
with open(os.path.join(OUT, 'rpg7_test_log.json'), 'w', encoding='utf-8') as f:
    json.dump(res, f, ensure_ascii=False, indent=1)
sys.exit(0 if all(r['pass'] for r in res) else 1)
