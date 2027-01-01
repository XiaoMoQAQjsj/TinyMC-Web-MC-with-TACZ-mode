# TinyMC: Web MC with TACZ mode（局域网版 v53）

**简体中文** | [English](README.en.md)

> 一个用 JavaScript 编写的《我的世界》风格网页游戏，并加入了 TACZ 模组。

> **请先看这一段**
>
> 本 README 是由 AI 写的，可能会有不准确的地方，请见谅。由于所有工作全部由 AI 完成，所以可能和原版有一些不同的地方。游戏部分可能与本家 Minecraft / TaCZ / 原版不同，也可能出现一些 bug，请谅解。
>
> 本项目是 TinyMC（YYMC 网页版 Minecraft 二创整站备份 v1.0.0）的**非官方分叉 / 衍生作品（unofficial fork / derivative work）**，不是 TinyMC 官方项目；其中的 TACZ 部分是 **TaCZ（Timeless and Classics Zero）的非官方网页移植**，不是 TaCZ 官方发布，与 Mojang / Microsoft 也无关联。
>
> 本分发包和仓库**不携带任何 TaCZ 原版美术素材**（枪械/刀/配件的模型、贴图、动画、音效、图标、封面图等），`mods/tacz/` 只保留加载逻辑与数据；请从官方渠道自行下载 TaCZ 官方 jar，再用随包脚本或游戏内界面导入。

## 怎么玩（先看这里）

### 0. 在线直接玩（免安装）

不想装 Python？直接打开 GitHub Pages 地址就能在浏览器里玩：

**https://xiaomoqaqjsj.github.io/TinyMC_Web-MC-with-TACZ-mode/**

- 在线版只支持单机，不支持局域网联机；
- 首次进入后，在游戏内 **模组设置 → 重新导入 TaCZ（官方 jar）** 选择你自己合法拥有的官方 TaCZ jar（推荐 1.2.0-hotfix2）即可，资源会保存在浏览器缓存中；
- 需要支持 WebGL2 的现代浏览器，首次加载约 47 MB 游戏资源，请耐心等待。


### 1. 下载成品包并解压

打开本仓库右侧的 **Releases**，选择 **v53**，下载成品包：

- `TinyMC-TACZ-成品包-v53.zip`

解压后保持所有文件在同一个文件夹里（`index.html`、`payload.bin`、`config.js`、`tinymc-lan-server.py`、`mods/`、`Languages/` 等必须在同一层）。不要单独把 `index.html` 挪走，也不要双击它直接打开。

### 2. 运行哪个文件

安装 **Python 3.8+**（Windows 安装时勾选 **Add Python to PATH**），在解压目录打开终端运行：

```bash
python tinymc-lan-server.py
# macOS / Linux 若没有 python 命令：
python3 tinymc-lan-server.py
```

启动器会自己探测局域网 IP、生成证书，并同时开启 HTTP 和 HTTPS：

- HTTP 默认端口 `8780`；
- HTTPS 默认端口 `8781`（HTTP 端口 + 1）；
- 终端会打印本机和局域网两套地址，并自动用 HTTP 打开浏览器；
- 关闭终端窗口即停止服务器。

**不要双击 `index.html`**：它只是加载器，必须通过本地服务器读取 `payload.bin`。

### 3. 进入游戏

浏览器打开终端打印的本机地址（房主自己用 `http://127.0.0.1:8780/` 或 HTTPS 地址）即可进入。第一次进入会让你起名字，名字存在本机浏览器里。

用 HTTPS 第一次打开会提示证书不受信任（证书是本机刚生成的），点「继续访问」即可。手机要用陀螺仪时，按终端提示打开 `http://<HTTP地址>/tinymc-ca.crt` 安装并信任一次根证书：

- Android：设置 → 安全 → 加密与凭据 → 安装证书 → CA 证书
- iPhone：Safari 下载 → 设置 → 通用 → VPN 与设备管理 安装 → 再到「关于本机 → 证书信任设置」打开 TinyMC Local CA

### 4. 联机

1. 房主：进入存档 → 暂停菜单 → **本地房间** → 填邀请码 → **开房间**。
2. 其他人：标题界面 → **多人游戏** → **刷新列表** → 选“房主的世界”加入；也可直接输入邀请码。
3. 所有人必须在同一局域网，路由器关闭“客户端隔离 / AP 隔离”。
4. 页面导入模式（浏览器缓存素材）不支持局域网联机；文件夹脚本导入模式支持。

### 5. 常用启动参数

```bash
python tinymc-lan-server.py --port 8780       # 换端口
python tinymc-lan-server.py --max 12          # 房间人数上限（默认 8）
python tinymc-lan-server.py --no-open         # 不自动开浏览器
python tinymc-lan-server.py --ip 192.168.1.23 # 强制指定打印的局域网 IP
python tinymc-lan-server.py --http            # 只用 HTTP（不开 HTTPS；手机陀螺仪不可用）
python tinymc-lan-server.py --https-port 8781 # 指定 HTTPS 端口（默认 HTTP 端口 + 1）
```

Node.js 18+ 也能启动（`node server.js`），但只有 HTTP，只适合电脑调试；手机陀螺仪请用 Python 启动器。

### 6. 常见问题速查

| 现象 | 解决 |
|---|---|
| 提示找不到 `python` | 没装 Python 或没勾 PATH，重装并勾选 Add Python to PATH |
| 浏览器打不开页面 | 确认终端里的服务器还开着，核对地址和端口；不要用 `file://` 打开 |
| 别人进不来 | 同一 Wi-Fi；关 AP 隔离；用 `--ip` 指定正确的局域网 IP |
| 端口被占用 | `--port 8781` 或换别的端口 |
| TACZ 设置里只有「导入官方jar」 | 还没有导入素材；看下面的「如何游玩模组」 |
| 页面导入后不能联机 | 设计如此；改用文件夹脚本导入即可恢复联机 |
| 手机能用吗 | 能，手机浏览器打开房主地址即可；手机当房主要 Termux/Python 环境 |
| 手机陀螺仪没反应 | 必须改用终端打印的 HTTPS 地址并安装信任 `tinymc-ca.crt`；HTTP 不行 |

## 如何游玩模组

> 分发包不包含 TaCZ 原版美术素材，所以第一次启动时只有 TACZ 加载逻辑，没有枪械模型、贴图、动画和音效。需要你自己准备官方 TaCZ jar 并导入一次。导入完成后即可正常游玩 71 把官方枪、配件、弹药、工作台、配方和完整翻译。

### 1. 先准备 TaCZ 官方 jar

从官方渠道下载 **Minecraft 1.20.1 Forge** 版本的 TaCZ 官方模组 jar：

- CurseForge：https://www.curseforge.com/minecraft/mc-mods/timeless-and-classics-zero
- Modrinth：https://modrinth.com/mod/timeless-and-classics-zero

推荐版本：**`1.2.0-hotfix2`**（已完整测试，71 把枪齐全）或 `1.2.0`。旧版本（1.1.8-hotfix2 / 1.1.8 / 1.1.6-hotfix）也可以导入，但会缺少部分新枪，进入世界时会提示缺少哪些枪并建议导入较新版本。

### 2. 导入 TaCZ 素材（二选一）

#### 方式 A：文件夹模式（推荐，支持局域网联机）

在解压目录打开终端，依次运行：

```bash
# 1) 导入官方 jar：按提示粘贴/拖入 jar 路径
python import_tacz_resources.py

# 2) 可选：导入拓展包/枪包 jar 或 zip（可重复运行，导入多个）
python import_tacz_pack.py
```

- 脚本会把转换后的模型/贴图/动画/音效写入 `mods/tacz/assets` 与 `mods/tacz/textures`，并生成 `meta.json` / `packs.json`。
- 两个脚本依赖 Python 3.8+ 以及 Pillow、numpy。运行时会先检查依赖，缺失时列出缺少的库并询问是否安装；确认后可选择下载源（清华 / 阿里云 / 腾讯云 / 中科大 / 官方 / 自定义），安装过程实时显示 pip 原始日志，并写入脚本同目录的 `运行日志.log`。
- 启动脚本时会先让你选择语言（`Choose your language / 请选择语言`，默认 English；英文模式安装依赖直接走官方 PyPI，中文模式提供国内源菜单）。
- 官方 jar 需要你自行合法拥有；拓展包支持枪械、配件、弹药、近战刀，刀音效严格按原包配置，原包没有音效的保持静音。
- 文件夹模式保留完整局域网联机功能；之后想更新素材，重新运行脚本即可。

#### 方式 B：页面导入模式（不写文件夹，资源保存在浏览器缓存）

1. 按上面的「怎么玩」启动服务器并打开页面。
2. 进入 **选项 / 模组设置 → TACZ**：没有素材时这里只有「导入官方jar」按钮。
3. 选择官方 jar，**勾选“我确保我合法拥有该文件，并遵守相关协议或规定。”**，点开始导入。官方 jar 会在浏览器本地用 fflate（Web Worker）直接解压并解析，不经过服务端，无需本机安装 Pillow / numpy，断网也能导入；完成后写入浏览器 IndexedDB 缓存并自动刷新（首次约几十秒，取决于设备）。
4. 刷新后 TACZ 设置恢复正常，最底部出现「导入拓展包」按钮；用同样方式导入拓展包（拓展包由本机启动器转换，需要 Python 有 Pillow、numpy）。
5. 如果浏览器无法直接解析某个 jar：按页面提示先把文件手动解压成文件夹，再重新压缩成 `.zip`（可以保留外层文件夹），浏览器会自动找到 `assets/tacz` 与 `data/tacz` 所在的模组根目录再解析。
6. 之后启动直接读取浏览器缓存，不再重复转换。标题界面右上角 **账号** 里有「重新加载资源」按钮（清 HTTP 缓存并重载，不删除导入缓存）。

注意：

- 页面导入模式**禁用局域网联机**（不同玩家导入的文件可能不同，无法保证资源一致）；需要联机请用文件夹模式脚本。
- 损坏/格式错误的 jar、非 TaCZ 模组的 jar 会被拒绝：非本模组提示「请导入官方的 TaCZ 模组。」；确认是官方 TaCZ 但转换失败时会提示推荐版本 `1.2.0-hotfix2` / `1.2.0`，并给出 CurseForge 与 Modrinth 链接。
- 导入界面必须勾选合法拥有确认框才能开始；导入失败不会破坏已有缓存。

### 3. 已测试的官方版本与拓展包

| 官方 TaCZ 版本 | 枪械模型 | 缺失模型 | 说明 |
|---|---|---|---|
| 1.2.0-hotfix2 | 71 | 0 | 推荐，页面/脚本全流程实测 |
| 1.2.0 | 71 | 0 | 枪械齐全 |
| 1.1.8-hotfix2 | 55 | 16 | 页面导入实测；进入世界提示缺枪并建议升级 |
| 1.1.8 | 55 | 16 | 同上缺失列表 |
| 1.1.6-hotfix | 43 | 28 | 可用，进入世界提示缺枪 |

已测试的拓展包：DeltaForce Melee Pack 0.2.0（11 把近战刀）、Daffa's Arsenal 4.0.1（58 枪 / 18 配件 / 7 弹药 / 78 配方）、EdsMCJE Gunpack v1（10 枪）、Fallout 0.2.2（8 枪）。

## 和网上那些 WASM 直接搬运版有什么不同？

网上常见的“WASM 搬运 / 移植”通常是把原版 Java 或桌面程序编译成 WASM，再把整套运行时塞进浏览器里跑。本项目不是这种做法：

- **不是 WASM 虚拟机搬运**：TinyMC 本身是纯 JavaScript / HTML5 网页游戏；TaCZ 部分也是用 JavaScript 按原版逻辑重新实现的网页移植，不加载原版 Java 字节码，也不依赖 WASM 运行时。
- **只从官方 jar 读取数据**：官方 TaCZ jar 只作为你合法拥有的素材来源，用来导入模型、贴图、动画、音效和配置数据，由项目自己的 JS 渲染器和逻辑使用；不是把原版 Java 程序整体编译后搬进浏览器。
- **为网页和手机做了适配**：包括触屏按钮自定义、多点触控、陀螺仪、分倍镜灵敏度、镜内放大 PiP、局域网联机、生存模式制作与改枪、工作台、弹药系统等，都是针对网页版单独实现和测试的，在手机浏览器上也能跑。
- **不携带受限素材**：不在仓库和发布包里分发 TaCZ 原版美术素材，由用户自己从官方渠道下载 jar 并导入，规避版权分发问题。
- **区别与限制**：因为逻辑是重新实现而不是直接运行原版代码，所以个别细节、动画或观感可能与原版有差异，也可能有 bug；这是独立网页移植，不是模拟器，也不是官方版本。

## 技术详情

### 主要实现原理

- **单文件游戏载荷**：`payload.bin` 是 gzip 压缩的整页 HTML，`index.html` 只负责读取解压并写入页面；源码用 `payload_tool.py` 在 `src/` + `payload.shell.html` 与 `payload.bin` 之间无损拆分/合并（`python payload_tool.py merge`）。
- **局域网服务器**：`tinymc-lan-server.py` 是 Python 标准库零依赖服务器，同时提供 HTTP/HTTPS 页面（默认 `--port` 与 `--port+1` 双端口）、`ws://`/`wss://` 房间列表/邀请码/信令与 WebRTC DataChannel 实时同步；房主权威，客人与房主世界状态一致，支持跨维度（下界/末地）与区块/方块/方块实体同步。
- **TACZ 网页移植与导入系统**：游戏本体保留 71 把官方枪的数据逻辑、配件/弹药/工作台/配方及全量翻译；模型、贴图、动画、音效在运行时由用户自己的官方 TaCZ jar 转换而来。文件夹模式由 `import_tacz_resources.py` / `import_tacz_pack.py` 调 `tacz_kit/extract_core.py` 写入 `mods/tacz`；官方 jar 的页面模式在浏览器本地用 fflate Web Worker 解压并解析转换、纯 JS 解码缩图标后写入 IndexedDB（`tinymc-tacz-cache`），不依赖服务端 Python；拓展包页面导入仍由本地服务器 `POST /api/tacz/import` 转换后写入缓存。图标统一缩到 16×16；拓展包与官方模型重名时自动加包前缀；旧版官方 jar 缺失图标用 16×16 占位图兜底。
- **完整多语言**：默认英文（与原版 Java `en_us` 对齐），可切简体中文；支持 `.lang` 与 `.properties` 语言包，`Languages/` 下提供全量空值模板，导入的语言包保存在浏览器缓存（IndexedDB），不写入资源目录。
- **模组按需加载**：模组放在 `mods/<id>/`（含 `mod.json`），创建存档/编辑世界/模组菜单可逐个勾选；取消勾选后本次页面不加载该模组；内置 TACZ、匠魂、农夫乐事、沉浸盔甲、幸运方块等均为全量翻译。
- **联机动作同步**：本地玩家与联机替身共用同一套 `humanoidPose()` 姿态公式，客人的走路、挥臂、潜行、持枪姿势与本地第三人称一致。

### 文件结构

```text
├─ index.html                 启动页（加载 config.js 和 payload.bin）
├─ config.js                  配置：experimentalCrossDim（默认 false）、rooms
├─ payload.shell.html         打包模板
├─ payload_tool.py            拆分 / 合并 / 自检
├─ tinymc-lan-server.py       局域网启动器（Python 3.8+，零依赖）
├─ server.js                  Node.js 联机信令（仅 HTTP，调试用）
├─ import_tacz_resources.py   导入官方 TaCZ jar（文件夹模式）
├─ import_tacz_pack.py        导入拓展包/枪包（文件夹模式）
├─ tacz_kit/                  导入脚本共用转换器
├─ src/js/, src/misc/         全部游戏源码与其他资源
├─ mods/tacz/                 只有 code.js / data.js / mod.json / mountmap.json，无美术素材
├─ Languages/                 语言包与模板
├─ tools/, tests/             转换工具与测试
├─ 使用说明.txt, 构建说明.txt
├─ User_Guide.en.txt, Build_Guide.en.txt
├─ LICENSE, NOTICE.md, LICENSES/
├─ RELEASE_NOTES_v53.md
└─ .gitignore, .gitattributes
```

搭建/运行成品时至少需要 `index.html`、`payload.bin`、`config.js`、`tinymc-lan-server.py`、`mods/`、`Languages/` 等在同一文件夹。

### 从源码运行

源码包不包含打包好的 `payload.bin`。在仓库根目录执行：

```bash
python3 payload_tool.py merge
python3 import_tacz_resources.py /path/to/tacz-forge-1.20.1-1.2.0-hotfix2.jar
python3 import_tacz_pack.py /path/to/addon.jar   # 可选
python3 tinymc-lan-server.py
```

改 `src/js/` 后需要重新 `merge`；只改 `config.js` 刷新页面即可。更详细的构建说明见 `构建说明.txt` 和 `Build_Guide.en.txt`。

### Release 策略

Release 页面只保留一个 **v53** 发布，附件包含当前成品包与源码包；更新文档或修复时直接替换该 Release 的附件，不再新建重复 Release。

- `TinyMC-TACZ-v53.zip`：可直接运行的成品包（不含 TaCZ 原版美术素材）
- `TinyMC-TACZ-source-v53.zip`：完整源码包

源码同时也在本仓库根目录，可直接查看。

### 许可证与合规

- 本项目新增代码：**AGPL-3.0-only**，见 `LICENSE` 与 `LICENSES/AGPL-3.0.txt`。
- TaCZ 代码：**GPL-3.0**；TaCZ 素材：**CC BY-NC-ND 4.0**，版权归原作者所有。
- 本项目不随包或随仓库分发任何 TaCZ 原版素材及第三方拓展包素材；用户自行导入的内容需自行确认合法拥有并遵守相关协议。
- **禁止任何形式的商业售卖。**
- 已彻底移除两个 All Rights Reserved 第三方刀包（Knifes pack from cs2、[TACZ] DeltaForce Melee Pack）的全部移植内容。
- Minecraft 名称、贴图与音效归 Mojang Studios / Microsoft 所有；本项目是非官方粉丝作品，无关联、无背书。
- 详细来源与第三方说明见 `NOTICE.md`。

### 已知限制

- 浏览器沙箱不能监听端口，必须手动运行一次服务器脚本。
- 联机走 WebSocket + WebRTC，需要同一局域网且路由器未开启客户端隔离（AP isolation）。
- 页面导入模式不支持局域网联机。
- 手机端用 Termux 跑服务器时第一次可能询问存储权限。
- 部分需要原作者后端的功能在本地不可用，本地不会显示也不会报错。

### 更新日志

当前版本：**v53**（官方 jar 页面导入改为浏览器本地解压解析；导入脚本加入依赖检查、源选择和日志）。完整历史更新见 `使用说明.txt`、`User_Guide.en.txt` 以及 `RELEASE_NOTES_v53.md`。

### 致谢

- TinyMC / YYMC 及所有上游作者；
- TaCZ（Timeless and Classics Zero）作者与美术/动画/音效贡献者；
- 匠魂、农夫乐事、沉浸盔甲、幸运方块、连锁挖矿、夜视、移动光源等内置模组作者；
- 所有测试、反馈问题和参与翻译的人。

---

> **作者的话**：本人是初三学生，目前没有任何的精力再继续处理这个项目了，请见谅，后面不一定会有更新。
