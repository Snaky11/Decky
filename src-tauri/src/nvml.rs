use libloading::Library;
use std::{
    ffi::{c_char, c_void, OsString},
    os::windows::ffi::OsStringExt,
    path::PathBuf,
};
use windows_sys::Win32::System::SystemInformation::GetSystemDirectoryW;

type Device = *mut c_void;
#[repr(C)]
struct Utilization {
    gpu: u32,
    memory: u32,
}
#[repr(C)]
struct Memory {
    total: u64,
    free: u64,
    used: u64,
}

pub struct Reading {
    pub temperature: Option<f32>,
    pub utilization: Option<f64>,
    pub memory_used: Option<u64>,
}
pub struct Nvml {
    library: Library,
    devices: Vec<(String, usize)>,
}

impl Nvml {
    pub fn load() -> Option<Self> {
        let mut path = [0u16; 1024];
        let length = unsafe { GetSystemDirectoryW(path.as_mut_ptr(), path.len() as u32) } as usize;
        if length == 0 || length >= path.len() {
            return None;
        }
        let path = PathBuf::from(OsString::from_wide(&path[..length])).join("nvml.dll");
        if !path.is_file() {
            return None;
        }
        // Only the NVIDIA driver library in Windows' system directory is eligible.
        let library = unsafe { Library::new(path) }.ok()?;
        let init =
            unsafe { library.get::<unsafe extern "C" fn() -> i32>(b"nvmlInit_v2\0") }.ok()?;
        if unsafe { init() } != 0 {
            return None;
        }
        let mut provider = Self {
            library,
            devices: Vec::new(),
        };
        unsafe {
            let count = provider
                .library
                .get::<unsafe extern "C" fn(*mut u32) -> i32>(b"nvmlDeviceGetCount_v2\0")
                .ok()?;
            let handle = provider
                .library
                .get::<unsafe extern "C" fn(u32, *mut Device) -> i32>(
                    b"nvmlDeviceGetHandleByIndex_v2\0",
                )
                .ok()?;
            let name = provider
                .library
                .get::<unsafe extern "C" fn(Device, *mut c_char, u32) -> i32>(
                    b"nvmlDeviceGetName\0",
                )
                .ok()?;
            let mut total = 0;
            if count(&mut total) != 0 {
                return None;
            }
            for i in 0..total.min(32) {
                let mut device = std::ptr::null_mut();
                let mut model = [0u8; 128];
                if handle(i, &mut device) == 0
                    && name(device, model.as_mut_ptr().cast(), model.len() as u32) == 0
                {
                    let end = model.iter().position(|b| *b == 0).unwrap_or(model.len());
                    provider.devices.push((
                        String::from_utf8_lossy(&model[..end]).trim().to_lowercase(),
                        device as usize,
                    ));
                }
            }
        }
        Some(provider)
    }

    pub fn sample(&self, model: &str) -> Option<Reading> {
        let target = model.trim().to_lowercase();
        let mut matches = self.devices.iter().filter(|(name, _)| *name == target);
        let device = matches.next()?.1 as Device;
        if matches.next().is_some() {
            return None;
        }
        let mut reading = Reading {
            temperature: None,
            utilization: None,
            memory_used: None,
        };
        unsafe {
            if let Ok(get) = self
                .library
                .get::<unsafe extern "C" fn(Device, u32, *mut u32) -> i32>(
                    b"nvmlDeviceGetTemperature\0",
                )
            {
                let mut temp = 0;
                if get(device, 0, &mut temp) == 0 && temp <= 130 {
                    reading.temperature = Some(temp as f32);
                }
            }
            if let Ok(get) = self
                .library
                .get::<unsafe extern "C" fn(Device, *mut Utilization) -> i32>(
                    b"nvmlDeviceGetUtilizationRates\0",
                )
            {
                let mut value = Utilization { gpu: 0, memory: 0 };
                if get(device, &mut value) == 0 && value.gpu <= 100 {
                    reading.utilization = Some(value.gpu as f64);
                }
            }
            if let Ok(get) = self
                .library
                .get::<unsafe extern "C" fn(Device, *mut Memory) -> i32>(
                    b"nvmlDeviceGetMemoryInfo\0",
                )
            {
                let mut value = Memory {
                    total: 0,
                    free: 0,
                    used: 0,
                };
                if get(device, &mut value) == 0 && value.total > 0 && value.used <= value.total {
                    reading.memory_used = Some(value.used);
                }
            }
        }
        Some(reading)
    }
}
impl Drop for Nvml {
    fn drop(&mut self) {
        unsafe {
            if let Ok(shutdown) = self
                .library
                .get::<unsafe extern "C" fn() -> i32>(b"nvmlShutdown\0")
            {
                shutdown();
            }
        }
    }
}
