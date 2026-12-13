#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod account;
mod connected_realtime;
mod console_system;
mod controller;
mod data;
mod detection;
mod experience;
mod handoff;
mod hardware;
mod library;
mod nvml;
mod presence;
mod retro;
mod retro_metadata;
mod retro_saves;
mod store;
mod updates;
mod workshop;
mod workshop_online;

use library::State;
use rusqlite::{params, OptionalExtension};
use std::{
    fs,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::Duration,
};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewWindow, WindowEvent};

fn reveal(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn window_state(window: &WebviewWindow) {
    let state = window.state::<State>();
    let saved = (|| -> store::Result<Option<(i32, i32, u32, u32, bool)>> {
        let db = state.db()?;
        if !store::settings(&db)?.remember {
            return Ok(None);
        }
        let value = db
            .query_row("SELECT value FROM config WHERE key='window'", [], |r| {
                r.get::<_, String>(0)
            })
            .optional()
            .map_err(store::error)?;
        value
            .map(|s| serde_json::from_str(&s).map_err(store::error))
            .transpose()
    })();
    if let Ok(Some((x, y, w, h, maximized))) = saved {
        let visible = window
            .available_monitors()
            .unwrap_or_default()
            .iter()
            .any(|monitor| {
                let pos = monitor.position();
                let size = monitor.size();
                let (x, y, px, py) = (
                    i64::from(x),
                    i64::from(y),
                    i64::from(pos.x),
                    i64::from(pos.y),
                );
                x + i64::from(w) > px + 100
                    && y + 100 > py
                    && x + 100 < px + i64::from(size.width)
                    && y + 40 < py + i64::from(size.height)
            });
        if visible && (600..=7680).contains(&w) && (400..=4320).contains(&h) {
            let _ = window.set_size(PhysicalSize::new(w, h));
            let _ = window.set_position(PhysicalPosition::new(x, y));
        }
        if maximized {
            let _ = window.maximize();
        }
    }
}

fn save_window(window: &WebviewWindow) {
    if window.is_minimized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false) {
        return;
    }
    let state = window.state::<State>();
    let Ok(db) = state.db() else { return };
    if !store::settings(&db).is_ok_and(|s| s.remember) {
        return;
    }
    let (Ok(p), Ok(s), Ok(maximized)) = (
        window.outer_position(),
        window.inner_size(),
        window.is_maximized(),
    ) else {
        return;
    };
    let mut bounds = (p.x, p.y, s.width, s.height, maximized);
    if maximized {
        let previous = db
            .query_row("SELECT value FROM config WHERE key='window'", [], |r| {
                r.get::<_, String>(0)
            })
            .optional();
        if let Ok(Some(raw)) = previous {
            if let Ok((x, y, w, h, _)) = serde_json::from_str::<(i32, i32, u32, u32, bool)>(&raw) {
                bounds = (x, y, w, h, true);
            }
        }
    }
    if let Ok(raw) = serde_json::to_string(&bounds) {
        let _ = db.execute(
            "INSERT OR REPLACE INTO config VALUES ('window',?)",
            params![raw],
        );
    }
}

#[tauri::command]
fn minimize(app: tauri::AppHandle, state: tauri::State<'_, State>) -> store::Result<()> {
    let settings = store::settings(&*state.db()?)?;
    let window = app
        .get_webview_window("main")
        .ok_or("Window is unavailable.")?;
    if settings.minimize_tray {
        window.hide()
    } else {
        window.minimize()
    }
    .map_err(store::error)
}

fn main() {
    // Take the optional API key into native state before creating any child process.
    let artwork_key = std::env::var("DECKY_STEAMGRIDDB_KEY").ok();
    std::env::remove_var("DECKY_STEAMGRIDDB_KEY");
    let geometry_pending = std::sync::Arc::new(AtomicBool::new(false));
    let builder = tauri::Builder::default();
    let builder = if updates::updates_configured() {
        builder.plugin(tauri_plugin_updater::Builder::new().build())
    } else {
        builder
    };
    builder
        .plugin(tauri_plugin_single_instance::init(|app, _, _| reveal(app)))
        .plugin(tauri_plugin_dialog::init())
        .manage(hardware::HardwareState::default())
        .manage(handoff::Handoff::default())
        .manage(updates::Downloads::default())
        .manage(account::Online::default())
        .manage(presence::Runtime::default())
        .setup(move |app| {
            let dir = match std::env::var_os("DECKY_PROFILE_DIR").map(std::path::PathBuf::from) {
                Some(path) if path.is_absolute() => path,
                _ => app.path().app_local_data_dir()?,
            };
            fs::create_dir_all(&dir)?;
            let db = store::setup(&dir.join("decky.sqlite3")).map_err(std::io::Error::other)?;
            let start_scan = store::settings(&db)
                .map_err(std::io::Error::other)?
                .autoscan;
            app.manage(State {
                db: Mutex::new(db),
                dir,
                scanning: AtomicBool::new(false),
                artwork_key,
            });
            let open = MenuItem::with_id(app, "open", "Open Decky", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Decky", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quit])?;
            let mut tray = TrayIconBuilder::new().menu(&menu).tooltip("Decky");
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.on_menu_event(|app, event| match event.id().as_ref() {
                "open" => reveal(app),
                "quit" => {
                    if let Some(window) = app.get_webview_window("main") {
                        save_window(&window);
                    }
                    app.exit(0);
                }
                _ => {}
            })
            .on_tray_icon_event(|tray, event| {
                if matches!(
                    event,
                    TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    }
                ) {
                    reveal(tray.app_handle());
                }
            })
            .build(app)?;
            if let Some(window) = app.get_webview_window("main") {
                if let Some(icon) = app.default_window_icon() {
                    window.set_icon(icon.clone())?;
                }
                window_state(&window);
            }
            app.manage(retro::Runtime::default());
            app.manage(retro_saves::BackupLock::default());
            library::start_tracker(app.handle().clone());
            retro::startup(app.handle().clone());
            presence::start(app.handle().clone());
            connected_realtime::start(app.handle().clone());
            if start_scan {
                let app = app.handle().clone();
                tauri::async_runtime::spawn_blocking(move || {
                    let notice = match library::refresh(&app.state::<State>()) {
                        Ok(count) => serde_json::json!({"count":count}),
                        Err(err) => serde_json::json!({"count":0,"error":err}),
                    };
                    let _ = app.emit("library-changed", ());
                    let _ = app.emit("startup-scan", notice);
                });
            }
            Ok(())
        })
        .on_window_event(move |window, event| {
            let Some(webview) = window.get_webview_window("main") else {
                return;
            };
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    save_window(&webview);
                    let state = window.state::<State>();
                    if state
                        .db()
                        .ok()
                        .and_then(|db| store::settings(&db).ok())
                        .is_some_and(|s| s.close_tray)
                    {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
                WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
                    if !geometry_pending.swap(true, Ordering::Relaxed) {
                        let pending = geometry_pending.clone();
                        tauri::async_runtime::spawn_blocking(move || {
                            std::thread::sleep(Duration::from_millis(350));
                            pending.store(false, Ordering::Relaxed);
                            let callback_window = webview.clone();
                            let _ =
                                webview.run_on_main_thread(move || save_window(&callback_window));
                        });
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            minimize,
            library::snapshot,
            library::scan,
            library::import_game,
            library::edit_game,
            library::favorite,
            library::hide_game,
            library::collection,
            library::choose_exe,
            library::launch_game,
            retro::retro_pick,
            retro::retro_catalog,
            retro::retro_installations,
            retro::retro_can_launch,
            retro::retro_detect,
            retro::retro_open,
            retro::retro_import,
            retro::retro_edit,
            retro::retro_scan,
            retro::retro_cancel,
            retro_metadata::retro_metadata,
            retro_saves::retro_saves,
            retro_saves::retro_backup,
            data::startup_settings,
            data::save_settings,
            data::reset_settings,
            data::open_discord,
            data::choose_directory,
            data::data_file,
            data::choose_art,
            data::artwork,
            experience::themes,
            experience::store_theme,
            experience::delete_theme,
            experience::import_theme,
            experience::export_theme,
            experience::choose_app_background,
            experience::app_background,
            experience::game_metadata,
            experience::batch_games,
            experience::session_history,
            hardware::hardware_sample,
            hardware::controllers,
            controller::decky_gamepads,
            controller::vibrate_pad,
            console_system::device_power,
            console_system::system_volume,
            console_system::display_brightness,
            console_system::windows_power,
            presence::presence_configured,
            presence::discord_context,
            updates::updates_configured,
            updates::check_updates,
            updates::update_status,
            updates::download_update,
            updates::install_update,
            workshop::workshop_list,
            workshop::workshop_get,
            workshop::workshop_save,
            workshop::workshop_preview,
            workshop::workshop_file,
            workshop::workshop_image,
            workshop::workshop_action,
            workshop::workshop_art,
            workshop::workshop_effects,
            workshop::workshop_wallpaper,
            workshop::workshop_legacy_theme,
            workshop::workshop_storage,
            account::connected,
            account::export_profile_card,
            workshop_online::workshop_online_status,
            workshop_online::workshop_online,
            data::workshop_restore_art,
            data::clear_art
        ])
        .build(tauri::generate_context!())
        .expect("Decky could not start")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                presence::stop(app);
            }
        });
}
