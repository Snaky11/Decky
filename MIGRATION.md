# Decky data migrations

## 0.6.2 friend messages

Apply `supabase/migrations/202612130002_friend_messages.sql` after the Connected migration on the Supabase project used by Decky. It adds a private table and an authenticated messaging endpoint. Current friendship and block settings control access to conversation history. The local SQLite schema stays the same. See [live setup](LIVE-SETUP.md#1-apply-the-database-migrations) for the migration commands.

## 0.5.x to 0.6.0

The per-user Windows application identifier and SQLite schema stay the same. Older preferences load with defaults for new fields. An existing Discord Rich Presence preference and application ID are retained. A missing master preference defaults to enabled, while sharing individual games stays off until enabled. Account credentials are stored separately in a Windows DPAPI-protected file. Local application backups remain independent of the online account export.

Apply `supabase/migrations/202612130001_connected.sql` after the existing Workshop migration. It adds connected tables and authorization functions without changing existing Workshop owners. Use the same Supabase project and sign in with the existing Workshop identity to keep creator ownership. Back up the hosted project before applying the migration and verify on a staging copy. Deploy the updated Workshop Edge Function after the database migration succeeds.

## Upgrading to Decky 0.5.0

Quit Decky from the tray and run the Windows x64 installer. Decky retains the `app.decky.launcher` identifier, per-user NSIS installation, and application data location under `%LOCALAPPDATA%\app.decky.launcher`.

SQLite schema version 4 adds local Workshop catalog, artwork-assignment and history tables in one transaction. The migration keeps existing game entries, sessions, themes, settings, controllers, emulator configurations, save backups, favorites and collections. The new settings use defaults when missing. This migration leaves existing records in place.

Theme Studio can start from a previously saved theme, and Dashboard Studio starts from the saved dashboard. Applying a Workshop package adds a layer over the saved settings. Disabling or removing that creation removes its own effects. Existing custom themes, layouts and save backups remain usable. A full profile copy preserves Workshop packages and history. Copy any separately configured save-backup directory with it.

A clean exit before copying the whole profile is recommended so Windows and SQLite finish their pending writes. For rollback to an earlier release, use that release with a pre-update profile copy.

The schema-3 upgrade was exercised using an isolated profile with modern and retro entries, emulator preferences, an existing theme, controller preferences, saved sessions and a Discord Application ID. The updater uses the standard per-user NSIS install layout when deployed.
