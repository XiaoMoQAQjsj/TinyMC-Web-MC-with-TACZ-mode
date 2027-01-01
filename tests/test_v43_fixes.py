#!/usr/bin/env python3
"""v43 修复自动化测试：创造栏霰弹枪分类顶行、SPAS-12/旋转 iron_view 开镜矩阵、
M870 等手动枪栓双音效、用户须知作者改名（v44 起入口页测试移至 test_v44_frontend.py）。
用法: python3 tests/test_v43_fixes.py [url]
"""
import json, math, os, re, sys
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8922/index.html'
FAIL = 0
def check(name, cond, detail=''):
    global FAIL
    print(('PASS ' if cond else 'FAIL ') + name + ' | ' + str(detail)[:400], flush=True)
    if not cond: FAIL += 1

# ---------- 静态源码检查 ----------
onb = open(os.path.join(ROOT, 'src/js/onboard.js'), encoding='utf-8').read()
check('onboard_author_mochengya', onb.count('陌尘ya') == 3 and onb.count('猫猫虫出动喵') == 0 and '本游戏是 UP 主「陌尘ya」制作' in onb and '私信 UP 主「陌尘ya」' in onb, onb.count('陌尘ya'))
import gzip
page_html = open(os.path.join(ROOT, 'payload.page.html'), encoding='utf-8', errors='ignore').read()
bin_html = gzip.open(os.path.join(ROOT, 'payload.bin'), 'rt', encoding='utf-8', errors='ignore').read()
check('payload_author_updated', '本游戏是 UP 主「陌尘ya」制作' in page_html and '这是 UP 主「陌尘ya」制作' in page_html and '本游戏是 UP 主「陌尘ya」制作' in bin_html and '私信 UP 主「陌尘ya」' in bin_html)
conv = open(os.path.join(ROOT, 'tools/convert_tacz.py'), encoding='utf-8').read()
check('converter_newpage_flags', "tid in ('pistol', 'shotgun')" in conv and "'newPage': True" in conv and "if tid in ('pistol', 'mg')" not in conv)
code = open(os.path.join(ROOT, 'mods/tacz/code.js'), encoding='utf-8').read()
check('js_has_no_path_reverse_bug', 'path.reverse(); // root -> target' not in code and '按 target -> root 顺序右乘局部逆' in code)
check('js_bolt_uses_timeline_single_source', 'boltViaTimeline' in code and 'if (!boltViaTimeline) snd(id, \'bolt\'' in code)

with sync_playwright() as p:
    b = p.chromium.launch(headless=True, executable_path='/usr/local/bin/chromium', args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'])
    # ---------- 真实加载游戏后的运行时检查 ----------
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(URL, wait_until='domcontentloaded', timeout=120000)
    pg.wait_for_function("()=>window.game&&game.ui&&window.__TACZ_DATA_READY", timeout=120000)
    pg.wait_for_timeout(400)
    pg.evaluate("()=>{game.settings.touch=false;game.settings.shaders=0;game.settings.autoQuality=false;game.noLockPause=true;game.createWorld('v43test','20261220','creative',true);}")
    pg.wait_for_function("()=>game.state==='play'", timeout=60000)
    pg.wait_for_timeout(500)

    # 创造分类：全部 11 类顶行 5+5+1，霰弹枪在顶行
    tabs = pg.evaluate("""()=>{game.ui.open(new CreativeScreen(game));var s=game.ui.screen;var ts=s.tabs();var out={pages:s.pages(),tacz:[],byPage:{}};
      for(var i=0;i<ts.length;i++){var id=ts[i].id||'';if(id.indexOf('tacz:')!==0)continue;
        var pg=s.tabPage(i);s.setPage(pg);s.setTab(i);
        out.tacz.push([ts[i].name,pg,s.tabTop(i),s.tabSlot(i),s.items.length,s.tabShown(i)]);
        (out.byPage[pg]=out.byPage[pg]||[]).push(ts[i].name);}
      return out;}""")
    names = [x[0] for x in tabs['tacz']]
    # v45 起创造栏拆出两个近战页签（CS2 / 三角洲），tacz 页签 11 -> 13；其余顺序不变
    base = ['手枪','冲锋枪','步枪','射手步枪','狙击步枪','霰弹枪','机枪','其他','配件','弹药','工作台']
    check('creative_13_tacz_tabs', len(names) == 13 and names[:11] == base and names[11:] == ['近战武器（CS2）','近战武器（三角洲）'], names)
    check('creative_all_top_rows_5_5_1', all(x[2] and x[3] < 5 and x[5] for x in tabs['tacz']) and sorted(len(v) for v in tabs['byPage'].values()) == [3, 5, 5], tabs['byPage'])
    sg = [x for x in tabs['tacz'] if x[0] == '霰弹枪'][0]
    check('creative_shotgun_visible_top', sg[2] and sg[3] == 0 and sg[4] == 7, sg)
    pg.keyboard.press('Escape')
    pg.wait_for_timeout(250)
    try: pg.evaluate("()=>{if(game.ui.screen)game.ui.close();}")
    except Exception: pass
    pg.wait_for_timeout(200)

    # 旋转 iron_view 的 SPAS-12 开镜矩阵与 Python 原版公式一致
    pg.evaluate("()=>{var inv=game.player.inv;for(var i=0;i<inv.slots.length;i++)inv.slots[i]=null;inv.slots[0]=makeStack('tacz_spas_12');inv.sel=0;game.rawMouse=game.rawMouse||[false,false,false];game.rawMouse[2]=false;__TACZ_DEBUG_GUN();}")
    pg.wait_for_function("()=>window.__TACZ3D&&window.__TACZ3D['spas_12']", timeout=60000)
    pg.wait_for_timeout(300)
    aim = pg.evaluate("()=>__TACZ_AIM_INFO('tacz_spas_12')")
    exp_aim = [-0.79335,0.60876,0.0,-0.59106,-0.60876,-0.79335,0.0,0.46228,0.0,0.0,-1.0,1.25]
    check('spas_aim_matches_python_canonical', aim and all(abs(a-b) < 1e-4 for a,b in zip(aim['aimM'], exp_aim)), aim and aim['aimM'])
    if aim and aim['aimM']:
        m = aim['aimM']
        det = m[0]*(m[5]*m[10]-m[6]*m[9]) - m[1]*(m[4]*m[10]-m[6]*m[8]) + m[2]*(m[4]*m[9]-m[5]*m[8])
        check('spas_aim_rotation_orthonormal', abs(abs(det)-1) < 1e-3 and all(math.isfinite(v) for v in m), det)
    pg.evaluate("()=>{var st=__TACZ_STATE;st.aimT=0;st.drawT=0;st.switchT=0;st.cd=0;game.rawMouse[2]=true;}")
    pg.wait_for_timeout(950)
    sens = pg.evaluate("()=>__TACZ_SENS_DEBUG()")
    check('spas_ads_zoom_runtime', sens['gun'] == 'tacz_spas_12' and sens['aimT'] > 0.99 and abs(sens['zoomNow'] - 1.5) < 0.05, sens)
    pg.evaluate("()=>{game.rawMouse[2]=false;}")
    pg.wait_for_timeout(200)

    # 手动枪栓音效：有 bolt 动画时间轴的枪只走时间轴，不重复播放 display.sounds.bolt
    for item, model, first in [('tacz_m870','m870','m870_bolt_in.ogg'), ('tacz_kar98','kar98','kar98_bolt_out.ogg'), ('tacz_m1866','m1866','m1866_leverout.ogg'), ('tacz_m1897','m1897','m1897_bolt_in.ogg')]:
        pg.evaluate("(item)=>{var inv=game.player.inv;for(var i=0;i<inv.slots.length;i++)inv.slots[i]=null;inv.slots[0]=makeStack(item);inv.sel=0;__TACZ_DEBUG_GUN();}", item)
        pg.wait_for_function("(m)=>window.__TACZ3D&&window.__TACZ3D[m]", arg=model, timeout=60000)
        pg.wait_for_timeout(200)
        pg.evaluate("""(item)=>{var st=__TACZ_STATE,id=__TACZ_DEBUG_GUN().id;
          st.ammo[id]=5;st.chamber[id]=true;st.drawT=0;st.switchT=0;st.cd=0;st.shootT=0;st.boltT=0;st.boltPending=false;st.reloadT=0;st.inspectT=0;
          __TACZ_SND_CLEAR_LOG();__TACZ_FIRE();}""", item)
        pg.wait_for_timeout(1700)
        logs = pg.evaluate("()=>__TACZ_SND_LOG(400)")
        cues = [l for l in logs if l.get('kind') == 'timeline_cue' and l.get('anim') == 'bolt']
        disp = [l for l in logs if l.get('kind') == 'bolt']
        bb = [l for l in logs if l.get('kind') == 'bolt_begin']
        firsts = [l for l in cues if str(l.get('file','')).endswith(first)]
        check('bolt_single_source_' + model, len(disp) == 0 and len(bb) >= 1 and bb[-1].get('source') == 'timeline' and len(firsts) == 1, {'cues': [(l.get('file','').split('/')[-1], l.get('tSec')) for l in cues], 'display': len(disp), 'begin': bb[-1:]})

    # 无 bolt 时间轴的 SPAS-12 仍回退到 display.sounds.bolt 单音
    pg.evaluate("()=>{var inv=game.player.inv;for(var i=0;i<inv.slots.length;i++)inv.slots[i]=null;inv.slots[0]=makeStack('tacz_spas_12');inv.sel=0;__TACZ_DEBUG_GUN();}")
    pg.wait_for_function("()=>window.__TACZ3D&&window.__TACZ3D['spas_12']", timeout=60000)
    pg.wait_for_timeout(250)
    pg.evaluate("()=>{var st=__TACZ_STATE,id=__TACZ_DEBUG_GUN().id;st.ammo[id]=5;st.chamber[id]=true;st.drawT=0;st.switchT=0;st.cd=0;st.shootT=0;st.boltT=0;st.boltPending=false;st.reloadT=0;st.inspectT=0;__TACZ_SND_CLEAR_LOG();__TACZ_FIRE();}")
    pg.wait_for_timeout(2500)
    logs = pg.evaluate("()=>__TACZ_SND_LOG(400)")
    bb = [l for l in logs if l.get('kind') == 'bolt_begin']
    disp = [l for l in logs if l.get('kind') == 'bolt']
    check('bolt_fallback_display_sound_spas', len(bb) >= 1 and bb[-1].get('source') == 'display_sound' and len(disp) == 1, {'begin': bb[-1:], 'display': len(disp)})
    check('no_page_errors', not errs, errs[:3])
    b.close()
print('SUMMARY', 'PASS' if FAIL == 0 else ('FAIL %d' % FAIL))
sys.exit(1 if FAIL else 0)
