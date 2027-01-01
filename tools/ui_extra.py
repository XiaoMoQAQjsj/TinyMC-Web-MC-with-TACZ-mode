# TinyMC 自有文案的英文翻译（原版没有对应项的部分）
# 键=中文原文，值=英文。build_langs.py 会把它并进 Languages/en_us.lang。
EXTRA = {
    # 语言名（原版 en_us 里这条是反的，会翻成 English）
    '简体中文': 'Simplified Chinese',
    # ---- 首次进入 / 用户协议 ----
    '欢迎来到 TinyMC': 'Welcome to TinyMC',
    '这是 UP 主「陌尘ya」制作的 Minecraft 粉丝二创作品，非官方、永久免费。':
        'A Minecraft fan project by 陌尘ya. Unofficial and permanently free.',
    '开始之前，请阅读并同意下面的协议。': 'Please read and accept the agreement below before you start.',
    '我已阅读并同意': 'I have read and agree to',
    '《用户协议》': 'the Terms of Use',
    '《隐私说明》': 'the Privacy Notice',
    '和': 'and',
    '同意并继续': 'Agree and Continue',
    '请先勾选「我已阅读并同意」': 'Please tick "I have read and agree" first',
    '点蓝色的名字可以查看全文': 'Tap the blue names to read the full text',
    '用户协议和隐私说明': 'Terms of Use and Privacy Notice',
    '用户协议有更新': 'The terms have been updated',
    '协议内容有调整，请重新阅读并同意后继续游戏。':
        'The agreement has changed. Please read and accept it again to continue.',
    '《用户协议》（2026 年 11 月 13 日更新）': 'Terms of Use (updated November 13, 2026)',
    '《隐私说明》': 'Privacy Notice',
    '违反的会被封号，必要时追究法律责任。': 'Violations lead to a ban and, if necessary, legal action.',
    # ---- 引导：玩家类型 ----
    '你是哪种玩家？': 'What kind of player are you?',
    '第一次玩 Minecraft': 'New to Minecraft',
    '从头教我怎么玩': 'Teach me from the start',
    '玩过 Minecraft': 'Played Minecraft before',
    '看看这个网页版有什么不一样': 'Show me what is different here',
    '这个版本我玩过': 'I know this version',
    '直接开始': 'Just let me play',
    # ---- 引导：画质 ----
    '选择画质和光影（上面就是实时画面）': 'Choose graphics and shaders (live preview above)',
    '正在测试你的设备': 'Testing your device',
    '检测到：': 'Detected: ',
    '画质': 'Graphics', '光影': 'Shaders', '设备不支持': 'Not supported on this device', '推荐': 'Recommended',
    '之后可以在 选项 → 视频设置 里改；帧率太低时会自动降低分辨率':
        'You can change this later in Options - Video Settings; resolution drops automatically if FPS is low',
    '马上就好…': 'Almost there...',
    '近处清楚、远处少': 'Sharp nearby, less detail far away',
    '均衡': 'Balanced', '大多数设备': 'Works on most devices',
    '高': 'High', '看得更远': 'See further', '极致': 'Ultra', '最远视距': 'Farthest view distance',
    '原版画面': 'Vanilla look', '柔和': 'Soft', '轻微阴影和雾': 'Light shadows and fog',
    '原版光影': 'Vanilla lighting', '阴影、水面反射': 'Shadows and water reflections',
    '增强': 'Enhanced', '更强的光影效果': 'Stronger lighting effects',
    '体积光，最吃显卡': 'Volumetric light, heaviest on the GPU',
    '未知显卡': 'Unknown GPU',
    # ---- 引导：帧率 ----
    '帧率检测': 'Framerate test',
    '正在测试你的设备能跑多少帧，找出最合适的帧率上限（约 5 秒）…':
        'Measuring how many FPS your device can do to pick the best cap (about 5 seconds)...',
    '帧率上限': 'FPS limit', '跟屏幕一样快，最耗电': 'As fast as the screen, uses the most power',
    '可能跟不上': 'May not keep up',
    '最流畅，最耗电': 'Smoothest, uses the most power',
    '很流畅，较耗电': 'Very smooth, more power',
    '流畅，省电': 'Smooth, saves power',
    '最省电，低配设备': 'Saves the most power, low-end devices',
    '之后可以在 选项 → 控制 → 触屏操作 里改；手机发热跟不上时会自动降到 60 帧':
        'Change later in Options - Controls - Touch Controls; drops to 60 FPS automatically if the phone heats up',
    '之后可以在 选项 → 视频设置 → 最大帧率 里改': 'Change later in Options - Video Settings - Max Framerate',
    # ---- 引导：设备与操作 ----
    '你用什么设备玩？': 'What are you playing on?',
    '用电脑玩': 'Computer', '键盘 + 鼠标': 'Keyboard and mouse',
    '用手机玩': 'Phone', '触屏操作（平板也选这个）': 'Touch controls (tablets too)',
    '继续：设置触控按钮': 'Continue: set up touch buttons',
    '检测到的设备': 'Detected device',
    '选错了也没关系：用手指点屏幕会自动出现触控按钮':
        'No harm if you pick wrong: touch buttons appear when you tap the screen',
    '之后可以在 选项 → 控制 → 触屏操作 里改': 'Change later in Options - Controls - Touch Controls',
    '网页里的操作': 'Controls in the browser',
    '电脑：和原版一样（WASD、鼠标、E 背包、T 聊天）；点一下画面锁定鼠标，Esc 释放':
        'Computer: same as vanilla (WASD, mouse, E inventory, T chat); click the screen to lock the mouse, Esc to release',
    '手机：左下摇杆走路，右边滑动转视角；屏幕中间是准星，右下的攻击按钮挖掘 / 攻击、使用按钮放置 / 使用':
        'Phone: joystick at the bottom left to walk, drag on the right to look; crosshair in the middle, attack button to mine/attack, use button to place/use',
    '和朋友联机': 'Play with friends',
    '多人游戏 → 创建房间，把邀请码或邀请卡片发给朋友；也可以进公开房间':
        'Multiplayer - Create Room, send the invite code or card to friends; public rooms work too',
    '房主能踢人、禁言、设成员；也可以用自己的单人存档开房间':
        'The host can kick, mute and manage members; a singleplayer world can be opened as a room',
    '存档和账号': 'Saves and account',
    '登录后存档会同步到云端，换设备接着玩；7 天没玩的云端存档会自动删除（设备上的不动）':
        'Sign in to sync saves to the cloud and continue on another device; cloud saves unused for 7 days are deleted (local ones stay)',
    '识别码能在任何设备上登录你的账号，请保密':
        'Your ID code signs in to your account on any device - keep it secret',
    '皮肤、披风、帮助': 'Skins, capes, help',
    '标题界面「皮肤和装饰」：预设皮肤、正版玩家皮肤、原创披风，签到活动的帽子、宠物和前缀':
        'Title screen "Skins & Cosmetics": preset skins, premium player skins, original capes, check-in hats, pets and prefixes',
    '按 F1 或 暂停 → 游戏说明 查看操作；物品图鉴（背包里的书本按钮）查合成方法':
        'Press F1 or Pause - Help for controls; the item guide (book button in the inventory) shows recipes',
    '这个版本有什么不一样': 'What is different in this version',
    '开始玩': 'Start Playing',
    '更新内容': "What's New", '知道了': 'Got it',
    '就这样': 'Done',
    '画质预设': 'Graphics preset',
    # ---- 情景提示 ----
    '天快黑了：怪物晚上会出现，找个地方躲起来或者造个房子':
        'Getting dark: monsters come out at night - hide or build a shelter',
    '饿了：吃点东西（选中食物，按住右键 / 按住屏幕）。饥饿值太低不能疾跑、不能回血':
        'Hungry: eat something (hold right click / hold the screen). Low hunger stops sprinting and healing',
    '血量很低：先躲开怪物，吃饱了会慢慢回血':
        'Low health: stay away from monsters and eat to heal slowly',
    '有了圆石：可以在工作台上做石镐、石剑，比木头的更好用':
        'Cobblestone: craft stone tools at a crafting table - better than wood',
    '挖到了铁：用熔炉把粗铁烧成铁锭，可以做铁工具和盔甲':
        'Iron: smelt raw iron into ingots for iron tools and armor',
    '死亡后东西会掉在原地：重生后屏幕上的标记会带你回去捡（5 分钟内）':
        'Your items stay where you died: after respawn a marker leads you back (within 5 minutes)',
    # ---- 标题 / 选项补充 ----
    '皮肤自定义…': 'Skin Customization...',
    '皮肤和披风…': 'Skins and Capes...',
    '账号…': 'Account...',
    '登录、游戏名、识别码、解锁': 'Sign in, username, ID, unlocks',
    '游戏提示：': 'Game tips: ',
    '情景提示：天黑、饥饿、血量低、第一次死亡……': 'Context tips: nightfall, hunger, low health, first death...',
    '显示字幕': 'Show Subtitles',
    '开：一分钟没有按键、鼠标、触摸就把帧率降到 30，十分钟降到 10（原版 AFK 省电逻辑）':
        'ON: after a minute without input FPS drops to 30, after ten minutes to 10 (vanilla AFK power saving)',
    '关（默认）：站着不动、挂机时和平时一样满帧':
        'OFF (default): full framerate even when idle',
    '无操作降帧：': 'AFK Framerate Drop: ',
    '云：': 'Clouds: ', '亮度：': 'Brightness: ', '界面尺寸：': 'GUI Scale: ', '全屏：': 'Fullscreen: ',
    '全屏：不支持': 'Fullscreen: not supported',
    '这个浏览器不支持网页全屏': 'This browser does not support fullscreen',
    '视角摇晃：': 'View Bobbing: ', '平滑光照：开': 'Smooth Lighting: ON',
    '复制性能报告': 'Copy Performance Report',
    '性能报告已复制到剪贴板': 'Performance report copied to the clipboard',
    '无法写入剪贴板，报告已输出到浏览器控制台': 'Could not write to the clipboard; the report was printed to the console',
    '复制最近 240 帧的帧时间、内存和设备信息': 'Copy frame times of the last 240 frames, memory and device info',
    '游戏中按 F3 + L 记录 10 秒的完整报告': 'Press F3 + L in game to record a full 10-second report',
    'AI 伙伴的设置（和它聊天按 V）': 'AI companion settings (press V to chat)',
    '遇到 bug、卡顿，或者有建议，发给我们（会附上现在的画面）':
        'Found a bug, lag or have a suggestion? Tell us (the current screen is attached)',
    '模式：': 'Mode: ', '生存 → 创造 → 旁观（也可按 F3 + F4）': 'Survival → Creative → Spectator (or F3 + F4)',
    '需要开启“允许命令”': 'Cheats must be enabled',
    '房间…': 'Room...', '邀请朋友、看在场的玩家；房主可以踢人、封禁、禁言':
        'Invite friends, see who is here; the host can kick, ban and mute',
    '游戏天数': 'Days played', '放置的方块': 'Blocks placed', '挖掘的方块': 'Blocks mined',
    '击杀的生物': 'Mobs killed', '世界种子': 'World seed',
    '极限模式死后点标题屏幕能复活': 'In hardcore, click Title Screen after death to come back',
    '基本操作': 'Basic controls', '物品栏操作': 'Inventory controls', '触屏操作': 'Touch controls',
    '生存入门': 'Survival basics', '常用配方': 'Common recipes', '玩法机制': 'Gameplay mechanics',
    '制作人员名单与致谢': 'Credits & Attribution',
    '语言': 'Language', '当前语言': 'Current language',
    '上一页': 'Previous Page', '下一页': 'Next Page', '完成': 'Done',
    # ---- 世界列表 / 创建 ----
    '创建新的世界': 'Create New World', '编辑世界': 'Edit World', '删除世界': 'Delete World',
    '模组管理': 'Mods', '没有装模组': 'no mods', '先选中一个世界': 'select a world first',
    '世界名称': 'World Name', '允许命令': 'Allow Cheats', '生成结构': 'Generate Structures',
    '奖励箱': 'Bonus Chest', '世界类型': 'World Type', '游戏模式': 'Game Mode',
    '创建世界': 'Create World', '重新创建': 'Re-create', '导入': 'Import',
    '搜索世界': 'Search worlds', '选择一个世界': 'Select a world',
    # ---- 暂停 ----
    '回到游戏': 'Back to Game', '进度': 'Advancements', '统计': 'Statistics',
    '保存并退出': 'Save and Quit to Title', '游戏说明': 'Help',
}
# ---- 用户协议 / 隐私说明正文（英文版） ----
EXTRA.update({
 '1. 本游戏是 UP 主「陌尘ya」制作的 Minecraft（我的世界）粉丝二次创作作品，不是官方产品，与 Mojang Studios、微软（Microsoft）、网易都没有关联，也没有得到他们的授权或认可。':
  '1. This game is a Minecraft fan work made by 陌尘ya. It is not an official product and is not affiliated with, endorsed by or approved by Mojang Studios, Microsoft or NetEase.',
 '2. 支持正版：Minecraft 的名称、商标和原版素材，权利都属于 Mojang Studios 和微软；游戏中保留的部分原版素材（音效、模型、方块结构等）版权归原作者所有。如果你喜欢这个游戏，请支持正版 Minecraft（Java 版、基岩版或网易中国版）。':
  '2. Support the original: the Minecraft name, trademarks and vanilla assets belong to Mojang Studios and Microsoft; the vanilla assets kept here (sounds, models, block shapes and so on) remain the property of their authors. If you enjoy this game, please buy Minecraft (Java, Bedrock or the NetEase China edition).',
 '3. 永不盈利：本游戏永久免费，没有充值、付费道具、会员和广告，我们不会以任何形式通过本游戏盈利；游戏里的饰品、披风只能通过活动、签到等免费方式获得。':
  '3. Never for profit: this game is permanently free - no top-ups, paid items, subscriptions or ads, and we make no money from it in any form. Cosmetics and capes can only be earned for free through events and check-ins.',
 '4. 配合下架：如果 Mojang Studios、微软或其他权利人认为本游戏侵犯了他们的权利并提出要求，我们会立即配合，下架游戏或删除相关内容。权利人可以通过 B站 私信 UP 主「陌尘ya」联系我们。':
  '4. Takedown: if Mojang Studios, Microsoft or another rights holder believes this game infringes their rights and asks us to, we will comply at once and take the game down or remove the content. Rights holders can reach us by messaging 陌尘ya on Bilibili.',
 '5. 游戏中的模组是参照社区模组重新制作的，原模组的名称和设计归原作者所有。':
  '5. The mods in this game are re-creations of community mods; the names and designs of the originals belong to their authors.',
 '6. 我们原创的代码、界面、披风、玩法等受著作权法保护。禁止：逆向、反编译游戏代码；抓取后未经书面许可公开或分发；搭建仿冒服务器或镜像站；使用作弊程序、改包连接我们的服务器。':
  '6. Our original code, UI, capes and gameplay are protected by copyright. You may not reverse engineer or decompile the game code, scrape and republish or redistribute it without written permission, run fake servers or mirror sites, or connect to our servers with cheats or modified clients.',
 '   违反的会被封号，必要时追究法律责任。':
  '   Violations lead to a ban and, where necessary, legal action.',
 '7. 联机时请文明游戏：不骂人、不刷屏、不破坏别人的建筑；房主可以踢人、禁言、封禁，我们也会处理举报。':
  '7. Be decent online: no abuse, no spam, do not wreck other players\' builds; hosts can kick, mute and ban, and we act on reports.',
 '8. 账号由你自己保管：个人识别码可以登录你的账号，请不要告诉别人。':
  '8. Your account is yours to keep safe: the ID code signs in to your account, so do not share it.',
 '9. 服务器可能维护或调整；云存档、房间按说明的时间清理。因不可抗力或第三方原因造成的数据损失，我们会尽力恢复但不承担责任。':
  '9. Servers may be maintained or changed; cloud saves and rooms are cleaned up as described. For data lost to force majeure or third parties we will do our best to recover it but accept no liability.',
 '10. 协议更新时会在游戏里再提示一次。问题和建议：游戏里的「反馈问题」，或 B站 私信 UP 主。':
  '10. When these terms change the game will ask you again. Questions and suggestions: use "Feedback" in game or message 陌尘ya on Bilibili.',
 '我们收集：B站 昵称、头像链接和这个游戏专用的用户编号（toyOpenId，只存加密后的值）；你的游戏名、识别码（只存加密后的值）、':
  'We collect: your Bilibili nickname, avatar link and the user id made for this game (toyOpenId, stored encrypted); your in-game name, ID code (stored encrypted),',
 '设置、皮肤和披风选择、解锁记录；云存档；进过的房间；IP 地址（防刷、限流，不长期保存）；':
  'settings, skin and cape choices, unlocks; cloud saves; rooms you joined; your IP address (anti-abuse and rate limiting, not kept long);',
 '匿名的游戏统计（帧率、设备、显卡、报错，用来改进游戏，可以在 选项 → 遥测数据 里关掉）；你主动提交的反馈和截图。':
  'anonymous game statistics (framerate, device, GPU, errors - used to improve the game and switchable in Options - Telemetry); feedback and screenshots you send us.',
 '用途：登录、联机、云存档、防止作弊和刷屏、改进游戏。不出售、不用于广告。':
  'Why: sign-in, multiplayer, cloud saves, anti-cheat and anti-spam, improving the game. Never sold, never used for ads.',
 '保存多久：云存档 7 天不玩删除；房间 30 天没人用删除；统计 180 天、反馈 365 天后删除。':
  'How long: cloud saves unused for 7 days are deleted; rooms unused for 30 days; statistics after 180 days and feedback after 365 days.',
 '删除：选项 → 账号 → 删除账号，会删掉账号、云存档和解锁记录（设备上的存档不受影响）。':
  'Deletion: Options - Account - Delete Account removes the account, cloud saves and unlocks (saves on your device are untouched).',
})

EXTRA.update({
    '模组': 'Mods', '公告': 'News', '股东名单': 'Supporters', '100% 纯手工打造': '100% hand-crafted!',
    '世界的模组': 'World Mods', '下载模组…': 'Download Mods...', '未下载': 'Not downloaded',
    '还没有模组': 'No mods yet', '正在读取模组列表…': 'Reading the mod list...',
    '核心模组，随游戏加载': 'Core mod, always loaded',
    '勾选这个世界要装的模组（可以装多个）': 'Pick the mods this world uses (more than one is fine)',
    '模组管理': 'Mods', '模组：': 'Mods: ',
    'TACZ 枪械': 'TACZ Guns',
    '枪械、配件、弹药与工作台（陌尘yaQAQ移植）': 'Guns, attachments, ammo and workbenches (ported by 陌尘yaQAQ)',
    '沉浸盔甲': 'Immersive Armors', '匠魂': "Tinkers' Construct", '农夫乐事': "Farmer's Delight",
    '幸运方块': 'Lucky Block', '连锁挖矿': 'Vein Miner', '夜视': 'Night Vision', '移动光源': 'Dynamic Lights',
})

EXTRA.update({
    '用部件和材料自己组装工具，冶炼炉熔炼金属、浇铸合金': 'Build tools from parts and materials; smelt metals and cast alloys in the smeltery',
    '种菜做饭：炉灶、厨锅、砧板和刀，几十种料理': 'Farm and cook: stove, cooking pot, cutting board and knife, dozens of dishes',
})

# 标题界面的随机标语（原版 splash）
EXTRA.update({
    '也试试 Java 版！': 'Try Java Edition too!', '100% 纯手工打造！': '100% hand-crafted!', '方块！': 'Blocks!',
    '在浏览器里运行！': 'Runs in your browser!', '无需安装！': 'No install needed!', '还有苦力怕！': 'Creepers included!',
    '挖矿与合成！': 'Mine and craft!', '平滑光照！': 'Smooth lighting!', '流动的水！': 'Flowing water!',
    '会爆炸的 TNT！': 'Explosive TNT!', '自带昼夜循环！': 'Day and night built in!', '小心岩浆！': 'Mind the lava!',
    '钻石！': 'Diamonds!', '羊毛有很多颜色！': 'Wool in every colour!',
})
