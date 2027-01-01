# TinyMC: Web MC with TACZ mode

**简体中文** | [English](README.en.md)

> 一个用 JavaScript 编写的《我的世界》风格网页游戏，并加入了 TACZ 模组。

> **请先看这一段**
>
> 本 README 是由 AI 写的，可能会有不准确的地方，请见谅。由于所有工作全部由 AI 完成，所以可能和原版有一些不同的地方。
>
> 本项目是 TinyMC（YYMC 网页版 Minecraft 二创整站备份 v1.0.0）的**非官方分叉 / 衍生作品**，不是 TinyMC 官方项目；TACZ 部分是 **TaCZ（Timeless and Classics Zero）的非官方网页移植**，不是 TaCZ 官方发布，与 Mojang / Microsoft 也无关联。
>
> **本项目不随包分发任何 TaCZ 原版美术素材**（模型、贴图、动画、音效、图标、封面图等）。请从 CurseForge / Modrinth 官方渠道自行下载 TaCZ 官方 jar，并使用随包脚本或游戏内导入界面导入；素材版权归原作者，遵守 CC BY-NC-ND 4.0（署名、非商业、禁止演绎）。

## 下载

- 成品包：https://aka.doubaocdn.com/s/O6V8z4uwpx
- 源码仓库包：https://aka.doubaocdn.com/s/EnAFcsMpfv

## 导入与启动

1. 解压成品包，保持所有文件在同一文件夹。
2. 运行 `python import_tacz_resources.py` 导入官方 TaCZ jar；可选运行 `python import_tacz_pack.py` 导入拓展包。两个脚本启动时会先让你选择语言 `Choose your language / 请选择语言`（默认 English；英文模式安装依赖直接使用官方 PyPI，不选第三方源）。
3. 运行 `python tinymc-lan-server.py` 启动游戏。

也可以直接启动后在游戏内「模组设置 → TACZ」中导入官方 jar（浏览器本地解压解析，离线可用）。注意：页面导入模式不支持局域网联机；需要联机请用文件夹脚本模式。

## 许可证与合规

- 本项目新增代码：**AGPL-3.0-only**，完整许可证见源码包内 `LICENSE` 与 `LICENSES/AGPL-3.0.txt`。
- TaCZ 代码：**GPL-3.0**；TaCZ 素材：**CC BY-NC-ND 4.0**，版权归原作者。
- 本项目不分发任何 TaCZ 原版素材及第三方拓展包素材；用户自行导入的内容需自行确认合法拥有并遵守相关协议。
- **禁止任何形式的商业售卖。**
- 已彻底移除两个 All Rights Reserved 第三方刀包（Knifes pack from cs2、[TACZ] DeltaForce Melee Pack）的全部移植内容。
- Minecraft 名称、贴图与音效归 Mojang Studios / Microsoft 所有；本项目是非官方粉丝作品，无官方背书。
- 详细来源与第三方说明见 `NOTICE.md`。

---

> **作者的话**：本人是初三学生，目前没有任何的精力再继续处理这个项目了，请见谅，后面不一定会有更新。
