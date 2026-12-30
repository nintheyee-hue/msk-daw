//! The Hybrid instrument (Channel Rack channels of kind `hybrid`): a Synkopa Instruments
//! recording layered with the synth's oscillators in one voice, through one filter, one set of
//! envelopes and the synth's effects. The engine is the synth's ([`super::SynthInst`] with the
//! sample layer of [`super::voice::Layer`]); what is the Hybrid's own is here: its factory
//! presets, each naming the instrument it plays, and its part of the catalog.
//!
//! Every preset's `fx_out` was set by measurement, like the synth's (`hybrid_lab levels`, which
//! needs the instruments' recordings on disk).

use std::sync::LazyLock;

use serde::Serialize;

use super::params::{self, defaults, ix, Patch, HYBRID_BASE};
use crate::model::{HybridState, SynthState};

pub const CATEGORIES: &[&str] = &["Bells", "Keys", "Plucks", "Flutes", "Pads"];

pub struct Preset {
    pub name: &'static str,
    pub category: &'static str,
    /// The Synkopa Instruments instrument of the sample layer ([`crate::keys::CATALOG`] id).
    pub instrument: &'static str,
    pub patch: Patch,
}

// choices (see `params`)
const SINE: f32 = 0.0;
const TRI: f32 = 1.0;
const SAW: f32 = 2.0;
const SQUARE: f32 = 3.0;
const AIR: f32 = 5.0;
const DIGITAL: f32 = 6.0;
const LP24: f32 = 1.0;
const LADDER: f32 = 1.0;
const UNI3: f32 = 1.0;
const UNI5: f32 = 2.0;
const JUNO: f32 = 1.0;
const ENSEMBLE: f32 = 2.0;
const D_1_8: f32 = 2.0;
const D_1_8D: f32 = 3.0;
const D_1_4: f32 = 4.0;
// matrix sources and destinations
const MENV: f32 = 1.0;
const LFO1: f32 = 2.0;
const LFO2: f32 = 3.0;
const VEL: f32 = 4.0;
const MAC1: f32 = 9.0;
const MAC2: f32 = 10.0;
const PITCH: f32 = 0.0;
const L1: f32 = 5.0;
const CUT: f32 = 7.0;
const AMP: f32 = 12.0;
/// Pitch destinations: ±100 % = ±48 st.
const fn st(semis: f32) -> f32 {
    semis / 48.0 * 100.0
}
/// Cutoff destination: ±100 % = ±8 octaves.
const fn oct(o: f32) -> f32 {
    o / 8.0 * 100.0
}

type Slot = (f32, f32, f32);

fn pr(name: &'static str, category: &'static str, instrument: &'static str, kv: &[(usize, f32)], slots: &[Slot]) -> Preset {
    assert!(crate::keys::instrument(instrument).is_some(), "{name}: no instrument {instrument}");
    let mut patch = defaults();
    for (i, v) in HYBRID_BASE {
        patch[i] = v;
    }
    for &(i, v) in kv {
        patch[i] = v;
    }
    assert!(slots.len() <= params::SLOTS, "{name}: too many matrix slots");
    for (s, &(src, dst, amt)) in slots.iter().enumerate() {
        patch[ix::M1_SRC + 3 * s] = src;
        patch[ix::M1_DST + 3 * s] = dst;
        patch[ix::M1_AMT + 3 * s] = amt;
    }
    Preset { name, category, instrument, patch }
}

/// Each preset's output trim (`fx_out`, dB), set by measurement: `hybrid_lab levels` prints the
/// value that brings the preset's probe note to the loudness target (it needs the recordings; without
/// them `own_voices_keep_the_level` says how far a voice moved from the patch it is built on).
const TRIMS: &[(&str, f32)] = &[
    ("Prism Bell", 7.3),
    ("Shadow Chime", 0.8),
    ("Haze Vibes", 7.6),
    ("Felt Piano", 0.3),
    ("Tape Keys", 5.9),
    ("Glow Keys", 8.5),
    ("Sky Kalimba", 4.1),
    ("Deep Marimba", 5.5),
    ("Glass Harp", 10.9),
    ("Dusty Flute", 7.2),
    ("Whisper Pad", 3.5),
    ("Strings 80", 0.7),
    ("Piano Cloud", 5.2),
];

/// The presets' own voices, as `own.rs` holds them for the synth: (the patch it is built on, its name,
/// what it changes). A project keeps its channel's full patch, so older songs sound as they did.
const OWN: &[super::own::Own] = {
    use ix::*;
    &[
        (
            "Glass Bell",
            "Prism Bell",
            &[
                (O1_WAVE, TRI),
                (O1_LEVEL, 30.0),
                (O1_COARSE, 7.0),
                (AN_DRIFT, 45.0),
                (FLT_CUTOFF, 5200.0),
                (AMP_D, 1300.0),
                (FX_DELAY, 18.0),
                (FX_DTIME, D_1_8D),
                (FX_RSIZE, 4.4),
            ],
        ),
        (
            "Dark Chime",
            "Shadow Chime",
            &[
                (O1_WAVE, SINE),
                (O1_LEVEL, 30.0),
                (O1_COARSE, -12.0),
                (FLT_MODEL, LADDER),
                (FLT_CUTOFF, 1300.0),
                (FLT_DRIVE, 20.0),
                (AMP_D, 5200.0),
                (FX_CHORUS, 24.0),
                (FX_REVERB, 52.0),
            ],
        ),
        (
            "Vibe Haze",
            "Haze Vibes",
            &[
                (O1_WAVE, TRI),
                (O1_COARSE, 0.0),
                (O1_LEVEL, 34.0),
                (L1_RATE, 3.1),
                (FLT_CUTOFF, 2600.0),
                (FX_DRIVE, 16.0),
                (FX_CHORUS, 60.0),
                (FX_REVERB, 28.0),
            ],
        ),
        (
            "Felt Dream",
            "Felt Piano",
            &[
                (O1_WAVE, TRI),
                (O1_LEVEL, 12.0),
                (O1_COARSE, -12.0),
                (NOISE_LEVEL, 3.0),
                (AN_DRIFT, 40.0),
                (FLT_CUTOFF, 2300.0),
                (AMP_D, 3400.0),
                (FX_DRIVE, 14.0),
                (FX_REVERB, 26.0),
            ],
        ),
        (
            "Tape Piano",
            "Tape Keys",
            &[
                (O1_LEVEL, 10.0),
                (AN_DRIFT, 60.0),
                (FLT_CUTOFF, 2200.0),
                (FLT_HPF, 220.0),
                (L2_RATE, 0.35),
                (FX_DRIVE, 32.0),
                (FX_CHORUS, 34.0),
                (FX_DELAY, 10.0),
                (FX_DTIME, D_1_4),
            ],
        ),
        (
            "FM Glow",
            "Glow Keys",
            &[
                (O1_WAVE, SQUARE),
                (O1_LEVEL, 9.0),
                (UNI_DETUNE, 48.0),
                (FLT_MODEL, LADDER),
                (FLT_CUTOFF, 2500.0),
                (FLT_ENV, 2.4),
                (MOD_D, 480.0),
                (AMP_S, 20.0),
                (FX_REVERB, 24.0),
                (FX_DELAY, 12.0),
                (FX_DTIME, D_1_8D),
            ],
        ),
        (
            "Kalimba Sky",
            "Sky Kalimba",
            &[
                (O1_WAVE, SINE),
                (O1_LEVEL, 26.0),
                (O1_COARSE, 0.0),
                (FLT_CUTOFF, 3800.0),
                (AMP_D, 1000.0),
                (FX_DTIME, D_1_4),
                (FX_DFB, 42.0),
                (FX_CHORUS, 24.0),
                (FX_REVERB, 28.0),
            ],
        ),
        (
            "Marimba Sub",
            "Deep Marimba",
            &[
                (SUB_LEVEL, 30.0),
                (O1_LEVEL, 16.0),
                (FLT_MODEL, LADDER),
                (FLT_CUTOFF, 3200.0),
                (AMP_D, 520.0),
                (FX_DRIVE, 20.0),
                (FX_REVERB, 14.0),
            ],
        ),
        (
            "Harp Glass",
            "Glass Harp",
            &[
                (O1_SHAPE, 62.0),
                (O1_LEVEL, 20.0),
                (O1_COARSE, 0.0),
                (UNI_VOICES, UNI3),
                (UNI_DETUNE, 22.0),
                (FLT_CUTOFF, 7200.0),
                (AMP_D, 1900.0),
                (FX_DTIME, D_1_8D),
                (FX_CHORUS, 34.0),
                (FX_RSIZE, 4.0),
            ],
        ),
        (
            "Lo-Fi Flute",
            "Dusty Flute",
            &[
                (O1_WAVE, TRI),
                (O1_LEVEL, 12.0),
                (NOISE_LEVEL, 5.0),
                (AN_DRIFT, 65.0),
                (FLT_CUTOFF, 1900.0),
                (L1_RATE, 4.4),
                (L1_RISE, 600.0),
                (FX_DRIVE, 26.0),
                (FX_DTIME, D_1_4),
                (FX_REVERB, 34.0),
            ],
        ),
        (
            "Breath Pad",
            "Whisper Pad",
            &[
                (O1_LEVEL, 44.0),
                (UNI_DETUNE, 55.0),
                (FLT_CUTOFF, 1700.0),
                (FLT_HPF, 260.0),
                (AMP_A, 620.0),
                (AMP_R, 3000.0),
                (FX_DELAY, 16.0),
                (FX_DTIME, D_1_4),
                (FX_RSIZE, 5.0),
            ],
        ),
        (
            "String Machine",
            "Strings 80",
            &[
                (O1_WAVE, SQUARE),
                (O1_LEVEL, 20.0),
                (UNI_DETUNE, 42.0),
                (FLT_MODEL, LADDER),
                (FLT_CUTOFF, 2100.0),
                (FLT_HPF, 140.0),
                (AMP_A, 420.0),
                (AMP_R, 1500.0),
                (FX_REVERB, 44.0),
            ],
        ),
        (
            "Piano Pad",
            "Piano Cloud",
            &[
                (O1_WAVE, TRI),
                (O1_LEVEL, 26.0),
                (UNI_VOICES, UNI5),
                (UNI_DETUNE, 38.0),
                (FLT_CUTOFF, 1000.0),
                (AMP_A, 180.0),
                (AMP_S, 70.0),
                (FX_CHORUS, 44.0),
                (FX_DELAY, 14.0),
                (FX_DTIME, D_1_4),
                (FX_RSIZE, 5.2),
            ],
        ),
    ]
};

/// The name a preset goes by now.
pub fn current_name(name: &str) -> &str {
    OWN.iter().find(|(base, ..)| *base == name).map_or(name, |(_, own, _)| own)
}

/// Every factory preset, in menu order.
pub fn all() -> &'static [Preset] {
    static ALL: LazyLock<Vec<Preset>> = LazyLock::new(|| {
        let mut v = build();
        for p in v.iter_mut() {
            let (_, name, voice) = OWN.iter().find(|(base, ..)| *base == p.name).expect("every preset has its own voice");
            p.name = name;
            for &(i, v) in *voice {
                p.patch[i] = v;
            }
            let trim = TRIMS.iter().find(|(n, _)| *n == p.name).unwrap_or_else(|| panic!("{}: no trim", p.name)).1;
            p.patch[ix::FX_OUT] = trim;
        }
        v
    });
    &ALL
}

pub fn by_name(name: &str) -> Option<&'static Preset> {
    let name = current_name(name);
    all().iter().find(|p| p.name == name)
}

/// In every preset Macro 1 opens the filter and Macro 2 brings in more of the oscillator layer.
fn build() -> Vec<Preset> {
    use ix::*;
    vec![
        // ------------------------------------------------ bells
        // the glockenspiel played below its bars: dark, music-box like, over a quiet sine an octave down
        pr(
            "Glass Bell",
            "Bells",
            "glockenspiel",
            &[
                (SMP_OSCFADE, 30.0),
                (O1_WAVE, SINE),
                (O1_LEVEL, 24.0),
                (O1_COARSE, -12.0),
                (AN_DRIFT, 20.0),
                (FLT_CUTOFF, 3600.0),
                (FLT_HPF, 240.0),
                (AMP_A, 1.0),
                (AMP_D, 1900.0),
                (AMP_S, 0.0),
                (AMP_R, 900.0),
                (FX_CHORUS, 20.0),
                (FX_REVERB, 34.0),
                (FX_RSIZE, 2.8),
            ],
            &[(VEL, CUT, oct(1.2)), (MAC1, CUT, oct(2.5)), (MAC2, L1, 50.0)],
        ),
        pr(
            "Dark Chime",
            "Bells",
            "tubular-bells",
            &[
                (SMP_OSCFADE, 60.0),
                (O1_WAVE, TRI),
                (O1_LEVEL, 16.0),
                (AN_DRIFT, 30.0),
                (FLT_TYPE, LP24),
                (FLT_CUTOFF, 1900.0),
                (FLT_HPF, 180.0),
                (AMP_A, 8.0),
                (AMP_D, 3600.0),
                (AMP_S, 0.0),
                (AMP_R, 1800.0),
                (FX_DELAY, 12.0),
                (FX_DTIME, D_1_8D),
                (FX_REVERB, 44.0),
                (FX_RSIZE, 4.2),
            ],
            &[(VEL, CUT, oct(1.0)), (MAC1, CUT, oct(2.5)), (MAC2, L1, 45.0)],
        ),
        pr(
            "Vibe Haze",
            "Bells",
            "vibraphone",
            &[
                (SMP_OSCFADE, 60.0),
                (O1_WAVE, SINE),
                (O1_LEVEL, 26.0),
                (O1_COARSE, 12.0),
                (AN_DRIFT, 35.0),
                (AN_VAR, 20.0),
                (FLT_CUTOFF, 4200.0),
                (FLT_HPF, 160.0),
                (AMP_A, 2.0),
                (AMP_D, 2600.0),
                (AMP_S, 0.0),
                (AMP_R, 900.0),
                (L1_RATE, 5.2),
                (FX_CHORUS, 45.0),
                (FX_CMODE, JUNO),
                (FX_REVERB, 40.0),
                (FX_RSIZE, 3.0),
            ],
            &[(LFO1, AMP, 22.0), (VEL, CUT, oct(1.0)), (MAC1, CUT, oct(2.0)), (MAC2, L1, 45.0)],
        ),
        // ------------------------------------------------ keys
        pr(
            "Felt Dream",
            "Keys",
            "upright-piano",
            &[
                (SMP_OSCFADE, 120.0),
                (O1_WAVE, SINE),
                (O1_LEVEL, 20.0),
                (AN_DRIFT, 15.0),
                (FLT_CUTOFF, 1700.0),
                (FLT_KEY, 40.0),
                (FLT_HPF, 120.0),
                (AMP_A, 4.0),
                (AMP_D, 5000.0),
                (AMP_S, 0.0),
                (AMP_R, 600.0),
                (FX_CHORUS, 12.0),
                (FX_REVERB, 44.0),
                (FX_RSIZE, 3.6),
            ],
            &[(VEL, CUT, oct(2.0)), (MAC1, CUT, oct(2.5)), (MAC2, L1, 50.0)],
        ),
        // the grand through a worn tape: slow pitch wander, soft saturation, the top rolled off
        pr(
            "Tape Piano",
            "Keys",
            "grand-piano",
            &[
                (SMP_OSCFADE, 80.0),
                (AN_DRIFT, 35.0),
                (AN_VAR, 30.0),
                (FLT_CUTOFF, 3200.0),
                (FLT_HPF, 140.0),
                (AMP_A, 2.0),
                (AMP_D, 6000.0),
                (AMP_S, 0.0),
                (AMP_R, 450.0),
                (L2_RATE, 0.6),
                (FX_DRIVE, 18.0),
                (FX_CHORUS, 22.0),
                (FX_REVERB, 14.0),
                (O1_WAVE, TRI),
            ],
            &[(LFO2, PITCH, st(0.035)), (VEL, CUT, oct(1.0)), (MAC1, CUT, oct(2.0)), (MAC2, L1, 35.0)],
        ),
        pr(
            "FM Glow",
            "Keys",
            "fm-piano",
            &[
                (SMP_OSCFADE, 250.0),
                (O1_WAVE, SAW),
                (O1_LEVEL, 7.0),
                (UNI_VOICES, UNI3),
                (UNI_DETUNE, 30.0),
                (FLT_TYPE, LP24),
                (FLT_CUTOFF, 1800.0),
                (FLT_ENV, 1.5),
                (FLT_HPF, 110.0),
                (AMP_A, 2.0),
                (AMP_D, 4500.0),
                (AMP_S, 35.0),
                (AMP_R, 500.0),
                (MOD_D, 900.0),
                (FX_CHORUS, 50.0),
                (FX_CMODE, ENSEMBLE),
                (FX_REVERB, 32.0),
            ],
            &[(VEL, CUT, oct(1.0)), (MAC1, CUT, oct(2.5)), (MAC2, L1, 40.0)],
        ),
        // ------------------------------------------------ plucks
        pr(
            "Kalimba Sky",
            "Plucks",
            "kalimba",
            &[
                (SMP_OSCFADE, 25.0),
                (O1_WAVE, TRI),
                (O1_LEVEL, 12.0),
                (O1_COARSE, 12.0),
                (FLT_CUTOFF, 6000.0),
                (FLT_HPF, 220.0),
                (AMP_A, 1.0),
                (AMP_D, 1400.0),
                (AMP_S, 0.0),
                (AMP_R, 500.0),
                (FX_DELAY, 16.0),
                (FX_DTIME, D_1_8D),
                (FX_DFB, 30.0),
                (FX_REVERB, 36.0),
            ],
            &[(VEL, CUT, oct(1.0)), (MAC1, CUT, oct(1.5)), (MAC2, L1, 45.0)],
        ),
        pr(
            "Marimba Sub",
            "Plucks",
            "marimba",
            &[
                (SMP_OSCFADE, 15.0),
                (SUB_LEVEL, 18.0),
                (FLT_CUTOFF, 5000.0),
                (AMP_A, 1.0),
                (AMP_D, 700.0),
                (AMP_S, 0.0),
                (AMP_R, 250.0),
                (FX_DRIVE, 8.0),
                (FX_REVERB, 24.0),
                (FX_CHORUS, 10.0),
                (O1_WAVE, SINE),
            ],
            &[(VEL, CUT, oct(1.0)), (MAC1, CUT, oct(2.0)), (MAC2, L1, 40.0)],
        ),
        pr(
            "Harp Glass",
            "Plucks",
            "harp",
            &[
                (SMP_OSCFADE, 25.0),
                (O1_WAVE, DIGITAL),
                (O1_SHAPE, 30.0),
                (O1_LEVEL, 14.0),
                (O1_COARSE, 12.0),
                (FLT_CUTOFF, 5600.0),
                (FLT_HPF, 150.0),
                (AMP_A, 1.0),
                (AMP_D, 2600.0),
                (AMP_S, 0.0),
                (AMP_R, 900.0),
                (FX_CHORUS, 18.0),
                (FX_DELAY, 14.0),
                (FX_DTIME, D_1_8),
                (FX_REVERB, 38.0),
            ],
            &[(VEL, CUT, oct(1.0)), (MAC1, CUT, oct(1.5)), (MAC2, L1, 45.0)],
        ),
        // ------------------------------------------------ flutes
        // a breathy lead: vibrato that comes in on held notes, a slow tape wander, echoes
        pr(
            "Lo-Fi Flute",
            "Flutes",
            "flute",
            &[
                (SMP_OSCFADE, 80.0),
                // the flute's recordings are quiet next to a struck instrument's
                (SMP_LEVEL, 200.0),
                (NOISE_LEVEL, 2.0),
                (AN_DRIFT, 45.0),
                (FLT_CUTOFF, 2600.0),
                (FLT_HPF, 260.0),
                (AMP_A, 20.0),
                (AMP_D, 300.0),
                (AMP_S, 100.0),
                (AMP_R, 260.0),
                (L1_RATE, 5.3),
                (L1_RISE, 350.0),
                (L2_RATE, 0.5),
                (FX_DRIVE, 14.0),
                (FX_DELAY, 12.0),
                (FX_DTIME, D_1_8),
                (FX_DFB, 30.0),
                (FX_REVERB, 22.0),
                (O1_WAVE, SINE),
            ],
            &[(LFO1, PITCH, st(0.12)), (LFO2, PITCH, st(0.06)), (MAC1, CUT, oct(2.0)), (MAC2, L1, 35.0)],
        ),
        pr(
            "Breath Pad",
            "Flutes",
            "flute",
            &[
                (SMP_LEVEL, 80.0),
                (O1_WAVE, AIR),
                (O1_LEVEL, 30.0),
                (UNI_VOICES, UNI5),
                (UNI_DETUNE, 35.0),
                (FLT_CUTOFF, 2300.0),
                (FLT_HPF, 180.0),
                (AMP_A, 380.0),
                (AMP_D, 2000.0),
                (AMP_S, 80.0),
                (AMP_R, 2000.0),
                (FX_CHORUS, 40.0),
                (FX_CMODE, ENSEMBLE),
                (FX_REVERB, 48.0),
                (FX_RSIZE, 4.0),
            ],
            &[(MAC1, CUT, oct(2.5)), (MAC2, L1, 40.0)],
        ),
        // ------------------------------------------------ pads
        pr(
            "String Machine",
            "Pads",
            "strings",
            &[
                (SMP_LEVEL, 85.0),
                (O1_WAVE, SAW),
                (O1_LEVEL, 26.0),
                (UNI_VOICES, UNI5),
                (UNI_DETUNE, 28.0),
                (UNI_WIDTH, 80.0),
                (AN_DRIFT, 25.0),
                (FLT_TYPE, LP24),
                (FLT_CUTOFF, 2800.0),
                (FLT_HPF, 200.0),
                (AMP_A, 260.0),
                (AMP_D, 1500.0),
                (AMP_S, 100.0),
                (AMP_R, 900.0),
                (FX_CHORUS, 55.0),
                (FX_CMODE, ENSEMBLE),
                (FX_REVERB, 34.0),
            ],
            &[(MAC1, CUT, oct(2.0)), (MAC2, L1, 40.0)],
        ),
        // the grand's attack swelled away, a detuned saw holding the chord after the strings fade
        pr(
            "Piano Pad",
            "Pads",
            "grand-piano",
            &[
                (O1_WAVE, SAW),
                (O1_LEVEL, 14.0),
                (UNI_VOICES, UNI3),
                (UNI_DETUNE, 26.0),
                (FLT_TYPE, LP24),
                (FLT_CUTOFF, 1400.0),
                (FLT_ENV, 1.0),
                (FLT_HPF, 120.0),
                (AMP_A, 90.0),
                (AMP_D, 4000.0),
                (AMP_S, 55.0),
                (AMP_R, 1800.0),
                (MOD_A, 400.0),
                (MOD_D, 3000.0),
                (FX_CHORUS, 30.0),
                (FX_REVERB, 50.0),
                (FX_RSIZE, 4.5),
            ],
            &[(MENV, CUT, oct(0.5)), (MAC1, CUT, oct(2.5)), (MAC2, L1, 40.0)],
        ),
    ]
}

/// One factory preset as the UI and the CLI see it: its instrument and its complete parameter set.
#[derive(Clone, Debug, Serialize)]
pub struct HybridPreset {
    pub name: &'static str,
    pub category: &'static str,
    pub instrument: &'static str,
    pub params: std::collections::BTreeMap<&'static str, f64>,
}

/// The Hybrid's part of the catalog. Its parameters are the synth's (`Catalog.synth.sections`)
/// plus `layer`; `base` holds the values a Hybrid starts from where they differ from the synth's
/// defaults ([`HYBRID_BASE`]).
#[derive(Clone, Debug, Serialize)]
pub struct HybridCatalog {
    pub layer: params::SectionDef,
    pub base: std::collections::BTreeMap<&'static str, f64>,
    pub categories: &'static [&'static str],
    pub presets: Vec<HybridPreset>,
}

pub fn catalog() -> HybridCatalog {
    HybridCatalog {
        layer: params::layer_section(),
        base: HYBRID_BASE.iter().map(|&(i, v)| (params::PARAMS[i].id, v as f64)).collect(),
        categories: CATEGORIES,
        presets: all()
            .iter()
            .map(|p| HybridPreset {
                name: p.name,
                category: p.category,
                instrument: p.instrument,
                params: super::rounded_params(&p.patch, true).collect(),
            })
            .collect(),
    }
}

/// A Hybrid state holding preset `name`: its instrument and its full parameter set.
pub fn preset_state(name: &str) -> Option<HybridState> {
    let p = by_name(name)?;
    Some(HybridState {
        instrument: p.instrument.to_owned(),
        synth: SynthState {
            preset: Some(p.name.to_owned()),
            params: super::rounded_params(&p.patch, true).map(|(k, v)| (k.to_owned(), v)).collect(),
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keys::{bank_from, KeysBank};
    use crate::poly::{lab, SynthInst};
    use crate::sources::Audio;
    use crate::synth::Dest;

    /// A stand-in instrument: a dying tone with overtones, recorded at C4.
    fn stand_in() -> KeysBank {
        let sr = 44_100u32;
        let mut d = Vec::with_capacity(sr as usize * 8);
        for i in 0..sr * 4 {
            let t = i as f32 / sr as f32;
            let v: f32 = (1..=12)
                .map(|h| (std::f32::consts::TAU * 261.63 * h as f32 * t).sin() / h as f32 * (-t * (0.7 + 0.35 * h as f32)).exp())
                .sum();
            d.extend([v * 0.3, v * 0.3]);
        }
        bank_from("<region> sample=c lokey=0 hikey=127 pitch_keycenter=60", vec![("c", Audio::from_stereo(d, sr, 2))]).unwrap()
    }

    /// A preset's own voice changes its colour, not how loud it is beside the others: the trims were
    /// set with the real recordings, the change from the patch it is built on is checked here.
    #[test]
    fn own_voices_keep_the_level() {
        // the trims of the patches they are built on, measured with the recordings
        let base_trim = [5.8, -0.1, 7.6, 1.1, 5.9, 4.5, 4.1, 5.5, 8.5, 7.2, 3.5, 0.7, 5.7];
        assert_eq!(base_trim.len(), all().len());
        let bank = stand_in();
        let loud = |patch: &Patch| {
            let mut s = SynthInst::new(1, *patch, 44_100.0);
            s.note(0, 88_200, 60, 100.0 / 127.0, Dest::Click);
            let (mut l, mut r) = (vec![0f32; 176_400], vec![0f32; 176_400]);
            for (l, r) in l.chunks_mut(64).zip(r.chunks_mut(64)) {
                s.render_layered(l, r, 120.0, Some(&bank));
            }
            lab::loudness(&l, &r, 44_100.0).0
        };
        let mut off = vec![];
        for ((base, own), trim) in build().iter().zip(all()).zip(base_trim) {
            assert_eq!(current_name(base.name), own.name);
            let mut b = base.patch;
            b[ix::FX_OUT] = trim;
            let d = loud(&own.patch) - loud(&b);
            println!("{}: {d:+.1} dB", own.name);
            // (the stand-in is within about 3 dB of a real recording)
            if d.abs() > 3.0 {
                off.push(own.name);
            }
        }
        assert!(off.is_empty(), "{off:?}");
    }

    #[test]
    fn presets_are_complete_and_named_once() {
        let mut names: Vec<&str> = all().iter().map(|p| p.name).collect();
        names.sort();
        names.dedup();
        assert_eq!(names.len(), all().len(), "duplicate preset names");
        for p in all() {
            assert!(CATEGORIES.contains(&p.category), "{}: category {}", p.name, p.category);
            assert!(p.patch[ix::SMP_LEVEL] > 0.0, "{}: no sample layer", p.name);
            // a preset is a state the ops accept and that resolves back to its patch
            let s = preset_state(p.name).unwrap();
            let back = params::resolve_hybrid(&s);
            for (i, (a, b)) in back.iter().zip(p.patch.iter()).enumerate() {
                assert!((a - b).abs() < 1e-3 * b.abs().max(1.0), "{}: {} {a} != {b}", p.name, params::PARAMS[i].id);
            }
        }
        // every category has a preset
        for c in CATEGORIES {
            assert!(all().iter().any(|p| p.category == *c), "no preset in {c}");
        }
    }
}
