//! The Infinite effects: Infinite Limiter, Infinite Reverb, Infinite Maximizer and Infinite Soft
//! Clipper, built from FL Studio's published descriptions of Fruity Limiter, Fruity Reeverb 2,
//! Soundgoodizer (a Maximus front end) and Fruity Soft Clipper: the same controls, ranges and
//! signal order. Image-Line does not publish its algorithms, so the DSP here is our own.

// per-line / per-channel DSP loops index several parallel arrays at once
#![allow(clippy::needless_range_loop)]

use std::f32::consts::PI;

use super::xover::{Ap2, Lr4};
use super::{db_to_gain, gain_to_db};
use crate::processor::{ParamBlock, ProcessCtx, Processor};

#[inline]
fn coef(ms: f32, sr: f32) -> f32 {
    if ms <= 0.0 {
        0.0
    } else {
        (-1.0 / (ms * 0.001 * sr)).exp()
    }
}

/// The CURVE setting (1 = immediate … 8 = slow): a second smoothing stage after the envelope,
/// as a share of the envelope's own time. 1 adds none; higher numbers round the start of each
/// attack and release more (FL's "tension").
#[inline]
fn curve_ms(curve: f32, base_ms: f32) -> f32 {
    let c = curve.round().clamp(1.0, 8.0);
    (c - 1.0) / 7.0 * base_ms * 0.6
}

/// Soft saturation above `t` (linear, 0 < t <= 1): straight below, bending smoothly toward 1.0.
#[inline]
fn soft_sat(x: f32, t: f32) -> f32 {
    let a = x.abs();
    if t >= 0.999 || a <= t {
        return x;
    }
    let k = 1.0 - t;
    let y = t + k * ((a - t) / k).tanh();
    y.copysign(x)
}

// ===================================================================== Infinite Limiter

pub mod limit_idx {
    pub const GAIN: usize = 0;
    pub const SAT: usize = 1;
    pub const CEIL: usize = 2;
    pub const LATT: usize = 3;
    pub const LREL: usize = 4;
    pub const LSUS: usize = 5;
    pub const LACURVE: usize = 6;
    pub const LRCURVE: usize = 7;
    pub const THR: usize = 8;
    pub const KNEE: usize = 9;
    pub const RATIO: usize = 10;
    pub const CATT: usize = 11;
    pub const CREL: usize = 12;
    pub const CSUS: usize = 13;
    pub const CCURVE: usize = 14;
    pub const GGAIN: usize = 15;
    pub const GTHR: usize = 16;
    pub const GREL: usize = 17;
}

/// Longest limiter look-ahead (its ATT), ms.
pub const LIMIT_MAX_LOOK_MS: f32 = 10.0;

pub fn limit_latency(att_ms: f32, sr: f32) -> usize {
    (att_ms.clamp(0.0, LIMIT_MAX_LOOK_MS) * 0.001 * sr).round() as usize
}

/// Sliding maximum (monotonic queue) over the last `window` samples.
struct MaxHold {
    val: Vec<f32>,
    at: Vec<u64>,
    head: usize,
    len: usize,
}
impl MaxHold {
    fn new(cap: usize) -> Self {
        Self { val: vec![0.0; cap.max(2)], at: vec![0; cap.max(2)], head: 0, len: 0 }
    }
    #[inline]
    fn push(&mut self, n: u64, x: f32, window: usize) -> f32 {
        let cap = self.val.len();
        while self.len > 0 {
            let tail = (self.head + self.len - 1) % cap;
            if self.val[tail] <= x {
                self.len -= 1;
            } else {
                break;
            }
        }
        if self.len == cap {
            self.head = (self.head + 1) % cap;
            self.len -= 1;
        }
        let t = (self.head + self.len) % cap;
        self.val[t] = x;
        self.at[t] = n;
        self.len += 1;
        while self.len > 1 && self.at[self.head] + window.max(1) as u64 <= n {
            self.head = (self.head + 1) % cap;
            self.len -= 1;
        }
        self.val[self.head]
    }
    fn clear(&mut self) {
        self.len = 0;
        self.head = 0;
    }
}

/// Fruity Limiter's signal flow: Compressor → Gain → Limiter (+ noise gate) → Saturation.
pub struct InfLimiter {
    sr: f32,
    p: [f32; 18],
    // compressor
    c_ms: f32,
    c_env: f32,
    c_env2: f32,
    // limiter
    look: usize,
    delay: [Vec<f32>; 2],
    dpos: usize,
    hold: MaxHold,
    n: u64,
    l_gain: f32,
    l_gain2: f32,
    l_hold: usize,
    l_ms: f32,
    // gate
    g_gain: f32,
    /// the gate's level detector: a peak envelope (a waveform crosses zero every cycle; the gate
    /// must follow its level, not each sample, or it chatters and pops)
    g_env: f32,
    // meters
    gr_comp: f32,
    gr_lim: f32,
    in_pk: f32,
    out_pk: f32,
}

impl Default for InfLimiter {
    fn default() -> Self {
        let mut p = [0.0; 18];
        p[limit_idx::CEIL] = 0.0;
        p[limit_idx::LATT] = 1.0;
        p[limit_idx::LREL] = 80.0;
        p[limit_idx::LACURVE] = 3.0;
        p[limit_idx::LRCURVE] = 3.0;
        p[limit_idx::RATIO] = 1.0;
        p[limit_idx::CATT] = 10.0;
        p[limit_idx::CREL] = 100.0;
        p[limit_idx::CCURVE] = 3.0;
        p[limit_idx::GGAIN] = 100.0;
        p[limit_idx::GTHR] = -80.0;
        p[limit_idx::GREL] = 50.0;
        Self {
            sr: 0.0,
            p,
            c_ms: 0.0,
            c_env: 0.0,
            c_env2: 0.0,
            look: 0,
            delay: [Vec::new(), Vec::new()],
            dpos: 0,
            hold: MaxHold::new(2),
            n: 0,
            l_gain: 1.0,
            l_gain2: 1.0,
            l_hold: 0,
            l_ms: 0.0,
            g_gain: 1.0,
            g_env: 0.0,
            gr_comp: 0.0,
            gr_lim: 0.0,
            in_pk: 0.0,
            out_pk: 0.0,
        }
    }
}

impl InfLimiter {
    /// Compressor gain (dB, <= 0) for a detector level in dB.
    fn comp_curve(&self, lvl: f32) -> f32 {
        use limit_idx::*;
        let thr = self.p[THR];
        // under 1:1 the slope is positive: an expander, what is over the threshold gets louder
        let ratio = self.p[RATIO].max(0.5);
        if (ratio - 1.0).abs() <= 1e-4 || thr >= -0.01 {
            return 0.0;
        }
        let w = self.p[KNEE].clamp(0.0, 100.0) / 100.0 * 24.0;
        let over = lvl - thr;
        let slope = 1.0 / ratio - 1.0;
        if w > 0.01 && over.abs() <= w * 0.5 {
            slope * (over + w * 0.5).powi(2) / (2.0 * w)
        } else if over > 0.0 {
            slope * over
        } else {
            0.0
        }
    }
}

impl Processor for InfLimiter {
    fn prepare(&mut self, sr: f32, _max: usize) {
        self.sr = sr;
        let cap = (LIMIT_MAX_LOOK_MS * 0.001 * sr) as usize + 4;
        self.delay = [vec![0.0; cap], vec![0.0; cap]];
        self.hold = MaxHold::new(cap + 2);
        self.reset();
    }
    fn set_params(&mut self, p: &ParamBlock) {
        self.p.copy_from_slice(&p.values[..18]);
        if self.sr > 0.0 {
            self.look = limit_latency(self.p[limit_idx::LATT], self.sr).min(self.delay[0].len().saturating_sub(2));
        }
    }
    fn process(&mut self, l: &mut [f32], r: &mut [f32], c: &ProcessCtx) {
        self.run(l, r, None, c);
    }
    fn process_keyed(&mut self, l: &mut [f32], r: &mut [f32], key: &[f32], c: &ProcessCtx) {
        self.run(l, r, Some(key), c);
    }
    fn reset(&mut self) {
        for d in &mut self.delay {
            d.iter_mut().for_each(|x| *x = 0.0);
        }
        self.dpos = 0;
        self.hold.clear();
        self.c_ms = 0.0;
        self.c_env = 0.0;
        self.c_env2 = 0.0;
        self.l_gain = 1.0;
        self.l_gain2 = 1.0;
        self.l_hold = 0;
        self.l_ms = 0.0;
        self.g_gain = 1.0;
        self.g_env = 0.0;
    }
    fn latency_samples(&self) -> usize {
        self.look
    }
    fn tail_samples(&self) -> Option<usize> {
        let rel = self.p[limit_idx::LREL].max(self.p[limit_idx::CREL]).max(self.p[limit_idx::GREL]);
        let sus = self.p[limit_idx::LSUS].max(self.p[limit_idx::CSUS]);
        Some(self.look + (((rel * 8.0 + sus) * 0.001) * self.sr) as usize + 64)
    }
    fn gain_reduction_db(&self) -> f32 {
        self.gr_comp + self.gr_lim
    }
    fn meters(&self, out: &mut [f32; crate::processor::METERS]) {
        out[0] = self.gr_comp;
        out[1] = self.gr_lim;
        out[2] = gain_to_db(self.in_pk.max(1e-6));
        out[3] = gain_to_db(self.out_pk.max(1e-6));
        out[4] = gain_to_db(self.g_gain.max(1e-6));
    }
}

impl InfLimiter {
    fn run(&mut self, l: &mut [f32], r: &mut [f32], key: Option<&[f32]>, _c: &ProcessCtx) {
        use limit_idx::*;
        let sr = self.sr;
        if sr <= 0.0 || self.delay[0].is_empty() {
            return;
        }
        let p = self.p;
        // compressor
        let c_att = coef(p[CATT].max(0.01), sr);
        let c_rel = coef(p[CREL].max(1.0), sr);
        let c_sus = coef(p[CSUS], sr);
        let c_cur = coef(curve_ms(p[CCURVE], p[CREL].max(p[CATT])), sr);
        let makeup = db_to_gain(p[GAIN]);
        // limiter
        let ceil = db_to_gain(p[CEIL].min(12.0));
        let look = self.look;
        let l_rel = coef(p[LREL].max(1.0), sr);
        let l_sus = (p[LSUS].max(0.0) * 0.001 * sr) as usize;
        let l_att_cur = coef(curve_ms(p[LACURVE], p[LATT].max(0.05)), sr);
        let l_rel_cur = coef(curve_ms(p[LRCURVE], p[LREL]), sr);
        // gate
        let g_floor = (p[GGAIN] / 100.0).clamp(0.0, 1.0);
        let g_thr = db_to_gain(p[GTHR]);
        let g_rel = coef(p[GREL].max(1.0), sr);
        let gate_on = p[GTHR] > -79.5 && g_floor < 0.999;
        // the gate opens over 1 ms (a jump from the floor to full level is a click) and its
        // detector holds a peak for about 30 ms, with 3 dB between opening and closing
        let g_att = coef(1.0, sr);
        let g_env_rel = coef(30.0, sr);
        let g_close = g_thr * 0.708;
        // saturation
        let sat_t = db_to_gain(p[SAT].min(0.0));
        let cap = self.delay[0].len();
        let (mut gr_c, mut gr_l, mut ipk, mut opk) = (0.0f32, 0.0f32, 0.0f32, 0.0f32);
        for i in 0..l.len() {
            let (a, b) = (l[i], r[i]);
            ipk = ipk.max(a.abs()).max(b.abs());
            // ---- compressor: RMS over SUSTAIN (peak when 0) of this signal or the sidechain
            let det = match key {
                Some(k) => k[i].abs(),
                None => a.abs().max(b.abs()),
            };
            let lvl = if p[CSUS] > 0.0 {
                self.c_ms = det * det + (self.c_ms - det * det) * c_sus;
                0.5 * gain_to_db(self.c_ms.max(1e-12))
            } else {
                gain_to_db(det.max(1e-6))
            };
            let target = self.comp_curve(lvl);
            let k = if target.abs() > self.c_env.abs() { c_att } else { c_rel };
            self.c_env = target + (self.c_env - target) * k;
            self.c_env2 = self.c_env + (self.c_env2 - self.c_env) * c_cur;
            let cg = db_to_gain(self.c_env2) * makeup;
            gr_c = gr_c.min(self.c_env2);
            let (a, b) = (a * cg, b * cg);
            // ---- limiter: peak look-ahead, the gain lands when the peak arrives
            let pk = a.abs().max(b.abs());
            self.n += 1;
            let peak = self.hold.push(self.n, pk, look + 1);
            let need = if peak > ceil { ceil / peak } else { 1.0 };
            if need < self.l_gain {
                // attack: faster than the look-ahead so the peak is caught
                let att = if look > 0 { coef(look as f32 * 1000.0 / sr * 0.35, sr) } else { 0.0 };
                self.l_gain = need + (self.l_gain - need) * att;
                self.l_hold = l_sus;
            } else if self.l_hold > 0 {
                self.l_hold -= 1;
            } else {
                self.l_gain = need + (self.l_gain - need) * l_rel;
            }
            let cur = if self.l_gain < self.l_gain2 { l_att_cur } else { l_rel_cur };
            self.l_gain2 = self.l_gain + (self.l_gain2 - self.l_gain) * cur;
            // never above what is needed right now (the curve may only slow the release)
            let lg = self.l_gain2.min(self.l_gain.max(need));
            gr_l = gr_l.min(gain_to_db(lg.max(1e-6)));
            let w = self.dpos;
            self.delay[0][w] = a;
            self.delay[1][w] = b;
            let rd = (w + cap - look) % cap;
            let (mut da, mut db) = (self.delay[0][rd] * lg, self.delay[1][rd] * lg);
            self.dpos = (w + 1) % cap;
            // ---- noise gate (on the limited signal)
            if gate_on {
                let lv = da.abs().max(db.abs());
                self.g_env = if lv > self.g_env { lv } else { lv + (self.g_env - lv) * g_env_rel };
                // open above the threshold, closed below 3 dB under it, in between it stays as it is
                let open = self.g_env >= g_thr || (self.g_env >= g_close && self.g_gain > g_floor + (1.0 - g_floor) * 0.5);
                let target = if open { 1.0 } else { g_floor };
                let k = if target > self.g_gain { g_att } else { g_rel };
                self.g_gain = target + (self.g_gain - target) * k;
                da *= self.g_gain;
                db *= self.g_gain;
            } else {
                self.g_gain = 1.0;
                self.g_env = 0.0;
            }
            // ---- saturation, then a guard at the ceiling for what slipped through the curves
            da = soft_sat(da, sat_t);
            db = soft_sat(db, sat_t);
            let hard = ceil.max(sat_t.min(1.0)) * 1.0001;
            da = da.clamp(-hard * 4.0, hard * 4.0);
            db = db.clamp(-hard * 4.0, hard * 4.0);
            opk = opk.max(da.abs()).max(db.abs());
            l[i] = da;
            r[i] = db;
        }
        self.gr_comp = gr_c;
        self.gr_lim = gr_l;
        self.in_pk = ipk;
        self.out_pk = opk;
    }
}

// ===================================================================== Infinite Reverb

pub mod rev_idx {
    pub const SIDE: usize = 0;
    pub const HCUT: usize = 1;
    pub const LCUT: usize = 2;
    pub const DELAY: usize = 3;
    pub const TEMPO: usize = 4;
    pub const SIZE: usize = 5;
    pub const DIFF: usize = 6;
    pub const MOD: usize = 7;
    pub const SPEED: usize = 8;
    pub const BASS: usize = 9;
    pub const CROSS: usize = 10;
    pub const DEC: usize = 11;
    pub const DAMP: usize = 12;
    pub const DRY: usize = 13;
    pub const ER: usize = 14;
    pub const WET: usize = 15;
    pub const SEP: usize = 16;
}

const FDN: usize = 8;
/// Line lengths at size 50, ms (mutually prime in samples at common rates).
const LINE_MS: [f32; FDN] = [29.7, 37.1, 41.1, 43.7, 53.9, 59.3, 67.1, 73.3];
const DIFF_MS: [f32; 4] = [4.77, 3.59, 12.73, 9.31];
const ER_TAPS: [(f32, f32, f32); 8] = [
    (0.11, 0.92, 0.55),
    (0.19, 0.48, 0.88),
    (0.27, 0.80, 0.35),
    (0.36, 0.30, 0.74),
    (0.48, 0.66, 0.52),
    (0.57, 0.40, 0.61),
    (0.71, 0.50, 0.37),
    (0.89, 0.28, 0.42),
];
const PRE_MAX_MS: f32 = 600.0;
const ER_MAX_MS: f32 = 160.0;

#[derive(Clone, Copy, Default)]
struct OnePole {
    a: f32,
    z: f32,
}
impl OnePole {
    fn lp(&mut self, hz: f32, sr: f32) {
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

/// Schroeder all-pass diffuser.
struct Allpass {
    buf: Vec<f32>,
    len: usize,
    pos: usize,
}
impl Allpass {
    #[inline]
    fn run(&mut self, x: f32, g: f32) -> f32 {
        let d = self.buf[(self.pos + self.buf.len() - self.len) % self.buf.len()];
        let v = x + g * d;
        self.buf[self.pos] = v;
        self.pos = (self.pos + 1) % self.buf.len();
        d - g * v
    }
}

/// Fruity Reeverb 2's controls over an 8-line feedback delay network: pre-delay → input cuts →
/// diffusion → FDN (Hadamard mix, per-line two-band decay, high damping, modulated lines), plus
/// early reflections; dry / ER / wet levels and stereo separation.
pub struct InfReverb {
    sr: f32,
    p: [f32; 17],
    pre: [Vec<f32>; 1],
    pre_pos: usize,
    er: Vec<f32>,
    er_pos: usize,
    diff: [Allpass; 4],
    lines: [Vec<f32>; FDN],
    line_pos: [usize; FDN],
    line_len: [f32; FDN],
    lo_x: [OnePole; FDN],
    damp: [OnePole; FDN],
    g_lo: [f32; FDN],
    g_hi: [f32; FDN],
    hcut: [OnePole; 2],
    lcut: [OnePole; 2],
    lfo: f32,
    out_tap: [f32; 512],
    tap_n: usize,
    bpm: f64,
}

impl Default for InfReverb {
    fn default() -> Self {
        let mut p = [0.0; 17];
        p[rev_idx::HCUT] = 20000.0;
        p[rev_idx::LCUT] = 20.0;
        p[rev_idx::DELAY] = 20.0;
        p[rev_idx::SIZE] = 50.0;
        p[rev_idx::DIFF] = 100.0;
        p[rev_idx::MOD] = 20.0;
        p[rev_idx::SPEED] = 0.6;
        p[rev_idx::BASS] = 1.0;
        p[rev_idx::CROSS] = 200.0;
        p[rev_idx::DEC] = 2.5;
        p[rev_idx::DAMP] = 8000.0;
        p[rev_idx::DRY] = 100.0;
        p[rev_idx::ER] = 30.0;
        p[rev_idx::WET] = 25.0;
        p[rev_idx::SEP] = 100.0;
        let ap = || Allpass { buf: Vec::new(), len: 1, pos: 0 };
        Self {
            sr: 0.0,
            p,
            pre: [Vec::new()],
            pre_pos: 0,
            er: Vec::new(),
            er_pos: 0,
            diff: [ap(), ap(), ap(), ap()],
            lines: Default::default(),
            line_pos: [0; FDN],
            line_len: [1.0; FDN],
            lo_x: [OnePole::default(); FDN],
            damp: [OnePole::default(); FDN],
            g_lo: [0.0; FDN],
            g_hi: [0.0; FDN],
            hcut: [OnePole::default(); 2],
            lcut: [OnePole::default(); 2],
            lfo: 0.0,
            out_tap: [0.0; 512],
            tap_n: 0,
            bpm: 120.0,
        }
    }
}

impl InfReverb {
    fn size_scale(&self) -> f32 {
        // size 0 → 0.35×, 50 → 1×, 100 → 2.2× the base lengths
        let s = self.p[rev_idx::SIZE].clamp(0.0, 100.0) / 100.0;
        0.35 * (2.2f32 / 0.35).powf(s)
    }
    fn design(&mut self) {
        use rev_idx::*;
        let sr = self.sr;
        if sr <= 0.0 || self.lines[0].is_empty() {
            return;
        }
        let sc = self.size_scale();
        let dec = self.p[DEC].clamp(0.1, 20.0);
        let bass = self.p[BASS].clamp(0.1, 4.0);
        for k in 0..FDN {
            let len = (LINE_MS[k] * sc * 0.001 * sr).max(8.0);
            let cap = self.lines[k].len() as f32 - 16.0;
            self.line_len[k] = len.min(cap);
            let t = self.line_len[k] / sr;
            self.g_hi[k] = 10f32.powf(-3.0 * t / dec);
            self.g_lo[k] = 10f32.powf(-3.0 * t / (dec * bass));
            self.lo_x[k].lp(self.p[CROSS].clamp(20.0, 2000.0), sr);
            let d = self.p[DAMP];
            self.damp[k].lp(if d >= 19999.0 { sr * 0.49 } else { d }, sr);
        }
        for (i, ap) in self.diff.iter_mut().enumerate() {
            ap.len = ((DIFF_MS[i] * sc.sqrt() * 0.001 * sr) as usize).clamp(1, ap.buf.len().saturating_sub(1).max(1));
        }
        for c in 0..2 {
            let h = self.p[HCUT];
            self.hcut[c].lp(if h >= 19999.0 { sr * 0.49 } else { h }, sr);
            self.lcut[c].lp(self.p[LCUT].clamp(5.0, 5000.0), sr);
        }
    }
    #[inline]
    fn read_frac(buf: &[f32], pos: usize, delay: f32) -> f32 {
        let n = buf.len();
        let d = delay.clamp(1.0, n as f32 - 2.0);
        let i = d.floor();
        let fr = d - i;
        let a = buf[(pos + n - i as usize) % n];
        let b = buf[(pos + n - i as usize - 1) % n];
        a + (b - a) * fr
    }
}

impl Processor for InfReverb {
    fn prepare(&mut self, sr: f32, _max: usize) {
        self.sr = sr;
        self.pre = [vec![0.0; (PRE_MAX_MS * 0.001 * sr) as usize + 4]];
        self.er = vec![0.0; (ER_MAX_MS * 2.2 * 0.001 * sr) as usize + 4];
        for (i, ap) in self.diff.iter_mut().enumerate() {
            ap.buf = vec![0.0; (DIFF_MS[i] * 1.5 * 0.001 * sr) as usize + 4];
        }
        for k in 0..FDN {
            self.lines[k] = vec![0.0; (LINE_MS[k] * 2.2 * 0.001 * sr) as usize + 64];
        }
        self.reset();
        self.design();
    }
    fn set_params(&mut self, p: &ParamBlock) {
        self.p.copy_from_slice(&p.values[..17]);
        self.design();
    }
    fn process(&mut self, l: &mut [f32], r: &mut [f32], c: &ProcessCtx) {
        use rev_idx::*;
        let sr = self.sr;
        if sr <= 0.0 || self.lines[0].is_empty() {
            return;
        }
        if c.bpm > 0.0 {
            self.bpm = c.bpm;
        }
        let p = self.p;
        let side = p[SIDE] >= 0.5;
        let mut pre_ms = p[DELAY].clamp(0.0, 300.0);
        if p[TEMPO] >= 0.5 {
            // tempo: snapped to 1/32 notes
            let step = (60_000.0 / self.bpm as f32) / 8.0;
            pre_ms = ((pre_ms / step).round() * step).min(PRE_MAX_MS - 1.0);
        }
        let pre_n = (pre_ms * 0.001 * sr) as usize;
        let sc = self.size_scale();
        let g_diff = 0.75 * (p[DIFF].clamp(0.0, 100.0) / 100.0);
        let mod_d = p[MOD].clamp(0.0, 100.0) / 100.0 * 0.0012 * sr; // up to ~1.2 ms of travel
        let dlfo = 2.0 * PI * p[SPEED].clamp(0.01, 10.0) / sr;
        let (dry, erl, wet) = (p[DRY] / 100.0, p[ER] / 100.0, p[WET] / 100.0);
        let sep = p[SEP].clamp(0.0, 100.0) / 100.0;
        let lcut_on = p[LCUT] > 20.5;
        let pre_cap = self.pre[0].len();
        let er_cap = self.er.len();
        let er_span = ER_MAX_MS * sc * 0.001 * sr;
        let norm = (1.0 / FDN as f32).sqrt();
        for i in 0..l.len() {
            let (a, b) = (l[i], r[i]);
            let x = if side { (a - b) * 0.5 } else { (a + b) * 0.5 };
            // pre-delay
            let w = self.pre_pos;
            self.pre[0][w] = x;
            let mut v = self.pre[0][(w + pre_cap - pre_n.min(pre_cap - 1)) % pre_cap];
            self.pre_pos = (w + 1) % pre_cap;
            // input cuts
            v = self.hcut[0].run(v);
            if lcut_on {
                v -= self.lcut[0].run(v);
            }
            // early reflections
            self.er[self.er_pos] = v;
            let (mut el, mut erv) = (0.0f32, 0.0f32);
            for &(t, gl, gr) in &ER_TAPS {
                let d = (t * er_span) as usize;
                let s = self.er[(self.er_pos + er_cap - d.min(er_cap - 1)) % er_cap];
                el += s * gl;
                erv += s * gr;
            }
            self.er_pos = (self.er_pos + 1) % er_cap;
            el *= 0.35;
            erv *= 0.35;
            // diffusion
            let mut dsig = v;
            for ap in self.diff.iter_mut() {
                dsig = ap.run(dsig, g_diff);
            }
            // FDN: read, filter (two-band decay + damping), Hadamard mix, write
            self.lfo += dlfo;
            if self.lfo > 2.0 * PI {
                self.lfo -= 2.0 * PI;
            }
            let mut y = [0.0f32; FDN];
            for k in 0..FDN {
                let m = match k {
                    1 => self.lfo.sin(),
                    3 => (self.lfo + 1.7).sin(),
                    5 => (self.lfo + 3.1).sin(),
                    6 => (self.lfo + 4.4).sin(),
                    _ => 0.0,
                };
                let s = Self::read_frac(&self.lines[k], self.line_pos[k], self.line_len[k] + m * mod_d + mod_d + 2.0);
                let lo = self.lo_x[k].run(s);
                let hi = s - lo;
                y[k] = self.damp[k].run(lo * self.g_lo[k] + hi * self.g_hi[k]);
            }
            // fast Hadamard (8)
            let mut h = y;
            let mut len = 1;
            while len < FDN {
                let mut j = 0;
                while j < FDN {
                    for q in j..j + len {
                        let (u, t) = (h[q], h[q + len]);
                        h[q] = u + t;
                        h[q + len] = u - t;
                    }
                    j += len * 2;
                }
                len *= 2;
            }
            for k in 0..FDN {
                let inj = if k % 2 == 0 { dsig } else { -dsig };
                let val = h[k] * norm + inj * 0.35;
                let pos = self.line_pos[k];
                self.lines[k][pos] = if val.abs() < 1e-25 { 0.0 } else { val };
                self.line_pos[k] = (pos + 1) % self.lines[k].len();
            }
            let tl = (y[0] - y[2] + y[4] - y[6]) * 0.5;
            let tr = (y[1] - y[3] + y[5] - y[7]) * 0.5;
            // separation: width of the wet sound
            let (m, s) = ((tl + tr) * 0.5, (tl - tr) * 0.5 * sep);
            let (wl, wr) = (m + s, m - s);
            let (eml, ems) = ((el + erv) * 0.5, (el - erv) * 0.5 * sep);
            let (el, erv) = (eml + ems, eml - ems);
            let ol = wl * wet + el * erl;
            let or = wr * wet + erv * erl;
            if self.tap_n < self.out_tap.len() {
                self.out_tap[self.tap_n] = (ol + or) * 0.5;
                self.tap_n += 1;
            }
            l[i] = a * dry + ol;
            r[i] = b * dry + or;
        }
        self.tap_n = 0;
    }
    fn reset(&mut self) {
        for b in self.pre.iter_mut().chain(std::iter::once(&mut self.er)) {
            b.iter_mut().for_each(|x| *x = 0.0);
        }
        for ap in self.diff.iter_mut() {
            ap.buf.iter_mut().for_each(|x| *x = 0.0);
        }
        for k in 0..FDN {
            self.lines[k].iter_mut().for_each(|x| *x = 0.0);
            self.lo_x[k].z = 0.0;
            self.damp[k].z = 0.0;
        }
        for c in 0..2 {
            self.hcut[c].z = 0.0;
            self.lcut[c].z = 0.0;
        }
    }
    fn tail_samples(&self) -> Option<usize> {
        let dec = self.p[rev_idx::DEC].clamp(0.1, 20.0) * self.p[rev_idx::BASS].clamp(0.1, 4.0).max(1.0);
        Some(((dec * 2.4 + PRE_MAX_MS * 0.001 + 0.2) * self.sr) as usize)
    }
}

// ===================================================================== Infinite Maximizer

pub mod max_idx {
    pub const AMOUNT: usize = 0;
    pub const MODE: usize = 1;
    pub const MATCH: usize = 2;
}

/// One band's setting in a mode.
#[derive(Clone, Copy)]
struct BandSet {
    thr: f32,
    ratio: f32,
    att: f32,
    rel: f32,
    sat: f32,
    gain: f32,
    width: f32,
}
#[derive(Clone, Copy)]
struct ModeSet {
    split: bool,
    drive: f32,
    bands: [BandSet; 3],
    ceil: f32,
}
const fn bs(thr: f32, ratio: f32, att: f32, rel: f32, sat: f32, gain: f32, width: f32) -> BandSet {
    BandSet { thr, ratio, att, rel, sat, gain, width }
}
/// A: tight mono lows, lifted mids + highs. B: saturation and width, light compression.
/// C: all three bands compressed, forward mids, louder. D: one compressor into the limiter.
const MODES: [ModeSet; 4] = [
    ModeSet {
        split: true,
        drive: 6.0,
        ceil: -0.3,
        bands: [
            bs(-18.0, 3.0, 12.0, 160.0, 0.10, -1.0, 0.0),
            bs(-20.0, 3.0, 6.0, 110.0, 0.20, 2.0, 1.0),
            bs(-22.0, 3.0, 3.0, 80.0, 0.15, 2.5, 1.2),
        ],
    },
    ModeSet {
        split: true,
        drive: 4.0,
        ceil: -0.3,
        bands: [
            bs(-14.0, 1.6, 15.0, 180.0, 0.45, 0.0, 0.6),
            bs(-16.0, 1.6, 8.0, 120.0, 0.60, 1.0, 1.4),
            bs(-18.0, 1.6, 4.0, 90.0, 0.55, 1.5, 1.5),
        ],
    },
    ModeSet {
        split: true,
        drive: 8.0,
        ceil: -0.3,
        bands: [
            bs(-24.0, 4.0, 10.0, 140.0, 0.10, 0.0, 0.9),
            bs(-24.0, 4.0, 5.0, 100.0, 0.15, 3.0, 1.0),
            bs(-24.0, 4.0, 3.0, 80.0, 0.10, 1.5, 1.1),
        ],
    },
    ModeSet { split: false, drive: 6.0, ceil: -0.3, bands: [bs(-18.0, 4.0, 5.0, 120.0, 0.0, 0.0, 1.0); 3] },
];
const X_LO: f64 = 120.0;
const X_HI: f64 = 2500.0;

pub struct InfMaximizer {
    sr: f32,
    p: [f32; 3],
    lo: [Lr4; 2],
    hi: [Lr4; 2],
    ap_lo_hi: [Ap2; 2],
    env: [f32; 3],
    lim: f32,
    lvl_in: f32,
    lvl_out: f32,
    match_g: f32,
    gr: [f32; 4],
    /// The block's input and output peaks (dBFS), for the window's IN / OUT / LOUDER readouts.
    pk_io: [f32; 2],
}

impl Default for InfMaximizer {
    fn default() -> Self {
        Self {
            sr: 0.0,
            p: [50.0, 0.0, 0.0],
            lo: [Lr4::default(); 2],
            hi: [Lr4::default(); 2],
            ap_lo_hi: [Ap2::default(); 2],
            env: [0.0; 3],
            lim: 1.0,
            lvl_in: 0.0,
            lvl_out: 0.0,
            match_g: 1.0,
            gr: [0.0; 4],
            pk_io: [-90.0; 2],
        }
    }
}

fn peak_db(l: &[f32], r: &[f32]) -> f32 {
    let p = l.iter().chain(r.iter()).fold(0f32, |m, x| m.max(x.abs()));
    gain_to_db(p.max(1e-6))
}

impl Processor for InfMaximizer {
    fn prepare(&mut self, sr: f32, _max: usize) {
        self.sr = sr;
        for c in 0..2 {
            self.lo[c].set(X_LO, sr as f64);
            self.hi[c].set(X_HI, sr as f64);
            self.ap_lo_hi[c].set(X_HI, sr as f64);
        }
        self.reset();
    }
    fn set_params(&mut self, p: &ParamBlock) {
        self.p.copy_from_slice(&p.values[..3]);
    }
    fn process(&mut self, l: &mut [f32], r: &mut [f32], c: &ProcessCtx) {
        let pin = peak_db(l, r);
        self.run(l, r, c);
        self.pk_io = [pin, peak_db(l, r)];
    }
    fn reset(&mut self) {
        self.reset_state();
    }
    fn tail_samples(&self) -> Option<usize> {
        Some((0.5 * self.sr) as usize)
    }
    fn gain_reduction_db(&self) -> f32 {
        self.gr[0].min(self.gr[1]).min(self.gr[2]) + self.gr[3]
    }
    fn meters(&self, out: &mut [f32; crate::processor::METERS]) {
        out[..4].copy_from_slice(&self.gr);
        out[4] = self.pk_io[0];
        out[5] = self.pk_io[1];
    }
}

impl InfMaximizer {
    fn run(&mut self, l: &mut [f32], r: &mut [f32], _c: &ProcessCtx) {
        use max_idx::*;
        let sr = self.sr;
        if sr <= 0.0 {
            return;
        }
        let amt = (self.p[AMOUNT] / 100.0).clamp(0.0, 1.0);
        let m = MODES[(self.p[MODE].round() as usize).min(3)];
        let drive = db_to_gain(m.drive);
        let ceil = db_to_gain(m.ceil);
        let lim_rel = coef(60.0, sr);
        let lvl_k = coef(400.0, sr);
        let match_on = self.p[MATCH] >= 0.5;
        let mut gr = [0.0f32; 4];
        for i in 0..l.len() {
            let (a, b) = (l[i] as f64, r[i] as f64);
            // split each channel: low / mid / high, the low band through the upper all-pass
            let mut band = [[0.0f32; 2]; 3];
            let mut dry = [0.0f32; 2];
            for (c, x) in [a, b].into_iter().enumerate() {
                if m.split {
                    let (lo, rest) = self.lo[c].split(x);
                    let (mid, hi) = self.hi[c].split(rest);
                    let lo = self.ap_lo_hi[c].run(lo);
                    band[0][c] = lo as f32;
                    band[1][c] = mid as f32;
                    band[2][c] = hi as f32;
                    dry[c] = (lo + mid + hi) as f32;
                } else {
                    band[0][c] = x as f32;
                    dry[c] = x as f32;
                }
            }
            let nb = if m.split { 3 } else { 1 };
            let mut out = [0.0f32; 2];
            for k in 0..nb {
                let s = m.bands[k];
                let (mut bl, mut br) = (band[k][0] * drive, band[k][1] * drive);
                // compressor (peak detector, dB domain)
                let lvl = gain_to_db(bl.abs().max(br.abs()).max(1e-6));
                let over = lvl - s.thr;
                let target = if over > 0.0 { over * (1.0 / s.ratio - 1.0) } else { 0.0 };
                let kk = if target < self.env[k] { coef(s.att, sr) } else { coef(s.rel, sr) };
                self.env[k] = target + (self.env[k] - target) * kk;
                gr[k] = gr[k].min(self.env[k]);
                let g = db_to_gain(self.env[k] + s.gain);
                bl *= g;
                br *= g;
                // saturation (gentle, level-kept)
                if s.sat > 0.0 {
                    let d = 1.0 + s.sat * 3.0;
                    bl = (bl * d).tanh() / d.tanh().max(1e-3) * (1.0 - s.sat * 0.3) + bl * s.sat * 0.3;
                    br = (br * d).tanh() / d.tanh().max(1e-3) * (1.0 - s.sat * 0.3) + br * s.sat * 0.3;
                }
                // stereo width (0 = mono)
                let (mm, ss) = ((bl + br) * 0.5, (bl - br) * 0.5 * s.width);
                out[0] += mm + ss;
                out[1] += mm - ss;
            }
            // limiter (no look-ahead: no latency, so the mix with the dry sound stays in phase)
            let pk = out[0].abs().max(out[1].abs());
            let need = if pk > ceil { ceil / pk } else { 1.0 };
            self.lim = if need < self.lim { need } else { need + (self.lim - need) * lim_rel };
            gr[3] = gr[3].min(gain_to_db(self.lim.max(1e-6)));
            let wl = soft_sat(out[0] * self.lim, ceil);
            let wr = soft_sat(out[1] * self.lim, ceil);
            let mut ol = dry[0] + (wl - dry[0]) * amt;
            let mut or = dry[1] + (wr - dry[1]) * amt;
            if match_on {
                let ei = (a * a + b * b) as f32 * 0.5;
                let eo = (ol * ol + or * or) * 0.5;
                self.lvl_in = ei + (self.lvl_in - ei) * lvl_k;
                self.lvl_out = eo + (self.lvl_out - eo) * lvl_k;
                let want = if self.lvl_out > 1e-9 { (self.lvl_in / self.lvl_out).sqrt().clamp(0.25, 2.0) } else { 1.0 };
                self.match_g = want + (self.match_g - want) * lvl_k;
                ol *= self.match_g;
                or *= self.match_g;
            }
            l[i] = ol;
            r[i] = or;
        }
        self.gr = gr;
    }
    fn reset_state(&mut self) {
        for c in 0..2 {
            self.lo[c].clear();
            self.hi[c].clear();
            self.ap_lo_hi[c].clear();
        }
        self.env = [0.0; 3];
        self.lim = 1.0;
        self.lvl_in = 0.0;
        self.lvl_out = 0.0;
        self.match_g = 1.0;
        self.pk_io = [-90.0; 2];
    }
}

// ===================================================================== Infinite Soft Clipper

pub mod clip_idx {
    pub const THRES: usize = 0;
    pub const POST: usize = 1;
    pub const HARD: usize = 2;
}

/// Fruity Soft Clipper: straight below THRES, a soft knee bending toward 0 dB above it, then POST.
pub struct InfClipper {
    p: [f32; 3],
    pk: [f32; 2],
    /// The block's input peak (the window's live dot on the curve).
    pk_in: f32,
}

impl Default for InfClipper {
    fn default() -> Self {
        Self { p: [-6.0, 0.0, 0.0], pk: [0.0; 2], pk_in: 0.0 }
    }
}

/// The clipper's transfer curve (also drawn by the UI).
#[inline]
pub fn clip_curve(x: f32, thr_db: f32, hard: bool) -> f32 {
    let t = db_to_gain(thr_db.min(0.0));
    if hard {
        return x.clamp(-t, t);
    }
    soft_sat(x, t)
}

impl Processor for InfClipper {
    fn prepare(&mut self, _sr: f32, _max: usize) {}
    fn set_params(&mut self, p: &ParamBlock) {
        self.p.copy_from_slice(&p.values[..3]);
    }
    fn process(&mut self, l: &mut [f32], r: &mut [f32], _c: &ProcessCtx) {
        use clip_idx::*;
        let post = db_to_gain(self.p[POST]);
        let hard = self.p[HARD] >= 0.5;
        let thr = self.p[THRES];
        let (mut pl, mut pr, mut pi) = (0.0f32, 0.0f32, 0.0f32);
        for i in 0..l.len() {
            pi = pi.max(l[i].abs()).max(r[i].abs());
            let a = clip_curve(l[i], thr, hard) * post;
            let b = clip_curve(r[i], thr, hard) * post;
            pl = pl.max(a.abs());
            pr = pr.max(b.abs());
            l[i] = a;
            r[i] = b;
        }
        self.pk = [pl, pr];
        self.pk_in = pi;
    }
    fn tail_samples(&self) -> Option<usize> {
        Some(0)
    }
    fn meters(&self, out: &mut [f32; crate::processor::METERS]) {
        out[0] = gain_to_db(self.pk[0].max(1e-6));
        out[1] = gain_to_db(self.pk[1].max(1e-6));
        out[2] = gain_to_db(self.pk_in.max(1e-6));
    }
}

// ===================================================================== Infinite Flangus

pub mod flang_idx {
    pub const ORD: usize = 0;
    pub const DEPTH: usize = 1;
    pub const SPD: usize = 2;
    pub const DEL: usize = 3;
    pub const SPRD: usize = 4;
    pub const CROSS: usize = 5;
    pub const DRY: usize = 6;
    pub const WET: usize = 7;
}

const FL_VOICES: usize = 16;
/// Longest delay a voice reaches, ms (DEL + spread + depth).
const FL_MAX_MS: f32 = 80.0;

/// Fruity Flangus: ORD stacked flangers (delayed copies whose delay is swept by a sine); SPRD
/// spreads their delay, speed and depth around DEL / SPD / DEPTH; CROSS mixes the sides into
/// each other (negative = inverted); DRY and WET -100..100 (negative = inverted).
pub struct InfFlangus {
    sr: f32,
    p: [f32; 8],
    buf: [Vec<f32>; 2],
    pos: usize,
    phase: [[f32; 2]; FL_VOICES],
}

impl Default for InfFlangus {
    fn default() -> Self {
        let mut phase = [[0.0; 2]; FL_VOICES];
        for (k, ph) in phase.iter_mut().enumerate() {
            let a = k as f32 * 0.618_034 % 1.0;
            *ph = [a * 2.0 * PI, (a + 0.25) % 1.0 * 2.0 * PI];
        }
        Self { sr: 0.0, p: [4.0, 40.0, 0.5, 5.0, 60.0, 0.0, 70.0, 70.0], buf: [Vec::new(), Vec::new()], pos: 0, phase }
    }
}

impl Processor for InfFlangus {
    fn prepare(&mut self, sr: f32, _max: usize) {
        self.sr = sr;
        let n = (FL_MAX_MS * 0.001 * sr) as usize + 8;
        self.buf = [vec![0.0; n], vec![0.0; n]];
        self.pos = 0;
    }
    fn set_params(&mut self, p: &ParamBlock) {
        self.p.copy_from_slice(&p.values[..8]);
    }
    fn process(&mut self, l: &mut [f32], r: &mut [f32], _c: &ProcessCtx) {
        use flang_idx::*;
        let sr = self.sr;
        if sr <= 0.0 || self.buf[0].is_empty() {
            return;
        }
        let p = self.p;
        let n = (p[ORD].round() as usize).clamp(1, FL_VOICES);
        let spr = (p[SPRD] / 100.0).clamp(0.0, 1.0);
        let base = p[DEL].clamp(0.1, 40.0) * 0.001 * sr;
        let depth = (p[DEPTH] / 100.0).clamp(0.0, 1.0) * 0.004 * sr; // up to ±4 ms of sweep
        let rate = p[SPD].clamp(0.01, 20.0);
        let cross = (p[CROSS] / 100.0).clamp(-1.0, 1.0);
        let (dry, wet) = (p[DRY] / 100.0, p[WET] / 100.0);
        let norm = 1.0 / (n as f32).sqrt();
        let cap = self.buf[0].len();
        let maxd = cap as f32 - 3.0;
        // per voice: delay, depth and speed spread evenly around the centre values
        let mut vd = [0.0f32; FL_VOICES];
        let mut vdep = [0.0f32; FL_VOICES];
        let mut vinc = [0.0f32; FL_VOICES];
        for k in 0..n {
            let u = if n > 1 { k as f32 / (n - 1) as f32 * 2.0 - 1.0 } else { 0.0 };
            vd[k] = base * (1.0 + spr * u * 0.8);
            vdep[k] = depth * (1.0 - spr * u * 0.3);
            vinc[k] = 2.0 * PI * rate * (1.0 + spr * u * 0.5) / sr;
        }
        for i in 0..l.len() {
            let x = [l[i], r[i]];
            let w = self.pos;
            self.buf[0][w] = x[0];
            self.buf[1][w] = x[1];
            let mut out = [0.0f32; 2];
            for k in 0..n {
                for c in 0..2 {
                    let ph = &mut self.phase[k][c];
                    *ph += vinc[k];
                    if *ph > 2.0 * PI {
                        *ph -= 2.0 * PI;
                    }
                    let d = (vd[k] + vdep[k] * (1.0 + ph.sin()) * 0.5).clamp(1.0, maxd);
                    let di = d.floor();
                    let fr = d - di;
                    let a = self.buf[c][(w + cap - di as usize) % cap];
                    let b = self.buf[c][(w + cap - di as usize - 1) % cap];
                    out[c] += a + (b - a) * fr;
                }
            }
            self.pos = (w + 1) % cap;
            let (wl, wr) = (out[0] * norm, out[1] * norm);
            let (wl, wr) = (wl + cross * wr, wr + cross * wl);
            l[i] = x[0] * dry + wl * wet;
            r[i] = x[1] * dry + wr * wet;
        }
    }
    fn reset(&mut self) {
        for b in &mut self.buf {
            b.iter_mut().for_each(|x| *x = 0.0);
        }
    }
    fn tail_samples(&self) -> Option<usize> {
        Some((FL_MAX_MS * 0.001 * self.sr) as usize + 8)
    }
}

// ===================================================================== Infinite Multiband

pub mod mb_idx {
    pub const GAIN: usize = 0;
    pub const LIMIT: usize = 1;
    pub const XLH: usize = 2;
    pub const XML: usize = 3;
    pub const XMH: usize = 4;
    pub const XHL: usize = 5;
    /// First of a band's seven: state (Active / Muted / Bypass), threshold, ratio, knee, attack, release, gain.
    pub const BAND: usize = 6;
    pub const PER_BAND: usize = 7;
}
pub const MB_PARAMS: usize = mb_idx::BAND + 3 * mb_idx::PER_BAND;

/// Fruity Multiband Compressor: input gain, a three-way split by four cutoffs (24 dB/oct; when a
/// band's edges meet they cross flat), per band a compressor (threshold, ratio 1:1 … ∞, knee soft
/// … hard, attack, release, make-up) that can be Active, Muted or Bypassed, and an output limiter
/// that keeps the sum at 0 dB.
pub struct InfMultiband {
    sr: f32,
    p: [f32; MB_PARAMS],
    lo: [Lr4; 2],
    mid_hp: [Lr4; 2],
    mid_lp: [Lr4; 2],
    hi: [Lr4; 2],
    lo_ap: [Ap2; 2],
    env: [f32; 3],
    lim: f32,
    gr: [f32; 4],
    pk_in: f32,
    pk_out: f32,
    designed: [f32; 4],
}

impl Default for InfMultiband {
    fn default() -> Self {
        let mut p = [0.0; MB_PARAMS];
        p[mb_idx::LIMIT] = 1.0;
        p[mb_idx::XLH] = 200.0;
        p[mb_idx::XML] = 200.0;
        p[mb_idx::XMH] = 3000.0;
        p[mb_idx::XHL] = 3000.0;
        for k in 0..3 {
            let b = mb_idx::BAND + k * mb_idx::PER_BAND;
            p[b + 2] = 2.0;
            p[b + 3] = 50.0;
            p[b + 4] = 10.0;
            p[b + 5] = 100.0;
        }
        Self {
            sr: 0.0,
            p,
            lo: [Lr4::default(); 2],
            mid_hp: [Lr4::default(); 2],
            mid_lp: [Lr4::default(); 2],
            hi: [Lr4::default(); 2],
            lo_ap: [Ap2::default(); 2],
            env: [0.0; 3],
            lim: 1.0,
            gr: [0.0; 4],
            pk_in: 0.0,
            pk_out: 0.0,
            designed: [0.0; 4],
        }
    }
}

impl InfMultiband {
    fn design(&mut self) {
        use mb_idx::*;
        let sr = self.sr as f64;
        if sr <= 0.0 {
            return;
        }
        let f = [self.p[XLH], self.p[XML], self.p[XMH], self.p[XHL]].map(|v| v.clamp(20.0, 20_000.0));
        if f == self.designed {
            return;
        }
        self.designed = f;
        for c in 0..2 {
            self.lo[c].set(f[0] as f64, sr);
            self.mid_hp[c].set(f[1] as f64, sr);
            self.mid_lp[c].set(f[2] as f64, sr);
            self.hi[c].set(f[3] as f64, sr);
            self.lo_ap[c].set(f[2] as f64, sr);
        }
    }
    fn curve(&self, k: usize, lvl: f32) -> f32 {
        let b = mb_idx::BAND + k * mb_idx::PER_BAND;
        let (thr, ratio, knee) = (self.p[b + 1], self.p[b + 2].max(1.0), self.p[b + 3].clamp(0.0, 100.0));
        if ratio <= 1.0001 {
            return 0.0;
        }
        let slope = if ratio >= 99.0 { -1.0 } else { 1.0 / ratio - 1.0 };
        let w = (1.0 - knee / 100.0) * 24.0;
        let over = lvl - thr;
        if w > 0.01 && over.abs() <= w * 0.5 {
            slope * (over + w * 0.5).powi(2) / (2.0 * w)
        } else if over > 0.0 {
            slope * over
        } else {
            0.0
        }
    }
}

impl Processor for InfMultiband {
    fn prepare(&mut self, sr: f32, _max: usize) {
        self.sr = sr;
        self.designed = [0.0; 4];
        self.design();
        self.reset();
    }
    fn set_params(&mut self, p: &ParamBlock) {
        self.p.copy_from_slice(&p.values[..MB_PARAMS]);
        self.design();
    }
    fn process(&mut self, l: &mut [f32], r: &mut [f32], _c: &ProcessCtx) {
        use mb_idx::*;
        let sr = self.sr;
        if sr <= 0.0 {
            return;
        }
        let ing = db_to_gain(self.p[GAIN]);
        let limit = self.p[LIMIT] >= 0.5;
        let mut st = [0usize; 3];
        let mut att = [0.0f32; 3];
        let mut rel = [0.0f32; 3];
        let mut mk = [0.0f32; 3];
        for k in 0..3 {
            let b = BAND + k * PER_BAND;
            st[k] = (self.p[b].round() as usize).min(2);
            att[k] = coef(self.p[b + 4].clamp(0.1, 100.0), sr);
            rel[k] = coef(self.p[b + 5].clamp(10.0, 1000.0), sr);
            mk[k] = self.p[b + 6].clamp(-60.0, 17.0);
        }
        let lim_rel = coef(50.0, sr);
        let (mut gr, mut pin, mut pout) = ([0.0f32; 4], 0.0f32, 0.0f32);
        for i in 0..l.len() {
            let x = [l[i] * ing, r[i] * ing];
            pin = pin.max(x[0].abs()).max(x[1].abs());
            let mut band = [[0.0f32; 2]; 3];
            for c in 0..2 {
                let v = x[c] as f64;
                let lo = self.lo_ap[c].run(self.lo[c].split(v).0);
                let hp = self.mid_hp[c].split(v).1;
                let mid = self.mid_lp[c].split(hp).0;
                let hi = self.hi[c].split(hp).1;
                band[0][c] = lo as f32;
                band[1][c] = mid as f32;
                band[2][c] = hi as f32;
            }
            let mut out = [0.0f32; 2];
            for k in 0..3 {
                let (bl, br) = (band[k][0], band[k][1]);
                let g = match st[k] {
                    1 => 0.0,               // muted
                    2 => db_to_gain(mk[k]), // bypass: gain still applies (FL)
                    _ => {
                        let lvl = gain_to_db(bl.abs().max(br.abs()).max(1e-6));
                        let target = self.curve(k, lvl);
                        let kk = if target < self.env[k] { att[k] } else { rel[k] };
                        self.env[k] = target + (self.env[k] - target) * kk;
                        gr[k] = gr[k].min(self.env[k]);
                        db_to_gain(self.env[k] + mk[k])
                    }
                };
                out[0] += bl * g;
                out[1] += br * g;
            }
            if limit {
                let pk = out[0].abs().max(out[1].abs());
                let need = if pk > 1.0 { 1.0 / pk } else { 1.0 };
                self.lim = if need < self.lim { need } else { need + (self.lim - need) * lim_rel };
                gr[3] = gr[3].min(gain_to_db(self.lim.max(1e-6)));
                out[0] = (out[0] * self.lim).clamp(-1.0, 1.0);
                out[1] = (out[1] * self.lim).clamp(-1.0, 1.0);
            }
            pout = pout.max(out[0].abs()).max(out[1].abs());
            l[i] = out[0];
            r[i] = out[1];
        }
        self.gr = gr;
        self.pk_in = pin;
        self.pk_out = pout;
    }
    fn reset(&mut self) {
        for c in 0..2 {
            self.lo[c].clear();
            self.mid_hp[c].clear();
            self.mid_lp[c].clear();
            self.hi[c].clear();
            self.lo_ap[c].clear();
        }
        self.env = [0.0; 3];
        self.lim = 1.0;
    }
    fn tail_samples(&self) -> Option<usize> {
        Some(self.sr as usize)
    }
    fn gain_reduction_db(&self) -> f32 {
        self.gr.iter().copied().fold(0.0, f32::min)
    }
    fn meters(&self, out: &mut [f32; crate::processor::METERS]) {
        out[..4].copy_from_slice(&self.gr);
        out[4] = gain_to_db(self.pk_in.max(1e-6));
        out[5] = gain_to_db(self.pk_out.max(1e-6));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn block(vals: &[f32]) -> ParamBlock {
        let mut p = ParamBlock::default();
        p.values[..vals.len()].copy_from_slice(vals);
        p
    }
    fn sine(n: usize, hz: f32, amp: f32, sr: f32) -> Vec<f32> {
        (0..n).map(|i| amp * (2.0 * PI * hz * i as f32 / sr).sin()).collect()
    }
    fn peak(x: &[f32]) -> f32 {
        x.iter().fold(0.0f32, |m, v| m.max(v.abs()))
    }
    const SR: f32 = 48_000.0;
    fn ctx() -> ProcessCtx {
        ProcessCtx { sample_rate: SR, bpm: 120.0, beat: 0.0, playing: true }
    }

    #[test]
    fn limiter_holds_the_ceiling_and_passes_quiet_audio() {
        let mut lim = InfLimiter::default();
        lim.prepare(SR, 512);
        // gain +12, ceil -1, att 2 ms, rel 80, sus 0, curves 3, comp off, gate off
        lim.set_params(&block(&[12.0, 0.0, -1.0, 2.0, 80.0, 0.0, 3.0, 3.0, 0.0, 0.0, 1.0, 10.0, 100.0, 0.0, 3.0, 100.0, -80.0, 50.0]));
        let mut l = sine(48_000, 220.0, 0.8, SR);
        let mut r = l.clone();
        for (a, b) in l.chunks_mut(512).zip(r.chunks_mut(512)) {
            lim.process(a, b, &ctx());
        }
        let pk = peak(&l[4800..]);
        assert!(pk <= db_to_gain(-1.0) * 1.01, "peak {pk}");
        assert!(pk >= db_to_gain(-1.0) * 0.9, "too quiet {pk}");
        // quiet audio passes untouched (after the look-ahead delay)
        let mut q = InfLimiter::default();
        q.prepare(SR, 512);
        q.set_params(&block(&[0.0, 0.0, 0.0, 2.0, 80.0, 0.0, 3.0, 3.0, 0.0, 0.0, 1.0, 10.0, 100.0, 0.0, 3.0, 100.0, -80.0, 50.0]));
        let src = sine(4800, 440.0, 0.25, SR);
        let (mut a, mut b) = (src.clone(), src.clone());
        q.process(&mut a, &mut b, &ctx());
        let d = q.latency_samples();
        for i in 1000..4000 {
            assert!((a[i] - src[i - d]).abs() < 1e-5);
        }
    }

    #[test]
    fn limiter_gate_follows_the_level_without_clicks() {
        // gate at -40 dB, cutting to 0 below it: a steady -20 dB sine must pass whole (each zero
        // crossing used to shut it), and opening must ramp, not jump
        let mut lim = InfLimiter::default();
        lim.prepare(SR, 512);
        lim.set_params(&block(&[0.0, 0.0, 0.0, 1.0, 80.0, 0.0, 3.0, 3.0, 0.0, 0.0, 1.0, 10.0, 100.0, 0.0, 3.0, 0.0, -40.0, 50.0]));
        let src = sine(24_000, 110.0, 0.1, SR);
        let (mut a, mut b) = (src.clone(), src.clone());
        for (x, y) in a.chunks_mut(512).zip(b.chunks_mut(512)) {
            lim.process(x, y, &ctx());
        }
        let d = lim.latency_samples();
        let worst = (4800..24_000).map(|i| (a[i] - src[i - d]).abs()).fold(0.0f32, f32::max);
        assert!(worst < 1e-3, "the gate chattered: {worst}");
        // silence then a loud note: the first samples come in gradually
        let mut lim = InfLimiter::default();
        lim.prepare(SR, 512);
        lim.set_params(&block(&[0.0, 0.0, 0.0, 0.0, 80.0, 0.0, 3.0, 3.0, 0.0, 0.0, 1.0, 10.0, 100.0, 0.0, 3.0, 0.0, -40.0, 50.0]));
        let mut x = vec![0.0f32; 4800];
        x.extend(std::iter::repeat_n(0.5f32, 480));
        let mut y = x.clone();
        lim.process(&mut x, &mut y, &ctx());
        assert!(x[4800] < 0.2, "the gate jumped open: {}", x[4800]);
        assert!(x[5279] > 0.45, "and it does open: {}", x[5279]);
    }

    #[test]
    fn limiter_compressor_reduces_loud_signal() {
        let mut lim = InfLimiter::default();
        lim.prepare(SR, 512);
        lim.set_params(&block(&[0.0, 0.0, 12.0, 0.0, 80.0, 0.0, 3.0, 3.0, -20.0, 0.0, 4.0, 1.0, 100.0, 0.0, 1.0, 100.0, -80.0, 50.0]));
        let mut l = sine(48_000, 220.0, 1.0, SR);
        let mut r = l.clone();
        for (a, b) in l.chunks_mut(512).zip(r.chunks_mut(512)) {
            lim.process(a, b, &ctx());
        }
        // 0 dB peak into -20 dB 4:1 → about -15 dB
        let pk = gain_to_db(peak(&l[24_000..]));
        assert!(pk < -13.0 && pk > -17.0, "{pk}");
    }

    #[test]
    fn limiter_ratio_below_one_expands() {
        // a −10 dB tone over a −20 dB threshold: 0.5:1 makes it 10 dB louder, 1:1 leaves it alone
        for (ratio, want) in [(0.5, 0.0), (1.0, -10.0)] {
            let mut lim = InfLimiter::default();
            lim.prepare(SR, 512);
            lim.set_params(&block(&[
                0.0, 0.0, 12.0, 0.0, 80.0, 0.0, 3.0, 3.0, -20.0, 0.0, ratio, 1.0, 100.0, 0.0, 1.0, 100.0, -80.0, 50.0,
            ]));
            let mut l = sine(48_000, 220.0, 0.316, SR);
            let mut r = l.clone();
            for (a, b) in l.chunks_mut(512).zip(r.chunks_mut(512)) {
                lim.process(a, b, &ctx());
            }
            let pk = gain_to_db(peak(&l[24_000..]));
            assert!((pk - want).abs() < 2.0, "{ratio}: {pk}");
        }
    }

    #[test]
    fn reverb_rings_and_decays() {
        let mut rv = InfReverb::default();
        rv.prepare(SR, 512);
        rv.set_params(&block(&[0.0, 20000.0, 20.0, 0.0, 0.0, 50.0, 100.0, 20.0, 0.6, 1.0, 200.0, 1.0, 20000.0, 0.0, 0.0, 100.0, 100.0]));
        let n = 48_000 * 3;
        let mut l = vec![0.0f32; n];
        l[0] = 1.0;
        let mut r = l.clone();
        for (a, b) in l.chunks_mut(512).zip(r.chunks_mut(512)) {
            rv.process(a, b, &ctx());
        }
        let e = |a: usize, b: usize| l[a..b].iter().map(|x| x * x).sum::<f32>() / (b - a) as f32;
        let early = e(2400, 12_000);
        let late = e(48_000 + 24_000, 48_000 * 2);
        assert!(early > 1e-7, "no reverb {early}");
        // 1 s decay: a second later the energy is ~60 dB down
        assert!(late < early * 1e-4, "early {early} late {late}");
        assert!(l.iter().all(|x| x.is_finite()));
    }

    #[test]
    fn maximizer_dry_at_zero_and_bounded() {
        for mode in 0..4 {
            let mut mx = InfMaximizer::default();
            mx.prepare(SR, 512);
            mx.set_params(&block(&[100.0, mode as f32, 0.0]));
            let mut l = sine(24_000, 100.0, 0.9, SR);
            let mut r = sine(24_000, 3000.0, 0.9, SR);
            for (a, b) in l.chunks_mut(512).zip(r.chunks_mut(512)) {
                mx.process(a, b, &ctx());
            }
            assert!(peak(&l) <= 1.0 && peak(&r) <= 1.0, "mode {mode}");
            assert!(l.iter().chain(r.iter()).all(|x| x.is_finite()));
        }
        let mut mx = InfMaximizer::default();
        mx.prepare(SR, 512);
        mx.set_params(&block(&[0.0, 3.0, 0.0]));
        let src = sine(4800, 440.0, 0.5, SR);
        let (mut a, mut b) = (src.clone(), src.clone());
        mx.process(&mut a, &mut b, &ctx());
        for i in 0..4800 {
            assert!((a[i] - src[i]).abs() < 1e-5);
        }
    }

    #[test]
    fn clipper_curve() {
        assert!((clip_curve(0.1, -6.0, false) - 0.1).abs() < 1e-6);
        assert!(clip_curve(4.0, -6.0, false) < 1.0);
        assert!(clip_curve(0.9, -6.0, false) > db_to_gain(-6.0));
        assert!((clip_curve(0.9, -6.0, true) - db_to_gain(-6.0)).abs() < 1e-6);
    }

    #[test]
    fn flangus_dry_only_passes_and_wet_is_finite() {
        let mut f = InfFlangus::default();
        f.prepare(SR, 512);
        f.set_params(&block(&[4.0, 40.0, 0.5, 5.0, 60.0, 0.0, 100.0, 0.0]));
        let src = sine(4800, 440.0, 0.5, SR);
        let (mut a, mut b) = (src.clone(), src.clone());
        f.process(&mut a, &mut b, &ctx());
        assert!(a.iter().zip(&src).all(|(x, y)| (x - y).abs() < 1e-6));
        f.set_params(&block(&[8.0, 100.0, 2.0, 10.0, 100.0, -100.0, 70.0, 70.0]));
        let (mut a, mut b) = (src.clone(), src.clone());
        f.process(&mut a, &mut b, &ctx());
        assert!(a.iter().chain(b.iter()).all(|x| x.is_finite() && x.abs() < 4.0));
    }

    #[test]
    fn multiband_neutral_is_flat_and_compresses() {
        let mut m = InfMultiband::default();
        m.prepare(SR, 512);
        let mut v = [0.0f32; MB_PARAMS];
        v[..6].copy_from_slice(&[0.0, 0.0, 200.0, 200.0, 3000.0, 3000.0]);
        for k in 0..3 {
            let b = 6 + k * 7;
            v[b..b + 7].copy_from_slice(&[0.0, 0.0, 1.0, 50.0, 10.0, 100.0, 0.0]);
        }
        m.set_params(&block(&v));
        for hz in [60.0, 800.0, 8000.0] {
            m.reset();
            let mut a = sine(24_000, hz, 0.5, SR);
            let mut b = a.clone();
            m.process(&mut a, &mut b, &ctx());
            let rms = (a[12_000..].iter().map(|x| x * x).sum::<f32>() / 12_000.0).sqrt();
            assert!((gain_to_db(rms) - gain_to_db(0.5 / 2f32.sqrt())).abs() < 0.3, "{hz} {rms}");
        }
        for k in 0..3 {
            let b = 6 + k * 7;
            v[b + 1] = -24.0;
            v[b + 2] = 8.0;
        }
        m.set_params(&block(&v));
        m.reset();
        let mut a = sine(24_000, 800.0, 0.9, SR);
        let mut b = a.clone();
        m.process(&mut a, &mut b, &ctx());
        assert!(peak(&a[12_000..]) < 0.5);
    }
}
