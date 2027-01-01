# TinyMC-TACZ LAN Edition v53 发布说明 / Release Notes

## 中文

### 本次重点：官方 jar 浏览器本地解压解析 + 导入脚本安装向导与日志
- **页面导入官方 TaCZ jar 不再走服务端**：`src/misc/TinyMC_tacz_import.js` 新增浏览器本地转换链路，用页面内联的 fflate 构造 Web Worker 直接解压 jar/zip，再在浏览器里解析 Bedrock 模型/动画（含 Molang 采样）、烘焙枪械与配件 3D、整理音效、生成 16×16 图标并写入 IndexedDB 缓存与 localStorage 元数据。无需本机 Python/Pillow/numpy，断网也能导入。
- **性能**：66MB 官方 jar 的解压从主线程约 131 秒改为 Web Worker 约数秒~几十秒（取决于设备）；图标改为纯 JS PNG 解码/缩放/重编码，避免 Canvas 逐张解码慢；缓存分批写入，减少 IndexedDB 事务次数。
- **手动重打包兜底**：浏览器无法直接解析 jar/zip 时提示：把文件手动解压成文件夹，再把里面内容重压缩为 `.zip`（可保留外层文件夹），浏览器会自动寻找模组根目录 `assets/tacz` 与 `data/tacz` 并从那里开始解析，重新导入即可。
- **贴图兜底**：内置 401 个官方贴图名列表，即使在全新浏览器配置（无旧缓存）下导入也能生成全部图标，不再出现“包里没有这张模组图片”。
- **导入脚本升级**：`import_tacz_resources.py`（官方主包）与 `import_tacz_pack.py`（拓展包）启动时检查 Pillow、numpy；缺失时列出缺少的库并询问是否安装；确认后提供 1 清华 / 2 阿里云 / 3 腾讯云 / 4 中科大 / 5 官方 / 6 自定义 源选择；安装时实时输出 pip 原始日志并复查依赖；全程写入脚本同目录 `运行日志.log`，每 10 秒记录堆栈，卡住可直接把日志发给开发者。
- **多语言**：新增中/英文浏览器本地导入进度、手动打包提示与更新后的导入说明。

### 已验证
- 全新 Playwright 配置导入官方 `1.2.0-hotfix2` jar：71 把枪模型/动画、128 个配件、405 个图标、2386 个缓存条目写入成功，401 个必需贴图名全部覆盖，0 缺失；重载后正常进入标题界面。
- 浏览器本地烘焙出的 AK-47 模型/动画、ELCAN 4x 配件 3D 与 v51 Python 转换结果逐项对比一致（仅 1e-4 级舍入差）。
- 手机/电脑实测若仍卡在旧进度，请刷新页面（或账号 → 重新加载资源）清除旧 HTTP 缓存后再导入。

### 说明
- 页面导入「导入拓展包」目前仍由本机启动器转换，需要启动器 Python 环境有 Pillow、numpy（可先运行一次官方导入脚本按提示安装依赖）。官方主包页面导入已完全浏览器本地化。
- 页面导入模式仍禁用局域网联机；需要联机请使用文件夹模式脚本导入。

### v53 修订：页面导入资源显示修复（官方主包 + 拓展包）
- **物品贴图错乱修复**：导入时自动识别 jar/重打包 zip 的根目录与 `assets/tacz` 基础资源路径；工作台/弹药库/靶子/弹药盒物品图标改为按原版图集与模型重新烘焙（工作台 138 个瓦片、弹药库 6 面、靶子 11 个瓦片均与 v51 参考逐像素一致或仅缩放滤波差异）；修复弹药库六面贴图正则、修复工作台物品图标取到整张图集的问题。
- **改枪界面贴图缺失修复**：`assets/ui/refit_*.png`、`fire_mode_*.png` 改为从 jar 基础资源读取，不再只查默认枪包目录。
- **配件/瞄准镜模型不显示修复**：运行时读取配件 3D 改为 `api.assetUrl('att3d/<id>.json')`，修复页面缓存模式下请求无后缀地址 404 导致全部瞄准镜/配件模型不渲染、开镜看不到瞄准镜且没有 PiP 放大的问题。
- **导轨适配器补齐**：浏览器本地转换新增 6 个导轨适配器（增高座）的 3D 模型、贴图与物品图标，与配件 3D 一同写入缓存；此前完全缺失。
- **拓展包**：页面导入拓展包仍由本机启动器转换（需要 Pillow、numpy）；若缺少依赖，现在会立刻返回「缺少依赖」提示而不是在后台静默 pip 卡住，可先运行一次 `import_tacz_resources.py` 按向导安装。转换器新增对拓展包自带 `slot_adapters`（导轨适配器）的支持，生成 3D/贴图/图标、配方并合并到运行时适配器表；运行时配件 3D 加载修复对拓展包同样生效。
- **验证**：修复后实际转换官方 `1.2.0-hotfix2` jar：71 把枪、128 个配件、100 个配件 3D + 6 个适配器 3D、405 个图标（0 占位图）、2405 个缓存条目；工作台/弹药库/靶子/适配器/瞄准镜图标与 v51 参考逐一对照，运行时 `scope_elcan_4x`、`scope_acog_ta31`、`adapter_riser_pistol_high`、`adapter_riser_rail_high`、`grip_cobra` 的 `geoLoaded/texLoaded` 均为 true。另用合成拓展包验证自带适配器可生成 3D/图标/配方。

- **改枪槽位图标修正**：改枪界面右上槽位图标/翻页箭头/卸载按钮按原版 1x 图集尺寸自适应（兼容旧版 4x 放大图），不再出现槽位图标错位或空白。
- **模组设置新增「重新导入 TaCZ（官方 jar）」**：TACZ 模组设置页可直接重新选择官方 jar 覆盖重建浏览器缓存，无需手动清缓存。

### v53 修订：拓展包浏览器本地导入 + 激光配件修复
- **拓展包导入改为浏览器本地完成**：`convertAddonLocal` 用 fflate 在页面内解压拓展包 jar（或手动解压重打包的 zip，自动识别嵌套根目录），按官方主包缓存为参考在本地解析/烘焙枪械、配件、近战、弹药、配方、图标、模型、贴图、音频并写入 IndexedDB，完全离线可用，不再走服务端 `/api/tacz/import?kind=addon`。已验证 5 个真实拓展包（Fallout、EdsMCJE、三角洲近战、CS2 刀包、Daffa's Arsenal）及坏包/随机 zip/官方 jar 误选/缺官方缓存等边界输入。
- **拓展包配件修复**：补齐拓展包配件物品定义、修复图标键错误、为缺失图标的配件（如 `scope_g36`）用 3D 轮廓生成 64×64 兜底图标；同步更新 Python 转换器 `tacz_kit/extract_core.py` / `convert_tacz.py`。
- **激光配件按原版实现**：原版 `BeamRenderer` 从**配件模型自带的 `laser_beam(_n)` 骨骼**发射激光（随 `laser_pos` 槽位骨骼变换），颜色/长度/宽度取自 display 的 `laser` 字段；导入时记录每个配件的 `laser_beam` 原点与 -Z 方向，运行时按此绘制光束；旧缓存回退使用按原版 `laser_beam` 算出的官方激光偏移。

---

## English

### Highlights: browser-local official jar import + script dependency wizard and log file
- **In-page official TaCZ jar import no longer uses the server**: `src/misc/TinyMC_tacz_import.js` builds an inline-fflate Web Worker to unzip the jar/zip, parses Bedrock models/animations (with Molang sampling), bakes gun and attachment 3D geometry, organizes sounds, generates 16×16 icons in pure JS, and writes IndexedDB cache + localStorage metadata. No local Python/Pillow/numpy required; works offline.
- **Fallback**: if the jar/zip cannot be parsed directly, the page tells the user to extract it manually and re-zip the contents (an outer folder is allowed). The browser locates the pack root (`assets/tacz` + `data/tacz`) and parses from there.
- **Import scripts**: `import_tacz_resources.py` and `import_tacz_pack.py` now check Pillow/numpy, list missing packages and ask before installing, offer a numbered source menu (1 Tsinghua, 2 Aliyun, 3 Tencent, 4 USTC, 5 official, 6 custom), stream raw pip output, and write everything to `运行日志.log` next to the script (stack dump every 10 seconds).
- **Verified**: fresh-profile page import of official `1.2.0-hotfix2`: 71 guns, 128 attachments, 405 icons, 2386 cache entries, 401/401 def textures, 0 missing, boots to title screen after reload; browser-baked AK-47 and ELCAN 4x output matches the v51 Python output.
- Addon page import still converts through the local launcher (requires Pillow/numpy in the launcher Python environment). In-page import mode still disables LAN multiplayer.
### v53 revision: in-page import asset fixes (official pack + addons)
- Fixed item icons for workbenches, ammo storage, target and ammo boxes: base `assets/tacz` textures are now resolved from the jar root, workbench tiles are cropped from the 16x16 atlas, ammo storage faces use the corrected variant regex, and block/item icons are re-rasterized from the original models.
- Refit UI textures (`refit_*.png`) and fire-mode HUD icons are now read from the jar's base assets.
- Fixed missing attachment/scope models: runtime now requests `att3d/<id>.json` from the page cache, so scopes and attachments render again and PiP/scope zoom works.
- Added the 6 rail adapters (3D mesh, texture, item icon) to browser-local conversion.
- Addon page import still converts on the local launcher (requires Pillow/numpy). Missing dependencies now fail fast with a clear message instead of silently running pip for minutes; run `import_tacz_resources.py` once to install them. Addon conversion now supports pack-defined `slot_adapters` (3D/texture/icon/recipe merged into runtime adapter tables).
- Verified with official 1.2.0-hotfix2: 71 guns, 128 attachments, 100 attachment + 6 adapter 3D models, 405 icons (0 placeholders), 2405 cache entries; runtime geoLoaded/texLoaded true for scopes/adapters; synthetic addon adapter validated.
- Fixed refit slot icons / page arrows / unload button scaling (auto-detect native 1x vs legacy 4x atlas).
- Added a "重新导入 TaCZ（官方 jar）" (re-import official jar) button in the TACZ mod settings page to rebuild the browser cache without clearing it manually.
