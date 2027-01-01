#!/usr/bin/env python3
"""v45 真实多点触控实测：左手方向键移动 + 右手点开火（并叠加陀螺仪），验证不冲突不吞开火。"""
import json
from playwright.sync_api import sync_playwright
def main():
    errs=[]
    with sync_playwright() as p:
        b=p.chromium.launch(headless=True, executable_path='/usr/local/bin/chromium',
            args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--autoplay-policy=no-user-gesture-required','--disable-dev-shm-usage'])
        ctx=b.new_context(viewport={'width':960,'height':540}, has_touch=True, is_mobile=True, device_scale_factor=1)
        page=ctx.new_page(); page.on('pageerror', lambda e: errs.append(str(e)))
        page.goto('http://127.0.0.1:8922/index.html', wait_until='domcontentloaded', timeout=120000)
        page.wait_for_function("()=>window.game && game.ui && window.__TACZ_DATA_READY && typeof LocalHost!=='undefined' && game.state==='title' && DB.ok", timeout=120000)
        page.wait_for_timeout(300)
        page.evaluate("()=>{try{game.ui.close()}catch(e){}; game.settings.touch=true; game.settings.touchOpacity=0.9; game.settings.gyroOn=true; game.settings.gyroSens=100; game.noLockPause=true; game.createWorld('v45touch','1234','creative',true);}")
        page.wait_for_function("()=>game.state==='play' && game.ui.touch", timeout=60000)
        page.wait_for_timeout(600)
        page.evaluate("()=>{var st=makeStack('tacz_ak47'); game.player.inv.slots[0]=st; game.player.inv.sel=0; __TACZ_DEBUG_GUN();}")
        page.wait_for_function("()=>{var d=__TACZ_DEBUG_GUN(); return d&&d.md&&d.md.loaded&&d.md.name==='ak47';}", timeout=15000)
        try: page.wait_for_function("()=>window.__TACZ_BTN&&window.__TACZ_BTN.length>=4", timeout=5000)
        except Exception as e: print('btnwait', str(e)[:80])
        setup=page.evaluate(r"""()=>{
          __TACZ_STATE.drawT=0; __TACZ_STATE.reloadT=0; __TACZ_STATE.cd=0; __TACZ_STATE.switchT=0; __TACZ_STATE.sprintT=0;
          var pl=game.player; pl.pitch=0; pl.yaw=0;
          var L=game.ui.touch.layout();
          var cell=L.cells&&L.cells.up; if(!cell){ var _B=L.B||50; cell={x:(L.x0||10)+_B, y:(L.y0||(game.ui.h-10-3*_B)), w:_B, h:_B}; } window.__LDBG={keys:Object.keys(L),cells:L.cells?Object.keys(L.cells):null,L:L,bn:(window.__TACZ_BTN||[]).map(function(b){return b.id;})};
          var cvs=document.querySelector('canvas'); var r=cvs.getBoundingClientRect();
          var uw=game.ui.width||game.ui.w||480, uh=game.ui.height||game.ui.h||270;
          function toClient(x,y){ return {x:r.left + x/uw*r.width, y:r.top + y/uh*r.height}; }
          var p0=toClient(cell.x+cell.w/2, cell.y+cell.h/2);
          var fb=window.__TACZ_BTN.find(function(v){return v.id==='fire';});
          var p1=fb?toClient(fb.x, fb.y):null;
          return {p0:p0,p1:p1,fire:fb?{x:fb.x,y:fb.y,r:fb.r}:null, rect:{w:r.width,h:r.height}, uw:uw, uh:uh, ldbg:window.__LDBG};
        }""")
        print('SETUP', json.dumps(setup))
        cdp=ctx.new_cdp_session(page)
        p0=setup['p0']; p1=setup['p1']
        before=page.evaluate("()=>({x:game.player.pos[0],z:game.player.pos[2],shots:__TACZ_STATE.shots,ammo:__TACZ_STATE.ammo['tacz_ak47'],yaw:game.player.yaw})")
        # 1) 左手按方向键上，保持
        cdp.send('Input.dispatchTouchEvent', {'type':'touchStart','touchPoints':[{'x':p0['x'],'y':p0['y'],'id':1}]})
        page.wait_for_timeout(180)
        # 2) 加第二根手指点开火（touchStart 带两个点）
        cdp.send('Input.dispatchTouchEvent', {'type':'touchStart','touchPoints':[{'x':p0['x'],'y':p0['y'],'id':1},{'x':p1['x'],'y':p1['y'],'id':2}]})
        # 同时来一次陀螺仪转动
        page.evaluate("()=>{var ev=new Event('deviceorientation'); ev.alpha=0; ev.beta=80; ev.gamma=0; window.dispatchEvent(ev); var ev2=new Event('deviceorientation'); ev2.alpha=12; ev2.beta=80; ev2.gamma=0; window.dispatchEvent(ev2);}")
        page.wait_for_timeout(350)
        mid=page.evaluate("()=>({x:game.player.pos[0],z:game.player.pos[2],shots:__TACZ_STATE.shots,ammo:__TACZ_STATE.ammo['tacz_ak47'],yaw:game.player.yaw,firing:!!__TACZ_STATE.firing,held:game.ui.touch.t.size,modHeld:(function(){try{return Object.keys(window.__TACZ_STATE&&window.__TACZ_STATE.activePtr||{}).length;}catch(e){return -1;}})()})")
        # 3) 抬起开火手指，方向键继续按住 150ms 检查还在移动
        cdp.send('Input.dispatchTouchEvent', {'type':'touchEnd','touchPoints':[{'x':p0['x'],'y':p0['y'],'id':1}]})
        midx=mid['x']; midz=mid['z']
        page.wait_for_timeout(180)
        moved2=page.evaluate("()=>({x:game.player.pos[0],z:game.player.pos[2]})")
        cdp.send('Input.dispatchTouchEvent', {'type':'touchEnd','touchPoints':[]})
        after=page.evaluate("()=>({x:game.player.pos[0],z:game.player.pos[2],shots:__TACZ_STATE.shots,ammo:__TACZ_STATE.ammo['tacz_ak47'],yaw:game.player.yaw,firing:!!__TACZ_STATE.firing})")
        d1=((mid['x']-before['x'])**2+(mid['z']-before['z'])**2)**0.5
        d2=((moved2['x']-midx)**2+(moved2['z']-midz)**2)**0.5
        res={'before':before,'mid':mid,'after':after,'movedDuringMulti':round(d1,3),'movedAfterLift':round(d2,3),
             'shotsDelta':mid['shots']-before['shots'],'yawDelta':round(mid['yaw']-before['yaw'],4),'errs':errs}
        print('RESULT', json.dumps(res, ensure_ascii=False))
        ok=(d1>0.05 and d2>0.02 and mid['shots']>before['shots'] and mid['ammo']<before['ammo'] and abs(mid['yaw']-before['yaw'])>0.01 and not after['firing'] and len(errs)==0)
        print('PASS' if ok else 'FAIL')
        b.close()
if __name__=='__main__': main()
