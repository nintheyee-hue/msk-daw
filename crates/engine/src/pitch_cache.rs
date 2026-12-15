//! Pitch analyses kept on disk, so reopening a song does not analyze its tuned vocals again.
//!
//! A tuned clip cannot play until its source's pitch is analyzed (`SourceStore::analysis`), and
//! that runs at roughly 50x real time with the built-in detector (slower with a neural model):
//! a song with a few minutes of tuned vocals spent seconds in it on every open. The result
//! depends only on the audio and the detectors, so it is cached per audio content:
//!
//! - **Key:** a hash of the mono samples and sample rate, the pitch and note detector names and
//!   the engine version (a new build may analyze differently, so its entries are not reused),
//!   plus [`FORMAT`]. The frame count is stored and checked on load.
//! - **Store:** one file per analysis in `<app data>/WAVE/Cache/Pitch` (`WAVE_CACHE_DIR`
//!   overrides the folder), written to a temporary name and renamed into place.
//! - **Bound:** after a write, the oldest files go once the folder passes [`MAX_BYTES`], down to
//!   [`KEEP_BYTES`].
//! - **Failure:** any unreadable, corrupt or mismatched file is a miss (analyzed again); a write
//!   that fails (disk full, read-only) is ignored.

use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};

use crate::pitch::{F0Estimator, NoteBlob, NoteEstimator, PitchAnalysis};

/// Bumped whenever the file layout or the meaning of a stored field changes.
const FORMAT: u32 = 1;
const MAGIC: &[u8; 4] = b"WPC1";
/// The folder is trimmed after a write once it holds more than this...
const MAX_BYTES: u64 = 512 << 20;
/// ...down to this (oldest files first).
const KEEP_BYTES: u64 = 384 << 20;

/// The default cache folder (`WAVE_CACHE_DIR/Pitch` when that is set).
pub fn default_dir() -> PathBuf {
    match std::env::var_os("WAVE_CACHE_DIR") {
        Some(d) => PathBuf::from(d).join("Pitch"),
        None => crate::engine::app_data_dir().join("WAVE").join("Cache").join("Pitch"),
    }
}

/// [`crate::pitch::analyze_full`] through the disk cache in [`default_dir`].
pub fn analyze_cached(mono: &[f32], sr: f32, est: Option<&dyn F0Estimator>, notes: Option<&dyn NoteEstimator>) -> PitchAnalysis {
    analyze_cached_in(&default_dir(), mono, sr, est, notes)
}

/// [`analyze_cached`] with the cache in `dir`.
pub fn analyze_cached_in(
    dir: &Path,
    mono: &[f32],
    sr: f32,
    est: Option<&dyn F0Estimator>,
    notes: Option<&dyn NoteEstimator>,
) -> PitchAnalysis {
    let f0 = est.map_or("yin", |e| e.name());
    let nm = notes.map_or("tracker", |m| m.name());
    let key = key(mono, sr, f0, nm);
    let frames = mono.len() / (sr / crate::pitch::ANALYSIS_RATE) as usize + 1;
    let path = dir.join(format!("{key:016x}.wpc"));
    if let Some(a) = load(&path, frames) {
        return a;
    }
    let a = crate::pitch::analyze_full(mono, sr, est, notes);
    // a detector that failed fell back to another one: that result answers for this run only
    // (the next one may succeed), so it is not stored under the requested detectors' key
    if a.backend == f0 && a.note_backend == nm && save(&path, &a).is_ok() {
        trim(dir);
    }
    a
}

fn key(mono: &[f32], sr: f32, f0: &str, notes: &str) -> u64 {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    (FORMAT, env!("CARGO_PKG_VERSION"), f0, notes, sr.to_bits(), mono.len()).hash(&mut h);
    // the samples' bits, 4 KiB at a time (hashing them one by one is several times slower)
    for chunk in mono.chunks(1024) {
        let bytes: Vec<u8> = chunk.iter().flat_map(|x| x.to_bits().to_le_bytes()).collect();
        h.write(&bytes);
    }
    h.finish()
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Header {
    rate: f32,
    frames: usize,
    backend: String,
    note_backend: String,
    notes: Vec<NoteBlob>,
}

fn save(path: &Path, a: &PitchAnalysis) -> std::io::Result<()> {
    let header = Header {
        rate: a.rate,
        frames: a.curve.len(),
        backend: a.backend.clone(),
        note_backend: a.note_backend.clone(),
        notes: a.notes.clone(),
    };
    let head = serde_json::to_vec(&header).map_err(std::io::Error::other)?;
    let mut out = Vec::with_capacity(16 + head.len() + 4 * (a.curve.len() * 3 + a.onsets.len() + 4));
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&(head.len() as u32).to_le_bytes());
    out.extend_from_slice(&head);
    // raw floats: the curve is NaN where unvoiced, which JSON cannot hold
    for v in [&a.curve, &a.levels, &a.confidence, &a.onsets] {
        out.extend_from_slice(&(v.len() as u32).to_le_bytes());
        for x in v.iter() {
            out.extend_from_slice(&x.to_le_bytes());
        }
    }
    if let Some(d) = path.parent() {
        std::fs::create_dir_all(d)?;
    }
    let tmp = path.with_extension(format!("tmp{}", std::process::id()));
    std::fs::write(&tmp, &out)?;
    std::fs::rename(&tmp, path).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
}

fn load(path: &Path, frames: usize) -> Option<PitchAnalysis> {
    let b = std::fs::read(path).ok()?;
    let mut at = 0usize;
    let mut take = |n: usize| -> Option<&[u8]> {
        let s = b.get(at..at.checked_add(n)?)?;
        at += n;
        Some(s)
    };
    if take(4)? != MAGIC {
        return None;
    }
    let u32_at = |s: &[u8]| u32::from_le_bytes([s[0], s[1], s[2], s[3]]) as usize;
    let head_len = u32_at(take(4)?);
    let header: Header = serde_json::from_slice(take(head_len)?).ok()?;
    if header.frames != frames {
        return None;
    }
    let mut arrays: Vec<Vec<f32>> = Vec::with_capacity(4);
    for _ in 0..4 {
        let n = u32_at(take(4)?);
        let raw = take(n.checked_mul(4)?)?;
        arrays.push(raw.as_chunks::<4>().0.iter().map(|c| f32::from_le_bytes(*c)).collect());
    }
    let onsets = arrays.pop()?;
    let confidence = arrays.pop()?;
    let levels = arrays.pop()?;
    let curve = arrays.pop()?;
    if curve.len() != frames || levels.len() != frames || confidence.len() != frames {
        return None;
    }
    Some(PitchAnalysis {
        rate: header.rate,
        curve,
        levels,
        confidence,
        notes: header.notes,
        backend: header.backend,
        note_backend: header.note_backend,
        onsets,
    })
}

/// Keeps the folder under [`MAX_BYTES`]: the least recently written files go first.
fn trim(dir: &Path) {
    trim_to(dir, MAX_BYTES, KEEP_BYTES);
}

fn trim_to(dir: &Path, max: u64, keep: u64) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    let mut files: Vec<(std::time::SystemTime, u64, PathBuf)> = rd
        .filter_map(|e| e.ok())
        .filter(|e| e.path().extension().is_some_and(|x| x == "wpc"))
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            Some((m.modified().ok()?, m.len(), e.path()))
        })
        .collect();
    let mut total: u64 = files.iter().map(|f| f.1).sum();
    if total <= max {
        return;
    }
    files.sort();
    for (_, len, path) in files {
        if total <= keep {
            break;
        }
        if std::fs::remove_file(&path).is_ok() {
            total -= len;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("wave-pitch-cache-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    /// A sung-like tone: 220 Hz with a gap of silence, so the curve has NaN frames.
    fn voice(sr: f32, secs: f32, hz: f32) -> Vec<f32> {
        let n = (sr * secs) as usize;
        (0..n)
            .map(|i| if i > n / 2 && i < n / 2 + n / 8 { 0.0 } else { (i as f32 * hz * std::f32::consts::TAU / sr).sin() * 0.5 })
            .collect()
    }

    fn same(a: &PitchAnalysis, b: &PitchAnalysis) {
        let bits = |v: &[f32]| v.iter().map(|x| x.to_bits()).collect::<Vec<_>>();
        assert_eq!(bits(&a.curve), bits(&b.curve));
        assert_eq!(bits(&a.levels), bits(&b.levels));
        assert_eq!(bits(&a.confidence), bits(&b.confidence));
        assert_eq!(bits(&a.onsets), bits(&b.onsets));
        assert_eq!(a.notes.len(), b.notes.len());
        assert_eq!((a.rate, &a.backend, &a.note_backend), (b.rate, &b.backend, &b.note_backend));
    }

    #[test]
    fn a_second_analysis_of_the_same_audio_comes_from_disk_unchanged() {
        let d = dir("hit");
        let x = voice(44100.0, 1.5, 220.0);
        let a = analyze_cached_in(&d, &x, 44100.0, None, None);
        assert!(a.curve.iter().any(|v| v.is_nan()) && a.curve.iter().any(|v| !v.is_nan()), "voiced and unvoiced frames");
        assert_eq!(std::fs::read_dir(&d).unwrap().count(), 1, "one file written");
        let b = load(&std::fs::read_dir(&d).unwrap().next().unwrap().unwrap().path(), a.curve.len()).expect("the file reads back");
        same(&a, &b);
        same(&a, &analyze_cached_in(&d, &x, 44100.0, None, None));
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn changed_audio_or_rate_is_analyzed_again_never_served_stale() {
        let d = dir("stale");
        let x = voice(44100.0, 1.0, 220.0);
        let _ = analyze_cached_in(&d, &x, 44100.0, None, None);
        // one sample changed: a different file, and the real pitch of the new audio
        let mut y = voice(44100.0, 1.0, 330.0);
        y[0] = x[0];
        let b = analyze_cached_in(&d, &y, 44100.0, None, None);
        same(&b, &crate::pitch::analyze_full(&y, 44100.0, None, None));
        let _ = analyze_cached_in(&d, &x, 48000.0, None, None);
        assert_eq!(std::fs::read_dir(&d).unwrap().count(), 3, "audio and rate are part of the key");
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_corrupt_or_truncated_file_is_a_miss_and_is_replaced() {
        let d = dir("corrupt");
        let x = voice(44100.0, 1.0, 220.0);
        let a = analyze_cached_in(&d, &x, 44100.0, None, None);
        let path = std::fs::read_dir(&d).unwrap().next().unwrap().unwrap().path();
        let full = std::fs::read(&path).unwrap();
        for bad in [full[..full.len() / 2].to_vec(), b"garbage".to_vec(), vec![]] {
            std::fs::write(&path, &bad).unwrap();
            assert!(load(&path, a.curve.len()).is_none());
            same(&a, &analyze_cached_in(&d, &x, 44100.0, None, None));
            assert_eq!(std::fs::read(&path).unwrap(), full, "rewritten whole");
        }
        // a file with another frame count (e.g. a hash collision) is not used
        assert!(load(&path, a.curve.len() + 1).is_none());
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn an_unwritable_folder_still_analyzes() {
        // a file where the folder should be: nothing can be written, the analysis still comes back
        let d = dir("blocked");
        std::fs::write(&d, b"not a folder").unwrap();
        let x = voice(44100.0, 0.5, 220.0);
        same(&analyze_cached_in(&d, &x, 44100.0, None, None), &crate::pitch::analyze_full(&x, 44100.0, None, None));
        let _ = std::fs::remove_file(d);
    }

    #[test]
    fn the_folder_is_trimmed_oldest_first() {
        let d = dir("trim");
        std::fs::create_dir_all(&d).unwrap();
        // three 16-byte files, oldest first; other files in the folder are never touched
        let names = ["a.wpc", "b.wpc", "c.wpc"];
        for n in names {
            std::fs::write(d.join(n), [0u8; 16]).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(30));
        }
        std::fs::write(d.join("keep.txt"), [0u8; 64]).unwrap();
        trim_to(&d, 48, 20);
        assert!(names.iter().all(|n| d.join(n).exists()), "at the cap nothing goes");
        trim_to(&d, 40, 20);
        assert!(!d.join("a.wpc").exists() && !d.join("b.wpc").exists(), "the oldest go");
        assert!(d.join("c.wpc").exists() && d.join("keep.txt").exists(), "down to the kept size; other files stay");
        let _ = std::fs::remove_dir_all(d);
    }
}
