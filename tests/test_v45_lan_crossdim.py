#!/usr/bin/env python3
import os, sys, time, json
from playwright.sync_api import sync_playwright
URL = os.environ.get('TM_URL', 'http://127.0.0.1:8922/index.html')
CH = os.environ.get('TM_CHROMIUM', '/usr/local/bin/chromium')
ARGS = ['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required','--disable-dev-shm-usage']
FAIL = 0
def check(name, cond, detail=''):
    global FAIL
    print(('PASS ' if cond else 'FAIL ') + name + ' | ' + str(detail)[:1200], flush=True)
    if not cond: FAIL += 1

def boot(ctx, label):
    pg = ctx.new_page()
    pg.set_default_timeout(120000)
    logs = []
    pg.on('pageerror', lambda e: logs.append('PAGEERR ' + str(e)))
    pg.on('console', lambda m: logs.append(m.type + ' ' + m.text) if (m.type == 'error' and '403' not in m.text and '404' not in m.text) or 'tinymc-lan' in m.text else None)
    pg.on('crash', lambda: logs.append('CRASH'))
    pg.add_init_script("localStorage.setItem('mcjs_settings_v1', JSON.stringify({renderDist:2, fade:false}));")
    pg.goto(URL, wait_until='domcontentloaded', timeout=120000)
    pg.wait_for_function("()=>window.game && game.ui && window.__TACZ_DATA_READY && typeof LocalHost !== 'undefined' && game.state==='title' && DB.ok", timeout=120000)
    return pg, logs

def poll(pg, js, pred, timeout=45, step=0.25):
    t0 = time.time(); last = None
    while time.time() - t0 < timeout:
        try:
            last = pg.evaluate(js)
            if pred(last): return last, True
        except Exception as e:
            last = {'exc': str(e)}
        time.sleep(step)
    return last, False

with sync_playwright() as p:
    b = p.chromium.launch(headless=True, executable_path=CH, args=ARGS)
    hc = b.new_context(viewport={'width': 800, 'height': 450})
    gc = b.new_context(viewport={'width': 800, 'height': 450})
    host, hlog = boot(hc, 'host')
    guest, glog = boot(gc, 'guest')
    hres = host.evaluate("""async()=>{
      try{
        game.settings.renderDist = 2;
        await game.createWorld('H','24681357','creative',false,{structures:false, cheats:true});
        const t0=performance.now();
        while (game.state!=='play' && performance.now()-t0<60000) await new Promise(r=>setTimeout(r,100));
        return {state:game.state, gen:game.worldMeta&&game.worldMeta.gen, dim:game.dim, chunks:game.world.chunks.size, pos:game.player.pos.slice(), mode:game.mode};
      }catch(e){return {err:String(e), stack:e.stack};}
    }""")
    print('host world', hres, flush=True)
    check('T1_host_world_play', hres.get('state') == 'play' and hres.get('gen') == 2, hres)
    code = 'R' + str(int(time.time()*1000))[-7:]
    hr = host.evaluate("""async(code)=>{
      try{ const h = new LocalHost(game, code); await h.open(); game.p2pHost = h;
        return {ok:true, cross: (typeof GAME_CONFIG!=='undefined') ? GAME_CONFIG.experimentalCrossDim : window.GAME_CONFIG && window.GAME_CONFIG.experimentalCrossDim};
      }catch(e){return {err:String(e), stack:e.stack};}
    }""", code)
    check('T2_host_room_open_crossdim_default_on', hr.get('ok') and hr.get('cross') is not False, hr)
    guest.evaluate("(code)=>{ game.settings.renderDist = 2; joinLocalRoom(game, code, null); return 1; }", code)
    gj, ok = poll(guest, "()=>({s:game.state, hasG:!!game.p2pGuest, gs:game.p2pGuest&&game.p2pGuest.state, dim:game.dim, w:!!(game.world&&game.world.remote), rc:game.p2pGuest&&game.p2pGuest.remoteChunks, ch:game.world&&game.world.chunks.size})", lambda d: d.get('hasG') and d.get('gs')=='joined' and d.get('s')=='play', 45)
    print('guest joined', gj, flush=True)
    check('T3_guest_join_remote_chunks', ok and gj.get('w') and gj.get('rc') and (gj.get('ch') or 0) >= 9, gj)
    time.sleep(0.8)
    # chunk comparison at guest position: guest loaded chunk vs host authoritative chunk bytes
    pos = guest.evaluate("()=>game.player.pos.slice()")
    cx, cz = int(pos[0])//16, int(pos[2])//16
    comp = host.evaluate("""async([cx,cz])=>{
      const gc = game.p2pGuest;
      // get host authoritative chunk via host chunk generator or loaded world
      const w = game.world;
      let ch = w.chunks.get(ckey(cx,cz));
      let src='loaded';
      if (!ch && game.p2pHost && game.p2pHost.authoritativeChunk) {
        const h = game.p2pHost.authoritativeChunk('overworld', cx, cz); ch = await h; src='gen';
      }
      if (!ch) return {src:null};
      const rec = encodeChunk(ch);
      let sum=0; for (let i=0;i<rec.b.length;i++) sum=(sum*31 + rec.b[i])>>>0;
      return {src, n:rec.b.length, sum, bx: ch.getB((Math.floor(game.p2pHost.peers.values().next().value.avatar.pos[1])<<8)|((cz&15)<<4)|(cx&15))};
    }""", [cx, cz])
    compg = guest.evaluate("""([cx,cz])=>{ const w=game.world; const ch=w.chunks.get(ckey(cx,cz)); if(!ch) return null; const rec=encodeChunk(ch); let sum=0; for(let i=0;i<rec.b.length;i++) sum=(sum*31+rec.b[i])>>>0; return {n:rec.b.length, sum}; }""", [cx, cz])
    print('chunkcmp', comp, compg, flush=True)
    check('T4_guest_chunk_equals_host_authoritative', comp and compg and comp.get('n')==compg.get('n') and comp.get('sum')==compg.get('sum'), [comp, compg])

    # ---- guest builds & lights a portal independently (no host action) ----
    setup = guest.evaluate("""()=>{
      const g=game,p=g.player,w=g.world;
      let bx=Math.floor(p.pos[0])+4, bz=Math.floor(p.pos[2])+3;
      // make sure columns around are loaded; find ground
      let y0=null;
      for(let y=Math.min(180,Math.floor(p.pos[1])+8); y>2; y--){
        let id=w.getBlock(bx+1,y,bz);
        if(id && BLOCKS[id].solid && !IS_FLUID[id]){ y0=y+1; break; }
      }
      if(y0===null) return {err:'no ground'};
      for(let dx=-2; dx<=5; dx++) for(let dz=-2; dz<=2; dz++){
        // clear a small room above ground (7 high for 4x5 portal frame)
        for(let dy=0; dy<=7; dy++) w.setBlock(bx+dx,y0-1+dy,bz+dz,0,0,3);
      }
      // 4x5 frame: bottom y0-1, top y0+3, interior (bx+1..2, y0..y0+2)
      for(let dx=0; dx<=3; dx++) for(let dy=0; dy<=4; dy++){
        const edge = dx===0 || dx===3 || dy===0 || dy===4;
        w.setBlock(bx+dx,y0-1+dy,bz, edge?28:0, 0, 3);
      }
      const lit = g.tryLightPortal(bx+1,y0,bz);
      return {bx,bz,y0,lit, at:w.getBlock(bx+1,y0,bz), yaw:p.yaw};
    }""")
    print('portal setup', setup, flush=True)
    check('T5_guest_lights_portal_locally', setup.get('lit') is True and setup.get('at') == 170, setup)
    # wait host records portal 170 + portal table + other guest? host sees
    hp, okh = poll(host, """(bx,y0,bz)=>{
        const g=game, w=g.world; const b=w.getBlock(bx+1,y0,bz); const m=w.getMeta(bx+1,y0,bz);
        const list=(g.worldMeta.portals&&g.worldMeta.portals.overworld)||[];
        return {b, m, portals:list.length, has:list.some(q=>Math.abs(q[0]-bx)<3&&Math.abs(q[1]-y0)<3&&Math.abs(q[2]-bz)<3), chunks:!!g.p2pHost&&[...g.p2pHost.peers.values()].filter(p=>p.joined).length};
      }""", lambda d: d.get('b')==170 and d.get('has'), 15) if False else (None, False)
    # poll with args via lambda wrapper
    def poll_arg(pg, js, arg, pred, timeout=25):
        t0=time.time(); last=None
        while time.time()-t0<timeout:
            try:
                last=pg.evaluate(js, arg)
                if pred(last): return last, True
            except Exception as e: last={'exc':str(e)}
            time.sleep(0.25)
        return last, False
    hp, okh = poll_arg(host, """([bx,y0,bz])=>{ const g=game,w=g.world; const b=w.getBlock(bx+1,y0,bz); const list=(g.worldMeta.portals&&g.worldMeta.portals.overworld)||[]; return {b, portals:list.length, has:list.some(q=>Math.abs(q[0]-bx)<3&&Math.abs(q[1]-y0)<3&&Math.abs(q[2]-bz)<3), peers:[...g.p2pHost.peers.values()].filter(p=>p.joined).length}; }""", [setup['bx'], setup['y0'], setup['bz']], lambda d: d.get('b')==170 and d.get('has'), 15)
    print('host portal', hp, flush=True)
    check('T6_host_authoritatively_records_guest_portal', okh, hp)

    # ---- guest steps into portal -> nether, independent of host ----
    guest.evaluate("""([bx,y0,bz])=>{ const p=game.player; p.pos=[bx+1.5,y0,bz+0.5]; p.prev=[...p.pos]; p.vel=[0,0,0]; p.portalT=0; p.portalLock=false; game.p2pGuest.portalCd=0; return p.pos.slice(); }""", [setup['bx'], setup['y0'], setup['bz']])
    nd, okn = poll(guest, "()=>({s:game.state, dim:game.dim, ch:game.world&&game.world.chunks.size, pos:game.player.pos.slice(), gs:game.p2pGuest&&game.p2pGuest.state, wmPortals:(game.worldMeta&&game.worldMeta.portals||{}).nether, msg:game.ui.message})", lambda d: d.get('dim')=='nether' and d.get('s')=='play', 45)
    print('guest nether', nd, flush=True)
    print('guest diag', guest.evaluate("()=>{const G=game.p2pGuest; return {busy:G.dimBusy, dimReq:!!G.dimReq, state:G.state, portalT:G.portalT, portalCd:G.portalCd, dim:game.dim};}"), flush=True)
    print('host diag2', host.evaluate("()=>{const H=game.p2pHost, g=game; const cg=H.chunkGenSvc; const d=g.dimData&&g.dimData.nether; return {dimPending:H.dimPending?[...H.dimPending.keys()]:null, cg:!!cg, ctxs:cg?Object.keys(cg.ctxs):null, waiters:cg?[...cg.waiters.keys()]:null, netChunks:d&&d.world?d.world.chunks.size:null, peers:[...H.peers.values()].map(p=>p.dim), genQ:H.genQ?H.genQ.length:null, svcChunks:cg&&cg.ctxs.nether?cg.ctxs.nether.w.chunks.size:null};}"), flush=True)
    print('hlog', [x for x in hlog if 'tinymc-lan' in x], flush=True)
    check('T7_guest_independently_enters_nether_without_host', okn, nd)
    hn = poll(host, "()=>({hostDim:game.dim, portals:(game.worldMeta.portals||{}).nether||[], dims:Object.keys(game.dimData||{}), p2pPeers:[...game.p2pHost.peers.values()].map(p=>({dim:p.dim, pos:p.avatar&&p.avatar.pos.slice(0,3)}))})", lambda d: len(d.get('portals') or [])>0, 15)[0]
    print('host nether state', hn, flush=True)
    check('T8_host_built_nether_portal_and_moved_guest_dim', len(hn.get('portals') or []) > 0 and any(x.get('dim')=='nether' for x in hn.get('p2pPeers') or []), hn)

    # ---- nether chunk sync equals host authoritative ----
    gpos = guest.evaluate("()=>game.player.pos.slice()")
    ncx, ncz = int(gpos[0])//16, int(gpos[2])//16
    nc = host.evaluate("""async([cx,cz])=>{ const g=game; const d=g.dimData&&g.dimData.nether; let ch=d&&d.world.chunks.get(ckey(cx,cz)); let src='world'; if(!ch && g.p2pHost){ ch=await g.p2pHost.authoritativeChunk('nether',cx,cz); src='svc'; } if(!ch) return {src:null}; const rec=encodeChunk(ch); let sum=0; for(let i=0;i<rec.b.length;i++) sum=(sum*31+rec.b[i])>>>0; return {src,n:rec.b.length,sum}; }""", [ncx, ncz])
    ncg = poll(guest, """([cx,cz])=>{ const ch=game.world.chunks.get(ckey(cx,cz)); if(!ch) return null; const rec=encodeChunk(ch); let sum=0; for(let i=0;i<rec.b.length;i++) sum=(sum*31+rec.b[i])>>>0; return {n:rec.b.length,sum}; }""", lambda d: d and d.get('n')==nc.get('n') and d.get('sum')==nc.get('sum'), 15)[0] if False else None
    def poll_arg2(pg, js, arg, pred, timeout=20):
        t0=time.time(); last=None
        while time.time()-t0<timeout:
            try:
                last=pg.evaluate(js, arg)
                if pred(last): return last, True
            except Exception as e: last={'exc':str(e)}
            time.sleep(0.25)
        return last, False
    ncg, okc = poll_arg2(guest, """([cx,cz])=>{ const ch=game.world.chunks.get(ckey(cx,cz)); if(!ch) return null; const rec=encodeChunk(ch); let sum=0; for(let i=0;i<rec.b.length;i++) sum=(sum*31+rec.b[i])>>>0; return {n:rec.b.length,sum}; }""", [ncx,ncz], lambda d: d and d.get('n')==nc.get('n') and d.get('sum')==nc.get('sum'), 15)
    print('nether chunk', nc, ncg, flush=True)
    check('T9_nether_guest_chunk_equals_host_authoritative', nc.get('n') and okc, [nc, ncg])

    sys.exit(1 if FAIL else 0)
