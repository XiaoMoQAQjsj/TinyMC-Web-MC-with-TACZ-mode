# 版权与第三方说明 / Copyright and Third-Party Notices

本文件不是法律意见，只是尽量把来源和许可证写清楚。

This file is not legal advice. It is a good-faith attempt to document origins and licenses.

## 1. 本项目新增的代码 / New code in this repository

Copyright (C) 2026 陌尘ya (yaQAQ) and contributors.

Licensed under the **GNU Affero General Public License v3.0 only** (`AGPL-3.0-only`).
See `LICENSE` or `LICENSES/AGPL-3.0.txt`.

## 2. TinyMC / YYMC 原项目 / Upstream TinyMC

- 上游：TinyMC（YYMC 网页版 Minecraft 二创整站备份 v1.0.0）。
- 关系：本仓库是它的**非官方衍生分支 / 分叉（unofficial fork / derivative work）**，不是官方项目。
- 说明：原项目作者、许可证状态以原项目发布页为准。如果你是该项目的作者并希望调整署名或许可证，请开 Issue。

## 3. TaCZ（Timeless and Classics Zero）

- 项目：TaCZ — Timeless and Classics Zero。
- 作者/团队：nekocrane 及 TaCZ 开发、美术、动画、音效贡献者。
- 代码许可证：**GPL-3.0**（全文：`LICENSES/GPL-3.0.txt`）。
- 素材许可证：**CC BY-NC-ND 4.0**（署名—非商业性使用—禁止演绎；全文：`LICENSES/CC-BY-NC-ND-4.0.txt`）。
- 本项目对 TaCZ 的关系：**非官方网页移植（unofficial web port）**，不是 TaCZ 官方作品，也没有得到官方背书。
- **v52 起，分发包与本仓库不再携带任何 TaCZ 原版美术素材**：`mods/tacz/assets`、`mods/tacz/textures`、`mods/tacz/cover.png` 已全部移除，`mods/tacz/` 只保留加载逻辑与数据（`code.js` / `data.js` / `mod.json` / `mountmap.json`）。
- 本仓库只提供导入/格式转换工具（`import_tacz_resources.py`、`import_tacz_pack.py`、`tacz_kit/` 与页面导入接口）：由用户使用**自己合法拥有的** TaCZ 官方 jar / 拓展包，在本机转换为网页运行所需的格式（JSON / 16×16 PNG / OGG），不对外分发转换后的素材。TaCZ 素材版权仍归原作者，使用与二次使用请遵守 CC BY-NC-ND 4.0（署名、非商业、禁止演绎）；官方 jar 请从 CurseForge / Modrinth 等官方渠道获取。
- 用户自行导入的第三方拓展包（枪包/刀包等）不在本仓库分发范围内，其版权与许可证由各自作者决定，用户需自行确认合法拥有并遵守相关协议；本项目不对导入的第三方内容主张任何权利。
- **v51 已彻底移除**以下两个 All Rights Reserved 第三方刀包的全部移植内容（模型、贴图、动画、音效、物品、配方、创造栏分类、翻译条目）：
  - **Knifes pack from cs2**（作者 Shidzuko）— https://modrinth.com/mod/knifes-pack-from-cs2
  - **[TACZ] DeltaForce Melee Pack 0.2.0**（作者 xjqsh）— https://www.curseforge.com/minecraft/mc-mods/deltaforce-melee-pack 、 https://modrinth.com/mod/deltaforce-melee-pack
- 仓库中的工具、测试与文档也不再包含这两个刀包的转换脚本、测试与截图；v52 也不再分发任何第三方拓展包素材。

参考页面：

- https://modrinth.com/mod/timeless-and-classics-zero
- https://www.curseforge.com/minecraft/mc-mods/timeless-and-classics-zero
- https://github.com/MCModderAnchor/TACZ

## 4. 许可证兼容性说明 / License compatibility

- **AGPL-3.0 与 GPL-3.0 兼容**：AGPLv3 第 13 条允许把 AGPLv3 作品与 GPLv3 作品组合成一个组合作品，组合作品整体按 AGPL-3.0 分发；因此本项目新增代码采用 AGPL-3.0-only 与 TaCZ 移植部分的 GPL-3.0 可以共存。
- **AGPL-3.0 并不会把 CC BY-NC-ND 4.0 素材“重新许可”**：TaCZ 的模型、贴图、动画、音效仍按 CC BY-NC-ND 4.0 使用，须署名、不得商用、不得对素材做改编后分发；v52 起本项目不再随包分发 TaCZ 素材，仅在用户本机把其合法拥有的官方 jar 转为网页运行所需格式。
- 其他模组各自保留原许可证（见第 5 节）；Minecraft 官方素材归 Mojang（见第 6 节）。
- 若要再分发本项目（包括修改后或放到服务器上供网络访问），请同时遵守 AGPL-3.0、GPL-3.0 与 CC BY-NC-ND 4.0 的要求。

## 5. 其他模组 / Other mods

以下模组的数据或资源可能以转换后的形式出现在本项目内置模组中，版权归各自作者：

- Tinkers' Construct / 匠魂 — MIT（以其官方发布页为准）
- Farmer's Delight / 农夫乐事 — MIT（以其官方发布页为准）
- Immersive Armor / 沉浸盔甲 — 版权归原作者，许可证以原发布页为准
- Lucky Block / 幸运方块 — 版权归原作者，许可证以原发布页为准
- VeinMiner / 连锁挖矿 — 版权归原作者，许可证以原发布页为准
- Night Vision / 夜视 — 版权归原作者，许可证以原发布页为准
- Dynamic Lights / 移动光源 — 版权归原作者，许可证以原发布页为准

如果你不希望自己的模组以这种方式被移植/分发，请开 Issue，我会尽快移除相关资源。

## 6. Minecraft

Minecraft 的名称、方块/物品贴图、音效、字体等归 **Mojang Studios / Microsoft** 所有。本项目是非官方粉丝作品，与 Mojang、Microsoft 没有关系，也没有得到其背书。本项目不销售 Minecraft 或任何官方素材。

## 7. 商业使用 / Commercial use

**禁止任何形式的商业售卖**，包括但不限于：把成品包放到付费网盘、付费整合包、收费服务器、带广告的下载站，或把本项目整体/素材单独售卖。该项同时来自 CC BY-NC-ND 4.0 的非商业条款。

## 8. 联系方式 / Contact

如果你是该仓库中某项素材的版权人，认为这里的使用不合适，请在本仓库开 Issue，说明具体文件和诉求，我会尽快处理。
