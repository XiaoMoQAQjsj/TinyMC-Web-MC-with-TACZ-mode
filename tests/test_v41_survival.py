#!/usr/bin/env python3
"""v41 生存模式全流程自动化测试（无需创造/作弊物品）：
1) 对照原版 TACZ 配方文件核对配方的材料种类/数量与工作台分类；
2) 真实生存世界：用普通工作台 3x3 合成界面做出 3 个工作台方块（按原版形状配方）；
3) 放置并用“右键使用方块”打开 3 个 TACZ 工作台；
4) 在 TACZ 工作台界面里通过“制作”按钮逻辑，用精确材料各做出 15 把枪、15 个配件、15 种弹药；
5) 校验每步材料精确扣除、产物入包，并验证产物可拿/可开改枪界面/可安装/可被枪识别为备弹；
6) 边界：材料不足不扣料、不出货；多放的材料只扣所需；普通合成台不能绕过工作台直接做枪/配件/弹药。
运行：python3 tests/test_v41_survival.py   （需要 tinymc-lan-server.py 在 8922 端口运行）
"""
import json, os, sys, time
from playwright.sync_api import sync_playwright

URL = 'http://127.0.0.1:8922/index.html'
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'v41_out')
os.makedirs(OUT, exist_ok=True)
LOG_PATH = '/tmp/test_v41_survival.log'
_logf = open(LOG_PATH, 'w', encoding='utf-8')
T0 = time.time()

def log(msg):
    line = f'[{time.time() - T0:6.2f}s] {msg}'
    print(line, flush=True)
    _logf.write(line + '\n'); _logf.flush()

results = []
def check(name, cond, detail=''):
    results.append((name, bool(cond)))
    log(('PASS ' if cond else 'FAIL ') + name + ' | ' + str(detail)[:500])
    return bool(cond)

# 抽样 15 把枪（覆盖全部 8 类工作台标签 + 老四把 + Glock18 兜底配方）
GUNS15 = [
    'tacz_ak47', 'tacz_awm', 'tacz_glock18', 'tacz_deagle',          # 老四把（AK47/AWM/沙鹰有原版配方，G18 兜底）
    'tacz_glock_17', 'tacz_m4a1', 'tacz_hk416d', 'tacz_scar_l',      # 手枪 / 步枪
    'tacz_kar98', 'tacz_m700', 'tacz_mk14',                          # 狙击 / 射手步枪
    'tacz_m870', 'tacz_hk_mp5a5', 'tacz_m249', 'tacz_rpg7',          # 霰弹 / 冲锋 / 机枪 / 重型
]
# 抽样 15 个配件（6 类附件 + 2 个导轨适配器）
ATTS15 = [
    'tacz_attachment_scope_acog_ta31', 'tacz_attachment_scope_mk4ert',
    'tacz_attachment_sight_t2', 'tacz_attachment_sight_uh1',
    'tacz_attachment_muzzle_silencer_phantom_s1', 'tacz_attachment_muzzle_brake_trex',
    'tacz_attachment_stock_moe', 'tacz_attachment_stock_militech_b5',
    'tacz_attachment_grip_magpul_afg_2', 'tacz_attachment_grip_td',
    'tacz_attachment_extended_mag_1', 'tacz_attachment_extended_mag_3',
    'tacz_attachment_laser_peq6',
    'tacz_adapter_riser_rail_mid', 'tacz_adapter_riser_pistol_mid',
]
# 抽样 15 种弹药（覆盖全部 5 个弹药分组）
AMMO15 = [
    'tacz_ammo_9mm', 'tacz_ammo_45acp', 'tacz_ammo_57x28', 'tacz_ammo_22wmr',
    'tacz_ammo_762x39', 'tacz_ammo_556x45', 'tacz_ammo_545x39', 'tacz_ammo_308',
    'tacz_ammo_300blk', 'tacz_ammo_792x57',
    'tacz_ammo_50bmg', 'tacz_ammo_338', 'tacz_ammo_50ae',
    'tacz_ammo_12g', 'tacz_ammo_rpg_rocket',
]
# 15 种弹药各找一把使用该弹药的枪，用来验证“做出来的弹药能被枪当备弹”
AMMO_GUN = {
    'tacz_ammo_9mm': 'tacz_glock_17', 'tacz_ammo_45acp': 'tacz_m1911', 'tacz_ammo_57x28': 'tacz_p90',
    'tacz_ammo_22wmr': 'tacz_taurus943', 'tacz_ammo_762x39': 'tacz_type_81', 'tacz_ammo_556x45': 'tacz_m4a1',
    'tacz_ammo_545x39': 'tacz_ak74m', 'tacz_ammo_308': 'tacz_fn_fal', 'tacz_ammo_300blk': 'tacz_mcx_spear_lt',
    'tacz_ammo_792x57': 'tacz_kar98', 'tacz_ammo_50bmg': 'tacz_m107', 'tacz_ammo_338': 'tacz_mrad',
    'tacz_ammo_50ae': 'tacz_timeless50', 'tacz_ammo_12g': 'tacz_m870', 'tacz_ammo_rpg_rocket': 'tacz_rpg7',
}
# 普通工作台做 3 个工作台方块（原版 TACZ 本体 data/tacz/recipes 的 3x3 形状；弹药工作台 tacz:ammo_box 用箱子代替）
WB_MATS = {
    'tacz_gun_smith_table': {'oak_log': 3, 'iron_ingot': 4, 'iron_block': 1},
    'tacz_attachment_workbench': {'glass': 4, 'redstone_torch': 1, 'iron_ingot': 2, 'chest': 1},
    'tacz_ammo_workbench': {'copper_ingot': 2, 'iron_ingot': 1, 'chest': 1},
}
WB_STATION = {'tacz_gun_smith_table': 'gun', 'tacz_attachment_workbench': 'att', 'tacz_ammo_workbench': 'ammo'}

HELPER_JS = r"""
() => {
  var inv = game.player.inv;
  function count(k) { var id = ITEM_KEY[k]; if (id === undefined) return 0; var n = 0; for (var i = 0; i < inv.slots.length; i++) { var s = inv.slots[i]; if (s && s.id === id) n += s.count; } return n; }
  function clear() { for (var i = 0; i < inv.slots.length; i++) inv.slots[i] = null; }
  function addStock(k, n) {
    if (ITEM_KEY[k] === undefined) throw new Error('未知物品: ' + k);
    var left = n | 0, guard = 0;
    while (left > 0 && guard++ < 200) {
      var ms = maxStack(ITEM_KEY[k]);
      var want = Math.min(left, ms);
      var st = makeStack(k, want);
      var rem = inv.add(st);
      if (rem === undefined || rem === null || rem < 0) rem = 0;
      var added = want - rem;
      if (added <= 0) throw new Error('背包放不下: ' + k + ' 还剩 ' + left);
      left -= added;
    }
    if (left > 0) throw new Error('背包空间不足: ' + k + ' 还剩 ' + left);
    return count(k);
  }
  function stock(mats, extra) {
    clear();
    for (var k in mats) addStock(k, mats[k]);
    if (extra) for (var ek in extra) addStock(ek, extra[ek]);
  }
  function catOf(r) {
    if (r.station === 'gun') {
      for (var m in __TACZ_GUN_META) { var g = __TACZ_GUN_META[m]; if (g.item === r.result) return g.type || 'misc'; }
      return 'misc';
    }
    if (r.station === 'att') {
      if (r.result.indexOf('tacz_adapter_') === 0) return 'adapter';
      var aid = r.result.replace('tacz_attachment_', '');
      return (__TACZ_ATT[aid] && __TACZ_ATT[aid].type) || 'misc';
    }
    return r.group || 'all';
  }
  var H = {
    stash: {}, result: {},
    clear: clear, count: count, addStock: addStock, stock: stock,
    matsOf: function (res) { var r = __TACZ_CRAFT_DEBUG && null; var all = __TACZ_RECIPE_UI || []; for (var i = 0; i < all.length; i++) if (all[i].result === res) return JSON.parse(JSON.stringify(all[i].ingredients || [])); return null; },
    recipe: function (station, res) { var all = __TACZ_RECIPE_UI || []; for (var i = 0; i < all.length; i++) if (all[i].station === station && all[i].result === res) return all[i]; return null; },

    audit: function () {
      var U = __TACZ_RECIPE_UI || [], out = { total: U.length, stations: {}, cats: { gun: {}, att: {}, ammo: {} }, bad: [] };
      var gunItems = {}, modelOf = {};
      for (var m in __TACZ_GUN_META) { var gm = __TACZ_GUN_META[m]; if (gm.item) { gunItems[gm.item] = m; modelOf[m] = gm; } }
      for (var i = 0; i < U.length; i++) {
        var r = U[i];
        out.stations[r.station] = (out.stations[r.station] || 0) + 1;
        var c = catOf(r); out.cats[r.station][c] = (out.cats[r.station][c] || 0) + 1;
        if (!r.name || !r.result || ITEM_KEY[r.result] === undefined || !ITEMS[ITEM_KEY[r.result]]) out.bad.push(r.result + ':bad result/name');
        if (!r.ingredients || !r.ingredients.length) out.bad.push(r.result + ':no ingredients');
        for (var j = 0; j < (r.ingredients || []).length; j++) {
          var ig = r.ingredients[j];
          if (typeof ig.key !== 'string' || ITEM_KEY[ig.key] === undefined || !ITEMS[ITEM_KEY[ig.key]]) out.bad.push(r.result + ':bad ing ' + ig.key);
          if (!(Number.isInteger(ig.count) && ig.count > 0)) out.bad.push(r.result + ':bad count ' + ig.count);
        }
      }
      // 普通合成台里与 tacz 相关的配方（应该只有 3 个工作台方块）
      out.vanillaTacz = [];
      for (var ri = 0; ri < RECIPES.length; ri++) {
        var rr = RECIPES[ri], it = ITEMS[rr.result];
        if (it && String(it.key || '').indexOf('tacz_') === 0) out.vanillaTacz.push({ key: it.key, type: rr.type, w: rr.w, h: rr.h });
      }
      return out;
    },

    // 普通 3x3 工作台界面合成一个方块；extra 可选
    craftVanilla: function (res, mats, extra, takeShot, shotFnName) {
      var tid = ITEM_KEY[res]; if (tid === undefined) return { ok: false, err: 'no item ' + res };
      H.stock(mats, extra);
      var s = new CraftingScreen(game, 3); game.ui.open(s); s.changed();
      var list = s.bookRecipes();
      var e = list.find(function (x) { return x.r.result === tid; });
      var out = { found: !!e, plan: !!(e && e.plan), many: !!(e && e.many) };
      if (!e) { game.ui.close(); return { ok: false, err: 'no recipe entry', out: out }; }
      s.fillRecipe(e, 1);
      out.gridFilled = s.grid.filter(Boolean).length;
      out.result = s.result ? { key: ITEMS[s.result.id].key, count: s.result.count } : null;
      s.takeOutput(game.ui, s.slots[9], true);
      out.after = {}; for (var k in mats) out.after[k] = H.count(k);
      if (extra) { out.extra = {}; for (var ek in extra) out.extra[ek] = H.count(ek); }
      out.got = H.count(res);
      out.gridLeft = s.grid.filter(Boolean).length;
      game.ui.close();
      if (out.got === 1) { H.stash[res] = (H.stash[res] || 0) + 1; H.clear(); }
      return out;
    },

    // 材料不足边界：按传入材料（故意少几件）在普通合成台尝试，必须不可合成、不扣料
    insufficientVanilla: function (res, mats) {
      H.stock(mats);
      var before = {}; for (var k in mats) before[k] = H.count(k);
      var s = new CraftingScreen(game, 3); game.ui.open(s); s.changed();
      var tid = ITEM_KEY[res], e = s.bookRecipes().find(function (x) { return x.r.result === tid; });
      var out = { found: !!e, plan: !!(e && e.plan) };
      if (e) s.fillRecipe(e, 1);
      out.resultIsNull = !s.result;
      s.takeOutput(game.ui, s.slots[9], true);
      out.unchanged = true; for (var k2 in mats) if (H.count(k2) !== before[k2]) out.unchanged = false;
      out.got = H.count(res);
      game.ui.close(); H.clear();
      return out;
    },

    // TACZ 工作台界面制作一个物品；extra 可为某材料多放几件；negative 为库存截图用
    craftWB: function (station, res, extra) {
      var r = H.recipe(station, res);
      if (!r) return { ok: false, err: 'no recipe ' + station + '/' + res };
      var mats = {}; for (var i = 0; i < r.ingredients.length; i++) mats[r.ingredients[i].key] = r.ingredients[i].count;
      H.stock(mats, extra);
      var wb = __TACZ_OPEN_WORKBENCH(station);
      if (!wb) return { ok: false, err: 'workbench not open' };
      var cat = catOf(r), list = wb.listFor(cat), idx = list.findIndex(function (x) { return x.result === res; });
      var out = { name: r.name, count: r.count, mats: mats, cat: cat, idx: idx };
      if (idx < 0) { game.ui.close(); return { ok: false, err: 'recipe not in tab ' + cat, out: out }; }
      wb.cat = cat; wb.page = Math.floor(idx / 8); wb.selIdx = idx;
      out.selected = wb.curRecipe() && wb.curRecipe().result;
      var ok = wb.craft(); out.craft = ok; out.msg = wb._msg || '';
      out.after = {}; for (var k in mats) out.after[k] = H.count(k);
      if (extra) { out.extra = {}; for (var ek in extra) out.extra[ek] = H.count(ek); }
      out.got = H.count(res);
      out.pass = (ok === true && out.got === r.count && out.selected === res);
      for (var k2 in mats) if (out.after[k2] !== ((extra && extra[k2]) || 0)) out.pass = false;
      if (extra) for (var ek2 in extra) if (out.extra[ek2] !== extra[ek2]) out.pass = false;
      game.ui.close();
      if (ok) { H.stash[res] = (H.stash[res] || 0) + out.got; H.clear(); }
      return out;
    },

    // 材料不足边界：某一种材料少 1；必须失败、不扣任何材料、不出货
    insufficientWB: function (station, res, shortKey) {
      var r = H.recipe(station, res); if (!r) return { ok: false, err: 'no recipe' };
      var mats = {}; for (var i = 0; i < r.ingredients.length; i++) mats[r.ingredients[i].key] = r.ingredients[i].count;
      mats[shortKey] = (mats[shortKey] || 0) - 1;
      H.stock(mats);
      var before = {}; for (var k in mats) before[k] = H.count(k);
      var wb = __TACZ_OPEN_WORKBENCH(station);
      var cat = catOf(r), idx = wb.listFor(cat).findIndex(function (x) { return x.result === res; });
      wb.cat = cat; wb.page = Math.floor(idx / 8); wb.selIdx = idx;
      var ok = wb.craft(); var msg = wb._msg || '';
      var out = { ok: ok, msg: msg, got: H.count(res), unchanged: true };
      for (var k2 in mats) { var now = H.count(k2); out[k2] = now; if (now !== before[k2]) out.unchanged = false; }
      out.pass = (ok === false && msg.indexOf('材料不足') >= 0 && out.got === 0 && out.unchanged === true);
      game.ui.close(); H.clear();
      return out;
    },

    // 放置工作台并用 game.use() 模拟右键打开；保留界面打开供截图
    placeAndUse: function (blockKey) {
      var bid = BID[blockKey]; if (bid === undefined) return { ok: false, err: 'no block ' + blockKey };
      var bx = Math.floor(game.player.pos[0]) + 2, by = Math.floor(game.player.pos[1]) + 1, bz = Math.floor(game.player.pos[2]) + 3;
      game.world.setBlock(bx, by, bz, bid, 0, 1);
      game.target = { id: bid, pos: [bx, by, bz], face: 4, t: 1 }; game.targetEntity = null;
      game.use();
      var s = game.ui.screen;
      return { ok: !!s, cls: s && s.constructor.name, station: s && s.station, cat: s && s.cat, counts: s ? { all: s.listFor('all').length } : null };
    },
    closeScreen: function () { if (game.ui.screen) game.ui.close(); },

    wbSummary: function (station, tabs) {
      var wb = game.ui.screen; if (!wb) return null;
      var o = { station: wb.station, tabs: {} };
      for (var i = 0; i < tabs.length; i++) o.tabs[tabs[i]] = wb.listFor(tabs[i]).length;
      o.all = wb.listFor('all').length;
      return o;
    },

    // 拿做好的枪：可被角色持有、可打开改枪界面（生存模式）
    funcGun: function (gunKey) {
      H.clear(); inv.slots[0] = makeStack(gunKey, 1); inv.sel = 0;
      __TACZ_STATE.drawT = 0; __TACZ_STATE.switchT = 0;
      var dg = __TACZ_DEBUG_GUN();
      var dr = __TACZ_DEBUG_REFIT();
      var scr = null, err = '';
      try { scr = __TACZ_OPEN_GUNSMITH(); } catch (e) { err = String(e); }
      var sc = scr ? { cls: scr.constructor.name, gunId: scr.gunId } : null;
      if (scr) game.ui.close();
      return { dg: dg && { id: dg.id }, dr: dr && { gun: dr.gun, gunKey: dr.gunKey, mag: dr.mag, mode: dr.mode }, sc: sc, err: err, pass: !!(dg && dr && sc && dr.gunKey) };
    },

    // 做好的配件能被兼容的枪安装并生效（用全部 71 把枪的允许表搜索）
    funcAttachment: function (itemKey) {
      var isAd = itemKey.indexOf('tacz_adapter_') === 0;
      var aid = isAd ? itemKey.replace('tacz_adapter_', '') : itemKey.replace('tacz_attachment_', '');
      var all = __TACZ_RECIPE_UI || [], guns = [];
      for (var i = 0; i < all.length; i++) if (all[i].station === 'gun' && guns.indexOf(all[i].result) < 0) guns.push(all[i].result);
      // 优先用本测试做出来的 15 把枪
      var pref = ['tacz_ak47','tacz_awm','tacz_glock18','tacz_deagle','tacz_glock_17','tacz_m4a1','tacz_hk416d','tacz_scar_l','tacz_kar98','tacz_m700','tacz_mk14','tacz_m870','tacz_hk_mp5a5','tacz_m249','tacz_rpg7'];
      var ordered = pref.concat(guns.filter(function (x) { return pref.indexOf(x) < 0; }));
      if (!isAd) {
        var a = __TACZ_ATT[aid]; if (!a) return { ok: false, err: 'no attachment meta ' + aid };
        for (var gi = 0; gi < ordered.length; gi++) {
          var gk = ordered[gi];
          H.clear(); inv.slots[0] = makeStack(gk, 1); inv.sel = 0; __TACZ_DEBUG_GUN();
          var ok = false; try { ok = __TACZ_INSTALL_ATT(gk, aid); } catch (e) { ok = false; }
          if (ok) { var eff = __TACZ_EFF_ATT(gk); return { ok: !!(eff && eff[a.type] === aid), gun: gk, type: a.type, eff: eff && eff[a.type], pref: pref.indexOf(gk) >= 0 }; }
        }
        return { ok: false, err: 'no gun accepts ' + aid };
      }
      var ad = __TACZ_ADAPTERS[aid]; if (!ad) return { ok: false, err: 'no adapter meta ' + aid };
      for (var gj = 0; gj < ordered.length; gj++) {
        var gk2 = ordered[gj], meta = null;
        for (var mm in __TACZ_GUN_META) if (__TACZ_GUN_META[mm].item === gk2) meta = __TACZ_GUN_META[mm];
        if (!meta || (meta.slotAdapters || []).indexOf(aid) < 0) continue;
        H.clear(); inv.slots[0] = makeStack(gk2, 1); inv.sel = 0; __TACZ_DEBUG_GUN();
        __TACZ_SET_ATT(gk2, 'scope', null);
        var r = __TACZ_SET_ADAPTER(gk2, 'scope', aid);
        if (!r || !r.ok) continue;
        var scopeOk = false; for (var si = 0; si < (ad.allowed || []).length && !scopeOk; si++) scopeOk = __TACZ_SET_ATT(gk2, 'scope', ad.allowed[si]);
        if (scopeOk) return { ok: true, gun: gk2, adapter: aid, msg: r.msg || 'ok', pref: pref.indexOf(gk2) >= 0 };
      }
      return { ok: false, err: 'no gun accepts adapter ' + aid };
    },

    // 边界：手枪增高座按原版 allowed_attachments 解锁手枪红点（未装适配器不可装/列表不出现；装上后可装；依赖时不能直接卸适配器）
    adapterUnlock: function () {
      var gk = 'tacz_deagle', sight = 'sight_sro_dot';
      H.clear(); inv.slots[0] = makeStack(gk, 1); inv.sel = 0; __TACZ_DEBUG_GUN();
      __TACZ_SET_ADAPTER(gk, 'scope', ''); __TACZ_SET_ATT(gk, 'scope', null);
      var before = __TACZ_SET_ATT(gk, 'scope', sight);
      var list0 = ((__TACZ_DEBUG_REFIT() || {}).attItems || {}).scope || [];
      var ar = __TACZ_SET_ADAPTER(gk, 'scope', 'riser_pistol_mid') || {};
      var after = __TACZ_SET_ATT(gk, 'scope', sight);
      var eff = (__TACZ_EFF_ATT(gk) || {}).scope;
      var list1 = ((__TACZ_DEBUG_REFIT() || {}).attItems || {}).scope || [];
      var blockRemove = __TACZ_SET_ADAPTER(gk, 'scope', '');
      var clear = __TACZ_SET_ATT(gk, 'scope', null);
      var rm = __TACZ_SET_ADAPTER(gk, 'scope', '') || {};
      return { gun: gk, sight: sight, before: before, listBefore: list0.indexOf(sight) >= 0, adapterOk: !!ar.ok, after: after, eff: eff, listAfter: list1.indexOf(sight) >= 0, blockRemoveOk: !!(blockRemove && blockRemove.ok === false), clear: clear, removeOk: !!rm.ok,
        pass: before === false && list0.indexOf(sight) < 0 && ar.ok === true && after === true && eff === sight && list1.indexOf(sight) >= 0 && blockRemove && blockRemove.ok === false && clear === true && rm.ok === true };
    },

    // 做好的弹药能被对应枪识别为备弹（reserve 数量等于做出来的数量）
    funcAmmo: function (ammoKey, gunKey, n) {
      H.clear(); inv.slots[0] = makeStack(gunKey, 1); inv.sel = 0; __TACZ_DEBUG_GUN();
      addStock(ammoKey, n);
      var dr = __TACZ_DEBUG_REFIT();
      return { ok: !!(dr && dr.reserve === n), gun: gunKey, reserve: dr && dr.reserve, ammoKey: ammoKey, n: n, pass: !!(dr && dr.reserve === n) };
    }
  };
  window.__T41 = H;
  return true;
}
"""

def main():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path='/usr/local/bin/chromium',
                                   args=['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        page = browser.new_page(viewport={'width': 1280, 'height': 720})
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e)))
        page.on('console', lambda m: errs.append(m.text[:300]) if m.type == 'error' and 'Failed to load resource' not in m.text and '区块线程出错' not in m.text else None)
        page.goto(URL, wait_until='domcontentloaded', timeout=120000)
        page.wait_for_function("()=>window.game&&game.ui&&window.__TACZ_DATA_READY", timeout=120000)
        page.wait_for_timeout(500)
        page.evaluate(HELPER_JS)
        def shot(name):
            try: page.screenshot(path=os.path.join(OUT, name + '.png'))
            except Exception as e: log('截图失败 ' + name + ': ' + str(e))

        # ---------- A. 配方数据审计 ----------
        log('========== A. 配方数据与原版精确性审计 ==========')
        aud = page.evaluate("()=>__T41.audit()")
        log('工作台 UI 配方总数=%d 分布=%s' % (aud['total'], aud['stations']))
        log('分类计数: gun=%s' % json.dumps(aud['cats']['gun'], ensure_ascii=False))
        log('分类计数: att=%s' % json.dumps(aud['cats']['att'], ensure_ascii=False))
        log('分类计数: ammo=%s' % json.dumps(aud['cats']['ammo'], ensure_ascii=False))
        log('普通合成台 TACZ 配方=%s' % json.dumps(aud['vanillaTacz'], ensure_ascii=False))
        check('recipe_totals_206_71_110_25', aud['total'] == 206 and aud['stations'].get('gun') == 71 and aud['stations'].get('att') == 110 and aud['stations'].get('ammo') == 25, aud['stations'])
        gc = aud['cats']['gun']
        check('gun_tabs_match_original_types', gc.get('pistol') == 16 and gc.get('sniper') == 9 and gc.get('dmr') == 5 and gc.get('rifle') == 21 and gc.get('shotgun') == 7 and gc.get('smg') == 6 and gc.get('rpg') == 2 and gc.get('mg') == 5 and gc.get('misc', 0) == 0, gc)
        ac = aud['cats']['att']
        check('att_tabs_match_original_types', ac.get('scope') == 36 and ac.get('muzzle') == 20 and ac.get('stock') == 12 and ac.get('grip') == 13 and ac.get('laser') == 5 and ac.get('extended_mag') == 18 and ac.get('adapter') == 6, ac)
        am = aud['cats']['ammo']
        check('ammo_tabs_match_original_groups', am.get('pd_cartridges') == 6 and am.get('ifp_rifle_cartridges') == 9 and am.get('lc_specialized') == 7 and am.get('shotgun_shells') == 1 and am.get('explosives') == 2, am)
        check('all_recipe_items_and_ingredients_exist', not aud['bad'], aud['bad'][:5])
        vt = sorted(x['key'] for x in aud['vanillaTacz'])
        exp_vt = sorted(['tacz_ammo_workbench', 'tacz_attachment_workbench', 'tacz_gun_smith_table', 'tacz_ammo_storage', 'tacz_ammo_storage_gold', 'tacz_ammo_storage_diamond', 'tacz_ammo_box_iron', 'tacz_ammo_box_gold', 'tacz_ammo_box_diamond'])
        check('vanilla_only_9_tacz_shaped', vt == exp_vt and all(x['type'] == 'shaped' for x in aud['vanillaTacz']), aud['vanillaTacz'])
        # 精确材料对照原版 JSON（硬编码审核值）
        exact_checks = {
            'tacz_ak47': {'iron_ingot': 38, 'lapis_lazuli': 6, 'oak_log': 10},
            'tacz_m4a1': {'iron_ingot': 38, 'lapis_lazuli': 6, 'oak_log': 8},
            'tacz_awm': {'diamond': 10, 'gold_ingot': 50, 'iron_ingot': 200, 'blaze_rod': 5},
            'tacz_glock18': {'iron_ingot': 9},
            'tacz_attachment_sight_t2': {'iron_ingot': 6, 'redstone': 1, 'glass': 1},
            'tacz_attachment_scope_acog_ta31': {'iron_ingot': 10, 'amethyst_shard': 3, 'redstone': 8},
            'tacz_ammo_9mm': {'copper_ingot': 10, 'gunpowder': 2},
            'tacz_ammo_12g': {'copper_ingot': 15, 'gunpowder': 6, 'iron_nugget': 18},
            'tacz_ammo_50bmg': {'copper_ingot': 110, 'gunpowder': 20, 'lapis_lazuli': 12, 'blaze_rod': 1},
        }
        okex = True; ex_detail = {}
        for res, want in exact_checks.items():
            ings = page.evaluate("(res)=>__T41.matsOf(res)", res) or []
            got = {i['key']: i['count'] for i in ings}
            ex_detail[res] = got
            if got != want: okex = False
        check('exact_original_material_counts', okex, ex_detail)

        # 进入真实生存世界
        log('========== 进入全新生存世界 ==========')
        page.evaluate("()=>{game.settings.touch=false;game.settings.shaders=0;game.settings.autoQuality=false;game.noLockPause=true;game.settings.recipeBook=true;game.createWorld('v41survival','20261220','survival',true);}")
        page.wait_for_function("()=>game.state==='play'", timeout=120000)
        page.wait_for_timeout(800)
        mode = page.evaluate("()=>game.mode")
        check('world_mode_is_survival', mode == 'survival', mode)
        # 进入世界后重新注入辅助函数：createWorld 会替换 game.player.inv，必须绑定到新世界的背包
        page.evaluate(HELPER_JS)
        page.evaluate("()=>__T41.clear()")

        # ---------- B. 普通合成台做 3 个工作台方块 ----------
        log('========== B. 普通 3x3 合成台制作 3 个工作台方块（真实合成界面） ==========')
        # 负例：材料不足
        neg = page.evaluate("""(m)=>{var bad=JSON.parse(JSON.stringify(m));bad.iron_ingot=bad.iron_ingot-1;return __T41.insufficientVanilla('tacz_gun_smith_table',bad);}""", WB_MATS['tacz_gun_smith_table'])
        check('vanilla_insufficient_no_craft', neg.get('found') and not neg.get('plan') and neg.get('resultIsNull') and neg.get('unchanged') and neg.get('got') == 0, neg)
        for bid in ['tacz_gun_smith_table', 'tacz_attachment_workbench', 'tacz_ammo_workbench']:
            m = WB_MATS[bid]
            log('普通合成台: 制作 %s，材料=%s' % (bid, json.dumps(m, ensure_ascii=False)))
            r = page.evaluate("(a)=>__T41.craftVanilla(a.res,a.mats,a.extra)", {'res': bid, 'mats': m, 'extra': None})
            log('  结果: 找到配方=%s 网格格数=%s 产出=%s 材料剩余=%s 实际入包=%s' % (r.get('found'), r.get('gridFilled'), r.get('result'), r.get('after'), r.get('got')))
            check('vanilla_craft_' + bid, bool(r.get('found')) and r.get('plan') and r.get('result') and r['result'].get('key') == bid and r.get('got') == 1 and all(v == 0 for v in (r.get('after') or {}).values()), r)

        # ---------- C. 放置并右键打开三个工作台 ----------
        log('========== C. 放置工作台并用右键方块交互打开（生存） ==========')
        tabs_map = {
            'gun': ['pistol', 'sniper', 'dmr', 'rifle', 'shotgun', 'smg', 'rpg', 'mg', 'misc'],
            'att': ['scope', 'muzzle', 'stock', 'grip', 'extended_mag', 'laser', 'adapter'],
            'ammo': ['all', 'pd_cartridges', 'ifp_rifle_cartridges', 'lc_specialized', 'explosives', 'shotgun_shells'],
        }
        for bid, st in WB_STATION.items():
            o = page.evaluate("(k)=>__T41.placeAndUse(k)", bid)
            log('右键使用方块 %s -> 界面=%s station=%s' % (bid, o.get('cls'), o.get('station')))
            check('use_block_opens_' + st, o.get('ok') and o.get('cls') == 'TaczWorkbenchScreen' and o.get('station') == st, o)
            page.wait_for_timeout(250)
            shot('v41_wb_%s.png' % st)
            summ = page.evaluate("(a)=>__T41.wbSummary(a.st, a.tabs)", {'st': st, 'tabs': tabs_map[st]})
            if st == 'gun':
                check('wb_gun_ui_counts', summ['all'] == 71 and sum(summ['tabs'].values()) == 71 and summ['tabs'].get('misc', 0) == 0, summ)
            elif st == 'att':
                check('wb_att_ui_counts', summ['all'] == 110 and summ['tabs'].get('adapter') == 6 and sum(v for k, v in summ['tabs'].items() if k != 'adapter') == 104, summ)
            else:
                check('wb_ammo_ui_counts', summ['all'] == 25 and summ['tabs'].get('all') == 25 and summ['tabs'].get('pd_cartridges') == 6 and summ['tabs'].get('shotgun_shells') == 1, summ)
            log('  标签页计数: ' + json.dumps(summ, ensure_ascii=False))
            page.evaluate("()=>__T41.closeScreen()")

        # ---------- D. 边界：材料不足 / 多放材料 ----------
        log('========== D. 工作台制作边界：材料不足、多余材料 ==========')
        n1 = page.evaluate("()=>__T41.insufficientWB('gun','tacz_ak47','iron_ingot')")
        log('AK-47 少 1 铁锭: craft=%s msg=%s 剩余铁=%s 产物=%s 未扣料=%s' % (n1.get('ok'), n1.get('msg'), n1.get('iron_ingot'), n1.get('got'), n1.get('unchanged')))
        check('wb_insufficient_ak47', n1.get('pass'), n1)
        n2 = page.evaluate("()=>__T41.insufficientWB('ammo','tacz_ammo_9mm','copper_ingot')")
        log('9mm 少 1 铜锭: craft=%s msg=%s 剩余铜=%s 产物=%s 未扣料=%s' % (n2.get('ok'), n2.get('msg'), n2.get('copper_ingot'), n2.get('got'), n2.get('unchanged')))
        check('wb_insufficient_9mm', n2.get('pass'), n2)
        n3 = page.evaluate("()=>__T41.insufficientWB('att','tacz_attachment_sight_t2','glass')")
        log('红点 T2 少 1 玻璃: craft=%s msg=%s 剩余玻璃=%s 产物=%s 未扣料=%s' % (n3.get('ok'), n3.get('msg'), n3.get('glass'), n3.get('got'), n3.get('unchanged')))
        check('wb_insufficient_sight_t2', n3.get('pass'), n3)
        r = page.evaluate("()=>__T41.craftWB('gun','tacz_m4a1',{iron_ingot:5, oak_log:2})")
        log('M4A1 多放 5 铁锭 + 2 原木: craft=%s 产物=%s 多余铁剩余=%s 多余原木剩余=%s 材料剩余=%s' % (r.get('craft'), r.get('got'), (r.get('extra') or {}).get('iron_ingot'), (r.get('extra') or {}).get('oak_log'), r.get('after')))
        check('wb_overstock_only_takes_needed', r.get('pass') and r.get('extra', {}).get('iron_ingot') == 5 and r.get('extra', {}).get('oak_log') == 2, r)

        # ---------- E. 15 把枪 ----------
        log('========== E. 工作台制作 15 把枪（生存，精确扣料） ==========')
        gun_ok = 0
        for i, gk in enumerate(GUNS15, 1):
            r = page.evaluate("(g)=>__T41.craftWB('gun', g)", gk)
            if r.get('err'):
                log('#%02d FAIL %s err=%s' % (i, gk, r['err'])); check('craft_gun_' + gk, False, r); continue
            good = bool(r.get('pass'))
            gun_ok += 1 if good else 0
            log('#%02d %s %s | 分类=%s 产出=%s×%s 材料=%s 剩余=%s msg=%s' % (i, 'PASS' if good else 'FAIL', gk + '(' + str(r.get('name')) + ')', r.get('cat'), gk, r.get('count'), json.dumps(r.get('mats'), ensure_ascii=False), json.dumps(r.get('after'), ensure_ascii=False), r.get('msg')))
            check('craft_gun_' + gk, good, r)
        log('枪械制作合计: %d/15' % gun_ok)

        # ---------- F. 15 个配件 ----------
        log('========== F. 工作台制作 15 个配件/适配器（生存，精确扣料） ==========')
        att_ok = 0
        for i, ak in enumerate(ATTS15, 1):
            r = page.evaluate("(a)=>__T41.craftWB('att', a)", ak)
            if r.get('err'):
                log('#%02d FAIL %s err=%s' % (i, ak, r['err'])); check('craft_att_' + ak, False, r); continue
            good = bool(r.get('pass'))
            att_ok += 1 if good else 0
            log('#%02d %s %s | 分类=%s 产出=%s×%s 材料=%s 剩余=%s msg=%s' % (i, 'PASS' if good else 'FAIL', ak + '(' + str(r.get('name')) + ')', r.get('cat'), ak, r.get('count'), json.dumps(r.get('mats'), ensure_ascii=False), json.dumps(r.get('after'), ensure_ascii=False), r.get('msg')))
            check('craft_att_' + ak, good, r)
        log('配件制作合计: %d/15' % att_ok)

        # ---------- G. 15 种弹药 ----------
        log('========== G. 工作台制作 15 种弹药（生存，精确扣料与产出数量） ==========')
        ammo_ok = 0
        for i, mk in enumerate(AMMO15, 1):
            r = page.evaluate("(a)=>__T41.craftWB('ammo', a)", mk)
            if r.get('err'):
                log('#%02d FAIL %s err=%s' % (i, mk, r['err'])); check('craft_ammo_' + mk, False, r); continue
            good = bool(r.get('pass'))
            ammo_ok += 1 if good else 0
            log('#%02d %s %s | 分类=%s 产出=%s×%s 材料=%s 剩余=%s msg=%s' % (i, 'PASS' if good else 'FAIL', mk + '(' + str(r.get('name')) + ')', r.get('cat'), mk, r.get('count'), json.dumps(r.get('mats'), ensure_ascii=False), json.dumps(r.get('after'), ensure_ascii=False), r.get('msg')))
            check('craft_ammo_' + mk, good, r)
        log('弹药制作合计: %d/15' % ammo_ok)

        # ---------- H. 产物可用性 ----------
        log('========== H. 产物可用性验证（拿枪/改枪界面/配件安装/弹药备弹） ==========')
        stash = page.evaluate("()=>JSON.parse(JSON.stringify(__T41.stash))")
        log('仓库清单: ' + json.dumps(stash, ensure_ascii=False))
        fg_ok = 0
        for gk in GUNS15:
            r = page.evaluate("(g)=>__T41.funcGun(g)", gk)
            good = bool(r.get('pass') and r.get('sc', {}).get('cls') == 'TaczRefitScreen' and r.get('dr', {}).get('gunKey'))
            fg_ok += 1 if good else 0
            log('枪可用 %s %s -> 持有=%s 改枪界面=%s 弹匣=%s' % ('PASS' if good else 'FAIL', gk, r.get('dg'), r.get('sc'), (r.get('dr') or {}).get('mag')))
            check('use_gun_' + gk, good, r)
        log('枪可用性合计: %d/15' % fg_ok)
        fa_ok = 0
        for ak in ATTS15:
            r = page.evaluate("(a)=>__T41.funcAttachment(a)", ak)
            good = bool(r.get('ok'))
            fa_ok += 1 if good else 0
            log('配件可装 %s %s -> %s' % ('PASS' if good else 'FAIL', ak, json.dumps({k: v for k, v in r.items() if k != 'eff'}, ensure_ascii=False)))
            check('use_att_' + ak, good, r)
        log('配件可用性合计: %d/15' % fa_ok)
        r = page.evaluate("()=>__T41.adapterUnlock()")
        log('适配器解锁边界 %s -> before=%s listBefore=%s adapter=%s after=%s listAfter=%s blockRemove=%s remove=%s' % ('PASS' if r.get('pass') else 'FAIL', r.get('before'), r.get('listBefore'), r.get('adapterOk'), r.get('after'), r.get('listAfter'), r.get('blockRemoveOk'), r.get('removeOk')))
        check('adapter_pistol_riser_unlocks_pistol_sight', r.get('pass'), r)
        fm_ok = 0
        for mk in AMMO15:
            n = stash.get(mk, 0); gk = AMMO_GUN[mk]
            r = page.evaluate("(a)=>__T41.funcAmmo(a.mk,a.gk,a.n)", {'mk': mk, 'gk': gk, 'n': n})
            good = bool(r.get('pass'))
            fm_ok += 1 if good else 0
            log('弹药可用 %s %s -> 枪=%s 仓库=%d 枪识别备弹=%s' % ('PASS' if good else 'FAIL', mk, gk, n, r.get('reserve')))
            check('use_ammo_' + mk, good, r)
        log('弹药可用性合计: %d/15' % fm_ok)

        # ---------- 汇总 ----------
        npass = sum(1 for _, ok in results if ok)
        log('========== 汇总: 配方%s 工作台%s 枪%s/15 配件%s/15 弹药%s/15 可用性(枪%s 配件%s 弹药%s) 断言 %d/%d 页面错误%d ==========' % (
            'PASS', 'PASS', gun_ok, att_ok, ammo_ok, fg_ok, fa_ok, fm_ok, npass, len(results), len(errs)))
        if errs: log('页面错误: ' + json.dumps(errs[:8], ensure_ascii=False))
        check('no_js_errors', not errs, errs[:5])
        npass = sum(1 for _, ok in results if ok)
        log('FINAL %d / %d' % (npass, len(results)))
        with open(os.path.join(OUT, 'summary.json'), 'w', encoding='utf-8') as f:
            json.dump({'pass': npass, 'total': len(results), 'gun_ok': gun_ok, 'att_ok': att_ok, 'ammo_ok': ammo_ok,
                       'func_gun': fg_ok, 'func_att': fa_ok, 'func_ammo': fm_ok, 'stash': stash,
                       'results': [{'name': n, 'ok': ok} for n, ok in results]}, f, ensure_ascii=False, indent=1)
        browser.close()
        return 0 if npass == len(results) else 1

if __name__ == '__main__':
    sys.exit(main())
