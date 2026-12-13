use crate::{
    data::{artwork_client, response_bytes},
    library::State,
    store::{error, now, Result},
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    net::TcpListener,
    path::Path,
    sync::{Mutex, MutexGuard},
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, Url};
use tauri_plugin_dialog::DialogExt;
use windows_sys::Win32::{
    Foundation::LocalFree,
    Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    },
};

#[derive(Default)]
pub struct Online(Mutex<Login>);
#[derive(Default)]
struct Login {
    loaded: bool,
    session: Option<Session>,
}
#[derive(Deserialize, Serialize)]
struct Session {
    access: String,
    refresh: String,
    expires: i64,
    display: String,
}

pub fn config() -> Option<(Url, &'static str)> {
    let url = Url::parse(option_env!("DECKY_WORKSHOP_URL")?.trim()).ok()?;
    let key = option_env!("DECKY_WORKSHOP_PUBLISHABLE_KEY")?.trim();
    (url.scheme() == "https"
        && url.host_str().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
        && url.path() == "/"
        && key.starts_with("sb_publishable_"))
    .then_some((url, key))
}

enum Failure {
    Unavailable,
    Network,
    Status(u16),
    Invalid,
}
impl From<Failure> for String {
    fn from(value: Failure) -> Self {
        match value {
            Failure::Unavailable => "Decky Accounts is unavailable in this build.",
            Failure::Network => "Decky could not reach the account service. Local games are still available.",
            Failure::Status(400 | 422) => "The service rejected this request. Check the input, verification code, or username cooldown.",
            Failure::Status(401) => "Sign in again or check your credentials.",
            Failure::Status(403) => "This action is unavailable. Account deletion requires a fresh sign-in.",
            Failure::Status(409) => "This username or entry is already in use.",
            Failure::Status(429) => "Too many requests. Try again in a minute.",
            Failure::Status(_) => "The account service could not complete this request.",
            Failure::Invalid => "The service returned an invalid or oversized response.",
        }.into()
    }
}

fn send(
    method: &str,
    path: &str,
    body: &Value,
    token: Option<&str>,
    limit: usize,
) -> std::result::Result<Value, Failure> {
    let (base, key) = config().ok_or(Failure::Unavailable)?;
    let url = base.join(path).map_err(|_| Failure::Invalid)?;
    let http = artwork_client();
    let authorization = token.map(|value| format!("Bearer {value}"));
    let headers = |request: ureq::RequestBuilder<_>| {
        let request = request
            .header("apikey", key)
            .header("User-Agent", concat!("Decky/", env!("CARGO_PKG_VERSION")));
        match authorization.as_deref() {
            Some(value) => request.header("Authorization", value),
            None => request,
        }
    };
    let raw = serde_json::to_vec(body).map_err(|_| Failure::Invalid)?;
    if raw.len() > 8 * 1024 * 1024 + 8192 {
        return Err(Failure::Invalid);
    }
    let result = match method {
        "GET" => {
            let mut req = http.get(url.as_str()).header("apikey", key);
            if let Some(value) = authorization.as_deref() {
                req = req.header("Authorization", value);
            }
            req.call()
        }
        "DELETE" => {
            let mut req = http.delete(url.as_str()).header("apikey", key);
            if let Some(value) = authorization.as_deref() {
                req = req.header("Authorization", value);
            }
            req.call()
        }
        "PUT" => headers(http.put(url.as_str()))
            .content_type("application/json")
            .send(raw.as_slice()),
        _ => headers(http.post(url.as_str()))
            .content_type("application/json")
            .send(raw.as_slice()),
    };
    let mut response = result.map_err(|error| match error {
        ureq::Error::StatusCode(code) => Failure::Status(code),
        _ => Failure::Network,
    })?;
    let bytes = response_bytes(&mut response, limit).ok_or(Failure::Invalid)?;
    if bytes.is_empty() {
        Ok(Value::Null)
    } else {
        serde_json::from_slice(&bytes).map_err(|_| Failure::Invalid)
    }
}

pub fn request(path: &str, body: &Value, token: Option<&str>, limit: usize) -> Result<Value> {
    send("POST", path, body, token, limit).map_err(Into::into)
}

fn protect(data: &[u8], encrypt: bool) -> Result<Vec<u8>> {
    let input = CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_ptr().cast_mut(),
    };
    let mut out = CRYPT_INTEGER_BLOB::default();
    let success = unsafe {
        if encrypt {
            CryptProtectData(
                &input,
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        } else {
            CryptUnprotectData(
                &input,
                std::ptr::null_mut(),
                std::ptr::null(),
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        }
    };
    if success == 0 {
        return Err("Windows could not access the protected Decky session.".into());
    }
    let result = unsafe {
        let bytes = std::slice::from_raw_parts_mut(out.pbData, out.cbData as usize);
        let result = bytes.to_vec();
        bytes.fill(0);
        LocalFree(out.pbData.cast());
        result
    };
    Ok(result)
}

fn session_path(dir: &Path) -> std::path::PathBuf {
    dir.join("account-session.dpapi")
}

impl Online {
    pub fn is_current(&self, dir: &Path, token: &str) -> bool {
        self.load(dir).ok().is_some_and(|guard| {
            guard
                .session
                .as_ref()
                .is_some_and(|session| session.access == token && session.expires > now() + 60)
        })
    }
    fn load(&self, dir: &Path) -> Result<MutexGuard<'_, Login>> {
        let mut guard = self.0.lock().map_err(error)?;
        if !guard.loaded {
            guard.loaded = true;
            if let (Some((base, _)), Ok(data)) = (config(), fs::read(session_path(dir))) {
                if data.len() <= 65536 {
                    if let Ok(bytes) = protect(&data, false) {
                        if let Ok((origin, session)) =
                            serde_json::from_slice::<(String, Session)>(&bytes)
                        {
                            if origin == base.as_str() {
                                guard.session = Some(session);
                            }
                        }
                    }
                }
            }
        }
        Ok(guard)
    }
    fn status(&self, dir: &Path) -> Result<Value> {
        let guard = self.load(dir)?;
        Ok(
            json!({"configured":config().is_some(),"displayName":guard.session.as_ref().map(|s|&s.display),
          "providers":configured_providers()}),
        )
    }
    pub fn credentials(&self, dir: &Path, required: bool) -> Result<Option<(String, String)>> {
        let mut guard = self.load(dir)?;
        if let Some(session) = guard.session.as_ref() {
            if session.expires <= now() + 60 {
                let reply = send(
                    "POST",
                    "auth/v1/token?grant_type=refresh_token",
                    &json!({"refresh_token":session.refresh}),
                    None,
                    128 * 1024,
                );
                match reply {
                    Ok(reply) => {
                        let updated = read_session(&reply, Some(&session.display))?;
                        save_session(dir, &updated)?;
                        guard.session = Some(updated);
                    }
                    Err(Failure::Status(400 | 401 | 403)) => {
                        clear_session(dir, &mut guard)?;
                    }
                    Err(e) => return Err(e.into()),
                }
            }
        }
        let session = guard
            .session
            .as_ref()
            .map(|s| (s.access.clone(), s.display.clone()));
        if required && session.is_none() {
            return Err("Sign in to your Decky account first.".into());
        }
        Ok(session)
    }
}

fn clear_session(dir: &Path, login: &mut Login) -> Result<()> {
    match fs::remove_file(session_path(dir)) {
        Ok(()) => (),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => (),
        Err(err) => return Err(error(err)),
    }
    login.session = None;
    Ok(())
}

fn save_session(dir: &Path, session: &Session) -> Result<()> {
    let base = config().ok_or("Decky Accounts is unavailable.")?.0;
    let data = serde_json::to_vec(&(base.as_str(), session)).map_err(error)?;
    let mut file = tempfile::NamedTempFile::new_in(dir).map_err(error)?;
    file.write_all(&protect(&data, true)?).map_err(error)?;
    file.as_file().sync_all().map_err(error)?;
    file.persist(session_path(dir))
        .map_err(|e| error(e.error))?;
    Ok(())
}

fn read_session(reply: &Value, display: Option<&str>) -> Result<Session> {
    let token = |key: &str| {
        reply[key]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 8192 && !s.chars().any(char::is_control))
            .map(str::to_owned)
            .ok_or_else(|| "The sign-in response was incomplete.".to_owned())
    };
    Ok(Session {
        access: token("access_token")?,
        refresh: token("refresh_token")?,
        expires: now()
            + reply["expires_in"]
                .as_i64()
                .unwrap_or(3600)
                .clamp(120, 86400),
        display: display
            .or(reply["user"]["user_metadata"]["display_name"].as_str())
            .filter(|s| s.len() <= 80)
            .unwrap_or("Decky account")
            .to_owned(),
    })
}

fn configured_providers() -> Vec<&'static str> {
    option_env!("DECKY_AUTH_PROVIDERS")
        .unwrap_or("")
        .split(',')
        .map(str::trim)
        .filter(|provider| matches!(*provider, "google" | "discord"))
        .collect()
}

fn oauth(provider: &str, link: Option<&str>) -> Result<Value> {
    if !configured_providers().contains(&provider) {
        return Err("This sign-in provider is unavailable.".into());
    }
    let (base, _) = config().ok_or("Decky Accounts is unavailable.")?;
    let listener = TcpListener::bind(("127.0.0.1", 48172)).map_err(|_| {
        "Decky cannot open its sign-in callback. Close any other Decky sign-in and retry."
    })?;
    listener.set_nonblocking(true).map_err(error)?;
    let mut secret = [0u8; 32];
    getrandom::fill(&mut secret).map_err(|_| "Windows could not start a secure sign-in.")?;
    let verifier = URL_SAFE_NO_PAD.encode(secret);
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let mut url = base
        .join(if link.is_some() {
            "auth/v1/user/identities/authorize"
        } else {
            "auth/v1/authorize"
        })
        .map_err(error)?;
    url.query_pairs_mut()
        .append_pair("provider", provider)
        .append_pair("redirect_to", "http://127.0.0.1:48172/decky-auth")
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "s256");
    if let Some(token) = link {
        url.query_pairs_mut()
            .append_pair("skip_http_redirect", "true");
        let path = format!("{}?{}", url.path(), url.query().unwrap_or_default());
        let reply = send("GET", &path, &Value::Null, Some(token), 128 * 1024)?;
        url = Url::parse(
            reply["url"]
                .as_str()
                .ok_or("The provider sign-in URL is missing.")?,
        )
        .map_err(error)?;
        let expected = if provider == "google" {
            "accounts.google.com"
        } else {
            "discord.com"
        };
        if url.scheme() != "https"
            || url.host_str() != Some(expected)
            || !url.username().is_empty()
            || url.password().is_some()
            || url.port().is_some()
        {
            return Err("The service returned an unexpected provider URL.".into());
        }
    }
    open::that_detached(url.as_str()).map_err(error)?;
    let deadline = Instant::now() + Duration::from_secs(120);
    while Instant::now() < deadline {
        match listener.accept() {
            Ok((mut stream, _)) => {
                let _ = stream.set_read_timeout(Some(Duration::from_millis(400)));
                let _ = stream.set_write_timeout(Some(Duration::from_millis(400)));
                let mut line = Vec::new();
                use std::io::Read;
                if BufReader::new((&mut stream).take(4096))
                    .read_until(b'\n', &mut line)
                    .is_err()
                {
                    continue;
                }
                let Some(uri) = std::str::from_utf8(&line)
                    .ok()
                    .and_then(|line| line.strip_prefix("GET "))
                    .and_then(|line| line.split_once(' '))
                    .map(|(uri, _)| uri)
                else {
                    continue;
                };
                let Ok(callback) = Url::parse(&format!("http://127.0.0.1:48172{uri}")) else {
                    continue;
                };
                if callback.path() != "/decky-auth" {
                    continue;
                }
                let code = callback
                    .query_pairs()
                    .find(|(k, v)| k == "code" && !v.is_empty() && v.len() <= 256)
                    .map(|(_, v)| v.into_owned());
                let result = code
                    .ok_or_else(|| "Browser sign-in was cancelled or declined.".to_owned())
                    .and_then(|code| {
                        request(
                            "auth/v1/token?grant_type=pkce",
                            &json!({"auth_code":code,"code_verifier":verifier}),
                            None,
                            128 * 1024,
                        )
                    });
                let text = if result.is_ok() {
                    "Sign-in complete. Return to Decky."
                } else {
                    "Sign-in could not be completed. Return to Decky."
                };
                let _=write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}",text.len());
                return result;
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(180))
            }
            Err(e) => return Err(error(e)),
        }
    }
    Err("Browser sign-in timed out.".into())
}

pub fn status(app: &AppHandle) -> Result<Value> {
    app.state::<Online>().status(&app.state::<State>().dir)
}

fn email(input: &Value) -> Result<&str> {
    input["email"]
        .as_str()
        .map(str::trim)
        .filter(|s| s.len() <= 254 && s.contains('@') && !s.chars().any(char::is_control))
        .ok_or_else(|| "Enter a valid email address.".into())
}
fn password(input: &Value, minimum: usize) -> Result<&str> {
    input["password"]
        .as_str()
        .filter(|s| (minimum..=72).contains(&s.len()))
        .ok_or_else(|| format!("Enter a password between {minimum} and 72 bytes."))
}
fn verification_code(input: &Value) -> Result<&str> {
    input["code"]
        .as_str()
        .map(str::trim)
        .filter(|s| (6..=10).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit()))
        .ok_or_else(|| "Enter the code sent to your email.".into())
}

pub fn execute(app: &AppHandle, action: &str, input: Value) -> Result<Value> {
    let state = app.state::<State>();
    let dir = &state.dir;
    let online = app.state::<Online>();
    match action {
        "status" => return online.status(dir),
        "register" => {
            let reply = request(
                "auth/v1/signup",
                &json!({"email":email(&input)?,"password":password(&input,8)?}),
                None,
                128 * 1024,
            )?;
            if reply["access_token"].is_string() {
                return Err(
                    "This project must require email confirmation before account registration."
                        .into(),
                );
            }
            return Ok(Value::Null);
        }
        "recover" => {
            return request(
                "auth/v1/recover",
                &json!({"email":email(&input)?}),
                None,
                65536,
            )
        }
        "otp" => {
            return request(
                "auth/v1/otp",
                &json!({"email":email(&input)?,"create_user":true}),
                None,
                65536,
            )
        }
        "resend" => {
            return request(
                "auth/v1/resend",
                &json!({"email":email(&input)?,"type":"signup"}),
                None,
                65536,
            )
        }
        "login" | "verify" | "otpLogin" | "reset" | "oauth" => {
            let reply = match action {
                "oauth" => oauth(input["provider"].as_str().unwrap_or_default(), None)?,
                "login" => request(
                    "auth/v1/token?grant_type=password",
                    &json!({"email":email(&input)?,"password":password(&input,1)?}),
                    None,
                    128 * 1024,
                )?,
                _ => request(
                    "auth/v1/verify",
                    &json!({"email":email(&input)?,"token":verification_code(&input)?,
                    "type":match action {"verify"=>"signup","reset"=>"recovery",_=>"email"}}),
                    None,
                    128 * 1024,
                )?,
            };
            let session = read_session(
                &reply,
                input["displayName"]
                    .as_str()
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && !s.chars().any(char::is_control)),
            )?;
            if action == "reset" {
                send(
                    "PUT",
                    "auth/v1/user",
                    &json!({"password":password(&input,8)?}),
                    Some(&session.access),
                    128 * 1024,
                )?;
            }
            {
                let mut guard = online.load(dir)?;
                save_session(dir, &session)?;
                guard.session = Some(session);
            }
            let _ = app.emit("decky-account-changed", ());
            return online.status(dir);
        }
        "logout" => {
            let token = {
                let mut guard = online.load(dir)?;
                let token = guard.session.as_ref().map(|s| s.access.clone());
                clear_session(dir, &mut guard)?;
                token
            };
            if let Some(token) = token {
                let _ = rpc("presence", json!({"status":"offline"}), &token);
                let _ = request(
                    "auth/v1/logout?scope=local",
                    &Value::Null,
                    Some(&token),
                    65536,
                );
            }
            let _ = app.emit("decky-account-changed", ());
            return online.status(dir);
        }
        _ => (),
    }
    let (token, _) = online
        .credentials(dir, true)?
        .ok_or("Sign in to your Decky account first.")?;
    match action {
        "identities" => {
            let result = send(
                "GET",
                "auth/v1/user",
                &Value::Null,
                Some(&token),
                128 * 1024,
            )?;
            return Ok(json!(result["identities"].as_array().into_iter().flatten().filter_map(|identity| {
                Some(json!({"provider":identity["provider"].as_str()?, "id":identity["identity_id"].as_str()?}))
            }).collect::<Vec<_>>()));
        }
        "linkIdentity" => {
            let prior = send(
                "GET",
                "auth/v1/user",
                &Value::Null,
                Some(&token),
                128 * 1024,
            )?;
            let reply = oauth(input["provider"].as_str().unwrap_or_default(), Some(&token))?;
            if prior["id"].as_str().is_none() || prior["id"] != reply["user"]["id"] {
                return Err("The provider did not return the active Decky account.".into());
            }
            let mut active = online.load(dir)?;
            let session = active
                .session
                .as_ref()
                .filter(|session| session.access == token)
                .ok_or("The active account changed during browser sign-in.")?;
            let updated = read_session(&reply, Some(&session.display))?;
            save_session(dir, &updated)?;
            active.session = Some(updated);
            return Ok(Value::Null);
        }
        "unlinkIdentity" => {
            let id = input["id"]
                .as_str()
                .filter(|id| {
                    id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
                })
                .ok_or("Choose a linked provider.")?;
            return send(
                "DELETE",
                &format!("auth/v1/user/identities/{id}"),
                &Value::Null,
                Some(&token),
                65536,
            )
            .map_err(Into::into);
        }
        "password" => {
            send(
                "PUT",
                "auth/v1/user",
                &json!({"password":password(&input,8)?}),
                Some(&token),
                128 * 1024,
            )?;
            return Ok(Value::Null);
        }
        "export" => {
            let Some(path) = app
                .dialog()
                .file()
                .set_file_name("Decky-account.json")
                .add_filter("JSON", &["json"])
                .blocking_save_file()
            else {
                return Ok(json!({"saved":false}));
            };
            let data = rpc("export", json!({}), &token)?;
            fs::write(
                path.into_path().map_err(error)?,
                serde_json::to_vec_pretty(&data).map_err(error)?,
            )
            .map_err(error)?;
            return Ok(json!({"saved":true}));
        }
        "delete" => {
            let result = rpc("delete", input, &token)?;
            let mut login = online.load(dir)?;
            clear_session(dir, &mut login)?;
            let _ = app.emit("decky-account-changed", ());
            return Ok(result);
        }
        _ => (),
    }
    if ![
        "availability",
        "save",
        "snapshot",
        "view",
        "presence",
        "notice",
        "share",
        "request",
        "accept",
        "decline",
        "cancel",
        "remove",
        "block",
        "unblock",
        "report",
        "workshopFavorite",
        "workshopFavorites",
    ]
    .contains(&action)
    {
        return Err("Unknown connected action.".into());
    }
    rpc(action, input, &token)
}

fn rpc(action: &str, input: Value, token: &str) -> Result<Value> {
    request(
        "rest/v1/rpc/decky_connected",
        &json!({"action":action,"input":input}),
        Some(token),
        3 * 1024 * 1024,
    )
}

#[tauri::command]
pub async fn connected(app: AppHandle, action: String, input: Value) -> Result<Value> {
    tauri::async_runtime::spawn_blocking(move || execute(&app, &action, input))
        .await
        .map_err(error)?
}

#[tauri::command]
pub async fn export_profile_card(app: AppHandle, image: String) -> Result<bool> {
    tauri::async_runtime::spawn_blocking(move || {
        let encoded = image
            .strip_prefix("data:image/png;base64,")
            .filter(|data| data.len() <= 2_000_000)
            .ok_or("The profile card is too large or invalid.")?;
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(encoded)
            .map_err(error)?;
        let mut reader =
            image::ImageReader::with_format(std::io::Cursor::new(bytes), image::ImageFormat::Png);
        let mut limits = image::Limits::default();
        limits.max_image_width = Some(960);
        limits.max_image_height = Some(720);
        limits.max_alloc = Some(8_000_000);
        reader.limits(limits);
        let card = reader.decode().map_err(error)?;
        let Some(path) = app
            .dialog()
            .file()
            .set_file_name("Decky-profile.png")
            .add_filter("PNG picture", &["png"])
            .blocking_save_file()
        else {
            return Ok(false);
        };
        card.save_with_format(path.into_path().map_err(error)?, image::ImageFormat::Png)
            .map_err(error)?;
        Ok(true)
    })
    .await
    .map_err(error)?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn windows_protects_native_sessions() {
        let original = b"a session fixture";
        let encrypted = protect(original, true).unwrap();
        assert!(!encrypted
            .windows(original.len())
            .any(|bytes| bytes == original));
        assert_eq!(protect(&encrypted, false).unwrap(), original);
        assert!(protect(original, false).is_err());
    }
}
