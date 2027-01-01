import json, time
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path='/usr/local/bin/chromium', headless=True,
                           args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader',
                                 '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--mute-audio'])
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)[:200]))
    boot = {'t': int(time.time() * 1000), 'req': {'mods': ['tacz', 'armor', 'tconstruct', 'farmersdelight', 'veinminer', 'nightvision', 'dynlights', 'luckyblock']}}
    pg.add_init_script("localStorage.setItem('mcjs-mods-boot', %s);"
                       "localStorage.setItem('mcjs-settings', JSON.stringify({onboarded:true,legalV:2,lang:'en_us'}))" % json.dumps(json.dumps(boot)))
    pg.goto('http://127.0.0.1:8922/index.html')
    pg.wait_for_function("window.I18N && I18N.ready && window.game && game.ui && game.ui.w", timeout=180000)
    pg.wait_for_timeout(2500)
    print('active:', pg.evaluate("JSON.stringify(Mods.active)"))
    print('armor:', pg.evaluate("!!(TinyMC.mods&&TinyMC.mods.armor)"))
    print('guns:', pg.evaluate("typeof TACZ!=='undefined' ? Object.keys(TACZ.guns||{}).length : 'no TACZ'"))
    print('lang:', pg.evaluate("I18N.code"), '| title:', pg.evaluate("I18N.t('单人游戏')"))
    print('errors:', errs[:5] or 'none')
    pg.evaluate("game.ui.open(new TitleScreen(game))"); pg.wait_for_timeout(800)
    pg.screenshot(path='/tmp/final_title_en.png')
    b.close()