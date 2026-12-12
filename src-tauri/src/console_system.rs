use crate::store::{error, Result};
use serde::Serialize;
use std::{
    ffi::OsString,
    os::windows::{ffi::OsStringExt, process::CommandExt},
    path::PathBuf,
    process::{Command, Stdio},
    time::{Duration, Instant},
};
use windows::Win32::{
    Foundation::{CloseHandle, GetLastError, ERROR_NOT_ALL_ASSIGNED, HANDLE, LUID},
    Media::Audio::{
        eMultimedia, eRender, Endpoints::IAudioEndpointVolume, IMMDeviceEnumerator,
        MMDeviceEnumerator,
    },
    Security::{
        AdjustTokenPrivileges, LookupPrivilegeValueW, LUID_AND_ATTRIBUTES, SE_PRIVILEGE_ENABLED,
        TOKEN_ADJUST_PRIVILEGES, TOKEN_PRIVILEGES, TOKEN_QUERY,
    },
    System::{
        Com::{CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED},
        Power::{GetSystemPowerStatus, SetSuspendState, SYSTEM_POWER_STATUS},
        SystemInformation::GetSystemDirectoryW,
        Threading::{GetCurrentProcess, OpenProcessToken},
    },
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevicePower {
    percent: Option<u8>,
    connection: Option<&'static str>,
    seconds: Option<u32>,
}

fn sleep_windows() -> Result<()> {
    // Enable the current user's existing shutdown right for the duration of SetSuspendState.
    unsafe {
        let mut token = HANDLE::default();
        OpenProcessToken(
            GetCurrentProcess(),
            TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY,
            &mut token,
        )
        .map_err(error)?;
        let result = (|| {
            let mut id = LUID::default();
            LookupPrivilegeValueW(
                windows::core::PCWSTR::null(),
                windows::core::w!("SeShutdownPrivilege"),
                &mut id,
            )
            .map_err(error)?;
            let requested = TOKEN_PRIVILEGES {
                PrivilegeCount: 1,
                Privileges: [LUID_AND_ATTRIBUTES {
                    Luid: id,
                    Attributes: SE_PRIVILEGE_ENABLED,
                }],
            };
            let mut old = TOKEN_PRIVILEGES::default();
            let mut length = 0;
            AdjustTokenPrivileges(
                token,
                false,
                Some(&requested),
                std::mem::size_of::<TOKEN_PRIVILEGES>() as u32,
                Some(&mut old),
                Some(&mut length),
            )
            .map_err(error)?;
            if GetLastError() == ERROR_NOT_ALL_ASSIGNED {
                return Err(
                    "Windows does not grant this account permission to sleep the PC.".into(),
                );
            }
            let slept = SetSuspendState(false, false, false);
            let _ = AdjustTokenPrivileges(token, false, Some(&old), 0, None, None);
            if slept {
                Ok(())
            } else {
                Err("Windows could not enter sleep with the current power configuration.".into())
            }
        })();
        let _ = CloseHandle(token);
        result
    }
}

#[tauri::command]
pub fn device_power() -> DevicePower {
    let mut status = SYSTEM_POWER_STATUS::default();
    let valid = unsafe { GetSystemPowerStatus(&mut status) }.is_ok()
        && status.BatteryFlag != 255
        && status.BatteryFlag & 128 == 0;
    DevicePower {
        percent: (valid && status.BatteryLifePercent <= 100).then_some(status.BatteryLifePercent),
        connection: valid
            .then(|| {
                if status.BatteryFlag & 8 != 0 {
                    Some("Charging")
                } else {
                    match status.ACLineStatus {
                        0 => Some("On battery"),
                        1 => Some("Plugged in"),
                        _ => None,
                    }
                }
            })
            .flatten(),
        seconds: (valid && status.ACLineStatus == 0 && status.BatteryLifeTime != u32::MAX)
            .then_some(status.BatteryLifeTime),
    }
}

fn system_path(file: &str) -> Result<PathBuf> {
    let mut buf = [0u16; 1024];
    let len = unsafe { GetSystemDirectoryW(Some(&mut buf)) } as usize;
    if len == 0 || len >= buf.len() {
        return Err("Windows system folder unavailable.".into());
    }
    Ok(PathBuf::from(OsString::from_wide(&buf[..len])).join(file))
}

#[tauri::command]
pub async fn system_volume(value: Option<u8>) -> Result<u8> {
    tauri::async_runtime::spawn_blocking(move || {
        if value.is_some_and(|level| level > 100) {
            return Err("Choose a volume from 0 to 100.".into());
        }
        let initialized = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        initialized.ok().map_err(error)?;
        let result = (|| unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(error)?;
            let device = enumerator
                .GetDefaultAudioEndpoint(eRender, eMultimedia)
                .map_err(error)?;
            let endpoint: IAudioEndpointVolume =
                device.Activate(CLSCTX_ALL, None).map_err(error)?;
            if let Some(level) = value {
                endpoint
                    .SetMasterVolumeLevelScalar(f32::from(level) / 100.0, std::ptr::null())
                    .map_err(error)?;
            }
            endpoint
                .GetMasterVolumeLevelScalar()
                .map(|value| (value * 100.0).round() as u8)
                .map_err(error)
        })();
        unsafe { CoUninitialize() };
        result
    })
    .await
    .map_err(error)?
}

#[tauri::command]
pub async fn display_brightness(value: Option<u8>) -> Result<Option<u8>> {
    tauri::async_runtime::spawn_blocking(move || {
        if value.is_some_and(|level|level>100){return Err("Choose a brightness from 0 to 100.".into());}
        let read="$m=Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightness -ErrorAction Stop | Where-Object Active | Select-Object -First 1; if($m){[Console]::Write($m.CurrentBrightness)}";
        let script=match value {
            None=>read.to_owned(),
            Some(level)=>format!("$m=Get-CimInstance -Namespace root/wmi -ClassName WmiMonitorBrightnessMethods -ErrorAction Stop | Where-Object Active | Select-Object -First 1; if($m){{ $r=Invoke-CimMethod -InputObject $m -MethodName WmiSetBrightness -Arguments @{{Timeout=[uint32]0;Brightness=[byte]{level}}} -ErrorAction Stop; if($r.ReturnValue -eq 0){{[Console]::Write({level})}} }}"),
        };
        let mut child=Command::new(system_path("WindowsPowerShell/v1.0/powershell.exe")?)
            .args(["-NoProfile","-NonInteractive","-Command",&script]).creation_flags(0x08000000)
            .stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(error)?;
        let until=Instant::now()+Duration::from_secs(5);
        loop {
            if child.try_wait().map_err(error)?.is_some(){break;}
            if Instant::now()>=until {let _=child.kill();let _=child.wait();return Ok(None);}
            std::thread::sleep(Duration::from_millis(40));
        }
        let out=child.wait_with_output().map_err(error)?;
        if !out.status.success(){return Ok(None);}
        Ok(std::str::from_utf8(&out.stdout).ok().and_then(|s|s.trim().parse().ok()).filter(|n|*n<=100))
    }).await.map_err(error)?
}

#[tauri::command]
pub async fn windows_power(action: String, confirmed: bool) -> Result<()> {
    if !confirmed {
        return Err("Confirm the Windows power action first.".into());
    }
    tauri::async_runtime::spawn_blocking(move || match action.as_str() {
        "sleep" => sleep_windows(),
        "shutdown" => {
            let status = Command::new(system_path("shutdown.exe")?)
                .args(["/s", "/t", "0"])
                .creation_flags(0x08000000)
                .status()
                .map_err(error)?;
            if status.success() {
                Ok(())
            } else {
                Err("Windows rejected the shutdown request.".into())
            }
        }
        _ => Err("Unknown power action.".into()),
    })
    .await
    .map_err(error)?
}
