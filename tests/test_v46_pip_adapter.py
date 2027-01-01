#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v46：导轨适配器 + 带倍率/全息瞄具时，镜内放大（PiP）必须合成在镜筒里。

背景：瞄具挂增高座后附件模型按 mount_offset 抬高，但 PiP 圆心/遮罩曾用未加偏移的
槽位几何，导致开镜后镜内放大整体偏下（旧实现实测圆心 y≈0.60，屏幕中心应为 0.5）。

判据（不依赖被测代码自证）：ADS 满镜时原版会把目镜对到屏幕中心，所以
  · PiP 圆心 y 必须 ≈ 0.5（±0.008）
  · 镜片遮罩包围盒中心必须 ≈ 圆心（±0.02）
  · 圆心 x ≈ 0.5，半径 > 0，遮罩非空

T1 ak47 + 导轨中增高座 + UH-1
T2 ak47 + 导轨高增高座 + UH-1
T3 hk_g3 + Unity 增高座 + UH-1
T4 hk416d + 导轨高增高座 + UH-1
T5 g36k + 导轨中增高座 + APM4S（另一支 PiP 瞄具）
T6 无适配器对照组（ak47 + UH-1 直装）仍居中，防止改坏常规路径
T7 全程无 JS 错误

用法: python3 tests/test_v46_pip_adapter.py [--url http://127.0.0.1:8922/index.html]
"""
import argparse

from playwright.sync_api import sync_playwright

CHROME = '/usr/local/bin/chromium'
ARGS = ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader', '--disable-dev-shm-usage']
READY = ("()=>window.game&&game.ui&&window.__TACZ_DATA_READY&&typeof LocalHost!=='undefined'"
         "&&game.state==='title'&&DB.ok")

results = []


def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))
    print(('PASS ' if ok else 'FAIL ') + name + (('  ' + str(detail)) if detail else ''))


ADS_JS = """async ({gid, ad, scope, hold})=>{
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  const S=__TACZ_STATE, g=game.player;
  for(let i=0;i<g.inv.slots.length;i++) g.inv.slots[i]=null;
  g.inv.slots[0]=makeStack(gid); g.inv.sel=0; __TACZ_DEBUG_GUN();
  for(let i=0;i<40;i++){const d=__TACZ_DEBUG_GUN(); if(d&&d.md&&d.md.luts) break; await sleep(60);}
  const ads = ad ? __TACZ_SET_ADAPTER(gid,'scope',ad) : {ok:true};
  const put = __TACZ_SET_ATT(gid,'scope',scope);
  const eff = (__TACZ_EFF_ATT(gid)||{}).scope;
  game.settings.touch=false; game.rawMouse=game.rawMouse||[false,false,false]; game.rawMouse[2]=false;
  S.drawT=0; S.switchT=0; S.inspectT=0; S.cd=0; S.aimT=0; S.aiming=false; S.aimToggle=false;
  await sleep(150);
  game.rawMouse[2]=true;
  for(let i=0;i<50;i++){ if(S.aimT>0.99 && __TACZ_PIP_INFO().got) break; await sleep(40); }
  await sleep(160);
  const p=__TACZ_PIP_INFO();
  const nm=S.scopeLensNorm||null;
  const mk=p.mask||null;
  const out={adsOk:!!(ads&&ads.ok), adsMsg:ads&&ads.msg, putOk:!!put, eff:eff,
             pip:!!p.active, got:!!p.got, draws:p.draws||0, lensAid:p.lensAid||null,
             dest: nm?{x:+nm.x.toFixed(5),y:+nm.y.toFixed(5),r:+nm.r.toFixed(5)}:null,
             mask: mk?{x:+mk.x.toFixed(5),y:+mk.y.toFixed(5),w:+mk.w.toFixed(5),h:+mk.h.toFixed(5),
                       empty:!!mk.empty,pixels:mk.pixels|0}:null,
             aimT:+(S.aimT||0), zoom:+(S.adsZoomNow||1)};
  if(!hold){ game.rawMouse[2]=false; await sleep(120); }
  out.held=!!hold;
  return out;
}"""


def mask_center(m):
    return (m['x'] + m['w'] * 0.5, m['y'] + m['h'] * 0.5) if m else (None, None)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--url', default='http://127.0.0.1:8922/index.html')
    ap.add_argument('--world', default='v46pip')
    a = ap.parse_args()

    cases = [
        ('T1', 'tacz_ak47', 'riser_rail_mid', 'sight_uh1', 'ak47+导轨中座+UH-1'),
        ('T2', 'tacz_ak47', 'riser_rail_high', 'sight_uh1', 'ak47+导轨高座+UH-1'),
        ('T3', 'tacz_hk_g3', 'riser_rail_unity', 'sight_uh1', 'hk_g3+Unity座+UH-1'),
        ('T4', 'tacz_hk416d', 'riser_rail_high', 'sight_uh1', 'hk416d+导轨高座+UH-1'),
        ('T5', 'tacz_g36k', 'riser_rail_mid', 'sight_apm4s', 'g36k+导轨中座+APM4S'),
        ('T6', 'tacz_ak47', '', 'sight_uh1', 'ak47 对照组（无适配器）'),
    ]

    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, executable_path=CHROME, args=ARGS)
        pg = b.new_page(viewport={'width': 960, 'height': 540})
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto(a.url, wait_until='domcontentloaded', timeout=120000)
        pg.wait_for_function(READY, timeout=120000)
        pg.evaluate("(w)=>{try{game.ui.close()}catch(e){};game.settings.shaders=0;"
                    "game.noLockPause=true;game.createWorld(w,'1234','creative',true);game.applySettings();}",
                    a.world)
        pg.wait_for_function("()=>game.state==='play'", timeout=60000)
        pg.wait_for_timeout(900)
        pg.evaluate("()=>{game.settings.taczScopePip=true;if(game.saveSettings)game.saveSettings();}")

        for tag, gid, ad, scope, label in cases:
            r = pg.evaluate(ADS_JS, {'gid': gid, 'ad': ad, 'scope': scope})
            dest, mask = r['dest'], r['mask']
            mcx, mcy = mask_center(mask)
            ok_base = (r['adsOk'] and r['putOk'] and r['eff'] == scope
                       and r['pip'] and r['got'] and dest and dest['r'] > 0.01)
            check(f'{tag}a {label}：适配器+瞄具生效且 PiP 起来', ok_base,
                  {k: r[k] for k in ('adsOk', 'adsMsg', 'putOk', 'eff', 'pip', 'got', 'draws', 'lensAid')})
            check(f'{tag}b {label}：PiP 圆心在屏幕中心（旧实现 0.60）',
                  bool(dest and abs(dest['y'] - 0.5) < 0.008 and abs(dest['x'] - 0.5) < 0.008),
                  dest)
            check(f'{tag}c {label}：镜片遮罩与圆心重合',
                  bool(mask and not mask['empty'] and mask['pixels'] > 500
                       and abs(mcx - dest['x']) < 0.02 and abs(mcy - dest['y']) < 0.02),
                  {'mask': mask, 'maskCenter': [mcx, mcy], 'dest': dest})

        # 证据截图：保持开镜再截（带增高座 / 直装对照）
        for gid, ad, scope, name in [
                ('tacz_ak47', 'riser_rail_mid', 'sight_uh1', 'mid'),
                ('tacz_ak47', 'riser_rail_high', 'sight_uh1', 'high'),
                ('tacz_ak47', '', 'sight_uh1', 'plain')]:
            pg.evaluate(ADS_JS, {'gid': gid, 'ad': ad, 'scope': scope, 'hold': True})
            pg.evaluate(ADS_JS, {'gid': gid, 'ad': ad, 'scope': scope, 'hold': True})
            pg.wait_for_timeout(500)
            pg.screenshot(path=f'tests/v46_pip_adapter_{name}.png')
            pg.evaluate("()=>{game.rawMouse[2]=false;}")
            pg.wait_for_timeout(250)

        check('T7 全程无 JS 错误', not errs, errs[:3])
        b.close()

    bad = [n for n, ok, _ in results if not ok]
    print('SUMMARY ' + ('PASS' if not bad else 'FAIL ' + ','.join(bad)))
    return 0 if not bad else 1


if __name__ == '__main__':
    raise SystemExit(main())