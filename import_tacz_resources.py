#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""TaCZ official jar importer (folder mode, detailed log + dependency setup wizard).
Usage: python import_tacz_resources.py [path/to/tacz-official.jar]
Converts models/textures/sounds from the official jar into mods/tacz/assets and mods/tacz/textures.
Logs are also written to 运行日志.log next to this script.
"""
import faulthandler, json, os, platform, shutil, subprocess, sys, tempfile, time, traceback
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / 'tacz_kit'))

LANG = 'en'
_T0 = time.time()

def tr(en, zh):
    return en if LANG == 'en' else zh

def choose_language():
    global LANG
    print('Choose your language / 请选择语言:')
    print('  1. English (default)')
    print('  2. 简体中文')
    while True:
        try:
            sel = input('Select [1/2] (default 1): ').strip()
        except EOFError:
            sel = ''
        if sel in ('', '1'):
            LANG = 'en'; return
        if sel == '2':
            LANG = 'zh'; return
        print('Invalid input. Please enter 1 or 2. / 输入无效，请输入 1 或 2。', flush=True)

def log(msg):
    print('[%7.2fs] %s' % (time.time() - _T0, msg), flush=True)

class _Tee(object):
    def __init__(self, a, b):
        self.a = a; self.b = b
    def write(self, data):
        try: self.a.write(data)
        except Exception: pass
        try:
            self.b.write(data); self.b.flush()
        except Exception: pass
        return len(data)
    def flush(self):
        try: self.a.flush()
        except Exception: pass
        try: self.b.flush()
        except Exception: pass
    def isatty(self):
        try: return self.a.isatty()
        except Exception: return False
    def fileno(self):
        return self.a.fileno()

def setup_logging():
    log_path = ROOT / '运行日志.log'
    log_fp = None
    try:
        log_fp = open(log_path, 'w', encoding='utf-8', buffering=1)
        log_fp.write(tr('TaCZ import runtime log\nLog file: %s\n', 'TaCZ 导入运行日志\n日志文件：%s\n') % log_path)
        log_fp.flush()
        sys.stdout = _Tee(sys.__stdout__, log_fp)
        sys.stderr = _Tee(sys.__stderr__, log_fp)
    except Exception as e:
        print(tr('Could not create log file %s: %r (continuing in console)', '无法创建日志文件 %s：%r（仍会继续在控制台输出）') % (log_path, e))
        log_fp = None
    return log_path, log_fp

def start_traceback_watch(log_fp):
    try:
        faulthandler.enable()
        if log_fp is not None:
            try: faulthandler.dump_traceback_later(10, repeat=True, file=log_fp)
            except Exception: faulthandler.dump_traceback_later(10, repeat=True)
        else:
            faulthandler.dump_traceback_later(10, repeat=True)
        log(tr('Hang stack dump timer enabled (every 10 seconds)', '已启用卡死堆栈定时打印（每 10 秒一次）'))
    except Exception as e:
        log(tr('faulthandler init failed (does not affect import): %r', 'faulthandler 初始化失败（不影响导入）：%r') % (e,))

DEP_SOURCES = [
    ('清华大学 PyPI 镜像', 'https://pypi.tuna.tsinghua.edu.cn/simple'),
    ('阿里云 PyPI 镜像', 'https://mirrors.aliyun.com/pypi/simple/'),
    ('腾讯云 PyPI 镜像', 'https://mirrors.cloud.tencent.com/pypi/simple'),
    ('中科大 PyPI 镜像', 'https://pypi.mirrors.ustc.edu.cn/simple'),
]

def check_missing_deps():
    need = []
    try:
        import numpy  # noqa: F401
    except Exception:
        need.append('numpy')
    try:
        from PIL import Image  # noqa: F401
    except Exception:
        need.append('Pillow')
    return need

def choose_pip_source():
    # English users default to the official PyPI (no third-party mirrors).
    if LANG == 'en':
        print('Using the official PyPI: https://pypi.org/simple', flush=True)
        return 'https://pypi.org/simple', 'Official PyPI'
    print('请选择下载源：', flush=True)
    for i, (name, url) in enumerate(DEP_SOURCES, 1):
        print('  %d. %s  %s' % (i, name, url), flush=True)
    print('  5. PyPI 官方源  https://pypi.org/simple', flush=True)
    print('  6. 自定义源（手动输入地址）', flush=True)
    while True:
        try: sel = input('请输入数字 1-6：').strip()
        except EOFError:
            print('\n未输入选择，已取消安装。', flush=True); return None, None
        if sel in ('1', '2', '3', '4'):
            name, url = DEP_SOURCES[int(sel) - 1]; return url, name
        if sel == '5':
            return 'https://pypi.org/simple', 'PyPI 官方源'
        if sel == '6':
            try: url = input('请输入自定义 PyPI 源地址（例如 https://pypi.org/simple）：').strip()
            except EOFError:
                print('\n未输入地址，已取消安装。', flush=True); return None, None
            if url.startswith('http://') or url.startswith('https://'):
                return url, '自定义源'
            print('地址无效，需要以 http:// 或 https:// 开头。', flush=True); continue
        print('输入无效，请输入 1-6 的数字。', flush=True)

def ensure_deps_interactive():
    need = check_missing_deps()
    if not need:
        return True, 'ok'
    print('=' * 58, flush=True)
    if LANG == 'en':
        print('Missing dependencies: ' + ', '.join(need), flush=True)
        print('Required libraries: ' + ', '.join(need), flush=True)
        print('These libraries are used to parse/convert TaCZ models, animations and textures.', flush=True)
    else:
        print('检测到依赖不全，缺少：' + '、'.join(need), flush=True)
        print('缺少的库：' + '、'.join(need), flush=True)
        print('这些库用于解析/转换 TaCZ 的模型、动画与贴图。', flush=True)
    print('=' * 58, flush=True)
    try:
        ans = input(tr('Install these dependencies now? [Y/n]: ', '是否现在安装这些依赖？[Y/n]：')).strip().lower()
    except EOFError:
        ans = ''
    if ans not in ('', 'y', 'yes', '是'):
        py = sys.executable or 'python3'
        print(tr('Installation skipped. You can install manually: %s -m pip install %s', '已跳过安装。请手动运行：%s -m pip install %s') % (py, ' '.join(need)), flush=True)
        return False, tr('Missing dependencies: ', '缺少依赖：') + ', '.join(need)
    src, src_name = choose_pip_source()
    if src_name is None:
        return False, tr('Dependency installation cancelled', '已取消安装依赖')
    py = sys.executable or 'python3'
    cmd = [py, '-m', 'pip', 'install', '--disable-pip-version-check']
    if src and LANG == 'zh':
        cmd += ['-i', src]
    cmd += need
    log(tr('Installing dependencies: ', '开始安装依赖：') + ', '.join(need))
    log(tr('Using package source: ', '使用下载源：') + src_name + ((' (%s)' % src) if src else ''))
    log(tr('Command: ', '执行命令：') + ' '.join(cmd))
    print('-' * 58, flush=True)
    print(tr('Raw pip installation log below:', '以下是 pip 的原始安装日志：'), flush=True)
    rc = 1
    try:
        p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, bufsize=1, text=True, errors='replace')
        if p.stdout is not None:
            for line in p.stdout:
                sys.stdout.write(line); sys.stdout.flush()
        rc = p.wait()
    except KeyboardInterrupt:
        try: p.kill()
        except Exception: pass
        print(tr('\nInstallation cancelled.', '\n已取消安装。'), flush=True)
        return False, tr('Dependency installation cancelled', '已取消安装依赖')
    except Exception as e:
        print(tr('Failed to start pip: %r', '启动 pip 失败：%r') % (e,), flush=True)
        return False, tr('Failed to start pip: ', '启动 pip 失败：') + str(e)
    print('-' * 58, flush=True)
    if rc != 0:
        print(tr('pip failed with exit code %s', 'pip 安装失败，返回码：%s') % rc, flush=True)
        print(tr('You can run manually: ', '可以手动运行：') + ' '.join(cmd), flush=True)
        print(tr('If pip cannot build on Android/Termux, try: pkg install python-numpy python-pillow', '如果 Android/Termux 上 pip 编译失败，可尝试：pkg install python-numpy python-pillow'), flush=True)
        return False, tr('Dependency installation failed', '依赖安装失败')
    need2 = check_missing_deps()
    if need2:
        print(tr('pip finished but these are still missing: ', 'pip 已结束，但仍然缺少：') + ', '.join(need2), flush=True)
        print(tr('You can try: pkg install python-numpy python-pillow', '可以尝试：pkg install python-numpy python-pillow'), flush=True)
        return False, tr('Still missing after install: ', '依赖安装后仍缺少：') + ', '.join(need2)
    log(tr('Dependencies installed: ', '依赖安装完成：') + ', '.join(need))
    return True, tr('Installed automatically: ', '已自动安装：') + ', '.join(need)


def main():
    choose_language()
    log_path, log_fp = setup_logging()
    log(tr('Script started (official pack)', '脚本启动（官方主包）'))
    if log_fp is not None:
        log(tr('Log is also written to: %s', '日志将同步写入：%s') % log_path)
    log('Python: ' + sys.version.replace('\n', ' '))
    log(tr('OS: %s %s / %s', '系统：%s %s / %s') % (platform.system(), platform.machine(), platform.release()))
    log(tr('Script directory: %s', '脚本目录：%s') % ROOT)
    log(tr('Current directory: %s', '当前目录：%s') % os.getcwd())
    log(tr('tacz_kit directory: %s (exists=%s)', 'tacz_kit 目录：%s（存在=%s）') % (ROOT / 'tacz_kit', (ROOT / 'tacz_kit').is_dir()))
    start_traceback_watch(log_fp)

    log(tr('>>> Loading tacz_kit/extract_core.py', '>>> 加载 tacz_kit/extract_core.py'))
    try:
        import extract_core as ec
        log(tr('extract_core loaded: %s', 'extract_core 已加载：%s') % getattr(ec, '__file__', '?'))
    except Exception as e:
        print(tr('Missing tacz_kit components, cannot import: ', '缺少 tacz_kit 组件，无法导入：'), e); traceback.print_exc(); return 1

    print('=' * 58)
    print(tr(' TinyMC-TACZ official TaCZ asset importer', ' TinyMC-TACZ 官方 TaCZ 美术素材导入'))
    print(tr(' Please make sure you legally own this TaCZ jar and follow its license/rules.', ' 请确认你合法拥有该 TaCZ 官方 jar，并遵守其开源协议/使用规定。'))
    print('=' * 58)

    arg = sys.argv[1].strip().strip('"').strip("'") if len(sys.argv) > 1 else ''
    if not arg:
        try: arg = input(tr('Enter the full path to the official TaCZ jar: ', '请输入 TaCZ 官方 jar 的完整路径：')).strip().strip('"').strip("'")
        except EOFError: arg = ''
    if not arg:
        print(tr('No path entered, cancelled.', '未输入路径，已取消。')); return 1
    jar = Path(arg).expanduser()
    log(tr('Input jar: %s', '输入的 jar：%s') % jar)
    if not jar.is_file():
        print(tr('File not found: ', '找不到文件：'), jar); return 1
    try:
        log(tr('Jar size: %.2f MB', 'jar 大小：%.2f MB') % (jar.stat().st_size / 1048576.0))
    except Exception as e:
        log(tr('Failed to read jar size: %r', '读取 jar 大小失败：%r') % (e,))

    ans = ''
    if sys.stdin.isatty():
        try: ans = input(tr('I confirm that I legally own this jar and agree to the relevant licenses [y/N]: ', '我确认合法拥有该 jar 并遵守相关协议 [y/N]：')).strip().lower()
        except EOFError: ans = ''
        if ans not in ('y', 'yes', '是'):
            print(tr('Not confirmed, cancelled.', '未确认，已取消。')); return 1

    log(tr('>>> Checking Python dependencies (numpy / Pillow)', '>>> 检查 Python 依赖（numpy / Pillow）'))
    ok, msg = ensure_deps_interactive()
    log(tr('Dependency check: ok=%r msg=%r', '依赖检查结果：ok=%r msg=%r') % (ok, msg))
    if not ok:
        return 1
    if msg != 'ok': print(msg, flush=True)

    mod_dir = ROOT / 'mods' / 'tacz'
    log(tr('mods/tacz: %s (mod.json exists=%s)', 'mods/tacz：%s（mod.json 存在=%s）') % (mod_dir, (mod_dir / 'mod.json').is_file()))
    if not (mod_dir / 'mod.json').is_file():
        print(tr('mods/tacz not found. Please run this script from the package root.', '找不到 mods/tacz，请在成品包根目录运行本脚本。')); return 1

    log(tr('>>> Creating temporary directory', '>>> 创建临时目录'))
    tmp = Path(tempfile.mkdtemp(prefix='tacz_import_res_'))
    log(tr('Temporary directory: %s', '临时目录：%s') % tmp)
    try:
        log(tr('>>> Calling convert_official (unpack jar + convert models/textures/sounds)', '>>> 开始调用 convert_official（解压 jar + 转换模型/贴图/音效）'))
        print(tr('Validating and converting the official jar (about 20-40 seconds on first run)...', '正在校验并转换官方 jar（首次约 20~40 秒）...'), flush=True)
        def on_progress(s):
            print('  - [%7.2fs] %s' % (time.time() - _T0, s), flush=True)
        meta = ec.convert_official(jar, tmp / 'bundle', mod_dir=mod_dir, progress=on_progress)
        log(tr('convert_official returned: models=%d missing=%d version=%r', 'convert_official 已返回：models=%d missing=%d version=%r') % (
            len((meta or {}).get('models') or []), len((meta or {}).get('missingGuns') or []), (meta or {}).get('version')))

        log(tr('>>> Copying converted files to mods/tacz', '>>> 复制转换结果到 mods/tacz'))
        for sub in ('assets', 'textures'):
            src = tmp / 'bundle' / sub
            log(tr('Checking %s: exists=%s', '检查 %s：存在=%s') % (src, src.is_dir()))
            if not src.is_dir(): continue
            dst = mod_dir / sub
            dst.mkdir(parents=True, exist_ok=True)
            n = 0
            for p in src.rglob('*'):
                if p.is_file():
                    q = dst / p.relative_to(src)
                    q.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(p, q); n += 1
            print(tr('Wrote %s: %d files', '已写入 %s：%d 个文件') % (sub, n), flush=True)

        log(tr('>>> Writing meta.json', '>>> 写入 meta.json'))
        meta['source'] = 'folder'
        (mod_dir / 'meta.json').write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding='utf-8')
        log(tr('meta.json written', 'meta.json 已写入'))
        print(tr('Done! TaCZ version: %s, usable gun models: %d', '完成！TaCZ 版本：%s，可用枪械模型：%d 个') % (meta.get('version'), len(meta.get('models') or [])))
        if meta.get('missingGuns'):
            print(tr('Missing guns: ', '缺少的枪械：') + ', '.join(meta['missingGuns']) + ' ...')
            print(tr('We recommend importing a newer version (1.2.0-hotfix2 recommended).', '建议导入较新版本（推荐 1.2.0-hotfix2）。'))
        print(tr('Now start the launcher. To import addon packs, run import_tacz_pack.py.', '现在运行启动器即可；如需导入拓展包，请运行 import_tacz_pack.py。'))
        return 0
    except ec.PackError as e:
        print(tr('Import failed: ', '导入失败：'), e); traceback.print_exc(); return 1
    except KeyboardInterrupt:
        print(tr('Interrupted by user (KeyboardInterrupt).', '已手动中断（KeyboardInterrupt）。')); traceback.print_exc(); return 1
    except Exception as e:
        print(tr('Import failed (exception): ', '导入失败（发生异常）：'), repr(e)); traceback.print_exc(); return 1
    finally:
        try: faulthandler.cancel_dump_traceback_later()
        except Exception: pass
        log(tr('Cleaning temporary directory: %s', '清理临时目录：%s') % tmp)
        shutil.rmtree(tmp, ignore_errors=True)
        log(tr('Script finished', '脚本结束'))
        try: print(tr('Log saved to: %s', '日志已保存：%s') % log_path, flush=True)
        except Exception: pass
        try: log_fp.flush()
        except Exception: pass

if __name__ == '__main__':
    sys.exit(main())
