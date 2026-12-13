# Changelog

## 0.6.3 — Security maintenance

- Updated the bundled SQLite to address [RUSTSEC-2026-0459](https://rustsec.org/advisories/RUSTSEC-2026-0459.html).

## 0.6.2 — Friend messages

- Added one-to-one text messaging for accepted Decky friends, with conversation history and private delivery.
- Messaging requires the 0.6.2 Supabase migration.

## 0.6.1 — Profile panel

- Moved Profile into a right-side panel opened from a round friends button in the top-right corner. The panel also works in Big Picture.

## 0.6.0 — The Connected Update

- Added optional Decky Accounts on the existing Workshop Auth service, with Discord sign-in, Windows-protected sessions, account export and deletion. Workshop uses the same Discord session.
- Added private-by-default gaming profiles, exact-username friend requests, blocking and reporting, opt-in presence, a Home activity widget, and notifications in desktop and Big Picture.
- Added shareable PNG cards, server-assigned badges, and Workshop account favorites and creator browsing.
- Enabled Discord Rich Presence by default for new profiles when configured, with contextual activity, reconnection, and separate game-detail consent.
- Kept the existing per-user installer, updater key and channels. Online functionality requires a configured Supabase project. Discord artwork requires the official portal asset key.

## 0.5.1 - Minor fixes

- Added the official Decky Discord invite to the community button for new and existing profiles that use the default.
- Restored the three-card Decky logo with its star cutout in the Windows taskbar, tray, and installer.

## 0.5.0 — The Workshop Update

- Added local Workshop and My Workshop, four official creations, preview and install flows, favorites, drafts, history, and restoration of the previous installed version.
- Added Theme Studio, Dashboard Studio, the retro statistics widget, artwork management, portable collections, icons, and Big Picture Workshop and Updates sections.
- Added versioned `.deckypack` files with size limits, strict schemas and raster image re-encoding. Applied packages leave saved appearance, dashboard, collection, and artwork data available.
- Added an optional Supabase backend for public browsing and downloads, creator sign-in, moderated publishing, ratings, and reports.
- Added the Updates page, stable and beta feeds, version-bound Tauri signatures, download progress, release notes, and explicit restart confirmation. Initialized the updater TLS provider before network use.
- Configured the official Snaky11/Decky stable and beta release feeds. GitHub Actions tests and builds the project, with local signing and a manual publishing step. Added optional server-side Discord announcements.

## 0.4.0 — The Retro Update

- Added Emulator Manager, a setup wizard, portable and installed emulator detection, and per-console defaults.
- Added cancellable game-folder scans, manual file and directory import, console collections and preservation of labels and playtime when a game file is relocated.
- Added the Retro Library and Big Picture tab, controller-friendly emulator selection, game and launch settings, and console and emulator Shuffle scopes.
- Added optional Wikidata metadata, authenticated SteamGridDB artwork and local caching.
- Added local save backups, retention, export, and explicit confirmation before restoring a save.
- Added process-based retro playtime and statistics by game, console and emulator. Preserved prior gaming history with a transactional schema update.
- Limited the number of rendered Library cards per page for larger combined catalogs. Rechecked retro Shuffle candidates against their game files and emulator configuration before revealing a pick.

## 0.3.0 — The Controller Update

- Added a fullscreen Big Picture interface with game shelves, artwork, collections and controller hints.
- Added mapped Windows controller navigation, per-device binding profiles, input switching, hot-plugging and optional rumble. Controller navigation is limited to Big Picture.
- Added right-stick scrolling in Big Picture, including press-to-scroll-down on R3.
- Expanded controller diagnostics with device information, input history, capture mode, battery readings and vibration testing where supported.
- Added controller search, a Quick menu, Windows device battery and supported system controls, and scoped animated Shuffle.
- Added launch artwork and process-aware minimization and restoration.
- Added an in-app public Discord Application ID field so a personal Rich Presence setup can travel with the profile.
- Retained the existing identifier and SQLite schema with additive settings defaults.

## 0.2.0 — The Experience Update

- Added date-filtered activity charts, playtime breakdowns, session history and per-game statistics.
- Added live CPU, GPU, RAM and storage views with adjustable sampling. Added XInput controls, deadzone visualization and idle stick measurement.
- Added five appearance presets, validated portable themes, background images and visual density controls.
- Added persistent Home widget editing, keyboard reorder controls, quick launches and Shuffle.
- Added game journals, tags, ratings, completion status, bulk actions and a reversible Hidden library view.
- Improved rescans for moved installs and association of manual entries with matching detected games. Limited decoded artwork kept in memory.
- Added opt-in Discord Rich Presence, notification categories and a signed Tauri updater path for configured builds.
- Added a non-destructive SQLite migration while retaining the 0.1.0 application identifier and profile path.

## 0.1.0

### Maintenance fixes

- Keep the startup logo visible when Windows requests reduced motion. Add a Decky-only animation override and a preview under Appearance, and let the visible animation finish before revealing the app.

- Scan Epic Games Launcher installation records when its item manifests are missing. Merge records that share an installation and retain existing manual entries and playtime when they can be matched to Epic Games.
- Load covers and backgrounds from Steam's local cache, including content-hashed folders and older layouts. Try additional Steam CDN images and fetch Epic artwork through public catalog metadata. Retry failed images on a rescan.

### Initial build

- Added a Tauri 2 Windows application, per-user NSIS setup, custom window controls and a compact sidebar.
- Added Decky’s three-card mark, original vector wordmark, application icons and motion-aware startup animation.
- Added Home, game details, Library, Statistics and Settings. Performance, Workshop and Friends display their coming-soon status.
- Added local installation discovery for Steam, Epic Games, Xbox, EA, Ubisoft Connect and GOG, with a native executable picker and launch customization.
- Added SQLite-backed catalog storage, local process-based session recording, search, sorting, filters, favorites, custom collections, grid and list views, and missing-game indicators.
- Added custom artwork, Steam artwork caching, optional SteamGridDB fallback, theme settings, dashboard controls, window persistence, tray and startup settings, data export and backup, and a configurable Discord invite.

