# TinyMC-TACZ LAN Edition v52 发布说明 / Release Notes

## 中文

### 本次重点：不再分发 TaCZ 美术素材 + 双模式导入
- 成品包与源码仓库删除 `mods/tacz/assets`、`mods/tacz/textures`、`mods/tacz/cover.png`；`mods/tacz/` 只保留 `code.js` / `data.js` / `mod.json` / `mountmap.json`，不再包含任何 TaCZ 原版模型、贴图、动画、音效、图标、封面。
- **方式 A：文件夹模式（支持局域网联机）**
  - 新增 `import_tacz_resources.py`：运行后输入官方 TaCZ jar 路径，转换素材到 `mods/tacz/assets`、`mods/tacz/textures` 并生成 `meta.json`。
  - 新增 `import_tacz_pack.py`：输入拓展包 jar/zip 路径，转换枪械、配件、弹药、近战刀、配方并更新 `packs.json`，可重复导入多个包。
- **方式 B：页面导入（资源保存在浏览器缓存，不写文件夹）**
  - TACZ 设置页无素材时只显示「导入官方jar」；有素材后恢复原有设置并在最底部显示「导入拓展包」。
  - 导入弹窗：文件选择 + 必须勾选「我确保我合法拥有该文件，并遵守相关协议或规定。」+ 进度/错误提示；转换在本机启动器完成，资源写入 IndexedDB（`tinymc-tacz-cache`）并自动刷新。
  - 后续启动直接读取浏览器缓存；账号界面新增「重新加载资源」按钮（清 HTTP 缓存并重载，不删导入缓存）。
  - 页面导入模式禁用局域网联机，账号改名界面「我的名字」下方显示「为保证资源相同，页面导入模组不支持局域网联机」。
- **导入校验**
  - 损坏/错误 jar 拒绝，不破坏已有缓存。
  - 非 TaCZ 官方模组：提示「请导入官方的 TaCZ 模组。」
  - 确认是官方 TaCZ 但转换失败：提示推荐版本 `1.2.0-hotfix2` 或 `1.2.0`（完整测试、枪械齐全），并给出可点击的 CurseForge 官方下载页与 Modrinth 模组平台链接。
  - 官方 jar 与拓展包放错入口会分别提示正确入口。
- **拓展包支持**
  - 同时支持枪械、配件、弹药、近战刀；包自带中/英/其他语言名称原样导入，没有翻译时保留原名。
  - 与官方/同包模型、物品重名自动加 `<命名空间>_<id>` 前缀并清理孤儿文件，不再覆盖官方 `ak47.json` / HUD / 图标。
  - 近战刀图标 16×16，动画/音效按原包 effect 精确加载，原包无音效保持静音，不再串刀；刀相关击退取消等主包修复同样对导入的刀生效。
- **旧版官方 jar**
  - 缺失图标自动补 16×16 占位图，避免启动失败；进入世界提示缺少枪械名称列表 + 省略号，并建议导入较新版本（推荐 `1.2.0-hotfix2`）。
- **兼容性测试**
  - 官方版本：`1.2.0-hotfix2`（71 枪）、`1.2.0`（71 枪）、`1.1.8-hotfix2`（55 枪，缺 16）、`1.1.8`（55 枪，缺 16）、`1.1.6-hotfix`（43 枪，缺 28）——共 5 个版本可导入启动。
  - 拓展包：DeltaForce Melee Pack 0.2.0（11 把刀）、Daffa's Arsenal 4.0.1（58 枪 / 18 配件 / 7 弹药 / 78 配方）、EdsMCJE Gunpack v1（10 枪）、Fallout 0.2.2（8 枪）。
  - 实测覆盖：页面导入、脚本导入、文件夹模式局域网开关、缓存重载、损坏 jar 拒绝、非 TaCZ 拒绝、官方导入失败推荐提示、旧版缺枪提示、全部模型/贴图/HUD 资源校验 0 缺失。

### 许可与合规
- 本仓库新增代码仍为 AGPL-3.0-only；TaCZ 代码 GPL-3.0，素材 CC BY-NC-ND 4.0。
- v52 不再分发任何 TaCZ 原版素材和第三方拓展包素材；请使用你合法拥有的官方 jar / 拓展包自行导入，并遵守原作者协议。
- 继续遵守 v51 合规清理：不分发 CS2 刀包与 DeltaForce Melee Pack 等 All Rights Reserved 刀包内容。

---

## English

### Highlights: no bundled TaCZ art assets + two import modes
- Removed `mods/tacz/assets`, `mods/tacz/textures` and `mods/tacz/cover.png` from both the release package and repository. `mods/tacz/` now only contains `code.js`, `data.js`, `mod.json`, `mountmap.json`.
- **Method A: Folder mode (LAN multiplayer supported)**
  - New `import_tacz_resources.py`: enter the official TaCZ jar path; converts assets into `mods/tacz/assets`, `mods/tacz/textures` and writes `meta.json`.
  - New `import_tacz_pack.py`: enter addon gun/melee pack jar/zip path; imports guns, attachments, ammo, melee knives and recipes into `packs.json`; repeatable.
- **Method B: In-page import (browser cache only, nothing written to folder)**
  - With no assets, TACZ settings shows only “导入官方jar”. After import, normal settings return with “导入拓展包” at the bottom.
  - Import modal requires ticking “我确保我合法拥有该文件，并遵守相关协议或规定。”; conversion runs in the local launcher; resources are stored in IndexedDB (`tinymc-tacz-cache`) and the page reloads.
  - Later launches read cache directly. Account screen adds “重新加载资源” (reloads page and clears HTTP cache, keeps import cache).
  - In-page import mode disables LAN multiplayer; the account/name screen shows a notice under “我的名字”.
- **Validation**
  - Corrupted jars are rejected without damaging existing cache.
  - Non-TaCZ official jars: “请导入官方的 TaCZ 模组。”
  - Genuine official TaCZ jar that fails conversion: recommends `1.2.0-hotfix2` / `1.2.0` (fully tested) with clickable CurseForge and Modrinth links.
- **Addon support**
  - Guns, attachments, ammo and melee knives; pack-provided zh/en/other-language names are kept, raw names used when no translation exists.
  - Model/item name collisions get a namespace prefix and orphan files are cleaned up, so official `ak47.json` / HUD / icons are never overwritten.
  - Knife icons at 16×16; sounds resolved strictly by original effect paths (silent when original pack has none); main-pack knife fixes (e.g. no knockback) apply to imported knives too.
- **Old official jars**
  - Missing icons get 16×16 placeholder PNGs; entering a world lists missing gun names with an ellipsis and recommends importing a newer version (`1.2.0-hotfix2` recommended).
- **Tested compatibility**
  - Official versions: `1.2.0-hotfix2` (71 guns), `1.2.0` (71), `1.1.8-hotfix2` (55, 16 missing), `1.1.8` (55, 16 missing), `1.1.6-hotfix` (43, 28 missing).
  - Addon samples: DeltaForce Melee Pack 0.2.0 (11 knives), Daffa's Arsenal 4.0.1 (58 guns / 18 attachments / 7 ammo / 78 recipes), EdsMCJE Gunpack v1 (10 guns), Fallout 0.2.2 (8 guns).
  - Verified: page import, script import, folder-mode LAN flag, cache reload, corrupt jar rejection, non-TaCZ rejection, official failure recommendation links, old-version missing-gun prompt, and 0 missing model/texture/HUD resources.

### License / compliance
- New code: AGPL-3.0-only. TaCZ code: GPL-3.0; TaCZ assets: CC BY-NC-ND 4.0.
- v52 no longer redistributes any original TaCZ assets or third-party addon assets. Import only files you legally own and follow their licenses.
- Continues the v51 compliance cleanup: no CS2 knife pack or DeltaForce Melee Pack (ARR) content is distributed.
