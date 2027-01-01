#!/usr/bin/env python3
import os, sys, time, json
from playwright.sync_api import sync_playwright
URL = os.environ.get('TM_URL', 'http://127.0.0.1:8922/index.html')
CH = os.environ.get('TM_CHROMIUM', '/usr/local/bin/chromium')
ARGS = ['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required','--disable-dev-shm-usage']
FAIL = 0
def check(name, cond, detail=''):
    global FAIL
    print(('PASS ' if cond else 'FAIL ') + name + ' | ' + str(detail)[:900], flush=True)
    if not cond: FAIL += 1

def boot(ctx, label, init=None):
    pg = ctx.new_page()
    pg.set_default_timeout(120000)
    logs = []
    pg.on('pageerror', lambda e: logs.append('ERR ' + str(e)))
    pg.on('console', lambda m: logs.append(m.type + ' ' + m.text) if m.type in ('error','warning') else None)
    if init: pg.add_init_script(init)
    pg.goto(URL, wait_until='domcontentloaded', timeout=120000)
    pg.wait_for_function("()=>window.game && game.ui && window.__TACZ_DATA_READY && typeof LocalHost !== 'undefined'", timeout=120000)
    return pg, logs

with sync_playwright() as p:
    b = p.chromium.launch(headless=True, executable_path=CH, args=ARGS)
    hc = b.new_context(viewport={'width': 960, 'height': 540})
    gc = b.new_context(viewport={'width': 960, 'height': 540})
    host, hlog = boot(hc, 'host', "localStorage.setItem('mcjs_settings_v1', JSON.stringify({renderDist:2, fade:false}));")
    guest, glog = boot(gc, 'guest', "localStorage.setItem('mcjs_settings_v1', JSON.stringify({renderDist:2, fade:false}));")
    print('host ready', flush=True)
    # host create gen2 world in creative
    hres = host.evaluate("""async()=>{
      try{
        game.settings.renderDist = 2;
        await game.createWorld('H','12345','creative',false,{structures:false, cheats:true});
        const t0=performance.now();
        while (game.state!=='play' && performance.now()-t0<60000) await new Promise(r=>setTimeout(r,100));
        return {state:game.state, gen:game.worldMeta&&game.worldMeta.gen, dim:game.dim, chunks:game.world.chunks.size, pos:game.player.pos.slice(), mode:game.mode};
      }catch(e){return {err:String(e), stack:e.stack};}
    }""")
    print('host world', hres, flush=True)
    check('host_world_play', hres.get('state') == 'play' and hres.get('gen') == 2, hres)
    code = 'TESTROOM1'
    hr = host.evaluate("""async(code)=>{
      try{
        const h = new LocalHost(game, code);
        await h.open();
        game.p2pHost = h;
        return {ok:true, players:h.peers.size, code:h.code, cross: (typeof GAME_CONFIG!=='undefined') ? GAME_CONFIG.experimentalCrossDim : window.GAME_CONFIG && window.GAME_CONFIG.experimentalCrossDim};
      }catch(e){return {err:String(e), stack:e.stack};}
    }""", code)
    print('host open', hr, flush=True)
    check('host_room_open', hr.get('ok') and hr.get('cross') is not False, hr)
    # guest joins from title
    guest.on('crash', lambda: print('GUEST PAGE CRASH', flush=True))
    guest.on('close', lambda: print('GUEST PAGE CLOSE', flush=True))
    guest.evaluate("""(code)=>{ game.settings.renderDist = 2; joinLocalRoom(game, code, null); return 'started'; }""", code)
    for i in range(60):
        time.sleep(0.5)
        try:
            st = guest.evaluate("()=>({state:game.state, dim:game.dim, hasG:!!game.p2pGuest, gs:game.p2pGuest&&game.p2pGuest.state, chunks:game.world&&game.world.chunks.size, pos:game.player&&game.player.pos.slice(), err: game._err||null})")
        except Exception as e:
            print('guest poll EXC', e, 'GLOG', glog[-12:], 'HLOG', hlog[-8:], flush=True)
            raise
        if i%4==0: print('guest poll', i, st, flush=True)
        if st.get('hasG') and st.get('gs')=='joined' and st.get('state')=='play':
            break
    gr = guest.evaluate("""()=>({state:game.state, dim:game.dim, remote:!!(game.world&&game.world.remote), remoteChunks:game.p2pGuest&&game.p2pGuest.remoteChunks, chunks:game.world&&game.world.chunks.size, pos:game.player.pos.slice(), meta: game.worldMeta&&{gen:game.worldMeta.gen,seed:game.worldMeta.seed}})""")
    print('guest join', gr, 'GLOG', glog[-10:], 'HLOG', hlog[-8:], flush=True)
    check('guest_join_play', gr.get('state') == 'play' and gr.get('dim') == 'overworld', gr)
    # wait chunks & compare
    time.sleep(1.5)
    cmp = host.evaluate("""()=>{
      const g=game, w=g.world, p=g.player;
      const cx=Math.floor(p.pos[0])>>4, cz=Math.floor(p.pos[2])>>4;
      const ch=w.chunks.get(ckey(cx,cz));
      const rec=ch?encodeChunk(ch):null;
      return {cx,cz, chunks:w.chunks.size, b: rec?Array.from(rec.b.slice(0,40)):null, n: rec?rec.b.length:-1};
    }""")
    gcmp = guest.evaluate("""()=>{
      const g=game, w=g.world, p=g.player;
      const cx=Math.floor(p.pos[0])>>4, cz=Math.floor(p.pos[2])>>4;
      const ch=w.chunks.get(ckey(cx,cz));
      const rec=ch?encodeChunk(ch):null;
      return {cx,cz, chunks:w.chunks.size, b: rec?Array.from(rec.b.slice(0,40)):null, n: rec?rec.b.length:-1};
    }""")
    print('host world map', cmp, flush=True)
    print('guest world map', gcmp, flush=True)
    # compare guest's own spawn chunk against host's authoritative generation (not necessarily host loaded)
    hcheck = host.evaluate("""async()=>{
      const g=game,p=game.p2pHost;
      const gp = [...g.p2pHost.peers.values()][0];
      return {peer: !!gp, joined: gp&&gp.joined, dim: gp&&gp.dim, pos: gp&&gp.avatar&&gp.avatar.pos.slice(), hostState:g.state, wmPortals: g.worldMeta.portals};
    }""")
    print('host sees guest', hcheck, flush=True)
    check('host_sees_guest', hcheck.get('joined') is True, hcheck)
    check('guest_remote_stream', gr.get('remote') is True and gr.get('remoteChunks') is True, gr)
    check('guest_has_chunks', (gcmp.get('chunks') or 0) > 0, gcmp)
    print('HLOG tail', hlog[-6:], flush=True)
    print('GLOG tail', glog[-6:], flush=True)
    b.close()
print('SUMMARY', 'PASS' if FAIL == 0 else ('FAIL %d' % FAIL))
sys.exit(1 if FAIL else 0)
