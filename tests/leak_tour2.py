"""深度巡屏：帮助页每一页、命令帮助、所有能 new 出来的界面、模组设置每一项、聊天命令反馈。"""
import json, sys
from playwright.sync_api import sync_playwright
OUT = sys.argv[1] if len(sys.argv) > 1 else '/tmp/leaks_deep.json'

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path='/usr/local/bin/chromium', headless=True,
        args=['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader',
              '--disable-dev-shm-usage','--mute-audio'])
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    pg.add_init_script("localStorage.setItem('mcjs-settings', JSON.stringify({onboarded:true,legalV:2,lang:'en_us'}));")
    pg.goto('http://127.0.0.1:8922/index.html')
    pg.wait_for_function("window.I18N && I18N.ready && window.game && game.ui && game.ui.w", timeout=180000)
    pg.wait_for_timeout(1000)
    pg.evaluate("""() => {
      window.__leak = [];
      const d = Font.drawRaw;
      Font.drawRaw = function (ctx, s, x, y, c) {
        try { const o = I18N.t(s);
          if (/[\\u4e00-\\u9fff]/.test(o) && !/陌尘ya/.test(o)) __leak.push({ t:String(o).slice(0,300), s:String(s).slice(0,300), screen:(game.ui.screen&&game.ui.screen.constructor.name)||'game' });
        } catch (e) {}
        return d.apply(this, arguments);
      };
    }""")
    report = {}
    def run(key, expr, wait=260):
        try:
            pg.evaluate("(e)=>{try{game.ui.close()}catch(_){}; game.ui.open(eval(e));}", expr)
            pg.wait_for_timeout(wait)
            report[key] = pg.evaluate("__leak.splice(0)")
            print(key, len(report[key]))
        except Exception as e:
            print('ERR', key, str(e)[:90])

    run('help', "new HelpScreen(game,null)")
    n = pg.evaluate("HELP_PAGES.length")
    for i in range(n):
        try:
            pg.evaluate("(i)=>{const s=new HelpScreen(game,null); s.page=i; game.ui.open(s);}", i)
            pg.wait_for_timeout(220)
            report['help%d'%i] = pg.evaluate("__leak.splice(0)")
            print('help%d'%i, len(report['help%d'%i]))
        except Exception as e: print('ERR help',i,str(e)[:80])
    run('cmdhelp', "new CommandHelpScreen(game,null)")
    try:
        n2 = pg.evaluate("(typeof CMD_HELP!=='undefined'?CMD_HELP.length:0)")
        for i in range(n2):
            pg.evaluate("(i)=>{const s=new CommandHelpScreen(game,null); s.page=i; game.ui.open(s);}", i)
            pg.wait_for_timeout(200)
            report['cmdhelp%d'%i] = pg.evaluate("__leak.splice(0)")
        print('cmdhelp pages', n2)
    except Exception as e: print('ERR cmdhelp pages', str(e)[:80])

    exprs = ["new TitleScreen(game)","new WorldListScreen(game)","new CreateWorldScreen(game)",
      "new OptionsScreen(game)","new OptionsListScreen(game,'video')","new OptionsListScreen(game,'sound')",
      "new OptionsListScreen(game,'controls')","new OptionsListScreen(game,'chat')","new OptionsListScreen(game,'language')",
      "new OptionsListScreen(game,'accessibility')","new OptionsListScreen(game,'telemetry')","new QualityScreen(game)",
      "new MultiplayerScreen(game)","new SavePickScreen(game)","new MyRoomsScreen(game)","new LanRoomsScreen(game)",
      "new DirectConnectScreen(game)","new CreateRoomScreen(game)","new LocalRoomScreen(game)","new LocalRoomStatusScreen(game)",
      "new ManualHostScreen(game)","new ManualJoinScreen(game)","new InviteCardScreen(game)","new WardrobeScreen(game)",
      "new AccountScreen(game)","new LoginScreen(game)","new CodeLoginScreen(game)","new CodeShowScreen(game)","new DeviceScreen(game)",
      "new UnlockScreen(game)","new CheckinScreen(game)","new CloudScreen(game)","new CloudConflictScreen(game)",
      "new ShareholdersScreen(game)","new FeedbackScreen(game)","new TelemetryScreen(game)","new NewsScreen(game)","new WhatsNewScreen(game)",
      "new HelpScreen(game,null)","new CommandHelpScreen(game,null)","new AdvancementsScreen(game)","new StatsScreen(game)",
      "new PauseScreen(game)","new KeyBindsScreen(game)","new TouchLayoutScreen(game)","new QuickChatScreen(game)",
      "new CompanionScreen(game)","new CompanionLimitsScreen(game)","new CompanionSharedScreen(game)","new AiConfigScreen(game)",
      "new WaypointScreen(game)","new ItemDexScreen(game)","new CreditsScreen(game)","new ModsScreen(game)","new ModPickScreen(game)",
      "new ModSettingsScreen(game)","makeLanguageScreen(game,null)","new ImportScreen(game)","new PhotoScreen(game)",
      "new AgreementScreen(game)","new DifferencesScreen(game)","new SkinArmScreen(game)","new PlayerKindScreen(game)",
      "new LocalNameScreen(game)","new FormScreen(game)","new ReportScreen(game)","new FrozenScreen(game)","new BanListScreen(game)",
      "new AdminScreen(game)","new AdminRoomScreen(game)","new RoomScreen(game)","new FpsTestScreen(game)","new ToyDiagScreen(game)",
      "new DeathScreen(game)","new ReconnectScreen(game)","new FollowGateScreen(game)","new LoadingModsScreen(game)",
      "new ToolInventoryScreen(game)","new TinkerStationScreen(game)","new TinkerChestScreen(game)"]
    for expr in exprs:
        key = expr.replace('new ','').replace('(game)','').replace('(game,null)','').replace('(game,\'','_').replace("')",'').replace(',null','')
        run(key, expr, 220)

    # 模组设置每一项
    try:
        lst = pg.evaluate("TinyMC.modSettingsList?TinyMC.modSettingsList().length:0")
        print('mod settings', lst)
        for i in range(lst):
            pg.evaluate("(i)=>{const p=new ModSettingsScreen(game); const e=TinyMC.modSettingsList()[i]; game.ui.open(new ModSettingsPageScreen(game,p,e));}", i)
            pg.wait_for_timeout(220)
            report['modset%d'%i] = pg.evaluate("__leak.splice(0)")
    except Exception as e: print('ERR modset', str(e)[:100])

    # 进世界 + 聊天命令
    pg.evaluate("()=>{try{game.ui.close()}catch(e){}; game.settings.touch=false; game.settings.shaders=0; game.noLockPause=true; game.createWorld('leaktour2','20261225','creative',true);}")
    pg.wait_for_timeout(11000)
    pg.evaluate("__leak.splice(0)")
    cmds = ['/help','/gamemode survival','/gamemode creative','/time set day','/weather rain','/weather clear','/give ender_eye 12','/give not_an_item','/tp 0 64 0','/summon blaze','/summon nope','/kill @e[type=zombie]','/locate village','/locate stronghold','/tpdim nether','/tpdim overworld','/seed','/clear','/xp 10','/nope']
    for c in cmds:
        try:
            pg.evaluate("(c)=>{ runCommand(game,c); }", c)
            pg.wait_for_timeout(260)
            report['cmd '+c] = pg.evaluate("__leak.splice(0)")
            print('cmd',c,len(report['cmd '+c]))
        except Exception as e: print('ERR cmd',c,str(e)[:80])
    for expr in ["new CraftingScreen(game,2)","new CreativeScreen(game)","new PauseScreen(game)","new ChatScreen(game)"]:
        run(expr.replace('new ','').replace('(game)','').replace('(game,2)','_craft'), expr, 350)

    allstr = {}
    for k, arr in report.items():
        for it in arr:
            allstr.setdefault(it['t'], set()).add(k)
    json.dump({s: sorted(v) for s, v in allstr.items()}, open(OUT,'w',encoding='utf-8'), ensure_ascii=False, indent=0)
    print('unique leaks', len(allstr), '->', OUT)
    b.close()
