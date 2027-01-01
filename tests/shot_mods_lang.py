from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path='/usr/local/bin/chromium', headless=True,
                           args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader',
                                 '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--mute-audio'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 720})
    pg = ctx.new_page()
    pg.add_init_script("localStorage.setItem('mcjs-settings', JSON.stringify({lang:'en_us',onboarded:true,legalV:2}))")
    pg.goto('http://127.0.0.1:8922/index.html')
    pg.wait_for_function("window.I18N && I18N.ready && window.game && game.ui && game.ui.w", timeout=180000)
    pg.evaluate("game.ui.open(new TitleScreen(game))")
    pg.wait_for_timeout(400)
    pg.evaluate("game.ui.open(new CreateWorldScreen(game, null))")
    pg.wait_for_timeout(500)
    pg.evaluate("() => { const w = game.ui.screen.widgets.find(w => String(typeof w.label==='function'?w.label():w.label).startsWith('Mods')); if (w) w.onClick(); }")
    pg.wait_for_timeout(1500)
    pg.screenshot(path='/tmp/mods_pick_en2.png')
    # 语言界面
    pg.evaluate("game.ui.open(makeLanguageScreen(game, null))")
    pg.wait_for_timeout(600)
    pg.screenshot(path='/tmp/lang_screen_en4.png')
    b.close()