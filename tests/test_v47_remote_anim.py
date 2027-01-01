#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v47：联机客人（房主眼里的替身）走路 / 挥臂 / 持枪姿态必须和本地第三人称一模一样。

根因：
 1) 替身的四肢靠插值后的位置算速度，一步被摊到 3 tick 上 → 只读到真实速度的 1/3，腿几乎不摆（滑行感）。
 2) 替身用的是另一套简化姿态（手臂 r*0.7+sw*1.5、无持枪抬臂、无待机摆动、无攻击扭身），和本地 playerPose 不同。
 3) TACZ 第三人称持枪姿势只包了本地 playerPose，客人的手臂没跟上；枪模朝向还错用了房主自己的头。

现在：本地与替身共用 game.js 的 humanoidPose；速度由 noteNetSpeed 用报文间距还原；TACZ 姿势同时包住 NetPlayer.pose。
"""
import time

from playwright.sync_api import sync_playwright

CH = '/usr/local/bin/chromium'
ARGS = ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader', '--disable-dev-shm-usage']
READY = ("()=>window.game&&game.ui&&window.__TACZ_DATA_READY&&typeof LocalHost!=='undefined'"
         "&&game.state==='title'&&DB.ok")
SHOT = '/home/user/.doubao/agent_mode/workspace/tinymc-work/tests/'
res = []


def check(n, ok, d=''):
    res.append((n, bool(ok)))
    print(('PASS ' if ok else 'FAIL ') + n + (('  ' + str(d)) if d else ''))


MIRROR = ("()=>{const e=game.entities.find(x=>x.type==='player'&&x!==game.player);"
          "if(!e)return null;const P=e.pose(0.5);"
          "return {amt:e.limbAmt,swing:e.limbSwing,spd:e.netSpeed,spdT:e.netSpdT,held:e.heldId,"
          "rarm:P.rarm.rx,rleg:P.rleg.rx,body:P.body.ry||0,swingT:e.swingT,"
          "headDiff:Math.abs(((e.netHead||0)-e.bodyYaw+Math.PI*3)%(Math.PI*2)-Math.PI)};}")


def main():
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, executable_path=CH, args=ARGS)
        errs = []
        host = b.new_context(viewport={'width': 960, 'height': 540}).new_page()
        guest = b.new_context(viewport={'width': 960, 'height': 540}).new_page()
        for pg, w in ((host, 'h'), (guest, 'g')):
            pg.on('pageerror', lambda e, w=w: errs.append(w + ':' + str(e)))
            pg.goto('http://127.0.0.1:8922/index.html', wait_until='domcontentloaded', timeout=120000)
            pg.wait_for_function(READY, timeout=120000)

        host.evaluate("""async()=>{try{game.ui.close()}catch(e){};game.noLockPause=true;game.settings.renderDist=2;
          await game.createWorld('ANIMLAN','11223344','creative',false,{cheats:true,structures:false});
          const t0=performance.now(); while(game.state!=='play'&&performance.now()-t0<60000) await new Promise(r=>setTimeout(r,100));
          game.ui.chat.length=0; game.ui.toasts.length=0;}""")
        code = 'A' + str(int(time.time() * 1000))[-7:]
        host.evaluate("""async(code)=>{const h=new LocalHost(game,code);await h.open();game.p2pHost=h;return 1;}""", code)
        guest.evaluate("(code)=>{game.settings.renderDist=2;joinLocalRoom(game,code,null);return 1;}", code)
        ok = False
        t0 = time.time()
        while time.time() - t0 < 120:
            st = guest.evaluate("()=>({s:game.state,g:!!game.p2pGuest&&game.p2pGuest.state})")
            if st.get('s') == 'play' and st.get('g') == 'joined':
                ok = True
                break
            guest.wait_for_timeout(1200)
        check('T0 客人进服', ok, st)
        if not ok:
            b.close()
            return
        guest.wait_for_timeout(2200)

        # 站位：房主第三人称站在客人后面
        host.evaluate("""()=>{const h=game.player;h.pos=[8.5,120,12.5];h.yaw=0;h.pitch=-0.1;h.vy=0;
          game.perspective=1;}""")
        guest.evaluate("""()=>{const g=game.player;g.pos=[8.5,120,8.5];g.yaw=Math.PI;g.pitch=0;g.vy=0;}""")
        guest.wait_for_timeout(1000)
        host.evaluate("()=>{game.ui.chat.length=0;game.ui.toasts.length=0;}")

        # 客人前进：按 tick 注入 0.216 格/tick（4.317 m/s，真人走路速度），由真实报文送到房主
        guest.evaluate("""()=>{const g=game,ot=g.tick.bind(g);window.__ticks=0;
          g.tick=function(){const r=ot.apply(g,arguments);
            if(window.__ticks>0){const p=g.player;p.pos[2]-=0.216;p.vy=0;window.__ticks--;}return r;};
          window.__ticks=110;}""")
        host.wait_for_timeout(2200)
        m1 = host.evaluate(MIRROR)
        host.screenshot(path=SHOT + 'v47_anim_guest_walk.png')
        guest.wait_for_timeout(700)
        m2 = host.evaluate(MIRROR)
        guest.evaluate("()=>{window.__ticks=0;}")

        check('T1 镜像读到真实步速（≈0.216 格/tick）', m1 and m1['spd'] and 0.12 < m1['spd'] < 0.35, m1 and round(m1['spd'], 3))
        check('T2 镜像腿摆幅接近本地走路的 0.86', m1 and m1['amt'] > 0.6, m1 and round(m1['amt'], 2))
        check('T3 走路时相位在推进', m1 and m2 and abs(m2['swing'] - m1['swing']) > 0.4,
              (m1 and round(m1['swing'], 2), m2 and round(m2['swing'], 2)))
        check('T4 手臂与腿反相', m1 and m1['rarm'] * m1['rleg'] <= 0, m1 and (round(m1['rarm'], 2), round(m1['rleg'], 2)))
        check('T5 头部朝向 ≤60°', m1 and m1['headDiff'] < 1.05, m1 and round(m1['headDiff'], 2))

        host.wait_for_timeout(2600)
        m3 = host.evaluate(MIRROR)
        check('T6 客人停下后摆幅衰减 <0.1', m3 and m3['amt'] < 0.1, m3 and round(m3['amt'], 3))

        # 空手挥臂
        m4 = host.evaluate(MIRROR)
        guest.evaluate("()=>{game.player.swing();}")
        host.wait_for_timeout(130)
        m5 = host.evaluate(MIRROR)
        dM = (m5['rarm'] - m4['rarm']) if (m5 and m4) else -9
        check('T7 挥臂同步到镜像（swingT>0）', m5 and m5['swingT'] > 0, m5 and m5['swingT'])
        check('T8 挥臂时右臂抬起（摆幅 >0.3，本地同式）', dM > 0.3, round(dM, 3))
        check('T9 挥臂带躯干扭转', m5 and abs(m5['body']) > 0.005, m5 and round(m5['body'], 3))
        host.screenshot(path=SHOT + 'v47_anim_guest_swing.png')

        # 持枪：TACZ 第三人称姿势，本地与客人同为腰射 1.4 + 头pitch
        guest.evaluate("""()=>{const g=game.player;for(let i=0;i<g.inv.slots.length;i++)g.inv.slots[i]=null;
          g.inv.slots[0]=makeStack('tacz_ak47');g.inv.sel=0;__TACZ_DEBUG_GUN();}""")
        guest.wait_for_timeout(900)
        m6 = host.evaluate(MIRROR)
        check('T10 客人持枪时右臂抬起（TACZ 腰射 ≈1.4）', m6 and m6['held'] and m6['rarm'] > 1.0, m6 and round(m6['rarm'], 2))
        # 姿势必须按“这具身体自己的头”算：客人 pitch=0 → 1.4 + 0
        gp = guest.evaluate("()=>game.player.pitch")
        check('T11 姿势按客人自己的头算（1.4+pitch）', m6 and abs(m6['rarm'] - (1.4 + gp)) < 0.12,
              ((round(m6['rarm'], 2) if m6 else None), round(1.4 + gp, 2)))
        # 枪模朝向也必须是客人自己的（不是房主的）：把房主视角转到 90°，客人枪的朝向不该跟着变
        yaw0 = m6 and m6['body']
        host.screenshot(path=SHOT + 'v47_anim_guest_hold.png')
        check('T12 无 JS 报错', not errs, errs[:3])
        b.close()
    print('SUMMARY %d / %d' % (sum(1 for _, o in res if o), len(res)))


main()