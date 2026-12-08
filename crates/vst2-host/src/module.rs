//! Loading a VST2 DLL. A loaded DLL is never unloaded: plugins leave threads and hooks behind
//! that would crash once their code is gone.

use std::collections::HashMap;
use std::ffi::c_void;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};

use parking_lot::Mutex;

use crate::sys::PluginMain;

static LOADED: Mutex<Option<HashMap<PathBuf, usize>>> = Mutex::new(None);

pub(crate) fn file_name(path: &Path) -> String {
    path.file_name().map_or_else(|| path.display().to_string(), |n| n.to_string_lossy().into_owned())
}

/// The DLL's entry (`VSTPluginMain`, or the older `main`).
pub(crate) fn entry(path: &Path) -> Result<PluginMain, String> {
    let module = load(path)?;
    for name in [&b"VSTPluginMain\0"[..], &b"main\0"[..], &b"MAIN\0"[..]] {
        // SAFETY: `name` is NUL-terminated; the export has the VST2 entry signature.
        if let Some(f) = unsafe { symbol(module, name) } {
            return Ok(f);
        }
    }
    Err(format!("{} is not a VST2 plugin (it has no VSTPluginMain)", file_name(path)))
}

fn load(path: &Path) -> Result<usize, String> {
    use windows_sys::Win32::System::Diagnostics::Debug::{
        GetThreadErrorMode, SetThreadErrorMode, SEM_FAILCRITICALERRORS, SEM_NOOPENFILEERRORBOX,
    };
    use windows_sys::Win32::System::LibraryLoader::LoadLibraryW;

    let mut guard = LOADED.lock();
    let map = guard.get_or_insert_with(HashMap::new);
    if let Some(handle) = map.get(path) {
        return Ok(*handle);
    }
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    // Windows otherwise shows loader failures (a missing dependency) as a dialog nobody can
    // answer in a scan worker: suppressed for this thread, then restored.
    // SAFETY: `wide` is NUL-terminated and outlives the call.
    let (handle, error) = unsafe {
        let previous = GetThreadErrorMode();
        let changed = SetThreadErrorMode(previous | SEM_FAILCRITICALERRORS | SEM_NOOPENFILEERRORBOX, std::ptr::null_mut()) != 0;
        let handle = LoadLibraryW(wide.as_ptr());
        let error = handle.is_null().then(std::io::Error::last_os_error);
        if changed {
            SetThreadErrorMode(previous, std::ptr::null_mut());
        }
        (handle, error)
    };
    if let Some(error) = error {
        return Err(format!("{} could not be loaded ({error}); a 32-bit plugin cannot run in 64-bit Infinite Audios", file_name(path)));
    }
    let handle = handle as usize;
    map.insert(path.to_path_buf(), handle);
    Ok(handle)
}

/// # Safety
/// `name` is NUL-terminated and the export, if present, has the `PluginMain` signature.
unsafe fn symbol(module: usize, name: &[u8]) -> Option<PluginMain> {
    use windows_sys::Win32::System::LibraryLoader::GetProcAddress;
    let address = GetProcAddress(module as *mut c_void, name.as_ptr())?;
    Some(std::mem::transmute::<unsafe extern "system" fn() -> isize, PluginMain>(address))
}
