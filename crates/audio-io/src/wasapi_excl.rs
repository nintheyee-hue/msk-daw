//! WASAPI exclusive mode: the low-latency path for Windows devices without an ASIO driver
//! (USB microphones, webcams, onboard and HDMI outputs).
//!
//! Shared-mode WASAPI (what cpal opens) always calls back at the Windows audio engine's period,
//! 10 ms on almost every device, whatever buffer is asked for. Exclusive mode hands the device to
//! this app alone and runs at the device's own period: typically 3 ms on USB class devices (the
//! smallest a device accepts is its `GetDevicePeriod` minimum). Other apps' sound on that device
//! pauses while it is held.
//!
//! Each stream runs on its own thread: COM objects stay on the thread that made them, the thread
//! runs at MMCSS "Pro Audio" priority, and Windows wakes it with an event once per period. The
//! thread opens the device, negotiates a format the device takes natively (exclusive mode does
//! not convert), reports what it got, receives the processing closure and only then starts.
//! The loop allocates nothing, takes no lock and does no I/O; a fatal error is stored once and
//! the thread ends (the control layer reopens the device).
//!
//! The same thread also runs a microphone in shared mode with Windows' own sample-rate converter
//! ([`Mode::Converted`]): cpal opens shared capture only at the device's own rate, so a USB mic
//! that runs at 48 kHz could not record while the output (and so the engine) ran at 44.1 kHz.
//!
//! And it runs the low-delay mode that leaves other apps alone ([`Mode::Low`]): shared streams
//! opened through `IAudioClient3` at the smallest period the device's driver offers (about 3 ms on
//! many onboard outputs, the usual 10 ms on most USB ones). A normal shared output keeps the whole
//! Windows buffer full (about 22 ms); this one keeps one period waiting ([`Queue`]).

use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;

use windows::core::{GUID, HRESULT, PCWSTR};
use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
use windows::Win32::Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0};
use windows::Win32::Media::Audio::{
    eCapture, eConsole, eRender, EDataFlow, IAudioCaptureClient, IAudioClient, IAudioClient3, IAudioRenderClient, IMMDevice,
    IMMDeviceEnumerator, MMDeviceEnumerator, AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED, AUDCLNT_SHAREMODE_EXCLUSIVE, AUDCLNT_SHAREMODE_SHARED,
    AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM, AUDCLNT_STREAMFLAGS_EVENTCALLBACK, AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, DEVICE_STATE_ACTIVE,
    WAVEFORMATEX, WAVEFORMATEXTENSIBLE, WAVEFORMATEXTENSIBLE_0,
};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED, STGM_READ};
use windows::Win32::System::Performance::{QueryPerformanceCounter, QueryPerformanceFrequency};
use windows::Win32::System::Threading::{
    AvRevertMmThreadCharacteristics, AvSetMmThreadCharacteristicsW, CreateEventW, WaitForSingleObject,
};

/// `WAVE_FORMAT_EXTENSIBLE`.
const EXTENSIBLE: u16 = 0xFFFE;
const SUBTYPE_PCM: GUID = GUID::from_u128(0x00000001_0000_0010_8000_00aa00389b71);
const SUBTYPE_FLOAT: GUID = GUID::from_u128(0x00000003_0000_0010_8000_00aa00389b71);
/// `AUDCLNT_BUFFERFLAGS_DATA_DISCONTINUITY` and `AUDCLNT_BUFFERFLAGS_SILENT`.
const FLAG_DISCONTINUITY: u32 = 0x1;
const FLAG_SILENT: u32 = 0x2;
/// The largest period offered (frames): beyond this a shared-mode stream is as good.
pub(crate) const MAX_PERIOD: u32 = 4096;
/// No wake-up for this long means the device stopped (unplugged, taken by a driver reset).
const STALL_MS: u32 = 2_000;

/// How a stream holds its device.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Mode {
    /// This app alone, at the device's own period and native format.
    Exclusive,
    /// Shared with other apps through the Windows mixer, which converts the device's rate to the
    /// one asked for (capture only). The period is the mixer's (10 ms).
    Converted,
    /// Shared with other apps at the smallest period the device offers, with as little sound
    /// waiting as the computer manages. Runs at the rate Windows runs the device at.
    Low,
}

/// A microphone's shared period (seconds) worth taking in [`Mode::Low`]: a longer one is what the
/// normal path gives, and holding the microphone alone does better.
const LOW_CAPTURE_MAX_S: f64 = 0.005;
/// `AUDCLNT_E_ENGINE_PERIODICITY_LOCKED`: another app holds the device's period where it is.
const PERIOD_LOCKED: u32 = 0x8889_0028;

/// How much sound a low-delay shared output keeps waiting in Windows, in periods: what the buffer
/// setting asks for (one at least), and one more when the device keeps running dry. Windows does
/// not report that in shared mode, so it is measured: a device that plays silence for lack of
/// sound takes fewer frames than the clock says it should (wake-ups that come late, or a driver
/// that pulls sound in larger pieces than the period it reports).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Queue {
    period: u32,
    periods: u32,
    most: u32,
    bad: u32,
    good: u32,
    /// Where the running second began: the clock (frames) and the frames written by then.
    from: Option<(f64, u64)>,
    written: u64,
}

impl Queue {
    /// Seconds with sound missing before the queue grows, and clean ones that forget them.
    const BAD: u32 = 3;
    const GOOD: u32 = 10;

    /// `want`: frames asked for in the settings; `room`: frames Windows' buffer holds.
    pub(crate) fn new(want: u32, period: u32, room: u32) -> Self {
        let period = period.max(1);
        let most = (room / period).max(1);
        let periods = ((want + period / 2) / period).clamp(1, most);
        Queue { period, periods, most, bad: 0, good: 0, from: None, written: 0 }
    }

    /// Frames to keep waiting.
    pub(crate) fn target(&self) -> u32 {
        self.periods * self.period
    }

    /// `frames` more were handed to Windows.
    pub(crate) fn wrote(&mut self, frames: u32) {
        self.written += frames as u64;
    }

    /// A wake-up, before anything is written: `now` is the clock in frames, `waiting` what Windows
    /// still holds. Judges the device once a second (`rate` frames).
    pub(crate) fn wake(&mut self, now: f64, waiting: u32, rate: u32) {
        let played = self.written.saturating_sub(waiting as u64);
        let Some((at, had)) = self.from else {
            self.from = Some((now, played));
            return;
        };
        let clock = now - at;
        if clock < rate as f64 {
            return;
        }
        self.from = Some((now, played));
        let missing = clock - (played - had.min(played)) as f64;
        if missing < self.period as f64 {
            self.good += 1;
            if self.good >= Self::GOOD {
                self.bad = 0;
            }
            return;
        }
        self.good = 0;
        // a second full of gaps is not a hiccup: no waiting for two more
        self.bad += if missing >= 4.0 * self.period as f64 { Self::BAD } else { 1 };
        // (the longest a second can last: the app was asleep, not short of sound)
        if self.bad >= Self::BAD && clock < 2.0 * rate as f64 {
            self.periods = (self.periods + 1).min(self.most);
            self.bad = 0;
        }
    }
}

/// The shared period to run at: the smallest one that holds `want` frames (0: the smallest there
/// is). Only whole multiples of the driver's smallest are used: some drivers accept a period in
/// between and still take sound in pieces of their smallest (an S/PDIF output that offers 128 to
/// 480 frames took 512 at a time when it was opened at 480, and ran dry).
pub(crate) fn low_period(want: u32, min: u32, max: u32) -> u32 {
    let min = min.max(1);
    min * want.div_ceil(min).clamp(1, (max / min).max(1))
}

/// How much a converted capture stream may hold before Windows drops frames (100-ns units):
/// several mixer periods, so a late wake-up loses nothing.
const CONVERTED_BUFFER_HNS: i64 = 500_000;

/// A sample format a device may take natively in exclusive mode, in the order tried.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Sample {
    F32,
    I32,
    /// 24 valid bits in a 32-bit container (most USB audio class devices).
    I24in32,
    /// Packed 24-bit (3 bytes a sample).
    I24,
    I16,
}

impl Sample {
    const ALL: [Sample; 5] = [Sample::F32, Sample::I32, Sample::I24in32, Sample::I24, Sample::I16];

    fn bytes(self) -> usize {
        match self {
            Sample::F32 | Sample::I32 | Sample::I24in32 => 4,
            Sample::I24 => 3,
            Sample::I16 => 2,
        }
    }

    fn valid_bits(self) -> u16 {
        match self {
            Sample::F32 | Sample::I32 => 32,
            Sample::I24in32 | Sample::I24 => 24,
            Sample::I16 => 16,
        }
    }

    /// Writes `x` (clipped to full scale) as one sample at the start of `out`.
    #[inline]
    pub(crate) fn write(self, out: &mut [u8], x: f32) {
        let x = x.clamp(-1.0, 1.0);
        match self {
            Sample::F32 => out[..4].copy_from_slice(&x.to_le_bytes()),
            Sample::I32 => out[..4].copy_from_slice(&((x as f64 * 2_147_483_647.0) as i32).to_le_bytes()),
            Sample::I24in32 => out[..4].copy_from_slice(&(((x as f64 * 8_388_607.0) as i32) << 8).to_le_bytes()),
            Sample::I24 => out[..3].copy_from_slice(&((x as f64 * 8_388_607.0) as i32).to_le_bytes()[..3]),
            Sample::I16 => out[..2].copy_from_slice(&((x * 32_767.0) as i16).to_le_bytes()),
        }
    }

    /// Reads one sample from the start of `b` as a float in -1..1.
    #[inline]
    pub(crate) fn read(self, b: &[u8]) -> f32 {
        match self {
            Sample::F32 => f32::from_le_bytes([b[0], b[1], b[2], b[3]]),
            Sample::I32 | Sample::I24in32 => i32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f32 / 2_147_483_648.0,
            Sample::I24 => (i32::from_le_bytes([0, b[0], b[1], b[2]])) as f32 / 2_147_483_648.0,
            Sample::I16 => i16::from_le_bytes([b[0], b[1]]) as f32 / 32_768.0,
        }
    }
}

/// The exclusive-mode format: `WAVEFORMATEXTENSIBLE` for `rate`, `channels` and `s`.
fn format(rate: u32, channels: u16, s: Sample) -> WAVEFORMATEXTENSIBLE {
    let block = channels * s.bytes() as u16;
    let mask = match channels {
        1 => 0x4, // front centre
        2 => 0x3, // front left, front right
        _ => 0,
    };
    WAVEFORMATEXTENSIBLE {
        Format: WAVEFORMATEX {
            wFormatTag: EXTENSIBLE,
            nChannels: channels,
            nSamplesPerSec: rate,
            nAvgBytesPerSec: rate * block as u32,
            nBlockAlign: block,
            wBitsPerSample: (s.bytes() * 8) as u16,
            cbSize: (std::mem::size_of::<WAVEFORMATEXTENSIBLE>() - std::mem::size_of::<WAVEFORMATEX>()) as u16,
        },
        Samples: WAVEFORMATEXTENSIBLE_0 { wValidBitsPerSample: s.valid_bits() },
        dwChannelMask: mask,
        SubFormat: if s == Sample::F32 { SUBTYPE_FLOAT } else { SUBTYPE_PCM },
    }
}

/// The period to ask for, in 100-ns units: `want` frames (0 = the device's smallest) at `rate`,
/// never below the device minimum `min_hns`.
pub(crate) fn period_hns(want: u32, rate: u32, min_hns: i64) -> i64 {
    let r = rate.max(1) as i64;
    let wanted = (want as i64 * 10_000_000 + r - 1) / r;
    wanted.max(min_hns).max(1)
}

/// The period Windows asks for after `AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED`: the aligned buffer of
/// `frames` frames, in 100-ns units (rounded the way Microsoft's sample does).
pub(crate) fn aligned_hns(frames: u32, rate: u32) -> i64 {
    (10_000_000.0 * frames as f64 / rate.max(1) as f64 + 0.5) as i64
}

/// What an opened exclusive stream runs at.
#[derive(Clone, Debug)]
pub(crate) struct Info {
    pub name: String,
    pub channels: u16,
    pub rate: u32,
    /// Frames per period: one callback's worth.
    pub period: u32,
    /// The device's smallest period, in frames at `rate`.
    pub min_period: u32,
    /// The most a buffer setting can ask for, in frames.
    pub max_frames: u32,
    /// The device's own extra delay (`GetStreamLatency`), in frames.
    pub latency: u32,
}

/// Output processing: fill `buf` (interleaved f32, `frames` × channels); `out_lat` is the delay in
/// frames until the first frame is heard, `now_ns` the wake-up instant on the QPC clock (ns).
pub(crate) type RenderFn = Box<dyn FnMut(&mut [f32], usize, u32, f64) + Send>;
/// Input processing: `buf` holds `frames` interleaved f32 frames, the first captured at
/// `capture_ns` (QPC, ns; NaN when unknown) and `lat` frames before this call; `gap`: Windows
/// reported missing data before this packet.
pub(crate) type CaptureFn = Box<dyn FnMut(&[f32], usize, f64, u32, bool) + Send>;

enum Work {
    Render(RenderFn),
    Capture(CaptureFn),
}

/// A running exclusive stream. Dropping it stops the device and joins its thread.
pub(crate) struct Stream {
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Drop for Stream {
    fn drop(&mut self) {
        self.stop.store(true, Relaxed);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

/// Opens the output `name` (`None`: the default) in exclusive mode, or shared at the lowest delay
/// ([`Mode::Low`]), at `rate` (`None`: the device's own) with periods of `want` frames (0: the smallest). `make` builds the processing
/// from what the device really runs at; it is called once, before the stream starts.
pub(crate) fn open_output(
    name: Option<&str>,
    rate: Option<u32>,
    want: u32,
    mode: Mode,
    err: Arc<Mutex<Option<String>>>,
    make: impl FnOnce(&Info) -> RenderFn,
) -> Result<(Stream, Info), String> {
    open(eRender, name, rate, want, mode, err, |i| Work::Render(make(i)))
}

/// Opens the input `name` (`None`: the default) at exactly `rate` (the output's: there is one
/// engine rate): in exclusive mode or shared at the lowest delay, with periods of `want` frames
/// (0: the smallest), or shared with Windows converting the rate (`want` is ignored).
pub(crate) fn open_input(
    name: Option<&str>,
    rate: u32,
    want: u32,
    mode: Mode,
    err: Arc<Mutex<Option<String>>>,
    make: impl FnOnce(&Info) -> CaptureFn,
) -> Result<(Stream, Info), String> {
    open(eCapture, name, Some(rate), want, mode, err, |i| Work::Capture(make(i)))
}

fn open(
    flow: EDataFlow,
    name: Option<&str>,
    rate: Option<u32>,
    want: u32,
    mode: Mode,
    err: Arc<Mutex<Option<String>>>,
    make: impl FnOnce(&Info) -> Work,
) -> Result<(Stream, Info), String> {
    let name = name.filter(|n| !n.is_empty()).map(str::to_owned);
    let stop = Arc::new(AtomicBool::new(false));
    let (info_tx, info_rx) = mpsc::channel::<Result<Info, String>>();
    let (work_tx, work_rx) = mpsc::channel::<Option<Work>>();
    let st = stop.clone();
    let label = if flow == eRender { "wasapi-excl-out" } else { "wasapi-excl-in" };
    let thread = std::thread::Builder::new()
        .name(label.into())
        .spawn(move || {
            // SAFETY: every COM object is made, used and released on this thread.
            unsafe { run(flow, name, rate, want, mode, err, st, info_tx, work_rx) }
        })
        .map_err(|e| e.to_string())?;
    let mut stream = Stream { stop, thread: Some(thread) };
    let info = match info_rx.recv() {
        Ok(Ok(i)) => i,
        Ok(Err(e)) => return Err(e),
        Err(_) => return Err("the exclusive audio thread ended while opening".into()),
    };
    if work_tx.send(Some(make(&info))).is_err() {
        stream.thread.take();
        return Err("the exclusive audio thread ended while opening".into());
    }
    Ok((stream, info))
}

/// The rate the input `name` (`None`: the default) runs at in Windows (its mix format), asked on a
/// short-lived thread of its own (COM is set up per thread). `None` when it cannot be read.
pub(crate) fn input_rate(name: Option<&str>) -> Option<u32> {
    let name = name.filter(|n| !n.is_empty()).map(str::to_owned);
    std::thread::spawn(move || unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let dev = find_device(eCapture, name.as_deref()).ok()?;
        let client: IAudioClient = dev.Activate(CLSCTX_ALL, None).ok()?;
        let mix = client.GetMixFormat().ok()?;
        let rate = (*mix).nSamplesPerSec;
        CoTaskMemFree(Some(mix as *const _));
        Some(rate)
    })
    .join()
    .ok()
    .flatten()
}

fn hr(e: windows::core::Error) -> String {
    let code = e.code();
    match code.0 as u32 {
        0x8889_000A => "the device is in use by another app in exclusive mode".into(), // AUDCLNT_E_DEVICE_IN_USE
        0x8889_000E => "Windows does not allow exclusive mode on this device (Sound settings → Advanced)".into(), // EXCLUSIVE_MODE_NOT_ALLOWED
        0x8889_0008 => "the device does not take this sample rate or format in exclusive mode".into(),            // UNSUPPORTED_FORMAT
        0x8889_0004 => "the device was unplugged".into(),                                                         // DEVICE_INVALIDATED
        _ => e.message().to_string(),
    }
}

unsafe fn friendly_name(dev: &IMMDevice) -> String {
    dev.OpenPropertyStore(STGM_READ).and_then(|s| s.GetValue(&PKEY_Device_FriendlyName)).map(|v| v.to_string()).unwrap_or_default()
}

unsafe fn find_device(flow: EDataFlow, name: Option<&str>) -> Result<IMMDevice, String> {
    let en: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(hr)?;
    let Some(want) = name else {
        return en.GetDefaultAudioEndpoint(flow, eConsole).map_err(|_| "no default device".to_string());
    };
    let all = en.EnumAudioEndpoints(flow, DEVICE_STATE_ACTIVE).map_err(hr)?;
    for i in 0..all.GetCount().map_err(hr)? {
        let d = all.Item(i).map_err(hr)?;
        if friendly_name(&d) == want {
            return Ok(d);
        }
    }
    Err(format!("\"{want}\" is not connected"))
}

/// The first format (channels, sample type) the device takes natively at `rate`.
unsafe fn negotiate(client: &IAudioClient, rate: u32, mix_channels: u16, flow: EDataFlow) -> Option<(u16, Sample)> {
    let mut chans = vec![mix_channels.max(1)];
    for c in if flow == eRender { [2u16, 1] } else { [1u16, 2] } {
        if !chans.contains(&c) {
            chans.push(c);
        }
    }
    for &c in &chans {
        for s in Sample::ALL {
            let f = format(rate, c, s);
            let ok = client.IsFormatSupported(AUDCLNT_SHAREMODE_EXCLUSIVE, &f.Format, None);
            if ok == HRESULT(0) {
                return Some((c, s));
            }
        }
    }
    None
}

/// QPC now, in ns (cpal's WASAPI timestamps use the same clock).
#[inline]
fn qpc_ns(freq: i64) -> f64 {
    let mut c = 0i64;
    // SAFETY: plain out-parameter.
    let _ = unsafe { QueryPerformanceCounter(&mut c) };
    c as f64 * 1e9 / freq as f64
}

#[allow(clippy::too_many_arguments)]
unsafe fn run(
    flow: EDataFlow,
    name: Option<String>,
    rate: Option<u32>,
    want: u32,
    mode: Mode,
    err: Arc<Mutex<Option<String>>>,
    stop: Arc<AtomicBool>,
    info_tx: mpsc::Sender<Result<Info, String>>,
    work_rx: mpsc::Receiver<Option<Work>>,
) {
    let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    let opened = match mode {
        Mode::Exclusive => setup(flow, name.as_deref(), rate, want),
        Mode::Converted => setup_converted(name.as_deref(), rate.unwrap_or(48_000)),
        Mode::Low => setup_low(flow, name.as_deref(), rate, want),
    };
    let (client, event, sample, info) = match opened {
        Ok(o) => o,
        Err(e) => {
            let _ = info_tx.send(Err(e));
            return;
        }
    };
    let _ = info_tx.send(Ok(info.clone()));
    let Ok(Some(work)) = work_rx.recv() else {
        let _ = CloseHandle(event);
        return;
    };
    let fail = |m: String| {
        if let Ok(mut g) = err.lock() {
            g.get_or_insert(m);
        }
    };
    let mut task = 0u32;
    let mmcss = AvSetMmThreadCharacteristicsW(PCWSTR(windows::core::w!("Pro Audio").as_ptr()), &mut task).ok();
    let mut freq = 0i64;
    let _ = QueryPerformanceFrequency(&mut freq);
    let freq = freq.max(1);
    let ch = info.channels as usize;
    let frames = info.period as usize;
    let bytes = sample.bytes();
    // the largest packet: one period in exclusive mode, up to the whole buffer when shared
    let most = (client.GetBufferSize().unwrap_or(0) as usize).max(frames);
    // the one allocation, before the loop
    let mut buf = vec![0f32; most * ch];
    match work {
        Work::Render(mut render) => match client.GetService::<IAudioRenderClient>() {
            Ok(rc) if mode == Mode::Low => {
                let period = info.period;
                let mut queue = Queue::new(want, period, most as u32);
                // the first of it goes out silent, so the start does not click
                if rc.GetBuffer(queue.target()).is_ok() && rc.ReleaseBuffer(queue.target(), FLAG_SILENT).is_ok() {
                    queue.wrote(queue.target());
                }
                let frames_a_ns = rate_f(&info) / 1e9;
                if let Err(e) = client.Start() {
                    fail(hr(e));
                } else {
                    'low: while !stop.load(Relaxed) {
                        if WaitForSingleObject(event, STALL_MS) != WAIT_OBJECT_0 {
                            if !stop.load(Relaxed) {
                                fail("the output stopped responding".into());
                            }
                            break;
                        }
                        let mut waiting = match client.GetCurrentPadding() {
                            Ok(p) => p,
                            Err(e) => {
                                fail(hr(e));
                                break;
                            }
                        };
                        queue.wake(qpc_ns(freq) * frames_a_ns, waiting, info.rate);
                        while waiting + period <= queue.target() {
                            render(&mut buf[..frames * ch], frames, waiting + info.latency, qpc_ns(freq));
                            let p = match rc.GetBuffer(period) {
                                Ok(p) => p,
                                Err(e) => {
                                    fail(hr(e));
                                    break 'low;
                                }
                            };
                            // SAFETY: Windows hands out exactly `frames` frames of `nBlockAlign` bytes.
                            let dst = std::slice::from_raw_parts_mut(p, frames * ch * bytes);
                            for (k, x) in buf[..frames * ch].iter().enumerate() {
                                sample.write(&mut dst[k * bytes..], *x);
                            }
                            if let Err(e) = rc.ReleaseBuffer(period, 0) {
                                fail(hr(e));
                                break 'low;
                            }
                            waiting += period;
                            queue.wrote(period);
                        }
                    }
                    let _ = client.Stop();
                }
            }
            Ok(rc) => {
                // the first period goes out silent, so the start does not click
                if let Ok(p) = rc.GetBuffer(frames as u32) {
                    let _ = p;
                    let _ = rc.ReleaseBuffer(frames as u32, FLAG_SILENT);
                }
                let out_lat = info.period + info.latency;
                if let Err(e) = client.Start() {
                    fail(hr(e));
                } else {
                    while !stop.load(Relaxed) {
                        if WaitForSingleObject(event, STALL_MS) != WAIT_OBJECT_0 {
                            if !stop.load(Relaxed) {
                                fail("the output stopped responding".into());
                            }
                            break;
                        }
                        let now = qpc_ns(freq);
                        render(&mut buf[..frames * ch], frames, out_lat, now);
                        let p = match rc.GetBuffer(frames as u32) {
                            Ok(p) => p,
                            Err(e) => {
                                fail(hr(e));
                                break;
                            }
                        };
                        // SAFETY: Windows hands out exactly `frames` frames of `nBlockAlign` bytes.
                        let dst = std::slice::from_raw_parts_mut(p, frames * ch * bytes);
                        for (k, x) in buf[..frames * ch].iter().enumerate() {
                            sample.write(&mut dst[k * bytes..], *x);
                        }
                        if let Err(e) = rc.ReleaseBuffer(frames as u32, 0) {
                            fail(hr(e));
                            break;
                        }
                    }
                    let _ = client.Stop();
                }
            }
            Err(e) => fail(hr(e)),
        },
        Work::Capture(mut capture) => match client.GetService::<IAudioCaptureClient>() {
            Ok(cc) => {
                if let Err(e) = client.Start() {
                    fail(hr(e));
                } else {
                    'outer: while !stop.load(Relaxed) {
                        if WaitForSingleObject(event, STALL_MS) != WAIT_OBJECT_0 {
                            if !stop.load(Relaxed) {
                                fail("the microphone stopped responding".into());
                            }
                            break;
                        }
                        // every packet waiting (exclusive event mode: normally one)
                        loop {
                            let mut data = std::ptr::null_mut();
                            let (mut n, mut flags, mut qpc) = (0u32, 0u32, 0u64);
                            if let Err(e) = cc.GetBuffer(&mut data, &mut n, &mut flags, None, Some(&mut qpc)) {
                                fail(hr(e));
                                break 'outer;
                            }
                            if n == 0 {
                                let _ = cc.ReleaseBuffer(0);
                                break;
                            }
                            let got = (n as usize).min(most);
                            if flags & FLAG_SILENT != 0 || data.is_null() {
                                buf[..got * ch].fill(0.0);
                            } else {
                                // SAFETY: `n` frames of `nBlockAlign` bytes are readable until ReleaseBuffer.
                                let src = std::slice::from_raw_parts(data, n as usize * ch * bytes);
                                for (k, x) in buf[..got * ch].iter_mut().enumerate() {
                                    *x = sample.read(&src[k * bytes..]);
                                }
                            }
                            let _ = cc.ReleaseBuffer(n);
                            let now = qpc_ns(freq);
                            // the packet's capture instant (100-ns QPC units), when Windows gave one
                            let cap = if qpc > 0 { qpc as f64 * 100.0 } else { f64::NAN };
                            let cap = if cap.is_finite() && cap <= now { cap } else { f64::NAN };
                            let lat =
                                if cap.is_finite() { ((now - cap) * rate_f(&info) / 1e9).round().max(0.0) as u32 } else { got as u32 };
                            capture(&buf[..got * ch], got, cap, lat, flags & FLAG_DISCONTINUITY != 0);
                        }
                    }
                    let _ = client.Stop();
                }
            }
            Err(e) => fail(hr(e)),
        },
    }
    if let Some(h) = mmcss {
        let _ = AvRevertMmThreadCharacteristics(h);
    }
    let _ = CloseHandle(event);
}

fn rate_f(i: &Info) -> f64 {
    i.rate as f64
}

/// Opens, negotiates and initializes the device; the client is ready to start.
/// Opens a microphone shared, as 32-bit float at `rate` in its own channel count, with Windows
/// converting from the device's rate (`AUTOCONVERTPCM` with its default-quality resampler).
unsafe fn setup_converted(name: Option<&str>, rate: u32) -> Result<(IAudioClient, HANDLE, Sample, Info), String> {
    let dev = find_device(eCapture, name)?;
    let dev_label = friendly_name(&dev);
    let client: IAudioClient = dev.Activate(CLSCTX_ALL, None).map_err(hr)?;
    let mix = client.GetMixFormat().map_err(hr)?;
    let channels = (*mix).nChannels.clamp(1, 8);
    CoTaskMemFree(Some(mix as *const _));
    let f = format(rate, channels, Sample::F32);
    let flags = AUDCLNT_STREAMFLAGS_EVENTCALLBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
    client.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, CONVERTED_BUFFER_HNS, 0, &f.Format, None).map_err(hr)?;
    let event = CreateEventW(None, false, false, None).map_err(hr)?;
    if let Err(e) = client.SetEventHandle(event) {
        let _ = CloseHandle(event);
        return Err(hr(e));
    }
    let (mut def_hns, mut min_hns) = (0i64, 0i64);
    let _ = client.GetDevicePeriod(Some(&mut def_hns), Some(&mut min_hns));
    let period = ((def_hns.max(1) as f64 * rate as f64 / 1e7).round() as u32).max(1);
    let latency = client.GetStreamLatency().map(|l| (l as f64 * rate as f64 / 1e7).round() as u32).unwrap_or(0);
    Ok((client, event, Sample::F32, Info { name: dev_label, channels, rate, period, min_period: period, max_frames: period, latency }))
}

/// A shared stream at the smallest period the device's driver offers ([`Mode::Low`]). It runs at
/// the rate Windows runs the device at: another `rate` is refused (the caller's normal path
/// converts it), and so is a microphone whose shared period is no better than the normal one.
unsafe fn setup_low(
    flow: EDataFlow,
    name: Option<&str>,
    rate: Option<u32>,
    want: u32,
) -> Result<(IAudioClient, HANDLE, Sample, Info), String> {
    let dev = find_device(flow, name)?;
    let dev_label = friendly_name(&dev);
    let client: IAudioClient3 = dev.Activate(CLSCTX_ALL, None).map_err(|_| "this Windows version has no low-delay sharing".to_string())?;
    let mix = client.GetMixFormat().map_err(hr)?;
    let opened = (|| {
        let (mix_rate, channels) = ((*mix).nSamplesPerSec, (*mix).nChannels);
        if rate.is_some_and(|r| r != mix_rate) {
            return Err(format!("Windows runs {dev_label} at {mix_rate} Hz"));
        }
        let float = (*mix).wFormatTag == EXTENSIBLE
            && (*mix).wBitsPerSample == 32
            && std::ptr::read_unaligned(std::ptr::addr_of!((*(mix as *const WAVEFORMATEXTENSIBLE)).SubFormat)) == SUBTYPE_FLOAT;
        if !float || channels == 0 {
            return Err(format!("Windows mixes {dev_label} in a format of its own"));
        }
        let (mut def, mut step, mut min, mut max) = (0u32, 0u32, 0u32, 0u32);
        client.GetSharedModeEnginePeriod(mix, &mut def, &mut step, &mut min, &mut max).map_err(hr)?;
        if flow == eCapture && min as f64 / mix_rate.max(1) as f64 > LOW_CAPTURE_MAX_S {
            return Err(format!("{dev_label} shares only {:.0} ms periods", min as f64 * 1000.0 / mix_rate.max(1) as f64));
        }
        let mut period = low_period(want, min, max);
        if let Err(e) = client.InitializeSharedAudioStream(AUDCLNT_STREAMFLAGS_EVENTCALLBACK, period, mix, None) {
            if e.code().0 as u32 != PERIOD_LOCKED {
                return Err(hr(e));
            }
            // another app holds the period: join it there
            let mut now = std::ptr::null_mut();
            client.GetCurrentSharedModeEnginePeriod(&mut now, &mut period).map_err(hr)?;
            CoTaskMemFree(Some(now as *const _));
            client.InitializeSharedAudioStream(AUDCLNT_STREAMFLAGS_EVENTCALLBACK, period, mix, None).map_err(hr)?;
        }
        Ok((mix_rate, channels, period, min))
    })();
    CoTaskMemFree(Some(mix as *const _));
    let (rate, channels, period, min_period) = opened?;
    let event = CreateEventW(None, false, false, None).map_err(hr)?;
    if let Err(e) = client.SetEventHandle(event) {
        let _ = CloseHandle(event);
        return Err(hr(e));
    }
    let latency = client.GetStreamLatency().map(|l| (l as f64 * rate as f64 / 1e7).round() as u32).unwrap_or(0);
    let max_frames = client.GetBufferSize().map_err(hr)?.max(period);
    let client: IAudioClient = client.into();
    Ok((client, event, Sample::F32, Info { name: dev_label, channels, rate, period, min_period, max_frames, latency }))
}

unsafe fn setup(flow: EDataFlow, name: Option<&str>, rate: Option<u32>, want: u32) -> Result<(IAudioClient, HANDLE, Sample, Info), String> {
    let dev = find_device(flow, name)?;
    let dev_label = friendly_name(&dev);
    let client: IAudioClient = dev.Activate(CLSCTX_ALL, None).map_err(hr)?;
    let mix = client.GetMixFormat().map_err(hr)?;
    let (mix_rate, mix_ch) = ((*mix).nSamplesPerSec, (*mix).nChannels);
    CoTaskMemFree(Some(mix as *const _));
    // the asked rate first, then the device's own (an output that refuses 44.1 kHz runs at 48)
    let mut rates = vec![rate.unwrap_or(mix_rate)];
    if (rate.is_none() || flow == eRender) && !rates.contains(&mix_rate) {
        rates.push(mix_rate);
    }
    let mut picked = None;
    for &r in &rates {
        if let Some((c, s)) = negotiate(&client, r, mix_ch, flow) {
            picked = Some((r, c, s));
            break;
        }
    }
    let Some((rate, channels, sample)) = picked else {
        return Err(format!("{dev_label} does not take {} Hz in exclusive mode", rates[0]));
    };
    let f = format(rate, channels, sample);
    let (mut def_hns, mut min_hns) = (0i64, 0i64);
    client.GetDevicePeriod(Some(&mut def_hns), Some(&mut min_hns)).map_err(hr)?;
    let want = want.min(MAX_PERIOD);
    let mut hns = period_hns(want, rate, min_hns);
    let mut client = client;
    let first = client.Initialize(AUDCLNT_SHAREMODE_EXCLUSIVE, AUDCLNT_STREAMFLAGS_EVENTCALLBACK, hns, hns, &f.Format, None);
    if let Err(e) = first {
        if e.code() != AUDCLNT_E_BUFFER_SIZE_NOT_ALIGNED {
            return Err(hr(e));
        }
        // the device wants a buffer of its own alignment: ask again for exactly that
        let frames = client.GetBufferSize().map_err(hr)?;
        hns = aligned_hns(frames, rate);
        client = dev.Activate(CLSCTX_ALL, None).map_err(hr)?;
        client.Initialize(AUDCLNT_SHAREMODE_EXCLUSIVE, AUDCLNT_STREAMFLAGS_EVENTCALLBACK, hns, hns, &f.Format, None).map_err(hr)?;
    }
    let event = CreateEventW(None, false, false, None).map_err(hr)?;
    if let Err(e) = client.SetEventHandle(event) {
        let _ = CloseHandle(event);
        return Err(hr(e));
    }
    let period = client.GetBufferSize().map_err(hr)?;
    let latency = client.GetStreamLatency().map(|l| (l as f64 * rate as f64 / 1e7).round() as u32).unwrap_or(0);
    let min_period = (min_hns as f64 * rate as f64 / 1e7).round() as u32;
    let max_frames = MAX_PERIOD.max(min_period);
    Ok((client, event, sample, Info { name: dev_label, channels, rate, period, min_period, max_frames, latency }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_period_follows_the_buffer_but_never_goes_below_the_device_minimum() {
        // 3 ms device minimum at 48 kHz = 30 000 hns = 144 frames
        assert_eq!(period_hns(0, 48_000, 30_000), 30_000, "0 = the smallest the device allows");
        assert_eq!(period_hns(32, 48_000, 30_000), 30_000, "32 frames is under 3 ms: clamped up");
        assert_eq!(period_hns(256, 48_000, 30_000), 53_334, "256 frames at 48 kHz, rounded up");
        assert_eq!(period_hns(441, 44_100, 30_000), 100_000, "441 frames at 44.1 kHz = 10 ms");
    }

    #[test]
    fn a_shared_period_is_the_smallest_the_driver_offers_that_holds_the_buffer() {
        // an onboard output that offers 128 to 480 frames
        assert_eq!(low_period(0, 128, 480), 128);
        assert_eq!(low_period(32, 128, 480), 128);
        assert_eq!(low_period(130, 128, 480), 256);
        assert_eq!(low_period(512, 128, 480), 384);
        // a USB output that offers 10 ms only, and a driver that reports nonsense
        assert_eq!(low_period(64, 480, 480), 480);
        assert_eq!(low_period(2048, 480, 480), 480);
        assert_eq!(low_period(64, 0, 0), 1);
    }

    #[test]
    fn the_queue_holds_what_the_buffer_setting_asks_and_no_more() {
        assert_eq!(Queue::new(32, 480, 1056).target(), 480);
        assert_eq!(Queue::new(512, 480, 1056).target(), 480);
        assert_eq!(Queue::new(1024, 480, 1056).target(), 960);
        assert_eq!(Queue::new(4096, 480, 1056).target(), 960); // never more than Windows' buffer
        assert_eq!(Queue::new(0, 128, 384).target(), 128);
        assert_eq!(Queue::new(0, 480, 0).target(), 480);
    }

    /// Plays `secs` seconds on a device that takes `pull` frames at a time from `q`, where wake-up
    /// number `k` comes `late(k)` periods late. Returns the frames played as silence for lack of sound.
    fn play(q: &mut Queue, clock: &mut f64, pull: u32, secs: f64, late: impl Fn(u32) -> u32) -> u32 {
        let (mut waiting, mut dry) = (q.target(), 0);
        q.wrote(waiting);
        let end = *clock + secs * 48_000.0;
        let mut k = 0;
        while *clock < end {
            for _ in 0..=late(k) {
                *clock += pull as f64;
                dry += pull.saturating_sub(waiting);
                waiting = waiting.saturating_sub(pull);
            }
            k += 1;
            q.wake(*clock, waiting, 48_000);
            while waiting + q.period <= q.target() {
                waiting += q.period;
                q.wrote(q.period);
            }
        }
        dry
    }

    #[test]
    fn a_device_that_keeps_running_dry_gets_a_longer_queue() {
        let mut clock = 5e9;
        // on time: one period waiting is enough, for ever
        let mut q = Queue::new(0, 128, 512);
        assert_eq!(play(&mut q, &mut clock, 128, 60.0, |_| 0), 0);
        assert_eq!(q.target(), 128);
        // one hiccup every 15 s is not worth more delay
        play(&mut q, &mut clock, 128, 90.0, |k| if k % 5_625 == 5_000 { 2 } else { 0 });
        assert_eq!(q.target(), 128);
        // one a second is: the queue grows until it covers them, and then nothing is missing
        play(&mut q, &mut clock, 128, 8.0, |k| if k % 300 == 299 { 1 } else { 0 });
        assert_eq!(q.target(), 256);
        assert_eq!(play(&mut q, &mut clock, 128, 20.0, |k| if k % 300 == 299 { 1 } else { 0 }), 0);
        assert_eq!(q.target(), 256);
        // it never passes what Windows holds
        play(&mut q, &mut clock, 128, 60.0, |k| if k % 20 == 19 { 9 } else { 0 });
        assert_eq!(q.target(), 512);
    }

    #[test]
    fn a_driver_that_pulls_more_than_its_period_is_covered_after_a_second() {
        // measured on an S/PDIF output: a period of 480 frames, sound taken 512 at a time
        let mut clock = 0.0;
        let mut q = Queue::new(0, 480, 1056);
        assert!(play(&mut q, &mut clock, 512, 1.5, |_| 0) > 0);
        assert_eq!(q.target(), 960);
        assert_eq!(play(&mut q, &mut clock, 512, 20.0, |_| 0), 0);
    }

    #[test]
    fn a_clock_a_little_off_and_a_computer_waking_from_sleep_change_nothing() {
        let mut clock = 0.0;
        let mut q = Queue::new(0, 128, 512);
        // 500 ppm fast against the device
        for _ in 0..40_000 {
            clock += 128.0 * 1.0005;
            q.wake(clock, 0, 48_000);
            q.wrote(128);
        }
        clock += 48_000.0 * 3_600.0;
        q.wake(clock, 0, 48_000);
        assert_eq!(q.target(), 128);
    }

    #[test]
    fn an_unaligned_buffer_is_asked_for_again_at_the_devices_size() {
        assert_eq!(aligned_hns(144, 48_000), 30_000);
        assert_eq!(aligned_hns(132, 44_100), 29_932);
    }

    #[test]
    fn samples_survive_a_round_trip_through_every_device_format() {
        for s in Sample::ALL {
            let mut b = [0u8; 4];
            for x in [0.0f32, 0.5, -0.5, 0.999, -1.0] {
                s.write(&mut b, x);
                let y = s.read(&b);
                let tol = match s {
                    Sample::I16 => 1.0 / 16_000.0,
                    _ => 1.0 / 4_000_000.0,
                };
                assert!((x - y).abs() <= tol, "{s:?}: {x} came back as {y}");
            }
            // overs are clipped at full scale, never wrapped
            s.write(&mut b, 1.7);
            assert!(s.read(&b) > 0.99, "{s:?} wrapped an over");
            s.write(&mut b, -1.7);
            assert!(s.read(&b) < -0.99, "{s:?} wrapped an under");
        }
    }

    #[test]
    fn the_format_block_matches_the_sample_layout() {
        let f = format(48_000, 2, Sample::I24in32);
        assert_eq!({ f.Format.nBlockAlign }, 8);
        assert_eq!({ f.Format.wBitsPerSample }, 32);
        assert_eq!(unsafe { f.Samples.wValidBitsPerSample }, 24);
        assert_eq!({ f.Format.nAvgBytesPerSec }, 384_000);
        let m = format(48_000, 1, Sample::I16);
        assert_eq!({ m.Format.nBlockAlign }, 2);
        assert_eq!({ m.dwChannelMask }, 0x4);
    }
}

/// Opens real devices: `cargo test -p wave-audio-io excl_hw -- --ignored --nocapture`, with
/// `EXCL_IN` / `EXCL_OUT` naming the devices (unset: the Windows defaults; `-`: skip) and
/// `EXCL_BUF` the frames asked for; `EXCL_LOW` opens them shared at the low delay. The output plays
/// silence. Prints the period the device really runs at.
#[cfg(test)]
mod hardware {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering::SeqCst};
    use std::time::Duration;

    fn pick(var: &str) -> Option<Option<String>> {
        match std::env::var(var) {
            Ok(v) if v == "-" => None,
            Ok(v) => Some(Some(v)),
            Err(_) => Some(None),
        }
    }

    #[test]
    #[ignore]
    fn excl_hw_periods() {
        let want: u32 = std::env::var("EXCL_BUF").ok().and_then(|v| v.parse().ok()).unwrap_or(0);
        if let Some(name) = pick("EXCL_IN") {
            let calls = Arc::new(AtomicU64::new(0));
            let frames = Arc::new(AtomicU64::new(0));
            let peak = Arc::new(AtomicU64::new(0));
            let (c, f, pk) = (calls.clone(), frames.clone(), peak.clone());
            let err = Arc::new(Mutex::new(None));
            let rate = std::env::var("EXCL_RATE").ok().and_then(|v| v.parse().ok()).unwrap_or(48_000);
            let mode = match (std::env::var("EXCL_CONVERT").is_ok(), std::env::var("EXCL_LOW").is_ok()) {
                (true, _) => Mode::Converted,
                (_, true) => Mode::Low,
                _ => Mode::Exclusive,
            };
            match open_input(name.as_deref(), rate, want, mode, err.clone(), move |_| {
                Box::new(move |buf: &[f32], n: usize, _cap: f64, _lat: u32, _gap: bool| {
                    c.fetch_add(1, SeqCst);
                    f.fetch_add(n as u64, SeqCst);
                    let m = buf.iter().fold(0f32, |a, x| a.max(x.abs()));
                    pk.fetch_max((m * 1e6) as u64, SeqCst);
                })
            }) {
                Ok((s, info)) => {
                    std::thread::sleep(Duration::from_secs(2));
                    drop(s);
                    let (n, fr) = (calls.load(SeqCst), frames.load(SeqCst));
                    println!(
                        "IN  {:?}: {} ch @ {} Hz, period {} frames ({:.2} ms), min {} frames, device latency {} frames; {} packets / 2 s = {:.2} ms each, {} frames, peak {:.4}, error {:?}",
                        info.name, info.channels, info.rate, info.period, info.period as f64 * 1000.0 / info.rate as f64,
                        info.min_period, info.latency, n, 2000.0 / n.max(1) as f64, fr, peak.load(SeqCst) as f64 / 1e6, err.lock().unwrap()
                    );
                }
                Err(e) => println!("IN  refused: {e}"),
            }
        }
        if let Some(name) = pick("EXCL_OUT") {
            let calls = Arc::new(AtomicU64::new(0));
            // (frames rendered, first and last call, the longest wait until a frame is heard)
            let seen = Arc::new(Mutex::new((0usize, f64::NAN, 0f64, 0u32)));
            let (c, s) = (calls.clone(), seen.clone());
            let err = Arc::new(Mutex::new(None));
            let rate = std::env::var("EXCL_RATE").ok().and_then(|v| v.parse().ok());
            let mode = if std::env::var("EXCL_LOW").is_ok() { Mode::Low } else { Mode::Exclusive };
            match open_output(name.as_deref(), rate, want, mode, err.clone(), move |_| {
                Box::new(move |buf: &mut [f32], n: usize, lat: u32, now: f64| {
                    c.fetch_add(1, SeqCst);
                    buf.fill(0.0);
                    let mut g = s.lock().unwrap();
                    *g = (g.0 + n, if g.1.is_finite() { g.1 } else { now }, now, g.3.max(lat));
                })
            }) {
                Ok((s, info)) => {
                    std::thread::sleep(Duration::from_secs(4));
                    drop(s);
                    let n = calls.load(SeqCst);
                    let (frames, first, last, lat) = *seen.lock().unwrap();
                    let r = info.rate as f64;
                    println!(
                        "OUT heard at most {:.2} ms after it is made; {:.1} ms of sound missing in {:.1} s",
                        (lat + info.period) as f64 * 1000.0 / r,
                        ((last - first) / 1e9 - (frames as f64 - info.period as f64) / r) * 1000.0,
                        (last - first) / 1e9
                    );
                    println!(
                        "OUT {:?}: {} ch @ {} Hz, period {} frames ({:.2} ms), min {} frames, device latency {} frames; {} callbacks / 4 s = {:.2} ms each, error {:?}",
                        info.name, info.channels, info.rate, info.period, info.period as f64 * 1000.0 / info.rate as f64,
                        info.min_period, info.latency, n, 4000.0 / n.max(1) as f64, err.lock().unwrap()
                    );
                }
                Err(e) => println!("OUT refused: {e}"),
            }
        }
    }
}
