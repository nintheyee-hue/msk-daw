//! Infinite Squeeze (Fruity Squeeze's controls) and Infinite Vocoder (Fruity Vocoder's controls).
//!
//! Squeeze: Squarize cuts the bit depth (a blocky, gritty wave); the Puncher lets `preserve`
//! samples through, then forces `impact` samples to a fixed level (`amount`, with the sign of the
//! sound so it never pushes the speaker to one side), and repeats; a resonant low-pass sits before
//! or after them; dry/wet and gain.
//!
//! Vocoder: the left input is the modulator (the voice), the right the carrier (a synth), as in FL
//! (Swap turns them around). Both go through the same set of band-pass filters spread between Min
//! and Max; each carrier band is played at the level the voice has in its band (an envelope with
//! attack and decay); Formant shifts the carrier bands up or down; the output is stereo.

use crate::processor::{ParamBlock, ProcessCtx, Processor};

#[inline]
fn db_gain(db: f32) -> f32 {
    10f32.powf(db / 20.0)
}

/// Topology-preserving state-variable low-pass (Zavalishin), one per side.
#[derive(Clone, Copy, Default)]
struct Svf {
    ic1: f32,
    ic2: f32,
}
impl Svf {
    #[inline]
    fn lp(&mut self, x: f32, g: f32, k: f32) -> f32 {
        let a1 = 1.0 / (1.0 + g * (g + k));
        let a2 = g * a1;
        let a3 = g * a2;
        let v3 = x - self.ic2;
        let v1 = a1 * self.ic1 + a2 * v3;
        let v2 = self.ic2 + a2 * self.ic1 + a3 * v3;
        self.ic1 = 2.0 * v1 - self.ic1;
        self.ic2 = 2.0 * v2 - self.ic2;
        v2
    }
}

// ===================================================================== Squeeze

/// Parameter order (catalog `ISQUEEZE`).
pub mod squeeze_idx {
    pub const SQUARE: usize = 0;
    pub const PRESERVE: usize = 1;
    pub const IMPACT: usize = 2;
    pub const RELATION: usize = 3;
    pub const AMOUNT: usize = 4;
    pub const FREQ: usize = 5;
    pub const RES: usize = 6;
    pub const POST: usize = 7;
    pub const MIX: usize = 8;
    pub const GAIN: usize = 9;
    pub const N: usize = 10;
}
use squeeze_idx as q;

pub struct InfSqueeze {
    sr: f32,
    p: [f32; q::N],
    f: [Svf; 2],
    /// where the Puncher is in its preserve + impact cycle, samples
    pos: usize,
}

impl Default for InfSqueeze {
    fn default() -> Self {
        let mut p = [0.0; q::N];
        p[q::FREQ] = 20000.0;
        p[q::POST] = 1.0;
        p[q::MIX] = 100.0;
        Self { sr: 0.0, p, f: [Svf::default(); 2], pos: 0 }
    }
}

impl InfSqueeze {
    /// The Puncher's preserve and impact lengths in samples (the relation ties impact to preserve).
    fn puncher(&self) -> (usize, usize) {
        let ms = |v: f32| ((v.max(0.0) * 0.001 * self.sr) as usize).min(self.sr as usize);
        let keep = ms(self.p[q::PRESERVE]);
        let hit = match self.p[q::RELATION].round() as i32 {
            1 => keep,
            2 => keep * 2,
            3 => keep / 2,
            _ => ms(self.p[q::IMPACT]),
        };
        (keep, hit)
    }
}

impl Processor for InfSqueeze {
    fn prepare(&mut self, sr: f32, _max: usize) {
        self.sr = sr;
        self.reset();
    }
    fn set_params(&mut self, p: &ParamBlock) {
        self.p.copy_from_slice(&p.values[..q::N]);
    }
    fn process(&mut self, l: &mut [f32], r: &mut [f32], _c: &ProcessCtx) {
        if self.sr <= 0.0 {
            return;
        }
        let p = self.p;
        // Squarize 0..100 % → 16 bits down to 2
        let sq = (p[q::SQUARE] / 100.0).clamp(0.0, 1.0);
        let steps = if sq > 0.0 { 2f32.powf(15.0 - 14.0 * sq) } else { 0.0 };
        let (keep, hit) = self.puncher();
        let amt = (p[q::AMOUNT] / 100.0).clamp(0.0, 1.0);
        let fc = p[q::FREQ].clamp(20.0, self.sr * 0.45);
        let filt = fc < 19_990.0 || p[q::RES] > 0.0;
        let g = (std::f32::consts::PI * fc / self.sr).tan();
        let k = 2.0 - 1.95 * (p[q::RES] / 100.0).clamp(0.0, 1.0);
        let post = p[q::POST] >= 0.5;
        let wet = (p[q::MIX] / 100.0).clamp(0.0, 1.0);
        let out = db_gain(p[q::GAIN]);
        for i in 0..l.len() {
            let dry = [l[i], r[i]];
            let mut y = dry;
            for (s, v) in y.iter_mut().enumerate() {
                if filt && !post {
                    *v = self.f[s].lp(*v, g, k);
                }
                if steps > 0.0 {
                    *v = (*v * steps).round() / steps;
                }
                if hit > 0 && self.pos >= keep {
                    *v = if *v < 0.0 { -amt } else { amt };
                }
                if filt && post {
                    *v = self.f[s].lp(*v, g, k);
                }
            }
            if hit > 0 {
                self.pos = (self.pos + 1) % (keep + hit).max(1);
            }
            l[i] = (dry[0] * (1.0 - wet) + y[0] * wet) * out;
            r[i] = (dry[1] * (1.0 - wet) + y[1] * wet) * out;
        }
    }
    fn reset(&mut self) {
        self.f = [Svf::default(); 2];
        self.pos = 0;
    }
}

// ===================================================================== Vocoder

/// Parameter order (catalog `IVOCODER`).
pub mod vocoder_idx {
    pub const BANDS: usize = 0;
    pub const MIN: usize = 1;
    pub const MAX: usize = 2;
    pub const FORMANT: usize = 3;
    pub const BW: usize = 4;
    pub const ORDER: usize = 5;
    pub const ATT: usize = 6;
    pub const DEC: usize = 7;
    pub const SWAP: usize = 8;
    pub const MOD: usize = 9;
    pub const CAR: usize = 10;
    pub const WET: usize = 11;
    pub const GAIN: usize = 12;
    pub const N: usize = 13;
}
use vocoder_idx as v;

/// Most bands (FL: 4..128).
pub const MAX_BANDS: usize = 128;

#[derive(Clone, Copy, Default)]
struct Bp {
    b0: f32,
    b2: f32,
    a1: f32,
    a2: f32,
    z1: f32,
    z2: f32,
}
impl Bp {
    /// RBJ band-pass with 0 dB peak gain at `f`, quality `qf`.
    fn set(&mut self, f: f32, qf: f32, sr: f32) {
        let w = 2.0 * std::f32::consts::PI * (f / sr).clamp(1e-4, 0.49);
        let alpha = w.sin() / (2.0 * qf.max(0.1));
        let a0 = 1.0 + alpha;
        self.b0 = alpha / a0;
        self.b2 = -alpha / a0;
        self.a1 = -2.0 * w.cos() / a0;
        self.a2 = (1.0 - alpha) / a0;
    }
    #[inline]
    fn run(&mut self, x: f32) -> f32 {
        // transposed direct form II (b1 = 0)
        let y = self.b0 * x + self.z1;
        self.z1 = -self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }
    fn clear(&mut self) {
        self.z1 = 0.0;
        self.z2 = 0.0;
    }
}

pub struct InfVocoder {
    sr: f32,
    p: [f32; v::N],
    /// the settings the filters were last made for (bands, min, max, formant, bw)
    made: [f32; 5],
    n: usize,
    m: [[Bp; 2]; MAX_BANDS],
    c: [[Bp; 2]; MAX_BANDS],
    env: [f32; MAX_BANDS],
}

impl Default for InfVocoder {
    fn default() -> Self {
        let mut p = [0.0; v::N];
        p[v::BANDS] = 32.0;
        p[v::MIN] = 80.0;
        p[v::MAX] = 12_000.0;
        p[v::BW] = 100.0;
        p[v::ORDER] = 1.0;
        p[v::ATT] = 2.0;
        p[v::DEC] = 40.0;
        p[v::WET] = 100.0;
        Self {
            sr: 0.0,
            p,
            made: [f32::NAN; 5],
            n: 0,
            m: [[Bp::default(); 2]; MAX_BANDS],
            c: [[Bp::default(); 2]; MAX_BANDS],
            env: [0.0; MAX_BANDS],
        }
    }
}

impl InfVocoder {
    fn remake(&mut self) {
        let p = self.p;
        let key = [p[v::BANDS], p[v::MIN], p[v::MAX], p[v::FORMANT], p[v::BW]];
        if self.sr <= 0.0 || key == self.made {
            return;
        }
        self.made = key;
        let n = (p[v::BANDS].round() as usize).clamp(4, MAX_BANDS);
        let top = self.sr * 0.45;
        let lo = p[v::MIN].max(20.0).min(top / 1.5);
        let hi = p[v::MAX].max(lo * 1.5).min(top);
        let ratio = (hi / lo).powf(1.0 / (n - 1) as f32);
        // band width: the spacing between bands (in octaves) times BW %
        let oct = ratio.log2() * (p[v::BW] / 100.0).clamp(0.1, 3.0);
        let qf = 1.0 / (2.0 * (std::f32::consts::LN_2 / 2.0 * oct).sinh());
        let shift = 2f32.powf(p[v::FORMANT] / 12.0);
        for b in 0..n {
            let f = lo * ratio.powi(b as i32);
            for s in 0..2 {
                self.m[b][s].set(f, qf, self.sr);
                self.c[b][s].set(f * shift, qf, self.sr);
            }
        }
        self.n = n;
    }
}

impl Processor for InfVocoder {
    fn prepare(&mut self, sr: f32, _max: usize) {
        self.sr = sr;
        self.made = [f32::NAN; 5];
        self.remake();
        self.reset();
    }
    fn set_params(&mut self, p: &ParamBlock) {
        self.p.copy_from_slice(&p.values[..v::N]);
        self.remake();
    }
    fn process(&mut self, l: &mut [f32], r: &mut [f32], _c: &ProcessCtx) {
        if self.sr <= 0.0 || self.n == 0 {
            return;
        }
        let p = self.p;
        let stages = if p[v::ORDER] >= 0.5 { 2 } else { 1 };
        let att = (-1.0 / (p[v::ATT].max(0.05) * 0.001 * self.sr)).exp();
        let dec = (-1.0 / (p[v::DEC].max(1.0) * 0.001 * self.sr)).exp();
        let swap = p[v::SWAP] >= 0.5;
        let (ml, cl) = (p[v::MOD] / 100.0, p[v::CAR] / 100.0);
        let wet = (p[v::WET] / 100.0).clamp(0.0, 1.0);
        let out = db_gain(p[v::GAIN]);
        // more bands split the carrier finer: keep the level about the same
        let norm = 4.0 * (32.0 / self.n as f32).sqrt();
        for i in 0..l.len() {
            let (mo, ca) = if swap { (r[i], l[i]) } else { (l[i], r[i]) };
            let mut y = 0.0;
            for b in 0..self.n {
                let mut xm = mo;
                let mut xc = ca;
                for s in 0..stages {
                    xm = self.m[b][s].run(xm);
                    xc = self.c[b][s].run(xc);
                }
                let a = xm.abs();
                let e = &mut self.env[b];
                *e = a + (*e - a) * if a > *e { att } else { dec };
                y += xc * *e;
            }
            let y = (y * norm * wet + mo * ml + ca * cl) * out;
            let y = if y.is_finite() { y } else { 0.0 };
            l[i] = y;
            r[i] = y;
        }
    }
    fn reset(&mut self) {
        for b in 0..MAX_BANDS {
            for s in 0..2 {
                self.m[b][s].clear();
                self.c[b][s].clear();
            }
        }
        self.env = [0.0; MAX_BANDS];
    }
    fn tail_samples(&self) -> Option<usize> {
        Some((self.p[v::DEC].max(1.0) * 0.008 * self.sr) as usize + 64)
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
    fn sine(n: usize, hz: f32, a: f32) -> Vec<f32> {
        (0..n).map(|i| a * (2.0 * std::f32::consts::PI * hz * i as f32 / SR).sin()).collect()
    }

    #[test]
    fn squeeze_at_rest_passes_and_squarize_makes_steps() {
        let mut s = InfSqueeze::default();
        s.prepare(SR, 512);
        // squarize 0, puncher off, filter open (post), mix 100, gain 0
        s.set_params(&block(&[0.0, 0.0, 0.0, 0.0, 0.0, 20000.0, 0.0, 1.0, 100.0, 0.0]));
        let src = sine(512, 220.0, 0.5);
        let (mut l, mut r) = (src.clone(), src.clone());
        s.process(&mut l, &mut r, &ctx());
        assert!(l.iter().zip(&src).all(|(a, b)| (a - b).abs() < 1e-6));
        // full squarize: 2 bits, only a few levels left
        s.set_params(&block(&[100.0, 0.0, 0.0, 0.0, 0.0, 20000.0, 0.0, 1.0, 100.0, 0.0]));
        let (mut l, mut r) = (src.clone(), src.clone());
        s.process(&mut l, &mut r, &ctx());
        let mut lv: Vec<i32> = l.iter().map(|x| (x * 1000.0).round() as i32).collect();
        lv.sort_unstable();
        lv.dedup();
        assert!(lv.len() <= 3, "{lv:?}");
    }

    #[test]
    fn squeeze_puncher_holds_the_impact_samples_at_the_amount() {
        let mut s = InfSqueeze::default();
        s.prepare(SR, 4800);
        // preserve 10 ms, relation equal (impact 10 ms), amount 25 %
        s.set_params(&block(&[0.0, 10.0, 0.0, 1.0, 25.0, 20000.0, 0.0, 1.0, 100.0, 0.0]));
        let (mut l, mut r) = (vec![0.5f32; 1920], vec![0.5f32; 1920]);
        s.process(&mut l, &mut r, &ctx());
        assert!((l[100] - 0.5).abs() < 1e-6, "preserved");
        assert!((l[480 + 100] - 0.25).abs() < 1e-6, "impacted: {}", l[580]);
        assert!((l[960 + 100] - 0.5).abs() < 1e-6, "preserved again");
    }

    #[test]
    fn vocoder_lets_the_carrier_through_only_where_the_voice_is() {
        let mut vc = InfVocoder::default();
        vc.prepare(SR, 4800);
        vc.set_params(&block(&[32.0, 80.0, 12000.0, 0.0, 100.0, 1.0, 2.0, 40.0, 0.0, 0.0, 0.0, 100.0, 0.0]));
        // carrier: a bright saw-ish buzz on the right; voice: silent, then a 400 Hz tone
        let car: Vec<f32> = (0..9600).map(|i| ((i % 109) as f32 / 109.0 - 0.5) * 0.6).collect();
        let mut l = vec![0.0f32; 9600];
        l[4800..].copy_from_slice(&sine(4800, 400.0, 0.5));
        let mut r = car.clone();
        vc.process(&mut l, &mut r, &ctx());
        let pk = |x: &[f32]| x.iter().fold(0.0f32, |m, v| m.max(v.abs()));
        assert!(pk(&l[1000..4800]) < 1e-4, "silent voice, silent output: {}", pk(&l[1000..4800]));
        assert!(pk(&l[6000..]) > 0.01, "the voice opens the carrier: {}", pk(&l[6000..]));
        assert_eq!(l, r, "the output is the same on both sides");
    }
}
