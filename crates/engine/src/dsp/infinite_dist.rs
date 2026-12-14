//! Infinite distortions, from FL Studio's manuals: Infinite Blood Overdrive (Fruity Blood
//! Overdrive), Infinite Fast Dist (Fruity Fast Dist) and Infinite WaveShaper (Fruity WaveShaper).
//! The parameters follow the Fruity plugins' own controls (PyFLP's documented data layouts give
//! the ranges; lib/flSettings.ts converts a dropped FL preset's numbers). The DSP is our own.
//!
//! Blood Overdrive: pre band (a band-pass boost before the clipper, at the Color frequency),
//! pre amp (×1 … ×100 more with x100), an asymmetric tube-style clipper, post filter (a
//! low-pass that closes as it turns up) and post gain.
//! Fast Dist: pre (middle = 100 %), threshold (where the waveshaping starts, and how hard),
//! two curves A / B, mix and post.
//! WaveShaper: input → output through a drawn curve (the effect's map: `Fx::maps.vol[0]`,
//! x and y 0..1), unipolar (|x| shaped, sign kept) or bipolar (the whole −1..1 range), pre,
//! mix, post, oversampling 1–16× and Center (DC removal).

#![allow(clippy::needless_range_loop)]

use std::any::Any;
use std::f32::consts::PI;

use super::db_to_gain;
use crate::model::WarpMaps;
use crate::processor::{FxData, ParamBlock, ProcessCtx, Processor};

/// One-pole DC blocker.
#[derive(Clone, Copy, Default)]
struct Dc {
    x1: f32,
    y1: f32,
}
impl Dc {
    #[inline]
    fn run(&mut self, x: f32, r: f32) -> f32 {
        let y = x - self.x1 + r * self.y1;
        self.x1 = x;
        self.y1 = if y.abs() < 1e-25 { 0.0 } else { y };
        self.y1
    }
}

/// RBJ biquad, transposed direct form II.
#[derive(Clone, Copy, Default)]
struct Bq {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
    z1: f32,
    z2: f32,
}
impl Bq {
    fn lowpass(&mut self, f: f32, q: f32, sr: f32) {
        let w = 2.0 * PI * f.clamp(10.0, sr * 0.49) / sr;
        let (s, c) = w.sin_cos();
        let a = s / (2.0 * q);
        let a0 = 1.0 + a;
        self.b0 = (1.0 - c) / 2.0 / a0;
        self.b1 = (1.0 - c) / a0;
        self.b2 = self.b0;
        self.a1 = -2.0 * c / a0;
        self.a2 = (1.0 - a) / a0;
    }
    /// Constant 0 dB peak gain band-pass.
    fn bandpass(&mut self, f: f32, q: f32, sr: f32) {
        let w = 2.0 * PI * f.clamp(10.0, sr * 0.49) / sr;
        let (s, c) = w.sin_cos();
        let a = s / (2.0 * q);
        let a0 = 1.0 + a;
        self.b0 = a / a0;
        self.b1 = 0.0;
        self.b2 = -a / a0;
        self.a1 = -2.0 * c / a0;
        self.a2 = (1.0 - a) / a0;
    }
    #[inline]
    fn run(&mut self, x: f32) -> f32 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        if self.z1.abs() < 1e-25 {
            self.z1 = 0.0;
        }
        if self.z2.abs() < 1e-25 {
            self.z2 = 0.0;
        }
        y
    }
    fn clear(&mut self) {
        self.z1 = 0.0;
        self.z2 = 0.0;
    }
}

/// 2× oversampling around a nonlinearity: linear-phase-ish half-band made of two
/// cascaded low-passes at 0.45 × the base rate (enough to keep the clipper's aliasing down).
#[derive(Clone, Copy, Default)]
struct Os2 {
    up: [Bq; 2],
    down: [Bq; 2],
    last: f32,
}
impl Os2 {
    fn set(&mut self, sr: f32) {
        for b in self.up.iter_mut().chain(self.down.iter_mut()) {
            b.lowpass(sr * 0.45, 0.707, sr * 2.0);
        }
    }
    #[inline]
    fn run(&mut self, x: f32, mut f: impl FnMut(f32) -> f32) -> f32 {
        // two samples at 2×: the zero-stuffed input (×2 to keep the level), filtered
        let mut out = 0.0;
        for k in 0..2 {
            let s = if k == 0 { x * 2.0 } else { 0.0 };
            let u0 = self.up[0].run(s);
            let u = self.up[1].run(u0);
            let y = f(u);
            let d0 = self.down[0].run(y);
            let d = self.down[1].run(d0);
            if k == 1 {
                out = d;
            }
        }
        self.last = out;
        out
    }
    fn clear(&mut self) {
        for b in self.up.iter_mut().chain(self.down.iter_mut()) {
            b.clear();
        }
    }
}

// ================================================================== Infinite Blood Overdrive

/// Fruity Blood Overdrive's controls, in its data order: pre band, color, pre amp (0..100 %;
/// FL stores 0..10000), x100 (0/1), post filter, post gain (0..100 %).
pub mod blood_idx {
    pub const PREBAND: usize = 0;
    pub const COLOR: usize = 1;
    pub const PREAMP: usize = 2;
    pub const X100: usize = 3;
    pub const POSTFILTER: usize = 4;
    pub const POSTGAIN: usize = 5;
    pub const N: usize = 6;
}

/// The asymmetric tube-style clipper (positive half a little harder than the negative one).
#[inline]
fn tube(x: f32) -> f32 {
    if x >= 0.0 {
        x.tanh()
    } else {
        // softer, later knee on the negative half (even harmonics, the "tube" colour);
        // both halves have unity slope at zero, so a quiet input passes clean
        let a = -x;
        -(a / (1.0 + 0.5 * a))
    }
}

pub struct InfBlood {
    sr: f32,
    p: [f32; blood_idx::N],
    band: [Bq; 2],
    post: [Bq; 2],
    os: [Os2; 2],
    dc: [Dc; 2],
    dirty: bool,
}
impl Default for InfBlood {
    fn default() -> Self {
        Self {
            sr: 0.0,
            p: [0.0, 50.0, 0.0, 0.0, 0.0, 100.0],
            band: [Bq::default(); 2],
            post: [Bq::default(); 2],
            os: [Os2::default(); 2],
            dc: [Dc::default(); 2],
            dirty: true,
        }
    }
}
impl InfBlood {
    fn design(&mut self) {
        let sr = self.sr;
        // Color: where the pre band sits, 100 Hz … 6 kHz (log)
        let f = 100.0 * 60f32.powf(self.p[blood_idx::COLOR] / 100.0);
        // Post filter: fully left = open (20 kHz), fully right = 500 Hz
        let pf = 20_000.0 * (500.0f32 / 20_000.0).powf(self.p[blood_idx::POSTFILTER] / 100.0);
        for c in 0..2 {
            self.band[c].bandpass(f, 0.9, sr);
            self.post[c].lowpass(pf, 0.707, sr);
            self.os[c].set(sr);
        }
        self.dirty = false;
    }
}
impl Processor for InfBlood {
    fn prepare(&mut self, sr: f32, _max: usize) {
        self.sr = sr;
        self.dirty = true;
    }
    fn set_params(&mut self, p: &ParamBlock) {
        let new: [f32; blood_idx::N] = std::array::from_fn(|i| p.values[i]);
        if new[blood_idx::COLOR] != self.p[blood_idx::COLOR] || new[blood_idx::POSTFILTER] != self.p[blood_idx::POSTFILTER] {
            self.dirty = true;
        }
        self.p = new;
    }
    fn process(&mut self, l: &mut [f32], r: &mut [f32], _c: &ProcessCtx) {
        if self.sr <= 0.0 {
            return;
        }
        if self.dirty {
            self.design();
        }
        let p = self.p;
        // pre band: up to +18 dB of the band added before the clipper
        let band = db_to_gain(18.0 * p[blood_idx::PREBAND] / 100.0) - 1.0;
        // pre amp: 0 dB … +36 dB, ×100 (+40 dB) more with x100
        let mut drive = db_to_gain(36.0 * p[blood_idx::PREAMP] / 100.0);
        if p[blood_idx::X100] >= 0.5 {
            drive *= 100.0;
        }
        // the clipper's output is held near the input level at low drive, lower at high
        let comp = 1.0 / (1.0 + 0.25 * drive.log10().max(0.0));
        let post = (p[blood_idx::POSTGAIN] / 100.0).clamp(0.0, 1.0);
        let filt = p[blood_idx::POSTFILTER] > 0.01;
        for (c, buf) in [&mut *l, &mut *r].into_iter().enumerate() {
            let (b, pf, os, dc) = (&mut self.band[c], &mut self.post[c], &mut self.os[c], &mut self.dc[c]);
            for x in buf.iter_mut() {
                let s = *x + band * b.run(*x);
                let y = os.run(s * drive, tube) * comp;
                let y = dc.run(y, 0.9995);
                let y = if filt { pf.run(y) } else { y };
                *x = y * post;
            }
        }
    }
    fn reset(&mut self) {
        for c in 0..2 {
            self.band[c].clear();
            self.post[c].clear();
            self.os[c].clear();
            self.dc[c] = Dc::default();
        }
    }
    fn tail_samples(&self) -> Option<usize> {
        Some(64)
    }
}

// ================================================================== Infinite Fast Dist

/// Fruity Fast Dist's controls, in its data order: pre (50..150 %, middle = 100 %; FL stores
/// 64..192), threshold (1..10), kind (A 0 / B 1), mix (0..100 %; FL 0..128), post (0..100 %; FL 0..128).
pub mod fdist_idx {
    pub const PRE: usize = 0;
    pub const THRES: usize = 1;
    pub const KIND: usize = 2;
    pub const MIX: usize = 3;
    pub const POST: usize = 4;
    pub const N: usize = 5;
}

/// The two curves. `t` is the threshold 0.1..1: lower = the waveshaping starts earlier and bites
/// harder. A rises steeply then flattens (FL's graph), B is the grittier hard knee.
#[inline]
pub fn fast_dist(x: f32, t: f32, b: bool) -> f32 {
    let a = x.abs();
    let s = x.signum();
    let knee = 0.04 + 0.6 * t; // where the steep part ends
    let y = if b {
        // B: linear to the knee, hard corner, then a gentle rising slope
        if a <= knee {
            a / knee * 0.75
        } else {
            0.75 + (a - knee) * 0.25 / (1.0 - knee).max(0.05)
        }
    } else {
        // A: a smooth steep rise (atan) into the same gentle slope
        let k = 1.0 / knee;
        0.75 * (2.0 / PI) * (a * k * PI / 2.0).atan() / ((PI / 2.0 * k).atan() * 2.0 / PI) + 0.25 * a
    };
    s * y.min(1.2)
}

pub struct InfFastDist {
    sr: f32,
    p: [f32; fdist_idx::N],
    os: [Os2; 2],
}
impl Default for InfFastDist {
    fn default() -> Self {
        Self { sr: 0.0, p: [100.0, 10.0, 0.0, 100.0, 100.0], os: [Os2::default(); 2] }
    }
}
impl Processor for InfFastDist {
    fn prepare(&mut self, sr: f32, _max: usize) {
        self.sr = sr;
        for o in &mut self.os {
            o.set(sr);
        }
    }
    fn set_params(&mut self, p: &ParamBlock) {
        self.p = std::array::from_fn(|i| p.values[i]);
    }
    fn process(&mut self, l: &mut [f32], r: &mut [f32], _c: &ProcessCtx) {
        if self.sr <= 0.0 {
            return;
        }
        let p = self.p;
        let pre = (p[fdist_idx::PRE] / 100.0).clamp(0.5, 1.5);
        let t = (p[fdist_idx::THRES] / 10.0).clamp(0.1, 1.0);
        let b = p[fdist_idx::KIND] >= 0.5;
        let mix = (p[fdist_idx::MIX] / 100.0).clamp(0.0, 1.0);
        let post = (p[fdist_idx::POST] / 100.0).clamp(0.0, 1.0);
        for (c, buf) in [&mut *l, &mut *r].into_iter().enumerate() {
            let os = &mut self.os[c];
            for x in buf.iter_mut() {
                let dry = *x * pre;
                let wet = os.run(dry, |u| fast_dist(u, t, b));
                *x = (dry + (wet - dry) * mix) * post;
            }
        }
    }
    fn reset(&mut self) {
        for o in &mut self.os {
            o.clear();
        }
    }
    fn tail_samples(&self) -> Option<usize> {
        Some(32)
    }
}

// ================================================================== Infinite WaveShaper

/// pre (dB), mix (%), post (dB), bipolar (0/1), oversample (index: 1, 2, 4, 8, 16×), center (0/1).
pub mod ws_idx {
    pub const PRE: usize = 0;
    pub const MIX: usize = 1;
    pub const POST: usize = 2;
    pub const BIPOLAR: usize = 3;
    pub const OVERSAMPLE: usize = 4;
    pub const CENTER: usize = 5;
    pub const N: usize = 6;
}
pub const WS_LUT: usize = 1024;

pub struct InfWaveShaper {
    sr: f32,
    p: [f32; ws_idx::N],
    /// The curve, sampled: `lut[i]` = output at input i / (WS_LUT − 1), 0..1.
    lut: Box<[f32; WS_LUT + 1]>,
    maps: Option<Box<WarpMaps>>,
    bipolar_built: bool,
    os: [Os2; 2],
    dc: [Dc; 2],
}
impl Default for InfWaveShaper {
    fn default() -> Self {
        let mut s = Self {
            sr: 0.0,
            p: [0.0, 100.0, 0.0, 0.0, 2.0, 1.0],
            lut: Box::new([0.0; WS_LUT + 1]),
            maps: None,
            bipolar_built: false,
            os: [Os2::default(); 2],
            dc: [Dc::default(); 2],
        };
        s.build();
        s
    }
}
impl InfWaveShaper {
    /// The LUT from the map (a straight diagonal without one). No allocation.
    fn build(&mut self) {
        let slot = self.maps.as_ref().and_then(|m| m.vol.first()).filter(|s| s.points.len() >= 2);
        for i in 0..=WS_LUT {
            let x = i as f64 / WS_LUT as f64;
            self.lut[i] = match slot {
                Some(s) => s.value_at(x, 0.0).clamp(0.0, 1.0),
                None => x as f32,
            };
        }
        self.bipolar_built = self.p[ws_idx::BIPOLAR] >= 0.5;
    }
    #[inline]
    fn look(lut: &[f32; WS_LUT + 1], u: f32) -> f32 {
        let f = u.clamp(0.0, 1.0) * WS_LUT as f32;
        let i = (f as usize).min(WS_LUT - 1);
        let fr = f - i as f32;
        lut[i] + (lut[i + 1] - lut[i]) * fr
    }
    #[inline]
    fn shape(lut: &[f32; WS_LUT + 1], x: f32, bipolar: bool) -> f32 {
        if bipolar {
            2.0 * Self::look(lut, (x + 1.0) * 0.5) - 1.0
        } else {
            x.signum() * Self::look(lut, x.abs())
        }
    }
}
impl Processor for InfWaveShaper {
    fn prepare(&mut self, sr: f32, _max: usize) {
        self.sr = sr;
        for o in &mut self.os {
            o.set(sr);
        }
    }
    fn set_params(&mut self, p: &ParamBlock) {
        self.p = std::array::from_fn(|i| p.values[i]);
        if (self.p[ws_idx::BIPOLAR] >= 0.5) != self.bipolar_built {
            self.build();
        }
    }
    fn swap_data(&mut self, data: FxData) -> Option<FxData> {
        match data.downcast::<WarpMaps>() {
            Ok(maps) => {
                let old = self.maps.replace(maps).map(|m| m as Box<dyn Any + Send>);
                self.build();
                old
            }
            Err(other) => Some(other),
        }
    }
    fn process(&mut self, l: &mut [f32], r: &mut [f32], _c: &ProcessCtx) {
        if self.sr <= 0.0 {
            return;
        }
        let p = self.p;
        let pre = db_to_gain(p[ws_idx::PRE]);
        let post = db_to_gain(p[ws_idx::POST]);
        let mix = (p[ws_idx::MIX] / 100.0).clamp(0.0, 1.0);
        let bip = p[ws_idx::BIPOLAR] >= 0.5;
        let os = p[ws_idx::OVERSAMPLE].round() as i32 >= 1;
        let center = p[ws_idx::CENTER] >= 0.5;
        let lut = &*self.lut;
        for (c, buf) in [&mut *l, &mut *r].into_iter().enumerate() {
            let (o, dc) = (&mut self.os[c], &mut self.dc[c]);
            for x in buf.iter_mut() {
                let dry = *x * pre;
                let wet = if os { o.run(dry, |u| Self::shape(lut, u, bip)) } else { Self::shape(lut, dry, bip) };
                let mut y = dry + (wet - dry) * mix;
                if center {
                    y = dc.run(y, 0.9995);
                }
                *x = y * post;
            }
        }
    }
    fn reset(&mut self) {
        for c in 0..2 {
            self.os[c].clear();
            self.dc[c] = Dc::default();
        }
    }
    fn tail_samples(&self) -> Option<usize> {
        Some(32)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{AutoPoint, WarpSlot};

    const SR: f32 = 48_000.0;
    fn ctx() -> ProcessCtx {
        ProcessCtx { sample_rate: SR, bpm: 120.0, beat: 0.0, playing: true }
    }
    fn block(vals: &[f32]) -> ParamBlock {
        let mut p = ParamBlock::default();
        p.values[..vals.len()].copy_from_slice(vals);
        p
    }
    fn sine(n: usize, amp: f32) -> Vec<f32> {
        (0..n).map(|i| amp * (2.0 * PI * 220.0 * i as f32 / SR).sin()).collect()
    }
    fn run(p: &mut dyn Processor, amp: f32) -> Vec<f32> {
        let mut l = sine(48_000, amp);
        let mut r = l.clone();
        for (a, b) in l.chunks_mut(256).zip(r.chunks_mut(256)) {
            p.process(a, b, &ctx());
        }
        l
    }
    fn peak(v: &[f32]) -> f32 {
        v[24_000..].iter().fold(0.0f32, |m, x| m.max(x.abs()))
    }

    #[test]
    fn blood_defaults_are_close_to_clean_and_x100_distorts() {
        let mut b = InfBlood::default();
        b.prepare(SR, 256);
        b.set_params(&block(&[0.0, 50.0, 0.0, 0.0, 0.0, 100.0]));
        let y = run(&mut b, 0.25);
        assert!(y.iter().all(|x| x.is_finite()));
        let p = peak(&y);
        assert!(p > 0.15 && p < 0.35, "{p}");
        let mut b2 = InfBlood::default();
        b2.prepare(SR, 256);
        b2.set_params(&block(&[50.0, 50.0, 100.0, 1.0, 30.0, 100.0]));
        let y2 = run(&mut b2, 0.25);
        assert!(y2.iter().all(|x| x.is_finite() && x.abs() < 4.0));
        // post gain 0 mutes
        let mut b3 = InfBlood::default();
        b3.prepare(SR, 256);
        b3.set_params(&block(&[0.0, 50.0, 0.0, 0.0, 0.0, 0.0]));
        assert!(peak(&run(&mut b3, 0.5)) < 1e-4);
    }

    #[test]
    fn fast_dist_curves_are_monotone_and_bounded() {
        for b in [false, true] {
            for t in [0.1f32, 0.5, 1.0] {
                let mut last = -10.0;
                for i in 0..=100 {
                    let x = i as f32 / 100.0;
                    let y = fast_dist(x, t, b);
                    assert!(y >= last - 1e-5 && y <= 1.2, "{b} {t} {x} {y}");
                    last = y;
                }
                assert!((fast_dist(-0.4, t, b) + fast_dist(0.4, t, b)).abs() < 1e-5);
            }
        }
        let mut d = InfFastDist::default();
        d.prepare(SR, 256);
        d.set_params(&block(&[100.0, 1.0, 1.0, 100.0, 100.0]));
        let y = run(&mut d, 0.5);
        assert!(y.iter().all(|x| x.is_finite()) && peak(&y) > 0.3);
        // mix 0 = clean
        d.set_params(&block(&[100.0, 1.0, 1.0, 0.0, 100.0]));
        let y = run(&mut d, 0.5);
        assert!((peak(&y) - 0.5).abs() < 0.05, "{}", peak(&y));
    }

    #[test]
    fn waveshaper_diagonal_is_clean_and_a_map_shapes() {
        let mut w = InfWaveShaper::default();
        w.prepare(SR, 256);
        w.set_params(&block(&[0.0, 100.0, 0.0, 0.0, 0.0, 0.0]));
        let y = run(&mut w, 0.5);
        assert!((peak(&y) - 0.5).abs() < 0.01, "{}", peak(&y));
        // a hard limiter curve: (0,0) (0.25,1) (1,1)
        let slot =
            WarpSlot { name: String::new(), points: vec![AutoPoint::at(0.0, 0.0), AutoPoint::at(0.25, 1.0), AutoPoint::at(1.0, 1.0)] };
        let maps = WarpMaps { time: vec![], vol: vec![slot] };
        let _ = w.swap_data(Box::new(maps));
        let y = run(&mut w, 0.5);
        assert!(peak(&y) > 0.95, "{}", peak(&y));
        // bipolar + oversampling stays finite
        w.set_params(&block(&[6.0, 100.0, -6.0, 1.0, 2.0, 1.0]));
        assert!(run(&mut w, 0.9).iter().all(|x| x.is_finite()));
    }
}
