#!/usr/bin/env python3
"""从转换后的 data.js / assets/guns 生成逐枪配件挂载映射表 mods/tacz/mountmap.json。
映射逻辑与原版 BedrockGunModel.attachmentAdapterNodeRender / AttachmentRender 对应：
  - attachment_adapter 的子骨骼按已装/内置附件的 display.adapter 动态显示
  - <type>_default 在对应槽位已装配件时隐藏
  - 槽位适配器 mount_offset 在槽位骨骼空间叠加，适配器网格先于偏移绘制
"""
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
WORK = HERE.parent
sys.path.insert(0, str(HERE))
import convert_tacz as c  # noqa: E402

OUT = c.MOD_DIR / 'mountmap.json'
SLOTS = ['scope_pos', 'muzzle_pos', 'stock_pos', 'grip_pos', 'laser_pos', 'extended_mag_pos']
DEFAULTS = ['scope_default', 'muzzle_default', 'stock_default', 'grip_default', 'laser_default', 'extended_mag_default']


def main():
    text = c.DATA_JS.read_text(encoding='utf-8')
    gm = c.read_self_obj(text, '__TACZ_GUN_META') or {}
    att = c.read_self_obj(text, '__TACZ_ATT') or {}
    meta = c.read_self_obj(text, '__TACZ_ATT3D_META') or {}
    adpts = c.read_self_obj(text, '__TACZ_ADAPTERS') or {}
    out = {'version': 39, 'generatedBy': 'tools/gen_mount_map.py', 'slots': {}, 'guns': {}, 'attachments': {}, 'adapters': {}, 'warnings': []}
    # 附件→请求绘制的 adapter 节点
    by_adapter = {}
    for aid, a in sorted(att.items()):
        ad = a.get('adapter') or (meta.get(aid) or {}).get('adapter') or ''
        out['attachments'][aid] = {
            'type': a.get('type', ''), 'name': a.get('name', ''), 'adapter': ad,
            'builtinAttachment': bool(a.get('builtin_attachment')), 'hidden': bool(a.get('hidden'))
        }
        if ad:
            by_adapter.setdefault(ad, []).append(aid)
    out['slots'] = {'slotBones': SLOTS, 'defaultNodePattern': '<type>_default', 'dynamicAdapterParent': 'attachment_adapter'}
    for aid, a in sorted(adpts.items()):
        out['adapters'][aid] = {
            'slot': a.get('slot', ''), 'allowed': list(a.get('allowed') or []), 'mount': list(a.get('mount') or [0, 0, 0]),
            'mesh': a.get('mesh', ''), 'texture': a.get('texture', '')
        }
    # 逐枪
    for model, m in sorted(gm.items()):
        ap = c.ASSETS / 'guns' / (model + '.json')
        asset = c.load_jsonc(ap) if ap.exists() else {}
        names = asset.get('names') or []
        extra = asset.get('extra') or {}
        adnodes = list(extra.get('adapters') or [])
        defaults = {k: v for k, v in (m.get('builtin') or {}).items() if v}
        default_nodes = []
        for typ, aid in sorted(defaults.items()):
            ad = (att.get(aid) or {}).get('adapter') or (meta.get(aid) or {}).get('adapter') or ''
            if ad and ad not in default_nodes:
                default_nodes.append(ad)
            # 默认件应存在于枪的候选内置列表中（若元数据有）
            bc = (m.get('builtinCandidates') or {}).get(typ)
            if isinstance(bc, list) and aid not in bc:
                out['warnings'].append(f'{model}: default {typ}={aid} not in builtinCandidates')
            if ad and ad not in adnodes and ad not in names:
                out['warnings'].append(f'{model}: default {typ}={aid} adapter node {ad} not present in gun mesh')
            if aid not in att:
                out['warnings'].append(f'{model}: default {typ}={aid} has no attachment entry')
        # 源 geo 的 attachment_adapter 子骨骼（验证转换器导出完整）
        src = m.get('src') or model
        src_nodes = []
        try:
            idx = c.load_jsonc(c.DEFAULT_SRC / 'data/tacz/index/guns' / (src + '.json'))
            dr = str(idx.get('display', f'tacz:{src}_display')).replace('tacz:', '')
            disp = c.load_jsonc(c.DEFAULT_SRC / 'assets/tacz/display/guns' / (dr + '.json'))
            mref = str(disp.get('model', f'tacz:gun/{src}_geo')).replace('tacz:', '')
            if mref.startswith('tacz/'):
                mref = mref[5:]
            gp = c.DEFAULT_SRC / 'assets/tacz/geo_models' / (mref + '.json')
            if gp.exists():
                geo = c.load_jsonc(gp)
                bones = geo.get('minecraft:geometry', [{}])[0].get('bones', [])
                src_nodes = [b.get('name') for b in bones if b.get('parent') == 'attachment_adapter']
        except Exception as e:
            out['warnings'].append(f'{model}: source geo check failed: {e}')
        if sorted(src_nodes) != sorted(adnodes):
            out['warnings'].append(f'{model}: adapter export mismatch src={src_nodes} asset={adnodes}')
        out['guns'][model] = {
            'item': m.get('item', 'tacz_' + model), 'name': m.get('name', model), 'src': src,
            'slotBones': [s for s in SLOTS if s in names],
            'defaultNodes': [d for d in DEFAULTS if d in names],
            'adapterNodes': adnodes,
            'adapterNodeUsers': {n: list(by_adapter.get(n, [])) for n in adnodes},
            'defaults': defaults,
            'defaultAdapterNodes': default_nodes,
            'slotAdapters': list(m.get('slotAdapters') or []),
            'builtinCandidates': m.get('builtinCandidates') or {}
        }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f'WROTE {OUT} guns={len(out["guns"])} attachments={len(out["attachments"])} adapters={len(out["adapters"])} warnings={len(out["warnings"])}')
    for w in out['warnings'][:20]:
        print('  [warn]', w)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
