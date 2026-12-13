use crate::{
    account::{config, Online},
    library::State,
};
use serde_json::{json, Value};
use std::{
    ffi::c_void,
    ptr::{null, null_mut},
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, Url};
use windows_sys::Win32::Networking::WinHttp as http;

struct Handle(*mut c_void);
impl Handle {
    fn new(ptr: *mut c_void) -> Option<Self> {
        (!ptr.is_null()).then_some(Self(ptr))
    }
}
impl Drop for Handle {
    fn drop(&mut self) {
        unsafe {
            http::WinHttpCloseHandle(self.0);
        }
    }
}
struct Socket {
    socket: Handle,
    _connection: Handle,
    _session: Handle,
}
fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

impl Socket {
    fn connect(base: &Url, key: &str) -> Option<Self> {
        let mut url = base.join("realtime/v1/websocket").ok()?;
        url.query_pairs_mut()
            .append_pair("apikey", key)
            .append_pair("vsn", "1.0.0");
        let agent = wide(concat!("Decky/", env!("CARGO_PKG_VERSION")));
        let host = wide(url.host_str()?);
        let path = wide(&format!("{}?{}", url.path(), url.query()?));
        let verb = wide("GET");
        unsafe {
            let session = Handle::new(http::WinHttpOpen(
                agent.as_ptr(),
                http::WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                null(),
                null(),
                0,
            ))?;
            if http::WinHttpSetTimeouts(session.0, 4000, 4000, 6000, 20000) == 0 {
                return None;
            }
            let tls = http::WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2
                | http::WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_3;
            // Some Windows 10 versions only accept TLS 1.2 in this option.
            if http::WinHttpSetOption(
                session.0,
                http::WINHTTP_OPTION_SECURE_PROTOCOLS,
                (&tls as *const u32).cast(),
                4,
            ) == 0
            {
                let minimum = http::WINHTTP_FLAG_SECURE_PROTOCOL_TLS1_2;
                if http::WinHttpSetOption(
                    session.0,
                    http::WINHTTP_OPTION_SECURE_PROTOCOLS,
                    (&minimum as *const u32).cast(),
                    4,
                ) == 0
                {
                    return None;
                }
            }
            let connection = Handle::new(http::WinHttpConnect(
                session.0,
                host.as_ptr(),
                url.port_or_known_default()?,
                0,
            ))?;
            let request = Handle::new(http::WinHttpOpenRequest(
                connection.0,
                verb.as_ptr(),
                path.as_ptr(),
                null(),
                null(),
                null(),
                http::WINHTTP_FLAG_SECURE,
            ))?;
            let redirects = http::WINHTTP_DISABLE_REDIRECTS;
            if http::WinHttpSetOption(
                request.0,
                http::WINHTTP_OPTION_DISABLE_FEATURE,
                (&redirects as *const u32).cast(),
                4,
            ) == 0
                || http::WinHttpSetOption(
                    request.0,
                    http::WINHTTP_OPTION_UPGRADE_TO_WEB_SOCKET,
                    null(),
                    0,
                ) == 0
                || http::WinHttpSendRequest(request.0, null(), 0, null(), 0, 0, 0) == 0
                || http::WinHttpReceiveResponse(request.0, null_mut()) == 0
            {
                return None;
            }
            let mut status = 0u32;
            let mut length = 4;
            if http::WinHttpQueryHeaders(
                request.0,
                http::WINHTTP_QUERY_STATUS_CODE | http::WINHTTP_QUERY_FLAG_NUMBER,
                null(),
                (&mut status as *mut u32).cast(),
                &mut length,
                null_mut(),
            ) == 0
                || status != 101
            {
                return None;
            }
            let socket = Handle::new(http::WinHttpWebSocketCompleteUpgrade(request.0, 0))?;
            Some(Self {
                socket,
                _connection: connection,
                _session: session,
            })
        }
    }

    fn send(&self, message: &Value) -> bool {
        let Ok(bytes) = serde_json::to_vec(message) else {
            return false;
        };
        unsafe {
            http::WinHttpWebSocketSend(
                self.socket.0,
                http::WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE,
                bytes.as_ptr().cast(),
                bytes.len() as u32,
            ) == 0
        }
    }

    fn receive(&self, pending: &mut Vec<u8>) -> std::result::Result<Option<Value>, ()> {
        let mut bytes = [0u8; 4096];
        let mut size = 0;
        let mut kind = 0;
        let result = unsafe {
            http::WinHttpWebSocketReceive(
                self.socket.0,
                bytes.as_mut_ptr().cast(),
                bytes.len() as u32,
                &mut size,
                &mut kind,
            )
        };
        if result == http::ERROR_WINHTTP_TIMEOUT {
            return Ok(None);
        }
        if result != 0 || pending.len() + size as usize > 65536 {
            return Err(());
        }
        match kind {
            http::WINHTTP_WEB_SOCKET_UTF8_FRAGMENT_BUFFER_TYPE
            | http::WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE => {
                pending.extend_from_slice(&bytes[..size as usize]);
                if kind == http::WINHTTP_WEB_SOCKET_UTF8_FRAGMENT_BUFFER_TYPE {
                    return Ok(None);
                }
                let frame = serde_json::from_slice(pending).map_err(|_| ());
                pending.clear();
                frame.map(Some)
            }
            _ => Err(()),
        }
    }
}

const TOPIC: &str = "realtime:decky-inbox";
fn follow(app: &AppHandle, socket: Socket, token: &str) {
    if !socket.send(&json!({"topic":TOPIC,"event":"phx_join","ref":"1","join_ref":"1","payload":{
        "access_token":token,"config":{"broadcast":{"ack":false,"self":false},"presence":{"enabled":false},
        "postgres_changes":[{"event":"INSERT","schema":"public","table":"decky_inbox_revision"},
            {"event":"UPDATE","schema":"public","table":"decky_inbox_revision"}]}}})) {return;}
    let mut buffer = Vec::new();
    let mut message_id = 1u64;
    let mut heartbeat = Instant::now();
    let mut last_signal = Instant::now() - Duration::from_secs(5);
    let mut joined = false;
    let state = app.state::<State>();
    loop {
        match socket.receive(&mut buffer) {
            Ok(Some(frame)) => match frame["event"].as_str() {
                Some("phx_error" | "phx_close") => break,
                Some("phx_reply") if frame["ref"] == "1" => {
                    if frame["payload"]["status"] != "ok" {
                        break;
                    }
                    joined = true;
                    let _ = app.emit("decky-connected-changed", ());
                }
                Some("postgres_changes")
                    if joined && last_signal.elapsed() > Duration::from_secs(3) =>
                {
                    last_signal = Instant::now();
                    let _ = app.emit("decky-connected-changed", ());
                }
                _ => (),
            },
            Ok(None) => (),
            Err(()) => break,
        }
        if heartbeat.elapsed() >= Duration::from_secs(20) {
            if !joined || !app.state::<Online>().is_current(&state.dir, token) {
                break;
            }
            message_id = message_id.wrapping_add(1);
            if !socket.send(&json!({"topic":"phoenix","event":"heartbeat","ref":message_id.to_string(),"payload":{}})) {break;}
            heartbeat = Instant::now();
        }
    }
}

pub fn start(app: AppHandle) {
    let Some((base, key)) = config() else {
        return;
    };
    thread::spawn(move || {
        let state = app.state::<State>();
        let online = app.state::<Online>();
        loop {
            if let Ok(Some((token, _))) = online.credentials(&state.dir, false) {
                if let Some(socket) = Socket::connect(&base, key) {
                    follow(&app, socket, &token);
                }
            }
            thread::sleep(Duration::from_secs(15));
        }
    });
}
