"""语言：切换持久化 + 浏览器缓存导入 + .properties 兼容 的回归测试。"""
from playwright.sync_api import sync_playwright

JS_FILE = """
async () => {
  const mk = (name, text) => new File([text], name, {type:'text/plain'});
  const a = await I18N.importFile(mk('pirate.lang', '# name: Pirate\\nSingleplayer=Single Sailor\\nOptions=Ship Settings\\n'));
  const b = await I18N.importFile(mk('klingon.properties', 'Singleplayer=Qap\\n'));
  return JSON.stringify({a, b, langs: I18N.langs.map(l=>l.code+':'+l.name)});
}
"""

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path='/usr/local/bin/chromium', headless=True,
                           args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader',
                                 '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--mute-audio'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 720})
    pg = ctx.new_page()
    pg.add_init_script("if (!localStorage.getItem('mcjs-settings')) localStorage.setItem('mcjs-settings', JSON.stringify({lang:'en_us'}))")
    pg.goto('http://127.0.0.1:8922/index.html')
    pg.wait_for_function("window.I18N && I18N.ready", timeout=120000)
    print('import:', pg.evaluate(JS_FILE))
    print('t(Singleplayer):', pg.evaluate("I18N.t('Singleplayer')"))
    print('t(单人游戏):', pg.evaluate("I18N.t('单人游戏')"))
    # 切到导入的包，检查生效 + 落盘
    pg.evaluate("I18N.setLang('pirate')")
    pg.wait_for_timeout(600)
    print('after setLang:', pg.evaluate("JSON.stringify({code:I18N.code, t:I18N.t('单人游戏'), saved:JSON.parse(localStorage.getItem('mcjs-settings')||'{}').lang})"))
    # 刷新后应保持
    pg.reload()
    pg.wait_for_function("window.I18N && I18N.ready", timeout=120000)
    print('after reload:', pg.evaluate("JSON.stringify({code:I18N.code, t:I18N.t('单人游戏')})"))
    # 回到中文，再刷新
    pg.evaluate("I18N.setLang('zh_cn')")
    pg.wait_for_timeout(500)
    pg.reload()
    pg.wait_for_function("window.I18N && I18N.ready", timeout=120000)
    print('zh after reload:', pg.evaluate("JSON.stringify({code:I18N.code, t:I18N.t('单人游戏')})"))
    b.close()