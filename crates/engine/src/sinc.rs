//! Band-limited interpolation for playlist audio clips read at another rate than the output's
//! (a 44.1 kHz file on a 48 kHz interface, a clip played faster or slower). A 4-point cubic,
//! what clips used before, rolls the top octave off (−1.3 dB at 14 kHz and −2.1 dB at 16 kHz for
//! 44.1 → 48 kHz): vocals lost their air. This is a 32-tap Kaiser-windowed sinc, flat within
//! 0.1 dB to 18 kHz at 44.1 kHz, like the sinc interpolation FL Studio and Ableton offer.
//!
//! The kernel is a table of [`PHASES`] + 1 fractional positions, interpolated linearly between
//! two neighbours. It is built once, before playback ([`warm`]): the audio thread only reads it.

use std::sync::LazyLock;

/// Taps per output sample: [`HALF`] input frames before the position and [`HALF`] after.
pub const TAPS: usize = 32;
pub const HALF: usize = TAPS / 2;
/// Fractional positions the table holds (one more row: the next frame's phase 0).
const PHASES: usize = 256;
/// Cutoff as a fraction of the input's sample rate: Nyquist, so whole positions read the sample
/// itself (an unstretched clip on the sample grid plays bit for bit).
const CUTOFF: f64 = 0.5;
/// Kaiser window shape (stopband ≈ 60 dB).
const BETA: f64 = 6.0;

/// Row `p` holds the weights of the taps for the fractional position `p / PHASES`: tap `k`
/// weighs input frame `floor(pos) - HALF + 1 + k`.
struct Table {
    w: Vec<[f32; TAPS]>,
}

/// Zeroth-order modified Bessel function of the first kind (the Kaiser window).
fn i0(x: f64) -> f64 {
    let (mut sum, mut term, mut k) = (1.0, 1.0, 1.0);
    loop {
        term *= (x / (2.0 * k)) * (x / (2.0 * k));
        sum += term;
        if term < 1e-12 * sum {
            return sum;
        }
        k += 1.0;
    }
}

static TABLE: LazyLock<Table> = LazyLock::new(|| {
    let mut w = Vec::with_capacity(PHASES + 1);
    let norm = i0(BETA);
    for p in 0..=PHASES {
        let frac = p as f64 / PHASES as f64;
        let mut row = [0f32; TAPS];
        let mut sum = 0.0;
        let mut taps = [0f64; TAPS];
        for (k, t) in taps.iter_mut().enumerate() {
            // distance from the position to this tap's frame
            let d = (k as f64 - (HALF as f64 - 1.0)) - frac;
            let x = 2.0 * CUTOFF * d;
            let sinc = if x.abs() < 1e-12 { 1.0 } else { (std::f64::consts::PI * x).sin() / (std::f64::consts::PI * x) };
            let r = d / HALF as f64;
            let win = if r.abs() >= 1.0 { 0.0 } else { i0(BETA * (1.0 - r * r).sqrt()) / norm };
            *t = sinc * win;
            sum += *t;
        }
        // unity gain at DC for every phase (no ripple in level as the position moves)
        for (o, t) in row.iter_mut().zip(taps) {
            *o = (t / sum) as f32;
        }
        w.push(row);
    }
    Table { w }
});

/// Build the table now (engine start, never the audio thread).
pub fn warm() {
    LazyLock::force(&TABLE);
}

/// The weights for fractional position `frac` (0..1). RT-safe once [`warm`] ran.
#[inline(always)]
pub fn weights(frac: f64) -> [f32; TAPS] {
    let t = &*TABLE;
    let x = frac * PHASES as f64;
    let p = (x as usize).min(PHASES - 1);
    let f = (x - p as f64) as f32;
    let (a, b) = (&t.w[p], &t.w[p + 1]);
    let mut w = [0f32; TAPS];
    for k in 0..TAPS {
        w[k] = a[k] + f * (b[k] - a[k]);
    }
    w
}

/// Stereo frame at `pos` (input frames, fractional) from padded interleaved stereo `data`, whose
/// content frame 0 sits at padded frame `lead`; frames outside `0..frames` read as silence.
/// RT-safe once [`warm`] ran.
#[inline]
pub fn sample(data: &[f32], lead: usize, frames: usize, pos: f64) -> (f32, f32) {
    if pos < 0.0 || pos >= frames as f64 {
        return (0.0, 0.0);
    }
    let i = pos as usize;
    let w = weights(pos - i as f64);
    let first = i as isize - (HALF as isize - 1);
    let (mut l, mut r) = (0f32, 0f32);
    if first >= 0 && (first as usize) + TAPS <= frames {
        let b = (first as usize + lead) * 2;
        let s = &data[b..b + TAPS * 2];
        for k in 0..TAPS {
            l += w[k] * s[2 * k];
            r += w[k] * s[2 * k + 1];
        }
    } else {
        for (k, wk) in w.iter().enumerate() {
            let f = first + k as isize;
            if f < 0 || f as usize >= frames {
                continue;
            }
            let b = (f as usize + lead) * 2;
            l += wk * data[b];
            r += wk * data[b + 1];
        }
    }
    (l, r)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Gain of the interpolator at `f` (fraction of the input rate), reading a sine at `step`.
    fn gain(f: f64, step: f64) -> f64 {
        warm();
        let n = 40_000;
        let data: Vec<f32> = (0..n)
            .flat_map(|i| {
                let v = (std::f64::consts::TAU * f * i as f64).sin() as f32 * 0.5;
                [v, v]
            })
            .collect();
        // RMS of the output against the RMS of the sine (0.5 / sqrt 2)
        let (mut sq, mut cnt, mut pos) = (0f64, 0usize, 1000.3);
        while pos < (n - 1000) as f64 {
            let v = sample(&data, 0, n, pos).0 as f64;
            sq += v * v;
            cnt += 1;
            pos += step;
        }
        (sq / cnt as f64).sqrt() / (0.5 / std::f64::consts::SQRT_2)
    }

    #[test]
    fn the_passband_is_flat_to_18_khz_at_44_1() {
        for hz in [100.0, 1000.0, 6000.0, 10_000.0, 14_000.0, 16_000.0, 18_000.0] {
            let db = 20.0 * gain(hz / 44_100.0, 44_100.0 / 48_000.0).log10();
            assert!(db.abs() < 0.1, "{hz} Hz: {db:.3} dB");
        }
    }

    #[test]
    fn whole_positions_return_the_sample_itself() {
        warm();
        let data: Vec<f32> = (0..200)
            .flat_map(|i| {
                let v = ((i * 7919) % 13) as f32 - 6.0;
                [v, -v]
            })
            .collect();
        for i in [0usize, 5, 50, 99] {
            let (l, r) = sample(&data, 0, 100, i as f64);
            let v = data[2 * i];
            assert!((l - v).abs() < 1e-5 && (r + v).abs() < 1e-5, "frame {i}: {l} {r} vs {v}");
        }
        assert_eq!(sample(&data, 0, 100, -0.5), (0.0, 0.0));
        assert_eq!(sample(&data, 0, 100, 100.0), (0.0, 0.0));
    }
}
