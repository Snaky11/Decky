use crate::{
    data::{artwork_client, response_bytes},
    library::State,
    retro::Metadata,
    store::{self, error, Result},
};
use serde_json::Value;
use std::collections::{BTreeSet, HashMap};
use tauri::{AppHandle, Emitter, Manager};

const WIKIDATA: &str = "https://www.wikidata.org/w/api.php";
const CLAIMS: [(&str, &str); 4] = [
    ("P400", "platform"),
    ("P178", "developer"),
    ("P123", "publisher"),
    ("P136", "genre"),
];

fn comparable(title: &str) -> String {
    title
        .chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}
fn lookup_name(title: &str) -> &str {
    title.split(['[', '(']).next().unwrap_or(title).trim()
}
fn ids(entity: &Value, property: &str) -> Vec<String> {
    entity["claims"][property]
        .as_array()
        .into_iter()
        .flatten()
        .take(18)
        .filter_map(|c| c["mainsnak"]["datavalue"]["value"]["id"].as_str())
        .filter(|id| valid_qid(id))
        .map(str::to_owned)
        .collect()
}
fn valid_qid(id: &str) -> bool {
    id.strip_prefix('Q')
        .is_some_and(|d| !d.is_empty() && d.len() < 14 && d.bytes().all(|c| c.is_ascii_digit()))
}
fn query(http: &ureq::Agent, params: &[(&str, &str)]) -> Result<Value> {
    let mut request = http
        .get(WIKIDATA)
        .header(
            "User-Agent",
            "Decky/0.4.0 (local Windows game launcher; interactive Wikidata metadata)",
        )
        .query("format", "json");
    for (k, v) in params {
        request = request.query(*k, *v);
    }
    let mut response = request
        .call()
        .map_err(|_| "Wikidata is unavailable. Try again later.")?;
    let bytes = response_bytes(&mut response, 2 * 1024 * 1024)
        .ok_or("Wikidata returned an unreadable response.")?;
    serde_json::from_slice(&bytes).map_err(error)
}

fn metadata_lookup(http: &ureq::Agent, name: &str, console: &str) -> Result<Option<Metadata>> {
    let search = query(
        http,
        &[
            ("action", "wbsearchentities"),
            ("language", "en"),
            ("limit", "8"),
            ("search", name),
        ],
    )?;
    let qids: Vec<_> = search["search"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|result| {
            [result["label"].as_str(), result["match"]["text"].as_str()]
                .into_iter()
                .flatten()
                .any(|t| comparable(t) == comparable(name))
        })
        .filter_map(|r| r["id"].as_str())
        .filter(|id| valid_qid(id))
        .take(5)
        .collect();
    if qids.is_empty() {
        return Ok(None);
    }
    let entities = query(
        http,
        &[
            ("action", "wbgetentities"),
            ("languages", "en"),
            ("ids", &qids.join("|")),
            ("props", "labels|descriptions|claims"),
        ],
    )?;
    let related: BTreeSet<_> = qids
        .iter()
        .flat_map(|id| {
            let entity = &entities["entities"][id];
            CLAIMS.iter().flat_map(move |(key, _)| ids(entity, key))
        })
        .take(50)
        .collect();
    let related = related.into_iter().collect::<Vec<_>>().join("|");
    if related.is_empty() {
        return Ok(None);
    }
    let info = query(
        http,
        &[
            ("action", "wbgetentities"),
            ("languages", "en"),
            ("ids", &related),
            ("props", "labels"),
        ],
    )?;
    let labels: HashMap<_, _> = info["entities"]
        .as_object()
        .into_iter()
        .flatten()
        .filter_map(|(id, v)| {
            v["labels"]["en"]["value"]
                .as_str()
                .map(|s| (id.as_str(), s))
        })
        .collect();
    let target = comparable(console);
    let matching: Vec<_> = qids
        .into_iter()
        .filter(|id| {
            ids(&entities["entities"][id], "P400").iter().any(|key| {
                labels.get(key.as_str()).is_some_and(|name| {
                    let label = comparable(name);
                    label == target
                        || matches!(
                            (target.as_str(), label.as_str()),
                            ("segagenesis", "segamegadrive")
                                | ("supernintendo", "supernintendoentertainmentsystem")
                                | ("gamecube", "nintendogamecube")
                                | ("playstation", "playstationconsole")
                        )
                })
            })
        })
        .collect();
    let [id] = matching.as_slice() else {
        return Ok(None);
    };
    let entity = &entities["entities"][id];
    let label_values = |prop| {
        ids(entity, prop)
            .iter()
            .filter_map(|key| labels.get(key.as_str()).copied())
            .take(3)
            .collect::<Vec<_>>()
            .join(", ")
    };
    let year = entity["claims"]["P577"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|claim| claim["mainsnak"]["datavalue"]["value"]["time"].as_str())
        .filter_map(|t| t.strip_prefix('+')?.get(..4)?.parse::<u16>().ok())
        .filter(|y| (1900..=2100).contains(y))
        .min()
        .map(|y| y.to_string())
        .unwrap_or_default();
    let bounded = |text: &str, limit: usize| {
        text.char_indices()
            .take_while(|(i, _)| *i + 4 <= limit)
            .map(|(_, c)| c)
            .collect::<String>()
    };
    Ok(Some(Metadata {
        title: bounded(entity["labels"]["en"]["value"].as_str().unwrap_or(""), 300),
        year,
        developer: bounded(&label_values("P178"), 300),
        publisher: bounded(&label_values("P123"), 300),
        genre: bounded(&label_values("P136"), 300),
        description: bounded(
            entity["descriptions"]["en"]["value"].as_str().unwrap_or(""),
            4000,
        ),
        source: id.to_string(),
        ..Default::default()
    }))
}

#[tauri::command]
pub async fn retro_metadata(app: AppHandle, id: String, force: Option<bool>) -> Result<bool> {
    tauri::async_runtime::spawn_blocking(move || refresh(&app, &id, force.unwrap_or(false)))
        .await
        .map_err(error)?
}

pub fn refresh(app: &AppHandle, id: &str, force: bool) -> Result<bool> {
    let state = app.state::<State>();
    let (game, settings) = {
        let db = state.db()?;
        (store::get(&db, id)?, store::settings(&db)?)
    };
    if !settings.emulation.metadata {
        return Err("Enable online retro metadata in Emulation settings first.".into());
    }
    let retro = game.retro.as_ref().ok_or("Choose a retro game.")?;
    let name = lookup_name(&game.name);
    if name.is_empty() {
        return Ok(false);
    }
    if !force && retro.metadata.checked_name == game.name {
        return Ok(!retro.metadata.source.is_empty() || retro.metadata.artwork_id.is_some());
    }
    let http = artwork_client();
    let text = metadata_lookup(&http, name, &retro.console);
    let artwork = settings
        .artwork
        .then(|| crate::data::retro_artwork_id(&http, name, state.artwork_key.as_deref()))
        .flatten();
    if artwork.is_none() && text.is_err() {
        return text.map(|m| m.is_some());
    }
    let valid_lookup = text.is_ok();
    let mut data = text.ok().flatten().unwrap_or_default();
    let db = state.db()?;
    let mut current = store::get(&db, id)?;
    let a = current.retro.as_mut().ok_or("Choose a retro game.")?;
    if current.name != game.name || a.console != retro.console {
        return Ok(false);
    }
    for (out, prior) in [
        (&mut data.title, &a.metadata.title),
        (&mut data.year, &a.metadata.year),
        (&mut data.developer, &a.metadata.developer),
        (&mut data.publisher, &a.metadata.publisher),
        (&mut data.genre, &a.metadata.genre),
        (&mut data.description, &a.metadata.description),
        (&mut data.source, &a.metadata.source),
    ] {
        if !prior.is_empty() {
            out.clone_from(prior);
        }
    }
    data.artwork_id = artwork.or(a.metadata.artwork_id);
    if valid_lookup {
        data.checked_name = current.name.clone();
    }
    let matched = !data.source.is_empty() || data.artwork_id.is_some();
    a.metadata = data;
    store::put(&db, &current)?;
    drop(db);
    let _ = app.emit("library-changed", ());
    Ok(matched)
}

pub fn queue(app: &AppHandle, ids: Vec<String>) {
    if ids.is_empty() {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        for id in ids.into_iter().take(20) {
            if refresh(&app, &id, false).is_err() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(300));
        }
    });
}
