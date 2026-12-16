//! Writes the grand piano's mapping (`crates/engine/instruments/grand-piano.sfz`) from its recordings.
//!   node scripts/keys-kits.mjs salamander-piano   (downloads them to target/keys-kits/salamander-piano)
//!   cargo run --release -p wave-engine --example piano_map -- target/keys-kits/salamander-piano
//!
//! Every recorded dynamic the kit carries (`LAYERS`, of Salamander's 16) gets the velocity band
//! around the velocity it was played at (the middle of its band in the original mapping). The
//! level is measured per layer (RMS of the first 0.5 s from the attack, mean over the 30 notes),
//! and a target level is drawn through those points, straight against log velocity: inside its
//! band a layer is scaled to that target, so the level is continuous across every layer change
//! and only the tone steps, in small steps. On top, velocity / 127 scales every layer alike (the
//! dynamic range a player expects). The key-release section of the current mapping is kept.
use std::fmt::Write;
use std::path::Path;

use wave_engine::sources::Audio;

/// The recorded dynamics the kit carries (scripts/keys-kits.mjs `PIANO_LAYERS`).
const LAYERS: [u8; 9] = [1, 2, 4, 6, 8, 10, 12, 14, 16];
/// Salamander's own velocity band of each of its 16 layers (Data/notes.txt).
const BANDS: [(u8, u8); 16] = [
    (1, 26),
    (27, 34),
    (35, 36),
    (37, 43),
    (44, 46),
    (47, 50),
    (51, 56),
    (57, 64),
    (65, 72),
    (73, 80),
    (81, 88),
    (89, 96),
    (97, 104),
    (105, 112),
    (113, 120),
    (121, 127),
];
const NOTES: [&str; 30] = [
    "A0", "C1", "D#1", "F#1", "A1", "C2", "D#2", "F#2", "A2", "C3", "D#3", "F#3", "A3", "C4", "D#4", "F#4", "A4", "C5", "D#5", "F#5", "A5",
    "C6", "D#6", "F#6", "A6", "C7", "D#7", "F#7", "A7", "C8",
];

/// The loudest channel of each frame.
fn loudest(a: &Audio) -> Vec<f32> {
    let ch = a.channels.max(1) as usize;
    a.data.chunks(ch).map(|f| f.iter().fold(0f32, |m, v| m.max(v.abs()))).collect()
}

/// The frame the note starts at: 2 ms before the first frame above −30 dB of the peak.
fn attack(x: &[f32], sr: u32) -> usize {
    let peak = x.iter().fold(0f32, |m, v| m.max(*v));
    let at = x.iter().position(|v| *v >= peak * 10f32.powf(-30.0 / 20.0)).unwrap_or(0);
    at.saturating_sub((0.002 * sr as f64).round() as usize)
}

/// RMS in dB of the first 0.5 s from `from`, every channel.
fn rms_db(a: &Audio, from: usize) -> f64 {
    let ch = a.channels.max(1) as usize;
    let n = (a.sr as usize / 2) * ch;
    let s = &a.data[(from * ch).min(a.data.len())..(from * ch + n).min(a.data.len())];
    let p = s.iter().map(|v| (*v as f64).powi(2)).sum::<f64>() / s.len().max(1) as f64;
    10.0 * p.max(1e-20).log10()
}

fn main() {
    let dir = std::env::args().nth(1).expect("usage: piano_map <folder of the kit's recordings>");
    let dir = Path::new(&dir);
    // per layer: every note's attack frame, and the layer's mean level
    let mut offsets = vec![[0usize; 30]; LAYERS.len()];
    let mut level = vec![0f64; LAYERS.len()];
    for (li, l) in LAYERS.iter().enumerate() {
        for (ni, n) in NOTES.iter().enumerate() {
            let a = Audio::load(&dir.join(format!("{n}v{l}.flac"))).unwrap_or_else(|e| panic!("{n}v{l}: {e}"));
            let at = attack(&loudest(&a), a.sr);
            offsets[li][ni] = at;
            level[li] += rms_db(&a, at) / NOTES.len() as f64;
        }
    }
    // the velocity each layer was played at, and the bands: halfway between neighbours
    let played: Vec<f64> = LAYERS
        .iter()
        .map(|l| {
            let (lo, hi) = BANDS[*l as usize - 1];
            (lo as f64 + hi as f64) / 2.0
        })
        .collect();
    let n = LAYERS.len();
    let edge: Vec<u8> = (0..n - 1).map(|i| ((played[i] + played[i + 1]) / 2.0).floor() as u8).collect();
    let band = |i: usize| (if i == 0 { 1 } else { edge[i - 1] + 1 }, if i == n - 1 { 127 } else { edge[i] });
    // the target level (dB) at a velocity: straight through the layers' levels against log velocity
    let target = |v: f64| {
        let j = (1..n - 1).find(|&j| v < played[j]).unwrap_or(n - 1);
        let (a, b) = (j - 1, j);
        level[a] + (level[b] - level[a]) * (v / played[a]).ln() / (played[b] / played[a]).ln()
    };
    for i in 0..n {
        eprintln!("v{:<2} played at {:>5.1}  band {:>3}-{:<3}  level {:>6.1} dB", LAYERS[i], played[i], band(i).0, band(i).1, level[i]);
    }

    let cur = std::fs::read_to_string("crates/engine/instruments/grand-piano.sfz").expect("run from the repository root");
    let release = &cur[cur.find("// key-release noise").expect("release section")..];
    let names: Vec<String> = LAYERS.iter().map(|l| l.to_string()).collect();
    let mut o = String::new();
    o += "// Synkopa Instruments: Grand Piano.\n";
    o += "// Salamander Grand Piano V3 (Yamaha C5) by Alexander Holm, CC-BY-3.0.\n";
    o += "// https://github.com/sfzinstruments/SalamanderGrandPiano\n";
    let _ = writeln!(o, "// Written by `cargo run --example piano_map` (crates/engine/examples/piano_map.rs): {} of the 16", n);
    let _ = writeln!(o, "// recorded dynamics (layers {}), every minor third from A0 to C8, plus the 88", names.join(", "));
    o += "// key-release recordings. Each layer's band surrounds the velocity it was played at, and inside it\n";
    o += "// the layer is levelled onto one curve through every layer's measured level (RMS of the first\n";
    o += "// 0.5 s, mean over the 30 notes), so the level is continuous across layer changes; on top of that\n";
    o += "// (velocity / 127) scales every layer alike, the dynamic range a player expects.\n";
    o += "// Keys above D#6 have no dampers on a grand: they ring on after the key is let go.\n";
    o += "// Each note starts at its attack (`offset`: 2 ms before the first frame above -30 dB of the\n";
    o += "// recording's peak); the recordings begin with up to 36 ms of silence.\n\n";
    o += "<global> ampeg_release=0.5\n";
    for i in 0..n {
        let (lo, hi) = band(i);
        let mut pts: Vec<u8> = (lo..=hi).step_by(3).collect();
        pts.push(hi);
        pts.push(played[i].round() as u8);
        pts.sort_unstable();
        pts.dedup();
        let _ = write!(o, "\n<group> lovel={lo} hivel={hi}");
        for v in pts {
            let g = (v as f64 / 127.0) * 10f64.powf((target(v as f64) - level[i]) / 20.0);
            let _ = write!(o, " amp_velcurve_{v}={g:.4}");
        }
        o += "\n";
        for (ni, name) in NOTES.iter().enumerate() {
            let root = 21 + ni as u8 * 3;
            let (lk, hk) = (if ni == 0 { 21 } else { root - 1 }, if ni == NOTES.len() - 1 { 108 } else { root + 1 });
            let root = root.min(108);
            let rel = match root {
                90..=93 => " ampeg_release=3",
                96.. => " ampeg_release=4",
                _ => "",
            };
            let _ = writeln!(
                o,
                "<region> sample={name}v{}.flac lokey={lk} hikey={hk} pitch_keycenter={root}{rel} offset={}",
                LAYERS[i], offsets[i][ni]
            );
        }
    }
    o += "\n";
    o += release;
    std::fs::write("crates/engine/instruments/grand-piano.sfz", o.replace("\r\n", "\n").replace('\n', "\r\n")).unwrap();
}
