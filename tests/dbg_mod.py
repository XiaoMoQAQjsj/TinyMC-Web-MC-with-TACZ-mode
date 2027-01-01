import json, time
from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path='/usr/local/bin/chromium', headless=True,
                           args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader',
                                 '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--mute-audio'])
    pg = b.new_page()
    boot = json.dumps({'t': int(time.time() * 1000), 'req': {'mods': ['tacz', 'armor']}})
    pg.add_init_script("localStorage.setItem('mcjs-mods-boot', %s);"
                       "localStorage.setItem('mcjs-settings', JSON.stringify({onboarded:true,legalV:2,lang:'zh_cn'}))" % json.dumps(boot))
    pg.goto('http://127.0.0.1:8922/index.html')
    pg.wait_for_function("window.I18N && I18N.ready", timeout=120000)
    pg.wait_for_timeout(2000)
    print(pg.evaluate("localStorage.getItem('mcjs-mods-boot')"))
    print(pg.evaluate("String(window.__TM_MOD_LIST)"))
    print(pg.evaluate("typeof window.__modOn"))
    print('active:', pg.evaluate("JSON.stringify(Mods.active)"), 'has:', pg.evaluate("Mods.has('armor')"))
    print(pg.evaluate("JSON.stringify(Object.keys(TinyMC.mods||{}).slice(0,20))"))
    b.close()