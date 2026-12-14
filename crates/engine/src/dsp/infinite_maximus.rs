//! Infinite Maximus (FL Studio's Maximus controls): three bands split by two Linkwitz-Riley
//! crossovers (Low / High frequency), then a Master stage on their sum.
//!
//! Every band and the Master have the same strip: a mode (On, Comp off, Muted, Off), Pre gain, a
//! compressor that starts at Threshold (4:1 above it) and never lets the level past Ceiling,
//! Attack and Release, and Post gain. "Comp off" keeps the gains and skips the compressor; "Off"
//! leaves the band as it came in. LMH mix blends the three bands' result with the dry input.
//!
//! With the three bands Off (the default) the signal is not split at all, so a fresh Maximus only
//! has its Master stage, which at 0 dB threshold and ceiling leaves anything below 0 dBFS alone.

use crate::processor::{ParamBlock, ProcessCtx, Processor};

#[inline]
fn db_gain(db: f32) -> f32 {
    10f32.powf(db / 20.0)
}

/// Parameter order (catalog `IMAXIMUS`): the crossovers, LMH mix, then four strips of
/// [`STRIP`] values (Low, Mid, High, Master).
pub mod maximus_idx {
    pub const LOW_FREQ: usize = 0;
    pub const HIGH_FREQ: usize = 1;
    pub const LMH_MIX: usize = 2;
    /// First strip (Low); Mid, High and Master follow, [`STRIP`] values each.
    pub const BANDS: usize = 3;
    pub const STRIP: usize = 7;
    // offsets inside a strip
    pub const MODE: usize = 0;
    pub const PRE: usize = 1;
    pub const POST: usize = 2;
    pub const THRES: usize = 3;
    pub const CEIL: usize = 4;
    pub const ATT: usize = 5;
    pub const REL: usize = 6;
    pub const N: usize = BANDS + 4 * STRIP;
    /// Strip modes.
    pub const ON: i32 = 0;
    pub const COMP_OFF: i32 = 1;
    pub const MUTED: i32 = 2;
    pub const OFF: i32 = 3;
}
use maximus_idx as m;

/// A second-order section (transposed direct form II).
#[derive(Clone, Copy, Default)]
struct Biquad {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
    z1: f32,
    z2: f32,
}

impl Biquad {
    /// Butterworth (Q = 1/√2) low or high pass at `fc`: two in a row make a Linkwitz-Riley 4.
    fn set(&mut self, fc: f32, sr: f32, high: bool) {
        let w = 2.0 * std::f32::consts::PI * (fc / sr).clamp(1e-5, 0.49);
        let (s, c) = w.sin_cos();
        let alpha = s / (2.0 * std::f32::consts::FRAC_1_SQRT_2);
        let a0 = 1.0 + alpha;
        let (b0, b1) = if high { ((1.0 + c) / 2.0, -(1.0 + c)) } else { ((1.0 - c) / 2.0, 1.0 - c) };
        self.b0 = b0 / a0;
        self.b1 = b1 / a0;
        self.b2 = b0 / a0;
        self.a1 = -2.0 * c / a0;
        self.a2 = (1.0 - alpha) / a0;
    }
    #[inline]
    fn run(&mut self, x: f32) -> f32 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }
    fn clear(&mut self) {
        self.z1 = 0.0;
        self.z2 = 0.0;
    }
}

/// A Linkwitz-Riley 4 filter: two Butterworth sections.
#[derive(Clone, Copy, Default)]
struct Lr4([Biquad; 2]);
impl Lr4 {
    fn set(&mut self, fc: f32, sr: f32, high: bool) {
        for b in &mut self.0 {
            b.set(fc, sr, high);
        }
    }
    #[inline]
    fn run(&mut self, x: f32) -> f32 {
        let y = self.0[0].run(x);
        self.0[1].run(y)
    }
    fn clear(&mut self) {
        for b in &mut self.0 {
            b.clear();
        }
    }
}

/// One channel's crossover: low | (mid | high), the low band put through the high crossover's
/// all-pass so the three add back up flat.
#[derive(Clone, Copy, Default)]
struct Split {
    lo: Lr4,
    rest: Lr4,
    mid: Lr4,
    hi: Lr4,
    ap_lo: Lr4,
    ap_hi: Lr4,
}
impl Split {
    fn set(&mut self, f1: f32, f2: f32, sr: f32) {
        self.lo.set(f1, sr, false);
        self.rest.set(f1, sr, true);
        self.mid.set(f2, sr, false);
        self.hi.set(f2, sr, true);
        self.ap_lo.set(f2, sr, false);
        self.ap_hi.set(f2, sr, true);
    }
    #[inline]
    fn run(&mut self, x: f32) -> [f32; 3] {
        let lo = self.lo.run(x);
        let rest = self.rest.run(x);
        let lo = self.ap_lo.run(lo) + self.ap_hi.run(lo);
        [lo, self.mid.run(rest), self.hi.run(rest)]
    }
    fn clear(&mut self) {
        for f in [&mut self.lo, &mut self.rest, &mut self.mid, &mut self.hi, &mut self.ap_lo, &mut self.ap_hi] {
            f.clear();
        }
    }
}

/// One strip's settings resolved for a block, and its envelope.
#[derive(Clone, Copy, Default)]
struct Strip {
    mode: i32,
    pre: f32,
    post: f32,
    thres: f32,
    ceil: f32,
    att: f32,
    rel: f32,
    env: f32,
}
impl Strip {
    fn load(&mut self, p: &[f32], sr: f32) {
        let coef = |ms: f32| (-1.0 / (ms.max(0.05) * 0.001 * sr)).exp();
        self.mode = p[m::MODE].round() as i32;
        self.pre = db_gain(p[m::PRE]);
        self.post = db_gain(p[m::POST]);
        self.thres = p[m::THRES];
        self.ceil = p[m::CEIL].min(0.0);
        self.att = coef(p[m::ATT]);
        self.rel = coef(p[m::REL]);
    }
    /// The strip on one stereo sample.
    #[inline]
    fn run(&mut self, l: f32, r: f32) -> (f32, f32) {
        match self.mode {
            m::OFF => (l, r),
            m::MUTED => (0.0, 0.0),
            m::COMP_OFF => (l * self.pre * self.post, r * self.pre * self.post),
            _ => {
                let (l, r) = (l * self.pre, r * self.pre);
                let x = l.abs().max(r.abs());
                let k = if x > self.env { self.att } else { self.rel };
                self.env = x + k * (self.env - x);
                let lev = 20.0 * self.env.max(1e-9).log10();
                let target = if lev > self.thres { self.thres + (lev - self.thres) * 0.25 } else { lev };
                let g = db_gain(target.min(self.ceil) - lev).min(1.0) * self.post;
                (l * g, r * g)
            }
        }
    }
}

pub struct InfMaximus {
    sr: f32,
    p: [f32; m::N],
    split: [Split; 2],
    strips: [Strip; 4],
    /// the crossovers the filters were last set for
    set_for: (f32, f32, f32),
}

impl Default for InfMaximus {
    fn default() -> Self {
        let mut p = [0.0; m::N];
        p[m::LOW_FREQ] = 120.0;
        p[m::HIGH_FREQ] = 5000.0;
        p[m::LMH_MIX] = 100.0;
        for b in 0..4 {
            let s = m::BANDS + b * m::STRIP;
            p[s + m::MODE] = if b == 3 { m::ON as f32 } else { m::OFF as f32 };
            p[s + m::ATT] = 1.0;
            p[s + m::REL] = 100.0;
        }
        Self { sr: 0.0, p, split: [Split::default(); 2], strips: [Strip::default(); 4], set_for: (0.0, 0.0, 0.0) }
    }
}

impl Processor for InfMaximus {
    fn prepare(&mut self, sr: f32, _max: usize) {
        self.sr = sr;
        self.set_for = (0.0, 0.0, 0.0);
        self.reset();
    }
    fn set_params(&mut self, p: &ParamBlock) {
        self.p.copy_from_slice(&p.values[..m::N]);
    }
    fn process(&mut self, l: &mut [f32], r: &mut [f32], _c: &ProcessCtx) {
        if self.sr <= 0.0 {
            return;
        }
        let sr = self.sr;
        let f1 = self.p[m::LOW_FREQ].clamp(20.0, sr * 0.2);
        let f2 = self.p[m::HIGH_FREQ].clamp(f1 * 1.5, sr * 0.45);
        if self.set_for != (f1, f2, sr) {
            for s in &mut self.split {
                s.set(f1, f2, sr);
            }
            self.set_for = (f1, f2, sr);
        }
        for b in 0..4 {
            let s = m::BANDS + b * m::STRIP;
            self.strips[b].load(&self.p[s..s + m::STRIP], sr);
        }
        // the bands are only split when one of them does something
        let banded = self.strips[..3].iter().any(|s| s.mode != m::OFF);
        let mix = (self.p[m::LMH_MIX] / 100.0).clamp(0.0, 1.0);
        let master_on = self.strips[3].mode == m::ON;
        let ceil = db_gain(self.strips[3].ceil);
        for i in 0..l.len() {
            let (dl, dr) = (l[i], r[i]);
            let (mut yl, mut yr) = (dl, dr);
            if banded {
                let bl = self.split[0].run(dl);
                let br = self.split[1].run(dr);
                let (mut sl, mut sr_) = (0.0, 0.0);
                for b in 0..3 {
                    let (a, c) = self.strips[b].run(bl[b], br[b]);
                    sl += a;
                    sr_ += c;
                }
                yl = dl * (1.0 - mix) + sl * mix;
                yr = dr * (1.0 - mix) + sr_ * mix;
            }
            let (ol, or) = self.strips[3].run(yl, yr);
            // the Master's ceiling is a hard limit: what the envelope's attack lets past is clipped
            if master_on {
                l[i] = ol.clamp(-ceil, ceil);
                r[i] = or.clamp(-ceil, ceil);
            } else {
                l[i] = ol;
                r[i] = or;
            }
        }
    }
    fn reset(&mut self) {
        for s in &mut self.split {
            s.clear();
        }
        for s in &mut self.strips {
            s.env = 0.0;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(mx: &mut InfMaximus, x: &[f32]) -> Vec<f32> {
        let mut l = x.to_vec();
        let mut r = x.to_vec();
        mx.process(&mut l, &mut r, &ProcessCtx::default());
        l
    }

    #[test]
    fn a_fresh_maximus_leaves_quiet_audio_alone() {
        let mut mx = InfMaximus::default();
        mx.prepare(48_000.0, 512);
        let x: Vec<f32> = (0..512).map(|i| 0.5 * (i as f32 * 0.05).sin()).collect();
        let y = run(&mut mx, &x);
        for (a, b) in x.iter().zip(&y) {
            assert!((a - b).abs() < 1e-6);
        }
    }

    #[test]
    fn the_master_ceiling_holds_the_peak() {
        let mut mx = InfMaximus::default();
        mx.p[m::BANDS + 3 * m::STRIP + m::CEIL] = -6.0;
        mx.prepare(48_000.0, 4800);
        let x: Vec<f32> = (0..4800).map(|i| 0.9 * (i as f32 * 0.05).sin()).collect();
        let y = run(&mut mx, &x);
        let lim = db_gain(-6.0) + 1e-4;
        assert!(y.iter().all(|v| v.abs() <= lim));
    }

    #[test]
    fn the_three_bands_add_back_up() {
        let mut mx = InfMaximus::default();
        // every band on, nothing to compress: the split alone (an all-pass overall)
        for b in 0..3 {
            mx.p[m::BANDS + b * m::STRIP + m::MODE] = m::COMP_OFF as f32;
        }
        mx.prepare(48_000.0, 48_000);
        let x: Vec<f32> = (0..48_000).map(|i| 0.3 * (i as f32 * 0.01).sin()).collect();
        let y = run(&mut mx, &x);
        let e = |v: &[f32]| v[24_000..].iter().map(|s| s * s).sum::<f32>();
        let ratio = e(&y) / e(&x);
        assert!((ratio - 1.0).abs() < 0.05, "energy ratio {ratio}");
    }
}
