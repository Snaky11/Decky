# Upgrading to Decky 0.5.0

Quit Decky from the tray and run the Windows x64 installer. Decky retains the `app.decky.launcher` identifier, per-user NSIS installation, and application data location under `%LOCALAPPDATA%\app.decky.launcher`.

SQLite schema version 4 adds local Workshop catalog, artwork-assignment and history tables in one transaction. The migration keeps existing game entries, sessions, themes, settings, controllers, emulator configurations, save backups, favorites and collections. The new settings use defaults when missing. This migration leaves existing records in place.

Theme Studio can start from a previously saved theme, and Dashboard Studio starts from the saved dashboard. Applying a Workshop package adds a layer over the saved settings. Disabling or removing that creation removes its own effects. Existing custom themes, layouts and save backups remain usable. A full profile copy preserves Workshop packages and history. Copy any separately configured save-backup directory with it.

A clean exit before copying the whole profile is recommended so Windows and SQLite finish their pending writes. For rollback to an earlier release, use that release with a pre-update profile copy.

The schema-3 upgrade was exercised using an isolated profile with modern and retro entries, emulator preferences, an existing theme, controller preferences, saved sessions and a Discord Application ID. The updater uses the standard per-user NSIS install layout when deployed.
