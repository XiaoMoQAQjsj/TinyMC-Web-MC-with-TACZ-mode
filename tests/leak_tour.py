"""英文模式下巡一遍所有界面：把仍然是中文的绘制文本收集起来（文件看 /tmp/leaks.json）。"""
import json, sys
from playwright.sync_api import sync_playwright

OUT = sys.argv[1] if len(sys.argv) > 1 else '/tmp/leaks.json'

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path='/usr/local/bin/chromium', headless=True,
        args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader',
              '--disable-dev-shm-usage','--mute-audio'])
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    pg.add_init_script("localStorage.setItem('mcjs-settings', JSON.stringify({onboarded:true,legalV:2,lang:'en_us'}));")
    pg.goto('http://127.0.0.1:8922/index.html')
    pg.wait_for_function("window.I18N && I18N.ready && window.game && game.ui && game.ui.w", timeout=180000)
    pg.wait_for_timeout(1200)
    pg.evaluate("""() => {
      window.__leak = [];
      const d = Font.drawRaw;
      Font.drawRaw = function (ctx, s, x, y, c) {
        try {
          const o = I18N.t(s);
          if (/[\\u4e00-\\u9fff]/.test(o)) __leak.push({ s: String(o).slice(0, 200), screen: (game.ui.screen && game.ui.screen.constructor.name) || 'game' });
        } catch (e) {}
        return d.apply(this, arguments);
      };
    }""")

    screens = [
        "new TitleScreen(game)", "new WorldListScreen(game)", "new CreateWorldScreen(game)",
        "new OptionsScreen(game)",
        "new OptionsListScreen(game,'video')", "new OptionsListScreen(game,'sound')",
        "new OptionsListScreen(game,'controls')", "new OptionsListScreen(game,'chat')",
        "new OptionsListScreen(game,'language')", "new OptionsListScreen(game,'accessibility')",
        "new OptionsListScreen(game,'telemetry')",
        "new MultiplayerScreen(game)", "new SavePickScreen(game)", "new MyRoomsScreen(game)",
        "new DirectConnectScreen(game)", "new CreateRoomScreen(game)",
        "new WardrobeScreen(game)", "new AccountScreen(game)", "new LoginScreen(game)",
        "new UnlockScreen(game)", "new CheckinScreen(game)", "new CloudScreen(game)",
        "new ShareholdersScreen(game)", "new FeedbackScreen(game)", "new TelemetryScreen(game)",
        "new NewsScreen(game)", "new HelpScreen(game)", "new CommandHelpScreen(game)",
        "new AdvancementsScreen(game)", "new StatsScreen(game)", "new PauseScreen(game)",
        "new KeyBindsScreen(game)", "new TouchLayoutScreen(game)", "new QuickChatScreen(game)",
        "new CompanionScreen(game)", "new WaypointScreen(game)", "new ItemDexScreen(game)",
        "new CreditsScreen(game)", "new ModsScreen(game)", "new ModPickScreen(game)",
        "new ModSettingsScreen(game)", "makeLanguageScreen(game,null)", "new ImportScreen(game)",
        "new PhotoScreen(game)", "new AgreementScreen(game)"
    ]
    report = {}
    for expr in screens:
        try:
            pg.evaluate("(e)=>{ try{ game.ui.close(); }catch(_){}; game.ui.open(eval(e)); }", expr)
            pg.wait_for_timeout(320)
            got = pg.evaluate("__leak.splice(0)")
            report[expr] = got
            print(expr, len(got))
        except Exception as e:
            print('ERR', expr, str(e)[:100])

    # 先落盘一次，世界部分失败也不丢
    json.dump({s: sorted(v) for s, v in {s: set(sum(([k] for k in [k] for k in []), [])) for s in []}.items()}, open('/tmp/_x.json','w'))
    def dump():
        allstr = {}
        for k, arr in report.items():
            for it in arr:
                allstr.setdefault(it['s'], set()).add(k)
        json.dump({s: sorted(v) for s, v in allstr.items()}, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
        print('unique leaks', len(allstr), '->', OUT)
    dump()

    # 进世界：生存/创造 HUD、背包、创造栏
    pg.evaluate("()=>{ try{game.ui.close()}catch(e){}; game.settings.touch=false; game.settings.shaders=0; game.noLockPause=true; game.createWorld('leaktour','20261225','creative',true); }")
    pg.wait_for_timeout(12000)
    pg.evaluate("__leak.splice(0)")
    pg.wait_for_timeout(600)
    report['hud'] = pg.evaluate("__leak.splice(0)")
    for expr in ["new CraftingScreen(game,2)", "new CreativeScreen(game)", "new PauseScreen(game)"]:
        try:
            pg.evaluate("(e)=>{ game.ui.open(eval(e)); }", expr)
            pg.wait_for_timeout(400)
            report[expr] = pg.evaluate("__leak.splice(0)")
            print(expr, len(report[expr]))
        except Exception as e:
            print('ERR', expr, str(e)[:100])
    # 创造栏每个分类翻一遍
    try:
        pg.evaluate("game.ui.open(new CreativeScreen(game))")
        pg.wait_for_timeout(300)
        n = pg.evaluate("(CREATIVE_TABS||[]).length")
        for i in range(n):
            pg.evaluate("(i)=>{ const s=game.ui.screen; if(s && s.setTab) s.setTab(i); }", i)
            pg.wait_for_timeout(220)
            report['tab%d' % i] = pg.evaluate("__leak.splice(0)")
        print('tabs', n)
    except Exception as e:
        print('ERR tabs', str(e)[:120])

    allstr = {}
    for k, arr in report.items():
        for it in arr:
            s = it['s']
            allstr.setdefault(s, set()).add(k)
    json.dump({s: sorted(v) for s, v in allstr.items()}, open(OUT, 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
    print('unique leaks', len(allstr), '->', OUT)
    b.close()
