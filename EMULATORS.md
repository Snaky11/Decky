# Decky 0.4.0 emulator compatibility

Use **Library → Emulator Manager** or **Settings → Emulation**. Decky detects known executable names in common Windows install folders, and can search inside a folder you choose for portable installations. Add any existing executable manually. One emulator can have multiple configurations and explicit defaults. Windows file version information appears when the executable supplies it. **Config folder** opens the folder you selected, or the executable folder when no separate configuration folder is set.

## Emulator presets

| Emulator | Console or content | Launch behavior |
| --- | --- | --- |
| Cemu | Wii U WUA, WUD, WUX, and an RPX file in an extracted game | Passes the title with `-g` and supports fullscreen. [Cemu CLI source](https://github.com/cemu-project/Cemu/blob/main/src/config/LaunchSettings.cpp) |
| Citron | Nintendo Switch NSP, XCI, and NRO | Portable executable plus your version's argument template with one `{game}` line. Set fullscreen behavior in the emulator or template. The legacy project site is unavailable. |
| Dolphin | GameCube GCM, ISO, GCZ, RVZ, WIA, CISO. Wii WBFS, ISO, GCZ, RVZ, WIA, CISO | Uses batch launch and optionally sets the Dolphin fullscreen flag. [Dolphin CLI](https://github.com/dolphin-emu/dolphin#command-line-usage) |
| RetroArch | Configured console and installed matching core DLL | Requires an explicit core per configuration. Passes it with `-L` and supports fullscreen. [RetroArch documentation](https://docs.libretro.com/) |
| PCSX2 | PlayStation 2 ISO, BIN, CHD, CSO, GZ, and ELF | Uses batch mode and supports fullscreen on current Qt builds. [PCSX2 CLI](https://pcsx2.net/docs/advanced/cli/) |
| RPCS3 | Extracted PS3 title with `PS3_GAME\USRDIR\EBOOT.BIN`, or a selected application folder with `USRDIR\EBOOT.BIN` | Starts the executable with the selected boot file. Configure fullscreen in RPCS3. [RPCS3 documentation](https://rpcs3.net/quickstart) |
| PPSSPP | PlayStation Portable ISO, CSO, CHD, and PBP | Passes the game file and supports fullscreen where the installed build supports it. [PPSSPP CLI](https://www.ppsspp.org/docs/reference/command-line/) |
| DuckStation | PlayStation CUE, CHD, PBP, and M3U | Uses batch mode and supports fullscreen. Import the CUE or M3U for a multi-file title. [DuckStation CLI](https://github.com/stenzek/duckstation/wiki/Command-Line-Arguments) |
| melonDS | Nintendo DS NDS and DSI | Passes the game file as a positional argument. Fullscreen follows the emulator's configuration. [melonDS](https://melonds.kuribo64.net/) |
| mGBA | Game Boy GB, Game Boy Color GBC, Game Boy Advance GBA | Passes the game file and the mGBA fullscreen flag when enabled. [mGBA](https://mgba.io/) |
| Project64 | Nintendo 64 N64, Z64, V64 | Passes the game file as a positional argument. Fullscreen follows the emulator's configuration. [Project64](https://www.pj64-emu.com/) |
| Custom | Your configured console and extensions | Configure one literal `{game}` line and any other options, one argument per line. |

Additional built-in recognition covers NES (NES, FDS, UNF, UNIF), Super Nintendo (SFC, SMC) and Sega Genesis (MD, GEN, SMD). Configure a compatible RetroArch core or custom emulator for these systems. For any shared extension, assign the console to the folder or the individual import. Acceptance depends on the emulator build and installed core.

The scanner follows regular folders, ignores nested reparse points, and recognizes files by the configured console and extension. It includes PS3 boot files and Wii U RPX files. ZIP and 7z archives, disc installer packages, PlayStation BIN tracks without a CUE, and console firmware libraries need preparation in the emulator. For multi-disc titles, choose a supported playlist as the entry point and keep the referenced files alongside it. A repeated scan deduplicates the same canonical path. Copies, distinct disc entry points and different files are separate. When moving a file, use **Locate game file** before rescanning to preserve the original entry.

## Playtime and save files

Decky tracks the emulator process it started with a game path. Opening just the emulator from Emulator Manager starts no session. Batch mode helps align the process lifetime with play. An emulator that forwards launches to another process, stays at its menu, or exits between samples can affect recorded time and the return to Big Picture. RetroArch users can configure their core and exit behavior in RetroArch. Decky leaves controller input to the emulator after launch.

Optional automatic save detection checks for a same-name `.sav` next to an mGBA or melonDS game or in a configured save directory. RetroArch supports same-name `.srm` when its save directory is explicitly configured. Select a specific existing file for other supported battery saves or memory cards. Supported file extensions include SAV, SRM, DSV, RTC, EEP, FLA, SRA, MPK, MCR, MCD and PS2, with a 32 MiB limit per file. Shared cards can contain progress for more than one game. Close the emulator before backing up or restoring. Restore atomically replaces the selected destination only after confirmation. Edit the destination in retro game settings when it changes. Shared save trees, save states, Dolphin NAND saves, Wii U and PS3 per-user save directories, and PSP savedata trees are outside automatic backup coverage.

Backups stay in the profile or user-selected folder under `decky-save-backups`. Retention applies when a new backup is written. Export writes the original save bytes to your selected location. Changing the backup folder points Decky to the new location, and existing backups can be moved separately.

## Metadata and artwork

Enable online metadata in Emulation settings to send game titles to Wikidata. Decky fills available fields for a single matching title and console, preserves filled fields, and caches the result. The automatic queue checks up to 20 newly imported titles per scan. Use **Retrieve online metadata** for other titles or to retry a lookup. SteamGridDB cover and background lookup requires the user's optional API key, supplied via `DECKY_STEAMGRIDDB_KEY`. SteamGridDB artwork matches an unambiguous game title and may use artwork shared across ports. Manual metadata and custom covers remain available offline. [Wikidata data licensing](https://www.wikidata.org/wiki/Help:Data_access) · [SteamGridDB API](https://www.steamgriddb.com/api/v2)

Decky contains no emulator binaries, games, firmware, BIOS files or encryption keys. Follow the emulator's documentation for your setup.

## Verification scope

Windows integration tests used a local executable fixture and content-path stand-ins to verify detection, scan and duplicate handling, Unicode arguments, real process tracking, Big Picture launch and return, save backup and restore, missing files and profile migration. A live Wikidata lookup was verified. Real game boot, version-specific CLI behavior across all listed emulator builds, controller handoff on physical handhelds, and artwork retrieval with a SteamGridDB key need manual testing.
