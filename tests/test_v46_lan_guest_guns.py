#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v46：联机客机上的 TACZ 必须在跑（客机 tick/hud/按键不能是死的）。

根因：modapi 的 live() 把 p2pGuest 整段排除，客机上模组 tick 从不触发 —— 枪不开火、
不消耗背包备弹、动画/音效全无。用户反馈的「M134 生存无法使用、无法消耗背包备弹」即此。

T1 客人 tick 在跑（__TACZ_STATE.t 会涨）
T2 客人 M134 开火并消耗背包 .308（射击前后差 = 实际消耗）
T3 客人 AK47 半自动点射消耗备弹
T4 客机生存模式判定正确（不是创造，不能白嫖子弹）
T5 客人打完停火后不再掉弹
T6 房主侧帧率/状态正常，无 JS 错误
"""
import json
import time

from playwright.sync_api import sync_playwright

CH = '/usr/local/bin/chromium'
ARGS = ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader', '--disable-dev-shm-usage',
        '--autoplay-policy=no-user-gesture-required']
READY = ("()=>window.game&&game.ui&&window.__TACZ_DATA_READY&&typeof LocalHost!=='undefined'"
         "&&game.state==='title'&&DB.ok")
res = []


def check(n, ok, d=''):
    res.append((n, bool(ok)))
    print(('PASS ' if ok else 'FAIL ') + n + (('  ' + str(d)) if d else ''))


GIVE = r"""(gid)=>{ const g=game.player;
  for(let i=0;i<g.inv.slots.length;i++) g.inv.slots[i]=null;
  g.inv.slots[0]=makeStack(gid); g.inv.slots[1]=makeStack('tacz_ammo_308',48);
  g.inv.slots[2]=makeStack('tacz_ammo_762x39',48); g.inv.sel=0; __TACZ_DEBUG_GUN(); return 1; }"""

HOLD = r"""async ({ms, gid, ammo, useMag})=>{
  const sleep=t=>new Promise(r=>setTimeout(r,ms));
  const S=__TACZ_STATE, g=game.player;
  const cnt=(k)=>{let n=0;for(const s of g.inv.slots){if(s&&ITEMS[s.id]&&ITEMS[s.id].key===k)n+=s.count;}return n;};
  const key = ammo;
  const mag0=useMag?(S.ammo[gid]|0):0;
  const b={ammo:cnt(key), shots:S.shots, t:S.t, mag:mag0};
  S.drawT=0; S.switchT=0; S.cd=0;
  game.settings.touch=false; game.rawMouse=game.rawMouse||[false,false,false]; game.rawMouse[0]=true;
  await sleep(ms); game.rawMouse[0]=false; await sleep(200);
  const a={ammo:cnt(key), shots:S.shots, t:S.t, mag:useMag?(S.ammo[gid]|0):0};
  return {before:b, after:a, used:b.ammo-a.ammo, magUsed:b.mag-a.mag, shots:a.shots-b.shots, mode:game.mode,
          bar:game.ui.actionBar&&game.ui.actionBar.text};
}"""


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, executable_path=CH, args=ARGS)
        errs = []
        hc = b.new_context(viewport={'width': 900, 'height': 500})
        gc = b.new_context(viewport={'width': 900, 'height': 500})
        host, guest = hc.new_page(), gc.new_page()
        for pg, w in ((host, 'h'), (guest, 'g')):
            pg.on('pageerror', lambda e, w=w: errs.append(w + ':' + str(e)))
            pg.goto('http://127.0.0.1:8922/index.html', wait_until='domcontentloaded', timeout=120000)
            pg.wait_for_function(READY, timeout=120000)

        host.evaluate("""async()=>{try{game.ui.close()}catch(e){};game.noLockPause=true;game.settings.renderDist=2;
          await game.createWorld('GUNLAN','24681357','survival',false,{cheats:true,structures:false});
          const t0=performance.now(); while(game.state!=='play'&&performance.now()-t0<60000) await new Promise(r=>setTimeout(r,100));}""")
        code = 'G' + str(int(time.time() * 1000))[-7:]
        host.evaluate("""async(code)=>{const h=new LocalHost(game,code);await h.open();game.p2pHost=h;return 1;}""", code)
        guest.evaluate("(code)=>{game.settings.renderDist=2;joinLocalRoom(game,code,null);return 1;}", code)
        ok = False
        t0 = time.time()
        while time.time() - t0 < 90:
            st = guest.evaluate("()=>({s:game.state,g:!!game.p2pGuest&&game.p2pGuest.state})")
            if st.get('s') == 'play' and st.get('g') == 'joined':
                ok = True
                break
            guest.wait_for_timeout(300)
        check('T0 客人加入房间', ok, st)

        # T1 客机模组 tick
        t1 = guest.evaluate("()=>__TACZ_STATE.t")
        guest.wait_for_timeout(1000)
        t2 = guest.evaluate("()=>__TACZ_STATE.t")
        check('T1 客机 TACZ tick 在跑（live() 已放行 p2pGuest）', t2 > t1 + 0.2, {'t1': t1, 't2': t2})

        # T2 M134 消耗背包 .308
        guest.evaluate(GIVE, 'tacz_minigun')
        guest.wait_for_timeout(500)
        r2 = guest.evaluate(HOLD, {'ms': 900, 'gid': 'tacz_minigun', 'ammo': 'tacz_ammo_308'})
        check('T2 客人 M134 开火并消耗背包 .308', r2['shots'] > 5 and r2['used'] == r2['shots'], r2)

        # T3 AK47 点射
        guest.evaluate(GIVE, 'tacz_ak47')
        guest.wait_for_timeout(500)
        r3 = guest.evaluate(HOLD, {'ms': 900, 'gid': 'tacz_ak47', 'ammo': 'tacz_ammo_762x39', 'useMag': True})
        check('T3 客人 AK47 开火（弹匣真的在掉）', r3['shots'] >= 1 and r3['magUsed'] == r3['shots'], r3)

        # T4 客机生存判定
        mode = guest.evaluate("()=>({mode:game.mode, creative:!!(game.player.mode==='creative'||game.mode==='creative')})")
        check('T4 客机是生存模式（不能白嫖子弹）', mode['mode'] == 'survival' and not mode['creative'], mode)

        # T5 停火后不再掉弹
        a = guest.evaluate("()=>{const g=game.player;let n=0;for(const s of g.inv.slots){if(s&&ITEMS[s.id]&&ITEMS[s.id].key==='tacz_ammo_762x39')n+=s.count;}return n;}")
        guest.wait_for_timeout(1200)
        c = guest.evaluate("()=>{const g=game.player;let n=0;for(const s of g.inv.slots){if(s&&ITEMS[s.id]&&ITEMS[s.id].key==='tacz_ammo_762x39')n+=s.count;}return n;}")
        check('T5 停火后不再消耗', a == c, {'after': a, 'later': c})

        # T6 房主侧
        hr = host.evaluate("()=>({state:game.state, fps:(game.stats&&game.stats.fps)||null, t:__TACZ_STATE.t})")
        check('T6 房主侧正常 + 无 JS 错误', hr['state'] == 'play' and not errs, [hr, errs[:2]])
        b.close()

    bad = [n for n, o in res if not o]
    print('SUMMARY ' + ('PASS' if not bad else 'FAIL ' + ','.join(bad)))
    return 0 if not bad else 1


if __name__ == '__main__':
    raise SystemExit(main())
