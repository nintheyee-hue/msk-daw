//! A hosted VST2 instance: the audio-thread side (`Vst2Effect`, `Vst2Instrument`) and the
//! rest (`Vst2Handle`: parameters, state, editor), sharing one `Shared`.

use std::ffi::{c_char, c_void, CStr};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use wave_engine::{InstEvent, InstMsg, Instrument, ProcessCtx, Processor};

use crate::host::{host_callback, HostData, CURRENT_ID};
use crate::sys::*;
use crate::{main_thread, ParamInfo, PluginInfo};

/// The plugin's instance pointer, movable between threads: the audio thread runs `process`,
/// the UI thread everything else, as VST2 hosts do.
#[derive(Clone, Copy)]
pub(crate) struct Raw(pub(crate) *mut AEffect);
// SAFETY: see above; the pointer is only used while its `Shared` is alive.
unsafe impl Send for Raw {}
unsafe impl Sync for Raw {}

/// # Safety
/// `e` is a live instance.
pub(crate) unsafe fn dispatch(e: *mut AEffect, op: i32, index: i32, value: isize, ptr: *mut c_void, opt: f32) -> isize {
    match (*e).dispatcher {
        Some(d) => d(e, op, index, value, ptr, opt),
        None => 0,
    }
}

/// A string the plugin writes into a buffer (names, labels, displays).
///
/// # Safety
/// `e` is a live instance.
pub(crate) unsafe fn string(e: *mut AEffect, op: i32, index: i32) -> String {
    // far bigger than the 8 / 32 / 64 bytes the interface promises: plugins write more
    let mut buf = [0u8; 512];
    dispatch(e, op, index, 0, buf.as_mut_ptr().cast(), 0.0);
    buf[511] = 0;
    CStr::from_ptr(buf.as_ptr().cast::<c_char>()).to_string_lossy().trim().to_owned()
}

/// # Safety
/// `e` is a live instance.
unsafe fn get_param(e: *mut AEffect, index: i32) -> f32 {
    match (*e).get_parameter {
        Some(f) if index >= 0 && index < (*e).num_params => f(e, index),
        _ => 0.0,
    }
}

/// # Safety
/// `e` is a live instance.
unsafe fn set_param(e: *mut AEffect, index: i32, value: f32) {
    if let Some(f) = (*e).set_parameter {
        if index >= 0 && index < (*e).num_params {
            f(e, index, value.clamp(0.0, 1.0));
        }
    }
}

const NULL: *mut c_void = std::ptr::null_mut();

/// Load the DLL and create one instance, opened (`effOpen`). `cid`: the plugin's unique id;
/// in a shell DLL it picks which of its plugins to make. UI thread.
pub(crate) fn create(path: &Path, cid: &str) -> Result<Raw, String> {
    let main = crate::module::entry(path)?;
    let id: i32 = cid.trim().parse().unwrap_or(0);
    CURRENT_ID.store(id, Ordering::Release);
    // SAFETY: the export's VST2 signature; the host callback lives as long as the program.
    let effect = unsafe { main(host_callback) };
    let result = if effect.is_null() {
        Err(format!("{} refused to start (it made no instance)", crate::module::file_name(path)))
    // SAFETY: a non-null instance from the plugin.
    } else if unsafe { (*effect).magic } != MAGIC {
        Err(format!("{} is not a VST2 plugin", crate::module::file_name(path)))
    } else {
        // SAFETY: a live instance.
        unsafe { dispatch(effect, EFF_OPEN, 0, 0, NULL, 0.0) };
        Ok(Raw(effect))
    };
    CURRENT_ID.store(0, Ordering::Release);
    result
}

/// What the audio side and every handle share. Closing the plugin (and its window first)
/// happens on the UI thread once the last of them is gone.
pub(crate) struct Shared {
    pub(crate) raw: Raw,
    host: Option<Box<HostData>>,
    pub(crate) info: PluginInfo,
    defaults: Vec<f32>,
    pub(crate) editor_open: AtomicBool,
}

impl Shared {
    pub(crate) fn effect(&self) -> *mut AEffect {
        self.raw.0
    }

    pub(crate) fn host_ptr(&self) -> *const HostData {
        self.host.as_deref().map_or(std::ptr::null(), |h| h as *const HostData)
    }

    pub(crate) fn flags(&self) -> i32 {
        // SAFETY: a live instance.
        unsafe { (*self.raw.0).flags }
    }

    fn io(&self) -> (usize, usize) {
        // SAFETY: a live instance.
        unsafe { ((*self.raw.0).num_inputs.max(0) as usize, (*self.raw.0).num_outputs.max(0) as usize) }
    }
}

impl Drop for Shared {
    fn drop(&mut self) {
        let raw = self.raw;
        let host = self.host.take();
        let key = self as *const Shared as usize;
        main_thread::post(move || {
            let raw = raw;
            // its window belongs to the plugin and goes first
            if !crate::editor::forget(key) {
                log::error!("a VST2 plugin's window was busy while the plugin closed; the plugin is left open");
                std::mem::forget(host);
                return;
            }
            // SAFETY: the last user of a live instance; nothing touches it afterwards.
            unsafe {
                dispatch(raw.0, EFF_STOP_PROCESS, 0, 0, NULL, 0.0);
                dispatch(raw.0, EFF_MAINS_CHANGED, 0, 0, NULL, 0.0);
                dispatch(raw.0, EFF_CLOSE, 0, 0, NULL, 0.0);
            }
            drop(host);
        });
    }
}

/// Create and start an instance. UI thread.
fn open_shared(
    path: String,
    cid: String,
    state: Option<Vec<u8>>,
    sample_rate: f32,
    max_block: usize,
    instrument: bool,
) -> Result<Arc<Shared>, String> {
    let raw = create(Path::new(&path), &cid)?;
    let e = raw.0;
    let host = HostData::new(sample_rate, max_block);
    // SAFETY: a live instance; `resvd1` is the host's to use, and the data outlives the instance.
    let (name, vendor, synth, defaults) = unsafe {
        (*e).resvd1 = (&*host as *const HostData) as isize;
        let mut name = string(e, EFF_GET_EFFECT_NAME, 0);
        if name.is_empty() {
            name = string(e, EFF_GET_PRODUCT_STRING, 0);
        }
        if name.is_empty() {
            name = Path::new(&path).file_stem().map_or_else(|| "VST2 plugin".to_owned(), |s| s.to_string_lossy().into_owned());
        }
        let vendor = string(e, EFF_GET_VENDOR_STRING, 0);
        let category = dispatch(e, EFF_GET_PLUG_CATEGORY, 0, 0, NULL, 0.0);
        let synth = (*e).flags & FLAG_IS_SYNTH != 0 || category == CATEGORY_SYNTH;
        let count = (*e).num_params.clamp(0, 8192);
        let defaults: Vec<f32> = (0..count).map(|i| get_param(e, i)).collect();
        (name, vendor, synth, defaults)
    };
    let info = PluginInfo { path, cid, name, vendor, category: if synth { "Instrument" } else { "Fx" }.to_owned() };
    let shared = Arc::new(Shared { raw, host: Some(host), info, defaults, editor_open: AtomicBool::new(false) });
    let (inputs, outputs) = shared.io();
    if outputs == 0 {
        return Err(format!("{} has no audio outputs", shared.info.name));
    }
    if !instrument && inputs == 0 {
        return Err(format!("{} is an instrument, not an effect: add it to the Channel Rack", shared.info.name));
    }
    // SAFETY: a live instance.
    unsafe {
        dispatch(e, EFF_SET_PROCESS_PRECISION, 0, 0, NULL, 0.0);
        dispatch(e, EFF_SET_SAMPLE_RATE, 0, 0, NULL, sample_rate);
        dispatch(e, EFF_SET_BLOCK_SIZE, 0, max_block as isize, NULL, 0.0);
    }
    if let Some(state) = &state {
        if let Err(err) = restore_state(e, state) {
            log::warn!("{}: its saved settings could not be restored ({err})", shared.info.name);
        }
    }
    // SAFETY: a live instance.
    unsafe {
        dispatch(e, EFF_MAINS_CHANGED, 0, 1, NULL, 0.0);
        dispatch(e, EFF_START_PROCESS, 0, 0, NULL, 0.0);
    }
    Ok(shared)
}

fn open_on_ui(
    path: &str,
    cid: &str,
    state: Option<&[u8]>,
    sample_rate: f32,
    max_block: usize,
    instrument: bool,
) -> Result<Arc<Shared>, String> {
    let (path, cid, state) = (path.to_owned(), cid.to_owned(), state.map(<[u8]>::to_vec));
    main_thread::run(move || open_shared(path, cid, state, sample_rate, max_block.max(1), instrument)).and_then(|r| r)
}

/// Stop, re-tell the format, start again. UI thread.
fn reconfigure(raw: Raw, sample_rate: f32, max_block: usize) {
    let e = raw.0;
    // SAFETY: a live instance (its `Shared` is held by the caller).
    unsafe {
        dispatch(e, EFF_STOP_PROCESS, 0, 0, NULL, 0.0);
        dispatch(e, EFF_MAINS_CHANGED, 0, 0, NULL, 0.0);
        dispatch(e, EFF_SET_SAMPLE_RATE, 0, 0, NULL, sample_rate);
        dispatch(e, EFF_SET_BLOCK_SIZE, 0, max_block as isize, NULL, 0.0);
        dispatch(e, EFF_MAINS_CHANGED, 0, 1, NULL, 0.0);
        dispatch(e, EFF_START_PROCESS, 0, 0, NULL, 0.0);
    }
}

// ------------------------------------------------------------------------------- state

const STATE_MAGIC: &[u8; 4] = b"MSK2";

fn le_u32(b: &[u8]) -> u32 {
    u32::from_le_bytes([b[0], b[1], b[2], b[3]])
}

/// The plugin's settings: its own chunk when it has one, else every parameter's value; and its
/// program. UI thread.
fn save_state(e: *mut AEffect) -> Vec<u8> {
    let mut out = Vec::with_capacity(64);
    out.extend_from_slice(STATE_MAGIC);
    out.push(1);
    // SAFETY: a live instance; the chunk pointer the plugin hands back is valid until its next call.
    unsafe {
        let program = dispatch(e, EFF_GET_PROGRAM, 0, 0, NULL, 0.0) as i32;
        if (*e).flags & FLAG_PROGRAM_CHUNKS != 0 {
            let mut data: *mut c_void = std::ptr::null_mut();
            let size = dispatch(e, EFF_GET_CHUNK, 0, 0, (&mut data as *mut *mut c_void).cast(), 0.0);
            if size > 0 && !data.is_null() {
                out.push(0);
                out.extend_from_slice(&program.to_le_bytes());
                out.extend_from_slice(&(size as u32).to_le_bytes());
                out.extend_from_slice(std::slice::from_raw_parts(data.cast::<u8>(), size as usize));
                return out;
            }
        }
        let count = (*e).num_params.clamp(0, 8192);
        out.push(1);
        out.extend_from_slice(&program.to_le_bytes());
        out.extend_from_slice(&(count as u32).to_le_bytes());
        for i in 0..count {
            out.extend_from_slice(&get_param(e, i).to_le_bytes());
        }
    }
    out
}

/// Put settings saved by [`save_state`] back, or the chunk of one program from a preset file (mode 2,
/// `app/src/fl_preset.rs`). UI thread, before the plugin is started.
fn restore_state(e: *mut AEffect, bytes: &[u8]) -> Result<(), String> {
    if bytes.len() < 14 || &bytes[..4] != STATE_MAGIC {
        return Err("these are not VST2 settings saved by Infinite Audios".into());
    }
    let mode = bytes[5];
    let program = le_u32(&bytes[6..10]) as i32;
    let count = le_u32(&bytes[10..14]) as usize;
    let body = &bytes[14..];
    // SAFETY: a live instance; the chunk copy outlives the call.
    unsafe {
        if program >= 0 && program < (*e).num_programs {
            dispatch(e, EFF_SET_PROGRAM, 0, program as isize, NULL, 0.0);
        }
        match mode {
            0 | 2 => {
                if body.len() < count {
                    return Err("the saved chunk is cut short".into());
                }
                let mut chunk = body[..count].to_vec();
                dispatch(e, EFF_SET_CHUNK, i32::from(mode == 2), count as isize, chunk.as_mut_ptr().cast(), 0.0);
            }
            1 => {
                if body.len() < count * 4 {
                    return Err("the saved parameters are cut short".into());
                }
                for i in 0..count {
                    let v = f32::from_le_bytes([body[i * 4], body[i * 4 + 1], body[i * 4 + 2], body[i * 4 + 3]]);
                    set_param(e, i as i32, v);
                }
            }
            _ => return Err("unknown settings format".into()),
        }
    }
    Ok(())
}

// ------------------------------------------------------------------------------- audio

/// Preallocated plugin buffers (inputs and outputs are separate: VST2 processes out of place).
struct Buffers {
    ins: Vec<Vec<f32>>,
    outs: Vec<Vec<f32>>,
    in_ptrs: Vec<*mut f32>,
    out_ptrs: Vec<*mut f32>,
    max_block: usize,
}

impl Buffers {
    fn new(inputs: usize, outputs: usize, max_block: usize) -> Self {
        // never fewer than two of each: some plugins read a channel they did not declare
        let (inputs, outputs, max_block) = (inputs.max(2), outputs.max(2), max_block.max(1));
        Self {
            ins: (0..inputs).map(|_| vec![0.0; max_block]).collect(),
            outs: (0..outputs).map(|_| vec![0.0; max_block]).collect(),
            in_ptrs: vec![std::ptr::null_mut(); inputs],
            out_ptrs: vec![std::ptr::null_mut(); outputs],
            max_block,
        }
    }

    /// Run the plugin over `frames` frames of `ins` into `outs`. Audio thread.
    fn run(&mut self, e: *mut AEffect, frames: usize) {
        for (p, b) in self.in_ptrs.iter_mut().zip(self.ins.iter_mut()) {
            *p = b.as_mut_ptr();
        }
        for (p, b) in self.out_ptrs.iter_mut().zip(self.outs.iter_mut()) {
            b[..frames].fill(0.0);
            *p = b.as_mut_ptr();
        }
        // SAFETY: a live instance; every pointer covers `max_block >= frames` floats.
        unsafe {
            if let Some(f) = (*e).process_replacing {
                f(e, self.in_ptrs.as_mut_ptr(), self.out_ptrs.as_mut_ptr(), frames as i32);
            } else if let Some(f) = (*e).process {
                // the old accumulating call adds into the (zeroed) outputs
                f(e, self.in_ptrs.as_mut_ptr(), self.out_ptrs.as_mut_ptr(), frames as i32);
            }
        }
    }

    /// The plugin's first two outputs into `l` and `r` (a mono plugin into both).
    fn out_to(&self, outputs: usize, l: &mut [f32], r: &mut [f32], frames: usize) {
        l[..frames].copy_from_slice(&self.outs[0][..frames]);
        let right = if outputs >= 2 { &self.outs[1] } else { &self.outs[0] };
        r[..frames].copy_from_slice(&right[..frames]);
    }
}

/// The transport as the plugin sees it (`audioMasterGetTime`). Audio thread.
fn set_time(host: *const HostData, ctx: &ProcessCtx, sample_pos: f64) {
    // SAFETY: the host data lives as long as the plugin; only the audio thread writes it.
    let Some(host) = (unsafe { host.as_ref() }) else { return };
    let t = unsafe { &mut *host.time.get() };
    t.sample_pos = sample_pos;
    t.sample_rate = f64::from(ctx.sample_rate);
    t.ppq_pos = ctx.beat;
    t.tempo = if ctx.bpm > 0.0 { ctx.bpm } else { 120.0 };
    t.bar_start_pos = (ctx.beat / 4.0).floor() * 4.0;
    t.time_sig_numerator = 4;
    t.time_sig_denominator = 4;
    t.flags =
        TIME_PPQ_POS_VALID | TIME_TEMPO_VALID | TIME_BARS_VALID | TIME_SIG_VALID | if ctx.playing { TIME_TRANSPORT_PLAYING } else { 0 };
}

/// A VST2 insert effect, run by the audio thread.
pub struct Vst2Effect {
    shared: Arc<Shared>,
    host: *const HostData,
    buf: Buffers,
    inputs: usize,
    outputs: usize,
    sample_rate: f32,
    sample_pos: f64,
}

// SAFETY: moved to the audio thread whole and used by one thread at a time; the pointers
// point into its own buffers and the plugin's data, alive while `shared` is.
unsafe impl Send for Vst2Effect {}

impl Processor for Vst2Effect {
    fn prepare(&mut self, sample_rate: f32, max_block: usize) {
        if sample_rate != self.sample_rate || max_block > self.buf.max_block {
            let raw = self.shared.raw;
            let _ = main_thread::run(move || reconfigure(raw, sample_rate, max_block.max(1)));
            // SAFETY: the host data lives as long as `shared`.
            if let Some(h) = unsafe { self.host.as_ref() } {
                h.set_format(sample_rate, max_block);
            }
            self.sample_rate = sample_rate;
            self.buf = Buffers::new(self.inputs, self.outputs, max_block);
        }
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32], ctx: &ProcessCtx) {
        let n = l.len().min(r.len()).min(self.buf.max_block);
        if n == 0 {
            return;
        }
        let first_silent = if self.inputs == 1 {
            for i in 0..n {
                self.buf.ins[0][i] = 0.5 * (l[i] + r[i]);
            }
            1
        } else {
            self.buf.ins[0][..n].copy_from_slice(&l[..n]);
            self.buf.ins[1][..n].copy_from_slice(&r[..n]);
            2
        };
        for extra in self.buf.ins.iter_mut().skip(first_silent) {
            extra[..n].fill(0.0);
        }
        set_time(self.host, ctx, self.sample_pos);
        let e = self.shared.effect();
        self.buf.run(e, n);
        self.buf.out_to(self.outputs, l, r, n);
        self.sample_pos += n as f64;
    }

    fn set_plugin_param(&mut self, param_id: u32, normalized: f32) {
        // SAFETY: a live instance; VST2 allows parameter changes from the audio thread.
        unsafe { set_param(self.shared.effect(), param_id as i32, normalized) };
    }

    fn latency_samples(&self) -> usize {
        // SAFETY: a live instance.
        unsafe { (*self.shared.effect()).initial_delay.max(0) as usize }
    }
}

/// A VST2 instrument playing a Channel Rack channel, run by the audio thread.
pub struct Vst2Instrument {
    shared: Arc<Shared>,
    host: *const HostData,
    buf: Buffers,
    inputs: usize,
    outputs: usize,
    sample_rate: f32,
    sample_pos: f64,
    midi: Box<[VstMidiEvent; MAX_EVENTS]>,
    events: Box<VstEvents>,
}

// SAFETY: as for `Vst2Effect`; `events` points into `midi`, both owned here.
unsafe impl Send for Vst2Instrument {}

/// One engine event as a MIDI message at its frame.
fn midi_of(ev: &InstEvent) -> VstMidiEvent {
    let mut m = VstMidiEvent::empty();
    m.delta_frames = ev.offset as i32;
    let v7 = |x: f32| (x.clamp(0.0, 1.0) * 127.0).round() as u8;
    let data = match ev.msg {
        InstMsg::NoteOn { key, vel, tuning, .. } => {
            m.detune = tuning.clamp(-64.0, 63.0).round() as i8;
            [0x90, key.min(127), v7(vel).max(1), 0]
        }
        InstMsg::NoteOff { key, .. } => [0x80, key.min(127), 64, 0],
        InstMsg::Control { cc, value } => [0xB0, cc.min(127), v7(value), 0],
        InstMsg::Bend(v) => {
            let b = (v.clamp(0.0, 1.0) * 16383.0).round() as u16;
            [0xE0, (b & 0x7f) as u8, ((b >> 7) & 0x7f) as u8, 0]
        }
    };
    m.midi_data = data;
    m
}

impl Instrument for Vst2Instrument {
    fn prepare(&mut self, sample_rate: f32, max_block: usize) {
        if sample_rate != self.sample_rate || max_block > self.buf.max_block {
            let raw = self.shared.raw;
            let _ = main_thread::run(move || reconfigure(raw, sample_rate, max_block.max(1)));
            // SAFETY: the host data lives as long as `shared`.
            if let Some(h) = unsafe { self.host.as_ref() } {
                h.set_format(sample_rate, max_block);
            }
            self.sample_rate = sample_rate;
            self.buf = Buffers::new(self.inputs, self.outputs, max_block);
        }
    }

    fn process(&mut self, events: &[InstEvent], l: &mut [f32], r: &mut [f32], ctx: &ProcessCtx) {
        let n = l.len().min(r.len()).min(self.buf.max_block);
        if n == 0 {
            return;
        }
        let count = events.len().min(MAX_EVENTS);
        for (slot, ev) in self.midi.iter_mut().zip(events.iter().take(count)) {
            *slot = midi_of(ev);
        }
        for i in 0..count {
            self.events.events[i] = &mut self.midi[i] as *mut VstMidiEvent;
        }
        self.events.num_events = count as i32;
        set_time(self.host, ctx, self.sample_pos);
        let e = self.shared.effect();
        if count > 0 {
            // SAFETY: a live instance; the events live in this struct for the whole call.
            unsafe { dispatch(e, EFF_PROCESS_EVENTS, 0, 0, (&mut *self.events as *mut VstEvents).cast(), 0.0) };
        }
        for b in self.buf.ins.iter_mut() {
            b[..n].fill(0.0);
        }
        self.buf.run(e, n);
        self.buf.out_to(self.outputs, l, r, n);
        self.sample_pos += n as f64;
    }

    fn set_plugin_param(&mut self, param_id: u32, normalized: f32) {
        // SAFETY: a live instance.
        unsafe { set_param(self.shared.effect(), param_id as i32, normalized) };
    }
}

// ------------------------------------------------------------------------------- handle

/// Everything about a live VST2 plugin except its audio: parameters, settings, its window.
/// Cheap to clone; `Send + Sync`.
#[derive(Clone)]
pub struct Vst2Handle {
    pub(crate) shared: Arc<Shared>,
}

fn read_params(s: &Shared) -> Vec<ParamInfo> {
    let e = s.effect();
    // SAFETY: a live instance.
    let count = unsafe { (*e).num_params }.clamp(0, 8192);
    (0..count)
        .map(|i| {
            // SAFETY: a live instance; `i` is one of its parameters.
            let (value, name, display, label) = unsafe {
                (get_param(e, i), string(e, EFF_GET_PARAM_NAME, i), string(e, EFF_GET_PARAM_DISPLAY, i), string(e, EFF_GET_PARAM_LABEL, i))
            };
            let display = if label.is_empty() { display } else { format!("{display} {label}") };
            ParamInfo {
                id: i as u32,
                name: if name.is_empty() { format!("Parameter {}", i + 1) } else { name },
                value: f64::from(value),
                display,
                def: f64::from(s.defaults.get(i as usize).copied().unwrap_or(value)),
            }
        })
        .collect()
}

impl Vst2Handle {
    pub fn info(&self) -> &PluginInfo {
        &self.shared.info
    }

    /// Every parameter, normalized 0..1, with the plugin's own text for its value.
    pub fn params(&self) -> Vec<ParamInfo> {
        let shared = Arc::clone(&self.shared);
        main_thread::run(move || read_params(&shared)).unwrap_or_default()
    }

    /// Set parameter `id` to `value` (normalized 0..1).
    pub fn set_param(&self, id: u32, value: f64) -> Result<(), String> {
        // SAFETY: a live instance; VST2 parameters may be set from any thread.
        unsafe {
            let e = self.shared.effect();
            if id as i32 >= (*e).num_params {
                return Err(format!("{} has no parameter {id}", self.shared.info.name));
            }
            set_param(e, id as i32, value as f32);
        }
        Ok(())
    }

    /// The plugin's settings, as a project saves them.
    pub fn get_state(&self) -> Result<Vec<u8>, String> {
        let raw = self.shared.raw;
        let keep = Arc::clone(&self.shared);
        main_thread::run(move || {
            let raw = raw;
            let state = save_state(raw.0);
            drop(keep);
            state
        })
    }

    /// The plugin's latency in samples, for delay compensation.
    pub fn latency(&self) -> usize {
        // SAFETY: a live instance.
        unsafe { (*self.shared.effect()).initial_delay.max(0) as usize }
    }

    /// Whether the plugin has a window of its own.
    pub fn has_editor(&self) -> bool {
        self.shared.flags() & FLAG_HAS_EDITOR != 0
    }

    pub fn is_editor_open(&self) -> bool {
        self.shared.editor_open.load(Ordering::Acquire)
    }

    /// Open (or bring forward) the plugin's window under Infinite Audios's header. UI thread.
    pub fn open_editor(&self, windows: &wave_plugin_windows::Service, label: &wave_plugin_windows::Label) -> Result<(), String> {
        crate::editor::open(&self.shared, windows, label)
    }

    /// Close the plugin's window (nothing when it is closed). UI thread.
    pub fn close_editor(&self) -> Result<(), String> {
        crate::editor::close(&self.shared);
        Ok(())
    }

    /// Keep the plugin's window on top of the app's. UI thread.
    pub fn set_editor_pinned(&self, pinned: bool) {
        crate::editor::set_pinned(&self.shared, pinned);
    }
}

/// A VST2 effect for a mixer insert. `cid`: the plugin's unique id (from the scan).
pub fn instantiate(
    path: &str,
    cid: &str,
    state: Option<&[u8]>,
    sample_rate: f32,
    max_block: usize,
) -> Result<(Box<dyn Processor>, Vst2Handle), String> {
    let shared = open_on_ui(path, cid, state, sample_rate, max_block, false)?;
    let (inputs, outputs) = shared.io();
    let effect = Vst2Effect {
        host: shared.host_ptr(),
        buf: Buffers::new(inputs, outputs, max_block),
        inputs,
        outputs,
        sample_rate,
        sample_pos: 0.0,
        shared: Arc::clone(&shared),
    };
    Ok((Box::new(effect), Vst2Handle { shared }))
}

/// A VST2 instrument for a Channel Rack channel.
pub fn instantiate_instrument(
    path: &str,
    cid: &str,
    state: Option<&[u8]>,
    sample_rate: f32,
    max_block: usize,
) -> Result<(Box<dyn Instrument>, Vst2Handle), String> {
    let shared = open_on_ui(path, cid, state, sample_rate, max_block, true)?;
    let (inputs, outputs) = shared.io();
    let inst = Vst2Instrument {
        host: shared.host_ptr(),
        buf: Buffers::new(inputs, outputs, max_block),
        inputs,
        outputs,
        sample_rate,
        sample_pos: 0.0,
        midi: Box::new([VstMidiEvent::empty(); MAX_EVENTS]),
        events: Box::new(VstEvents { num_events: 0, reserved: 0, events: [std::ptr::null_mut(); MAX_EVENTS] }),
        shared: Arc::clone(&shared),
    };
    Ok((Box::new(inst), Vst2Handle { shared }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notes_become_midi_at_their_frame() {
        let on = midi_of(&InstEvent { offset: 7, msg: InstMsg::NoteOn { key: 60, vel: 1.0, id: 1, tuning: 0.0 } });
        assert_eq!((on.delta_frames, on.midi_data), (7, [0x90, 60, 127, 0]));
        let off = midi_of(&InstEvent { offset: 0, msg: InstMsg::NoteOff { key: 60, id: 1 } });
        assert_eq!(off.midi_data[0], 0x80);
        let bend = midi_of(&InstEvent { offset: 0, msg: InstMsg::Bend(0.5) });
        assert_eq!(bend.midi_data[0], 0xE0);
        assert_eq!(u16::from(bend.midi_data[1]) | (u16::from(bend.midi_data[2]) << 7), 8192);
        assert_eq!(std::mem::size_of::<VstMidiEvent>(), 32);
    }
}
