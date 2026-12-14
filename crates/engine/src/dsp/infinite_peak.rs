//! Infinite Peak Controller: Fruity Peak Controller's controls. It follows the level of the audio
//! on its insert (PEAK: base, volume −200..200 %, tension, decay) and runs an LFO (base, volume,
//! tension, shape, speed, phase), and drives any knob it is linked to with Peak, LFO or Peak + LFO.
//!
//! Linking rides on the controller links (MIDI learn): each Peak Controller is one of
//! [`SLOTS`] link channels, and every channel has three outputs that look like CC numbers
//! [`CC0`].. to the link system (Peak + LFO, Peak, LFO, in FL's order). A processor writes its
//! three values here at the end of every block; the audio thread's controller pass reads them on
//! the next block and moves the linked knobs (one block late, like FL's).
//!
//! FL ignores input below −50 dB; Mute (on by default) keeps the audio from passing through.

use std::sync::atomic::{AtomicU32, Ordering};

use crate::processor::{ParamBlock, ProcessCtx, Processor};

/// How many Peak Controllers can drive links at once (link channels 1..=SLOTS).
pub const SLOTS: usize = 6;
/// The first of the 3 × SLOTS controller numbers the outputs use (102..=119: MIDI leaves them undefined).
pub const CC0: u8 = 102;
const NONE: u32 = 0x7fc0_0000; // f32 NaN: no controller on this output

static OUT: [AtomicU32; SLOTS * 3] = [const { AtomicU32::new(NONE) }; SLOTS * 3];

/// The value 0..1 a Peak Controller output gives the link on `cc`, if one runs there.
pub fn value(cc: u8) -> Option<f32> {
    let i = cc.checked_sub(CC0)? as usize;
    let v = f32::from_bits(OUT.get(i)?.load(Ordering::Relaxed));
    (!v.is_nan()).then_some(v)
}
/// Whether `cc` is one of the Peak Controller outputs.
pub fn is_peak_cc(cc: u8) -> bool {
    (CC0..CC0 + (SLOTS * 3) as u8).contains(&cc)
}

/// Parameter order (catalog `IPEAK`).
pub mod peak_idx {
    pub const SLOT: usize = 0;
    pub const BASE: usize = 1;
    pub const VOL: usize = 2;
    pub const TENSION: usize = 3;
    pub const DECAY: usize = 4;
    pub const MUTE: usize = 5;
    pub const LBASE: usize = 6;
    pub const LVOL: usize = 7;
    pub const LTENSION: usize = 8;
    pub const SHAPE: usize = 9;
    pub const SPEED: usize = 10;
    pub const PHASE: usize = 11;
    pub const RAMP: usize = 12;
    pub const LSYNC: usize = 13;
    pub const LBEATS: usize = 14;
    pub const N: usize = 15;
}
use peak_idx as k;

/// Tension −100..100 % bends a 0..1 curve (positive holds it up longer, negative drops it faster).
fn bend(x: f32, tension: f32) -> f32 {
    let x = x.clamp(0.0, 1.0);
    x.powf(2f32.powf(-tension / 50.0))
}

pub struct InfPeak {
    p: [f32; k::N],
    sr: f32,
    env: f32,
    phase: f32,
    rnd: f32,
    seed: u32,
    smooth: [f32; 3],
    slot: Option<usize>,
}

impl Default for InfPeak {
    fn default() -> Self {
        let mut p = [0.0; k::N];
        p[k::SLOT] = 1.0;
        p[k::VOL] = 100.0;
        p[k::DECAY] = 200.0;
        p[k::MUTE] = 1.0;
        p[k::SPEED] = 1.0;
        p[k::LBEATS] = 4.0;
        Self { p, sr: 48000.0, env: 0.0, phase: 0.0, rnd: 0.5, seed: 0x9e37_79b9, smooth: [0.0; 3], slot: None }
    }
}

impl InfPeak {
    fn release_slot(&mut self) {
        if let Some(s) = self.slot.take() {
            for o in &OUT[s * 3..s * 3 + 3] {
                o.store(NONE, Ordering::Relaxed);
            }
        }
    }
    fn lfo(&mut self) -> f32 {
        let ph = (self.phase + self.p[k::PHASE] / 360.0).fract();
        match self.p[k::SHAPE].round() as i32 {
            1 => 1.0 - (2.0 * ph - 1.0).abs(), // triangle
            2 => {
                if ph < 0.5 {
                    1.0
                } else {
                    0.0
                }
            } // square
            3 => ph,                           // saw
            4 => self.rnd,                     // random (held for a cycle)
            _ => 0.5 - 0.5 * (ph * std::f32::consts::TAU).cos(), // sine
        }
    }
}

impl Drop for InfPeak {
    fn drop(&mut self) {
        self.release_slot();
    }
}

impl Processor for InfPeak {
    fn prepare(&mut self, sr: f32, _max: usize) {
        self.sr = sr.max(1.0);
    }
    fn set_params(&mut self, p: &ParamBlock) {
        self.p = std::array::from_fn(|i| p.values.get(i).copied().unwrap_or(self.p[i]));
        let want = (self.p[k::SLOT].round() as i64 - 1).clamp(0, SLOTS as i64 - 1) as usize;
        if self.slot != Some(want) {
            self.release_slot();
            self.slot = Some(want);
        }
    }
    fn process(&mut self, l: &mut [f32], r: &mut [f32], c: &ProcessCtx) {
        let n = l.len().min(r.len());
        if n == 0 {
            return;
        }
        // the input's peak this block (FL ignores what is under −50 dB)
        let mut pk = 0f32;
        for i in 0..n {
            pk = pk.max(l[i].abs()).max(r[i].abs());
        }
        if pk < 0.003_162 {
            pk = 0.0;
        }
        // instant attack, decay back to the base over the Decay time
        let decay_s = (self.p[k::DECAY] / 1000.0).max(0.001);
        let fall = (-(n as f32) / (self.sr * decay_s / 5.0)).exp();
        self.env = if pk > self.env { pk.min(1.0) } else { self.env * fall };
        let peak = (self.p[k::BASE] / 100.0 + self.p[k::VOL] / 100.0 * bend(self.env, self.p[k::TENSION])).clamp(0.0, 1.0);
        // the LFO: one step per block (the controller moves knobs, not audio)
        // tempo sync: one cycle every LFO-cycle beats, locked to the song position while it plays
        let beats = self.p[k::LBEATS].clamp(0.25, 32.0);
        let synced = self.p[k::LSYNC] >= 0.5 && c.bpm > 0.0;
        let hz = if synced { (c.bpm as f32 / 60.0) / beats } else { self.p[k::SPEED].clamp(0.01, 50.0) };
        let before = self.phase;
        self.phase = if synced && c.playing {
            ((c.beat / f64::from(beats)).rem_euclid(1.0)) as f32
        } else {
            (self.phase + hz * n as f32 / self.sr).fract()
        };
        if self.phase < before {
            self.seed ^= self.seed << 13;
            self.seed ^= self.seed >> 17;
            self.seed ^= self.seed << 5;
            self.rnd = (self.seed >> 8) as f32 / (1u32 << 24) as f32;
        }
        let w = self.lfo();
        let lfo = (self.p[k::LBASE] / 100.0 + self.p[k::LVOL] / 100.0 * bend(w, self.p[k::LTENSION])).clamp(0.0, 1.0);
        let both = (peak + lfo).clamp(0.0, 1.0);
        // Ramp smooths the outputs (no clicks on fast-moving knobs)
        let out = [both, peak, lfo];
        let a = if self.p[k::RAMP] >= 0.5 { 1.0 - (-(n as f32) / (self.sr * 0.02)).exp() } else { 1.0 };
        if let Some(s) = self.slot {
            for (j, v) in out.iter().enumerate() {
                self.smooth[j] += (v - self.smooth[j]) * a;
                OUT[s * 3 + j].store(self.smooth[j].to_bits(), Ordering::Relaxed);
            }
        }
        if self.p[k::MUTE] >= 0.5 {
            l[..n].fill(0.0);
            r[..n].fill(0.0);
        }
    }
    fn reset(&mut self) {
        self.env = 0.0;
        self.phase = 0.0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn block(p: &mut InfPeak, amp: f32) {
        let mut l = vec![amp; 256];
        let mut r = l.clone();
        p.process(&mut l, &mut r, &ProcessCtx { sample_rate: 48000.0, bpm: 120.0, beat: 0.0, playing: true });
        assert!(l.iter().all(|&x| x == 0.0), "mute is on by default");
    }

    #[test]
    fn follows_the_peak_and_falls_back() {
        let mut p = InfPeak::default();
        p.prepare(48000.0, 256);
        p.slot = Some(5);
        block(&mut p, 0.8);
        let up = value(CC0 + 16).unwrap();
        assert!((up - 0.8).abs() < 1e-3, "peak output {up}");
        for _ in 0..200 {
            block(&mut p, 0.0);
        }
        assert!(value(CC0 + 16).unwrap() < 0.01, "decays to the base");
        // quiet input (−60 dB) is ignored
        block(&mut p, 0.001);
        assert!(value(CC0 + 16).unwrap() < 0.01);
        drop(p);
        assert!(value(CC0 + 16).is_none(), "a removed controller drives nothing");
        assert!(is_peak_cc(CC0) && is_peak_cc(CC0 + 17) && !is_peak_cc(CC0 + 18));
    }

    #[test]
    fn negative_volume_ducks() {
        let mut p = InfPeak::default();
        p.prepare(48000.0, 256);
        p.p[k::BASE] = 100.0;
        p.p[k::VOL] = -100.0;
        p.slot = Some(4);
        block(&mut p, 0.0);
        assert!(value(CC0 + 13).unwrap() > 0.99);
        block(&mut p, 1.0);
        assert!(value(CC0 + 13).unwrap() < 0.01, "a hit pulls the output down");
    }
}
