use crate::{library::State, store};
use serde_json::{json, Value};
use std::{
    fs::{File, OpenOptions},
    io::{Read, Write},
    os::windows::io::AsRawHandle,
    sync::{
        atomic::{AtomicU8, Ordering},
        Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};

#[derive(Default)]
pub struct Runtime {
    page: AtomicU8,
    client: Mutex<Option<Pipe>>,
}

const PAGES: &[(&str, &str)] = &[
    ("home", "Using Decky"),
    ("library", "Browsing the game library"),
    ("workshop", "Exploring Decky Workshop"),
    ("big", "Using Big Picture mode"),
    ("retro", "Exploring retro games"),
    ("studio", "Using Theme Studio"),
    ("statistics", "Viewing gaming statistics"),
];

#[tauri::command]
pub fn discord_context(runtime: tauri::State<'_, Runtime>, page: String) {
    if let Some(index) = PAGES.iter().position(|(name, _)| *name == page) {
        runtime.page.store(index as u8, Ordering::Relaxed);
    }
}
use windows_sys::Win32::System::Pipes::{PeekNamedPipe, SetNamedPipeHandleState, PIPE_NOWAIT};

pub fn valid_id(id: &str) -> bool {
    (17..=21).contains(&id.len()) && id.bytes().all(|byte| byte.is_ascii_digit())
}

fn application_id(settings: &store::Settings) -> Option<String> {
    if valid_id(&settings.discord_application_id) {
        return Some(settings.discord_application_id.clone());
    }
    std::env::var("DECKY_DISCORD_APP_ID")
        .ok()
        .filter(|id| valid_id(id))
        .or_else(|| {
            option_env!("DECKY_DISCORD_APP_ID")
                .map(str::trim)
                .filter(|id| valid_id(id))
                .map(str::to_owned)
        })
}

#[tauri::command]
pub fn presence_configured(state: tauri::State<'_, State>) -> store::Result<bool> {
    let settings = store::settings(&*state.db()?)?;
    Ok(application_id(&settings).is_some())
}

struct Pipe {
    file: File,
    incoming: Vec<u8>,
}
impl Pipe {
    fn connect(id: &str) -> Option<Self> {
        for slot in 0..10 {
            let Ok(file) = OpenOptions::new()
                .read(true)
                .write(true)
                .open(format!(r"\\.\pipe\discord-ipc-{slot}"))
            else {
                continue;
            };
            let mode = PIPE_NOWAIT;
            if unsafe {
                SetNamedPipeHandleState(
                    file.as_raw_handle(),
                    &mode,
                    std::ptr::null(),
                    std::ptr::null(),
                )
            } == 0
            {
                continue;
            }
            let mut pipe = Self {
                file,
                incoming: Vec::new(),
            };
            if pipe.send(0, &json!({"v":1,"client_id":id})).is_err() {
                continue;
            }
            let until = Instant::now() + Duration::from_millis(800);
            while Instant::now() < until {
                match pipe.pump() {
                    Ok(frames) if frames.iter().any(|frame| frame["evt"] == "READY") => {
                        return Some(pipe)
                    }
                    Ok(_) => thread::sleep(Duration::from_millis(35)),
                    Err(_) => break,
                }
            }
        }
        None
    }
    fn send(&mut self, opcode: u32, payload: &Value) -> std::io::Result<()> {
        let body = serde_json::to_vec(payload).map_err(std::io::Error::other)?;
        let mut frame = Vec::with_capacity(8 + body.len());
        frame.extend_from_slice(&opcode.to_le_bytes());
        frame.extend_from_slice(&(body.len() as u32).to_le_bytes());
        frame.extend_from_slice(&body);
        self.file.write_all(&frame)
    }
    fn pump(&mut self) -> std::io::Result<Vec<Value>> {
        let mut buffer = [0u8; 8192];
        for _ in 0..8 {
            let mut available = 0;
            // Check the connection without treating a closed pipe as a healthy idle pipe.
            if unsafe {
                PeekNamedPipe(
                    self.file.as_raw_handle(),
                    std::ptr::null_mut(),
                    0,
                    std::ptr::null_mut(),
                    &mut available,
                    std::ptr::null_mut(),
                )
            } == 0
            {
                return Err(std::io::Error::last_os_error());
            }
            if available == 0 {
                break;
            }
            let length = buffer.len().min(available as usize);
            let read = self.file.read(&mut buffer[..length])?;
            if read == 0 {
                return Err(std::io::Error::from(std::io::ErrorKind::UnexpectedEof));
            }
            self.incoming.extend_from_slice(&buffer[..read]);
        }
        let mut frames = Vec::new();
        while self.incoming.len() >= 8 {
            let opcode = u32::from_le_bytes(self.incoming[..4].try_into().unwrap());
            let length = u32::from_le_bytes(self.incoming[4..8].try_into().unwrap()) as usize;
            if length > 128 * 1024 || opcode == 2 {
                return Err(std::io::Error::other("Discord closed its RPC connection."));
            }
            if self.incoming.len() < 8 + length {
                break;
            }
            let payload: Value = serde_json::from_slice(&self.incoming[8..8 + length])
                .map_err(std::io::Error::other)?;
            self.incoming.drain(..8 + length);
            if opcode == 3 {
                self.send(4, &payload)?;
            } else {
                frames.push(payload);
            }
        }
        Ok(frames)
    }
}

const RELEASE_URL: &str = "https://github.com/Snaky11/Decky/releases/latest";

fn requested_activity(
    state: &State,
    page: usize,
    app_started: i64,
) -> store::Result<(Option<String>, Value)> {
    let db = state.db()?;
    let settings = store::settings(&db)?;
    let Some(id) = settings
        .rich_presence
        .then(|| application_id(&settings))
        .flatten()
    else {
        return Ok((None, Value::Null));
    };
    let mut activity = json!({"details":PAGES[page].1, "state":"Shuffle less. Play more.",
        "timestamps":{"start":app_started}});
    if let Some(logo) = option_env!("DECKY_DISCORD_LOGO_ASSET")
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        activity["assets"] = json!({"large_image":logo,"large_text":"Decky"});
    }
    let mut stmt = db
        .prepare(
            "SELECT game_id,started FROM sessions WHERE active=1 ORDER BY started DESC LIMIT 1",
        )
        .map_err(store::error)?;
    if let Some((game_id, started)) = stmt
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
        })
        .map_err(store::error)?
        .next()
        .transpose()
        .map_err(store::error)?
    {
        let game = store::get(&db, &game_id)?;
        // Clear Decky's activity during gameplay unless the user opted in.
        if game.private || game.hidden || !settings.discord_share_game {
            return Ok((Some(id), Value::Null));
        }
        let details: String = game.name.chars().take(96).collect();
        activity["details"] = json!(details);
        activity["state"] = json!(format!("Playing on {}", game.platform));
        activity["timestamps"] = json!({"start":started});
        if let Some(steam_id) = game
            .steam_id
            .filter(|_| game.platform == "Steam" && settings.artwork)
        {
            activity["assets"] = json!({"large_image":format!("https://cdn.cloudflare.steamstatic.com/steam/apps/{steam_id}/library_600x900.jpg"),"large_text":details});
        } else if let Some(key) = option_env!("DECKY_DISCORD_GAME_ASSET").filter(|s| !s.is_empty())
        {
            activity["assets"] = json!({"large_image":key,"large_text":details});
        }
    }
    activity["buttons"] = json!([
        {"label":"Download Decky","url":RELEASE_URL},
        {"label":"Join Discord","url":store::OFFICIAL_DISCORD_INVITE}
    ]);
    Ok((Some(id), activity))
}

fn publish(pipe: &mut Pipe, activity: Value, nonce: u64) -> std::io::Result<()> {
    pipe.send(1,&json!({"cmd":"SET_ACTIVITY","args":{"pid":std::process::id(),"activity":activity},"nonce":nonce.to_string()}))
}

pub fn stop(app: &AppHandle) {
    if let Ok(mut connected) = app.state::<Runtime>().client.lock() {
        if let Some(mut pipe) = connected.take() {
            let _ = publish(&mut pipe, Value::Null, u64::MAX);
        }
    }
}

pub fn start(app: AppHandle) {
    let app_started = store::now();
    thread::spawn(move || {
        let runtime = app.state::<Runtime>();
        let mut last_id = None;
        let mut last = None;
        let mut retry_at = Instant::now();
        let mut nonce = 0u64;
        loop {
            let page = runtime.page.load(Ordering::Relaxed) as usize;
            let (id, activity) = requested_activity(&app.state::<State>(), page, app_started)
                .unwrap_or((None, Value::Null));
            if id != last_id {
                stop(&app);
                last = None;
                retry_at = Instant::now();
            }
            last_id = id.clone();
            let disconnected = runtime.client.lock().map_or(true, |pipe| pipe.is_none());
            if let Some(id) = id.filter(|_| disconnected && Instant::now() >= retry_at) {
                let pipe = Pipe::connect(&id);
                if let Ok(mut client) = runtime.client.lock() {
                    *client = pipe;
                }
                last = None;
                retry_at = Instant::now() + Duration::from_secs(15);
            }
            if let Ok(mut client) = runtime.client.lock() {
                if let Some(pipe) = client.as_mut() {
                    let healthy = pipe.pump().is_ok()
                        && (last.as_ref() == Some(&activity) || {
                            nonce = nonce.wrapping_add(1);
                            publish(pipe, activity.clone(), nonce).is_ok()
                        });
                    if healthy {
                        last = Some(activity);
                    } else {
                        *client = None;
                    }
                }
            }
            thread::sleep(Duration::from_secs(3));
        }
    });
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicBool;

    #[test]
    fn browsing_and_game_details_use_separate_privacy_choices() {
        let dir = tempfile::tempdir().unwrap();
        let state = State {
            db: Mutex::new(store::setup(&dir.path().join("decky.sqlite3")).unwrap()),
            dir: dir.path().into(),
            scanning: AtomicBool::new(false),
            artwork_key: None,
        };
        let mut settings = store::Settings {
            discord_application_id: "123456789012345678".into(),
            ..Default::default()
        };
        store::put_settings(&state.db().unwrap(), &settings).unwrap();
        let (id, initial) = requested_activity(&state, 0, 100).unwrap();
        assert!(id.is_some());
        assert_eq!(initial["details"], "Using Decky");
        assert_eq!(initial["timestamps"]["start"], 100);
        assert_eq!(initial["buttons"][1]["url"], store::OFFICIAL_DISCORD_INVITE);
        let (_, browsing) = requested_activity(&state, 5, 100).unwrap();
        assert_eq!(browsing["details"], "Using Theme Studio");
        let mut game = store::Game {
            id: "fixture".into(),
            name: "Practice game".into(),
            ..Default::default()
        };
        {
            let db = state.db().unwrap();
            store::put(&db, &game).unwrap();
            db.execute("insert into sessions (game_id, started, ended, active) values ('fixture', 200, 201, 1)", []).unwrap();
        }
        assert_eq!(requested_activity(&state, 0, 100).unwrap().1, Value::Null);
        settings.discord_share_game = true;
        store::put_settings(&state.db().unwrap(), &settings).unwrap();
        let (_, playing) = requested_activity(&state, 0, 100).unwrap();
        assert_eq!(playing["details"], "Practice game");
        assert_eq!(playing["timestamps"]["start"], 200);
        game.private = true;
        store::put(&state.db().unwrap(), &game).unwrap();
        assert_eq!(requested_activity(&state, 0, 100).unwrap().1, Value::Null);
        settings.rich_presence = false;
        store::put_settings(&state.db().unwrap(), &settings).unwrap();
        assert_eq!(
            requested_activity(&state, 0, 100).unwrap(),
            (None, Value::Null)
        );
    }
}
