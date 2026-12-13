//! Convert to MIDI, melody: the notes of a sung (or played, monophonic) audio clip as Piano roll
//! notes on the song's grid — Ableton's *Convert Melody to New MIDI Track*, FL's NewTone *Send to
//! piano roll*. The notes are the pitch editor's (the note model's when installed, else the note
//! tracker's, with the clip's pitch edits); this file only turns them into steps.
//!
//! What the musician can set is what the comparison of those tools showed people fix by hand
//! afterwards: the shortest note kept (breath noise, consonant blips), the timing (as sung, or
//! snapped to a grid), velocity (following the singing, or flat) and a key range (overtone or
//! octave slips outside the melody).

use serde::{Deserialize, Serialize};

/// Steps per beat (a step is a 1/16 at 4/4).
const STEPS_PER_BEAT: f64 = 4.0;
/// Shortest note written, steps (the engine's shortest pattern note).
pub const MIN_STEPS: f64 = 0.25;

/// A note of the audio: seconds of the source, the pitch it sounds at (MIDI, fractional) and
/// its mean level (linear, any scale: only ratios count).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct HeardNote {
    pub start: f64,
    pub end: f64,
    pub pitch: f32,
    pub level: f32,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MelodyOptions {
    /// Notes shorter than this are left out, seconds.
    pub shortest: f64,
    /// Grid the notes' starts and ends snap to, steps (1 = 1/16); 0 = as sung.
    pub quantize: f64,
    /// Velocity of every note (0..1); `None` = follow the level (0.35..1 of the loudest note).
    pub velocity: Option<f32>,
    /// Keys outside this range are left out (MIDI, inclusive); `None` = no limit.
    pub low: Option<u8>,
    pub high: Option<u8>,
    /// The song's key (root 0..11, `pitch::scale_mask` of its scale): a note sung between two
    /// keys goes to the one in the key. Not part of the dialog's options (the song decides).
    #[serde(skip)]
    pub key: Option<(u8, u16)>,
}

impl Default for MelodyOptions {
    fn default() -> Self {
        MelodyOptions { shortest: 0.06, quantize: 0.0, velocity: None, low: None, high: None, key: None }
    }
}

/// A converted note: song steps (from the song's start), length in steps, key, velocity.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MidiNote {
    pub step: f64,
    pub len: f64,
    pub p: u8,
    pub v: f32,
}

fn r3(x: f64) -> f64 {
    (x * 1000.0).round() / 1000.0
}

/// The notes in `region` (source seconds the clip plays), with `beat_of` mapping a source second
/// to the song's beat. The voice is monophonic: a note still sounding when the next starts ends
/// there (and goes when that leaves it shorter than [`MIN_STEPS`]).
pub fn melody(heard: &[HeardNote], region: (f64, f64), beat_of: impl Fn(f64) -> f64, o: &MelodyOptions) -> Vec<MidiNote> {
    let valid: Vec<HeardNote> = heard
        .iter()
        .filter(|n| n.pitch.is_finite() && n.end > n.start)
        .map(|n| HeardNote { start: n.start.max(region.0), end: n.end.min(region.1), ..*n })
        .filter(|n| n.end > n.start)
        .collect();
    // a hummer who is flat (or sharp) all the way through: measured on the whole take, taken
    // out before the notes are rounded to keys, so they do not land a semitone off at random
    let off = tuning_offset(&valid);
    let mut ns: Vec<HeardNote> = valid
        .into_iter()
        .map(|n| HeardNote { pitch: key_of(n.pitch - off, o.key) as f32, ..n })
        .filter(|n| n.end - n.start >= o.shortest.max(1e-6))
        .filter(|n| {
            let k = n.pitch;
            o.low.is_none_or(|l| k >= l as f32) && o.high.is_none_or(|h| k <= h as f32)
        })
        .collect();
    ns.sort_by(|a, b| a.start.total_cmp(&b.start));
    // one held note the pitch tracker split at a breath or a consonant ("hmm-mm"): a gap under
    // 40 ms on the same key joins it back
    let mut joined: Vec<HeardNote> = Vec::with_capacity(ns.len());
    for n in ns {
        match joined.last_mut() {
            Some(p) if p.pitch == n.pitch && n.start - p.end < 0.04 => {
                p.end = p.end.max(n.end);
                p.level = p.level.max(n.level);
            }
            _ => joined.push(n),
        }
    }
    let ns = joined;
    let loud = ns.iter().fold(1e-9f32, |m, n| m.max(n.level));
    let q = o.quantize.max(0.0);
    let snap = |s: f64| if q > 0.0 { (s / q).round() * q } else { s };
    let mut out: Vec<MidiNote> = vec![];
    for n in ns {
        let (a, b) = (beat_of(n.start) * STEPS_PER_BEAT, beat_of(n.end) * STEPS_PER_BEAT);
        let s = r3(snap(a));
        let e = r3(snap(b).max(s + q.max(MIN_STEPS)));
        let v = o.velocity.unwrap_or_else(|| 0.35 + 0.65 * (n.level / loud).clamp(0.0, 1.0)).clamp(0.0, 1.0);
        let v = (v * 100.0).round() / 100.0;
        let p = n.pitch.clamp(0.0, 127.0) as u8;
        if let Some(prev) = out.last_mut() {
            if prev.step + prev.len > s {
                prev.len = r3(s - prev.step);
                if prev.len < MIN_STEPS {
                    out.pop();
                }
            }
        }
        // two notes snapped onto one step: the later (the one heard last) wins
        if out.last().is_some_and(|x| x.step >= s) {
            out.pop();
        }
        out.push(MidiNote { step: s, len: r3(e - s).max(MIN_STEPS), p, v });
    }
    out
}

/// How far off pitch the whole take is, semitones (subtracted before rounding): the length-weighted
/// median of how far each note is from its nearest key, used only when there are enough notes and
/// they agree (a steady offset, not a melody that bends on purpose); 0 otherwise.
fn tuning_offset(ns: &[HeardNote]) -> f32 {
    if ns.len() < 4 {
        return 0.0;
    }
    let wmedian = |mut v: Vec<(f32, f64)>| -> f32 {
        v.sort_by(|a, b| a.0.total_cmp(&b.0));
        let total: f64 = v.iter().map(|x| x.1).sum();
        let mut acc = 0.0;
        for (d, w) in &v {
            acc += w;
            if acc >= total / 2.0 {
                return *d;
            }
        }
        v.last().map_or(0.0, |x| x.0)
    };
    let devs: Vec<(f32, f64)> = ns.iter().map(|n| (n.pitch - n.pitch.round(), n.end - n.start)).collect();
    let med = wmedian(devs.clone());
    let spread = wmedian(devs.iter().map(|(d, w)| ((d - med).abs(), *w)).collect());
    if med.abs() >= 0.12 && spread < 0.2 {
        med.clamp(-0.5, 0.5)
    } else {
        0.0
    }
}

/// The key a pitch is written as: the nearest one; with the song's key known, a pitch sung close
/// to halfway between an out-of-key and an in-key note (more than a quarter tone from the nearest)
/// goes to the one in the key. A clearly sung out-of-key note stays.
fn key_of(p: f32, key: Option<(u8, u16)>) -> u8 {
    let k = p.round();
    let near = k.clamp(0.0, 127.0) as u8;
    let Some((root, mask)) = key else { return near };
    let in_key = |m: f32| {
        let pc = ((m as i32 - root as i32).rem_euclid(12)) as u16;
        mask >> pc & 1 == 1
    };
    if in_key(k) || (p - k).abs() <= 0.25 {
        return near;
    }
    let other = if p > k { k + 1.0 } else { k - 1.0 };
    if (0.0..=127.0).contains(&other) && in_key(other) {
        other as u8
    } else {
        near
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn h(start: f64, end: f64, pitch: f32, level: f32) -> HeardNote {
        HeardNote { start, end, pitch, level }
    }
    // 120 BPM, clip at beat 8 playing the source from 0 s: 2 beats per second
    fn beat(t: f64) -> f64 {
        8.0 + t * 2.0
    }

    #[test]
    fn as_sung_notes_keep_their_timing_keys_and_accents() {
        let n = melody(&[h(0.5, 1.0, 60.2, 0.5), h(1.0, 1.5, 61.6, 0.25)], (0.0, 10.0), beat, &MelodyOptions::default());
        assert_eq!(n.len(), 2);
        assert_eq!((n[0].step, n[0].len, n[0].p, n[0].v), (36.0, 4.0, 60, 1.0));
        assert_eq!((n[1].step, n[1].p), (40.0, 62));
        assert!((n[1].v - 0.675).abs() < 0.006, "{}", n[1].v);
    }

    #[test]
    fn blips_out_of_range_keys_and_what_the_clip_does_not_play_are_left_out() {
        let heard =
            [h(0.0, 0.03, 60.0, 1.0), h(0.1, 0.6, 40.0, 1.0), h(0.7, 1.2, 64.0, 1.0), h(1.3, 2.5, 67.0, 1.0), h(3.0, 3.5, 69.0, 1.0)];
        let o = MelodyOptions { low: Some(48), high: Some(84), ..Default::default() };
        let n = melody(&heard, (0.0, 2.0), beat, &o);
        assert_eq!(n.iter().map(|x| x.p).collect::<Vec<_>>(), vec![64, 67]);
        // the last kept note ends where the clip does
        assert_eq!(n[1].step + n[1].len, beat(2.0) * 4.0);
    }

    #[test]
    fn quantize_snaps_and_never_collapses_notes() {
        let heard = [h(0.02, 0.13, 60.0, 1.0), h(0.14, 0.2, 62.0, 1.0), h(0.26, 0.6, 64.0, 1.0)];
        let o = MelodyOptions { quantize: 1.0, shortest: 0.0, velocity: Some(0.8), ..Default::default() };
        let n = melody(&heard, (0.0, 10.0), beat, &o);
        // 0.02 s → step 32.16 → 32; 0.14 s → 33.12 → 33; 0.26 s → 34.08 → 34
        assert_eq!(n.iter().map(|x| (x.step, x.p)).collect::<Vec<_>>(), vec![(32.0, 60), (33.0, 62), (34.0, 64)]);
        assert!(n.iter().all(|x| x.len >= 1.0 && x.v == 0.8));
        // two notes landing on one step: one note, the later
        let n = melody(
            &[h(0.0, 0.05, 60.0, 1.0), h(0.05, 0.3, 62.0, 1.0)],
            (0.0, 10.0),
            beat,
            &MelodyOptions { quantize: 4.0, shortest: 0.0, ..Default::default() },
        );
        assert_eq!(n.iter().map(|x| x.p).collect::<Vec<_>>(), vec![62]);
    }

    #[test]
    fn a_take_that_is_flat_all_the_way_through_still_lands_on_the_right_keys() {
        // sung about 40 cents flat, wobbling: rounded as is, two of them land a semitone low
        let heard =
            [h(0.0, 0.4, 59.62, 1.0), h(0.5, 0.9, 61.48, 1.0), h(1.0, 1.4, 63.6, 1.0), h(1.5, 1.9, 64.55, 1.0), h(2.0, 2.4, 66.45, 1.0)];
        let raw = melody(&heard[1..2], (0.0, 10.0), beat, &MelodyOptions::default());
        assert_eq!(raw[0].p, 61, "alone it cannot be told from a sharp C#");
        let n = melody(&heard, (0.0, 10.0), beat, &MelodyOptions::default());
        assert_eq!(n.iter().map(|x| x.p).collect::<Vec<_>>(), vec![60, 62, 64, 65, 67]);
    }

    #[test]
    fn with_the_songs_key_an_in_between_note_goes_into_the_key_and_a_clear_one_stays() {
        // C major: 61.4 is nearer C# but sung close to halfway, so D; 61.1 is a clear C#
        let o = MelodyOptions { key: Some((0, crate::pitch::scale_mask(1))), ..Default::default() };
        let n = melody(&[h(0.0, 0.4, 61.4, 1.0), h(0.5, 0.9, 61.1, 1.0)], (0.0, 10.0), beat, &o);
        assert_eq!(n.iter().map(|x| x.p).collect::<Vec<_>>(), vec![62, 61]);
    }

    #[test]
    fn a_held_note_split_by_a_breath_is_one_note_and_repeated_notes_stay_apart() {
        let heard = [h(0.0, 0.4, 60.0, 1.0), h(0.42, 0.8, 60.1, 0.5), h(1.0, 1.3, 60.0, 1.0)];
        let n = melody(&heard, (0.0, 10.0), beat, &MelodyOptions::default());
        assert_eq!(n.len(), 2);
        assert_eq!((n[0].step, n[0].len), (32.0, 6.4));
    }

    #[test]
    fn overlapping_notes_are_made_monophonic_and_empty_input_is_fine() {
        let n = melody(&[h(0.0, 1.0, 60.0, 1.0), h(0.5, 1.0, 62.0, 1.0)], (0.0, 10.0), beat, &MelodyOptions::default());
        assert_eq!(n[0].len, 4.0);
        assert!(melody(&[], (0.0, 1.0), beat, &MelodyOptions::default()).is_empty());
        assert!(melody(&[h(0.0, 1.0, f32::NAN, 1.0)], (0.0, 1.0), beat, &MelodyOptions::default()).is_empty());
    }
}
