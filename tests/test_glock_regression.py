#!/usr/bin/env python3
"""Glock 18 停火后开火动作重播回归测试（loop:true shoot 动画末端 holdEnd 钳制 + 停火状态检查）。"""
import json, sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]

def main():
    src = (ROOT / 'mods/tacz/code.js').read_text(encoding='utf-8')
    # v42 起 writeAnimLayer 增加 additive 参数用于 shoot 轨道累加原版旋转；holdEnd 钳制逻辑保持不变
    static_ok = ('function animAt(a, t, holdEnd)' in src and 'if (a.loop && !holdEnd)' in src
                 and 'writeAnimLayer(md, a, t, overlay, holdEnd, additive)' in src
                 and 'sampleAnim(md, shn, st.shootDur - st.shootT + pt, true)' in src)
    print('PASS static_holdEnd' if static_ok else 'FAIL static_holdEnd')
    errs = []
    results = []
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, executable_path='/usr/local/bin/chromium',
                              args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        page = b.new_page(viewport={'width': 960, 'height': 540})
        page.on('pageerror', lambda e: errs.append('PAGEERR ' + str(e)))
        page.goto('http://127.0.0.1:8922/index.html', wait_until='domcontentloaded', timeout=120000)
        page.wait_for_function("() => window.game && game.ui && game.ui.screen", timeout=120000)
        page.wait_for_timeout(1000)
        page.evaluate("()=>{ try{game.ui.close()}catch(e){}; game.settings.touch=false; game.createWorld('g18reg','1234','creative',true); game.ui.chat.length=0; game.noLockPause=true; }")
        page.wait_for_timeout(1600)
        page.evaluate("""()=>{ var st=makeStack('tacz_glock18'); game.player.inv.slots[0]=st; game.player.inv.sel=0; __TACZ_DEBUG_GUN(); __TACZ_SET_ATT('tacz_glock18','extended_mag','extended_mag_2'); __TACZ_SET_ATT('tacz_glock18','muzzle','muzzle_silencer_linear'); }""")
        page.wait_for_timeout(1600)
        # 连续开火一小阵子后突然停止（模拟实测：按住约 500ms 再松开）
        before = page.evaluate("()=>{ var S=__TACZ_STATE; __TACZ_SND_CLEAR_LOG(); game.rawMouse=game.rawMouse||[false,false,false]; game.rawMouse[0]=true; return {shots:S.shots, ammo:S.ammo['tacz_glock18']}; }")
        page.wait_for_timeout(520)
        stop = page.evaluate("""()=>{ var S=__TACZ_STATE; game.rawMouse[0]=false; return {shots:S.shots, ammo:S.ammo['tacz_glock18'], seq:__TACZ_SND_LOG(1)[0]?__TACZ_SND_LOG(1)[0].seq:0, firing:S.firing, shootT:S.shootT}; }""")
        page.wait_for_timeout(1100)
        after = page.evaluate("""()=>{ var S=__TACZ_STATE; var log=__TACZ_SND_LOG(200).filter(x=>x.seq>STOPSEQ); var bad=log.filter(x=>x.kind==='shoot'||x.kind==='hit'||x.kind==='dry_fire'); return {shots:S.shots, ammo:S.ammo['tacz_glock18'], firing:S.firing, shootT:S.shootT, anim:S.animName, bad:bad.length, sndCount:log.length, state:{drawT:S.drawT,reloadT:S.reloadT,cd:S.cd}}; }""".replace('STOPSEQ', str(stop['seq'])))
        results.append(('fired_while_holding', stop['shots'] > before['shots'] and stop['ammo'] < before['ammo'], {'before': before, 'stop': stop}))
        results.append(('no_shot_after_release', after['shots'] == stop['shots'] and after['ammo'] == stop['ammo'], {'stop': stop, 'after': after}))
        results.append(('no_sound_bullet_after_release', after['bad'] == 0, after))
        results.append(('shoot_state_settled', after['shootT'] <= 0.0001 and after['firing'] is False, after))
        results.append(('no_page_errors', len(errs) == 0, errs[:5]))
        b.close()
    all_ok = static_ok
    for name, ok, info in results:
        print(('PASS ' if ok else 'FAIL ') + name + ' | ' + json.dumps(info, ensure_ascii=False))
        all_ok = all_ok and ok
    return 0 if all_ok else 1

if __name__ == '__main__':
    sys.exit(main())
