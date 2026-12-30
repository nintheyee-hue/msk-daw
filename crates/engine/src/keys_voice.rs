//! The recorded instruments' own voices: what a recording goes through before the channel's knobs,
//! so an Infinite Harp is not the plain sample set every sampler plays. Three bands of EQ, a soft
//! stage of saturation and a second, slightly detuned take of the same note behind the first.
//!
//! A channel asks for it (`KeysState::own`, on for every new one). A song saved before there was one
//! has no such field and plays the recordings as they are, as it always did.

/// A bell: Hz, Q, dB.
type Bell = (f32, f32, f32);

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Voice {
    body: Bell,
    mid: Bell,
    /// A shelf over the highs: Hz, dB.
    air: (f32, f32),
    /// How far a loud note is pushed into the saturation.
    drive: f32,
    /// The second take: cents it is off, and its level.
    double: (f32, f32),
}

const fn v(body: Bell, mid: Bell, air: (f32, f32), drive: f32, double: (f32, f32)) -> Voice {
    Voice { body, mid, air, drive, double }
}

/// By catalog id. The grand piano has none: its own mapping (nine dynamics) is its voice.
const VOICES: &[(&str, Voice)] = &[
    ("upright-piano", v((220.0, 0.8, 3.0), (2600.0, 0.9, -4.5), (6000.0, -4.0), 2.2, (0.0, 0.0))),
    ("wurlitzer", v((180.0, 0.8, 2.5), (1400.0, 0.8, 3.5), (5000.0, -2.5), 4.0, (5.0, 0.28))),
    ("cp80", v((160.0, 0.7, 3.5), (900.0, 0.8, -3.5), (7000.0, -1.5), 2.6, (6.0, 0.32))),
    ("pianet", v((240.0, 0.8, 3.5), (2200.0, 0.9, 3.0), (6000.0, -3.5), 3.4, (0.0, 0.0))),
    ("fm-piano", v((200.0, 0.7, 2.5), (3200.0, 1.0, -5.0), (8000.0, 3.0), 1.8, (7.0, 0.38))),
    ("strings", v((260.0, 0.7, 3.0), (3000.0, 0.8, -4.0), (9000.0, 3.5), 1.6, (8.0, 0.42))),
    ("solo-violin", v((420.0, 0.9, 3.0), (3400.0, 1.0, -4.5), (9000.0, 2.5), 1.6, (4.0, 0.22))),
    ("harp", v((200.0, 0.8, 2.5), (1800.0, 0.9, -3.0), (7500.0, 4.5), 1.5, (5.0, 0.28))),
    ("flute", v((500.0, 0.8, 3.0), (2400.0, 0.9, -3.5), (7000.0, 4.0), 1.8, (5.0, 0.22))),
    ("hollow-body-guitar", v((190.0, 0.8, -2.5), (900.0, 0.8, 3.0), (5000.0, 3.5), 3.6, (6.0, 0.28))),
    ("jazz-guitar", v((170.0, 0.8, 3.5), (1500.0, 0.9, -3.5), (4500.0, -3.5), 2.8, (0.0, 0.0))),
    ("vibraphone", v((300.0, 0.8, 2.5), (2000.0, 0.9, -3.5), (8000.0, 3.5), 1.5, (6.0, 0.38))),
    ("marimba", v((160.0, 0.8, 3.5), (1200.0, 0.9, 2.5), (6000.0, -2.5), 2.2, (0.0, 0.0))),
    ("glockenspiel", v((900.0, 0.8, 3.5), (5200.0, 1.0, -4.5), (11000.0, 1.5), 1.5, (5.0, 0.32))),
    ("tubular-bells", v((200.0, 0.8, 3.5), (1700.0, 0.9, -3.5), (7000.0, 2.5), 1.6, (6.0, 0.32))),
    ("kalimba", v((280.0, 0.8, 3.5), (2600.0, 1.0, -3.0), (8000.0, 2.5), 2.4, (5.0, 0.28))),
];

pub fn of(instrument: &str) -> Option<&'static Voice> {
    VOICES.iter().find(|(id, _)| *id == instrument).map(|(_, v)| v)
}

/// Seconds the second take starts after the first.
const BEHIND: f64 = 0.013;

/// The peak of a note played as hard as most are: what the saturation takes from it is given back.
const TYPICAL: f32 = 0.35;

#[derive(Clone, Copy)]
struct Biquad([f32; 5]);

impl Biquad {
    fn bell((hz, q, db): Bell, sr: f32) -> Self {
        let (s, c) = (std::f32::consts::TAU * (hz / sr).min(0.45)).sin_cos();
        let (al, a) = (s / (2.0 * q), 10f32.powf(db / 40.0));
        let n = 1.0 / (1.0 + al / a);
        Self([(1.0 + al * a) * n, -2.0 * c * n, (1.0 - al * a) * n, -2.0 * c * n, (1.0 - al / a) * n])
    }
    fn shelf((hz, db): (f32, f32), sr: f32) -> Self {
        let (s, c) = (std::f32::consts::TAU * (hz / sr).min(0.45)).sin_cos();
        let a = 10f32.powf(db / 40.0);
        let al = s * std::f32::consts::FRAC_1_SQRT_2 * a.sqrt() * 2.0;
        let n = 1.0 / ((a + 1.0) - (a - 1.0) * c + al);
        Self([
            a * ((a + 1.0) + (a - 1.0) * c + al) * n,
            -2.0 * a * ((a - 1.0) + (a + 1.0) * c) * n,
            a * ((a + 1.0) + (a - 1.0) * c - al) * n,
            2.0 * ((a - 1.0) - (a + 1.0) * c) * n,
            ((a + 1.0) - (a - 1.0) * c - al) * n,
        ])
    }
    #[inline]
    fn run(&self, x: f32, z: &mut [f32; 2]) -> f32 {
        let [b0, b1, b2, a1, a2] = self.0;
        let y = b0 * x + z[0];
        z[0] = b1 * x - a1 * y + z[1];
        z[1] = b2 * x - a2 * y;
        y
    }
    /// |H|² at `hz`.
    fn power(&self, hz: f32, sr: f32) -> f32 {
        let w = std::f32::consts::TAU * hz / sr;
        let [b0, b1, b2, a1, a2] = self.0;
        let mag = |c0: f32, c1: f32, c2: f32| {
            let re = c0 + c1 * w.cos() + c2 * (2.0 * w).cos();
            let im = c1 * w.sin() + c2 * (2.0 * w).sin();
            re * re + im * im
        };
        mag(b0, b1, b2) / mag(1.0, a1, a2)
    }
}

/// A voice worked out for a sample rate (made off the audio thread, with the graph).
#[derive(Clone, Copy)]
pub struct Tone {
    eq: [Biquad; 3],
    gain: f32,
    drive: f32,
    makeup: f32,
    /// Playback rate of the second take over the first's, and its level.
    rate: f64,
    pub double: f32,
}

impl Tone {
    pub fn new(v: &Voice, sr: f32) -> Self {
        let eq = [Biquad::bell(v.body, sr), Biquad::bell(v.mid, sr), Biquad::shelf(v.air, sr)];
        // as loud as the plain recording: the EQ's mean power over 100 Hz .. 8 kHz, every octave alike
        let n = 64;
        let mean: f32 =
            (0..n).map(|i| 100.0 * 80f32.powf(i as f32 / (n - 1) as f32)).map(|f| eq.iter().map(|b| b.power(f, sr)).product::<f32>()).sum();
        let gain = 1.0 / (mean / n as f32 * (1.0 + v.double.1 * v.double.1)).sqrt();
        // and through the saturation: a sine at the typical peak keeps its power
        let (mut dry, mut wet) = (0.0, 0.0);
        for i in 0..64 {
            let x = TYPICAL * (std::f32::consts::TAU * (i as f32 + 0.5) / 64.0).sin();
            dry += x * x;
            wet += soft(x, v.drive).powi(2);
        }
        let makeup = (dry / wet).sqrt();
        Self { eq, gain, drive: v.drive, makeup, rate: 2f64.powf(v.double.0 as f64 / 1200.0), double: v.double.1 }
    }

    /// Where the second take is in the recording when the first, which began at `from`, is at `pos`.
    #[inline]
    pub fn behind(&self, pos: f64, from: f64, sr: f64) -> f64 {
        from + (pos - from) * self.rate - BEHIND * sr
    }

    /// One frame, left and right; `z` is the note's own filter memory.
    #[inline]
    pub fn run(&self, x: f32, y: f32, z: &mut [[f32; 2]; 6]) -> (f32, f32) {
        let (mut x, mut y) = (x * self.gain, y * self.gain);
        for (i, b) in self.eq.iter().enumerate() {
            x = b.run(x, &mut z[2 * i]);
            y = b.run(y, &mut z[2 * i + 1]);
        }
        (soft(x, self.drive) * self.makeup, soft(y, self.drive) * self.makeup)
    }
}

/// A tanh-like curve with a slope of one at rest, a little uneven for even harmonics.
#[inline]
fn soft(x: f32, d: f32) -> f32 {
    let u = (x * d * (1.0 + 0.12 * (x * d).clamp(-1.0, 1.0))).clamp(-3.0, 3.0);
    u * (27.0 + u * u) / (27.0 + 9.0 * u * u) / d
}

#[cfg(test)]
mod tests {
    use super::*;

    const SR: f32 = 48_000.0;

    fn sine(hz: f32, amp: f32) -> impl Iterator<Item = f32> {
        (0..24_000).map(move |i| amp * (std::f32::consts::TAU * hz * i as f32 / SR).sin())
    }
    fn level(t: &Tone, hz: f32, amp: f32) -> f32 {
        let mut z = [[0.0; 2]; 6];
        let out: Vec<f32> = sine(hz, amp).map(|x| t.run(x, x, &mut z).0).collect();
        let tail = &out[12_000..];
        20.0 * ((tail.iter().map(|v| v * v).sum::<f32>() / tail.len() as f32).sqrt() / (amp * std::f32::consts::FRAC_1_SQRT_2)).log10()
    }

    #[test]
    fn every_downloaded_instrument_has_a_voice_and_the_grand_keeps_its_own() {
        for i in crate::keys::CATALOG {
            assert_eq!(of(i.id).is_some(), i.id != "grand-piano", "{}", i.id);
        }
        assert_eq!(VOICES.len(), crate::keys::CATALOG.len() - 1);
    }

    #[test]
    fn a_voice_changes_the_tone_and_not_the_loudness() {
        for (id, v) in VOICES {
            let t = Tone::new(v, SR);
            let bands = |amp: f32| [120.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0].map(|f| level(&t, f, amp));
            // the tone: on a soft note, where the saturation leaves the EQ alone
            let soft = bands(0.03);
            let (lo, hi) = soft.iter().fold((f32::MAX, f32::MIN), |(a, b), &x| (a.min(x), b.max(x)));
            assert!(hi - lo > 3.0, "{id}: hardly a voice, {soft:?}");
            // the loudness: on a note as loud as most
            let mean =
                bands(TYPICAL).iter().map(|x| 10f32.powf(x / 10.0)).sum::<f32>() / soft.len() as f32 * (1.0 + v.double.1 * v.double.1);
            assert!(10.0 * mean.log10() < 1.5 && 10.0 * mean.log10() > -1.5, "{id}: {:.1} dB louder", 10.0 * mean.log10());
        }
    }

    #[test]
    fn it_never_blows_up_and_stays_finite_on_a_full_scale_note() {
        for (id, v) in VOICES {
            for sr in [44_100.0, 96_000.0] {
                let (t, mut z) = (Tone::new(v, sr), [[0.0; 2]; 6]);
                for x in sine(700.0, 1.0) {
                    let (l, r) = t.run(x, -x, &mut z);
                    assert!(l.is_finite() && r.is_finite() && l.abs() <= 1.0 && r.abs() <= 1.0, "{id}");
                }
            }
        }
    }
}
