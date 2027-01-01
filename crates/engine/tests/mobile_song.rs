//! A song made in the phone app (`site/mobile`) opens on the desktop with nothing missing.
//! The project is written by `ui/src/mobile/song.test.ts`, which keeps the fixture current.

use std::fs;
use std::sync::Arc;

use wave_engine::{ClipKind, Engine, NoPlugins, Project};

fn wav(seconds: f32) -> Vec<u8> {
    let sr = 48_000_u32;
    let n = (seconds * sr as f32) as u32;
    let mut b = Vec::new();
    b.extend(b"RIFF");
    b.extend((36 + n * 2).to_le_bytes());
    b.extend(b"WAVEfmt ");
    b.extend(16_u32.to_le_bytes());
    b.extend(1_u16.to_le_bytes());
    b.extend(1_u16.to_le_bytes());
    b.extend(sr.to_le_bytes());
    b.extend((sr * 2).to_le_bytes());
    b.extend(2_u16.to_le_bytes());
    b.extend(16_u16.to_le_bytes());
    b.extend(b"data");
    b.extend((n * 2).to_le_bytes());
    for i in 0..n {
        b.extend((((i as f32 * 0.03).sin() * 9000.0) as i16).to_le_bytes());
    }
    b
}

#[test]
fn a_phone_song_opens_whole_and_saves_again() {
    let dir = tempfile::tempdir().unwrap();
    let audio = dir.path().join("Audio");
    fs::create_dir(&audio).unwrap();
    for take in ["a.wav", "b.wav"] {
        fs::write(audio.join(take), wav(3.5)).unwrap();
    }
    let file = dir.path().join("Phone song.msk");
    fs::write(&file, include_str!("fixtures/mobile-song.msk")).unwrap();

    let engine = Engine::new(Project::empty(), Arc::new(NoPlugins));
    let warnings = engine.open(&file).unwrap();
    assert!(warnings.is_empty(), "{warnings:?}");
    let p = engine.project();
    assert_eq!(p.bpm, 140.0);
    assert_eq!(p.channels.len(), 8);
    assert_eq!(p.markers.len(), 4);
    assert_eq!(p.clips.iter().filter(|c| c.kind == ClipKind::Audio).count(), 5);
    assert_eq!(p.notebook.pages[0].text, "First line\nSecond line");
    let voices: Vec<usize> = p.inserts[1..4].iter().map(|i| i.fx.len()).collect();
    // the last one has auto-tune and one of every effect the phone can make
    assert_eq!(voices, [3, 2, 12], "the voice sounds came along");

    // so did the snare's pan and effects, a quiet hit and the master volume
    let snare = p.inserts.iter().find(|i| i.name == "Snare").unwrap();
    assert_eq!((snare.pan, snare.fx.len()), (-0.4, 2));
    assert!(p.patterns.iter().flat_map(|x| &x.notes).any(|n| n.v == 0.5));
    assert!(p.inserts[0].vol < snare.vol);

    // every effect, channel and pattern is one the desktop's own save accepts and reads back
    let again = dir.path().join("Again.msk");
    engine.save(&again).unwrap();
    assert!(engine.open(&again).unwrap().is_empty());
    assert_eq!(engine.project().channels, p.channels);
    assert_eq!(engine.project().inserts, p.inserts);
}
