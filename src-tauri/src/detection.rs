use crate::store::{self, Game, Settings};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    env, fs,
    path::{Path, PathBuf},
};
use winreg::{enums::*, RegKey};

type Map = HashMap<String, String>;

fn read(path: &Path) -> Option<String> {
    let file = fs::File::open(path).ok()?;
    if file.metadata().ok()?.len() > 8 * 1024 * 1024 {
        return None;
    }
    use std::io::Read;
    let mut text = String::new();
    file.take(8 * 1024 * 1024).read_to_string(&mut text).ok()?;
    Some(text.trim_start_matches('\u{feff}').to_owned())
}

fn entries(path: &Path) -> impl Iterator<Item = PathBuf> {
    fs::read_dir(path)
        .into_iter()
        .flatten()
        .filter_map(|entry| entry.ok().map(|v| v.path()))
}

fn string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn vdf(text: &str) -> Vec<(String, String)> {
    let mut chars = text.chars().peekable();
    let mut out = Vec::new();
    let mut key = None;
    while let Some(c) = chars.next() {
        match c {
            '{' | '}' => key = None,
            '/' if chars.peek() == Some(&'/') => {
                for next in chars.by_ref() {
                    if next == '\n' {
                        break;
                    }
                }
            }
            '"' => {
                let mut token = String::new();
                while let Some(next) = chars.next() {
                    if next == '"' {
                        break;
                    }
                    if next == '\\' && matches!(chars.peek(), Some('\\' | '"')) {
                        token.push(chars.next().unwrap());
                    } else {
                        token.push(next);
                    }
                }
                if let Some(field) = key.take() {
                    out.push((field, token));
                } else {
                    key = Some(token);
                }
            }
            _ => {}
        }
    }
    out
}

fn registry(path: &str) -> Vec<RegKey> {
    [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE]
        .into_iter()
        .flat_map(|root| {
            [KEY_WOW64_64KEY, KEY_WOW64_32KEY]
                .into_iter()
                .filter_map(move |view| {
                    RegKey::predef(root)
                        .open_subkey_with_flags(path, KEY_READ | view)
                        .ok()
                })
        })
        .collect()
}

fn value(key: &RegKey, name: &str) -> Option<String> {
    key.get_value::<String, _>(name)
        .ok()
        .map(|s| s.trim().trim_matches('"').to_owned())
        .filter(|s| !s.is_empty())
}

fn steam_record(file: &Path, apps: &Path) -> Option<Game> {
    let fields: Map = vdf(&read(file)?).into_iter().collect();
    let id: u64 = fields.get("appid")?.parse().ok()?;
    let name = fields.get("name")?.trim();
    let folder = Path::new(fields.get("installdir")?);
    if name.is_empty()
        || folder.components().count() != 1
        || !matches!(
            folder.components().next(),
            Some(std::path::Component::Normal(_))
        )
    {
        return None;
    }
    let root = apps.join("common").join(folder);
    root.is_dir().then(|| Game {
        id: format!("steam:{id}"),
        platform: "Steam".into(),
        name: name.into(),
        root: string(&root),
        uri: format!("steam://rungameid/{id}"),
        steam_id: Some(id),
        ..Default::default()
    })
}

pub(crate) fn steam_roots() -> HashSet<PathBuf> {
    let mut roots = HashSet::new();
    for key in registry(r"SOFTWARE\Valve\Steam") {
        if let Some(path) = value(&key, "SteamPath").or_else(|| value(&key, "InstallPath")) {
            roots.insert(path.into());
        }
    }
    if let Some(p) = env::var_os("ProgramFiles(x86)") {
        roots.insert(PathBuf::from(p).join("Steam"));
    }
    roots
}

fn steam(custom: &[String]) -> Vec<Game> {
    let mut roots = steam_roots();
    roots.extend(custom.iter().map(PathBuf::from));
    roots.clone().into_iter().for_each(|root| {
        for config in [
            root.join("steamapps/libraryfolders.vdf"),
            root.join("config/libraryfolders.vdf"),
        ] {
            if let Some(raw) = read(&config) {
                roots.extend(
                    vdf(&raw)
                        .into_iter()
                        .filter(|(k, v)| {
                            (k == "path" || k.parse::<u32>().is_ok()) && Path::new(v).is_absolute()
                        })
                        .map(|(_, v)| PathBuf::from(v)),
                );
            }
        }
    });
    roots
        .into_iter()
        .flat_map(|root| {
            let apps = if root
                .file_name()
                .is_some_and(|n| n.eq_ignore_ascii_case("steamapps"))
            {
                root
            } else {
                root.join("steamapps")
            };
            entries(&apps)
                .filter(|p| {
                    p.file_name()
                        .is_some_and(|n| n.to_string_lossy().starts_with("appmanifest_"))
                        && p.extension().is_some_and(|e| e == "acf")
                })
                .filter_map(move |path| steam_record(&path, &apps))
                .collect::<Vec<_>>()
        })
        .collect()
}

fn token(s: &str) -> bool {
    !s.is_empty()
        && s.len() < 240
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
}

fn safe_child(root: &Path, relative: &Path) -> Option<PathBuf> {
    if relative
        .components()
        .all(|part| matches!(part, std::path::Component::Normal(_)))
    {
        let exe = root.join(relative);
        if store::is_exe(&exe) && exe.is_file() {
            return Some(exe);
        }
    }
    None
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) struct EpicId<'a> {
    pub namespace: &'a str,
    pub catalog: &'a str,
    app: &'a str,
}

impl<'a> EpicId<'a> {
    fn new(namespace: &'a str, catalog: &'a str, app: &'a str) -> Option<Self> {
        [namespace, catalog, app]
            .into_iter()
            .all(token)
            .then_some(Self {
                namespace,
                catalog,
                app,
            })
    }

    pub(crate) fn from_uri(uri: &'a str) -> Option<Self> {
        let item = uri
            .strip_prefix("com.epicgames.launcher://apps/")?
            .strip_suffix("?action=launch&silent=true")?;
        let (namespace, rest) = item.split_once("%3A")?;
        let (catalog, app) = rest.split_once("%3A")?;
        Self::new(namespace, catalog, app)
    }

    fn game_key(&self) -> String {
        format!("epic:{}:{}:{}", self.namespace, self.catalog, self.app)
    }

    fn launch_uri(&self) -> String {
        format!(
            "com.epicgames.launcher://apps/{}%3A{}%3A{}?action=launch&silent=true",
            self.namespace, self.catalog, self.app
        )
    }
}

fn field<'a>(object: &'a Value, key: &str) -> Option<&'a str> {
    object[key]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn epic_id(manifest: &Value) -> Option<EpicId<'_>> {
    EpicId::new(
        field(manifest, "CatalogNamespace")?,
        field(manifest, "CatalogItemId")?,
        field(manifest, "AppName")?,
    )
}

fn epic_manifest(path: &Path) -> Option<Value> {
    serde_json::from_str(&read(path)?).ok()
}

fn epic_root_key(root: &Path) -> Option<String> {
    if !root.is_absolute() || !root.is_dir() {
        return None;
    }
    let normalized = fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    Some(
        string(&normalized)
            .replace('/', "\\")
            .trim_end_matches('\\')
            .to_ascii_lowercase(),
    )
}

fn epic_record(id: EpicId<'_>, root: &Path, name: &str, exe: Option<PathBuf>) -> Game {
    Game {
        id: id.game_key(),
        name: name.into(),
        platform: "Epic Games".into(),
        root: string(root),
        exe: exe.as_deref().map(string).unwrap_or_default(),
        uri: id.launch_uri(),
        ..Default::default()
    }
}

fn epic_dlc(manifest: &Value) -> bool {
    manifest["AppCategories"]
        .as_array()
        .is_some_and(|categories| {
            categories.iter().filter_map(Value::as_str).any(|category| {
                category.split('/').any(|part| {
                    matches!(
                        part.to_ascii_lowercase().as_str(),
                        "addon" | "addons" | "dlc"
                    )
                })
            })
        })
        || field(manifest, "HostInstallationGuid")
            .is_some_and(|s| s.bytes().any(|b| b.is_ascii_hexdigit() && b != b'0'))
}

fn epic_records(manifests: &[Value], installed: &[Value]) -> Vec<Game> {
    let mut known = HashSet::new();
    let mut blocked = HashSet::new();
    let mut games = HashMap::<String, (u8, Game)>::new();
    let mut insert = |key: String, score: u8, game: Game| {
        let entry = games.entry(key).or_insert_with(|| (score, game.clone()));
        if score > entry.0 || (score == entry.0 && game.id < entry.1.id) {
            *entry = (score, game);
        }
    };
    for manifest in manifests {
        let Some(id) = epic_id(manifest) else {
            continue;
        };
        if manifest["bIsIncompleteInstall"].as_bool() == Some(true)
            || manifest["bIsApplication"].as_bool() == Some(false)
            || epic_dlc(manifest)
        {
            blocked.insert(id.game_key());
            continue;
        }
        let Some(root) = field(manifest, "InstallLocation").map(Path::new) else {
            continue;
        };
        let Some(key) = epic_root_key(root) else {
            continue;
        };
        let Some(name) = field(manifest, "DisplayName").or_else(|| root.file_name()?.to_str())
        else {
            continue;
        };
        let exe = field(manifest, "LaunchExecutable").and_then(|value| {
            let path = Path::new(value);
            if path.is_absolute() {
                safe_child(root, path.strip_prefix(root).ok()?)
            } else {
                safe_child(root, path)
            }
        });
        let score = 8
            + u8::from(exe.is_some()) * 4
            + u8::from(
                field(manifest, "MainGameAppName")
                    .is_none_or(|parent| parent.eq_ignore_ascii_case(id.app)),
            );
        known.insert(id.game_key());
        insert(key, score, epic_record(id, root, name, exe));
    }
    let mut markers = HashMap::new();
    for entry in installed {
        let Some(id) = field(entry, "NamespaceId")
            .zip(field(entry, "ItemId"))
            .and_then(|(namespace, catalog)| {
                EpicId::new(
                    namespace,
                    catalog,
                    field(entry, "ArtifactId").or_else(|| field(entry, "AppName"))?,
                )
            })
        else {
            continue;
        };
        if known.contains(&id.game_key()) || blocked.contains(&id.game_key()) {
            continue;
        }
        let Some(root) = field(entry, "InstallLocation").map(Path::new) else {
            continue;
        };
        let Some(key) = epic_root_key(root) else {
            continue;
        };
        let Some(folder) = root.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let installed_ids = markers.entry(key.clone()).or_insert_with(|| {
            entries(&root.join(".egstore"))
                .filter(|p| {
                    p.extension()
                        .is_some_and(|ext| ext.eq_ignore_ascii_case("mancpn"))
                })
                .filter_map(|p| epic_manifest(&p))
                .filter_map(|manifest| Some(epic_id(&manifest)?.game_key()))
                .collect::<HashSet<_>>()
        });
        let score = 4 * u8::from(installed_ids.contains(&id.game_key()))
            + 2 * u8::from(id.app.eq_ignore_ascii_case(folder))
            + u8::from(!id.app.bytes().all(|b| b.is_ascii_hexdigit()));
        insert(
            key,
            score,
            epic_record(
                id,
                root,
                field(entry, "DisplayName").unwrap_or(folder),
                None,
            ),
        );
    }
    games.into_values().map(|(_, game)| game).collect()
}

fn epic() -> Vec<Game> {
    let Some(data) = env::var_os("ProgramData") else {
        return vec![];
    };
    let root = PathBuf::from(data).join("Epic");
    let mut locations = HashSet::from([root.join("EpicGamesLauncher/Data/Manifests")]);
    for key in registry(r"SOFTWARE\Epic Games\EpicGamesLauncher") {
        if let Some(path) = value(&key, "AppDataPath")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
        {
            locations.extend([path.join("Manifests"), path.join("Data/Manifests")]);
        }
    }
    let manifests: Vec<_> = locations
        .iter()
        .flat_map(|path| entries(path))
        .filter(|p| {
            p.extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("item"))
        })
        .filter_map(|p| epic_manifest(&p))
        .collect();
    let installed = epic_manifest(&root.join("UnrealEngineLauncher/LauncherInstalled.dat"));
    epic_records(
        &manifests,
        installed
            .as_ref()
            .and_then(|data| data["InstallationList"].as_array())
            .map(Vec::as_slice)
            .unwrap_or_default(),
    )
}

fn records(branch: &str, parse: impl Fn(&RegKey, &str) -> Option<Game>) -> Vec<Game> {
    registry(branch)
        .into_iter()
        .flat_map(|parent| {
            parent
                .enum_keys()
                .filter_map(|id| {
                    let id = id.ok()?;
                    parse(&parent.open_subkey(&id).ok()?, &id)
                })
                .collect::<Vec<_>>()
        })
        .collect()
}

fn gog() -> Vec<Game> {
    records(r"SOFTWARE\GOG.com\Games", |key, id| {
        if id.parse::<u64>().is_err() {
            return None;
        }
        let root = PathBuf::from(value(key, "path")?);
        if !root.is_absolute() || !root.is_dir() {
            return None;
        }
        let exe = value(key, "exe").map(PathBuf::from).and_then(|p| {
            if p.is_absolute() {
                p.strip_prefix(&root)
                    .ok()
                    .and_then(|part| safe_child(&root, part))
            } else {
                safe_child(&root, &p)
            }
        });
        Some(Game {
            id: format!("gog:{id}"),
            name: value(key, "gameName").or_else(|| value(key, "name"))?,
            platform: "GOG".into(),
            root: string(&root),
            exe: exe.as_deref().map(string).unwrap_or_default(),
            ..Default::default()
        })
    })
}

fn ubisoft() -> Vec<Game> {
    records(r"SOFTWARE\Ubisoft\Launcher\Installs", |key, id| {
        let id: u64 = id.parse().ok()?;
        let root = PathBuf::from(value(key, "InstallDir")?);
        if !root.is_absolute() || !root.is_dir() {
            return None;
        }
        let name = value(key, "DisplayName")
            .or_else(|| value(key, "Name"))
            .or_else(|| root.file_name().map(|v| v.to_string_lossy().into_owned()))?;
        Some(Game {
            id: format!("ubi:{id}"),
            name,
            platform: "Ubisoft Connect".into(),
            root: string(&root),
            uri: format!("uplay://launch/{id}/0"),
            ..Default::default()
        })
    })
}

fn ea() -> Vec<Game> {
    records(
        r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
        |key, id| {
            if !token(id.trim_matches(['{', '}'])) {
                return None;
            }
            let name = value(key, "DisplayName")?;
            let publisher = value(key, "Publisher")?.to_ascii_lowercase();
            if !publisher.starts_with("electronic arts") && publisher != "ea" {
                return None;
            }
            if ["EA app", "Origin", "EA Desktop"]
                .iter()
                .any(|s| name.eq_ignore_ascii_case(s))
            {
                return None;
            }
            let root = PathBuf::from(value(key, "InstallLocation")?);
            if !root.is_absolute() || !root.is_dir() {
                return None;
            }
            let metadata = [
                root.join("__Installer/installerdata.xml"),
                root.join("__Installer/Touchup.dat"),
            ]
            .into_iter()
            .find_map(|p| read(&p))?;
            let doc = roxmltree::Document::parse(&metadata).ok()?;
            let offers = doc
                .descendants()
                .filter(|n| n.is_element())
                .filter_map(|n| {
                    let v = match n.tag_name().name().to_ascii_lowercase().as_str() {
                        "contentid" | "offerid" => n.text(),
                        "content" => n.attribute("id"),
                        _ => None,
                    }?;
                    Some(v.trim())
                })
                .filter(|s| token(s) || s.strip_prefix("OFB-EAST:").is_some_and(token))
                .take(20)
                .collect::<Vec<_>>();
            let uri = if offers.is_empty() {
                String::new()
            } else {
                format!("origin2://game/launch/?offerIds={}", offers.join(","))
            };
            Some(Game {
                id: format!("ea:{id}"),
                name,
                platform: "EA".into(),
                root: string(&root),
                uri,
                ..Default::default()
            })
        },
    )
}

fn xbox(custom: &[String]) -> Vec<Game> {
    let mut roots: HashSet<_> = custom.iter().map(PathBuf::from).collect();
    for drive in 'C'..='Z' {
        let drive = PathBuf::from(format!("{drive}:\\"));
        roots.insert(drive.join("XboxGames"));
        if let Ok(marker) = fs::read(drive.join(".GamingRoot")) {
            if (8..=4096).contains(&marker.len()) && marker.starts_with(b"RGBX") {
                let parts: Vec<_> = marker[8..]
                    .chunks_exact(2)
                    .map(|p| u16::from_le_bytes([p[0], p[1]]))
                    .take_while(|p| *p != 0)
                    .collect();
                if let Ok(folder) = String::from_utf16(&parts) {
                    let folder = Path::new(folder.trim_matches(['\\', '/']));
                    if folder
                        .components()
                        .all(|p| matches!(p, std::path::Component::Normal(_)))
                    {
                        roots.insert(drive.join(folder));
                    }
                }
            }
        }
    }
    roots.into_iter().flat_map(|root| entries(&root).chain(std::iter::once(root.clone())).collect::<Vec<_>>()).filter_map(|folder| {
        let root = if folder.join("Content/MicrosoftGame.config").is_file() { folder.join("Content") } else { folder.clone() };
        let raw = read(&root.join("MicrosoftGame.config"))?;
        let doc = roxmltree::Document::parse(&raw).ok()?;
        let identity = doc.descendants().find(|n| n.has_tag_name("Identity"))?.attribute("Name")?;
        if !token(identity) { return None; }
        let executable = doc.descendants().find(|n| n.has_tag_name("Executable"))?;
        let exe = safe_child(&root, Path::new(executable.attribute("Name")?))?;
        let name = doc.descendants().find(|n| n.has_tag_name("ShellVisuals")).and_then(|n| n.attribute("DefaultDisplayName"))
            .filter(|s| !s.is_empty() && !s.starts_with("ms-resource:")).map(str::to_owned)
            .or_else(|| folder.file_name().map(|n| n.to_string_lossy().into_owned()))?;
        // Resolve the app identity through Windows package registration when available.
        let app_id = executable.attribute("Id").unwrap_or("App");
        let uri = registry(r"Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\Repository\Families")
            .into_iter().flat_map(|key| key.enum_keys().filter_map(|k| k.ok()).collect::<Vec<_>>())
            .find(|family| family.starts_with(&format!("{identity}_")) && token(family) && token(app_id))
            .map(|family| format!("shell:AppsFolder\\{family}!{app_id}")).unwrap_or_default();
        Some(Game {
            id: format!("xbox:{identity}"), name, platform: "Xbox".into(), root: string(&root),
            exe: string(&exe), uri, ..Default::default()
        })
    }).collect()
}

pub fn detect(settings: &Settings) -> Vec<Game> {
    let mut found = Vec::new();
    for platform in &settings.platforms {
        found.extend(match platform.as_str() {
            "Steam" => steam(&settings.directories),
            "Epic Games" => epic(),
            "Xbox" => xbox(&settings.directories),
            "EA" => ea(),
            "Ubisoft Connect" => ubisoft(),
            "GOG" => gog(),
            _ => Vec::new(),
        });
    }
    found.sort_by(|a, b| (&a.id, &a.root).cmp(&(&b.id, &b.root)));
    found.dedup_by(|a, b| a.id == b.id);
    found
}

pub fn valid_uri(g: &Game) -> bool {
    let uri = &g.uri;
    if uri.is_empty() {
        return true;
    }
    match g.platform.as_str() {
        "Steam" => g
            .steam_id
            .is_some_and(|id| *uri == format!("steam://rungameid/{id}")),
        "Epic Games" => EpicId::from_uri(uri).is_some(),
        "EA" => uri
            .strip_prefix("origin2://game/launch/?offerIds=")
            .is_some_and(|s| {
                s.split(',').count() <= 20
                    && s.split(',')
                        .all(|id| token(id) || id.strip_prefix("OFB-EAST:").is_some_and(token))
            }),
        "Ubisoft Connect" => uri
            .strip_prefix("uplay://launch/")
            .and_then(|s| s.strip_suffix("/0"))
            .is_some_and(|s| s.parse::<u64>().is_ok()),
        "Xbox" => uri
            .strip_prefix("shell:AppsFolder\\")
            .and_then(|s| s.split_once('!'))
            .is_some_and(|(p, a)| token(p) && token(a)),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn vdf_handles_nested_library_paths_and_comments() {
        let data = r#""libraryfolders" { "0" { "path" "D:\\Steam Library" "apps" { "123" "1" } } // note
        "1" { "path" "E:\\Games" } }"#;
        let paths: Vec<_> = vdf(data)
            .into_iter()
            .filter_map(|(k, v)| (k == "path").then_some(v))
            .collect();
        assert_eq!(paths, [r"D:\Steam Library", r"E:\Games"]);
    }
    #[test]
    fn launch_protocol_is_platform_specific() {
        let mut g = Game {
            platform: "Steam".into(),
            uri: "steam://rungameid/42".into(),
            steam_id: Some(42),
            ..Default::default()
        };
        assert!(valid_uri(&g));
        g.uri = "file:///C:/Windows/notepad.exe".into();
        assert!(!valid_uri(&g));
    }

    #[test]
    fn epic_install_list_recovers_base_game_without_item_files() {
        let exe = std::env::current_exe().unwrap();
        let root = exe.parent().unwrap();
        let base_app = root.file_name().unwrap().to_str().unwrap();
        let installed = [
            serde_json::json!({"NamespaceId":"namespace","ItemId":"aaa111","AppName":"aaaaaaa","InstallLocation":root}),
            serde_json::json!({"NamespaceId":"namespace","ItemId":"base222","ArtifactId":base_app,"AppName":"legacyAlias","InstallLocation":root}),
            serde_json::json!({"NamespaceId":"namespace","ItemId":"stale333","AppName":"stale","InstallLocation":root.join("decky-does-not-exist")}),
        ];
        let games = epic_records(&[], &installed);
        assert_eq!(games.len(), 1);
        assert!(games[0].id.contains(":base222:"));
        assert!(games[0].exe.is_empty());
        assert!(valid_uri(&games[0]));
    }

    #[test]
    fn epic_accepts_an_application_with_a_related_parent_and_filters_dlc() {
        let exe = std::env::current_exe().unwrap();
        let root = exe.parent().unwrap();
        let item = serde_json::json!({"CatalogNamespace":"sample","CatalogItemId":"base","AppName":"Main",
            "MainGameAppName":"RelatedTool","bIsApplication":true,"DisplayName":"A game","InstallLocation":root,
            "LaunchExecutable":exe.file_name().unwrap().to_str().unwrap()});
        let addon_root = root.parent().unwrap();
        let addon = serde_json::json!({"CatalogNamespace":"sample","CatalogItemId":"addon","AppName":"Addon",
            "AppCategories":["games/addons"],"bIsApplication":true,"DisplayName":"An add-on","InstallLocation":addon_root});
        let installed = serde_json::json!({"NamespaceId":"sample","ItemId":"addon","AppName":"Addon","InstallLocation":addon_root});
        let games = epic_records(&[item, addon], &[installed]);
        assert_eq!(games.len(), 1);
        assert_eq!(games[0].name, "A game");
        assert_eq!(Path::new(&games[0].exe), exe);
    }
}
