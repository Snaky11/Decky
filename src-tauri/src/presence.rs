use crate::{library::State, store};
use serde_json::{json, Value};
use std::{
    fs::{File, OpenOptions},
    io::{Read, Write},
    os::windows::io::AsRawHandle,
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};
use windows_sys::Win32::System::Pipes::{SetNamedPipeHandleState, PIPE_NOWAIT};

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
            match self.file.read(&mut buffer) {
                Ok(0) => break,
                Ok(n) => self.incoming.extend_from_slice(&buffer[..n]),
                Err(err)
                    if err.kind() == std::io::ErrorKind::WouldBlock
                        || err.raw_os_error() == Some(232) =>
                {
                    break
                }
                Err(err) => return Err(err),
            }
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

fn requested_activity(state: &State) -> store::Result<(Option<String>, Value)> {
    let db = state.db()?;
    let settings = store::settings(&db)?;
    let Some(id) = settings
        .rich_presence
        .then(|| application_id(&settings))
        .flatten()
    else {
        return Ok((None, Value::Null));
    };
    let mut stmt = db
        .prepare("SELECT game_id,started FROM sessions WHERE active=1 ORDER BY started DESC")
        .map_err(store::error)?;
    let mut rows = stmt.query([]).map_err(store::error)?;
    let mut activity = None;
    while let Some(row) = rows.next().map_err(store::error)? {
        let game_id: String = row.get(0).map_err(store::error)?;
        let started: i64 = row.get(1).map_err(store::error)?;
        let game = store::get(&db, &game_id)?;
        if game.private || game.hidden {
            return Ok((Some(id), Value::Null));
        }
        if activity.is_none() {
            let details: String = game.name.chars().take(96).collect();
            let mut playing = json!({"details":details,"state":format!("Playing on {}",game.platform),"timestamps":{"start":started}});
            if let Some(steam_id) = game
                .steam_id
                .filter(|_| game.platform == "Steam" && settings.artwork)
            {
                playing["assets"] = json!({"large_image":format!("https://cdn.cloudflare.steamstatic.com/steam/apps/{steam_id}/library_600x900.jpg"),"large_text":details});
            } else if let Some(key) =
                option_env!("DECKY_DISCORD_GAME_ASSET").filter(|s| !s.is_empty())
            {
                playing["assets"] = json!({"large_image":key,"large_text":details});
            }
            activity = Some(playing);
        }
    }
    let mut activity = activity.unwrap_or_else(|| json!({"details":"Browsing Decky"}));
    if store::valid_discord(&settings.discord) {
        activity["buttons"] = json!([{"label":"Decky community","url":settings.discord}]);
    }
    Ok((Some(id), activity))
}

pub fn start(app: AppHandle) {
    thread::spawn(move || {
        let mut client: Option<Pipe> = None;
        let mut last_id = None;
        let mut last = None;
        let mut retry_at = Instant::now();
        let mut nonce = 0u64;
        loop {
            let (id, mut activity) =
                requested_activity(&app.state::<State>()).unwrap_or((None, Value::Null));
            let enabled = id.is_some();
            if enabled && id != last_id {
                client = None;
                last = None;
                retry_at = Instant::now();
            }
            last_id = id.clone();
            if !enabled && client.is_none() {
                thread::sleep(Duration::from_secs(3));
                continue;
            }
            if let Some(id) = id.filter(|_| client.is_none() && Instant::now() >= retry_at) {
                client = Pipe::connect(&id);
                last = None;
                retry_at = Instant::now() + Duration::from_secs(15);
            }
            if !enabled {
                activity = Value::Null;
            }
            if let Some(pipe) = client.as_mut() {
                let healthy = pipe.pump().is_ok();
                let send = healthy
                    && (last.as_ref() == Some(&activity)
                        || {
                            nonce = nonce.wrapping_add(1);
                            pipe.send(1,&json!({"cmd":"SET_ACTIVITY","args":{"pid":std::process::id(),"activity":activity},"nonce":nonce.to_string()})).is_ok()
                        });
                if send && enabled {
                    last = Some(activity);
                } else {
                    client = None;
                    last = None;
                }
            }
            thread::sleep(Duration::from_secs(3));
        }
    });
}
