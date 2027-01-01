#!/usr/bin/env python3
"""v45 联机边界：客人进末地(End)区块同步/返回主世界/方块同步/双向 TACZ PVP 伤害通道。"""
import os,sys,time,json
from playwright.sync_api import sync_playwright
URL='http://127.0.0.1:8922/index.html'; CH='/usr/local/bin/chromium'
ARGS=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required','--disable-dev-shm-usage']
FAIL=0
def check(n,c,d=''):
 global FAIL; print(('PASS ' if c else 'FAIL ')+n+' | '+str(d)[:800],flush=True); FAIL+=0 if c else 1
def boot(ctx,init=None):
 pg=ctx.new_page(); pg.set_default_timeout(120000); errs=[]
 pg.on('pageerror',lambda e:errs.append(str(e)))
 if init: pg.add_init_script(init)
 pg.goto(URL,wait_until='domcontentloaded',timeout=120000)
 pg.wait_for_function("()=>window.game&&game.ui&&window.__TACZ_DATA_READY&&typeof LocalHost!=='undefined'&&game.state==='title'&&DB.ok",timeout=120000)
 return pg,errs
def poll(pg,js,arg,pred,timeout=40):
 t0=time.time(); last=None
 while time.time()-t0<timeout:
  try:
   last=pg.evaluate(js,arg) if arg is not None else pg.evaluate(js)
   if pred(last): return last,True
  except Exception as e: last={'exc':str(e)}
  time.sleep(0.25)
 return last,False
with sync_playwright() as p:
 b=p.chromium.launch(headless=True,executable_path=CH,args=ARGS)
 hc=b.new_context(viewport={'width':800,'height':450}); gc=b.new_context(viewport={'width':800,'height':450})
 host,he=boot(hc); guest,ge=boot(gc)
 host.evaluate("""async()=>{game.settings.renderDist=2;await game.createWorld('HE','24681357','creative',false,{structures:false,cheats:true});const t0=performance.now();while(game.state!=='play'&&performance.now()-t0<60000)await new Promise(r=>setTimeout(r,100));}""")
 code='E'+str(int(time.time()*1000))[-7:]
 host.evaluate("""async(code)=>{const h=new LocalHost(game,code);await h.open();game.p2pHost=h;}""",code)
 guest.evaluate("(code)=>{game.settings.renderDist=2;joinLocalRoom(game,code,null);}",code)
 gj,ok=poll(guest,"()=>({s:game.state,gs:game.p2pGuest&&game.p2pGuest.state,ch:game.world&&game.world.chunks.size})",None,lambda d:d.get('gs')=='joined' and d.get('s')=='play' and (d.get('ch') or 0)>=9,45)
 check('E1_guest_join',ok,gj)
 # 客人独立进入末地
 guest.evaluate("()=>{game.p2pGuest.goDim('end',[0,80,0]);return 1;}")
 en,eok=poll(guest,"()=>({s:game.state,dim:game.dim,ch:game.world&&game.world.chunks.size,pos:game.player&&game.player.pos.slice(),busy:game.p2pGuest.dimBusy,req:!!game.p2pGuest.dimReq})",None,lambda d:d.get('dim')=='end' and (d.get('ch') or 0)>=9 and not d.get('busy') and d.get('s')=='play',50)
 check('E2_guest_enters_end_independently',eok,en)
 # 末地区块字节与房主权威一致
 ec=guest.evaluate("""()=>{const p=game.player.pos,cx=Math.floor(p[0])>>4,cz=Math.floor(p[2])>>4;const ch=game.world.chunks.get(ckey(cx,cz));if(!ch)return null;const r=encodeChunk(ch);let s=0;for(let i=0;i<r.b.length;i++)s=(s*31+r.b[i])>>>0;return {cx,cz,n:r.b.length,sum:s};}""")
 hc_res=host.evaluate("""async([cx,cz])=>{try{const ch=await game.p2pHost.authoritativeChunk('end',cx,cz);if(!ch)return null;const r=encodeChunk(ch);let s=0;for(let i=0;i<r.b.length;i++)s=(s*31+r.b[i])>>>0;return {n:r.b.length,sum:s};}catch(e){return {err:String(e)};}}""",[ec['cx'],ec['cz']] if ec else [0,0])
 check('E3_end_chunk_equals_host_authoritative', bool(ec and hc_res and not hc_res.get('err') and ec['n']==hc_res['n'] and ec['sum']==hc_res['sum']), [ec,hc_res])
 # 房主编辑方块同步到末地客人
 edit=guest.evaluate("""()=>{const p=game.player.pos,bx=Math.floor(p[0])+2,bz=Math.floor(p[2])+2,by=Math.floor(p[1])+1;return {bx,by,bz,before:game.world.getBlock(bx,by,bz)};}""")
 host_res=host.evaluate("""([bx,by,bz])=>{try{const w=game.dimData&&game.dimData.end&&game.dimData.end.world;if(w){w.setBlock(bx,by,bz,1,0,3);return {ok:true};}}catch(e){}return {ok:false};}""",[edit['bx'],edit['by'],edit['bz']])
 # 直接通过房主权威编辑广播（无论房主是否加载该末地区块）
 host.evaluate("""([bx,by,bz])=> { if(game.p2pHost && game.p2pHost.applyAuthoritativeEdit) game.p2pHost.applyAuthoritativeEdit('end',bx,by,bz,1,0); else { try{ game.world.setBlock(bx,by,bz,1,0,3);}catch(e){} } }""",[edit['bx'],edit['by'],edit['bz']])
 ed,edok=poll(guest,"([bx,by,bz])=>({b:game.world.getBlock(bx,by,bz)})",[edit['bx'],edit['by'],edit['bz']],lambda d:d.get('b')==1,10)
 check('E4_host_block_edit_syncs_to_end_guest',edok,[edit,ed])
 # 返回主世界
 guest.evaluate("()=>{game.p2pGuest.goDim('overworld',[24.5,135,3.5]);return 1;}")
 ov,ovok=poll(guest,"()=>({s:game.state,dim:game.dim,ch:game.world&&game.world.chunks.size,busy:game.p2pGuest.dimBusy,req:!!game.p2pGuest.dimReq})",None,lambda d:d.get('dim')=='overworld' and (d.get('ch') or 0)>=9 and not d.get('busy') and d.get('s')=='play',50)
 check('E5_guest_returns_overworld',ovok,ov)
 # 切换生存模式测试双向 PVP 伤害（创造模式原版规则免伤）
 host.evaluate("()=>{game.mode='survival';game.player.mode='survival';}")
 guest.evaluate("()=>{game.mode='survival';game.player.mode='survival';}")
 page_wait=0.2
 gh0=host.evaluate("()=>({hp:game.player.health})"); gg0=guest.evaluate("()=>({hp:game.player.health})")
 host.evaluate("()=>{const h=game.p2pHost;const pr=[...h.peers.values()].find(p=>p.joined);if(pr&&pr.avatar&&pr.avatar.hurt)pr.avatar.hurt(4,{type:'player'});}")
 gg1,gok=poll(guest,"()=>({hp:game.player.health})",None,lambda d:d.get('hp',99)<gg0['hp']-0.1,8)
 check('E6_host_melee_damage_syncs_to_guest',gok,[gg0,gg1])
 guest.evaluate("(dmg)=>game.p2pGuest.send({t:'pvphit',dmg:dmg})",3)
 gh1,hok=poll(host,"()=>({hp:game.player.health})",None,lambda d:d.get('hp',99)<gh0['hp']-0.1,8)
 check('E7_guest_melee_damage_syncs_to_host',hok,[gh0,gh1])
 check('E8_no_js_errors',not he and not ge,[he[:3],ge[:3]])
 print('SUMMARY','PASS' if FAIL==0 else 'FAIL %d'%FAIL)
 b.close()
sys.exit(1 if FAIL else 0)
