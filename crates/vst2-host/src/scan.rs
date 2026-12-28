//! Finding VST2 plugins: every `.dll` under the VST2 folders, each opened once in a throw-away
//! worker process (a plugin that crashes or hangs while being read costs the worker, not Project
//! Infinite Audios) and remembered by the shared scan cache until the file changes.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use wave_plugin_scan::{find_modules, ModuleScan, Problem, ScanTarget, Visit};

/// The format tag (scan worker, cache and block-list file names, `PluginRef::format`).
pub const FORMAT: &str = "vst2";
/// How the refusal of a DLL that is simply not a plugin ends ([`problems`] leaves those out).
pub(crate) const NO_ENTRY: &str = "is not a VST2 plugin (it has no VSTPluginMain)";

/// One installed VST2 plugin, in the shape `plugin_scan` lists plugins.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginInfo {
    /// The DLL.
    pub path: String,
    /// The plugin's unique id (decimal); in a shell DLL, which of its plugins.
    pub cid: String,
    pub name: String,
    pub vendor: String,
    /// `Instrument` or `Fx`.
    pub category: String,
}

/// What crosses the worker pipe and lands in the scan cache.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Scanned {
    #[serde(default)]
    pub path: PathBuf,
    pub cid: String,
    pub name: String,
    #[serde(default)]
    pub vendor: String,
    #[serde(default)]
    pub synth: bool,
}

impl Scanned {
    fn to_info(&self) -> PluginInfo {
        PluginInfo {
            path: self.path.to_string_lossy().into_owned(),
            cid: self.cid.clone(),
            name: self.name.clone(),
            vendor: self.vendor.clone(),
            category: if self.synth { "Instrument" } else { "Fx" }.to_owned(),
        }
    }
}

impl ScanTarget for Scanned {
    const FORMAT: &'static str = FORMAT;

    fn read_module(module: &Path) -> Result<Vec<Self>, String> {
        read(module)
    }

    fn with_module_path(mut self, module: &Path) -> Self {
        self.path = module.to_path_buf();
        self
    }
}

/// Open one DLL and list what is in it. Runs a stranger's code: only in a worker process.
#[cfg(windows)]
fn read(module: &Path) -> Result<Vec<Scanned>, String> {
    use std::ffi::{c_char, CStr};

    use crate::plugin::{create, dispatch, string};
    use crate::sys::*;

    let raw = create(module, "0")?;
    let e = raw.0;
    let null = std::ptr::null_mut();
    let mut found = Vec::new();
    // SAFETY: a live, opened instance; closed once at the end.
    unsafe {
        let category = dispatch(e, EFF_GET_PLUG_CATEGORY, 0, 0, null, 0.0);
        let vendor = string(e, EFF_GET_VENDOR_STRING, 0);
        if category == CATEGORY_SHELL {
            // a shell (Waves' WaveShell): every plugin inside it, by its id
            for _ in 0..4096 {
                let mut buf = [0u8; 256];
                let id = dispatch(e, EFF_SHELL_GET_NEXT_PLUGIN, 0, 0, buf.as_mut_ptr().cast(), 0.0);
                if id == 0 {
                    break;
                }
                buf[255] = 0;
                let name = CStr::from_ptr(buf.as_ptr().cast::<c_char>()).to_string_lossy().trim().to_owned();
                found.push(Scanned {
                    path: module.to_path_buf(),
                    cid: (id as i32).to_string(),
                    name: if name.is_empty() { format!("Plugin {id}") } else { name },
                    vendor: vendor.clone(),
                    synth: false,
                });
            }
        } else if (*e).num_outputs > 0 {
            let mut name = string(e, EFF_GET_EFFECT_NAME, 0);
            if name.is_empty() {
                name = string(e, EFF_GET_PRODUCT_STRING, 0);
            }
            if name.is_empty() {
                name = module.file_stem().map_or_else(|| "VST2 plugin".to_owned(), |s| s.to_string_lossy().into_owned());
            }
            let synth = (*e).flags & FLAG_IS_SYNTH != 0 || category == CATEGORY_SYNTH;
            found.push(Scanned { path: module.to_path_buf(), cid: (*e).unique_id.to_string(), name, vendor, synth });
        }
        dispatch(e, EFF_CLOSE, 0, 0, null, 0.0);
    }
    if found.is_empty() {
        return Err(format!("{} has no usable VST2 plugin", crate::module::file_name(module)));
    }
    Ok(found)
}

#[cfg(not(windows))]
fn read(_module: &Path) -> Result<Vec<Scanned>, String> {
    Err("VST2 plugins are hosted on Windows".into())
}

/// The usual VST2 folders that exist on this computer (and `VST_PATH`).
pub fn search_folders() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if cfg!(windows) {
        for var in ["ProgramFiles", "ProgramW6432"] {
            if let Some(pf) = std::env::var_os(var) {
                let pf = PathBuf::from(pf);
                roots.push(pf.join("VSTPlugins"));
                roots.push(pf.join("Steinberg").join("VSTPlugins"));
                roots.push(pf.join("Common Files").join("VST2"));
                roots.push(pf.join("Common Files").join("Steinberg").join("VST2"));
                roots.push(pf.join("Vstplugins"));
            }
        }
        if let Some(paths) = std::env::var_os("VST_PATH") {
            roots.extend(std::env::split_paths(&paths));
        }
    }
    let mut seen = HashSet::new();
    roots.retain(|p| p.is_dir() && seen.insert(p.to_string_lossy().to_lowercase()));
    roots
}

fn is_dll(path: &Path) -> bool {
    path.extension().is_some_and(|x| x.eq_ignore_ascii_case("dll"))
}

/// Every DLL under `roots` (not inside a `.vst3` bundle), linked folders included.
fn module_paths(roots: &[PathBuf]) -> Vec<PathBuf> {
    find_modules(roots, |path, is_dir| match is_dir {
        true if path.extension().is_some_and(|x| x.eq_ignore_ascii_case("vst3")) => Visit::Skip,
        true => Visit::Enter,
        false if is_dll(path) => Visit::Module,
        false => Visit::Skip,
    })
}

/// The app's one scanner: its block list and cache are read once per process.
fn scanner() -> &'static ModuleScan<Scanned> {
    static SCANNER: OnceLock<ModuleScan<Scanned>> = OnceLock::new();
    SCANNER.get_or_init(ModuleScan::persistent)
}

/// The DLLs in the VST2 folders that are VST2 plugins but offer nothing, and why. The helper
/// libraries plugins keep next to themselves are not plugins that failed, so they are left out.
/// From what earlier scans remembered; opens nothing.
pub fn problems(custom: &[PathBuf]) -> Vec<Problem> {
    if !cfg!(windows) {
        return Vec::new();
    }
    let mut roots = search_folders();
    roots.extend_from_slice(custom);
    let mut problems = scanner().problems(&module_paths(&roots));
    problems.retain(|p| !p.message.ends_with(NO_ENTRY));
    problems
}

/// Reads one DLL again although it failed before, waiting long enough for its licence window to
/// be answered. The next `scan_both(true, ..)` lists what it found.
pub fn scan_again(module: &Path) {
    let _ = scanner().scan_again(module);
}

/// The installed VST2 effects and instruments, in the usual folders and `custom` ones. Without
/// `rescan` only what the cache knows (nothing is opened); with it, every new or changed DLL
/// is read in a worker process. Windows only (elsewhere: nothing).
pub fn scan_both(rescan: bool, custom: &[PathBuf]) -> (Vec<PluginInfo>, Vec<PluginInfo>) {
    if !cfg!(windows) {
        return (Vec::new(), Vec::new());
    }
    static PASS: Mutex<()> = Mutex::new(());
    let _one_at_a_time = PASS.lock();
    let scanner = scanner();
    let mut roots = search_folders();
    roots.extend_from_slice(custom);
    let modules = module_paths(&roots);
    let pass = if rescan { scanner.scan_all(&modules) } else { scanner.list_cached(&modules) };
    if rescan {
        log::info!(
            "VST2 scan: {} DLL(s), {} plugin(s), {} from cache, {} worker(s), {} failure(s)",
            modules.len(),
            pass.found.len(),
            pass.cache_hits,
            pass.children,
            pass.failures.len()
        );
    }
    let mut effects: Vec<PluginInfo> = pass.found.iter().filter(|p| !p.synth).map(Scanned::to_info).collect();
    let mut instruments: Vec<PluginInfo> = pass.found.iter().filter(|p| p.synth).map(Scanned::to_info).collect();
    effects.sort_by_key(|p| p.name.to_lowercase());
    instruments.sort_by_key(|p| p.name.to_lowercase());
    (effects, instruments)
}

/// **Call early in `main`** (after the plugin safety check, before the VST3 scan worker): when
/// this process was started to read a VST2 DLL, it reads it, prints the result and exits.
pub fn run_scan_worker_if_requested() -> bool {
    match wave_plugin_scan::worker::worker_request() {
        Some((format, _)) if format == FORMAT => {
            wave_plugin_scan::run_worker_if_requested(&[Scanned::worker_handler()]);
            true
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dlls_are_found_in_vendor_folders_but_not_inside_vst3_bundles() {
        let dir = std::env::temp_dir().join(format!("msk-vst2-scan-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("FabFilter")).unwrap();
        std::fs::create_dir_all(dir.join("Thing.vst3").join("Contents")).unwrap();
        std::fs::write(dir.join("FabFilter").join("Pro-Q 3.dll"), b"x").unwrap();
        std::fs::write(dir.join("Keyscape.DLL"), b"x").unwrap();
        std::fs::write(dir.join("Thing.vst3").join("Contents").join("inner.dll"), b"x").unwrap();
        std::fs::write(dir.join("readme.txt"), b"x").unwrap();
        let found = module_paths(std::slice::from_ref(&dir));
        let names: Vec<String> = found.iter().map(|p| p.file_name().unwrap().to_string_lossy().into_owned()).collect();
        assert_eq!(names.len(), 2, "{names:?}");
        assert!(names.contains(&"Pro-Q 3.dll".to_owned()) && names.contains(&"Keyscape.DLL".to_owned()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_synth_is_listed_as_an_instrument() {
        let s = Scanned { path: "C:/VST/Synth.dll".into(), cid: "1234".into(), name: "Synth".into(), vendor: "Acme".into(), synth: true };
        assert_eq!(s.to_info().category, "Instrument");
    }
}
