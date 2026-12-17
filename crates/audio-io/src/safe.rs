//! Safe overloads for the live output (FL Studio's default, "otherwise limiting will be applied"):
//! a mix that goes over full scale is turned down smoothly instead of being squared off at the
//! sound card, which crackles. Below the threshold it does nothing at all, bit for bit, so a mix
//! that fits plays exactly as made; exports never pass through here (as in FL: it is for what you
//! hear, the master still shows the over).
//!
//! Stereo-linked peak limiter with no lookahead (it adds no latency, any buffer size): the gain
//! drops at once to what keeps the peak at the ceiling, holds long enough not to follow the
//! cycles of an 808 (which would distort it), then recovers. RT-safe: no allocation, no locks,
//! constant work per sample. A non-finite sample (a broken plugin) is silenced so it never
//! reaches the speakers.

/// The highest level that reaches the sound card: −0.5 dBFS.
pub const CEILING: f32 = 0.944_061;
/// How long the gain holds after the last over (longer than a 30 Hz cycle).
const HOLD_S: f32 = 0.040;
/// Time constant of the recovery.
const RELEASE_S: f32 = 0.120;

pub struct SafeOut {
    gain: f32,
    hold: u32,
    hold_n: u32,
    rel: f32,
    /// Samples turned down since the last [`SafeOut::take_engaged`] (for a status readout).
    engaged: u32,
}

impl SafeOut {
    pub fn new(rate: u32) -> Self {
        let sr = rate.max(1) as f32;
        Self { gain: 1.0, hold: 0, hold_n: (HOLD_S * sr) as u32, rel: (-1.0 / (RELEASE_S * sr)).exp(), engaged: 0 }
    }

    /// Limits `l` and `r` in place.
    #[inline]
    pub fn process(&mut self, l: &mut [f32], r: &mut [f32]) {
        for (a, b) in l.iter_mut().zip(r.iter_mut()) {
            if !a.is_finite() {
                *a = 0.0;
            }
            if !b.is_finite() {
                *b = 0.0;
            }
            let peak = a.abs().max(b.abs());
            let need = if peak > CEILING { CEILING / peak } else { 1.0 };
            if need < self.gain {
                self.gain = need;
                self.hold = self.hold_n;
            } else if peak * self.gain >= CEILING * 0.97 {
                // still at the limit (the next cycle of the same 808): keep the gain steady, a gain
                // that rose between peaks and dropped at each one would wobble the tone
                self.hold = self.hold_n;
            } else if self.hold > 0 {
                self.hold -= 1;
            } else if self.gain < 1.0 {
                // recover toward 1, never above what this sample allows
                self.gain = (1.0 - (1.0 - self.gain) * self.rel).min(need);
                if self.gain > 0.9995 {
                    self.gain = 1.0;
                }
            }
            if self.gain < 1.0 {
                *a *= self.gain;
                *b *= self.gain;
                self.engaged += 1;
            }
        }
    }

    /// How many samples were turned down since the last call, and resets the count.
    #[allow(dead_code)]
    pub fn take_engaged(&mut self) -> u32 {
        std::mem::take(&mut self.engaged)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SR: u32 = 48_000;
    fn sine(f: f32, amp: f32, n: usize) -> Vec<f32> {
        (0..n).map(|i| amp * (std::f32::consts::TAU * f * i as f32 / SR as f32).sin()).collect()
    }

    #[test]
    fn a_mix_that_fits_is_untouched_bit_for_bit() {
        let mut s = SafeOut::new(SR);
        let x = sine(1000.0, 0.9, 4800);
        let (mut l, mut r) = (x.clone(), x.clone());
        s.process(&mut l, &mut r);
        assert_eq!(l, x);
        assert_eq!(r, x);
        assert_eq!(s.take_engaged(), 0);
    }

    #[test]
    fn an_over_never_reaches_full_scale_and_keeps_its_shape() {
        // an 808 at +6 dB: hard clipping would square it off
        let mut s = SafeOut::new(SR);
        let x = sine(45.0, 2.0, SR as usize);
        let (mut l, mut r) = (x.clone(), x.clone());
        s.process(&mut l, &mut r);
        let peak = l.iter().fold(0f32, |m, v| m.max(v.abs()));
        assert!(peak <= CEILING + 1e-6, "peak {peak}");
        // after the first cycle the gain is steady: the output is a clean scaled sine, not clipped
        let tail = &l[SR as usize / 2..];
        let g = CEILING / 2.0;
        let worst = tail.iter().zip(&x[SR as usize / 2..]).fold(0f32, |m, (y, x)| m.max((y - x * g).abs()));
        assert!(worst < 1e-3, "distortion {worst}");
        assert!(s.take_engaged() > 0);
    }

    #[test]
    fn it_recovers_after_the_over() {
        let mut s = SafeOut::new(SR);
        let (mut l, mut r) = (vec![1.5f32; 100], vec![0.0f32; 100]);
        s.process(&mut l, &mut r);
        let quiet = sine(1000.0, 0.5, SR as usize);
        let (mut l, mut r) = (quiet.clone(), quiet.clone());
        s.process(&mut l, &mut r);
        // a second later the gain is back at unity: the quiet part plays as made
        assert_eq!(&l[SR as usize - 100..], &quiet[SR as usize - 100..]);
    }

    #[test]
    fn a_broken_sample_is_silenced() {
        let mut s = SafeOut::new(SR);
        let (mut l, mut r) = (vec![f32::NAN, 0.5], vec![f32::INFINITY, 0.5]);
        s.process(&mut l, &mut r);
        assert_eq!(l[0], 0.0);
        assert_eq!(r[0], 0.0);
        assert_eq!(l[1], 0.5);
    }
}
