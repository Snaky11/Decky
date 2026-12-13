use crate::{
    data::{encode_image, read_limited},
    experience::{Theme, WIDGETS},
    library::{dialog_path, State},
    store::{self, error, Game, Result},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection, OptionalExtension};
use semver::Version;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{BTreeMap, HashSet},
    io::Write,
};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

const LIMIT: usize = 8 * 1024 * 1024;
const IMAGE_LIMIT: usize = 2 * 1024 * 1024;
pub const ICONS: [&str; 10] = [
    "Home",
    "Library",
    "Statistics",
    "Performance",
    "Workshop",
    "Friends",
    "Settings",
    "Updates",
    "Big Picture",
    "Retro",
];

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct Style {
    pub main: String,
    pub secondary: String,
    pub raised: String,
    pub accent: String,
    pub text: String,
    pub muted: String,
    pub sidebar: String,
    pub button: String,
    pub border: String,
    pub big_background: String,
    pub big_accent: String,
    pub radius: u8,
    pub shadow: u8,
    pub spacing: u8,
    pub font: String,
    pub card: String,
    pub blur: u8,
    pub opacity: u8,
}
impl Style {
    pub fn standard(light: bool) -> Self {
        let colors = if light {
            [
                "#f7f7f5", "#ffffff", "#f0f0ed", "#75994a", "#171816", "#575953", "#f0f0ed",
                "#f5f5f2", "#d9dad2", "#f7f7f5", "#75994a",
            ]
        } else {
            [
                "#0a0a0a", "#141414", "#1c1c1c", "#cefa75", "#ffffff", "#a0a0a0", "#101010",
                "#1c1c1c", "#292929", "#0a0a0a", "#cefa75",
            ]
        };
        let [main, secondary, raised, accent, text, muted, sidebar, button, border, big_background, big_accent] =
            colors.map(str::to_owned);
        Self {
            main,
            secondary,
            raised,
            accent,
            text,
            muted,
            sidebar,
            button,
            border,
            big_background,
            big_accent,
            radius: 10,
            shadow: 0,
            spacing: 100,
            font: "system".into(),
            card: "portrait".into(),
            blur: 8,
            opacity: 25,
        }
    }
    fn valid(&self) -> bool {
        [
            &self.main,
            &self.secondary,
            &self.raised,
            &self.accent,
            &self.text,
            &self.muted,
            &self.sidebar,
            &self.button,
            &self.border,
            &self.big_background,
            &self.big_accent,
        ]
        .into_iter()
        .all(|value| valid_color(value))
            && self.radius <= 24
            && self.shadow <= 32
            && (75..=130).contains(&self.spacing)
            && ["system", "serif", "mono"].contains(&self.font.as_str())
            && ["portrait", "square", "landscape"].contains(&self.card.as_str())
            && self.blur <= 32
            && self.opacity <= 80
    }
}

fn valid_color(value: &str) -> bool {
    value.len() == 7
        && value.starts_with('#')
        && value.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Layout {
    pub widgets: Vec<String>,
    #[serde(default)]
    pub sizes: BTreeMap<String, u8>,
    #[serde(default)]
    pub limits: BTreeMap<String, u8>,
}
impl Layout {
    fn valid(&self) -> bool {
        let mut unique = HashSet::new();
        self.widgets.len() <= WIDGETS.len()
            && self
                .widgets
                .iter()
                .all(|id| WIDGETS.contains(&id.as_str()) && unique.insert(id))
            && self
                .sizes
                .iter()
                .all(|(key, n)| self.widgets.contains(key) && [1, 2].contains(n))
            && self.limits.iter().all(|(key, n)| {
                ["continue", "favorites", "recent", "added"].contains(&key.as_str())
                    && self.widgets.contains(key)
                    && (1..=12).contains(n)
            })
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MatchGame {
    pub title: String,
    #[serde(default)]
    pub platform: String,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "kebab-case", deny_unknown_fields)]
pub enum Content {
    Theme {
        style: Style,
        #[serde(default)]
        image: Option<String>,
    },
    BigPictureTheme {
        style: Style,
        #[serde(default)]
        image: Option<String>,
    },
    Wallpaper {
        image: String,
    },
    Cover {
        image: String,
        #[serde(default)]
        target: Option<MatchGame>,
    },
    Background {
        image: String,
        #[serde(default)]
        target: Option<MatchGame>,
    },
    Layout {
        layout: Layout,
    },
    Widgets {
        layout: Layout,
    },
    Icons {
        icons: BTreeMap<String, String>,
    },
    Collection {
        games: Vec<MatchGame>,
    },
}
impl Content {
    fn kind(&self) -> &'static str {
        match self {
            Self::Theme { .. } => "theme",
            Self::BigPictureTheme { .. } => "big-picture-theme",
            Self::Wallpaper { .. } => "wallpaper",
            Self::Cover { .. } => "cover",
            Self::Background { .. } => "background",
            Self::Layout { .. } => "layout",
            Self::Widgets { .. } => "widgets",
            Self::Icons { .. } => "icons",
            Self::Collection { .. } => "collection",
        }
    }
    fn scope(&self) -> &'static str {
        match self {
            Self::Layout { .. } | Self::Widgets { .. } => "dashboard",
            _ => self.kind(),
        }
    }
    fn asset(&self) -> Option<&str> {
        match self {
            Self::Wallpaper { image }
            | Self::Cover { image, .. }
            | Self::Background { image, .. } => Some(image),
            Self::Theme { image, .. } | Self::BigPictureTheme { image, .. } => image.as_deref(),
            _ => None,
        }
    }
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Pack {
    pub format: u8,
    pub id: String,
    pub name: String,
    pub description: String,
    pub creator: String,
    pub version: String,
    pub min_version: String,
    #[serde(default)]
    pub max_version: Option<String>,
    pub rights: bool,
    #[serde(default)]
    pub previews: Vec<String>,
    pub content: Content,
}
fn short(value: &str, max: usize, required: bool) -> bool {
    value.len() <= max
        && (!required || !value.trim().is_empty())
        && !value.chars().any(char::is_control)
}
fn description(value: &str) -> bool {
    value.len() <= 4000
        && !value
            .chars()
            .any(|ch| ch.is_control() && ch != '\n' && ch != '\t')
}
fn valid_match(key: &MatchGame) -> bool {
    short(&key.title, 300, true) && short(&key.platform, 90, false)
}
fn parsed(input: &str) -> Result<Version> {
    if input.len() > 60 {
        return Err("The package version is too long.".into());
    }
    Version::parse(input).map_err(|_| "Use semantic versions such as 1.0.0.".into())
}
impl Pack {
    pub fn compatible(&self) -> bool {
        let app = Version::parse(env!("CARGO_PKG_VERSION")).expect("valid Decky version");
        parsed(&self.min_version).is_ok_and(|v| app >= v)
            && self
                .max_version
                .as_deref()
                .is_none_or(|max| parsed(max).is_ok_and(|v| app <= v))
    }
    pub fn validate(&mut self, official: bool) -> Result<()> {
        if self.format != 1
            || !short(&self.id, 80, true)
            || !self
                .id
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            || self.id.starts_with("decky-") && !official
            || !short(&self.name, 120, true)
            || !short(&self.creator, 80, false)
            || !description(&self.description)
            || self.previews.len() > 3
        {
            return Err("The package manifest or format is invalid.".into());
        }
        parsed(&self.version)?;
        let lower = parsed(&self.min_version)?;
        if let Some(upper) = &self.max_version {
            if parsed(upper)? < lower {
                return Err("The compatibility range is reversed.".into());
            }
        }
        let mut assets = 0;
        let mut image = |input: &mut String, size| {
            assets += input.len();
            if assets > LIMIT || input.len() > IMAGE_LIMIT * 4 / 3 + 8 {
                return Err("The package image limit was exceeded.".into());
            }
            let raw = STANDARD
                .decode(input.as_bytes())
                .map_err(|_| "Use base64-encoded PNG, JPEG or WebP images.")?;
            let decoded = encode_image(raw, size)?;
            *input = STANDARD.encode(decoded);
            Ok::<(), String>(())
        };
        for preview in &mut self.previews {
            image(preview, (960, 540))?;
        }
        match &mut self.content {
            Content::Theme {
                style,
                image: asset,
            }
            | Content::BigPictureTheme {
                style,
                image: asset,
            } => {
                if !style.valid() {
                    return Err("The theme uses an unsupported visual property.".into());
                }
                if let Some(asset) = asset {
                    image(asset, (1600, 900))?;
                }
            }
            Content::Wallpaper { image: asset } => image(asset, (1600, 900))?,
            Content::Cover {
                image: asset,
                target,
            }
            | Content::Background {
                image: asset,
                target,
            } => {
                if target.as_ref().is_some_and(|t| !valid_match(t)) {
                    return Err("The target game information is invalid.".into());
                }
                image(asset, (1280, 900))?;
            }
            Content::Layout { layout } | Content::Widgets { layout } => {
                if !layout.valid() {
                    return Err("The layout contains an unsupported widget or size.".into());
                }
            }
            Content::Icons { icons } => {
                if icons.is_empty()
                    || icons.len() > ICONS.len()
                    || icons.keys().any(|name| !ICONS.contains(&name.as_str()))
                {
                    return Err("Select known Decky navigation icons.".into());
                }
                for asset in icons.values_mut() {
                    image(asset, (96, 96))?;
                }
            }
            Content::Collection { games } => {
                if games.is_empty() || games.len() > 500 || games.iter().any(|t| !valid_match(t)) {
                    return Err("Include up to 500 valid game titles in a collection.".into());
                }
            }
        }
        Ok(())
    }
}
fn data_url(image: &str) -> String {
    format!("data:image/jpeg;base64,{image}")
}

fn builtins() -> Vec<Pack> {
    let mut ember = Style::standard(false);
    ember.main = "#10100f".into();
    ember.secondary = "#1b1916".into();
    ember.accent = "#efbd84".into();
    ember.big_accent = ember.accent.clone();
    let mut frost = Style::standard(true);
    frost.big_background = "#e4edf8".into();
    frost.accent = "#628fd0".into();
    frost.big_accent = frost.accent.clone();
    [
        (
            "decky-ember",
            "Ember",
            "A graphite theme with warm highlights and low-contrast surfaces.",
            Content::Theme {
                style: ember,
                image: None,
            },
        ),
        (
            "decky-frost-console",
            "Frost Console",
            "A cool, light palette designed for Big Picture.",
            Content::BigPictureTheme {
                style: frost,
                image: None,
            },
        ),
        (
            "decky-session-layout",
            "Session Desk",
            "Continue playing, see favorites and keep retro playtime at hand.",
            Content::Layout {
                layout: Layout {
                    widgets: ["continue", "favorites", "retro", "statistics"]
                        .map(str::to_owned)
                        .to_vec(),
                    sizes: BTreeMap::from([("continue".into(), 2)]),
                    limits: BTreeMap::from([("favorites".into(), 6)]),
                },
            },
        ),
        (
            "decky-monitor-widgets",
            "System and Playtime",
            "A compact dashboard with live system readings and recorded playtime.",
            Content::Widgets {
                layout: Layout {
                    widgets: ["hardware", "statistics", "recent"]
                        .map(str::to_owned)
                        .to_vec(),
                    sizes: BTreeMap::from([("hardware".into(), 2)]),
                    limits: BTreeMap::new(),
                },
            },
        ),
    ]
    .into_iter()
    .map(|(id, name, description, content)| Pack {
        format: 1,
        id: id.into(),
        name: name.into(),
        description: description.into(),
        creator: "Decky".into(),
        version: "1.0.0".into(),
        min_version: "0.5.0".into(),
        max_version: None,
        rights: true,
        previews: vec![],
        content,
    })
    .collect()
}

fn get(db: &Connection, id: &str) -> Result<Pack> {
    if let Some(pack) = builtins().into_iter().find(|p| p.id == id) {
        return Ok(pack);
    }
    let raw: String = db
        .query_row("SELECT data FROM workshop_items WHERE id=?", [id], |r| {
            r.get(0)
        })
        .optional()
        .map_err(error)?
        .ok_or("That creation is no longer in My Workshop.")?;
    serde_json::from_str(&raw).map_err(error)
}
pub fn lookup(db: &Connection, id: &str) -> Result<Pack> {
    get(db, id)
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    id: String,
    name: String,
    description: String,
    creator: String,
    version: String,
    min_version: String,
    max_version: Option<String>,
    kind: String,
    official: bool,
    installed: bool,
    active: bool,
    draft: bool,
    favorite: bool,
    rollback: bool,
    has_preview: bool,
    bytes: u64,
    updated: i64,
}
fn listing(pack: &Pack, status: (bool, bool, bool, bool, bool, u64, i64)) -> Listing {
    let (installed, active, draft, favorite, rollback, bytes, updated) = status;
    Listing {
        id: pack.id.clone(),
        name: pack.name.clone(),
        description: pack.description.clone(),
        creator: pack.creator.clone(),
        version: pack.version.clone(),
        min_version: pack.min_version.clone(),
        max_version: pack.max_version.clone(),
        kind: pack.content.kind().into(),
        official: pack.id.starts_with("decky-"),
        installed,
        active,
        draft,
        favorite,
        rollback,
        has_preview: !pack.previews.is_empty() || pack.content.asset().is_some(),
        bytes,
        updated,
    }
}
fn write_pack(db: &Connection, mut pack: Pack, draft: bool) -> Result<String> {
    pack.validate(false)?;
    if !draft && !pack.compatible() {
        return Err("This creation is incompatible with this Decky version.".into());
    }
    let id = pack.id.clone();
    let scope = pack.content.scope();
    let previous = db
        .query_row(
            "SELECT data,scope,draft,active FROM workshop_items WHERE id=?",
            [&id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, bool>(2)?,
                    r.get::<_, bool>(3)?,
                ))
            },
        )
        .optional()
        .map_err(error)?;
    if let Some((data, existing_scope, is_draft, active)) = &previous {
        let old = serde_json::from_str::<Pack>(data).map_err(error)?;
        if (!*is_draft || *active) && existing_scope != scope {
            return Err(
                "Use a new package identity to change an installed creation's category.".into(),
            );
        }
        if draft && !*is_draft {
            return Err("Duplicate an installed creation before editing a draft.".into());
        }
        if !draft && parsed(&pack.version)? <= parsed(&old.version)? {
            return Err("Choose a newer package version or uninstall the existing one.".into());
        }
    }
    if previous.is_none()
        && db
            .query_row(
                "SELECT COUNT(*) FROM workshop_items WHERE id NOT LIKE 'decky-%'",
                [],
                |r| r.get::<_, u32>(0),
            )
            .map_err(error)?
            >= 500
    {
        return Err(
            "My Workshop has reached 500 local packages. Remove a package before adding another."
                .into(),
        );
    }
    let raw = serde_json::to_string(&pack).map_err(error)?;
    if raw.len() > LIMIT {
        return Err("Packages must be 8 MiB or smaller.".into());
    }
    let backup = previous.as_ref().map(|(data, _, _, _)| data);
    let summary = serde_json::to_string(&listing(&pack, (false, false, false, false, false, 0, 0)))
        .map_err(error)?;
    db.execute("INSERT INTO workshop_items(id,scope,data,summary,installed,draft,updated) VALUES (?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET scope=excluded.scope, data=excluded.data,summary=excluded.summary,installed=excluded.installed,draft=excluded.draft,previous=?,updated=excluded.updated",
        params![id,scope,raw,summary,!draft,draft,store::now(),backup]).map_err(error)?;
    Ok(id)
}
fn record(db: &Connection, action: &str, name: &str) -> Result<()> {
    db.execute(
        "INSERT INTO workshop_history(action,name,time) VALUES (?,?,?)",
        params![action, name, store::now()],
    )
    .map_err(error)?;
    db.execute("DELETE FROM workshop_history WHERE id NOT IN (SELECT id FROM workshop_history ORDER BY id DESC LIMIT 100)",[]).map_err(error)?;
    Ok(())
}
fn notify(app: &AppHandle) {
    let _ = app.emit("workshop-changed", ());
}

#[tauri::command]
pub async fn workshop_list(app: AppHandle) -> Result<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let state=app.state::<State>();
        let db=state.db()?;
        let mut official:BTreeMap<_,_>=builtins().into_iter().map(|p|(p.id.clone(),p)).collect();
        let mut items=Vec::new();
        let mut stmt=db.prepare("SELECT id, summary, installed,active,draft,favorite,previous IS NOT NULL,
            length(CAST(data AS BLOB)) + coalesce(length(CAST(previous AS BLOB)),0),updated FROM workshop_items ORDER BY updated DESC").map_err(error)?;
        let mut rows=stmt.query([]).map_err(error)?;
        while let Some(row)=rows.next().map_err(error)?{
            let id:String=row.get(0).map_err(error)?;
            let bytes=u64::try_from(row.get::<_,i64>(7).map_err(error)?).map_err(error)?;
            let status=(row.get(2).map_err(error)?,row.get(3).map_err(error)?,row.get(4).map_err(error)?,row.get(5).map_err(error)?,row.get(6).map_err(error)?,bytes,row.get(8).map_err(error)?);
            let item=match official.remove(&id){
                Some(p)=>listing(&p,status),
                None=>{
                    let mut item:Listing=serde_json::from_str(&row.get::<_,String>(1).map_err(error)?).map_err(error)?;
                    (item.installed,item.active,item.draft,item.favorite,item.rollback,item.bytes,item.updated)=status;
                    item
                }
            };
            items.push(item);
        }
        for pack in official.into_values(){items.push(listing(&pack,(false,false,false,false,false,0,0)));}
        let mut stmt=db.prepare("SELECT action,name,time FROM workshop_history ORDER BY id DESC LIMIT 100").map_err(error)?;
        let history=stmt.query_map([],|r|Ok(serde_json::json!({"action":r.get::<_,String>(0)?,"name":r.get::<_,String>(1)?,"time":r.get::<_,i64>(2)?})))
            .map_err(error)?.collect::<rusqlite::Result<Vec<_>>>().map_err(error)?;
        let storage=items.iter().filter(|item|!item.official).map(|item|item.bytes).sum::<u64>();
        Ok(serde_json::json!({"items":items,"history":history,"storage":storage}))
    }).await.map_err(error)?
}

#[tauri::command]
pub fn workshop_get(state: tauri::State<'_, State>, id: String) -> Result<Pack> {
    get(&*state.db()?, &id)
}
#[tauri::command]
pub fn workshop_preview(state: tauri::State<'_, State>, id: String) -> Result<Option<String>> {
    let p = get(&*state.db()?, &id)?;
    Ok(p.previews
        .first()
        .map(String::as_str)
        .or_else(|| p.content.asset())
        .map(data_url))
}
#[tauri::command]
pub async fn workshop_save(app: AppHandle, pack: Pack, draft: bool) -> Result<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<State>();
        let mut db = state.db()?;
        let tx = db.transaction().map_err(error)?;
        let name = pack.name.clone();
        let id = write_pack(&tx, pack, draft)?;
        if !draft {
            record(&tx, "Imported", &name)?;
        }
        tx.commit().map_err(error)?;
        drop(db);
        notify(&app);
        Ok(id)
    })
    .await
    .map_err(error)?
}
fn read_package(path: &std::path::Path) -> Result<Pack> {
    let mut pack: Pack = serde_json::from_slice(&read_limited(path, LIMIT)?)
        .map_err(|_| "This is not a supported Decky package.")?;
    pack.validate(false)?;
    Ok(pack)
}
fn export_package(path: &std::path::Path, pack: &Pack) -> Result<()> {
    let mut file =
        tempfile::NamedTempFile::new_in(path.parent().ok_or("Choose a folder for the package.")?)
            .map_err(error)?;
    file.write_all(&serde_json::to_vec(pack).map_err(error)?)
        .map_err(error)?;
    file.as_file().sync_all().map_err(error)?;
    file.persist(path).map_err(error)?;
    Ok(())
}
#[tauri::command]
pub async fn workshop_file(
    app: AppHandle,
    action: String,
    id: Option<String>,
) -> Result<Option<Pack>> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<State>();
        if action == "import" {
            let Some(path) = app
                .dialog()
                .file()
                .add_filter("Decky package", &["deckypack"])
                .blocking_pick_file()
            else {
                return Ok(None);
            };
            return Ok(Some(read_package(&dialog_path(path)?)?));
        }
        if action != "export" {
            return Err("Unknown package operation.".into());
        }
        let pack = get(
            &*state.db()?,
            id.as_deref().ok_or("Choose a creation to export.")?,
        )?;
        let Some(path) = app
            .dialog()
            .file()
            .set_file_name(format!("{}.deckypack", pack.id))
            .add_filter("Decky package", &["deckypack"])
            .blocking_save_file()
        else {
            return Ok(None);
        };
        export_package(&dialog_path(path)?, &pack)?;
        record(&*state.db()?, "Exported", &pack.name)?;
        notify(&app);
        Ok(Some(pack))
    })
    .await
    .map_err(error)?
}
#[tauri::command]
pub async fn workshop_image(app: AppHandle) -> Result<Option<String>> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(path) = app
            .dialog()
            .file()
            .add_filter("Image", &["jpg", "jpeg", "png", "webp"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let img = encode_image(
            read_limited(&dialog_path(path)?, 12 * 1024 * 1024)?,
            (1280, 900),
        )?;
        Ok(Some(STANDARD.encode(img)))
    })
    .await
    .map_err(error)?
}
#[tauri::command]
pub fn workshop_action(app: AppHandle, id: String, action: String) -> Result<()> {
    let state = app.state::<State>();
    let mut db = state.db()?;
    let tx = db.transaction().map_err(error)?;
    if action == "reset" {
        tx.execute("UPDATE workshop_items SET active=0", [])
            .map_err(error)?;
        tx.execute("DELETE FROM workshop_art", []).map_err(error)?;
    } else {
        let pack = get(&tx, &id)?;
        if id.starts_with("decky-") {
            tx.execute(
                "INSERT OR IGNORE INTO workshop_items(id,scope,data) VALUES (?,?,?)",
                params![
                    id,
                    pack.content.scope(),
                    serde_json::to_string(&pack).map_err(error)?
                ],
            )
            .map_err(error)?;
        }
        match action.as_str() {
            "install" => {
                if !pack.compatible() {
                    return Err("This creation is incompatible with this Decky version.".into());
                }
                tx.execute(
                    "UPDATE workshop_items SET installed=1,draft=0 WHERE id=?",
                    [&id],
                )
                .map_err(error)?;
                record(&tx, "Installed", &pack.name)?;
            }
            "enable" => {
                if !pack.compatible() {
                    return Err("This creation is incompatible with this Decky version.".into());
                }
                if ["cover", "background"].contains(&pack.content.kind()) {
                    return Err("Choose an individual game to apply this artwork.".into());
                }
                if !tx
                    .query_row(
                        "SELECT installed FROM workshop_items WHERE id=?",
                        [&id],
                        |r| r.get::<_, bool>(0),
                    )
                    .map_err(error)?
                {
                    return Err("Install this creation before applying it.".into());
                }
                if pack.content.scope() != "collection" {
                    tx.execute(
                        "UPDATE workshop_items SET active=0 WHERE scope=?",
                        [pack.content.scope()],
                    )
                    .map_err(error)?;
                }
                tx.execute("UPDATE workshop_items SET active=1 WHERE id=?", [&id])
                    .map_err(error)?;
            }
            "disable" => {
                tx.execute("UPDATE workshop_items SET active=0 WHERE id=?", [&id])
                    .map_err(error)?;
                tx.execute("DELETE FROM workshop_art WHERE pack_id=?", [&id])
                    .map_err(error)?;
            }
            "remove" => {
                tx.execute("DELETE FROM workshop_art WHERE pack_id=?", [&id])
                    .map_err(error)?;
                tx.execute("DELETE FROM workshop_items WHERE id=?", [&id])
                    .map_err(error)?;
                record(&tx, "Removed", &pack.name)?;
            }
            "favorite" => {
                tx.execute(
                    "UPDATE workshop_items SET favorite=NOT favorite WHERE id=?",
                    [&id],
                )
                .map_err(error)?;
            }
            "rollback" => {
                let raw: Option<String> = tx
                    .query_row(
                        "SELECT previous FROM workshop_items WHERE id=?",
                        [&id],
                        |r| r.get(0),
                    )
                    .map_err(error)?;
                let raw = raw.ok_or("No previous package version is stored.")?;
                let previous: Pack = serde_json::from_str(&raw).map_err(error)?;
                let summary = serde_json::to_string(&listing(
                    &previous,
                    (false, false, false, false, false, 0, 0),
                ))
                .map_err(error)?;
                let preserve =
                    previous.compatible() && previous.content.scope() == pack.content.scope();
                tx.execute("UPDATE workshop_items SET data=previous,previous=data,summary=?,scope=?,active=CASE WHEN ? THEN active ELSE 0 END,updated=? WHERE id=?",params![summary,previous.content.scope(),preserve,store::now(),id]).map_err(error)?;
                if !preserve {
                    tx.execute("DELETE FROM workshop_art WHERE pack_id=?", [&id])
                        .map_err(error)?;
                }
            }
            _ => return Err("Unknown Workshop action.".into()),
        }
    }
    tx.commit().map_err(error)?;
    drop(db);
    notify(&app);
    Ok(())
}

#[tauri::command]
pub fn workshop_art(
    app: AppHandle,
    id: Option<String>,
    game_id: String,
    kind: String,
) -> Result<()> {
    if !["cover", "background"].contains(&kind.as_str()) {
        return Err("Choose a cover or background.".into());
    }
    let state = app.state::<State>();
    let db = state.db()?;
    let _game = store::get(&db, &game_id)?;
    if let Some(id) = id {
        let pack = get(&db, &id)?;
        if !pack.compatible() || pack.content.kind() != kind {
            return Err("This artwork is incompatible with the selected slot.".into());
        }
        if !db
            .query_row(
                "SELECT installed FROM workshop_items WHERE id=?",
                [&id],
                |r| r.get::<_, bool>(0),
            )
            .map_err(error)?
        {
            return Err("Install the artwork before applying it.".into());
        }
        db.execute("INSERT INTO workshop_art(game_id,kind,pack_id) VALUES (?,?,?) ON CONFLICT(game_id,kind) DO UPDATE SET pack_id=excluded.pack_id",params![game_id,kind,id]).map_err(error)?;
    } else {
        db.execute(
            "DELETE FROM workshop_art WHERE game_id=? AND kind=?",
            params![game_id, kind],
        )
        .map_err(error)?;
    }
    drop(db);
    notify(&app);
    Ok(())
}
pub fn game_art(db: &Connection, id: &str, kind: &str) -> Option<String> {
    let pack:String=db.query_row("SELECT p.data FROM workshop_art a JOIN workshop_items p ON p.id=a.pack_id WHERE a.game_id=? AND a.kind=? AND p.installed=1",params![id,kind],|r|r.get(0)).ok()?;
    let pack: Pack = serde_json::from_str(&pack).ok()?;
    if !pack.compatible() || pack.content.kind() != kind {
        return None;
    }
    pack.content.asset().map(data_url)
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Effects {
    pub theme: Option<Style>,
    pub big_theme: Option<Style>,
    pub wallpaper: Option<String>,
    pub big_wallpaper: Option<String>,
    pub layout: Option<Layout>,
    pub icons: BTreeMap<String, String>,
    pub art: Vec<(String, String)>,
}
pub fn effects(db: &Connection) -> Result<Effects> {
    let mut fx = Effects::default();
    let mut stmt=db.prepare("SELECT data FROM workshop_items WHERE active=1 AND installed=1 AND scope<>'collection'").map_err(error)?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(error)?;
    let mut theme_asset = None;
    for row in rows {
        let pack: Pack = serde_json::from_str(&row.map_err(error)?).map_err(error)?;
        if !pack.compatible() {
            continue;
        }
        let id = pack.id.clone();
        match pack.content {
            Content::Theme { style, image } => {
                fx.theme = Some(style);
                theme_asset = image.map(|_| id);
            }
            Content::BigPictureTheme { style, image } => {
                fx.big_theme = Some(style);
                fx.big_wallpaper = image.map(|_| id);
            }
            Content::Wallpaper { .. } => fx.wallpaper = Some(id),
            Content::Layout { layout } | Content::Widgets { layout } => fx.layout = Some(layout),
            Content::Icons { icons } => {
                fx.icons = icons
                    .into_iter()
                    .map(|(key, img)| (key, data_url(&img)))
                    .collect()
            }
            _ => {}
        }
    }
    fx.wallpaper = fx.wallpaper.or(theme_asset);
    let mut stmt = db
        .prepare("SELECT game_id,kind FROM workshop_art")
        .map_err(error)?;
    fx.art = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(error)?
        .collect::<rusqlite::Result<_>>()
        .map_err(error)?;
    Ok(fx)
}
#[tauri::command]
pub fn workshop_effects(state: tauri::State<'_, State>) -> Result<Effects> {
    effects(&*state.db()?)
}
#[tauri::command]
pub fn workshop_wallpaper(state: tauri::State<'_, State>, id: String) -> Result<Option<String>> {
    let db = state.db()?;
    if !db
        .query_row("SELECT active FROM workshop_items WHERE id=?", [&id], |r| {
            r.get::<_, bool>(0)
        })
        .optional()
        .map_err(error)?
        .unwrap_or(false)
    {
        return Ok(None);
    }
    let pack = get(&db, &id)?;
    Ok(pack.content.asset().map(data_url))
}
pub fn extend_collections(
    db: &Connection,
    games: &mut [Game],
    collections: &mut Vec<String>,
) -> Result<Vec<String>> {
    let mut added = Vec::new();
    let mut stmt = db
        .prepare(
            "SELECT data FROM workshop_items WHERE installed=1 AND active=1 AND scope='collection'",
        )
        .map_err(error)?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(error)?;
    for row in rows {
        let pack: Pack = serde_json::from_str(&row.map_err(error)?).map_err(error)?;
        if !pack.compatible() {
            continue;
        }
        let Content::Collection { games: members } = pack.content else {
            continue;
        };
        let title = format!("Workshop · {}", pack.name);
        let mut collection = title.clone();
        let mut number = 2;
        while collections.contains(&collection) {
            collection = format!("{title} ({number})");
            number += 1;
        }
        collections.push(collection.clone());
        added.push(collection.clone());
        let selector: HashSet<_> = members
            .iter()
            .map(|g| (g.title.to_lowercase(), g.platform.to_lowercase()))
            .collect();
        for game in games.iter_mut() {
            let name = game.name.to_lowercase();
            let system = game
                .retro
                .as_ref()
                .map(|r| &r.console)
                .unwrap_or(&game.platform)
                .to_lowercase();
            if !game.collections.contains(&collection)
                && (selector.contains(&(name.clone(), system))
                    || selector.contains(&(name, String::new())))
            {
                game.collections.push(collection.clone());
            }
        }
    }
    Ok(added)
}

#[tauri::command]
pub fn workshop_legacy_theme(state: tauri::State<'_, State>, name: String) -> Result<Style> {
    let db = state.db()?;
    let raw: String = db
        .query_row("SELECT data FROM themes WHERE name=?", [name], |r| r.get(0))
        .map_err(error)?;
    let theme: Theme = serde_json::from_str(&raw).map_err(error)?;
    let mut style = Style::standard(theme.theme == "light" || theme.appearance.palette == "frost");
    style.accent = theme.accent.clone();
    style.big_accent = theme.accent;
    style.radius = theme.appearance.radius;
    style.blur = theme.appearance.background_blur;
    style.opacity = theme.appearance.background_opacity;
    Ok(style)
}

#[tauri::command]
pub fn workshop_storage(state: tauri::State<'_, State>) -> Result<()> {
    open::that(&state.dir).map_err(error)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exported_deckypack_reads_back_through_the_import_validator() {
        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join("My theme.deckypack");
        let mut pack = builtins().remove(0);
        pack.id = "my-theme".into();
        export_package(&file, &pack).unwrap();
        let loaded = read_package(&file).unwrap();
        assert_eq!(loaded.id, pack.id);
        assert_eq!(loaded.content.kind(), "theme");
        std::fs::write(&file, vec![0; LIMIT + 1]).unwrap();
        assert!(read_package(&file).is_err());
    }
    #[test]
    fn rejects_paths_executable_content_and_nonimages() {
        let mut p = builtins().remove(0);
        p.id = "local-valid".into();
        assert!(p.validate(false).is_ok());
        p.id = "../outside".into();
        assert!(p.validate(false).is_err());
        p.id = "local-valid".into();
        p.content = Content::Wallpaper {
            image: STANDARD.encode(b"MZ executable"),
        };
        assert!(p.validate(false).is_err());
        assert!(serde_json::from_str::<Content>(
            r#"{"type":"layout","layout":{"widgets":["hardware"],"script":"run"}}"#
        )
        .is_err());
        assert!(serde_json::from_str::<Content>(
            r##"{"type":"theme","style":{"main":"#000000","path":"../../windows"}}"##
        )
        .is_err());
    }
    #[test]
    fn installed_package_version_checks_and_rollback_are_isolated() {
        let db = store::setup(std::path::Path::new(":memory:")).unwrap();
        let mut pack = builtins().remove(0);
        pack.id = "local-valid".into();
        write_pack(&db, pack.clone(), false).unwrap();
        assert!(write_pack(&db, pack.clone(), false).is_err());
        pack.version = "1.1.0".into();
        let id = write_pack(&db, pack, false).unwrap();
        let previous: String = db
            .query_row(
                "SELECT previous FROM workshop_items WHERE id=?",
                [&id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(
            serde_json::from_str::<Pack>(&previous).unwrap().version,
            "1.0.0"
        );
        assert_eq!(get(&db, &id).unwrap().version, "1.1.0");
    }
}
