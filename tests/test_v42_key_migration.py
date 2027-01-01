#!/usr/bin/env python3
"""v42 旧版按键配置迁移测试：v41 默认 tacz.inspect=KeyV 保存过覆盖时，首次进入世界自动移除覆盖，
使检视回落到新默认 KeyI、V 留给调倍；同时确认旧配置不会误触发检视。
用法: python3 tests/test_v42_key_migration.py [url]
"""
import sys, time
from playwright.sync_api import sync_playwright
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8922/index.html'
FAIL = 0
def check(name, cond, detail=''):
    global FAIL
    print(('PASS ' if cond else 'FAIL ') + name + ' | ' + str(detail)[:340], flush=True)
    if not cond: FAIL += 1

with sync_playwright() as p:
    b = p.chromium.launch(headless=True, executable_path='/usr/local/bin/chromium', args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(URL, wait_until='domcontentloaded', timeout=120000)
    pg.wait_for_function("()=>window.game&&game.ui&&window.__TACZ_DATA_READY", timeout=120000)
    pg.wait_for_timeout(500)
    pg.evaluate("""()=>{var s={};try{s=JSON.parse(localStorage.getItem('mcjs-settings')||'{}');}catch(e){}
      s.keys=s.keys&&typeof s.keys==='object'?s.keys:{};
      s.keys['tacz.inspect']='KeyV'; delete s.keys['tacz.zoom'];
      localStorage.setItem('mcjs-settings',JSON.stringify(s));}""")
    pg.reload(wait_until='domcontentloaded', timeout=120000)
    pg.wait_for_function("()=>window.game&&game.ui&&window.__TACZ_DATA_READY", timeout=120000)
    pg.wait_for_timeout(500)
    pg.evaluate("()=>{game.settings.touch=false;game.settings.shaders=0;game.settings.autoQuality=false;game.noLockPause=true;game.settings.taczScopePip=true;game.rawMouse=game.rawMouse||[false,false,false];game.createWorld('v42keymig','20261220','creative',true);}")
    pg.wait_for_function("()=>game.state==='play'", timeout=60000); pg.wait_for_timeout(1200)
    r = pg.evaluate("()=>({keys:game.settings.keys,stored:(()=>{try{return (JSON.parse(localStorage.getItem('mcjs-settings')||'{}').keys)||{}}catch(e){return {}}})()})")
    check('old_keyv_migrated', ('tacz.inspect' not in r['keys']) and ('tacz.zoom' not in r['keys']), r['keys'])
    pg.evaluate("()=>{var inv=game.player.inv;for(var j=0;j<inv.slots.length;j++)inv.slots[j]=null;inv.slots[0]=makeStack('tacz_ak47');inv.sel=0;__TACZ_STATE.inspectT=0;__TACZ_STATE.inspectDur=0;__TACZ_STATE.drawT=0;if(game.ui.screen)game.ui.close();}")
    pg.wait_for_timeout(900)
    pg.keyboard.press('v'); pg.wait_for_timeout(300)
    ins_v = pg.evaluate("()=>({inspectT:__TACZ_STATE.inspectT||0,zi:__TACZ_SCOPE_ZOOM_INFO(),screen:game.ui.screen?game.ui.screen.constructor.name:''})")
    check('v_after_migration_no_inspect', ins_v['inspectT'] == 0 and not ins_v['screen'], ins_v)
    pg.evaluate("()=>{__TACZ_STATE.inspectT=0;__TACZ_STATE.inspectDur=0;if(game.ui.screen)game.ui.close();}")
    pg.keyboard.press('i'); pg.wait_for_timeout(300)
    ins_i = pg.evaluate("()=>({inspectT:__TACZ_STATE.inspectT||0,inspectDur:__TACZ_STATE.inspectDur||0,screen:game.ui.screen?game.ui.screen.constructor.name:''})")
    check('i_after_migration_starts_inspect', ins_i['inspectT'] > 0 and ins_i['inspectDur'] > 0 and not ins_i['screen'], ins_i)
    check('no_js_errors', not errs, errs[:3])
    b.close()
print('SUMMARY', 'PASS' if FAIL == 0 else f'FAIL {FAIL}', flush=True)
sys.exit(1 if FAIL else 0)
