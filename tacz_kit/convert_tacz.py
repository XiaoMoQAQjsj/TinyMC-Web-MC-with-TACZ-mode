#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""TACZ 1.20.1 -> TinyMC 统一转换器（严格按原版数据/模型/动画/贴图/音效/配方翻译）

用法示例:
  python3 tools/convert_tacz.py guns --only glock_17,ak12
  python3 tools/convert_tacz.py attachments --only scope_pso_1
  python3 tools/convert_tacz.py items
  python3 tools/convert_tacz.py all
  python3 tools/convert_tacz.py check --gun ak47 --rpm 0 --ammo -5   # 边界自检
"""
import argparse, base64, io, json, math, os, re, shutil, sys, tempfile
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))
from tacz_model import Model, m4mul, m4apply
from tacz_anim import load_anim_file, bake_anim, is_gltf_anim_json, load_gltf_anim_file, merge_default_anims

DEFAULT_SRC = Path(os.environ.get('TACZ_DEFAULT_GUN', '/home/user/tacz-src/ex/assets/tacz/custom/tacz_default_gun'))
MOD_DIR = ROOT / 'mods' / 'tacz'
ASSETS = MOD_DIR / 'assets'
BASE_TACZ = DEFAULT_SRC.parents[1]  # .../assets/tacz（原版基础资源，含方块/弹药盒模型与贴图）
DATA_JS = MOD_DIR / 'data.js'
OLD_MODELS = ('ak47', 'deagle', 'ai_awp', 'g18c')


class ConvertError(Exception):
    pass


# ------------------------------------------------------------------ JSONC & 安全数值
def _strip_jsonc(text):
    out = []
    i, n = 0, len(text)
    in_str = False
    esc = False
    while i < n:
        c = text[i]
        if in_str:
            out.append(c)
            if esc:
                esc = False
            elif c == '\\':
                esc = True
            elif c == '"':
                in_str = False
            i += 1
            continue
        if c == '"':
            in_str = True
            out.append(c)
            i += 1
        elif c == '/' and i + 1 < n and text[i + 1] == '/':
            j = text.find('\n', i)
            i = n if j < 0 else j
        elif c == '/' and i + 1 < n and text[i + 1] == '*':
            j = text.find('*/', i + 2)
            i = n if j < 0 else j + 2
        else:
            out.append(c)
            i += 1
    s = ''.join(out)
    # remove trailing commas outside strings (simple pass)
    res = []
    i, n = 0, len(s)
    in_str = False
    esc = False
    while i < n:
        c = s[i]
        if in_str:
            res.append(c)
            if esc:
                esc = False
            elif c == '\\':
                esc = True
            elif c == '"':
                in_str = False
            i += 1
            continue
        if c == '"':
            in_str = True
            res.append(c)
            i += 1
            continue
        if c == ',':
            j = i + 1
            while j < n and s[j] in ' \t\r\n':
                j += 1
            if j < n and s[j] in '}]':
                i += 1
                continue
        res.append(c)
        i += 1
    return ''.join(res)


def load_jsonc(path):
    p = Path(path)
    if not p.exists():
        raise ConvertError(f'文件不存在: {p}')
    try:
        text = p.read_text(encoding='utf-8-sig')
    except Exception as e:
        raise ConvertError(f'无法读取 {p}: {e}')
    try:
        return json.loads(_strip_jsonc(text))
    except Exception as e:
        raise ConvertError(f'JSON 解析失败 {p}: {e}')


def safe_num(v, default=0.0, lo=None, hi=None):
    """任意输入 -> 有限浮点；非数字/NaN/Inf 回退 default，并夹到 [lo, hi]。"""
    try:
        x = float(v)
    except Exception:
        x = float(default)
    if not math.isfinite(x):
        x = float(default)
    if lo is not None and x < lo:
        x = float(lo)
    if hi is not None and x > hi:
        x = float(hi)
    return x


def safe_int(v, default=1, lo=None, hi=None):
    return int(round(safe_num(v, default, lo, hi)))


def safe_id(s, default=''):
    s = str(s if s is not None else '')
    return s if re.fullmatch(r'[a-z0-9_]{1,64}', s) else default


def clean_text(s):
    s = re.sub(r'§[0-9a-fk-or]', '', str(s or ''))
    return s.strip()


COLOR_MAP = {'6': '#FFAA00', '5': '#AA00AA', 'b': '#55FFFF', 'a': '#55FF55', '9': '#5555FF', 'c': '#FF5555',
             'e': '#FFFF55', 'd': '#FF55FF', '7': '#AAAAAA', 'f': '#FFFFFF', '2': '#00AA00', '1': '#0000AA',
             '3': '#00AAAA', '4': '#AA0000', '0': '#000000', '8': '#555555'}


def parse_lang_name(raw, fallback=''):
    raw = str(raw or fallback)
    m = re.search(r'§([0-9a-fk-or])', raw)
    return clean_text(raw) or clean_text(fallback), COLOR_MAP.get(m.group(1), '#FFFFFF') if m else '#FFFFFF'


def res_path(ref, kind):
    """'tacz:gun/glock_17_geo' -> assets/tacz/<kind>/gun/glock_17_geo.json|png"""
    if not ref:
        return None
    p = str(ref).replace('tacz:', '')
    if p.startswith('tacz/'):
        p = p[5:]
    return DEFAULT_SRC / 'assets' / 'tacz' / kind / (p + ('.json' if kind != 'textures' else '.png'))


def tex_ref_path(ref):
    if not ref:
        return None
    p = str(ref).replace('tacz:', '')
    if p.startswith('tacz/'):
        p = p[5:]
    return DEFAULT_SRC / 'assets' / 'tacz' / 'textures' / (p + '.png')


# ------------------------------------------------------------------ 模型烘焙
HIDE = {'stock_pos', 'muzzle_pos', 'scope_pos', 'shell', 'muzzle_flash', 'mount',
        'mag_extended_1', 'mag_extended_2', 'mag_extended_3', 'additional_magazine',
        'lefthand_pos', 'righthand_pos', 'handguard_tactical'}
HIDE_CHILD_OF = {'attachment_adapter'}
AMMO_BONES = {'bullet_in_mag', 'bullet_in_barrel', 'bullet_in_bolt', 'bullet_chain', 'bullet',
              '762x2', '762x3', '762x4'}
ANIM_FPS = {'shoot': 60, 'shoot_last': 60, 'inspect': 15, 'inspect_empty': 15}


def anim_wanted(name):
    n = str(name)
    if n in ('static_idle', 'static_bolt_caught', 'shoot', 'shoot_last', 'draw', 'put_away'):
        return True
    return bool(re.match(r'^(reload_|inspect|switch_|static_|shoot_|bolt|melee_|fire_select|idle$|run_|walk_|draw_|put_away_|recoil|pump|lever|charging)', n))


def T_(x, y, z):
    M = np.eye(4); M[0, 3] = x; M[1, 3] = y; M[2, 3] = z; return M


def Rx(a):
    c, s = math.cos(a), math.sin(a); M = np.eye(4); M[1, 1] = c; M[1, 2] = -s; M[2, 1] = s; M[2, 2] = c; return M


def Ry(a):
    c, s = math.cos(a), math.sin(a); M = np.eye(4); M[0, 0] = c; M[0, 2] = s; M[2, 0] = -s; M[2, 2] = c; return M


def Rz(a):
    c, s = math.cos(a), math.sin(a); M = np.eye(4); M[0, 0] = c; M[0, 1] = -s; M[1, 0] = s; M[1, 1] = c; return M


def inv_nodes(nodes):
    M = np.eye(4)
    for par, px, py, pz, rx, ry, rz in reversed(nodes):
        M = M @ Rx(-rx) @ Ry(-ry) @ Rz(-rz)
        M = M @ T_(-px, (1.5 - py) if par < 0 else -py, -pz)
    return M


def fp_from_inv(Minv):
    P = T_(0, 1.5, 0) @ Rz(math.pi) @ T_(0, 1.5, 0) @ Minv @ T_(0, -1.5, 0)
    S = np.diag([1, 1, -1, 1]).astype(float)
    return [round(float(x), 5) for x in (S @ P)[:3].reshape(-1)]


def bake_gun_asset(model_name, geo_path, tex_path, anim_path, disp, out_json, out_tex, default_anim_path=None):
    """按原版 BedrockGunModel 功能骨骼规则烘焙单把枪 -> 独立 JSON 资源（不内嵌 data.js）。"""
    model_name = safe_id(model_name)
    if not model_name:
        raise ConvertError('非法模型名')
    try:
        m = Model(str(geo_path))
    except Exception as e:
        raise ConvertError(f'gun 模型解析失败 {geo_path}: {e}')
    order = []

    def visit(p):
        order.append(p)
        for c in p['children']:
            visit(c)

    for r in m.roots:
        visit(r)
    if not order:
        raise ConvertError(f'空模型 {geo_path}')
    index = {p['name']: i for i, p in enumerate(order)}
    hidden = set(HIDE)
    for p in order:
        if p['name'] in HIDE_CHILD_OF:
            for c in p['children']:
                hidden.add(c['name'])
    world = {}

    def W(p):
        M = m4mul(world[p['parent']], m.bone_matrix(p)) if p['parent'] is not None else m.bone_matrix(p)
        world[p['name']] = M
        return M

    for p in order:
        W(p)
    polys = []

    def walk(p, hid=False, ammo_ctx=False):
        h = hid or p['name'] in hidden
        if h:
            return
        bi = index[p['name']]
        ammo = ammo_ctx or (p['name'] in AMMO_BONES)
        def emit(poly):
            row = [bi, 1 if ammo else 0]
            for q in poly['pts']:
                row += [round(q[0] / 16.0, 4), round(q[1] / 16.0, 4), round(q[2] / 16.0, 4)]
            for uv in poly['uv']:
                row += [round(uv[0], 4), round(uv[1], 4)]
            polys.append(row)
        for c in p['cubes']:
            for poly in c['polys']:
                emit(poly)
        for poly in p.get('poly', []):
            emit(poly)
        for ch in p['children']:
            walk(ch, h, ammo)

    for p in order:
        if p['parent'] is None:
            walk(p, False, False)
    bones = []
    for p in order:
        par = index[p['parent']] if p['parent'] is not None else -1
        bones.append([par, round(p['pos'][0] / 16, 5), round(p['pos'][1] / 16, 5), round(p['pos'][2] / 16, 5),
                      round(p['rot'][0], 5), round(p['rot'][1], 5), round(p['rot'][2], 5)])

    def anchor(bone_name):
        if bone_name not in index:
            return None
        b = m.bones[bone_name]
        Wm = world[bone_name]
        pt = [Wm[0][3], Wm[1][3], Wm[2][3]]
        par = b['parent']
        if par is None:
            return {'bone': index[bone_name], 'p': [round(pt[0] / 16, 4), round(pt[1] / 16, 4), round(pt[2] / 16, 4)]}
        WP = world[par]
        R = [[WP[i][j] for j in range(3)] for i in range(3)]
        t = [WP[i][3] for i in range(3)]
        d = [pt[i] - t[i] for i in range(3)]
        Rt = [[R[j][i] for j in range(3)] for i in range(3)]
        loc = [sum(Rt[i][k] * d[k] for k in range(3)) for i in range(3)]
        return {'bone': index[par], 'p': [round(x, 4) for x in loc]}

    muzzle = None
    for cand in ('muzzle_flash', 'muzzle_pos', 'muzzle_default'):
        muzzle = anchor(cand)
        if muzzle:
            break
    if muzzle is None:
        muzzle = {'bone': 0, 'p': [0.0, 0.0, 0.0]}

    def _load_any_anim(path):
        try:
            j = load_jsonc(path)
            if is_gltf_anim_json(j):
                mb = {p['name']: p for p in order}
                return load_gltf_anim_file(j, mb)
            return load_anim_file(str(path))
        except Exception as e:
            print(f'  [warn] {model_name} 动画读取失败 {path}: {e}', file=sys.stderr)
            return {}
    anims_raw = {}
    if anim_path and Path(anim_path).exists():
        anims_raw = _load_any_anim(anim_path)
    # 原版 GunDisplay.checkAnimation：default_animation / use_default_animation 只补缺失的动画原型
    if default_anim_path and Path(default_anim_path).exists():
        anims_raw = merge_default_anims(anims_raw, _load_any_anim(default_anim_path))
    wanted = sorted(k for k in anims_raw if anim_wanted(k))
    anims = {}
    if wanted:
        try:
            baked = bake_anim(anims_raw, wanted, ANIM_FPS, default_fps=30, bone_names=set(p['name'] for p in order))
        except Exception as e:
            print(f'  [warn] {model_name} 动画烘焙失败: {e}', file=sys.stderr)
            baked = {}
        for an, a in baked.items():
            bn = {}
            for bone, ch in a.get('bones', {}).items():
                if bone not in index:
                    continue
                e = {}
                for k in ('r', 'p', 's'):
                    if k in ch:
                        e[k] = ch[k]
                if e:
                    bn[index[bone]] = e
            if bn:
                anims[an] = {'len': round(safe_num(a.get('len', 0.1), 0.1, 0.001, 120), 4),
                             'fps': safe_int(a.get('fps', 30), 30, 1, 120), 'nf': safe_int(a.get('nf', 1), 1, 1, 100000),
                             'loop': bool(a.get('loop', False)), 'bones': bn}

    # 贴图：复制单独文件
    out_tex = Path(out_tex)
    out_tex.parent.mkdir(parents=True, exist_ok=True)
    try:
        im = Image.open(tex_path).convert('RGBA')
        tw, th = im.size
        im.save(out_tex, 'PNG', optimize=True)
    except Exception as e:
        raise ConvertError(f'枪贴图读取失败 {tex_path}: {e}')

    mf = disp.get('muzzle_flash', {}) if isinstance(disp, dict) else {}
    flash = {
        'scale': safe_num(mf.get('scale', 1), 1, 0.05, 10),
        'smoke_scale': safe_num(mf.get('smoke_scale', 1), 1, 0.05, 10),
        'initial_speed_scale': safe_num(mf.get('initial_speed_scale', 1), 1, 0.05, 10),
        'smoke_particle_count': safe_int(mf.get('smoke_particle_count', 15), 15, 0, 200),
    }
    out = {'bones': bones, 'polys': polys, 'tex': f'guns/tex/{model_name}.png', 'tw': tw, 'th': th,
           'muzzle': muzzle, 'anims': anims, 'flash': flash,
           'flashTex': 'guns/flash.png', 'smokeTex': 'guns/smoke.png', 'names': [p['name'] for p in order]}

    # 隐藏的扩容弹匣 / 安装座网格（原版动态渲染）
    ex = []

    def emit_sub(root_name, tag):
        if root_name not in m.bones:
            return
        seq = []

        def dfs(n):
            seq.append(n)
            for ch in m.bones[n]['children']:
                dfs(ch['name'])

        dfs(root_name)
        for bn in seq:
            if bn not in index:
                continue
            bi = index[bn]
            sub_polys = []
            for cube in m.bones[bn].get('cubes', []):
                sub_polys.extend(cube['polys'])
            sub_polys.extend(m.bones[bn].get('poly', []))
            for poly in sub_polys:
                row = [bi, 0]
                for q in poly['pts']:
                    row += [round(q[0] / 16.0, 4), round(q[1] / 16.0, 4), round(q[2] / 16.0, 4)]
                for uv in poly['uv']:
                    row += [round(uv[0], 4), round(uv[1], 4)]
                row.append(tag)
                ex.append(row)

    for i, nm in enumerate(('mag_extended_1', 'mag_extended_2', 'mag_extended_3'), 1):
        emit_sub(nm, i)
    if 'mount' in m.bones:
        emit_sub('mount', 20)
    adapter_names = []
    if 'attachment_adapter' in m.bones:
        for ch in m.bones['attachment_adapter'].get('children', []):
            cn = ch.get('name')
            if not cn or cn in adapter_names:
                continue
            emit_sub(cn, 10 + len(adapter_names))
            adapter_names.append(cn)
    out['extra'] = {'polys': ex, 'adapters': adapter_names}
    out_json = Path(out_json)
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    return out


def copy_flash_textures():
    """从现有 data.js 拿出四枪共用的枪口火光/烟雾贴图，写到 assets/guns/ 供新枪独立资源引用。"""
    text = DATA_JS.read_text(encoding='utf-8')
    m = re.search(r'self\.__TACZ3D\s*=\s*', text)
    if not m:
        return
    dec = json.JSONDecoder()
    D, _ = dec.raw_decode(text[m.end():])
    ak = D.get('ak47') or {}
    for key, fn in (('flashTex', 'flash.png'), ('smokeTex', 'smoke.png')):
        uri = ak.get(key, '')
        if uri.startswith('data:image/png;base64,'):
            dst = ASSETS / 'guns' / fn
            dst.parent.mkdir(parents=True, exist_ok=True)
            if not dst.exists():
                dst.write_bytes(base64.b64decode(uri.split(',', 1)[1]))


# ------------------------------------------------------------------ 标签允许列表
_TAG_CACHE = {}


def _resolve_tag(tag, depth=0):
    if depth > 12:
        return []
    tag = tag.replace('#tacz:', '').replace('tacz:', '')
    if tag in _TAG_CACHE:
        return _TAG_CACHE[tag]
    p = DEFAULT_SRC / 'data/tacz/tacz_tags/attachments' / (tag + '.json')
    out = []
    if p.exists():
        try:
            arr = load_jsonc(p)
        except Exception:
            arr = []
        if isinstance(arr, list):
            for ref in arr:
                if not isinstance(ref, str):
                    continue
                if ref.startswith('#'):
                    out += _resolve_tag(ref, depth + 1)
                else:
                    aid = safe_id(ref.replace('tacz:', ''))
                    if aid:
                        out.append(aid)
    _TAG_CACHE[tag] = out
    return out


def resolve_allow_attachments(gid):
    gid = safe_id(gid)
    if not gid:
        return []
    p = DEFAULT_SRC / 'data/tacz/tacz_tags/attachments/allow_attachments' / (gid + '.json')
    if not p.exists():
        return []
    try:
        arr = load_jsonc(p)
    except Exception:
        return []
    out = []
    for ref in (arr if isinstance(arr, list) else []):
        if not isinstance(ref, str):
            continue
        if ref.startswith('#'):
            out += _resolve_tag(ref)
        else:
            aid = safe_id(ref.replace('tacz:', ''))
            if aid:
                out.append(aid)
    seen = set()
    return [x for x in out if not (x in seen or seen.add(x))]


# ------------------------------------------------------------------ 枪数据规范化
ALLOWED_MODES = ('auto', 'semi', 'burst')


def _curve_peak(arr, lo=0.0, hi=100.0):
    if not isinstance(arr, list):
        return round(safe_num(arr, 1.0, lo, hi), 4)
    peak = 0.0
    for k in arr:
        v = k.get('value') if isinstance(k, dict) else k
        if isinstance(v, (list, tuple)):
            for x in v:
                peak = max(peak, abs(safe_num(x, 0, -hi, hi)))
        else:
            peak = max(peak, abs(safe_num(v, 0, -hi, hi)))
    return round(safe_num(peak if peak > 0 else 1.0, 1.0, lo, hi), 4)


def normalize_damage_adjust(bd, base_dmg):
    arr = []
    try:
        src = bd.get('extra_damage', {}).get('damage_adjust', [])
    except Exception:
        src = []
    if isinstance(src, list):
        for it in src:
            if not isinstance(it, dict):
                continue
            d = it.get('distance', 'infinite')
            if isinstance(d, str):
                dist = -1.0 if 'infinite' in d.lower() else safe_num(d, 30, 0, 10000)
            else:
                dist = safe_num(d, 30, 0, 10000)
            dmg = safe_num(it.get('damage', base_dmg), base_dmg, 0, 100000)
            arr.append([dist, dmg])
    return arr


def parse_builtin_attachments(raw):
    """按原版 BuiltInAttachmentSerializer / DefaultGunAttachments 解析默认内置配件。"""
    out = {}
    b = raw.get('builtin_attachments') if isinstance(raw, dict) else None
    if not isinstance(b, dict):
        return out
    for k, v in b.items():
        typ = safe_id(str(k).replace('tacz:', ''))
        if not typ:
            continue
        cand = ''
        if isinstance(v, str):
            cand = v
        elif isinstance(v, dict):
            cand = v.get('default_attached') or v.get('default') or v.get('display_attachment') or ''
        out[typ] = safe_id(str(cand).replace('tacz:', '')) if cand else ''
    return out


def parse_builtin_candidates(raw):
    out = {}
    b = raw.get('builtin_attachments') if isinstance(raw, dict) else None
    if not isinstance(b, dict):
        return out
    for k, v in b.items():
        typ = safe_id(str(k).replace('tacz:', ''))
        if not typ:
            continue
        vals = []
        if isinstance(v, str):
            vals.append(v)
        elif isinstance(v, list):
            vals.extend([x for x in v if isinstance(x, str)])
        elif isinstance(v, dict):
            if isinstance(v.get('attachments'), list):
                vals.extend([x for x in v['attachments'] if isinstance(x, str)])
            for kk in ('default_attached', 'default', 'display_attachment'):
                if isinstance(v.get(kk), str):
                    vals.append(v[kk])
        ids = []
        for x in vals:
            sid = safe_id(str(x).replace('tacz:', ''))
            if sid and sid not in ids:
                ids.append(sid)
        if ids:
            out[typ] = ids
    return out


def normalize_gun_data(raw, gid='gun'):
    """把任意（含异常/越界/缺字段）原版枪数据规范成运行时安全数值，不抛异常。"""
    if not isinstance(raw, dict):
        raw = {}
    b = raw.get('bullet') if isinstance(raw.get('bullet'), dict) else {}
    base_dmg = safe_num(b.get('damage', 5), 5, 0.01, 1000000)
    mag = safe_int(raw.get('ammo_amount', 30), 30, 1, 9999)
    ext = raw.get('extended_mag_ammo_amount')
    ext_out = []
    if isinstance(ext, list):
        for x in ext[:3]:
            ext_out.append(safe_int(x, mag, mag, 99999))
    while len(ext_out) < 3:
        ext_out.append(min(99999, mag + (len(ext_out) + 1) * max(1, mag // 5)))
    rpm = safe_int(raw.get('rpm', 300), 300, 1, 12000)
    modes = [m for m in (raw.get('fire_mode') if isinstance(raw.get('fire_mode'), list) else []) if m in ALLOWED_MODES]
    if not modes:
        modes = ['semi']
    modes = list(dict.fromkeys(modes))
    if 'auto' not in modes and 'semi' not in modes and 'burst' not in modes:
        modes = ['semi']
    burst = raw.get('burst_data') if isinstance(raw.get('burst_data'), dict) else {}
    reload_raw = raw.get('reload') if isinstance(raw.get('reload'), dict) else {}
    feed = reload_raw.get('feed') if isinstance(reload_raw.get('feed'), dict) else {}
    cool = reload_raw.get('cooldown') if isinstance(reload_raw.get('cooldown'), dict) else {}
    sp = raw.get('script_param') if isinstance(raw.get('script_param'), dict) else {}
    feed_t = safe_num(feed.get('tactical', sp.get('reload_feed', 1.0)), 1.0, 0.05, 120)
    feed_e = safe_num(feed.get('empty', sp.get('empty_feed', feed_t)), feed_t, 0.05, 120)
    cool_t = safe_num(cool.get('tactical', sp.get('reload_cooldown', feed_t + 0.3)), feed_t + 0.05, 0.05, 120)
    cool_e = safe_num(cool.get('empty', sp.get('empty_cooldown', feed_e + 0.3)), feed_e + 0.05, 0.05, 120)
    if cool_t < feed_t:
        cool_t = feed_t
    if cool_e < feed_e:
        cool_e = feed_e
    xm = {}
    for i in (1, 2, 3):
        kt = f'reload_xmag_{i}'
        ke = f'empty_xmag_{i}'
        if kt + '_feed' in sp or ke + '_feed' in sp:
            ft = safe_num(sp.get(kt + '_feed', feed_t), feed_t, 0.05, 120)
            fe = safe_num(sp.get(ke + '_feed', feed_e), feed_e, 0.05, 120)
            ct = safe_num(sp.get(kt + '_cooldown', ft + 0.3), ft, ft, 120)
            ce = safe_num(sp.get(ke + '_cooldown', fe + 0.3), fe, fe, 120)
            xm[str(i)] = {'tf': round(ft, 3), 'tc': round(max(ft, ct), 3), 'ef': round(fe, 3), 'ec': round(max(fe, ce), 3)}
    inacc = raw.get('inaccuracy') if isinstance(raw.get('inaccuracy'), dict) else {}
    recoil = raw.get('recoil') if isinstance(raw.get('recoil'), dict) else {}
    move = raw.get('movement_speed') if isinstance(raw.get('movement_speed'), dict) else {}
    ed = b.get('extra_damage') if isinstance(b.get('extra_damage'), dict) else {}
    ignite = b.get('ignite')
    ignite_entity = bool(isinstance(ignite, dict) and ignite.get('entity')) or bool(ignite is True)
    explode = b.get('explosion') if isinstance(b.get('explosion'), dict) else {}
    rtype = str(reload_raw.get('type', 'magazine'))
    script = str(raw.get('script', '') or '').replace('tacz:', '')
    return {
        'mag': mag, 'extMag': ext_out, 'rpm': rpm,
        'dmg': round(base_dmg, 4),
        'pellets': safe_int(b.get('bullet_amount', 1), 1, 1, 100),
        'life': safe_num(b.get('life', 0.8), 0.8, 0.01, 60),
        'speed': safe_num(b.get('speed', 250), 250, 0.1, 100000),
        'gravity': safe_num(b.get('gravity', 0.15), 0.15, 0, 100),
        'knockback': safe_num(b.get('knockback', 0), 0, 0, 100),
        'friction': safe_num(b.get('friction', 0.02), 0.02, 0, 100),
        'pierce': safe_int(b.get('pierce', 1), 1, 0, 100),
        'armorIgnore': safe_num(ed.get('armor_ignore', 0), 0, 0, 1),
        'headShot': safe_num(ed.get('head_shot_multiplier', 1.0), 1.0, 0.01, 100),
        'damageAdjust': normalize_damage_adjust(b, base_dmg),
        'igniteEntity': ignite_entity,
        'igniteTime': safe_num(b.get('ignite_entity_time', 2), 2, 0, 600),
        'explosion': {'explode': bool(explode.get('explode')), 'damage': safe_num(explode.get('damage', 0), 0, 0, 100000),
                      'radius': safe_num(explode.get('radius', 0), 0, 0, 100), 'knockback': bool(explode.get('knockback')),
                      'destroy_block': bool(explode.get('destroy_block', False)),
                      'delay': safe_num(explode.get('delay', 0), 0, 0, 600)},
        'fireModes': modes, 'auto': 'auto' in modes,
        'burst': {'continuous': bool(burst.get('continuous_shoot', False)), 'count': safe_int(burst.get('count', 3), 3, 1, 100),
                  'bpm': safe_int(burst.get('bpm', 900), 900, 1, 12000), 'minInterval': safe_num(burst.get('min_interval', 0.3), 0.3, 0, 60)},
        'reloadType': rtype,
        'reloadInfinite': bool(reload_raw.get('infinite', False)),
        'reloadFeedT': round(feed_t, 3), 'reloadFeedE': round(feed_e, 3),
        'reloadCoolT': round(cool_t, 3), 'reloadCoolE': round(cool_e, 3),
        'xmag': xm,
        'draw': round(safe_num(raw.get('draw_time', 0.35), 0.35, 0.01, 30), 3),
        'putAway': round(safe_num(raw.get('put_away_time', 0.4), 0.4, 0.01, 30), 3),
        'aim': round(safe_num(raw.get('aim_time', 0.22), 0.22, 0.01, 10), 3),
        'sprint': round(safe_num(raw.get('sprint_time', 0.15), 0.15, 0.01, 10), 3),
        'weight': round(safe_num(raw.get('weight', 3), 3, 0, 200), 3),
        'moveBase': round(safe_num(move.get('base', 0), 0, -0.9, 10), 4),
        'moveAim': round(safe_num(move.get('aim', -0.1), -0.1, -0.9, 10), 4),
        'moveReload': round(safe_num(move.get('reload', 0), 0, -0.9, 10), 4),
        'recoilPitch': _curve_peak(recoil.get('pitch'), 0.01, 100),
        'recoilYaw': _curve_peak(recoil.get('yaw'), 0.01, 100),
        'stand': round(safe_num(inacc.get('stand', 3), 3, 0, 180), 4),
        'moveInacc': round(safe_num(inacc.get('move', 4), 4, 0, 180), 4),
        'sneak': round(safe_num(inacc.get('sneak', 2), 2, 0, 180), 4),
        'lie': round(safe_num(inacc.get('lie', 2.5), 2.5, 0, 180), 4),
        'aimInacc': round(safe_num(inacc.get('aim', 0.2), 0.2, 0, 180), 4),
        'bolt': str(raw.get('bolt', 'closed_bolt') or 'closed_bolt'),
        'script': script, 'scriptParam': {k: safe_num(v, 0, -1000, 1000) for k, v in sp.items() if isinstance(v, (int, float))},
        'allowTypes': [t for t in (raw.get('allow_attachment_types') if isinstance(raw.get('allow_attachment_types'), list) else []) if isinstance(t, str)],
        'exclusive': [safe_id(x.replace('tacz:', '')) for x in (raw.get('exclusive_attachments') if isinstance(raw.get('exclusive_attachments'), list) else []) if isinstance(x, str)],
        'builtin': parse_builtin_attachments(raw),
        'builtinCandidates': parse_builtin_candidates(raw),
    }


# ------------------------------------------------------------------ 音效索引与转换
_SND_ROOT = DEFAULT_SRC / 'assets/tacz/tacz_sounds'
_SND_INDEX = None


def _snd_index():
    global _SND_INDEX
    if _SND_INDEX is None:
        idx = {}
        if _SND_ROOT.exists():
            for p in _SND_ROOT.rglob('*.ogg'):
                rel = p.relative_to(_SND_ROOT).as_posix()[:-4]
                idx[rel] = rel
        _SND_INDEX = idx
    return _SND_INDEX


def _copy_snd(rel):
    rel = rel.replace('\\', '/').lstrip('/')
    if '..' in rel.split('/') or rel.startswith('audio/'):
        return None
    if rel not in _snd_index():
        return None
    src = _SND_ROOT / (rel + '.ogg')
    dst = ASSETS / 'audio' / (rel + '.ogg')
    dst.parent.mkdir(parents=True, exist_ok=True)
    if not dst.exists():
        shutil.copyfile(src, dst)
    return rel + '.ogg'


def resolve_sound(effect, sound_dir=''):
    if not isinstance(effect, str) or not effect.strip():
        return None
    raw = effect.strip().replace('tacz:', '')
    if '/' in raw:
        rel = raw
        # already audio path?
        if rel.startswith('audio/'):
            rel = rel[6:]
        return _copy_snd(rel)
    idx = _snd_index()
    cands = []
    if sound_dir:
        cands.append(sound_dir + '/' + raw)
    cands.append(raw)
    for c in cands:
        if c in idx:
            return _copy_snd(c)
    # 按文件名唯一匹配
    hit = [r for r in idx if r.split('/')[-1] == raw]
    if len(hit) == 1:
        return _copy_snd(hit[0])
    return None


def build_gun_sounds(model, disp, anim_raw, sound_dir):
    sounds = disp.get('sounds') if isinstance(disp.get('sounds'), dict) else {}
    smap = {}
    for key in ('shoot', 'silence', 'draw', 'shoot_3p', 'silence_3p', 'reload', 'bolt', 'inspect', 'inspect_empty', 'reload_empty', 'reload_tactical', 'reload_empty_1', 'reload_tactical_1'):
        eff = sounds.get(key)
        p = resolve_sound(eff, sound_dir) if eff else None
        if p:
            smap[key] = p
    # put_away：原版 display 没有时从 put_away 动画首个音效或 sound_dir 下查找
    animations = anim_raw.get('animations', {}) if isinstance(anim_raw, dict) else {}

    def first_anim_sound(an):
        se = animations.get(an, {}).get('sound_effects') if isinstance(animations.get(an), dict) else None
        if isinstance(se, dict):
            for t in sorted(se.keys(), key=lambda x: safe_num(x, 0, 0, 999)):
                v = se[t]
                eff = v.get('effect') if isinstance(v, dict) else v
                p = resolve_sound(eff, sound_dir)
                if p:
                    return p
        return None

    if 'put_away' not in smap:
        p = first_anim_sound('put_away')
        if not p and sound_dir:
            for cand in (sound_dir + '_put_away', 'put_away'):
                p = _copy_snd(cand) if cand in _snd_index() else p
            if not p:
                hits = [r for r in _snd_index() if r.startswith(sound_dir + '/') and 'put_away' in r]
                if hits:
                    p = _copy_snd(sorted(hits)[0])
        if p:
            smap['put_away'] = p
    if 'draw' not in smap:
        p = first_anim_sound('draw')
        if not p and sound_dir:
            hits = [r for r in _snd_index() if r.startswith(sound_dir + '/') and ('_draw' in r or r.endswith('/draw'))]
            if hits:
                p = _copy_snd(sorted(hits)[0])
        if p:
            smap['draw'] = p
    if 'shoot' not in smap and sound_dir:
        hits = [r for r in _snd_index() if r.startswith(sound_dir + '/') and r.endswith('_shoot')]
        if hits:
            smap['shoot'] = _copy_snd(sorted(hits)[0])
        else:
            hits = [r for r in _snd_index() if r.startswith(sound_dir + '/') and 'shoot' in r]
            if hits:
                smap['shoot'] = _copy_snd(sorted(hits)[0])
    if 'silence' not in smap:
        # 原版没有消音器音效时不要拿普通枪声冒充，保持缺省（有消音器时无声）
        pass
    if 'bolt' not in smap:
        p = first_anim_sound('bolt')
        if p:
            smap['bolt'] = p
    for key, anims in (('inspect', ('inspect',)), ('inspect_empty', ('inspect_empty', 'inspect')), ('reload_tactical', ('reload_tactical', 'reload_tactical_1')), ('reload_empty', ('reload_empty', 'reload_empty_1'))):
        if key not in smap:
            for an in anims:
                p = first_anim_sound(an)
                if p:
                    smap[key] = p
                    break
    # 动画时间轴音效
    tl = {}
    for an, ad in animations.items():
        if not isinstance(ad, dict):
            continue
        if not anim_wanted(an):
            continue
        se = ad.get('sound_effects')
        if not isinstance(se, dict):
            continue
        cues = []
        for tk, v in se.items():
            t = safe_num(tk, -1, -1, 999)
            if t < 0:
                continue
            eff = v.get('effect') if isinstance(v, dict) else v
            p = resolve_sound(eff, sound_dir)
            if p:
                vol = safe_num(v.get('volume', 1.0), 1.0, 0, 2) if isinstance(v, dict) else 1.0
                cues.append([round(t, 3), 'audio/' + p, round(vol, 3)])
        if cues:
            cues.sort(key=lambda x: x[0])
            tl[an] = cues
    return smap, tl


# ------------------------------------------------------------------ 枪械转换
OLD_ITEM_MODEL = {'tacz_ak47': 'ak47', 'tacz_deagle': 'deagle', 'tacz_awm': 'ai_awp', 'tacz_glock18': 'g18c'}
OLD_ITEM_BY_MODEL = {'ak47': 'tacz_ak47', 'deagle': 'tacz_deagle', 'ai_awp': 'tacz_awm', 'g18c': 'tacz_glock18'}
MODEL_TO_SRC = {'ai_awp': 'ai_awp', 'ak47': 'ak47', 'deagle': 'deagle'}


def list_default_guns():
    d = DEFAULT_SRC / 'data/tacz/index/guns'
    if not d.exists():
        return []
    ids = []
    for p in sorted(d.glob('*.json')):
        gid = safe_id(p.stem)
        if gid:
            ids.append(gid)
    return ids


def gun_meta(gid, idx, raw, disp, model, stats, zh, anim_names, sound_dir, item_id, tex_key, hud_url, icon_url):
    name_key = idx.get('name', '') if isinstance(idx, dict) else ''
    nm = parse_lang_name(zh.get(name_key, ''), clean_text(name_key) or gid)[0]
    kind = str(idx.get('type', 'rifle') or 'rifle')
    rarity = 'epic' if kind in ('sniper', 'sniper_rifle', 'heavy', 'rpg') else ('rare' if kind in ('shotgun', 'machine_gun', 'smg') else 'uncommon')
    return {
        'item': item_id, 'model': model, 'src': MODEL_TO_SRC.get(model, gid), 'name': nm, 'type': kind,
        'rarity': rarity, 'icon': icon_url, 'texture': tex_key, 'hud': hud_url,
        'hudEmpty': disp.get('hud_empty') and f'guns/hud/{model}_empty.png' or '',
        'ammoCountStyle': str(disp.get('ammo_count_style', 'NORMAL')).upper(),
        'ammoId': str(raw.get('ammo', '') or '').replace('tacz:', ''),
        'ironZoom': round(safe_num(disp.get('iron_zoom', 1.2), 1.2, 1, 10), 3),
        'modelFov': round(safe_num(disp.get('model_fov', 70), 70, 10, 120), 2),
        'zoomFov': round(safe_num(disp.get('zoom_model_fov', 45), 45, 5, 120), 2),
        'adsPreset': str(disp.get('ads_preset', 'tacz:renew') or 'tacz:renew').replace('tacz:', ''),
        'anim': str(disp.get('animation', gid) or gid).replace('tacz:', ''),
        'animSet': sorted(anim_names),
        'soundDir': sound_dir,
        **stats,
    }


def convert_one_gun(gid, zh, out_assets=None, skip_existing_res=False, verbose=True):
    """转换单把默认包枪；返回 (model, meta, smap, tl)。出错抛 ConvertError。"""
    gid = safe_id(gid)
    if not gid:
        raise ConvertError('非法 gun id')
    idx = load_jsonc(DEFAULT_SRC / 'data/tacz/index/guns' / (gid + '.json'))
    if not isinstance(idx, dict):
        raise ConvertError(f'{gid}: index 非对象')
    disp_ref = str(idx.get('display', f'tacz:{gid}_display')).replace('tacz:', '')
    data_ref = str(idx.get('data', f'tacz:{gid}_data')).replace('tacz:', '')
    disp = load_jsonc(DEFAULT_SRC / 'assets/tacz/display/guns' / (disp_ref + '.json'))
    raw = load_jsonc(DEFAULT_SRC / 'data/tacz/data/guns' / (data_ref + '.json'))
    if not isinstance(disp, dict):
        raise ConvertError(f'{gid}: display 非对象')
    stats = normalize_gun_data(raw, gid)
    model_ref = str(disp.get('model', f'tacz:gun/{gid}_geo')).replace('tacz:', '')
    if model_ref.startswith('tacz/'):
        model_ref = model_ref[5:]
    model = safe_id(model_ref.split('/')[-1].replace('_geo', ''))
    if not model:
        raise ConvertError(f'{gid}: 模型名为空')
    geo_path = DEFAULT_SRC / 'assets/tacz/geo_models' / (model_ref + '.json')
    tex_path = tex_ref_path(disp.get('texture'))
    if tex_path is None or not tex_path.exists():
        # 兜底用 display slot 图标所在贴图目录
        raise ConvertError(f'{gid}: 找不到贴图 {disp.get("texture")}')
    if not geo_path.exists():
        raise ConvertError(f'{gid}: 找不到模型 {geo_path}')
    anim_name = str(disp.get('animation', gid) or gid).replace('tacz:', '').split('/')[-1]
    anim_path = None
    for ap in (DEFAULT_SRC / 'assets/tacz/animations' / (anim_name + '.animation.json'),
               DEFAULT_SRC / 'assets/tacz/animations' / (anim_name + '.gltf')):
        if ap.exists():
            anim_path = ap; break
    anim_raw = {}
    if anim_path is not None and anim_path.suffix.lower() != '.gltf':
        try:
            anim_raw = load_jsonc(anim_path)
        except Exception as e:
            print(f'  [warn] {gid}: 动画 JSON 失败 {e}', file=sys.stderr)
    # 默认动画：default_animation 优先；否则 use_default_animation=rifle/pistol（原版 jar 根 animations/）
    default_anim_path = None
    da = str(disp.get('default_animation') or '').strip().replace('tacz:', '').split('/')[-1]
    ud = str(disp.get('use_default_animation') or '').strip().lower()
    dnames = [da] if da else ([ud + '_default'] if ud in ('rifle', 'pistol') else [])
    search_dirs = []
    try:
        search_dirs.append(Path(BASE_TACZ) / 'animations')
    except Exception:
        pass
    search_dirs.append(DEFAULT_SRC / 'assets/tacz/animations')
    for dn in dnames:
        for sd in search_dirs:
            for ext in ('.animation.json', '.gltf'):
                cand = sd / (dn + ext)
                if cand.exists():
                    default_anim_path = cand; break
            if default_anim_path: break
        if default_anim_path: break
    out_assets = Path(out_assets or ASSETS)
    gun_json = out_assets / 'guns' / (model + '.json')
    gun_tex = out_assets / 'guns' / 'tex' / (model + '.png')
    if skip_existing_res and gun_json.exists() and gun_tex.exists():
        meta_anims = set(load_jsonc(gun_json).get('anims', {}).keys())
    else:
        out = bake_gun_asset(model, geo_path, tex_path, anim_path, disp,
                             gun_json, gun_tex, default_anim_path)
        meta_anims = set(out['anims'].keys())

    # 图标 / HUD
    item_id = OLD_ITEM_BY_MODEL.get(model, 'tacz_' + gid)
    tex_key = 'g_' + model
    slot_path = tex_ref_path(disp.get('slot')) if disp.get('slot') else None
    icon_rel = None
    if slot_path is not None and slot_path.exists():
        if tex_key in ('ak47', 'deagle', 'awm', 'glock18'):
            icon_rel = tex_key
        else:
            dst = MOD_DIR / 'textures' / (tex_key + '.png')
            dst.parent.mkdir(parents=True, exist_ok=True)
            im = Image.open(slot_path).convert('RGBA')
            if im.size != (64, 64):
                im = im.resize((64, 64), Image.LANCZOS)
            im.save(dst, 'PNG', optimize=True)
            icon_rel = tex_key
    hud_rel = None
    hud_path = tex_ref_path(disp.get('hud')) if disp.get('hud') else None
    if hud_path is not None and hud_path.exists():
        dst = out_assets / 'guns' / 'hud' / (model + '.png')
        dst.parent.mkdir(parents=True, exist_ok=True)
        im = Image.open(hud_path).convert('RGBA')
        im.save(dst, 'PNG', optimize=True)
        hud_rel = f'guns/hud/{model}.png'
    sound_dir = str(disp.get('animation', gid) or gid).replace('tacz:', '').split('/')[-1]
    if not (_SND_ROOT / sound_dir).exists():
        sound_dir = model if (_SND_ROOT / model).exists() else gid
    smap, tl = build_gun_sounds(model, disp, anim_raw, sound_dir)
    meta = gun_meta(gid, idx, raw, disp, model, stats, zh, meta_anims, sound_dir, item_id, icon_rel or 'ak47', hud_rel or '', icon_rel or 'ak47')
    if verbose:
        print(f'gun {gid} -> model={model} item={item_id} anims={len(meta_anims)} sounds={len(smap)} tl={len(tl)}', flush=True)
    return model, meta, smap, tl


# ------------------------------------------------------------------ 配件转换
OCULAR_RE = re.compile(r'^(ocular|ocular_sight|ocular_scope)(_(\d+))?$')
DIV_RE = re.compile(r'^division(_\d+)?$')
ATT_HIDE_RE = re.compile(r'^(bb_main|division(_\d+)?|scope_view(_\d+)?|laser_beam(_\d+)?|flash(_\d+)?)$')


def _att_emit_bones(mm, wm, names, M0):
    verts, uvs = [], []
    for p in mm.bones.values():
        if p['name'] not in names:
            continue
        M = M0 @ wm[p['name']]
        for c in p['cubes']:
            for poly in c['polys']:
                for q in poly['pts']:
                    w = m4apply(M.tolist(), [q[0] / 16.0, q[1] / 16.0, q[2] / 16.0])
                    verts.extend([round(w[0], 4), round(w[1], 4), round(w[2], 4)])
                for uv in poly['uv']:
                    uvs.extend([round(uv[0], 4), round(uv[1], 4)])
    return {'v': verts, 'u': uvs, 'n': len(verts) // 12}


def bake_att3d_asset(aid, disp, geo_path, tex_path, out_json, out_tex):
    """按 BedrockAttachmentModel（renderScope/renderSight）规则烘焙配件。
    返回 (json_dict, meta_dict)。"""
    try:
        mm = Model(str(geo_path))
    except Exception as e:
        raise ConvertError(f'{aid}: 模型解析失败 {e}')
    M0 = np.eye(4); M0[1, 3] = -1.5
    wm = {}

    def W(p):
        if p['name'] in wm:
            return wm[p['name']]
        M = np.array(mm.bone_matrix(p))
        if p['parent'] is not None:
            M = W(mm.bones[p['parent']]) @ M
        wm[p['name']] = M
        return M

    for p in mm.bones.values():
        W(p)

    # 分类：沿父链寻找分组根（原版 ocular_ringPath / scopeBodyPath / ocularNodePaths / divisionNodePaths）
    def classify(name):
        n = name
        while n is not None and n in mm.bones:
            if n == 'ocular_ring':
                return ('ring', None)
            if OCULAR_RE.match(n):
                return ('ocular', n)
            if DIV_RE.match(n):
                return ('division', n)
            if n == 'scope_body':
                return ('body', None)
            if n in ('scope_view',) or re.match(r'^scope_view_\d+$', n):
                return ('hidden', None)
            n = mm.bones[n]['parent']
        return (None, None)

    def self_or_anc_hidden(name):
        n = name
        while n is not None and n in mm.bones:
            if n == 'bb_main':
                return name == 'bb_main'
            if ATT_HIDE_RE.match(n):
                return True
            n = mm.bones[n]['parent']
        return False

    groups = {'ring': [], 'body': [], 'ocular': {}, 'division': {}}
    for name in mm.bones:
        g, root = classify(name)
        if g == 'ring':
            groups['ring'].append(name)
        elif g == 'body':
            groups['body'].append(name)
        elif g == 'ocular':
            groups['ocular'].setdefault(root, []).append(name)
        elif g == 'division':
            groups['division'].setdefault(root, []).append(name)
        elif g == 'hidden' or self_or_anc_hidden(name):
            continue
        else:
            # 其余可见骨骼：若祖先为 bb_main 等仍属主体
            groups['body'].append(name)

    # 普通腰射/预览模型 = body + ring（原版非第一人称渲染）
    body = _att_emit_bones(mm, wm, groups['body'], M0)
    ring = _att_emit_bones(mm, wm, groups['ring'], M0)
    main = {'v': body['v'] + ring['v'], 'u': body['u'] + ring['u']}
    im = Image.open(tex_path).convert('RGBA')
    tw, th = im.size
    out_tex = Path(out_tex)
    out_tex.parent.mkdir(parents=True, exist_ok=True)
    im.save(out_tex, 'PNG', optimize=True)
    j = {'n': len(main['v']) // 12, 'verts': main['v'], 'uvs': main['u'], 'tw': tw, 'th': th,
         'adapter': disp.get('adapter') or None, 'show_muzzle': bool(disp.get('show_muzzle', False))}

    meta = {'adapter': j.get('adapter'),
            'show_mount': bool(disp.get('show_mount', True)),
            'muzzle_flash_offset': safe_num(disp.get('muzzle_flash_offset', 0.0), 0.0, -100, 100)}
    sight_mode = bool(disp.get('scope') or disp.get('sight') or groups['ocular'] or groups['division'] or
                      'scope_view' in mm.bones or 'scope_body' in mm.bones)
    if sight_mode and (groups['ocular'] or groups['division'] or groups['ring'] or groups['body']):
        def node_key(k):
            m = re.search(r'_(\d+)$', k)
            return (int(m.group(1)) if m else 0, k)
        oc = []
        for root in sorted(groups['ocular'], key=node_key):
            e = _att_emit_bones(mm, wm, groups['ocular'][root], M0)
            if e['n'] <= 0:
                continue
            M = M0 @ wm[root]
            piv = [round(float(M[0, 3]), 5), round(float(M[1, 3]), 5), round(float(M[2, 3]), 5)]
            oc.append({'v': e['v'], 'u': e['u'], 'scope': 'ocular_scope' in root, 'name': root, 'pivot': piv})
        div = []
        for root in sorted(groups['division'], key=node_key):
            e = _att_emit_bones(mm, wm, groups['division'][root], M0)
            if e['n'] > 0:
                div.append({'v': e['v'], 'u': e['u'], 'name': root})
        j['sight'] = {'oc': oc, 'div': div,
                      'ring': ({'v': ring['v'], 'u': ring['u'], 'n': ring['n']} if ring['n'] > 0 else None),
                      'body': {'v': body['v'], 'u': body['u'], 'n': body['n']}}
        # view 逆矩阵（scope_view / scope_view_N）；可变倍镜的 views 数组会切换到不同视野骨骼
        views = disp.get('views') or [1]
        if isinstance(views, list):
            meta['views'] = [safe_int(x, 1, 1, 99) for x in views[:4]]
        def _view_inv(vname):
            chain = []
            n = vname
            while n is not None and n in mm.bones:
                chain.append(mm.bones[n]); n = mm.bones[n]['parent']
            chain = chain[::-1]
            nodes = [(-1 if b['parent'] is None else 0, b['pos'][0] / 16, b['pos'][1] / 16, b['pos'][2] / 16,
                      b['rot'][0], b['rot'][1], b['rot'][2]) for b in chain]
            inv = inv_nodes(nodes)
            return ([round(float(x), 5) for x in inv[:3].reshape(-1)],
                    [round(-float(inv[0, 3]), 5), round(-float(inv[1, 3]), 5), round(-float(inv[2, 3]), 5)])
        view_names = []
        for vn in ['scope_view'] + [f'scope_view_{i}' for i in range(2, 10)]:
            if vn in mm.bones:
                view_names.append(vn)
        vi = safe_int(views[0] if isinstance(views, list) and views else 1, 1, 1, 99)
        vname = ('scope_view' if vi <= 1 else f'scope_view_{vi}')
        if vname not in mm.bones:
            if 'scope_view' in mm.bones:
                vname = 'scope_view'
            elif 'scope_view_2' in mm.bones:
                vname = 'scope_view_2'
            else:
                vname = ''
        if vname:
            vinv, vpt = _view_inv(vname)
            meta['view_inv'] = vinv
            meta['view_pt'] = vpt
        if len(view_names) > 1:
            invs, pts = [], []
            for vn in view_names:
                vi2, pt2 = _view_inv(vn)
                invs.append(vi2); pts.append(pt2)
            meta['view_invs'] = invs
            meta['view_pts'] = pts
        # 分划中心：所有 division 几何的中心
        if div:
            allv = np.array(div[0]['v']).reshape(-1, 3)
            mn, mx = allv.min(0), allv.max(0)
            ctr = (mn + mx) / 2.0
            meta['reticle_pt'] = [round(float(ctr[0]), 5), round(float(ctr[1]), 5), round(float(ctr[2]), 5)]
        elif 'view_pt' in meta:
            meta['reticle_pt'] = list(meta['view_pt'])
    if 'zoom' in disp:
        z = disp.get('zoom')
        if isinstance(z, list):
            meta['zoom'] = [safe_num(x, 1.5, 1, 100) for x in z[:4]]
        else:
            meta['zoom'] = [safe_num(z, 1.5, 1, 100)]
    if 'views_fov' in disp and isinstance(disp.get('views_fov'), list):
        meta['views_fov'] = [safe_num(x, 45, 1, 170) for x in disp['views_fov'][:4]]
    if 'fov' in disp:
        meta['fov'] = safe_num(disp.get('fov'), 45, 1, 170)
    if 'scope' in disp:
        meta['scope'] = bool(disp.get('scope'))
    if 'sight' in disp:
        meta['sight'] = bool(disp.get('sight'))
    if 'scope_lens' in disp and isinstance(disp.get('scope_lens'), dict):
        meta['scope_lens'] = disp['scope_lens']
    # 原版 BeamRenderer：配件模型自带 laser_beam(_n) 骨骼决定光束发射点与 -Z 方向（录入烘焙模型空间，含 -1.5 偏移）
    beams = []
    for bname in mm.bones:
        if not re.match(r'^laser_beam(_\d+)?$', bname):
            continue
        Mw = wm.get(bname)
        if Mw is None:
            continue
        MO = M0 @ Mw
        o = [float(MO[0, 3]), float(MO[1, 3]), float(MO[2, 3])]
        d = (Mw[:3, :3] @ np.array([0.0, 0.0, -1.0])).astype(float)
        dl = float(np.linalg.norm(d)) or 1.0
        beams.append([round(o[0], 4), round(o[1], 4), round(o[2], 4), round(float(d[0] / dl), 4), round(float(d[1] / dl), 4), round(float(d[2] / dl), 4)])
    if beams:
        j['beam'] = beams
    if isinstance(disp.get('laser'), dict):
        dl2 = disp['laser']
        lc = str(dl2.get('default_color', '') or '').strip()
        lc = lc[2:] if lc.lower().startswith('0x') else (lc[1:] if lc.startswith('#') else lc)
        lcol = '#' + lc.upper() if re.match(r'^[0-9a-fA-F]{6}$', lc) else '#FF0000'
        meta['laser'] = {'len': safe_num(dl2.get('length'), 2, 0.01, 500), 'width': safe_num(dl2.get('width'), 0.008, 0.0005, 1), 'color': lcol}
    out_json = Path(out_json)
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(json.dumps(j, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    return j, meta


def convert_one_attachment(aid, zh, existing_att=None, existing_meta=None, verbose=True):
    """转换单附件。返回 (att_entry, meta, baked_bool)。"""
    aid = safe_id(aid)
    if not aid:
        raise ConvertError('非法附件 id')
    idx = load_jsonc(DEFAULT_SRC / 'data/tacz/index/attachments' / (aid + '.json'))
    if not isinstance(idx, dict):
        raise ConvertError(f'{aid}: index 非对象')
    disp_ref = str(idx.get('display', f'tacz:{aid}_display')).replace('tacz:', '')
    data_ref = str(idx.get('data', f'tacz:{aid}_data')).replace('tacz:', '')
    disp_p = DEFAULT_SRC / 'assets/tacz/display/attachments' / (disp_ref + '.json')
    data_p = DEFAULT_SRC / 'data/tacz/data/attachments' / (data_ref + '.json')
    disp = load_jsonc(disp_p)
    if not isinstance(disp, dict):
        raise ConvertError(f'{aid}: display 非对象')
    dat = load_jsonc(data_p) if data_p.exists() else {}
    if not isinstance(dat, dict):
        dat = {}
    nm = zh.get(idx.get('name', ''), aid)
    body, col = parse_lang_name(nm, aid)
    if existing_att:
        # 保留现有四枪配件的名字/颜色/元数据，避免回归
        att = dict(existing_att)
        att.setdefault('icon', f'att/{aid}.png')
        if not (ASSETS / att['icon']).exists():
            att.pop('icon', None)
    else:
        att = {'id': aid, 'type': str(idx.get('type', 'scope') or 'scope'), 'name': body, 'color': col,
               'icon': f'att/{aid}.png', 'sort': safe_num(idx.get('sort', 0), 0, -10000, 10000), 'mods': dat}
    if bool(idx.get('builtin_attachment', False)):
        att['builtin_attachment'] = True
    if bool(idx.get('hidden', False)):
        att['hidden'] = True
    ad_ref = str(disp.get('adapter', '') or '').replace('tacz:', '')
    if ad_ref:
        att['adapter'] = safe_id(ad_ref)
    # 图标
    icon_dst = ASSETS / 'att' / (aid + '.png')
    slot_ref = str(disp.get('slot', '') or '').replace('tacz:', '') if disp.get('slot') else ''
    slot_name = slot_ref.split('/')[-1] if slot_ref else ''
    icon_src = None
    # slot 可能复用枪械贴图（如 gun/slot/ssg69）或其他贴图目录：优先按 display.slot 的完整相对路径查找
    cands = []
    if slot_ref:
        cands.append(DEFAULT_SRC / 'assets/tacz/textures' / (slot_ref + '.png'))
    if slot_name:
        cands.append(DEFAULT_SRC / 'assets/tacz/textures/attachment/slot' / (slot_name + '.png'))
    cands.append(DEFAULT_SRC / 'assets/tacz/textures/attachment/slot' / (aid + '.png'))
    for cand in cands:
        if cand.exists():
            icon_src = cand
            break
    if icon_src and (not icon_dst.exists() or not existing_att):
        icon_dst.parent.mkdir(parents=True, exist_ok=True)
        im = Image.open(icon_src).convert('RGBA')
        if max(im.size) < 192:
            im = im.resize((im.size[0] * 4, im.size[1] * 4), Image.LANCZOS)
        im.save(icon_dst, 'PNG', optimize=True)
    elif not icon_dst.exists() and existing_att:
        # 缺图标时做占位透明图
        icon_dst.parent.mkdir(parents=True, exist_ok=True)
        Image.new('RGBA', (64, 64), (0, 0, 0, 0)).save(icon_dst)
    # 3D 模型
    meta = existing_meta if isinstance(existing_meta, dict) else {}
    meta = dict(meta)
    meta.setdefault('show_mount', bool(disp.get('show_mount', True)))
    meta.setdefault('muzzle_flash_offset', safe_num(disp.get('muzzle_flash_offset', 0.0), 0.0, -100, 100))
    out_json = ASSETS / 'att3d' / (aid + '.json')
    out_tex = ASSETS / 'att3d' / 'tex' / (aid + '.png')
    baked = False
    _multi_zoom = isinstance(disp.get('zoom'), list) and len(disp.get('zoom')) > 1
    _need_views = _multi_zoom and ('views' not in meta or 'view_invs' not in meta or 'views_fov' not in meta)
    if 'model' in disp and (not (existing_meta and out_json.exists() and out_tex.exists() and 'view_inv' in meta) or _need_views):
        mref = str(disp.get('model', '')).replace('tacz:', '')
        if mref.startswith('tacz/'):
            mref = mref[5:]
        gp = DEFAULT_SRC / 'assets/tacz/geo_models' / (mref + '.json')
        tp = tex_ref_path(disp.get('texture'))
        if gp.exists() and tp is not None and tp.exists():
            try:
                _, newmeta = bake_att3d_asset(aid, disp, gp, tp, out_json, out_tex)
                # 保留旧 meta 中的手工字段（如 scope_lens 等）优先
                for k, v in newmeta.items():
                    meta.setdefault(k, v)
                baked = True
            except ConvertError as e:
                print(f'  [warn] att3d {aid}: {e}', file=sys.stderr)
        elif verbose:
            print(f'  [warn] att {aid} 缺模型/贴图 {gp} {tp}', file=sys.stderr)
    if verbose:
        print(f'att {aid} type={att.get("type")} baked={baked} sight={bool(out_json.exists() and "sight" in load_jsonc(out_json))}', flush=True)
    return att, meta, baked


# ------------------------------------------------------------------ 配件允许表 / 瞄准矩阵
def compute_all_att_gun_lists(existing_att_guns, all_att_ids, gun_stats_by_model):
    """按原版 allow_attachments 标签 + allow_attachment_types / exclusive_attachments 生成 ATT_GUNS。
    现有四枪保留原有允许项（并补充原版标签里新增的合法项）。"""
    out = {}
    allowed_types = {}
    excl = {}
    for model, meta in gun_stats_by_model.items():
        allowed_types[model] = set(meta.get('allowTypes') or [])
        excl[model] = set(meta.get('exclusive') or [])
    all_set = set(all_att_ids)
    for model in sorted(gun_stats_by_model):
        src_id = MODEL_TO_SRC.get(model, model)
        lst = resolve_allow_attachments(src_id)
        if not lst:
            # 没有 allow_attachments 标签文件的特殊枪，保留空或已有
            lst = list((existing_att_guns or {}).get(model, []))
        at = allowed_types.get(model) or set()
        if at:
            lst = [a for a in lst if a in all_set and a.split('_')[0] in at or a.split('_')[0] in ('sight', 'scope', 'muzzle', 'stock', 'grip', 'laser', 'extended', 'ammo', 'bayonet')]
        # 上面过滤太粗，改为按附件实际类型
    return out


def att_type_of(aid, att_table):
    e = att_table.get(aid)
    return e.get('type', '') if isinstance(e, dict) else ''


def build_att_guns(existing_att_guns, att_table, gun_meta_by_model):
    out = {}
    all_ids = set(att_table.keys())
    for model in sorted(gun_meta_by_model):
        meta = gun_meta_by_model[model]
        src_id = meta.get('src') or MODEL_TO_SRC.get(model, model)
        raw_list = resolve_allow_attachments(src_id)
        at = set(meta.get('allowTypes') or [])
        ex = set(meta.get('exclusive') or [])
        lst = []
        for a in raw_list:
            if a not in all_ids:
                continue
            tp = att_type_of(a, att_table)
            if at and tp not in at:
                continue
            if a in ex:
                continue
            if a not in lst:
                lst.append(a)
        old = list((existing_att_guns or {}).get(model, []))
        if old:
            # 老配置 + 新原版标签合法项（去重、老项优先保持原顺序）
            merged = list(old)
            for a in lst:
                if a not in merged:
                    merged.append(a)
            lst = merged
        out[model] = lst
    return out


def gun_assets_for_aim(model, old_D):
    """返回 gun raw（含 bones/names）用于计算 scope_pos；若为外部资产文件则加载。"""
    if model in old_D:
        return old_D[model], old_D.get('__names__')
    p = ASSETS / 'guns' / (model + '.json')
    if p.exists():
        j = load_jsonc(p)
        return j, j.get('names')
    return None, None


def build_scope_aim(old_aim, att_guns, att_table, meta_table, gun_meta_by_model, old_D, existing_names, adapter_table=None):
    out = dict(old_aim or {})
    def _zlist(meta, disp_fov):
        z = meta.get('zoom') or [1.2]
        return z if isinstance(z, list) else [z]
    def _flist(meta, disp_fov):
        fovs = meta.get('views_fov') or ([meta['fov']] if 'fov' in meta else [disp_fov])
        return fovs if isinstance(fovs, list) else [fovs]
    def _view_inv_at(meta, zi):
        if zi == 0 and isinstance(meta.get('view_inv'), list):
            return meta['view_inv']
        views = meta.get('views') or [1]
        vi = safe_int(views[zi % len(views)] if isinstance(views, list) and views else 1, 1, 1, 99) - 1
        invs = meta.get('view_invs')
        if isinstance(invs, list) and invs:
            if vi < 0 or vi >= len(invs):
                vi = 0
            return invs[vi]
        return meta.get('view_inv')
    def make_aim(meta, Minv, disp_fov, zi=0):
        m = fp_from_inv(Minv)
        z = _zlist(meta, disp_fov); fovs = _flist(meta, disp_fov)
        def pick(arr, d):
            v = arr[zi % len(arr)] if arr else d
            try:
                v = float(v)
            except Exception:
                v = d
            if not (v == v) or v in (float('inf'), float('-inf')):
                v = d
            return v
        return {
            'm': m, 'zoom': round(safe_num(pick(z, 1.2), 1.2, 1, 100), 4),
            'fov': round(safe_num(pick(fovs, disp_fov), 45, 1, 170), 4),
            'scope': bool(meta.get('scope', False)), 'sight': bool(meta.get('sight', False)),
        }
    def with_variants(entry, meta, ginv, disp_fov, Tm=None):
        z = _zlist(meta, disp_fov); fovs = _flist(meta, disp_fov)
        views = meta.get('views') or [1]
        n = max(len(z), len(fovs), len(views) if isinstance(views, list) else 1)
        if n <= 1:
            return entry
        vars = []
        for zi in range(n):
            vinv = _view_inv_at(meta, zi)
            if not isinstance(vinv, list) or len(vinv) < 12:
                return entry
            V = np.eye(4); V[:3, :] = np.array(vinv, dtype=float).reshape(3, 4)
            Minv = (V @ Tm @ ginv) if Tm is not None else (V @ ginv)
            a = make_aim(meta, Minv, disp_fov, zi)
            vars.append({'m': a['m'], 'zoom': a['zoom'], 'fov': a['fov']})
        if len(vars) > 1:
            entry['vars'] = vars
        return entry
    for model in sorted(att_guns):
        g = old_D.get(model)
        names = existing_names.get(model) if existing_names else None
        if g is None:
            p = ASSETS / 'guns' / (model + '.json')
            if not p.exists():
                continue
            raw = load_jsonc(p)
            g = raw; names = raw.get('names') or []
        if not names or 'scope_pos' not in names:
            continue
        # 取 scope_pos 逆路径
        idx = names.index('scope_pos')
        path = []
        i = idx
        while i >= 0:
            path.append(i); i = g['bones'][i][0]
        ginv = inv_nodes([g['bones'][i] for i in path[::-1]])
        gmeta = gun_meta_by_model.get(model) or {}
        disp_fov = gmeta.get('zoomFov', 45.0)
        for aid in att_guns.get(model, []):
            a = att_table.get(aid)
            meta = meta_table.get(aid)
            if not a or a.get('type') != 'scope' or not isinstance(meta, dict) or 'view_inv' not in meta:
                continue
            V = np.eye(4); V[:3, :] = np.array(meta['view_inv'], dtype=float).reshape(3, 4)
            out[f'{model}|{aid}'] = with_variants(make_aim(meta, V @ ginv, disp_fov), meta, ginv, disp_fov)
        # 槽位适配器：选中适配器后原版只允许其 allowed_attachments，且第一人称定位会把 mount_offset
        # 插在 scope_pos 与其 view 之间（FirstPersonRenderGunEvent.getPositioningNodeInverse）。
        # 为每个 gun|scope|adapter 生成独立 ADS 矩阵，确保手枪增高座/导轨增高座开镜位置正确。
        for adid in (gmeta.get('slotAdapters') or []):
            ad = (adapter_table or {}).get(adid)
            if not ad:
                continue
            mo = ad.get('mount') or [0, 0, 0]
            try:
                Tm = T_(-safe_num(mo[0], 0, -100, 100) / 16.0,
                        +safe_num(mo[1], 0, -100, 100) / 16.0,
                        -safe_num(mo[2], 0, -100, 100) / 16.0)
            except Exception:
                Tm = np.eye(4)
            for aid in (ad.get('allowed') or []):
                a = att_table.get(aid); meta = meta_table.get(aid)
                if not a or a.get('type') != 'scope' or not isinstance(meta, dict) or 'view_inv' not in meta:
                    continue
                V = np.eye(4); V[:3, :] = np.array(meta['view_inv'], dtype=float).reshape(3, 4)
                out[f'{model}|{aid}|{adid}'] = with_variants(make_aim(meta, V @ Tm @ ginv, disp_fov), meta, ginv, disp_fov, Tm)
    return out


# ------------------------------------------------------------------ 弹药 / 物品 / 配方 / 工作台
FORGE_MAP = {
    'forge:ingots/iron': 'iron_ingot', 'forge:ingots/gold': 'gold_ingot', 'forge:ingots/copper': 'copper_ingot',
    'forge:ingots/netherite': 'netherite_ingot', 'forge:nuggets/iron': 'iron_nugget', 'forge:nuggets/gold': 'gold_nugget',
    'forge:dusts/redstone': 'redstone', 'forge:dusts/glowstone': 'glowstone_dust', 'forge:dusts/gunpowder': 'gunpowder',
    'forge:gunpowder': 'gunpowder', 'forge:gems/lapis': 'lapis_lazuli', 'forge:gems/diamond': 'diamond',
    'forge:gems/amethyst': 'amethyst_shard', 'forge:gems/quartz': 'quartz', 'forge:gems/emerald': 'emerald',
    'forge:leather': 'leather', 'forge:rods/blaze': 'blaze_rod', 'forge:rods/wooden': 'stick',
    'forge:glass': 'glass', 'minecraft:logs': 'oak_log', 'minecraft:planks': 'oak_planks', 'minecraft:wool': 'white_wool',
}


def map_material(it):
    if not isinstance(it, dict):
        return None
    if 'item' in it and isinstance(it['item'], str):
        s = it['item']
    elif 'tag' in it and isinstance(it['tag'], str):
        s = '#' + it['tag'] if not it['tag'].startswith('#') else it['tag']
    else:
        return None
    s = s.replace('tacz:', 'tacz:')
    if s.startswith('#'):
        t = s[1:]
        if t in FORGE_MAP:
            return FORGE_MAP[t]
        # 近似 tag 匹配
        for k, v in FORGE_MAP.items():
            if t.endswith(k.split('/')[-1]) or t.split(':')[-1].split('/')[-1] in k:
                return v
        tail = t.split('/')[-1].replace('ingots', 'ingot').replace('gems', '').strip('_')
        return tail or 'iron_ingot'
    if s.startswith('minecraft:'):
        return s[10:]
    if s.startswith('tacz:'):
        tail = s[5:]
        # 原版配方中引用其他模组/自身物品（比如枪包里的方块）兜底映射为铁锭
        return None
    return s


def recipe_ingredients(mats, max_slots=9):
    """原版工作台材料 counts 常常 >9，普通合成台最多 9 格：每种材料保留 1 个，再按顺序补足（总量不超过 9），
    尽量保持"需要多种材料"的原版手感且可获得。"""
    mapped = []
    for m in mats if isinstance(mats, list) else []:
        if not isinstance(m, dict):
            continue
        item = map_material(m.get('item'))
        cnt = safe_int(m.get('count', 1), 1, 1, 100000)
        if item:
            mapped.append([item, cnt])
    if not mapped:
        return ['iron_ingot']
    out = []
    for item, cnt in mapped:
        out.append(item)
    # 按原版数量把剩余格子补给数量最多的材料，但最多 9 格
    idx = 0
    while len(out) < max_slots:
        item, cnt = mapped[idx % len(mapped)]
        if sum(1 for x in out if x == item) >= min(cnt, max_slots):
            idx += 1
            if idx > 18:
                break
            continue
        out.append(item)
        idx += 1
    return out[:max_slots]


def convert_ammo_all(zh):
    """转换原版全部弹药：物品、贴图、名称、堆叠、配方。"""
    res = {}
    adir = DEFAULT_SRC / 'data/tacz/index/ammo'
    for p in sorted(adir.glob('*.json')):
        aid = safe_id(p.stem)
        if not aid:
            continue
        try:
            idx = load_jsonc(p)
            if not isinstance(idx, dict):
                continue
        except Exception as e:
            print(f'  [warn] ammo {aid}: {e}', file=sys.stderr); continue
        disp_ref = str(idx.get('display', f'tacz:{aid}_display')).replace('tacz:', '')
        disp_p = DEFAULT_SRC / 'assets/tacz/display/ammo' / (disp_ref + '.json')
        disp = {}
        if disp_p.exists():
            try: disp = load_jsonc(disp_p)
            except Exception: disp = {}
        name_raw = zh.get(idx.get('name', ''), clean_text(idx.get('name', '')) or aid)
        nm, col = parse_lang_name(name_raw, aid)
        stack = safe_int(idx.get('stack_size', 60), 60, 1, 64)
        slot_ref = (disp.get('slot') if isinstance(disp, dict) else '') or f'tacz:ammo/slot/{aid}'
        sp = tex_ref_path(slot_ref)
        tex_key = 'ammo_' + aid
        dst = MOD_DIR / 'textures' / (tex_key + '.png')
        if not dst.exists() and sp is not None and sp.exists():
            dst.parent.mkdir(parents=True, exist_ok=True)
            im = Image.open(sp).convert('RGBA')
            if max(im.size) < 128:
                im = im.resize((im.size[0] * 4, im.size[1] * 4), Image.LANCZOS)
            im.save(dst, 'PNG', optimize=True)
        res[aid] = {'id': aid, 'item': 'tacz_ammo_' + aid, 'name': nm, 'color': col, 'stack': stack,
                    'texture': tex_key, 'sort': safe_num(idx.get('sort', 0), 0, -10000, 10000)}
    return res


def exact_ingredients(mats):
    """把原版 materials（count 可大于 9、同一材料可能拆成多条）按顺序汇总成工作台 UI / 生存制作使用的精确材料表。"""
    agg = {}
    order = []
    for m in mats if isinstance(mats, list) else []:
        if not isinstance(m, dict):
            continue
        item = map_material(m.get('item'))
        cnt = safe_int(m.get('count', 1), 1, 1, 100000)
        if not item:
            continue
        if item not in agg:
            agg[item] = 0
            order.append(item)
        agg[item] += cnt
    return [{'key': k, 'count': agg[k]} for k in order]


def _workbench_shape_recipes():
    """三个工作台方块在普通工作台的获取配方：按原版 TACZ 本体 data/tacz/recipes 的 3x3 有序配方。
    ammo_workbench 原版最后一行要 tacz:ammo_box（本移植没有该方块），用箱子代替；其余格与原版一致。"""
    return [
        ('tacz_gun_smith_table', ['LLL', 'IBI', 'I I'], {'L': 'oak_log', 'I': 'iron_ingot', 'B': 'iron_block'},
         [('oak_log', 3), ('iron_ingot', 4), ('iron_block', 1)]),
        ('tacz_attachment_workbench', ['GCG', 'G G', 'IBI'], {'G': 'glass', 'C': 'redstone_torch', 'I': 'iron_ingot', 'B': 'chest'},
         [('glass', 4), ('redstone_torch', 1), ('iron_ingot', 2), ('chest', 1)]),
        ('tacz_ammo_workbench', ['CC', 'IB'], {'C': 'copper_ingot', 'I': 'iron_ingot', 'B': 'chest'},
         [('copper_ingot', 2), ('iron_ingot', 1), ('chest', 1)]),
    ]


def convert_recipes(ammo_table, item_id_by_gun_src, att_table, adapter_ids):
    """返回 (vanilla_recipes, ui_recipes)。
    - vanilla_recipes：注册进 TinyMC 原版工作台的配方，只包含 3 个工作台方块（对应原版本体配方）；
      枪 / 配件 / 弹药 / 导轨适配器在原版 TACZ 里只能在工作台制作，不放进普通合成台，避免用 3x3 绕过。
    - ui_recipes：__TACZ_RECIPE_UI 的全量 206 条工作台配方（71 枪 + 110 配件/适配器 + 25 弹药）；枪/配件/弹药严格采用原版 recipes/*.json 的
      原始材料种类与数量（不再使用 3x3 压缩近似），Glock 18 / 适配器 / 工作台为本移植补全。"""
    vanilla = []
    ui = []
    rdir = DEFAULT_SRC / 'data/tacz/recipes'

    def add_from(sub, res_fn):
        d = rdir / sub
        if not d.exists():
            return
        for p in sorted(d.glob('*.json')):
            try:
                r = load_jsonc(p)
            except Exception:
                continue
            if not isinstance(r, dict):
                continue
            out = res_fn(p.stem, r)
            if not out:
                continue
            item, count = out
            exact = exact_ingredients(r.get('materials', []))
            if not exact:
                continue
            rr0 = r.get('result') if isinstance(r.get('result'), dict) else {}
            ui.append({'result': item, 'count': safe_int(count, 1, 1, 64), 'group': str(rr0.get('group') or ''),
                       'ingredients': exact})

    def gun_res(stem, r):
        rr = r.get('result') if isinstance(r.get('result'), dict) else {}
        gid = str(rr.get('id', '') or stem).replace('tacz:', '')
        item = item_id_by_gun_src.get(gid)
        return (item, 1) if item else None

    def att_res(stem, r):
        rr = r.get('result') if isinstance(r.get('result'), dict) else {}
        aid = str(rr.get('id', '') or stem).replace('tacz:', '')
        return ('tacz_attachment_' + aid, 1) if aid in att_table else None

    def ammo_res(stem, r):
        rr = r.get('result') if isinstance(r.get('result'), dict) else {}
        aid = str(rr.get('id', '') or stem).replace('tacz:', '')
        if aid not in ammo_table:
            return None
        return (ammo_table[aid]['item'], rr.get('count', 16))

    add_from('gun', gun_res)
    add_from('attachments', att_res)
    add_from('ammo', ammo_res)
    # 本移植新增但没有原版配方文件的枪（Glock 18）：工作台配方 9 铁锭，保证全部枪都能在生存制作
    have_results = {r['result'] for r in ui}
    for item in item_id_by_gun_src.values():
        if item not in have_results:
            ui.append({'result': item, 'count': 1, 'group': '', 'ingredients': [{'key': 'iron_ingot', 'count': 9}]})
    # 导轨适配器：工作量小、可在配件工作台制作（工作台 UI 的 adapter 分类）
    for ad in adapter_ids:
        ui.append({'result': 'tacz_adapter_' + ad, 'count': 1, 'group': '',
                   'ingredients': [{'key': 'iron_ingot', 'count': 1}, {'key': 'glass', 'count': 1}]})
    # 三个工作台方块本身：只在普通工作台按原版本体形状配方制作（对应原版 data/tacz/recipes/*_workbench.json），
    # 不出现在 TACZ 工作台 UI 里（原版工作台界面只列出枪 / 配件 / 弹药三类配方）
    for key, pattern, keyobj, mats in _workbench_shape_recipes():
        vanilla.append({'type': 'shaped', 'result': key, 'count': 1, 'pattern': pattern, 'key': keyobj})
    # 原版弹药库 / 弹药盒本体配方（玩家用普通合成台就能做；原版 data/tacz/recipes/ammo_storage*.json）
    vanilla.append({'type': 'shaped', 'result': 'tacz_ammo_storage', 'count': 1,
                    'pattern': ['III', 'I I', 'III'], 'key': {'I': 'iron_block'}})
    vanilla.append({'type': 'shaped', 'result': 'tacz_ammo_storage_gold', 'count': 1,
                    'pattern': ['GGG', 'GAG', 'GGG'], 'key': {'G': 'gold_ingot', 'A': 'tacz_ammo_storage'}})
    vanilla.append({'type': 'shaped', 'result': 'tacz_ammo_storage_diamond', 'count': 1,
                    'pattern': ['DDD', 'DAD', 'DDD'], 'key': {'D': 'diamond', 'A': 'tacz_ammo_storage_gold'}})
    for bk, ing in (('iron', 'iron_ingot'), ('gold', 'gold_ingot'), ('diamond', 'diamond')):
        vanilla.append({'type': 'shaped', 'result': 'tacz_ammo_box_' + bk, 'count': 1,
                        'pattern': ['PIP', 'P P', 'PPP'], 'key': {'P': 'oak_planks', 'I': ing}})
    return vanilla, ui


# ------------------------------------------------------------------ 软件光栅化图标（适配器/工作台物品图标）
def raster_mesh_icon(verts, uvs, tex_path, out_png, size=64, pad=4):
    """verts: flat 12 per quad; uvs: flat 8 per quad (0..1). 简单 z-buffer 正交渲染出 64x64 透明底图标。"""
    verts = np.array(verts, dtype=float).reshape(-1, 4, 3) if len(verts) % 12 == 0 else np.zeros((0, 4, 3))
    uvs = np.array(uvs, dtype=float).reshape(-1, 4, 2) if len(uvs) % 8 == 0 else np.zeros((0, 4, 2))
    out = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    if len(verts) == 0:
        out.save(out_png); return
    tex = np.array(Image.open(tex_path).convert('RGBA'))
    th, tw = tex.shape[:2]
    # 居中归一化
    allp = verts.reshape(-1, 3)
    ctr = (allp.min(0) + allp.max(0)) / 2.0
    ext = max(float((allp.max(0) - allp.min(0)).max()), 1e-6)
    V = (verts - ctr) / ext
    # 相机：偏航 -35°，俯仰 25°，绕 Y 再绕 X
    yaw = math.radians(-35); pitch = math.radians(25)
    Ry_ = np.array([[math.cos(yaw), 0, math.sin(yaw)], [0, 1, 0], [-math.sin(yaw), 0, math.cos(yaw)]])
    Rx_ = np.array([[1, 0, 0], [0, math.cos(pitch), -math.sin(pitch)], [0, math.sin(pitch), math.cos(pitch)]])
    R = Rx_ @ Ry_
    P = V @ R.T  # (q,4,3)
    # 按旋转后的投影包围盒归一化，避免 3D 最大跨度与屏幕投影宽度不一致导致图标缩成一小团
    pmin = P.reshape(-1, 3).min(0); pmax = P.reshape(-1, 3).max(0)
    pw = max(float(pmax[0] - pmin[0]), 1e-6); ph = max(float(pmax[1] - pmin[1]), 1e-6)
    pcx = (pmin[0] + pmax[0]) * 0.5; pcy = (pmin[1] + pmax[1]) * 0.5
    usable = max(1.0, size - 2.0 * pad)
    psc = usable / max(pw, ph)
    sx = ((P[..., 0] - pcx) * psc + size / 2.0)
    sy = (-(P[..., 1] - pcy) * psc + size / 2.0)
    sz = P[..., 2]
    canvas = np.zeros((size, size, 4), dtype=np.float32)
    zbuf = np.full((size, size), -1e9, dtype=np.float32)
    for qi in range(len(V)):
        quad = V[qi]
        for tri in ((0, 1, 2), (0, 2, 3)):
            idx = list(tri)
            x0, x1, x2 = sx[qi, idx]; y0, y1, y2 = sy[qi, idx]; z0, z1, z2 = sz[qi, idx]
            minx = max(0, int(math.floor(min(x0, x1, x2)))); maxx = min(size - 1, int(math.ceil(max(x0, x1, x2))))
            miny = max(0, int(math.floor(min(y0, y1, y2)))); maxy = min(size - 1, int(math.ceil(max(y0, y1, y2))))
            if minx > maxx or miny > maxy:
                continue
            den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
            if abs(den) < 1e-9:
                continue
            xs = np.arange(minx, maxx + 1) + 0.5; ys = np.arange(miny, maxy + 1) + 0.5
            X, Y = np.meshgrid(xs, ys)
            w0 = ((y1 - y2) * (X - x2) + (x2 - x1) * (Y - y2)) / den
            w1 = ((y2 - y0) * (X - x2) + (x0 - x2) * (Y - y2)) / den
            w2 = 1.0 - w0 - w1
            mask = (w0 >= -0.01) & (w1 >= -0.01) & (w2 >= -0.01)
            if not mask.any():
                continue
            Z = w0 * z0 + w1 * z1 + w2 * z2
            sub_z = zbuf[miny:maxy + 1, minx:maxx + 1]
            better = mask & (Z > sub_z)
            if not better.any():
                continue
            uv = uvs[qi][idx]
            u = w0 * uv[0, 0] + w1 * uv[1, 0] + w2 * uv[2, 0]
            v = w0 * uv[0, 1] + w1 * uv[1, 1] + w2 * uv[2, 1]
            tx = np.clip((u * tw).astype(int), 0, tw - 1); ty = np.clip((v * th).astype(int), 0, th - 1)
            col = tex[ty, tx].astype(np.float32)
            # 简单光照
            n = np.cross(quad[1] - quad[0], quad[2] - quad[0]); nl = np.linalg.norm(n)
            if nl > 1e-9:
                n = n / nl; light = 0.55 + 0.45 * abs(float(n @ np.array([0.35, 0.8, 0.5]) / np.linalg.norm([0.35, 0.8, 0.5])))
            else:
                light = 0.85
            sub_c = canvas[miny:maxy + 1, minx:maxx + 1]
            sub_z[better] = Z[better]
            sub_c[better, :3] = col[better, :3] * light
            sub_c[better, 3] = col[better, 3]
    img = Image.fromarray(np.clip(canvas, 0, 255).astype(np.uint8), 'RGBA')
    img.save(out_png, 'PNG', optimize=True)


def model_mesh_verts(geo_path, M0=None, normalize=True):
    mm = Model(str(geo_path))
    wm = {}

    def W(p):
        if p['name'] in wm:
            return wm[p['name']]
        M = np.array(mm.bone_matrix(p))
        if p['parent'] is not None:
            M = W(mm.bones[p['parent']]) @ M
        wm[p['name']] = M
        return M

    verts, uvs = [], []
    for p in mm.bones.values():
        M = W(p)
        if M0 is not None:
            M = M0 @ M
        for c in p.get('cubes', []):
            for poly in c['polys']:
                for q in poly['pts']:
                    w = m4apply(M.tolist(), [q[0] / 16.0, q[1] / 16.0, q[2] / 16.0])
                    verts.extend([w[0], w[1], w[2]])
                for uv in poly['uv']:
                    uvs.extend([uv[0], uv[1]])
    return verts, uvs



def make_ammo_box_icons():
    """把原版 item/ammo_box/*_close.json 的 Blockbench 模型软光栅化为 16x16 背包/创造栏图标。"""
    base = BASE_TACZ
    models = {
        'iron': ('iron_ammo_box_close.json', 'item/ammo_box', 'item/ammo_box/upgrade_ring_iron'),
        'gold': ('gold_ammo_box_close.json', 'item/ammo_box', 'item/ammo_box/upgrade_ring_gold'),
        'diamond': ('diamond_ammo_box_close.json', 'item/ammo_box', 'item/ammo_box/upgrade_ring_diamond'),
        'creative': ('creative_ammo_box_close.json', 'item/ammo_box', 'item/ammo_box/creative_unitary_ring'),
        'all_type_creative': ('all_type_creative_ammo_box.json', 'item/ammo_box', 'item/ammo_box/creative_universal_ring'),
    }
    def px(uv):
        return max(0.0, min(1.0, uv / 16.0))
    for key, (fn, tex1, tex2) in models.items():
        mp = base / 'models/item/ammo_box' / fn
        out = MOD_DIR / 'textures' / ('it_ammo_box_' + key + '.png')
        if not mp.exists():
            Image.new('RGBA', (16, 16), (140, 140, 150, 255)).save(out); continue
        try:
            md = load_jsonc(mp)
        except Exception:
            Image.new('RGBA', (16, 16), (140, 140, 150, 255)).save(out); continue
        texs = {}
        def get_tex(tref):
            r = str(tref or '').lstrip('#')
            raw = str((md.get('textures') or {}).get(r, tex1 if r == '1' else tex2)).replace('tacz:', '')
            if raw.startswith('item/ammo_box/') or raw == 'item/ammo_box':
                path = base / 'textures' / (raw + '.png')
            else:
                path = base / 'textures/item/ammo_box' / (raw.split('/')[-1].replace('_n', '').replace('_s', '') + '.png')
            if not path.exists():
                path = base / 'textures/item/ammo_box.png'
            if str(path) not in texs:
                texs[str(path)] = np.array(Image.open(path).convert('RGBA'))
            return texs[str(path)]
        corner_def = {
            'north': lambda x0, y0, z0, x1, y1, z1: [(x1, y1, z0), (x0, y1, z0), (x0, y0, z0), (x1, y0, z0)],
            'south': lambda x0, y0, z0, x1, y1, z1: [(x0, y1, z1), (x1, y1, z1), (x1, y0, z1), (x0, y0, z1)],
            'east': lambda x0, y0, z0, x1, y1, z1: [(x1, y1, z1), (x1, y1, z0), (x1, y0, z0), (x1, y0, z1)],
            'west': lambda x0, y0, z0, x1, y1, z1: [(x0, y1, z0), (x0, y1, z1), (x0, y0, z1), (x0, y0, z0)],
            'up': lambda x0, y0, z0, x1, y1, z1: [(x0, y1, z0), (x1, y1, z0), (x1, y1, z1), (x0, y1, z1)],
            'down': lambda x0, y0, z0, x1, y1, z1: [(x0, y0, z1), (x1, y0, z1), (x1, y0, z0), (x0, y0, z0)],
        }
        quads = []
        for el in md.get('elements') or []:
            fr = el.get('from') or [0, 0, 0]; to = el.get('to') or [0, 0, 0]
            x0, y0, z0 = [float(v) for v in fr]; x1, y1, z1 = [float(v) for v in to]
            for fnm, fd in (el.get('faces') or {}).items():
                if fnm not in corner_def or not isinstance(fd, dict): continue
                uv = fd.get('uv') or [0, 0, 16, 16]
                u0 = px(uv[0]); v0 = px(uv[1]); u1 = px(uv[2]); v1 = px(uv[3])
                pts = corner_def[fnm](x0, y0, z0, x1, y1, z1)
                quads.append({'p': pts, 'uv': [(u0, v0), (u1, v0), (u1, v1), (u0, v1)], 'tex': get_tex(fd.get('texture'))})
        if not quads:
            Image.new('RGBA', (16, 16), (140, 140, 150, 255)).save(out); continue
        # 等距视角 + z-buffer，同 raster_mesh_icon
        size = 64; pad = 5
        P0 = np.array([q['p'] for q in quads], dtype=float)
        allp = P0.reshape(-1, 3); ctr = (allp.min(0) + allp.max(0)) / 2.0
        ext = max(float((allp.max(0) - allp.min(0)).max()), 1e-6)
        V0 = (P0 - ctr) / ext
        yaw = math.radians(-35); pitch = math.radians(25)
        Ry_ = np.array([[math.cos(yaw), 0, math.sin(yaw)], [0, 1, 0], [-math.sin(yaw), 0, math.cos(yaw)]])
        Rx_ = np.array([[1, 0, 0], [0, math.cos(pitch), -math.sin(pitch)], [0, math.sin(pitch), math.cos(pitch)]])
        R = Rx_ @ Ry_
        P = V0 @ R.T
        pmin = P.reshape(-1, 3).min(0); pmax = P.reshape(-1, 3).max(0)
        pw = max(float(pmax[0] - pmin[0]), 1e-6); ph = max(float(pmax[1] - pmin[1]), 1e-6)
        pcx = (pmin[0] + pmax[0]) * 0.5; pcy = (pmin[1] + pmax[1]) * 0.5
        psc = (size - 2 * pad) / max(pw, ph)
        sx = (P[..., 0] - pcx) * psc + size / 2.0
        sy = -(P[..., 1] - pcy) * psc + size / 2.0
        sz = P[..., 2]
        canvas = np.zeros((size, size, 4), dtype=np.float32); zbuf = np.full((size, size), -1e9, dtype=np.float32)
        for qi, q in enumerate(quads):
            tex = q['tex']; th, tw = tex.shape[:2]; uvq = np.array(q['uv'], dtype=float)
            for tri in ((0, 1, 2), (0, 2, 3)):
                idx = list(tri)
                x0, x1, x2 = sx[qi, idx]; y0, y1, y2 = sy[qi, idx]; z0, z1, z2 = sz[qi, idx]
                minx = max(0, int(math.floor(min(x0, x1, x2)))); maxx = min(size - 1, int(math.ceil(max(x0, x1, x2))))
                miny = max(0, int(math.floor(min(y0, y1, y2)))); maxy = min(size - 1, int(math.ceil(max(y0, y1, y2))))
                if minx > maxx or miny > maxy: continue
                den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
                if abs(den) < 1e-9: continue
                xs = np.arange(minx, maxx + 1) + 0.5; ys = np.arange(miny, maxy + 1) + 0.5
                X, Y = np.meshgrid(xs, ys)
                w0 = ((y1 - y2) * (X - x2) + (x2 - x1) * (Y - y2)) / den
                w1 = ((y2 - y0) * (X - x2) + (x0 - x2) * (Y - y2)) / den
                w2 = 1.0 - w0 - w1
                mask = (w0 >= -0.01) & (w1 >= -0.01) & (w2 >= -0.01)
                if not mask.any(): continue
                Z = w0 * z0 + w1 * z1 + w2 * z2
                sub_z = zbuf[miny:maxy + 1, minx:maxx + 1]
                better = mask & (Z > sub_z)
                if not better.any(): continue
                u = w0 * uvq[idx[0], 0] + w1 * uvq[idx[1], 0] + w2 * uvq[idx[2], 0]
                v = w0 * uvq[idx[0], 1] + w1 * uvq[idx[1], 1] + w2 * uvq[idx[2], 1]
                tx = np.clip((u * tw).astype(int), 0, tw - 1); ty = np.clip((v * th).astype(int), 0, th - 1)
                col = tex[ty, tx].astype(np.float32)
                sub_c = canvas[miny:maxy + 1, minx:maxx + 1]
                sub_z[better] = Z[better]
                sub_c[better, :3] = col[better, :3]
                sub_c[better, 3] = col[better, 3]
        img = Image.fromarray(np.clip(canvas, 0, 255).astype(np.uint8), 'RGBA').resize((16, 16), Image.BOX)
        pa = img.load()
        for yy in range(16):
            for xx in range(16):
                r0, g0, b0, a0 = pa[xx, yy]
                pa[xx, yy] = (r0, g0, b0, 255) if a0 >= 48 else (0, 0, 0, 0)
        img.save(out, 'PNG', optimize=True)

def convert_adapters(zh):
    res = {}
    adir = DEFAULT_SRC / 'data/tacz/index/slot_adapters'
    if not adir.exists():
        return res
    for p in sorted(adir.glob('*.json')):
        aid = safe_id(p.stem)
        if not aid:
            continue
        try:
            idx = load_jsonc(p)
        except Exception as e:
            print(f'  [warn] adapter {aid}: {e}', file=sys.stderr); continue
        disp_ref = str(idx.get('display', f'tacz:{aid}_adapter_display')).replace('tacz:', '')
        dp = DEFAULT_SRC / 'assets/tacz/display/slot_adapters' / (disp_ref + '.json')
        disp = {}
        if dp.exists():
            try: disp = load_jsonc(dp)
            except Exception: disp = {}
        name_key = idx.get('name', f'tacz.slot_adapter.{aid}.name')
        nm = parse_lang_name(zh.get(name_key, ''), clean_text(name_key) or aid)[0]
        if nm == name_key:
            nm = aid.replace('_', ' ').title()
        icon_key = 'it_adapter_' + aid
        dst = MOD_DIR / 'textures' / (icon_key + '.png')
        mref = str(disp.get('model', '')).replace('tacz:', '')
        if mref.startswith('tacz/'):
            mref = mref[5:]
        tp = tex_ref_path(disp.get('texture'))
        gp = DEFAULT_SRC / 'assets/tacz/geo_models' / (mref + '.json') if mref else None
        mesh_key = ''
        if gp is not None and gp.exists() and tp is not None and tp.exists():
            try:
                mm = Model(str(gp))
                wm = {}
                def W(part):
                    if part['name'] in wm: return wm[part['name']]
                    M = np.array(mm.bone_matrix(part))
                    if part['parent'] is not None:
                        M = W(mm.bones[part['parent']]) @ M
                    wm[part['name']] = M
                    return M
                for part in mm.bones.values(): W(part)
                M0 = np.eye(4); M0[1, 3] = -1.5
                verts, uvs = [], []
                for part in mm.bones.values():
                    M = M0 @ wm[part['name']]
                    for cube in part.get('cubes', []):
                        for poly in cube['polys']:
                            for q in poly['pts']:
                                w = m4apply(M.tolist(), [q[0] / 16.0, q[1] / 16.0, q[2] / 16.0])
                                verts.extend([round(w[0], 4), round(w[1], 4), round(w[2], 4)])
                            for uv in poly['uv']:
                                uvs.extend([round(uv[0], 4), round(uv[1], 4)])
                if verts:
                    im = Image.open(tp).convert('RGBA')
                    out_tex = ASSETS / 'att3d' / 'tex' / ('adapter_' + aid + '.png')
                    out_tex.parent.mkdir(parents=True, exist_ok=True)
                    im.save(out_tex, 'PNG', optimize=True)
                    out_json = ASSETS / 'att3d' / ('adapter_' + aid + '.json')
                    j = {'n': len(verts) // 12, 'verts': verts, 'uvs': uvs, 'tw': im.size[0], 'th': im.size[1]}
                    out_json.write_text(json.dumps(j, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
                    mesh_key = 'adapter_' + aid
            except Exception as e:
                print(f'  [warn] adapter mesh {aid}: {e}', file=sys.stderr)
        if not dst.exists() and gp is not None and gp.exists() and tp is not None and tp.exists():
            M0 = np.eye(4); M0[1, 3] = -1.5
            v, u = model_mesh_verts(gp, M0)
            dst.parent.mkdir(parents=True, exist_ok=True)
            raster_mesh_icon(v, u, tp, dst, 64)
        if not dst.exists():
            dst.parent.mkdir(parents=True, exist_ok=True)
            Image.new('RGBA', (64, 64), (180, 180, 190, 255)).save(dst)
        allowed = []
        for ref in (idx.get('allowed_attachments') if isinstance(idx.get('allowed_attachments'), list) else []):
            if not isinstance(ref, str):
                continue
            if ref.startswith('#'):
                for x in _resolve_tag(ref):
                    if x not in allowed: allowed.append(x)
            else:
                x = safe_id(ref.replace('tacz:', ''))
                if x and x not in allowed: allowed.append(x)
        mo = disp.get('mount_offset') if isinstance(disp.get('mount_offset'), list) else []
        mount = [safe_num(mo[i] if i < len(mo) else 0, 0, -100, 100) for i in range(3)]
        res[aid] = {'id': aid, 'item': 'tacz_adapter_' + aid, 'name': nm, 'texture': icon_key,
                    'sort': safe_num(idx.get('sort', 0), 0, -10000, 10000), 'slot': idx.get('slot', 'scope'),
                    'allowed': allowed, 'mount': mount, 'mesh': mesh_key}
    return res


def _block_elements(geo_path, tex_path):
    """把原版工作台 Bedrock 几何转成 TinyMC block shape:'model' 的 elements。"""
    mm = Model(str(geo_path))
    wm = {}

    def W(p):
        if p['name'] in wm:
            return wm[p['name']]
        M = np.array(mm.bone_matrix(p))
        if p['parent'] is not None:
            M = W(mm.bones[p['parent']]) @ M
        wm[p['name']] = M
        return M

    cubes = []
    allpts = []
    for p in mm.bones.values():
        M = W(p)
        for c in p.get('cubes', []):
            pts = []
            for poly in c['polys']:
                for q in poly['pts']:
                    pts.append((M @ np.array([q[0], q[1], q[2], 1.0], dtype=float))[:3])
            if not pts:
                continue
            a = np.array(pts); mn, mx = a.min(0), a.max(0)
            cubes.append((c, mn, mx, M))
            allpts.append(a)
    if not cubes:
        return []
    allp = np.vstack(allpts); gmin, gmax = allp.min(0), allp.max(0)
    # 缩放到 0.5..15.5 像素；但保持原始长宽比（极扁的桌面等）避免 x/z 压扁过度
    def px(v, axis):
        span = (gmax[axis] - gmin[axis]) or 1e-6
        return round(float((v - gmin[axis]) / span * 15.0 + 0.5), 3)

    els = []
    for c, mn, mx, M in cubes:
        if not c.get('polys'):
            continue
        # 用 cube 自身（未旋转）局部 bbox 映射到世界 AABB；旋转小件用顶点 bbox
        from_p = [px(mn[0], 0), px(mn[1], 1), px(mn[2], 2)]
        to_p = [px(mx[0], 0), px(mx[1], 1), px(mx[2], 2)]
        for i in range(3):
            if to_p[i] - from_p[i] < 0.05:
                to_p[i] = from_p[i] + 0.05
        # 每面 UV：取对应法线的 poly 的 uv 包围盒（0..1 -> 0..16）
        faces = {}
        for poly in c['polys']:
            pts = [np.array([q[0], q[1], q[2], 1.0], dtype=float) for q in poly['pts']]
            wp = [(M @ q)[:3] for q in pts]
            n = np.cross(wp[1] - wp[0], wp[2] - wp[0])
            ax = int(np.argmax(np.abs(n)))
            if abs(n[ax]) < 1e-9:
                continue
            sign = 1 if n[ax] > 0 else -1
            fn = [('east' if sign > 0 else 'west'), ('up' if sign > 0 else 'down'), ('south' if sign > 0 else 'north')][ax]
            # 注意 TinyMC/Minecraft 的 north 是 -z；这里按轴向粗略对应
            if ax == 2:
                fn = 'south' if sign > 0 else 'north'
            uv = np.array(poly['uv']) * 16.0
            u0, v0 = float(uv[:, 0].min()), float(uv[:, 1].min())
            u1, v1 = float(uv[:, 0].max()), float(uv[:, 1].max())
            if fn not in faces:
                faces[fn] = {'uv': [round(u0, 3), round(v0, 3), round(u1, 3), round(v1, 3)]}
        if faces:
            els.append({'from': from_p, 'to': to_p, 'shade': True, 'faces': faces})
        if len(els) >= 160:
            break
    return els



def _block_elements_tiles(geo_path, tex_path, bid):
    """原版工作台 Bedrock 几何 -> TinyMC block model elements（保持长宽比，逐面裁原版 UV 贴图到 16x16 图集小格）。
    TinyMC 模组贴图固定 16x16；把 128x128 UV 图直接压成 16x16 会糊成色块，所以每个面按自己的 UV 矩形从原图裁一块，
    4 块 8x8 拼进一张 16x16 贴图，面 UV 指向对应 8x8 小格——保留原版木纹/金属/工具细节。"""
    mm = Model(str(geo_path))
    wm = {}

    def W(p):
        if p['name'] in wm:
            return wm[p['name']]
        M = np.array(mm.bone_matrix(p))
        if p['parent'] is not None:
            M = W(mm.bones[p['parent']]) @ M
        wm[p['name']] = M
        return M

    src = Image.open(tex_path).convert('RGBA')
    sw, sh = src.size
    cubes = []
    allpts = []
    for p in mm.bones.values():
        M = W(p)
        for c in p.get('cubes', []):
            pts = []
            for poly in c['polys']:
                for q in poly['pts']:
                    pts.append((M @ np.array([q[0], q[1], q[2], 1.0], dtype=float))[:3])
            if not pts:
                continue
            cubes.append((c, np.array(pts), M))
            allpts.append(np.array(pts))
    if not cubes:
        return [], None, []
    allp = np.vstack(allpts)
    pmin, pmax = allp.min(0), allp.max(0)
    span = float(max(pmax[0] - pmin[0], pmax[1] - pmin[1], pmax[2] - pmin[2]))
    if span < 1e-6:
        return [], None, []
    # 等比缩放放进 0.5..15.5 的方块空间，水平居中、底部贴地；不再把每个轴各自拉满导致桌子变高塔
    sc = 15.0 / span
    cx = (pmin[0] + pmax[0]) * 0.5
    cz = (pmin[2] + pmax[2]) * 0.5
    y0 = pmin[1]

    def cv(p):
        # z 轴镜像：Bedrock 工作台的正脸朝 +z（工具墙/桌面在 +z 侧），TinyMC 玩家从 +z 看过去，
        # 镜像后桌面前置、工具墙在后，不再被挡板的背面糊住
        return [round((float(p[0]) - cx) * sc + 8.0, 3),
                round((float(p[1]) - y0) * sc + 0.5, 3),
                round(8.0 - (float(p[2]) - cz) * sc, 3)]

    tiles = []           # 16x16 RGBA 贴图图像
    tile_names = []
    rect_cell = {}       # (x0,y0,x1,y1) -> global crop index
    els = []
    for c, pts_arr, M in cubes:
        if not c.get('polys'):
            continue
        mn, mx = pts_arr.min(0), pts_arr.max(0)
        fp, tp = cv(mn), cv(mx)
        for i in range(3):
            if tp[i] - fp[i] < 0.05:
                tp[i] = round(fp[i] + 0.05, 3)
        # 每个朝向选面积最大的多边形作为该面贴图来源（避免内部面/小碎面覆盖）
        best = {}
        for poly in c['polys']:
            pts = [np.array([q[0], q[1], q[2], 1.0], dtype=float) for q in poly['pts']]
            if len(pts) < 3:
                continue
            wp = [(M @ q)[:3] for q in pts]
            n = np.cross(wp[1] - wp[0], wp[2] - wp[0])
            ax = int(np.argmax(np.abs(n)))
            if abs(n[ax]) < 1e-9:
                continue
            sign = 1 if n[ax] > 0 else -1
            fn = [('east' if sign > 0 else 'west'), ('up' if sign > 0 else 'down'), ('south' if sign > 0 else 'north')][ax]
            # 世界坐标变换可能翻转法线手性；按 AABB 相对面判断方向更稳
            cen = np.mean(wp, axis=0)
            mid = (mn + mx) * 0.5
            if ax == 0:
                fn = 'east' if cen[0] >= mid[0] else 'west'
            elif ax == 1:
                fn = 'up' if cen[1] >= mid[1] else 'down'
            else:
                fn = 'south' if cen[2] >= mid[2] else 'north'
            uvs = np.array(poly['uv'], dtype=float)
            x0 = int(np.clip(np.floor(uvs[:, 0].min() * sw), 0, sw - 1))
            x1 = int(np.clip(np.ceil(uvs[:, 0].max() * sw), x0 + 1, sw))
            yy0 = int(np.clip(np.floor(uvs[:, 1].min() * sh), 0, sh - 1))
            yy1 = int(np.clip(np.ceil(uvs[:, 1].max() * sh), yy0 + 1, sh))
            area = float(np.linalg.norm(n)) if abs(n[ax]) > 1e-9 else 0.0
            if fn not in best or area > best[fn][0]:
                best[fn] = (area, (x0, yy0, x1, yy1))
        if not best:
            continue
        faces = {}
        for fn, (area, rect) in best.items():
            if rect not in rect_cell:
                gi = len(rect_cell)
                rect_cell[rect] = gi
                ti = gi // 4
                cell = gi % 4
                while len(tiles) <= ti:
                    ti_img = Image.new('RGBA', (16, 16), (128, 128, 128, 255))
                    tiles.append(ti_img)
                    tile_names.append(f'wb_{bid}_{ti:02d}')
                crop = src.crop(rect)
                if crop.size != (8, 8):
                    crop = crop.resize((8, 8), Image.LANCZOS)
                tiles[ti].paste(crop, ((cell % 2) * 8, (cell // 2) * 8))
            gi = rect_cell[rect]
            ti, cell = gi // 4, gi % 4
            col, row = cell % 2, cell // 2
            u0 = col * 8 + 0.08
            v0 = row * 8 + 0.08
            faces[fn] = {'texture': f'wb_{bid}_{ti:02d}', 'uv': [u0, v0, u0 + 7.84, v0 + 7.84]}
        if faces:
            els.append({'from': fp, 'to': tp, 'shade': True, 'faces': faces})
    pal_im = src.convert('RGB').resize((16, 16), Image.LANCZOS)
    return els, pal_im, list(zip(tile_names, tiles))


def _block_mesh_exact(geo_path, tex_path, bid):
    """原版工作台 Bedrock 几何 -> TinyMC 任意四边网格（严格复刻 GunSmithTableRenderer + BedrockModel）。

    原版不是 Minecraft element cuboid，而是 BedrockModel：
      1. 骨骼层级 T * Rz * Ry * Rx，网格顶点按 1/16 缩放；
      2. 方块实体渲染器 translate(0.5, 1.5, 0.5) * Rz(180°) * Ry(180°)（默认正面朝向玩家一侧）；
      3. 每个面使用原版 face_uv 的 128x128 图集区域。
    当前 TinyMC 的方块模型只支持轴对齐 cuboid（不能保留 cube/骨骼旋转），会把斜放的工具、机械臂等压成包围盒。
    这里直接导出原版四边面，并把 128x128 图集按 16x16 小格拆成多个 TinyMC 贴图 tile；跨格的面沿格线细分，
    每个子面只引用一格贴图（不缩放、不丢像素、不做 z 镜像）。

    返回 (quads, pal_im, tiles, meta)。quads 中每个元素 {texture, p, uv, fullbright}，p 为方块空间 0..1。
    """
    mm = Model(str(geo_path))
    wm = {}

    def W(part):
        if part['name'] in wm:
            return wm[part['name']]
        M = np.array(mm.bone_matrix(part), dtype=float)
        if part['parent'] is not None:
            M = W(mm.bones[part['parent']]) @ M
        wm[part['name']] = M
        return M

    for part in mm.bones.values():
        W(part)

    def tr(x, y, z):
        m = np.eye(4); m[:3, 3] = [x, y, z]; return m

    def rz(deg):
        a = math.radians(deg); c, s_ = math.cos(a), math.sin(a)
        return np.array([[c, -s_, 0, 0], [s_, c, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]], dtype=float)

    def ry(deg):
        a = math.radians(deg); c, s_ = math.cos(a), math.sin(a)
        return np.array([[c, 0, s_, 0], [0, 1, 0, 0], [-s_, 0, c, 0], [0, 0, 0, 1]], dtype=float)

    # 与 GunSmithTableRenderer.java 一致：translate(0.5,1.5,0.5); mulPose(Axis.ZN 180°); mulPose(Axis.YN 180°)
    # （原始默认 FACING=NORTH 的摆法，正面朝 +Z，宽度沿 X）
    OUT = tr(0.5, 1.5, 0.5) @ rz(180.0) @ ry(180.0)
    src = Image.open(tex_path).convert('RGBA')
    sw, sh = src.size
    CELL = 16
    cols, rows = max(1, sw // CELL), max(1, sh // CELL)

    raw = []
    for part in mm.bones.values():
        M = OUT @ W(part)
        lit = bool(part['name'].endswith('_illuminated'))  # BedrockModel: _illuminated 骨骼全亮
        for cube in part.get('cubes', []):
            for poly in cube.get('polys', []):
                pts = []
                for q in poly['pts']:
                    v = np.array([q[0] / 16.0, q[1] / 16.0, q[2] / 16.0, 1.0], dtype=float)
                    pts.append((M @ v)[:3])
                pts = np.array(pts, dtype=float)
                if len(pts) != 4:
                    continue
                if float(np.linalg.norm(np.cross(pts[1] - pts[0], pts[2] - pts[0]))) < 1e-8:
                    continue
                uvs = np.array(poly['uv'], dtype=float) * np.array([sw, sh], dtype=float)
                raw.append((pts, uvs, lit))
    if not raw:
        return [], None, [], {}

    allp = np.vstack([r[0] for r in raw])
    pmin, pmax = allp.min(0), allp.max(0)
    # 原版 2 格宽工作台在 TinyMC 单方块里水平居中（不缩放）；垂直落在地面 y=0
    dx = 0.5 - (pmin[0] + pmax[0]) * 0.5
    dz = 0.5 - (pmin[2] + pmax[2]) * 0.5
    dy = -pmin[1]
    shift = np.array([dx, dy, dz], dtype=float)

    def ensure_tile(col, row):
        col = max(0, min(cols - 1, col)); row = max(0, min(rows - 1, row))
        tname = f'wbtex_{bid}_{col}_{row}'
        if tname not in tile_map:
            crop = src.crop((col * CELL, row * CELL, (col + 1) * CELL, (row + 1) * CELL))
            if crop.size != (CELL, CELL):
                crop = crop.resize((CELL, CELL), Image.NEAREST)
            tile_map[tname] = crop
        return tname

    def cuts_for(a, b):
        lo, hi = (a, b) if a <= b else (b, a)
        if hi - lo < 1e-9:
            return [lo]
        out = [lo]
        k = math.floor(lo / CELL) + 1
        limit = max(cols, rows) * CELL + CELL
        while k * CELL < hi - 1e-7 and k * CELL <= limit:
            c = k * CELL
            if c > lo + 1e-7 and c < hi - 1e-7:
                out.append(c)
            k += 1
        out.append(hi)
        return out

    tile_map = {}
    quads = []
    for pts, uvs, lit in raw:
        pts = pts + shift
        # poly 顶点顺序固定为 [v0, v1, v2, v3]：
        #   v0/v3 共享 U=Ua，v1/v2 共享 U=Ub；v0/v1 共享 V=Va，v2/v3 共享 V=Vb
        Ua, Ub = float(uvs[0, 0]), float(uvs[1, 0])
        Va, Vb = float(uvs[0, 1]), float(uvs[2, 1])
        # 控制在图集范围内（个别模型的 uv 可能有极小越界）
        Ua = max(0.0, min(sw, Ua)); Ub = max(0.0, min(sw, Ub))
        Va = max(0.0, min(sh, Va)); Vb = max(0.0, min(sh, Vb))
        us = cuts_for(Ub, Ua)
        vs = cuts_for(Va, Vb)
        # 像素 -> 参数：x=0 在 v1/v2 的 Ub，x=1 在 v0/v3 的 Ua；y=0 在 v0/v1 的 Va，y=1 在 v2/v3 的 Vb
        def xparam(u):
            return 0.0 if abs(Ua - Ub) < 1e-9 else (u - Ub) / (Ua - Ub)
        def yparam(v):
            return 0.0 if abs(Vb - Va) < 1e-9 else (v - Va) / (Vb - Va)
        def P(x, y):
            q0 = (1 - x) * pts[1] + x * pts[0]
            q1 = (1 - x) * pts[2] + x * pts[3]
            return (1 - y) * q0 + y * q1
        for vi in range(len(vs) - 1):
            v0p, v1p = vs[vi], vs[vi + 1]
            ya, yb = sorted((yparam(v0p), yparam(v1p)))
            if yb - ya < 1e-7:
                continue
            for ui in range(len(us) - 1):
                u0p, u1p = us[ui], us[ui + 1]
                xa, xb = sorted((xparam(u0p), xparam(u1p)))
                if xb - xa < 1e-7:
                    continue
                umid = (u0p + u1p) * 0.5 if abs(Ua - Ub) >= 1e-9 else (u0p + u1p) * 0.5
                vmid = (v0p + v1p) * 0.5 if abs(Vb - Va) >= 1e-9 else (v0p + v1p) * 0.5
                col = max(0, min(cols - 1, int(math.floor(umid / CELL))))
                row = max(0, min(rows - 1, int(math.floor(vmid / CELL))))
                tname = ensure_tile(col, row)
                c0, r0 = col * CELL, row * CELL
                # 子面四角顺序与原版 [v0,v1,v2,v3] 一致： (xb,ya),(xa,ya),(xa,yb),(xb,yb)
                corners = [(xb, ya), (xa, ya), (xa, yb), (xb, yb)]
                sub_p, sub_uv = [], []
                for (cx, cy) in corners:
                    pp = P(cx, cy)
                    sub_p.append([round(float(pp[0]), 4), round(float(pp[1]), 4), round(float(pp[2]), 4)])
                    uu = Ub + (Ua - Ub) * cx
                    vv = Va + (Vb - Va) * cy
                    lu = max(0.0, min(1.0, (uu - c0) / CELL))
                    lv = max(0.0, min(1.0, (vv - r0) / CELL))
                    sub_uv.append([round(float(lu), 4), round(float(lv), 4)])
                qd = {'texture': tname, 'p': sub_p, 'uv': sub_uv}
                if lit:
                    qd['fullbright'] = True
                quads.append(qd)

    tiles = []
    for tname in sorted(tile_map.keys(), key=lambda s: tuple(int(x) for x in s.rsplit('_', 2)[1:])):
        tiles.append((tname, tile_map[tname]))
    pal_im = src.convert('RGB').resize((16, 16), Image.LANCZOS)
    # 供图标/测试使用的原始精确世界网格（未细分、原始 128 贴图 UV 0..1）
    flat_v, flat_uv = [], []
    for pts, uvs, _ in raw:
        pts = pts + shift
        for k in range(4):
            flat_v.extend([float(pts[k][0]), float(pts[k][1]), float(pts[k][2])])
        for k in range(4):
            flat_uv.extend([float(uvs[k, 0] / sw), float(uvs[k, 1] / sh)])
    meta = {'bounds': [float(v) for v in (np.vstack([r[0] for r in raw]).min(0) + shift)],
            'bounds_max': [float(v) for v in (np.vstack([r[0] for r in raw]).max(0) + shift)],
            'raw_quads': len(quads), 'source_quads': len(raw), 'tiles': len(tiles),
            'verts': flat_v, 'uvs': flat_uv}
    return quads, pal_im, tiles, meta


def convert_blocks(zh):
    res = {}
    bdir = DEFAULT_SRC / 'data/tacz/index/blocks'
    # 清理旧版工作台贴图分片（wb_*.png / wbtex_*.png），防止 install_mod 把过期贴图带进打包
    for old in (MOD_DIR / 'textures').glob('wb_*.png'):
        try: old.unlink()
        except Exception: pass
    for old in (MOD_DIR / 'textures').glob('wbtex_*.png'):
        try: old.unlink()
        except Exception: pass
    # 原版弹药库三级方块：16x16 立方体，6 面 UV 来自 64x64 原版图集（models/block/ammo_storage*.json 的 uv 是 0..16 制，
    # 每个面占图集 16x16 分块）；按面裁成 6 张独立贴图，交给 cube 的 textures 映射，外观与原版一致。
    as_meta = [('ammo_storage', '铁弹药库', 'ammo_storage.png', 0),
               ('ammo_storage_gold', '金弹药库', 'ammo_storage_gold.png', 1),
               ('ammo_storage_diamond', '钻石弹药库', 'ammo_storage_diamond.png', 2)]
    for bid, nm0, png0, lvl0 in as_meta:
        atlas_p = BASE_TACZ / 'textures/block' / png0
        if not atlas_p.exists():
            continue
        atlas = Image.open(atlas_p).convert('RGBA')
        # (north, east, south, west, up, down) 在原版图集中的像素区域（由 ammo_storage.json 的 uv 换算）
        crops = {
            'north': (0, 0, 16, 16), 'east': (0, 16, 16, 32), 'south': (16, 0, 32, 16),
            'west': (16, 16, 32, 32), 'up': (0, 32, 16, 48), 'down': (32, 0, 48, 16)
        }
        tmap = {}
        for fnm, box in crops.items():
            tk = 'block_' + bid + '_' + fnm
            atlas.crop((box[0], box[2] if False else box[1], box[2], box[3])).resize((16, 16), Image.LANCZOS).save(
                MOD_DIR / 'textures' / (tk + '.png'), 'PNG', optimize=True)
            tmap[fnm] = tk
        icon_key = 'it_block_' + bid
        try:
            atlas.resize((16, 16), Image.LANCZOS).save(MOD_DIR / 'textures' / (icon_key + '.png'), 'PNG', optimize=True)
        except Exception:
            pass
        res[bid] = {'key': 'tacz_' + bid, 'name': nm0, 'kind': 'cube', 'texture': tmap['north'],
                    'shape': 'cube', 'faceTextures': tmap, 'hardness': 2.0, 'tool': 'pickaxe',
                    'itemIcon': icon_key, 'storageLevel': lvl0}
    for bid in ('gun_smith_table', 'attachment_workbench', 'ammo_workbench'):
        p = bdir / (bid + '.json')
        idx = load_jsonc(p) if p.exists() else {}
        dp = DEFAULT_SRC / 'assets/tacz/display/blocks' / (bid + '.json')
        disp = load_jsonc(dp) if dp.exists() else {}
        name_key = (idx.get('name') if isinstance(idx, dict) else '') or f'tacz.block.{bid}.name'
        nm = parse_lang_name(zh.get(name_key, ''), name_key or bid)[0]
        if nm.startswith('tacz.'):
            nm = {'gun_smith_table': 'TaCZ 枪械工作台', 'attachment_workbench': 'TaCZ 配件工作台', 'ammo_workbench': 'TaCZ 弹药装配台'}.get(bid, bid)
        tex_ref = disp.get('texture', f'tacz:block/uv/{bid}') if isinstance(disp, dict) else f'tacz:block/uv/{bid}'
        tp = tex_ref_path(tex_ref)
        tex_key = 'block_' + bid
        dst = MOD_DIR / 'textures' / (tex_key + '.png')
        dst.parent.mkdir(parents=True, exist_ok=True)
        mref = str(disp.get('model', f'tacz:block/{bid}')).replace('tacz:', '') if isinstance(disp, dict) else f'tacz:block/{bid}'
        gp = DEFAULT_SRC / 'assets/tacz/geo_models' / (mref + '.json')
        quads, pal_im, tiles, meta = _block_mesh_exact(gp, tp, bid) if gp.exists() and tp is not None and tp.exists() else ([], None, [], {})
        if pal_im is not None:
            pal_im.save(dst, 'PNG', optimize=True)
        elif tp is not None and tp.exists():
            im = Image.open(tp).convert('RGBA'); im.resize((16, 16), Image.LANCZOS).save(dst, 'PNG', optimize=True)
        tile_names = []
        for tname, tim in tiles:
            tim.save(MOD_DIR / 'textures' / (tname + '.png'), 'PNG', optimize=True)
            tile_names.append(tname)
        if not quads:
            res[bid] = {'key': 'tacz_' + bid, 'name': nm, 'kind': 'cube', 'texture': tex_key, 'shape': 'cube'}
            continue
        res[bid] = {'key': 'tacz_' + bid, 'name': nm, 'kind': 'model', 'texture': tex_key, 'shape': 'model',
                    'model': {'quads': quads}, 'hardness': 2.0, 'tool': 'pickaxe', 'tiles': tile_names}
        # 物品图标（64x64 光栅化后缩小到 16x16）：使用精确原版网格与原版 128 图集，保证背包/创造栏图标朝向正确
        icon_key = 'it_block_' + bid
        icon_dst = MOD_DIR / 'textures' / (icon_key + '.png')
        if tp is not None and tp.exists() and meta.get('verts'):
            tmp_hi = os.path.join(tempfile.gettempdir(), 'tacz_wb_icon_' + bid + '.png')
            raster_mesh_icon(meta['verts'], meta['uvs'], tp, tmp_hi, 64, 3)
            try:
                hi = Image.open(tmp_hi).convert('RGBA').resize((16, 16), Image.BOX)
                pa = hi.load()
                for yy in range(16):
                    for xx in range(16):
                        r0, g0, b0, a0 = pa[xx, yy]
                        if a0 < 40: pa[xx, yy] = (0, 0, 0, 0)
                        else: pa[xx, yy] = (r0, g0, b0, 255)
                hi.save(icon_dst, 'PNG', optimize=True)
            except Exception:
                pass
            res[bid]['itemIcon'] = icon_key
    return res


# ------------------------------------------------------------------ data.js 读取 / 合并输出
def read_self_obj(text, name):
    m = re.search(r'self\.' + re.escape(name) + r'\s*=\s*', text)
    if not m:
        return None
    try:
        return json.JSONDecoder().raw_decode(text[m.end():])[0]
    except Exception:
        return None


OLD_ITEMS = {
    'tacz_ak47': {'name': 'AK-47', 'texture': 'ak47', 'stack': 1, 'rarity': 'uncommon'},
    'tacz_deagle': {'name': '沙漠之鹰', 'texture': 'deagle', 'stack': 1, 'rarity': 'rare'},
    'tacz_awm': {'name': 'AWM', 'texture': 'awm', 'stack': 1, 'rarity': 'epic'},
    'tacz_glock18': {'name': 'Glock 18', 'texture': 'glock18', 'stack': 1, 'rarity': 'uncommon'},
}
OLD_AMMO_OVERRIDE = {
    '762x39': ('7.62×39mm 步枪弹', 60, 'common'),
    '50ae': ('.50 AE 手枪弹', 48, 'common'),
    '338': ('.338 狙击弹', 30, 'rare'),
    '9mm': ('9mm 手枪弹', 60, 'common'),
}
OLD_TEXTURES = ['ak47', 'deagle', 'ammo_762x39', 'ammo_50ae', 'awm', 'glock18', 'ammo_338', 'ammo_9mm']
SKIP_NEW_GUN_SRC = {'ak47', 'deagle', 'ai_awp'}


def write_data_js(old_text, gun_meta_by_model, att_table, att_guns, meta_table, scope_aim, snd_map, snd_tl,
                  ammo_table, adapter_table, block_table, recipes, ui_recipes, gun_items, extra_blocks):
    textures = list(OLD_TEXTURES)
    items = dict(OLD_ITEMS)
    # 枪物品
    for model, meta in sorted(gun_meta_by_model.items()):
        if model in OLD_ITEM_BY_MODEL.values() or meta.get('item') in items:
            continue
        it = {'name': meta['name'], 'texture': meta.get('texture') or 'ak47', 'stack': 1, 'rarity': meta.get('rarity', 'uncommon')}
        items[meta['item']] = it
        if it['texture'] not in textures:
            textures.append(it['texture'])
    # 弹药物品（原版 25 种全部）
    for aid, a in sorted(ammo_table.items(), key=lambda kv: (kv[1].get('sort', 0), kv[0])):
        item = a['item']
        if aid in OLD_AMMO_OVERRIDE:
            nm, stack, rar = OLD_AMMO_OVERRIDE[aid]
        else:
            nm, stack, rar = a['name'], a['stack'], 'common'
        # 已存在同名物品不覆盖旧值（老四种子弹沿用原名称/堆叠）
        items[item] = {'name': nm, 'texture': a['texture'], 'stack': stack, 'rarity': rar}
        if a['texture'] not in textures:
            textures.append(a['texture'])
    # 配件手持物品：复制图标到 textures/it_<aid>.png
    for aid, a in sorted(att_table.items()):
        key = 'it_' + aid
        src = ASSETS / 'att' / (aid + '.png')
        dst = MOD_DIR / 'textures' / (key + '.png')
        if src.exists() and not dst.exists():
            dst.parent.mkdir(parents=True, exist_ok=True)
            im = Image.open(src).convert('RGBA')
            if im.size != (64, 64):
                im = im.resize((64, 64), Image.LANCZOS)
            im.save(dst, 'PNG', optimize=True)
        if not dst.exists():
            dst.parent.mkdir(parents=True, exist_ok=True)
            Image.new('RGBA', (64, 64), (140, 140, 150, 255)).save(dst)
        items['tacz_attachment_' + aid] = {'name': a.get('name', aid), 'texture': key, 'stack': 64, 'rarity': 'common'}
        if key not in textures:
            textures.append(key)
    # 适配器物品
    for aid, a in sorted(adapter_table.items()):
        key = a['texture']
        items[a['item']] = {'name': a['name'], 'texture': key, 'stack': 64, 'rarity': 'uncommon'}
        if key not in textures:
            textures.append(key)
    # 工作台方块
    blocks = {}
    for bid, b in block_table.items():
        tex = b['texture']
        if tex not in textures:
            textures.append(tex)
        for tname in b.get('tiles', []):
            if tname not in textures:
                textures.append(tname)
        bd = {'name': b['name'], 'hardness': 2.0, 'tool': 'pickaxe'}
        if b['shape'] == 'model':
            bd['shape'] = 'model'
            bd['model'] = b['model']
            bd['texture'] = tex
        else:
            bd['shape'] = 'cube'
            if b.get('faceTextures'):
                ft = {}
                for fnm, tk in b['faceTextures'].items():
                    if tk not in textures:
                        textures.append(tk)
                    ft[fnm] = tk
                bd['textures'] = ft; bd['texture'] = ft.get('north', tex)
            else:
                bd['texture'] = tex
        if b.get('itemIcon'):
            if b['itemIcon'] not in textures:
                textures.append(b['itemIcon'])
            bd['itemIcon'] = b['itemIcon']
        blocks[b['key']] = bd
    # 创造物品栏分类标签（按原版 index type 分枪种，另加配件/弹药/工作台）
    type_names = [('pistol', '手枪'), ('smg', '冲锋枪'), ('rifle', '步枪'), ('dmr', '射手步枪'),
                  ('sniper', '狙击步枪'), ('shotgun', '霰弹枪'), ('mg', '机枪'), ('rpg', '其他')]
    tab_lists = {tid: [] for tid, _ in type_names}
    for model, meta in sorted(gun_meta_by_model.items()):
        it = meta.get('item')
        if not it or it not in items:
            continue
        tid = meta.get('type') or 'rpg'
        # 加特林按原版重型/特殊武器归入「其他」（与火箭筒/榴弹发射器同栏），避免挤在机枪里找不到
        if model == 'minigun':
            tid = 'rpg'
        tab_lists.setdefault(tid, tab_lists['rpg']).append(it)
    # old 4 items might not be in gun_meta_by_model? ensure existing gun keys
    for oldkey in OLD_ITEMS:
        if oldkey in items and not any(oldkey in v for v in tab_lists.values()):
            tab_lists['rifle'].append(oldkey)
    att_items = ['tacz_attachment_' + aid for aid in sorted(att_table) if 'tacz_attachment_' + aid in items]
    att_items += [a['item'] for a in sorted(adapter_table.values(), key=lambda x: x.get('sort', 0)) if a.get('item') in items]
    ammo_items = [a['item'] for a in sorted(ammo_table.values(), key=lambda x: (x.get('sort', 0), x.get('item', ''))) if a.get('item') in items]
    block_items = [b['key'] for b in block_table.values() if b['key'] in blocks]
    creative_tabs = []
    for tid, nm in type_names:
        lst = tab_lists.get(tid) or []
        if lst:
            tdef = {'id': tid, 'name': nm, 'icon': lst[0], 'items': lst}
            # TACZ 分类全部排在每页顶行（5 栏/页）：手枪~狙击步枪 / 霰弹枪~弹药 / 工作台。
            # 不再让任何 TACZ 分类落到第二行（移动端底行会被遮挡，用户看不到霰弹枪）。
            if tid in ('pistol', 'shotgun'):
                tdef['newPage'] = True
            creative_tabs.append(tdef)
    if att_items:
        creative_tabs.append({'id': 'attachments', 'name': '配件', 'icon': att_items[0], 'items': att_items})
    if ammo_items:
        creative_tabs.append({'id': 'ammo', 'name': '弹药', 'icon': ammo_items[0], 'items': ammo_items})
    if block_items:
        # 工作台单独占一页顶行，避免落在霰弹枪那一页的底行
        creative_tabs.append({'id': 'workbenches', 'name': '工作台', 'icon': block_items[0], 'items': block_items, 'newPage': True})
    # 弹药盒物品（5 种）：加入「弹药」页末尾，便于创造模式直接取用
    box_items = ['tacz_ammo_box_iron', 'tacz_ammo_box_gold', 'tacz_ammo_box_diamond',
                 'tacz_ammo_box_creative', 'tacz_ammo_box_all_type_creative']
    for bk in box_items:
        if bk in items and ammo_items is not None:
            pass
    if ammo_items or box_items:
        for t in creative_tabs:
            if t.get('id') == 'ammo':
                t['items'] = list(t['items']) + [bk for bk in box_items if bk in items]
    # 弹药盒 / 弹药库元数据（运行时交互用）
    ammo_box_meta = {
        'iron': {'item': 'tacz_ammo_box_iron', 'name': '铁弹药盒', 'level': 0, 'mult': 1, 'creative': False},
        'gold': {'item': 'tacz_ammo_box_gold', 'name': '金弹药盒', 'level': 1, 'mult': 2, 'creative': False},
        'diamond': {'item': 'tacz_ammo_box_diamond', 'name': '钻石弹药盒', 'level': 2, 'mult': 3, 'creative': False},
        'creative': {'item': 'tacz_ammo_box_creative', 'name': '创造弹药盒', 'level': 0, 'mult': 1, 'creative': True},
        'all_type_creative': {'item': 'tacz_ammo_box_all_type_creative', 'name': '全类型创造弹药盒', 'level': 0, 'mult': 1, 'creative': True, 'allType': True},
    }
    ammo_storage_meta = {}
    for bid, nm0, png0, lvl0 in (('ammo_storage', '铁弹药库', '', 0), ('ammo_storage_gold', '金弹药库', '', 1), ('ammo_storage_diamond', '钻石弹药库', '', 2)):
        ammo_storage_meta['tacz_' + bid] = {'name': nm0, 'level': lvl0, 'capacityStacks': (216, 432, 864)[lvl0]}
    # 五种弹药盒物品（贴图由 make_ammo_box_icons 生成到 textures/it_ammo_box_<key>.png）
    box_names = {'iron': '铁弹药盒', 'gold': '金弹药盒', 'diamond': '钻石弹药盒',
                 'creative': '创造弹药盒', 'all_type_creative': '全类型创造弹药盒'}
    for bk, bnm in box_names.items():
        ikey = 'it_ammo_box_' + bk
        items['tacz_ammo_box_' + bk] = {'name': bnm, 'texture': ikey, 'stack': 1, 'rarity': 'uncommon'}
        if ikey not in textures:
            textures.append(ikey)
    recipes_clean = [{k: v for k, v in r.items() if k != 'group'} for r in recipes]
    defn = {'name': '永恒枪械工坊：Zero', 'textures': textures, 'items': items, 'blocks': blocks, 'recipes': recipes_clean,
            'creativeTabs': creative_tabs}
    # 工作台 UI 用配方表：工作站分类 + 原版精确材料列表 + 输出与图标
    block_keys = set(blocks.keys())
    recipe_ui = []
    for r in ui_recipes:
        rk = str(r.get('result', ''))
        rk = rk.split(':', 1)[1] if ':' in rk else rk
        if rk in block_keys:
            station = 'gun'
            nm = blocks[rk].get('name') or rk
            icon = blocks[rk].get('itemIcon') or blocks[rk].get('texture')
        elif rk.startswith('tacz_adapter_'):
            station = 'att'; nm = (items.get(rk) or {}).get('name', rk); icon = (items.get(rk) or {}).get('texture')
        elif rk.startswith('tacz_attachment_'):
            station = 'att'; nm = (items.get(rk) or {}).get('name', rk); icon = (items.get(rk) or {}).get('texture')
        elif rk.startswith('tacz_ammo_'):
            station = 'ammo'; nm = (items.get(rk) or {}).get('name', rk); icon = (items.get(rk) or {}).get('texture')
        else:
            station = 'gun'; nm = (items.get(rk) or {}).get('name', rk); icon = (items.get(rk) or {}).get('texture')
        recipe_ui.append({'station': station, 'result': rk, 'count': int(r.get('count', 1) or 1), 'name': nm,
                          'icon': icon or '', 'group': r.get('group') or '',
                          'ingredients': r.get('ingredients') or []})

    parts = []
    parts.append('// TACZ 1.20.1 -> TinyMC 全量转换（默认枪包 70 枪 + 全部配件/弹药/物品/工作台）\n')
    parts.append('// 由 tools/convert_tacz.py 依据原版资源生成。\n')
    parts.append("(function () {\n  'use strict';\n  TinyMC.data('tacz', " + json.dumps(defn, ensure_ascii=False, separators=(',', ':')) + ');\n})();\n\n')
    # 现有四枪的 3D 数据外置到 assets/guns/<model>.json（运行时懒加载），避免 data.js 超 localStorage 5MB 配额
    z3d = read_self_obj(old_text, '__TACZ3D') or {}
    znames = read_self_obj(old_text, '__TACZ3D_NAMES') or {}
    zextra = read_self_obj(old_text, '__TACZ3D_EXTRA') or {}
    gdir = MOD_DIR / 'assets/guns'
    gdir.mkdir(parents=True, exist_ok=True)
    for model in ('ak47', 'deagle', 'ai_awp', 'g18c'):
        if model not in z3d:
            continue
        obj = dict(z3d[model]); obj['names'] = znames.get(model, []); obj['extra'] = zextra.get(model, {'polys': [], 'adapters': []})
        (gdir / (model + '.json')).write_text(json.dumps(obj, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    parts.append('// 原版高模（现有四枪）+ 新增枪械独立资源 assets/guns/<model>.json（运行时懒加载）\n')
    parts.append('self.__TACZ3D = {};\n')
    for name, obj in (
        ('__TACZ_ATT', att_table), ('__TACZ_ATT_GUNS', att_guns), ('__TACZ_SND_TL', snd_tl),
        ('__TACZ3D_NAMES', {}),
        ('__TACZ3D_EXTRA', {}),
        ('__TACZ_ATT3D_META', meta_table), ('__TACZ_SCOPE_AIM', scope_aim), ('__TACZ_SND_MAP', snd_map),
        ('__TACZ_AMMO_NAME', {a['item']: a['name'] for a in ammo_table.values()}),
        ('__TACZ_GUN_META', gun_meta_by_model),
        ('__TACZ_GUN_ITEMS', gun_items),
        ('__TACZ_AMMO_ITEMS', {aid: a['item'] for aid, a in ammo_table.items()}),
        ('__TACZ_AMMO_STACK', {aid: a['stack'] for aid, a in ammo_table.items()}),
        ('__TACZ_ADAPTERS', adapter_table),
        ('__TACZ_BLOCKS', {b['key']: b for b in block_table.values()}),
        ('__TACZ_RECIPE_UI', recipe_ui),
        ('__TACZ_AMMO_BOX', ammo_box_meta),
        ('__TACZ_AMMO_STORAGE', ammo_storage_meta),
    ):
        parts.append('self.' + name + ' = ' + json.dumps(obj, ensure_ascii=False, separators=(',', ':')) + ';\n')
    DATA_JS.write_text(''.join(parts), encoding='utf-8')


# ------------------------------------------------------------------ 主流程
def load_zh():
    p = DEFAULT_SRC / 'assets/tacz/lang/zh_cn.json'
    try:
        return load_jsonc(p)
    except Exception:
        return {}


def convert_guns(gids, zh, old_D, old_names, old_snd_map, old_snd_tl, only_res=False):
    metas, snds, tls = {}, {}, {}
    copy_flash_textures()
    for gid in gids:
        if gid in SKIP_NEW_GUN_SRC:
            continue
        try:
            model, meta, smap, tl = convert_one_gun(gid, zh, skip_existing_res=only_res)
        except ConvertError as e:
            print(f'  [fail] gun {gid}: {e}', file=sys.stderr)
            continue
        if model in old_D:
            print(f'  [skip] gun {gid}: model {model} 已存在')
            continue
        metas[model] = meta
        snds[model] = smap
        tls[model] = tl
    return metas, snds, tls


def convert_attachments(zh, old_att, old_meta):
    att_table = dict(old_att or {})
    meta_table = dict(old_meta or {})
    ids = []
    d = DEFAULT_SRC / 'data/tacz/index/attachments'
    if d.exists():
        for p in sorted(d.glob('*.json')):
            aid = safe_id(p.stem)
            if aid:
                ids.append(aid)
    for aid in ids:
        try:
            att, meta, baked = convert_one_attachment(aid, zh, old_att.get(aid), old_meta.get(aid), verbose=True)
        except ConvertError as e:
            print(f'  [fail] attachment {aid}: {e}', file=sys.stderr)
            continue
        att_table[aid] = att
        out_json = ASSETS / 'att3d' / (aid + '.json')
        if out_json.exists() and (meta or aid in (old_meta or {})):
            # 仅保留有效字段
            meta_table[aid] = meta
    return att_table, meta_table, ids


def main_run(args):
    old_text = DATA_JS.read_text(encoding='utf-8')
    old_D = read_self_obj(old_text, '__TACZ3D') or {}
    old_names = read_self_obj(old_text, '__TACZ3D_NAMES') or {}
    old_att = read_self_obj(old_text, '__TACZ_ATT') or {}
    old_att_guns = read_self_obj(old_text, '__TACZ_ATT_GUNS') or {}
    old_meta = read_self_obj(old_text, '__TACZ_ATT3D_META') or {}
    old_aim = read_self_obj(old_text, '__TACZ_SCOPE_AIM') or {}
    old_snd_map = read_self_obj(old_text, '__TACZ_SND_MAP') or {}
    old_snd_tl = read_self_obj(old_text, '__TACZ_SND_TL') or {}
    old_gun_meta = read_self_obj(old_text, '__TACZ_GUN_META') or {}
    zh = load_zh()
    only = [x.strip() for x in (args.only or '').split(',') if x.strip()]

    # 1. 枪
    all_gids = list_default_guns()
    target_gids = only if (only and args.kind in ('guns', 'gun', 'all')) and args.only else all_gids
    if args.kind in ('guns', 'gun', 'all'):
        new_metas, new_snds, new_tls = convert_guns(target_gids, zh, old_D, old_names, old_snd_map, old_snd_tl,
                                                    only_res=getattr(args, 'skip_res', False))
        old_gun_meta.update(new_metas)
        old_snd_map.update(new_snds)
        old_snd_tl.update(new_tls)

    # 2. 配件
    if args.kind in ('attachments', 'attachment', 'all'):
        att_table, meta_table, all_att_ids = convert_attachments(zh, old_att, old_meta)
    else:
        att_table, meta_table = dict(old_att), dict(old_meta)
        all_att_ids = list(att_table.keys())
    # 3. 弹药/适配器/工作台/配方
    ammo_table = convert_ammo_all(zh)
    adapter_table = convert_adapters(zh)
    for a in adapter_table.values():
        if a.get('mesh'):
            meta_table[a['mesh']] = {'adapter': None, 'show_mount': False, 'slot_adapter': a['id']}
    block_table = convert_blocks(zh)
    make_ammo_box_icons()

    # 4. 所有枪的数据（老枪从原版数据读 allowTypes/exclusive；新枪来自 meta）
    gun_meta_by_model = dict(old_gun_meta)
    for model in list(old_D.keys()) + ['ak47', 'deagle', 'ai_awp', 'g18c']:
        if model == 'g18c':
            gun_meta_by_model[model] = {'item': 'tacz_glock18', 'model': 'g18c', 'name': 'Glock 18', 'allowTypes': [], 'exclusive': [], 'zoomFov': 45.0}
            continue
        src_id = MODEL_TO_SRC.get(model, model)
        try:
            disp = load_jsonc(DEFAULT_SRC / 'assets/tacz/display/guns' / (src_id + '_display.json'))
            raw = load_jsonc(DEFAULT_SRC / 'data/tacz/data/guns' / (src_id + '_data.json'))
            st = normalize_gun_data(raw, src_id)
            prev = gun_meta_by_model.get(model, {})
            old_names_zh = {'ak47': 'AK-47', 'deagle': '沙漠之鹰', 'ai_awp': 'AWM', 'g18c': 'Glock 18'}
            gun_meta_by_model[model] = {**prev, **st, 'item': OLD_ITEM_BY_MODEL.get(model, 'tacz_' + model), 'model': model, 'src': src_id,
                                        'name': old_names_zh.get(model, prev.get('name', model)),
                                        'zoomFov': safe_num(disp.get('zoom_model_fov', 45), 45, 5, 120)}
        except Exception as e:
            print(f'  [warn] old gun meta {model}: {e}', file=sys.stderr)
    # 老四把枪的 meta 是从旧版 data 继承的，没有 type 字段；按原版 gun index 的 type 补上，
    # 否则工作台会把 AK-47 / AWM / 沙鹰 / Glock 18 全分到“杂项”而不是步枪/狙击/手枪。
    LEGACY_TYPE = {'ak47': 'rifle', 'deagle': 'pistol', 'ai_awp': 'sniper', 'g18c': 'pistol'}
    for model, typ in LEGACY_TYPE.items():
        if model in gun_meta_by_model and not gun_meta_by_model[model].get('type'):
            gun_meta_by_model[model]['type'] = typ
    for model, meta in gun_meta_by_model.items():
        sid = meta.get('src') or MODEL_TO_SRC.get(model, model)
        try:
            al = resolve_allow_attachments(sid)
        except Exception:
            al = []
        meta['slotAdapters'] = [a for a in sorted(adapter_table.keys()) if a in al]
    att_guns = build_att_guns(old_att_guns, att_table, gun_meta_by_model)
    scope_aim = build_scope_aim(old_aim, att_guns, att_table, meta_table, gun_meta_by_model, old_D, old_names, adapter_table)

    # 5. 物品映射
    gun_items = {'tacz_ak47': 'ak47', 'tacz_deagle': 'deagle', 'tacz_awm': 'ai_awp', 'tacz_glock18': 'g18c'}
    gun_src_to_item = {'ak47': 'tacz_ak47', 'deagle': 'tacz_deagle', 'ai_awp': 'tacz_awm', 'g18c': 'tacz_glock18'}
    for model, meta in gun_meta_by_model.items():
        if model in ('ak47', 'deagle', 'ai_awp', 'g18c'):
            continue
        src_id = meta.get('src', model)
        item = meta.get('item') or ('tacz_' + model)
        gun_items[item] = model
        gun_src_to_item[src_id] = item
    recipes, ui_recipes = convert_recipes(ammo_table, gun_src_to_item, att_table, list(adapter_table.keys()))
    write_data_js(old_text, gun_meta_by_model, att_table, att_guns, meta_table, scope_aim, old_snd_map, old_snd_tl,
                  ammo_table, adapter_table, block_table, recipes, ui_recipes, gun_items, None)
    # TinyMC 模组物品贴图槽固定 16x16（源 64/128 图标只取左上 16x16 会变成空白/灰块），统一缩成 16x16
    tdir = MOD_DIR / 'textures'
    for tp2 in sorted(tdir.glob('*.png')):
        try:
            im2 = Image.open(tp2).convert('RGBA')
            if im2.size != (16, 16):
                im2.resize((16, 16), Image.LANCZOS).save(tp2, 'PNG', optimize=True)
        except Exception as e:
            print(f'  [warn] texture resize {tp2.name}: {e}', file=sys.stderr)
    print(f'DONE guns_meta={len(gun_meta_by_model)} att={len(att_table)} att_meta={len(meta_table)} att_guns={len(att_guns)} scope_aim={len(scope_aim)} ammo={len(ammo_table)} adapters={len(adapter_table)} blocks={len(block_table)} recipes={len(recipes)}')


def build_parser():
    ap = argparse.ArgumentParser(description='TACZ 1.20.1 -> TinyMC 统一转换器')
    sub = ap.add_subparsers(dest='kind', required=True)
    for k in ('guns', 'gun', 'attachments', 'attachment', 'all', 'items'):
        p = sub.add_parser(k)
        p.add_argument('--only', default='', help='只转换指定 id（逗号分隔）')
        p.add_argument('--skip-res', action='store_true', help='已有资产 JSON 时跳过重复烘焙')
    chk = sub.add_parser('check')
    chk.add_argument('--gun', default='test')
    chk.add_argument('--rpm', default='0')
    chk.add_argument('--ammo', default='-5')
    return ap


if __name__ == '__main__':
    ap = build_parser()
    a = ap.parse_args()
    if a.kind == 'check':
        sample = {'ammo_amount': a.ammo, 'rpm': a.rpm, 'bullet': {'damage': 'NaN', 'bullet_amount': -3},
                  'fire_mode': ['weird'], 'recoil': {'pitch': [{'value': 'x'}]}, 'reload': {'feed': {'tactical': -1}}}
        st = normalize_gun_data(sample, a.gun)
        print(json.dumps(st, ensure_ascii=False, indent=1))
    else:
        main_run(a)
