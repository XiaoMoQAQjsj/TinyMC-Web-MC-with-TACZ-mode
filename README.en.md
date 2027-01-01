# TinyMC: Web MC with TACZ mode (v53)

English | [简体中文](README.md)

> A Minecraft-style web game built with JavaScript, with the TACZ mod included.

> **Please read this first**
>
> This README was written by AI and may contain inaccuracies; please forgive any mistakes. Since all the work was done by AI, some parts may differ from the original. Gameplay may differ from vanilla Minecraft / TaCZ, and there may be bugs. Please understand.
>
> This is an **unofficial fork / derivative work** of TinyMC (a fan-made web Minecraft project, YYMC web backup v1.0.0). It is not an official TinyMC project and is not affiliated with Mojang or Microsoft. The TACZ part is an **unofficial web port** of **TaCZ (Timeless and Classics Zero)**, not an official TaCZ release.
>
> **Starting from v52, neither the release package nor this repository contains any original TaCZ art assets** (models, textures, animations, sounds, icons, cover image, etc.). `mods/tacz/` only keeps loading logic and data. Users must download the official TaCZ jar from official channels themselves and import it with the bundled scripts or the in-game UI. Once imported, the result is the same as previous versions.

> **v53 highlights**: in-page import of the official TaCZ jar now unpacks and parses entirely in the browser (fflate Web Worker; no server/Pillow/numpy; works offline). Import scripts now check dependencies, offer a numbered mirror menu (Tsinghua / Aliyun / Tencent / USTC / official / custom) with live pip output, and write `运行日志.log` next to the script.

## Quick Start

### 0. Get the official TaCZ jar

Download the **Minecraft 1.20.1 Forge** build of the official TaCZ mod from an official channel:

- CurseForge: https://www.curseforge.com/minecraft/mc-mods/timeless-and-classics-zero
- Modrinth: https://modrinth.com/mod/timeless-and-classics-zero

Recommended versions: **`1.2.0-hotfix2`** (fully tested, all 71 guns) or `1.2.0` (also complete). Older versions (`1.1.8-hotfix2`, `1.1.8`, `1.1.6-hotfix`) can also be imported, but they lack newer guns; when entering a world, the game lists the missing guns and suggests importing a newer version.

### 1. Download the ready-to-play package

Open **Releases** on the right side of this repository, select **v53**, and download only:

- `TinyMC-TACZ-成品包-v53.zip`

Do **not** download `Source code (zip)`. The source code is in the repository root; there is no combined “final bundle”.

### 2. Unzip

Keep all files in the same folder:

```text
TinyMC-TACZ-成品包-v53/
├─ index.html
├─ payload.bin
├─ tinymc-lan-server.py
├─ import_tacz_resources.py   ← import official jar (folder mode)
├─ import_tacz_pack.py        ← import addon gun/melee packs (folder mode)
├─ tacz_kit/                  ← shared converter used by the scripts
├─ mods/tacz/                 ← only code.js / data.js / mod.json / mountmap.json, no art assets
├─ Languages/
├─ 使用说明.txt
└─ ...
```

Seeing no assets under `mods/tacz/` on first launch is normal: the TACZ settings page will only show the “导入官方jar” (Import official jar) button until you import.

### 3. Import TaCZ assets (choose one method)

#### Method A: Folder mode (recommended, keeps LAN multiplayer)

Open a terminal in the unzipped folder and run:

```bash
# 1) Import the official jar: enter/paste the path to tacz-forge-1.20.1-1.2.0-hotfix2.jar
python import_tacz_resources.py

# 2) Optional: import addon gun/melee pack jars or zips (repeatable)
python import_tacz_pack.py
```

- The scripts convert and write assets into `mods/tacz/assets` and `mods/tacz/textures`, plus `meta.json` / `packs.json`.
- Requires Python 3.8+ and Pillow / numpy (the script tries to `pip install` them if missing). You must legally own the official jar you import.
- Addons support **guns, attachments, ammo and melee weapons (knives)**. Names from the pack's own zh/en/other language files are preserved; if no translation exists, the original name is kept. Knife sounds strictly follow the pack's original effect paths; knives with no original sound stay silent.
- Folder mode keeps full LAN multiplayer. Re-run the scripts to update assets.

#### Method B: In-page import (stored in browser cache, nothing written to the folder)

1. Start the server normally (next step) and open the page.
2. Go to **Options / Mod settings → TACZ**: without assets, only the **“导入官方jar” (Import official jar)** button is shown.
3. Choose the official jar, tick **“我确保我合法拥有该文件，并遵守相关协议或规定。”** (I confirm I legally own this file and comply with relevant licenses/rules), then start importing. Conversion runs in the local launcher; the converted bundle is stored in browser IndexedDB and the page reloads automatically. The import dialog shows two progress bars — **Decompressing** first, then **Importing x/x** updated as files are written — and its labels follow the in-game language (Chinese/English). After reload, TACZ settings return to normal and an **“导入拓展包” (Import addon pack)** button appears at the bottom.
4. Import addons the same way: click “导入拓展包” → pick a jar/zip → tick the confirmation → auto reload.
5. Later launches read the browser cache directly without re-converting. The **Account** screen now has a **“重新加载资源” (Reload resources)** button (clears HTTP cache and reloads; does **not** delete import cache). Under “My name” it shows: **为保证资源相同，页面导入模组不支持局域网联机** (page-imported mods cannot be used for LAN multiplayer to keep assets identical).

Notes:
- In-page import mode **disables LAN multiplayer** (different players may import different files). Use folder-mode scripts for multiplayer.
- Corrupted jars and non-TaCZ mod jars are rejected: non-TaCZ jars show **“请导入官方的 TaCZ 模组。”** (Please import the official TaCZ mod). If it is a genuine official TaCZ jar but conversion fails, the UI recommends `1.2.0-hotfix2` / `1.2.0` and provides clickable CurseForge and Modrinth links.
- The legal-ownership checkbox must be ticked before importing; a failed import does not damage existing cache.

### 4. Start (HTTP + HTTPS enabled together by default)

Install **Python 3.8+** (on Windows tick **Add Python to PATH**), open a terminal in the folder, and run:

```bash
python tinymc-lan-server.py
# macOS / Linux:
python3 tinymc-lan-server.py
```

The launcher picks a LAN IP, generates a local self-signed certificate under `tinymc-certs/`, and listens on **both HTTP and HTTPS**: HTTP uses `--port` (default 8780) and HTTPS uses `--https-port` (default HTTP port + 1, i.e. 8781). It prints both sets of addresses, such as `http://127.0.0.1:8780`, `https://127.0.0.1:8781`, `http://192.168.x.x:8780`, and `https://192.168.x.x:8781`, and opens the browser over HTTP. HTTP and HTTPS share the same room list and signaling, so players on either can join the same room. If HTTPS cannot start, HTTP keeps working and the launcher does not exit.

- The first HTTPS visit warns about the self-signed certificate; click “Advanced → Proceed”.
- **Phone gyroscope**: open `http://<HTTP address>/tinymc-ca.crt` as printed to install/trust the local root CA (Android: Settings → Security → Encryption & credentials → Install a certificate → CA certificate; iPhone: download in Safari → Settings → General → VPN & Device Management → install → Settings → General → About → Certificate Trust Settings → enable TinyMC Local CA). Gyroscope cannot be authorized over HTTP.
- Legacy HTTP-only mode: add `--http` (HTTPS off, phone gyroscope unavailable).
- Custom HTTPS port: add `--https-port 8781`.

Do not double-click `index.html`; it is only a loader and must read `payload.bin` through the local server.

### 5. Multiplayer

1. Host: enter a world → Pause menu → **Local Room** → fill invite code → **Open Room**.
2. Others: title screen → **Multiplayer** → **Refresh List** → select the host's world → **Join**; or enter the invite code directly.
3. Everyone must be on the same LAN with router “client isolation / AP isolation” disabled.
4. In-page import mode (browser-cache assets) does not support LAN multiplayer; folder-mode script import does.

### 6. Common launch options

```bash
python tinymc-lan-server.py --port 8780
python tinymc-lan-server.py --max 12
python tinymc-lan-server.py --no-open
python tinymc-lan-server.py --ip 192.168.1.23
python tinymc-lan-server.py --http
python tinymc-lan-server.py --https-port 8781
```

### 7. Troubleshooting

| Problem | Fix |
|---|---|
| TACZ settings only show “导入官方jar” | No assets imported yet; import the official jar with scripts or the page |
| “请导入官方的 TaCZ 模组。” | Wrong jar selected; choose the official TaCZ mod (not an addon or another mod) |
| Import failed with recommended versions | Genuine TaCZ jar but conversion failed; use 1.2.0-hotfix2 or 1.2.0 (links shown in the message) |
| Missing guns message when entering a world | Old official jar lacks guns; re-import using 1.2.0-hotfix2 or 1.2.0 |
| Cannot use LAN multiplayer after in-page import | By design; switch to folder-mode scripts to restore multiplayer |
| Addon has no knives / missing guns | Confirm the addon actually contains them; both script and page import support guns, attachments, ammo and melee knives |
| `python` not recognized | Python missing or PATH not set; reinstall and tick Add Python to PATH |
| Browser cannot open the page | Keep the terminal server running; check address/port |
| Others cannot join | Same Wi-Fi; disable AP isolation; use `--ip` to set the LAN IP |
| Port in use | Use `--port 8781` or another port |
| Phone support | Yes, open the host address in a mobile browser; hosting on a phone needs Termux/Python |
| Phone gyroscope does nothing | Use the HTTPS launcher and trust `tinymc-ca.crt`; HTTP is not enough |

## How It Works

- **Single-file payload**: `payload.bin` is a gzip-compressed full-page HTML loaded by `index.html`. `payload_tool.py merge/check` builds and verifies it from `src/` + `payload.shell.html`.
- **LAN server**: `tinymc-lan-server.py` is a zero-dependency Python HTTPS server with room list, invite codes, WebSocket signaling and WebRTC DataChannel sync; host-authoritative, supports cross-dimension (Nether/End), chunk/block/block-entity sync.
- **TACZ port + v52 import system**: the game keeps data logic for 71 official guns, attachments/ammo/workbenches/recipes and full translations. Models, textures, animations and sounds are converted at runtime from the user's own official TaCZ jar. Folder mode: `import_tacz_resources.py` / `import_tacz_pack.py` call `tacz_kit/extract_core.py` and write into `mods/tacz`. Page mode for the official jar (v53+): the browser itself unpacks and parses it locally with an inline fflate Web Worker, bakes models/animations/attachments, decodes and resizes icons in pure JS, and writes everything into IndexedDB (`tinymc-tacz-cache`) — no server Python, Pillow or numpy needed, works offline. Addon page import still uses the local server `POST /api/tacz/import`. The server injects blob URL mappings on boot. Icons are resized to 16×16; addon model name collisions get a namespace prefix so official guns are never overwritten; missing icons in older official jars get 16×16 placeholder PNGs.
- **i18n**: English default (aligned with Java `en_us`), Simplified Chinese switchable, `.lang` and `.properties` language packs; `Languages/` contains empty templates; imported language packs live in browser cache (IndexedDB).
- **On-demand mods**: mods live in `mods/<id>/` with `mod.json`; creation/edit/mod menus can toggle them per page load.
- **Multiplayer pose sync**: local player and remote proxies share `humanoidPose()` so walking, arm swing, sneaking and gun holding match.

## Repository Layout

```text
├─ index.html
├─ config.js
├─ payload.shell.html
├─ payload_tool.py
├─ tinymc-lan-server.py
├─ server.js
├─ import_tacz_resources.py
├─ import_tacz_pack.py
├─ tacz_kit/                   # convert_tacz.py, tacz_model.py, tacz_anim.py, extract_core.py
├─ src/js/, src/misc/
├─ mods/tacz/                  # logic/data only: code.js, data.js, mod.json, mountmap.json
├─ Languages/
├─ tools/, tests/
├─ 使用说明.txt, 构建说明.txt
├─ LICENSE, NOTICE.md, LICENSES/
├─ RELEASE_NOTES_v53.md
└─ .gitignore, .gitattributes
```

## Run / Build From Source

`payload.bin` is a build artifact and is not committed. From the repository root:

```bash
python payload_tool.py merge
python import_tacz_resources.py /path/to/tacz-forge-1.20.1-1.2.0-hotfix2.jar
python import_tacz_pack.py /path/to/addon.jar   # optional
python tinymc-lan-server.py
```

`merge` rebuilds `payload.bin`; the import scripts fill `mods/tacz/`; then start the launcher.

## Tested Versions

| TaCZ official version | Gun models | Missing models | Notes |
|---|---|---|---|
| 1.2.0-hotfix2 | 71 | 0 | Recommended; full page/script flow tested |
| 1.2.0 | 71 | 0 | Complete guns |
| 1.1.8-hotfix2 | 55 | 16 | Page-import tested; missing-gun prompt lists 16 guns |
| 1.1.8 | 55 | 16 | Same missing list |
| 1.1.6-hotfix | 43 | 28 | Usable, shows missing-gun prompt |

Addon samples tested: DeltaForce Melee Pack 0.2.0 (11 knives), Daffa's Arsenal 4.0.1 (58 guns / 18 attachments / 7 ammo / 78 recipes), EdsMCJE Gunpack v1 (10 guns), Fallout 0.2.2 (8 guns).

## Release Policy

Releases contain **only the ready-to-play package**:

- `TinyMC-TACZ-成品包-v53.zip` (contains no original TaCZ art assets; users import their own official jar)

Source is in the repository root. There is no combined source + binary archive.

## License

- New code added by this project: **AGPL-3.0-only**, see `LICENSE` and `LICENSES/AGPL-3.0.txt`.
- TaCZ code: **GPL-3.0** (`LICENSES/GPL-3.0.txt`); TaCZ assets: **CC BY-NC-ND 4.0** (`LICENSES/CC-BY-NC-ND-4.0.txt`), copyright their authors. **v52 no longer distributes any original TaCZ assets**; only import/format-conversion tooling and data logic are included. Users must obtain the TaCZ jar from official channels and follow its licenses themselves.
- AGPL-3.0 and GPL-3.0 are compatible (AGPLv3 section 13); this project does not relicense TaCZ assets.
- **Commercial sale is prohibited.**
- v51 removed both All-Rights-Reserved knife packs — **Knifes pack from cs2 (Shidzuko)** and **[TACZ] DeltaForce Melee Pack (xjqsh)** — completely; v52 also distributes no third-party addon assets, since users import their own.
- Tinkers' Construct, Farmer's Delight and other built-in mods keep their own licenses.
- Minecraft names, textures and sounds belong to Mojang Studios / Microsoft. This is an unofficial fan project with no endorsement.

If you are a rights holder and believe something is used incorrectly, please open an Issue. **Commercial sale of this project is not allowed.**

## Credits

- TinyMC / YYMC and all upstream authors;
- TaCZ (Timeless and Classics Zero) authors and art/animation/sound contributors;
- Tinkers' Construct, Farmer's Delight, Immersive Armor, Lucky Block, VeinMiner, Night Vision, Dynamic Lights authors;
- Everyone who tested, reported bugs, or translated.

## Changelog

See `使用说明.txt` for the full changelog. Current version: **v53** (browser-local official jar unpack/parse + import scripts dependency wizard & log file).

---

> **A note from the author**: I am a ninth-grade student and currently have no energy left to continue working on this project. Please understand that there may not be any further updates.
