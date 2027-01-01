#!/usr/bin/env python3
"""v42 创造物品栏 TACZ 分类栏可见性测试。
验证 11 个 TACZ 分类都在 CreativeScreen 分页里真实显示、可切换、有物品；
v43：全部 TACZ 分类都排在每页顶行：手枪~狙击步枪(5) / 霰弹枪~弹药(5) / 工作台(1)。
用法: python3 tests/test_v42_creative_tabs.py [url]
"""
import json, os, sys
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8922/index.html'
EXPECT = [
    ('手枪', 16), ('冲锋枪', 6), ('步枪', 21), ('射手步枪', 5), ('狙击步枪', 9), ('霰弹枪', 7),
    ('机枪', 4), ('其他', 3), ('配件', 134), ('弹药', 25), ('工作台', 6),
]
FAIL = 0
def check(name, cond, detail=''):
    global FAIL
    print(('PASS ' if cond else 'FAIL ') + name + ' | ' + str(detail)[:300], flush=True)
    if not cond: FAIL += 1

with sync_playwright() as p:
    b = p.chromium.launch(headless=True, executable_path='/usr/local/bin/chromium', args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(URL, wait_until='domcontentloaded', timeout=120000)
    pg.wait_for_function("()=>window.game&&game.ui&&window.__TACZ_DATA_READY", timeout=120000)
    pg.wait_for_timeout(700)
    pg.evaluate("()=>{game.settings.touch=false;game.settings.shaders=0;game.settings.autoQuality=false;game.noLockPause=true;game.createWorld('v42tabscheck','20261220','creative',true);}")
    pg.wait_for_function("()=>game.state==='play'", timeout=60000)
    pg.wait_for_timeout(700)
    r = pg.evaluate("""()=>{game.ui.open(new CreativeScreen(game));var s=game.ui.screen;var tabs=s.tabs();
      var out={allTabs:tabs.map((t,i)=>[i,t.id||'',t.name]),pages:s.pages(),tacz:[]};
      for(var i=0;i<tabs.length;i++){var id=tabs[i].id||'';if(id.indexOf('tacz:')!==0)continue;
        var pg=s.tabPage(i);s.setPage(pg);s.setTab(i);
        var first=s.slots[9]&&s.slots[9].get();
        out.tacz.push({i:i,id:id,name:tabs[i].name,page:pg,shown:s.tabShown(i),title:s.tabs()[s.tab].name,items:s.items.length,first:first&&first.id,tab:s.tab,curPage:s.page});
      }
      var byPage={};for(var k=0;k<tabs.length;k++){var id2=tabs[k].id||'';if(id2.indexOf('tacz:')!==0)continue;var p2=s.tabPage(k);(byPage[p2]=byPage[p2]||[]).push(tabs[k].name);}
      out.byPage=byPage;
      return out;}""")
    print('TACZ tabs:', [(x['name'], x['page'], x['items'], x['shown']) for x in r['tacz']], flush=True)
    check('def_has_11_tacz_tabs', len(r['tacz']) == 11, len(r['tacz']))
    check('names_and_item_counts_match', [(x['name'], x['items']) for x in r['tacz']] == EXPECT, [(x['name'], x['items']) for x in r['tacz']])
    check('all_tacz_tabs_visible_and_switchable', all(x['shown'] and x['title'] == x['name'] and x['tab'] == x['i'] and x['curPage'] == x['page'] and x['first'] is not None for x in r['tacz']), r['tacz'])
    # 分页数据：TACZ 分类全部顶行 5+5+1，霰弹枪不再落到底行（用户反馈移动端看不到底行）
    tacz_pages = {int(k): v for k, v in r['byPage'].items()}
    all_tacz_page_names = sorted(n for v in tacz_pages.values() for n in v)
    check('tacz_tabs_split_5_plus_5_plus_1_top_rows', sorted([len(v) for v in tacz_pages.values()]) == [1, 5, 5] and all_tacz_page_names == sorted(n for n, _ in EXPECT), (tacz_pages, r['pages']))
    topcheck = pg.evaluate("""()=>{var s=game.ui.screen;var ts=s.tabs();var out=[];for(var i=0;i<ts.length;i++){if((ts[i].id||'').indexOf('tacz:')===0)out.push([ts[i].name,s.tabTop(i),s.tabSlot(i)]);}return out;}""")
    check('all_tacz_tabs_on_top_row', all(x[1] and 0 <= x[2] < 5 for x in topcheck), topcheck)
    check('tacz_pages_not_last_page_of_tabs_only', r['pages'] >= 2 and all(k >= 2 for k in tacz_pages.keys()), {'pages': r['pages'], 'taczPages': list(tacz_pages.keys())})
    # 分类页截图/标题在切换后稳定（连续切换两轮，不串页不丢项）
    r2 = pg.evaluate("""()=>{var s=game.ui.screen;var names=['机枪','手枪','其他','配件','弹药','工作台','霰弹枪'];var out=[];for(const nm of names){var ts=s.tabs();var i=ts.findIndex(t=>t.name===nm);s.setPage(s.tabPage(i));s.setTab(i);out.push([nm,s.tabs()[s.tab].name,s.shown= s.tabShown(i),s.items.length]);}return out;}""")
    check('repeated_switching_stable', all(a[0] == a[1] and a[2] and a[3] >= 3 for a in r2), r2)
    # 每页标签可见性：当前页的 TACZ 标签数量与 tabShown 完全一致
    vis = pg.evaluate("""()=>{var s=game.ui.screen;var out=[];for(var p=0;p<s.pages();p++){s.setPage(p);var t=s.tabs();var v=t.filter((x,i)=>((x.id||'').indexOf('tacz:')===0)&&s.tabShown(i)).map(x=>x.name);out.push([p,v]);}return out;}""")
    shown_all = sorted(n for _, v in vis for n in v)
    check('all_11_tacs_shown_on_page_flip', shown_all == sorted(n for n, _ in EXPECT), vis)
    check('no_js_errors', not errs, errs[:3])
    b.close()
print('SUMMARY', 'PASS' if FAIL == 0 else ('FAIL %d' % FAIL))
sys.exit(1 if FAIL else 0)
