# TinyMC: Web MC with TACZ mode (v53)

English | [简体中文](README.md)

> A Minecraft-style web game built with JavaScript, with the TACZ mod included.

> **Please read this first**
>
> This README was written by AI and may contain inaccuracies; please forgive any mistakes. Since all the work was done by AI, some parts may differ from the original. Gameplay may differ from vanilla Minecraft / TaCZ, and there may be bugs. Please understand.
>
> This is an **unofficial fork / derivative work** of TinyMC (a fan-made web Minecraft project, YYMC web backup v1.0.0). It is not an official TinyMC project and is not affiliated with Mojang or Microsoft. The TACZ part is an **unofficial web port** of **TaCZ (Timeless and Classics Zero)**, not an official TaCZ release.
>
> Neither the release package nor this repository **distributes any original TaCZ art assets** (models, textures, animations, sounds, icons, cover image, etc.). `mods/tacz/` only keeps loading logic and data; download the official TaCZ jar from official channels and import it with the bundled scripts or the in-game UI.

## How to Play (Start Here)

### 0. Play online (no installation)

Don't want to install Python? Open the GitHub Pages URL directly in your browser:

**https://xiaomoqaqjsj.github.io/TinyMC_Web-MC-with-TACZ-mode/**

- The online version supports single-player only; LAN multiplayer is not available.
- On first launch, open **Mod settings → Re-import TaCZ (official jar)** in-game and choose an official TaCZ jar you legally own (1.2.0-hotfix2 recommended); assets are stored in your browser cache.
- A modern browser with WebGL2 is required. The first load downloads about 47 MB of game resources, so please wait.

### 1. Download and unzip the ready package

Open **Releases** on the right side of this repository, choose **v53**, and download:

- `TinyMC-TACZ-v53.zip` (ready-to-play package)

Keep all files in the same folder after unzipping (`index.html`, `payload.bin`, `config.js`, `tinymc-lan-server.py`, `mods/`, `Languages/`, etc. must be at the same level). Do not move `index.html` away or open it by double-clicking.

### 2. Which file to run

Install **Python 3.8+** (tick **Add Python to PATH** on Windows), open a terminal in the unzipped folder, and run:

```bash
python tinymc-lan-server.py
# macOS / Linux if python command is missing:
python3 tinymc-lan-server.py
```

The launcher detects the LAN IP, generates certificates, and starts both HTTP and HTTPS:

- HTTP default port `8780`;
- HTTPS default port `8781` (HTTP port + 1);
- the terminal prints both local and LAN addresses and opens the browser over HTTP automatically;
- closing the terminal window stops the server.

**Do not double-click `index.html`**: it is only a loader and must read `payload.bin` through the local server.

### 3. Enter the game

Open the local address printed in the terminal (the host uses `http://127.0.0.1:8780/` or the HTTPS address). The first visit asks for a name, stored in your local browser.

The first HTTPS visit warns that the certificate is not trusted (it was just generated locally); click "Continue to site". To use the phone gyroscope, open `http://<HTTP address>/tinymc-ca.crt` as printed and install/trust the root certificate once:

- Android: Settings → Security → Encryption & credentials → Install a certificate → CA certificate
- iPhone: download in Safari → Settings → General → VPN & Device Management → install → Settings → General → About → Certificate Trust Settings → enable TinyMC Local CA

### 4. Multiplayer

1. Host: enter a world → Pause menu → **Local Room** → fill invite code → **Open Room**.
2. Others: title screen → **Multiplayer** → **Refresh List** → select the host's world → **Join**; or enter the invite code directly.
3. Everyone must be on the same LAN with router "client isolation / AP isolation" disabled.
4. Page-import mode (browser-cache assets) does not support LAN multiplayer; folder-script import mode does.

### 5. Common launch options

```bash
python tinymc-lan-server.py --port 8780       # change port
python tinymc-lan-server.py --max 12          # player limit per room (default 8)
python tinymc-lan-server.py --no-open         # do not open browser automatically
python tinymc-lan-server.py --ip 192.168.1.23 # force printed LAN IP
python tinymc-lan-server.py --http            # HTTP only (phone gyroscope unavailable)
python tinymc-lan-server.py --https-port 8781 # HTTPS port (default HTTP port + 1)
```

Node.js 18+ can also run it (`node server.js`), but it is HTTP-only and only suitable for desktop debugging; use the Python launcher for phone gyroscope.

### 6. Quick Troubleshooting

| Problem | Fix |
|---|---|
| `python` not recognized | Python missing or PATH not set; reinstall and tick Add Python to PATH |
| Browser cannot open the page | Keep the terminal server running, check address/port; do not open with `file://` |
| Others cannot join | Same Wi-Fi; disable AP isolation; use `--ip` to set the LAN IP |
| Port in use | Use `--port 8781` or another port |
| TACZ settings only show "Import official jar" | No assets imported yet; see "How to Play with the Mod" below |
| Cannot use LAN multiplayer after page import | By design; use folder-script import to restore multiplayer |
| Phone support | Yes, open the host address in a mobile browser; hosting on a phone needs Termux/Python |
| Phone gyroscope does nothing | Use the HTTPS launcher and trust `tinymc-ca.crt`; HTTP is not enough |

## How to Play with the Mod

> The package does not include original TaCZ art assets, so on first launch only TACZ loading logic exists without gun models, textures, animations or sounds. Download the official TaCZ jar and import it once. After importing, all 71 official guns, attachments, ammo, workbenches, recipes and full translations are available.

### 1. Get the official TaCZ jar

Download the **Minecraft 1.20.1 Forge** build of the official TaCZ mod from an official channel:

- CurseForge: https://www.curseforge.com/minecraft/mc-mods/timeless-and-classics-zero
- Modrinth: https://modrinth.com/mod/timeless-and-classics-zero

Recommended versions: **`1.2.0-hotfix2`** (fully tested, all 71 guns) or `1.2.0`. Older versions (`1.1.8-hotfix2` / `1.1.8` / `1.1.6-hotfix`) can also be imported, but some newer guns will be missing; entering a world lists the missing guns and suggests upgrading.

### 2. Import TaCZ assets (choose one method)

#### Method A: Folder mode (recommended, keeps LAN multiplayer)

Open a terminal in the unzipped folder and run:

```bash
# 1) Import official jar: enter/paste or drag the jar path when prompted
python import_tacz_resources.py

# 2) Optional: import addon gun/melee packs jar or zip (repeatable)
python import_tacz_pack.py
```

- The scripts write converted models/textures/animations/sounds into `mods/tacz/assets` and `mods/tacz/textures`, and generate `meta.json` / `packs.json`.
- Both scripts need Python 3.8+ and Pillow, numpy. They check dependencies first; if missing, they list the missing libraries and ask whether to install. After confirmation choose a download source (Tsinghua / Aliyun / Tencent / USTC / Official / Custom); pip output is shown live and written to `运行日志.log` next to the script.
- At startup the script asks for language (`Choose your language / 请选择语言`, English default; English mode installs dependencies directly from official PyPI, Chinese mode offers the mirror menu).
- You must legally own the official jar yourself; addons support guns, attachments, ammo and melee knives. Knife sounds strictly follow the original pack; if the original has no sound it stays silent.
- Folder mode keeps full LAN multiplayer; re-run the scripts to update assets.

#### Method B: Page import mode (nothing written to the folder; stored in browser cache)

1. Start the server per "How to Play" above and open the page.
2. Go to **Options / Mod Settings → TACZ**: without assets only the "Import official jar" button is shown.
3. Select the official jar, tick **"I confirm I legally own this file and will follow the relevant agreements or regulations"**, then start importing. The official jar is unpacked and parsed locally in the browser with fflate (Web Worker), with no server involved and no local Pillow / numpy needed; it also works offline. On completion assets are written to browser IndexedDB cache and the page reloads automatically (first time takes tens of seconds depending on the device).
4. After reload TACZ settings return to normal and an "Import addon pack" button appears at the bottom; import addon packs the same way (addon packs are converted by the local launcher and require Pillow, numpy in Python).
5. If the browser cannot directly parse a jar: follow the page prompt to extract it to a folder manually, re-compress its contents into a `.zip` (outer folder may be kept), and the browser will find the mod root containing `assets/tacz` and `data/tacz` and parse it.
6. Later launches read browser cache directly without re-converting. The **Account** screen at the top right of the title screen has a "Reload resources" button (clears HTTP cache and reloads, without deleting imported cache).

Notes:

- Page import mode **disables LAN multiplayer** (different players may import different files, so assets cannot be guaranteed identical); use folder-mode scripts for multiplayer.
- Corrupted/malformed jars and non-TaCZ jars are rejected: non-TaCZ shows "Please import the official TaCZ mod."; if it is an official TaCZ jar but conversion fails, it recommends `1.2.0-hotfix2` / `1.2.0` with CurseForge and Modrinth links.
- The legal-ownership checkbox must be ticked before importing; failed imports do not damage existing cache.

### 3. Tested official versions and addon packs

| Official TaCZ version | Gun models | Missing models | Notes |
|---|---|---|---|
| 1.2.0-hotfix2 | 71 | 0 | Recommended; full page/script flow tested |
| 1.2.0 | 71 | 0 | Complete guns |
| 1.1.8-hotfix2 | 55 | 16 | Page-import tested; missing-gun prompt and upgrade suggestion |
| 1.1.8 | 55 | 16 | Same missing list |
| 1.1.6-hotfix | 43 | 28 | Usable, missing-gun prompt on world entry |

Tested addon packs: DeltaForce Melee Pack 0.2.0 (11 melee knives), Daffa's Arsenal 4.0.1 (58 guns / 18 attachments / 7 ammo / 78 recipes), EdsMCJE Gunpack v1 (10 guns), Fallout 0.2.2 (8 guns).

## How Is This Different from Typical WASM Ports Online?

Typical "WASM port / repack" projects compile the original Java or desktop program to WASM and run the whole runtime in the browser. This project is not that:

- **Not a WASM virtual-machine repack**: TinyMC itself is a pure JavaScript / HTML5 web game; the TaCZ part is also a web port reimplemented in JavaScript following the original logic, without loading Java bytecode or any WASM runtime.
- **Only reads data from the official jar**: the official TaCZ jar is used only as a source of assets you legally own—models, textures, animations, sounds and config data are imported and used by this project's JS renderer and logic, not by compiling the original Java program into the browser.
- **Adapted for web and mobile**: customizable touch buttons, multi-touch, gyroscope, per-scope sensitivity, in-scope zoom PiP, LAN multiplayer, survival crafting and gunsmith, workbenches and ammo systems are all implemented and tested specifically for the web version, and it runs in mobile browsers too.
- **No restricted assets bundled**: the repository and release packages do not distribute original TaCZ art assets; users download the jar from official channels and import it themselves.
- **Differences and limits**: because logic is reimplemented rather than running the original code directly, some details, animations or visuals may differ from the original, and bugs are possible; this is an independent web port, not an emulator or an official release.

## Technical Details

### How It Works

- **Single-file game payload**: `payload.bin` is a gzip-compressed full-page HTML; `index.html` only reads, decompresses and injects it. `payload_tool.py merge/check` splits/merges losslessly between `src/` + `payload.shell.html` and `payload.bin`.
- **LAN server**: `tinymc-lan-server.py` is a zero-dependency Python standard-library server providing HTTP/HTTPS pages (default `--port` and `--port+1` dual ports), `ws://`/`wss://` room list/invite code/signaling and WebRTC DataChannel real-time sync. Host-authoritative; guests match host world state; supports cross-dimension (Nether/End) and chunk/block/block-entity sync.
- **TACZ web port and import system**: the game keeps data logic for 71 official guns, attachments/ammo/workbenches/recipes and full translations; models, textures, animations and sounds are converted at runtime from the user's own official TaCZ jar. Folder mode calls `tacz_kit/extract_core.py` via `import_tacz_resources.py` / `import_tacz_pack.py` to write into `mods/tacz`. Page mode for the official jar unpacks and parses in the browser with an inline fflate Web Worker, decodes and resizes icons in pure JS, and writes to IndexedDB (`tinymc-tacz-cache`) with no server Python dependency. Addon page import still uses the local server `POST /api/tacz/import`. Icons are resized to 16×16; name collisions with official models get a pack prefix; missing icons in older official jars get 16×16 placeholder PNGs.
- **Full i18n**: English default (aligned with Java `en_us`), Simplified Chinese switchable; supports `.lang` and `.properties` language packs; `Languages/` contains full blank templates; imported language packs live in browser cache (IndexedDB), not in the resource folder.
- **On-demand mods**: mods live in `mods/<id>/` with `mod.json`; can be toggled per page load in create/edit world/mod menus; built-in TACZ, Tinkers' Construct, Farmer's Delight, Immersive Armor, Lucky Block etc. all have full translations.
- **Multiplayer pose sync**: local player and remote proxies share `humanoidPose()`, so guests' walking, arm swings, sneaking and gun-holding match local third-person poses.

### Repository Layout

```text
├─ index.html                 entry page (loads config.js and payload.bin)
├─ config.js                  config: experimentalCrossDim (default false), rooms
├─ payload.shell.html         packing template
├─ payload_tool.py            split / merge / self-check
├─ tinymc-lan-server.py       LAN launcher (Python 3.8+, zero dependencies)
├─ server.js                  Node.js signaling (HTTP only, debugging)
├─ import_tacz_resources.py   import official TaCZ jar (folder mode)
├─ import_tacz_pack.py        import addon gun/melee packs (folder mode)
├─ tacz_kit/                  shared converter for import scripts
├─ src/js/, src/misc/         all game source and other resources
├─ mods/tacz/                 only code.js / data.js / mod.json / mountmap.json, no art assets
├─ Languages/                 language packs and templates
├─ tools/, tests/             conversion tools and tests
├─ 使用说明.txt, 构建说明.txt
├─ User_Guide.en.txt, Build_Guide.en.txt
├─ LICENSE, NOTICE.md, LICENSES/
├─ RELEASE_NOTES_v53.md
└─ .gitignore, .gitattributes
```

Running the ready game needs at least `index.html`, `payload.bin`, `config.js`, `tinymc-lan-server.py`, `mods/`, `Languages/` etc. in the same folder.

### Run From Source

The source package has no prebuilt `payload.bin`. From the repository root:

```bash
python3 payload_tool.py merge
python3 import_tacz_resources.py /path/to/tacz-forge-1.20.1-1.2.0-hotfix2.jar
python3 import_tacz_pack.py /path/to/addon.jar   # optional
python3 tinymc-lan-server.py
```

After changing `src/js/` run `merge` again; changing only `config.js` just needs a page refresh. See `构建说明.txt` and `Build_Guide.en.txt` for more build details.

### Release Policy

The Releases page keeps a single **v53** release with the current ready package and source package; documentation updates or fixes replace assets on that same release instead of creating a new one.

- `TinyMC-TACZ-v53.zip`: ready-to-play package (no original TaCZ art assets)
- `TinyMC-TACZ-source-v53.zip`: full source package

Source is also in the repository root for direct browsing.

### License and Compliance

- New code in this project: **AGPL-3.0-only**, see `LICENSE` and `LICENSES/AGPL-3.0.txt`.
- TaCZ code: **GPL-3.0**; TaCZ assets: **CC BY-NC-ND 4.0**, copyright their authors.
- This project distributes no original TaCZ assets and no third-party addon assets in packages or repository; users are responsible for legally owning and following the licenses of what they import.
- **Commercial sale is prohibited.**
- Both All-Rights-Reserved third-party knife packs (Knifes pack from cs2, [TACZ] DeltaForce Melee Pack) were completely removed.
- Minecraft names, textures and sounds belong to Mojang Studios / Microsoft. This is an unofficial fan project with no affiliation or endorsement.
- See `NOTICE.md` for detailed origins and third-party notices.

### Known Limitations

- Browser sandboxes cannot listen on ports, so you must run the server script manually once.
- Multiplayer uses WebSocket + WebRTC and requires the same LAN with client isolation (AP isolation) disabled.
- Page import mode does not support LAN multiplayer.
- Running the server on a phone via Termux may ask for storage permission the first time.
- Features that depended on the original author's backend are unavailable locally; they are not shown and do not error.

### Changelog

Current version: **v53** (official jar page import now unpacks/parses locally in the browser; import scripts add dependency checks, source selection and logging). Full history is in `使用说明.txt`, `User_Guide.en.txt` and `RELEASE_NOTES_v53.md`.

### Credits

- TinyMC / YYMC and all upstream authors;
- TaCZ (Timeless and Classics Zero) authors and art/animation/sound contributors;
- Tinkers' Construct, Farmer's Delight, Immersive Armor, Lucky Block, Vein Miner, Night Vision, Dynamic Lights authors;
- Everyone who tested, reported bugs or translated.

---

> **A note from the author**: I am a ninth-grade student and currently have no energy left to continue working on this project. Please understand that there may not be any further updates.
