use crate::{
    library::{dialog_path, path_key, State},
    store::{self, error, Game, Result},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    hash::{DefaultHasher, Hash, Hasher},
    path::{Path, PathBuf},
    process::{Child, Command},
    sync::{
        atomic::{AtomicU8, Ordering},
        Mutex,
    },
};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct RetroGame {
    pub console: String,
    pub path: String,
    pub emulator: String,
    pub fullscreen: Option<bool>,
    pub save_file: String,
    pub metadata: Metadata,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Metadata {
    pub title: String,
    pub year: String,
    pub developer: String,
    pub publisher: String,
    pub genre: String,
    pub description: String,
    pub source: String,
    pub artwork_id: Option<u64>,
    pub checked_name: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Emulator {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub exe: String,
    pub systems: Vec<String>,
    pub args: Vec<String>,
    pub core: String,
    pub save_dir: String,
    pub config_dir: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Directory {
    pub path: String,
    pub console: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Preferences {
    pub emulators: Vec<Emulator>,
    pub directories: Vec<Directory>,
    pub defaults: BTreeMap<String, String>,
    pub formats: BTreeMap<String, Vec<String>>,
    pub autoscan: bool,
    pub fullscreen: bool,
    pub visibility: String,
    pub metadata: bool,
    pub backup_after_play: bool,
    pub backup_dir: String,
    pub retain: usize,
    pub minimize: bool,
    pub restore: bool,
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            emulators: vec![],
            directories: vec![],
            defaults: Default::default(),
            formats: Default::default(),
            autoscan: true,
            fullscreen: true,
            visibility: "both".into(),
            metadata: false,
            backup_after_play: false,
            backup_dir: String::new(),
            retain: 5,
            minimize: false,
            restore: true,
        }
    }
}

pub struct Adapter {
    pub kind: &'static str,
    pub names: &'static [&'static str],
    pub systems: &'static [&'static str],
    pub site: &'static str,
}

pub const CONSOLES: &[(&str, &[&str])] = &[
    (
        "Nintendo Entertainment System",
        &["nes", "fds", "unf", "unif"],
    ),
    ("Super Nintendo", &["sfc", "smc"]),
    ("Nintendo 64", &["n64", "z64", "v64"]),
    ("GameCube", &["iso", "gcm", "gcz", "rvz", "wia", "ciso"]),
    ("Wii", &["iso", "wbfs", "gcz", "rvz", "wia", "ciso"]),
    ("Wii U", &["wua", "wud", "wux", "rpx"]),
    ("Nintendo Switch", &["nsp", "xci", "nro"]),
    ("Game Boy", &["gb"]),
    ("Game Boy Color", &["gbc"]),
    ("Game Boy Advance", &["gba"]),
    ("Nintendo DS", &["nds", "dsi"]),
    ("PlayStation", &["cue", "chd", "pbp", "m3u"]),
    ("PlayStation 2", &["iso", "bin", "chd", "cso", "gz", "elf"]),
    ("PlayStation 3", &["bin"]),
    ("PlayStation Portable", &["iso", "cso", "chd", "pbp"]),
    ("Sega Genesis", &["md", "gen", "smd"]),
];

pub const ADAPTERS: &[Adapter] = &[
    Adapter {
        kind: "Cemu",
        names: &["cemu.exe"],
        systems: &["Wii U"],
        site: "https://cemu.info/",
    },
    Adapter {
        kind: "Citron",
        names: &["citron.exe"],
        systems: &["Nintendo Switch"],
        site: "",
    },
    Adapter {
        kind: "Dolphin",
        names: &["dolphin.exe", "dolphin-emu.exe"],
        systems: &["GameCube", "Wii"],
        site: "https://dolphin-emu.org/",
    },
    Adapter {
        kind: "RetroArch",
        names: &["retroarch.exe"],
        systems: &[],
        site: "https://www.retroarch.com/",
    },
    Adapter {
        kind: "PCSX2",
        names: &[
            "pcsx2-qt.exe",
            "pcsx2-qtx64.exe",
            "pcsx2.exe",
            "pcsx2-avx2.exe",
            "pcsx2-sse4.exe",
        ],
        systems: &["PlayStation 2"],
        site: "https://pcsx2.net/docs/advanced/cli/",
    },
    Adapter {
        kind: "RPCS3",
        names: &["rpcs3.exe"],
        systems: &["PlayStation 3"],
        site: "https://rpcs3.net/",
    },
    Adapter {
        kind: "PPSSPP",
        names: &["ppssppwindows64.exe", "ppssppwindows.exe", "ppsspp.exe"],
        systems: &["PlayStation Portable"],
        site: "https://www.ppsspp.org/docs/reference/command-line/",
    },
    Adapter {
        kind: "DuckStation",
        names: &[
            "duckstation-qt-x64-release.exe",
            "duckstation-qt-x64-releaseltcg.exe",
            "duckstation-qt.exe",
        ],
        systems: &["PlayStation"],
        site: "https://www.duckstation.org/",
    },
    Adapter {
        kind: "melonDS",
        names: &["melonds.exe"],
        systems: &["Nintendo DS"],
        site: "https://melonds.kuribo64.net/",
    },
    Adapter {
        kind: "mGBA",
        names: &["mgba.exe", "mgba-qt.exe"],
        systems: &["Game Boy", "Game Boy Color", "Game Boy Advance"],
        site: "https://mgba.io/",
    },
    Adapter {
        kind: "Project64",
        names: &["project64.exe"],
        systems: &["Nintendo 64"],
        site: "https://www.pj64-emu.com/",
    },
];

fn adapter(kind: &str) -> Option<&'static Adapter> {
    ADAPTERS.iter().find(|a| a.kind == kind)
}
fn clean(value: &str, limit: usize) -> bool {
    value.len() <= limit && !value.contains('\0')
}
pub fn valid_args(args: &[String]) -> bool {
    args.len() <= 64 && args.iter().all(|arg| clean(arg, 4096))
}
fn absolute(value: &str) -> bool {
    clean(value, 4096) && Path::new(value).is_absolute()
}
fn optional_path(value: &str) -> bool {
    value.is_empty() || absolute(value)
}
fn console_name(name: &str) -> bool {
    !name.trim().is_empty() && name.len() <= 90 && !name.chars().any(char::is_control)
}

impl Preferences {
    pub fn valid(&self) -> bool {
        let mut ids = HashSet::new();
        self.emulators.len() <= 64
            && self.directories.len() <= 64
            && self.formats.len() <= 32
            && matches!(self.visibility.as_str(), "both" | "library" | "retro")
            && (1..=30).contains(&self.retain)
            && optional_path(&self.backup_dir)
            && self.emulators.iter().all(|e| {
                !e.id.is_empty()
                    && clean(&e.id, 90)
                    && ids.insert(&e.id)
                    && (adapter(&e.kind).is_some() || e.kind == "Custom")
                    && console_name(&e.name)
                    && absolute(&e.exe)
                    && store::is_exe(Path::new(&e.exe))
                    && e.systems.len() <= 40
                    && e.systems.iter().all(|c| console_name(c))
                    && valid_args(&e.args)
                    && optional_path(&e.core)
                    && optional_path(&e.save_dir)
                    && optional_path(&e.config_dir)
            })
            && self
                .directories
                .iter()
                .all(|d| absolute(&d.path) && (d.console.is_empty() || console_name(&d.console)))
            && self.defaults.iter().all(|(c, id)| {
                console_name(c)
                    && self
                        .emulators
                        .iter()
                        .any(|e| &e.id == id && compatible(e, c))
            })
            && self.formats.iter().all(|(c, formats)| {
                console_name(c)
                    && !formats.is_empty()
                    && formats.len() <= 32
                    && formats.iter().all(|ext| {
                        !ext.is_empty()
                            && ext.len() <= 10
                            && ext
                                .bytes()
                                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
                            && !["exe", "com", "bat", "cmd", "ps1", "dll", "lnk", "msi"]
                                .contains(&ext.as_str())
                    })
            })
    }
}
impl RetroGame {
    pub fn valid(&self) -> bool {
        console_name(&self.console)
            && absolute(&self.path)
            && optional_path(&self.save_file)
            && clean(&self.emulator, 90)
            && clean(&self.metadata.title, 300)
            && clean(&self.metadata.year, 8)
            && clean(&self.metadata.developer, 300)
            && clean(&self.metadata.publisher, 300)
            && clean(&self.metadata.genre, 300)
            && clean(&self.metadata.description, 4000)
            && clean(&self.metadata.source, 100)
            && clean(&self.metadata.checked_name, 300)
    }
}

pub fn stable_id(value: &str) -> String {
    let mut hasher = DefaultHasher::new();
    value.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

pub fn compatible(e: &Emulator, console: &str) -> bool {
    if let Some(a) = adapter(&e.kind).filter(|a| !a.systems.is_empty()) {
        return a.systems.contains(&console);
    }
    e.systems.iter().any(|c| c == console)
}

pub fn emulator_for<'a>(prefs: &'a Preferences, game: &RetroGame) -> Option<&'a Emulator> {
    let matches = |e: &&Emulator| compatible(e, &game.console);
    if !game.emulator.is_empty() {
        return prefs
            .emulators
            .iter()
            .filter(matches)
            .find(|e| e.id == game.emulator);
    }
    if let Some(id) = prefs.defaults.get(&game.console) {
        return prefs.emulators.iter().filter(matches).find(|e| &e.id == id);
    }
    prefs.emulators.iter().filter(matches).find(|e| ready(e))
}

fn ready(e: &Emulator) -> bool {
    store::is_exe(Path::new(&e.exe))
        && Path::new(&e.exe).is_file()
        && (e.kind != "RetroArch"
            || (extension(Path::new(&e.core)) == "dll" && Path::new(&e.core).is_file()))
        && (!["Custom", "Citron"].contains(&e.kind.as_str())
            || e.args.iter().filter(|s| s.as_str() == "{game}").count() == 1)
}

pub fn available(prefs: &Preferences, g: &RetroGame) -> (String, bool) {
    emulator_for(prefs, g)
        .map(|e| (e.id.clone(), ready(e)))
        .unwrap_or_default()
}

#[tauri::command]
pub async fn retro_can_launch(app: AppHandle, id: String) -> Result<bool> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<State>();
        let (game, prefs) = {
            let db = state.db()?;
            (store::get(&db, &id)?, store::settings(&db)?.emulation)
        };
        let Some(retro) = game.retro.as_ref() else {
            return Ok(false);
        };
        let missing = !Path::new(&retro.path).is_file();
        if missing != game.missing {
            let db = state.db()?;
            let mut current = store::get(&db, &id)?;
            if current.retro.as_ref().is_some_and(|r| r.path == retro.path) {
                current.missing = missing;
                store::put(&db, &current)?;
            }
            drop(db);
            let _ = app.emit("library-changed", ());
        }
        Ok(!game.hidden && !missing && available(&prefs, retro).1)
    })
    .await
    .map_err(error)?
}

fn extension(file: &Path) -> String {
    file.extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}

fn recognized(prefs: &Preferences, path: &Path, system: &str) -> bool {
    let ext = extension(path);
    if system == "PlayStation 3" {
        return path
            .file_name()
            .is_some_and(|n| n.eq_ignore_ascii_case("EBOOT.BIN"))
            && path
                .parent()
                .and_then(Path::file_name)
                .is_some_and(|n| n.eq_ignore_ascii_case("USRDIR"));
    }
    CONSOLES
        .iter()
        .any(|(console, formats)| *console == system && formats.contains(&ext.as_str()))
        || prefs
            .formats
            .get(system)
            .is_some_and(|formats| formats.contains(&ext))
}

fn identify(prefs: &Preferences, path: &Path, specified: &str) -> Option<String> {
    if !specified.is_empty() {
        return recognized(prefs, path, specified).then(|| specified.to_owned());
    }
    if recognized(prefs, path, "PlayStation 3") {
        return Some("PlayStation 3".into());
    }
    let candidates: Vec<_> = CONSOLES
        .iter()
        .map(|(c, _)| *c)
        .chain(
            prefs
                .formats
                .keys()
                .map(String::as_str)
                .filter(|key| !CONSOLES.iter().any(|(c, _)| c == key)),
        )
        .filter(|c| recognized(prefs, path, c))
        .collect();
    match candidates.as_slice() {
        [console] => Some(console.to_string()),
        _ => None,
    }
}

fn canonical_string(path: &Path) -> Result<String> {
    let result = fs::canonicalize(path).map_err(error)?;
    let display = result
        .to_str()
        .ok_or("This path cannot be represented in the library.")?;
    Ok(display
        .strip_prefix(r"\\?\UNC\")
        .map(|p| format!(r"\\{p}"))
        .unwrap_or_else(|| display.trim_start_matches(r"\\?\").to_owned()))
}

fn title(path: &Path, system: &str) -> String {
    let base = match system {
        "PlayStation 3" => path
            .ancestors()
            .nth(2)
            .and_then(|p| {
                if p.file_name()
                    .is_some_and(|n| n.eq_ignore_ascii_case("PS3_GAME"))
                {
                    p.parent()
                } else {
                    Some(p)
                }
            })
            .and_then(Path::file_name),
        "Wii U" if extension(path) == "rpx" => path
            .parent()
            .filter(|p| {
                p.file_name()
                    .is_some_and(|n| n.eq_ignore_ascii_case("code"))
            })
            .and_then(Path::parent)
            .and_then(Path::file_name)
            .or_else(|| path.file_stem()),
        _ => path.file_stem(),
    };
    base.and_then(|n| n.to_str())
        .unwrap_or("Imported game")
        .chars()
        .take(100)
        .collect()
}

fn add_file(path: &Path, console: &str) -> Result<Game> {
    let path = canonical_string(path)?;
    let key = path_key(Path::new(&path));
    Ok(Game {
        id: format!("retro:{}", stable_id(&key)),
        name: title(Path::new(&path), console),
        platform: "Retro".into(),
        retro: Some(RetroGame {
            console: console.into(),
            path,
            ..Default::default()
        }),
        ..Default::default()
    })
}

#[derive(Default)]
pub struct Runtime {
    scan: AtomicU8,
    children: Mutex<HashMap<String, Running>>,
}
pub struct Running {
    child: Child,
    pub kind: String,
}
impl Runtime {
    fn launch(&self, game: &Game, prefs: &Preferences) -> Result<()> {
        let retro = game
            .retro
            .as_ref()
            .ok_or("This game is not a retro entry.")?;
        if !Path::new(&retro.path).is_file() {
            return Err("The game file is missing. Reconnect its drive or locate the file in Retro settings.".into());
        }
        let e = emulator_for(prefs, retro)
            .ok_or("Choose a compatible emulator in the game's Retro settings.")?;
        if !ready(e) {
            return Err(format!("{} is unavailable. Check its executable, core, or launch arguments in Emulator Manager.",e.name));
        }
        let args = launch_args(e, retro, &game.args, prefs.fullscreen)?;
        let mut children = self.children.lock().map_err(error)?;
        if let Some(existing) = children.get_mut(&game.id) {
            if existing.child.try_wait().map_err(error)?.is_none() {
                return Err("This game is already running.".into());
            }
            return Err("Wait for Decky to finish recording the previous session.".into());
        }
        let child = command(e)?
            .args(args)
            .spawn()
            .map_err(|err| format!("Could not start {}. {err}", e.name))?;
        children.insert(
            game.id.clone(),
            Running {
                child,
                kind: e.kind.clone(),
            },
        );
        Ok(())
    }

    pub fn running(&self) -> Result<HashMap<String, String>> {
        let mut children = self.children.lock().map_err(error)?;
        children.retain(|_, entry| matches!(entry.child.try_wait(), Ok(None)));
        Ok(children
            .iter()
            .map(|(id, entry)| (id.clone(), entry.kind.clone()))
            .collect())
    }
}

fn command(e: &Emulator) -> Result<Command> {
    let path = Path::new(&e.exe);
    if !store::is_exe(path) || !path.is_file() {
        return Err("The emulator executable could not be found.".into());
    }
    let mut program = Command::new(path);
    program.current_dir(path.parent().ok_or("Invalid emulator folder.")?);
    Ok(program)
}

fn launch_args(
    e: &Emulator,
    game: &RetroGame,
    per_game: &[String],
    fullscreen: bool,
) -> Result<Vec<String>> {
    if !valid_args(&e.args) || !valid_args(per_game) {
        return Err("One or more launch arguments are invalid.".into());
    }
    let full = game.fullscreen.unwrap_or(fullscreen);
    let append =
        |args: &mut Vec<String>, values: &[&str]| args.extend(values.iter().map(|v| v.to_string()));
    let mut args = Vec::new();
    let preset = match e.kind.as_str() {
        "Dolphin" => {
            if full {
                vec![
                    "--batch",
                    "--config",
                    "Dolphin.Display.Fullscreen=True",
                    "--exec",
                ]
            } else {
                vec!["--batch", "--exec"]
            }
        }
        "Cemu" => {
            if full {
                vec!["-f", "-g"]
            } else {
                vec!["-g"]
            }
        }
        "PCSX2" => {
            if full {
                vec!["-fullscreen", "-batch", "--"]
            } else {
                vec!["-batch", "--"]
            }
        }
        "RPCS3" => vec!["--no-gui"],
        "DuckStation" => {
            if full {
                vec!["-batch", "-fullscreen", "--"]
            } else {
                vec!["-batch", "--"]
            }
        }
        "PPSSPP" => {
            if full {
                vec!["--fullscreen"]
            } else {
                vec![]
            }
        }
        "RetroArch" => {
            if full {
                append(&mut args, &["-f"]);
            }
            append(&mut args, &["-L", &e.core]);
            vec![]
        }
        "mGBA" => {
            if full {
                vec!["-f"]
            } else {
                vec![]
            }
        }
        "Custom" | "Citron" => {
            if e.args.iter().filter(|s| s.as_str() == "{game}").count() != 1 {
                return Err("Enter exactly one {game} argument for this emulator.".into());
            }
            args.extend(e.args.iter().map(|arg| {
                if arg == "{game}" {
                    game.path.clone()
                } else {
                    arg.clone()
                }
            }));
            args.extend_from_slice(per_game);
            return Ok(args);
        }
        _ => vec![],
    };
    args.extend_from_slice(&e.args);
    args.extend_from_slice(per_game);
    append(&mut args, &preset);
    args.push(game.path.clone());
    Ok(args)
}

pub fn launch(app: &AppHandle, game: &Game, settings: &store::Settings, big: bool) -> Result<()> {
    let backup = app.state::<crate::retro_saves::BackupLock>();
    let _gate = backup.before_launch()?;
    app.state::<Runtime>().launch(game, &settings.emulation)?;
    let mut controller = settings.controller.clone();
    controller.minimize_game = settings.emulation.minimize;
    controller.restore_game = settings.emulation.restore;
    crate::handoff::begin(app, game.id.clone(), big, controller);
    Ok(())
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ScanReport {
    visited: usize,
    added: usize,
    skipped: usize,
    unavailable: usize,
    cancelled: bool,
}

fn scan_inner(app: &AppHandle) -> Result<ScanReport> {
    let scan = &app.state::<Runtime>().scan;
    if scan
        .compare_exchange(0, 1, Ordering::AcqRel, Ordering::Relaxed)
        .is_err()
    {
        return Err("A retro scan is already running.".into());
    }
    struct Reset<'a>(&'a AtomicU8);
    impl Drop for Reset<'_> {
        fn drop(&mut self) {
            self.0.store(0, Ordering::Release);
        }
    }
    let _reset = Reset(scan);
    let state = app.state::<State>();
    let prefs = store::settings(&*state.db()?)?.emulation;
    let mut report = ScanReport {
        visited: 0,
        added: 0,
        skipped: 0,
        unavailable: 0,
        cancelled: false,
    };
    let mut found = HashMap::new();
    for root in &prefs.directories {
        if scan.load(Ordering::Acquire) == 2 {
            break;
        }
        let path = PathBuf::from(&root.path);
        if !path.is_dir() {
            report.unavailable += 1;
            continue;
        }
        let mut pending = vec![(path, 0)];
        while let Some((folder, depth)) = pending.pop() {
            if scan.load(Ordering::Acquire) == 2 {
                break;
            }
            let Ok(entries) = fs::read_dir(folder) else {
                report.unavailable += 1;
                continue;
            };
            for entry in entries.flatten() {
                if scan.load(Ordering::Acquire) == 2 {
                    break;
                }
                report.visited += 1;
                if report.visited > 250_000 {
                    return Err("Scan limit reached. Add narrower game folders.".into());
                }
                if report.visited % 128 == 0 {
                    let _ = app.emit("retro-scan-progress", &report);
                }
                let path = entry.path();
                let Ok(kind) = entry.file_type() else {
                    continue;
                };
                if kind.is_dir() && depth < 24 {
                    use std::os::windows::fs::MetadataExt;
                    if entry
                        .metadata()
                        .is_ok_and(|m| m.file_attributes() & 0x400 == 0)
                    {
                        pending.push((path, depth + 1));
                    }
                } else if kind.is_file() {
                    let Some(console) = identify(&prefs, &path, &root.console) else {
                        if !root.console.is_empty()
                            || CONSOLES
                                .iter()
                                .any(|(_, formats)| formats.contains(&extension(&path).as_str()))
                        {
                            report.skipped += 1;
                        }
                        continue;
                    };
                    if let Ok(game) = add_file(&path, &console) {
                        found.entry(game.id.clone()).or_insert(game);
                    }
                }
            }
        }
    }
    if scan.load(Ordering::Acquire) == 2 {
        report.cancelled = true;
        return Ok(report);
    }
    let mut db = state.db()?;
    let tx = db.transaction().map_err(error)?;
    let previous = store::games(&tx)?;
    let existing: HashSet<_> = previous
        .iter()
        .filter_map(|g| g.retro.as_ref())
        .map(|g| path_key(Path::new(&g.path)))
        .collect();
    let existing_ids: HashSet<_> = previous.iter().map(|g| g.id.as_str()).collect();
    let mut added_ids = Vec::new();
    for (id, game) in found {
        if !existing_ids.contains(id.as_str())
            && !game
                .retro
                .as_ref()
                .is_some_and(|g| existing.contains(&path_key(Path::new(&g.path))))
        {
            store::put(&tx, &game)?;
            report.added += 1;
            added_ids.push(id);
        }
    }
    for mut game in previous {
        let Some(retro) = &game.retro else {
            continue;
        };
        let missing = !Path::new(&retro.path).is_file();
        if game.missing != missing {
            game.missing = missing;
            store::put(&tx, &game)?;
        }
    }
    if scan.load(Ordering::Acquire) == 2 {
        report.cancelled = true;
        report.added = 0;
        return Ok(report);
    }
    tx.commit().map_err(error)?;
    drop(db);
    let _ = app.emit("library-changed", ());
    if prefs.metadata {
        crate::retro_metadata::queue(app, added_ids);
    }
    Ok(report)
}

pub fn startup(app: AppHandle) {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<State>();
        let scan = state
            .db()
            .ok()
            .and_then(|db| store::settings(&db).ok())
            .is_some_and(|s| s.emulation.autoscan && !s.emulation.directories.is_empty());
        if scan {
            let _ = scan_inner(&app);
        }
    });
}

#[tauri::command]
pub async fn retro_scan(app: AppHandle) -> Result<impl Serialize> {
    tauri::async_runtime::spawn_blocking(move || scan_inner(&app))
        .await
        .map_err(error)?
}
#[tauri::command]
pub fn retro_cancel(runtime: tauri::State<'_, Runtime>) {
    let _ = runtime
        .scan
        .compare_exchange(1, 2, Ordering::AcqRel, Ordering::Relaxed);
}

#[tauri::command]
pub async fn retro_pick(app: AppHandle, kind: String) -> Result<Option<String>> {
    let pick = app.dialog().file();
    let selected = match kind.as_str() {
        "exe" => pick
            .add_filter("Emulator executable", &["exe"])
            .blocking_pick_file(),
        "core" => pick
            .add_filter("RetroArch core", &["dll"])
            .blocking_pick_file(),
        "file" => pick.blocking_pick_file(),
        "folder" => pick.blocking_pick_folder(),
        _ => return Err("Unknown file selection.".into()),
    };
    selected
        .map(|path| canonical_string(&dialog_path(path)?))
        .transpose()
}

fn content_file(prefs: &Preferences, path: &Path, console: &str) -> Result<PathBuf> {
    if path.is_file() {
        return Ok(path.to_owned());
    }
    if !path.is_dir() {
        return Err("The selected game path is missing.".into());
    }
    if console == "PlayStation 3" || console.is_empty() {
        for relative in ["PS3_GAME/USRDIR/EBOOT.BIN", "USRDIR/EBOOT.BIN"] {
            let candidate = path.join(relative);
            if candidate.is_file() {
                return Ok(candidate);
            }
        }
    }
    if console == "Wii U" || console.is_empty() {
        let candidates: Vec<_> = fs::read_dir(path.join("code"))
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_file() && recognized(prefs, p, "Wii U") && extension(p) == "rpx")
            .take(2)
            .collect();
        if candidates.len() == 1 {
            return Ok(candidates[0].clone());
        }
    }
    Err("Select a supported game file or a PS3 or Wii U game folder with one launch target.".into())
}

#[tauri::command]
pub async fn retro_import(app: AppHandle, path: String, console: String) -> Result<String> {
    tauri::async_runtime::spawn_blocking(move ||{
        if !absolute(&path){return Err("Choose an absolute game path.".into());}
        let state=app.state::<State>();
        let prefs=store::settings(&*state.db()?)?.emulation;
        let path=content_file(&prefs,Path::new(&path),&console)?;
        let console=identify(&prefs,&path,&console).ok_or("Choose the game's console. The format is ambiguous or unsupported.")?;
        let game=add_file(&path,&console)?;
        let db=state.db()?;
        let key=path_key(Path::new(&game.retro.as_ref().ok_or("Invalid retro game.")?.path));
        let old=store::games(&db)?.into_iter().find(|g|g.retro.as_ref().is_some_and(|r|path_key(Path::new(&r.path))==key));
        let id=if let Some(mut previous)=old {
            previous.hidden=false;previous.missing=false;
            store::put(&db,&previous)?;
            previous.id
        }else {
            if store::get(&db,&game.id).is_ok(){return Err("That path belongs to a game moved in Decky. Locate the game file from its details first.".into());}
            store::put(&db,&game)?;game.id
        };
        drop(db);
        let _=app.emit("library-changed",());
        if prefs.metadata{crate::retro_metadata::queue(&app,vec![id.clone()]);}
        Ok(id)
    }).await.map_err(error)?
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameOptions {
    pub emulator: String,
    pub fullscreen: Option<bool>,
    pub path: String,
    pub save_file: String,
    pub metadata: Metadata,
    pub args: Option<Vec<String>>,
}
#[tauri::command]
pub async fn retro_edit(app: AppHandle, id: String, options: GameOptions) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<State>();
        let db = state.db()?;
        let mut game = store::get(&db, &id)?;
        let mut retro = game.retro.take().ok_or("Choose a retro game.")?;
        let prefs = store::settings(&db)?.emulation;
        if options.path != retro.path {
            if !absolute(&options.path) {
                return Err("Choose a valid game file or directory.".into());
            }
            let file = content_file(&prefs, Path::new(&options.path), &retro.console)?;
            if !recognized(&prefs, &file, &retro.console) {
                return Err("That game format is incompatible with this console.".into());
            }
            let canonical = canonical_string(&file)?;
            let key = path_key(Path::new(&canonical));
            if store::games(&db)?.iter().any(|g| {
                g.id != id
                    && g.retro
                        .as_ref()
                        .is_some_and(|r| path_key(Path::new(&r.path)) == key)
            }) {
                return Err("That path already belongs to a different game.".into());
            }
            retro.path = canonical;
        }
        if !options.emulator.is_empty()
            && !prefs
                .emulators
                .iter()
                .any(|e| e.id == options.emulator && compatible(e, &retro.console))
        {
            return Err("Select an emulator configured for this console.".into());
        }
        retro.emulator = options.emulator;
        retro.fullscreen = options.fullscreen;
        retro.save_file = options.save_file;
        retro.metadata.title = options.metadata.title;
        retro.metadata.year = options.metadata.year;
        retro.metadata.developer = options.metadata.developer;
        retro.metadata.publisher = options.metadata.publisher;
        retro.metadata.genre = options.metadata.genre;
        retro.metadata.description = options.metadata.description;
        if let Some(args) = options.args {
            if !valid_args(&args) {
                return Err("One or more launch arguments are invalid.".into());
            }
            game.args = args;
        }
        if !retro.valid() {
            return Err("Some retro game details are invalid.".into());
        }
        if !retro.save_file.is_empty()
            && !crate::retro_saves::save_format(Path::new(&retro.save_file))
        {
            return Err("Select a supported save or memory card file.".into());
        }
        game.missing = !Path::new(&retro.path).is_file();
        game.retro = Some(retro);
        store::put(&db, &game)?;
        drop(db);
        let _ = app.emit("library-changed", ());
        Ok(())
    })
    .await
    .map_err(error)?
}

#[tauri::command]
pub fn retro_open(state: tauri::State<'_, State>, id: String, action: String) -> Result<()> {
    let prefs = store::settings(&*state.db()?)?.emulation;
    if action == "website" {
        let site = adapter(&id)
            .filter(|a| !a.site.is_empty())
            .ok_or("No official page is configured for this emulator.")?
            .site;
        return open::that(site).map_err(error);
    }
    let e = prefs
        .emulators
        .iter()
        .find(|e| e.id == id)
        .ok_or("This emulator configuration no longer exists.")?;
    match action.as_str() {
        "open" => {
            command(e)?.spawn().map_err(error)?;
            Ok(())
        }
        "config" => {
            let path = if e.config_dir.is_empty() {
                Path::new(&e.exe).parent().ok_or("Invalid folder.")?
            } else {
                Path::new(&e.config_dir)
            };
            if !path.is_dir() {
                return Err("The configuration folder is unavailable.".into());
            }
            open::that(path).map_err(error)
        }
        _ => Err("Unknown emulator action.".into()),
    }
}

#[tauri::command]
pub async fn retro_detect(root: Option<String>) -> Result<Vec<Emulator>> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut roots = Vec::new();
        let portable = root.is_some();
        if let Some(root) = root {
            if !absolute(&root) || !Path::new(&root).is_dir() {
                return Err("Select an existing emulator folder.".into());
            }
            roots.push(PathBuf::from(root));
        } else {
            for key in [
                "ProgramFiles",
                "ProgramFiles(x86)",
                "LOCALAPPDATA",
                "APPDATA",
            ] {
                if let Some(raw) = std::env::var_os(key) {
                    let base = PathBuf::from(raw);
                    roots.extend([base.clone(), base.join("Programs")]);
                }
            }
        }
        let mut observed = HashSet::new();
        let mut out = Vec::new();
        let mut pending: Vec<_> = roots.into_iter().map(|p| (p, 0)).collect();
        let mut inspected = 0;
        while let Some((dir, depth)) = pending.pop() {
            let Ok(entries) = fs::read_dir(&dir) else {
                continue;
            };
            for entry in entries.flatten().take(600) {
                inspected += 1;
                if inspected > 30_000 {
                    return Ok(out);
                }
                let Ok(kind) = entry.file_type() else {
                    continue;
                };
                let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
                let path = entry.path();
                if kind.is_dir()
                    && depth < 3
                    && (portable
                        || depth > 0
                        || ADAPTERS
                            .iter()
                            .any(|a| name.contains(&a.kind.to_ascii_lowercase()))
                        || ["emulators", "games"].contains(&name.as_str()))
                {
                    use std::os::windows::fs::MetadataExt;
                    if entry
                        .metadata()
                        .is_ok_and(|m| m.file_attributes() & 0x400 == 0)
                    {
                        pending.push((entry.path(), depth + 1));
                    }
                }
                if !kind.is_file() {
                    continue;
                }
                let Some(a) = ADAPTERS.iter().find(|a| a.names.contains(&name.as_str())) else {
                    continue;
                };
                let Ok(exe) = canonical_string(&path) else {
                    continue;
                };
                let key = path_key(Path::new(&exe));
                if observed.insert(key.clone()) {
                    out.push(Emulator {
                        id: format!("emu-{}", stable_id(&key)),
                        kind: a.kind.into(),
                        name: a.kind.into(),
                        exe,
                        systems: a.systems.iter().map(|&s| s.into()).collect(),
                        ..Default::default()
                    });
                }
                if out.len() == 64 {
                    return Ok(out);
                }
            }
        }
        Ok(out)
    })
    .await
    .map_err(error)?
}

#[tauri::command]
pub fn retro_catalog() -> serde_json::Value {
    serde_json::json!({
        "adapters":ADAPTERS.iter().map(|a|serde_json::json!({"kind":a.kind,"systems":a.systems,"site":a.site})).collect::<Vec<_>>(),
        "consoles":CONSOLES.iter().map(|(name,_)|name).collect::<Vec<_>>()
    })
}

fn file_version(path: &Path) -> Option<String> {
    use std::{ffi::c_void, os::windows::ffi::OsStrExt, ptr};
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW, VS_FIXEDFILEINFO,
    };
    let filename: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    let mut ignored = 0;
    unsafe {
        let size = GetFileVersionInfoSizeW(filename.as_ptr(), &mut ignored);
        if !(1..=1024 * 1024).contains(&size) {
            return None;
        }
        let mut data = vec![0u32; (size as usize).div_ceil(4)];
        if GetFileVersionInfoW(filename.as_ptr(), 0, size, data.as_mut_ptr().cast()) == 0 {
            return None;
        }
        let mut value: *mut c_void = ptr::null_mut();
        let mut len = 0;
        if VerQueryValueW(
            data.as_ptr().cast(),
            [92u16, 0].as_ptr(),
            &mut value,
            &mut len,
        ) == 0
            || value.is_null()
            || (len as usize) < std::mem::size_of::<VS_FIXEDFILEINFO>()
        {
            return None;
        }
        let info = ptr::read_unaligned(value.cast::<VS_FIXEDFILEINFO>());
        if info.dwSignature != 0xfeef04bd {
            return None;
        }
        let [major, minor, patch, build] = [
            info.dwFileVersionMS >> 16,
            info.dwFileVersionMS & 0xffff,
            info.dwFileVersionLS >> 16,
            info.dwFileVersionLS & 0xffff,
        ];
        Some(format!("{major}.{minor}.{patch}.{build}"))
    }
}

#[tauri::command]
pub async fn retro_installations(app: AppHandle) -> Result<Vec<serde_json::Value>> {
    tauri::async_runtime::spawn_blocking(move ||{
        let state=app.state::<State>();
        let prefs=store::settings(&*state.db()?)?.emulation;
        Ok(prefs.emulators.into_iter().map(|e|{
            let path=Path::new(&e.exe);
            let installed=path.is_file();
            serde_json::json!({"id":e.id,"installed":installed,"version":installed.then(||file_version(path)).flatten()})
        }).collect())
    }).await.map_err(error)?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn emulator(kind: &str) -> Emulator {
        Emulator {
            kind: kind.into(),
            ..Default::default()
        }
    }

    #[test]
    fn scanners_require_a_console_for_shared_formats() {
        let prefs = Preferences::default();
        assert_eq!(
            identify(&prefs, Path::new("game.gba"), "").as_deref(),
            Some("Game Boy Advance")
        );
        assert_eq!(identify(&prefs, Path::new("game.iso"), ""), None);
        assert_eq!(
            identify(&prefs, Path::new("game.iso"), "Wii").as_deref(),
            Some("Wii")
        );
        assert_eq!(
            identify(&prefs, Path::new("USRDIR/EBOOT.BIN"), "").as_deref(),
            Some("PlayStation 3")
        );
        assert_eq!(
            identify(&prefs, Path::new("sound.bin"), "PlayStation 3"),
            None
        );
        assert!(!compatible(&emulator("Dolphin"), "PlayStation 2"));
    }

    #[test]
    fn launch_preserves_each_argument_and_rejects_invalid_templates() {
        let game = RetroGame {
            path: r"D:\Games & Saves\Café Demo.rvz".into(),
            ..Default::default()
        };
        let options = vec!["one argument with spaces".into()];
        let built = launch_args(&emulator("Dolphin"), &game, &options, true).unwrap();
        assert_eq!(built[0], options[0]);
        assert_eq!(built[built.len() - 2], "--exec");
        assert_eq!(built.last(), Some(&game.path));
        let mut custom = emulator("Custom");
        assert!(launch_args(&custom, &game, &[], false).is_err());
        custom.args = vec!["--file".into(), "{game}".into()];
        assert_eq!(
            launch_args(&custom, &game, &options, false).unwrap(),
            vec!["--file".to_string(), game.path.clone(), options[0].clone()]
        );
        assert!(!valid_args(&["invalid\0value".into()]));
    }
}
