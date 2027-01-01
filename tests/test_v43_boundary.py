#!/usr/bin/env python3
"""v43 边界/异常测试：全枪 aimM 合法性、创造栏页/标签越界、入口竖屏切换与异常、内联服务一致性。"""
import json, math, os, re, sys, urllib.request
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8922/index.html'
FAIL = 0
def check(name, cond, detail=''):
    global FAIL
    print(('PASS ' if cond else 'FAIL ') + name + ' | ' + str(detail)[:500], flush=True)
    if not cond: FAIL += 1

# 服务端内联 index 与磁盘 index.html 一致（避免改了 index 却仍返回旧内联页）
served = urllib.request.urlopen(URL, timeout=20).read()
local = open(os.path.join(ROOT, 'index.html'), 'rb').read()
hi = local.find(b'<head>') + 6
# 服务端会在 <head> 后注入 _MODBOOT；去掉注入段后应与磁盘 index.html 完全一致
check('server_inline_index_matches_file', hi > 5 and served.startswith(local[:hi]) and served.endswith(local[hi:]) and len(served) > len(local) and b'e3283b' in served and b'__TM_PROGRESS' in served and b'MC_LOAD_FONT' not in served, (len(served), len(local)))
# 静态逻辑边界：convert_tacz 中 newPage 只对三类开启
conv = open(os.path.join(ROOT, 'tools/convert_tacz.py'), encoding='utf-8').read()
check('converter_no_old_pistol_mg_newpage', "tid in ('pistol', 'mg')" not in conv)

# 解析非枪分类排除，得到全枪列表
js = open(os.path.join(ROOT, 'mods/tacz/data.js'), encoding='utf-8').read()
d = json.loads(re.search(r"TinyMC\.data\('tacz', (\{.*\})\);", js, re.S).group(1))
gun_tabs = [t for t in d['creativeTabs'] if t['id'] not in ('attachments', 'ammo', 'workbenches')]
gun_ids = [x for t in gun_tabs for x in t['items']]
check('data_gun_tab_count_8', len(gun_tabs) == 8 and len(gun_ids) >= 70, (len(gun_tabs), len(gun_ids)))

with sync_playwright() as p:
    b = p.chromium.launch(headless=True, executable_path='/usr/local/bin/chromium', args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    # 入口竖屏/横屏/异常
    stall = "(()=>{const of=window.fetch;window.fetch=function(u,o){if(String(u).includes('payload.bin'))return new Promise(()=>{});return of.apply(this,arguments);};})();"
    pg0 = b.new_page(viewport={'width': 390, 'height': 844})
    errs0 = []
    pg0.on('pageerror', lambda e: errs0.append(str(e)))
    pg0.add_init_script(stall)
    pg0.goto(URL, wait_until='domcontentloaded', timeout=120000)
    pg0.wait_for_timeout(600)
    r = []
    for w, h in [(1280, 720), (390, 844), (844, 390), (360, 640)]:
        pg0.set_viewport_size({'width': w, 'height': h}); pg0.wait_for_timeout(220)
        r.append((w, h, pg0.evaluate("()=>getComputedStyle(document.getElementById('rotate')).display")))
    check('index_orientation_resize_roundtrip', r == [(1280,720,'none'), (390,844,'flex'), (844,390,'none'), (360,640,'flex')], r)
    # 竖屏提示为原版“请把手机横过来”+ 手机图标，不显示加载内容、没有继续进入按钮
    pg0.set_viewport_size({'width': 390, 'height': 844}); pg0.wait_for_timeout(220)
    rot = pg0.evaluate("()=>({rotate:getComputedStyle(document.getElementById('rotate')).display,app:getComputedStyle(document.getElementById('app')).display,text:document.querySelector('#rotate p').textContent,phone:!!document.querySelector('#rotate .phone'),bg:getComputedStyle(document.getElementById('rotate')).backgroundColor,cont:!!document.getElementById('continue'),btn:(document.getElementById('continue')||{}).textContent||''})")
    check('index_portrait_original_rotate_gate', rot == {'rotate':'flex','app':'none','text':'请把手机横过来：TinyMC 是横屏游戏','phone':True,'bg':'rgb(227, 40, 59)','cont':True,'btn':'直接进入'}, rot)
    pg0.click('#continue'); pg0.wait_for_timeout(300)
    rot2 = pg0.evaluate("()=>({rotate:getComputedStyle(document.getElementById('rotate')).display,app:getComputedStyle(document.getElementById('app')).display})")
    check('index_continue_enters_from_portrait', rot2 == {'rotate':'none','app':'flex'}, rot2)
    # 特殊字符错误事件：原版错误框正常显示且不崩溃
    pg0.evaluate("()=>{window.dispatchEvent(new ErrorEvent('error',{message:'测试错误 <>&\\u0000 第三行',filename:'test.js',lineno:7}));}")
    pg0.wait_for_timeout(200)
    errstate = pg0.evaluate("()=>({shown:getComputedStyle(document.getElementById('err')).display,text:document.getElementById('err').textContent})")
    check('index_error_modal_weird_text_safe', errstate['shown'] == 'block' and '测试错误' in errstate['text'] and not errs0, {'shown':errstate['shown'], 'text':errstate['text'][:80], 'errs':errs0[:2]})
    pg0.close()

    # 真实游戏运行时边界
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(URL, wait_until='domcontentloaded', timeout=120000)
    pg.wait_for_function("()=>window.game&&game.ui&&window.__TACZ_DATA_READY", timeout=120000)
    pg.wait_for_timeout(300)
    pg.evaluate("()=>{game.settings.touch=false;game.settings.shaders=0;game.settings.autoQuality=false;game.noLockPause=true;game.createWorld('v43b','20261220','creative',true);}")
    pg.wait_for_function("()=>game.state==='play'", timeout=60000)
    pg.wait_for_timeout(400)

    # __TACZ_AIM_INFO 异常入参
    weird = pg.evaluate("()=>{var out={};var cases=[null,undefined,'', 'tacz_does_not_exist', 0, 123, {}, [], 'constructor', '__proto__'];for(var i=0;i<cases.length;i++){try{out[i]=__TACZ_AIM_INFO(cases[i]);}catch(e){out[i]='THROW:'+e.message;}}return out;}")
    check('aim_info_bad_inputs_null_safe', all(v is None or (isinstance(v, dict) and v.get('aimM') is None) for v in weird.values()), weird)

    # 创造栏越界：负页码、超大页码、负标签、超大标签、空标签列表不崩溃
    res = pg.evaluate("""()=>{game.ui.open(new CreativeScreen(game));var s=game.ui.screen;var errs=[];var ts=s.tabs();var before={pages:s.pages(),page:s.page,tab:s.tab};
      var ops=[()=>s.setPage(-999),()=>s.render&&s.render({}),()=>s.setPage(999999),()=>s.render&&s.render({}),()=>s.setTab(-123),()=>s.setTab(987654),()=>s.setPage(before.page),()=>s.setTab(before.tab)];
      for(var i=0;i<ops.length;i++){try{ops[i]();}catch(e){errs.push(i+':'+e.message);}}
      var out={before:before,after:{page:s.page,tab:s.tab,pages:s.pages()},errs:errs,slots:[],tops:[],tacz:[]};
      for(var i=0;i<ts.length;i++){if((ts[i].id||'').indexOf('tacz:')===0){out.tacz.push(ts[i].name);out.slots.push(s.tabSlot(i));out.tops.push(!!s.tabTop(i));}}
      return out;}""")
    check('creative_pager_oob_no_throw', not res['errs'], res['errs'])
    check('creative_slots_tops_in_range', len(res['tacz']) == 11 and all(x is not None and 0 <= x < 5 for x in res['slots']) and all(res['tops']), (res['slots'], res['tacz']))
    pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
    try: pg.evaluate("()=>{if(game.ui.screen)game.ui.close();}")
    except Exception: pass

    # 全枪 aimM 合法性（有限、非零、4x4 可逆、重复稳定），逐把装入确保工程矩阵生成
    bad = []
    dets = []
    for gi, item in enumerate(gun_ids):
        try:
            pg.evaluate("(item)=>{var inv=game.player.inv;for(var i=0;i<inv.slots.length;i++)inv.slots[i]=null;inv.slots[0]=makeStack(item);inv.sel=0;__TACZ_DEBUG_GUN();}", item)
            model = pg.evaluate("(item)=>{var g=__TACZ_DEBUG_GUN();return null;}", item)
            # 从 data 项取模型名未直接暴露，等待武器资产按需加载：最多 6s
            pg.wait_for_function("()=>{var p=window.__TACZ3D;return p&&Object.keys(p).length>0;}", timeout=6000)
            pg.wait_for_timeout(120)
            info = pg.evaluate("(item)=>__TACZ_AIM_INFO(item)", item)
            if not info or not info['aimM'] or len(info['aimM']) != 12 or not all(math.isfinite(float(v)) for v in info['aimM']):
                bad.append((item, 'aimM_invalid', info)); continue
            m = [float(v) for v in info['aimM']]
            if all(abs(v) < 1e-9 for v in m): bad.append((item, 'aimM_zero'))
            r0 = [m[0],m[1],m[2]]; r1 = [m[4],m[5],m[6]]; r2 = [m[8],m[9],m[10]]
            det = r0[0]*(r1[1]*r2[2]-r1[2]*r2[1]) - r0[1]*(r1[0]*r2[2]-r1[2]*r2[0]) + r0[2]*(r1[0]*r2[1]-r1[1]*r2[0])
            dets.append(round(det, 4))
            if abs(det) < 1e-4: bad.append((item, 'det_zero', det))
            info2 = pg.evaluate("(item)=>__TACZ_AIM_INFO(item)", item)
            if info2['aimM'] != info['aimM']: bad.append((item, 'unstable'))
        except Exception as e:
            bad.append((item, 'exception', str(e)[:100]))
    check('all_guns_aim_matrix_finite_invertible_stable', len(bad) == 0, {'guns': len(gun_ids), 'bad': bad[:6], 'det_min': min(dets) if dets else None, 'det_max': max(dets) if dets else None})

    # 空仓开火：干火，不触发拉栓/不产生 bolt 音效（用真实 gun() 字符串 id 设置状态）
    pg.evaluate("()=>{var inv=game.player.inv;for(var i=0;i<inv.slots.length;i++)inv.slots[i]=null;inv.slots[0]=makeStack('tacz_m870');inv.sel=0;__TACZ_DEBUG_GUN();}")
    pg.wait_for_function("()=>window.__TACZ3D&&window.__TACZ3D['m870']", timeout=60000)
    pg.wait_for_timeout(2600)
    gid = pg.evaluate("()=>__TACZ_DEBUG_GUN().id")
    check('debug_gun_id_string_key', isinstance(gid, str) and gid.endswith('m870'), gid)
    dry = pg.evaluate("(gid)=>{var st=__TACZ_STATE;st.ammo[gid]=0;st.chamber[gid]=false;st.drawT=0;st.switchT=0;st.cd=0;st.shootT=0;st.boltT=0;st.boltPending=false;st.reloadT=0;st.inspectT=0;__TACZ_SND_CLEAR_LOG();__TACZ_FIRE();return {ammo:st.ammo[gid],reloadT:st.reloadT};}", gid)
    pg.wait_for_timeout(1300)
    logs = pg.evaluate("()=>__TACZ_SND_LOG(300)")
    check('empty_m870_fire_dry_no_bolt_action', len(dry) > 0 and any(l.get('kind') == 'dry_fire' for l in logs) and not any(l.get('kind') in ('bolt_begin', 'bolt') or (l.get('kind') == 'timeline_cue' and l.get('anim') == 'bolt') for l in logs), {'dry': dry, 'kinds': [(l.get('kind'), l.get('anim')) for l in logs[:8]]})
    # 最后一发：M870 是栓动枪，ammo 1 -> 0 时本次不排拉栓；下一发为空仓干火
    pg.evaluate("(gid)=>{var st=__TACZ_STATE;st.ammo[gid]=1;st.chamber[gid]=true;st.drawT=0;st.switchT=0;st.cd=0;st.shootT=0;st.boltT=0;st.boltPending=false;st.reloadT=0;st.inspectT=0;__TACZ_SND_CLEAR_LOG();__TACZ_FIRE();}", gid)
    last = pg.evaluate("(gid)=>{var st=__TACZ_STATE;return {ammo:st.ammo[gid],pending:!!st.boltPending,chamber:!!st.chamber[gid]};}", gid)
    pg.wait_for_timeout(1200)
    logs = pg.evaluate("()=>__TACZ_SND_LOG(300)")
    check('bolt_last_round_no_bolt_action', last == {'ammo': 0, 'pending': False, 'chamber': False} and not any(l.get('kind') in ('bolt_begin', 'dry_fire') for l in logs), {'state': last, 'kinds': [l.get('kind') for l in logs[:8]]})
    # 查询边界：无效枪 id 返回 null；弹匣/备弹统计非负且 mag 在合理上限内
    stt = pg.evaluate("()=>({bad:__TACZ_DEBUG_REFIT('nope'),bad2:__TACZ_DEBUG_REFIT(''),good:__TACZ_DEBUG_REFIT('tacz_m870')})")
    check('refit_debug_invalid_id_and_mag_bounds', stt['bad'] is None and isinstance(stt['bad2'], dict) and stt['bad2']['gun'] == 'tacz_m870' and 1 <= stt['good']['mag'] <= 500 and stt['good']['reserve'] >= 0, {'mag': stt['good']['mag'], 'reserve': stt['good']['reserve'], 'bad2': stt['bad2'] and stt['bad2']['gun']})
    check('no_page_errors_runtime', not errs, errs[:3])
    b.close()
print('SUMMARY', 'PASS' if FAIL == 0 else ('FAIL %d' % FAIL))
sys.exit(1 if FAIL else 0)
