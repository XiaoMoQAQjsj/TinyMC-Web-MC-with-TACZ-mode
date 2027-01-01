# -*- coding: utf-8 -*-
"""TaCZ 官方 jar / 拓展包 -> TinyMC 资源包与增量数据。"""
import base64, hashlib, io, json, os, re, shutil, subprocess, sys, tempfile, time, zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

RECOMMENDED_VERSION = '1.2.0-hotfix2'
OLD_FOUR = {'ak47': 'ak47', 'deagle': 'deagle', 'ai_awp': 'awm', 'g18c': 'glock18'}
OLD_KEYS = {'ak47': 'ak47', 'deagle': 'deagle', 'ai_awp': 'awm', 'g18c': 'glock18'}


class PackError(Exception):
    pass


def log(*a):
    try:
        print(*a, flush=True)
    except Exception:
        pass


def ensure_deps(auto_install=True):
    """确保 numpy / Pillow 可用（首次导入自动安装到当前 Python）。"""
    need = []
    try:
        import numpy  # noqa
    except Exception:
        need.append('numpy')
    try:
        from PIL import Image  # noqa
    except Exception:
        need.append('Pillow')
    if not need:
        return True, 'ok'
    if not auto_install:
        return False, '缺少依赖：' + '、'.join(need)
    py = sys.executable or 'python3'
    logs = []
    for extra in ([], ['--user'], ['--break-system-packages']):
        try:
            cmd = [py, '-m', 'pip', 'install', '--quiet', '--disable-pip-version-check'] + extra + need
            r = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=600)
            logs.append(' '.join(extra) + ' rc=' + str(r.returncode))
            if r.returncode == 0:
                break
        except Exception as e:
            logs.append(str(e))
    # 重新检查
    need2 = []
    try:
        import numpy  # noqa
    except Exception:
        need2.append('numpy')
    try:
        from PIL import Image  # noqa
    except Exception:
        need2.append('Pillow')
    if not need2:
        return True, '已自动安装：' + '、'.join(need)
    return False, '自动安装依赖失败（' + '、'.join(need) + '）。请手动运行：' + py + ' -m pip install numpy Pillow'


def safe_extract_zip(jar_path, dst):
    jar_path = Path(jar_path)
    if not jar_path.is_file():
        raise PackError('文件不存在')
    if jar_path.stat().st_size < 1024:
        raise PackError('文件太小，不是有效的 jar/zip')
    if not zipfile.is_zipfile(jar_path):
        raise PackError('不是有效的 jar/zip 压缩包（已损坏或格式错误）')
    try:
        z = zipfile.ZipFile(jar_path)
    except Exception as e:
        raise PackError('无法打开压缩包：' + str(e))
    with z:
        names = z.namelist()
        if not names or len(names) > 200000:
            raise PackError('压缩包内容异常')
        bad = [n for n in names if n.startswith('/') or '..' in n.replace('\\', '/').split('/') or re.match(r'^[A-Za-z]:', n)]
        if bad:
            raise PackError('压缩包包含非法路径')
        try:
            badcrc = z.testzip()
        except Exception as e:
            raise PackError('压缩包已损坏：' + str(e))
        if badcrc:
            raise PackError('压缩包内文件损坏：' + badcrc)
        dst = Path(dst)
        dst.mkdir(parents=True, exist_ok=True)
        for n in names:
            if n.endswith('/'):
                continue
            target = dst / n
            # 确认父目录仍在 dst 内
            if not str(target.resolve()).startswith(str(dst.resolve()) + os.sep):
                raise PackError('压缩包路径越界')
            target.parent.mkdir(parents=True, exist_ok=True)
            with z.open(n) as srcf, open(target, 'wb') as out:
                shutil.copyfileobj(srcf, out)
    return dst


def _strip_jsonc(t):
    """去掉 JSONC 的 // 与 /* */ 注释（跳过字符串内部，避免把 https:// 误删）。"""
    out = []; i = 0; n = len(t); ins = False; esc = False
    while i < n:
        c = t[i]
        if ins:
            out.append(c)
            if esc: esc = False
            elif c == '\\': esc = True
            elif c == '"': ins = False
            i += 1
            continue
        if c == '"':
            ins = True; out.append(c); i += 1; continue
        if c == '/' and i + 1 < n and t[i + 1] == '/':
            i += 2
            while i < n and t[i] not in '\r\n': i += 1
            continue
        if c == '/' and i + 1 < n and t[i + 1] == '*':
            i += 2
            while i + 1 < n and not (t[i] == '*' and t[i + 1] == '/'): i += 1
            i += 2
            continue
        out.append(c); i += 1
    return ''.join(out)


def _read_jsonc(path):
    try:
        t = Path(path).read_text(encoding='utf-8-sig')
    except Exception:
        return None
    t = _strip_jsonc(t)
    t = re.sub(r',\s*([}\]])', r'\1', t)
    try:
        return json.loads(t)
    except Exception:
        return None


def _read_json(path):
    try:
        return json.loads(Path(path).read_text(encoding='utf-8-sig'))
    except Exception:
        return _read_jsonc(path)


def find_pack_roots(root):
    """在解压目录中找出 gunpack 根目录。"""
    root = Path(root)
    meta_files = list(root.rglob('gunpack.meta.json'))
    if meta_files:
        return [p.parent for p in meta_files]
    # 兼容无 meta 的简单枪包
    cands = []
    for d in root.rglob('index'):
        if d.name == 'index' and d.parent.name == 'tacz' and (root / 'assets' / 'tacz').is_dir():
            cands.append(root)
            break
    if cands:
        return cands
    # 常见：assets/<ns>/custom/<pack>
    for mp in root.rglob('custom'):
        for d in mp.iterdir():
            if d.is_dir() and ((d / 'data').is_dir() or (d / 'assets').is_dir()):
                cands.append(d)
    return cands


def find_official_pack_root(jar_dir):
    jar_dir = Path(jar_dir)
    for rel in ('assets/tacz/custom/tacz_default_gun',):
        p = jar_dir / rel
        if (p / 'data/tacz/index/guns').is_dir() or (p / 'assets/tacz').is_dir():
            return p
    roots = find_pack_roots(jar_dir)
    for r in roots:
        if str(r).endswith('tacz_default_gun') or (r / 'data/tacz/index/guns').is_dir():
            return r
    return roots[0] if roots else None


def _merge_copy(src, dst, ns, overwrite=False):
    """复制目录：把命名空间 ns 的 JSON 引用统一改成 tacz，目录本身映射到 tacz。"""
    src = Path(src); dst = Path(dst)
    for p in src.rglob('*'):
        if not p.is_file():
            continue
        rel = p.relative_to(src)
        out = dst / rel
        out.parent.mkdir(parents=True, exist_ok=True)
        if out.exists() and not overwrite:
            continue
        ext = p.suffix.lower()
        if ext in ('.json', '.jsonc'):
            try:
                raw = p.read_bytes()
                txt = raw.decode('utf-8-sig')
                if ns and ns != 'tacz':
                    txt = txt.replace('"' + ns + ':', '"tacz:').replace('"' + ns + '/', '"tacz/')
                out.write_text(txt, encoding='utf-8')
                continue
            except Exception:
                pass
        shutil.copyfile(p, out)


def _copy_fallback(src_root, dst_root, patterns=None):
    src_root = Path(src_root); dst_root = Path(dst_root)
    if not src_root.is_dir():
        return
    for p in src_root.rglob('*'):
        if not p.is_file():
            continue
        rel = p.relative_to(src_root)
        if patterns and not any(rel.as_posix().startswith(x) for x in patterns):
            continue
        out = dst_root / rel
        if out.exists():
            continue
        out.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(p, out)


def stage_packs(pack_roots, jar_dir, stage_dir, official=False):
    """把一个或多个 gunpack 规范成 data/tacz + assets/tacz 单命名空间。"""
    stage = Path(stage_dir)
    if stage.exists():
        shutil.rmtree(stage, ignore_errors=True)
    stage.mkdir(parents=True)
    for root in pack_roots:
        root = Path(root)
        for nsdir in ('data', 'assets'):
            nd = root / nsdir
            if not nd.is_dir():
                continue
            for sub in nd.iterdir():
                if not sub.is_dir():
                    continue
                ns = sub.name
                _merge_copy(sub, stage / nsdir / 'tacz', ns)
    # 基础共享资源（flash 贴图 / 工作台方块模型 / 默认音效引用等）
    jar_dir = Path(jar_dir)
    base_assets = jar_dir / 'assets/tacz'
    if base_assets.is_dir() and (not pack_roots or Path(pack_roots[0]).resolve() != base_assets.resolve()):
        _copy_fallback(base_assets, stage / 'assets/tacz',
                       patterns=['textures/flash/', 'textures/block/', 'textures/gui/', 'textures/hud/', 'display/blocks/', 'geo_models/block/',
                                 'tacz_sounds/', 'lang/', 'textures/attachment/slot/'])
    base_data = jar_dir / 'data/tacz'
    if base_data.is_dir():
        _copy_fallback(base_data, stage / 'data/tacz', patterns=['tacz_tags/'])
    return stage


def set_cv_context(stage, bundle_dir, jar_dir=None):
    _ok, _msg = ensure_deps(False)
    if not _ok:
        raise PackError(_msg + '。请运行 import_tacz_resources.py 选择镜像安装依赖后重试')
    import convert_tacz as cv
    stage = Path(stage); bundle = Path(bundle_dir)
    cv.DEFAULT_SRC = stage
    cv.MOD_DIR = bundle
    cv.ASSETS = bundle / 'assets'
    (bundle / 'assets').mkdir(parents=True, exist_ok=True)
    (bundle / 'textures').mkdir(parents=True, exist_ok=True)
    cv._SND_ROOT = stage / 'assets/tacz/tacz_sounds'
    cv._SND_INDEX = None
    if jar_dir:
        cv.BASE_TACZ = Path(jar_dir) / 'assets/tacz'
    else:
        cv.BASE_TACZ = stage / 'assets/tacz'
    return cv


def _load_lang(stage):
    for name in ('zh_cn.json', 'zh_tw.json', 'en_us.json'):
        p = Path(stage) / 'assets/tacz/lang' / name
        if p.is_file():
            d = _read_json(p)
            if isinstance(d, dict):
                return d
    return {}


def _expected_models(mod_dir):
    """读取分发 data.js 里的 GUN_META，返回 {model: name}。"""
    p = Path(mod_dir) / 'data.js'
    if not p.is_file():
        return {}
    s = p.read_text(encoding='utf-8', errors='ignore')
    i = s.find('self.__TACZ_GUN_META = ')
    if i < 0:
        return {}
    j = s.find(';\n', i)
    try:
        d = json.loads(s[i + len('self.__TACZ_GUN_META = '):j])
        return {k: (v.get('name') or k) for k, v in d.items()}
    except Exception:
        return {}


def _expected_textures(mod_dir):
    """读取分发 data.js 的 def.textures（网页模组启动时会逐张加载的图标名）。"""
    p = Path(mod_dir) / 'data.js'
    if not p.is_file():
        return set()
    s = p.read_text(encoding='utf-8', errors='ignore')
    i = s.find('var __def = ')
    if i < 0:
        return set()
    j = s.find(';\n', i)
    try:
        d = json.loads(s[i + len('var __def = '):j])
        return set(d.get('textures') or [])
    except Exception:
        return set()


def _make_placeholder_png(dst, size=16):
    """给旧版官方 jar 缺失的图标生成 16x16 占位图（透明底 + 灰色问号块），避免页面加载时缺图报错。"""
    try:
        from PIL import Image, ImageDraw
        dst = Path(dst); dst.parent.mkdir(parents=True, exist_ok=True)
        im = Image.new('RGBA', (size, size), (0, 0, 0, 0))
        dr = ImageDraw.Draw(im)
        dr.rectangle([2, 2, size - 3, size - 3], outline=(140, 140, 140, 230), width=1)
        dr.line([4, 4, size - 5, size - 5], fill=(140, 140, 140, 200), width=1)
        dr.line([size - 5, 4, 4, size - 5], fill=(140, 140, 140, 200), width=1)
        im.save(dst, 'PNG', optimize=True)
        return True
    except Exception:
        return False


def _expected_items(mod_dir):
    p = Path(mod_dir) / 'data.js'
    if not p.is_file():
        return {}
    s = p.read_text(encoding='utf-8', errors='ignore')
    i = s.find('self.__TACZ_GUN_ITEMS = ')
    if i < 0:
        return {}
    j = s.find(';\n', i)
    try:
        return json.loads(s[i + len('self.__TACZ_GUN_ITEMS = '):j])
    except Exception:
        return {}


def _resize_save(src_png, dst_png, size=16):
    from PIL import Image
    dst_png.parent.mkdir(parents=True, exist_ok=True)
    im = Image.open(src_png).convert('RGBA')
    if size:
        if im.size != (size, size):
            im = im.resize((size, size), Image.LANCZOS)
    im.save(dst_png, 'PNG', optimize=True)


def _shrink_all_icons(bundle_dir):
    """把 bundle/textures 下所有图标统一缩到 16x16 RGBA（网页模组贴图按 16 像素单格切图）。"""
    td = Path(bundle_dir) / 'textures'
    if not td.is_dir():
        return
    for p in sorted(td.glob('*.png')):
        try:
            _resize_save(p, p, 16)
        except Exception as e:
            log('  [warn] 图标缩放失败', p.name, e)


def _fixup_official_assets(cv, stage, bundle):
    from PIL import Image
    bundle = Path(bundle); stage = Path(stage)
    assets = bundle / 'assets'; textures = bundle / 'textures'
    # 1) 旧四枪图标（data.js 用 ak47/deagle/awm/glock18.png）
    for model, oldkey in OLD_KEYS.items():
        dst = textures / (oldkey + '.png')
        if dst.exists():
            continue
        src = textures / ('g_' + model + '.png')
        if not src.exists() and model == 'g18c':
            src = textures / 'g_glock_17.png'
        if not src.exists() and model == 'ai_awp':
            src = textures / 'g_ai_awp.png'
        if src.exists():
            _resize_save(src, dst, 16)
        else:
            Image.new('RGBA', (16, 16), (120, 120, 120, 255)).save(dst)
    # 2) 配件手持物品图标 textures/it_<aid>.png
    attdir = assets / 'att'
    if attdir.is_dir():
        for p in attdir.glob('*.png'):
            dst = textures / ('it_' + p.name)
            if not dst.exists():
                _resize_save(p, dst, 16)
    # 3) 旧四枪音效目录别名（data.js 固定引用 ak/ de/ awm/ g18/）
    audio = assets / 'audio'
    for srcname, dstname in (('ak47', 'ak'), ('deagle', 'de'), ('ai_awp', 'awm')):
        sd, dd = audio / srcname, audio / dstname
        if sd.is_dir():
            dd.mkdir(parents=True, exist_ok=True)
            for p in sd.glob('*.ogg'):
                q = dd / p.name
                if not q.exists():
                    try: q.symlink_to(p)
                    except Exception: shutil.copyfile(p, q)
    g18 = audio / 'g18'; g18.mkdir(parents=True, exist_ok=True)
    src = audio / 'glock_17'
    pairs = {
        'g18c_shoot.ogg': ['glock17_shoot.ogg'],
        'g18c_silence.ogg': ['glock17_silence.ogg'],
        'g18c_draw.ogg': ['glock17_draw.ogg'],
        'usp_put_away.ogg': ['glock17_draw.ogg', 'glock17_reload_start.ogg'],
        'g18c_inspect.ogg': ['glock17_inspect_raise.ogg', 'glock17_inspect_turn.ogg'],
        'g18c_inspect_empty.ogg': ['glock17_inspect_empty_start.ogg', 'glock17_inspect_empty_rackcheck.ogg'],
        'g18c_reload_tactical.ogg': ['glock17_reload_tactical.ogg', 'glock17_reload_start.ogg'],
        'g18c_reload_empty.ogg': ['glock17_reload_empty.ogg', 'glock17_reload_empty_charge.ogg'],
    }
    for outn, cands in pairs.items():
        out = g18 / outn
        if out.exists():
            continue
        for c in cands:
            sp = src / c
            if sp.exists():
                try: out.symlink_to(sp)
                except Exception: shutil.copyfile(sp, out)
                break
    # 4) g18c 缺失时用官方 glock_17 模型/贴图/HUD 兜底（官方默认包无 g18c）
    for model, alias in (('g18c', 'glock_17'),):
        js = assets / 'guns' / (model + '.json')
        js_al = assets / 'guns' / (alias + '.json')
        if not js.exists() and js_al.exists():
            try:
                obj = json.loads(js_al.read_text(encoding='utf-8'))
                obj['tex'] = 'guns/tex/' + model + '.png'
                js.write_text(json.dumps(obj, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
            except Exception:
                shutil.copyfile(js_al, js)
            for a, b in ((assets / 'guns/tex' / (alias + '.png'), assets / 'guns/tex' / (model + '.png')),
                         (assets / 'guns/hud' / (alias + '.png'), assets / 'guns/hud' / (model + '.png'))):
                if a.exists() and not b.exists():
                    shutil.copyfile(a, b)
    # 5) 枪口火光 / 烟雾贴图（官方默认包内）
    for name in ('flash.png', 'smoke.png'):
        dst = assets / 'guns' / name
        if dst.exists():
            continue
        cands = list((stage / 'assets/tacz/textures').rglob(name))
        if not cands:
            cands = list((stage / 'assets/tacz').rglob('*muzzle*flash*.png'))[:1]
        if cands:
            try: shutil.copyfile(cands[0], dst)
            except Exception: pass
    # 4b) 公共音效 / 界面贴图 / 稻草人靶子贴图（原版 jar 基础资源）
    def _copy_any(src, dst):
        if src.is_file():
            dst.parent.mkdir(parents=True, exist_ok=True)
            if not dst.exists():
                shutil.copyfile(src, dst)
    sndroot = stage / 'assets/tacz/tacz_sounds'
    for fn in ('dry_fire.ogg', 'fire_select.ogg', 'flesh_hit.ogg', 'head_hit.ogg', 'kill.ogg'):
        _copy_any(sndroot / fn, audio / fn)
    gui = stage / 'assets/tacz/textures/gui'
    for fn in ('refit_slot.png', 'refit_slot_icons.png', 'refit_turn_page.png', 'refit_unload.png'):
        _copy_any(gui / fn, assets / 'ui' / fn)
    hudt = stage / 'assets/tacz/textures/hud'
    for fn in ('fire_mode_auto.png', 'fire_mode_burst.png', 'fire_mode_semi.png'):
        _copy_any(hudt / fn, assets / 'ui' / fn)
    # 稻草人靶子（基础包 textures/block/target.png 按 4x4 切 16x16 小块）
    target_p = stage / 'assets/tacz/textures/block/target.png'
    if target_p.is_file():
        try:
            im = Image.open(target_p).convert('RGBA')
            for col in range(4):
                for row in range(4):
                    key = 'wbtex_tacz_target_%d_%d' % (col, row)
                    dst = textures / (key + '.png')
                    if not dst.exists():
                        im.crop((col * 16, row * 16, col * 16 + 16, row * 16 + 16)).save(dst, 'PNG', optimize=True)
            dst = textures / 'tacz_target_icon.png'
            if not dst.exists():
                im.resize((16, 16), Image.LANCZOS).save(dst, 'PNG', optimize=True)
        except Exception:
            pass
    # 去掉符号链接依赖（打包时转成真实文件）
    for d in audio.glob('*'):
        if d.is_dir():
            for p in d.glob('*.ogg'):
                if p.is_symlink():
                    real = p.resolve()
                    p.unlink()
                    shutil.copyfile(real, p)


def _convert_official_raw(jar_path, bundle_dir, mod_dir=None, progress=None):
    """官方 TaCZ jar -> bundle_dir/{assets,textures} + meta。"""
    ok, msg = ensure_deps(False)
    if not ok:
        raise PackError(msg)
    tmp = Path(tempfile.mkdtemp(prefix='tacz_official_'))
    try:
        jar_dir = safe_extract_zip(jar_path, tmp / 'jar')
        root = find_official_pack_root(jar_dir)
        if not root or not (Path(root) / 'data/tacz/index/guns').is_dir():
            raise PackError('请导入官方的 TaCZ 模组。')
        stage = stage_packs([root], jar_dir, tmp / 'stage')
        cv = set_cv_context(stage, bundle_dir, jar_dir)
        zh = _load_lang(stage)
        ver = ''
        mf = jar_dir / 'META-INF/MANIFEST.MF'
        if mf.is_file():
            mt = mf.read_text(encoding='utf-8', errors='ignore')
            mm = re.search(r'Implementation-Version:\s*([^\r\n]+)', mt)
            if mm: ver = mm.group(1).strip()
        # 语言包版本信息
        idxdir = stage / 'data/tacz/index/guns'
        gids = sorted(p.stem for p in idxdir.glob('*.json'))
        if progress: progress('开始转换枪械（%d 把）' % len(gids))
        gun_errors = []
        for gid in gids:
            try:
                cv.convert_one_gun(gid, zh, verbose=False)
            except Exception as e:
                gun_errors.append('%s: %s' % (gid, e))
        if progress: progress('转换配件 / 弹药 / 工作台...')
        mid = stage / 'data/tacz/index/attachments'
        if mid.is_dir():
            for p in sorted(mid.glob('*.json')):
                try:
                    cv.convert_one_attachment(p.stem, zh, verbose=False)
                except Exception as e:
                    log('  [warn] att', p.stem, e)
        try: cv.convert_ammo_all(zh)
        except Exception as e: log('  [warn] ammo', e)
        try: cv.convert_adapters(zh)
        except Exception as e: log('  [warn] adapters', e)
        try: cv.convert_blocks(zh)
        except Exception as e: log('  [warn] blocks', e)
        try: cv.make_ammo_box_icons()
        except Exception as e: log('  [warn] ammo box', e)
        _fixup_official_assets(cv, stage, bundle_dir)
        _shrink_all_icons(bundle_dir)
        # 旧版官方 jar 少枪/少图标时，给 data.js 期望的每个图标补 16x16 占位图，避免整页因缺图启动失败
        expected_tex = _expected_textures(mod_dir) if mod_dir else set()
        placeholders = []
        for tx in sorted(expected_tex):
            tp = Path(bundle_dir) / 'textures' / (tx + '.png')
            if not tp.exists():
                if _make_placeholder_png(tp):
                    placeholders.append(tx)
        models = sorted(p.stem for p in (Path(bundle_dir) / 'assets/guns').glob('*.json'))
        expected = _expected_models(mod_dir) if mod_dir else {}
        missing = [m for m in expected if m not in models]
        meta = {
            'kind': 'official', 'version': ver or 'unknown', 'generatedAt': int(time.time()),
            'models': models, 'missingModels': missing,
            'missingGuns': [expected.get(m, m) for m in missing],
            'gunErrors': gun_errors[:20],
            'placeholderTextures': placeholders,
        }
        (Path(bundle_dir) / 'meta.json').write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding='utf-8')
        return meta
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def _recommend_official_msg(detail=''):
    base = ('检测到这是 TaCZ 官方模组，但导入失败。请导入推荐版本：1.2.0-hotfix2 或 1.2.0'
            '（这两个版本已完整测试，枪械齐全）。\n'
            '官方下载页面（CurseForge）：https://www.curseforge.com/minecraft/mc-mods/timeless-and-classics-zero\n'
            '也可前往 Modrinth 模组平台下载：https://modrinth.com/mod/timeless-and-classics-zero\n'
            '请选择 Minecraft 1.20.1 Forge 版本 jar（如 tacz-forge-1.20.1-1.2.0-hotfix2.jar）。')
    if detail:
        base += '\n错误信息：' + str(detail)[:300]
    return base


def convert_official(jar_path, bundle_dir, mod_dir=None, progress=None):
    """官方 TaCZ jar 导入入口：先校验是否为官方模组，再转换；官方但失败时给出推荐版本与下载页。"""
    tmp = Path(tempfile.mkdtemp(prefix='tacz_precheck_'))
    try:
        try:
            jd = safe_extract_zip(jar_path, tmp / 'jar')
        except PackError:
            raise
        except Exception:
            raise PackError('文件不是有效的 jar/zip 压缩包（已损坏或格式错误）')
        root = find_official_pack_root(jd)
        if not root or not (Path(root) / 'data/tacz/index/guns').is_dir():
            raise PackError('请导入官方的 TaCZ 模组。')
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    try:
        meta = _convert_official_raw(jar_path, bundle_dir, mod_dir=mod_dir, progress=progress)
    except PackError as e:
        s = str(e)
        if '请导入官方的 TaCZ 模组' in s or s.startswith('转换工具'):
            raise
        raise PackError(_recommend_official_msg(s))
    except Exception as e:
        raise PackError(_recommend_official_msg(str(e)))
    if not (meta or {}).get('models'):
        raise PackError(_recommend_official_msg('没有成功转换出任何枪械模型'))
    return meta


# ------------------------------------------------------------------ 拓展包
def _pack_lang_dict(stage):
    """读取拓展包所有 lang JSON，按语言合并。"""
    res = {}
    langdir = Path(stage) / 'assets/tacz/lang'
    if not langdir.is_dir():
        return res
    for p in sorted(langdir.glob('*.json')):
        d = _read_json(p)
        if isinstance(d, dict):
            res[p.stem.lower()] = d
    return res


def _pick_lang_name(langs, name_key, fallback):
    """按包自带语言优先：zh_cn -> en_us -> 其它有该 key 的；都没有则用原始 name/id。"""
    key = str(name_key or '')
    for lc in ('zh_cn', 'en_us'):
        d = langs.get(lc) or {}
        v = d.get(key)
        if isinstance(v, str) and v.strip():
            return v.strip()
    for lc, d in langs.items():
        v = d.get(key)
        if isinstance(v, str) and v.strip():
            return v.strip()
    return str(name_key or fallback or '')


def _stage_langs_overlay(stage, langs):
    """把包语言合成为 stage 内的 zh_cn.json（供 converter 取名字），保留包原文逻辑由调用方优先。"""
    merged = {}
    for lc in ('en_us', 'zh_cn'):
        merged.update(langs.get(lc) or {})
    for lc, d in langs.items():
        for k, v in d.items():
            merged.setdefault(k, v)
    p = stage / 'assets/tacz/lang/zh_cn.json'
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(merged, ensure_ascii=False), encoding='utf-8')


def _stage_base_sounds_from_folder(stage, mod_dir):
    """文件夹模式：用已提取的 assets/audio 作为共享音效来源（symlink）。"""
    src = Path(mod_dir) / 'assets/audio'
    dst = Path(stage) / 'assets/tacz/tacz_sounds'
    if not src.is_dir():
        return
    dst.mkdir(parents=True, exist_ok=True)
    for p in src.rglob('*.ogg'):
        rel = p.relative_to(src).with_suffix('')
        out = dst / (rel.as_posix() + '.ogg')
        if out.exists():
            continue
        out.parent.mkdir(parents=True, exist_ok=True)
        try: out.symlink_to(p.resolve())
        except Exception: shutil.copyfile(p, out)


def _first_file(cands):
    for p in cands:
        try:
            if p and Path(p).is_file():
                return Path(p)
        except Exception:
            pass
    return None


def _make_knife_icon(src_icon, dst):
    """近战物品栏图标：原 slot 常见为 64/512 方图，裁掉透明边后等比塞进 16x16（与主包 v45.1 修复一致）。"""
    try:
        from PIL import Image
        dst = Path(dst); dst.parent.mkdir(parents=True, exist_ok=True)
        im = Image.open(src_icon).convert('RGBA')
        bb = im.split()[-1].getbbox()
        if bb:
            im = im.crop(bb)
        w, h = im.size
        sc = min(16.0 / max(1, w), 16.0 / max(1, h))
        nw, nh = max(1, round(w * sc)), max(1, round(h * sc))
        im = im.resize((nw, nh), Image.LANCZOS)
        out = Image.new('RGBA', (16, 16), (0, 0, 0, 0))
        out.paste(im, ((16 - nw) // 2, (16 - nh) // 2))
        out.save(dst, 'PNG', optimize=True)
        return True
    except Exception:
        return _make_placeholder_png(dst, 16)


def convert_addon(pack_path, bundle_dir, mod_dir=None, base_jar=None, progress=None):
    """拓展包 jar/zip -> bundle_dir（增量 assets/textures） + delta.json。"""
    ok, msg = ensure_deps(False)
    if not ok:
        raise PackError(msg)
    tmp = Path(tempfile.mkdtemp(prefix='tacz_addon_'))
    try:
        pack_dir = safe_extract_zip(pack_path, tmp / 'pack')
        # 误把官方模组 jar 放到「导入拓展包」：官方默认包路径为 assets/tacz/custom/tacz_default_gun，明确拒绝并指引
        _defp = pack_dir / 'assets/tacz/custom/tacz_default_gun'
        if _defp.is_dir() and (_defp / 'data/tacz/index/guns').is_dir():
            raise PackError('这是 TaCZ 官方模组 jar，请在 TACZ 设置中点击「导入官方jar」导入；拓展包导入请选择 TACZ 拓展包/枪包')
        roots = find_pack_roots(pack_dir)
        if not roots:
            # 误把官方模组当拓展包导入时给出明确指引
            try:
                _oroot = find_official_pack_root(pack_dir)
            except Exception:
                _oroot = None
            if _oroot and (Path(_oroot) / 'data/tacz/index/guns').is_dir():
                raise PackError('这是 TaCZ 官方模组 jar，请在 TACZ 设置中点击「导入官方jar」导入；拓展包导入请选择 TACZ 拓展包/枪包')
            raise PackError('不是 TaCZ 拓展包/枪包，请导入有效的 TACZ 拓展包（若你是想导入官方模组，请点击「导入官方jar」）')
        jar_dir = None
        if base_jar and Path(base_jar).is_file():
            try:
                jar_dir = safe_extract_zip(base_jar, tmp / 'base_jar')
            except Exception as e:
                raise PackError('官方 TaCZ jar 无效：' + str(e))
            base_root = find_official_pack_root(jar_dir)
            if base_root:
                # 把 base 默认包也纳入 fallback 源（共享声音/动画/语言）
                stage = tmp / 'stage'
                stage.mkdir()
                # 先合 base
                for nsdir in ('data', 'assets'):
                    nd = Path(base_root) / nsdir
                    if nd.is_dir():
                        for sub in nd.iterdir():
                            if sub.is_dir():
                                _merge_copy(sub, stage / nsdir / 'tacz', sub.name)
                # 再合 addon（覆盖同名）
                for r in roots:
                    for nsdir in ('data', 'assets'):
                        nd = Path(r) / nsdir
                        if nd.is_dir():
                            for sub in nd.iterdir():
                                if sub.is_dir():
                                    _merge_copy(sub, stage / nsdir / 'tacz', sub.name, overwrite=True)
                if (jar_dir / 'assets/tacz').is_dir() and not (stage / 'assets/tacz').is_dir():
                    _copy_fallback(jar_dir / 'assets/tacz', stage / 'assets/tacz')
        else:
            stage = stage_packs(roots, pack_dir, tmp / 'stage')
            if mod_dir:
                _stage_base_sounds_from_folder(stage, mod_dir)
        # 若 stage 里混入 base 默认包的 index（界面模式传 base_jar 时），只转换 addon 包自己的 id
        own_guns = set()
        own_gun_ns = {}
        own_atts = set(); own_ammo = set(); own_adapters = set()
        for r in roots:
            for nsdir in ('data', 'assets'):
                base = Path(r) / nsdir
                if not base.is_dir():
                    continue
                for ns in base.iterdir():
                    if not ns.is_dir(): continue
                    for kind, target in (('guns', own_guns), ('attachments', own_atts), ('ammo', own_ammo), ('slot_adapters', own_adapters)):
                        d = ns / 'index' / kind
                        if d.is_dir():
                            for p in d.glob('*.json'):
                                target.add(p.stem)
                                if kind == 'guns':
                                    own_gun_ns[p.stem] = ns.name
        # 近战武器索引（TACZ 近战扩展包格式：data/<ns>/index/melee/*.json）
        own_melee = {}
        for r in roots:
            nd = Path(r) / 'data'
            if not nd.is_dir():
                continue
            for ns in nd.iterdir():
                if not ns.is_dir():
                    continue
                md = ns / 'index' / 'melee'
                if md.is_dir():
                    for p in md.glob('*.json'):
                        own_melee[p.stem] = ns.name
        # 读取包语言，优先使用包自带
        raw_langs = {}
        for r in roots:
            for nsdir in (('assets',)):
                b = Path(r) / nsdir
                if not b.is_dir(): continue
                for ns in b.iterdir():
                    ld = ns / 'lang'
                    if ld.is_dir():
                        for lp in ld.glob('*.json'):
                            d = _read_json(lp)
                            if isinstance(d, dict):
                                raw_langs.setdefault(lp.stem.lower(), {}).update(d)
        _stage_langs_overlay(stage, raw_langs)
        cv = set_cv_context(stage, bundle_dir, jar_dir)
        zh = _load_lang(stage)
        base_models = set(_expected_models(mod_dir).keys()) if mod_dir else set()
        base_items = set(_expected_items(mod_dir).keys()) if mod_dir else set()
        if progress: progress('转换拓展包枪械（%d 把）' % len(own_guns))
        gun_meta = {}; gun_items = {}; snd_map = {}; snd_tl = {}; def_items = {}; new_textures = []
        errors = []
        for gid in sorted(own_guns):
            try:
                model, meta, smap, tl = cv.convert_one_gun(gid, zh, verbose=False)
                # 若与默认包模型重名，自动加包前缀避免覆盖
                asset_json = Path(bundle_dir) / 'assets/guns' / (model + '.json')
                if not asset_json.exists():
                    errors.append('%s: 未生成模型' % gid); continue
                # 包自带语言优先（不自动翻译）
                src_idx = _read_jsonc(Path(stage) / 'data/tacz/index/guns' / (gid + '.json')) or {}
                nk = src_idx.get('name', '')
                nm_raw = _pick_lang_name(raw_langs, nk, meta.get('name') or gid)
                # strip Minecraft § color codes
                nm_clean = re.sub(r'§[0-9a-fk-or]', '', str(nm_raw)).strip() or model
                meta['name'] = nm_clean
                ns_g = own_gun_ns.get(gid, 'addon')
                ns_key = re.sub(r'[^a-z0-9_]', '_', ns_g.lower()) or 'addon'
                item = meta.get('item') or ('tacz_' + gid)
                # 与默认包或同包其它枪重名（含多个 id 共用同一模型）时，自动改名为 <包名>_<id>，确保每把枪都保留
                if model in gun_meta or model in base_models:
                    cand = re.sub(r'[^a-z0-9_]', '_', (ns_key + '_' + gid).lower())
                    if not re.match(r'^[a-z]', cand):
                        cand = 'gun_' + cand
                    base_cand = cand; n = 2
                    while cand in gun_meta or cand in base_models or not re.match(r'^[a-z0-9_]{1,64}$', cand):
                        cand = base_cand + '_' + str(n); n += 1
                    old_model = model
                    old_json = Path(bundle_dir) / 'assets/guns' / (old_model + '.json')
                    old_tex = Path(bundle_dir) / 'assets/guns/tex' / (old_model + '.png')
                    new_json = Path(bundle_dir) / 'assets/guns' / (cand + '.json')
                    new_tex = Path(bundle_dir) / 'assets/guns/tex' / (cand + '.png')
                    old_claimed = old_model in gun_meta  # 同包其它枪已占用该模型文件则保留原文件
                    old_hud = Path(bundle_dir) / 'assets/guns/hud' / (old_model + '.png')
                    new_hud = Path(bundle_dir) / 'assets/guns/hud' / (cand + '.png')
                    old_icon = Path(bundle_dir) / 'textures' / ('g_' + old_model + '.png')
                    new_icon = Path(bundle_dir) / 'textures' / ('g_' + cand + '.png')
                    try:
                        jdat = _read_json(old_json) or {}
                        jdat['tex'] = 'guns/tex/' + cand + '.png'
                        new_json.write_text(json.dumps(jdat, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
                        if old_tex.is_file():
                            shutil.copyfile(old_tex, new_tex)
                        if old_hud.is_file():
                            new_hud.parent.mkdir(parents=True, exist_ok=True)
                            shutil.copyfile(old_hud, new_hud)
                        if old_icon.is_file():
                            shutil.copyfile(old_icon, new_icon)
                    except Exception as eR:
                        errors.append('%s: 重命名模型失败 %s' % (gid, eR)); continue
                    # 清理与官方默认包同名的孤儿文件，避免增量包覆盖官方模型/HUD/贴图
                    if not old_claimed:
                        for _orph in (old_json, old_tex, old_hud, old_icon):
                            try:
                                if _orph.is_file() or _orph.is_symlink():
                                    _orph.unlink()
                            except Exception:
                                pass
                    if str(meta.get('hud') or '') == ('guns/hud/' + old_model + '.png'):
                        meta['hud'] = ('guns/hud/' + cand + '.png') if old_hud.is_file() or new_hud.is_file() else ''
                    model = cand
                    meta['model'] = model
                    meta['texture'] = 'g_' + model
                    meta['icon'] = 'g_' + model
                if item in gun_items or item in base_items or model in gun_meta:
                    item = 'tacz_' + model
                    base_item = item; n2 = 2
                    while item in gun_items or item in base_items:
                        item = base_item + '_' + str(n2); n2 += 1
                meta['item'] = item
                gun_meta[model] = meta; gun_items[item] = model
                snd_map[model] = smap; snd_tl[model] = tl
                tx = meta.get('texture') or ('g_' + model)
                def_items[item] = {'name': nm_clean, 'texture': tx, 'stack': 1,
                                   'rarity': meta.get('rarity', 'uncommon')}
                if tx not in new_textures:
                    new_textures.append(tx)
            except Exception as e:
                errors.append('%s: %s' % (gid, e))
        # 附件
        delta_att = {}; delta_att3d = {}
        for aid in sorted(own_atts):
            try:
                att, ameta, baked = cv.convert_one_attachment(aid, zh, verbose=False)
                if not att: continue
                # 包自带语言名称
                src_idx = _read_jsonc(Path(stage) / 'data/tacz/index/attachments' / (aid + '.json')) or {}
                nk = src_idx.get('name', '')
                nm = _pick_lang_name(raw_langs, nk, att.get('name') or aid)
                nm = re.sub(r'§[0-9a-fk-or]', '', str(nm)).strip() or aid
                att['name'] = nm
                delta_att[aid] = att; delta_att3d[aid] = ameta
                # 配件物品定义（与官方主包一致）：否则运行时注册交互会报「没有这个物品」，创造栏也没有该配件
                def_items.setdefault('tacz_attachment_' + aid, {'name': nm or aid, 'texture': 'it_' + aid, 'stack': 64, 'rarity': 'common'})
                src_icon = Path(bundle_dir) / 'assets/att' / (aid + '.png')
                dst_icon = Path(bundle_dir) / 'textures' / ('it_' + aid + '.png')
                if src_icon.exists() and not dst_icon.exists():
                    _resize_save(src_icon, dst_icon, 16)
                elif not dst_icon.exists():
                    _make_placeholder_png(dst_icon, 16)
                delta_att['_'] = None
            except Exception as e:
                errors.append('att %s: %s' % (aid, e))
        delta_att.pop('_', None)
        # 导轨适配器（拓展包自带 slot_adapters：生成 3D/贴图/图标并写入增量表）
        delta_adapters = {}
        if own_adapters:
            try:
                all_adapters = cv.convert_adapters(zh)
            except Exception as e:
                errors.append('adapters: %s' % e)
                all_adapters = {}
            for aid in sorted(own_adapters):
                aa = all_adapters.get(aid)
                if not isinstance(aa, dict):
                    continue
                delta_adapters[aid] = aa
                delta_att3d['adapter_' + aid] = {'adapter': None, 'show_mount': False, 'slot_adapter': aid}
                tx = aa.get('texture') or ('it_adapter_' + aid)
                if tx not in new_textures:
                    new_textures.append(tx)
                item_id = aa.get('item') or ('tacz_adapter_' + aid)
                def_items[item_id] = {'name': aa.get('name') or aid, 'texture': tx, 'stack': 64, 'rarity': 'uncommon'}
        # 弹药
        delta_ammo = {}
        for aid in sorted(own_ammo):
            try:
                src_idx = _read_jsonc(Path(stage) / 'data/tacz/index/ammo' / (aid + '.json')) or {}
                nm = _pick_lang_name(raw_langs, src_idx.get('name', ''), aid)
                nm = re.sub(r'§[0-9a-fk-or]', '', str(nm)).strip() or aid
                # 用 converter 的全量表筛选
                all_ammo = cv.convert_ammo_all(zh)
                if aid in all_ammo:
                    aa = all_ammo[aid]; aa['name'] = nm
                    delta_ammo[aid] = aa
                    if aa.get('texture') and aa['texture'] not in new_textures:
                        new_textures.append(aa['texture'])
                    def_items[aa['item']] = {'name': nm, 'texture': aa['texture'], 'stack': aa.get('stack', 60), 'rarity': 'common'}
            except Exception as e:
                errors.append('ammo %s: %s' % (aid, e))
        # 配方：从拓展包 recipes 目录生成工作台 UI 配方
        delta_recipes = []
        have = set()
        for r in roots:
            for nsdir in ('data',):
                base = Path(r) / nsdir
                if not base.is_dir(): continue
                for ns in base.iterdir():
                    rd = ns / 'recipes'
                    if not rd.is_dir(): continue
                    for sub in ('gun', 'attachments', 'ammo'):
                        d = rd / sub
                        if not d.is_dir(): continue
                        for p in sorted(d.glob('*.json')):
                            rr = _read_jsonc(p)
                            if not isinstance(rr, dict): continue
                            res = rr.get('result') if isinstance(rr.get('result'), dict) else {}
                            rid = str(res.get('id') or '').split(':')[-1]
                            if not rid: continue
                            if sub == 'gun' and rid not in gun_meta and not any(gm.get('src') == rid for gm in gun_meta.values()):
                                # meta src 可能是包 id
                                hit = [m for m, gm in gun_meta.items() if m == rid or gm.get('src') == rid]
                                if not hit: continue
                                model = hit[0]
                            try:
                                exact = cv.exact_ingredients(rr.get('materials', []))
                            except Exception:
                                exact = []
                            if not exact: continue
                            if sub == 'gun':
                                hit = [m for m, gm in gun_meta.items() if m == rid or gm.get('src') == rid]
                                if not hit: continue
                                item = gun_meta[hit[0]].get('item'); station = 'gun'; icon = gun_meta[hit[0]].get('texture')
                                nm = gun_meta[hit[0]].get('name')
                            elif sub == 'ammo':
                                if rid not in delta_ammo: continue
                                item = delta_ammo[rid]['item']; station = 'ammo'; icon = delta_ammo[rid].get('texture'); nm = delta_ammo[rid].get('name')
                            else:
                                if rid not in delta_att: continue
                                item = 'tacz_attachment_' + rid; station = 'att'; icon = 'it_' + rid; nm = delta_att[rid].get('name')
                            if not item or item in have:
                                continue
                            have.add(item)
                            delta_recipes.append({'station': station, 'result': item, 'count': 1, 'name': nm or item,
                                                  'icon': icon or '', 'group': '', 'ingredients': exact})
        for __aid, __aa in delta_adapters.items():
            __item = __aa.get('item') or ('tacz_adapter_' + __aid)
            if __item not in have:
                have.add(__item)
                delta_recipes.append({'station': 'gun', 'result': __item, 'count': 1,
                                      'name': __aa.get('name') or __aid, 'icon': __aa.get('texture') or ('it_adapter_' + __aid),
                                      'group': '', 'ingredients': [{'key': 'iron_ingot', 'count': 1}, {'key': 'glass', 'count': 1}]})
        # ---------- 近战武器（刀）转换：模型/动画/逐动作音效/近战判定/配方 ----------
        delta_melee = []
        if own_melee:
            A = Path(stage) / 'assets/tacz'
            snd_root = A / 'tacz_sounds'
            snd_map_all = {}
            if snd_root.is_dir():
                for sp in snd_root.rglob('*.ogg'):
                    snd_map_all[sp.relative_to(snd_root).as_posix()[:-4]] = sp
            copied_snd = {}

            def _copy_melee_snd(rel):
                rel = rel.replace('\\', '/').lstrip('/')
                if '..' in rel.split('/') or rel not in snd_map_all:
                    return None
                if rel not in copied_snd:
                    dst = Path(bundle_dir) / 'assets/audio' / (rel + '.ogg')
                    dst.parent.mkdir(parents=True, exist_ok=True)
                    try:
                        shutil.copyfile(snd_map_all[rel], dst)
                        copied_snd[rel] = 'audio/' + rel + '.ogg'
                    except Exception:
                        copied_snd[rel] = None
                return copied_snd[rel]

            def _resolve_melee_snd(effect, wid=''):
                """严格按原版 effect 资源路径解析；找不到就保持静音，不借用别的武器同名音效。"""
                if isinstance(effect, dict):
                    effect = effect.get('effect')
                if not isinstance(effect, str) or not effect.strip():
                    return None
                raw = effect.strip().replace('\\', '/')
                if raw.startswith('tacz_sounds/'):
                    raw = raw[len('tacz_sounds/'):]
                if ':' in raw:
                    raw = raw.split(':', 1)[1]
                raw = raw.lstrip('/')
                if raw.endswith('.ogg'):
                    raw = raw[:-4]
                cands = [raw]
                if not raw.startswith('melee/'):
                    cands.append('melee/' + raw)
                if wid:
                    # 仅在原 effect 只写文件名、而包内当前武器目录确有该文件时兜底当前武器自己的音效
                    cands.append('melee/' + wid + '/' + raw.split('/')[-1])
                for c in cands:
                    if c in snd_map_all:
                        got = _copy_melee_snd(c)
                        if got:
                            return got
                return None

            for wid in sorted(own_melee):
                ns = own_melee[wid]
                try:
                    idx_p = _first_file([Path(r) / 'data' / ns / 'index/melee' / (wid + '.json') for r in roots])
                    if not idx_p:
                        continue
                    idx_all = _read_jsonc(idx_p) or {}
                    ix = idx_all.get('data') if isinstance(idx_all.get('data'), dict) else idx_all
                    disp_p = _first_file([A / 'display/melee' / (wid + '.json')] + [Path(r) / 'assets' / ns / 'display/melee' / (wid + '.json') for r in roots])
                    if not disp_p:
                        errors.append('melee %s: 缺少 display/melee/%s.json' % (wid, wid))
                        continue
                    disp = _read_jsonc(disp_p) or {}
                    ar = str(disp.get('animation') or '').strip()
                    fam = ar.split(':', 1)[-1].strip('/').split('/')[-1] if ar else wid
                    # 变体刀（如 CS2 涂装）常复用同一基础模型，geo 文件名不是 <id>_geo.json：
                    # 优先严格按 display/melee/<id>.json 的 model / texture / slot_texture 引用解析。
                    def _strip_ref(v, ext=None):
                        ref = str(v or '').strip().replace('\\', '/')
                        if ':' in ref:
                            ref = ref.split(':', 1)[1]
                        ref = ref.lstrip('/')
                        if ext and ref.lower().endswith(ext):
                            ref = ref[:-len(ext)]
                        return ref
                    geo_rel = _strip_ref(disp.get('model'), '.json')
                    tex_rel = _strip_ref(disp.get('texture'), '.png')
                    slot_rel = _strip_ref(disp.get('slot_texture'), '.png')
                    geo_extra = []
                    if geo_rel:
                        geo_extra += [A / 'geo_models' / (geo_rel + '.json'), A / (geo_rel + '.json')]
                    tex_extra = []
                    if tex_rel:
                        tex_extra.append(A / 'textures' / (tex_rel + '.png'))
                        if tex_rel.startswith('textures/'):
                            tex_extra.append(A / (tex_rel + '.png'))
                    geo_p = _first_file(geo_extra +
                                        [A / 'geo_models/melee' / (wid + '_geo.json'), A / 'geo_models/melee' / (wid + '.geo.json'),
                                         A / 'geo_models/melee' / (wid + '.json')] +
                                        [Path(r) / 'assets' / ns / 'geo_models/melee' / (wid + '_geo.json') for r in roots])
                    tex_p = _first_file(tex_extra +
                                        [A / 'textures/melee' / (wid + '_uv.png'), A / 'textures/melee' / (fam + '_uv.png'),
                                         A / 'textures/melee' / (wid + '.png')] +
                                        [Path(r) / 'assets' / ns / 'textures/melee' / (wid + '_uv.png') for r in roots])
                    anim_p = _first_file(([A / 'animations' / (ar.split(':', 1)[-1] + '.animation.json'),
                                            A / 'animations' / (ar.split(':', 1)[-1] + '.gltf')] if ar else []) +
                                         [A / 'animations/melee' / (fam + '.animation.json'),
                                          A / 'animations/melee' / (fam + '.gltf'),
                                          A / 'animations/melee' / (wid + '.animation.json'),
                                          A / 'animations/melee' / (wid + '.gltf')] +
                                         [Path(r) / 'assets' / ns / 'animations/melee' / (fam + '.animation.json') for r in roots])
                    if not geo_p or not tex_p:
                        _miss = []
                        if not geo_p:
                            _miss.append('模型（model=%s）' % (disp.get('model') or ('%s_geo' % wid)))
                        if not tex_p:
                            _miss.append('贴图（texture=%s）' % (disp.get('texture') or ('%s_uv' % wid)))
                        errors.append('melee %s: 缺少%s' % (wid, '、'.join(_miss)))
                        continue
                    model = ('knife_df_' + wid) if ns == 'delta_wt' else ('knife_' + re.sub(r'[^a-z0-9_]', '_', ns.lower()) + '_' + wid)
                    item = 'tacz_' + model
                    src_idx = _read_jsonc(Path(stage) / 'data/tacz/index/melee' / (wid + '.json')) or {}
                    nk = (idx_all.get('name') or src_idx.get('name') or '')
                    nm_raw = _pick_lang_name(raw_langs, nk, (ix or {}).get('name') or wid)
                    nm = re.sub(r'§[0-9a-fk-or]', '', str(nm_raw)).strip() or wid
                    out_json = Path(bundle_dir) / 'assets/guns' / (model + '.json')
                    out_tex = Path(bundle_dir) / 'assets/guns/tex' / (model + '.png')
                    cv.bake_gun_asset(model, geo_p, tex_p, anim_p, disp, out_json, out_tex)
                    # 物品栏图标
                    icon_extra = []
                    if slot_rel:
                        icon_extra.append(A / 'textures' / (slot_rel + '.png'))
                        if slot_rel.startswith('textures/'):
                            icon_extra.append(A / (slot_rel + '.png'))
                    icon_src = _first_file(icon_extra +
                                           [A / 'textures/melee/slot' / (wid + '.png')] +
                                           [Path(r) / 'assets' / ns / 'textures/melee/slot' / (wid + '.png') for r in roots] +
                                           [A / 'textures/melee' / (wid + '_slot.png')])
                    icon_dst = Path(bundle_dir) / 'textures' / (model + '.png')
                    if icon_src:
                        _make_knife_icon(icon_src, icon_dst)
                    else:
                        _make_placeholder_png(icon_dst, 16)
                    if model not in new_textures:
                        new_textures.append(model)
                    # 音效：display.sounds + 动画 sound_effects 时间轴
                    smap = {}
                    dsounds = disp.get('sounds') if isinstance(disp.get('sounds'), dict) else {}
                    for k in ('draw', 'put_away', 'inspect', 'inspect_empty', 'shoot', 'melee_1', 'melee_2', 'melee_3'):
                        if k in dsounds:
                            got = _resolve_melee_snd(dsounds.get(k), wid)
                            if got:
                                smap[k] = got
                    rawanim = {}
                    if anim_p:
                        try:
                            rawanim = (_read_json(anim_p) or {}).get('animations') or {}
                        except Exception:
                            rawanim = {}
                    tl = {}
                    for an, ad in rawanim.items():
                        if not isinstance(ad, dict):
                            continue
                        if not (an in ('draw', 'put_away', 'inspect', 'static_idle', 'melee_1', 'melee_2', 'melee_3') or an.startswith('inspect') or an.startswith('melee')):
                            continue
                        se = ad.get('sound_effects')
                        if not isinstance(se, dict):
                            continue
                        cues = []
                        for tk, v in se.items():
                            try:
                                t = float(tk)
                            except Exception:
                                continue
                            pth = _resolve_melee_snd(v, wid)
                            if not pth:
                                continue
                            vol = 1.0
                            if isinstance(v, dict):
                                try:
                                    vol = max(0.0, min(2.0, float(v.get('volume', 1.0))))
                                except Exception:
                                    vol = 1.0
                            cues.append([round(t, 3), pth, round(vol, 3)])
                        if cues:
                            cues.sort(key=lambda x: x[0])
                            tl[an] = cues
                    # 单发音兜底只取自本武器自己的 display.sounds / 自身动画时间轴首 cue
                    for kind, an in (('draw', 'draw'), ('put_away', 'put_away'), ('inspect', 'inspect'), ('shoot', 'melee_1')):
                        if kind not in smap and tl.get(an):
                            smap[kind] = tl[an][0][1]
                    # 原版近战数值
                    at = (ix or {}).get('attack') if isinstance((ix or {}).get('attack'), dict) else {}
                    lf = at.get('attack_left') if isinstance(at.get('attack_left'), dict) else {}
                    rt = at.get('attack_right') if isinstance(at.get('attack_right'), dict) else {}
                    hb = lf.get('hitbox') if isinstance(lf.get('hitbox'), dict) else {}
                    rhb = rt.get('hitbox') if isinstance(rt.get('hitbox'), dict) else {}
                    attrs = (ix or {}).get('attributes') if isinstance((ix or {}).get('attributes'), dict) else {}
                    dmg = attrs.get('generic.attack_damage', attrs.get('minecraft:generic.attack_damage', 6))
                    try: dmg = round(float(dmg), 2)
                    except Exception: dmg = 6.0
                    # 配方材料
                    ings = []
                    rec_p = _first_file([Path(r) / 'data' / ns / 'recipes/melee' / (wid + '.json') for r in roots])
                    if rec_p:
                        try:
                            rr = _read_jsonc(rec_p) or {}
                            ings = cv.exact_ingredients(rr.get('materials', [])) or []
                        except Exception:
                            ings = []
                    melee_rec = {'id': wid, 'item': item, 'model': model, 'texture': model, 'name': nm, 'cn': nm, 'icon': model,
                                 'dmg': dmg, 'drawT': int((ix or {}).get('draw_time', 18) or 18),
                                 'left': {'factor': lf.get('factor', 1), 'cooldown': lf.get('cooldown', 10), 'delay': lf.get('delay', 3),
                                          'range': hb.get('max_range', 3), 'angle': hb.get('max_angle', 60), 'kb': lf.get('knockback', 0.1)},
                                 'right': {'factor': rt.get('factor', 1.5), 'cooldown': rt.get('cooldown', 20), 'delay': rt.get('delay', 4),
                                           'range': rhb.get('max_range', 3), 'angle': rhb.get('max_angle', 45), 'kb': rt.get('knockback', 0.15)},
                                 'ings': ings, 'snd': smap, 'tl': tl, 'src': ns}
                    delta_melee.append(melee_rec)
                    def_items[item] = {'name': nm, 'texture': model, 'stack': 1, 'rarity': 'rare'}
                    if ings:
                        delta_recipes.append({'station': 'gun', 'result': item, 'count': 1, 'name': nm, 'icon': model,
                                              'group': '近战武器', 'ingredients': ings})
                    if smap:
                        snd_map[model] = smap
                    if tl:
                        snd_tl[model] = tl
                except Exception as e:
                    errors.append('melee %s: %s' % (wid, e))

        _shrink_all_icons(bundle_dir)
        # 底部统计贴图列表 & 生成 icons（用于 localStorage / __MODFILES）
        icons = {}
        tex_dir = Path(bundle_dir) / 'textures'
        for p in sorted(tex_dir.glob('*.png')):
            name = p.stem
            if name in new_textures or name.startswith('it_'):
                try:
                    b64 = base64.b64encode(p.read_bytes()).decode('ascii')
                    icons[name] = b64
                    if name not in new_textures:
                        new_textures.append(name)
                except Exception:
                    pass
        delta = {
            'def': {'textures': new_textures, 'items': def_items, 'creativeTabs': [], 'recipes': []},
            'meta': {'gunMeta': gun_meta, 'gunItems': gun_items, 'sndMap': snd_map, 'sndTl': snd_tl,
                     'att': delta_att, 'att3d': delta_att3d, 'adapters': delta_adapters, 'ammo': delta_ammo, 'ammoItems': {},
                     'ammoStack': {}, 'ammoName': {}, 'recipeUi': delta_recipes, 'melee': delta_melee},
            'icons': icons,
            'info': {'name': '', 'gunCount': len(gun_meta), 'attCount': len(delta_att), 'ammoCount': len(delta_ammo),
                     'meleeCount': len(delta_melee),
                     'recipeCount': len(delta_recipes), 'errors': errors[:30]},
        }
        for aid, aa in delta_ammo.items():
            delta['meta']['ammoItems'][aid] = aa['item']; delta['meta']['ammoStack'][aid] = aa.get('stack', 60)
            delta['meta']['ammoName'][aa['item']] = aa.get('name')
        # 包标题
        gi = None
        for r in roots:
            for cand in (Path(r) / 'assets', ):
                if cand.is_dir():
                    for ns in cand.iterdir():
                        for fn in ('gunpack_info.json',):
                            if (ns / fn).is_file():
                                gi = _read_jsonc(ns / fn)
        if isinstance(gi, dict):
            raw_nm = str(gi.get('name') or gi.get('pack_name') or '')
            delta['info']['name'] = _pick_lang_name(raw_langs, raw_nm, raw_nm) if raw_nm else ''
        (Path(bundle_dir) / 'delta.json').write_text(json.dumps(delta, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
        return delta
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def zip_bundle(bundle_dir, out_zip):
    bundle_dir = Path(bundle_dir); out_zip = Path(out_zip)
    with zipfile.ZipFile(out_zip, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for p in sorted(bundle_dir.rglob('*')):
            if p.is_file():
                z.write(p, p.relative_to(bundle_dir).as_posix())
    return out_zip


def merge_bundle_into_mod(bundle_dir, mod_dir):
    """把转换结果（assets/ textures/ delta.json）合入 mods/tacz 文件夹。返回 delta。"""
    bundle_dir = Path(bundle_dir); mod_dir = Path(mod_dir)
    for sub in ('assets', 'textures'):
        sd = bundle_dir / sub
        if not sd.is_dir():
            continue
        for p in sd.rglob('*'):
            if not p.is_file():
                continue
            dst = mod_dir / sub / p.relative_to(sd)
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(p, dst)
    delta = _read_json(bundle_dir / 'delta.json')
    if delta:
        packs_file = mod_dir / 'packs.json'
        arr = []
        if packs_file.is_file():
            try:
                arr = json.loads(packs_file.read_text(encoding='utf-8')) or []
            except Exception:
                arr = []
        pid = hashlib.sha1((json.dumps(delta.get('info', {}), sort_keys=True) + str(time.time())).encode()).hexdigest()[:10]
        delta['packId'] = pid
        arr.append(delta)
        packs_file.write_text(json.dumps(arr, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    return delta
