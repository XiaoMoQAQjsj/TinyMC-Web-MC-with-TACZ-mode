#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v46.1：M134（reloadType=inventory）单人供弹边界测试。
判据：HUD/诊断口显示的可用备弹 == 实际能扣掉的发数；扣不到就绝不放枪。
"""
import os, sys
from playwright.sync_api import sync_playwright

URL = 'http://127.0.0.1:8922/index.html'
ARGS = ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader', '--disable-dev-shm-usage']
READY = ("()=>window.game&&game.ui&&window.__TACZ_DATA_READY&&typeof LocalHost!=='undefined'"
         "&&game.state==='title'&&DB.ok")
OUT = os.path.dirname(os.path.abspath(__file__))
res = []


def check(name, ok, detail=''):
    res.append({'name': name, 'pass': bool(ok), 'detail': detail})
    print(('PASS ' if ok else 'FAIL ') + name + (('  ' + str(detail)) if detail else ''), flush=True)


SETUP = r"""
async ({bag, box, boxCount, wrong, mode}) => {
  const sleep = t => new Promise(r => setTimeout(r, t));
  const g = game.player, S = __TACZ_STATE;
  for (let i = 0; i < g.inv.slots.length; i++) g.inv.slots[i] = null;
  g.inv.slots[0] = makeStack('tacz_minigun'); g.inv.sel = 0;
  if (bag === 'hot') g.inv.slots[1] = makeStack('tacz_ammo_308', 48);
  if (bag === 'back') g.inv.slots[20] = makeStack('tacz_ammo_308', 48);
  if (wrong) g.inv.slots[2] = makeStack('tacz_ammo_762x39', 48);
  if (box) {
    const st = makeStack(box);
    const bd = __TACZ_AMMO_API.boxDefOfStack(st);
    if (bd) { const b = __TACZ_AMMO_API.boxDataOf(st, bd); b.ammoId = '308'; b.count = (boxCount == null ? 5 : boxCount); }
    g.inv.slots[3] = st;
  }
  __TACZ_DEBUG_GUN();
  for (let i = 0; i < 30; i++) { const d = __TACZ_DEBUG_GUN(); if (d && d.md) break; await sleep(80); }
  S.drawT = 0; S.switchT = 0; S.cd = 0; S.reloadT = 0; S.firing = false; S.boltPending = false; S.boltT = 0;
  await sleep(260);
  return 1;
}"""

SHOOT = r"""
async ({ms}) => {
  const sleep = t => new Promise(r => setTimeout(r, t));
  const g = game.player, S = __TACZ_STATE;
  const cnt = () => {
    let n = 0;
    for (const s of g.inv.slots) {
      if (!s) continue;
      if (ITEMS[s.id] && ITEMS[s.id].key === 'tacz_ammo_308') n += s.count;
      if (s._taczBox && s._taczBox.ammoId === '308') n += s._taczBox.count;
    }
    return n;
  };
  const info0 = __TACZ_AMMO_INFO('tacz_minigun');
  const a0 = cnt(), s0 = S.shots | 0;
  game.settings.touch = false;
  game.rawMouse = game.rawMouse || [false, false, false];
  game.rawMouse[0] = true;
  await sleep(ms);
  game.rawMouse[0] = false;
  await sleep(220);
  const info1 = __TACZ_AMMO_INFO('tacz_minigun');
  return { a0, a1: cnt(), shots: (S.shots | 0) - s0, info0, info1,
           bar: (game.ui.actionBar && game.ui.actionBar.text) || '' };
}"""


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, executable_path='/usr/local/bin/chromium', args=ARGS)
        ctx = b.new_context(viewport={'width': 900, 'height': 500})
        pg = ctx.new_page()
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto(URL, wait_until='domcontentloaded', timeout=120000)
        pg.wait_for_function(READY, timeout=120000)
        pg.evaluate("""async()=>{try{game.ui.close()}catch(e){};game.noLockPause=true;game.settings.renderDist=2;
          await game.createWorld('M134AMMO','31415926','survival',false,{cheats:true,structures:false});
          const t0=performance.now(); while(game.state!=='play'&&performance.now()-t0<60000) await new Promise(r=>setTimeout(r,100));}""")
        pg.wait_for_timeout(1000)

        # T1 热键栏 .308
        pg.evaluate(SETUP, {'bag': 'hot', 'box': None, 'wrong': False, 'mode': 'survival'})
        r = pg.evaluate(SHOOT, {'ms': 800})
        check('T1a 热键栏备弹逐发消耗', r['a1'] == r['a0'] - r['shots'] and r['shots'] > 0, r)
        check('T1b 诊断口 available 与实际一致', r['info1']['available'] == r['a1'] and r['info0']['needItem'] == 'tacz_ammo_308',
              {'available': r['info1']['available'], 'bag': r['a1']})

        # T2 背包深处（第 20 格）
        pg.evaluate(SETUP, {'bag': 'back', 'box': None, 'wrong': False, 'mode': 'survival'})
        r2 = pg.evaluate(SHOOT, {'ms': 800})
        check('T2 背包深处备弹同样消耗', r2['a1'] == r2['a0'] - r2['shots'] and r2['shots'] > 0, r2)

        # T3 铁弹药盒 5 发
        pg.evaluate(SETUP, {'bag': None, 'box': 'tacz_ammo_box_iron', 'boxCount': 5, 'wrong': False, 'mode': 'survival'})
        r3 = pg.evaluate(SHOOT, {'ms': 2000})
        check('T3 弹药盒逐发扣数且打空停火', r3['shots'] == 5 and r3['a1'] == 0, r3)

        # T4 只有错弹种（7.62x39）
        pg.evaluate(SETUP, {'bag': None, 'box': None, 'wrong': True, 'mode': 'survival'})
        r4 = pg.evaluate(SHOOT, {'ms': 700})
        check('T4 错弹种不放枪', r4['shots'] == 0 and r4['a1'] == r4['a0'], r4)
        check('T4b 提示写明需要 .308 且指出弹种不对',
              ('需要' in r4['bar'] and ('弹种不对' in r4['bar'] or '7.62' in r4['bar'])), r4['bar'])
        check('T4c 错弹种时诊断口 available=0', r4['info1']['available'] == 0 and r4['info1']['bagRounds'] == 0,
              r4['info1'])

        # T5 完全没弹
        pg.evaluate(SETUP, {'bag': None, 'box': None, 'wrong': False, 'mode': 'survival'})
        r5 = pg.evaluate(SHOOT, {'ms': 600})
        check('T5 没弹不放枪且有提示', r5['shots'] == 0 and '需要' in r5['bar'], {'shots': r5['shots'], 'bar': r5['bar']})

        # T6 生存 + 创造弹药盒（原版无限供弹）：能打，但盒子数不减，诊断口标 infinite
        pg.evaluate(SETUP, {'bag': None, 'box': 'tacz_ammo_box_creative', 'boxCount': 0, 'wrong': False, 'mode': 'survival'})
        r6 = pg.evaluate(SHOOT, {'ms': 700})
        check('T6 创造弹药盒在生存可无限供弹且不扣数',
              r6['shots'] > 0 and r6['a1'] == r6['a0'] and r6['info1']['infiniteBoxes'] >= 1, r6)
        hud6 = pg.evaluate("()=>{try{return __TACZ_AMMO_INFO('tacz_minigun').available}catch(e){return -1}}")
        check('T6b 创造盒时 HUD 备弹按 ∞ 显示', hud6 == 99999, {'available': hud6})

        # T7 创造模式：按原版不扣弹
        pg.evaluate("()=>{game.mode='creative';}")
        pg.wait_for_timeout(300)
        pg.evaluate(SETUP, {'bag': 'hot', 'box': None, 'wrong': False, 'mode': 'creative'})
        r7 = pg.evaluate(SHOOT, {'ms': 700})
        check('T7 创造模式不扣背包', r7['shots'] > 0 and r7['a1'] == r7['a0'] and r7['info1']['creative'], r7)
        pg.evaluate("()=>{game.mode='survival';}")
        pg.wait_for_timeout(200)

        # T8 精确 N 发：给 7 发，按住只打 7 发，第 8 发干火
        pg.evaluate(SETUP, {'bag': None, 'box': None, 'wrong': False, 'mode': 'survival'})
        pg.evaluate("""()=>{const g=game.player; g.inv.slots[1]=makeStack('tacz_ammo_308',7);}""")
        r8 = pg.evaluate(SHOOT, {'ms': 1600})
        check('T8 7 发备弹只打 7 发', r8['shots'] == 7 and r8['a1'] == 0, r8)

        check('T9 无 JS 报错', len(errs) == 0, errs[:4])
        b.close()

    npass = sum(1 for x in res if x['pass'])
    print('SUMMARY %d / %d' % (npass, len(res)), flush=True)
    with open(os.path.join(OUT, 'v46_m134_ammo_log.txt'), 'w', encoding='utf-8') as f:
        for x in res:
            f.write(('PASS ' if x['pass'] else 'FAIL ') + x['name'] + ' | ' + str(x['detail'])[:800] + '\n')
        f.write('SUMMARY %d / %d\n' % (npass, len(res)))
    sys.exit(0 if npass == len(res) else 1)


main()