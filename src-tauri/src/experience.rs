use crate::{
    data::{encode_image, read_limited},
    library::{dialog_path, State},
    store::{self, error, Result},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::fs;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

pub const WIDGETS: [&str; 10] = [
    "friends",
    "continue",
    "recent",
    "favorites",
    "added",
    "statistics",
    "hardware",
    "quick",
    "shuffle",
    "retro",
];
pub const STATUSES: [&str; 5] = ["not-started", "playing", "completed", "on-hold", "dropped"];

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct Appearance {
    pub palette: String,
    pub cover_size: u16,
    pub sidebar_width: u16,
    pub compact: bool,
    pub speed: u8,
    pub radius: u8,
    pub background_blur: u8,
    pub background_opacity: u8,
    pub background_enabled: bool,
}
impl Default for Appearance {
    fn default() -> Self {
        Self {
            palette: "original".into(),
            cover_size: 148,
            sidebar_width: 212,
            compact: false,
            speed: 100,
            radius: 10,
            background_blur: 8,
            background_opacity: 25,
            background_enabled: false,
        }
    }
}
impl Appearance {
    pub fn valid(&self) -> bool {
        ["original", "midnight", "graphite", "frost", "oled"].contains(&self.palette.as_str())
            && (104..=256).contains(&self.cover_size)
            && (152..=310).contains(&self.sidebar_width)
            && (50..=200).contains(&self.speed)
            && self.radius <= 24
            && self.background_blur <= 32
            && self.background_opacity <= 80
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Theme {
    pub version: u8,
    pub name: String,
    pub accent: String,
    pub theme: String,
    pub scale: u16,
    pub appearance: Appearance,
}
impl Theme {
    fn validate(&self) -> Result<()> {
        if self.version != 1
            || self.name.trim().is_empty()
            || self.name.chars().count() > 64
            || self.name.chars().any(char::is_control)
            || self.appearance.background_enabled
        {
            return Err("This theme file is invalid or uses an unsupported format.".into());
        }
        store::Settings {
            accent: self.accent.clone(),
            theme: self.theme.clone(),
            scale: self.scale,
            appearance: self.appearance.clone(),
            ..Default::default()
        }
        .validate()
    }
}

#[tauri::command]
pub fn themes(state: tauri::State<'_, State>) -> Result<Vec<Theme>> {
    let db = state.db()?;
    let mut rows = db
        .prepare("SELECT data FROM themes ORDER BY name COLLATE NOCASE")
        .map_err(error)?;
    let values = rows
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(error)?;
    values
        .map(|row| serde_json::from_str(&row.map_err(error)?).map_err(error))
        .collect()
}

#[tauri::command]
pub fn store_theme(
    state: tauri::State<'_, State>,
    mut theme: Theme,
    previous: Option<String>,
) -> Result<()> {
    theme.name = theme.name.trim().to_owned();
    theme.validate()?;
    let mut db = state.db()?;
    let tx = db.transaction().map_err(error)?;
    if let Some(old) = previous {
        let changed = tx
            .execute(
                "UPDATE themes SET name=?, data=? WHERE name=? COLLATE NOCASE",
                params![
                    theme.name,
                    serde_json::to_string(&theme).map_err(error)?,
                    old
                ],
            )
            .map_err(error)?;
        if changed == 0 {
            return Err("The theme no longer exists.".into());
        }
    } else {
        let count: i64 = tx
            .query_row("SELECT COUNT(*) FROM themes", [], |row| row.get(0))
            .map_err(error)?;
        if count >= 100 {
            return Err("Delete a saved theme before adding another.".into());
        }
        tx.execute(
            "INSERT INTO themes(name,data) VALUES (?,?)",
            params![theme.name, serde_json::to_string(&theme).map_err(error)?],
        )
        .map_err(|e| {
            if e.sqlite_error_code() == Some(rusqlite::ErrorCode::ConstraintViolation) {
                "A theme with that name already exists.".to_owned()
            } else {
                error(e)
            }
        })?;
    }
    tx.commit().map_err(error)
}

#[tauri::command]
pub fn delete_theme(state: tauri::State<'_, State>, name: String) -> Result<()> {
    state
        .db()?
        .execute("DELETE FROM themes WHERE name=?", [name])
        .map_err(error)?;
    Ok(())
}

#[tauri::command]
pub async fn import_theme(app: AppHandle) -> Result<Option<Theme>> {
    let Some(file) = app
        .dialog()
        .file()
        .add_filter("Decky theme", &["json"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let mut theme: Theme =
        serde_json::from_slice(&read_limited(&dialog_path(file)?, 32 * 1024)?).map_err(error)?;
    theme.name = theme.name.trim().to_owned();
    theme.validate()?;
    Ok(Some(theme))
}

#[tauri::command]
pub async fn export_theme(app: AppHandle, theme: Theme) -> Result<bool> {
    theme.validate()?;
    let Some(file) = app
        .dialog()
        .file()
        .set_file_name("Decky-theme.json")
        .add_filter("Decky theme", &["json"])
        .blocking_save_file()
    else {
        return Ok(false);
    };
    fs::write(
        dialog_path(file)?,
        serde_json::to_vec_pretty(&theme).map_err(error)?,
    )
    .map_err(error)?;
    Ok(true)
}

#[tauri::command]
pub async fn choose_app_background(app: AppHandle) -> Result<bool> {
    let Some(file) = app
        .dialog()
        .file()
        .add_filter("Images", &["png", "jpg", "jpeg", "webp"])
        .blocking_pick_file()
    else {
        return Ok(false);
    };
    let bytes = encode_image(
        read_limited(&dialog_path(file)?, 20 * 1024 * 1024)?,
        (1600, 900),
    )?;
    let state = app.state::<State>();
    fs::write(state.dir.join("appearance-background.jpg"), bytes).map_err(error)?;
    let db = state.db()?;
    let mut settings = store::settings(&db)?;
    settings.appearance.background_enabled = true;
    store::put_settings(&db, &settings)?;
    Ok(true)
}

#[tauri::command]
pub fn app_background(state: tauri::State<'_, State>) -> Result<Option<String>> {
    let path = state.dir.join("appearance-background.jpg");
    if !path.is_file() {
        return Ok(None);
    }
    let bytes = read_limited(&path, 3 * 1024 * 1024)?;
    Ok(Some(format!(
        "data:image/jpeg;base64,{}",
        STANDARD.encode(bytes)
    )))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct GameMetadata {
    tags: Vec<String>,
    status: String,
    rating: u8,
    private: bool,
}
#[tauri::command]
pub fn game_metadata(
    state: tauri::State<'_, State>,
    id: String,
    metadata: GameMetadata,
) -> Result<()> {
    if metadata.tags.len() > 24
        || metadata.tags.iter().any(|tag| {
            tag.trim().is_empty() || tag.chars().count() > 32 || tag.chars().any(char::is_control)
        })
        || !STATUSES.contains(&metadata.status.as_str())
        || metadata.rating > 5
    {
        return Err("Check the game’s tags, completion status and rating.".into());
    }
    let db = state.db()?;
    let mut game = store::get(&db, &id)?;
    let mut seen = std::collections::HashSet::new();
    game.tags = metadata
        .tags
        .into_iter()
        .filter_map(|tag| {
            let clean = tag.trim();
            seen.insert(clean.to_lowercase()).then(|| clean.to_owned())
        })
        .collect();
    game.status = metadata.status;
    game.rating = metadata.rating;
    game.private = metadata.private;
    store::put(&db, &game)
}

#[tauri::command]
pub fn batch_games(state: tauri::State<'_, State>, ids: Vec<String>, action: String) -> Result<()> {
    if ids.len() > 2000 || !["hide", "show", "favorite", "unfavorite"].contains(&action.as_str()) {
        return Err("This bulk action is not supported.".into());
    }
    let mut db = state.db()?;
    let tx = db.transaction().map_err(error)?;
    for id in ids {
        let mut game = store::get(&tx, &id)?;
        match action.as_str() {
            "hide" => game.hidden = true,
            "show" => game.hidden = false,
            "favorite" => game.favorite = true,
            "unfavorite" => game.favorite = false,
            _ => unreachable!(),
        }
        store::put(&tx, &game)?;
    }
    tx.commit().map_err(error)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    id: i64,
    game_id: String,
    name: String,
    platform: String,
    started: i64,
    ended: i64,
    active: bool,
    hidden: bool,
    console: Option<String>,
    emulator: String,
}

#[tauri::command]
pub fn session_history(
    state: tauri::State<'_, State>,
    from: i64,
    until: i64,
    game_id: Option<String>,
) -> Result<Vec<Session>> {
    if from < 0 || until <= from {
        return Err("Select a valid date range.".into());
    }
    let db = state.db()?;
    let mut query = db.prepare(
        "SELECT s.id, s.game_id, json_extract(g.data,'$.name'), json_extract(g.data,'$.platform'),
                s.started,s.ended,s.active,coalesce(json_extract(g.data,'$.hidden'),0),json_extract(g.data,'$.retro.console'),s.emulator
         FROM sessions s JOIN games g ON g.id=s.game_id
         WHERE s.started < ?2 AND (s.ended > ?1 OR s.started >= ?1) AND (?3 IS NULL OR s.game_id=?3)
         ORDER BY s.started DESC,s.id DESC"
    ).map_err(error)?;
    let rows = query
        .query_map(params![from, until, game_id], |r| {
            Ok(Session {
                id: r.get(0)?,
                game_id: r.get(1)?,
                name: r.get(2)?,
                platform: r.get(3)?,
                started: r.get(4)?,
                ended: r.get(5)?,
                active: r.get(6)?,
                hidden: r.get(7)?,
                console: r.get(8)?,
                emulator: r.get(9)?,
            })
        })
        .map_err(error)?;
    rows.map(|r| r.map_err(error)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn portable_themes_accept_only_known_visual_settings() {
        let data = serde_json::json!({"version":1,"name":"Classic","accent":"#abcdef","theme":"dark","scale":100,"appearance":{"palette":"original"}});
        assert!(serde_json::from_value::<Theme>(data.clone())
            .unwrap()
            .validate()
            .is_ok());
        let mut modified = data.clone();
        modified["appearance"]["path"] = serde_json::json!("C:/Users/Example/image.jpg");
        assert!(serde_json::from_value::<Theme>(modified).is_err());
        let mut moved = data;
        moved["appearance"]["sidebarWidth"] = serde_json::json!(9999);
        assert!(serde_json::from_value::<Theme>(moved)
            .unwrap()
            .validate()
            .is_err());
    }
}
