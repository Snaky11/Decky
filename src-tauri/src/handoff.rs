use crate::{controller::Preferences, library::State, store};
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Default)]
pub struct Handoff(Mutex<Option<Transition>>);

struct Transition {
    id: String,
    deadline: Instant,
    observed: bool,
    big: bool,
    settings: Preferences,
}

pub fn begin(app: &AppHandle, id: String, big: bool, settings: Preferences) {
    if let Ok(mut slot) = app.state::<Handoff>().0.lock() {
        *slot = Some(Transition {
            id,
            deadline: Instant::now() + Duration::from_secs(75),
            observed: false,
            big,
            settings,
        });
    }
}

pub fn observe(app: &AppHandle, state: &State) -> store::Result<()> {
    let managed = app.state::<Handoff>();
    let mut slot = managed.0.lock().map_err(store::error)?;
    let Some(transition) = slot.as_mut() else {
        return Ok(());
    };
    let running = state
        .db()?
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sessions WHERE game_id=? AND active=1)",
            [&transition.id],
            |row| row.get::<_, bool>(0),
        )
        .map_err(store::error)?;
    let (phase, minimize, restore, big) = match (transition.observed, running) {
        (false, true) => {
            transition.observed = true;
            (
                "running",
                transition.settings.minimize_game,
                false,
                transition.big,
            )
        }
        (true, false) => {
            let restore = transition.settings.restore_game;
            let big = transition.big && transition.settings.return_big;
            ("closed", false, restore, big)
        }
        (false, false) if Instant::now() >= transition.deadline => {
            ("unobserved", false, false, transition.big)
        }
        _ => return Ok(()),
    };
    let id = transition.id.clone();
    let was_big = transition.big;
    if phase != "running" {
        *slot = None;
    }
    drop(slot);
    let _ = app.emit(
        "game-handoff",
        serde_json::json!({"id":id,"phase":phase,"big":big,"wasBig":was_big,"restored":restore}),
    );
    if minimize || restore {
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if minimize {
                if let Some(window) = handle.get_webview_window("main") {
                    let _ = window.minimize();
                }
            } else {
                crate::reveal(&handle);
            }
        });
    }
    Ok(())
}
