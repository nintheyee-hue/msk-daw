//! Built-in effect types: parameter definitions and factory presets.
//!
//! The UI reads all of this through `fx_catalog`, so a parameter or preset
//! added here appears in the knobs, the preset menu and the CLI at once.

use std::collections::BTreeMap;

use serde::Serialize;

use crate::model::{BandType, EqBand, Fx, FxKind, Id};
use crate::processor::{BandParams, ParamBlock};

#[derive(Clone, Debug, Serialize)]
pub struct ParamDef {
    pub id: &'static str,
    pub label: &'static str,
    pub min: f64,
    pub max: f64,
    pub def: f64,
    /// "dB", "ms", "s", "%", ":1", "Hz"
    pub unit: &'static str,
    /// Knob travel is logarithmic.
    pub log: bool,
    /// Discrete choice (value = index): shown as buttons, not a knob.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub options: Option<&'static [&'static str]>,
}

const fn p(id: &'static str, label: &'static str, min: f64, max: f64, def: f64, unit: &'static str, log: bool) -> ParamDef {
    ParamDef { id, label, min, max, def, unit, log, options: None }
}

const fn choice(id: &'static str, label: &'static str, def: f64, options: &'static [&'static str]) -> ParamDef {
    ParamDef { id, label, min: 0.0, max: (options.len() - 1) as f64, def, unit: "", log: false, options: Some(options) }
}

pub fn params(kind: FxKind) -> &'static [ParamDef] {
    const EQ: &[ParamDef] = &[p("out", "Output", -18.0, 18.0, 0.0, "dB", false)];
    const COMP: &[ParamDef] = &[
        // Infinite Audios: Fruity Compressor's ranges (below 1:1 it expands), its knee types and
        // TCR ("Smart release"). Medium (6 dB) is the knee this compressor always had.
        p("thr", "Thresh", -60.0, 0.0, -18.0, "dB", false),
        p("ratio", "Ratio", 0.4, 30.0, 4.0, ":1", true),
        p("att", "Attack", 0.1, 400.0, 10.0, "ms", true),
        p("rel", "Release", 1.0, 4000.0, 150.0, "ms", true),
        p("gain", "Gain", -30.0, 30.0, 0.0, "dB", false),
        choice("det", "Detect", 0.0, &["Peak", "RMS"]),
        choice("knee", "Type", 1.0, &crate::dsp::COMP_KNEES),
        choice("tcr", "Smart release", 0.0, &["Off", "On"]),
    ];
    // order = dsp::saturator::idx
    const SAT: &[ParamDef] = &[
        choice("style", "Style", 0.0, &crate::dsp::saturator::STYLES),
        // knob → gain is quadratic: warmth to ~50 %, grit beyond (36 dB at 100 %)
        p("drive", "Drive", 0.0, 100.0, 40.0, "%", false),
        // +20 dB into the stage
        choice("punish", "Punish", 0.0, &["Off", "On"]),
        p("lowcut", "Low cut", 10.0, 1000.0, 10.0, "Hz", true),
        p("thump", "Thump", 0.0, 100.0, 0.0, "%", false),
        p("tone", "Tone", -100.0, 100.0, 0.0, "%", false),
        p("highcut", "High cut", 500.0, 20000.0, 20000.0, "Hz", true),
        choice("steep", "Steep", 0.0, &["Off", "On"]),
        choice("auto", "Auto gain", 1.0, &["Off", "On"]),
        p("mix", "Mix", 0.0, 100.0, 100.0, "%", false),
        p("out", "Output", -24.0, 12.0, 0.0, "dB", false),
        choice("hq", "Oversampling", 0.0, &["2×", "4×"]),
    ];
    // order = dsp::delay::idx. `time`/`fb`/`mix` keep the ids of the first delay (old projects
    // and their automation stay valid); `beats` is the synced time, `time` the free time in ms.
    const DELAY: &[ParamDef] = &[
        p("input", "Input", 0.0, 100.0, 100.0, "%", false),
        choice("sync", "Sync", 0.0, &crate::dsp::delay::SYNCS),
        p("beats", "Time", 1.0 / 48.0, 4.0, 0.75, "beat", true),
        p("time", "Time", 1.0, 2000.0, 375.0, "ms", true),
        choice("keep", "Keep pitch", 0.0, &["Off", "On"]),
        p("smooth", "Smoothing", 0.0, 100.0, 40.0, "%", false),
        p("offset", "Offset", -100.0, 100.0, 0.0, "%", false),
        p("pan", "Pan", -100.0, 100.0, -60.0, "%", false),
        choice("model", "Model", 1.0, &crate::dsp::delay::MODELS),
        p("spread", "Stereo", 0.0, 100.0, 100.0, "%", false),
        p("fb", "Feedback", 0.0, 125.0, 35.0, "%", false),
        choice("ftype", "Filter", 1.0, &crate::dsp::delay::FILTERS),
        p("cutoff", "Cutoff", 20.0, 20000.0, 6000.0, "Hz", true),
        p("res", "Resonance", 0.0, 100.0, 0.0, "%", false),
        p("srate", "Sample rate", 500.0, 48000.0, 48000.0, "Hz", true),
        p("bits", "Bits", 2.0, 24.0, 24.0, "bit", false),
        choice("dist", "Distortion", 1.0, &crate::dsp::delay::DISTS),
        p("level", "Threshold", -36.0, 0.0, 0.0, "dB", false),
        p("knee", "Knee", 0.0, 100.0, 50.0, "%", false),
        p("sym", "Symmetry", 0.0, 100.0, 0.0, "%", false),
        p("diff", "Diffusion", 0.0, 100.0, 0.0, "%", false),
        p("dspread", "Diff. spread", 0.0, 100.0, 50.0, "%", false),
        p("rate", "LFO rate", 0.05, 20.0, 0.5, "Hz", true),
        p("mtime", "Mod time", 0.0, 100.0, 0.0, "%", false),
        p("mcut", "Mod cutoff", 0.0, 100.0, 0.0, "%", false),
        p("mix", "Wet", 0.0, 100.0, 25.0, "%", false),
        p("tone", "Tone", -100.0, 100.0, 0.0, "%", false),
        p("dry", "Dry", 0.0, 100.0, 100.0, "%", false),
        // appended (not next to Wet) so saved projects and automation keep their slots
        p("duck", "Ducking", 0.0, 12.0, 0.0, "dB", false),
    ];
    // order = dsp::reverb_v2::idx; size/pre/tone/mix are the macros, the rest is "advanced"
    const REVERB: &[ParamDef] = &[
        p("size", "Decay", 0.2, crate::dsp::reverb_v2::MAX_DECAY as f64, 1.0, "s", true),
        p("pre", "Pre-delay", 0.0, 150.0, 25.0, "ms", false),
        p("lo", "Low cut", 20.0, 1000.0, 300.0, "Hz", true),
        p("hi", "High cut", 2000.0, 16000.0, 7000.0, "Hz", true),
        p("width", "Width", 0.0, 100.0, 100.0, "%", false),
        p("mix", "Mix", 0.0, 100.0, 15.0, "%", false),
        p("tone", "Tone", -100.0, 100.0, 0.0, "%", false),
        choice("space", "Space", 0.0, &["Plate", "Room", "Hall", "Ambience"]),
        p("duck", "Ducking", 0.0, 12.0, 0.0, "dB", false),
        p("early", "Early", 0.0, 100.0, 50.0, "%", false),
        p("bass", "Bass decay", 0.5, 1.5, 1.0, "×", false),
        p("mod", "Modulation", 0.0, 100.0, 50.0, "%", false),
    ];
    // order = dsp::limiter_v2::idx
    const LIMIT: &[ParamDef] = &[
        p("gain", "Gain", 0.0, 24.0, 0.0, "dB", false),
        p("ceil", "Ceiling", -12.0, 0.0, -1.0, "dBTP", false),
        p("rel", "Release", 10.0, 1000.0, 80.0, "ms", true),
        choice("auto", "Auto release", 1.0, &["Off", "On"]),
        p("look", "Lookahead", 1.0, 5.0, 3.0, "ms", false),
        p("link", "Stereo link", 0.0, 100.0, 100.0, "%", false),
        p("out", "Output", -12.0, 0.0, 0.0, "dB", false),
        p("gate", "Noise gate", -80.0, -20.0, -80.0, "dB", false),
    ];
    const FET: &[ParamDef] = &[
        p("input", "Input", 0.0, 36.0, 8.0, "dB", false),
        p("output", "Output", -24.0, 12.0, 0.0, "dB", false),
        choice("ratio", "Ratio", 0.0, &["4", "8", "12", "20", "All"]),
        p("attack", "Attack", 20.0, 800.0, 300.0, "µs", true),
        p("release", "Release", 50.0, 1100.0, 300.0, "ms", true),
        p("mix", "Mix", 0.0, 100.0, 100.0, "%", false),
    ];
    const DEESS: &[ParamDef] = &[
        p("thr", "Threshold", -60.0, 0.0, -32.0, "dB", false),
        p("range", "Range", 0.0, 24.0, 8.0, "dB", false),
        p("freq", "Freq", 2000.0, 16000.0, 6000.0, "Hz", true),
        choice("mode", "Mode", 0.0, &["Split", "Wide"]),
        p("look", "Lookahead", 0.0, 15.0, 5.0, "ms", false),
        choice("listen", "Listen", 0.0, &["Off", "S"]),
        // Relative: the threshold is on the high/low band energy ratio, independent of level
        choice("detect", "Detect", 0.0, &["Absolute", "Relative"]),
    ];
    const TUNE: &[ParamDef] = &[
        choice("key", "Key", 0.0, &["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]),
        choice(
            "scale",
            "Scale",
            0.0,
            &[
                "Chromatic",
                "Major",
                "Minor",
                "Maj pent",
                "Min pent",
                "Harm minor",
                "Blues",
                "Dorian",
                "Phrygian",
                "Phryg dom",
                "Lydian",
                "Mixolydian",
            ],
        ),
        p("retune", "Retune", 0.0, 400.0, 20.0, "ms", false),
        p("humanize", "Humanize", 0.0, 100.0, 0.0, "%", false),
        p("flex", "Flex", 0.0, 100.0, 0.0, "%", false),
        p("vibrato", "Vibrato", 0.0, 100.0, 0.0, "%", false),
        p("transpose", "Transpose", -12.0, 12.0, 0.0, "st", false),
        p("formant", "Formant", -12.0, 12.0, 0.0, "st", false),
        // like Auto-Tune's input type: the pitch search range, so a loud harmonic can't be taken for the note
        choice("voice", "Voice", 0.0, &["Auto", "Low male", "Male", "Female", "Soprano"]),
        // Infinite Tune: how much of the correction is applied (100 % = all of it)
        p("amount", "Amount", 0.0, 100.0, 100.0, "%", false),
        // holds the voice's pitch through short breathy or noisy moments so the shift doesn't warble
        choice("stabilizer", "Stabilizer", 0.0, &["Off", "Short", "Mid", "Long"]),
        // a second, slightly detuned and delayed copy of the tuned voice on the right side
        p("doubler", "Doubler", 0.0, 100.0, 0.0, "%", false),
        // less delay through the effect (for singing through it live); the tuning reacts a little later
        choice("lowlat", "Low latency", 0.0, &["Off", "On"]),
    ];
    const DENOISE: &[ParamDef] = &[
        p("reduction", "Reduction", 0.0, 40.0, 12.0, "dB", false),
        p("sens", "Sensitivity", 0.0, 100.0, 50.0, "%", false),
        p("smooth", "Smoothing", 0.0, 100.0, 50.0, "%", false),
        choice("learn", "Profile", 0.0, &["Adaptive", "Hold"]),
        choice("listen", "Listen", 0.0, &["Off", "Noise"]),
    ];
    const VOICE: &[ParamDef] = &[
        choice("mode", "Mode", 0.0, &["Transpose", "Quantize", "Robot"]),
        // Robot: the note the voice is locked to, in semitones from C4
        p("pitch", "Pitch", -12.0, 12.0, 0.0, "st", false),
        p("formant", "Formant", -12.0, 12.0, 0.0, "st", false),
        // formants follow the pitch shift, like a sample played faster or slower
        choice("link", "Link", 0.0, &["Off", "On"]),
        p("drive", "Drive", 0.0, 30.0, 0.0, "dB", false),
        p("out", "Output", -24.0, 12.0, 0.0, "dB", false),
    ];
    // order = rider::idx. Target/floor are what "Auto wokal" measures on the take; with
    // Auto target on, the rider estimates them while playing
    const RIDER: &[ParamDef] = &[
        p("amount", "Amount", 0.0, 100.0, 50.0, "%", false),
        p("phrase", "Phrase", 0.0, 100.0, 20.0, "%", false),
        p("up", "Max boost", 0.0, 12.0, 5.0, "dB", false),
        p("down", "Max cut", 0.0, 12.0, 6.0, "dB", false),
        choice("speed", "Speed", 0.0, &["Sung", "Rap"]),
        choice("auto", "Auto target", 1.0, &["Off", "On"]),
        p("target", "Target", -60.0, 0.0, -24.0, "dB", false),
        p("floor", "Noise floor", -100.0, -20.0, -70.0, "dB", false),
        // value = `rider::look`: 0 short, 1 long (old projects), 2 live. Live (no latency) by
        // default: Short (≈ 0.3 s) and Long (≈ 1–1.6 s) delay the whole mix through PDC; the
        // auto-vocal chain bakes the long rider into the audio instead (`Engine::bake_rider`)
        choice("look", "Look-ahead", 2.0, &["Krótki (+0,3 s opóźnienia)", "Długi (+1–1,6 s opóźnienia)", "Na żywo"]),
        p("out", "Output", -24.0, 24.0, 0.0, "dB", false),
        // below this word level the rider idles at 0 dB (breaths, bleed, room)
        p("gate", "Gate", -100.0, -10.0, -60.0, "dB", false),
    ];
    // order = dsp::halftime::idx
    const HALF: &[ParamDef] = &[
        choice("speed", "Speed", 1.0, &crate::dsp::halftime::SPEEDS),
        choice("loop", "Loop", 4.0, &crate::dsp::halftime::LOOPS),
        // < 0: Percussive → FX (fade before the window start), > 0: Sustain → Swell (after)
        p("smooth", "Smooth", -100.0, 100.0, 10.0, "%", false),
        p("lo", "Band low", 20.0, 20000.0, 20.0, "Hz", true),
        p("hi", "Band high", 20.0, 20000.0, 20000.0, "Hz", true),
        choice("solo", "Band solo", 0.0, &["Off", "On"]),
        p("mix", "Mix", 0.0, 100.0, 100.0, "%", false),
    ];
    // order = dsp::warp::idx. The slots themselves are `Fx::maps`.
    const WARP: &[ParamDef] = &[
        choice("tslot", "Time slot", 0.0, &crate::dsp::warp::SLOT_NAMES),
        choice("vslot", "Volume slot", 0.0, &crate::dsp::warp::SLOT_NAMES),
        choice("trig", "Trigger sync", 0.0, &crate::dsp::warp::TRIGS),
        choice("pos", "Position", 0.0, &crate::dsp::warp::POSITIONS),
        choice("oneshot", "One-shot", 0.0, &["Off", "On"]),
        choice("hold", "Hold", 0.0, &crate::dsp::warp::HOLDS),
        p("tmix", "Time mix", 0.0, 100.0, 100.0, "%", false),
        p("vmix", "Volume mix", 0.0, 100.0, 100.0, "%", false),
        p("att", "Attack", 0.0, 500.0, 0.0, "ms", false),
        p("rel", "Release", 0.0, 1000.0, 0.0, "ms", false),
        p("tns", "Tension", -100.0, 100.0, 0.0, "%", false),
        choice("click", "Click reduction", 1.0, &["Off", "On"]),
        choice("attack", "Attack protect", 1.0, &["Off", "On"]),
        choice("dc", "DC removal", 1.0, &["Off", "On"]),
    ];
    // order = dsp::modulation::chorus_idx
    const CHORUS: &[ParamDef] = &[
        choice("mode", "Mode", 0.0, &crate::dsp::modulation::CHORUS_MODES),
        choice("sync", "Rate", 0.0, &crate::dsp::modulation::SYNCS),
        p("rate", "Rate", 0.05, 10.0, 0.6, "Hz", true),
        choice("div", "Rate", 4.0, &crate::dsp::modulation::DIVS),
        p("depth", "Depth", 0.0, 100.0, 40.0, "%", false),
        p("delay", "Delay", 2.0, 40.0, 12.0, "ms", true),
        p("fb", "Feedback", -90.0, 90.0, 0.0, "%", false),
        p("width", "Width", 0.0, 200.0, 100.0, "%", false),
        p("hp", "Safe bass", 20.0, 1000.0, 20.0, "Hz", true),
        p("tone", "Tone", 1000.0, 20000.0, 20000.0, "Hz", true),
        p("mix", "Mix", 0.0, 100.0, 50.0, "%", false),
    ];
    // order = dsp::modulation::phaser_idx
    const PHASER: &[ParamDef] = &[
        choice("stages", "Stages", 1.0, &crate::dsp::modulation::STAGES),
        choice("sync", "Rate", 0.0, &crate::dsp::modulation::SYNCS),
        p("rate", "Rate", 0.02, 10.0, 0.4, "Hz", true),
        choice("div", "Rate", 4.0, &crate::dsp::modulation::DIVS),
        p("center", "Center", 100.0, 8000.0, 800.0, "Hz", true),
        p("depth", "Depth", 0.0, 100.0, 70.0, "%", false),
        p("fb", "Feedback", -95.0, 95.0, 30.0, "%", false),
        p("stereo", "Stereo", 0.0, 180.0, 90.0, "°", false),
        p("mix", "Mix", 0.0, 100.0, 50.0, "%", false),
    ];
    // order = dsp::gate::idx; the threshold and times are the first view, the side-chain
    // filters, detector and listen are "advanced"
    const GATE: &[ParamDef] = &[
        p("thr", "Thresh", -80.0, 0.0, -40.0, "dB", false),
        p("hyst", "Hysteresis", 0.0, 24.0, 4.0, "dB", false),
        // the top of the range (100) is a hard gate, shown as ∞
        p("ratio", "Ratio", 1.0, 100.0, 100.0, ":1", true),
        // the bottom of the range (−80) is silence, shown as −∞
        p("floor", "Floor", -80.0, 0.0, -80.0, "dB", false),
        p("att", "Attack", 0.1, 50.0, 1.0, "ms", true),
        p("hold", "Hold", 0.0, 500.0, 40.0, "ms", false),
        p("rel", "Release", 5.0, 2000.0, 120.0, "ms", true),
        choice("look", "Lookahead", 0.0, &crate::dsp::gate::LOOKS),
        choice("mode", "Mode", 0.0, &crate::dsp::gate::MODES),
        p("schp", "SC low cut", 20.0, 4000.0, 20.0, "Hz", true),
        p("sclp", "SC high cut", 200.0, 20000.0, 20000.0, "Hz", true),
        choice("det", "Detect", 0.0, &crate::dsp::gate::DETECT),
        choice("listen", "SC listen", 0.0, &["Off", "On"]),
    ];
    // order = dsp::filter::idx
    const FILTER: &[ParamDef] = &[
        choice("type", "Type", 1.0, &crate::dsp::filter::TYPES),
        p("cutoff", "Cutoff", 20.0, 20000.0, 1600.0, "Hz", true),
        p("res", "Resonance", 0.0, 100.0, 25.0, "%", false),
        choice("slope", "Slope", 1.0, &crate::dsp::filter::SLOPES),
        p("drive", "Drive", 0.0, 24.0, 0.0, "dB", false),
        // DJ: left low-pass, right high-pass, the centre passes the sound untouched
        p("dj", "Position", -100.0, 100.0, 0.0, "%", false),
        choice("sync", "Rate", 1.0, &crate::dsp::modulation::SYNCS),
        p("rate", "Rate", 0.05, 20.0, 1.0, "Hz", true),
        choice("div", "Rate", 2.0, &crate::dsp::modulation::DIVS),
        choice("shape", "Shape", 0.0, &crate::dsp::filter::SHAPES),
        p("lfo", "LFO depth", -5.0, 5.0, 0.0, "oct", false),
        p("stereo", "Stereo", 0.0, 180.0, 0.0, "°", false),
        p("env", "Env depth", -6.0, 6.0, 0.0, "oct", false),
        p("eatt", "Env attack", 1.0, 200.0, 10.0, "ms", true),
        p("erel", "Env release", 10.0, 1000.0, 150.0, "ms", true),
        choice("clip", "Soft clip", 1.0, &["Off", "On"]),
    ];
    // order = dsp::stereo::idx
    const STEREO: &[ParamDef] = &[
        p("width", "Width", 0.0, 200.0, 100.0, "%", false),
        p("spread", "Spread", 0.0, 100.0, 0.0, "%", false),
        choice("bass", "Bass mono", 0.0, &["Off", "On"]),
        p("bassf", "Mono below", 40.0, 500.0, 120.0, "Hz", true),
        p("gain", "Gain", -60.0, 24.0, 0.0, "dB", false),
        p("pan", "Pan", -100.0, 100.0, 0.0, "%", false),
        choice("invl", "Invert L", 0.0, &["Off", "On"]),
        choice("invr", "Invert R", 0.0, &["Off", "On"]),
        choice("swap", "Swap L/R", 0.0, &["Off", "On"]),
    ];
    // the Analyzer has no parameter that changes the sound: only how the window reads it
    const ANALYZER: &[ParamDef] = &[
        choice("target", "Target", 1.0, &["Off", "Streaming −14", "Loud −9", "Broadcast −23"]),
        choice("slope", "Slope", 2.0, &["0 dB", "3 dB", "4.5 dB"]),
    ];
    // order = dsp::multiband::idx
    const MULTIBAND: &[ParamDef] = &[
        p("depth", "Depth", 0.0, 100.0, 40.0, "%", false),
        p("time", "Time", 10.0, 1000.0, 100.0, "%", true),
        p("up", "Upward", 0.0, 200.0, 100.0, "%", false),
        p("down", "Downward", 0.0, 200.0, 100.0, "%", false),
        p("in", "In gain", -24.0, 24.0, 0.0, "dB", false),
        p("out", "Out gain", -24.0, 24.0, 0.0, "dB", false),
        p("xlo", "Low / mid", 30.0, 1000.0, 88.3, "Hz", true),
        p("xhi", "Mid / high", 500.0, 16000.0, 2500.0, "Hz", true),
        p("gl", "Low gain", -24.0, 24.0, 0.0, "dB", false),
        p("gm", "Mid gain", -24.0, 24.0, 0.0, "dB", false),
        p("gh", "High gain", -24.0, 24.0, 0.0, "dB", false),
        p("dl", "Low down thresh", -72.0, 0.0, -33.8, "dB", false),
        p("dm", "Mid down thresh", -72.0, 0.0, -30.3, "dB", false),
        p("dh", "High down thresh", -72.0, 0.0, -35.5, "dB", false),
        p("ul", "Low up thresh", -90.0, 0.0, -40.8, "dB", false),
        p("um", "Mid up thresh", -90.0, 0.0, -41.8, "dB", false),
        p("uh", "High up thresh", -90.0, 0.0, -40.8, "dB", false),
    ];
    // order = dsp::patina::idx. Each module's amount first, then its details; the master
    // section scales with Magnitude (`amount`) like the modules do
    const PATINA: &[ParamDef] = &[
        p("amount", "Magnitude", 0.0, 100.0, 100.0, "%", false),
        p("noise", "Noise", 0.0, 100.0, 0.0, "%", false),
        choice("ntype", "Noise type", 0.0, &crate::dsp::patina::NOISE_TYPES),
        p("ntone", "Noise tone", -100.0, 100.0, 0.0, "%", false),
        // < 0 Duck (the noise steps aside on loud passages), > 0 Follow (it rides the input)
        p("nfollow", "Follow", -100.0, 100.0, 0.0, "%", false),
        choice("nroute", "Noise route", 0.0, &crate::dsp::patina::ROUTES),
        p("wobble", "Wobble", 0.0, 100.0, 0.0, "%", false),
        p("wrate", "Wow rate", 0.1, 8.0, 0.6, "Hz", true),
        p("flutter", "Flutter", 0.0, 100.0, 25.0, "%", false),
        p("wstereo", "Wobble stereo", 0.0, 100.0, 0.0, "%", false),
        p("drive", "Drive", 0.0, 100.0, 0.0, "%", false),
        choice("dstyle", "Drive style", 0.0, &crate::dsp::patina::DRIVE_STYLES),
        p("dlow", "Band low", 20.0, 2000.0, 20.0, "Hz", true),
        p("dhigh", "Band high", 500.0, 20000.0, 20000.0, "Hz", true),
        p("digital", "Digital", 0.0, 100.0, 0.0, "%", false),
        p("srate", "Rate", 1000.0, 48000.0, 12000.0, "Hz", true),
        p("bits", "Bits", 2.0, 16.0, 12.0, "bit", false),
        p("dsmooth", "Smooth", 0.0, 100.0, 40.0, "%", false),
        p("wear", "Wear", 0.0, 100.0, 0.0, "%", false),
        choice("tape", "Tape", 0.0, &crate::dsp::patina::TAPES),
        p("drops", "Dropouts", 0.0, 100.0, 0.0, "%", false),
        choice("dstereo", "Dropouts stereo", 0.0, &["Mono", "Stereo"]),
        p("wander", "Wander", 0.0, 100.0, 30.0, "%", false),
        p("lowcut", "Low cut", 20.0, 1000.0, 20.0, "Hz", true),
        p("highcut", "High cut", 1000.0, 20000.0, 20000.0, "Hz", true),
        p("tone", "Tone", -100.0, 100.0, 0.0, "%", false),
        p("width", "Width", 0.0, 200.0, 100.0, "%", false),
        p("out", "Output", -24.0, 12.0, 0.0, "dB", false),
    ];
    // order = dsp::bloom::idx. Three stages (each with its mix; 0 = off), routing, four
    // macros (bipolar: 0 = the preset as designed), and the wet path's duck and cuts
    const BLOOM: &[ParamDef] = &[
        choice("route", "Routing", 0.0, &crate::dsp::bloom::ROUTES),
        p("gmix", "Grains", 0.0, 100.0, 100.0, "%", false),
        p("gsize", "Grain size", 10.0, 800.0, 240.0, "ms", true),
        p("gdens", "Density", 1.0, 48.0, 18.0, "/s", true),
        choice("gsync", "Grain sync", 0.0, &crate::dsp::bloom::G_SYNCS),
        p("gspray", "Spray", 0.0, 4.0, 0.45, "s", false),
        p("gpitch", "Grain pitch", -24.0, 24.0, 0.0, "st", false),
        choice("gpmode", "Pitch spray mode", 1.0, &crate::dsp::bloom::PMODES),
        p("gpspray", "Pitch spray", 0.0, 100.0, 35.0, "%", false),
        p("grev", "Reverse", 0.0, 100.0, 75.0, "%", false),
        p("gpan", "Pan spread", 0.0, 100.0, 85.0, "%", false),
        p("gfb", "Grain feedback", 0.0, 80.0, 35.0, "%", false),
        choice("ghold", "Hold", 0.0, &["Off", "On"]),
        p("rmix", "Resonate", 0.0, 100.0, 0.0, "%", false),
        choice("rkey", "Key", 0.0, &crate::dsp::bloom::KEYS),
        choice("rscale", "Scale", 0.0, &crate::dsp::bloom::SCALES),
        choice("rvoice", "Voicing", 1.0, &crate::dsp::bloom::VOICINGS),
        p("rdecay", "Decay", 0.02, 12.0, 1.5, "s", true),
        p("rbright", "Brightness", 0.0, 100.0, 50.0, "%", false),
        p("rinharm", "Inharmonicity", 0.0, 100.0, 0.0, "%", false),
        p("smix", "Shimmer", 0.0, 100.0, 40.0, "%", false),
        choice("spitch", "Interval", 0.0, &crate::dsp::bloom::S_PITCHES),
        p("samt", "Shift", 0.0, 100.0, 0.0, "%", false),
        p("sfb", "Feedback", 0.0, 98.0, 75.0, "%", false),
        p("sdiff", "Diffusion", 0.0, 100.0, 90.0, "%", false),
        p("stime", "Time", 15.0, 1500.0, 180.0, "ms", true),
        choice("ssync", "Time sync", 0.0, &crate::dsp::bloom::S_SYNCS),
        p("sdamp", "Damping", 800.0, 16000.0, 3500.0, "Hz", true),
        p("density", "Density", -100.0, 100.0, 0.0, "%", false),
        p("pitch", "Pitch", -100.0, 100.0, 0.0, "%", false),
        p("motion", "Motion", -100.0, 100.0, 0.0, "%", false),
        p("space", "Space", -100.0, 100.0, 0.0, "%", false),
        p("duck", "Duck", 0.0, 100.0, 0.0, "%", false),
        p("lowcut", "Low cut", 20.0, 1000.0, 140.0, "Hz", true),
        p("highcut", "High cut", 1000.0, 20000.0, 20000.0, "Hz", true),
        choice("lrate", "Pulse rate", 0.0, &crate::dsp::bloom::L_RATES),
        choice("lshape", "Pulse shape", 0.0, &crate::dsp::bloom::L_SHAPES),
        p("ldepth", "Pulse depth", 0.0, 100.0, 50.0, "%", false),
        choice("ltarget", "Pulse target", 0.0, &crate::dsp::bloom::L_TARGETS),
        p("fcut", "Filter", 200.0, 20000.0, 20000.0, "Hz", true),
        p("fres", "Resonance", 0.0, 100.0, 0.0, "%", false),
        p("drive", "Drive", 0.0, 100.0, 0.0, "%", false),
    ];
    // order = dsp::master::idx
    const MASTER: &[ParamDef] = &[
        choice("target", "Target", 1.0, &crate::dsp::master::TARGET_NAMES),
        p("drive", "Loudness", 0.0, 24.0, 0.0, "dB", false),
        p("ceil", "Ceiling", -6.0, 0.0, -1.0, "dBTP", false),
        p("tone", "Tone", 0.0, 100.0, 100.0, "%", false),
        p("sub", "Sub", -6.0, 6.0, 0.0, "dB", false),
        p("low", "Low", -6.0, 6.0, 0.0, "dB", false),
        p("mid", "Mid", -6.0, 6.0, 0.0, "dB", false),
        p("pres", "Presence", -6.0, 6.0, 0.0, "dB", false),
        p("air", "Air", -6.0, 6.0, 0.0, "dB", false),
        p("xlo", "Low / mid", 40.0, 500.0, 120.0, "Hz", true),
        p("xhi", "Mid / high", 1000.0, 8000.0, 2800.0, "Hz", true),
        p("tl", "Low thresh", -40.0, 0.0, 0.0, "dB", false),
        p("tm", "Mid thresh", -40.0, 0.0, 0.0, "dB", false),
        p("th", "High thresh", -40.0, 0.0, 0.0, "dB", false),
        p("ratio", "Ratio", 1.0, 4.0, 2.0, ":1", false),
        p("wl", "Low width", 0.0, 150.0, 100.0, "%", false),
        p("wm", "Mid width", 0.0, 150.0, 100.0, "%", false),
        p("wh", "High width", 0.0, 150.0, 100.0, "%", false),
        p("clip", "Clip", 0.0, 100.0, 0.0, "%", false),
        choice("match", "Level match", 0.0, &["Off", "On"]),
        p("gl", "Low level", -12.0, 12.0, 0.0, "dB", false),
        p("gm", "Mid level", -12.0, 12.0, 0.0, "dB", false),
        p("gh", "High level", -12.0, 12.0, 0.0, "dB", false),
        p("gt", "Glue time", 25.0, 400.0, 100.0, "%", true),
    ];
    // order = dsp::infinite::limit_idx (Fruity Limiter's controls)
    const ILIMIT: &[ParamDef] = &[
        p("gain", "Gain", -12.0, 24.0, 0.0, "dB", false),
        p("sat", "Saturation", -12.0, 0.0, 0.0, "dB", false),
        p("ceil", "Ceiling", -24.0, 12.0, 0.0, "dB", false),
        p("latt", "Attack", 0.0, 10.0, 1.0, "ms", false),
        p("lrel", "Release", 1.0, 1000.0, 80.0, "ms", true),
        p("lsus", "Sustain", 0.0, 1000.0, 0.0, "ms", false),
        p("lacurve", "Attack curve", 1.0, 8.0, 3.0, "", false),
        p("lrcurve", "Release curve", 1.0, 8.0, 3.0, "", false),
        p("thr", "Threshold", -60.0, 0.0, 0.0, "dB", false),
        p("knee", "Knee", 0.0, 100.0, 0.0, "%", false),
        // below 1:1 it expands: what is over the threshold gets louder
        p("ratio", "Ratio", 0.5, 30.0, 1.0, ":1", true),
        p("catt", "Comp attack", 0.1, 200.0, 10.0, "ms", true),
        p("crel", "Comp release", 5.0, 2000.0, 100.0, "ms", true),
        p("csus", "Comp sustain", 0.0, 1000.0, 0.0, "ms", false),
        p("ccurve", "Comp curve", 1.0, 8.0, 3.0, "", false),
        p("ggain", "Gate gain", 0.0, 100.0, 100.0, "%", false),
        p("gthr", "Gate threshold", -80.0, 0.0, -80.0, "dB", false),
        p("grel", "Gate release", 1.0, 2000.0, 50.0, "ms", true),
        choice("tab", "Page", 0.0, &["Limit", "Comp"]),
    ];
    // order = dsp::infinite::rev_idx (Fruity Reeverb 2's controls)
    const IREVERB: &[ParamDef] = &[
        choice("side", "Mid / side", 0.0, &["Mid", "Side"]),
        p("hcut", "High cut", 1000.0, 20000.0, 20000.0, "Hz", true),
        p("lcut", "Low cut", 20.0, 2000.0, 20.0, "Hz", true),
        p("delay", "Pre-delay", 0.0, 300.0, 20.0, "ms", false),
        choice("tempo", "Tempo", 0.0, &["Off", "On"]),
        p("size", "Size", 0.0, 100.0, 50.0, "", false),
        p("diff", "Diffusion", 0.0, 100.0, 100.0, "%", false),
        p("mod", "Modulation", 0.0, 100.0, 20.0, "%", false),
        p("speed", "Mod speed", 0.05, 5.0, 0.6, "Hz", true),
        p("bass", "Bass", 0.2, 3.0, 1.0, "×", false),
        p("cross", "Crossover", 50.0, 1000.0, 200.0, "Hz", true),
        p("dec", "Decay", 0.1, 20.0, 2.5, "s", true),
        p("damp", "Damping", 1000.0, 20000.0, 8000.0, "Hz", true),
        p("dry", "Dry", 0.0, 100.0, 100.0, "%", false),
        p("er", "Early", 0.0, 100.0, 30.0, "%", false),
        p("wet", "Wet", 0.0, 100.0, 25.0, "%", false),
        p("sep", "Separation", 0.0, 100.0, 100.0, "%", false),
    ];
    const IMAX: &[ParamDef] = &[
        p("amount", "Amount", 0.0, 100.0, 50.0, "%", false),
        choice("mode", "Mode", 0.0, &["A", "B", "C", "D"]),
        choice("match", "Level match", 0.0, &["Off", "On"]),
    ];
    // order = dsp::infinite_dist::blood_idx (Fruity Blood Overdrive's controls)
    const IBLOOD: &[ParamDef] = &[
        p("preband", "Pre band", 0.0, 100.0, 0.0, "%", false),
        p("color", "Color", 0.0, 100.0, 50.0, "%", false),
        p("preamp", "Pre amp", 0.0, 100.0, 0.0, "%", false),
        choice("x100", "x100", 0.0, &["Off", "On"]),
        p("postfilter", "Post filter", 0.0, 100.0, 0.0, "%", false),
        p("postgain", "Post gain", 0.0, 100.0, 100.0, "%", false),
    ];
    // order = dsp::infinite_dist::fdist_idx (Fruity Fast Dist's controls)
    const IFDIST: &[ParamDef] = &[
        p("pre", "Pre", 50.0, 150.0, 100.0, "%", false),
        p("thres", "Threshold", 1.0, 10.0, 10.0, "", false),
        choice("kind", "Type", 0.0, &["A", "B"]),
        p("mix", "Mix", 0.0, 100.0, 100.0, "%", false),
        p("post", "Post", 0.0, 100.0, 100.0, "%", false),
    ];
    // order = dsp::infinite_peak::peak_idx (Fruity Peak Controller's controls + the link channel)
    const IPEAK: &[ParamDef] = &[
        p("slot", "Link channel", 1.0, 6.0, 1.0, "", false),
        p("base", "Peak base", 0.0, 100.0, 0.0, "%", false),
        p("vol", "Peak volume", -200.0, 200.0, 100.0, "%", false),
        p("tension", "Peak tension", -100.0, 100.0, 0.0, "%", false),
        p("decay", "Decay", 1.0, 2000.0, 200.0, "ms", true),
        choice("mute", "Mute", 1.0, &["Off", "On"]),
        p("lbase", "LFO base", 0.0, 100.0, 0.0, "%", false),
        p("lvol", "LFO volume", -100.0, 100.0, 0.0, "%", false),
        p("ltension", "LFO tension", -100.0, 100.0, 0.0, "%", false),
        choice("shape", "LFO shape", 0.0, &["Sine", "Triangle", "Square", "Saw", "Random"]),
        p("speed", "LFO speed", 0.01, 20.0, 1.0, "Hz", true),
        p("phase", "LFO phase", 0.0, 360.0, 0.0, "°", false),
        choice("ramp", "Ramp", 0.0, &["Off", "On"]),
        // the LFO locked to the song's tempo: one cycle every `lbeats` beats, in step with the bar
        choice("lsync", "LFO tempo sync", 0.0, &["Off", "On"]),
        p("lbeats", "LFO cycle", 0.25, 32.0, 4.0, "beats", true),
    ];
    // order = dsp::infinite_dist::ws_idx (Fruity WaveShaper's controls; the curve is the effect's map)
    const IWSHAPE: &[ParamDef] = &[
        p("pre", "Pre", -24.0, 24.0, 0.0, "dB", false),
        p("mix", "Mix", 0.0, 100.0, 100.0, "%", false),
        p("post", "Post", -24.0, 24.0, 0.0, "dB", false),
        choice("bipolar", "Mode", 0.0, &["Unipolar", "Bipolar"]),
        choice("os", "Oversample", 2.0, &["Off", "2x", "4x", "8x", "16x"]),
        choice("center", "Center", 1.0, &["Off", "On"]),
    ];
    const ICLIP: &[ParamDef] = &[
        p("thres", "Threshold", -24.0, 0.0, -6.0, "dB", false),
        p("post", "Post gain", -24.0, 12.0, 0.0, "dB", false),
        choice("hard", "Knee", 0.0, &["Soft", "Hard"]),
    ];
    // order = dsp::infinite_shaper::shaper_idx (Fruity Stereo Shaper's controls)
    const ISHAPER: &[ParamDef] = &[
        p("ll", "Left", -200.0, 200.0, 100.0, "%", false),
        p("rl", "Right on left", -200.0, 200.0, 0.0, "%", false),
        p("lr", "Left on right", -200.0, 200.0, 0.0, "%", false),
        p("rr", "Right", -200.0, 200.0, 100.0, "%", false),
        p("delay", "Delay", -20.0, 20.0, 0.0, "ms", false),
        choice("pre", "Delay", 0.0, &["Pre", "Post"]),
        choice("phase", "Phase", 0.0, &["Normal", "Invert left", "Invert right"]),
        p("mix", "Mix", 0.0, 100.0, 100.0, "%", false),
        p("gain", "Gain", -24.0, 12.0, 0.0, "dB", false),
    ];
    // order = dsp::infinite_fx2::squeeze_idx (Fruity Squeeze's controls)
    const ISQUEEZE: &[ParamDef] = &[
        p("square", "Squarize", 0.0, 100.0, 0.0, "%", false),
        p("preserve", "Preserve", 0.0, 1000.0, 0.0, "ms", false),
        p("impact", "Impact", 0.0, 1000.0, 0.0, "ms", false),
        choice("relation", "Relation", 0.0, &["None", "Equal", "Double", "Half"]),
        p("amount", "Amount", 0.0, 100.0, 0.0, "%", false),
        p("freq", "Filter freq", 20.0, 20000.0, 20000.0, "Hz", true),
        p("res", "Resonance", 0.0, 100.0, 0.0, "%", false),
        choice("post", "Filter", 1.0, &["Pre", "Post"]),
        p("mix", "Mix", 0.0, 100.0, 100.0, "%", false),
        p("gain", "Gain", -24.0, 12.0, 0.0, "dB", false),
    ];
    // order = dsp::infinite_fx2::vocoder_idx (Fruity Vocoder's controls)
    // order = dsp::infinite_maximus::maximus_idx (FL Maximus's controls): crossovers, LMH mix, then the
    // Low, Mid, High and Master strips (the bands start Off, the Master On)
    const IMAXIMUS: &[ParamDef] = &[
        p("lowf", "Low freq", 20.0, 2000.0, 120.0, "Hz", true),
        p("highf", "High freq", 500.0, 16000.0, 5000.0, "Hz", true),
        p("lmhmix", "LMH mix", 0.0, 100.0, 100.0, "%", false),
        choice("lo_mode", "Low", 3.0, &["On", "Comp off", "Muted", "Off"]),
        p("lo_pre", "Low pre", -24.0, 24.0, 0.0, "dB", false),
        p("lo_post", "Low post", -24.0, 24.0, 0.0, "dB", false),
        p("lo_thres", "Low threshold", -60.0, 0.0, 0.0, "dB", false),
        p("lo_ceil", "Low ceiling", -24.0, 0.0, 0.0, "dB", false),
        p("lo_att", "Low attack", 0.1, 100.0, 1.0, "ms", true),
        p("lo_rel", "Low release", 5.0, 2000.0, 100.0, "ms", true),
        choice("mid_mode", "Mid", 3.0, &["On", "Comp off", "Muted", "Off"]),
        p("mid_pre", "Mid pre", -24.0, 24.0, 0.0, "dB", false),
        p("mid_post", "Mid post", -24.0, 24.0, 0.0, "dB", false),
        p("mid_thres", "Mid threshold", -60.0, 0.0, 0.0, "dB", false),
        p("mid_ceil", "Mid ceiling", -24.0, 0.0, 0.0, "dB", false),
        p("mid_att", "Mid attack", 0.1, 100.0, 1.0, "ms", true),
        p("mid_rel", "Mid release", 5.0, 2000.0, 100.0, "ms", true),
        choice("hi_mode", "High", 3.0, &["On", "Comp off", "Muted", "Off"]),
        p("hi_pre", "High pre", -24.0, 24.0, 0.0, "dB", false),
        p("hi_post", "High post", -24.0, 24.0, 0.0, "dB", false),
        p("hi_thres", "High threshold", -60.0, 0.0, 0.0, "dB", false),
        p("hi_ceil", "High ceiling", -24.0, 0.0, 0.0, "dB", false),
        p("hi_att", "High attack", 0.1, 100.0, 1.0, "ms", true),
        p("hi_rel", "High release", 5.0, 2000.0, 100.0, "ms", true),
        choice("m_mode", "Master", 0.0, &["On", "Comp off", "Muted", "Off"]),
        p("m_pre", "Master pre", -24.0, 24.0, 0.0, "dB", false),
        p("m_post", "Master post", -24.0, 24.0, 0.0, "dB", false),
        p("m_thres", "Master threshold", -60.0, 0.0, 0.0, "dB", false),
        p("m_ceil", "Master ceiling", -24.0, 0.0, 0.0, "dB", false),
        p("m_att", "Master attack", 0.1, 100.0, 1.0, "ms", true),
        p("m_rel", "Master release", 5.0, 2000.0, 100.0, "ms", true),
    ];
    const IVOCODER: &[ParamDef] = &[
        p("bands", "Bands", 4.0, 128.0, 32.0, "", false),
        p("min", "Min", 20.0, 2000.0, 80.0, "Hz", true),
        p("max", "Max", 1000.0, 20000.0, 12000.0, "Hz", true),
        p("formant", "Formant", -12.0, 12.0, 0.0, "st", false),
        p("bw", "Bandwidth", 10.0, 300.0, 100.0, "%", true),
        choice("order", "Filter", 1.0, &["2nd order", "4th order"]),
        p("att", "Attack", 0.1, 100.0, 2.0, "ms", true),
        p("dec", "Decay", 1.0, 1000.0, 40.0, "ms", true),
        choice("swap", "Inputs", 0.0, &["L voice · R carrier", "L carrier · R voice"]),
        p("mod", "Voice level", 0.0, 100.0, 0.0, "%", false),
        p("car", "Carrier level", 0.0, 100.0, 0.0, "%", false),
        p("wet", "Vocoded", 0.0, 100.0, 100.0, "%", false),
        p("gain", "Gain", -24.0, 12.0, 0.0, "dB", false),
    ];
    // order = dsp::infinite::flang_idx (Fruity Flangus's controls)
    const IFLANG: &[ParamDef] = &[
        p("ord", "Order", 1.0, 16.0, 4.0, "", false),
        p("depth", "Depth", 0.0, 100.0, 40.0, "%", false),
        p("spd", "Speed", 0.01, 10.0, 0.5, "Hz", true),
        p("del", "Delay", 0.1, 40.0, 5.0, "ms", true),
        p("sprd", "Spread", 0.0, 100.0, 60.0, "%", false),
        p("cross", "Stereo cross", -100.0, 100.0, 0.0, "%", false),
        p("dry", "Dry", -100.0, 100.0, 70.0, "%", false),
        p("wet", "Wet", -100.0, 100.0, 70.0, "%", false),
    ];
    // order = dsp::infinite::mb_idx (Fruity Multiband Compressor's controls)
    const IMB: &[ParamDef] = &[
        p("gain", "Input gain", -24.0, 24.0, 0.0, "dB", false),
        choice("limit", "Limiter", 1.0, &["Off", "On"]),
        p("xlh", "Low band top", 20.0, 20000.0, 200.0, "Hz", true),
        p("xml", "Mid band bottom", 20.0, 20000.0, 200.0, "Hz", true),
        p("xmh", "Mid band top", 20.0, 20000.0, 3000.0, "Hz", true),
        p("xhl", "High band bottom", 20.0, 20000.0, 3000.0, "Hz", true),
        choice("lstate", "Low state", 0.0, &["Active", "Muted", "Bypass"]),
        p("lthr", "Low threshold", -60.0, 0.0, 0.0, "dB", false),
        p("lratio", "Low ratio", 1.0, 100.0, 2.0, ":1", true),
        p("lknee", "Low knee", 0.0, 100.0, 50.0, "%", false),
        p("latt", "Low attack", 0.1, 100.0, 10.0, "ms", true),
        p("lrel", "Low release", 10.0, 1000.0, 100.0, "ms", true),
        p("lgain", "Low gain", -60.0, 17.0, 0.0, "dB", false),
        choice("mstate", "Mid state", 0.0, &["Active", "Muted", "Bypass"]),
        p("mthr", "Mid threshold", -60.0, 0.0, 0.0, "dB", false),
        p("mratio", "Mid ratio", 1.0, 100.0, 2.0, ":1", true),
        p("mknee", "Mid knee", 0.0, 100.0, 50.0, "%", false),
        p("matt", "Mid attack", 0.1, 100.0, 10.0, "ms", true),
        p("mrel", "Mid release", 10.0, 1000.0, 100.0, "ms", true),
        p("mgain", "Mid gain", -60.0, 17.0, 0.0, "dB", false),
        choice("hstate", "High state", 0.0, &["Active", "Muted", "Bypass"]),
        p("hthr", "High threshold", -60.0, 0.0, 0.0, "dB", false),
        p("hratio", "High ratio", 1.0, 100.0, 2.0, ":1", true),
        p("hknee", "High knee", 0.0, 100.0, 50.0, "%", false),
        p("hatt", "High attack", 0.1, 100.0, 10.0, "ms", true),
        p("hrel", "High release", 10.0, 1000.0, 100.0, "ms", true),
        p("hgain", "High gain", -60.0, 17.0, 0.0, "dB", false),
    ];
    const IDLY1: &[ParamDef] = &[
        p("input", "Input", 0.0, 100.0, 100.0, "%", false),
        p("fb", "Feedback", 0.0, 100.0, 50.0, "%", false),
        p("cut", "Cutoff", 500.0, 22000.0, 22000.0, "Hz", true),
        p("tempo", "Tempo", 0.0, 300.0, 0.0, "bpm", false),
        p("steps", "Steps", 0.25, 16.0, 3.0, "steps", false),
        choice("mode", "Mode", 0.0, &["Normal", "Inv stereo", "Ping pong"]),
    ];
    const IDLY2: &[ParamDef] = &[
        p("inpan", "Input pan", -100.0, 100.0, 0.0, "%", false),
        p("invol", "Input vol", 0.0, 100.0, 80.0, "%", false),
        choice("fbmode", "Feedback mode", 0.0, &["Normal", "Invert", "Ping pong"]),
        p("fbvol", "Feedback vol", 0.0, 100.0, 50.0, "%", false),
        p("fbcut", "Feedback cut", 200.0, 22000.0, 22000.0, "Hz", true),
        p("time", "Time", 0.02, 16.0, 3.0, "steps", false),
        p("ofs", "Stereo offset", -100.0, 100.0, 0.0, "%", false),
        p("dry", "Dry", 0.0, 100.0, 100.0, "%", false),
    ];
    const IDLY3: &[ParamDef] = &[
        p("inwet", "Input", 0.0, 100.0, 100.0, "%", false),
        choice("sync", "Tempo sync", 1.0, &["Off", "On"]),
        p("tms", "Time", 1.0, 1000.0, 300.0, "ms", true),
        p("tsteps", "Time", 0.02, 16.0, 3.0, "steps", false),
        choice("keep", "Keep pitch", 1.0, &["Off", "On"]),
        p("smooth", "Smoothing", 0.0, 100.0, 0.0, "%", false),
        p("offset", "Offset", -100.0, 100.0, 0.0, "%", false),
        choice("model", "Model", 1.0, &["Mono", "Stereo", "Ping pong", "Off"]),
        p("stereo", "Stereo", 0.0, 100.0, 100.0, "%", false),
        p("fb", "Feedback", 0.0, 120.0, 50.0, "%", false),
        p("cut", "Cutoff", 20.0, 20000.0, 8000.0, "Hz", true),
        p("res", "Resonance", 0.0, 100.0, 0.0, "%", false),
        choice("ftype", "Filter", 0.0, &["LP", "HP", "BP", "Off"]),
        p("srate", "Sample rate", 1000.0, 48000.0, 48000.0, "Hz", true),
        p("bits", "Bits", 2.0, 24.0, 24.0, "", false),
        p("mrate", "Mod rate", 0.0, 20.0, 0.5, "Hz", false),
        p("mtime", "Mod time", 0.0, 100.0, 0.0, "%", false),
        p("mcut", "Mod cutoff", 0.0, 100.0, 0.0, "%", false),
        p("dlevel", "Diffusion", 0.0, 100.0, 0.0, "%", false),
        p("dspread", "Diff spread", 0.0, 100.0, 50.0, "%", false),
        choice("dtype", "Distortion", 1.0, &["Limit", "Sat"]),
        p("xlevel", "Dist level", 0.0, 100.0, 20.0, "%", false),
        p("knee", "Knee", 0.0, 100.0, 50.0, "%", false),
        p("sym", "Symmetry", 0.0, 100.0, 0.0, "%", false),
        p("wet", "Wet", 0.0, 100.0, 50.0, "%", false),
        p("tone", "Tone", -100.0, 100.0, 0.0, "%", false),
        p("dry", "Dry", 0.0, 100.0, 100.0, "%", false),
    ];
    const IDBANK: &[ParamDef] = &[
        choice("b1on", "Bank 1", 1.0, &["Off", "On"]),
        p("b1in", "1 in vol", 0.0, 100.0, 100.0, "%", false),
        p("b1pan", "1 in pan", -100.0, 100.0, 0.0, "%", false),
        p("b1time", "1 time", 0.02, 16.0, 3.0, "steps", false),
        choice("b1mode", "1 feedback", 2.0, &["Off", "Inv", "Norm", "P.pong"]),
        p("b1fb", "1 fb vol", 0.0, 100.0, 50.0, "%", false),
        p("b1cut", "1 fb cut", 200.0, 22000.0, 22000.0, "Hz", true),
        p("b1next", "1 to next", -100.0, 100.0, 0.0, "%", false),
        p("b1out", "1 out vol", -100.0, 100.0, 100.0, "%", false),
        p("b1opan", "1 out pan", -100.0, 100.0, 0.0, "%", false),
        choice("b2on", "Bank 2", 0.0, &["Off", "On"]),
        p("b2in", "2 in vol", 0.0, 100.0, 100.0, "%", false),
        p("b2pan", "2 in pan", -100.0, 100.0, 0.0, "%", false),
        p("b2time", "2 time", 0.02, 16.0, 3.0, "steps", false),
        choice("b2mode", "2 feedback", 2.0, &["Off", "Inv", "Norm", "P.pong"]),
        p("b2fb", "2 fb vol", 0.0, 100.0, 50.0, "%", false),
        p("b2cut", "2 fb cut", 200.0, 22000.0, 22000.0, "Hz", true),
        p("b2next", "2 to next", -100.0, 100.0, 0.0, "%", false),
        p("b2out", "2 out vol", -100.0, 100.0, 100.0, "%", false),
        p("b2opan", "2 out pan", -100.0, 100.0, 0.0, "%", false),
        choice("b3on", "Bank 3", 0.0, &["Off", "On"]),
        p("b3in", "3 in vol", 0.0, 100.0, 100.0, "%", false),
        p("b3pan", "3 in pan", -100.0, 100.0, 0.0, "%", false),
        p("b3time", "3 time", 0.02, 16.0, 3.0, "steps", false),
        choice("b3mode", "3 feedback", 2.0, &["Off", "Inv", "Norm", "P.pong"]),
        p("b3fb", "3 fb vol", 0.0, 100.0, 50.0, "%", false),
        p("b3cut", "3 fb cut", 200.0, 22000.0, 22000.0, "Hz", true),
        p("b3next", "3 to next", -100.0, 100.0, 0.0, "%", false),
        p("b3out", "3 out vol", -100.0, 100.0, 100.0, "%", false),
        p("b3opan", "3 out pan", -100.0, 100.0, 0.0, "%", false),
        choice("b4on", "Bank 4", 0.0, &["Off", "On"]),
        p("b4in", "4 in vol", 0.0, 100.0, 100.0, "%", false),
        p("b4pan", "4 in pan", -100.0, 100.0, 0.0, "%", false),
        p("b4time", "4 time", 0.02, 16.0, 3.0, "steps", false),
        choice("b4mode", "4 feedback", 2.0, &["Off", "Inv", "Norm", "P.pong"]),
        p("b4fb", "4 fb vol", 0.0, 100.0, 50.0, "%", false),
        p("b4cut", "4 fb cut", 200.0, 22000.0, 22000.0, "Hz", true),
        p("b4next", "4 to next", -100.0, 100.0, 0.0, "%", false),
        p("b4out", "4 out vol", -100.0, 100.0, 100.0, "%", false),
        p("b4opan", "4 out pan", -100.0, 100.0, 0.0, "%", false),
        choice("b5on", "Bank 5", 0.0, &["Off", "On"]),
        p("b5in", "5 in vol", 0.0, 100.0, 100.0, "%", false),
        p("b5pan", "5 in pan", -100.0, 100.0, 0.0, "%", false),
        p("b5time", "5 time", 0.02, 16.0, 3.0, "steps", false),
        choice("b5mode", "5 feedback", 2.0, &["Off", "Inv", "Norm", "P.pong"]),
        p("b5fb", "5 fb vol", 0.0, 100.0, 50.0, "%", false),
        p("b5cut", "5 fb cut", 200.0, 22000.0, 22000.0, "Hz", true),
        p("b5next", "5 to next", -100.0, 100.0, 0.0, "%", false),
        p("b5out", "5 out vol", -100.0, 100.0, 100.0, "%", false),
        p("b5opan", "5 out pan", -100.0, 100.0, 0.0, "%", false),
        choice("b6on", "Bank 6", 0.0, &["Off", "On"]),
        p("b6in", "6 in vol", 0.0, 100.0, 100.0, "%", false),
        p("b6pan", "6 in pan", -100.0, 100.0, 0.0, "%", false),
        p("b6time", "6 time", 0.02, 16.0, 3.0, "steps", false),
        choice("b6mode", "6 feedback", 2.0, &["Off", "Inv", "Norm", "P.pong"]),
        p("b6fb", "6 fb vol", 0.0, 100.0, 50.0, "%", false),
        p("b6cut", "6 fb cut", 200.0, 22000.0, 22000.0, "Hz", true),
        p("b6next", "6 to next", -100.0, 100.0, 0.0, "%", false),
        p("b6out", "6 out vol", -100.0, 100.0, 100.0, "%", false),
        p("b6opan", "6 out pan", -100.0, 100.0, 0.0, "%", false),
        choice("b7on", "Bank 7", 0.0, &["Off", "On"]),
        p("b7in", "7 in vol", 0.0, 100.0, 100.0, "%", false),
        p("b7pan", "7 in pan", -100.0, 100.0, 0.0, "%", false),
        p("b7time", "7 time", 0.02, 16.0, 3.0, "steps", false),
        choice("b7mode", "7 feedback", 2.0, &["Off", "Inv", "Norm", "P.pong"]),
        p("b7fb", "7 fb vol", 0.0, 100.0, 50.0, "%", false),
        p("b7cut", "7 fb cut", 200.0, 22000.0, 22000.0, "Hz", true),
        p("b7next", "7 to next", -100.0, 100.0, 0.0, "%", false),
        p("b7out", "7 out vol", -100.0, 100.0, 100.0, "%", false),
        p("b7opan", "7 out pan", -100.0, 100.0, 0.0, "%", false),
        choice("b8on", "Bank 8", 0.0, &["Off", "On"]),
        p("b8in", "8 in vol", 0.0, 100.0, 100.0, "%", false),
        p("b8pan", "8 in pan", -100.0, 100.0, 0.0, "%", false),
        p("b8time", "8 time", 0.02, 16.0, 3.0, "steps", false),
        choice("b8mode", "8 feedback", 2.0, &["Off", "Inv", "Norm", "P.pong"]),
        p("b8fb", "8 fb vol", 0.0, 100.0, 50.0, "%", false),
        p("b8cut", "8 fb cut", 200.0, 22000.0, 22000.0, "Hz", true),
        p("b8next", "8 to next", -100.0, 100.0, 0.0, "%", false),
        p("b8out", "8 out vol", -100.0, 100.0, 100.0, "%", false),
        p("b8opan", "8 out pan", -100.0, 100.0, 0.0, "%", false),
        p("dry", "Dry", 0.0, 100.0, 100.0, "%", false),
        p("wet", "Wet", 0.0, 100.0, 100.0, "%", false),
        p("in", "Input", 0.0, 100.0, 100.0, "%", false),
        p("fb", "Feedback", 0.0, 100.0, 100.0, "%", false),
    ];
    const IFLANGER: &[ParamDef] = &[
        p("delay", "Delay", 0.0, 20.0, 2.5, "ms", false),
        p("depth", "Depth", 0.0, 10.0, 1.0, "ms", false),
        p("rate", "Rate", 0.0, 5.0, 0.3, "Hz", false),
        p("phase", "Phase", 0.0, 360.0, 90.0, "°", false),
        p("damp", "Damp", 0.0, 100.0, 0.0, "%", false),
        p("shape", "Shape", 0.0, 100.0, 0.0, "%", false),
        p("feed", "Feed", 0.0, 100.0, 60.0, "%", false),
        choice("invfb", "Invert feedback", 0.0, &["Off", "On"]),
        choice("invwet", "Invert wet", 0.0, &["Off", "On"]),
        p("dry", "Dry", -60.0, 0.0, 0.0, "dB", false),
        p("wet", "Wet", -60.0, 0.0, 0.0, "dB", false),
        p("cross", "Cross", -60.0, 0.0, -60.0, "dB", false),
    ];
    const ICHORUS: &[ParamDef] = &[
        p("delay", "Delay", 0.0, 30.0, 15.0, "ms", false),
        p("depth", "Depth", 0.0, 20.0, 5.0, "ms", false),
        p("stereo", "Stereo", 0.0, 360.0, 90.0, "°", false),
        p("f1", "LFO 1 freq", 0.01, 5.0, 0.4, "Hz", true),
        p("f2", "LFO 2 freq", 0.01, 5.0, 0.7, "Hz", true),
        p("f3", "LFO 3 freq", 0.01, 5.0, 1.1, "Hz", true),
        choice("w1", "LFO 1 wave", 2.0, &["Sine", "Triangle", "Multi-sine"]),
        choice("w2", "LFO 2 wave", 2.0, &["Sine", "Triangle", "Multi-sine"]),
        choice("w3", "LFO 3 wave", 2.0, &["Sine", "Triangle", "Multi-sine"]),
        choice("ctype", "Cross type", 1.0, &["Process LP", "Process HP"]),
        p("ccut", "Cross cutoff", 20.0, 20000.0, 20.0, "Hz", true),
        choice("wetonly", "Wet only", 0.0, &["Off", "On"]),
    ];
    const IPHASER: &[ParamDef] = &[
        p("sweep", "Sweep freq", 0.0, 100.0, 25.0, "%", false),
        p("dmin", "Min depth", 20.0, 20000.0, 200.0, "Hz", true),
        p("dmax", "Max depth", 20.0, 20000.0, 4000.0, "Hz", true),
        choice("range", "Freq range", 0.0, &["Small", "Large"]),
        p("stereo", "Stereo", 0.0, 360.0, 90.0, "°", false),
        p("stages", "Stages", 1.0, 23.0, 6.0, "", false),
        p("fb", "Feedback", 0.0, 95.0, 40.0, "%", false),
        p("mix", "Dry-wet", 0.0, 100.0, 50.0, "%", false),
        p("gain", "Out gain", -12.0, 24.0, 0.0, "dB", false),
    ];
    const IREVC: &[ParamDef] = &[
        p("lcut", "Low cut", 20.0, 1000.0, 20.0, "Hz", true),
        p("hcut", "High cut", 1000.0, 20000.0, 10000.0, "Hz", true),
        p("pre", "Predelay", 0.0, 200.0, 20.0, "ms", false),
        p("size", "Room size", 0.0, 100.0, 60.0, "", false),
        p("diff", "Diffusion", 0.0, 100.0, 100.0, "%", false),
        choice("color", "Color", 2.0, &["Brighter", "Bright", "Flat", "Warm", "Warmer"]),
        p("dec", "Decay", 0.1, 20.0, 2.0, "s", true),
        p("hdamp", "High damping", 1000.0, 20000.0, 8000.0, "Hz", true),
        p("dry", "Dry", 0.0, 100.0, 100.0, "%", false),
        p("rev", "Reverb", 0.0, 100.0, 25.0, "%", false),
    ];
    const ICONV: &[ParamDef] = &[
        p("dry", "Dry", 0.0, 100.0, 100.0, "%", false),
        p("wet", "Wet", 0.0, 100.0, 50.0, "%", false),
        p("insep", "Input stereo", -100.0, 100.0, 0.0, "%", false),
        p("wetsep", "Wet stereo", -100.0, 100.0, 0.0, "%", false),
        p("pre", "Delay", 0.0, 1000.0, 0.0, "ms", false),
        p("len", "Stretch", 50.0, 200.0, 100.0, "%", true),
        p("self", "Self-conv", 0.0, 100.0, 0.0, "%", false),
        p("eqamt", "EQ", 0.0, 100.0, 100.0, "%", false),
        choice("norm", "Normalize", 1.0, &["Off", "On"]),
        choice("space", "Space", 2.0, crate::dsp::convolver::SPACES),
    ];
    match kind {
        FxKind::Iconv => ICONV,
        FxKind::Idly1 => IDLY1,
        FxKind::Idly2 => IDLY2,
        FxKind::Idly3 => IDLY3,
        FxKind::Idbank => IDBANK,
        FxKind::Iflanger => IFLANGER,
        FxKind::Ichorus => ICHORUS,
        FxKind::Iphaser => IPHASER,
        FxKind::Irevc => IREVC,
        FxKind::Iblood => IBLOOD,
        FxKind::Ifdist => IFDIST,
        FxKind::Iwshape => IWSHAPE,
        FxKind::Ipeak => IPEAK,
        FxKind::Ishaper => ISHAPER,
        FxKind::Isqueeze => ISQUEEZE,
        FxKind::Ivocoder => IVOCODER,
        FxKind::Imaximus => IMAXIMUS,
        // the Patcher's controls are its rows (`Fx::rack`); macro knobs come later
        FxKind::Ipatch => &[],
        FxKind::Iflang => IFLANG,
        FxKind::Imb => IMB,
        FxKind::Ilimit => ILIMIT,
        FxKind::Ireverb => IREVERB,
        FxKind::Imax => IMAX,
        FxKind::Iclip => ICLIP,
        FxKind::Master => MASTER,
        FxKind::Stereo => STEREO,
        FxKind::Analyzer => ANALYZER,
        FxKind::Multiband => MULTIBAND,
        FxKind::Patina => PATINA,
        FxKind::Bloom => BLOOM,
        FxKind::Chorus => CHORUS,
        FxKind::Phaser => PHASER,
        FxKind::Gate => GATE,
        FxKind::Filter => FILTER,
        FxKind::Warp => WARP,
        FxKind::Half => HALF,
        FxKind::Rider => RIDER,
        FxKind::Denoise => DENOISE,
        FxKind::Voice => VOICE,
        FxKind::Fet => FET,
        FxKind::Deess => DEESS,
        FxKind::Tune => TUNE,
        FxKind::Eq => EQ,
        FxKind::Comp => COMP,
        FxKind::Sat => SAT,
        FxKind::Delay => DELAY,
        FxKind::Reverb => REVERB,
        FxKind::Limit => LIMIT,
        FxKind::Plugin => &[],
    }
}

pub fn type_name(kind: FxKind) -> &'static str {
    match kind {
        FxKind::Eq => "Infinite EQ",
        FxKind::Ilimit => "Infinite Limiter",
        FxKind::Ireverb => "Infinite Reverb",
        FxKind::Imax => "Infinite Maximizer",
        FxKind::Iclip => "Infinite Soft Clipper",
        FxKind::Iflang => "Infinite Flangus",
        FxKind::Imb => "Infinite Multiband",
        FxKind::Idly1 => "Infinite Delay",
        FxKind::Idly2 => "Infinite Delay 2",
        FxKind::Idly3 => "Infinite Delay 3",
        FxKind::Idbank => "Infinite Delay Bank",
        FxKind::Iflanger => "Infinite Flanger",
        FxKind::Ichorus => "Infinite Chorus",
        FxKind::Iphaser => "Infinite Phaser",
        FxKind::Irevc => "Infinite Reverb Classic",
        FxKind::Iblood => "Infinite Blood Overdrive",
        FxKind::Ifdist => "Infinite Fast Dist",
        FxKind::Iwshape => "Infinite WaveShaper",
        FxKind::Ipeak => "Infinite Peak Controller",
        FxKind::Ishaper => "Infinite Stereo Shaper",
        FxKind::Isqueeze => "Infinite Squeeze",
        FxKind::Ivocoder => "Infinite Vocoder",
        FxKind::Imaximus => "Infinite Maximus",
        FxKind::Iconv => "Infinite Convolver",
        FxKind::Ipatch => "Infinite Patcher",
        FxKind::Comp => "Compressor",
        FxKind::Sat => "Saturator",
        FxKind::Delay => "Delay",
        FxKind::Reverb => "Reverb",
        FxKind::Limit => "Limiter",
        FxKind::Fet => "FET Compressor",
        FxKind::Deess => "De-esser",
        FxKind::Tune => "Infinite Tune",
        FxKind::Denoise => "Denoiser",
        FxKind::Voice => "Voice",
        FxKind::Rider => "Vocal Rider",
        FxKind::Half => "Half-Speed",
        FxKind::Warp => "Infinite Time Travel",
        FxKind::Chorus => "Chorus",
        FxKind::Phaser => "Phaser",
        FxKind::Gate => "Gate",
        FxKind::Filter => "Filter",
        FxKind::Stereo => "Stereo",
        FxKind::Analyzer => "Analyzer",
        FxKind::Multiband => "Multiband",
        FxKind::Patina => "Patina",
        FxKind::Bloom => "Bloom",
        FxKind::Master => "Master",
        FxKind::Plugin => "Plugin",
    }
}

pub const BUILTIN: [FxKind; 47] = [
    FxKind::Denoise,
    FxKind::Tune,
    FxKind::Voice,
    FxKind::Gate,
    FxKind::Eq,
    FxKind::Filter,
    FxKind::Rider,
    FxKind::Deess,
    FxKind::Comp,
    FxKind::Fet,
    FxKind::Multiband,
    FxKind::Imb,
    FxKind::Sat,
    FxKind::Iclip,
    FxKind::Iblood,
    FxKind::Ifdist,
    FxKind::Iwshape,
    FxKind::Isqueeze,
    FxKind::Ipeak,
    FxKind::Delay,
    FxKind::Idly1,
    FxKind::Idly2,
    FxKind::Idly3,
    FxKind::Idbank,
    FxKind::Half,
    FxKind::Warp,
    FxKind::Chorus,
    FxKind::Phaser,
    FxKind::Iflang,
    FxKind::Iflanger,
    FxKind::Ichorus,
    FxKind::Iphaser,
    FxKind::Patina,
    FxKind::Bloom,
    FxKind::Stereo,
    FxKind::Ishaper,
    FxKind::Reverb,
    FxKind::Ireverb,
    FxKind::Irevc,
    FxKind::Iconv,
    FxKind::Limit,
    FxKind::Ilimit,
    FxKind::Imax,
    FxKind::Master,
    FxKind::Ivocoder,
    FxKind::Imaximus,
    FxKind::Analyzer,
];

pub fn default_bands() -> Vec<EqBand> {
    use BandType::*;
    let b = |on, kind, f, q| EqBand { on, kind, f, g: 0.0, q, slope: 12, place: Default::default(), dynamic: None };
    vec![
        b(false, Lowcut, 30.0, 0.71),
        b(true, Lowshelf, 90.0, 0.71),
        b(true, Peak, 250.0, 1.0),
        b(true, Peak, 1000.0, 1.0),
        b(true, Peak, 3500.0, 1.0),
        b(true, Highshelf, 9000.0, 0.71),
        b(false, Highcut, 18000.0, 0.71),
    ]
}

pub fn default_params(kind: FxKind) -> BTreeMap<String, f64> {
    params(kind).iter().map(|d| (d.id.to_owned(), d.def)).collect()
}

/// Infinite WaveShaper's starting curve (unipolar: |x| in, |y| out): a gentle saturation from
/// (0, 0) to (1, 1), quick at first and easing off near the top.
pub fn waveshaper_map() -> crate::model::WarpMaps {
    use crate::model::{AutoPoint, WarpMaps, WarpSlot};
    let mut mid = AutoPoint::at(0.5, 0.5);
    mid.tension = -0.35;
    let mut end = AutoPoint::at(1.0, 1.0);
    end.tension = -0.35;
    WarpMaps { time: vec![], vol: vec![WarpSlot { name: "Curve".into(), points: vec![AutoPoint::at(0.0, 0.0), mid, end] }] }
}

/// A fresh built-in effect loaded with its first preset.
pub fn new_fx(id: Id, kind: FxKind, bpm: f64) -> Fx {
    let mut fx = Fx {
        id,
        kind,
        bypass: false,
        mix: 1.0,
        preset: None,
        params: default_params(kind),
        bands: None,
        plugin: None,
        maps: None,
        listen: None,
        key: None,
        rack: None,
        impulse: None,
    };
    if kind == FxKind::Eq {
        fx.bands = Some(default_bands());
    }
    if kind == FxKind::Warp {
        fx.maps = Some(crate::dsp::warp::factory_maps());
    }
    if kind == FxKind::Iwshape {
        fx.maps = Some(waveshaper_map());
    }
    if kind == FxKind::Ipatch {
        // FL's Patcher starts as input straight to output: one empty row
        fx.rack =
            Some(crate::model::Rack { rows: vec![crate::model::RackRow { gain: 1.0, mute: false, name: String::new(), fx: vec![] }] });
    }
    if !presets(kind).is_empty() {
        load_preset(&mut fx, 0, bpm);
    }
    fx
}

#[derive(Clone, Debug, Serialize)]
pub struct Preset {
    pub name: &'static str,
    /// Parameter overrides on top of the defaults.
    pub params: BTreeMap<&'static str, f64>,
    /// EQ band overrides: (band index, on, f, g, q); unspecified fields keep the default.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bands: Option<Vec<EqBand>>,
}

fn pr(name: &'static str, kv: &[(&'static str, f64)]) -> Preset {
    Preset { name, params: kv.iter().copied().collect(), bands: None }
}

type BandEdit = (usize, Option<bool>, Option<f64>, Option<f64>, Option<f64>);

fn eqp(name: &'static str, out: f64, edits: &[BandEdit]) -> Preset {
    let mut bands = default_bands();
    for &(i, on, f, g, q) in edits {
        let b = &mut bands[i];
        if let Some(v) = on {
            b.on = v;
        }
        if let Some(v) = f {
            b.f = v;
        }
        if let Some(v) = g {
            b.g = v;
        }
        if let Some(v) = q {
            b.q = v;
        }
    }
    Preset { name, params: [("out", out)].into_iter().collect(), bands: Some(bands) }
}

/// A preset that uses only the listed bands: every other band is switched off (no handle on the
/// graph, no CPU), like FL's "20Hz + 18kHz cut". Cut bands get the given slope.
fn eqo(name: &'static str, out: f64, slope: u8, edits: &[BandEdit]) -> Preset {
    let mut p = eqp(name, out, edits);
    for (i, b) in p.bands.iter_mut().flatten().enumerate() {
        if !edits.iter().any(|e| e.0 == i) {
            b.on = false;
        } else if matches!(b.kind, BandType::Lowcut | BandType::Highcut) {
            b.slope = slope;
        }
    }
    p
}

/// A synced delay preset: `beats` of echo, feedback %, wet %, then any other overrides.
fn dly(name: &'static str, beats: f64, fb: f64, wet: f64, kv: &[(&'static str, f64)]) -> Preset {
    let mut p = pr(name, kv);
    p.params.extend([("sync", 0.0), ("beats", beats), ("fb", fb), ("mix", wet)]);
    p
}
/// A free-time (ms) delay preset.
fn dly_ms(name: &'static str, ms: f64, fb: f64, wet: f64, kv: &[(&'static str, f64)]) -> Preset {
    let mut p = pr(name, kv);
    p.params.extend([("sync", 1.0), ("time", ms), ("fb", fb), ("mix", wet)]);
    p
}

pub fn presets(kind: FxKind) -> Vec<Preset> {
    let (t, f, n): (Option<bool>, Option<bool>, Option<f64>) = (Some(true), None, None);
    match kind {
        FxKind::Eq => vec![
            eqp("Flat", 0.0, &[]),
            eqp(
                "Wokal — obecność",
                0.0,
                &[
                    (0, t, Some(100.0), n, n),
                    (2, f, Some(300.0), Some(-2.5), Some(1.2)),
                    (4, f, Some(3500.0), Some(3.0), Some(0.9)),
                    (5, f, Some(10000.0), Some(2.5), n),
                ],
            ),
            eqp(
                "Kick — punch",
                0.0,
                &[
                    (0, t, Some(30.0), n, n),
                    (1, f, Some(60.0), Some(3.0), n),
                    (2, f, Some(350.0), Some(-4.0), Some(1.4)),
                    (4, f, Some(4000.0), Some(3.0), Some(1.2)),
                ],
            ),
            eqp(
                "Bas — czysty dół",
                0.0,
                &[
                    (0, t, Some(35.0), n, n),
                    (1, f, Some(80.0), Some(2.0), n),
                    (2, f, Some(250.0), Some(-3.0), n),
                    (6, t, Some(8000.0), n, n),
                ],
            ),
            eqo("Mud cut", 0.0, 12, &[(0, t, Some(60.0), n, n), (2, f, Some(300.0), Some(-4.0), Some(1.5))]),
            eqp("Air / połysk", 0.0, &[(4, f, Some(5000.0), Some(1.0), n), (5, f, Some(12000.0), Some(4.0), n)]),
            eqo("Pasmo — wytnij dół i górę", 0.0, 24, &[(0, t, Some(120.0), n, n), (6, t, Some(9000.0), n, n)]),
            eqo(
                "Telefon / lo-fi",
                2.0,
                24,
                &[(0, t, Some(400.0), n, n), (3, f, Some(1500.0), Some(4.0), Some(0.8)), (6, t, Some(3200.0), n, n)],
            ),
            eqp(
                "Master — smile",
                0.0,
                &[(1, f, Some(80.0), Some(1.5), n), (3, f, Some(1000.0), Some(-0.5), Some(0.6)), (5, f, Some(10000.0), Some(1.5), n)],
            ),
            eqo("Wytnij < 20 Hz i > 18 kHz", 0.0, 24, &[(0, t, Some(20.0), n, n), (6, t, Some(18000.0), n, n)]),
            eqo("Low cut 80 Hz", 0.0, 24, &[(0, t, Some(80.0), n, n)]),
            eqo("Low cut 150 Hz (wokal)", 0.0, 24, &[(0, t, Some(150.0), n, n)]),
            eqo("High cut 10 kHz", 0.0, 24, &[(6, t, Some(10000.0), n, n)]),
        ],
        FxKind::Comp => vec![
            pr("Domyślny", &[("thr", -18.0), ("ratio", 4.0), ("att", 10.0), ("rel", 150.0), ("gain", 0.0)]),
            pr("Wokal — wyrównanie", &[("thr", -20.0), ("ratio", 3.0), ("att", 5.0), ("rel", 120.0), ("gain", 4.0)]),
            pr("Drum bus — glue", &[("thr", -14.0), ("ratio", 2.0), ("att", 30.0), ("rel", 200.0), ("gain", 2.0)]),
            pr("Kick — punch", &[("thr", -16.0), ("ratio", 4.0), ("att", 25.0), ("rel", 80.0), ("gain", 3.0)]),
            pr("Bas — kontrola", &[("thr", -22.0), ("ratio", 5.0), ("att", 3.0), ("rel", 90.0), ("gain", 4.0)]),
            pr("Delikatny", &[("thr", -12.0), ("ratio", 1.5), ("att", 20.0), ("rel", 250.0), ("gain", 1.0)]),
            pr("Smash", &[("thr", -35.0), ("ratio", 12.0), ("att", 0.5), ("rel", 60.0), ("gain", 12.0)]),
        ],
        FxKind::Sat => vec![
            pr("Domyślny", &[("style", 0.0), ("drive", 40.0)]),
            pr("Wokal — ciepło", &[("style", 0.0), ("drive", 35.0), ("lowcut", 80.0), ("tone", 10.0), ("highcut", 16000.0)]),
            pr("Wokal — lampa", &[("style", 3.0), ("drive", 45.0), ("lowcut", 70.0), ("highcut", 15000.0)]),
            pr("Rap — ziarno", &[("style", 1.0), ("drive", 58.0), ("lowcut", 100.0), ("tone", 25.0), ("highcut", 14000.0)]),
            pr("Bębny — smash", &[("style", 1.0), ("drive", 80.0), ("lowcut", 30.0), ("thump", 30.0), ("mix", 70.0)]),
            pr("Bas — waga", &[("style", 2.0), ("drive", 50.0), ("lowcut", 35.0), ("thump", 40.0), ("tone", -20.0)]),
            pr(
                "Lo-fi głośnik",
                &[("style", 4.0), ("drive", 60.0), ("lowcut", 300.0), ("thump", 35.0), ("tone", 20.0), ("highcut", 4500.0), ("steep", 1.0)],
            ),
            pr("Równoległe zgniecenie", &[("style", 4.0), ("drive", 90.0), ("punish", 1.0), ("mix", 30.0)]),
            pr("Taśma — klej na bus", &[("style", 0.0), ("drive", 22.0), ("highcut", 18000.0)]),
        ],
        FxKind::Delay => vec![
            dly("Ósemka 1/8", 0.5, 35.0, 22.0, &[]),
            // ping-pong: the input is panned left so a centred (mono) source bounces too
            dly("Ping-pong 1/8", 0.5, 50.0, 30.0, &[("model", 2.0), ("pan", -70.0), ("cutoff", 7000.0)]),
            dly("Ping-pong kropkowana 1/8", 0.75, 50.0, 30.0, &[("model", 2.0), ("pan", -70.0), ("cutoff", 7000.0)]),
            dly("Ping-pong 1/4", 1.0, 45.0, 28.0, &[("model", 2.0), ("pan", -70.0), ("cutoff", 6000.0)]),
            dly("Kropkowana 1/8", 0.75, 40.0, 22.0, &[]),
            dly("Ćwierćnuta 1/4", 1.0, 30.0, 22.0, &[]),
            dly("Triola 1/8T", 1.0 / 3.0, 35.0, 20.0, &[]),
            dly_ms("Slapback", 90.0, 0.0, 25.0, &[("ftype", 1.0), ("cutoff", 7000.0)]),
            dly("Wysyłka — 100 % wet", 0.75, 40.0, 100.0, &[("dry", 0.0), ("tone", 25.0)]),
            dly(
                "Taśma — dub",
                1.5,
                70.0,
                30.0,
                &[
                    ("cutoff", 2400.0),
                    ("res", 20.0),
                    ("level", -10.0),
                    ("knee", 70.0),
                    ("sym", 30.0),
                    ("mtime", 18.0),
                    ("rate", 0.6),
                    ("smooth", 65.0),
                    ("diff", 15.0),
                ],
            ),
            dly(
                "Dub — samooscylacja",
                0.75,
                108.0,
                28.0,
                &[("cutoff", 1200.0), ("res", 55.0), ("level", -9.0), ("knee", 80.0), ("smooth", 80.0)],
            ),
            dly("Lo-fi / bitcrush", 0.5, 45.0, 30.0, &[("ftype", 0.0), ("srate", 8000.0), ("bits", 8.0), ("level", -6.0)]),
            dly(
                "Rozmyte echo (ambient)",
                1.0,
                60.0,
                30.0,
                &[("cutoff", 4500.0), ("diff", 70.0), ("dspread", 70.0), ("mtime", 10.0), ("rate", 0.3)],
            ),
            dly_ms(
                "Chorus / dublowanie",
                14.0,
                15.0,
                45.0,
                &[("ftype", 0.0), ("offset", 40.0), ("mtime", 55.0), ("rate", 0.7), ("keep", 1.0)],
            ),
            dly_ms(
                "Multi-FX: filtr + drive (bez echa)",
                100.0,
                0.0,
                100.0,
                &[("model", 3.0), ("dry", 0.0), ("cutoff", 1800.0), ("res", 55.0), ("level", -14.0), ("mcut", 45.0), ("rate", 0.25)],
            ),
        ],
        FxKind::Reverb => {
            let with = |mut p: Preset, kv: &[(&'static str, f64)]| {
                p.params.extend(kv.iter().copied());
                p
            };
            let rv = |name, size, pre, lo, hi, width, mix, tone, space, duck, bass| {
                pr(
                    name,
                    &[
                        ("size", size),
                        ("pre", pre),
                        ("lo", lo),
                        ("hi", hi),
                        ("width", width),
                        ("mix", mix),
                        ("tone", tone),
                        ("space", space),
                        ("duck", duck),
                        ("early", 50.0),
                        ("bass", bass),
                        ("mod", 50.0),
                    ],
                )
            };
            vec![
                rv("Vocal Plate", 1.0, 25.0, 300.0, 7000.0, 100.0, 15.0, 0.0, 0.0, 3.0, 0.8),
                rv("Vocal Room", 0.6, 10.0, 250.0, 8000.0, 90.0, 12.0, -10.0, 1.0, 0.0, 0.9),
                rv("Vocal Hall", 2.0, 35.0, 250.0, 6500.0, 100.0, 14.0, -20.0, 2.0, 4.0, 0.8),
                rv("Ambience", 0.4, 0.0, 200.0, 9000.0, 100.0, 12.0, 10.0, 3.0, 0.0, 1.0),
                rv("Ballada — długi plate", 2.4, 40.0, 350.0, 6000.0, 100.0, 18.0, -30.0, 0.0, 6.0, 0.8),
                rv("Bębny — pokój", 0.7, 0.0, 150.0, 9000.0, 80.0, 12.0, 0.0, 1.0, 0.0, 1.0),
                rv("Wysyłka — hala 100 %", 2.2, 20.0, 200.0, 7000.0, 100.0, 100.0, -10.0, 2.0, 0.0, 0.9),
                // added later: kept after the first seven so saved effects keep their preset number
                rv("Wokal — rap, krótko", 0.5, 10.0, 400.0, 7500.0, 80.0, 10.0, 0.0, 1.0, 5.0, 0.7),
                rv("Wokal — R&B, hala", 2.6, 45.0, 250.0, 6500.0, 100.0, 16.0, -20.0, 2.0, 5.0, 0.8),
                rv("Wokal — pop, jasny plate", 1.8, 60.0, 350.0, 9000.0, 100.0, 18.0, 25.0, 0.0, 6.0, 0.7),
                rv("Werbel — plate", 1.1, 0.0, 250.0, 9000.0, 100.0, 20.0, 10.0, 0.0, 0.0, 0.9),
                rv("Klawisze — ciepła hala", 2.2, 20.0, 200.0, 5500.0, 100.0, 22.0, -30.0, 2.0, 0.0, 1.1),
                rv("Lead — EDM, hala", 3.5, 30.0, 300.0, 9000.0, 100.0, 25.0, 10.0, 2.0, 6.0, 0.9),
                with(
                    rv("Pad — ambientowa mgła", 8.0, 60.0, 200.0, 7000.0, 100.0, 35.0, -10.0, 2.0, 0.0, 1.0),
                    &[("mod", 80.0), ("early", 20.0)],
                ),
                rv("Lo-fi — ciemny pokój", 1.0, 15.0, 300.0, 3500.0, 100.0, 25.0, -60.0, 1.0, 0.0, 1.0),
                with(rv("Kosmos — 18 s", 18.0, 80.0, 250.0, 6000.0, 100.0, 40.0, -20.0, 2.0, 0.0, 0.9), &[("mod", 100.0), ("early", 10.0)]),
                rv("Wysyłka — plate 100 %", 1.5, 20.0, 300.0, 8000.0, 100.0, 100.0, 0.0, 0.0, 0.0, 0.8),
            ]
        }
        FxKind::Limit => vec![
            pr("Bezpieczny", &[("gain", 0.0), ("ceil", -1.0)]),
            pr("Czysty wokal — bramka szumu", &[("gain", 3.0), ("ceil", -1.0), ("gate", -50.0)]),
            pr("Streaming −1 dBTP", &[("gain", 4.0), ("ceil", -1.0), ("rel", 80.0)]),
            pr("Głośny master", &[("gain", 7.0), ("ceil", -1.0), ("rel", 120.0)]),
            pr("Bardzo głośny", &[("gain", 10.0), ("ceil", -0.5), ("rel", 150.0), ("look", 5.0)]),
            pr("Przezroczysty", &[("gain", 3.0), ("ceil", -1.0), ("rel", 250.0), ("look", 5.0)]),
        ],
        FxKind::Fet => vec![
            pr(
                "Wokal — klasyk",
                &[("input", 8.0), ("output", -2.0), ("ratio", 0.0), ("attack", 400.0), ("release", 250.0), ("mix", 100.0)],
            ),
            pr(
                "Wokal — z przodu",
                &[("input", 12.0), ("output", -4.0), ("ratio", 1.0), ("attack", 200.0), ("release", 150.0), ("mix", 100.0)],
            ),
            pr(
                "Bas — kontrola",
                &[("input", 10.0), ("output", -3.0), ("ratio", 2.0), ("attack", 600.0), ("release", 400.0), ("mix", 100.0)],
            ),
            pr(
                "Równoległa kompresja",
                &[("input", 18.0), ("output", -6.0), ("ratio", 4.0), ("attack", 100.0), ("release", 120.0), ("mix", 45.0)],
            ),
            pr(
                "All buttons — smash",
                &[("input", 20.0), ("output", -10.0), ("ratio", 4.0), ("attack", 60.0), ("release", 100.0), ("mix", 100.0)],
            ),
        ],
        FxKind::Deess => vec![
            pr("Wokal — domyślny", &[("thr", -32.0), ("range", 8.0), ("freq", 6000.0), ("mode", 0.0), ("look", 5.0), ("listen", 0.0)]),
            pr("Ostre „s”", &[("thr", -36.0), ("range", 12.0), ("freq", 6500.0), ("mode", 0.0), ("look", 8.0), ("listen", 0.0)]),
            pr("Delikatnie", &[("thr", -26.0), ("range", 5.0), ("freq", 7000.0), ("mode", 0.0), ("look", 5.0), ("listen", 0.0)]),
            pr("Wokal żeński", &[("thr", -32.0), ("range", 8.0), ("freq", 8000.0), ("mode", 0.0), ("look", 6.0), ("listen", 0.0)]),
            pr("Wokal męski", &[("thr", -32.0), ("range", 8.0), ("freq", 5000.0), ("mode", 0.0), ("look", 6.0), ("listen", 0.0)]),
            pr("Szerokopasmowy", &[("thr", -30.0), ("range", 6.0), ("freq", 6000.0), ("mode", 1.0), ("look", 5.0), ("listen", 0.0)]),
        ],
        FxKind::Denoise => vec![
            pr("Wokal — delikatnie", &[("reduction", 8.0), ("sens", 35.0), ("smooth", 50.0)]),
            pr("Wokal — szum pokoju", &[("reduction", 14.0), ("sens", 50.0), ("smooth", 60.0)]),
            pr("Telefon / dyktafon", &[("reduction", 20.0), ("sens", 65.0), ("smooth", 70.0)]),
            pr("Mocno", &[("reduction", 30.0), ("sens", 80.0), ("smooth", 80.0)]),
        ],
        FxKind::Tune => vec![
            pr("Naturalny", &[("retune", 40.0), ("humanize", 30.0), ("flex", 40.0), ("vibrato", 60.0)]),
            pr("Delikatna korekta", &[("retune", 80.0), ("humanize", 50.0), ("flex", 70.0), ("vibrato", 80.0)]),
            pr("Pop — mocno", &[("retune", 10.0), ("humanize", 10.0), ("flex", 10.0), ("vibrato", 30.0)]),
            pr("Efekt robota", &[("retune", 0.0)]),
        ],
        FxKind::Voice => vec![
            pr("Domyślny", &[]),
            pr("Głębszy, pełniejszy", &[("formant", -2.0)]),
            pr("Oktawa w dół", &[("pitch", -12.0), ("formant", -2.0)]),
            pr("Oktawa w górę", &[("pitch", 12.0), ("formant", 2.0)]),
            pr("Zmiana płci ↓", &[("pitch", -4.0), ("formant", -4.0)]),
            pr("Zmiana płci ↑", &[("pitch", 4.0), ("formant", 4.0)]),
            pr("Chipmunk", &[("pitch", 7.0), ("link", 1.0)]),
            pr("Demon", &[("pitch", -7.0), ("formant", -6.0), ("drive", 12.0), ("out", -4.0)]),
            pr("Hard tune + drive", &[("mode", 1.0), ("drive", 10.0), ("out", -3.0)]),
            pr("Robot", &[("mode", 2.0), ("drive", 6.0), ("out", -2.0)]),
        ],
        FxKind::Rider => vec![
            pr(
                "Wokal — śpiew",
                &[("amount", 50.0), ("phrase", 20.0), ("up", 5.0), ("down", 6.0), ("speed", 0.0), ("auto", 1.0), ("look", 2.0)],
            ),
            pr("Rap", &[("amount", 50.0), ("phrase", 20.0), ("up", 5.0), ("down", 6.0), ("speed", 1.0), ("auto", 1.0), ("look", 2.0)]),
            pr(
                "Delikatnie",
                &[("amount", 30.0), ("phrase", 10.0), ("up", 3.0), ("down", 4.0), ("speed", 0.0), ("auto", 1.0), ("look", 2.0)],
            ),
            pr("Mocno", &[("amount", 80.0), ("phrase", 30.0), ("up", 8.0), ("down", 9.0), ("speed", 0.0), ("auto", 1.0), ("look", 2.0)]),
            pr(
                "Wokal — śpiew (długi look-ahead, opóźnienie)",
                &[("amount", 50.0), ("phrase", 20.0), ("up", 5.0), ("down", 6.0), ("speed", 0.0), ("auto", 1.0), ("look", 1.0)],
            ),
        ],
        FxKind::Half => {
            // (name, speed, loop, smooth, lo, hi, solo, mix)
            let h = |name, speed: f64, lp: f64, smooth: f64, lo: f64, hi: f64, solo: f64, mix: f64| {
                pr(name, &[("speed", speed), ("loop", lp), ("smooth", smooth), ("lo", lo), ("hi", hi), ("solo", solo), ("mix", mix)])
            };
            vec![
                h("Half-time — 1 takt", 1.0, 4.0, 10.0, 20.0, 20000.0, 0.0, 100.0),
                h("Bębny — ósemki, punch", 1.0, 1.0, -12.0, 20.0, 20000.0, 0.0, 100.0),
                h("Szesnastki — oktawa w dół", 1.0, 0.0, -8.0, 20.0, 20000.0, 0.0, 100.0),
                h("Triola — kwinta niżej", 0.0, 2.0, 10.0, 20.0, 20000.0, 0.0, 100.0),
                h("Kwinta — harmonia 50 %", 0.0, 3.0, 20.0, 20.0, 20000.0, 0.0, 50.0),
                h("4× — tekstura", 2.0, 4.0, 45.0, 20.0, 20000.0, 0.0, 100.0),
                h("Swell — od tyłu", 1.0, 3.0, 80.0, 20.0, 20000.0, 0.0, 100.0),
                h("FX — swoop", 1.0, 2.0, -70.0, 20.0, 20000.0, 0.0, 100.0),
                h("Tylko góra (sub zostaje)", 1.0, 4.0, 10.0, 150.0, 20000.0, 0.0, 100.0),
                h("Środek pasma — solo", 1.0, 2.0, 10.0, 300.0, 4000.0, 1.0, 100.0),
            ]
        }
        FxKind::Warp => vec![
            pr("Domyślny", &[]),
            pr("Half-time", &[("tslot", 1.0)]),
            pr("Sidechain 1/4", &[("vslot", 1.0)]),
            pr("Tape stop (pół taktu)", &[("tslot", 8.0)]),
            pr("Stutter 1/8 + bramka", &[("tslot", 5.0), ("vslot", 4.0)]),
            pr("Wyzwalanie na żywo (co ćwierćnutę, one-shot)", &[("trig", 3.0), ("oneshot", 1.0)]),
        ],
        FxKind::Chorus => {
            // (name, mode, rate Hz, depth, delay ms, feedback, width, safe bass Hz, tone Hz, mix)
            #[allow(clippy::too_many_arguments)]
            fn c(
                n: &'static str,
                mode: f64,
                rate: f64,
                depth: f64,
                delay: f64,
                fb: f64,
                width: f64,
                hp: f64,
                tone: f64,
                mix: f64,
            ) -> Preset {
                let kv = [
                    ("mode", mode),
                    ("rate", rate),
                    ("depth", depth),
                    ("delay", delay),
                    ("fb", fb),
                    ("width", width),
                    ("hp", hp),
                    ("tone", tone),
                    ("mix", mix),
                ];
                pr(n, &kv)
            }
            let mut swirl = c("Wir z tempem (1 takt)", 1.0, 0.6, 50.0, 15.0, -30.0, 200.0, 120.0, 14000.0, 45.0);
            swirl.params.extend([("sync", 1.0), ("div", 4.0)]);
            vec![
                c("Klasyczny chorus", 0.0, 0.6, 40.0, 12.0, 0.0, 100.0, 20.0, 20000.0, 50.0),
                c("Wokal — zagęszczenie", 0.0, 0.35, 18.0, 16.0, 0.0, 130.0, 150.0, 12000.0, 22.0),
                c("Szeroki syntezator", 1.0, 0.5, 55.0, 14.0, 0.0, 180.0, 20.0, 16000.0, 50.0),
                c("Vintage — dwa BBD", 0.0, 0.5, 70.0, 5.0, 0.0, 160.0, 80.0, 7000.0, 50.0),
                c("Czysta gitara lat 80", 0.0, 0.9, 45.0, 8.0, 15.0, 140.0, 60.0, 10000.0, 45.0),
                c("Bas — stabilny dół", 0.0, 0.45, 35.0, 10.0, 0.0, 120.0, 250.0, 9000.0, 45.0),
                c("Smyczki — ensemble", 1.0, 0.7, 35.0, 18.0, 0.0, 160.0, 100.0, 9000.0, 60.0),
                swirl,
                c("Vibrato", 2.0, 5.5, 35.0, 12.0, 0.0, 0.0, 20.0, 20000.0, 100.0),
            ]
        }
        FxKind::Phaser => {
            // (name, stages index, rate Hz, center Hz, depth, feedback, stereo °, mix)
            #[allow(clippy::too_many_arguments)]
            fn ph(n: &'static str, stages: f64, rate: f64, center: f64, depth: f64, fb: f64, stereo: f64, mix: f64) -> Preset {
                pr(
                    n,
                    &[
                        ("stages", stages),
                        ("rate", rate),
                        ("center", center),
                        ("depth", depth),
                        ("fb", fb),
                        ("stereo", stereo),
                        ("mix", mix),
                    ],
                )
            }
            let synced = |mut p: Preset, div: f64| {
                p.params.extend([("sync", 1.0), ("div", div)]);
                p
            };
            vec![
                ph("Klasyczny, 4 stopnie", 1.0, 0.5, 900.0, 70.0, 0.0, 90.0, 50.0),
                ph("Delikatny", 0.0, 0.2, 1200.0, 45.0, 10.0, 60.0, 35.0),
                ph("Głębokie przemiatanie", 4.0, 0.08, 700.0, 90.0, 45.0, 120.0, 50.0),
                synced(ph("Funk — gitara (1/8)", 2.0, 0.4, 1100.0, 60.0, 55.0, 0.0, 50.0), 1.0),
                ph("Odrzutowiec", 4.0, 0.05, 1500.0, 85.0, 85.0, 30.0, 50.0),
                ph("Wir stereo", 3.0, 0.3, 800.0, 75.0, 35.0, 180.0, 50.0),
                ph("Pusty (ujemny feedback)", 2.0, 0.35, 600.0, 70.0, -60.0, 90.0, 50.0),
                synced(ph("Pad — przemiatanie (2 takty)", 3.0, 0.4, 900.0, 80.0, 40.0, 90.0, 50.0), 5.0),
            ]
        }
        FxKind::Gate => {
            // (name, thresh, hysteresis, ratio (100 = gate), floor, attack, hold, release, look index,
            // side-chain low cut, high cut), then any other overrides
            #[allow(clippy::too_many_arguments)]
            fn g(
                n: &'static str,
                thr: f64,
                hyst: f64,
                ratio: f64,
                floor: f64,
                att: f64,
                hold: f64,
                rel: f64,
                look: f64,
                schp: f64,
                sclp: f64,
                kv: &[(&'static str, f64)],
            ) -> Preset {
                let mut p = pr(n, kv);
                p.params.extend([
                    ("thr", thr),
                    ("hyst", hyst),
                    ("ratio", ratio),
                    ("floor", floor),
                    ("att", att),
                    ("hold", hold),
                    ("rel", rel),
                    ("look", look),
                    ("schp", schp),
                    ("sclp", sclp),
                ]);
                p
            }
            let (duck, rms) = (("mode", 1.0), ("det", 1.0));
            vec![
                g("Bramka — uniwersalna", -40.0, 4.0, 100.0, -80.0, 1.0, 40.0, 120.0, 0.0, 20.0, 20000.0, &[]),
                g("Wokal — naturalne czyszczenie", -45.0, 6.0, 3.0, -14.0, 4.0, 80.0, 220.0, 2.0, 120.0, 8000.0, &[rms]),
                g("Stopa — krótko i mocno", -22.0, 4.0, 100.0, -30.0, 0.2, 35.0, 110.0, 2.0, 20.0, 300.0, &[]),
                g("Werbel — bez przesłuchów", -20.0, 5.0, 8.0, -14.0, 0.3, 40.0, 160.0, 2.0, 180.0, 3500.0, &[]),
                g("Tomy — czyste wybrzmienie", -24.0, 6.0, 100.0, -24.0, 0.4, 70.0, 340.0, 2.0, 70.0, 900.0, &[]),
                g("Gitara — bez szumu i brumu", -50.0, 6.0, 6.0, -60.0, 1.5, 50.0, 180.0, 0.0, 100.0, 5000.0, &[rms]),
                g("Ekspander — delikatnie", -32.0, 3.0, 1.8, -10.0, 8.0, 60.0, 280.0, 0.0, 20.0, 20000.0, &[rms]),
                g("Trance gate (sidechain)", -24.0, 2.0, 100.0, -80.0, 1.0, 15.0, 45.0, 1.0, 20.0, 20000.0, &[]),
                g("Ducking — bas pod stopę", -20.0, 2.0, 100.0, -12.0, 1.5, 20.0, 130.0, 1.0, 40.0, 300.0, &[duck]),
                g("Ducking — muzyka pod lektora", -30.0, 4.0, 4.0, -10.0, 15.0, 180.0, 450.0, 2.0, 150.0, 6000.0, &[duck, rms]),
                g("Gated reverb — werbel lat 80.", -18.0, 3.0, 100.0, -80.0, 0.5, 140.0, 65.0, 1.0, 20.0, 20000.0, &[]),
            ]
        }
        FxKind::Filter => {
            use crate::dsp::filter::{BP, DJ, HP, LADDER, LP};
            // (name, type, cutoff Hz, resonance %, drive dB), then any other overrides
            let f = |n: &'static str, ty: usize, cutoff: f64, res: f64, drive: f64, kv: &[(&'static str, f64)]| {
                let mut p = pr(n, kv);
                p.params.extend([("type", ty as f64), ("cutoff", cutoff), ("res", res), ("drive", drive)]);
                p
            };
            // LFO locked to the song: depth (oct), period (DIVS index), shape (SHAPES index)
            let lfo = |depth: f64, div: f64, shape: f64| [("sync", 1.0), ("lfo", depth), ("div", div), ("shape", shape)];
            let slope12 = ("slope", 0.0);
            vec![
                f("Ciepły low-pass (ladder)", LADDER, 1600.0, 25.0, 3.0, &[]),
                f("House — zamknięty low-pass", LADDER, 420.0, 35.0, 4.0, &[]),
                f("Narastanie — high-pass (4 takty)", HP, 490.0, 45.0, 2.0, &[lfo(3.0, 6.0, 2.0).as_slice(), &[slope12]].concat()),
                f("Wah — ćwierćnuty", BP, 750.0, 68.0, 6.0, &[lfo(1.4, 2.0, 1.0).as_slice(), &[slope12]].concat()),
                f("Auto-wah — gitara, bas", BP, 320.0, 62.0, 5.0, &[("env", 3.2), ("eatt", 4.0), ("erel", 110.0)]),
                f("Rytmiczny filtr 1/8", LADDER, 380.0, 40.0, 4.0, &lfo(3.5, 1.0, 3.0)),
                f("Lo-fi — telefon", BP, 1350.0, 28.0, 12.0, &[]),
                f(
                    "Dub — rezonans stereo",
                    LADDER,
                    680.0,
                    78.0,
                    8.0,
                    &[lfo(2.2, 2.0, 0.0).as_slice(), &[("stereo", 110.0), ("env", 0.6), ("erel", 240.0)]].concat(),
                ),
                f("Pompowanie (sidechain od stopy)", LADDER, 14000.0, 20.0, 2.0, &[("env", -4.5), ("eatt", 2.0), ("erel", 140.0)]),
                f(
                    "Acid — 303",
                    LADDER,
                    260.0,
                    86.0,
                    14.0,
                    &[lfo(1.0, 0.0, 3.0).as_slice(), &[("env", 3.8), ("eatt", 2.0), ("erel", 90.0)]].concat(),
                ),
                f("S&H — losowe kroki 1/16", LP, 900.0, 55.0, 0.0, &lfo(2.0, 0.0, 5.0)),
                f("DJ — przejście", DJ, 1600.0, 30.0, 0.0, &[]),
            ]
        }
        FxKind::Stereo => {
            // (name, width %, spread %, bass mono, mono below Hz)
            let st = |n: &'static str, width: f64, spread: f64, bass: f64, bassf: f64| {
                pr(n, &[("width", width), ("spread", spread), ("bass", bass), ("bassf", bassf)])
            };
            vec![
                st("Bez zmian", 100.0, 0.0, 0.0, 120.0),
                st("Bas w mono (120 Hz)", 100.0, 0.0, 1.0, 120.0),
                st("Szerzej, bas w mono", 140.0, 0.0, 1.0, 150.0),
                st("Mono → stereo (spread)", 100.0, 60.0, 1.0, 150.0),
                st("Wokal — dubel szeroki", 120.0, 35.0, 1.0, 200.0),
                st("Pad — bardzo szeroko", 170.0, 40.0, 1.0, 200.0),
                st("Węziej (70 %)", 70.0, 0.0, 0.0, 120.0),
                st("Mono", 0.0, 0.0, 0.0, 120.0),
            ]
        }
        FxKind::Analyzer => vec![
            pr("Streaming (−14 LUFS)", &[("target", 1.0)]),
            pr("Głośno (−9 LUFS)", &[("target", 2.0)]),
            pr("Broadcast (−23 LUFS)", &[("target", 3.0)]),
        ],
        FxKind::Multiband => {
            // (name, depth, time, up, down, in, out, low/mid, mid/high, band gains)
            #[allow(clippy::too_many_arguments)]
            fn mb(
                n: &'static str,
                depth: f64,
                time: f64,
                up: f64,
                down: f64,
                inp: f64,
                out: f64,
                xlo: f64,
                xhi: f64,
                g: [f64; 3],
            ) -> Preset {
                pr(
                    n,
                    &[
                        ("depth", depth),
                        ("time", time),
                        ("up", up),
                        ("down", down),
                        ("in", inp),
                        ("out", out),
                        ("xlo", xlo),
                        ("xhi", xhi),
                        ("gl", g[0]),
                        ("gm", g[1]),
                        ("gh", g[2]),
                    ],
                )
            }
            vec![
                mb("Domyślny — klej", 40.0, 100.0, 100.0, 100.0, 0.0, 0.0, 88.3, 2500.0, [0.0, 0.0, 0.0]),
                mb("Klasyczny OTT (100 %)", 100.0, 100.0, 100.0, 100.0, 0.0, 0.0, 88.3, 2500.0, [0.0, 0.0, 0.0]),
                mb("Hi-haty — chrupko", 45.0, 40.0, 110.0, 90.0, 0.0, 0.0, 120.0, 3200.0, [-6.0, -1.0, 2.0]),
                mb("Lead — gęsto", 65.0, 80.0, 125.0, 110.0, 0.0, -1.5, 100.0, 2400.0, [-3.0, 1.0, 1.5]),
                mb("808 — trzyma dół", 40.0, 160.0, 40.0, 120.0, 0.0, 0.0, 90.0, 1200.0, [0.0, -1.0, -6.0]),
                mb("Wokal — bliżej", 25.0, 90.0, 90.0, 85.0, 0.0, 0.0, 110.0, 3000.0, [-6.0, 0.0, 1.5]),
                mb("Pad — powietrze", 50.0, 150.0, 140.0, 60.0, 0.0, -1.0, 150.0, 3500.0, [-3.0, -1.0, 2.0]),
                mb("Master — lekko", 12.0, 150.0, 55.0, 75.0, 0.0, 0.0, 95.0, 2800.0, [0.0, 0.0, 0.0]),
            ]
        }
        // name, then the overrides on top of the defaults (mirrored by the UI mock, mockData.ts)
        FxKind::Patina => vec![
            pr(
                "Ciepła kaseta",
                &[
                    ("noise", 25.0),
                    ("ntype", 3.0),
                    ("nfollow", 30.0),
                    ("wobble", 18.0),
                    ("wrate", 0.7),
                    ("flutter", 30.0),
                    ("drive", 25.0),
                    ("wear", 30.0),
                    ("highcut", 16000.0),
                ],
            ),
            pr(
                "Taśma — klej na bus",
                &[("wobble", 6.0), ("wrate", 0.8), ("drive", 18.0), ("wear", 15.0), ("tape", 2.0), ("lowcut", 25.0), ("wander", 20.0)],
            ),
            pr("Tylko szum winylu", &[("noise", 40.0), ("ntype", 0.0)]),
            pr(
                "Winyl — kurz i trzaski",
                &[
                    ("noise", 28.0),
                    ("ntype", 1.0),
                    ("nfollow", 45.0),
                    ("wobble", 15.0),
                    ("wrate", 0.556),
                    ("flutter", 10.0),
                    ("drive", 20.0),
                    ("dstyle", 3.0),
                    ("dlow", 150.0),
                    ("dhigh", 8000.0),
                    ("wear", 15.0),
                    ("tape", 1.0),
                    ("lowcut", 40.0),
                    ("highcut", 14000.0),
                    ("width", 90.0),
                ],
            ),
            pr(
                "Lo-fi hip-hop — klawisze",
                &[
                    ("noise", 35.0),
                    ("nfollow", 35.0),
                    ("wobble", 40.0),
                    ("wrate", 1.0),
                    ("wstereo", 40.0),
                    ("drive", 30.0),
                    ("dstyle", 3.0),
                    ("dlow", 200.0),
                    ("dhigh", 6000.0),
                    ("digital", 15.0),
                    ("srate", 22000.0),
                    ("dsmooth", 45.0),
                    ("wear", 35.0),
                    ("drops", 10.0),
                    ("lowcut", 60.0),
                    ("highcut", 11000.0),
                    ("tone", -20.0),
                    ("width", 110.0),
                ],
            ),
            pr(
                "Sampler 12-bit — bębny",
                &[
                    ("digital", 85.0),
                    ("srate", 26040.0),
                    ("bits", 12.0),
                    ("dsmooth", 50.0),
                    ("drive", 25.0),
                    ("dstyle", 2.0),
                    ("wear", 12.0),
                    ("tape", 1.0),
                    ("highcut", 15000.0),
                    ("wander", 10.0),
                ],
            ),
            pr(
                "Lo-fi house — akordy",
                &[
                    ("noise", 30.0),
                    ("ntype", 1.0),
                    ("nfollow", 65.0),
                    ("wobble", 24.0),
                    ("wrate", 2.0),
                    ("wstereo", 60.0),
                    ("drive", 30.0),
                    ("dlow", 180.0),
                    ("dhigh", 9000.0),
                    ("digital", 20.0),
                    ("srate", 22000.0),
                    ("wear", 34.0),
                    ("tape", 1.0),
                    ("drops", 14.0),
                    ("dstereo", 1.0),
                    ("lowcut", 50.0),
                    ("highcut", 11500.0),
                    ("tone", -15.0),
                    ("width", 115.0),
                ],
            ),
            pr(
                "Rozmarzony pad",
                &[
                    ("noise", 15.0),
                    ("ntype", 4.0),
                    ("nfollow", 50.0),
                    ("wobble", 45.0),
                    ("wrate", 0.4),
                    ("flutter", 15.0),
                    ("wstereo", 100.0),
                    ("drive", 15.0),
                    ("dlow", 250.0),
                    ("dhigh", 10000.0),
                    ("wear", 20.0),
                    ("tape", 1.0),
                    ("drops", 8.0),
                    ("dstereo", 1.0),
                    ("highcut", 13000.0),
                    ("width", 130.0),
                    ("out", 1.5),
                ],
            ),
            pr(
                "Wokal — ziarno",
                &[
                    ("drive", 30.0),
                    ("dstyle", 1.0),
                    ("dlow", 600.0),
                    ("dhigh", 7500.0),
                    ("wobble", 8.0),
                    ("wrate", 1.4),
                    ("wear", 12.0),
                    ("tape", 2.0),
                    ("lowcut", 80.0),
                ],
            ),
            pr(
                "808 — kolor",
                &[
                    ("drive", 45.0),
                    ("dstyle", 3.0),
                    ("dlow", 90.0),
                    ("dhigh", 3500.0),
                    ("digital", 15.0),
                    ("srate", 24000.0),
                    ("dsmooth", 55.0),
                    ("wear", 10.0),
                    ("tape", 2.0),
                    ("wander", 10.0),
                ],
            ),
            pr(
                "Walkman",
                &[
                    ("noise", 25.0),
                    ("ntype", 3.0),
                    ("nfollow", 40.0),
                    ("wobble", 36.0),
                    ("wrate", 1.3),
                    ("flutter", 60.0),
                    ("wstereo", 30.0),
                    ("drive", 22.0),
                    ("wear", 50.0),
                    ("drops", 18.0),
                    ("dstereo", 1.0),
                    ("lowcut", 95.0),
                    ("highcut", 8000.0),
                    ("width", 85.0),
                    ("out", 1.0),
                ],
            ),
            pr(
                "VHS — wspomnienie",
                &[
                    ("noise", 30.0),
                    ("ntype", 3.0),
                    ("nfollow", 40.0),
                    ("wobble", 58.0),
                    ("wrate", 0.9),
                    ("flutter", 65.0),
                    ("wstereo", 80.0),
                    ("drive", 28.0),
                    ("dlow", 120.0),
                    ("dhigh", 9000.0),
                    ("wear", 52.0),
                    ("drops", 35.0),
                    ("dstereo", 1.0),
                    ("wander", 60.0),
                    ("lowcut", 55.0),
                    ("highcut", 6500.0),
                    ("tone", -25.0),
                    ("width", 115.0),
                    ("out", 1.0),
                ],
            ),
            pr(
                "Stara płyta 78",
                &[
                    ("noise", 32.0),
                    ("ntype", 2.0),
                    ("nfollow", 50.0),
                    ("wobble", 30.0),
                    ("wrate", 1.3),
                    ("flutter", 20.0),
                    ("drive", 45.0),
                    ("dstyle", 3.0),
                    ("dlow", 250.0),
                    ("dhigh", 5000.0),
                    ("wear", 30.0),
                    ("lowcut", 220.0),
                    ("highcut", 5200.0),
                    ("tone", -10.0),
                    ("width", 0.0),
                    ("out", 2.0),
                ],
            ),
            pr(
                "Telefon / radio AM",
                &[
                    ("noise", 30.0),
                    ("ntype", 5.0),
                    ("drive", 45.0),
                    ("dstyle", 4.0),
                    ("dlow", 400.0),
                    ("dhigh", 3200.0),
                    ("digital", 60.0),
                    ("srate", 8000.0),
                    ("bits", 8.0),
                    ("dsmooth", 30.0),
                    ("wear", 20.0),
                    ("lowcut", 380.0),
                    ("highcut", 3400.0),
                    ("tone", 5.0),
                    ("width", 0.0),
                    ("out", 3.0),
                ],
            ),
            pr(
                "Zepsuta kaseta",
                &[
                    ("noise", 32.0),
                    ("ntype", 3.0),
                    ("nroute", 1.0),
                    ("nfollow", 30.0),
                    ("wobble", 80.0),
                    ("wrate", 0.7),
                    ("flutter", 55.0),
                    ("wstereo", 60.0),
                    ("drive", 45.0),
                    ("dstyle", 4.0),
                    ("dlow", 150.0),
                    ("dhigh", 7000.0),
                    ("wear", 70.0),
                    ("drops", 65.0),
                    ("dstereo", 1.0),
                    ("wander", 65.0),
                    ("lowcut", 70.0),
                    ("highcut", 8000.0),
                    ("tone", -20.0),
                    ("out", 1.5),
                ],
            ),
            pr(
                "Totalna destrukcja",
                &[
                    ("noise", 40.0),
                    ("ntype", 2.0),
                    ("nroute", 1.0),
                    ("nfollow", 60.0),
                    ("wobble", 90.0),
                    ("wrate", 0.85),
                    ("flutter", 80.0),
                    ("wstereo", 90.0),
                    ("drive", 85.0),
                    ("dstyle", 4.0),
                    ("dlow", 100.0),
                    ("dhigh", 12000.0),
                    ("digital", 80.0),
                    ("srate", 7500.0),
                    ("bits", 6.0),
                    ("dsmooth", 30.0),
                    ("wear", 75.0),
                    ("drops", 75.0),
                    ("dstereo", 1.0),
                    ("wander", 70.0),
                    ("lowcut", 65.0),
                    ("highcut", 6000.0),
                ],
            ),
        ],
        // name, then the overrides on top of the defaults (the defaults are "Aksamitna chmura").
        // Every preset sets all three stage mixes it uses, so none inherits a stage it does not use.
        FxKind::Bloom => vec![
            pr("Aksamitna chmura", &[]),
            pr(
                "Szklana katedra",
                &[
                    ("gsize", 600.0),
                    ("gdens", 10.0),
                    ("gspray", 1.0),
                    ("gpmode", 0.0),
                    ("gpspray", 20.0),
                    ("grev", 50.0),
                    ("gfb", 20.0),
                    ("rmix", 0.0),
                    ("smix", 70.0),
                    ("spitch", 6.0),
                    ("samt", 70.0),
                    ("sfb", 68.0),
                    ("sdiff", 80.0),
                    ("sdamp", 4500.0),
                    ("duck", 40.0),
                    ("lowcut", 260.0),
                    ("highcut", 11000.0),
                ],
            ),
            pr(
                "Smyczki z gitary",
                &[
                    ("gsize", 650.0),
                    ("gdens", 20.0),
                    ("gspray", 0.6),
                    ("gpspray", 0.0),
                    ("grev", 0.0),
                    ("gpan", 70.0),
                    ("gfb", 0.0),
                    ("rmix", 30.0),
                    ("rvoice", 1.0),
                    ("rdecay", 3.0),
                    ("rbright", 40.0),
                    ("smix", 45.0),
                    ("samt", 0.0),
                    ("sfb", 75.0),
                    ("sdiff", 90.0),
                    ("sdamp", 4500.0),
                    ("lowcut", 100.0),
                ],
            ),
            pr(
                "Zamrożony akord",
                &[
                    ("gsize", 800.0),
                    ("gdens", 24.0),
                    ("gspray", 0.4),
                    ("gpspray", 0.0),
                    ("grev", 50.0),
                    ("gpan", 70.0),
                    ("gfb", 70.0),
                    ("rmix", 0.0),
                    ("smix", 50.0),
                    ("samt", 0.0),
                    ("sfb", 85.0),
                    ("sdiff", 95.0),
                    ("sdamp", 5000.0),
                    ("lowcut", 80.0),
                ],
            ),
            pr(
                "Lodowiec",
                &[
                    ("gsize", 800.0),
                    ("gdens", 8.0),
                    ("gspray", 3.0),
                    ("gpmode", 0.0),
                    ("gpspray", 30.0),
                    ("grev", 50.0),
                    ("gfb", 50.0),
                    ("rmix", 60.0),
                    ("rvoice", 0.0),
                    ("rdecay", 8.0),
                    ("rbright", 35.0),
                    ("rinharm", 5.0),
                    ("smix", 60.0),
                    ("spitch", 2.0),
                    ("samt", 30.0),
                    ("sfb", 85.0),
                    ("sdiff", 95.0),
                    ("sdamp", 2600.0),
                    ("lowcut", 110.0),
                    ("gpitch", 0.0),
                ],
            ),
            pr(
                "Organy podziemne",
                &[
                    ("gsize", 700.0),
                    ("gdens", 12.0),
                    ("gspray", 1.5),
                    ("gpmode", 0.0),
                    ("gpspray", 60.0),
                    ("grev", 60.0),
                    ("gfb", 20.0),
                    ("rmix", 0.0),
                    ("rvoice", 1.0),
                    ("rdecay", 2.2),
                    ("rbright", 30.0),
                    ("smix", 75.0),
                    ("spitch", 2.0),
                    ("samt", 60.0),
                    ("sfb", 80.0),
                    ("sdiff", 90.0),
                    ("sdamp", 2500.0),
                    ("lowcut", 90.0),
                ],
            ),
            pr(
                "Anielski pył",
                &[
                    ("gsize", 120.0),
                    ("gdens", 16.0),
                    ("gspray", 0.25),
                    ("gpitch", 12.0),
                    ("gpspray", 0.0),
                    ("grev", 0.0),
                    ("gpan", 90.0),
                    ("gfb", 0.0),
                    ("rmix", 0.0),
                    ("smix", 65.0),
                    ("spitch", 1.0),
                    ("samt", 60.0),
                    ("sfb", 65.0),
                    ("sdiff", 90.0),
                    ("ssync", 3.0),
                    ("sdamp", 6000.0),
                    ("duck", 50.0),
                    ("lowcut", 240.0),
                    ("highcut", 9000.0),
                ],
            ),
            pr(
                "Odwrócona aureola",
                &[
                    ("gmix", 100.0),
                    ("gsize", 450.0),
                    ("gdens", 12.0),
                    ("gspray", 0.5),
                    ("gpspray", 0.0),
                    ("grev", 100.0),
                    ("gpan", 70.0),
                    ("gfb", 15.0),
                    ("rmix", 0.0),
                    ("smix", 50.0),
                    ("spitch", 0.0),
                    ("samt", 45.0),
                    ("sfb", 60.0),
                    ("sdiff", 70.0),
                    ("sdamp", 3500.0),
                    ("lowcut", 220.0),
                    ("highcut", 10000.0),
                ],
            ),
            pr(
                "Kryształowe echa",
                &[
                    ("gmix", 40.0),
                    ("gsize", 200.0),
                    ("gdens", 8.0),
                    ("gspray", 0.1),
                    ("gpspray", 0.0),
                    ("grev", 100.0),
                    ("gfb", 0.0),
                    ("rmix", 0.0),
                    ("smix", 50.0),
                    ("spitch", 0.0),
                    ("samt", 70.0),
                    ("sfb", 55.0),
                    ("sdiff", 15.0),
                    ("ssync", 2.0),
                    ("sdamp", 6000.0),
                    ("duck", 30.0),
                    ("lowcut", 180.0),
                    ("highcut", 10000.0),
                ],
            ),
            pr(
                "Oktawa w górę",
                &[
                    ("gsize", 250.0),
                    ("gdens", 20.0),
                    ("gspray", 0.6),
                    ("gpitch", 12.0),
                    ("gpmode", 0.0),
                    ("gpspray", 20.0),
                    ("grev", 30.0),
                    ("gfb", 10.0),
                    ("rmix", 0.0),
                    ("smix", 40.0),
                    ("spitch", 0.0),
                    ("samt", 30.0),
                    ("sfb", 70.0),
                    ("sdiff", 90.0),
                    ("sdamp", 6000.0),
                    ("lowcut", 200.0),
                    ("highcut", 9000.0),
                ],
            ),
            pr(
                "Zatopiony gamelan",
                &[
                    ("route", 1.0),
                    ("gmix", 60.0),
                    ("gsize", 95.0),
                    ("gdens", 12.0),
                    ("gspray", 0.3),
                    ("gpmode", 0.0),
                    ("gpspray", 30.0),
                    ("grev", 40.0),
                    ("gpan", 75.0),
                    ("gfb", 0.0),
                    ("rmix", 85.0),
                    ("rvoice", 1.0),
                    ("rdecay", 2.8),
                    ("rbright", 72.0),
                    ("rinharm", 62.0),
                    ("smix", 35.0),
                    ("samt", 0.0),
                    ("sfb", 70.0),
                    ("sdiff", 90.0),
                    ("sdamp", 6000.0),
                ],
            ),
            pr(
                "Pozytywka",
                &[
                    ("gmix", 0.0),
                    ("rmix", 100.0),
                    ("rvoice", 0.0),
                    ("rdecay", 0.9),
                    ("rbright", 88.0),
                    ("rinharm", 84.0),
                    ("smix", 40.0),
                    ("spitch", 0.0),
                    ("samt", 50.0),
                    ("sfb", 55.0),
                    ("sdiff", 25.0),
                    ("ssync", 1.0),
                    ("sdamp", 12000.0),
                    ("lowcut", 250.0),
                ],
            ),
            pr(
                "Dzwony",
                &[
                    ("gmix", 0.0),
                    ("rmix", 100.0),
                    ("rvoice", 0.0),
                    ("rdecay", 6.0),
                    ("rbright", 60.0),
                    ("rinharm", 70.0),
                    ("smix", 45.0),
                    ("samt", 20.0),
                    ("sfb", 80.0),
                    ("sdiff", 90.0),
                    ("sdamp", 6000.0),
                    ("lowcut", 100.0),
                ],
            ),
            pr(
                "Struny rezonansowe",
                &[
                    ("gmix", 0.0),
                    ("rmix", 100.0),
                    ("rvoice", 2.0),
                    ("rdecay", 5.0),
                    ("rbright", 45.0),
                    ("rinharm", 10.0),
                    ("smix", 35.0),
                    ("samt", 0.0),
                    ("sfb", 60.0),
                    ("sdiff", 85.0),
                    ("sdamp", 6000.0),
                    ("lowcut", 60.0),
                ],
            ),
            pr(
                "Arpeggio skali",
                &[
                    ("gsync", 3.0),
                    ("gsize", 180.0),
                    ("gspray", 0.15),
                    ("gpmode", 4.0),
                    ("gpspray", 0.0),
                    ("grev", 0.0),
                    ("gpan", 60.0),
                    ("gfb", 0.0),
                    ("rmix", 0.0),
                    ("smix", 35.0),
                    ("samt", 0.0),
                    ("sfb", 70.0),
                    ("sdiff", 85.0),
                    ("sdamp", 5000.0),
                    ("lrate", 2.0),
                    ("lshape", 4.0),
                    ("ldepth", 100.0),
                    ("ltarget", 3.0),
                    ("lowcut", 150.0),
                ],
            ),
            pr("Oddychający pad", &[("lrate", 3.0), ("lshape", 2.0), ("ldepth", 75.0), ("ltarget", 1.0), ("smix", 45.0)]),
            pr(
                "Filtrowany puls",
                &[
                    ("gsize", 300.0),
                    ("gdens", 20.0),
                    ("fcut", 5000.0),
                    ("fres", 60.0),
                    ("drive", 35.0),
                    ("lrate", 2.0),
                    ("lshape", 3.0),
                    ("ldepth", 70.0),
                    ("ltarget", 0.0),
                    ("smix", 30.0),
                    ("lowcut", 120.0),
                ],
            ),
            pr(
                "Pryzmat 1/16",
                &[
                    ("gsync", 2.0),
                    ("gsize", 110.0),
                    ("gspray", 0.15),
                    ("gpmode", 0.0),
                    ("gpspray", 40.0),
                    ("grev", 45.0),
                    ("gpan", 85.0),
                    ("gfb", 0.0),
                    ("rmix", 70.0),
                    ("rvoice", 1.0),
                    ("rdecay", 0.18),
                    ("rbright", 75.0),
                    ("rinharm", 20.0),
                    ("smix", 25.0),
                    ("lowcut", 120.0),
                    ("samt", 0.0),
                    ("sfb", 60.0),
                    ("sdiff", 85.0),
                    ("sdamp", 6000.0),
                ],
            ),
            pr(
                "Szklane krople",
                &[
                    ("gsync", 2.0),
                    ("gsize", 120.0),
                    ("gspray", 0.1),
                    ("gpmode", 1.0),
                    ("gpspray", 40.0),
                    ("grev", 0.0),
                    ("gpan", 80.0),
                    ("gfb", 0.0),
                    ("rmix", 0.0),
                    ("smix", 45.0),
                    ("spitch", 0.0),
                    ("samt", 50.0),
                    ("sfb", 60.0),
                    ("sdiff", 60.0),
                    ("ssync", 0.0),
                    ("sdamp", 6000.0),
                    ("lowcut", 300.0),
                    ("highcut", 9000.0),
                ],
            ),
            pr(
                "Wstecz na ósemki",
                &[
                    ("gsync", 3.0),
                    ("gsize", 220.0),
                    ("gspray", 0.25),
                    ("gpspray", 0.0),
                    ("grev", 100.0),
                    ("gpan", 50.0),
                    ("gfb", 0.0),
                    ("rmix", 0.0),
                    ("smix", 30.0),
                    ("samt", 0.0),
                    ("sfb", 60.0),
                    ("sdiff", 85.0),
                    ("sdamp", 7000.0),
                    ("lowcut", 80.0),
                ],
            ),
            pr(
                "Mgła",
                &[
                    ("gsize", 140.0),
                    ("gdens", 24.0),
                    ("gspray", 1.2),
                    ("gpmode", 2.0),
                    ("gpspray", 60.0),
                    ("grev", 60.0),
                    ("gpan", 100.0),
                    ("gfb", 0.0),
                    ("rmix", 0.0),
                    ("smix", 55.0),
                    ("samt", 0.0),
                    ("sfb", 62.0),
                    ("sdiff", 95.0),
                    ("sdamp", 4000.0),
                    ("lowcut", 260.0),
                    ("highcut", 7000.0),
                ],
            ),
            pr(
                "Zardzewiała struna",
                &[
                    ("route", 1.0),
                    ("gsize", 160.0),
                    ("gdens", 12.0),
                    ("gspray", 0.8),
                    ("gpmode", 0.0),
                    ("gpspray", 0.0),
                    ("grev", 80.0),
                    ("gfb", 0.0),
                    ("rmix", 60.0),
                    ("rvoice", 1.0),
                    ("rdecay", 3.5),
                    ("rbright", 55.0),
                    ("rinharm", 6.0),
                    ("smix", 35.0),
                    ("samt", 0.0),
                    ("sfb", 70.0),
                    ("sdiff", 90.0),
                    ("sdamp", 4000.0),
                    ("lowcut", 90.0),
                    ("drive", 45.0),
                    ("fcut", 6500.0),
                    ("fres", 20.0),
                ],
            ),
            pr(
                "Pod wodą",
                &[
                    ("gsize", 300.0),
                    ("gdens", 10.0),
                    ("gspray", 0.5),
                    ("gpitch", -12.0),
                    ("gpspray", 0.0),
                    ("grev", 30.0),
                    ("gfb", 10.0),
                    ("rmix", 0.0),
                    ("smix", 50.0),
                    ("samt", 0.0),
                    ("sfb", 70.0),
                    ("sdiff", 90.0),
                    ("sdamp", 1500.0),
                    ("lowcut", 150.0),
                    ("highcut", 20000.0),
                    ("fcut", 2400.0),
                    ("fres", 35.0),
                    ("lrate", 5.0),
                    ("lshape", 0.0),
                    ("ldepth", 45.0),
                    ("ltarget", 0.0),
                ],
            ),
        ],
        FxKind::Master => vec![],
        FxKind::Ilimit => vec![
            pr("Default", &[]),
            pr("Master: loud and safe", &[("gain", 4.0), ("ceil", -0.3), ("latt", 2.0), ("lrel", 120.0), ("sat", -1.5)]),
            pr(
                "Vocal: comp 4:1",
                &[
                    ("tab", 1.0),
                    ("thr", -18.0),
                    ("ratio", 4.0),
                    ("knee", 40.0),
                    ("catt", 5.0),
                    ("crel", 120.0),
                    ("gain", 3.0),
                    ("ceil", -0.5),
                ],
            ),
            pr(
                "Drums: punch",
                &[("tab", 1.0), ("thr", -14.0), ("ratio", 3.0), ("catt", 20.0), ("crel", 80.0), ("gain", 2.0), ("sat", -3.0)],
            ),
            pr("808: glue + saturate", &[("gain", 3.0), ("sat", -4.0), ("ceil", -0.5), ("latt", 1.0), ("lrel", 60.0)]),
            pr("Gated snare", &[("ggain", 0.0), ("gthr", -30.0), ("grel", 250.0)]),
        ],
        FxKind::Ireverb => vec![
            pr("Default", &[]),
            pr("Small room", &[("size", 20.0), ("dec", 0.6), ("delay", 5.0), ("er", 45.0), ("wet", 20.0), ("damp", 7000.0)]),
            pr(
                "Vocal plate",
                &[
                    ("size", 45.0),
                    ("dec", 1.8),
                    ("delay", 30.0),
                    ("diff", 100.0),
                    ("lcut", 250.0),
                    ("hcut", 9000.0),
                    ("er", 15.0),
                    ("wet", 22.0),
                ],
            ),
            pr(
                "Medium hall",
                &[
                    ("size", 62.0),
                    ("dec", 2.4),
                    ("delay", 24.0),
                    ("lcut", 180.0),
                    ("hcut", 8200.0),
                    ("er", 35.0),
                    ("wet", 22.0),
                    ("bass", 1.2),
                    ("cross", 220.0),
                    ("damp", 6500.0),
                ],
            ),
            pr(
                "Large hall",
                &[("size", 85.0), ("dec", 4.5), ("delay", 40.0), ("lcut", 150.0), ("er", 30.0), ("wet", 25.0), ("damp", 6000.0)],
            ),
            pr("Cathedral", &[("size", 100.0), ("dec", 9.0), ("delay", 60.0), ("bass", 1.4), ("damp", 5000.0), ("wet", 28.0)]),
            pr("Drum room", &[("size", 30.0), ("dec", 0.9), ("delay", 2.0), ("er", 60.0), ("wet", 18.0), ("diff", 80.0)]),
            pr("Send: wet only", &[("dry", 0.0), ("wet", 100.0), ("er", 40.0)]),
        ],
        FxKind::Imax => vec![
            pr("A · 808s, sub, kicks", &[("mode", 0.0), ("amount", 40.0)]),
            pr("B · synths, warmth", &[("mode", 1.0), ("amount", 40.0)]),
            pr("C · keys, strings, guitar", &[("mode", 2.0), ("amount", 40.0)]),
            pr("D · just control", &[("mode", 3.0), ("amount", 40.0)]),
        ],
        FxKind::Isqueeze => vec![
            pr("Default", &[]),
            pr("Bit grit", &[("square", 55.0), ("mix", 70.0)]),
            pr("Stutter crush", &[("preserve", 40.0), ("relation", 1.0), ("amount", 8.0), ("mix", 80.0)]),
            pr("Lo-fi radio", &[("square", 40.0), ("freq", 3200.0), ("res", 30.0), ("post", 1.0)]),
            pr(
                "Telephone glitch",
                &[("square", 70.0), ("preserve", 12.0), ("impact", 3.0), ("amount", 5.0), ("freq", 2500.0), ("res", 40.0)],
            ),
        ],
        FxKind::Imaximus => vec![
            pr("Default", &[]),
            pr("Master: loud", &[("m_pre", 6.0), ("m_thres", -6.0), ("m_ceil", -0.3)]),
            pr("Master: gentle glue", &[("m_thres", -10.0), ("m_att", 10.0), ("m_rel", 250.0), ("m_ceil", -0.5)]),
            pr(
                "Tight low end",
                &[("lo_mode", 0.0), ("lo_thres", -12.0), ("lo_att", 5.0), ("lo_rel", 120.0), ("mid_mode", 1.0), ("hi_mode", 1.0)],
            ),
            pr(
                "Bright and loud",
                &[
                    ("lo_mode", 1.0),
                    ("mid_mode", 1.0),
                    ("hi_mode", 1.0),
                    ("hi_post", 2.0),
                    ("m_pre", 4.0),
                    ("m_thres", -4.0),
                    ("m_ceil", -0.3),
                ],
            ),
        ],
        FxKind::Iconv => vec![
            pr("Default", &[]),
            pr("Vocal plate", &[("space", 1.0), ("wet", 28.0), ("pre", 25.0)]),
            pr("Small room", &[("space", 0.0), ("wet", 35.0)]),
            pr("Big hall", &[("space", 2.0), ("wet", 40.0), ("pre", 40.0), ("len", 140.0)]),
            pr("Church", &[("space", 3.0), ("wet", 38.0), ("pre", 30.0)]),
            pr("Wash (self-convolved)", &[("space", 2.0), ("self", 100.0), ("wet", 55.0)]),
            pr("Wet only (for a send)", &[("dry", 0.0), ("wet", 100.0)]),
        ],
        FxKind::Ivocoder => vec![
            pr("Default", &[]),
            pr("Classic robot", &[("bands", 24.0), ("att", 1.0), ("dec", 30.0)]),
            pr("Clear voice (64 bands)", &[("bands", 64.0), ("order", 1.0), ("att", 1.0), ("dec", 25.0), ("mod", 10.0)]),
            pr("Big choir", &[("bands", 48.0), ("bw", 180.0), ("dec", 90.0)]),
            pr("Deep (formant down)", &[("formant", -5.0)]),
            pr("Chipmunk (formant up)", &[("formant", 6.0)]),
        ],
        FxKind::Ishaper => vec![
            pr("Default", &[]),
            pr("Swap sides", &[("ll", 0.0), ("rl", 100.0), ("lr", 100.0), ("rr", 0.0)]),
            pr("Mono", &[("ll", 50.0), ("rl", 50.0), ("lr", 50.0), ("rr", 50.0)]),
            pr("Sides only", &[("ll", 50.0), ("rl", -50.0), ("lr", -50.0), ("rr", 50.0)]),
            pr("Haas wide (right 12 ms)", &[("delay", 12.0)]),
            pr("Haas wide (left 8 ms)", &[("delay", -8.0)]),
            pr("Mono to wide", &[("ll", 50.0), ("rl", 50.0), ("lr", 50.0), ("rr", 50.0), ("delay", 15.0), ("pre", 1.0)]),
        ],
        FxKind::Iclip => vec![
            pr("Default", &[]),
            pr("Gentle", &[("thres", -3.0)]),
            pr("Drums: shave peaks", &[("thres", -6.0), ("post", 2.0)]),
            pr("Before the limiter", &[("thres", -2.0)]),
            pr("Hard clip", &[("thres", -4.0), ("hard", 1.0), ("post", 1.0)]),
        ],
        FxKind::Iflang => vec![
            pr("Default", &[]),
            pr(
                "Wide unison",
                &[
                    ("ord", 8.0),
                    ("depth", 25.0),
                    ("spd", 0.3),
                    ("del", 12.0),
                    ("sprd", 90.0),
                    ("cross", -30.0),
                    ("dry", 60.0),
                    ("wet", 80.0),
                ],
            ),
            pr("Classic sweep", &[("ord", 1.0), ("depth", 80.0), ("spd", 0.2), ("del", 1.5), ("sprd", 0.0), ("dry", 70.0), ("wet", 70.0)]),
            pr("Lush chorus", &[("ord", 6.0), ("depth", 35.0), ("spd", 0.8), ("del", 18.0), ("sprd", 70.0), ("dry", 80.0), ("wet", 50.0)]),
            pr("Jet", &[("ord", 2.0), ("depth", 100.0), ("spd", 0.1), ("del", 0.8), ("sprd", 20.0), ("dry", 70.0), ("wet", -70.0)]),
        ],
        FxKind::Imb => vec![
            pr("Default", &[]),
            pr(
                "Master glue",
                &[
                    ("lthr", -18.0),
                    ("lratio", 2.0),
                    ("mthr", -20.0),
                    ("mratio", 1.8),
                    ("hthr", -22.0),
                    ("hratio", 2.0),
                    ("latt", 20.0),
                    ("matt", 10.0),
                    ("hatt", 5.0),
                    ("lrel", 200.0),
                    ("mrel", 150.0),
                    ("hrel", 100.0),
                ],
            ),
            pr(
                "Loud master",
                &[
                    ("gain", 3.0),
                    ("lthr", -24.0),
                    ("lratio", 4.0),
                    ("mthr", -24.0),
                    ("mratio", 3.0),
                    ("hthr", -24.0),
                    ("hratio", 3.0),
                    ("lgain", 3.0),
                    ("mgain", 3.0),
                    ("hgain", 3.0),
                ],
            ),
            pr("Tame the lows", &[("xlh", 150.0), ("xml", 150.0), ("lthr", -24.0), ("lratio", 5.0), ("latt", 30.0), ("lrel", 250.0)]),
            pr("Soften harsh highs", &[("xmh", 5000.0), ("xhl", 5000.0), ("hthr", -28.0), ("hratio", 4.0), ("hatt", 1.0), ("hrel", 60.0)]),
        ],
        FxKind::Idly1 => vec![
            pr("Default", &[]),
            pr("Ping pong 1/8", &[("steps", 2.0), ("mode", 2.0), ("fb", 45.0)]),
            pr("Dark dotted", &[("steps", 3.0), ("cut", 2500.0), ("fb", 55.0)]),
            pr("Slapback", &[("steps", 1.0), ("fb", 10.0)]),
        ],
        FxKind::Idly2 => vec![
            pr("Default", &[]),
            pr("Ping pong", &[("fbmode", 2.0), ("time", 3.0), ("fbvol", 45.0)]),
            pr("Wide offset", &[("ofs", 40.0), ("time", 4.0), ("fbcut", 6000.0)]),
            pr("Send: wet only", &[("dry", 0.0), ("invol", 100.0)]),
        ],
        FxKind::Idly3 => vec![
            pr("Default", &[]),
            pr(
                "Tape echo",
                &[
                    ("keep", 0.0),
                    ("smooth", 40.0),
                    ("mtime", 15.0),
                    ("mrate", 0.8),
                    ("cut", 3500.0),
                    ("dtype", 1.0),
                    ("xlevel", 35.0),
                    ("fb", 60.0),
                ],
            ),
            pr("Ping pong", &[("model", 2.0), ("fb", 55.0), ("cut", 6000.0)]),
            pr("Lo-fi echo", &[("srate", 9000.0), ("bits", 9.0), ("cut", 4000.0), ("fb", 50.0)]),
            pr("Dub spiral", &[("fb", 105.0), ("cut", 1800.0), ("res", 40.0), ("dtype", 1.0), ("xlevel", 50.0)]),
            pr("Diffused wash", &[("dlevel", 70.0), ("dspread", 80.0), ("fb", 70.0), ("tone", 30.0)]),
        ],
        FxKind::Idbank => vec![
            pr("Default", &[]),
            pr(
                "Three taps",
                &[
                    ("b2on", 1.0),
                    ("b2time", 1.5),
                    ("b2fb", 30.0),
                    ("b2opan", -60.0),
                    ("b3on", 1.0),
                    ("b3time", 6.0),
                    ("b3fb", 20.0),
                    ("b3opan", 60.0),
                ],
            ),
            pr("Chain into darkness", &[("b1next", 70.0), ("b2on", 1.0), ("b2cut", 2500.0), ("b2time", 4.0)]),
        ],
        FxKind::Iflanger => vec![
            pr("Default", &[]),
            pr("Jet sweep", &[("delay", 0.8), ("depth", 3.0), ("rate", 0.1), ("feed", 85.0), ("invwet", 1.0)]),
            pr("Subtle wide", &[("delay", 3.0), ("depth", 0.6), ("rate", 0.2), ("phase", 10.0), ("feed", 20.0)]),
            pr("Metallic", &[("delay", 1.0), ("depth", 1.0), ("rate", 0.5), ("feed", 95.0), ("invfb", 1.0)]),
        ],
        FxKind::Ichorus => vec![
            pr("Default", &[]),
            pr("Wide pad", &[("delay", 22.0), ("depth", 8.0), ("stereo", 180.0)]),
            pr("Keep the lows tight", &[("ctype", 1.0), ("ccut", 300.0)]),
            pr("Send: wet only", &[("wetonly", 1.0)]),
        ],
        FxKind::Iphaser => vec![
            pr("Default", &[]),
            pr("Classic 4 stage", &[("stages", 4.0), ("fb", 30.0)]),
            pr("Deep 12", &[("stages", 12.0), ("fb", 70.0), ("dmin", 100.0), ("dmax", 6000.0)]),
            pr("Fast wobble", &[("range", 1.0), ("sweep", 60.0), ("stages", 6.0)]),
        ],
        FxKind::Irevc => vec![
            pr("Default", &[]),
            pr("Small room", &[("size", 20.0), ("dec", 0.6), ("pre", 5.0)]),
            pr("Warm hall", &[("size", 75.0), ("dec", 3.5), ("color", 4.0), ("pre", 30.0)]),
            pr("Bright plate", &[("size", 45.0), ("dec", 1.6), ("color", 0.0), ("lcut", 200.0)]),
        ],
        FxKind::Iblood => vec![
            pr("Default", &[]),
            pr("Boost", &[("preband", 30.0), ("color", 60.0), ("preamp", 35.0), ("postfilter", 20.0), ("postgain", 80.0)]),
            pr("Crunch", &[("preband", 50.0), ("color", 55.0), ("preamp", 70.0), ("postfilter", 35.0), ("postgain", 60.0)]),
            pr(
                "Fuzz x100",
                &[("preband", 40.0), ("color", 45.0), ("preamp", 50.0), ("x100", 1.0), ("postfilter", 45.0), ("postgain", 35.0)],
            ),
        ],
        FxKind::Ifdist => vec![
            pr("Default", &[]),
            pr("808 grit", &[("pre", 125.0), ("thres", 4.0), ("mix", 60.0), ("post", 80.0)]),
            pr("Kick punch", &[("pre", 115.0), ("thres", 6.0), ("kind", 1.0), ("mix", 45.0)]),
            pr("Vocal warmth", &[("pre", 105.0), ("thres", 8.0), ("mix", 25.0)]),
        ],
        FxKind::Iwshape => vec![pr("Default", &[]), pr("Bipolar", &[("bipolar", 1.0)]), pr("Hot input", &[("pre", 9.0), ("post", -6.0)])],
        FxKind::Ipeak => vec![
            pr("Default", &[]),
            pr("Sidechain duck", &[("base", 100.0), ("vol", -100.0), ("decay", 250.0), ("tension", 30.0)]),
            pr("Follow the kick", &[("vol", 150.0), ("decay", 120.0)]),
            pr("Slow LFO", &[("vol", 0.0), ("lbase", 20.0), ("lvol", 60.0), ("speed", 0.25)]),
        ],
        FxKind::Ipatch | FxKind::Plugin => vec![],
    }
}

/// Whether parameter `id` of `kind` changes the effect's latency (`latency`). Delay
/// compensation is planned when the mixer graph is built, not while it plays, so automation
/// cannot move these: the insert would drift out of time with the rest of the mix. The Infinite
/// Convolver's impulse is likewise made beforehand, off the audio thread: the knobs that shape it
/// are left alone too.
pub fn sets_latency(kind: FxKind, id: &str) -> bool {
    match kind {
        FxKind::Gate | FxKind::Limit | FxKind::Deess => id == "look",
        FxKind::Ilimit => id == "latt",
        FxKind::Rider => id == "look" || id == "speed",
        FxKind::Sat => id == "hq",
        FxKind::Tune => id == "lowlat",
        FxKind::Iconv => matches!(id, "len" | "self" | "eqamt" | "norm" | "space"),
        _ => false,
    }
}

/// Delay one Patcher row adds: its effects' latencies, one after another.
pub fn row_latency(row: &crate::model::RackRow, sample_rate: f32) -> usize {
    row.fx.iter().map(|f| latency(f, sample_rate)).sum()
}

/// Delay an effect adds, in samples (for latency compensation).
pub fn latency(fx: &Fx, sample_rate: f32) -> usize {
    if fx.bypass {
        return 0;
    }
    match fx.kind {
        FxKind::Tune => crate::vocal::tune_latency_mode(sample_rate, fx.params.get("lowlat").copied().unwrap_or(0.0) >= 0.5),
        FxKind::Voice => crate::vocal::tune_latency(sample_rate),
        FxKind::Sat => crate::dsp::saturator::latency_samples(fx.params.get("hq").copied().unwrap_or(0.0) >= 0.5),
        FxKind::Denoise => crate::denoise::latency(sample_rate),
        FxKind::Rider => crate::rider::latency_samples(
            fx.params.get("speed").copied().unwrap_or(0.0) as f32,
            fx.params.get("look").copied().unwrap_or(0.0) as f32,
            sample_rate,
        ),
        // look-ahead delays the audio so the gain is already down when the "s" arrives
        FxKind::Limit => crate::dsp::limiter_v2::latency_samples(fx.params.get("look").copied().unwrap_or(3.0) as f32, sample_rate),
        FxKind::Warp => crate::dsp::warp::LATENCY,
        FxKind::Ilimit => crate::dsp::infinite::limit_latency(fx.params.get("latt").copied().unwrap_or(1.0) as f32, sample_rate),
        FxKind::Patina => crate::dsp::patina::latency_samples(),
        FxKind::Master => crate::dsp::master::latency_samples(sample_rate),
        // look-ahead delays the sound so the gate is open when a hit arrives
        FxKind::Gate => crate::dsp::gate::latency_samples(fx.params.get("look").copied().unwrap_or(0.0), sample_rate),
        FxKind::Deess => ((fx.params.get("look").copied().unwrap_or(5.0).clamp(0.0, 15.0) / 1000.0) * sample_rate as f64) as usize,
        // rows run side by side, lined up to the slowest one (`dsp::patcher`)
        FxKind::Ipatch => fx.rack.as_ref().map_or(0, |r| r.rows.iter().map(|row| row_latency(row, sample_rate)).max().unwrap_or(0)),
        _ => 0,
    }
}

/// Loads preset `index` into `fx`. `_bpm` is unused: synced delay presets store beats, which
/// the effect resolves at the live tempo.
pub fn load_preset(fx: &mut Fx, index: usize, _bpm: f64) -> bool {
    let list = presets(fx.kind);
    let Some(pr) = list.get(index) else { return false };
    fx.params = default_params(fx.kind);
    for (k, v) in &pr.params {
        fx.params.insert((*k).to_owned(), *v);
    }
    if let Some(b) = &pr.bands {
        fx.bands = Some(b.clone());
    }
    fx.preset = Some(index as u32);
    true
}

#[derive(Serialize)]
pub struct TypeDef {
    pub name: &'static str,
    pub params: &'static [ParamDef],
}

#[derive(Serialize)]
pub struct Catalog {
    pub types: BTreeMap<FxKind, TypeDef>,
    pub presets: BTreeMap<FxKind, Vec<Preset>>,
    /// The built-in synth (Channel Rack channels of kind `synth`): its parameter sections and presets.
    pub synth: crate::poly::SynthCatalog,
    /// The Hybrid (Channel Rack channels of kind `hybrid`): its sample-layer section, the
    /// values it starts from and its presets. Its other sections are the synth's.
    pub hybrid: crate::poly::hybrid::HybridCatalog,
    /// Warp's factory slots (what a new Warp holds, and what "restore slot" brings back).
    pub warp: crate::model::WarpMaps,
    /// Warp's map library: ready-made maps by category, loaded into a slot from its menu.
    #[serde(rename = "warpLibrary")]
    pub warp_library: crate::dsp::warp::Library,
}

pub fn catalog() -> Catalog {
    Catalog {
        types: BUILTIN.iter().map(|&k| (k, TypeDef { name: type_name(k), params: params(k) })).collect(),
        presets: BUILTIN.iter().map(|&k| (k, presets(k))).collect(),
        synth: crate::poly::catalog(),
        hybrid: crate::poly::hybrid::catalog(),
        warp: crate::dsp::warp::factory_maps(),
        warp_library: crate::dsp::warp::library(),
    }
}

/// Resolves an effect's parameters to the fixed block the DSP reads.
pub fn param_block(fx: &Fx) -> ParamBlock {
    let mut pb = ParamBlock::default();
    for (i, d) in params(fx.kind).iter().enumerate().take(crate::processor::MAX_PARAMS) {
        let v = fx.params.get(d.id).copied().unwrap_or(d.def).clamp(d.min, d.max);
        pb.values[i] = v as f32;
    }
    if let Some(bands) = &fx.bands {
        for (i, b) in bands.iter().enumerate().take(crate::model::MAX_BANDS) {
            pb.bands[i] = BandParams {
                on: b.on,
                kind: match b.kind {
                    BandType::Lowcut => 0,
                    BandType::Lowshelf => 1,
                    BandType::Peak => 2,
                    BandType::Highshelf => 3,
                    BandType::Highcut => 4,
                    BandType::Notch => 5,
                    BandType::Bandpass => 6,
                    BandType::Tilt => 7,
                },
                f: b.f.clamp(10.0, 22000.0) as f32,
                g: b.g.clamp(-30.0, 30.0) as f32,
                q: b.q.clamp(0.025, 40.0) as f32,
                stages: (b.slope / 12).clamp(1, 4),
                place: b.place as u8,
                dynamic: b.dynamic.is_some(),
                range: b.dynamic.map(|d| d.range.clamp(-30.0, 30.0) as f32).unwrap_or(0.0),
                thr: b.dynamic.map(|d| d.thr.clamp(-80.0, 0.0) as f32).unwrap_or(0.0),
            };
        }
    }
    pb
}

/// [`param_block`] with what the song decides: Bloom gets the project's key and scale
/// (`Project::key`, `Project::scale`) in slots after its parameters, which its "Song" choice
/// reads. The raw choices stay as they are, so automation of them still resolves Song. The
/// engine sends this one; it is re-sent when the key changes.
pub fn param_block_in(fx: &Fx, key: Option<u8>, scale: u32) -> ParamBlock {
    let mut pb = param_block(fx);
    if fx.kind == FxKind::Bloom {
        use crate::dsp::bloom::idx;
        pb.values[idx::SONG_KEY] = key.map_or(0.0, |k| k.min(11) as f32 + 1.0);
        pb.values[idx::SONG_SCALE] = scale.min(crate::pitch::LAST_SCALE) as f32 + 1.0;
    }
    pb
}

#[cfg(test)]
mod tests {
    use super::*;

    fn on_bands(name: &str) -> Vec<(BandType, f64, u8)> {
        let p = presets(FxKind::Eq).into_iter().find(|p| p.name == name).unwrap_or_else(|| panic!("no preset {name}"));
        p.bands.unwrap().into_iter().filter(|b| b.on).map(|b| (b.kind, b.f, b.slope)).collect()
    }

    #[test]
    fn cut_presets_use_only_their_bands() {
        use BandType::*;
        assert_eq!(on_bands("Wytnij < 20 Hz i > 18 kHz"), vec![(Lowcut, 20.0, 24), (Highcut, 18000.0, 24)]);
        assert_eq!(on_bands("Low cut 80 Hz"), vec![(Lowcut, 80.0, 24)]);
        assert_eq!(on_bands("High cut 10 kHz"), vec![(Highcut, 10000.0, 24)]);
        assert_eq!(on_bands("Flat").len(), 5, "Flat keeps the tone bands ready");
    }

    /// Automation skips the parameters that move latency (`sets_latency`): every parameter that
    /// does must be on that list, or automating it would put the insert out of time.
    #[test]
    fn every_latency_parameter_is_kept_from_automation() {
        for kind in BUILTIN {
            let fx = new_fx(1, kind, 120.0);
            let base = latency(&fx, 48_000.0);
            for d in params(kind) {
                let moves = [d.min, d.max, d.def, (d.min + d.max) / 2.0].into_iter().any(|v| {
                    let mut f = fx.clone();
                    f.params.insert(d.id.to_string(), v);
                    latency(&f, 48_000.0) != base
                });
                if moves {
                    assert!(sets_latency(kind, d.id), "{kind:?}.{} moves latency but can be automated", d.id);
                }
            }
        }
    }

    #[test]
    fn eq_preset_names_are_unique() {
        let names: Vec<_> = presets(FxKind::Eq).iter().map(|p| p.name).collect();
        let mut u = names.clone();
        u.sort();
        u.dedup();
        assert_eq!(u.len(), names.len());
    }
}
