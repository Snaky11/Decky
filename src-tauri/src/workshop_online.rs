use crate::{
    data::{artwork_client, response_bytes},
    library::State,
    store::{error, Result},
    workshop::{self, Pack},
};
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, Url};

#[derive(Default)]
pub struct Online(Mutex<Option<Session>>);
struct Session {
    token: String,
    display: String,
}
fn config() -> Option<(Url, &'static str)> {
    let url = Url::parse(option_env!("DECKY_WORKSHOP_URL")?.trim()).ok()?;
    let key = option_env!("DECKY_WORKSHOP_PUBLISHABLE_KEY")?.trim();
    (url.scheme() == "https"
        && url.host_str().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
        && url.path() == "/"
        && !key.is_empty())
    .then_some((url, key))
}
#[tauri::command]
pub fn workshop_online_status(online: tauri::State<'_, Online>) -> Result<Value> {
    let session = online.0.lock().map_err(error)?;
    Ok(json!({"configured":config().is_some(),"displayName":session.as_ref().map(|s|&s.display)}))
}
fn request(path: &str, body: &Value, token: Option<&str>, limit: usize) -> Result<Value> {
    let (base, key) = config().ok_or("The online Workshop is unavailable in this build.")?;
    let url = base.join(path).map_err(error)?;
    let http = artwork_client();
    let raw = serde_json::to_vec(body).map_err(error)?;
    if raw.len() > 8 * 1024 * 1024 + 8192 {
        return Err("The request exceeds the Workshop size limit.".into());
    }
    let mut req = http
        .post(url.as_str())
        .header("apikey", key)
        .header("Content-Type", "application/json")
        .header("User-Agent", "Decky/0.5.0");
    if let Some(token) = token {
        req = req.header("Authorization", format!("Bearer {token}"));
    }
    let mut response = match req.send(raw.as_slice()) {
        Ok(response) => response,
        Err(ureq::Error::StatusCode(401)) => return Err("Sign in again before continuing.".into()),
        Err(ureq::Error::StatusCode(403)) => {
            return Err("Your account cannot perform this action.".into())
        }
        Err(ureq::Error::StatusCode(409)) => {
            return Err("The version already exists or the creation changed.".into())
        }
        Err(ureq::Error::StatusCode(429)) => {
            return Err("Too many Workshop requests. Try again in a minute.".into())
        }
        Err(ureq::Error::StatusCode(400)) => {
            return Err("The Workshop rejected this request or sign-in code.".into())
        }
        Err(_) => return Err("The online Workshop could not be reached.".into()),
    };
    let bytes = response_bytes(&mut response, limit)
        .ok_or("The Workshop response exceeded the size limit.")?;
    serde_json::from_slice(&bytes).map_err(|_| "The Workshop returned an invalid response.".into())
}
#[tauri::command]
pub async fn workshop_online(app: AppHandle, action: String, payload: Value) -> Result<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let online = app.state::<Online>();
        if action == "logout" {
            online.0.lock().map_err(error)?.take();
            return Ok(json!({"configured":config().is_some(),"displayName":null}));
        }
        if action == "otp" || action == "login" {
            let email = payload["email"]
                .as_str()
                .filter(|s| s.len() <= 254 && s.contains('@') && !s.chars().any(char::is_control))
                .ok_or("Enter a valid email address.")?;
            if action == "otp" {
                return request(
                    "auth/v1/otp",
                    &json!({"email":email,"create_user":true}),
                    None,
                    65536,
                );
            }
            let code = payload["code"]
                .as_str()
                .filter(|s| (6..=10).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit()))
                .ok_or("Enter the code sent to your email.")?;
            let display = payload["displayName"]
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty() && s.len() <= 60 && !s.chars().any(char::is_control))
                .ok_or("Enter a display name.")?;
            let reply = request(
                "auth/v1/verify",
                &json!({"email":email,"token":code,"type":"email"}),
                None,
                128 * 1024,
            )?;
            let token = reply["access_token"]
                .as_str()
                .filter(|s| s.len() <= 8192)
                .ok_or("The sign-in response was incomplete.")?;
            *online.0.lock().map_err(error)? = Some(Session {
                token: token.into(),
                display: display.into(),
            });
            return Ok(json!({"configured":true,"displayName":display}));
        }
        if ![
            "list", "download", "publish", "private", "rate", "report", "remove", "updates",
        ]
        .contains(&action.as_str())
        {
            return Err("Unknown online Workshop action.".into());
        }
        let session = online
            .0
            .lock()
            .map_err(error)?
            .as_ref()
            .map(|s| (s.token.clone(), s.display.clone()));
        if ["publish", "private", "rate", "report", "remove"].contains(&action.as_str())
            && session.is_none()
        {
            return Err("Sign in to use this Workshop action.".into());
        }
        let (token, display) = session
            .as_ref()
            .map(|(token, name)| (Some(token.as_str()), Some(name.as_str())))
            .unwrap_or_default();
        let mut body = json!({"action":action,"input":payload});
        if action == "publish" {
            let id = payload["id"].as_str().ok_or("Choose a saved creation.")?;
            let state = app.state::<State>();
            let mut pack = workshop::lookup(&*state.db()?, id)?;
            if !pack.rights || payload["rights"].as_bool() != Some(true) {
                return Err("Confirm that you can distribute the included assets.".into());
            }
            pack.creator = display.unwrap_or_default().to_owned();
            pack.validate(false)?;
            body["input"] = json!({"pack":pack,"listingId":payload["listingId"]});
        }
        let mut reply = request(
            "functions/v1/workshop",
            &body,
            token,
            if action == "download" {
                8 * 1024 * 1024
            } else {
                512 * 1024
            },
        )?;
        if action == "download" {
            let mut pack: Pack = serde_json::from_value(reply["pack"].take())
                .map_err(|_| "The downloaded package format is unsupported.")?;
            pack.validate(false)?;
            return serde_json::to_value(pack).map_err(error);
        }
        if let Some((url, _)) = config() {
            reply["shareBase"] = json!(url.join("functions/v1/workshop").map_err(error)?.as_str());
        }
        Ok(reply)
    })
    .await
    .map_err(error)?
}
