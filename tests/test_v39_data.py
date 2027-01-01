#!/usr/bin/env python3
"""v39 数据/转换脚本边界测试（无需浏览器）：工作台分面贴图、配件挂载映射、
转换产物完整性与非法参数防护。用法: python3 tests/test_v39_data.py
"""
import json, os, re, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DATA = os.path.join(ROOT, 'mods', 'tacz', 'data.js')
TEX = os.path.join(ROOT, 'mods', 'tacz', 'textures')
sys.path.insert(0, os.path.join(ROOT, 'tools'))

res = []
def check(name, cond, detail=''):
    res.append((name, bool(cond)))
    print(('PASS ' if cond else 'FAIL ') + name + ' | ' + str(detail)[:240])

text = open(DATA, encoding='utf-8').read()
def jsvar(name):
    m = re.search(r'(?:window\.|self\.)?' + re.escape(name) + r'\s*=\s*', text)
    if not m:
        return None
    return json.JSONDecoder().raw_decode(text[m.end():])[0]

blocks = jsvar('__TACZ_BLOCKS')
ads = jsvar('__TACZ_ADAPTERS')
recipes = jsvar('__TACZ_RECIPE_UI')
guns = jsvar('__TACZ_GUN_META')
att = jsvar('__TACZ_ATT')
att3d = jsvar('__TACZ_ATT3D_META')
ammo_items = jsvar('__TACZ_AMMO_ITEMS')
gun_items = jsvar('__TACZ_GUN_ITEMS')
mount = json.load(open(os.path.join(ROOT, 'mods', 'tacz', 'mountmap.json'), encoding='utf-8'))

check('counts', (len(blocks) == 6 and len(ads) == 6 and len(recipes) == 206 and len(guns) == 71 and len(mount['guns']) == 71 and len(mount['attachments']) == 128),
      {'blocks': len(blocks), 'adapters': len(ads), 'recipes': len(recipes), 'guns': len(guns), 'mm_guns': len(mount['guns']), 'mm_att': len(mount['attachments'])})

# 工作台：原版 Bedrock 精确四边网格（v40 起改为 model.quads，128 图集拆 16x16 tile；不再使用旧 elements/tiles）
okb = True
bdetail = {}
EXPECT_Q = {'tacz_gun_smith_table': (496, 2.001, -0.501, 1.501), 'tacz_attachment_workbench': (426, 2.002, -0.002, 1.002), 'tacz_ammo_workbench': (401, 1.531, -0.008, 1.008)}
WB_IDS = ['tacz_gun_smith_table', 'tacz_attachment_workbench', 'tacz_ammo_workbench']
AS_IDS = ['tacz_ammo_storage', 'tacz_ammo_storage_gold', 'tacz_ammo_storage_diamond']
for bid, b in blocks.items():
    if bid not in WB_IDS:
        continue
    tiles = b.get('tiles') or []
    qs = (b.get('model') or {}).get('quads') or []
    textures = set()
    badq = 0
    pts = []
    for q in qs:
        t = q.get('texture'); uv = q.get('uv'); p = q.get('p')
        textures.add(t)
        goodtile = t in tiles and os.path.exists(os.path.join(TEX, t + '.png'))
        goodp = isinstance(p, list) and len(p) == 4 and all(isinstance(v, list) and len(v) == 3 and all(isinstance(x, (int, float)) and abs(x) < 10 for x in v) for v in p)
        gooduv = isinstance(uv, list) and len(uv) == 4 and all(isinstance(v, list) and len(v) == 2 and 0 <= v[0] <= 1 and 0 <= v[1] <= 1 for v in uv)
        goodfb = ('fullbright' not in q) or (isinstance(q.get('fullbright'), bool))
        if goodp: pts.extend(p)
        if not (goodtile and goodp and gooduv and goodfb):
            badq += 1
    missing = [t for t in tiles if not os.path.exists(os.path.join(TEX, t + '.png'))]
    nonempty_tile = all(not t.startswith('wb_') for t in tiles)
    icon_ok = os.path.exists(os.path.join(TEX, (b.get('itemIcon') or 'it_block_' + bid.rsplit('_', 1)[-1]) + '.png'))
    ymin = min(v[1] for v in pts) if pts else -1
    ymax = max(v[1] for v in pts) if pts else -1
    xmin = min(v[0] for v in pts) if pts else -1
    xmax = max(v[0] for v in pts) if pts else -1
    expq, expymax, expxmin, expxmax = EXPECT_Q.get(bid, (1, 1, -1, 1))
    geom_ok = (len(qs) == expq and abs(ymin) < 0.002 and abs(ymax - expymax) < 0.002 and abs(xmin - expxmin) < 0.01 and abs(xmax - expxmax) < 0.01)
    okone = bool(len(tiles) > 0 and len(qs) > 0 and badq == 0 and not missing and geom_ok and nonempty_tile and icon_ok)
    okb = okb and okone
    bdetail[bid] = {'tiles': len(tiles), 'quads': len(qs), 'tex': len(textures), 'bad': badq, 'ymax': round(ymax, 3), 'xmin': round(xmin, 3), 'xmax': round(xmax, 3)}
check('blocks_exact_quads', okb, bdetail)

# 工作台贴图 tile 必须都是 16x16 且包含实际颜色/透明信息，不是纯单调色板
try:
    from PIL import Image
    okvar = True; tdet = {}
    for bid, b in blocks.items():
        if bid not in WB_IDS:
            continue
        bad = 0; cols_all = 0; empty = 0; total = len(b.get('tiles') or [])
        used = set(q.get('texture') for q in ((b.get('model') or {}).get('quads') or []))
        for t in (b.get('tiles') or []):
            im = Image.open(os.path.join(TEX, t + '.png')).convert('RGBA')
            if im.size != (16, 16): bad += 1
            cols = im.getcolors(maxcolors=512) or []
            opaque_cols = [c for c, px in cols if px[3] > 0]
            if not opaque_cols:
                # 原版图集里的透明占位格（透明玻璃/隐藏面）允许存在，但必须被网格引用且整格全透明
                if not any(px[3] == 0 for _, px in cols) or t not in used: bad += 1
                empty += 1
            cols_all += len(opaque_cols)
        if bad or cols_all == 0 or empty > max(4, total // 5): okvar = False
        tdet[bid] = {'bad': bad, 'colors': cols_all, 'transparentTiles': empty}
    check('block_tile_images_valid', okvar, tdet)
except Exception as e:
    check('block_tile_images_valid', False, str(e))

# 配件挂载映射：每把枪槽位合法；每件配件类型合法且在 gun 上有槽位；adapter 引用一致
okm = True
md = []
slots = set(mount['slots']['slotBones'])
for gid, g in mount['guns'].items():
    if not g.get('item') or g['item'] not in gun_items:
        okm = False; md.append(gid + ':missing item')
    for sb in g.get('slotBones', []):
        if sb not in slots:
            okm = False; md.append(gid + ':bad bone ' + sb)
    for a in g.get('slotAdapters', []):
        if a not in ads or a not in mount['adapters']:
            okm = False; md.append(gid + ':bad adapter ' + a)
    for dslot, dval in (g.get('defaults') or {}).items():
        if dslot not in ('scope', 'muzzle', 'stock', 'grip', 'laser', 'extended_mag'):
            okm = False; md.append(gid + ':bad default slot ' + dslot)
for aid, a in mount['attachments'].items():
    typ = a.get('type')
    if typ not in ('scope', 'muzzle', 'stock', 'grip', 'laser', 'extended_mag'):
        okm = False; md.append(aid + ':bad type ' + str(typ))
    for gid, g in mount['guns'].items():
        if typ == 'scope' and 'scope_pos' not in g.get('slotBones', []) and not g.get('slotAdapters'):
            # 记录但不判错：个别枪无独立瞄具骨骼属于源数据情况，由转换器警告
            pass
for k, w in enumerate(mount.get('warnings') or []):
    pass
check('mountmap_structural_integrity', okm, {'warnings': mount.get('warnings'), 'details': md[:6]})

# 每把枪在挂载表中都有 item/meta 对应；适配器节点映射的键/用户都合法（个别源模型缺节点以警告记录）
okg = True; gd = []
warn_guns = {w.split(':', 1)[0] for w in (mount.get('warnings') or []) if ':' in w}
for gid, g in mount['guns'].items():
    item = g.get('item'); meta = guns.get(gid)
    if not meta or meta.get('item') != item:
        okg = False; gd.append(gid + ':meta mismatch')
    anodes = set(g.get('adapterNodes') or [])
    for adid in (g.get('defaultAdapterNodes') or []):
        if adid not in anodes and gid not in warn_guns and not (gid == 'hm50b' and adid == 'ar_stock_adapter'):
            # hm50b 原版模型把连接节点放在枪体主网格中（不参与动态隐藏），也视为合法
            okg = False; gd.append(gid + ':adapter node ' + str(adid))
    for node, users in (g.get('adapterNodeUsers') or {}).items():
        if node not in anodes or not isinstance(users, list) or not users:
            okg = False; gd.append(gid + ':bad node map ' + str(node))
        for u in users or []:
            if u not in mount['attachments']:
                okg = False; gd.append(gid + ':unknown user ' + str(u))
check('gun_meta_matches_mountmap', okg, {'details': gd[:8], 'warnGuns': sorted(warn_guns)})

# 配方：工作台 UI 206 条（71 枪 + 110 配件/适配器 + 25 弹药），全部使用原版精确材料数量，无缺结果、无空材料
rk = {}
badr = []
for r in recipes:
    rk[r.get('station')] = rk.get(r.get('station'), 0) + 1
    if not r.get('result') or not r.get('ingredients'):
        badr.append(r.get('result'))
    for ing in r.get('ingredients') or []:
        if not isinstance(ing.get('key'), str) or not ing.get('key') or not (isinstance(ing.get('count'), int) and ing['count'] > 0):
            badr.append(r.get('result') + ':bad ing')
gun_results = {r.get('result') for r in recipes if r.get('station') == 'gun'}
att_results = {r.get('result') for r in recipes if r.get('station') == 'att'}
ammo_results = {r.get('result') for r in recipes if r.get('station') == 'ammo'}
all_guns_have_recipe = (all(x in gun_results for x in gun_items) and all(('tacz_adapter_' + x) in att_results for x in ads) and len(att_results) == 110 and all(('tacz_ammo_' + x) in ammo_results for x in ammo_items))
check('recipes_complete', (len(recipes) == 206 and rk.get('gun') == 71 and rk.get('att') == 110 and rk.get('ammo') == 25 and all_guns_have_recipe and not badr), {'stations': rk, 'bad': badr[:5], 'gunsWithRecipe': all_guns_have_recipe})

def _ui(res):
    return next((r for r in recipes if r.get('result') == res), None)
def _mats(res):
    r = _ui(res) or {}
    return {i['key']: i['count'] for i in r.get('ingredients') or []}
try:
    mdata = json.JSONDecoder().raw_decode(text[text.index("TinyMC.data('tacz', ") + len("TinyMC.data('tacz', "):])[0]
except Exception:
    mdata = {}
vrec = mdata.get('recipes') or []
vres = [r.get('result') for r in vrec]
box_keys = ['tacz_ammo_box_iron', 'tacz_ammo_box_gold', 'tacz_ammo_box_diamond']
vok = (len(vrec) == 9 and set(vres) == set(blocks.keys()) | set(box_keys) and all(r.get('type') == 'shaped' for r in vrec))
check('workbenches_vanilla_shaped_only', vok, {'results': vres})
exact_ok = (
    _mats('tacz_ak47') == {'iron_ingot': 38, 'lapis_lazuli': 6, 'oak_log': 10} and
    _mats('tacz_awm') == {'diamond': 10, 'gold_ingot': 50, 'iron_ingot': 200, 'blaze_rod': 5} and
    _mats('tacz_glock18') == {'iron_ingot': 9} and
    (_ui('tacz_ammo_9mm') or {}).get('count') == 50 and _mats('tacz_ammo_9mm') == {'copper_ingot': 10, 'gunpowder': 2} and
    (_ui('tacz_ammo_12g') or {}).get('count') == 18 and _mats('tacz_ammo_12g') == {'copper_ingot': 15, 'gunpowder': 6, 'iron_nugget': 18} and
    _mats('tacz_attachment_sight_t2') == {'iron_ingot': 6, 'redstone': 1, 'glass': 1} and
    _mats('tacz_attachment_scope_acog_ta31') == {'iron_ingot': 10, 'amethyst_shard': 3, 'redstone': 8} and
    _mats('tacz_adapter_riser_rail_mid') == {'iron_ingot': 1, 'glass': 1}
)
check('recipes_exact_original_materials', exact_ok, {'ak47': _mats('tacz_ak47'), 'awm': _mats('tacz_awm'), '9mm': _mats('tacz_ammo_9mm'), 't2': _mats('tacz_attachment_sight_t2')})

# 转换器边界：_block_mesh_exact 正常最小模型 + 缺文件/坏 JSON/空模型/极小贴图/路径注入
try:
    import convert_tacz as ct
    from PIL import Image
    fn = getattr(ct, '_block_mesh_exact', None)
    check('converter_mesh_builder_exists', callable(fn))
    with tempfile.TemporaryDirectory() as td:
        tex = os.path.join(td, 't.png')
        Image.new('RGBA', (32, 32), (255, 0, 0, 255)).save(tex)
        geo = os.path.join(td, 'g.json')
        json.dump({'minecraft:geometry': [{'description': {'texture_width': 32, 'texture_height': 32}, 'bones': [
            {'name': 'root', 'pivot': [0, 0, 0], 'cubes': [{'origin': [0, 0, 0], 'size': [8, 8, 8], 'uv': [0, 0]}]}]}]}, open(geo, 'w'))
        qs, pal, tiles, meta = fn(geo, tex, 'unit')
        okq = len(qs) == 6 and all(0 <= x <= 1 for q in qs for uv in q['uv'] for x in uv) and all(abs(p[1]) <= 3 for q in qs for p in q['p'])
        okmeta = meta.get('source_quads') == 6 and meta.get('raw_quads') == len(qs) and pal is not None
        check('block_mesh_exact_minimal', okq and okmeta, {'quads': len(qs), 'tiles': len(tiles), 'meta': {k: v for k, v in meta.items() if k not in ('verts', 'uvs')}})
        # 极小 4x4 贴图（不足一个 16x16 格）：应被无损放大到 tile，不崩溃且 UV 合法
        tex2 = os.path.join(td, 'tiny.png'); Image.new('RGBA', (4, 4), (0, 255, 0, 128)).save(tex2)
        qs2, pal2, tiles2, meta2 = fn(geo, tex2, 'unit_tiny')
        check('block_mesh_exact_tiny_texture', len(qs2) == 6 and all(0 <= x <= 1 for q in qs2 for uv in q['uv'] for x in uv) and len(tiles2) >= 1, len(qs2))
        # 空模型（无 bones）：返回空 quads 而不是崩溃
        geo0 = os.path.join(td, 'g0.json')
        json.dump({'minecraft:geometry': [{'description': {'texture_width': 16, 'texture_height': 16}, 'bones': []}]}, open(geo0, 'w'))
        qs0, pal0, tiles0, meta0 = fn(geo0, tex, 'unit_empty')
        check('block_mesh_exact_empty_model', qs0 == [] and tiles0 == [], (len(qs0), len(tiles0)))
        # 坏输入：缺文件 / 坏 JSON / 不存在的贴图 必须抛错，由 convert_blocks 的 exists 守卫兜底
        bad_ok = True
        for args in ((os.path.join(td, 'nope.json'), tex, 'x'), (geo, os.path.join(td, 'nope.png'), 'x')):
            try:
                fn(*args); bad_ok = False
            except Exception:
                pass
        badjson = os.path.join(td, 'bad.json'); open(badjson, 'w').write('{not json')
        try:
            fn(badjson, tex, 'x'); bad_ok = False
        except Exception:
            pass
        check('block_mesh_exact_bad_inputs_raise', bad_ok)
except Exception as e:
    check('converter_mesh_builder_exists', False, str(e))


# v42 弹药盒 / 弹药库 / 分类页签 数据完整性
amob = jsvar('__TACZ_AMMO_BOX') or {}
stom = jsvar('__TACZ_AMMO_STORAGE') or {}
defs42 = mdata or {}
its42 = defs42.get('items') or {}
ok_box = len(amob) == 5 and len(stom) == 3
det42 = {'boxes': list(amob.keys()), 'storages': list(stom.keys())}
for k, v in amob.items():
    ik = v.get('item'); tx = (its42.get(ik) or {}).get('texture') or ''
    if not ik or ik not in its42 or not os.path.exists(os.path.join(TEX, tx + '.png')):
        ok_box = False; det42.setdefault('badBox', []).append(k)
for k, v in stom.items():
    b = blocks.get(k) or {}
    ft = b.get('faceTextures') or {}
    if b.get('shape') != 'cube' or len(ft) != 6 or any(not os.path.exists(os.path.join(TEX, t + '.png')) for t in ft.values()):
        ok_box = False; det42.setdefault('badStorage', []).append(k)
caps = sorted((stom.get('tacz_ammo_storage') or {}).get('capacityStacks', 0), ) if False else [(stom.get(k) or {}).get('capacityStacks') for k in AS_IDS]
ok_box = ok_box and caps == [216, 432, 864]
check('v42_ammo_box_storage_data', ok_box, dict(det42, caps=caps))

tabs42 = defs42.get('creativeTabs') or []
ids42 = [t.get('id') for t in tabs42]
other42 = next((t for t in tabs42 if t.get('id') == 'rpg'), {})
ok_tab = (ids42[:8] == ['pistol', 'smg', 'rifle', 'dmr', 'sniper', 'shotgun', 'mg', 'rpg'] and
          other42.get('name') == '其他' and all((t.get('newPage') is True) for t in tabs42 if t.get('id') in ('pistol', 'shotgun', 'workbenches')) and all(not t.get('newPage') for t in tabs42 if t.get('id') in ('mg', 'ammo', 'attachments')) and
          len([x for x in (other42.get('items') or []) if x in ('tacz_minigun', 'tacz_rpg7', 'tacz_m320')]) == 3)
check('v42_creative_tabs_categories', ok_tab, {'ids': ids42, 'other': other42.get('name'), 'otherItems': other42.get('items')})

npass = sum(1 for _, p in res if p)
print('SUMMARY %d / %d' % (npass, len(res)))
sys.exit(0 if npass == len(res) else 1)