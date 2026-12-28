//! `wave-vst2` -- VST2 plugins for Infinite Audios (Windows): insert effects and Channel Rack
//! instruments, like `wave-vst3`.
//!
//! Hosted from the public VST 2.4 binary interface ([`sys`]), the way open-source hosts such as
//! LMMS do; Steinberg's VST2 SDK is not used (it is no longer licensed).
//!
//! ```ignore
//! pub fn run_scan_worker_if_requested() -> bool;                        // early in main()
//! pub fn set_main_thread_executor(post: impl Fn(MainThreadJob) + Send + Sync + 'static) -> bool;
//! pub fn search_folders() -> Vec<PathBuf>;
//! pub fn scan_both(rescan: bool, custom: &[PathBuf]) -> (Vec<PluginInfo>, Vec<PluginInfo>); // effects, instruments
//! pub fn instantiate(path, cid, state, sample_rate, max_block) -> Result<(Box<dyn Processor>, Vst2Handle), String>;
//! pub fn instantiate_instrument(path, cid, state, sample_rate, max_block) -> Result<(Box<dyn Instrument>, Vst2Handle), String>;
//! impl Vst2Handle { info, params, set_param, get_state, latency, has_editor, is_editor_open,
//!                   open_editor, close_editor, set_editor_pinned }
//! ```
//!
//! A plugin is split like a VST3 one: the audio thread runs a `Processor` / `Instrument`
//! (no locks, no allocation; `processReplacing`, MIDI through `effProcessEvents`, automation
//! through `setParameter`), and a `Vst2Handle` does everything else on the UI thread. A shell
//! DLL (Waves' WaveShell) lists every plugin inside it; its plugins are picked by unique id.
//! Settings are the plugin's own chunk when it has one, else its parameter values.

mod main_thread;
mod scan;

#[cfg(windows)]
mod editor;
#[cfg(windows)]
mod host;
#[cfg(windows)]
mod module;
#[cfg(windows)]
mod plugin;
#[cfg(windows)]
pub mod sys;

use serde::Serialize;

pub use main_thread::{set_main_thread_executor, MainThreadJob};
pub use scan::{problems, run_scan_worker_if_requested, scan_again, scan_both, search_folders, PluginInfo, FORMAT};

#[cfg(windows)]
pub use plugin::{instantiate, instantiate_instrument, Vst2Handle};
#[cfg(not(windows))]
pub use stub::{instantiate, instantiate_instrument, Vst2Handle};

/// The error of a plugin without a window of its own (the app shows its parameters instead).
pub const NO_EDITOR: &str = "NO_EDITOR: this plugin has no window of its own; its parameters are listed below";

/// One parameter, as `plugin_params` reports it (the same shape as a VST3 parameter).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ParamInfo {
    pub id: u32,
    pub name: String,
    /// Normalized 0..1.
    pub value: f64,
    /// The plugin's own text for the value (with its unit).
    pub display: String,
    /// The value it had when it was created.
    pub def: f64,
}

/// Elsewhere than Windows every entry point says VST2 is hosted on Windows.
#[cfg(not(windows))]
mod stub {
    use wave_engine::{Instrument, Processor};

    use crate::{ParamInfo, PluginInfo};

    const WHY: &str = "VST2 plugins are hosted on Windows";

    /// Never made here: no VST2 plugin loads on this platform.
    #[derive(Clone)]
    pub struct Vst2Handle {
        info: PluginInfo,
    }

    impl Vst2Handle {
        pub fn info(&self) -> &PluginInfo {
            &self.info
        }
        pub fn params(&self) -> Vec<ParamInfo> {
            Vec::new()
        }
        pub fn set_param(&self, _id: u32, _value: f64) -> Result<(), String> {
            Err(WHY.into())
        }
        pub fn get_state(&self) -> Result<Vec<u8>, String> {
            Err(WHY.into())
        }
        pub fn latency(&self) -> usize {
            0
        }
        pub fn has_editor(&self) -> bool {
            false
        }
        pub fn is_editor_open(&self) -> bool {
            false
        }
        pub fn open_editor(&self, _windows: &wave_plugin_windows::Service, _label: &wave_plugin_windows::Label) -> Result<(), String> {
            Err(WHY.into())
        }
        pub fn close_editor(&self) -> Result<(), String> {
            Ok(())
        }
        pub fn set_editor_pinned(&self, _pinned: bool) {}
    }

    pub fn instantiate(
        _path: &str,
        _cid: &str,
        _state: Option<&[u8]>,
        _sample_rate: f32,
        _max_block: usize,
    ) -> Result<(Box<dyn Processor>, Vst2Handle), String> {
        Err(WHY.into())
    }

    pub fn instantiate_instrument(
        _path: &str,
        _cid: &str,
        _state: Option<&[u8]>,
        _sample_rate: f32,
        _max_block: usize,
    ) -> Result<(Box<dyn Instrument>, Vst2Handle), String> {
        Err(WHY.into())
    }
}
