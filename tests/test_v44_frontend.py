#!/usr/bin/env python3
"""v44 入口页测试：原版加载页布局 + 红底白字 + 无文字发光 + MC 风格进度条 + 直接进入按钮 + 字幕/竖屏/错误/完整加载。"""
import os, sys, urllib.request
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
URL = sys.argv[1] if len(sys.argv) > 1 else 'http://127.0.0.1:8922/index.html'
FAIL = 0
def check(name, cond, detail=''):
    global FAIL
    print(('PASS ' if cond else 'FAIL ') + name + ' | ' + str(detail)[:600], flush=True)
    if not cond: FAIL += 1

idx = open(os.path.join(ROOT, 'index.html'), encoding='utf-8').read()
check('static_red_original_layout', '--bg:#e3283b' in idx and '#bg{position:fixed;inset:0;background:var(--bg)}' in idx and 'class="tagline"' in idx and 'id="pct"' in idx and 'id="phase"' in idx and 'class="foot"' in idx and '非官方 Minecraft 粉丝作品' in idx)
check('static_bg_no_old_gradient_grid', 'radial-gradient' not in idx and 'linear-gradient(rgba(77,208,225' not in idx and 'background-size:34px 34px' not in idx)
check('static_logo_no_glow_gradient', 'filter:drop-shadow' not in idx and 'background-clip:text' not in idx and '-webkit-background-clip:text' not in idx and 'color:#ffffff;background:none' in idx)
check('static_tip_updated_no_50mb', '小提示：一开始需要下载游戏资源' in idx and '50 MB' not in idx and '第一次加载要解压' not in idx and idx.count('小提示：一开始需要下载游戏资源') == 2)
check('static_mc_progress_bar_css', 'width:min(360px,76vw);height:14px;padding:2px' in idx and 'border:2px solid #ffffff' in idx and 'background:#ffffff;box-shadow:none' in idx and '.meter.busy>i' not in idx)
check('static_original_rotate_continue_no_mc_buttons', '请把手机横过来：TinyMC 是横屏游戏' in idx and 'class="phone"' in idx and 'id="continue"' in idx and '直接进入' in idx and '#continue{' in idx and 'border-radius:14px' in idx and 'font-family:inherit' in idx and 'mc-btn' not in idx and 'MC_LOAD_FONT' not in idx)
check('static_theme_color_red', '<meta name="theme-color" content="#e3283b">' in idx)
check('static_palette_all_white_no_blue', '--bg:#e3283b; --fg:#ffffff; --dim:#ffffff; --line:#ffffff;' in idx and '--accent:#ffffff; --accent2:#ffffff; --gold:#ffffff;' in idx and all(x not in idx for x in ['#4dd0e1','#3aa6e0','#8fa6bb','#7d93a8','#5d7186','#9fe3ee','#bff4fb','#cfe9f2','#ff9e9e','#e7c9c9','rgba(77,208,225']))
served = urllib.request.urlopen(URL, timeout=20).read()
local = idx.encode('utf-8')
hi = local.find(b'<head>') + 6
check('server_inline_index_matches_file', hi > 5 and served.startswith(local[:hi]) and served.endswith(local[hi:]) and len(served) > len(local) and b'__TM_PROGRESS' in served, (len(served), len(local)))

STALL = "(()=>{const of=window.fetch;window.fetch=function(u,o){if(String(u).includes('payload.bin'))return new Promise(()=>{});return of.apply(this,arguments);};})();"
with sync_playwright() as p:
    b = p.chromium.launch(headless=True, executable_path='/usr/local/bin/chromium', args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'])
    # ---- 桌面加载页（阻断 payload 请求让加载页停留） ----
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.add_init_script(STALL)
    pg.goto(URL, wait_until='domcontentloaded', timeout=120000)
    pg.wait_for_timeout(700)
    pg.evaluate("()=>window.__TM_PROGRESS(42,'正在下载资源')")
    pg.wait_for_timeout(200)
    d = pg.evaluate("""()=>{const c=(s)=>{const e=document.querySelector(s),x=getComputedStyle(e);return {color:x.color,bg:x.backgroundColor,bgi:x.backgroundImage,filter:x.filter,ts:x.textShadow,bw:x.borderTopWidth,bc:x.borderTopColor,br:x.borderTopLeftRadius,w:x.width,h:x.height,pad:x.paddingTop,sh:x.boxShadow};};
      return {bodyBg:getComputedStyle(document.body).backgroundColor,bg:c('#bg'),logo:c('.logo'),meter:c('#meter'),fill:c('#fill'),tip:document.getElementById('tip').textContent,phase:document.getElementById('phase').textContent,pct:document.getElementById('pct').textContent,aria:document.getElementById('meter').getAttribute('aria-valuenow'),fillStyle:document.getElementById('fill').style.width,tagline:document.querySelector('.tagline').textContent,foot:document.querySelector('.foot').textContent,rotate:getComputedStyle(document.getElementById('rotate')).display,has50:document.documentElement.innerHTML.includes('50 MB'),hasGlow:(getComputedStyle(document.querySelector('.logo')).filter!=='none')||(getComputedStyle(document.querySelector('.logo')).textShadow!=='none'),taglineColor:getComputedStyle(document.querySelector('.tagline')).color,footColor:getComputedStyle(document.querySelector('.foot')).color,phaseColor:getComputedStyle(document.getElementById('phase')).color,pctColor:getComputedStyle(document.getElementById('pct')).color,tipColor:getComputedStyle(document.getElementById('tip')).color};}""")
    check('runtime_desktop_red_background_solid', d['bodyBg'] == 'rgb(227, 40, 59)' and d['bg']['bg'] == 'rgb(227, 40, 59)' and d['bg']['bgi'] == 'none' and d['rotate'] == 'none', {'bodyBg':d['bodyBg'],'bg':d['bg']})
    check('runtime_logo_white_no_glow', d['logo']['color'] == 'rgb(255, 255, 255)' and d['logo']['bgi'] == 'none' and d['logo']['filter'] == 'none' and d['logo']['ts'] == 'none' and not d['hasGlow'], {'color':d['logo']['color'],'bgi':d['logo']['bgi'],'filter':d['logo']['filter'],'ts':d['logo']['ts']})
    check('runtime_mc_progress_bar_style', d['meter']['bw'] == '2px' and d['meter']['bc'] == 'rgb(255, 255, 255)' and d['meter']['bg'] == 'rgba(0, 0, 0, 0)' and d['meter']['br'] == '0px' and d['meter']['h'] == '14px' and d['meter']['w'] == '360px' and d['meter']['pad'] == '2px' and d['fill']['bg'] == 'rgb(255, 255, 255)' and d['fill']['sh'] == 'none', {'meter':d['meter'],'fill':d['fill']})
    check('runtime_progress_texts_42', d['tip'] == '小提示：一开始需要下载游戏资源' and d['phase'] == '正在下载资源' and d['pct'] == '42%' and d['aria'] == '42' and abs(float(d['fillStyle'].replace('%','')) - 42) < 1e-6 and not d['has50'], {'tip':d['tip'],'phase':d['phase'],'pct':d['pct'],'fillStyle':d['fillStyle']})
    check('runtime_original_tagline_footer_kept', d['tagline'] == '网页里的 Minecraft' and d['foot'] == '非官方 Minecraft 粉丝作品', (d['tagline'], d['foot']))
    check('runtime_all_text_white', d['logo']['color']=='rgb(255, 255, 255)' and d['meter']['color']=='rgb(255, 255, 255)' and d['taglineColor']=='rgb(255, 255, 255)' and d['footColor']=='rgb(255, 255, 255)' and d['phaseColor']=='rgb(255, 255, 255)' and d['pctColor']=='rgb(255, 255, 255)' and d['tipColor']=='rgb(255, 255, 255)', {'tagline':d['taglineColor'],'foot':d['footColor'],'phase':d['phaseColor'],'pct':d['pctColor'],'tip':d['tipColor']})
    bd = pg.evaluate("()=>{window.__TM_PROGRESS(-50,'x');var lo={w:document.getElementById('fill').style.width,p:document.getElementById('pct').textContent};window.__TM_PROGRESS(999,'y');var hi={w:document.getElementById('fill').style.width,p:document.getElementById('pct').textContent};return {lo,hi};}")
    check('runtime_progress_clamped', abs(float(bd['lo']['w'].replace('%',''))) < 1e-6 and bd['lo']['p'] == '0%' and abs(float(bd['hi']['w'].replace('%','')) - 100) < 1e-6 and bd['hi']['p'] == '100%', bd)
    check('runtime_desktop_no_errors', not errs, errs[:2])
    pg.close()

    # ---- 竖屏：原版旋转提示保留、蓝色图标变白、白字、圆角方框直接进入 ----
    pgm = b.new_page(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
    errs1 = []
    pgm.on('pageerror', lambda e: errs1.append(str(e)))
    pgm.add_init_script(STALL)
    pgm.goto(URL, wait_until='domcontentloaded', timeout=120000)
    pgm.wait_for_timeout(700)
    m = pgm.evaluate("""()=>{const b=document.getElementById('continue'),bc=getComputedStyle(b),pc=getComputedStyle(document.querySelector('#rotate .phone')),rp=getComputedStyle(document.querySelector('#rotate p')),body=getComputedStyle(document.body);
      return {rot:getComputedStyle(document.getElementById('rotate')).display,app:getComputedStyle(document.getElementById('app')).display,foot:getComputedStyle(document.querySelector('.foot')).display,text:document.querySelector('#rotate p').textContent,phone:!!document.querySelector('#rotate .phone'),phoneColor:pc.borderTopColor,pColor:rp.color,bg:getComputedStyle(document.getElementById('rotate')).backgroundColor,btnText:b.textContent,btnRadius:bc.borderTopLeftRadius,btnColor:bc.color,btnBorder:bc.borderTopColor,btnFont:bc.fontFamily,bodyFont:body.fontFamily,tagline:getComputedStyle(document.querySelector('.tagline')).color};}""")
    check('runtime_portrait_gate_white_icon_continue_btn', m['rot']=='flex' and m['app']=='none' and m['foot']=='none' and m['text']=='请把手机横过来：TinyMC 是横屏游戏' and m['phone'] and m['phoneColor']=='rgb(255, 255, 255)' and m['pColor']=='rgb(255, 255, 255)' and m['bg']=='rgb(227, 40, 59)' and m['btnText']=='直接进入' and m['btnRadius']=='14px' and m['btnColor']=='rgb(255, 255, 255)' and m['btnBorder']=='rgba(255, 255, 255, 0.88)' and m['btnFont']==m['bodyFont'] and m['tagline']=='rgb(255, 255, 255)', m)
    pgm.click('#continue'); pgm.wait_for_timeout(350)
    m1 = pgm.evaluate("()=>({rot:getComputedStyle(document.getElementById('rotate')).display,app:getComputedStyle(document.getElementById('app')).display,bg:getComputedStyle(document.getElementById('bg')).display,tip:document.getElementById('tip').textContent,tipColor:getComputedStyle(document.getElementById('tip')).color})")
    check('runtime_continue_enters_loading_portrait', m1 == {'rot':'none','app':'flex','bg':'block','tip':'小提示：一开始需要下载游戏资源','tipColor':'rgb(255, 255, 255)'}, m1)
    pgm.set_viewport_size({'width': 844, 'height': 390}); pgm.wait_for_timeout(250)
    m2 = pgm.evaluate("()=>({rot:getComputedStyle(document.getElementById('rotate')).display,app:getComputedStyle(document.getElementById('app')).display,tip:document.getElementById('tip').textContent})")
    check('runtime_landscape_restores_loading', m2 == {'rot':'none','app':'flex','tip':'小提示：一开始需要下载游戏资源'}, m2)
    check('runtime_mobile_no_errors', not errs1, errs1[:2])
    pgm.close()

    # ---- 下载失败：原版错误页 + 白色圆角重试按钮，不是 MC 按钮 ----
    pge = b.new_page(viewport={'width': 1280, 'height': 720})
    errs2 = []
    pge.on('pageerror', lambda e: errs2.append(str(e)))
    def fail_route(route):
        route.fulfill(status=500, content_type='application/octet-stream', body=b'fail')
    pge.route('**/payload.bin', fail_route)
    pge.goto(URL, wait_until='domcontentloaded', timeout=120000)
    pge.wait_for_function("()=>getComputedStyle(document.getElementById('err')).display==='block'", timeout=20000)
    e = pge.evaluate("""()=>{const r=document.getElementById('retry'),c=getComputedStyle(r);return {errDisplay:getComputedStyle(document.getElementById('err')).display,msg:document.getElementById('errMsg').textContent,meter:getComputedStyle(document.getElementById('meter')).display,tip:getComputedStyle(document.getElementById('tip')).display,retryRadius:c.borderTopLeftRadius,retryText:r.textContent,retryColor:c.color,retryBorder:c.borderTopColor,hasMcBtn:!!document.querySelector('.mc-btn')};}""")
    check('runtime_download_error_original_style', e['errDisplay'] == 'block' and 'HTTP 500' in e['msg'] and e['meter'] == 'none' and e['tip'] == 'none' and e['retryRadius'] == '99px' and e['retryText'] == '重试' and e['retryColor']=='rgb(255, 255, 255)' and e['retryBorder']=='rgba(255, 255, 255, 0.7)' and not e['hasMcBtn'] and not errs2, e)
    pge.close()

    # ---- 正常完整加载：新入口能进入游戏 ----
    pgf = b.new_page(viewport={'width': 1280, 'height': 720})
    errsf = []
    pgf.on('pageerror', lambda e: errsf.append(str(e)))
    pgf.goto(URL, wait_until='domcontentloaded', timeout=120000)
    pgf.wait_for_function("()=>window.game&&game.ui&&window.__TACZ_DATA_READY", timeout=120000)
    check('runtime_full_load_enters_game', pgf.evaluate("()=>!!(window.game&&game.ui&&window.__TACZ_DATA_READY)") and not errsf, errsf[:2])
    pgf.close()
    b.close()
print('SUMMARY', 'PASS' if FAIL == 0 else ('FAIL %d' % FAIL))
sys.exit(1 if FAIL else 0)
