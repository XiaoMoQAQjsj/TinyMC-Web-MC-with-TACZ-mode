"""语言界面 / 首启页截图：按指定语言打开标题与首启协议页。"""
import sys, json
from playwright.sync_api import sync_playwright

LANG = sys.argv[1] if len(sys.argv) > 1 else 'en_us'
OUT = sys.argv[2] if len(sys.argv) > 2 else '/tmp/i18n_shot.png'
MODE = sys.argv[3] if len(sys.argv) > 3 else 'title'

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path='/usr/local/bin/chromium', headless=True,
                           args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader',
                                 '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--mute-audio'])
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    extra = ",onboarded:true,legalV:2" if MODE == 'title' else ""
    pg.add_init_script("localStorage.setItem('mcjs-settings', JSON.stringify({lang:'%s'%s}));" % (LANG, extra))
    pg.goto('http://127.0.0.1:8922/index.html')
    pg.wait_for_function("window.I18N && I18N.ready && window.game && game.ui", timeout=120000)
    pg.wait_for_timeout(1500)
    if MODE == 'title':
        pg.evaluate("game.ui.open(new TitleScreen(game))")
        pg.wait_for_timeout(900)
    elif MODE == 'onboard':
        pg.wait_for_function("game.ui.screen && game.ui.screen.constructor.name==='AgreementScreen'", timeout=60000)
    elif MODE == 'lang':
        pg.evaluate("game.ui.open(makeLanguageScreen(game, null))")
        pg.wait_for_timeout(800)
    pg.screenshot(path=OUT)
    print(OUT, pg.evaluate("JSON.stringify({lang:I18N.lang, n:I18N.pack&&Object.keys(I18N.pack).length})"))
    b.close()