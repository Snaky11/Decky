use crate::{
    library::State,
    store::{self, error, Result},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, OptionalExtension};
use semver::Version;
use serde::{Deserialize, Serialize};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, Url};
use tauri_plugin_updater::{Update, Updater, UpdaterExt};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct Preferences {
    pub channel: String,
    pub auto_check: bool,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            channel: "stable".into(),
            auto_check: true,
        }
    }
}

#[derive(Default)]
pub struct Downloads {
    busy: AtomicBool,
    verified: Mutex<Option<(String, Update, Vec<u8>)>>,
}

fn secure(url: &Url) -> bool {
    url.scheme() == "https"
        && url.host_str().is_some()
        && url.username().is_empty()
        && url.password().is_none()
}
fn configuration(channel: &str) -> Option<(Url, &'static str)> {
    let (override_url, official_url) = match channel {
        "stable" => (
            option_env!("DECKY_UPDATE_ENDPOINT"),
            "https://github.com/Snaky11/Decky/releases/latest/download/latest.json",
        ),
        "beta" => (
            option_env!("DECKY_UPDATE_BETA_ENDPOINT"),
            "https://github.com/Snaky11/Decky/releases/download/updates-beta/latest-beta.json",
        ),
        _ => return None,
    };
    let raw = override_url
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or(official_url);
    let url = Url::parse(raw.trim()).ok()?;
    let key = option_env!("DECKY_UPDATE_PUBLIC_KEY")
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| include_str!("../decky-updater.pub").trim());
    (secure(&url) && !key.is_empty()).then_some((url, key))
}

#[tauri::command]
pub fn updates_configured() -> bool {
    configuration("stable").is_some() || configuration("beta").is_some()
}

fn allowed(current: &Version, release: &Version, channel: &str) -> bool {
    release.cmp_precedence(current).is_gt() && (channel == "beta" || release.pre.is_empty())
}
fn updater(app: &AppHandle, channel: &str, timeout: u64) -> Result<Updater> {
    let (endpoint, key) = configuration(channel)
        .ok_or("Signed updates are unavailable on this channel in this build.")?;
    let channel = channel.to_owned();
    ensure_tls_provider();
    app.updater_builder()
        .endpoints(vec![endpoint])
        .map_err(error)?
        .pubkey(key)
        .timeout(Duration::from_secs(timeout))
        .version_comparator(move |installed, release| {
            allowed(&installed, &release.version, &channel)
        })
        .configure_client(|client| client.https_only(true))
        .build()
        .map_err(error)
}
fn ensure_tls_provider() {
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
}
fn current_channel(app: &AppHandle) -> Result<String> {
    let state = app.state::<State>();
    let db = state.db()?;
    Ok(store::settings(&db)?.updates.channel)
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Release {
    version: String,
    notes: Option<String>,
    size: Option<u64>,
}
#[tauri::command]
pub fn update_status(app: AppHandle) -> Result<serde_json::Value> {
    let channel = current_channel(&app)?;
    let db = app.state::<State>();
    let db = db.db()?;
    let last: Option<String> = db
        .query_row(
            "SELECT value FROM config WHERE key=?",
            [format!("update-last-{channel}")],
            |row| row.get(0),
        )
        .optional()
        .map_err(error)?;
    let staged = app.state::<Downloads>();
    let ready = staged
        .verified
        .lock()
        .map_err(error)?
        .as_ref()
        .filter(|(feed, _, _)| feed == &channel)
        .map(|(_, update, _)| update.version.clone());
    Ok(
        serde_json::json!({"configured":configuration(&channel).is_some(),"stable":configuration("stable").is_some(),"beta":configuration("beta").is_some(),
        "lastChecked":last.and_then(|s|s.parse::<i64>().ok()),"ready":ready,"busy":staged.busy.load(Ordering::Acquire)}),
    )
}

async fn available(app: &AppHandle, channel: &str, timeout: u64) -> Result<Option<Update>> {
    let client = updater(app, channel, timeout)?;
    let Some(update) = client.check().await.map_err(error)? else {
        return Ok(None);
    };
    if !secure(&update.download_url) || !signed_envelope(&update.signature, &update.version) {
        return Err(
            "This release does not include a version-bound signature and HTTPS installer.".into(),
        );
    }
    client.restore_update(update.raw_json).map_err(error)
}
fn signed_envelope(signature: &str, version: &str) -> bool {
    if signature.len() > 8192 {
        return false;
    }
    let Ok(raw) = STANDARD.decode(signature.trim()) else {
        return false;
    };
    let Ok(text) = std::str::from_utf8(&raw) else {
        return false;
    };
    let lines: Vec<_> = text.lines().collect();
    lines.len() == 4
        && lines[0].starts_with("untrusted comment:")
        && lines[2]
            .strip_prefix("trusted comment:")
            .is_some_and(|comment| {
                comment.split_whitespace().any(|field| {
                    field
                        .strip_prefix("version:")
                        .is_some_and(|value| value.trim_start_matches('v') == version)
                })
            })
        && STANDARD
            .decode(lines[1].trim())
            .is_ok_and(|bytes| bytes.len() == 74)
        && STANDARD
            .decode(lines[3].trim())
            .is_ok_and(|bytes| bytes.len() == 64)
}

#[tauri::command]
pub async fn check_updates(app: AppHandle) -> Result<Option<Release>> {
    let channel = current_channel(&app)?;
    let update = available(&app, &channel, 15).await?;
    let state = app.state::<State>();
    let db = state.db()?;
    db.execute(
        "INSERT OR REPLACE INTO config VALUES (?,?)",
        params![format!("update-last-{channel}"), store::now().to_string()],
    )
    .map_err(error)?;
    Ok(update.map(|u| Release {
        version: u.version,
        notes: u.body.map(|notes| notes.chars().take(12_000).collect()),
        size: u.raw_json.get("size").and_then(|n| n.as_u64()),
    }))
}
#[tauri::command]
pub async fn download_update(app: AppHandle, version: String) -> Result<()> {
    let downloads = app.state::<Downloads>();
    if downloads.busy.swap(true, Ordering::AcqRel) {
        return Err("An update is already downloading.".into());
    }
    struct Done<'a>(&'a AtomicBool);
    impl Drop for Done<'_> {
        fn drop(&mut self) {
            self.0.store(false, Ordering::Release);
        }
    }
    let _done = Done(&downloads.busy);
    let channel = current_channel(&app)?;
    let update = available(&app, &channel, 120)
        .await?
        .ok_or("This signed release is no longer available.")?;
    if update.version != version {
        return Err("The release changed. Check for updates again.".into());
    }
    downloads.verified.lock().map_err(error)?.take();
    let mut count = 0u64;
    let mut last = Instant::now()
        .checked_sub(Duration::from_secs(1))
        .unwrap_or_else(Instant::now);
    let bytes = update
        .download(
            |chunk, size| {
                count += chunk as u64;
                if last.elapsed() >= Duration::from_millis(120) {
                    last = Instant::now();
                    let _ = app.emit(
                        "update-progress",
                        serde_json::json!({"version":version,"bytes":count,"total":size}),
                    );
                }
            },
            || {},
        )
        .await
        .map_err(error)?;
    if current_channel(&app)? != channel {
        return Err("The release channel changed. Check for updates again.".into());
    }
    let _ = app.emit(
        "update-progress",
        serde_json::json!({"version":version,"bytes":bytes.len(),"total":bytes.len()}),
    );
    *downloads.verified.lock().map_err(error)? = Some((channel, update, bytes));
    Ok(())
}
#[tauri::command]
pub async fn install_update(app: AppHandle, version: String, confirmed: bool) -> Result<()> {
    if !confirmed {
        return Err("Confirm installation and restart first.".into());
    }
    let channel = current_channel(&app)?;
    let saved = app
        .state::<Downloads>()
        .verified
        .lock()
        .map_err(error)?
        .take()
        .ok_or("Download and verify the update first.")?;
    if saved.0 != channel || saved.1.version != version {
        return Err("This download belongs to another version or channel.".into());
    }
    let current = Version::parse(&saved.1.current_version).map_err(error)?;
    let target = Version::parse(&saved.1.version).map_err(error)?;
    if !allowed(&current, &target, &channel) {
        return Err("Decky blocks downgrades and mismatched releases.".into());
    }
    let state = app.state::<State>();
    if state
        .db()?
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sessions WHERE active=1)",
            [],
            |r| r.get::<_, bool>(0),
        )
        .map_err(error)?
    {
        *app.state::<Downloads>().verified.lock().map_err(error)? = Some(saved);
        return Err("Close your running game before installing the update.".into());
    }
    // Tauri verifies the bytes again before launching the installer.
    saved.1.install(&saved.2).map_err(error)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "requires a staged official release folder"]
    fn verifies_staged_official_release() {
        let folder = std::path::PathBuf::from(
            std::env::var_os("DECKY_VERIFY_RELEASE_DIR").expect("set the staged release directory"),
        );
        let version = env!("CARGO_PKG_VERSION");
        let manifest_name = if version.contains('-') {
            "latest-beta.json"
        } else {
            "latest.json"
        };
        let manifest: serde_json::Value =
            serde_json::from_slice(&std::fs::read(folder.join(manifest_name)).unwrap()).unwrap();
        let platform = &manifest["platforms"]["windows-x86_64"];
        let installer = format!("Decky_{version}_x64-setup.exe");
        assert_eq!(manifest["version"].as_str(), Some(version));
        assert_eq!(
            platform["url"].as_str(),
            Some(
                format!(
                    "https://github.com/Snaky11/Decky/releases/download/v{version}/{installer}"
                )
                .as_str()
            )
        );
        let signature = platform["signature"].as_str().unwrap();
        assert!(signed_envelope(signature, version));
        assert_eq!(
            std::fs::read_to_string(folder.join(format!("{installer}.sig")))
                .unwrap()
                .trim(),
            signature
        );
        let mut bytes = std::fs::read(folder.join(installer)).unwrap();
        assert_eq!(manifest["size"].as_u64(), Some(bytes.len() as u64));
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.config_mut().plugins.0.insert(
            "updater".into(),
            serde_json::json!({"pubkey":"","requireSignedVersion":true}),
        );
        let app = tauri::test::mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(context)
            .unwrap();
        let client = app
            .updater_builder()
            .pubkey(include_str!("../decky-updater.pub").trim())
            .target("windows-x86_64")
            .endpoints(vec![configuration("stable").unwrap().0])
            .unwrap()
            .build()
            .unwrap();
        let update = client.restore_update(manifest).unwrap().unwrap();
        assert!(
            update.verify(&bytes).is_ok(),
            "the release signature must verify with Decky's committed public key"
        );
        bytes[0] ^= 1;
        assert!(
            update.verify(&bytes).is_err(),
            "a changed installer must fail verification"
        );
        app.cleanup_before_exit();
    }
    #[test]
    fn release_channels_block_downgrades_and_compare_numerically() {
        let current = Version::parse("0.5.9").unwrap();
        let newer = Version::parse("0.5.10").unwrap();
        let beta = Version::parse("0.6.0-beta.2").unwrap();
        assert!(allowed(&current, &newer, "stable"));
        assert!(!allowed(&current, &beta, "stable"));
        assert!(allowed(&current, &beta, "beta"));
        assert!(!allowed(&newer, &current, "beta"));
        assert!(!allowed(&current, &current, "stable"));
    }
    #[test]
    fn tauri_checks_bytes_and_signed_version_before_install() {
        // Public test vector from the Tauri updater's offline tests. It signs the bytes
        // "test" for 2.0.0 with a disposable key. No private key is included.
        let key="untrusted comment: minisign public key: A49EF4746FA6E6D7\nRWTX5qZvdPSepDGWg2bz8n6ArQnBMwgQK1geVosorcbLzcunD+KJ+cYe";
        let sig="untrusted comment: signature from tauri secret key\nRUTX5qZvdPSepPF2zsjvP/L/TQtBLRnWRvaq+4omK1UEugtQp/USrGiI1v762sDy3id3aor7bRC9ETyeot6lMHHrWoZ5hjUM1Qc=\ntrusted comment: timestamp:1791649051\tfile:payload\tversion:2.0.0\nDDq2CLOEl5cQmC2eJRHlnZPVViOZsu1CjpPKQoei4A/XBfkDqGO0B+QMrcrHgEQ5qV3mne75tdFWhJpqUXh9AA==";
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.config_mut().plugins.0.insert(
            "updater".into(),
            serde_json::json!({"pubkey":"","requireSignedVersion":true}),
        );
        let app = tauri::test::mock_builder()
            .plugin(tauri_plugin_updater::Builder::new().build())
            .build(context)
            .unwrap();
        let updater = app
            .updater_builder()
            .pubkey(STANDARD.encode(key))
            .target("test-target")
            .timeout(Duration::from_secs(2))
            .endpoints(vec!["https://127.0.0.1:1/".parse().unwrap()])
            .unwrap()
            .build()
            .unwrap();
        let mut metadata = serde_json::json!({"version":"2.0.0","platforms":{"test-target":{"url":"https://127.0.0.1:1/","signature":STANDARD.encode(sig)}}});
        let update = updater.restore_update(metadata.clone()).unwrap().unwrap();
        assert!(signed_envelope(&STANDARD.encode(sig), "2.0.0"));
        assert!(!signed_envelope(&STANDARD.encode(sig), "2.1.0"));
        assert!(update.verify(b"test").is_ok());
        assert!(update.verify(b"altered").is_err());
        ensure_tls_provider();
        assert!(tauri::async_runtime::block_on(update.download(|_, _| {}, || {})).is_err());
        metadata["version"] = serde_json::json!("3.0.0");
        assert!(updater
            .restore_update(metadata)
            .unwrap()
            .unwrap()
            .verify(b"test")
            .is_err());
        app.cleanup_before_exit();
    }
}
