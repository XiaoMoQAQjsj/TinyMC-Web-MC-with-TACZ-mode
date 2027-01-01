#!/usr/bin/env python3
"""生成 Languages/ 下的语言文件（英文桥表 + 中文包 + 两个模板）。

- 物品/方块名：用数据里的 key 直接查原版 Java 的 en_us / zh_cn，保证和原版一字不差
- 界面文字：原版 zh_cn 里有的，直接取原版英文；TinyMC 自己加的，用下面的 CURATED 表
- 输出：
    Languages/en_us.lang        中文原文=原版英文（桥表，也是英文包）
    Languages/zh_cn.lang        中文包（原文即中文，留空即可）
    Languages/template.lang     英文原文=（给译者填，等于号后空着）
    Languages/template.properties  同上的 .properties 版本（Java 习惯：! 注释、\\uXXXX 转义）
    Languages/languages.json    语言清单（服务端没开 /api/languages 时也能用）
"""
import json, os, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'Languages'
VAN = Path(__file__).resolve().parent / 'vanilla'
en_us = json.loads((VAN / 'en_us.json').read_text(encoding='utf-8'))
zh_cn = json.loads((VAN / 'zh_cn.json').read_text(encoding='utf-8'))

# ---------------- TinyMC 自己加的界面文字（原版没有对应项） ----------------
from ui_extra import EXTRA  # noqa: E402
from zh_manual import MANUAL, TEMPLATES  # noqa: E402
CURATED = {
    # 标题 / 主菜单
    '单人游戏': 'Singleplayer', '多人游戏': 'Multiplayer', '皮肤和装饰': 'Skins & Cosmetics',
    '反馈问题': 'Send Feedback', '退出游戏': 'Quit Game', '全屏': 'Fullscreen', '选项…': 'Options...',
    '语言…': 'Language...', '游戏说明': 'Help', '联机…': 'Multiplayer...',
    '局域网房间列表：进游戏后开房间，别人就能在列表里看到': 'LAN rooms: open a room in-game and others will see it in the list',
    '换皮肤（也可以用正版玩家的皮肤）、穿上原创披风、帽子和宠物': 'Change your skin (or use a premium player\'s), wear original capes, hats and pets',
    '遇到 bug、卡顿，或者有建议，发给我们': 'Found a bug, lag, or have a suggestion? Tell us',
    '账号：游戏名、识别码、退出登录': 'Account: username, ID, sign out',
    '登录': 'Sign In', '解锁披风和联机': 'Unlock capes and multiplayer',
    '这里不能直接关闭网页，请用返回键或关闭标签页退出': 'You cannot close the page here; use the back button or close the tab',
    'TinyMC · 网页里的 Minecraft': 'TinyMC - Minecraft in your browser',
    '导入原版存档': 'Import Vanilla World', '进入世界': 'Play World', '导入失败': 'Import failed',
    '正在读取区块…': 'Reading chunks...', '正在生成地形…': 'Generating terrain...',
    '极限模式': 'Hardcore', '找不到匹配的世界': 'No matching world', '创建世界失败: ': 'Could not create world: ',
    '读取存档失败: ': 'Could not read world: ', '网页版无法访问存档文件夹': 'This browser cannot access the saves folder',
    # 世界创建
    '游戏模式：': 'Game Mode: ', '难度：': 'Difficulty: ', '允许命令：': 'Allow Cheats: ', '世界类型：': 'World Type: ',
    '生成结构：': 'Generate Structures: ', '奖励箱：': 'Bonus Chest: ', '本复刻版暂不支持': 'Not supported in this port',
    '和平': 'Peaceful', '简单': 'Easy', '普通': 'Normal', '困难': 'Hard', '创造': 'Creative', '生存': 'Survival',
    '旁观': 'Spectator', '默认': 'Default', '超平坦': 'Superflat', '放大化': 'Amplified', '巨型生物群系': 'Large Biomes',
    # 选项
    '选项': 'Options', '皮肤自定义…': 'Skin Customization...', '声音…': 'Music & Sounds...', '视频设置…': 'Video Settings...',
    '控制…': 'Controls...', '聊天设置…': 'Chat Settings...', '资源包…': 'Resource Packs...',
    '辅助功能设置…': 'Accessibility Settings...', '遥测数据…': 'Telemetry Data...',
    '制作人员名单与致谢…': 'Credits & Attribution...', '模组设置…': 'Mod Settings...',
    '视场角：': 'FOV: ', '超广角': 'Quake Pro', '视场角效果：': 'FOV Effects: ',
    '主音量：': 'Master Volume: ', '显示字幕：': 'Show Subtitles: ',
    '在屏幕右下角用文字列出听到的声音和方向': 'Lists sounds and their direction as text in the bottom right',
    '最大帧率：': 'Max Framerate: ', '自动（60 fps）': 'Auto (60 fps)',
    '画质预设：': 'Graphics Preset: ', '图形品质：': 'Graphics: ', '光影：': 'Shaders: ',
    '渲染分辨率：': 'Render Resolution: ', '渲染距离：': 'Render Distance: ', '个区块': ' chunks',
    '垂直同步：': 'VSync: ', '动态分辨率：': 'Dynamic Resolution: ', '云：': 'Clouds: ', '亮度：': 'Brightness: ',
    '界面尺寸：': 'GUI Scale: ', '全屏：': 'Fullscreen: ', '视角摇晃：': 'View Bobbing: ',
    '（不支持）': ' (unsupported)', '开': 'ON', '关': 'OFF', '低': 'Low', '中': 'Medium', '高': 'High', '极高': 'Ultra',
    '流畅': 'Fast', '复制性能报告': 'Copy Performance Report',
    # 暂停 / 游戏内
    '游戏菜单': 'Game Menu', '回到游戏': 'Back to Game', '保存并退出': 'Save and Quit to Title',
    '进度': 'Advancements', '统计': 'Statistics', '死亡': 'You Died', '重生': 'Respawn', '标题屏幕': 'Title Screen',
    '聊天': 'Chat', '发送': 'Send',
    # 语言界面
    '语言': 'Language', '当前语言': 'Current language', '上一页': 'Previous Page', '下一页': 'Next Page',
    '完成': 'Done', '导入语言包…': 'Import Language Pack...', '导入': 'Import', '删除': 'Delete',
    # TACZ / 近战
    '检视（TACZ）': 'Inspect (TACZ)', '改枪': 'Gunsmith', '开镜': 'Aim', '换弹': 'Reload',
    '近战武器（CS2）': 'Melee (CS2)', '近战武器（三角洲）': 'Melee (Delta Force)',
    '枪械': 'Guns', '配件': 'Attachments', '弹药': 'Ammo', '刀': 'Knives',
    # 内置模组
    '沉浸盔甲': 'Immersive Armor', '幸运方块': 'Lucky Block', '降魂': 'Tinkers\' Construct',
    '农夫乐事': 'Farmer\'s Delight', '连锁挖矿': 'Vein Miner', '夜视': 'Night Vision',
    # 常见 HUD / 提示
    '设置': 'Settings', '返回': 'Back', '取消': 'Cancel', '确定': 'OK', '是': 'Yes', '否': 'No',
    '开启': 'ON', '关闭': 'OFF', '默认值': 'Default', '搜索': 'Search', '全部': 'All',
}

# TACZ 枪名里的中文武器类型 -> 原版英文叫法
GUN_WORDS = [
    ('榴弹发射器', 'Grenade Launcher'), ('火箭筒', 'Rocket Launcher'), ('精确射手步枪', 'Marksman Rifle'),
    ('战斗步枪', 'Battle Rifle'), ('突击步枪', 'Assault Rifle'), ('狙击步枪', 'Sniper Rifle'),
    ('冲锋枪', 'SMG'), ('轻机枪', 'LMG'), ('机枪', 'Machine Gun'), ('霰弹枪', 'Shotgun'),
    ('卡宾枪', 'Carbine'), ('发射器', 'Launcher'), ('步枪', 'Rifle'), ('手枪', 'Pistol'),
    ('沙漠之鹰', 'Desert Eagle'), ('加特林', 'Minigun'),
]
# 三角洲近战刀：官方英文名（id -> 英文）
DF_KNIFE = {
    '暗星': 'Annihil', '免费暗星': 'Free Dark Star', '怜悯': 'Mercy', '掠影': 'Shadowkiller',
    '战术匕首': 'Tactical Dagger', '盗海': 'Thieve Sea', '眼镜蛇先锋': 'Cobra Vanguard',
    '寻宝匕首': 'Treasure Knife', '龙牙': 'Quenching', '处刑者': 'Executor', '北极星': 'Polaris',
}


def strip_code(s):
    return re.sub(r'§.', '', s).replace('\\n', ' ').strip()


def build_bridge():
    """中文原文 -> 原版英文（同一中文取第一条，避免覆盖）"""
    out = {}
    for k, zh in zh_cn.items():
        if not isinstance(zh, str):
            continue
        zh = strip_code(zh)
        en = strip_code(en_us.get(k, ''))
        if zh and en and zh not in out:
            out[zh] = en
    return out


def parse_data(path, field='cn'):
    text = Path(path).read_text(encoding='utf-8')
    out = {}
    # 每个条目是 { ... "key": "x" ... "cn": "y" ... }
    for m in re.finditer(r'\{[^{}]*"key"\s*:\s*"([^"]+)"[^{}]*\}', text):
        blk = m.group(0)
        key = m.group(1)
        cn = re.search(r'"%s"\s*:\s*"([^"]*)"' % field, blk)
        if cn:
            out[key] = cn.group(1).encode().decode('unicode_escape') if '\\u' in cn.group(1) else cn.group(1)
    return out


def vanilla_name(key, lang):
    for ns in ('item.minecraft.', 'block.minecraft.', 'entity.minecraft.', 'effect.minecraft.', 'enchantment.minecraft.'):
        v = lang.get(ns + key)
        if isinstance(v, str):
            return strip_code(v)
    return None


def main():
    OUT.mkdir(exist_ok=True)
    bridge = build_bridge()
    items = parse_data(ROOT / 'src/js/itemdata.js')
    blocks = parse_data(ROOT / 'src/js/blockdata.js')

    entries = {}          # 中文 -> 英文
    missing = []

    def add(cn, en, why=''):
        cn = (cn or '').strip()
        if not cn or not en:
            return
        if not re.search(r'[\u4e00-\u9fff]', cn):
            return
        if cn in entries:
            return
        entries[cn] = en

    # 1) 物品 / 方块：按 key 取原版名（最准）
    for src in (items, blocks):
        for key, cn in src.items():
            en = vanilla_name(key, en_us)
            if en:
                add(cn, en, key)
            else:
                missing.append((key, cn))
                add(cn, ' '.join(w.capitalize() for w in key.split('_')))
    # 2) 原版 zh->en 桥表（界面文字、生物、附魔等）
    for zh, en in bridge.items():
        add(zh, en)
    # 3) TinyMC 自有文字
    for zh, en in CURATED.items():
        add(zh, en)
    # 4) TACZ 枪名：去掉中文类型词，换成官方英文叫法
    try:
        tz = json.loads((ROOT / 'mods/tacz/mod.json').read_text(encoding='utf-8'))
    except Exception:
        tz = {}
    gun_names = set()
    for f in (ROOT / 'mods/tacz/data.js',):
        if f.is_file():
            s = f.read_text(encoding='utf-8')
            for m in re.finditer(r'"name"\s*:\s*"([^"]+)"', s):
                gun_names.add(m.group(1))
    for name in gun_names:
        if not re.search(r'[\u4e00-\u9fff]', name):
            continue
        en = name
        for zh_w, en_w in GUN_WORDS:
            en = en.replace(zh_w, ' ' + en_w)
        en = re.sub(r'\s+', ' ', en).strip(' -')
        add(name, en)
    # 5) 三角洲刀名
    for zh, en in DF_KNIFE.items():
        add(zh, en)

    entries.update(EXTRA)
    # 5.5) 1.21.8 原版语言（补 1.20.1 之后新增的方块/物品/字幕）
    for lname in ('vanilla21_zh_cn.json', 'vanilla21_en_us.json'):
        p21 = Path(__file__).resolve().parent / lname
        if not p21.is_file():
            continue
    try:
        z21 = json.loads((Path(__file__).resolve().parent / 'vanilla21_zh_cn.json').read_text(encoding='utf-8'))
        e21 = json.loads((Path(__file__).resolve().parent / 'vanilla21_en_us.json').read_text(encoding='utf-8'))
        for k, v in z21.items():
            if isinstance(v, str) and isinstance(e21.get(k), str) and v and v not in entries:
                entries[strip_code(v)] = strip_code(e21[k])
    except Exception:
        pass
    # 6) 内置模组的官方中文 -> 官方英文（匠魂、农夫乐事、匠魂手册）
    modlang = Path(__file__).resolve().parent / 'modlang'
    for zh_name, en_name in (('tc_zh.json', 'tc_en.json'), ('fd_zh.json', 'fd_en.json')):
        zp, ep = modlang / zh_name, modlang / en_name
        if not (zp.is_file() and ep.is_file()):
            continue
        try:
            z = json.loads(zp.read_text(encoding='utf-8'))
            e = json.loads(ep.read_text(encoding='utf-8'))
        except Exception:
            continue
        for k, v in z.items():
            if isinstance(v, str) and isinstance(e.get(k), str) and v and v not in entries:
                entries[strip_code(v)] = strip_code(e[k])
    taczp = modlang / 'tacz_zh_en.json'
    if taczp.is_file():
        try:
            for k, v in json.loads(taczp.read_text(encoding='utf-8')).items():
                if k and v and k not in entries:
                    entries[k] = v
        except Exception:
            pass
    book = modlang / 'tcbook_zh_en.json'
    if book.is_file():
        try:
            for k, v in json.loads(book.read_text(encoding='utf-8')).items():
                if k and v and k not in entries:
                    entries[k] = v
        except Exception:
            pass
    # 6.1) 逐件物品按官方 ID 取原版英文名（枪械/配件/弹药/刀），覆盖机器翻译的半截结果
    for fix_name in ('tacz_names_zh_en.json', 'tcon_book_fix.json'):
        fixp = modlang / fix_name
        if fixp.is_file():
            try:
                for k, v in json.loads(fixp.read_text(encoding='utf-8')).items():
                    if k and v:
                        entries[k] = v
            except Exception:
                pass
    # 6.5) 其余界面文案的机器翻译底稿（人工表随后覆盖）
    mtp = Path(__file__).resolve().parent / 'zh_mt.json'
    if mtp.is_file():
        try:
            mt = json.loads(mtp.read_text(encoding='utf-8'))
            for k, v in mt.items():
                if k and isinstance(v, str) and k not in entries:
                    entries[k] = v
        except Exception:
            pass
    # 7) TinyMC 自有文案的人工翻译（覆盖前面的自动结果）
    entries.update(MANUAL)
    # 8) 整句模板（键里带 {0}）
    entries.update(TEMPLATES)
    lines = ['# TinyMC 英文语言包 / English language pack',
             '# 格式：中文原文=原版英文（和 Minecraft Java 版 en_us 一致）',
             '# 想改哪句就改等号右边；删掉某行会回退成中文。',
             '# name: English (US)', '']
    def esc_key(k):
        return k.replace('\\', '\\\\').replace('=', '\\=').replace('\n', ' ')
    for zh in sorted(entries, key=lambda x: (len(x), x)):
        v = entries[zh].replace('\n', ' ')
        lines.append('%s=%s' % (esc_key(zh), v))
    (OUT / 'en_us.lang').write_text('\n'.join(lines) + '\n', encoding='utf-8')

    (OUT / 'zh_cn.lang').write_text(
        '# TinyMC 中文语言包 / Chinese language pack\n'
        '# 中文是游戏原文，这个包不需要写内容；\n'
        '# 如果要改某句中文，按「英文原文=新的中文」写在这里。\n'
        '# name: 简体中文\n', encoding='utf-8')

    # 模板（.lang）：英文原文=  空着等译者填
    tpl = ['# TinyMC 语言包模板 / Language template (.lang)',
           '# 用法：把本文件复制成 <语言代码>.lang 放进 Languages/，例如 ja_jp.lang',
           '# 每行「英文原文=译文」；等号左边不要改，右边填你的语言；# 开头是注释。',
           '# English strings on the left stay unchanged; put your translation on the right.',
           '# name: 你的语言 / Your language', '']
    def tpl_keys():
        seen = set()
        for zh in sorted(entries, key=lambda x: (len(x), x)):
            en = entries[zh].replace('\n', ' ').strip()
            if not en or en in seen or en[0] in '#!':
                continue
            if all(not ch.isalnum() and not ('\u4e00' <= ch <= '\u9fff') for ch in en):
                continue
            seen.add(en)
            yield zh.replace('\n', ' '), en
    for zh, en in tpl_keys():
        tpl.append('# %s' % zh)
        tpl.append('%s=' % esc_key(en))
    (OUT / 'template.lang').write_text('\n'.join(tpl) + '\n', encoding='utf-8')

    # 模板（.properties）：Java 习惯，! 注释，分节，说明更详细
    p = ['# TinyMC Language Template (.properties)',
         '# Java-style properties: lines start with # or ! for comments, key=value,',
         '# non-ASCII may be written as \\uXXXX escapes (both are accepted).',
         '# Copy this file to Languages/<locale>.properties, e.g. de_de.properties.',
         '# Keep the English key unchanged, write your translation after "=".',
         '# name: Your language', '']
    for zh, en in tpl_keys():
        p.append('! %s' % zh)
        p.append('%s=' % esc_key(en))
    (OUT / 'template.properties').write_text('\n'.join(p) + '\n', encoding='utf-8')

    langs = [
        {'code': 'en_us', 'name': 'English (US)', 'file': 'Languages/en_us.lang'},
        {'code': 'zh_cn', 'name': '简体中文', 'file': 'Languages/zh_cn.lang'},
    ]
    (OUT / 'languages.json').write_text(json.dumps({'languages': langs}, ensure_ascii=False, indent=1), encoding='utf-8')

    print('物品', len(items), '方块', len(blocks), '词条', len(entries), '缺原版名', len(missing))
    for k, c in missing[:10]:
        print('  缺:', k, c)


if __name__ == '__main__':
    main()