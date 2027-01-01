#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v46 新增/修复项自动化回归：
T1 CS2 每把刀音效不同（draw/inspect/melee_2 来自原版 sound_effects）
T2 检视音效按时间轴播放（>=2 个 cue，且实际发声）
T3 检视途中攻击可打断（inspectT 归零，不再续播）
T4 游戏总音量作用于 TACZ 音效（总线增益跟随，0 = 静音）
T5 触控按住开火同时拖动 = 压枪（持续开火 + pitch 变化 + 弹药减少）
T6 冲刺（按住 W）时开火不被吞（取消冲刺并立即出弹）

用法: python3 tests/test_v46_fixes.py [--url http://127.0.0.1:8922/index.html]
"""
import argparse
import json
import sys

from playwright.sync_api import sync_playwright

CHROME = '/usr/local/bin/chromium'
ARGS = ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader', '--disable-dev-shm-usage',
        '--autoplay-policy=no-user-gesture-required']
READY = ("()=>window.game&&game.ui&&window.__TACZ_DATA_READY&&typeof LocalHost!=='undefined'"
         "&&game.state==='title'&&DB.ok")

results = []


def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))
    print(('PASS ' if ok else 'FAIL ') + name + (('  ' + str(detail)) if detail else ''))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--url', default='http://127.0.0.1:8922/index.html')
    ap.add_argument('--world', default='v46test')
    a = ap.parse_args()

    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, executable_path=CHROME, args=ARGS)
        pg = b.new_page(viewport={'width': 960, 'height': 540}, has_touch=True)
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto(a.url, wait_until='domcontentloaded', timeout=120000)
        pg.wait_for_function(READY, timeout=120000)
        pg.evaluate("(w)=>{try{game.ui.close()}catch(e){};game.settings.touch=true;game.settings.shaders=0;"
                    "game.noLockPause=true;game.createWorld(w,'1234','creative',true);game.applySettings();}",
                    a.world)
        pg.wait_for_function("()=>game.state==='play'", timeout=60000)
        pg.wait_for_timeout(1000)

        # ---------- T1 每把刀音效 ----------
        r = pg.evaluate("""()=>{
          const m=window.__TACZ_SND_MAP||{}, tl=window.__TACZ_SND_TL||{};
          const pick=(k)=>({draw:m[k]&&m[k].draw, insp:m[k]&&m[k].inspect,
                            melee2:(tl[k]&&tl[k].melee_2||[]).map(c=>c[1]), cues:(tl[k]&&tl[k].inspect||[]).length});
          return {karambit:pick('knife_karambit'), butterfly:pick('knife_butterfly'),
                  push:pick('knife_push'), stiletto:pick('knife_stiletto'), bayonet:pick('knife_bayonet')};
        }""")
        draws = {k: v['draw'] for k, v in r.items()}
        check('T1a 三角洲/CS2 刀 draw 音效按刀区分', len(set(draws.values())) >= 3, draws)
        check('T1b 蝶刀 draw = bknife_draw02', r['butterfly']['draw'].endswith('bknife_draw02.ogg'), r['butterfly']['draw'])
        check('T1c 爪子刀 melee_2 = knife_slash2',
              any(p.endswith('knife_slash2.ogg') for p in r['karambit']['melee2']), r['karambit']['melee2'])
        check('T1d 检视 cue 数 >=2', all(v['cues'] >= 2 for v in r.values()), {k: v['cues'] for k, v in r.items()})

        # ---------- T2 检视时间轴 ----------
        r = pg.evaluate("""async ()=>{
          const sleep=ms=>new Promise(r=>setTimeout(r,ms));
          const gid='tacz_knife_stiletto';
          game.player.inv.slots[0]=makeStack(gid); game.player.inv.sel=0; __TACZ_DEBUG_GUN();
          for(let i=0;i<40;i++){const g=__TACZ_DEBUG_GUN(); if(g&&g.md&&g.md.luts) break; await sleep(80);}
          const S=__TACZ_STATE; S.drawT=0; S.switchT=0; S.inspectT=0; await sleep(150);
          __TACZ_SND_CLEAR_LOG(); __TACZ_INSPECT(); await sleep(4200);
          const log=__TACZ_SND_LOG(300);
          return {cues:log.filter(e=>e.kind==='timeline_cue').map(e=>e.tSec),
                  start:log.filter(e=>e.kind==='timeline_start').map(e=>e.cues),
                  okCues:log.filter(e=>e.kind==='timeline_cue'&&e.ok).length};
        }""")
        check('T2 检视音效沿时间轴多次播放', len(r['cues']) >= 2 and r['okCues'] >= 2, r)

        # ---------- T3 攻击打断检视 ----------
        r = pg.evaluate("""async ()=>{
          const sleep=ms=>new Promise(r=>setTimeout(r,ms));
          const S=__TACZ_STATE;
          __TACZ_INSPECT(); await sleep(500);
          const before=S.inspectT;
          __TACZ_FIRE(); await sleep(1400);
          return {before:before, after:S.inspectT, anim:S.animName, shootT:S.shootT};
        }""")
        check('T3 攻击立即打断检视且不续播',
              r['before'] > 1 and r['after'] == 0 and r['anim'] != 'inspect', r)

        # ---------- T4 总音量 ----------
        r = pg.evaluate("""async ()=>{
          const sleep=ms=>new Promise(r=>setTimeout(r,ms));
          game.settings.volume=1; game.applySettings(); await sleep(80);
          const a=__TACZ_SND_DEBUG();
          game.settings.volume=0.35; game.applySettings(); await sleep(80);
          const c=__TACZ_SND_DEBUG();
          game.settings.volume=0; game.applySettings(); await sleep(80);
          const z=__TACZ_SND_DEBUG();
          game.settings.volume=1; game.applySettings();
          return {one:a.master, mid:c.master, zero:z.master, mv:[a.mv,c.mv,z.mv]};
        }""")
        check('T4 总音量驱动 TACZ 总线（1 / 0.35 / 0）',
              abs(r['one'] - 1) < 0.01 and abs(r['mid'] - 0.35) < 0.01 and abs(r['zero']) < 0.01, r)

        # ---------- T5 触控按住开火 + 拖动压枪 ----------
        r = pg.evaluate("""async ()=>{
          const sleep=ms=>new Promise(r=>setTimeout(r,ms));
          const pl=game.player; pl.inv.slots[0]=makeStack('tacz_ak47'); pl.inv.sel=0; __TACZ_DEBUG_GUN();
          for(let i=0;i<40;i++){const g=__TACZ_DEBUG_GUN(); if(g&&g.md&&g.md.luts) break; await sleep(80);}
          const S=__TACZ_STATE; S.drawT=0; S.switchT=0; S.inspectT=0; S.cd=0; await sleep(250);
          const fire=(__TACZ_BTN||[]).find(b=>b.id==='fire');
          if(!fire) return {err:'fire button missing'};
          const c=game.ui.canvas||game.ui.ctx.canvas, rc=c.getBoundingClientRect();
          const uw=game.ui.width||480, uh=game.ui.height||270;
          const x=rc.left+fire.x/uw*rc.width, y=rc.top+fire.y/uh*rc.height;
          const pe=(t,cx,cy)=>window.dispatchEvent(new PointerEvent(t,{pointerId:11,pointerType:'touch',
              isPrimary:true,clientX:cx,clientY:cy,bubbles:true,cancelable:true,button:0,buttons:1}));
          const yaw0=pl.yaw, pitch0=pl.pitch, ammo0=S.ammo['tacz_ak47'];
          pe('pointerdown',x,y); await sleep(120);
          const firing0=!!S.firing;
          for(let k=1;k<=8;k++){ pe('pointermove',x,y+k*12); await sleep(30); }
          await sleep(120);
          const out={firing0:firing0, firing1:!!S.firing, dpitch:+(pl.pitch-pitch0).toFixed(4),
                     dyaw:+(pl.yaw-yaw0).toFixed(4), shots:ammo0-S.ammo['tacz_ak47']};
          pe('pointerup',x,y+96); await sleep(120);
          out.firing2=!!S.firing;
          return out;
        }""")
        check('T5a 按住开火持续射击', r.get('firing0') and r.get('firing1') and r.get('shots', 0) > 0, r)
        check('T5b 开火中拖动改变俯仰（压枪）', abs(r.get('dpitch', 0)) > 0.05, r.get('dpitch'))
        check('T5c 松手停止开火', r.get('firing2') is False, r)

        # ---------- T6 冲刺开火 ----------
        r = pg.evaluate("""async ()=>{
          const sleep=ms=>new Promise(r=>setTimeout(r,ms));
          const pl=game.player, S=__TACZ_STATE;
          S.ammo['tacz_ak47']=30; S.cd=0; S.shootT=0; S.drawT=0; S.switchT=0;
          pl.sprinting=true; pl.sprintT=1; S.sprintT=1;
          const before=S.ammo['tacz_ak47'];
          __TACZ_FIRE(); await sleep(120);
          return {before:before, after:S.ammo['tacz_ak47'], sprintT:S.sprintT, sprinting:!!pl.sprinting};
        }""")
        check('T6 冲刺中开火立即取消冲刺并出弹',
              r['after'] < r['before'] and abs(r['sprintT']) < 1e-6, r)

        check('T7 无 JS 运行时错误', len(errs) == 0, errs[:2])
        b.close()

    bad = [n for n, ok, _ in results if not ok]
    print('\n== %d/%d 通过 ==' % (len(results) - len(bad), len(results)))
    if bad:
        print('失败项:', bad)
        sys.exit(1)


if __name__ == '__main__':
    main()