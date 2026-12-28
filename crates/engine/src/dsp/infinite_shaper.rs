//! Infinite Stereo Shaper: Fruity Stereo Shaper's controls. A 2×2 mix of the sides (left to left,
//! right on left, left on right, right to right, each −200..200 %, 200 = +6 dB), a short delay of one side
//! (negative delays the left, positive the right: the Haas width trick), applied before or after
//! the mix, a polarity flip of either side, dry/wet and output gain.

use crate::processor::{ParamBlock, ProcessCtx, Processor};

/// Parameter order (catalog `ISHAPER`).
pub mod shaper_idx {
    pub const LL: usize = 0;
    pub const RL: usize = 1;
    pub const LR: usize = 2;
    pub const RR: usize = 3;
    pub const DELAY: usize = 4;
    pub const PRE: usize = 5;
    pub const PHASE: usize = 6;
    pub const MIX: usize = 7;
    pub const GAIN: usize = 8;
    pub const N: usize = 9;
}
use shaper_idx as k;

/// Longest side delay, ms.
pub const MAX_DELAY_MS: f32 = 20.0;

pub struct InfStereoShaper {
    sr: f32,
    p: [f32; k::N],
    buf: [Vec<f32>; 2],
    pos: usize,
    /// the delay in samples, gliding to the knob (a jump would click)
    d_now: f32,
}

impl Default for InfStereoShaper {
    fn default() -> Self {
        let mut p = [0.0; k::N];
        p[k::LL] = 100.0;
        p[k::RR] = 100.0;
        p[k::PRE] = 0.0;
        p[k::MIX] = 100.0;
        Self { sr: 0.0, p, buf: [Vec::new(), Vec::new()], pos: 0, d_now: 0.0 }
    }
}

impl InfStereoShaper {
    /// One side read `d` samples back (fractional, linear).
    #[inline]
    fn read(&self, side: usize, d: f32) -> f32 {
        let b = &self.buf[side];
        let cap = b.len();
        let di = d.floor() as usize;
        let fr = d - di as f32;
        let i0 = (self.pos + cap - di.min(cap - 2)) % cap;
        let i1 = (i0 + cap - 1) % cap;
        b[i0] * (1.0 - fr) + b[i1] * fr
    }
}

impl Processor for InfStereoShaper {
    fn prepare(&mut self, sr: f32, _max: usize) {
        self.sr = sr;
        let cap = (MAX_DELAY_MS * 0.001 * sr) as usize + 4;
        self.buf = [vec![0.0; cap], vec![0.0; cap]];
        self.reset();
    }
    fn set_params(&mut self, p: &ParamBlock) {
        self.p.copy_from_slice(&p.values[..k::N]);
    }
    fn process(&mut self, l: &mut [f32], r: &mut [f32], _c: &ProcessCtx) {
        if self.sr <= 0.0 || self.buf[0].is_empty() {
            return;
        }
        let p = self.p;
        let (ll, rl, lr, rr) = (p[k::LL] / 100.0, p[k::RL] / 100.0, p[k::LR] / 100.0, p[k::RR] / 100.0);
        let target = p[k::DELAY].clamp(-MAX_DELAY_MS, MAX_DELAY_MS) * 0.001 * self.sr;
        let pre = p[k::PRE] < 0.5;
        let (fl, fr) = match p[k::PHASE].round() as i32 {
            1 => (-1.0, 1.0),
            2 => (1.0, -1.0),
            _ => (1.0, 1.0),
        };
        let wet = (p[k::MIX] / 100.0).clamp(0.0, 1.0);
        let out = 10f32.powf(p[k::GAIN] / 20.0);
        // ~10 ms glide of the delay
        let glide = 1.0 - (-1.0 / (0.01 * self.sr)).exp();
        let cap = self.buf[0].len();
        for i in 0..l.len() {
            let (a, b) = (l[i], r[i]);
            self.d_now += (target - self.d_now) * glide;
            let (dl, dr) = (self.d_now.min(0.0).abs(), self.d_now.max(0.0));
            // delay before the mix: the inputs are delayed; after: the mixed sides are
            let (sa, sb) = if pre { (a, b) } else { (a * ll + b * rl, a * lr + b * rr) };
            self.buf[0][self.pos] = sa;
            self.buf[1][self.pos] = sb;
            let (da, db) = (self.read(0, dl), self.read(1, dr));
            self.pos = (self.pos + 1) % cap;
            let (ya, yb) = if pre { (da * ll + db * rl, da * lr + db * rr) } else { (da, db) };
            let (ya, yb) = (ya * fl, yb * fr);
            l[i] = (a * (1.0 - wet) + ya * wet) * out;
            r[i] = (b * (1.0 - wet) + yb * wet) * out;
        }
    }
    fn reset(&mut self) {
        for b in &mut self.buf {
            b.iter_mut().for_each(|x| *x = 0.0);
        }
        self.pos = 0;
        self.d_now = self.p[k::DELAY].clamp(-MAX_DELAY_MS, MAX_DELAY_MS) * 0.001 * self.sr.max(0.0);
    }
    fn tail_samples(&self) -> Option<usize> {
        Some((MAX_DELAY_MS * 0.001 * self.sr) as usize + 8)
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

    #[test]
    fn default_passes_the_sound_unchanged() {
        let mut s = InfStereoShaper::default();
        s.prepare(SR, 256);
        s.set_params(&block(&[100.0, 0.0, 0.0, 100.0, 0.0, 0.0, 0.0, 100.0, 0.0]));
        let src: Vec<f32> = (0..256).map(|i| (i as f32 * 0.05).sin() * 0.5).collect();
        let (mut l, mut r) = (src.clone(), src.iter().map(|x| -x).collect::<Vec<_>>());
        s.process(&mut l, &mut r, &ctx());
        for i in 0..256 {
            assert!((l[i] - src[i]).abs() < 1e-5 && (r[i] + src[i]).abs() < 1e-5);
        }
    }

    #[test]
    fn the_matrix_swaps_and_the_delay_moves_one_side() {
        // swap: left gets the right, right gets the left
        let mut s = InfStereoShaper::default();
        s.prepare(SR, 64);
        s.set_params(&block(&[0.0, 100.0, 100.0, 0.0, 0.0, 0.0, 0.0, 100.0, 0.0]));
        let (mut l, mut r) = (vec![1.0f32; 64], vec![0.25f32; 64]);
        s.process(&mut l, &mut r, &ctx());
        assert!((l[10] - 0.25).abs() < 1e-5 && (r[10] - 1.0).abs() < 1e-5);
        // over 100 %: a louder side (200 % = +6 dB), as Stereo Shaper's sliders go
        s.set_params(&block(&[200.0, 0.0, 0.0, 100.0, 0.0, 0.0, 0.0, 100.0, 0.0]));
        s.reset();
        let (mut l, mut r) = (vec![0.25f32; 64], vec![0.25f32; 64]);
        s.process(&mut l, &mut r, &ctx());
        assert!((l[10] - 0.5).abs() < 1e-5 && (r[10] - 0.25).abs() < 1e-5);
        // +1 ms delays the right side by 48 samples, the left stays
        let mut s = InfStereoShaper::default();
        s.prepare(SR, 512);
        s.set_params(&block(&[100.0, 0.0, 0.0, 100.0, 1.0, 0.0, 0.0, 100.0, 0.0]));
        s.reset();
        let mut l = vec![0.0f32; 512];
        l[0] = 1.0;
        let mut r = l.clone();
        s.process(&mut l, &mut r, &ctx());
        assert!((l[0] - 1.0).abs() < 1e-4);
        let at = r.iter().position(|v| v.abs() > 0.5).unwrap();
        assert_eq!(at, 48);
    }
}
