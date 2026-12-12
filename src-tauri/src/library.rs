use crate::{
    detection,
    store::{self, error, Game, Result, Settings},
};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex, MutexGuard,
    },
    thread,
    time::Duration,
};
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
use tauri::{AppHandle, Emitter};

pub struct State {
    pub db: Mutex<Connection>,
    pub dir: PathBuf,
    pub scanning: AtomicBool,
    pub artwork_key: Option<String>,
}

impl State {
    pub fn db(&self) -> Result<MutexGuard<'_, Connection>> {
        self.db.lock().map_err(error)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub games: Vec<Game>,
    pub hidden: Vec<Game>,
    pub settings: Settings,
    pub collections: Vec<String>,
    pub workshop_collections: Vec<String>,
    pub all_time: i64,
    pub running: Vec<String>,
}

#[tauri::command]
pub fn snapshot(state: tauri::State<'_, State>) -> Result<Snapshot> {
    let db = state.db()?;
    let all_time = db
        .query_row(
            "SELECT COALESCE(SUM(ended-started),0) FROM sessions",
            [],
            |r| r.get(0),
        )
        .map_err(error)?;
    let mut stmt = db
        .prepare("SELECT game_id FROM sessions WHERE active=1")
        .map_err(error)?;
    let running = stmt
        .query_map([], |r| r.get(0))
        .map_err(error)?
        .collect::<rusqlite::Result<_>>()
        .map_err(error)?;
    drop(stmt);
    let settings = store::settings(&db)?;
    let mut games = store::games(&db)?;
    let mut collections = store::collections(&db)?;
    let workshop_collections =
        crate::workshop::extend_collections(&db, &mut games, &mut collections)?;
    drop(db);
    let mut readiness = HashMap::new();
    for game in &mut games {
        if let Some(retro) = &game.retro {
            let key = (&retro.console, &retro.emulator);
            let (id, ready) = readiness
                .entry(key)
                .or_insert_with(|| crate::retro::available(&settings.emulation, retro));
            game.retro_ready = *ready;
            game.retro_emulator = id.clone();
        }
    }
    let (hidden, games) = games.into_iter().partition(|g| g.hidden);
    Ok(Snapshot {
        games,
        hidden,
        settings,
        collections,
        workshop_collections,
        all_time,
        running,
    })
}

pub fn path_key(path: &Path) -> String {
    let path = path.to_string_lossy().replace('/', "\\").to_lowercase();
    if let Some(unc) = path.strip_prefix("\\\\?\\unc\\") {
        return format!("\\\\{unc}");
    }
    path.trim_start_matches("\\\\?\\")
        .trim_end_matches('\\')
        .to_owned()
}

struct ScanGuard<'a>(&'a AtomicBool);
impl Drop for ScanGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

pub fn refresh(state: &State) -> Result<usize> {
    if state.scanning.swap(true, Ordering::Acquire) {
        return Err("A scan is already running.".into());
    }
    let _guard = ScanGuard(&state.scanning);
    let settings = store::settings(&*state.db()?)?;
    let found = detection::detect(&settings);
    let mut db = state.db()?;
    let tx = db.transaction().map_err(error)?;
    let all = store::games(&tx)?;
    let manual_paths: HashSet<_> = all
        .iter()
        .filter(|g| g.platform == "Manual")
        .map(|g| path_key(Path::new(&g.exe)))
        .collect();
    let by_id: HashMap<_, _> = all.iter().map(|g| (g.id.as_str(), g)).collect();
    let mut seen = HashSet::new();
    let mut added = 0;
    for mut game in found {
        game.installed_at = std::fs::metadata(&game.root)
            .ok()
            .and_then(|meta| meta.created().ok())
            .and_then(|date| date.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|age| age.as_secs() as i64)
            .filter(|date| *date > 0 && *date <= store::now());
        let prior = by_id.get(game.id.as_str()).copied().or_else(|| {
            let root = path_key(Path::new(&game.root));
            if root.is_empty() {
                return None;
            }
            all.iter()
                .find(|g| {
                    !seen.contains(&g.id)
                        && g.platform == game.platform
                        && ((!game.uri.is_empty() && g.uri == game.uri)
                            || (game.platform == "Epic Games"
                                && path_key(Path::new(&g.root)) == root))
                })
                .or_else(|| {
                    all.iter().find(|g| {
                        !seen.contains(&g.id)
                            && g.platform == "Manual"
                            && path_key(Path::new(&g.exe)).starts_with(&format!("{root}\\"))
                    })
                })
        });
        if let Some(previous) = prior {
            let mut merged = previous.clone();
            if !merged.custom_name {
                merged.name = game.name;
            }
            let moved = !previous.root.is_empty()
                && path_key(Path::new(&previous.root)) != path_key(Path::new(&game.root));
            let previous_install = format!("{}\\", path_key(Path::new(&previous.root)));
            if merged.exe.is_empty()
                || !Path::new(&merged.exe).is_file()
                || (moved && path_key(Path::new(&merged.exe)).starts_with(&previous_install))
            {
                merged.exe = game.exe;
            }
            merged.root = game.root;
            merged.installed_at = game.installed_at.or(merged.installed_at);
            merged.steam_id = game.steam_id.or(merged.steam_id);
            merged.platform = game.platform;
            merged.uri = game.uri;
            merged.missing = false;
            game = merged;
        } else if (!game.exe.is_empty() && manual_paths.contains(&path_key(Path::new(&game.exe))))
            || (!game.root.is_empty()
                && manual_paths
                    .iter()
                    .any(|exe| exe.starts_with(&format!("{}\\", path_key(Path::new(&game.root))))))
        {
            continue;
        } else {
            added += 1;
        }
        seen.insert(game.id.clone());
        store::put(&tx, &game)?;
    }
    for mut game in all {
        if seen.contains(&game.id) {
            continue;
        }
        if game.platform == "Manual" {
            game.missing = !Path::new(&game.exe).is_file();
        } else if settings.platforms.contains(&game.platform) {
            game.missing = !Path::new(&game.root).is_dir()
                || (game.platform != "Steam"
                    && !game.exe.is_empty()
                    && !Path::new(&game.exe).is_file());
            // Platform metadata is authoritative for Steam entries, even if files were left behind.
            if game.platform == "Steam" {
                game.missing = true;
            }
        } else {
            continue;
        }
        store::put(&tx, &game)?;
    }
    tx.commit().map_err(error)?;
    Ok(added)
}

#[tauri::command]
pub async fn scan(app: AppHandle) -> Result<usize> {
    use tauri::Manager;
    tauri::async_runtime::spawn_blocking(move || refresh(&app.state::<State>()))
        .await
        .map_err(error)?
}

pub fn dialog_path(p: tauri_plugin_dialog::FilePath) -> Result<PathBuf> {
    p.into_path().map_err(error)
}

#[tauri::command]
pub async fn import_game(app: AppHandle) -> Result<Option<String>> {
    use tauri::Manager;
    use tauri_plugin_dialog::DialogExt;
    let Some(file) = app
        .dialog()
        .file()
        .set_title("Add a Windows game")
        .add_filter("Windows application", &["exe"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = dialog_path(file)?;
    if !store::is_exe(&path) || !path.is_file() {
        return Err("Choose an existing Windows executable.".into());
    }
    let state = app.state::<State>();
    let db = state.db()?;
    let key = path_key(&path);
    let games = store::games(&db)?;
    let existing = games
        .iter()
        .find(|g| !g.exe.is_empty() && path_key(Path::new(&g.exe)) == key)
        .or_else(|| {
            games
                .iter()
                .filter(|g| g.exe.is_empty() && !g.root.is_empty())
                .filter(|g| key.starts_with(&format!("{}\\", path_key(Path::new(&g.root)))))
                .max_by_key(|g| g.root.len())
        });
    let mut game = existing.cloned().unwrap_or_else(|| Game {
        id: format!("manual:{key}"),
        name: path
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        exe: path.to_string_lossy().into_owned(),
        ..Default::default()
    });
    if game.exe.is_empty() {
        game.exe = path.to_string_lossy().into_owned();
    }
    game.hidden = false;
    game.missing = false;
    store::put(&db, &game)?;
    Ok(Some(game.id))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Edit {
    name: String,
    favorite: bool,
    notes: String,
    args: Vec<String>,
    collections: Vec<String>,
}

#[tauri::command]
pub fn edit_game(state: tauri::State<'_, State>, id: String, edit: Edit) -> Result<()> {
    if edit.name.trim().is_empty()
        || edit.name.len() > 300
        || edit.args.len() > 64
        || edit.notes.len() > 10_000
        || edit.args.iter().any(|a| a.len() > 4096 || a.contains('\0'))
    {
        return Err("Enter a valid title, note and launch arguments.".into());
    }
    let db = state.db()?;
    let mut game = store::get(&db, &id)?;
    let available = store::collections(&db)?;
    let requested = edit
        .collections
        .into_iter()
        .filter(|c| available.contains(c) || !c.starts_with("Workshop · "))
        .collect::<Vec<_>>();
    if requested.iter().any(|c| !available.contains(c)) {
        return Err("A selected collection no longer exists.".into());
    }
    game.custom_name |= game.name != edit.name.trim();
    game.name = edit.name.trim().to_owned();
    game.notes = edit.notes;
    game.favorite = edit.favorite;
    game.args = edit.args;
    game.collections = requested;
    store::put(&db, &game)
}

#[tauri::command]
pub fn favorite(state: tauri::State<'_, State>, id: String) -> Result<()> {
    let db = state.db()?;
    let mut game = store::get(&db, &id)?;
    game.favorite = !game.favorite;
    store::put(&db, &game)
}

#[tauri::command]
pub fn hide_game(state: tauri::State<'_, State>, id: String) -> Result<()> {
    let db = state.db()?;
    let mut game = store::get(&db, &id)?;
    game.hidden = true;
    store::put(&db, &game)
}

#[tauri::command]
pub fn collection(state: tauri::State<'_, State>, name: String, remove: bool) -> Result<()> {
    let name = name.trim();
    if name.is_empty() || name.len() > 100 {
        return Err("Enter a collection name under 100 characters.".into());
    }
    let mut db = state.db()?;
    let tx = db.transaction().map_err(error)?;
    if remove {
        tx.execute("DELETE FROM collections WHERE name=?", [name])
            .map_err(error)?;
        for mut game in store::games(&tx)? {
            let len = game.collections.len();
            game.collections.retain(|c| !c.eq_ignore_ascii_case(name));
            if game.collections.len() != len {
                store::put(&tx, &game)?;
            }
        }
    } else {
        let created = tx
            .execute("INSERT OR IGNORE INTO collections VALUES (?)", [name])
            .map_err(error)?;
        if created == 0 {
            return Err("A collection with that name already exists.".into());
        }
    }
    tx.commit().map_err(error)
}

#[tauri::command]
pub async fn choose_exe(app: AppHandle, id: String) -> Result<()> {
    use tauri::Manager;
    use tauri_plugin_dialog::DialogExt;
    let Some(file) = app
        .dialog()
        .file()
        .set_title("Choose the game executable")
        .add_filter("Windows application", &["exe"])
        .blocking_pick_file()
    else {
        return Ok(());
    };
    let path = dialog_path(file)?;
    if !store::is_exe(&path) || !path.is_file() {
        return Err("Choose an existing Windows executable.".into());
    }
    let state = app.state::<State>();
    let db = state.db()?;
    let mut game = store::get(&db, &id)?;
    let key = path_key(&path);
    if store::games(&db)?
        .iter()
        .any(|g| g.id != id && !g.exe.is_empty() && path_key(Path::new(&g.exe)) == key)
    {
        return Err("This executable already belongs to another library entry.".into());
    }
    game.exe = path.to_string_lossy().into_owned();
    game.missing = false;
    store::put(&db, &game)
}

#[tauri::command]
pub fn launch_game(
    app: AppHandle,
    state: tauri::State<'_, State>,
    id: String,
    big_picture: Option<bool>,
) -> Result<()> {
    let (game, settings) = {
        let db = state.db()?;
        (store::get(&db, &id)?, store::settings(&db)?)
    };
    if !game.hidden && game.retro.is_some() {
        return crate::retro::launch(&app, &game, &settings, big_picture.unwrap_or(false));
    }
    let prefs = settings.controller;
    if game.hidden || game.missing {
        return Err("This game is unavailable. Rescan or set its executable.".into());
    }
    if game.args.is_empty() && !game.uri.is_empty() && detection::valid_uri(&game) {
        if let Some(app_id) = game.uri.strip_prefix("shell:AppsFolder\\") {
            std::process::Command::new("explorer.exe")
                .arg(format!("shell:AppsFolder\\{app_id}"))
                .spawn()
                .map_err(error)?;
        } else {
            open::that(&game.uri).map_err(error)?;
        }
        crate::handoff::begin(&app, id, big_picture.unwrap_or(false), prefs);
        return Ok(());
    }
    let path = Path::new(&game.exe);
    if !store::is_exe(path) || !path.is_file() {
        return Err("Set an installed game executable in Game settings first.".into());
    }
    std::process::Command::new(path)
        .args(game.args)
        .current_dir(path.parent().ok_or("Invalid executable location.")?)
        .spawn()
        .map_err(error)?;
    crate::handoff::begin(&app, id, big_picture.unwrap_or(false), prefs);
    Ok(())
}

fn excluded(path: &Path) -> bool {
    let name = path
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase();
    [
        "launcher",
        "crash",
        "unins",
        "setup",
        "easyanticheat",
        "battleye",
        "bootstrap",
        "redist",
        "updater",
        "helper",
        "installer",
    ]
    .iter()
    .any(|s| name.contains(s))
        || [
            "steam",
            "steamwebhelper",
            "epicgameslauncher",
            "eadesktop",
            "origin",
            "gog galaxy",
            "galaxyclient",
            "ubisoftconnect",
            "upc",
            "gamelaunchhelper",
        ]
        .contains(&name.as_str())
}

fn sample(app: &AppHandle, state: &State, system: &mut System) -> Result<bool> {
    use tauri::Manager;
    let emulation = app.state::<crate::retro::Runtime>().running()?;
    let games = {
        let db = state.db()?;
        let mut stmt = db.prepare("SELECT data FROM games").map_err(error)?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(error)?;
        rows.map(|r| serde_json::from_str::<Game>(&r.map_err(error)?).map_err(error))
            .collect::<Result<Vec<_>>>()?
    };
    let candidates: Vec<_> = games
        .iter()
        .filter(|g| !g.missing && g.retro.is_none())
        .map(|g| {
            let path = Path::new(&g.exe);
            let exe = store::is_exe(path).then(|| path_key(path));
            let root = Path::new(&g.root);
            let root = (exe.is_none() && root.is_absolute() && root.components().count() > 2)
                .then(|| format!("{}\\", path_key(root)));
            (g.id.as_str(), exe, root)
        })
        .collect();
    system.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing().with_exe(UpdateKind::OnlyIfNotSet),
    );
    let mut running = HashSet::new();
    for process in system.processes().values() {
        let Some(path) = process.exe().filter(|p| !excluded(p)) else {
            continue;
        };
        let key = path_key(path);
        // Track an exact configured executable before considering installation folders.
        let game = candidates
            .iter()
            .find(|(_, exe, _)| exe.as_ref() == Some(&key))
            .or_else(|| {
                candidates
                    .iter()
                    .filter(|(_, _, root)| root.as_ref().is_some_and(|p| key.starts_with(p)))
                    .max_by_key(|(_, _, root)| root.as_ref().map(String::len))
            });
        if let Some((id, _, _)) = game {
            running.insert(*id);
        }
    }
    running.extend(emulation.keys().map(String::as_str));
    let mut db = state.db()?;
    let tx = db.transaction().map_err(error)?;
    let stamp = store::now();
    // Close interrupted sessions at their last observed timestamp.
    tx.execute(
        "UPDATE sessions SET active=0 WHERE active=1 AND (ended<? OR ended>?)",
        params![stamp - 12, stamp],
    )
    .map_err(error)?;
    let active: HashSet<String> = {
        let mut stmt = tx
            .prepare("SELECT game_id FROM sessions WHERE active=1")
            .map_err(error)?;
        let rows = stmt.query_map([], |r| r.get(0)).map_err(error)?;
        rows.collect::<rusqlite::Result<_>>().map_err(error)?
    };
    for id in &running {
        if active.contains(*id) {
            tx.execute(
                "UPDATE sessions SET ended=? WHERE game_id=? AND active=1",
                params![stamp, id],
            )
            .map_err(error)?;
        } else {
            tx.execute(
                "INSERT INTO sessions (game_id,started,ended,emulator) SELECT id,?,?,? FROM games WHERE id=?",
                params![stamp, stamp, emulation.get(*id).map(String::as_str).unwrap_or(""),id],
            )
            .map_err(error)?;
        }
    }
    for id in active.iter().filter(|id| !running.contains(id.as_str())) {
        tx.execute(
            "UPDATE sessions SET active=0 WHERE game_id=? AND active=1",
            [id],
        )
        .map_err(error)?;
    }
    tx.commit().map_err(error)?;
    drop(db);
    for id in active.iter().filter(|id| !running.contains(id.as_str())) {
        crate::retro_saves::session_ended(app, id);
    }
    Ok(!active.is_empty() || !running.is_empty())
}

pub fn start_tracker(app: AppHandle) {
    use tauri::Manager;
    thread::spawn(move || {
        let state = app.state::<State>();
        let mut system = System::new();
        loop {
            match sample(&app, &state, &mut system) {
                Ok(true) => {
                    let _ = app.emit("library-changed", ());
                }
                Err(err) => {
                    eprintln!("Decky tracker: {err}");
                }
                _ => {}
            }
            if let Err(err) = crate::handoff::observe(&app, &state) {
                eprintln!("Decky launch tracking: {err}");
            }
            thread::sleep(Duration::from_secs(4));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn path_keys_normalize_windows_paths() {
        assert_eq!(
            path_key(Path::new(r"\\?\D:\Games\Example.EXE")),
            r"d:\games\example.exe"
        );
        assert_eq!(
            path_key(Path::new(r"\\?\UNC\Server\Share\Game.exe")),
            r"\\server\share\game.exe"
        );
    }
}
