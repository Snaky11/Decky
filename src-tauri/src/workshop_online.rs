use crate::{
    account::{self, config, request, Online},
    library::State,
    store::{error, Result},
    workshop::{self, Pack},
};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

#[tauri::command]
pub fn workshop_online_status(app: AppHandle) -> Result<Value> {
    account::status(&app)
}
#[tauri::command]
pub async fn workshop_online(app: AppHandle, action: String, payload: Value) -> Result<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let online = app.state::<Online>();
        if ["logout", "otp", "login"].contains(&action.as_str()) {
            let account_action = if action == "login" {
                "otpLogin"
            } else {
                &action
            };
            return account::execute(&app, account_action, payload);
        }
        if ![
            "list", "download", "publish", "private", "rate", "report", "remove", "updates",
        ]
        .contains(&action.as_str())
        {
            return Err("Unknown online Workshop action.".into());
        }
        let required =
            ["publish", "private", "rate", "report", "remove"].contains(&action.as_str());
        let state = app.state::<State>();
        let session = online.credentials(&state.dir, required).or_else(|err| {
            if required {
                Err(err)
            } else {
                Ok(None)
            }
        })?;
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
