//! Audio devices for Synkopa.
//!
//! One thread owns the cpal streams (they are not `Send` on every platform);
//! the app talks to it through [`AudioIo`]. The output callback owns the
//! engine's [`wave_engine::Rt`] outright — no locks on the audio thread. Input
//! (for recording and monitoring) arrives from a second stream through a
//! lock-free ring. The input opens and closes on its own (the output keeps playing), and
//! the round trip of every take is measured from the stream timestamps while it records;
//! `recOffsetMs` and [`AudioIo::measure_latency`] cover what the driver does not report.
//!
//! **ASIO**: compiled with the `asio` feature on Windows. Input and output are
//! opened on the same driver. An unavailable output is reported separately
//! from stream errors so the UI can offer a different device.

mod asio;
mod control;
mod jitter;
mod probe;
mod safe;
#[cfg(windows)]
mod wasapi_excl;

pub use control::AudioIo;
use control::{Backend, Device};

use std::sync::atomic::{
    AtomicBool, AtomicU32, AtomicU64,
    Ordering::{Acquire, Relaxed, Release},
};
use std::sync::Arc;

use jitter::{CaptureFrame, IoStats, JitterBuf};
pub use probe::LatencyReport;
use probe::Probe;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use serde::{Deserialize, Serialize};
use wave_engine::Engine;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioConfig {
    /// Host id: "wasapi", "asio", "coreaudio", "alsa", "jack" … `""` = system default.
    #[serde(default)]
    pub host: String,
    pub output: Option<String>,
    pub input: Option<String>,
    pub sample_rate: Option<u32>,
    pub buffer_size: Option<u32>,
    /// Input channel recorded and monitored (0-based), as mono in both sides.
    /// `None` = the first one (where an interface's mic input 1 is).
    #[serde(default)]
    pub input_channel: Option<u16>,
    /// Recording calibration (ms, signed), added to the measured round trip: positive moves
    /// takes earlier. `None` when sent = keep the saved value (the app fills it in).
    #[serde(default)]
    pub rec_offset_ms: Option<f32>,
    /// Send to Windows audio (Infinite Audios): while ASIO plays, a copy of the master also plays on a Windows
    /// (WASAPI) output, so OBS, Discord and screen sharing hear the DAW. Voxengo Recorder's job, built in.
    #[serde(default)]
    pub mirror: bool,
    /// The Windows output the copy plays on (`None`: the Windows default device).
    #[serde(default)]
    pub mirror_output: Option<String>,
    /// Windows audio only: open the output and the microphone in WASAPI exclusive mode, at the
    /// device's own period (about 3 ms on USB microphones) instead of the Windows mixer's
    /// 10 ms. Other apps go quiet on those devices while it is on.
    #[serde(default)]
    pub exclusive: bool,
    /// Windows audio only: the lowest delay that leaves other apps' sound playing. The output is
    /// shared at its driver's smallest period with one period waiting, and the microphone alone is
    /// held exclusively (its own period, about 3 ms on USB). `exclusive` wins when both are on.
    #[serde(default)]
    pub low_shared: bool,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioStatus {
    #[serde(flatten)]
    pub config: AudioConfig,
    pub running: bool,
    pub actual_host: String,
    pub actual_output: String,
    pub actual_input: Option<String>,
    pub actual_rate: u32,
    pub actual_buffer: u32,
    pub latency_ms: f32,
    pub input_channels: u16,
    pub error: Option<String>,
    pub note: Option<String>,
    /// The recording input stopped by itself (unplugged, driver error) and was closed; the
    /// output keeps playing. Cleared when an input opens again or the devices are chosen again.
    pub input_error: Option<String>,
    pub asio_compiled: bool,
    /// Output that could not be opened or a driver that blocks the configured output.
    pub unavailable_output: Option<String>,
    /// Input starvation and capture discontinuities reported since the input opened.
    pub input_underruns: u32,
    /// Times input piled up beyond the jitter buffer (the output stalled) and was skipped.
    pub input_overruns: u32,
    /// Clock difference of the input against the output in ppm, as followed by the jitter
    /// buffer (0 for one device; up to a few hundred for separate ones).
    pub input_drift_ppm: f32,
    /// Times the output was reopened by itself after the device or driver stopped it (or the
    /// audio callback crashed) since the app started. The last reason is in `note`.
    pub restarts: u32,
    /// The Windows output the master is copied to (Send to Windows audio), while that runs.
    pub mirror_active: Option<String>,
    /// The buffer sizes the output's driver accepts (frames, smallest and largest), when it says.
    /// An ASIO driver with one size only (UA's Apollo driver: the size set in UA Console) gives the
    /// same number twice: that size can only be changed in the driver's own panel.
    pub buffer_min: Option<u32>,
    pub buffer_max: Option<u32>,
    /// The output runs in WASAPI exclusive mode (the low-latency switch took effect).
    pub exclusive_active: bool,
    /// The recording input runs in WASAPI exclusive mode.
    pub input_exclusive: bool,
    /// The output is shared with other apps at the low delay (`low_shared` took effect).
    pub low_active: bool,
    /// The recording input runs at its own short period while other apps can use it too.
    pub input_low: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct HostInfo {
    pub id: String,
    pub name: String,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct DeviceList {
    pub outputs: Vec<String>,
    pub inputs: Vec<String>,
}

pub fn asio_compiled() -> bool {
    cfg!(all(windows, feature = "asio"))
}

fn dev_name(d: &cpal::Device) -> Option<String> {
    d.description().ok().map(|x| x.name().to_string())
}

fn host_key(id: cpal::HostId) -> String {
    id.name().to_ascii_lowercase()
}

pub fn hosts() -> Vec<HostInfo> {
    cpal::available_hosts().into_iter().map(|h| HostInfo { id: host_key(h), name: h.name().to_string() }).collect()
}

/// Hosts whose server owns the sample rate and period (JACK, PipeWire's JACK
/// library): a stream must use them as they are.
fn host_fixes_format(id: cpal::HostId) -> bool {
    id.name().eq_ignore_ascii_case("jack")
}

fn no_output(host: &cpal::Host) -> String {
    if host_fixes_format(host.id()) {
        "JACK is not running. Start JACK (or install PipeWire's JACK support), or choose ALSA.".into()
    } else {
        "no output device".into()
    }
}

fn pick_host(want: &str) -> (cpal::Host, Option<String>) {
    if !want.is_empty() {
        for id in cpal::available_hosts() {
            if host_key(id) == want {
                match cpal::host_from_id(id) {
                    Ok(h) => return (h, None),
                    Err(e) => {
                        return (
                            cpal::default_host(),
                            Some(format!("{want} is unavailable ({e}); using {} instead.", cpal::default_host().id().name())),
                        )
                    }
                }
            }
        }
        let note = if want == "asio" && !asio_compiled() {
            "This Infinite Audios build has no ASIO host. Using the system audio instead — install a release build with ASIO.".to_string()
        } else {
            format!("Audio host \"{want}\" is not available here; using {}.", cpal::default_host().id().name())
        };
        return (cpal::default_host(), Some(note));
    }
    (cpal::default_host(), None)
}

pub fn devices(host: &str) -> DeviceList {
    if host == "asio" && asio_compiled() {
        let names = asio::driver_names();
        // An ASIO selection is duplex. The channel counts are only known once
        // the selected driver has started.
        return DeviceList { inputs: Vec::new(), outputs: names };
    }
    if host == "asio" {
        return DeviceList::default();
    }
    let (h, _) = pick_host(host);
    let name = |d: cpal::Device| dev_name(&d);
    DeviceList {
        outputs: h.output_devices().map(|it| it.filter_map(name).collect()).unwrap_or_default(),
        inputs: h.input_devices().map(|it| it.filter_map(name).collect()).unwrap_or_default(),
    }
}

fn is_focusrite_usb(name: &str) -> bool {
    name.eq_ignore_ascii_case(asio::FOCUSRITE_USB)
}

fn focusrite_unavailable(cfg: &AudioConfig) -> AudioStatus {
    AudioStatus {
        config: cfg.clone(),
        asio_compiled: asio_compiled(),
        unavailable_output: Some(asio::FOCUSRITE_USB.into()),
        ..Default::default()
    }
}

/// The Windows build patches cpal (scripts/patch-cpal-asio.py) so its ASIO iterator starts only
/// the driver named in INFINITE_ASIO_ONLY instead of every driver listed before it.
const CPAL_PICKS_ONE: bool = option_env!("INFINITE_CPAL_PATCHED").is_some();

/// With the patched cpal, the one ASIO driver an open starts: the wanted one, or for "Default"
/// the first driver that is not the Focusrite one or a link between apps (unless that is all
/// there is). `open_checked` goes through `auto_drivers` first, so this is only its last resort.
fn asio_pick(wanted: Option<&str>, drivers: &[String]) -> Option<String> {
    match wanted {
        Some(name) => drivers.iter().find(|d| d.eq_ignore_ascii_case(name)).cloned(),
        None => {
            let safe = || drivers.iter().filter(|d| !is_focusrite_usb(d));
            safe().find(|d| !app_link_asio(d)).or_else(|| safe().next()).or(drivers.first()).cloned()
        }
    }
}

fn check_asio_output(cfg: &AudioConfig, drivers: &[String], present: impl FnOnce() -> Option<bool>) -> Option<AudioStatus> {
    check_asio_output_with(cfg, drivers, CPAL_PICKS_ONE, present)
}

fn check_asio_output_with(
    cfg: &AudioConfig,
    drivers: &[String],
    picks_one: bool,
    present: impl FnOnce() -> Option<bool>,
) -> Option<AudioStatus> {
    if picks_one {
        let wanted = cfg.output.as_deref().filter(|name| !name.is_empty());
        // only the picked driver is started, so a Focusrite elsewhere in the list is never touched
        let Some(pick) = asio_pick(wanted, drivers) else {
            return Some(AudioStatus {
                config: cfg.clone(),
                asio_compiled: asio_compiled(),
                unavailable_output: Some(wanted.unwrap_or("ASIO").into()),
                ..Default::default()
            });
        };
        if is_focusrite_usb(&pick) && present() != Some(true) {
            return Some(focusrite_unavailable(cfg));
        }
        return None;
    }
    let wanted = cfg.output.as_deref().filter(|name| !name.is_empty());
    // CPAL's iterator initializes drivers one by one, in the registry's order, until it reaches the
    // wanted one (or the first, for "Default"). A Focusrite driver is only dangerous when that walk
    // would load it while its USB interface is not confirmed present: it is the wanted driver, or it
    // sits before it in the list (or the wanted one is missing and the walk would go through all).
    // Any other ASIO driver (ASIO4ALL, FlexASIO, Voicemeeter...) that comes before it opens normally.
    let focus = drivers.iter().position(|name| is_focusrite_usb(name));
    let target = match wanted {
        Some(name) => drivers.iter().position(|d| d.eq_ignore_ascii_case(name)),
        None => (!drivers.is_empty()).then_some(0),
    };
    let probes_focusrite = wanted.is_some_and(is_focusrite_usb) || focus.is_some_and(|f| target.is_none_or(|t| f <= t));
    if probes_focusrite && present() != Some(true) {
        return Some(focusrite_unavailable(cfg));
    }
    if wanted.map_or(drivers.is_empty(), |name| !drivers.iter().any(|d| d.eq_ignore_ascii_case(name))) {
        return Some(AudioStatus {
            config: cfg.clone(),
            asio_compiled: asio_compiled(),
            unavailable_output: Some(wanted.unwrap_or("ASIO").into()),
            ..Default::default()
        });
    }
    None
}

/// ASIO drivers that are not an interface of their own (they sit on top of Windows audio): never
/// picked by themselves when the chosen interface is missing.
fn generic_asio(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    ["asio4all", "flexasio", "realtek", "voicemeeter", "generic low latency", "asio2wasapi", "fl studio asio", "asio link"]
        .iter()
        .any(|g| n.contains(g))
}

/// ASIO drivers that pass sound to another program and reach no speaker (Blue Cat's Connector):
/// only used when chosen by name.
fn app_link_asio(name: &str) -> bool {
    name.to_ascii_lowercase().contains("bc connector")
}

/// The drivers to try, best first, when none is chosen by name: the interface that is plugged in,
/// then the other makers' drivers (they stay installed after the interface is gone), then the
/// wrappers over Windows audio, which add delay. A Focusrite USB driver is left out unless its
/// interface is present.
fn auto_drivers(drivers: &[String], present: impl Fn(&str) -> Option<bool>) -> Vec<String> {
    let mut ranked: Vec<(u8, &String)> = drivers
        .iter()
        .filter(|d| !app_link_asio(d))
        .filter_map(|d| match present(d) {
            _ if generic_asio(d) => Some((2, d)),
            Some(true) => Some((0, d)),
            _ if is_focusrite_usb(d) => None,
            _ => Some((1, d)),
        })
        .collect();
    ranked.sort_by_key(|r| r.0); // stable: the registry's order within a rank
    ranked.into_iter().map(|r| r.1.clone()).collect()
}

/// Opens the configured output; when that interface is not there (unplugged, another one plugged
/// in instead), the other ASIO interfaces are tried in turn, then Windows audio, so the app picks up
/// whatever is connected by itself. The saved choice is kept: the next open tries it first again.
fn open_checked(engine: &Arc<Engine>, cfg: &AudioConfig, want_input: bool, restarts: u32) -> (Option<Running>, AudioStatus) {
    // no driver picked yet (a new install): an audio interface with its own ASIO driver is found
    // and used by itself, like a DAW set up for it; nothing found, or it won't start → Windows audio
    if cfg.host.is_empty() && asio_compiled() && CPAL_PICKS_ONE {
        let iface = auto_drivers(&asio::driver_names(), asio::interface_present).into_iter().find(|d| !generic_asio(d));
        if let Some(d) = iface {
            let c = AudioConfig { host: "asio".into(), output: Some(d), input: None, ..cfg.clone() };
            let r = open_checked_one(engine, &c, want_input, restarts);
            if r.0.is_some() {
                return r;
            }
        }
    }
    let named = cfg.output.as_deref().is_some_and(|o| !o.is_empty());
    // ASIO with "Default": the interface that is plugged in, not the first name in the registry
    // (alphabetically ASIO4ALL, which plays through Windows audio and so plays late)
    if cfg.host == "asio" && !named && asio_compiled() && CPAL_PICKS_ONE {
        for d in auto_drivers(&asio::driver_names(), asio::interface_present) {
            let c = AudioConfig { output: Some(d), ..cfg.clone() };
            let (run, st) = open_checked_one(engine, &c, want_input, restarts);
            if run.is_some() {
                // the choice stays "Default"; `actual_output` names the driver it found
                return (run, AudioStatus { config: cfg.clone(), ..st });
            }
        }
    }
    let first = open_checked_one(engine, cfg, want_input, restarts);
    if first.0.is_some() || cfg.host != "asio" || !asio_compiled() {
        return first;
    }
    let was = cfg.output.clone().filter(|o| !o.is_empty()).unwrap_or_else(|| "ASIO".into());
    let found = |run: (Option<Running>, AudioStatus), now: &str| {
        let (run, mut st) = run;
        st.note = Some(format!("{was} is not connected, so {now} is playing instead. Plug it back in and pick it in Settings › Audio."));
        (run, st)
    };
    // the patched cpal starts only the driver asked for, so trying another one is safe
    // ("Default" has tried them all above)
    if CPAL_PICKS_ONE && named {
        for d in auto_drivers(&asio::driver_names(), asio::interface_present) {
            if d.eq_ignore_ascii_case(&was) || generic_asio(&d) {
                continue;
            }
            let c = AudioConfig { output: Some(d.clone()), input: None, ..cfg.clone() };
            let r = open_checked_one(engine, &c, want_input, restarts);
            if r.0.is_some() {
                return found(r, &d);
            }
        }
    }
    let c = AudioConfig { host: "wasapi".into(), output: None, input: None, sample_rate: None, buffer_size: None, ..cfg.clone() };
    let r = open_checked_one(engine, &c, want_input, restarts);
    if r.0.is_some() {
        return found(r, "Windows audio");
    }
    first
}

fn open_checked_one(engine: &Arc<Engine>, cfg: &AudioConfig, want_input: bool, restarts: u32) -> (Option<Running>, AudioStatus) {
    if cfg.host == "asio" && asio_compiled() {
        if let Some(st) = check_asio_output(cfg, &asio::driver_names(), asio::focusrite_usb_present) {
            return (None, AudioStatus { restarts, ..st });
        }
    }
    match open(engine, cfg, want_input) {
        Ok((run, st)) => (Some(run), AudioStatus { restarts, ..st }),
        Err(error) => {
            let (error, unavailable_output) = match error {
                OpenError::Failed(error) => (error, None),
                OpenError::OutputUnavailable(name, error) => (error, Some(name)),
            };
            (
                None,
                AudioStatus {
                    config: cfg.clone(),
                    error: Some(error),
                    asio_compiled: asio_compiled(),
                    unavailable_output,
                    restarts,
                    ..Default::default()
                },
            )
        }
    }
}

/// Field order is drop order: the output stops before the input it reads from.
/// A stream held open: one of cpal's, or (Windows) one of this crate's own WASAPI streams
/// (exclusive, or a microphone shared with Windows converting its rate), already running once
/// built. Dropping it stops the device.
enum Held {
    Cpal(cpal::Stream),
    #[cfg(windows)]
    Win {
        /// Held: dropping it stops the device.
        #[allow(dead_code)]
        stream: wasapi_excl::Stream,
        mode: wasapi_excl::Mode,
    },
}

impl Held {
    fn play(&self) -> Result<(), String> {
        match self {
            Held::Cpal(s) => s.play().map_err(|e| e.to_string()),
            #[cfg(windows)]
            Held::Win { .. } => Ok(()),
        }
    }

    fn exclusive(&self) -> bool {
        match self {
            Held::Cpal(_) => false,
            #[cfg(windows)]
            Held::Win { mode, .. } => *mode == wasapi_excl::Mode::Exclusive,
        }
    }

    /// Shared with other apps at the device's own short period.
    fn low(&self) -> bool {
        match self {
            Held::Cpal(_) => false,
            #[cfg(windows)]
            Held::Win { mode, .. } => *mode == wasapi_excl::Mode::Low,
        }
    }
}

struct Running {
    _out: Held,
    /// Send to Windows audio: the WASAPI stream the master's copy plays on (dropped with the output).
    _mirror: Option<cpal::Stream>,
    inp: Option<Held>,
    /// An input is feeding the output (an on-demand stream, or ASIO's own inputs).
    input_open: bool,
    asio: bool,
    host: cpal::Host,
    rate: u32,
    buffer: cpal::BufferSize,
    error: Arc<std::sync::Mutex<Option<String>>>,
    /// The input stream's error, kept apart so a lost microphone never hides (or fakes) a
    /// lost output.
    in_error: Arc<std::sync::Mutex<Option<String>>>,
    /// Hands a new input (or none) to the output callback.
    swap: rtrb::Producer<Option<InputSet>>,
    /// Inputs the output callback let go of, freed here and not on the audio thread.
    trash: rtrb::Consumer<InputSet>,
    probe_tx: rtrb::Producer<Box<Probe>>,
    probe_back: rtrb::Consumer<Box<Probe>>,
    /// `recOffsetMs` as f32 bits, read by the output callback.
    offset_ms: Arc<AtomicU32>,
    stats: Arc<IoStats>,
    /// Set by the output callback when the engine panicked in it; it plays silence after that.
    crashed: Arc<AtomicBool>,
}

/// The real devices, through cpal.
struct Cpal;

impl Backend for Cpal {
    type Dev = Running;
    fn open(&mut self, engine: &Arc<Engine>, cfg: &AudioConfig, want_input: bool, restarts: u32) -> (Option<Running>, AudioStatus) {
        open_checked(engine, cfg, want_input, restarts)
    }
    fn focusrite_present(&self) -> Option<bool> {
        asio::focusrite_usb_present()
    }
    fn output_listed(&self, cfg: &AudioConfig) -> bool {
        output_listed(cfg)
    }
}

/// Whether the output `cfg` names is listed right now, without opening anything (ASIO: the
/// driver is registered and, for a Focusrite, its USB device is present).
fn output_listed(cfg: &AudioConfig) -> bool {
    if cfg.host == "asio" && asio_compiled() {
        return check_asio_output(cfg, &asio::driver_names(), asio::focusrite_usb_present).is_none();
    }
    let (host, _) = pick_host(&cfg.host);
    match cfg.output.as_deref().filter(|n| !n.is_empty()) {
        Some(name) => find(host.output_devices(), name).is_some(),
        None => host.default_output_device().is_some(),
    }
}

impl Device for Running {
    /// Why the output stream is gone for good, if it is: a stream error reported by the driver
    /// (cpal ends the stream after one) or a crash in the callback. Input errors are not
    /// fatal here: the output keeps playing without the microphone.
    fn failure(&self) -> Option<String> {
        let err = self.error.lock().ok().and_then(|g| g.clone());
        output_failure(self.crashed.load(Relaxed), err.as_deref())
    }

    fn input_failure(&self) -> Option<String> {
        // ASIO inputs share the output's driver: its failure is the output's
        if self.asio || self.inp.is_none() {
            return None;
        }
        self.in_error.lock().ok().and_then(|g| g.clone())
    }

    fn asio(&self) -> bool {
        self.asio
    }

    fn input_open(&self) -> bool {
        self.input_open
    }

    fn set_offset(&self, ms: f32) {
        self.offset_ms.store(ms.to_bits(), Relaxed);
    }

    fn start_probe(&mut self, job: Box<Probe>) -> Result<(), String> {
        self.probe_tx.push(job).map_err(|_| "A measurement is already running.".to_string())
    }

    fn probe_result(&mut self, id: u64) -> Option<Box<Probe>> {
        // results of an earlier, abandoned measurement are dropped here
        while let Ok(p) = self.probe_back.pop() {
            if p.id == id {
                return Some(p);
            }
        }
        None
    }

    fn read_stats(&self, st: &mut AudioStatus) {
        // the buffer the driver really calls back with (ASIO and Windows audio may run at a size
        // other than the one asked for, or a different one than the driver reports)
        let block = OUT_BLOCK.load(Relaxed);
        if st.running && block > 0 {
            st.actual_buffer = block;
            if st.actual_rate > 0 {
                st.latency_ms = block as f32 / st.actual_rate as f32 * 1000.0;
            }
        }
        st.input_underruns = self.stats.underruns.load(Relaxed).saturating_add(self.stats.capture_xruns.load(Relaxed));
        st.input_overruns = self.stats.overruns.load(Relaxed);
        st.input_drift_ppm = f32::from_bits(self.stats.drift_ppm.load(Relaxed));
    }

    fn collect_garbage(&mut self) {
        while self.trash.pop().is_ok() {}
    }

    fn set_input(&mut self, on: bool, cfg: &AudioConfig, st: &mut AudioStatus) {
        if self.asio || on == self.inp.is_some() {
            return; // ASIO inputs live on the output's driver and are always open
        }
        // a dead input's error goes with it
        if let Ok(mut g) = self.in_error.lock() {
            *g = None;
        }
        if !on {
            let _ = self.swap.push(None);
            self.inp = None;
            self.input_open = false;
            st.actual_input = None;
            st.input_channels = 0;
            st.input_exclusive = false;
            st.input_low = false;
            return;
        }
        let mut note = None;
        let opened = open_any_input(
            &self.host,
            cfg.input.as_deref(),
            cfg,
            self.rate,
            self.buffer,
            self.in_error.clone(),
            self.stats.clone(),
            &mut note,
        );
        if note.is_some() {
            st.note = note;
        }
        match opened {
            Ok(Some(o)) => {
                st.input_exclusive = o.stream.exclusive();
                st.input_low = o.stream.low();
                if self.swap.push(Some(o.side)).is_err() {
                    st.note = Some("Recording input could not start (the output is not running).".into());
                    return;
                }
                self.stats.reset();
                if let Err(e) = o.stream.play() {
                    st.note = Some(format!("Recording input could not start ({e})."));
                }
                self.inp = Some(o.stream);
                self.input_open = true;
                st.actual_input = o.name;
                st.input_channels = o.channels;
            }
            Ok(None) => {}
            Err(e) => st.note = Some(format!("Recording input could not open ({e}). Playback works.")),
        }
    }
}

const MAX_CALLBACK: usize = 8192;
/// Most input channels captured at once, one lane each (an Apollo Twin has 10).
const MAX_LANES: usize = 16;

fn find(devs: Result<impl Iterator<Item = cpal::Device>, cpal::Error>, name: &str) -> Option<cpal::Device> {
    devs.ok()?.find(|d| dev_name(d).map(|n| n == name).unwrap_or(false))
}

struct OpenedInput {
    stream: Held,
    side: InputSet,
    name: Option<String>,
    channels: u16,
}

enum OpenError {
    Failed(String),
    OutputUnavailable(String, String),
}

impl From<String> for OpenError {
    fn from(error: String) -> Self {
        Self::Failed(error)
    }
}

/// Builds (does not start) the input stream. `name`: `None` = the system default,
/// `Some("")` = no input.
fn open_input(
    host: &cpal::Host,
    name: Option<&str>,
    cfg: &AudioConfig,
    rate: u32,
    buffer: cpal::BufferSize,
    err: Arc<std::sync::Mutex<Option<String>>>,
    stats: Arc<IoStats>,
) -> Result<Option<OpenedInput>, String> {
    let dev = match name {
        Some("") => return Ok(None),
        Some(n) => find(host.input_devices(), n),
        None => host.default_input_device(),
    };
    let Some(d) = dev else { return Ok(None) };
    // Windows audio captures only at the microphone's own rate (cpal asks for exactly the engine's):
    // a mic at another rate (a 48 kHz-only USB mic while the output runs at 44.1 kHz) is opened
    // with Windows converting its rate instead of failing.
    #[cfg(windows)]
    if host.id().name().eq_ignore_ascii_case("wasapi") {
        let own = d.default_input_config().ok().map(|c| c.sample_rate());
        if own.is_some_and(|r| r != rate) {
            let name = dev_name(&d);
            return open_win_input(name.as_deref(), cfg, rate, 0, wasapi_excl::Mode::Converted, err, stats);
        }
    }
    build_device_input(&d, cfg, rate, buffer, err, stats, host.id().name()).map(Some)
}

fn capture_buffer_size(host: &str, buffer: cpal::BufferSize, rate: u32) -> cpal::BufferSize {
    if !host.eq_ignore_ascii_case("wasapi") {
        return buffer;
    }
    // In shared-mode WASAPI this is the endpoint queue capacity. Windows still
    // delivers packets at its device period. Allow several periods to accumulate
    // if the capture thread wakes late, before Windows has to discard frames.
    let min_frames = rate.div_ceil(20);
    let requested = match buffer {
        cpal::BufferSize::Default => 0,
        cpal::BufferSize::Fixed(frames) => frames,
    };
    cpal::BufferSize::Fixed(requested.max(min_frames))
}

fn build_device_input(
    d: &cpal::Device,
    cfg: &AudioConfig,
    rate: u32,
    buffer: cpal::BufferSize,
    err: Arc<std::sync::Mutex<Option<String>>>,
    stats: Arc<IoStats>,
    host: &str,
) -> Result<OpenedInput, String> {
    let ic = d.default_input_config().map_err(|e| e.to_string())?;
    let ich = ic.channels().max(1);
    let buffer = capture_buffer_size(host, buffer, rate);
    let isc = cpal::StreamConfig { channels: ich, sample_rate: rate, buffer_size: buffer };
    // Every channel of the device is captured on its own lane (up to MAX_LANES), so each mixer
    // insert can pick its own input (FL Studio's Input selector). The Settings "input channel"
    // is the lane used when the armed insert picked none.
    let lanes_n = (ich as usize).min(MAX_LANES);
    let primary = (cfg.input_channel.unwrap_or(0) as usize).min(lanes_n - 1);
    let periods = if host.eq_ignore_ascii_case("asio") { 1 } else { 2 };
    let mut captures = Vec::with_capacity(lanes_n);
    let mut lanes = Vec::with_capacity(lanes_n);
    for _ in 0..lanes_n {
        let (tx, rx) = rtrb::RingBuffer::new(rate as usize);
        let clock = Arc::new(InClock::new(host));
        captures.push(InputCapture::new(tx, clock.clone(), rate));
        lanes.push(InputSide { ring: rx, clock, jb: JitterBuf::new(rate, periods) });
    }
    let stream = build_input(d, &isc, ic.sample_format(), err, captures, stats)?;
    let bufs = (0..lanes_n).map(|_| vec![0f32; MAX_CALLBACK]).collect();
    let set = InputSet { lanes, bufs, primary, spare_stats: Arc::new(IoStats::default()) };
    Ok(OpenedInput { stream: Held::Cpal(stream), side: set, name: dev_name(d), channels: ich })
}

fn open(engine: &Arc<Engine>, cfg: &AudioConfig, want_input: bool) -> Result<(Running, AudioStatus), OpenError> {
    let (host, mut note) = pick_host(&cfg.host);
    let is_asio = host.id().name().eq_ignore_ascii_case("asio");
    let mut unavailable_output = None;
    let wanted = cfg.output.as_deref().filter(|s| !s.is_empty());
    // The ASIO iterator keeps the last driver alive. Keep it until both
    // streams have acquired that driver, so opening duplex only initializes once.
    let (out_dev, _asio_driver) = if is_asio {
        if CPAL_PICKS_ONE {
            // tell the patched cpal to start this driver alone (the input, on the same driver, follows)
            if let Some(pick) = asio_pick(wanted, &asio::driver_names()) {
                std::env::set_var("INFINITE_ASIO_ONLY", pick);
            }
        }
        let mut drivers = host.output_devices().map_err(|e| e.to_string())?;
        let device = match wanted {
            Some(name) => drivers.find(|d| dev_name(d).is_some_and(|n| n.eq_ignore_ascii_case(name))),
            None => drivers.next(),
        };
        let device = device.ok_or_else(|| {
            OpenError::OutputUnavailable(wanted.unwrap_or("ASIO").into(), format!("ASIO could not open {}.", wanted.unwrap_or("an output")))
        })?;
        (device, Some(drivers))
    } else {
        (
            match wanted {
                Some(n) => match find(host.output_devices(), n) {
                    Some(d) => d,
                    None => {
                        unavailable_output = Some(n.into());
                        note = Some(format!("Output \"{n}\" is gone; using the default device."));
                        host.default_output_device().ok_or_else(|| OpenError::OutputUnavailable(n.into(), no_output(&host)))?
                    }
                },
                None => host.default_output_device().ok_or_else(|| no_output(&host))?,
            },
            None,
        )
    };
    let out_name = dev_name(&out_dev).unwrap_or_default();
    let def = out_dev.default_output_config().map_err(|e| format!("{out_name}: {e}"))?;
    let channels = def.channels().max(1);
    let fmt = def.sample_format();
    let server_fixed = host_fixes_format(host.id());
    let rate = if server_fixed { def.sample_rate() } else { cfg.sample_rate.unwrap_or(def.sample_rate()) };
    if server_fixed && (cfg.sample_rate.is_some_and(|r| r != rate) || cfg.buffer_size.is_some()) && note.is_none() {
        note = Some(format!("{} sets the sample rate and buffer size; change them in its own settings.", host.id().name()));
    }
    // a server's period is the one size its callbacks come in: ask for exactly that
    let want_buffer = if server_fixed { Some(0) } else { cfg.buffer_size };
    let is_asio = host.id().name().eq_ignore_ascii_case("asio");
    // ASIO: a driver that takes one size only (UA's Apollo driver: the size set in UA Console)
    // runs at that size: asking it for another (64 while UA Console was at 32) took the whole
    // app down. A driver that reports a range gets the chosen size, kept inside its range.
    let range = match def.buffer_size() {
        cpal::SupportedBufferSize::Range { min, max } if *min > 0 && max >= min => Some((*min, *max)),
        _ => None,
    };
    let asio_one_size = is_asio && range.is_none_or(|(a, b)| a == b);
    if asio_one_size && cfg.buffer_size.is_some() && note.is_none() {
        note = Some("This ASIO driver runs at the size set in its own panel (UA Console for an Apollo).".into());
    }
    let buffer = match (want_buffer, def.buffer_size()) {
        (Some(_), _) if asio_one_size => cpal::BufferSize::Default,
        (Some(b), cpal::SupportedBufferSize::Range { min, max }) => cpal::BufferSize::Fixed(b.clamp(*min, *max)),
        (Some(_), _) if server_fixed => cpal::BufferSize::Default,
        (Some(b), _) => cpal::BufferSize::Fixed(b),
        _ => cpal::BufferSize::Default,
    };
    let sc = cpal::StreamConfig { channels, sample_rate: rate, buffer_size: buffer };
    OUT_BLOCK.store(0, Relaxed);
    // (only Windows' own low-delay modes, below, change these)
    #[cfg_attr(not(windows), allow(unused_mut))]
    let (mut rate, mut buffer, mut range) = (rate, buffer, range);
    #[cfg_attr(not(windows), allow(unused_mut))]
    let mut nominal = match buffer {
        cpal::BufferSize::Fixed(b) => b,
        // the ASIO driver's own size: what was asked for is the best guess of what it runs at
        _ if is_asio => range.filter(|r| r.0 == r.1).map(|r| r.0).or(want_buffer.filter(|&b| b > 0)).unwrap_or(512),
        _ => 512,
    };
    let host_name = host.id().name().to_string();
    // input and output timestamps share the system clock here (QPC, mach time), so the
    // round trip is measured from them; elsewhere per-stream clocks are not comparable
    let shared_clock = ["wasapi", "coreaudio"].iter().any(|h| host_name.eq_ignore_ascii_case(h));

    let error = Arc::new(std::sync::Mutex::new(None::<String>));
    let in_error = Arc::new(std::sync::Mutex::new(None::<String>));
    let (mut swap_tx, swap_rx) = rtrb::RingBuffer::<Option<InputSet>>::new(16);
    let (trash_tx, trash_rx) = rtrb::RingBuffer::<InputSet>::new(16);
    let (probe_tx, probe_rx) = rtrb::RingBuffer::<Box<Probe>>::new(1);
    let (back_tx, back_rx) = rtrb::RingBuffer::<Box<Probe>>::new(4);
    let offset_ms = Arc::new(AtomicU32::new(cfg.rec_offset_ms.unwrap_or(0.0).to_bits()));
    let stats = Arc::new(IoStats::default());
    let crashed = Arc::new(AtomicBool::new(false));
    let mut wires = Some(OutWires {
        shared: engine.shared(),
        swap: swap_rx,
        trash: trash_tx,
        probe: probe_rx,
        back: back_tx,
        offset_ms: offset_ms.clone(),
        stats: stats.clone(),
        shared_clock,
        buffer: nominal,
        crashed: crashed.clone(),
        mirror: None,
    });

    // ---- Windows' two low-delay modes: exclusive, or shared with other apps. The output opens first:
    // it settles the rate the engine and the microphone run at. Refused (device busy, format, policy):
    // the normal shared stream.
    #[cfg(windows)]
    let own_mode = own_output_mode(cfg, &host_name);
    #[cfg(windows)]
    let excl_out = if let Some(mode) = own_mode {
        // exclusive mode does not convert rates and the engine runs at one: with no rate chosen, the
        // output follows the microphone's (a USB mic that only takes 48 kHz then opens exclusive too)
        // (sharing, the output runs at the rate Windows gave it, whatever the microphone's)
        let want_rate = cfg.sample_rate.or_else(|| match (mode, cfg.input.as_deref()) {
            (wasapi_excl::Mode::Low, _) | (_, Some("")) => None,
            (_, name) => wasapi_excl::input_rate(name),
        });
        let opened = wasapi_excl::open_output(Some(&out_name), want_rate, cfg.buffer_size.unwrap_or(0), mode, error.clone(), |info| {
            let mut w = wires.take().expect("the output wires are taken once");
            w.buffer = info.period;
            let mut rt = start_rt(engine, info.rate as f32, (info.period as usize).clamp(64, 2048), &mut w);
            rt.set_instant_start(Some(0.7));
            excl_render(info, mode == wasapi_excl::Mode::Low, rt, w)
        });
        match opened {
            Ok((stream, info)) => {
                rate = info.rate;
                nominal = info.period;
                buffer = cpal::BufferSize::Fixed(info.period);
                range = Some((info.min_period, info.max_frames));
                Some(Held::Win { stream, mode })
            }
            Err(e) if wires.is_some() => {
                note = Some(match mode {
                    wasapi_excl::Mode::Low => {
                        format!("The low delay did not start on {out_name} ({e}). It plays at Windows' normal delay.")
                    }
                    _ => format!("Low latency could not take {out_name} ({e}). Playing through the Windows mixer at its 10 ms period."),
                });
                None
            }
            Err(e) => return Err(OpenError::Failed(format!("{out_name}: {e}"))),
        }
    } else {
        None
    };
    #[cfg(not(windows))]
    let excl_out: Option<Held> = None;

    // ---- input (same host). ASIO inputs live on the same driver and cost nothing; elsewhere
    // the mic is opened on demand (and can be opened later without touching the output)
    let input = if is_asio {
        if out_dev.supports_input() {
            // ASIO delivers the input immediately before the matching output callback.
            // ... so an error of theirs is the driver's: it counts as the output's
            build_device_input(&out_dev, cfg, rate, buffer, error.clone(), stats.clone(), &host_name).map(Some)
        } else {
            Ok(None)
        }
    } else if want_input {
        open_any_input(&host, cfg.input.as_deref(), cfg, rate, buffer, in_error.clone(), stats.clone(), &mut note)
    } else {
        Ok(None)
    };
    let mut in_name = None;
    let mut in_ch = 0u16;
    let mut inp: Option<Held> = None;
    match input {
        Ok(Some(o)) => {
            in_name = o.name;
            in_ch = o.channels;
            let _ = swap_tx.push(Some(o.side));
            inp = Some(o.stream);
        }
        Ok(None) => {}
        Err(e) => note = Some(format!("Recording input could not open ({e}). Playback works.")),
    }

    // Send to Windows audio: only while ASIO plays (on WASAPI the DAW is already in the Windows mix)
    let mut mirror_name = None;
    let (mirror_tx, mirror_stream) = if is_asio && cfg.mirror {
        match open_mirror(cfg.mirror_output.as_deref(), rate) {
            Ok((tx, stream, name)) => {
                mirror_name = Some(name);
                (Some(tx), Some(stream))
            }
            Err(e) => {
                note = Some(format!("Send to Windows audio could not start ({e}). ASIO playback works."));
                (None, None)
            }
        }
    } else {
        (None, None)
    };
    let exclusive_active = excl_out.as_ref().is_some_and(Held::exclusive);
    let low_active = excl_out.as_ref().is_some_and(Held::low);
    let out = match (excl_out, wires.take()) {
        (Some(own), _) => own,
        (_, Some(mut wires)) => {
            wires.mirror = mirror_tx;
            let mut rt = start_rt(engine, rate as f32, (nominal as usize).clamp(64, 2048), &mut wires);
            // after Play the music is heard at once, not after the plugin delay compensation
            rt.set_instant_start(Some(0.7));
            Held::Cpal(build_output(&out_dev, &sc, fmt, rt, error.clone(), wires).map_err(|e| format!("{out_name}: {e}"))?)
        }
        _ => return Err(OpenError::Failed(format!("{out_name}: the output could not start"))),
    };
    out.play().map_err(|e| format!("{out_name}: {e}"))?;
    if let Some(s) = &inp {
        if let Err(e) = s.play() {
            note = Some(format!("Recording input could not start ({e})."));
        }
    }
    if let Some(m) = &mirror_stream {
        if let Err(e) = m.play() {
            note = Some(format!("Send to Windows audio could not start ({e}). ASIO playback works."));
            mirror_name = None;
        }
    }
    let input_open = inp.is_some();
    let input_exclusive = inp.as_ref().is_some_and(Held::exclusive);
    let input_low = inp.as_ref().is_some_and(Held::low);
    let status = AudioStatus {
        config: cfg.clone(),
        running: true,
        actual_host: host_name,
        actual_output: out_name,
        actual_input: in_name,
        actual_rate: rate,
        actual_buffer: nominal,
        latency_ms: nominal as f32 / rate as f32 * 1000.0,
        input_channels: in_ch,
        error: None,
        note,
        asio_compiled: asio_compiled(),
        unavailable_output,
        mirror_active: mirror_name,
        buffer_min: range.map(|r| r.0),
        buffer_max: range.map(|r| r.1),
        exclusive_active,
        input_exclusive,
        low_active,
        input_low,
        ..Default::default()
    };
    let run = Running {
        _out: out,
        _mirror: mirror_stream,
        inp,
        input_open,
        asio: is_asio,
        host,
        rate,
        buffer,
        error,
        in_error,
        swap: swap_tx,
        trash: trash_rx,
        probe_tx,
        probe_back: back_rx,
        offset_ms,
        stats,
        crashed,
    };
    Ok((run, status))
}

/// Frames in the output's latest callback: the buffer size the driver really runs at.
static OUT_BLOCK: AtomicU32 = AtomicU32::new(0);

// ------------------------------------------------------------------ round trip

/// What an input callback publishes for the output callback (lock-free).
#[derive(Debug)]
struct InClock {
    /// Capture instant (ns on the stream clock, f64 bits) that input frame #0 of this stream
    /// would have had: the newest packet's capture instant minus its position in the input
    /// timeline, including any known missing frames. NaN until the first packet.
    origin: AtomicU64,
    /// Capture → callback delay of the latest packet in frames (hosts without a shared clock).
    lat: AtomicU32,
    /// Frames in the latest packet (the ring must hold one whole packet plus a callback).
    packet: AtomicU32,
    /// The position after the last queued input frame, including known gaps.
    end: AtomicU64,
    /// WASAPI signalled a packet discontinuity. Other backends also report Xrun
    /// for device-wide overloads, which can leave capture data intact.
    wasapi: bool,
    discontinuity: AtomicBool,
}

impl InClock {
    fn new(host: &str) -> Self {
        Self {
            origin: AtomicU64::new(f64::NAN.to_bits()),
            lat: AtomicU32::new(0),
            packet: AtomicU32::new(0),
            end: AtomicU64::new(0),
            wasapi: host.eq_ignore_ascii_case("wasapi"),
            discontinuity: AtomicBool::new(false),
        }
    }

    fn capture_xrun(&self, stats: &IoStats) {
        if self.wasapi {
            self.discontinuity.store(true, Relaxed);
            stats.capture_xruns.fetch_add(1, Relaxed);
        }
    }

    /// Called by the input callback after pushing a packet whose first frame was captured
    /// at `capture_ns`, starting at logical input frame `start`.
    fn publish(&self, capture_ns: f64, start: u64, frames: u64, rate: u32) {
        self.packet.store(frames.min(u32::MAX as u64) as u32, Relaxed);
        self.origin.store((capture_ns - start as f64 * 1e9 / rate as f64).to_bits(), Relaxed);
        self.end.store(start + frames, Release);
    }
}

/// An input stream as the output callback sees it.
struct InputSide {
    ring: rtrb::Consumer<CaptureFrame>,
    clock: Arc<InClock>,
    jb: JitterBuf,
}

/// All the captured channels of the input device, one lane each. Built off the audio thread
/// (the buffers are allocated here), handed to the output callback whole.
struct InputSet {
    lanes: Vec<InputSide>,
    /// One output-callback block per lane, filled every callback so no lane's ring backs up.
    bufs: Vec<Vec<f32>>,
    /// The lane of the Settings input channel: used when no insert picked an input, and the
    /// one whose timing the latency measurement follows.
    primary: usize,
    /// Dropout counters of the lanes other than the primary one (the status counts one lane).
    spare_stats: Arc<IoStats>,
}

/// Which two lanes feed the engine's left and right live input. The armed insert's pick: a mono
/// channel feeds both sides, a stereo pair feeds left and right. No pick: the primary lane.
fn pick_lanes(pick: Option<(u16, bool)>, primary: usize, lanes: usize) -> (usize, usize) {
    let last = lanes.saturating_sub(1);
    match pick {
        Some((ch, true)) => {
            let a = (ch as usize).min(last);
            (a, (a + 1).min(last))
        }
        Some((ch, false)) => {
            let a = (ch as usize).min(last);
            (a, a)
        }
        None => (primary.min(last), primary.min(last)),
    }
}

/// Round trip in frames for one output callback by the fallback rule: what the callback
/// renders now is heard `out` frames later, and the oldest input it consumes was captured
/// `backlog + input` frames ago. Hosts that report no timestamps get one buffer each way.
fn round_trip(out: u32, backlog: u32, input: u32, buffer: u32) -> u32 {
    let out = if out == 0 { buffer } else { out };
    let input = if input == 0 { buffer } else { input };
    out + backlog + input
}

fn frames_of(d: std::time::Duration, rate: u32) -> u32 {
    (d.as_secs_f64() * rate as f64).round().min(u32::MAX as f64) as u32
}

/// One output callback's measurement.
#[derive(Debug, Clone, Copy, PartialEq)]
struct Measure {
    /// Smoothed round trip for display and as a take's provisional alignment.
    shown: u32,
    /// The round trip of the input consumed in this callback, when real input is flowing.
    take: Option<u32>,
}

/// Turns per-callback timing into round trips (frames, no calibration offset).
struct Estimator {
    rate: u32,
    smooth: f64,
    /// Real input has been measured since the input (re)started.
    live: bool,
}

impl Estimator {
    fn new(rate: u32) -> Self {
        Self { rate, smooth: -1.0, live: false }
    }

    /// A new input stream: what was measured before says nothing about it.
    fn restart(&mut self) {
        self.smooth = -1.0;
        self.live = false;
    }

    /// `out_lat`: callback → playback (0 = unknown); `now_ns`: the output callback instant on
    /// the clock the input shares (NaN = not comparable); `pos`: the input frame (fractional)
    /// the jitter buffer plays at this callback's first frame (`None` while it is not
    /// playing real input); `backlog`: frames buffered ahead of it.
    fn step(&mut self, out_lat: u32, frames: u32, now_ns: f64, clock: Option<&InClock>, pos: Option<f64>, backlog: u32) -> Measure {
        let out = if out_lat == 0 { frames } else { out_lat };
        let origin = clock.map_or(f64::NAN, |c| f64::from_bits(c.origin.load(Relaxed)));
        let in_lat = clock.map_or(0, |c| c.lat.load(Relaxed));
        let fallback = round_trip(out, backlog, in_lat, frames);
        let take = match pos {
            None => None, // nothing captured yet, or the jitter buffer is refilling
            Some(_) if origin.is_nan() => None,
            Some(x) => {
                // age at this callback of the input frame played first in it
                let age = (now_ns - origin) * self.rate as f64 / 1e9 - x;
                let ok = age.is_finite() && age > -(self.rate as f64) * 0.002 && age < self.rate as f64;
                Some(if ok { out + age.max(0.0).round() as u32 } else { fallback })
            }
        };
        // the first real measurement replaces whatever was guessed before the input ran
        if take.is_some() && !self.live {
            self.live = true;
            self.smooth = -1.0;
        }
        if take.is_some() || !self.live {
            let raw = take.unwrap_or(fallback) as f64;
            self.smooth = if self.smooth < 0.0 { raw } else { self.smooth * 0.95 + raw * 0.05 };
        }
        Measure { shown: self.smooth.max(0.0).round() as u32, take }
    }
}

/// Round trip plus the calibration offset, never negative.
fn with_offset(frames: u32, offset_ms: f32, rate: u32) -> u32 {
    (frames as f64 + offset_ms as f64 * rate as f64 / 1000.0).round().max(0.0) as u32
}

/// A buffer under- or overrun the driver reported: the stream goes on (cpal recovers it).
fn is_xrun(e: &cpal::Error) -> bool {
    e.kind() == cpal::ErrorKind::Xrun
}

/// Whether the output stream is dead, and why: a crash in its callback, or one of its stream
/// errors (the input's are kept apart).
fn output_failure(crashed: bool, error: Option<&str>) -> Option<String> {
    if crashed {
        return Some("the audio engine crashed in the output callback".into());
    }
    error.map(str::to_string)
}

/// Runs one output callback's work; a panic in it is caught (it must not unwind into the
/// driver: on ALSA it would end cpal's thread, and the stream with it, silently) and marks the
/// stream `crashed`. Returns false when it panicked. Costs nothing unless one happens.
fn guarded(crashed: &AtomicBool, work: impl FnOnce()) -> bool {
    let ok = std::panic::catch_unwind(std::panic::AssertUnwindSafe(work)).is_ok();
    if !ok {
        crashed.store(true, Relaxed);
    }
    ok
}

/// Scales the device output by the program volume (`target`, linear), moving `cur` towards it
/// with a one-pole step of `k` per frame. Allocation-free; a settled unity gain costs nothing.
fn program_volume(l: &mut [f32], r: &mut [f32], cur: &mut f32, target: f32, k: f32) {
    if *cur == target && target == 1.0 {
        return;
    }
    for (a, b) in l.iter_mut().zip(r.iter_mut()) {
        *cur += (target - *cur) * k;
        *a *= *cur;
        *b *= *cur;
    }
    // close enough: snap so the unity shortcut above applies again
    if (*cur - target).abs() < 1e-6 {
        *cur = target;
    }
}

/// Everything the output callback talks to besides the engine.
struct OutWires {
    shared: Arc<wave_engine::rt::Shared>,
    swap: rtrb::Consumer<Option<InputSet>>,
    trash: rtrb::Producer<InputSet>,
    probe: rtrb::Consumer<Box<Probe>>,
    back: rtrb::Producer<Box<Probe>>,
    offset_ms: Arc<AtomicU32>,
    stats: Arc<IoStats>,
    shared_clock: bool,
    buffer: u32,
    crashed: Arc<AtomicBool>,
    /// Send to Windows audio: the master, interleaved stereo, for the WASAPI copy (None: off).
    mirror: Option<rtrb::Producer<f32>>,
}

/// The engine's render for a new output stream. Making it gives the engine a fresh `Shared` (the
/// main volume, the recording input's channel and mute, the xrun count...), so the wires take that
/// one: the copy they held before belongs to the stream that is going away, and the main volume
/// knob moved nothing while the output read it.
fn start_rt(engine: &Engine, rate: f32, max_block: usize, w: &mut OutWires) -> wave_engine::Rt {
    let rt = engine.create_rt(rate, max_block);
    w.shared = engine.shared();
    rt
}

/// The low-latency switch is on and the host is Windows audio (ASIO is low latency already).
#[cfg(windows)]
fn exclusive_wanted(cfg: &AudioConfig, host: &str) -> bool {
    cfg.exclusive && host.eq_ignore_ascii_case("wasapi")
}

/// The output mode of this crate's own WASAPI thread the settings ask for (`None`: cpal's normal
/// shared stream). ASIO is low latency already.
#[cfg(windows)]
fn own_output_mode(cfg: &AudioConfig, host: &str) -> Option<wasapi_excl::Mode> {
    if exclusive_wanted(cfg, host) {
        Some(wasapi_excl::Mode::Exclusive)
    } else if cfg.low_shared && host.eq_ignore_ascii_case("wasapi") {
        Some(wasapi_excl::Mode::Low)
    } else {
        None
    }
}

/// Opens the recording input: at the low delay when one of the two switches is on (falling back
/// to normal shared mode, with `note` saying so), else through cpal.
#[allow(clippy::too_many_arguments)]
fn open_any_input(
    host: &cpal::Host,
    name: Option<&str>,
    cfg: &AudioConfig,
    rate: u32,
    buffer: cpal::BufferSize,
    err: Arc<std::sync::Mutex<Option<String>>>,
    stats: Arc<IoStats>,
    note: &mut Option<String>,
) -> Result<Option<OpenedInput>, String> {
    #[cfg(windows)]
    if let Some(mode) = own_output_mode(cfg, host.id().name()) {
        let want = match buffer {
            cpal::BufferSize::Fixed(b) => b,
            cpal::BufferSize::Default => 0,
        };
        // sharing: the output's period may be Windows' 10 ms, the microphone still runs at its own
        // smallest; one whose driver shares short periods (many built-in ones) stays open to other apps
        let low = mode == wasapi_excl::Mode::Low;
        let want = if low { 0 } else { want };
        if low {
            if let Ok(o) = open_win_input(name, cfg, rate, want, wasapi_excl::Mode::Low, err.clone(), stats.clone()) {
                return Ok(o);
            }
        }
        match open_win_input(name, cfg, rate, want, wasapi_excl::Mode::Exclusive, err.clone(), stats.clone()) {
            Ok(o) => return Ok(o),
            Err(e) => {
                // exclusive mode does not convert rates: say which rate the two devices can share
                let fix = match wasapi_excl::input_rate(name) {
                    Some(r) if r != rate => format!(
                        " The microphone runs at {r} Hz and the output at {rate} Hz: set the output to {r} Hz too (Windows Sound settings, or the interface's own panel)."
                    ),
                    _ => String::new(),
                };
                return match open_input(host, name, cfg, rate, buffer, err, stats) {
                    Ok(o) => {
                        *note = Some(format!(
                            "The microphone could not open at the low delay ({e}). It records through the Windows mixer, about 10 ms later.{fix}"
                        ));
                        Ok(o)
                    }
                    // the mixer refused too: the rate is the one thing to fix
                    Err(shared) if fix.is_empty() => Err(shared),
                    Err(_) => Err(format!("{e}.{}", fix.trim_end_matches('.'))),
                };
            }
        }
    }
    #[cfg(not(windows))]
    let _ = note;
    open_input(host, name, cfg, rate, buffer, err, stats)
}

/// The microphone through this crate's WASAPI thread at the engine's `rate` (exclusive, or shared
/// with Windows converting the rate), every channel on its own lane like the cpal path.
/// `name`: `None` = the Windows default, `Some("")` = no input.
#[cfg(windows)]
#[allow(clippy::too_many_arguments)]
fn open_win_input(
    name: Option<&str>,
    cfg: &AudioConfig,
    rate: u32,
    want: u32,
    mode: wasapi_excl::Mode,
    err: Arc<std::sync::Mutex<Option<String>>>,
    stats: Arc<IoStats>,
) -> Result<Option<OpenedInput>, String> {
    if name == Some("") {
        return Ok(None);
    }
    let mut side = None;
    let (stream, info) = wasapi_excl::open_input(name, rate, want, mode, err, |info| {
        let ch = info.channels.max(1) as usize;
        let lanes_n = ch.min(MAX_LANES);
        let primary = (cfg.input_channel.unwrap_or(0) as usize).min(lanes_n - 1);
        let mut captures = Vec::with_capacity(lanes_n);
        let mut lanes = Vec::with_capacity(lanes_n);
        for _ in 0..lanes_n {
            let (tx, rx) = rtrb::RingBuffer::new(rate as usize);
            let clock = Arc::new(InClock::new("wasapi"));
            captures.push(InputCapture::new(tx, clock.clone(), rate));
            lanes.push(InputSide { ring: rx, clock, jb: JitterBuf::new(rate, 2) });
        }
        let bufs = (0..lanes_n).map(|_| vec![0f32; MAX_CALLBACK]).collect();
        side = Some(InputSet { lanes, bufs, primary, spare_stats: Arc::new(IoStats::default()) });
        Box::new(move |data: &[f32], frames: usize, capture_ns: f64, lat: u32, gap: bool| {
            if gap {
                // one device glitch, counted once, marked on every lane
                if let Some((first, rest)) = captures.split_first() {
                    first.clock.capture_xrun(&stats);
                    for c in rest {
                        c.clock.discontinuity.store(true, Relaxed);
                    }
                }
            }
            for (k, capture) in captures.iter_mut().enumerate() {
                capture.clock.lat.store(lat, Relaxed);
                capture.push(capture_ns, data.chunks_exact(ch).take(frames).map(|f| f[k]));
            }
        })
    })?;
    let side = side.ok_or("the microphone opened without its lanes")?;
    Ok(Some(OpenedInput { stream: Held::Win { stream, mode }, side, name: Some(info.name), channels: info.channels }))
}

/// The processing of an output on this crate's own WASAPI thread (`low`: shared at the low delay):
/// the engine's render, written interleaved for the device.
#[cfg(windows)]
fn excl_render(info: &wasapi_excl::Info, low: bool, rt: wave_engine::Rt, w: OutWires) -> wasapi_excl::RenderFn {
    let (ch, device) = (info.channels.max(1) as usize, info.latency);
    let crashed = w.crashed.clone();
    let mut render = make_render(info.rate, rt, w);
    Box::new(move |buf: &mut [f32], frames: usize, out_lat: u32, now_ns: f64| {
        // after a crash the engine's state is unknown: silence until the stream is reopened
        if crashed.load(Relaxed) {
            buf.fill(0.0);
            return;
        }
        // shared: with what still waits in Windows (more than one block when the buffer setting asks
        // for it, or when the computer needed it)
        OUT_BLOCK.store(if low { frames as u32 + out_lat.saturating_sub(device) } else { frames as u32 }, Relaxed);
        let ok = guarded(&crashed, || {
            render(frames, out_lat, now_ns, &mut |i, a, b| {
                let base = i * ch;
                buf[base] = a;
                if ch > 1 {
                    buf[base + 1] = b;
                    for k in 2..ch {
                        buf[base + k] = 0.0;
                    }
                }
            })
        });
        if !ok {
            buf.fill(0.0);
        }
    })
}

fn build_output(
    dev: &cpal::Device,
    sc: &cpal::StreamConfig,
    fmt: cpal::SampleFormat,
    rt: wave_engine::Rt,
    err: Arc<std::sync::Mutex<Option<String>>>,
    w: OutWires,
) -> Result<cpal::Stream, String> {
    let ch = sc.channels as usize;
    let rate = sc.sample_rate;
    let crashed = w.crashed.clone();
    let xruns = w.shared.clone();
    let mut render = make_render(rate, rt, w);
    let on_err = move |e: cpal::Error| {
        // An xrun is a glitch, not a lost stream: cpal keeps it running (and may report it
        // from the audio thread), so it is only counted, lock-free, for the underrun meter.
        if is_xrun(&e) {
            xruns.add_underrun();
            return;
        }
        if let Ok(mut g) = err.lock() {
            *g = Some(e.to_string());
        }
    };
    macro_rules! stream {
        ($t:ty, $conv:expr) => {
            dev.build_output_stream(
                *sc,
                move |data: &mut [$t], info: &cpal::OutputCallbackInfo| {
                    // after a crash the engine's state is unknown: silence until the audio
                    // thread reopens the stream with a fresh one
                    if crashed.load(Relaxed) {
                        data.fill($conv(0.0));
                        return;
                    }
                    let frames = data.len() / ch;
                    OUT_BLOCK.store(frames as u32, Relaxed);
                    let ts = info.timestamp();
                    let out_lat = frames_of(ts.playback.duration_since(ts.callback), rate);
                    let ok = guarded(&crashed, || {
                        render(frames, out_lat, ts.callback.as_nanos() as f64, &mut |i, a, b| {
                            let base = i * ch;
                            data[base] = $conv(a);
                            if ch > 1 {
                                data[base + 1] = $conv(b);
                                for k in 2..ch {
                                    data[base + k] = $conv(0.0);
                                }
                            }
                        })
                    });
                    if !ok {
                        data.fill($conv(0.0));
                    }
                },
                on_err,
                None,
            )
        };
    }
    let s = match fmt {
        // Clipped at full scale like every fixed-point export: a float device would pass overs on to
        // the OS mixer, whose own limiter (WASAPI shared mode) hides distortion the bounce has.
        cpal::SampleFormat::F32 => stream!(f32, |x: f32| x.clamp(-1.0, 1.0)),
        cpal::SampleFormat::I16 => stream!(i16, |x: f32| (x.clamp(-1.0, 1.0) * 32767.0) as i16),
        cpal::SampleFormat::I32 => stream!(i32, |x: f32| (x.clamp(-1.0, 1.0) as f64 * 2147483647.0) as i32),
        cpal::SampleFormat::U16 => stream!(u16, |x: f32| ((x.clamp(-1.0, 1.0) * 32767.0) as i32 + 32768) as u16),
        f => return Err(format!("unsupported sample format {f:?}")),
    };
    s.map_err(|e| e.to_string())
}

/// The output callback's work, independent of the driver API: `render(frames, out_lat, now_ns,
/// write)` runs the engine for `frames` frames (`out_lat`: frames until they are heard; `now_ns`:
/// the callback instant on the shared clock) and hands each frame to `write(index, left, right)`.
#[allow(clippy::type_complexity)]
fn make_render(
    rate: u32,
    mut rt: wave_engine::Rt,
    mut w: OutWires,
) -> impl FnMut(usize, u32, f64, &mut dyn FnMut(usize, f32, f32)) + Send + 'static {
    let mut est = Estimator::new(rate);
    let mut input: Option<InputSet> = None;
    let mut probe: Option<Box<Probe>> = None;
    // the program volume, smoothed (~10 ms) so a knob move does not zipper
    let mut prog = w.shared.program_gain();
    let prog_k = 1.0 - (-1.0 / (0.010 * rate as f32)).exp();
    // overs are limited, not clipped at the sound card (FL's safe overloads)
    let mut safe = safe::SafeOut::new(rate);
    let mut l = vec![0f32; MAX_CALLBACK];
    let mut r = vec![0f32; MAX_CALLBACK];
    let mut il = vec![0f32; MAX_CALLBACK];
    let mut ir = vec![0f32; MAX_CALLBACK];
    let shared_clock = w.shared_clock;
    move |frames: usize, out_lat: u32, now_ns: f64, write: &mut dyn FnMut(usize, f32, f32)| {
        while let Ok(next) = w.swap.pop() {
            if let Some(old) = std::mem::replace(&mut input, next) {
                // freed by the control thread (if its trash were ever full, it drops here)
                let _ = w.trash.push(old);
            }
            est.restart();
        }
        if probe.is_none() {
            probe = w.probe.pop().ok();
        }
        let main = input.as_ref().map(|s| &s.lanes[s.primary]);
        let (pos, backlog) = main.map_or((None, 0), |i| (i.jb.pos(), i.jb.fill(i.clock.end.load(Acquire)).max(0.0) as u32));
        let now = if shared_clock { now_ns } else { f64::NAN };
        let m = est.step(out_lat, frames as u32, now, main.map(|i| &*i.clock), pos, backlog);
        let off = f32::from_bits(w.offset_ms.load(Relaxed));
        w.shared.set_io_latency(with_offset(m.shown, off, rate));
        if let Some(raw) = m.take {
            w.shared.add_take_latency(with_offset(raw, off, rate));
            if let Some(p) = probe.as_mut() {
                p.reported_sum += raw as f64;
                p.reported_n += 1;
            }
        }
        let mut done = 0;
        while done < frames {
            let n = (frames - done).min(MAX_CALLBACK);
            // The jitter buffer bridges the input and output callback schedules.
            match input.as_mut() {
                Some(set) => {
                    // every lane is pulled each callback (so none backs up), then the armed
                    // insert's pick says which one(s) the engine hears
                    for (k, (inp, buf)) in set.lanes.iter_mut().zip(set.bufs.iter_mut()).enumerate() {
                        let end = inp.clock.end.load(Acquire);
                        let packet = inp.clock.packet.load(Relaxed) as usize;
                        let stats = if k == set.primary { &*w.stats } else { &*set.spare_stats };
                        inp.jb.pull(&mut inp.ring, &mut buf[..n], w.buffer as usize, packet, end, stats);
                    }
                    if w.shared.input_silent() {
                        il[..n].fill(0.0);
                        ir[..n].fill(0.0);
                    } else {
                        let (a, b) = pick_lanes(w.shared.input_pick(), set.primary, set.lanes.len());
                        il[..n].copy_from_slice(&set.bufs[a][..n]);
                        ir[..n].copy_from_slice(&set.bufs[b][..n]);
                    }
                }
                None => {
                    il[..n].fill(0.0);
                    ir[..n].fill(0.0);
                }
            }
            rt.process(&mut l[..n], &mut r[..n], Some((&il[..n], &ir[..n])));
            program_volume(&mut l[..n], &mut r[..n], &mut prog, w.shared.program_gain(), prog_k);
            safe.process(&mut l[..n], &mut r[..n]);
            // a latency measurement plays its clicks instead of the mix and keeps the input
            if let Some(p) = probe.as_mut() {
                for i in 0..n {
                    let s = p.signal.get(p.pos).copied().unwrap_or(0.0);
                    if let Some(c) = p.cap.get_mut(p.pos) {
                        *c = il[i];
                    }
                    p.pos += 1;
                    l[i] = s;
                    r[i] = s;
                }
            }
            for i in 0..n {
                write(done + i, l[i], r[i]);
            }
            // the copy for Windows: whole blocks only (a full ring drops this block, never blocks)
            if let Some(m) = w.mirror.as_mut() {
                if m.slots() >= n * 2 {
                    for (a, b) in l[..n].iter().zip(&r[..n]) {
                        let _ = m.push(a.clamp(-1.0, 1.0));
                        let _ = m.push(b.clamp(-1.0, 1.0));
                    }
                }
            }
            done += n;
        }
        if probe.as_ref().is_some_and(|p| p.done()) {
            if let Some(p) = probe.take() {
                let _ = w.back.push(p);
            }
        }
    }
}

// ------------------------------------------------------------------ Send to Windows audio

/// How far (seconds) the copy may fall behind before it skips ahead; it aims for half of it.
const MIRROR_MAX_S: f32 = 0.25;

/// Linear resampler from the ASIO rate to the Windows device's, fed from the ring. The two clocks
/// drift apart slowly: when the ring holds more than `MIRROR_MAX_S` it skips ahead, and when it
/// runs dry it plays silence until the next block, so the copy stays a fixed short delay behind.
struct MirrorReader {
    rx: rtrb::Consumer<f32>,
    step: f64,
    pos: f64,
    prev: (f32, f32),
    next: (f32, f32),
    max: usize,
    primed: bool,
}

impl MirrorReader {
    fn frame(&mut self) -> (f32, f32) {
        if !self.primed {
            // wait for a little audio before starting, so the first callbacks do not stutter
            if self.rx.slots() < self.max / 4 {
                return (0.0, 0.0);
            }
            self.primed = true;
        }
        let backlog = self.rx.slots() / 2;
        if backlog > self.max {
            for _ in 0..(backlog - self.max / 2) * 2 {
                let _ = self.rx.pop();
            }
        }
        while self.pos >= 1.0 {
            self.pos -= 1.0;
            self.prev = self.next;
            match (self.rx.pop(), self.rx.pop()) {
                (Ok(a), Ok(b)) => self.next = (a, b),
                _ => {
                    self.primed = false;
                    self.pos = 0.0;
                    self.prev = (0.0, 0.0);
                    self.next = (0.0, 0.0);
                    return (0.0, 0.0);
                }
            }
        }
        let t = self.pos as f32;
        self.pos += self.step;
        (self.prev.0 + (self.next.0 - self.prev.0) * t, self.prev.1 + (self.next.1 - self.prev.1) * t)
    }
}

/// The Windows audio host (WASAPI) when this build has one.
fn wasapi_host() -> Result<cpal::Host, String> {
    let id = cpal::available_hosts()
        .into_iter()
        .find(|h| h.name().eq_ignore_ascii_case("wasapi"))
        .ok_or("Windows audio is not available here")?;
    cpal::host_from_id(id).map_err(|e| e.to_string())
}

/// The output names Send to Windows audio can play on (the Windows / WASAPI outputs).
pub fn mirror_outputs() -> Vec<String> {
    wasapi_host().ok().and_then(|h| h.output_devices().ok().map(|it| it.filter_map(|d| dev_name(&d)).collect())).unwrap_or_default()
}

/// Opens the WASAPI copy of the master: the producer the ASIO callback fills, the stream, its device name.
fn open_mirror(name: Option<&str>, src_rate: u32) -> Result<(rtrb::Producer<f32>, cpal::Stream, String), String> {
    let host = wasapi_host()?;
    let dev = match name.filter(|n| !n.is_empty()) {
        Some(n) => find(host.output_devices(), n).ok_or_else(|| format!("\"{n}\" is not connected"))?,
        None => host.default_output_device().ok_or("Windows has no default output")?,
    };
    let dev_label = dev_name(&dev).unwrap_or_else(|| "Windows output".into());
    let def = dev.default_output_config().map_err(|e| e.to_string())?;
    let ch = def.channels().max(1) as usize;
    let dst_rate = def.sample_rate();
    let fmt = def.sample_format();
    let sc = cpal::StreamConfig { channels: def.channels(), sample_rate: dst_rate, buffer_size: cpal::BufferSize::Default };
    let max = (src_rate as f32 * MIRROR_MAX_S) as usize;
    let (tx, rx) = rtrb::RingBuffer::<f32>::new(max * 4);
    let mut rd =
        MirrorReader { rx, step: src_rate as f64 / dst_rate as f64, pos: 1.0, prev: (0.0, 0.0), next: (0.0, 0.0), max, primed: false };
    let on_err = |e: cpal::Error| log::warn!("Send to Windows audio: {e}");
    macro_rules! stream {
        ($t:ty, $conv:expr) => {
            dev.build_output_stream(
                sc,
                move |data: &mut [$t], _: &cpal::OutputCallbackInfo| {
                    for f in data.chunks_mut(ch) {
                        let (a, b) = rd.frame();
                        f[0] = $conv(a);
                        if ch > 1 {
                            f[1] = $conv(b);
                            for x in f.iter_mut().skip(2) {
                                *x = $conv(0.0);
                            }
                        }
                    }
                },
                on_err,
                None,
            )
        };
    }
    let s = match fmt {
        cpal::SampleFormat::F32 => stream!(f32, |x: f32| x),
        cpal::SampleFormat::I16 => stream!(i16, |x: f32| (x.clamp(-1.0, 1.0) * 32767.0) as i16),
        cpal::SampleFormat::I32 => stream!(i32, |x: f32| (x.clamp(-1.0, 1.0) as f64 * 2147483647.0) as i32),
        cpal::SampleFormat::U16 => stream!(u16, |x: f32| ((x.clamp(-1.0, 1.0) * 32767.0) as i32 + 32768) as u16),
        f => return Err(format!("unsupported sample format {f:?}")),
    }
    .map_err(|e| e.to_string())?;
    Ok((tx, s, dev_label))
}

struct InputCapture {
    tx: rtrb::Producer<CaptureFrame>,
    clock: Arc<InClock>,
    rate: u32,
    next: u64,
    expected_capture_ns: f64,
}

impl InputCapture {
    fn new(tx: rtrb::Producer<CaptureFrame>, clock: Arc<InClock>, rate: u32) -> Self {
        Self { tx, clock, rate, next: 0, expected_capture_ns: f64::NAN }
    }

    fn push(&mut self, capture_ns: f64, samples: impl ExactSizeIterator<Item = f32>) {
        let count = samples.len();
        if count == 0 {
            return;
        }
        if self.clock.wasapi {
            let ns_per_frame = 1e9 / f64::from(self.rate);
            if self.clock.discontinuity.swap(false, Relaxed) {
                // CPAL forwards WASAPI's discontinuity flag and QPC timestamp,
                // but not the device frame counter. Require a plausible forward
                // timestamp gap and ignore differences within clock rounding.
                let missing = ((capture_ns - self.expected_capture_ns) / ns_per_frame).round();
                if (2.0..=f64::from(self.rate)).contains(&missing) {
                    self.next += missing as u64;
                }
            }
            self.expected_capture_ns = capture_ns + count as f64 * ns_per_frame;
        }

        let start = self.next;
        let frames = count.min(self.tx.slots()) as u64;
        for (index, sample) in (start..start + frames).zip(samples) {
            let _ = self.tx.push(CaptureFrame { index, sample });
        }
        // WASAPI tracks capture positions even if the application ring was full.
        self.next += if self.clock.wasapi { count as u64 } else { frames };
        if frames > 0 {
            self.clock.publish(capture_ns, start, frames, self.rate);
        }
    }
}

fn build_input(
    dev: &cpal::Device,
    sc: &cpal::StreamConfig,
    fmt: cpal::SampleFormat,
    err: Arc<std::sync::Mutex<Option<String>>>,
    mut captures: Vec<InputCapture>,
    stats: Arc<IoStats>,
) -> Result<cpal::Stream, String> {
    // lane k captures device channel k
    let ch = sc.channels as usize;
    captures.truncate(ch);
    let rate = sc.sample_rate;
    let clocks: Vec<Arc<InClock>> = captures.iter().map(|c| c.clock.clone()).collect();
    let on_err = move |e: cpal::Error| {
        if is_xrun(&e) {
            // one device glitch, counted once, marked on every lane
            if let Some((first, rest)) = clocks.split_first() {
                first.capture_xrun(&stats);
                for c in rest {
                    if c.wasapi {
                        c.discontinuity.store(true, Relaxed);
                    }
                }
            }
            return;
        }
        if let Ok(mut g) = err.lock() {
            *g = Some(e.to_string());
        }
    };
    macro_rules! stream {
        ($t:ty, $conv:expr) => {
            dev.build_input_stream(
                *sc,
                move |data: &[$t], info: &cpal::InputCallbackInfo| {
                    let ts = info.timestamp();
                    let lat = frames_of(ts.callback.duration_since(ts.capture), rate);
                    let ns = ts.capture.as_nanos();
                    for (k, capture) in captures.iter_mut().enumerate() {
                        capture.clock.lat.store(lat, Relaxed);
                        let capture_ns =
                            if capture.clock.wasapi && (ns == 0 || ns > ts.callback.as_nanos()) { f64::NAN } else { ns as f64 };
                        capture.push(capture_ns, data.chunks_exact(ch).map(|f| $conv(f[k])));
                    }
                },
                on_err,
                None,
            )
        };
    }
    let s = match fmt {
        cpal::SampleFormat::F32 => stream!(f32, |x: f32| x),
        cpal::SampleFormat::I16 => stream!(i16, |x: i16| x as f32 / 32768.0),
        cpal::SampleFormat::I32 => stream!(i32, |x: i32| x as f32 / 2147483648.0),
        cpal::SampleFormat::U16 => stream!(u16, |x: u16| (x as f32 - 32768.0) / 32768.0),
        f => return Err(format!("unsupported sample format {f:?}")),
    };
    s.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    fn reader(src: u32, dst: u32, max: usize) -> (rtrb::Producer<f32>, MirrorReader) {
        let (tx, rx) = rtrb::RingBuffer::<f32>::new(max * 4);
        (tx, MirrorReader { rx, step: src as f64 / dst as f64, pos: 1.0, prev: (0.0, 0.0), next: (0.0, 0.0), max, primed: false })
    }

    #[test]
    fn mirror_copy_waits_for_audio_then_plays_it_at_the_same_rate() {
        let (mut tx, mut rd) = reader(48_000, 48_000, 100);
        assert_eq!(rd.frame(), (0.0, 0.0));
        for k in 0..60 {
            tx.push(k as f32).unwrap();
            tx.push(-(k as f32)).unwrap();
        }
        // primed: the copy plays the samples in order (one frame behind, as the interpolation starts)
        let got: Vec<_> = (0..5).map(|_| rd.frame()).collect();
        assert_eq!(got[1], (0.0, 0.0));
        assert_eq!(got[2], (1.0, -1.0));
        assert_eq!(got[4], (3.0, -3.0));
    }

    #[test]
    fn mirror_copy_resamples_and_skips_ahead_when_far_behind() {
        // 44.1 kHz ASIO into a 48 kHz Windows device: more frames out than in
        let (mut tx, mut rd) = reader(44_100, 48_000, 1_000);
        for k in 0..900 {
            tx.push(k as f32).unwrap();
            tx.push(0.0).unwrap();
        }
        let out: Vec<f32> = (0..480).map(|_| rd.frame().0).collect();
        assert!(out.windows(2).all(|w| w[1] >= w[0]), "a rising ramp stays rising");
        assert!((out[479] - 440.0).abs() < 2.0, "480 frames at 48 kHz are ~441 at 44.1 kHz: {}", out[479]);
        // far more than the limit waiting: the reader drops back to half of it
        let (mut tx, mut rd) = reader(48_000, 48_000, 100);
        for _ in 0..190 {
            tx.push(0.5).unwrap();
            tx.push(0.5).unwrap();
        }
        rd.frame();
        assert!(rd.rx.slots() / 2 <= 60);
    }

    use super::*;
    use crate::control::{retry_delay, same_streams};

    #[test]
    fn the_program_volume_glides_to_its_level_and_leaves_unity_untouched() {
        let k = 1.0 - (-1.0f32 / (0.010 * 48000.0)).exp();
        // unity, settled: the samples pass through bit-exact
        let (mut l, mut r) = (vec![0.5f32; 256], vec![-0.25f32; 256]);
        let mut cur = 1.0;
        program_volume(&mut l, &mut r, &mut cur, 1.0, k);
        assert!(l.iter().all(|&x| x == 0.5) && r.iter().all(|&x| x == -0.25));
        // turned down to silence: no jump at the first frame, silent after ~100 ms
        let mut first = None;
        for _ in 0..20 {
            let (mut l, mut r) = (vec![1f32; 256], vec![1f32; 256]);
            program_volume(&mut l, &mut r, &mut cur, 0.0, k);
            first.get_or_insert(l[0]);
        }
        assert!(first.unwrap() > 0.99, "the first frame does not click: {first:?}");
        let (mut l, mut r) = (vec![1f32; 256], vec![1f32; 256]);
        program_volume(&mut l, &mut r, &mut cur, 0.0, k);
        assert!(l.iter().chain(r.iter()).all(|&x| x.abs() < 1e-4), "silent: {}", l[255]);
    }

    #[test]
    fn round_trip_adds_both_directions_and_the_backlog() {
        // 10 ms out + 256 frames waiting + 5 ms in at 48 kHz
        assert_eq!(round_trip(480, 256, 240, 512), 976);
        // a host without timestamps: one buffer each way
        assert_eq!(round_trip(0, 0, 0, 512), 1024);
        assert_eq!(frames_of(std::time::Duration::from_millis(10), 48000), 480);
    }

    /// A duplex device in continuous time: the output calls back every `out_period` frames
    /// and is heard `out_lat` frames after each callback; the input (its own clock, `ppm`
    /// off) captures packets of `in_packet` frames and delivers each `in_delay_ms` (+ up to
    /// `jitter_ms` at random, in order) after its last frame, from `in_start_s` on (negative
    /// = already running). The input plays `signal(frame)`, or, with `signal` = None, a click
    /// exactly when output frame `click` is heard.
    struct Sim {
        out_period: usize,
        out_lat: u32,
        in_packet: usize,
        in_delay_ms: f64,
        jitter_ms: f64,
        in_start_s: f64,
        ppm: f64,
        click: usize,
        secs: f64,
        signal: Option<fn(f64) -> f32>,
        /// Packets discarded by the driver, which flags the next packet.
        dropped_packets: std::ops::Range<usize>,
    }

    impl Default for Sim {
        fn default() -> Self {
            Self {
                out_period: 512,
                out_lat: 1100,
                in_packet: 480,
                in_delay_ms: 1.0,
                jitter_ms: 0.0,
                in_start_s: -2.0,
                ppm: 0.0,
                click: 48000,
                secs: 3.0,
                signal: None,
                dropped_packets: 0..0,
            }
        }
    }

    struct Run {
        /// Round trips the estimator reported for real input.
        takes: Vec<u32>,
        /// The one reported in the callback that consumed the click, and the true one.
        at_click: Option<u32>,
        truth: Option<u32>,
        /// Everything the output consumed from the input (what a take records).
        input: Vec<f32>,
        stats: IoStats,
    }

    const RATE: u32 = 48000;
    const MS1: f64 = RATE as f64 / 1000.0;

    fn simulate(s: &Sim) -> Run {
        let base = 1.0e12; // a QPC-like instant, far from zero
        let rate = RATE as f64;
        let in_rate = rate * (1.0 + s.ppm * 1e-6);
        let t_out = |j: usize| base + (j * s.out_period) as f64 * 1e9 / rate;
        let in_start = base + s.in_start_s * 1e9;
        // when the click (output frame `click`) is heard, and which input frame captures it
        let jc = s.click / s.out_period;
        let heard = t_out(jc) + (s.out_lat as f64 + (s.click - jc * s.out_period) as f64) * 1e9 / rate;
        let q_click = ((heard - in_start) * in_rate / 1e9).round() as i64;
        let (tx, rx) = rtrb::RingBuffer::new(RATE as usize);
        let mut side = InputSide { ring: rx, clock: Arc::new(InClock::new("wasapi")), jb: JitterBuf::new(RATE, 2) };
        let mut capture = InputCapture::new(tx, side.clock.clone(), RATE);
        let mut est = Estimator::new(RATE);
        let stats = IoStats::default();
        // a running input: the stream holds only what arrives after the output starts
        let mut packet = if s.in_start_s < 0.0 { ((base - in_start) * in_rate / 1e9) as usize / s.in_packet } else { 0 };
        let mut seed = 0x1234_5678u32;
        let mut rnd = move || {
            seed ^= seed << 13;
            seed ^= seed >> 17;
            seed ^= seed << 5;
            seed as f64 / u32::MAX as f64
        };
        let mut last_delivery = 0.0f64;
        let mut next_delivery = f64::NAN;
        let mut il = vec![0f32; s.out_period];
        let mut run = Run { takes: vec![], at_click: None, truth: None, input: vec![], stats: IoStats::default() };
        for j in 0..(s.secs * rate) as usize / s.out_period {
            let now = t_out(j);
            // deliver every packet whose input callback came before this output callback
            loop {
                let cap = in_start + (packet * s.in_packet) as f64 * 1e9 / in_rate;
                if next_delivery.is_nan() {
                    let d = cap + s.in_packet as f64 * 1e9 / in_rate + s.in_delay_ms * 1e6 + s.jitter_ms * 1e6 * rnd();
                    next_delivery = d.max(last_delivery);
                }
                if next_delivery > now {
                    break;
                }
                last_delivery = next_delivery;
                next_delivery = f64::NAN;
                if !s.dropped_packets.contains(&packet) {
                    if !s.dropped_packets.is_empty() && packet == s.dropped_packets.end {
                        capture.clock.capture_xrun(&stats);
                    }
                    let samples = (packet * s.in_packet..(packet + 1) * s.in_packet).map(|q| match s.signal {
                        Some(f) => f(q as f64 / in_rate),
                        None if q as i64 == q_click => 1.0,
                        None => 0.0,
                    });
                    capture.push(cap, samples);
                }
                packet += 1;
            }
            let end = side.clock.end.load(Acquire);
            let (pos, backlog) = (side.jb.pos(), side.jb.fill(end) as u32);
            let m = est.step(s.out_lat, s.out_period as u32, now, Some(&side.clock), pos, backlog);
            if let Some(t) = m.take {
                run.takes.push(t);
            }
            side.jb.pull(&mut side.ring, &mut il, s.out_period, s.in_packet, end, &stats);
            if s.signal.is_none() {
                if let Some((i, v)) = il.iter().enumerate().max_by(|a, b| a.1.abs().total_cmp(&b.1.abs())) {
                    if v.abs() > 0.5 {
                        run.truth = Some((j * s.out_period + i - s.click) as u32);
                        run.at_click = m.take;
                    }
                }
            }
            run.input.extend_from_slice(&il);
        }
        run.stats = stats;
        run
    }

    fn mean(v: &[u32]) -> f64 {
        v.iter().map(|x| *x as f64).sum::<f64>() / v.len() as f64
    }

    fn assert_aligned(r: &Run, what: &str) {
        let (at, truth) = (r.at_click.expect("a round trip was measured"), r.truth.expect("the click came back"));
        assert!((at as f64 - truth as f64).abs() <= MS1, "{what}: measured {at}, true {truth}");
    }

    #[test]
    fn round_trip_of_a_running_input_matches_where_the_click_comes_back() {
        let r = simulate(&Sim::default());
        assert_aligned(&r, "running");
        let truth = r.truth.unwrap() as f64;
        assert!((mean(&r.takes) - truth).abs() <= MS1, "take mean {} vs {truth}", mean(&r.takes));
    }

    #[test]
    fn an_input_opened_at_the_take_start_measures_right_from_its_first_frame() {
        // the output runs; the input opens 0.4 s later (punch-in / arming with monitoring
        // off). Only real input is measured, so nothing from before it ran skews the take.
        let r = simulate(&Sim { in_start_s: 0.4, click: 40000, ..Sim::default() });
        assert_aligned(&r, "opened late");
        let truth = r.truth.unwrap() as f64;
        let worst = r.takes.iter().map(|t| (*t as f64 - truth).abs()).fold(0.0, f64::max);
        assert!(worst <= MS1, "a sample is {worst} frames off");
    }

    #[test]
    fn different_input_and_output_devices_are_measured_per_callback() {
        // a separate input device: its own clock (+-200 ppm), other packets, its own delay
        for (ppm, packet) in [(200.0, 128), (-200.0, 441), (0.0, 1024)] {
            let r = simulate(&Sim {
                out_lat: 2400,
                in_packet: packet,
                in_delay_ms: 4.0,
                jitter_ms: 2.0,
                in_start_s: -1.0,
                ppm,
                click: 100_000,
                ..Sim::default()
            });
            assert_aligned(&r, &format!("ppm {ppm} packet {packet}"));
        }
    }

    fn sine(t: f64) -> f32 {
        (0.5 * (std::f64::consts::TAU * 440.0 * t).sin()) as f32
    }

    /// Longest run of exact zeros and largest sample-to-sample jump after the jitter
    /// buffer first started playing.
    fn damage(x: &[f32]) -> (usize, f32) {
        let start = x.iter().position(|v| *v != 0.0).unwrap_or(x.len());
        let x = &x[start..];
        let (mut run, mut longest) = (0, 0);
        for v in x {
            run = if *v == 0.0 { run + 1 } else { 0 };
            longest = longest.max(run);
        }
        let jump = x.windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f32::max);
        (longest, jump)
    }

    /// 0.5 * 2 pi * 440 / 48000: the largest step of the clean sine.
    const CLEAN_STEP: f32 = 0.0288;

    #[test]
    fn late_480_frame_input_periods_against_512_frame_callbacks_leave_no_zeros_in_the_take() {
        // the owner's take: WASAPI input periods of 480 frames arriving irregularly (up to
        // 6 ms late) against 512-frame output callbacks used to put ~477 zeros into the take
        // several times a second
        let r = simulate(&Sim { jitter_ms: 6.0, secs: 8.0, signal: Some(sine), ..Sim::default() });
        let (zeros, jump) = damage(&r.input);
        assert!(zeros < 2, "a run of {zeros} zeros in the take");
        assert!(jump <= CLEAN_STEP * 1.02, "a jump of {jump} (clean sine: {CLEAN_STEP})");
        assert_eq!(r.stats.underruns.load(Relaxed), 0);
        assert_eq!(r.stats.overruns.load(Relaxed), 0);
    }

    #[test]
    fn wasapi_capture_has_room_for_multiple_device_periods() {
        use cpal::BufferSize::{Default, Fixed};
        assert_eq!(capture_buffer_size("WASAPI", Default, 48000), Fixed(2400));
        assert_eq!(capture_buffer_size("WASAPI", Fixed(128), 44100), Fixed(2205));
        assert_eq!(capture_buffer_size("WASAPI", Fixed(4096), 48000), Fixed(4096));
        assert_eq!(capture_buffer_size("CoreAudio", Fixed(128), 48000), Fixed(128));
    }

    #[test]
    fn the_output_hears_the_main_volume_after_its_stream_starts() {
        let engine = Engine::new(wave_engine::Project::empty(), Arc::new(wave_engine::NoPlugins));
        let (_swap_tx, swap) = rtrb::RingBuffer::<Option<InputSet>>::new(1);
        let (trash, _trash_rx) = rtrb::RingBuffer::<InputSet>::new(1);
        let (_probe_tx, probe) = rtrb::RingBuffer::<Box<Probe>>::new(1);
        let (back, _back_rx) = rtrb::RingBuffer::<Box<Probe>>::new(1);
        let mut w = OutWires {
            shared: engine.shared(),
            swap,
            trash,
            probe,
            back,
            offset_ms: Arc::new(AtomicU32::new(0)),
            stats: Arc::new(IoStats::default()),
            shared_clock: true,
            buffer: 256,
            crashed: Arc::new(AtomicBool::new(false)),
            mirror: None,
        };
        let _rt = start_rt(&engine, RATE as f32, 256, &mut w);
        engine.set_program_volume(0.0);
        assert_eq!(w.shared.program_gain(), 0.0, "the knob reaches the shared state the output reads");
        engine.set_program_volume(wave_engine::VOL_UNITY);
        assert!((w.shared.program_gain() - 1.0).abs() < 1e-6);
    }

    fn record_simulated_input(s: &Sim, input: &[f32]) -> Vec<f32> {
        use wave_engine::{sources::Audio, ClipKind, NoPlugins, Project};

        let dir = tempfile::tempdir().unwrap();
        let engine = Engine::new(Project::empty(), Arc::new(NoPlugins));
        engine.save(&dir.path().join("dropout.wave")).unwrap();
        let mut rt = engine.create_rt(RATE as f32, s.out_period);
        engine.set_transport(None, Some(false), Some(true), None);
        engine.play(0.0);
        let (mut l, mut r_out) = (vec![0.0; s.out_period], vec![0.0; s.out_period]);
        for block in input.chunks_exact(s.out_period) {
            rt.process(&mut l, &mut r_out, Some((block, block)));
        }
        engine.stop().unwrap();

        let project = engine.project();
        let take = project.clips.iter().find(|clip| clip.kind == ClipKind::Audio).expect("recorded take");
        let source = project.sources.iter().find(|source| source.id == take.source).unwrap();
        let wav = Audio::load(std::path::Path::new(&source.path)).unwrap();
        wav.content().as_chunks::<2>().0.iter().map(|frame| frame[0]).collect()
    }

    #[test]
    fn a_driver_dropout_is_counted_and_declicked_even_when_the_input_ring_never_runs_dry() {
        let s = Sim { dropped_packets: 251..252, signal: Some(sine), ..Sim::default() };
        let r = simulate(&s);
        let recorded = record_simulated_input(&s, &r.input);
        let (zeros, jump) = damage(&recorded);
        assert!((280..=300).contains(&zeros), "the gap between the two fades is {zeros} frames");
        assert!(jump <= CLEAN_STEP + 1.0 / 96.0, "a hard jump of {jump}");
        assert_eq!(r.stats.underruns.load(Relaxed), 0, "the jitter buffer still had samples");
        assert_eq!(r.stats.overruns.load(Relaxed), 0);
        assert_eq!(r.stats.capture_xruns.load(Relaxed), 1);
    }

    #[test]
    fn missing_wasapi_packets_preserve_the_timing_of_the_rest_of_the_wav() {
        fn markers(t: f64) -> f32 {
            let frame = (t * f64::from(RATE)).round() as usize;
            if (105_600..105_608).contains(&frame) || (153_600..153_608).contains(&frame) {
                0.9
            } else {
                0.0
            }
        }
        let distance = |s: &Sim, r: &Run| {
            let recorded = record_simulated_input(s, &r.input);
            let first = recorded.iter().position(|&sample| sample > 0.45).unwrap();
            let second = (first + RATE as usize / 2..recorded.len()).find(|&i| recorded[i] > 0.45).unwrap();
            second - first
        };
        let s = Sim { signal: Some(markers), ..Sim::default() };
        let clean = distance(&s, &simulate(&s));
        // One packet fits within the jitter buffer; ten force an underrun. Silence
        // already rendered during that underrun must not be inserted a second time.
        for (last, underrun) in [(252, false), (261, true)] {
            let s = Sim { dropped_packets: 251..last, ..s };
            let r = simulate(&s);
            let actual = distance(&s, &r);
            assert!(actual.abs_diff(clean) <= 4, "{} dropped packets: marker distance {actual}, expected {clean}", last - 251);
            assert_eq!(r.stats.capture_xruns.load(Relaxed), 1);
            assert_eq!(r.stats.underruns.load(Relaxed) > 0, underrun);
        }
    }

    #[test]
    fn an_overload_without_a_wasapi_timestamp_gap_leaves_input_bit_exact() {
        let stats = IoStats::default();
        for (host, second_ns, counted) in [
            ("CoreAudio", 1_020_000_000.0, 0),
            ("ASIO", 1_020_000_000.0, 0),
            ("WASAPI", 1_010_000_000.0, 1),
            ("WASAPI", f64::NAN, 1),
            ("WASAPI", 999_000_000.0, 1),
            ("WASAPI", 3_000_000_000.0, 1),
        ] {
            let clock = Arc::new(InClock::new(host));
            let (tx, mut rx) = rtrb::RingBuffer::new(960);
            let mut capture = InputCapture::new(tx, clock.clone(), RATE);
            let samples: Vec<f32> = (0..960).map(|i| sine(i as f64 / f64::from(RATE))).collect();
            capture.push(1_000_000_000.0, samples[..480].iter().copied());
            stats.reset();
            clock.capture_xrun(&stats);
            capture.push(second_ns, samples[480..].iter().copied());
            for (index, sample) in samples.into_iter().enumerate() {
                let frame = rx.pop().unwrap();
                assert_eq!(frame.index, index as u64, "{host} {second_ns}");
                assert_eq!(frame.sample.to_bits(), sample.to_bits(), "{host} {second_ns} {index}");
            }
            assert_eq!(stats.capture_xruns.load(Relaxed), counted);
        }
    }

    #[test]
    fn a_separate_input_clock_200_ppm_off_is_followed_without_discontinuities() {
        for ppm in [200.0, -200.0] {
            let r = simulate(&Sim { jitter_ms: 4.0, ppm, secs: 40.0, signal: Some(sine), ..Sim::default() });
            let (zeros, jump) = damage(&r.input);
            assert!(zeros < 2, "ppm {ppm}: a run of {zeros} zeros");
            assert!(jump <= CLEAN_STEP * 1.02, "ppm {ppm}: a jump of {jump} (clean sine: {CLEAN_STEP})");
            assert_eq!(r.stats.underruns.load(Relaxed), 0, "ppm {ppm}: underruns");
            assert_eq!(r.stats.overruns.load(Relaxed), 0, "ppm {ppm}: overruns");
            let seen = f32::from_bits(r.stats.drift_ppm.load(Relaxed)) as f64;
            assert!((seen - ppm).abs() < 40.0, "drift measured {seen} ppm, really {ppm}");
        }
    }

    #[test]
    fn an_input_that_stalls_fades_out_and_back_in_and_is_counted() {
        // packets stop for 100 ms: a counted gap, faded, never a hard jump
        let mut s = Sim { secs: 3.0, signal: Some(sine), ..Sim::default() };
        s.jitter_ms = 0.0;
        let (mut tx, rx) = rtrb::RingBuffer::new(RATE as usize);
        let mut jb = JitterBuf::new(RATE, 2);
        let stats = IoStats::default();
        let mut ring = rx;
        let (mut out, mut o, mut q, mut queued) = (vec![], vec![0f32; 512], 0usize, 0);
        for j in 0..250 {
            let due = (j + 1) * 512 + 1000;
            let stalled = (100..110).contains(&j);
            while !stalled && q + 480 <= due {
                for i in 0..480 {
                    let v = sine((q + i) as f64 / RATE as f64);
                    tx.push(CaptureFrame { index: queued, sample: v }).unwrap();
                    queued += 1;
                }
                q += 480;
            }
            if stalled {
                q = due; // the frames captured meanwhile never arrive
            }
            jb.pull(&mut ring, &mut o, 512, 480, queued, &stats);
            out.extend_from_slice(&o);
        }
        assert!(stats.underruns.load(Relaxed) >= 1, "the stall is counted");
        let start = out.iter().position(|v| *v != 0.0).unwrap();
        let jump = out[start..].windows(2).map(|w| (w[1] - w[0]).abs()).fold(0.0, f32::max);
        // fades are 2 ms (96 frames): at most 0.5/96 per sample on top of the sine
        assert!(jump <= CLEAN_STEP + 0.5 / 96.0 + 1e-3, "a hard jump of {jump}");
        let _ = s;
    }

    #[test]
    fn the_offset_moves_the_alignment_and_never_goes_negative() {
        assert_eq!(with_offset(1000, 2.5, 48000), 1120);
        assert_eq!(with_offset(1000, -2.5, 48000), 880);
        assert_eq!(with_offset(100, -50.0, 48000), 0);
    }

    #[test]
    fn only_the_offset_changing_does_not_restart_the_streams() {
        let a = AudioConfig { output: Some("Speakers".into()), ..Default::default() };
        let b = AudioConfig { rec_offset_ms: Some(3.0), ..a.clone() };
        assert!(same_streams(&a, &b));
        assert!(!same_streams(&a, &AudioConfig { buffer_size: Some(256), ..b }));
    }

    #[test]
    fn settings_saved_before_input_channels_still_load() {
        let c: AudioConfig = serde_json::from_str(r#"{"host":"","output":null,"input":null,"sampleRate":null,"bufferSize":null}"#).unwrap();
        assert_eq!(c.input_channel, None);
        assert_eq!(c.rec_offset_ms, None);
    }

    #[test]
    fn absent_focusrite_blocks_any_asio_open_that_could_probe_it() {
        // the registry lists "Other ASIO" first, then the Focusrite driver
        let drivers = vec!["Other ASIO".into(), asio::FOCUSRITE_USB.into()];
        let cfg = AudioConfig { host: "asio".into(), output: Some(asio::FOCUSRITE_USB.into()), ..Default::default() };
        for present in [Some(false), None] {
            let status = check_asio_output(&cfg, &drivers, || present).unwrap();
            assert_eq!(status.config, cfg);
            assert_eq!(status.unavailable_output.as_deref(), Some(asio::FOCUSRITE_USB));
            assert!(!status.running);
        }
        assert!(check_asio_output(&cfg, &drivers, || Some(true)).is_none());
        // "Default" opens the first driver, which is not the Focusrite one: nothing probes it
        let default = AudioConfig { output: None, ..cfg.clone() };
        assert!(check_asio_output(&default, &drivers, || unreachable!()).is_none());
        // a driver listed before the absent Focusrite opens; one listed after it would load it on the way
        let other = AudioConfig { output: Some("Other ASIO".into()), ..cfg.clone() };
        assert!(check_asio_output(&other, &drivers, || Some(false)).is_none());
        let after = vec![asio::FOCUSRITE_USB.to_string(), "Other ASIO".into()];
        assert!(check_asio_output(&other, &after, || Some(false)).is_some());
        assert!(check_asio_output(&default, &after, || Some(false)).is_some());
        assert!(check_asio_output(&other, &["Other ASIO".into()], || unreachable!()).is_none());
    }

    #[test]
    fn patched_cpal_opens_a_driver_listed_after_an_absent_focusrite() {
        // registry order: "Focusrite USB ASIO" sorts before "Universal Audio Thunderbolt"
        let drivers = vec![asio::FOCUSRITE_USB.to_string(), "Universal Audio Thunderbolt".into()];
        let ua = AudioConfig { host: "asio".into(), output: Some("Universal Audio Thunderbolt".into()), ..Default::default() };
        assert!(check_asio_output_with(&ua, &drivers, true, || unreachable!()).is_none());
        // "Default" picks the first driver that is not the Focusrite one
        let default = AudioConfig { output: None, ..ua.clone() };
        assert!(check_asio_output_with(&default, &drivers, true, || unreachable!()).is_none());
        assert_eq!(asio_pick(None, &drivers).as_deref(), Some("Universal Audio Thunderbolt"));
        // the Focusrite itself still needs its hardware
        let foc = AudioConfig { output: Some(asio::FOCUSRITE_USB.into()), ..ua.clone() };
        assert!(check_asio_output_with(&foc, &drivers, true, || Some(false)).is_some());
        assert!(check_asio_output_with(&foc, &drivers, true, || Some(true)).is_none());
        let only = vec![asio::FOCUSRITE_USB.to_string()];
        assert!(check_asio_output_with(&default, &only, true, || None).is_some());
        // a removed driver is reported by name
        let gone = AudioConfig { output: Some("Removed ASIO".into()), ..ua.clone() };
        let st = check_asio_output_with(&gone, &drivers, true, || unreachable!()).unwrap();
        assert_eq!(st.unavailable_output.as_deref(), Some("Removed ASIO"));
    }

    #[test]
    fn default_asio_prefers_the_interface_that_is_plugged_in() {
        let names = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        // a real registry: wrappers and drivers left behind by other interfaces sort first
        let drivers = names(&[
            "ASIO4ALL v2",
            "BC Connector ASIO",
            "FL Studio ASIO",
            "Focusrite Thunderbolt ASIO",
            asio::FOCUSRITE_USB,
            "Universal Audio Thunderbolt",
            "Universal Audio USB",
        ]);
        let apollo = |d: &str| match d {
            "Universal Audio USB" => Some(true),
            asio::FOCUSRITE_USB => Some(false),
            _ => None,
        };
        assert_eq!(
            auto_drivers(&drivers, apollo),
            names(&["Universal Audio USB", "Focusrite Thunderbolt ASIO", "Universal Audio Thunderbolt", "ASIO4ALL v2", "FL Studio ASIO"])
        );
        // nothing known to be plugged in: still never the Focusrite driver or a link between apps
        let none = auto_drivers(&drivers, |_| None);
        assert!(!none.iter().any(|d| is_focusrite_usb(d) || app_link_asio(d)));
        // no interface at all: the wrapper still plays
        assert_eq!(auto_drivers(&names(&["ASIO4ALL v2"]), |_| None), names(&["ASIO4ALL v2"]));
        assert_eq!(asio_pick(None, &names(&["BC Connector ASIO", "FL Studio ASIO"])).as_deref(), Some("FL Studio ASIO"));
        // chosen by name, it is still used
        assert_eq!(asio_pick(Some("BC Connector ASIO"), &drivers).as_deref(), Some("BC Connector ASIO"));
    }

    #[test]
    fn missing_registered_driver_is_reported_with_its_name() {
        let cfg = AudioConfig { host: "asio".into(), output: Some("Removed ASIO".into()), ..Default::default() };
        let status = check_asio_output(&cfg, &["Other ASIO".into()], || unreachable!()).unwrap();
        assert_eq!(serde_json::to_value(status).unwrap()["unavailableOutput"], "Removed ASIO");
    }

    #[cfg(all(windows, feature = "asio"))]
    #[test]
    fn disconnected_focusrite_stays_selected_without_opening_an_asio_stream() {
        // The CI runner has no Focusrite. On a machine with one attached this
        // test must never start or stop that real driver.
        if asio::focusrite_usb_present() == Some(true) {
            return;
        }
        let engine = Engine::new(wave_engine::Project::empty(), Arc::new(wave_engine::NoPlugins));
        use crate::control::WATCH;
        let (tx, rx) = std::sync::mpsc::channel();
        let audio = AudioIo::spawn_watched(engine, move |status| tx.send(status.clone()).unwrap());
        let cfg = AudioConfig { host: "asio".into(), output: Some(asio::FOCUSRITE_USB.into()), ..Default::default() };
        let status = audio.start(cfg.clone());
        assert_eq!(status.config, cfg);
        assert!(!status.running);
        assert_eq!(status.unavailable_output.as_deref(), Some(asio::FOCUSRITE_USB));
        assert!(rx.try_recv().is_ok());
        assert_eq!(devices("asio").outputs, asio::driver_names());
        assert_eq!(audio.set_input(true).unavailable_output, status.unavailable_output);
        assert!(rx.recv_timeout(WATCH + WATCH).is_err());
        assert_eq!(audio.status().restarts, 0);
    }

    #[test]
    fn only_output_errors_and_crashes_kill_the_output() {
        assert_eq!(output_failure(false, None), None);
        assert_eq!(
            output_failure(false, Some("The requested device is no longer available")).as_deref(),
            Some("The requested device is no longer available")
        );
        assert!(output_failure(true, None).unwrap().contains("crashed"));
    }

    #[test]
    fn an_xrun_is_counted_not_a_lost_stream() {
        // the driver's xrun goes to the underrun meter; it must not reopen the device
        assert!(is_xrun(&cpal::Error::from(cpal::ErrorKind::Xrun)));
        assert!(!is_xrun(&cpal::Error::from(cpal::ErrorKind::DeviceNotAvailable)));
        assert!(!is_xrun(&cpal::Error::from(cpal::ErrorKind::BackendError)));
    }

    #[test]
    fn a_panicking_callback_is_caught_and_marks_the_stream() {
        let crashed = AtomicBool::new(false);
        assert!(guarded(&crashed, || {}));
        assert!(!crashed.load(Relaxed));
        let prev = std::panic::take_hook();
        std::panic::set_hook(Box::new(|_| {})); // keep the test output clean
        let ok = guarded(&crashed, || panic!("plugin blew up"));
        std::panic::set_hook(prev);
        assert!(!ok);
        assert!(crashed.load(Relaxed));
    }

    #[test]
    fn reopening_backs_off_up_to_30_s() {
        let d: Vec<u64> = (0..8).map(|n| retry_delay(n).as_secs()).collect();
        assert_eq!(d, vec![1, 2, 4, 8, 16, 30, 30, 30]);
    }

    #[test]
    fn restarts_are_reported_in_camel_case() {
        let v = serde_json::to_value(AudioStatus { restarts: 2, ..Default::default() }).unwrap();
        assert_eq!(v["restarts"], 2);
    }
}
