use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

pub type Result<T> = std::result::Result<T, String>;
pub const OFFICIAL_DISCORD_INVITE: &str = "https://discord.gg/BTayR575gh";
pub const PLATFORMS: [&str; 6] = [
    "Steam",
    "Epic Games",
    "Xbox",
    "EA",
    "Ubisoft Connect",
    "GOG",
];

pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub theme: String,
    pub accent: String,
    pub scale: u16,
    pub animations: bool,
    pub splash: bool,
    pub splash_always_animate: bool,
    pub autostart: bool,
    pub minimize_tray: bool,
    pub close_tray: bool,
    pub remember: bool,
    pub autoscan: bool,
    pub artwork: bool,
    pub platforms: Vec<String>,
    pub directories: Vec<String>,
    pub dashboard: Vec<String>,
    pub discord: String,
    pub appearance: crate::experience::Appearance,
    pub widget_sizes: std::collections::BTreeMap<String, u8>,
    pub quick_games: Vec<String>,
    pub monitor_ms: u16,
    pub rich_presence: bool,
    pub discord_share_game: bool,
    pub discord_application_id: String,
    pub controller: crate::controller::Preferences,
    pub emulation: crate::retro::Preferences,
    pub updates: crate::updates::Preferences,
    pub workshop_auto_updates: bool,
    pub muted_notifications: Vec<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: "dark".into(),
            accent: "#cefa75".into(),
            scale: 100,
            animations: true,
            splash: true,
            splash_always_animate: false,
            autostart: false,
            minimize_tray: false,
            close_tray: false,
            remember: true,
            autoscan: true,
            artwork: true,
            platforms: PLATFORMS.map(str::to_owned).to_vec(),
            directories: Vec::new(),
            dashboard: ["continue", "recent", "favorites", "added"]
                .map(str::to_owned)
                .to_vec(),
            discord: OFFICIAL_DISCORD_INVITE.into(),
            appearance: Default::default(),
            widget_sizes: Default::default(),
            quick_games: Vec::new(),
            monitor_ms: 2000,
            rich_presence: true,
            discord_share_game: false,
            discord_application_id: String::new(),
            controller: Default::default(),
            emulation: Default::default(),
            updates: Default::default(),
            workshop_auto_updates: false,
            muted_notifications: Vec::new(),
        }
    }
}

impl Settings {
    pub fn validate(&self) -> Result<()> {
        if !["dark", "light", "system"].contains(&self.theme.as_str())
            || self.accent.len() != 7
            || !self.accent.starts_with('#')
            || !self.accent.as_bytes()[1..]
                .iter()
                .all(u8::is_ascii_hexdigit)
            || !(85..=125).contains(&self.scale)
            || self
                .platforms
                .iter()
                .any(|p| !PLATFORMS.contains(&p.as_str()))
            || self.directories.len() > 64
            || self.directories.iter().any(|p| !Path::new(p).is_absolute())
            || self.dashboard.iter().enumerate().any(|(i, v)| {
                !crate::experience::WIDGETS.contains(&v.as_str()) || self.dashboard[..i].contains(v)
            })
            || (!self.discord.is_empty() && !valid_discord(&self.discord))
            || !self.appearance.valid()
            || !self.controller.valid()
            || !self.emulation.valid()
            || !["stable", "beta"].contains(&self.updates.channel.as_str())
            || (!self.discord_application_id.is_empty()
                && !crate::presence::valid_id(&self.discord_application_id))
            || ![500, 1000, 2000, 5000].contains(&self.monitor_ms)
            || self.widget_sizes.iter().any(|(name, size)| {
                !crate::experience::WIDGETS.contains(&name.as_str()) || ![1, 2].contains(size)
            })
            || self.quick_games.len() > 12
            || self.quick_games.iter().any(|id| id.len() > 4096)
            || self.muted_notifications.len() > 8
            || self.muted_notifications.iter().any(|key| {
                ![
                    "games", "scan", "themes", "backup", "errors", "updates", "general",
                ]
                .contains(&key.as_str())
            })
        {
            return Err("Some settings contain invalid values.".into());
        }
        Ok(())
    }
}

pub fn valid_discord(s: &str) -> bool {
    s.strip_prefix("https://discord.gg/")
        .or_else(|| s.strip_prefix("https://discord.com/invite/"))
        .is_some_and(|s| {
            !s.is_empty()
                && s.len() <= 80
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        })
}

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(default, rename_all = "camelCase")]
pub struct Game {
    pub id: String,
    pub name: String,
    pub platform: String,
    pub root: String,
    pub exe: String,
    pub uri: String,
    pub steam_id: Option<u64>,
    pub added: i64,
    pub installed_at: Option<i64>,
    pub missing: bool,
    pub hidden: bool,
    pub custom_name: bool,
    pub favorite: bool,
    pub args: Vec<String>,
    pub collections: Vec<String>,
    pub notes: String,
    pub custom_cover: bool,
    pub custom_background: bool,
    pub tags: Vec<String>,
    pub status: String,
    pub rating: u8,
    pub private: bool,
    pub retro: Option<crate::retro::RetroGame>,
    #[serde(skip_deserializing)]
    pub retro_ready: bool,
    #[serde(skip_deserializing)]
    pub retro_emulator: String,
    #[serde(skip_deserializing)]
    pub played: i64,
    #[serde(skip_deserializing)]
    pub last_played: Option<i64>,
}

impl Default for Game {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            platform: "Manual".into(),
            root: String::new(),
            exe: String::new(),
            uri: String::new(),
            steam_id: None,
            added: now(),
            installed_at: None,
            missing: false,
            hidden: false,
            custom_name: false,
            favorite: false,
            args: Vec::new(),
            collections: Vec::new(),
            notes: String::new(),
            custom_cover: false,
            custom_background: false,
            tags: Vec::new(),
            status: "not-started".into(),
            rating: 0,
            private: false,
            retro: None,
            retro_ready: false,
            retro_emulator: String::new(),
            played: 0,
            last_played: None,
        }
    }
}

pub fn error(e: impl std::fmt::Display) -> String {
    e.to_string()
}

pub fn setup(file: &Path) -> Result<Connection> {
    let db = Connection::open(file).map_err(error)?;
    db.execute_batch(
        "PRAGMA journal_mode=WAL;
         PRAGMA foreign_keys=ON;
         CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY, data TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS sessions (
           id INTEGER PRIMARY KEY, game_id TEXT NOT NULL REFERENCES games(id),
           started INTEGER NOT NULL, ended INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1
         );
         CREATE UNIQUE INDEX IF NOT EXISTS session_active ON sessions (game_id) WHERE active = 1;
         CREATE INDEX IF NOT EXISTS session_game ON sessions (game_id);
         CREATE TABLE IF NOT EXISTS collections (name TEXT PRIMARY KEY COLLATE NOCASE);
         UPDATE sessions SET active=0 WHERE active=1;",
    )
    .map_err(error)?;
    let version: i64 = db
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .map_err(error)?;
    if version < 2 {
        db.execute_batch("BEGIN IMMEDIATE;
            CREATE INDEX IF NOT EXISTS session_range ON sessions(started, ended);
            CREATE TABLE IF NOT EXISTS themes(name TEXT PRIMARY KEY COLLATE NOCASE, data TEXT NOT NULL);
            PRAGMA user_version=2;
            COMMIT;").map_err(error)?;
    }
    if version < 3 {
        db.execute_batch(
            "BEGIN IMMEDIATE;
            ALTER TABLE sessions ADD COLUMN emulator TEXT NOT NULL DEFAULT '';
            PRAGMA user_version=3;
            COMMIT;",
        )
        .map_err(error)?;
    }
    if version < 4 {
        db.execute_batch("BEGIN IMMEDIATE;
            CREATE TABLE workshop_items(id TEXT PRIMARY KEY,scope TEXT NOT NULL,data TEXT NOT NULL,summary TEXT NOT NULL DEFAULT '',previous TEXT,
                installed INTEGER NOT NULL DEFAULT 0,active INTEGER NOT NULL DEFAULT 0,draft INTEGER NOT NULL DEFAULT 0,
                favorite INTEGER NOT NULL DEFAULT 0,updated INTEGER NOT NULL DEFAULT 0);
            CREATE TABLE workshop_art(game_id TEXT NOT NULL,kind TEXT NOT NULL,pack_id TEXT NOT NULL REFERENCES workshop_items(id) ON DELETE CASCADE,
                PRIMARY KEY(game_id,kind));
            CREATE TABLE workshop_history(id INTEGER PRIMARY KEY,action TEXT NOT NULL,name TEXT NOT NULL,time INTEGER NOT NULL);
            PRAGMA user_version=4;
            COMMIT;").map_err(error)?;
    }
    Ok(db)
}

pub fn settings(db: &Connection) -> Result<Settings> {
    let raw: Option<String> = db
        .query_row("SELECT value FROM config WHERE key='settings'", [], |r| {
            r.get(0)
        })
        .optional()
        .map_err(error)?;
    let mut settings = raw.map_or(Ok(Settings::default()), |s| {
        serde_json::from_str(&s).map_err(error)
    })?;
    if settings.discord.is_empty() {
        settings.discord = OFFICIAL_DISCORD_INVITE.into();
    }
    Ok(settings)
}

pub fn put_settings(db: &Connection, settings: &Settings) -> Result<()> {
    settings.validate()?;
    db.execute(
        "INSERT OR REPLACE INTO config VALUES ('settings',?)",
        [serde_json::to_string(settings).map_err(error)?],
    )
    .map_err(error)?;
    Ok(())
}

pub fn get(db: &Connection, id: &str) -> Result<Game> {
    let raw: String = db
        .query_row("SELECT data FROM games WHERE id=?", [id], |r| r.get(0))
        .map_err(error)?;
    serde_json::from_str(&raw).map_err(error)
}

pub fn put(db: &Connection, game: &Game) -> Result<()> {
    db.execute(
        "INSERT INTO games (id,data) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
        params![game.id, serde_json::to_string(game).map_err(error)?],
    )
    .map_err(error)?;
    Ok(())
}

pub fn games(db: &Connection) -> Result<Vec<Game>> {
    let mut stmt = db
        .prepare(
            "SELECT data, COALESCE(SUM(ended-started),0), MAX(started) FROM games
         LEFT JOIN sessions ON games.id=sessions.game_id GROUP BY games.id",
        )
        .map_err(error)?;
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get(1)?, r.get(2)?)))
        .map_err(error)?;
    rows.map(|r| {
        let (raw, played, last_played) = r.map_err(error)?;
        let mut game: Game = serde_json::from_str(&raw).map_err(error)?;
        game.played = played;
        game.last_played = last_played;
        Ok(game)
    })
    .collect()
}

pub fn collections(db: &Connection) -> Result<Vec<String>> {
    let mut stmt = db
        .prepare("SELECT name FROM collections ORDER BY name")
        .map_err(error)?;
    let rows = stmt.query_map([], |r| r.get(0)).map_err(error)?;
    rows.map(|r| r.map_err(error)).collect()
}

pub fn is_exe(path: &Path) -> bool {
    path.is_absolute()
        && path
            .extension()
            .and_then(|v| v.to_str())
            .is_some_and(|v| v.eq_ignore_ascii_case("exe"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sessions_survive_catalog_update() {
        let db = setup(Path::new(":memory:")).unwrap();
        let mut game = Game {
            id: "steam:1".into(),
            name: "Original".into(),
            ..Default::default()
        };
        put(&db, &game).unwrap();
        db.execute(
            "INSERT INTO sessions (game_id,started,ended) VALUES ('steam:1',100,125)",
            [],
        )
        .unwrap();
        game.name = "Renamed".into();
        put(&db, &game).unwrap();
        let games = games(&db).unwrap();
        assert_eq!(games[0].played, 25);
        assert_eq!(games[0].last_played, Some(100));
    }

    #[test]
    fn discord_links_only_accept_invites() {
        assert!(valid_discord("https://discord.gg/abc-12"));
        assert!(!valid_discord(
            "https://discord.gg/example?redirect=elsewhere"
        ));
        assert!(!valid_discord("https://discord.gg.evil.test/example"));
    }

    #[test]
    fn legacy_json_keeps_existing_choices_and_fills_new_fields() {
        let settings: Settings = serde_json::from_str(
            r##"{"accent":"#80aaef","scale":110,"dashboard":["favorites"],"splash":false}"##,
        )
        .unwrap();
        assert_eq!(settings.accent, "#80aaef");
        assert_eq!(settings.scale, 110);
        assert_eq!(settings.dashboard, ["favorites"]);
        assert!(!settings.splash);
        assert!(settings.rich_presence);
        assert!(!settings.discord_share_game);
        assert!(settings.validate().is_ok());
        let game: Game = serde_json::from_str(
            r#"{"id":"old","name":"Old game","favorite":true,"notes":"remember"}"#,
        )
        .unwrap();
        assert!(game.favorite);
        assert_eq!(game.notes, "remember");
        assert_eq!(game.status, "not-started");
    }
}
