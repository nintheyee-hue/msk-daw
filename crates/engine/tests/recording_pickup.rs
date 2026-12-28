//! FL Studio's recording pickup: where in the recorded mixer insert a take is taken from —
//! the input alone, before the insert's effects, after them, or after the whole track.

use std::path::Path;
use std::sync::Arc;

use wave_engine::catalog::new_fx;
use wave_engine::sources::Audio;
use wave_engine::*;

const SR: u32 = 48000;
const BLOCK: usize = 256;
/// The input the "singer" sends: a steady level, easy to read back.
const LEVEL: f32 = 0.5;
/// The Stereo effect's gain on the recorded insert: −6 dB.
const FX_DB: f64 = -6.0;

/// Track 0 armed, no clips (nothing internal reaches the insert), its insert holding one Stereo
/// effect at `FX_DB` and the given pickup.
fn project(pickup: RecPickup) -> Project {
    let mut p = Project::routed();
    p.clips.clear();
    for m in p.inserts.iter_mut() {
        m.fx.clear();
    }
    for t in p.tracks.iter_mut() {
        t.arm = false;
    }
    p.tracks[0].arm = true;
    let ins = p.tracks[0].insert;
    let bpm = p.bpm;
    let m = p.inserts.iter_mut().find(|m| m.id == ins).unwrap();
    let mut fx = new_fx(9100, FxKind::Stereo, bpm);
    fx.params.insert("gain".into(), FX_DB);
    m.fx.push(fx);
    m.pickup = pickup;
    p
}

fn engine(p: Project, tag: &str) -> Arc<Engine> {
    let dir = std::env::temp_dir().join(format!("wave-pickup-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let e = Engine::new(p, Arc::new(NoPlugins));
    e.save(&dir.join("song.wave")).unwrap();
    e
}

fn frames(beats: f64, bpm: f64) -> usize {
    (beats * 60.0 / bpm * SR as f64).round() as usize
}

/// Records `beats` with `input(f)` at absolute frame `f` (None: no device input at all), the
/// device round trip being `io` frames.
fn record(e: &Engine, beats: f64, io: u32, input: Option<&dyn Fn(usize) -> f32>) -> Vec<f32> {
    let bpm = e.project().bpm;
    let mut rt = e.create_rt(SR as f32, BLOCK);
    // after create_rt: it starts a fresh shared state
    e.shared().set_io_latency(io);
    e.set_transport(None, Some(false), Some(true), None);
    e.play(0.0);
    let (mut l, mut r) = (vec![0f32; BLOCK], vec![0f32; BLOCK]);
    let total = frames(beats, bpm);
    let mut at = 0;
    while at < total {
        let n = BLOCK.min(total - at);
        match input {
            Some(f) => {
                let inp: Vec<f32> = (0..n).map(|i| f(at + i)).collect();
                rt.process(&mut l[..n], &mut r[..n], Some((&inp, &inp)));
            }
            None => rt.process(&mut l[..n], &mut r[..n], None),
        }
        at += n;
    }
    let _ = e.stop();
    let p = e.project();
    // the take's file (an audio clip, or a comp over what the armed track already held)
    let s = p.sources.iter().rev().find(|s| s.path.contains("Take ")).expect("a take");
    let a = Audio::load(Path::new(&s.path)).expect("take file");
    a.content().chunks(2).map(|f| f[0]).collect()
}

/// The take's steady level: the mean of its second half (past every smoothing ramp).
fn steady(take: &[f32]) -> f32 {
    let half = &take[take.len() / 2..];
    half.iter().sum::<f32>() / half.len() as f32
}

fn db(x: f64) -> f32 {
    10f64.powf(x / 20.0) as f32
}

#[test]
fn the_input_pickup_records_what_was_played_dry() {
    let e = engine(project(RecPickup::Input), "input");
    let take = record(&e, 4.0, 0, Some(&|_| LEVEL));
    assert!((steady(&take) - LEVEL).abs() < 1e-3, "dry input: {}", steady(&take));
}

#[test]
fn post_fx_records_through_the_inserts_effects() {
    let e = engine(project(RecPickup::PostFx), "postfx");
    let take = record(&e, 4.0, 0, Some(&|_| LEVEL));
    let want = LEVEL * db(FX_DB);
    assert!((steady(&take) - want).abs() < 2e-3, "after the −6 dB effect: {} (want {want})", steady(&take));
}

#[test]
fn pre_fx_records_what_comes_into_the_insert_before_its_effects() {
    let e = engine(project(RecPickup::PreFx), "prefx");
    let take = record(&e, 4.0, 0, Some(&|_| LEVEL));
    assert!((steady(&take) - LEVEL).abs() < 1e-3, "before the effect: {}", steady(&take));
}

#[test]
fn post_track_adds_the_fader_and_a_muted_track_records_silence() {
    // the fader turned down on top of the effect's −6 dB
    let mut p = project(RecPickup::PostTrack);
    let ins = p.tracks[0].insert;
    let fader = p.inserts.iter().position(|m| m.id == ins).unwrap();
    p.inserts[fader].vol = 0.6;
    let g = fader_gain(0.6);
    assert!(g < 0.9, "the fader really turns it down ({g})");
    let e = engine(p.clone(), "post");
    let take = record(&e, 4.0, 0, Some(&|_| LEVEL));
    let want = LEVEL * db(FX_DB) * g;
    assert!((steady(&take) - want).abs() < 2e-3, "effect and fader: {} (want {want})", steady(&take));

    p.inserts[fader].muted = true;
    let e = engine(p, "post-muted");
    let take = record(&e, 4.0, 0, Some(&|_| LEVEL));
    assert!(steady(&take).abs() < 1e-4, "a muted track records silence: {}", steady(&take));
}

#[test]
fn a_pickup_inside_the_insert_resamples_internal_audio_with_no_device_input() {
    // FL: an armed insert records what is routed to it even with no interface input. A tone
    // plays on the armed track; its insert (after the −6 dB effect) is recorded.
    let dir = std::env::temp_dir().join(format!("wave-pickup-tone-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let wav = dir.join("tone.wav");
    let tone: Vec<f32> = (0..SR as usize * 8).flat_map(|_| [LEVEL, LEVEL]).collect();
    wave_engine::sources::write_wav(&wav, &tone, SR).unwrap();
    let e = engine(project(RecPickup::PostFx), "resample");
    e.import_audio(std::slice::from_ref(&wav), Some((0, 0.0))).unwrap();
    let take = record(&e, 4.0, 0, None);
    let want = LEVEL * db(FX_DB);
    assert!((steady(&take) - want).abs() < 2e-3, "the track's playback after its effect: {} (want {want})", steady(&take));
    // the take is on a track of its own that plays to the Master (not back through the insert it
    // already holds), and the tone it recorded still plays where it was
    let p = e.project();
    let ins = p.tracks[0].insert;
    let tone_clip = p.clips.iter().find(|c| c.track == 0 && c.kind == ClipKind::Audio).expect("the tone stays on track 0");
    let take_src = p.sources.iter().rev().find(|s| s.path.contains("Take ")).unwrap().id;
    assert_ne!(tone_clip.source, take_src);
    let take_clip = p.clips.iter().find(|c| c.source == take_src).expect("the take is a clip");
    let track = &p.tracks[take_clip.track as usize];
    assert_ne!(take_clip.track, 0);
    assert_ne!(track.insert, ins, "the take does not play through the insert it recorded");
}

/// The song of a singer who records with the effects on: an earlier take (a steady `OLD`) plays
/// through the insert that listens to the microphone and is recorded at `pickup`.
const OLD: f32 = 0.2;
fn over_an_old_take(pickup: RecPickup, latent: bool, tag: &str) -> (Arc<Engine>, Id) {
    let wav = std::env::temp_dir().join(format!("wave-pickup-old-{tag}-{}.wav", std::process::id()));
    let tone: Vec<f32> = (0..SR as usize * 8).flat_map(|_| [OLD, OLD]).collect();
    wave_engine::sources::write_wav(&wav, &tone, SR).unwrap();
    let mut p = project(pickup);
    p.tracks[0].arm = false;
    let ins = p.tracks[0].insert;
    let bpm = p.bpm;
    let m = p.inserts.iter_mut().find(|m| m.id == ins).unwrap();
    m.input = Some(InsertInput { ch: 0, stereo: false });
    if latent {
        let mut tune = new_fx(9300, FxKind::Tune, bpm);
        tune.mix = 0.0;
        m.fx.push(tune);
    }
    let e = engine(p, tag);
    e.import_audio(std::slice::from_ref(&wav), Some((0, 0.0))).unwrap();
    (e, ins)
}

#[test]
fn recording_over_an_old_take_holds_only_the_voice() {
    for (pickup, gain) in [(RecPickup::PreFx, 1.0), (RecPickup::PostFx, db(FX_DB)), (RecPickup::PostTrack, db(FX_DB))] {
        for latent in [false, true] {
            let (e, _) = over_an_old_take(pickup, latent, &format!("over-{pickup:?}-{latent}"));
            let take = record(&e, 4.0, 0, Some(&|_| LEVEL));
            let want = LEVEL * gain;
            // from the very start: no piece of the old take in the first block either
            let off = take.iter().skip(4 * BLOCK).map(|x| (x - want).abs()).fold(0f32, f32::max);
            assert!(off < 3e-3, "{pickup:?} latent {latent}: {off} away from the voice alone ({want})");
            let loudest = take.iter().fold(0f32, |a, x| a.max(x.abs()));
            assert!(loudest < want + 3e-3, "{pickup:?} latent {latent}: {loudest} at the start");
        }
    }
}

#[test]
fn the_old_take_is_still_heard_while_recording_over_it_and_joins_in_without_a_click() {
    let (e, ins) = over_an_old_take(RecPickup::PostTrack, false, "heard");
    // heard at the insert's volume, without its effects; the voice comes through the insert
    let vol = e.project().inserts.iter().find(|m| m.id == ins).map(|m| fader_gain(m.vol)).unwrap();
    let mut rt = e.create_rt(SR as f32, BLOCK);
    e.play(0.0);
    let quiet = [0f32; BLOCK];
    let mut heard = vec![];
    let mut run = |rt: &mut wave_engine::rt::Rt, blocks: usize| {
        for _ in 0..blocks {
            let (mut l, mut r) = ([0f32; BLOCK], [0f32; BLOCK]);
            rt.process(&mut l, &mut r, Some((&quiet, &quiet)));
            heard.extend(l);
        }
        heard.len()
    };
    let punched = run(&mut rt, 100);
    e.set_transport(None, None, Some(true), None);
    let out = run(&mut rt, 100);
    e.set_transport(None, None, Some(false), None);
    run(&mut rt, 100);
    let near = |i: usize, want: f32| assert!((heard[i] - want).abs() < 3e-3, "frame {i}: {} (want {want})", heard[i]);
    near(punched - 1, OLD * db(FX_DB) * vol);
    near(out - 1, OLD * vol);
    near(heard.len() - 1, OLD * db(FX_DB) * vol);
    let step = heard[BLOCK * 20..].windows(2).map(|w| (w[1] - w[0]).abs()).fold(0f32, f32::max);
    assert!(step < 2e-3, "no jump at the punch in or out: {step}");
    let _ = e.stop();
}

#[test]
fn a_post_fx_take_is_moved_earlier_by_the_effects_latency() {
    // a pitch corrector at 0 % mix on the recorded insert only delays the dry signal by its
    // latency: the take must still put a hit made on beat 2 on beat 2
    let mut p = project(RecPickup::PostFx);
    let ins = p.tracks[0].insert;
    let bpm = p.bpm;
    let m = p.inserts.iter_mut().find(|m| m.id == ins).unwrap();
    m.fx.clear();
    let mut tune = new_fx(9200, FxKind::Tune, bpm);
    tune.mix = 0.0;
    m.fx.push(tune);
    let pdc = wave_engine::engine::playback_latency(&p, SR as f32);
    let e = engine(p, "postfx-latency");
    let io = 900usize;
    let hit = frames(1.0, bpm) + io + pdc;
    let take = record(&e, 4.0, io as u32, Some(&|f| if f == hit { 0.9 } else { 0.0 }));
    let onset = take.iter().position(|x| x.abs() > 0.5).expect("the hit was recorded");
    assert_eq!(onset, frames(1.0, bpm), "hit lands {} frames off beat 2", onset as i64 - frames(1.0, bpm) as i64);
}

#[test]
fn the_pickup_is_saved_with_the_song_and_old_songs_record_the_input() {
    let p = project(RecPickup::PostTrack);
    let json = serde_json::to_string(&p).unwrap();
    assert!(json.contains("\"pickup\":\"postTrack\""), "saved as postTrack");
    let back: Project = serde_json::from_str(&json).unwrap();
    let ins = back.tracks[0].insert;
    assert_eq!(back.inserts.iter().find(|m| m.id == ins).unwrap().pickup, RecPickup::PostTrack);
    // an insert saved before the setting existed has none: it records the input, and an Input
    // pickup is not written at all
    let old = project(RecPickup::Input);
    let json = serde_json::to_string(&old).unwrap();
    assert!(!json.contains("pickup"), "the default is not written");
}
