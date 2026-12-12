use crate::store::{error, Result};
use serde::Serialize;
use std::{
    collections::HashMap,
    ptr::null,
    sync::Mutex,
    time::{Duration, Instant},
};
use sysinfo::{Disks, System};
use tauri::{AppHandle, Manager};
use windows::Win32::Graphics::Dxgi::{
    CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE,
};
use windows_sys::Win32::{System::Performance::*, UI::Input::XboxController::*};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Adapter {
    key: String,
    model: String,
    memory_capacity: u64,
    memory_used: Option<u64>,
    utilization: Option<f64>,
    temperature: Option<f32>,
}

#[derive(Clone, Serialize)]
struct Disk {
    mount: String,
    capacity: u64,
    used: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hardware {
    cpu_model: String,
    cpu: Option<f32>,
    cpu_temperature: Option<f32>,
    ram: u64,
    ram_capacity: u64,
    os: String,
    disks: Vec<Disk>,
    gpus: Vec<Adapter>,
}

// PDH owns the handles and all operations are serialized by HardwareState.
struct GpuCounters {
    query: usize,
    engine: usize,
    memory: usize,
}
impl GpuCounters {
    fn new() -> Option<Self> {
        let mut query = std::ptr::null_mut();
        unsafe {
            if PdhOpenQueryW(null(), 0, &mut query) != 0 {
                return None;
            }
        }
        let add = |name: &str| {
            let wide: Vec<_> = name.encode_utf16().chain(Some(0)).collect();
            let mut handle = std::ptr::null_mut();
            let status = unsafe { PdhAddEnglishCounterW(query, wide.as_ptr(), 0, &mut handle) };
            if status == 0 {
                handle as usize
            } else {
                0
            }
        };
        let counters = Self {
            query: query as usize,
            engine: add(r"\GPU Engine(*)\Utilization Percentage"),
            memory: add(r"\GPU Adapter Memory(*)\Dedicated Usage"),
        };
        unsafe {
            PdhCollectQueryData(query);
        }
        Some(counters)
    }
}
impl Drop for GpuCounters {
    fn drop(&mut self) {
        unsafe {
            PdhCloseQuery(self.query as PDH_HQUERY);
        }
    }
}

fn counter_values(handle: usize, format: u32) -> Option<Vec<(String, f64)>> {
    let handle = (handle != 0).then_some(handle as PDH_HCOUNTER)?;
    let mut bytes = 0;
    let mut count = 0;
    unsafe {
        if PdhGetFormattedCounterArrayW(
            handle,
            format,
            &mut bytes,
            &mut count,
            std::ptr::null_mut(),
        ) != PDH_MORE_DATA
            || bytes == 0
            || bytes > 8 * 1024 * 1024
        {
            return None;
        }
        // The item array needs native alignment. PDH also stores the UTF-16 names in this buffer.
        let mut buffer = vec![0u64; (bytes as usize).div_ceil(8)];
        let items = buffer.as_mut_ptr().cast::<PDH_FMT_COUNTERVALUE_ITEM_W>();
        if PdhGetFormattedCounterArrayW(handle, format, &mut bytes, &mut count, items) != 0
            || count as usize
                > buffer.len() * 8 / std::mem::size_of::<PDH_FMT_COUNTERVALUE_ITEM_W>()
        {
            return None;
        }
        let mut output = Vec::new();
        let limit = (buffer.as_ptr() as usize) + buffer.len() * 8;
        for item in std::slice::from_raw_parts(items, count as usize) {
            if item.FmtValue.CStatus > 1 || item.szName.is_null() {
                continue;
            }
            let name = item.szName as usize;
            if name < buffer.as_ptr() as usize || name >= limit || name % 2 != 0 {
                continue;
            }
            let chars = std::slice::from_raw_parts(item.szName, (limit - name) / 2);
            let Some(end) = chars.iter().position(|c| *c == 0) else {
                continue;
            };
            let value = if format == PDH_FMT_LARGE {
                item.FmtValue.Anonymous.largeValue as f64
            } else {
                item.FmtValue.Anonymous.doubleValue
            };
            if value.is_finite() && value >= 0.0 {
                output.push((
                    String::from_utf16_lossy(&chars[..end]).to_ascii_lowercase(),
                    value,
                ));
            }
        }
        Some(output)
    }
}

fn adapters() -> Vec<Adapter> {
    let mut output = Vec::new();
    unsafe {
        let Ok(factory) = CreateDXGIFactory1::<IDXGIFactory1>() else {
            return output;
        };
        for i in 0..32 {
            let Ok(adapter) = factory.EnumAdapters1(i) else {
                break;
            };
            let Ok(desc) = adapter.GetDesc1() else {
                continue;
            };
            if desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32 != 0 {
                continue;
            }
            let model = String::from_utf16_lossy(&desc.Description)
                .trim_end_matches('\0')
                .to_owned();
            let key = format!(
                "luid_0x{:08x}_0x{:08x}",
                desc.AdapterLuid.HighPart as u32, desc.AdapterLuid.LowPart
            );
            output.push(Adapter {
                key,
                model,
                memory_capacity: desc.DedicatedVideoMemory as u64,
                memory_used: None,
                utilization: None,
                temperature: None,
            });
        }
    }
    output
}

#[derive(Default)]
pub struct HardwareState(Mutex<Option<Sampler>>);
struct Sampler {
    system: System,
    disks: Vec<Disk>,
    adapters: Vec<Adapter>,
    counters: Option<GpuCounters>,
    nvml: Option<crate::nvml::Nvml>,
    os: String,
    last_static: Instant,
    last_sample: Instant,
    cpu: Option<f32>,
}

impl Sampler {
    fn new() -> Self {
        let mut system = System::new();
        system.refresh_cpu_all();
        system.refresh_memory();
        let adapters = adapters();
        let nvml = adapters
            .iter()
            .any(|gpu| gpu.model.to_ascii_lowercase().contains("nvidia"))
            .then(crate::nvml::Nvml::load)
            .flatten();
        Self {
            system,
            disks: disks(),
            adapters,
            counters: GpuCounters::new(),
            nvml,
            os: System::long_os_version().unwrap_or_else(|| "Windows".into()),
            last_static: Instant::now(),
            last_sample: Instant::now(),
            cpu: None,
        }
    }
    fn sample(&mut self) -> Hardware {
        if self.last_sample.elapsed() >= Duration::from_millis(300) {
            self.system.refresh_cpu_usage();
            self.system.refresh_memory();
            self.cpu = Some(self.system.global_cpu_usage());
            if self.last_static.elapsed() >= Duration::from_secs(15) {
                self.disks = disks();
                self.last_static = Instant::now();
            }
            if let Some(counters) = &self.counters {
                let status = unsafe { PdhCollectQueryData(counters.query as PDH_HQUERY) };
                if status == 0 {
                    let engines = counter_values(counters.engine, PDH_FMT_DOUBLE);
                    let memory = counter_values(counters.memory, PDH_FMT_LARGE);
                    for gpu in &mut self.adapters {
                        gpu.utilization = engines.as_ref().and_then(|engines| {
                            let mut totals = HashMap::<&str, f64>::new();
                            for (name, usage) in engines {
                                if let Some((_, engine)) = name.split_once(&gpu.key) {
                                    *totals.entry(engine).or_default() += usage;
                                }
                            }
                            totals
                                .into_values()
                                .reduce(f64::max)
                                .map(|value| value.min(100.0))
                        });
                        gpu.memory_used = memory.as_ref().and_then(|values| {
                            values
                                .iter()
                                .filter(|(name, _)| name.starts_with(&gpu.key))
                                .map(|(_, v)| *v as u64)
                                .max()
                        });
                    }
                }
            }
            if let Some(nvml) = &self.nvml {
                for gpu in &mut self.adapters {
                    if let Some(reading) = nvml.sample(&gpu.model) {
                        gpu.temperature = reading.temperature;
                        gpu.utilization = gpu.utilization.or(reading.utilization);
                        gpu.memory_used = gpu.memory_used.or(reading.memory_used);
                    }
                }
            }
            self.last_sample = Instant::now();
        }
        Hardware {
            cpu_model: self
                .system
                .cpus()
                .first()
                .map(|c| c.brand().trim().to_owned())
                .unwrap_or_default(),
            cpu: self.cpu,
            cpu_temperature: None,
            ram: self.system.used_memory(),
            ram_capacity: self.system.total_memory(),
            os: self.os.clone(),
            disks: self.disks.clone(),
            gpus: self.adapters.clone(),
        }
    }
}
fn disks() -> Vec<Disk> {
    Disks::new_with_refreshed_list()
        .iter()
        .filter(|d| d.total_space() > 0)
        .map(|d| Disk {
            mount: d.mount_point().display().to_string(),
            capacity: d.total_space(),
            used: d.total_space().saturating_sub(d.available_space()),
        })
        .collect()
}

#[tauri::command]
pub async fn hardware_sample(app: AppHandle) -> Result<Hardware> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<HardwareState>();
        let mut sampler = state.0.lock().map_err(error)?;
        Ok(sampler.get_or_insert_with(Sampler::new).sample())
    })
    .await
    .map_err(error)?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Controller {
    slot: u32,
    buttons: u16,
    left: [f32; 2],
    right: [f32; 2],
    triggers: [f32; 2],
    battery: Option<&'static str>,
}

#[tauri::command]
pub fn controllers(battery: bool) -> Vec<Controller> {
    let normalize = |value: i16| {
        if value < 0 {
            f32::from(value) / 32768.0
        } else {
            f32::from(value) / 32767.0
        }
    };
    (0..4)
        .filter_map(|slot| {
            let mut state = XINPUT_STATE::default();
            if unsafe { XInputGetState(slot, &mut state) } != 0 {
                return None;
            }
            let pad = state.Gamepad;
            let mut info = XINPUT_BATTERY_INFORMATION::default();
            let battery = (battery
                && unsafe {
                    XInputGetBatteryInformation(slot, BATTERY_DEVTYPE_GAMEPAD, &mut info)
                } == 0)
                .then(|| match info.BatteryType {
                    BATTERY_TYPE_WIRED => Some("Wired"),
                    BATTERY_TYPE_ALKALINE | BATTERY_TYPE_NIMH => match info.BatteryLevel {
                        0 => Some("Empty"),
                        1 => Some("Low"),
                        2 => Some("Medium"),
                        3 => Some("Full"),
                        _ => None,
                    },
                    _ => None,
                })
                .flatten();
            Some(Controller {
                slot,
                buttons: pad.wButtons,
                left: [normalize(pad.sThumbLX), normalize(pad.sThumbLY)],
                right: [normalize(pad.sThumbRX), normalize(pad.sThumbRY)],
                triggers: [
                    pad.bLeftTrigger as f32 / 255.0,
                    pad.bRightTrigger as f32 / 255.0,
                ],
                battery,
            })
        })
        .collect()
}
