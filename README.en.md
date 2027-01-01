# TinyMC: Web MC with TACZ mode

English | [简体中文](README.md)

> A Minecraft-like game built with JavaScript, with the TACZ mod included.

> **Please read this first**
>
> This README was written by AI and may contain inaccuracies; please forgive any mistakes. Since all the work was done by AI, some parts may differ from the original.
>
> This is an **unofficial fork / derivative work** of TinyMC (a fan-made web Minecraft project, YYMC web backup v1.0.0). It is not an official TinyMC project and is not affiliated with Mojang or Microsoft. The TACZ part is an **unofficial web port** of **TaCZ (Timeless and Classics Zero)**, not an official TaCZ release.
>
> **This project does not distribute any original TaCZ art assets** (models, textures, animations, sounds, icons, cover image, etc.). Download the official TaCZ jar from CurseForge / Modrinth and import it with the bundled scripts or the in-game importer. TaCZ assets belong to their authors and are subject to CC BY-NC-ND 4.0 (attribution, non-commercial, no derivatives).

## Download

- Ready-to-play package: https://aka.doubaocdn.com/s/O6V8z4uwpx
- Source package: https://aka.doubaocdn.com/s/EnAFcsMpfv

## Import and Run

1. Unzip the package and keep all files in the same folder.
2. Run `python import_tacz_resources.py` to import the official TaCZ jar; optionally run `python import_tacz_pack.py` to import addon packs. Both scripts start with `Choose your language / 请选择语言` (English is the default; in English mode missing dependencies are installed directly from the official PyPI, with no third-party mirrors).
3. Run `python tinymc-lan-server.py` to start the game.

Alternatively, start the game and use Mod Settings → TACZ to import the official jar in the browser (local unpack/parse, works offline). Note: page-import mode does not support LAN multiplayer; use folder script mode for LAN.

## License and Compliance

- New code in this project: **AGPL-3.0-only**, full license text in the source package's `LICENSE` and `LICENSES/AGPL-3.0.txt`.
- TaCZ code: **GPL-3.0**; TaCZ assets: **CC BY-NC-ND 4.0**, copyright their authors.
- This project distributes no original TaCZ assets and no third-party addon assets; users are responsible for legally owning and following the licenses of what they import.
- **Commercial sale is prohibited.**
- Both All-Rights-Reserved knife packs (Knifes pack from cs2, [TACZ] DeltaForce Melee Pack) were completely removed.
- Minecraft names, textures and sounds belong to Mojang Studios / Microsoft. This is an unofficial fan project with no endorsement.
- See `NOTICE.md` for detailed origins and third-party notices.

---

> **A note from the author**: I am a ninth-grade student and currently have no energy left to continue working on this project. Please understand that there may not be any further updates.
