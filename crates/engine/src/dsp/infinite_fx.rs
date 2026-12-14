//! More Infinite effects, from FL Studio's published manuals: Infinite Delay (Fruity Delay),
//! Infinite Delay 2, Infinite Delay 3, Infinite Delay Bank, Infinite Flanger, Infinite Chorus,
//! Infinite Phaser and Infinite Reverb Classic (the first Fruity Reeverb). Same controls and
//! signal order as the manuals describe; the DSP is our own.

#![allow(clippy::needless_range_loop)]

use std::f32::consts::PI;

use super::db_to_gain;
use super::infinite::InfReverb;
use super::xover::Lr4;
use crate::processor::{ParamBlock, ProcessCtx, Processor};

// ------------------------------------------------------------------ shared parts

/// A circular delay line with fractional (linear) reads.
#[derive(Default)]
struct Line {
    buf: Vec<f32>,
    pos: usize,
}
impl Line {
    fn alloc(&mut self, n: usize) {
        self.buf = vec![0.0; n.max(4)];
        self.pos = 0;
    }
    fn clear(&mut self) {
        self.buf.iter_mut().for_each(|x| *x = 0.0);
    }
    /// The sample `d` samples ago (1 ≤ d < len).
    #[inline]
    fn read(&self, d: f32) -> f32 {
        let n = self.buf.len();
        let d = d.clamp(1.0, n as f32 - 2.0);
        let i = d.floor();
        let fr = d - i;
        let a = self.buf[(self.pos + n - i as usize) % n];
        let b = self.buf[(self.pos + n - i as usize - 1) % n];
        a + (b - a) * fr
    }
    #[inline]
    fn write(&mut self, x: f32) {
        self.buf[self.pos] = if x.abs() < 1e-25 { 0.0 } else { x };
        self.pos = (self.pos + 1) % self.buf.len();
    }
}

/// One-pole low-pass.
#[derive(Clone, Copy, Default)]
struct Lp1 {
    a: f32,
    z: f32,
}
impl Lp1 {
    fn set(&mut self, hz: f32, sr: f32) {
        self.a = (-2.0 * PI * hz.clamp(5.0, sr * 0.49) / sr).exp();
    }
    #[inline]
    fn run(&mut self, x: f32) -> f32 {
        self.z = x + (self.z - x) * self.a;
        if self.z.abs() < 1e-25 {
            self.z = 0.0;
        }
        self.z
    }
}

/// State-variable filter (TPT, Zavalishin): LP, HP, BP outputs with resonance.
#[derive(Clone, Copy, Default)]
struct Svf {
    g: f32,
    k: f32,
    s1: f32,
    s2: f32,
}
impl Svf {
    fn set(&mut self, hz: f32, res: f32, sr: f32) {
        self.g = (PI * hz.clamp(10.0, sr * 0.45) / sr).tan();
        self.k = 2.0 - 1.95 * res.clamp(0.0, 1.0);
    }
    /// (lp, bp, hp)
    #[inline]
    fn run(&mut self, x: f32) -> (f32, f32, f32) {
        let hp = (x - (self.k + self.g) * self.s1 - self.s2) / (1.0 + self.g * (self.k + self.g));
        let bp = self.g * hp + self.s1;
        self.s1 = self.g * hp + bp;
        let lp = self.g * bp + self.s2;
        self.s2 = self.g * bp + lp;
        if self.s1.abs() < 1e-25 {
            self.s1 = 0.0;
        }
        if self.s2.abs() < 1e-25 {
            self.s2 = 0.0;
        }
        (lp, bp, hp)
    }
}

/// Length of `steps` sixteenth notes at `bpm`, in samples.
#[inline]
fn steps_len(steps: f32, bpm: f64, sr: f32) -> f32 {
    let bpm = if bpm > 1.0 { bpm as f32 } else { 120.0 };
    steps.max(0.0) * 15.0 / bpm * sr
}

/// Constant-power pan gains for -1..1.
#[inline]
fn pan(p: f32) -> (f32, f32) {
    let a = (p.clamp(-1.0, 1.0) + 1.0) * PI / 4.0;
    (a.cos() * std::f32::consts::SQRT_2, a.sin() * std::f32::consts::SQRT_2)
}

/// Longest echo time (s): 16 steps at 40 BPM.
const MAX_ECHO_S: f32 = 6.2;

// ================================================================== Infinite Delay (Fruity Delay)

/// input, feedback, cutoff (max = off), tempo (0 = song), steps, mode (Normal / Inv stereo / Ping pong).
pub struct InfDelay1 {
    sr: f32,
    p: [f32; 6],
    line: [Line; 2],
    lp: [Lp1; 2],
    bpm: f64,
}
impl Default for InfDelay1 {
    fn default() -> Self {
        Self { sr: 0.0, p: [100.0, 50.0, 22000.0, 0.0, 3.0, 0.0], line: Default::default(), lp: [Lp1::default(); 2], bpm: 120.0 }
    }
}
impl Processor for InfDelay1 {
    fn prepare(&mut self, sr: f32, _max: usize) {
        self.sr = sr;
        for l in &mut self.line {
            l.alloc((MAX_ECHO_S * sr) as usize + 8);
        }
    }
    fn set_params(&mut self, p: &ParamBlock) {
        self.p.copy_from_slice(&p.values[..6]);
    }
    fn process(&mut self, l: &mut [f32], r: &mut [f32], c: &ProcessCtx) {
        let sr = self.sr;
        if sr <= 0.0 || self.line[0].buf.is_empty() {
            return;
        }
        if c.bpm > 0.0 {
            self.bpm = c.bpm;
        }
        let p = self.p;
        let bpm = if p[3] >= 20.0 { p[3] as f64 } else { self.bpm };
        let d = steps_len(p[4], bpm, sr).max(2.0);
        let inp = p[0] / 100.0;
        let fb = (p[1] / 100.0).clamp(0.0, 1.0);
        let filt = p[2] < 21_900.0;
        for k in 0..2 {
            self.lp[k].set(p[2], sr);
        }
        let mode = p[5].round() as i32;
        for i in 0..l.len() {
            let (xl, xr) = (l[i] * inp, r[i] * inp);
            let mut el = self.line[0].read(d);
            let mut er = self.line[1].read(d);
            if filt {
                el = self.lp[0].run(el);
                er = self.lp[1].run(er);
            }
            let (wl, wr) = match mode {
                1 => (xr + fb * el, xl + fb * er), // inverted stereo: every echo on the other side
                2 => (xr + fb * er, xl + fb * el), // ping pong: sides swap on each echo
                _ => (xl + fb * el, xr + fb * er),
            };
            self.line[0].write(wl);
            self.line[1].write(wr);
            l[i] += el;
            r[i] += er;
        }
    }
    fn reset(&mut self) {
        for k in 0..2 {
            self.line[k].clear();
            self.lp[k].z = 0.0;
        }
    }
    fn tail_samples(&self) -> Option<usize> {
        if self.p[1] >= 99.9 {
            None
        } else {
            Some((MAX_ECHO_S * 4.0 * self.sr) as usize)
        }
    }
}

// ================================================================== Infinite Delay 2

/// in pan, in vol, feedback mode (Normal / Invert / Ping pong), fb vol, fb cut, time (steps), offset, dry.
pub struct InfDelay2 {
    sr: f32,
    p: [f32; 8],
    line: [Line; 2],
    lp: [Lp1; 2],
    bpm: f64,
}
impl Default for InfDelay2 {
    fn default() -> Self {
        Self { sr: 0.0, p: [0.0, 80.0, 0.0, 50.0, 22000.0, 3.0, 0.0, 100.0], line: Default::default(), lp: [Lp1::default(); 2], bpm: 120.0 }
    }
}
impl Processor for InfDelay2 {
    fn prepare(&mut self, sr: f32, _max: usize) {
        self.sr = sr;
        for l in &mut self.line {
            l.alloc((MAX_ECHO_S * 1.6 * sr) as usize + 8);
        }
    }
    fn set_params(&mut self, p: &ParamBlock) {
        self.p.copy_from_slice(&p.values[..8]);
    }
    fn process(&mut self, l: &mut [f32], r: &mut [f32], c: &ProcessCtx) {
        let sr = self.sr;
        if sr <= 0.0 || self.line[0].buf.is_empty() {
            return;
        }
        if c.bpm > 0.0 {
            self.bpm = c.bpm;
        }
        let p = self.p;
        let (pl, pr) = pan(p[0] / 100.0);
        let iv = p[1] / 100.0;
        let mode = p[2].round() as i32;
        let fb = (p[3] / 100.0).clamp(0.0, 1.0);
        let filt = p[4] < 21_900.0;
        for k in 0..2 {
            self.lp[k].set(p[4], sr);
        }
        let t = steps_len(p[5], self.bpm, sr).max(2.0);
        let ofs = (p[6] / 100.0).clamp(-1.0, 1.0);
        // the offset delays one side by up to half the time (left when turned left)
        let (dl, dr) = (t * (1.0 + (-ofs).max(0.0) * 0.5), t * (1.0 + ofs.max(0.0) * 0.5));
        let dry = p[7] / 100.0;
        for i in 0..l.len() {
            let (xl, xr) = (l[i] * iv * pl, r[i] * iv * pr);
            let mut el = self.line[0].read(dl);
            let mut er = self.line[1].read(dr);
            if filt {
                el = self.lp[0].run(el);
                er = self.lp[1].run(er);
            }
            let (wl, wr) = match mode {
                1 => (xr + fb * er, xl + fb * el),
                2 => (xl + fb * er, xr + fb * el),
                _ => (xl + fb * el, xr + fb * er),
            };
            self.line[0].write(wl);
            self.line[1].write(wr);
            l[i] = l[i] * dry + el;
            r[i] = r[i] * dry + er;
        }
    }
    fn reset(&mut self) {
        for k in 0..2 {
            self.line[k].clear();
            self.lp[k].z = 0.0;
        }
    }
    fn tail_samples(&self) -> Option<usize> {
        if self.p[3] >= 99.9 {
            None
        } else {
            Some((MAX_ECHO_S * 6.0 * self.sr) as usize)
        }
    }
}

// ================================================================== Infinite Delay 3

pub mod d3 {
    pub const INWET: usize = 0;
    pub const SYNC: usize = 1;
    pub const TMS: usize = 2;
    pub const TSTEPS: usize = 3;
    pub const KEEP: usize = 4;
    pub const SMOOTH: usize = 5;
    pub const OFFSET: usize = 6;
    pub const MODEL: usize = 7;
    pub const STEREO: usize = 8;
    pub const FB: usize = 9;
    pub const CUT: usize = 10;
    pub const RES: usize = 11;
    pub const FTYPE: usize = 12;
    pub const SRATE: usize = 13;
    pub const BITS: usize = 14;
    pub const MRATE: usize = 15;
    pub const MTIME: usize = 16;
    pub const MCUT: usize = 17;
    pub const DLEVEL: usize = 18;
    pub const DSPREAD: usize = 19;
    pub const DTYPE: usize = 20;
    pub const XLEVEL: usize = 21;
    pub const KNEE: usize = 22;
    pub const SYM: usize = 23;
    pub const WET: usize = 24;
    pub const TONE: usize = 25;
    pub const DRY: usize = 26;
    pub const N: usize = 27;
}

const D3_MAX_S: f32 = 4.2;
const D3_DIFF_MS: [f32; 4] = [11.3, 17.9, 23.7, 31.1];

/// Fruity Delay 3: input wet → delay (ms or tempo, keep pitch or tape-style time changes, offset)
/// → per model (Mono / Stereo / Ping pong / Off); in the feedback loop a resonant filter, sample
/// rate and bit reduction, diffusion and a limit / saturation waveshaper; a sine LFO on time and
/// cutoff; output wet with tone (LP left, HP right), stereo spread, dry.
pub struct InfDelay3 {
    sr: f32,
    p: [f32; d3::N],
    line: [Line; 2],
    svf: [Svf; 2],
    diff: [[Line; 4]; 2],
    held: [f32; 2],
    hold_ph: f32,
    tone: [Lp1; 2],
    cur: [f32; 2],
    lfo: f32,
    bpm: f64,
}
impl Default for InfDelay3 {
    fn default() -> Self {
        use d3::*;
        let mut p = [0.0; N];
        p[INWET] = 100.0;
        p[SYNC] = 1.0;
        p[TMS] = 300.0;
        p[TSTEPS] = 3.0;
        p[KEEP] = 1.0;
        p[MODEL] = 1.0;
        p[STEREO] = 100.0;
        p[FB] = 50.0;
        p[CUT] = 8000.0;
        p[SRATE] = 48000.0;
        p[BITS] = 24.0;
        p[MRATE] = 0.5;
        p[DSPREAD] = 50.0;
        p[DTYPE] = 1.0;
        p[XLEVEL] = 20.0;
        p[KNEE] = 50.0;
        p[WET] = 50.0;
        p[DRY] = 100.0;
        Self {
            sr: 0.0,
            p,
            line: Default::default(),
            svf: [Svf::default(); 2],
            diff: Default::default(),
            held: [0.0; 2],
            hold_ph: 0.0,
            tone: [Lp1::default(); 2],
            cur: [0.0; 2],
            lfo: 0.0,
            bpm: 120.0,
        }
    }
}

impl InfDelay3 {
    #[inline]
    fn shape(&self, x: f32) -> f32 {
        use d3::*;
        let p = &self.p;
        let thr = 1.0 - (p[XLEVEL] / 100.0).clamp(0.0, 1.0) * 0.9;
        let sym = (p[SYM] / 100.0).clamp(0.0, 1.0);
        let lo = -thr * (1.0 + sym * 3.0); // asymmetric: the negative side clips later
        if p[DTYPE] < 0.5 {
            return x.clamp(lo, thr);
        }
        let knee = (p[KNEE] / 100.0).clamp(0.01, 1.0);
        let t = if x >= 0.0 { thr } else { -lo };
        let a = x.abs();
        let start = t * (1.0 - knee);
        let y = if a <= start { a } else { start + (t - start) * ((a - start) / (t - start).max(1e-4)).tanh() };
        y.copysign(x)
    }
}

impl Processor for InfDelay3 {
    fn prepare(&mut self, sr: f32, _max: usize) {
        self.sr = sr;
        for c in 0..2 {
            self.line[c].alloc((D3_MAX_S * sr) as usize + 64);
            for (k, d) in self.diff[c].iter_mut().enumerate() {
                d.alloc((D3_DIFF_MS[k] * 2.0 * 0.001 * sr) as usize + 8);
            }
        }
        self.cur = [0.0; 2];
    }
    fn set_params(&mut self, p: &ParamBlock) {
        self.p.copy_from_slice(&p.values[..d3::N]);
    }
    fn process(&mut self, l: &mut [f32], r: &mut [f32], c: &ProcessCtx) {
        use d3::*;
        let sr = self.sr;
        if sr <= 0.0 || self.line[0].buf.is_empty() {
            return;
        }
        if c.bpm > 0.0 {
            self.bpm = c.bpm;
        }
        let p = self.p;
        let base = if p[SYNC] >= 0.5 { steps_len(p[TSTEPS], self.bpm, sr) } else { p[TMS] * 0.001 * sr };
        let base = base.clamp(2.0, D3_MAX_S * sr * 0.6);
        let off = (p[OFFSET] / 100.0).clamp(-1.0, 1.0);
        let model = p[MODEL].round() as i32;
        let (tl, tr) = match model {
            // mono: the offset multiplies one side's time (bouncing echoes)
            0 => (base * (1.0 + (-off).max(0.0)), base * (1.0 + off.max(0.0))),
            // stereo: a pre-delay of up to half the time on one side
            _ => (base + (-off).max(0.0) * base * 0.5, base + off.max(0.0) * base * 0.5),
        };
        let keep = p[KEEP] >= 0.5;
        let slew = if keep { 0.0 } else { (-1.0 / ((0.005 + (p[SMOOTH] / 100.0).powi(2) * 2.0) * sr)).exp() };
        if self.cur[0] <= 0.0 || keep {
            self.cur = [tl, tr];
        }
        let fb = (p[FB] / 100.0).clamp(0.0, 1.2);
        let ftype = p[FTYPE].round() as i32;
        let res = p[RES] / 100.0;
        let lofi_on = p[SRATE] < 47_900.0;
        let hold_inc = (p[SRATE].clamp(500.0, 48_000.0) / sr).min(1.0);
        let bits_on = p[BITS] < 23.5;
        let q = 2f32.powf(p[BITS].clamp(2.0, 24.0) - 1.0);
        let dlev = (p[DLEVEL] / 100.0).clamp(0.0, 1.0) * 0.7;
        let dsc = 0.3 + (p[DSPREAD] / 100.0).clamp(0.0, 1.0) * 1.6;
        let dlen: [f32; 4] = std::array::from_fn(|k| D3_DIFF_MS[k] * dsc * 0.001 * sr * 0.6);
        let mdt = (p[MTIME] / 100.0) * 0.008 * sr; // up to ±8 ms of wow
        let mcut = p[MCUT] / 100.0;
        let dlfo = 2.0 * PI * p[MRATE].clamp(0.0, 20.0) / sr;
        let inw = p[INWET] / 100.0;
        let (wet, dry) = (p[WET] / 100.0, p[DRY] / 100.0);
        let width = (p[STEREO] / 100.0).clamp(0.0, 1.0);
        let tone = (p[TONE] / 100.0).clamp(-1.0, 1.0);
        let tone_hz = if tone < 0.0 { 20_000.0 * (200.0f32 / 20_000.0).powf(-tone) } else { 20.0 * (5_000.0f32 / 20.0).powf(tone) };
        for k in 0..2 {
            self.tone[k].set(tone_hz, sr);
        }
        let mut cut_now = p[CUT];
        for i in 0..l.len() {
            self.lfo += dlfo;
            if self.lfo > 2.0 * PI {
                self.lfo -= 2.0 * PI;
            }
            let m = self.lfo.sin();
            if i % 32 == 0 && ftype != 3 {
                cut_now = (p[CUT] * 2f32.powf(m * mcut * 3.0)).clamp(20.0, 20_000.0);
                for k in 0..2 {
                    self.svf[k].set(cut_now, res, sr);
                }
            }
            let t = [tl, tr];
            for k in 0..2 {
                self.cur[k] = t[k] + (self.cur[k] - t[k]) * slew;
            }
            let (xl, xr) = (l[i] * inw, r[i] * inw);
            let ins = if model == 0 { [(xl + xr) * 0.5; 2] } else { [xl, xr] };
            let mut e = [0.0f32; 2];
            if model == 3 {
                e = ins; // Off: no delay, the chain works on the sound itself
            } else {
                for k in 0..2 {
                    e[k] = self.line[k].read(self.cur[k] + m * mdt + mdt + 1.0);
                }
            }
            // the feedback chain: filter, lo-fi, diffusion, distortion
            for k in 0..2 {
                let mut v = e[k];
                v = match ftype {
                    0 => self.svf[k].run(v).0,
                    1 => self.svf[k].run(v).2,
                    2 => self.svf[k].run(v).1,
                    _ => v,
                };
                if lofi_on {
                    if k == 0 {
                        self.hold_ph += hold_inc;
                    }
                    if self.hold_ph >= 1.0 {
                        self.held[k] = v;
                        if k == 1 {
                            self.hold_ph -= 1.0;
                        }
                    }
                    v = self.held[k];
                }
                if bits_on {
                    v = (v * q).round() / q;
                }
                if dlev > 0.0 {
                    for (j, d) in self.diff[k].iter_mut().enumerate() {
                        let dd = d.read(dlen[j]);
                        let w = v + dlev * dd;
                        d.write(w);
                        v = dd - dlev * w;
                    }
                }
                e[k] = self.shape(v);
            }
            if model != 3 {
                let (fl, fr) = if model == 2 { (e[1], e[0]) } else { (e[0], e[1]) };
                self.line[0].write(ins[0] + fb * fl);
                self.line[1].write(ins[1] + fb * fr);
            }
            // output: tone, spread
            let mut o = e;
            if tone.abs() > 0.02 {
                for k in 0..2 {
                    let lp = self.tone[k].run(o[k]);
                    o[k] = if tone < 0.0 { lp } else { o[k] - lp };
                }
            }
            let (mm, ss) = ((o[0] + o[1]) * 0.5, (o[0] - o[1]) * 0.5 * width);
            l[i] = l[i] * dry + (mm + ss) * wet;
            r[i] = r[i] * dry + (mm - ss) * wet;
        }
        let _ = cut_now;
    }
    fn reset(&mut self) {
        for c in 0..2 {
            self.line[c].clear();
            self.diff[c].iter_mut().for_each(Line::clear);
            self.svf[c] = Svf::default();
            self.tone[c].z = 0.0;
        }
        self.held = [0.0; 2];
    }
    fn tail_samples(&self) -> Option<usize> {
        if self.p[d3::FB] >= 95.0 {
            None
        } else {
            Some((D3_MAX_S * 8.0 * self.sr) as usize)
        }
    }
}

// ================================================================== Infinite Delay Bank

pub const BANKS: usize = 8;
/// Per bank: on, in vol, in pan, time (steps), fb mode (Off / Inv / Norm / P.pong), fb vol, fb cut,
/// next, out vol, out pan.
pub const BANK_P: usize = 10;
/// Then the master: dry, wet, in, fb.
pub const DBANK_N: usize = BANKS * BANK_P + 4;

pub struct InfDelayBank {
    sr: f32,
    p: [f32; DBANK_N],
    line: [[Line; 2]; BANKS],
    lp: [[Lp1; 2]; BANKS],
    bpm: f64,
}
impl Default for InfDelayBank {
    fn default() -> Self {
        let mut p = [0.0; DBANK_N];
        for b in 0..BANKS {
            let o = b * BANK_P;
            p[o] = if b == 0 { 1.0 } else { 0.0 };
            p[o + 1] = 100.0;
            p[o + 3] = 3.0;
            p[o + 4] = 2.0;
            p[o + 5] = 50.0;
            p[o + 6] = 22000.0;
            p[o + 8] = 100.0;
        }
        let m = BANKS * BANK_P;
        p[m] = 100.0;
        p[m + 1] = 100.0;
        p[m + 2] = 100.0;
        p[m + 3] = 100.0;
        Self { sr: 0.0, p, line: Default::default(), lp: [[Lp1::default(); 2]; BANKS], bpm: 120.0 }
    }
}
impl Processor for InfDelayBank {
    fn prepare(&mut self, sr: f32, _max: usize) {
        self.sr = sr;
        for b in &mut self.line {
            for l in b.iter_mut() {
                l.alloc((MAX_ECHO_S * sr) as usize + 8);
            }
        }
    }
    fn set_params(&mut self, p: &ParamBlock) {
        self.p.copy_from_slice(&p.values[..DBANK_N]);
    }
    fn process(&mut self, l: &mut [f32], r: &mut [f32], c: &ProcessCtx) {
        let sr = self.sr;
        if sr <= 0.0 || self.line[0][0].buf.is_empty() {
            return;
        }
        if c.bpm > 0.0 {
            self.bpm = c.bpm;
        }
        let p = self.p;
        let m = BANKS * BANK_P;
        let (dry, wet, gin, gfb) = (p[m] / 100.0, p[m + 1] / 100.0, p[m + 2] / 100.0, p[m + 3] / 100.0);
        struct B {
            on: bool,
            iv: f32,
            ip: (f32, f32),
            d: f32,
            mode: i32,
            fb: f32,
            filt: bool,
            next: f32,
            ov: f32,
            op: (f32, f32),
        }
        let banks: [B; BANKS] = std::array::from_fn(|b| {
            let o = b * BANK_P;
            B {
                on: p[o] >= 0.5,
                iv: p[o + 1] / 100.0,
                ip: pan(p[o + 2] / 100.0),
                d: steps_len(p[o + 3], self.bpm, sr).max(2.0),
                mode: p[o + 4].round() as i32,
                fb: (p[o + 5] / 100.0 * gfb).clamp(0.0, 1.0),
                filt: p[o + 6] < 21_900.0,
                next: p[o + 7] / 100.0,
                ov: p[o + 8] / 100.0,
                op: pan(p[o + 9] / 100.0),
            }
        });
        for b in 0..BANKS {
            for k in 0..2 {
                self.lp[b][k].set(p[b * BANK_P + 6], sr);
            }
        }
        for i in 0..l.len() {
            let (xl, xr) = (l[i] * gin, r[i] * gin);
            let (mut cl, mut cr) = (0.0f32, 0.0f32); // what the previous bank sends on
            let (mut ol, mut or) = (0.0f32, 0.0f32);
            for b in 0..BANKS {
                let bk = &banks[b];
                if !bk.on {
                    cl = 0.0;
                    cr = 0.0;
                    continue;
                }
                let il = (xl * bk.iv + cl) * bk.ip.0;
                let ir = (xr * bk.iv + cr) * bk.ip.1;
                let mut el = self.line[b][0].read(bk.d);
                let mut er = self.line[b][1].read(bk.d);
                if bk.filt {
                    el = self.lp[b][0].run(el);
                    er = self.lp[b][1].run(er);
                }
                let (wl, wr) = match bk.mode {
                    0 => (il, ir),
                    1 => (ir + bk.fb * er, il + bk.fb * el),
                    3 => (il + bk.fb * er, ir + bk.fb * el),
                    _ => (il + bk.fb * el, ir + bk.fb * er),
                };
                self.line[b][0].write(wl);
                self.line[b][1].write(wr);
                ol += el * bk.ov * bk.op.0;
                or += er * bk.ov * bk.op.1;
                cl = el * bk.next;
                cr = er * bk.next;
            }
            l[i] = l[i] * dry + ol * wet;
            r[i] = r[i] * dry + or * wet;
        }
    }
    fn reset(&mut self) {
        for b in 0..BANKS {
            for k in 0..2 {
                self.line[b][k].clear();
                self.lp[b][k].z = 0.0;
            }
        }
    }
    fn tail_samples(&self) -> Option<usize> {
        Some((MAX_ECHO_S * 8.0 * self.sr) as usize)
    }
}

// ================================================================== Infinite Flanger

/// delay (ms), depth (ms), rate, phase (deg), damp, shape (sine → triangle), feed, inv fb, inv wet,
/// dry, wet, cross (dB, -60 = off).
pub struct InfFlanger {
    sr: f32,
    p: [f32; 12],
    line: [Line; 2],
    damp: [Lp1; 2],
    fbz: [f32; 2],
    ph: f32,
}
impl Default for InfFlanger {
    fn default() -> Self {
        Self {
            sr: 0.0,
            p: [2.5, 1.0, 0.3, 90.0, 0.0, 0.0, 60.0, 0.0, 0.0, 0.0, 0.0, -60.0],
            line: Default::default(),
            damp: [Lp1::default(); 2],
            fbz: [0.0; 2],
            ph: 0.0,
        }
    }
}
fn lfo_shape(ph: f32, shape: f32) -> f32 {
    // 0..1: a sine morphing to a triangle with the same peaks
    let s = 0.5 + 0.5 * ph.sin();
    let v = (ph / (2.0 * PI) + 0.25).rem_euclid(1.0);
    let t = 1.0 - (2.0 * v - 1.0).abs();
    s + (t - s) * shape.clamp(0.0, 1.0)
}
impl Processor for InfFlanger {
    fn prepare(&mut self, sr: f32, _max: usize) {
        self.sr = sr;
        for l in &mut self.line {
            l.alloc((0.035 * sr) as usize + 8);
        }
    }
    fn set_params(&mut self, p: &ParamBlock) {
        self.p.copy_from_slice(&p.values[..12]);
    }
    fn process(&mut self, l: &mut [f32], r: &mut [f32], _c: &ProcessCtx) {
        let sr = self.sr;
        if sr <= 0.0 || self.line[0].buf.is_empty() {
            return;
        }
        let p = self.p;
        let base = p[0].clamp(0.0, 20.0) * 0.001 * sr;
        let depth = p[1].clamp(0.0, 10.0) * 0.001 * sr;
        let dph = 2.0 * PI * p[2].clamp(0.0, 5.0) / sr;
        let off = p[3].to_radians();
        let damp = (p[4] / 100.0).clamp(0.0, 1.0);
        for k in 0..2 {
            self.damp[k].set(20_000.0 * (100.0f32 / 20_000.0).powf(damp), sr);
        }
        let shape = p[5] / 100.0;
        let feed = (p[6] / 100.0).clamp(0.0, 0.99) * if p[7] >= 0.5 { -1.0 } else { 1.0 };
        let wsign = if p[8] >= 0.5 { -1.0 } else { 1.0 };
        let g = |db: f32| if db <= -59.5 { 0.0 } else { db_to_gain(db.min(0.0)) };
        let (dry, wet, cross) = (g(p[9]), g(p[10]) * wsign, g(p[11]) * wsign);
        let out_gain = 1.0 - damp * 0.999;
        for i in 0..l.len() {
            self.ph += dph;
            if self.ph > 2.0 * PI {
                self.ph -= 2.0 * PI;
            }
            let x = [l[i], r[i]];
            let mut y = [0.0f32; 2];
            for k in 0..2 {
                let d = base + depth * lfo_shape(self.ph + if k == 1 { off } else { 0.0 }, shape) + 1.0;
                let v = self.line[k].read(d);
                self.line[k].write(x[k] + feed * v);
                y[k] = self.damp[k].run(v) * out_gain;
            }
            l[i] = x[0] * dry + y[0] * wet + y[1] * cross;
            r[i] = x[1] * dry + y[1] * wet + y[0] * cross;
        }
    }
    fn reset(&mut self) {
        for k in 0..2 {
            self.line[k].clear();
            self.damp[k].z = 0.0;
        }
        self.fbz = [0.0; 2];
    }
    fn tail_samples(&self) -> Option<usize> {
        Some((0.5 * self.sr) as usize)
    }
}

// ================================================================== Infinite Chorus

/// delay (ms), depth (ms), stereo (deg), 3 × LFO freq, 3 × LFO wave (Sine / Triangle / Multi-sine),
/// cross type (Process LP / Process HP), cross cutoff, wet only.
pub struct InfChorus {
    sr: f32,
    p: [f32; 12],
    line: [Line; 2],
    xo: [Lr4; 2],
    ph: [f32; 3],
}
impl Default for InfChorus {
    fn default() -> Self {
        Self {
            sr: 0.0,
            p: [15.0, 5.0, 90.0, 0.4, 0.7, 1.1, 2.0, 2.0, 2.0, 1.0, 20.0, 0.0],
            line: Default::default(),
            xo: [Lr4::default(); 2],
            ph: [0.0, 2.1, 4.2],
        }
    }
}
fn wave(ph: f32, kind: i32) -> f32 {
    // 0..1
    match kind {
        1 => {
            let u = (ph / (2.0 * PI)).rem_euclid(1.0);
            if u < 0.5 {
                u * 2.0
            } else {
                2.0 - u * 2.0
            }
        }
        2 => 0.5 + 0.5 * (0.75 * ph.sin() + 0.25 * (3.0 * ph).sin()),
        _ => 0.5 + 0.5 * ph.sin(),
    }
}
impl Processor for InfChorus {
    fn prepare(&mut self, sr: f32, _max: usize) {
        self.sr = sr;
        for l in &mut self.line {
            l.alloc((0.06 * sr) as usize + 8);
        }
        let f = self.p[10] as f64;
        for x in &mut self.xo {
            x.set(f.clamp(20.0, 20_000.0), sr as f64);
        }
    }
    fn set_params(&mut self, p: &ParamBlock) {
        let old = self.p[10];
        self.p.copy_from_slice(&p.values[..12]);
        if self.sr > 0.0 && (old - self.p[10]).abs() > 0.01 {
            for x in &mut self.xo {
                x.set((self.p[10] as f64).clamp(20.0, 20_000.0), self.sr as f64);
            }
        }
    }
    fn process(&mut self, l: &mut [f32], r: &mut [f32], _c: &ProcessCtx) {
        let sr = self.sr;
        if sr <= 0.0 || self.line[0].buf.is_empty() {
            return;
        }
        let p = self.p;
        let base = p[0].clamp(0.0, 30.0) * 0.001 * sr;
        let depth = p[1].clamp(0.0, 20.0) * 0.001 * sr;
        let off = p[2].to_radians();
        let inc: [f32; 3] = std::array::from_fn(|k| 2.0 * PI * p[3 + k].clamp(0.0, 10.0) / sr);
        let wv: [i32; 3] = std::array::from_fn(|k| p[6 + k].round() as i32);
        let process_hp = p[9] >= 0.5;
        let wet_only = p[11] >= 0.5;
        for i in 0..l.len() {
            for k in 0..3 {
                self.ph[k] += inc[k];
                if self.ph[k] > 2.0 * PI {
                    self.ph[k] -= 2.0 * PI;
                }
            }
            let x = [l[i], r[i]];
            let mut out = [0.0f32; 2];
            for c in 0..2 {
                let (lo, hi) = self.xo[c].split(x[c] as f64);
                let (band, other) = if process_hp { (hi as f32, lo as f32) } else { (lo as f32, hi as f32) };
                self.line[c].write(band);
                let mut w = 0.0;
                for k in 0..3 {
                    let ph = self.ph[k] + if c == 1 { off } else { 0.0 };
                    w += self.line[c].read(base + depth * wave(ph, wv[k]) + 1.0);
                }
                w /= 3.0;
                out[c] = if wet_only { w } else { other + band + w };
            }
            l[i] = out[0];
            r[i] = out[1];
        }
    }
    fn reset(&mut self) {
        for k in 0..2 {
            self.line[k].clear();
            self.xo[k].clear();
        }
    }
    fn tail_samples(&self) -> Option<usize> {
        Some((0.1 * self.sr) as usize)
    }
}

// ================================================================== Infinite Phaser

/// sweep (%), min depth (Hz), max depth (Hz), freq range (Small 0–2 Hz / Large 0–10 Hz), stereo
/// (deg), stages (1–23), feedback (%), dry-wet (%), out gain (dB).
pub struct InfPhaser {
    sr: f32,
    p: [f32; 9],
    z: [[f32; 24]; 2],
    fbz: [f32; 2],
    ph: f32,
}
impl Default for InfPhaser {
    fn default() -> Self {
        Self { sr: 0.0, p: [25.0, 200.0, 4000.0, 0.0, 90.0, 6.0, 40.0, 50.0, 0.0], z: [[0.0; 24]; 2], fbz: [0.0; 2], ph: 0.0 }
    }
}
impl Processor for InfPhaser {
    fn prepare(&mut self, sr: f32, _max: usize) {
        self.sr = sr;
    }
    fn set_params(&mut self, p: &ParamBlock) {
        self.p.copy_from_slice(&p.values[..9]);
    }
    fn process(&mut self, l: &mut [f32], r: &mut [f32], _c: &ProcessCtx) {
        let sr = self.sr;
        if sr <= 0.0 {
            return;
        }
        let p = self.p;
        let span = if p[3] >= 0.5 { 10.0 } else { 2.0 };
        let dph = 2.0 * PI * (p[0] / 100.0).clamp(0.0, 1.0) * span / sr;
        let (fmin, fmax) = (p[1].clamp(20.0, 20_000.0), p[2].clamp(20.0, 20_000.0));
        let ratio = fmax / fmin;
        let off = p[4].to_radians();
        let stages = (p[5].round() as usize).clamp(1, 23);
        let fb = (p[6] / 100.0).clamp(0.0, 0.95);
        let mix = (p[7] / 100.0).clamp(0.0, 1.0);
        let gain = db_to_gain(p[8]);
        let mut coef = [0.0f32; 2];
        for i in 0..l.len() {
            self.ph += dph;
            if self.ph > 2.0 * PI {
                self.ph -= 2.0 * PI;
            }
            if i % 16 == 0 {
                for c in 0..2 {
                    let u = 0.5 + 0.5 * (self.ph + if c == 1 { off } else { 0.0 }).sin();
                    let f = (fmin * ratio.powf(u)).min(sr * 0.45);
                    let t = (PI * f / sr).tan();
                    coef[c] = (t - 1.0) / (t + 1.0);
                }
            }
            let x = [l[i], r[i]];
            let mut o = [0.0f32; 2];
            for c in 0..2 {
                let a = coef[c];
                let mut v = x[c] + fb * self.fbz[c];
                for s in 0..stages {
                    // first-order all-pass: y = a·x + z; z = x − a·y
                    let y = a * v + self.z[c][s];
                    self.z[c][s] = v - a * y;
                    if self.z[c][s].abs() < 1e-25 {
                        self.z[c][s] = 0.0;
                    }
                    v = y;
                }
                self.fbz[c] = v;
                o[c] = (x[c] * (1.0 - mix) + v * mix) * gain;
            }
            l[i] = o[0];
            r[i] = o[1];
        }
    }
    fn reset(&mut self) {
        self.z = [[0.0; 24]; 2];
        self.fbz = [0.0; 2];
    }
    fn tail_samples(&self) -> Option<usize> {
        Some((0.2 * self.sr) as usize)
    }
}

// ================================================================== Infinite Reverb Classic

/// The first Fruity Reeverb: low cut (min = off), high cut, predelay, room size, diffusion, color
/// (Brighter … Warmer: the bass decay), decay, high damping (max = off), dry, reverb. Runs on the
/// Infinite Reverb engine.
pub struct InfReverbClassic {
    inner: InfReverb,
    p: [f32; 10],
}
impl Default for InfReverbClassic {
    fn default() -> Self {
        Self { inner: InfReverb::default(), p: [20.0, 10_000.0, 20.0, 60.0, 100.0, 2.0, 2.0, 8_000.0, 100.0, 25.0] }
    }
}
impl InfReverbClassic {
    fn push(&mut self) {
        use super::infinite::rev_idx::*;
        let p = self.p;
        let mut b = ParamBlock::default();
        let v = &mut b.values;
        v[SIDE] = 0.0;
        v[HCUT] = p[1];
        v[LCUT] = p[0];
        v[DELAY] = p[2];
        v[TEMPO] = 0.0;
        v[SIZE] = p[3];
        v[DIFF] = p[4];
        v[MOD] = 15.0;
        v[SPEED] = 0.5;
        v[BASS] = [0.6, 0.8, 1.0, 1.25, 1.5][(p[5].round() as usize).min(4)];
        v[CROSS] = 400.0;
        v[DEC] = p[6];
        v[DAMP] = p[7];
        v[DRY] = p[8];
        v[ER] = p[9] * 0.35;
        v[WET] = p[9];
        v[SEP] = 100.0;
        self.inner.set_params(&b);
    }
}
impl Processor for InfReverbClassic {
    fn prepare(&mut self, sr: f32, max: usize) {
        self.inner.prepare(sr, max);
        self.push();
    }
    fn set_params(&mut self, p: &ParamBlock) {
        self.p.copy_from_slice(&p.values[..10]);
        self.push();
    }
    fn process(&mut self, l: &mut [f32], r: &mut [f32], c: &ProcessCtx) {
        self.inner.process(l, r, c);
    }
    fn reset(&mut self) {
        self.inner.reset();
    }
    fn tail_samples(&self) -> Option<usize> {
        self.inner.tail_samples()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SR: f32 = 48_000.0;
    fn ctx() -> ProcessCtx {
        ProcessCtx { sample_rate: SR, bpm: 120.0, beat: 0.0, playing: true }
    }
    fn block(vals: &[f32]) -> ParamBlock {
        let mut p = ParamBlock::default();
        p.values[..vals.len()].copy_from_slice(vals);
        p
    }
    fn run(p: &mut dyn Processor, n: usize, imp: bool) -> (Vec<f32>, Vec<f32>) {
        let mut l = vec![0.0f32; n];
        if imp {
            l[0] = 1.0;
        } else {
            for (i, x) in l.iter_mut().enumerate() {
                *x = 0.5 * (2.0 * PI * 330.0 * i as f32 / SR).sin();
            }
        }
        let mut r = l.clone();
        for (a, b) in l.chunks_mut(512).zip(r.chunks_mut(512)) {
            p.process(a, b, &ctx());
        }
        (l, r)
    }
    fn finite(v: &[f32]) -> bool {
        v.iter().all(|x| x.is_finite() && x.abs() < 50.0)
    }

    #[test]
    fn delay1_echo_lands_on_time() {
        let mut d = InfDelay1::default();
        d.prepare(SR, 512);
        d.set_params(&block(&[100.0, 50.0, 22000.0, 0.0, 4.0, 0.0])); // 4 steps at 120 = 0.5 s
        let (l, _) = run(&mut d, 60_000, true);
        let at = 24_000;
        assert!(l[at].abs() > 0.4 || l[at + 1].abs() > 0.4, "{} {}", l[at], l[at + 1]);
        assert!(l[at * 2].abs() > 0.2 || l[at * 2 + 1].abs() > 0.2);
    }

    #[test]
    fn all_are_stable() {
        let mut list: Vec<(Box<dyn Processor>, Vec<f32>)> = vec![
            (Box::new(InfDelay1::default()), vec![100.0, 90.0, 3000.0, 0.0, 3.0, 2.0]),
            (Box::new(InfDelay2::default()), vec![-50.0, 80.0, 2.0, 90.0, 4000.0, 3.0, 40.0, 100.0]),
            (
                Box::new(InfDelay3::default()),
                vec![
                    100.0, 1.0, 300.0, 3.0, 0.0, 30.0, 20.0, 2.0, 100.0, 110.0, 2000.0, 80.0, 0.0, 12000.0, 10.0, 2.0, 40.0, 50.0, 60.0,
                    50.0, 1.0, 50.0, 50.0, 30.0, 70.0, -40.0, 100.0,
                ],
            ),
            (Box::new(InfFlanger::default()), vec![2.5, 2.0, 0.5, 90.0, 20.0, 50.0, 90.0, 1.0, 1.0, 0.0, 0.0, -6.0]),
            (Box::new(InfChorus::default()), vec![20.0, 8.0, 90.0, 0.5, 0.8, 1.3, 0.0, 1.0, 2.0, 1.0, 300.0, 0.0]),
            (Box::new(InfPhaser::default()), vec![50.0, 200.0, 5000.0, 1.0, 90.0, 23.0, 95.0, 50.0, 6.0]),
            (Box::new(InfReverbClassic::default()), vec![100.0, 9000.0, 30.0, 70.0, 100.0, 4.0, 3.0, 6000.0, 100.0, 30.0]),
        ];
        let mut bv = vec![0.0f32; DBANK_N];
        bv.copy_from_slice(&InfDelayBank::default().p);
        bv[1 * BANK_P] = 1.0;
        bv[7] = 60.0;
        let mut bank: Box<dyn Processor> = Box::new(InfDelayBank::default());
        bank.prepare(SR, 512);
        bank.set_params(&block(&bv));
        let (l, r) = run(bank.as_mut(), 48_000, false);
        assert!(finite(&l) && finite(&r));
        for (p, v) in list.iter_mut() {
            p.prepare(SR, 512);
            p.set_params(&block(v));
            let (l, r) = run(p.as_mut(), 48_000, false);
            assert!(finite(&l) && finite(&r));
            let e: f32 = l.iter().map(|x| x * x).sum();
            assert!(e > 1.0, "silent");
        }
    }

    #[test]
    fn phaser_dry_and_chorus_wet_only() {
        let mut ph = InfPhaser::default();
        ph.prepare(SR, 512);
        ph.set_params(&block(&[25.0, 200.0, 4000.0, 0.0, 90.0, 6.0, 40.0, 0.0, 0.0]));
        let (l, _) = run(&mut ph, 4800, false);
        for (i, x) in l.iter().enumerate() {
            let src = 0.5 * (2.0 * PI * 330.0 * i as f32 / SR).sin();
            assert!((x - src).abs() < 1e-5);
        }
        let mut ch = InfChorus::default();
        ch.prepare(SR, 512);
        ch.set_params(&block(&[15.0, 5.0, 90.0, 0.4, 0.7, 1.1, 2.0, 2.0, 2.0, 1.0, 20.0, 1.0]));
        let (l, _) = run(&mut ch, 4800, true);
        // wet only: nothing before the shortest voice delay
        assert!(l[..400].iter().all(|x| x.abs() < 1e-3));
    }
}
