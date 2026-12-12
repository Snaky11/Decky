use crate::{
    detection,
    library::{dialog_path, State},
    store::{self, error, Game, Result, Settings},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{ImageFormat, ImageReader, Limits};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs,
    io::{Cursor, Read},
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;
use winreg::{enums::HKEY_CURRENT_USER, RegKey};

fn update_autostart(enable: bool) -> Result<()> {
    let root = RegKey::predef(HKEY_CURRENT_USER);
    let (key, _) = root
        .create_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run")
        .map_err(error)?;
    if enable {
        let exe = std::env::current_exe().map_err(error)?;
        key.set_value("Decky", &format!("\"{}\"", exe.display()))
            .map_err(error)
    } else {
        match key.delete_value("Decky") {
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
            result => result.map_err(error),
        }
    }
}

fn apply_settings(state: &State, settings: Settings) -> Result<()> {
    settings.validate()?;
    let db = state.db()?;
    let old = store::settings(&db)?;
    if old.autostart != settings.autostart {
        update_autostart(settings.autostart)?;
    }
    if let Err(err) = store::put_settings(&db, &settings) {
        if old.autostart != settings.autostart {
            let _ = update_autostart(old.autostart);
        }
        return Err(err);
    }
    Ok(())
}

#[tauri::command]
pub fn startup_settings(state: tauri::State<'_, State>) -> Result<Settings> {
    store::settings(&*state.db()?)
}

#[tauri::command]
pub fn save_settings(state: tauri::State<'_, State>, settings: Settings) -> Result<()> {
    apply_settings(&state, settings)
}

#[tauri::command]
pub fn reset_settings(state: tauri::State<'_, State>) -> Result<()> {
    apply_settings(&state, Settings::default())
}

#[tauri::command]
pub fn open_discord(state: tauri::State<'_, State>) -> Result<()> {
    let url = store::settings(&*state.db()?)?.discord;
    if !store::valid_discord(&url) {
        return Err("The Decky community invite has not been configured.".into());
    }
    open::that(url).map_err(error)
}

#[tauri::command]
pub async fn choose_directory(app: AppHandle) -> Result<Option<String>> {
    app.dialog()
        .file()
        .set_title("Choose a Steam or Xbox library folder")
        .blocking_pick_folder()
        .map(|p| dialog_path(p).map(|v| v.to_string_lossy().into_owned()))
        .transpose()
}

pub(crate) fn read_limited(path: &Path, limit: usize) -> Result<Vec<u8>> {
    let file = fs::File::open(path).map_err(error)?;
    let mut bytes = Vec::new();
    file.take((limit + 1) as u64)
        .read_to_end(&mut bytes)
        .map_err(error)?;
    if bytes.len() > limit {
        return Err("The selected file is too large.".into());
    }
    Ok(bytes)
}

#[derive(Serialize, Deserialize)]
struct Backup {
    format: String,
    games: Vec<Game>,
    collections: Vec<String>,
    sessions: Vec<(String, i64, i64)>,
    #[serde(default)]
    session_emulators: Vec<String>,
}

impl Backup {
    fn validate(&self) -> Result<()> {
        let mut ids = HashSet::new();
        if self.format != "decky-library-1"
            || self.games.len() > 20_000
            || self
                .collections
                .iter()
                .any(|c| c.trim().is_empty() || c.len() > 100)
            || self.games.iter().any(|g| {
                g.name.trim().is_empty()
                    || g.name.len() > 300
                    || g.id.is_empty()
                    || !ids.insert(&g.id)
                    || (!store::PLATFORMS.contains(&g.platform.as_str())
                        && !["Manual", "Retro"].contains(&g.platform.as_str()))
                    || (g.platform == "Retro") != g.retro.is_some()
                    || g.retro.as_ref().is_some_and(|r| {
                        !r.valid() || !g.exe.is_empty() || !g.uri.is_empty() || !g.root.is_empty()
                    })
                    || !detection::valid_uri(g)
                    || (!g.exe.is_empty() && !store::is_exe(Path::new(&g.exe)))
                    || (!g.root.is_empty() && !Path::new(&g.root).is_absolute())
                    || (g.platform == "Manual" && !g.root.is_empty())
                    || g.args.len() > 64
                    || g.args.iter().any(|a| a.len() > 4096 || a.contains('\0'))
                    || g.collections.iter().any(|c| !self.collections.contains(c))
            })
            || self.sessions.iter().any(|(id, start, end)| {
                !ids.contains(id) || *start < 0 || end < start || *end > store::now()
            })
            || (!self.session_emulators.is_empty()
                && (self.session_emulators.len() != self.sessions.len()
                    || self
                        .session_emulators
                        .iter()
                        .any(|name| name.len() > 80 || name.contains('\0'))))
        {
            return Err("The selected file is not a valid Decky library backup.".into());
        }
        Ok(())
    }
}

#[tauri::command]
pub async fn data_file(app: AppHandle, action: String) -> Result<bool> {
    let file = match action.as_str() {
        "export" => app
            .dialog()
            .file()
            .set_file_name("Decky-settings.json")
            .add_filter("Decky settings", &["json"])
            .blocking_save_file(),
        "backup" => app
            .dialog()
            .file()
            .set_file_name("Decky-library.json")
            .add_filter("Decky library", &["json"])
            .blocking_save_file(),
        "import" | "restore" => app
            .dialog()
            .file()
            .add_filter("Decky JSON", &["json"])
            .blocking_pick_file(),
        _ => return Err("Unknown data operation.".into()),
    };
    let Some(file) = file else { return Ok(false) };
    let path = dialog_path(file)?;
    let state = app.state::<State>();
    match action.as_str() {
        "export" => {
            let settings = store::settings(&*state.db()?)?;
            fs::write(path, serde_json::to_vec_pretty(&settings).map_err(error)?).map_err(error)?;
        }
        "import" => {
            let bytes = read_limited(&path, 256 * 1024)?;
            let input: serde_json::Value = serde_json::from_slice(&bytes).map_err(error)?;
            if !input
                .as_object()
                .is_some_and(|v| v.contains_key("theme") && v.contains_key("platforms"))
            {
                return Err("Choose a Decky settings export.".into());
            }
            let settings: Settings = serde_json::from_value(input).map_err(error)?;
            apply_settings(&state, settings)?;
        }
        "backup" => {
            let data = {
                let db = state.db()?;
                let mut stmt = db
                    .prepare("SELECT game_id,started,ended,emulator FROM sessions ORDER BY id")
                    .map_err(error)?;
                let rows = stmt
                    .query_map([], |r| Ok(((r.get(0)?, r.get(1)?, r.get(2)?), r.get(3)?)))
                    .map_err(error)?;
                let (sessions, session_emulators) = rows
                    .collect::<rusqlite::Result<Vec<_>>>()
                    .map_err(error)?
                    .into_iter()
                    .unzip();
                Backup {
                    format: "decky-library-1".into(),
                    games: store::games(&db)?,
                    collections: store::collections(&db)?,
                    sessions,
                    session_emulators,
                }
            };
            fs::write(path, serde_json::to_vec_pretty(&data).map_err(error)?).map_err(error)?;
        }
        "restore" => {
            let data: Backup =
                serde_json::from_slice(&read_limited(&path, 32 * 1024 * 1024)?).map_err(error)?;
            data.validate()?;
            let mut db = state.db()?;
            let tx = db.transaction().map_err(error)?;
            tx.execute_batch("DELETE FROM sessions; DELETE FROM games; DELETE FROM collections;")
                .map_err(error)?;
            for name in data.collections {
                tx.execute("INSERT INTO collections VALUES (?)", [name])
                    .map_err(error)?;
            }
            for mut g in data.games {
                g.custom_cover = g.custom_cover && custom_path(&state, &g.id, "cover").is_file();
                g.custom_background =
                    g.custom_background && custom_path(&state, &g.id, "background").is_file();
                g.missing = if let Some(retro) = &g.retro {
                    !Path::new(&retro.path).is_file()
                } else if g.uri.is_empty() {
                    !Path::new(&g.exe).is_file()
                } else {
                    !Path::new(&g.root).is_dir()
                };
                store::put(&tx, &g)?;
            }
            for (index, (id, start, end)) in data.sessions.into_iter().enumerate() {
                tx.execute(
                    "INSERT INTO sessions (game_id,started,ended,active,emulator) VALUES (?,?,?,0,?)",
                    params![id,start,end,data.session_emulators.get(index).map(String::as_str).unwrap_or("")],
                )
                .map_err(error)?;
            }
            tx.commit().map_err(error)?;
        }
        _ => unreachable!(),
    }
    Ok(true)
}

fn dimensions(kind: &str) -> Result<(u32, u32)> {
    match kind {
        "cover" => Ok((480, 720)),
        "background" => Ok((1280, 720)),
        _ => Err("Unknown artwork type.".into()),
    }
}

fn custom_path(state: &State, id: &str, kind: &str) -> PathBuf {
    // Stable filename independent of platform-provided names and paths.
    use std::hash::{DefaultHasher, Hash, Hasher};
    let mut hash = DefaultHasher::new();
    id.hash(&mut hash);
    state
        .dir
        .join("custom-art")
        .join(format!("{:016x}-{kind}.jpg", hash.finish()))
}

pub(crate) fn encode_image(bytes: Vec<u8>, size: (u32, u32)) -> Result<Vec<u8>> {
    let mut reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(error)?;
    if !matches!(
        reader.format(),
        Some(ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::WebP)
    ) {
        return Err("Use a PNG, JPEG or WebP image.".into());
    }
    let mut limits = Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(128 * 1024 * 1024);
    reader.limits(limits);
    let bitmap = reader
        .decode()
        .map_err(error)?
        .thumbnail(size.0, size.1)
        .to_rgb8();
    let mut encoded = Cursor::new(Vec::new());
    bitmap
        .write_to(&mut encoded, ImageFormat::Jpeg)
        .map_err(error)?;
    Ok(encoded.into_inner())
}

fn save_art(path: &Path, bytes: &[u8]) -> Result<()> {
    fs::create_dir_all(path.parent().ok_or("Invalid artwork path.")?).map_err(error)?;
    fs::write(path, bytes).map_err(error)
}

pub(crate) fn response_bytes(
    response: &mut ureq::http::Response<ureq::Body>,
    limit: usize,
) -> Option<Vec<u8>> {
    let mut bytes = Vec::new();
    response
        .body_mut()
        .as_reader()
        .take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    (bytes.len() <= limit).then_some(bytes)
}

pub(crate) fn artwork_client() -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(6)))
        .max_redirects(0)
        .build()
        .into()
}

fn download_art(http: &ureq::Agent, url: &str, size: (u32, u32)) -> Option<Vec<u8>> {
    let mut response = http.get(url).call().ok()?;
    encode_image(response_bytes(&mut response, 8 * 1024 * 1024)?, size).ok()
}

fn steam_local_art(
    roots: impl IntoIterator<Item = PathBuf>,
    id: u64,
    kind: &str,
    size: (u32, u32),
) -> Option<Vec<u8>> {
    let names: &[&str] = if kind == "cover" {
        &[
            "library_600x900",
            "library_600x900_2x",
            "library_capsule",
            "header",
            "library_header",
        ]
    } else {
        &[
            "library_hero",
            "library_hero_2x",
            "library_header",
            "header",
        ]
    };
    for root in roots {
        let cache = root.join("appcache/librarycache");
        let game = cache.join(id.to_string());
        let mut folders = vec![game.clone()];
        let mut hashed: Vec<_> = fs::read_dir(&game)
            .into_iter()
            .flatten()
            .filter_map(|item| {
                let item = item.ok()?;
                let name = item.file_name();
                let hash = name.to_str()?;
                (hash.len() >= 16
                    && hash.len() <= 64
                    && hash.bytes().all(|b| b.is_ascii_hexdigit())
                    && item.file_type().ok()?.is_dir())
                .then(|| item.path())
            })
            .take(48)
            .collect();
        hashed.sort();
        folders.extend(hashed);
        for name in names {
            for ext in ["jpg", "png", "webp", "jpeg"] {
                let file = format!("{name}.{ext}");
                for path in folders
                    .iter()
                    .map(|folder| folder.join(&file))
                    .chain(std::iter::once(cache.join(format!("{id}_{file}"))))
                {
                    if let Ok(bytes) = read_limited(&path, 12 * 1024 * 1024) {
                        if let Ok(image) = encode_image(bytes, size) {
                            return Some(image);
                        }
                    }
                }
            }
        }
    }
    None
}

fn steam_remote_art(
    id: u64,
    kind: &str,
    size: (u32, u32),
    artwork_key: Option<&str>,
) -> Option<Vec<u8>> {
    let http = artwork_client();
    let decode = |url: &str| download_art(&http, url, size);
    let images: &[&str] = if kind == "cover" {
        &["library_600x900.jpg", "library_600x900_2x.jpg"]
    } else {
        &["library_hero.jpg", "library_hero_2x.jpg"]
    };
    let prefixes = [
        "https://cdn.cloudflare.steamstatic.com/steam/apps",
        "https://shared.fastly.steamstatic.com/store_item_assets/steam/apps",
    ];
    for image in images {
        for prefix in prefixes {
            if let Some(bytes) = decode(&format!("{prefix}/{id}/{image}")) {
                return Some(bytes);
            }
        }
    }
    steamgriddb_art(&http, id, "steam", kind, artwork_key, decode)
        .or_else(|| {
            prefixes
                .into_iter()
                .find_map(|prefix| decode(&format!("{prefix}/{id}/header.jpg")))
        })
        .or_else(|| {
            let mut response = http
                .get(format!(
                    "https://store.steampowered.com/api/appdetails?appids={id}&filters=basic"
                ))
                .call()
                .ok()?;
            let data: serde_json::Value =
                serde_json::from_slice(&response_bytes(&mut response, 384 * 1024)?).ok()?;
            let game = &data[id.to_string()]["data"];
            if game["steam_appid"].as_u64() != Some(id) {
                return None;
            }
            let url = game["header_image"].as_str()?;
            allowed_image(
                url,
                &[
                    "cdn.cloudflare.steamstatic.com",
                    "shared.fastly.steamstatic.com",
                    "shared.cloudflare.steamstatic.com",
                    "shared.steamstatic.com",
                    "cdn.akamai.steamstatic.com",
                    "cdn.fastly.steamstatic.com",
                ],
            )
            .and_then(decode)
        })
}

fn allowed_image<'a>(url: &'a str, hosts: &[&str]) -> Option<&'a str> {
    let (host, path) = url.strip_prefix("https://")?.split_once('/')?;
    (hosts.contains(&host)
        && !path.is_empty()
        && url.len() <= 2048
        && !url
            .chars()
            .any(|c| c.is_control() || c == '\\' || c.is_whitespace()))
    .then_some(url)
}

fn steamgriddb_art(
    http: &ureq::Agent,
    id: u64,
    domain: &str,
    kind: &str,
    artwork_key: Option<&str>,
    decode: impl Fn(&str) -> Option<Vec<u8>>,
) -> Option<Vec<u8>> {
    let key = artwork_key?;
    if key.is_empty()
        || key.len() > 200
        || !key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return None;
    }
    let resource = if kind == "cover" { "grids" } else { "heroes" };
    let dimensions = if kind == "cover" {
        "&dimensions=600x900"
    } else {
        ""
    };
    let url = format!("https://www.steamgriddb.com/api/v2/{resource}/{domain}/{id}?types=static&nsfw=false&humor=false&epilepsy=false{dimensions}");
    let mut response = http
        .get(url)
        .header("Authorization", format!("Bearer {key}"))
        .call()
        .ok()?;
    let result: serde_json::Value =
        serde_json::from_slice(&response_bytes(&mut response, 256 * 1024)?).ok()?;
    result["data"]
        .as_array()?
        .iter()
        .take(3)
        .filter_map(|entry| {
            if entry["nsfw"].as_bool() == Some(true) || entry["epilepsy"].as_bool() == Some(true) {
                return None;
            }
            let url = entry["url"].as_str()?;
            allowed_image(url, &["cdn.steamgriddb.com"])
        })
        .find_map(decode)
}

pub fn retro_artwork_id(http: &ureq::Agent, name: &str, key: Option<&str>) -> Option<u64> {
    let key = key.filter(|key| {
        !key.is_empty()
            && key.len() <= 200
            && key
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    })?;
    let segment = name
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect::<String>();
    let mut response = http
        .get(format!(
            "https://www.steamgriddb.com/api/v2/search/autocomplete/{segment}"
        ))
        .header("Authorization", format!("Bearer {key}"))
        .call()
        .ok()?;
    let result: serde_json::Value =
        serde_json::from_slice(&response_bytes(&mut response, 256 * 1024)?).ok()?;
    let mut exact = result["data"]
        .as_array()?
        .iter()
        .filter(|item| {
            item["name"]
                .as_str()
                .is_some_and(|label| label.to_lowercase() == name.to_lowercase())
        })
        .filter_map(|item| item["id"].as_u64());
    let first = exact.next()?;
    exact.next().is_none().then_some(first)
}

fn epic_remote_art(id: detection::EpicId<'_>, kind: &str, size: (u32, u32)) -> Option<Vec<u8>> {
    let http = artwork_client();
    let mut response = http
        .get(format!("https://api.egdata.app/items/{}", id.catalog))
        .call()
        .ok()?;
    let item: serde_json::Value =
        serde_json::from_slice(&response_bytes(&mut response, 384 * 1024)?).ok()?;
    if item["id"].as_str() != Some(id.catalog) || item["namespace"].as_str() != Some(id.namespace) {
        return None;
    }
    let images = item["keyImages"].as_array()?;
    let types: &[&str] = if kind == "cover" {
        &[
            "DieselGameBoxTall",
            "OfferImageTall",
            "DieselGameBox",
            "Thumbnail",
        ]
    } else {
        &["Featured", "DieselGameBox", "OfferImageWide", "Thumbnail"]
    };
    types.iter().find_map(|preferred| {
        images
            .iter()
            .filter(|img| img["type"].as_str() == Some(*preferred))
            .find_map(|img| {
                let uri = allowed_image(
                    img["url"].as_str()?,
                    &[
                        "cdn1.epicgames.com",
                        "cdn2.unrealengine.com",
                        "cdn1.unrealengine.com",
                    ],
                )?;
                download_art(&http, uri, size)
            })
    })
}

#[tauri::command]
pub async fn choose_art(app: AppHandle, id: String, kind: String) -> Result<bool> {
    let size = dimensions(&kind)?;
    let Some(file) = app
        .dialog()
        .file()
        .set_title("Choose game artwork")
        .add_filter("Images", &["png", "jpg", "jpeg", "webp"])
        .blocking_pick_file()
    else {
        return Ok(false);
    };
    let bytes = encode_image(read_limited(&dialog_path(file)?, 20 * 1024 * 1024)?, size)?;
    let state = app.state::<State>();
    let db = state.db()?;
    let mut g = store::get(&db, &id)?;
    save_art(&custom_path(&state, &id, &kind), &bytes)?;
    if kind == "cover" {
        g.custom_cover = true;
    } else {
        g.custom_background = true;
    }
    store::put(&db, &g)?;
    Ok(true)
}

#[tauri::command]
pub async fn artwork(app: AppHandle, id: String, kind: String) -> Result<Option<String>> {
    let size = dimensions(&kind)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<State>();
        let (g, settings) = {
            let db = state.db()?;
            if let Some(image) = crate::workshop::game_art(&db, &id, &kind) {
                return Ok(Some(image));
            }
            (store::get(&db, &id)?, store::settings(&db)?)
        };
        let data_url =
            |bytes: Vec<u8>| format!("data:image/jpeg;base64,{}", STANDARD.encode(bytes));
        if (kind == "cover" && g.custom_cover) || (kind == "background" && g.custom_background) {
            if let Ok(bytes) = read_limited(&custom_path(&state, &id, &kind), 3 * 1024 * 1024) {
                return Ok(Some(data_url(bytes)));
            }
        }
        if let Some(retro) = &g.retro {
            let Some(provider_id) = retro.metadata.artwork_id.filter(|_| settings.artwork) else {
                return Ok(None);
            };
            let local = state
                .dir
                .join("art-cache")
                .join(format!("retro-{provider_id}-{kind}.jpg"));
            if let Ok(bytes) = read_limited(&local, 3 * 1024 * 1024) {
                return Ok(Some(data_url(bytes)));
            }
            let http = artwork_client();
            let Some(bytes) = steamgriddb_art(
                &http,
                provider_id,
                "game",
                &kind,
                state.artwork_key.as_deref(),
                |url| download_art(&http, url, size),
            ) else {
                return Ok(None);
            };
            save_art(&local, &bytes)?;
            return Ok(Some(data_url(bytes)));
        }
        let steam = g.steam_id.filter(|_| g.platform == "Steam");
        let epic = (g.platform == "Epic Games")
            .then(|| detection::EpicId::from_uri(&g.uri))
            .flatten();
        let cache = state.dir.join("art-cache");
        let (cached, local) = if let Some(id) = steam {
            (
                cache.join(format!("{id}-{kind}.jpg")),
                cache.join(format!("{id}-{kind}-local.jpg")),
            )
        } else if epic.is_some() {
            let cached = custom_path(&state, &g.id, &kind);
            (
                cache.join(
                    cached
                        .file_name()
                        .ok_or("Invalid artwork cache filename.")?,
                ),
                PathBuf::new(),
            )
        } else {
            return Ok(None);
        };
        if steam.is_some() {
            if let Ok(bytes) = read_limited(&local, 3 * 1024 * 1024) {
                return Ok(Some(data_url(bytes)));
            }
        }
        if settings.artwork {
            if let Ok(bytes) = read_limited(&cached, 3 * 1024 * 1024) {
                return Ok(Some(data_url(bytes)));
            }
        }
        if let Some(id) = steam {
            let mut roots: Vec<_> = detection::steam_roots().into_iter().collect();
            roots.extend(settings.directories.iter().map(PathBuf::from));
            if let Some(bytes) = steam_local_art(roots, id, &kind, size) {
                let _ = save_art(&local, &bytes);
                return Ok(Some(data_url(bytes)));
            }
        }
        if !settings.artwork {
            return Ok(None);
        }
        let bytes = steam
            .and_then(|id| steam_remote_art(id, &kind, size, state.artwork_key.as_deref()))
            .or_else(|| epic.and_then(|id| epic_remote_art(id, &kind, size)));
        let Some(bytes) = bytes else { return Ok(None) };
        save_art(&cached, &bytes)?;
        Ok(Some(data_url(bytes)))
    })
    .await
    .map_err(error)?
}

#[tauri::command]
pub fn clear_art(state: tauri::State<'_, State>) -> Result<()> {
    let dir = state.dir.join("art-cache");
    match fs::read_dir(dir) {
        Ok(entries) => {
            for item in entries {
                let path = item.map_err(error)?.path();
                if path.extension().is_some_and(|e| e == "jpg") && path.is_file() {
                    fs::remove_file(path).map_err(error)?;
                }
            }
            Ok(())
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(error(err)),
    }
}

#[tauri::command]
pub fn workshop_restore_art(app: AppHandle, game_id: String, kind: String) -> Result<()> {
    use tauri::Emitter;
    dimensions(&kind)?;
    crate::workshop::workshop_art(app.clone(), None, game_id.clone(), kind.clone())?;
    let state = app.state::<State>();
    let db = state.db()?;
    let mut game = store::get(&db, &game_id)?;
    if kind == "cover" {
        game.custom_cover = false;
    } else {
        game.custom_background = false;
    }
    store::put(&db, &game)?;
    drop(db);
    let _ = app.emit("library-changed", ());
    Ok(())
}
