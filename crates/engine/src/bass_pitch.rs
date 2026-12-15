//! The note an 808 or bass one-shot plays (the 808 tuner). The vocal pitch tracker stops at
//! 60 Hz (`pitch::MIN_HZ`); 808s live at 25–60 Hz, so this one looks lower: the body of the hit
//! (from just after its loudest point, where the click and the pitch drop are over), mixed to
//! mono, decimated to about 4 kHz, then the normalized autocorrelation between 25 and 400 Hz.
//! The first lag within 10 % of the best one wins, so a strong second harmonic cannot halve it.

use crate::sources::Audio;
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct BassPitch {
    /// Fundamental in Hz.
    pub hz: f32,
    /// MIDI note number, fractional (A4 = 69).
    pub midi: f32,
    /// 0..1: how periodic the body is (below ~0.6 the answer is a guess).
    pub confidence: f32,
}

pub const LO_HZ: f32 = 25.0;
pub const HI_HZ: f32 = 400.0;
const TARGET_SR: u32 = 4000;

/// The note of `a`, or None when it is too short or silent.
pub fn bass_pitch(a: &Audio) -> Option<BassPitch> {
    let ch = a.channels.max(1) as usize;
    let mono: Vec<f32> = (0..a.frames).map(|i| (0..ch).map(|c| a.data[i * ch + c]).sum::<f32>() / ch as f32).collect();
    analyze(&mono, a.sr)
}

/// [`bass_pitch`] on mono samples at `sr`.
pub fn analyze(mono: &[f32], sr: u32) -> Option<BassPitch> {
    if sr == 0 || mono.is_empty() {
        return None;
    }
    // the body: from 80 ms after the loudest sample (within the first second), 400 ms long
    let head = mono.len().min(sr as usize);
    let (peak_i, peak) = mono[..head].iter().enumerate().fold((0, 0.0f32), |b, (i, &x)| if x.abs() > b.1 { (i, x.abs()) } else { b });
    if peak < 1e-4 {
        return None;
    }
    let start = (peak_i + sr as usize * 80 / 1000).min(mono.len());
    let end = (start + sr as usize * 400 / 1000).min(mono.len());
    // box-filter decimation to about 4 kHz (plenty for 25–400 Hz)
    let d = (sr / TARGET_SR).max(1) as usize;
    let x: Vec<f32> = mono[start..end].chunks(d).map(|c| c.iter().sum::<f32>() / c.len() as f32).collect();
    let fs = sr as f32 / d as f32;
    let (lag_min, lag_max) = ((fs / HI_HZ).floor().max(2.0) as usize, (fs / LO_HZ).ceil() as usize);
    // at least two periods of the lowest note; the curve is read one lag past lag_max (for the
    // peak test), so every product stays inside x up to lag_max + 1
    if x.len() < lag_max * 2 + 1 {
        return None;
    }
    let n = x.len() - lag_max - 1;
    let nsdf = |lag: usize| {
        let (mut r, mut e) = (0.0f64, 0.0f64);
        for i in 0..n {
            let (p, q) = (x[i] as f64, x[i + lag] as f64);
            r += p * q;
            e += p * p + q * q;
        }
        if e <= 1e-12 {
            0.0
        } else {
            (2.0 * r / e) as f32
        }
    };
    let v: Vec<f32> = (0..=lag_max + 1).map(|l| if l < lag_min { 0.0 } else { nsdf(l) }).collect();
    let best = v[lag_min..=lag_max].iter().cloned().fold(f32::MIN, f32::max);
    if best <= 0.2 {
        return None;
    }
    // the first local peak within 10 % of the best
    let lag = (lag_min..=lag_max).find(|&l| v[l] >= best * 0.9 && v[l] >= v[l - 1] && v[l] >= v[l + 1])?;
    // parabolic interpolation around the peak
    let (a0, b0, c0) = (v[lag - 1], v[lag], v[lag + 1]);
    let den = a0 - 2.0 * b0 + c0;
    let shift = if den.abs() > 1e-9 { (0.5 * (a0 - c0) / den).clamp(-0.5, 0.5) } else { 0.0 };
    let hz = fs / (lag as f32 + shift);
    Some(BassPitch { hz, midi: 69.0 + 12.0 * (hz / 440.0).log2(), confidence: b0.clamp(0.0, 1.0) })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// An 808-like hit: a fast drop from 3x the note into the note, a harmonic, a long decay.
    fn hit(hz: f32, sr: u32) -> Vec<f32> {
        let mut ph = 0.0f32;
        (0..sr as usize)
            .map(|i| {
                let t = i as f32 / sr as f32;
                let f = hz * (1.0 + 2.0 * (-t / 0.012).exp());
                ph += std::f32::consts::TAU * f / sr as f32;
                (ph.sin() + 0.4 * (2.0 * ph).sin()) * (-t / 0.6).exp()
            })
            .collect()
    }

    #[test]
    fn finds_low_808_notes() {
        for &(hz, sr) in &[(43.65f32, 44100u32), (32.7, 48000), (55.0, 44100), (98.0, 96000)] {
            let p = analyze(&hit(hz, sr), sr).expect("a note");
            let cents = 1200.0 * (p.hz / hz).log2();
            assert!(cents.abs() < 10.0, "{hz} Hz at {sr}: got {} Hz ({cents} cents)", p.hz);
            assert!(p.confidence > 0.8);
        }
    }

    #[test]
    fn silence_and_tiny_files_have_no_note() {
        assert_eq!(analyze(&vec![0.0; 44100], 44100), None);
        assert_eq!(analyze(&[0.5; 100], 44100), None);
    }

    /// A crash report: a sample cut short so the 400 ms body was 1604 decimated samples read one past
    /// its end. Every length around it must analyse without panicking.
    #[test]
    fn a_short_body_never_reads_past_its_end() {
        let sr = 44100;
        let full = hit(43.65, sr);
        let peak = full.iter().enumerate().fold((0, 0.0f32), |b, (i, &x)| if x.abs() > b.1 { (i, x.abs()) } else { b }).0;
        let start = peak + sr as usize * 80 / 1000;
        let d = (sr / TARGET_SR) as usize;
        for len in start + 1595 * d..start + 1612 * d {
            let _ = analyze(&full[..len.min(full.len())], sr);
        }
    }
}
