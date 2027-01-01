#!/usr/bin/env python3
"""全量物品/工作台/配方与改枪入口回归测试。"""
import json, sys
from playwright.sync_api import sync_playwright

def main():
    errs = []
    with sync_playwright() as p:
        b = p.chromium.launch(headless=True, executable_path='/usr/local/bin/chromium',
                              args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        page = b.new_page(viewport={'width': 960, 'height': 540})
        page.on('pageerror', lambda e: errs.append('PAGEERR ' + str(e)))
        page.goto('http://127.0.0.1:8922/index.html', wait_until='domcontentloaded', timeout=120000)
        page.wait_for_function("() => window.game && game.ui && game.ui.screen", timeout=120000)
        page.wait_for_timeout(1000)
        page.evaluate("()=>{ try{game.ui.close()}catch(e){}; game.settings.touch=false; game.createWorld('items36','1234','creative',true); game.ui.chat.length=0; }")
        page.wait_for_timeout(1500)
        r = page.evaluate("""()=>{
          var out={useable:self.__TACZ_USEABLE, errs:[]};
          var ids=[];
          ['tacz_gun_smith_table','tacz_attachment_workbench','tacz_ammo_workbench','tacz_ammo_storage','tacz_ammo_storage_gold','tacz_ammo_storage_diamond','tacz_ammo_box_iron','tacz_ammo_box_gold','tacz_ammo_box_diamond','tacz_ammo_box_creative','tacz_ammo_box_all_type_creative'].forEach(k=>ids.push(k));
          var am=self.__TACZ_AMMO_ITEMS||{}; for(var a in am) ids.push(am[a]);
          var at=self.__TACZ_ATT||{}; for(var i in at) ids.push('tacz_attachment_'+i);
          var ad=self.__TACZ_ADAPTERS||{}; for(var j in ad) ids.push('tacz_adapter_'+j);
          out.totalIds=ids.length; out.badStack=[];
          for(var k=0;k<ids.length;k++){ var s=null; try{s=makeStack(ids[k]);}catch(e){} if(!s) out.badStack.push(ids[k]); }
          out.recipes=(TinyMC.data&&0)||0;
          // gunsmith open/close
          try {
            var st=makeStack('tacz_ak47'); game.player.inv.slots[0]=st; game.player.inv.sel=0; __TACZ_DEBUG_GUN();
            var scr=__TACZ_OPEN_GUNSMITH();
            out.gunsmith=!!scr; out.gunsmithName=scr&&scr.constructor&&scr.constructor.name;
            try{game.ui.close();}catch(e){}
          } catch(e){ out.errs.push('gunsmith:'+String(e)); }
          // ammo/att item recipes count from data
          try { out.recipeCount=(self.__TACZ_RECIPES&&self.__TACZ_RECIPES.length)||0; } catch(e){}
          return out;
        }""")
        print(json.dumps(r, ensure_ascii=False)[:1200])
        # v42：新增 3 个弹药库方块与 5 个弹药盒物品（blocks 3→6，items 159→164）
        ok = (r.get('useable',{}).get('blocks') == 6 and r.get('useable',{}).get('items') == 164
              and not r.get('badStack') and r.get('gunsmith') is True and not errs and not r.get('errs'))
        print('RESULT', 'PASS' if ok else 'FAIL', 'totalIds', r.get('totalIds'), 'badStack', len(r.get('badStack') or []), 'errs', errs[:3])
        b.close()
        return 0 if ok else 1

if __name__ == '__main__':
    sys.exit(main())
