//! The VST 2.4 binary interface: the structures and numbers a plugin DLL and its host agree on.
//! Written from the publicly documented interface (as hosts such as LMMS's VeSTige and the
//! `vst` crate do), not from Steinberg's SDK, which is no longer licensed.

#![allow(dead_code)]

use std::ffi::c_void;

/// `'VstP'`: every `AEffect` starts with it.
pub const MAGIC: i32 = 0x5673_7450;

pub type HostCallback = unsafe extern "C" fn(*mut AEffect, i32, i32, isize, *mut c_void, f32) -> isize;
pub type DispatcherProc = unsafe extern "C" fn(*mut AEffect, i32, i32, isize, *mut c_void, f32) -> isize;
pub type ProcessProc = unsafe extern "C" fn(*mut AEffect, *mut *mut f32, *mut *mut f32, i32);
pub type ProcessDoubleProc = unsafe extern "C" fn(*mut AEffect, *mut *mut f64, *mut *mut f64, i32);
pub type SetParameterProc = unsafe extern "C" fn(*mut AEffect, i32, f32);
pub type GetParameterProc = unsafe extern "C" fn(*mut AEffect, i32) -> f32;
/// `VSTPluginMain` (or the older `main`): the DLL's one export.
pub type PluginMain = unsafe extern "C" fn(HostCallback) -> *mut AEffect;

/// A plugin instance, as the plugin lays it out.
#[repr(C)]
pub struct AEffect {
    pub magic: i32,
    pub dispatcher: Option<DispatcherProc>,
    /// The old accumulating `process` (adds into the outputs).
    pub process: Option<ProcessProc>,
    pub set_parameter: Option<SetParameterProc>,
    pub get_parameter: Option<GetParameterProc>,
    pub num_programs: i32,
    pub num_params: i32,
    pub num_inputs: i32,
    pub num_outputs: i32,
    pub flags: i32,
    /// Reserved for the host: Infinite Audios keeps its per-instance data here.
    pub resvd1: isize,
    pub resvd2: isize,
    /// Latency in samples.
    pub initial_delay: i32,
    pub real_qualities: i32,
    pub off_qualities: i32,
    pub io_ratio: f32,
    pub object: *mut c_void,
    pub user: *mut c_void,
    pub unique_id: i32,
    pub version: i32,
    pub process_replacing: Option<ProcessProc>,
    pub process_double_replacing: Option<ProcessDoubleProc>,
    pub future: [u8; 56],
}

// --- AEffect::flags
pub const FLAG_HAS_EDITOR: i32 = 1 << 0;
pub const FLAG_CAN_REPLACING: i32 = 1 << 4;
pub const FLAG_PROGRAM_CHUNKS: i32 = 1 << 5;
pub const FLAG_IS_SYNTH: i32 = 1 << 8;

// --- host -> plugin (dispatcher opcodes)
pub const EFF_OPEN: i32 = 0;
pub const EFF_CLOSE: i32 = 1;
pub const EFF_SET_PROGRAM: i32 = 2;
pub const EFF_GET_PROGRAM: i32 = 3;
pub const EFF_GET_PARAM_LABEL: i32 = 6;
pub const EFF_GET_PARAM_DISPLAY: i32 = 7;
pub const EFF_GET_PARAM_NAME: i32 = 8;
pub const EFF_SET_SAMPLE_RATE: i32 = 10;
pub const EFF_SET_BLOCK_SIZE: i32 = 11;
pub const EFF_MAINS_CHANGED: i32 = 12;
pub const EFF_EDIT_GET_RECT: i32 = 13;
pub const EFF_EDIT_OPEN: i32 = 14;
pub const EFF_EDIT_CLOSE: i32 = 15;
pub const EFF_EDIT_IDLE: i32 = 19;
pub const EFF_GET_CHUNK: i32 = 23;
pub const EFF_SET_CHUNK: i32 = 24;
pub const EFF_PROCESS_EVENTS: i32 = 25;
pub const EFF_GET_PLUG_CATEGORY: i32 = 35;
pub const EFF_GET_EFFECT_NAME: i32 = 45;
pub const EFF_GET_VENDOR_STRING: i32 = 47;
pub const EFF_GET_PRODUCT_STRING: i32 = 48;
pub const EFF_SHELL_GET_NEXT_PLUGIN: i32 = 70;
pub const EFF_START_PROCESS: i32 = 71;
pub const EFF_STOP_PROCESS: i32 = 72;
pub const EFF_SET_PROCESS_PRECISION: i32 = 77;

// --- plugin -> host (host callback opcodes)
pub const AM_AUTOMATE: i32 = 0;
pub const AM_VERSION: i32 = 1;
pub const AM_CURRENT_ID: i32 = 2;
pub const AM_IDLE: i32 = 3;
pub const AM_WANT_MIDI: i32 = 6;
pub const AM_GET_TIME: i32 = 7;
pub const AM_PROCESS_EVENTS: i32 = 8;
pub const AM_IO_CHANGED: i32 = 13;
pub const AM_SIZE_WINDOW: i32 = 15;
pub const AM_GET_SAMPLE_RATE: i32 = 16;
pub const AM_GET_BLOCK_SIZE: i32 = 17;
pub const AM_GET_CURRENT_PROCESS_LEVEL: i32 = 23;
pub const AM_GET_AUTOMATION_STATE: i32 = 24;
pub const AM_GET_VENDOR_STRING: i32 = 32;
pub const AM_GET_PRODUCT_STRING: i32 = 33;
pub const AM_GET_VENDOR_VERSION: i32 = 34;
pub const AM_CAN_DO: i32 = 37;
pub const AM_GET_LANGUAGE: i32 = 38;
pub const AM_UPDATE_DISPLAY: i32 = 42;
pub const AM_BEGIN_EDIT: i32 = 43;
pub const AM_END_EDIT: i32 = 44;

// --- plugin categories (effGetPlugCategory)
pub const CATEGORY_SYNTH: isize = 2;
pub const CATEGORY_SHELL: isize = 10;
pub const CATEGORY_GENERATOR: isize = 11;

/// Most MIDI events one block hands an instrument.
pub const MAX_EVENTS: usize = 512;
pub const MIDI_TYPE: i32 = 1;

/// One MIDI message at a frame of the block (`VstMidiEvent`, 32 bytes).
#[repr(C)]
#[derive(Clone, Copy)]
pub struct VstMidiEvent {
    pub kind: i32,
    pub byte_size: i32,
    pub delta_frames: i32,
    pub flags: i32,
    pub note_length: i32,
    pub note_offset: i32,
    pub midi_data: [u8; 4],
    pub detune: i8,
    pub note_off_velocity: u8,
    pub reserved1: u8,
    pub reserved2: u8,
}

impl VstMidiEvent {
    pub const fn empty() -> Self {
        Self {
            kind: MIDI_TYPE,
            byte_size: std::mem::size_of::<VstMidiEvent>() as i32,
            delta_frames: 0,
            flags: 0,
            note_length: 0,
            note_offset: 0,
            midi_data: [0; 4],
            detune: 0,
            note_off_velocity: 0,
            reserved1: 0,
            reserved2: 0,
        }
    }
}

/// `VstEvents` with room for [`MAX_EVENTS`] (the plugin reads `num_events` of them).
#[repr(C)]
pub struct VstEvents {
    pub num_events: i32,
    pub reserved: isize,
    pub events: [*mut VstMidiEvent; MAX_EVENTS],
}

/// What `audioMasterGetTime` answers.
#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct VstTimeInfo {
    pub sample_pos: f64,
    pub sample_rate: f64,
    pub nano_seconds: f64,
    pub ppq_pos: f64,
    pub tempo: f64,
    pub bar_start_pos: f64,
    pub cycle_start_pos: f64,
    pub cycle_end_pos: f64,
    pub time_sig_numerator: i32,
    pub time_sig_denominator: i32,
    pub smpte_offset: i32,
    pub smpte_frame_rate: i32,
    pub samples_to_next_clock: i32,
    pub flags: i32,
}

pub const TIME_TRANSPORT_PLAYING: i32 = 1 << 1;
pub const TIME_PPQ_POS_VALID: i32 = 1 << 9;
pub const TIME_TEMPO_VALID: i32 = 1 << 10;
pub const TIME_BARS_VALID: i32 = 1 << 11;
pub const TIME_SIG_VALID: i32 = 1 << 13;

/// The editor's rectangle (`effEditGetRect`).
#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct ERect {
    pub top: i16,
    pub left: i16,
    pub bottom: i16,
    pub right: i16,
}
