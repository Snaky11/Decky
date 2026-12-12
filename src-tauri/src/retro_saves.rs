use crate::{
    library::{dialog_path, State},
    retro::{self, Preferences},
    store::{self, error, Game, Result},
};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

const LIMIT: u64 = 32 * 1024 * 1024;
#[derive(Default)]
pub struct BackupLock(Mutex<()>);
impl BackupLock {
    pub fn before_launch(&self) -> Result<std::sync::MutexGuard<'_, ()>> {
        self.0.try_lock().map_err(|_| {
            "A save backup operation is in progress. Try launching again when it finishes.".into()
        })
    }
}

#[derive(Serialize, Deserialize, Clone)]
struct Version {
    id: String,
    created: i64,
    file: String,
    bytes: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Overview {
    save_file: Option<String>,
    backups: Vec<Version>,
}

pub fn save_format(path: &Path) -> bool {
    path.extension().and_then(|x| x.to_str()).is_some_and(|x| {
        [
            "sav", "srm", "dsv", "rtc", "eep", "fla", "sra", "mpk", "mcr", "mcd", "ps2",
        ]
        .contains(&x.to_ascii_lowercase().as_str())
    })
}

fn save_path(game: &Game, prefs: &Preferences, include_missing: bool) -> Option<PathBuf> {
    let content = game.retro.as_ref()?;
    if !content.save_file.is_empty() {
        let path = PathBuf::from(&content.save_file);
        return (path.is_absolute() && save_format(&path) && (include_missing || path.is_file()))
            .then_some(path);
    }
    let emulator = retro::emulator_for(prefs, content)?;
    let rom = Path::new(&content.path);
    let root = if emulator.save_dir.is_empty() {
        rom.parent()?
    } else {
        Path::new(&emulator.save_dir)
    };
    let extension = match emulator.kind.as_str() {
        "mGBA" | "melonDS" => "sav",
        "RetroArch" if !emulator.save_dir.is_empty() => "srm",
        _ => return None,
    };
    let mut path = root.join(rom.file_name()?);
    path.set_extension(extension);
    (include_missing || path.is_file()).then_some(path)
}

fn folder(state: &State, prefs: &Preferences, id: &str) -> PathBuf {
    let root = if prefs.backup_dir.is_empty() {
        state.dir.clone()
    } else {
        PathBuf::from(&prefs.backup_dir)
    };
    root.join("decky-save-backups").join(retro::stable_id(id))
}
fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 24 && id.bytes().all(|c| c.is_ascii_digit())
}
fn version(path: &Path) -> Result<Version> {
    let mut file = fs::File::open(path).map_err(error)?;
    let mut prefix = [0u8; 4];
    file.read_exact(&mut prefix).map_err(error)?;
    let bound = u32::from_le_bytes(prefix) as usize;
    if bound > 8192 {
        return Err("Invalid save backup header.".into());
    }
    let mut header = vec![0u8; bound];
    file.read_exact(&mut header).map_err(error)?;
    let info: Version = serde_json::from_slice(&header).map_err(error)?;
    if !valid_id(&info.id)
        || path.file_stem().and_then(|x| x.to_str()) != Some(&info.id)
        || info.bytes as u64 > LIMIT
        || file.metadata().map_err(error)?.len() != 4 + bound as u64 + info.bytes as u64
    {
        return Err("Invalid save backup.".into());
    }
    Ok(info)
}
fn versions(root: &Path) -> Vec<Version> {
    let mut list: Vec<_> = fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| {
            e.file_type().is_ok_and(|t| t.is_file())
                && e.path().extension().is_some_and(|x| x == "deckysave")
        })
        .take(300)
        .filter_map(|e| version(&e.path()).ok())
        .collect();
    list.sort_by(|a, b| b.id.cmp(&a.id));
    list
}
fn context(state: &State, id: &str) -> Result<(Game, Preferences, PathBuf)> {
    let db = state.db()?;
    let game = store::get(&db, id)?;
    if game.retro.is_none() {
        return Err("Choose a retro game.".into());
    }
    let prefs = store::settings(&db)?.emulation;
    let root = folder(state, &prefs, id);
    Ok((game, prefs, root))
}
fn is_running(app: &AppHandle, id: &str) -> Result<bool> {
    Ok(app.state::<retro::Runtime>().running()?.contains_key(id))
}
fn capture(path: &Path, root: &Path, retain: usize) -> Result<Version> {
    let mut input = fs::File::open(path).map_err(error)?;
    if !input.metadata().map_err(error)?.is_file() {
        return Err("Choose a regular save file.".into());
    }
    let mut bytes = Vec::new();
    Read::by_ref(&mut input)
        .take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(error)?;
    if bytes.len() as u64 > LIMIT {
        return Err("Save backups support individual files up to 32 MiB.".into());
    }
    let id = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(error)?
        .as_nanos()
        .to_string();
    let info = Version {
        id: id.clone(),
        created: store::now(),
        file: path
            .file_name()
            .ok_or("Invalid save filename.")?
            .to_string_lossy()
            .into_owned(),
        bytes: bytes.len(),
    };
    let header = serde_json::to_vec(&info).map_err(error)?;
    fs::create_dir_all(root).map_err(error)?;
    let mut output = tempfile::NamedTempFile::new_in(root).map_err(error)?;
    output
        .write_all(&(header.len() as u32).to_le_bytes())
        .map_err(error)?;
    output.write_all(&header).map_err(error)?;
    output.write_all(&bytes).map_err(error)?;
    output.as_file().sync_all().map_err(error)?;
    output
        .persist_noclobber(root.join(format!("{id}.deckysave")))
        .map_err(error)?;
    for old in versions(root).into_iter().skip(retain) {
        fs::remove_file(root.join(format!("{}.deckysave", old.id))).map_err(error)?;
    }
    Ok(info)
}
fn restore_file(root: &Path, id: &str, path: &Path) -> Result<()> {
    if !valid_id(id) {
        return Err("Choose an existing backup.".into());
    }
    let backup = root.join(format!("{id}.deckysave"));
    if !fs::symlink_metadata(&backup)
        .map_err(error)?
        .file_type()
        .is_file()
    {
        return Err("The backup is unavailable.".into());
    }
    let info = version(&backup)?;
    let mut reader = fs::File::open(backup).map_err(error)?;
    let mut length = [0u8; 4];
    reader.read_exact(&mut length).map_err(error)?;
    let mut header = vec![0; u32::from_le_bytes(length).min(8192) as usize];
    reader.read_exact(&mut header).map_err(error)?;
    let mut output = tempfile::NamedTempFile::new_in(path.parent().ok_or("Invalid save folder.")?)
        .map_err(error)?;
    if std::io::copy(&mut reader.take(info.bytes as u64), &mut output).map_err(error)?
        != info.bytes as u64
    {
        return Err("The backup is incomplete.".into());
    }
    output.as_file().sync_all().map_err(error)?;
    output.persist(path).map_err(error)?;
    Ok(())
}

#[tauri::command]
pub async fn retro_saves(app: AppHandle, id: String) -> Result<impl Serialize> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<State>();
        let (game, prefs, root) = context(&state, &id)?;
        Ok(Overview {
            save_file: save_path(&game, &prefs, false).map(|p| p.to_string_lossy().into_owned()),
            backups: versions(&root),
        })
    })
    .await
    .map_err(error)?
}
#[tauri::command]
pub async fn retro_backup(
    app: AppHandle,
    id: String,
    action: String,
    version_id: Option<String>,
    confirmed: Option<bool>,
) -> Result<bool> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<State>();
        let (game, prefs, root) = context(&state, &id)?;
        let mut export = None;
        if action == "export" {
            let id = version_id
                .as_deref()
                .filter(|id| valid_id(id))
                .ok_or("Choose an existing backup.")?;
            let info = version(&root.join(format!("{id}.deckysave")))?;
            let suggested = Path::new(&info.file)
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("save.sav");
            let Some(path) = app
                .dialog()
                .file()
                .set_file_name(suggested)
                .blocking_save_file()
            else {
                return Ok(false);
            };
            export = Some(dialog_path(path)?);
        }
        let lock = app.state::<BackupLock>();
        let _guard = lock.0.lock().map_err(error)?;
        match action.as_str() {
            "create" => {
                if is_running(&app, &id)? {
                    return Err("Close the emulator before backing up this save.".into());
                }
                let save =
                    save_path(&game, &prefs, false).ok_or("No supported save file was found.")?;
                capture(&save, &root, prefs.retain)?;
            }
            "restore" => {
                if confirmed != Some(true) {
                    return Err("Confirm that Decky can replace the current save.".into());
                }
                if is_running(&app, &id)? {
                    return Err("Close the emulator before restoring this save.".into());
                }
                let save = save_path(&game, &prefs, true)
                    .ok_or("Configure the destination save file before restoring.")?;
                restore_file(&root, version_id.as_deref().unwrap_or_default(), &save)?;
            }
            "export" => restore_file(
                &root,
                version_id.as_deref().unwrap_or_default(),
                &export.ok_or("Choose an export path.")?,
            )?,
            _ => return Err("Unknown save backup operation.".into()),
        }
        Ok(true)
    })
    .await
    .map_err(error)?
}
pub fn session_ended(app: &AppHandle, id: &str) {
    let state = app.state::<State>();
    let Ok((game, prefs, root)) = context(&state, id) else {
        return;
    };
    if !prefs.backup_after_play {
        return;
    }
    let Some(save) = save_path(&game, &prefs, false) else {
        return;
    };
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let lock = app.state::<BackupLock>();
        let result = lock.0.lock().map_err(error).and_then(|_guard| {
            if is_running(&app, &game.id)? {
                return Err("The game was relaunched before the backup started.".into());
            }
            capture(&save, &root, prefs.retain)
        });
        let payload = match result {
            Ok(_) => {
                serde_json::json!({"message":format!("Backed up {}’s save.",game.name),"error":false})
            }
            Err(err) => {
                serde_json::json!({"message":format!("Could not back up {}’s save. {err}",game.name),"error":true})
            }
        };
        let _ = app.emit("retro-save-notice", payload);
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn retention_and_restore_preserve_exact_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("Test Game.sav");
        let root = dir.path().join("backup");
        fs::write(&path, b"first").unwrap();
        let first = capture(&path, &root, 2).unwrap();
        fs::write(&path, b"second").unwrap();
        let second = capture(&path, &root, 2).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"second");
        restore_file(&root, &first.id, &path).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"first");
        capture(&path, &root, 2).unwrap();
        assert_eq!(versions(&root).len(), 2);
        assert!(restore_file(&root, &first.id, &path).is_err());
        restore_file(&root, &second.id, &path).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"second");
    }
}
