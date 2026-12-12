use crate::store::{error, Result};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashSet},
    hash::{Hash, Hasher},
    time::Duration,
};
use windows::{
    Gaming::Input::{Gamepad, GamepadButtons as Button, GamepadVibration, RawGameController},
    Win32::System::WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
};
use windows_sys::Win32::UI::Input::XboxController::*;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Preferences {
    enabled: bool,
    preferred: String,
    bindings: [u8; 7],
    profiles: BTreeMap<String, [u8; 7]>,
    deadzone: u8,
    sensitivity: u8,
    vibration: bool,
    symbols: String,
    big_start: bool,
    big_connect: bool,
    pub return_big: bool,
    big_scale: u8,
    launch_animation: bool,
    shuffle_animation: bool,
    pub minimize_game: bool,
    pub restore_game: bool,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            enabled: true,
            preferred: String::new(),
            bindings: [0, 1, 2, 3, 4, 5, 9],
            profiles: BTreeMap::new(),
            deadzone: 25,
            sensitivity: 55,
            vibration: false,
            symbols: "auto".into(),
            big_start: false,
            big_connect: false,
            return_big: true,
            big_scale: 100,
            launch_animation: true,
            shuffle_animation: true,
            minimize_game: false,
            restore_game: true,
        }
    }
}
impl Preferences {
    pub fn valid(&self) -> bool {
        let bindings = |values: &[u8; 7]| {
            values.iter().all(|v| *v <= 11) && values.iter().collect::<HashSet<_>>().len() == 7
        };
        self.preferred.len() <= 128
            && bindings(&self.bindings)
            && self.profiles.len() <= 24
            && self
                .profiles
                .iter()
                .all(|(key, values)| key.len() <= 128 && bindings(values))
            && (10..=60).contains(&self.deadzone)
            && (1..=100).contains(&self.sensitivity)
            && (75..=145).contains(&self.big_scale)
            && ["auto", "xbox", "playstation", "switch"].contains(&self.symbols.as_str())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pad {
    id: String,
    name: String,
    family: &'static str,
    connection: &'static str,
    provider: &'static str,
    buttons: u32,
    left: [f64; 2],
    right: [f64; 2],
    triggers: [f64; 2],
    battery: Option<String>,
    vibration: bool,
}

// WinRT may already be initialized by Tauri on the command thread.
struct Apartment(bool);
impl Apartment {
    fn enter() -> Self {
        Self(unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.is_ok())
    }
}
impl Drop for Apartment {
    fn drop(&mut self) {
        if self.0 {
            unsafe { RoUninitialize() };
        }
    }
}

fn mapped_gamepads() -> Vec<(String, Gamepad, Option<RawGameController>)> {
    let Ok(list) = Gamepad::Gamepads() else {
        return Vec::new();
    };
    (0..list.Size().unwrap_or_default().min(12))
        .filter_map(|index| {
            let gamepad = list.GetAt(index).ok()?;
            let raw = RawGameController::FromGameController(&gamepad).ok();
            let id = raw
                .as_ref()
                .and_then(|r| r.NonRoamableId().ok())
                .filter(|s| !s.is_empty())
                .map(|value| {
                    let mut hash = std::collections::hash_map::DefaultHasher::new();
                    value.to_string().hash(&mut hash);
                    format!("wgi:{:016x}", hash.finish())
                })
                .unwrap_or_else(|| format!("wgi:slot-{index}"));
            Some((id, gamepad, raw))
        })
        .collect()
}
fn family(vendor: Option<u16>, name: &str) -> &'static str {
    let name = name.to_ascii_lowercase();
    if vendor == Some(0x054c)
        || ["dualsense", "dualshock", "playstation"]
            .iter()
            .any(|word| name.contains(word))
    {
        "playstation"
    } else if vendor == Some(0x057e) || name.contains("switch") || name.contains("nintendo") {
        "switch"
    } else {
        "xbox"
    }
}
fn mask(buttons: &[bool]) -> u32 {
    buttons.iter().enumerate().fold(0, |result, (index, down)| {
        result | ((u32::from(*down)) << index)
    })
}
#[tauri::command]
pub fn decky_gamepads(battery: bool) -> Vec<Pad> {
    let _apartment = Apartment::enter();
    let gamepads: Vec<_> = mapped_gamepads()
        .into_iter()
        .filter_map(|(id, gamepad, raw)| {
            let value = gamepad.GetCurrentReading().ok()?;
            let name = raw
                .as_ref()
                .and_then(|raw| raw.DisplayName().ok())
                .filter(|s| !s.is_empty())
                .map(|name| name.to_string())
                .unwrap_or_else(|| "Windows gamepad".into());
            let vendor = raw.as_ref().and_then(|raw| raw.HardwareVendorId().ok());
            let battery = if battery {
                (|| {
                    let report = gamepad.TryGetBatteryReport().ok()?;
                    let max = report
                        .FullChargeCapacityInMilliwattHours()
                        .ok()?
                        .Value()
                        .ok()?;
                    let now = report
                        .RemainingCapacityInMilliwattHours()
                        .ok()?
                        .Value()
                        .ok()?;
                    (max > 0 && now >= 0).then(|| {
                        format!(
                            "{}%",
                            (100.0 * f64::from(now) / f64::from(max))
                                .round()
                                .clamp(0.0, 100.0)
                        )
                    })
                })()
            } else {
                None
            };
            let buttons = [
                Button::A,
                Button::B,
                Button::X,
                Button::Y,
                Button::LeftShoulder,
                Button::RightShoulder,
                Button::None,
                Button::None,
                Button::View,
                Button::Menu,
                Button::LeftThumbstick,
                Button::RightThumbstick,
                Button::DPadUp,
                Button::DPadDown,
                Button::DPadLeft,
                Button::DPadRight,
            ];
            let mut pressed =
                buttons.map(|button| button != Button::None && value.Buttons.contains(button));
            pressed[6] = value.LeftTrigger > 0.55;
            pressed[7] = value.RightTrigger > 0.55;
            Some(Pad {
                id,
                family: family(vendor, &name),
                name,
                connection: match gamepad.IsWireless() {
                    Ok(true) => "Wireless",
                    Ok(false) => "Wired or integrated",
                    Err(_) => "Unreported",
                },
                provider: "Windows Gaming Input",
                buttons: mask(&pressed),
                left: [value.LeftThumbstickX, value.LeftThumbstickY],
                right: [value.RightThumbstickX, value.RightThumbstickY],
                triggers: [value.LeftTrigger, value.RightTrigger],
                battery,
                vibration: true,
            })
        })
        .collect();
    if !gamepads.is_empty() {
        return gamepads;
    }
    (0..4)
        .filter_map(|slot| {
            let mut state = XINPUT_STATE::default();
            if unsafe { XInputGetState(slot, &mut state) } != 0 {
                return None;
            }
            let p = state.Gamepad;
            let n = |value: i16| {
                if value < 0 {
                    f64::from(value) / 32768.0
                } else {
                    f64::from(value) / 32767.0
                }
            };
            let flags = [
                4096, 8192, 16384, 32768, 256, 512, 0, 0, 32, 16, 64, 128, 1, 2, 4, 8,
            ];
            let mut pressed = flags.map(|flag| p.wButtons & flag != 0);
            pressed[6] = p.bLeftTrigger > 140;
            pressed[7] = p.bRightTrigger > 140;
            let mut info = XINPUT_BATTERY_INFORMATION::default();
            let has_info = battery
                && unsafe { XInputGetBatteryInformation(slot, BATTERY_DEVTYPE_GAMEPAD, &mut info) }
                    == 0;
            let charge = if has_info {
                match info.BatteryType {
                    BATTERY_TYPE_WIRED => None,
                    BATTERY_TYPE_ALKALINE | BATTERY_TYPE_NIMH => ["Empty", "Low", "Medium", "Full"]
                        .get(info.BatteryLevel as usize)
                        .map(|s| s.to_string()),
                    _ => None,
                }
            } else {
                None
            };
            Some(Pad {
                id: format!("xinput:{slot}"),
                name: format!("XInput controller {}", slot + 1),
                family: "xbox",
                provider: "XInput",
                connection: if has_info && info.BatteryType == BATTERY_TYPE_WIRED {
                    "Wired or integrated"
                } else if charge.is_some() {
                    "Wireless"
                } else {
                    "Unreported"
                },
                buttons: mask(&pressed),
                left: [n(p.sThumbLX), n(p.sThumbLY)],
                right: [n(p.sThumbRX), n(p.sThumbRY)],
                triggers: [
                    f64::from(p.bLeftTrigger) / 255.0,
                    f64::from(p.bRightTrigger) / 255.0,
                ],
                battery: charge,
                vibration: true,
            })
        })
        .collect()
}

#[tauri::command]
pub async fn vibrate_pad(id: String, test: bool) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let _apartment = Apartment::enter();
        let (length, power) = if test { (220, 0.5) } else { (55, 0.22) };
        if let Some(slot) = id
            .strip_prefix("xinput:")
            .and_then(|s| s.parse::<u32>().ok())
            .filter(|s| *s < 4)
        {
            let on = XINPUT_VIBRATION {
                wLeftMotorSpeed: (65535.0 * power) as u16,
                wRightMotorSpeed: (46000.0 * power) as u16,
            };
            if unsafe { XInputSetState(slot, &on) } != 0 {
                return Err("Vibration unavailable on this controller.".into());
            }
            std::thread::sleep(Duration::from_millis(length));
            unsafe { XInputSetState(slot, &XINPUT_VIBRATION::default()) };
            return Ok(());
        }
        let pad = mapped_gamepads()
            .into_iter()
            .find(|(key, _, _)| *key == id)
            .ok_or("Controller disconnected.")?
            .1;
        pad.SetVibration(GamepadVibration {
            LeftMotor: power,
            RightMotor: power * 0.6,
            ..Default::default()
        })
        .map_err(error)?;
        std::thread::sleep(Duration::from_millis(length));
        pad.SetVibration(GamepadVibration::default()).map_err(error)
    })
    .await
    .map_err(error)?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legacy_settings_load_controller_defaults_and_validate_profiles() {
        let old: crate::store::Settings =
            serde_json::from_str(r#"{"scale":110,"splash":false,"richPresence":true}"#).unwrap();
        assert_eq!(old.scale, 110);
        assert!(old.rich_presence);
        assert!(!old.controller.big_start);
        assert!(old.controller.valid());
        let prefs = Preferences {
            bindings: [0, 0, 2, 3, 4, 5, 9],
            ..Default::default()
        };
        assert!(!prefs.valid());
        let mut prefs = Preferences::default();
        prefs
            .profiles
            .insert("local".into(), [0, 1, 2, 3, 4, 5, 255]);
        assert!(!prefs.valid());
    }
    #[test]
    fn canonical_face_and_direction_masks_are_distinct() {
        let mut pressed = [false; 16];
        pressed[0] = true;
        pressed[13] = true;
        assert_eq!(mask(&pressed), 1 | (1 << 13));
        assert_eq!(family(Some(0x054c), "Wireless Controller"), "playstation");
        assert_eq!(family(Some(0x057e), "Pro Controller"), "switch");
    }
}
