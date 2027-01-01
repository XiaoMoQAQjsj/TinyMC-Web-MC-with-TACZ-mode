import json
from playwright.sync_api import sync_playwright


def run(mods):
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path='/usr/local/bin/chromium', headless=True,
                               args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader',
                                     '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--mute-audio'])
        pg = b.new_page()
        import time
        boot = json.dumps({'t': int(time.time()*1000), 'req': {'mods': mods}})
        pg.add_init_script("localStorage.setItem('mcjs-mods-boot', %s);"
                           "localStorage.setItem('mcjs-settings', JSON.stringify({onboarded:true,legalV:2,lang:'zh_cn'}))" % json.dumps(boot))
        pg.goto('http://127.0.0.1:8922/index.html')
        pg.wait_for_function("window.I18N && I18N.ready", timeout=120000)
        pg.wait_for_timeout(3000)
        r = pg.evaluate("JSON.stringify({on:window.__modOn('armor'), has:!!(window.TinyMC&&TinyMC.mods&&TinyMC.mods.armor), tc:Mods.has('tconstruct'), active:Mods.active})")
        b.close()
        return r


print('only tacz:', run(['tacz']))
print('with armor+tconstruct:', run(['tacz', 'armor', 'tconstruct']))