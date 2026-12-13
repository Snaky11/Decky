# Decky 0.6.0 — The Connected Update

Decky 0.6.0 adds optional gaming profiles, friends, shared activity, and a notification center. The Windows launcher and installed Workshop content work offline. See [Decky Accounts setup](ACCOUNTS.md), [Discord Rich Presence setup](DISCORD-RICH-PRESENCE.md), and [signed release preparation](GITHUB-RELEASES.md).

The official hosted project has a [live deployment and configuration guide](LIVE-SETUP.md) with the migration preview, access audit, and release build variables.

**Shuffle less. Play more.**

Decky 0.6.0 updates the existing per-user Windows installation and retains the official Discord invite and three-card Windows icon. See [MIGRATION.md](MIGRATION.md) for profile compatibility and backup instructions.

## Workshop Update

- Open **Workshop** to browse four official Decky creations or import a `.deckypack` file. Open a creation to preview, install, apply, favorite, disable, or remove it.
- In **My Workshop**, use **Theme Studio** or **Dashboard Studio** to preview and save drafts. Export a draft to share it as a file. An applied package can be disabled to return to your saved appearance and dashboard. [Package format](WORKSHOP-PACKAGES.md)
- Use **Artwork manager** for custom game covers and backgrounds. Apply a package from its details, or select a game in Artwork manager to restore the original artwork.
- Big Picture has Workshop and Updates sections. It can preview and install compatible creations and apply themes or switch the Home widget layout.
- For public browsing, creator accounts, moderated publishing, ratings, reports, or optional Discord announcements, deploy the Supabase Workshop and build with your project's public configuration. The default installer shows the local Workshop. [Supabase setup](SUPABASE.md)
- **Updates** shows installed version, channel, check time and available release notes. A configured build downloads and verifies updates before asking to install and restart. [GitHub Releases and signed delivery](GITHUB-RELEASES.md)

## Retro Update

1. Open **Library → Emulator Manager** or **Settings → Emulation**. Run the **Setup wizard**, detect existing installations or add a portable executable. Keep separate configurations for different installations or RetroArch cores.
2. Add a game folder. Select the original console when your games use shared extensions such as ISO or CHD. Use **Scan retro folders** to review discovered games. An automatic scan runs at startup when enabled.
3. Browse **Library → Retro** or the **Retro** tab in Big Picture. Choose a console, browse your favorites or recent games, or use **Retro Shuffle**. Use **Retro game settings** to change the game's emulator, arguments, metadata or launch path.
4. To back up a supported save, open the game's **Retro game settings → Save backups**. Configure a specific save file if Decky cannot identify it. Close the emulator before restoring a save and review the confirmation.

The **Retro only** filter in Statistics uses recorded sessions. Console and emulator rankings follow the selected dates. Shuffle supports the full library, PC games, retro games, consoles, emulator installations, favorites and custom collections.

Online lookups are opt-in under **Emulation**. Wikidata supplies structured information for unambiguous title and console matches and requires no key. SteamGridDB cover and background lookups use the optional `DECKY_STEAMGRIDDB_KEY` configured before launch. Decky caches matched metadata locally and retains custom artwork. See the [emulator and format guide](EMULATORS.md) for capabilities, setup, save limits and tracking behavior.

## Controller Update

- Open **Big Picture** from the desktop sidebar, the Quick menu, or **F10**. The fullscreen interface has its own Home, Library, Collections, Favorites, Statistics, Performance and Settings. F10 returns to the previous window mode. **F11** remains the desktop fullscreen shortcut.
- Controller navigation works in Big Picture. Use the D-pad or left stick to move focus and tilt the right stick to scroll vertically. Press R3 (click the right stick) to scroll down by part of a screen. A custom binding assigned to R3 takes precedence. The bottom bar shows the active button labels. The default layout uses the south face button to select, east to go back, west for game actions, north to search, shoulders to switch sections and Menu or Options to open the Quick menu. Use left and right to adjust a focused list or slider.
- Use **Settings → Controller** to select a preferred pad, remap Decky's navigation actions, save per-device profiles, set deadzone and repeat speed, enable vibration feedback, choose button symbols and configure fullscreen startup and game handoff. These controls apply to Decky.
- **Search** supports a controller-operated on-screen keyboard, game name, platform, tags and collections. Recent searches are stored locally. Text fields also accept physical keyboard input and the Windows touch keyboard when Windows provides it.
- The **Quick menu** shows recent games, device and controller battery status where reported, hardware readings, a theme picker and the Windows default output volume. Brightness is available for compatible active internal panels exposing Windows WMI controls. Sleep and shutdown require confirmation and follow the current Windows account's permissions.
- **Shuffle** draws from the library, favorites, a collection or a platform. It excludes hidden, unavailable and nonlaunchable games. Reduced motion skips the animation. Launch status follows the launch request and Windows process tracker. Minimization and return to Big Picture occur on observed gameplay, so titles with inaccessible processes may need an executable selected in Game settings.

## Controller compatibility

Decky prefers Windows Gaming Input, uses XInput as a fallback and reads standard-mapped controllers exposed by WebView2. Xbox, PlayStation, Switch Pro and integrated handheld controllers are supported when Windows or the WebView supplies a standard mapping. Device names, wireless status, battery reports and vibration depend on the adapter, driver and connection. Raw or unmapped devices, and system-owned dialogs, may need the device remapped in Windows or keyboard and touch input. **Performance → Controller → Capture inputs** pauses Big Picture navigation for testing. Press Escape to leave capture, or press the two center buttons together in Big Picture.

## Experience Update

- **Statistics** offers today, week, month, year, all-time and custom filters. Focus a bar to inspect the activity graph or expand individual game statistics from a game’s details. Period totals include only the portion of a session inside the selected date range. History rows show the original session duration.
- **Performance** samples CPU, RAM, mounted storage and available Windows GPU counters when the view or a hardware widget is visible. NVIDIA drivers providing NVML can supply GPU temperatures and missing GPU readings. CPU package temperatures, and GPU sensors without a supported provider, are explicitly unavailable. The hardware monitor runs without game hooks or elevation.
- The controller manager shows buttons, sticks, triggers and recent input changes. Its deadzone is a visual reference and its drift test measures five seconds of idle movement.
- **Home → Customize** supports dragging or keyboard repositioning, choosing full or half width, adding shortcuts, saving and resetting widgets. Shuffle selects an installed, launchable game.
- **Settings → Appearance** provides Original, Midnight, Graphite, Frost and OLED themes, local image backgrounds, density controls and JSON theme management. Theme exports include visual settings and exclude images, scripts and file paths.
- **Library → Select games** supports bulk favorites and hiding. The Hidden filter restores games without touching their installation or history. The game journal stores local tags, status, rating and Discord privacy. Recently installed sorts by installation folder creation time when available and first discovery otherwise.
- **Settings → Notifications** controls each notice category. **Settings → About** shows the installed version and release notes.

## Official service configuration

### Discord Rich Presence

Save the official public **Discord Application ID** in **Settings → Privacy**, then enable **Discord Rich Presence** with the Discord desktop client open. Decky can also use `DECKY_DISCORD_APP_ID` supplied at build or launch time. Hidden games and games marked private suppress Decky's activity while running. Steam artwork uses its public storefront image when supported by Discord. For other games, maintainers can supply an optional registered asset key with `DECKY_DISCORD_GAME_ASSET`. Local custom cover files stay local.

### Signed updates

The official installer trusts Decky’s public updater key and uses the Snaky11/Decky GitHub Releases feeds. Stable and beta use separate manifests. Release signing stays on the maintainer’s Windows PC. GitHub Actions tests and builds for review. [Release setup](GITHUB-RELEASES.md)

Decky is a free Windows 10 and 11 desktop launcher. It keeps your catalog, favorites, collections, settings and recorded playtime on your PC. Core features work offline and require no Decky account or administrator privileges.

## Install and use

1. Run the x64 Decky setup executable. Setup installs for the current Windows user and can provision Microsoft Edge WebView2 if needed.
2. Open Decky and wait for its initial scan, or use **Library → Rescan**. Use **Add game** to choose an existing Windows executable.
3. In a game's details, use **Game settings** to change the title, notes, executable, launch arguments, cover or background. Enter one launch argument per line. Games using a direct executable still rely on their normal activation and DRM checks.
4. Leave Decky open or enable **Close to system tray** to record playtime. Use **Quit Decky** in the tray menu to exit. Press **F11** to toggle fullscreen.
5. Configure the official community URL in **Settings → About** when the project owner supplies it.

Under **Settings → Appearance → Startup animation**, choose **Follow Windows**, **Always animate**, or **Off**. Follow Windows shows a brief still mark when reduced motion is enabled. Always animate affects only Decky's startup screen. Use **Preview** to check the selected mode.

This build targets x64. The setup and standalone executable are unsigned. Keep the executable in a stable location if you use Windows startup.

## Storefront detection

| Platform | Installation data | Launch and fallback |
| --- | --- | --- |
| Steam | Steam registry paths, library folder configuration and installed app manifests | Uses the Steam launch URI. Choose an executable for exact tracking or custom launch arguments. |
| Epic Games | Epic Launcher item manifests and `LauncherInstalled.dat`, including installs that only appear in the install list | Uses the Epic Launcher install identifier and launch URI. Install-list records without a title use the installation folder name. |
| Xbox | Accessible GDK game folders with `MicrosoftGame.config`, including XboxGames folders and custom roots | Uses a registered app identity when available. Otherwise it opens the configured executable. Protected MSIX installations and titles without accessible manifests may require a manual entry where an accessible executable exists. |
| EA | Electronic Arts uninstall registry entries backed by installer metadata | Uses the EA protocol when offer IDs are available. Select an executable if the metadata is absent or the protocol fails. |
| Ubisoft Connect | Ubisoft Launcher numeric installation entries in the registry | Uses the Ubisoft Connect launch URI. Some installs only report a folder name. |
| GOG | GOG game installation registry entries | Opens the registered executable. A manual executable selection is required if the entry omits it. |

Coverage depends on the installed client and title. The Library settings allow individual adapters to be disabled and additional Steam and Xbox roots to be added. Scanning is per-user and preserves chosen names, artwork, collections and favorites. Steam manifests can also describe tools or dedicated servers. Review results before adding them to collections.

## Artwork and external services

- Custom PNG, JPEG and WebP files are decoded, resized and stored locally as JPEG. Steam covers and backgrounds can also be read from the Steam client's local artwork cache.
- With online artwork enabled, Decky tries Steam CDN artwork and uses [egdata's public catalog](https://docs.egdata.app/docs) to locate Epic-hosted images for Epic Games installs. Epic artwork uses catalog item IDs and needs no Epic credentials. Individual titles can lack usable images.
- Optionally set a personal [SteamGridDB API key](https://www.steamgriddb.com/profile/preferences/api) as the `DECKY_STEAMGRIDDB_KEY` environment variable before starting Decky. The Rust backend uses it as a fallback for missing Steam covers and backgrounds. The key stays out of frontend code, settings exports, logs and backups. Restart Decky after changing it.
- Storefront accounts, clients, purchase checks and protected packages remain under their respective providers. Core library features keep data on your PC. Discord uses your configured community link.

## Playtime and backups

Decky observes Windows process executable paths approximately every four seconds. It matches configured executables first and otherwise uses the detected game installation folder. The tracker filters common launcher, update and crash-handling process names. Short sessions may fall between samples and a storefront may hide executable paths. If a launcher and game share a directory, selecting the game executable gives the best attribution. An interrupted session ends at the last saved sample. History covers time when Decky was running.

Data is stored under `%LOCALAPPDATA%\app.decky.launcher` by default. The native data features export settings separately from a library backup. A library export includes games, collections and sessions. To preserve uploaded images across PCs, also copy the `custom-art` directory. Standalone executable paths may need updating after restoring on another PC. Clearing the artwork cache removes downloaded artwork. Custom uploads are stored separately.

## Build from source

Install Node.js 22.12 or newer, the Rust stable MSVC toolchain, Microsoft C++ Build Tools with the Windows SDK, and Microsoft Edge WebView2. See the [Tauri Windows setup](https://v2.tauri.app/start/prerequisites/).

```powershell
npm ci
npm run tauri dev
npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml
npm run tauri build -- --bundles nsis
```

The release executable is under `src-tauri/target/release/decky.exe` and NSIS setup is under `src-tauri/target/release/bundle/nsis/`. For the native x64 installer, use a compatible [amd64 NSIS distribution](https://github.com/negrutiu/nsis/releases) and set `NSIS_PATH` to its directory containing `makensis.exe`. Use `npm run tauri build -- --no-bundle` when you only need the executable.

For an isolated development data profile, set `DECKY_PROFILE_DIR` to an absolute directory before launching. The app has one instance per Windows user.

## Source structure

- `src/assets` contains the owner-supplied mark traced as separate paths, explicit black and white versions and the custom geometric wordmark.
- `src` contains the desktop shell, Home, Library, game details, Statistics and Settings.
- `src-tauri/src/detection.rs` contains storefront adapters and launch URI validation.
- `src-tauri/src/retro.rs`, `retro_metadata.rs` and `retro_saves.rs` contain emulation detection, scanning, launch configuration, metadata and save backups.
- `src-tauri/src/workshop.rs` and `workshop_online.rs` validate and store packages and call the optional online service. `supabase/` contains backend policy, schema and validation tests. `src-tauri/src/updates.rs` handles signed update downloads and installation.
- `src-tauri/src/library.rs` contains catalog commands, launching and Windows process observation.
- `src-tauri/src/store.rs` contains SQLite storage and the domain model.
- `src-tauri/src/data.rs` contains settings, import/export and artwork.
- `src-tauri/icons` contains the application icon derived from the original Decky mark.

Decky uses Tauri, React, Tailwind CSS, SQLite, Lucide and the dependencies recorded in the lockfiles. Storefront names and game artwork belong to their respective owners.

## Next milestone

Deploy a private Workshop beta and a signed GitHub prerelease channel. Verify ownership and moderation with separate test accounts and complete an in-place signed update with an isolated profile. Use that feedback to plan optional profiles and friends for 0.6.0.

