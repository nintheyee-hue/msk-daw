//! What Infinite Audios answers a VST2 plugin that calls its host (`audioMasterCallback`).

use std::cell::UnsafeCell;
use std::ffi::{c_char, c_void, CStr};
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU32, AtomicU64, Ordering};

use crate::sys::*;

/// The unique id of the plugin being created: a shell DLL (Waves' WaveShell) asks for it to
/// know which of its plugins to make. 0 = the DLL's own plugin.
pub(crate) static CURRENT_ID: AtomicI32 = AtomicI32::new(0);

/// Per instance, pointed to by `AEffect::resvd1` (the host's own field).
pub(crate) struct HostData {
    sample_rate: AtomicU32,
    block: AtomicU32,
    /// Written by the audio thread before each block, read by the plugin inside it.
    pub(crate) time: UnsafeCell<VstTimeInfo>,
    /// The size the plugin asked its window to be (`audioMasterSizeWindow`), width << 32 | height; 0 = none.
    resize: AtomicU64,
    /// The plugin reported a parameter change of its own (its window was used).
    pub(crate) touched: AtomicBool,
}

// SAFETY: `time` is written only by the audio thread and read by the plugin during the call
// that thread makes; everything else is atomic.
unsafe impl Sync for HostData {}
unsafe impl Send for HostData {}

impl HostData {
    pub(crate) fn new(sample_rate: f32, block: usize) -> Box<Self> {
        let time = VstTimeInfo {
            sample_rate: f64::from(sample_rate),
            tempo: 120.0,
            time_sig_numerator: 4,
            time_sig_denominator: 4,
            ..VstTimeInfo::default()
        };
        Box::new(Self {
            sample_rate: AtomicU32::new(sample_rate.to_bits()),
            block: AtomicU32::new(block as u32),
            time: UnsafeCell::new(time),
            resize: AtomicU64::new(0),
            touched: AtomicBool::new(false),
        })
    }

    pub(crate) fn set_format(&self, sample_rate: f32, block: usize) {
        self.sample_rate.store(sample_rate.to_bits(), Ordering::Relaxed);
        self.block.store(block as u32, Ordering::Relaxed);
    }

    /// The window size the plugin asked for since the last call.
    pub(crate) fn take_resize(&self) -> Option<(u32, u32)> {
        let v = self.resize.swap(0, Ordering::AcqRel);
        (v != 0).then_some(((v >> 32) as u32, (v & 0xffff_ffff) as u32))
    }
}

/// # Safety
/// `effect` is null or a live instance whose `resvd1` is 0 or points to its live `HostData`.
unsafe fn data<'a>(effect: *mut AEffect) -> Option<&'a HostData> {
    if effect.is_null() {
        return None;
    }
    ((*effect).resvd1 as *const HostData).as_ref()
}

fn write_str(ptr: *mut c_void, s: &str, cap: usize) {
    if ptr.is_null() || cap == 0 {
        return;
    }
    let bytes = s.as_bytes();
    let n = bytes.len().min(cap - 1);
    // SAFETY: the plugin hands a buffer of at least `cap` bytes (64 for these strings).
    unsafe {
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr.cast::<u8>(), n);
        *ptr.cast::<u8>().add(n) = 0;
    }
}

/// What the host says yes to (`audioMasterCanDo`).
const CAN_DO: &[&str] = &[
    "sendVstEvents",
    "sendVstMidiEvent",
    "sendVstTimeInfo",
    "receiveVstEvents",
    "receiveVstMidiEvent",
    "sizeWindow",
    "startStopProcess",
    "supplyIdle",
    "shellCategory",
];

/// The host callback every plugin gets.
///
/// # Safety
/// Called by plugins with the arguments of the VST 2.4 interface.
pub(crate) unsafe extern "C" fn host_callback(
    effect: *mut AEffect,
    opcode: i32,
    index: i32,
    value: isize,
    ptr: *mut c_void,
    _opt: f32,
) -> isize {
    let d = data(effect);
    match opcode {
        AM_VERSION => 2400,
        AM_CURRENT_ID => CURRENT_ID.load(Ordering::Acquire) as isize,
        AM_IDLE => 0,
        AM_WANT_MIDI => 1,
        AM_GET_TIME => d.map_or(0, |d| d.time.get() as isize),
        AM_SIZE_WINDOW => match d {
            Some(d) if index > 0 && value > 0 => {
                d.resize.store(((index as u64) << 32) | (value as u64 & 0xffff_ffff), Ordering::Release);
                1
            }
            _ => 0,
        },
        AM_GET_SAMPLE_RATE => d.map_or(48_000, |d| f32::from_bits(d.sample_rate.load(Ordering::Relaxed)) as isize),
        AM_GET_BLOCK_SIZE => d.map_or(512, |d| d.block.load(Ordering::Relaxed) as isize),
        AM_GET_AUTOMATION_STATE => 1,
        AM_GET_VENDOR_STRING => {
            write_str(ptr, "Infinite Audios", 64);
            1
        }
        AM_GET_PRODUCT_STRING => {
            write_str(ptr, "Infinite Audios DAW", 64);
            1
        }
        AM_GET_VENDOR_VERSION => 1000,
        AM_CAN_DO => {
            if ptr.is_null() {
                0
            } else {
                CStr::from_ptr(ptr as *const c_char).to_str().map_or(0, |s| isize::from(CAN_DO.contains(&s)))
            }
        }
        AM_GET_LANGUAGE => 1,
        AM_AUTOMATE | AM_BEGIN_EDIT | AM_END_EDIT => {
            if let Some(d) = d {
                d.touched.store(true, Ordering::Relaxed);
            }
            0
        }
        _ => 0,
    }
}
