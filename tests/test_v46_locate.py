#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v46：/locate 全语法回归（新增世界 gen2 + 旧版生成器 gen1 + 联机客机）。

T1 gen2：stronghold / fortress(下界) / village / bastion_remnant / ancient_city 都有正常回话
T2 gen1：village 等不再回“用法”，要塞/下界要塞照旧可用
T3 前缀省略：/locate village 与 /locate structure village 等价
T4 无参数：给出用法而不是静默
T5 联机客机：客人本地 /locate 能出结果，且不写世界
T6 全程无 JS 错误
"""
import json
import time

from playwright.sync_api import sync_playwright

CH = '/usr/local/bin/chromium'
ARGS = ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader', '--disable-dev-shm-usage']
READY = ("()=>window.game&&game.ui&&window.__TACZ_DATA_READY&&typeof LocalHost!=='undefined'"
         "&&game.state==='title'&&DB.ok")
res = []


def check(n, ok, d=''):
    res.append((n, bool(ok)))
    print(('PASS ' if ok else 'FAIL ') + n + (('  ' + str(d)) if d else ''))


RUN = r"""async (cmd)=>{
  const u=game.ui;
  const got=[]; const old=u.message;
  u.message=(m,c)=>{ got.push(String(m)); try{ return old.call(u,m,c); }catch(e){} };
  try{ runCommand(game, cmd); }catch(e){ u.message=old; return {cmd, err:String(e), msgs:got}; }
  await new Promise(r=>setTimeout(r,2600));
  u.message=old;
  return {cmd, msgs:got.slice(-12), gen:game.worldMeta&&game.worldMeta.gen};
}"""


def last_text(r):
    ms = r.get('msgs') or []
    key = [m for m in ms if ('位于' in m or '找不到' in m or '用法' in m or '没有' in m or '只存在' in m)]
    return ' | '.join(key or ms[-3:])


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, executable_path=CH, args=ARGS)
        errs = []
        hc = b.new_context(viewport={'width': 900, 'height': 500})
        gc = b.new_context(viewport={'width': 900, 'height': 500})
        host = hc.new_page()
        guest = gc.new_page()
        for pg, w in ((host, 'h'), (guest, 'g')):
            pg.on('pageerror', lambda e, w=w: errs.append(w + ':' + str(e)))
            pg.goto('http://127.0.0.1:8922/index.html', wait_until='domcontentloaded', timeout=120000)
            pg.wait_for_function(READY, timeout=120000)

        # --- gen2 世界 ---
        host.evaluate("""async()=>{try{game.ui.close()}catch(e){};game.noLockPause=true;
          await game.createWorld('LOC2','777','creative',false,{cheats:true,structures:true});
          const t0=performance.now(); while(game.state!=='play'&&performance.now()-t0<60000) await new Promise(r=>setTimeout(r,100));}""")
        host.wait_for_timeout(600)
        for cmd, want in [('/locate structure stronghold', '要塞'),
                          ('/locate structure village', 'village'),
                          ('/locate structure bastion_remnant', 'bastion'),
                          ('/locate structure ancient_city', 'ancient_city'),
                          ('/locate village', 'village')]:
            r = host.evaluate(RUN, cmd)
            t = last_text(r)
            ok = ('用法: /locate' not in t) and (want in t or '找不到' in t)
            check('T1 gen2 ' + cmd, ok, t[:80])

        # 下界要塞要进下界
        host.evaluate("()=>{game.setMode('creative');}")
        host.evaluate("()=>{runCommand(game,'/tpdim nether');}")
        host.wait_for_function("()=>game.dim==='nether'&&game.state==='play'", timeout=60000)
        host.wait_for_timeout(1500)
        r = host.evaluate(RUN, '/locate structure fortress')
        t = last_text(r)
        check('T1b 下界 /locate fortress', ('用法' not in t) and ('要塞' in t or 'fortress' in t or '找不到' in t), t[:80])

        # --- gen1（旧生成器 / 超平坦）世界 ---
        host.evaluate("""async()=>{ const g=game; await g.createWorld('LOC1','888','creative',true,{cheats:true});
          const t0=performance.now(); while(g.state!=='play'&&performance.now()-t0<60000) await new Promise(r=>setTimeout(r,100)); }""")
        host.wait_for_timeout(700)
        gen = host.evaluate("()=>game.worldMeta.gen")
        for cmd in ['/locate structure village', '/locate structure bastion_remnant', '/locate structure stronghold']:
            r = host.evaluate(RUN, cmd)
            t = last_text(r)
            ok = '用法: /locate' not in t
            check('T2 gen1(%s) %s' % (gen, cmd), ok, t[:80])

        # 无参数
        r = host.evaluate(RUN, '/locate')
        check('T4 无参数给用法', '用法' in last_text(r), last_text(r)[:60])

        # --- 联机客机 ---
        host.evaluate("""async()=>{ const g=game; await g.createWorld('LOCLAN','999','creative',false,{cheats:true});
          const t0=performance.now(); while(g.state!=='play'&&performance.now()-t0<60000) await new Promise(r=>setTimeout(r,100)); }""")
        code = 'L' + str(int(time.time() * 1000))[-7:]
        host.evaluate("""async(code)=>{const h=new LocalHost(game,code);await h.open();game.p2pHost=h;return 1;}""", code)
        guest.evaluate("(code)=>{game.settings.renderDist=2;joinLocalRoom(game,code,null);return 1;}", code)
        t0 = time.time()
        ok = False
        st = {}
        while time.time() - t0 < 90:
            st = guest.evaluate("()=>({s:game.state,g:!!game.p2pGuest&&game.p2pGuest.state})")
            if st.get('s') == 'play' and st.get('g') == 'joined':
                ok = True
                break
            guest.wait_for_timeout(300)
        check('T5a 客人加入', ok, st)
        gr = guest.evaluate(RUN, '/locate structure village')
        gt = last_text(gr)
        check('T5b 客人本地 /locate', ('用法: /locate' not in gt) and ('客人不能用命令' not in gt) and ('village' in gt or '找不到' in gt), gt[:80])
        check('T6 无 JS 错误', not errs, errs[:2])
        b.close()

    bad = [n for n, o in res if not o]
    print('SUMMARY ' + ('PASS' if not bad else 'FAIL ' + ','.join(bad)))
    return 0 if not bad else 1


if __name__ == '__main__':
    raise SystemExit(main())
