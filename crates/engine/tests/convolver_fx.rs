//! An Infinite Convolver in a song: its impulse reaches the running audio thread, follows the
//! project's sounds, and an export sounds the same.

use std::sync::Arc;
use std::time::{Duration, Instant};

use wave_engine::catalog::new_fx;
use wave_engine::*;

const SR: u32 = 48_000;
const BLOCK: usize = 128;

fn dir(tag: &str) -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("wave-conv-{tag}-{}", std::process::id()));
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn run(rt: &mut Rt, n: usize) -> Vec<f32> {
    let (mut l, mut r) = (vec![0f32; BLOCK], vec![0f32; BLOCK]);
    let mut out = Vec::with_capacity(n);
    for _ in 0..n / BLOCK {
        rt.process(&mut l, &mut r, None);
        out.extend_from_slice(&l);
    }
    out
}

fn peak(x: &[f32]) -> f32 {
    x.iter().fold(0f32, |m, x| m.max(x.abs()))
}

/// A click at the start of track 2, nothing else.
fn setup(tag: &str) -> (Arc<Engine>, Id) {
    let mut p = Project::routed();
    for m in p.inserts.iter_mut() {
        m.fx.clear();
    }
    let e = Engine::new(p, Arc::new(NoPlugins));
    let wav = dir(tag).join("click.wav");
    let mut x = vec![0f32; SR as usize * 2 * 3];
    (x[2400], x[2401]) = (0.8, 0.8);
    sources::write_wav(&wav, &x, SR).unwrap();
    e.import_audio(std::slice::from_ref(&wav), Some((2, 0.0))).unwrap();
    let ins = e.project().tracks[2].insert;
    (e, ins)
}

/// An impulse of one echo: a full-level sample `at` samples in.
fn echo(e: &Engine, tag: &str, at: usize) -> Id {
    let wav = dir(tag).join(format!("echo{at}.wav"));
    let mut x = vec![0f32; (at + 10) * 2];
    (x[at * 2], x[at * 2 + 1]) = (0.9, 0.9);
    sources::write_wav(&wav, &x, SR).unwrap();
    e.import_audio_with(std::slice::from_ref(&wav), None, false).unwrap().0[0]
}

fn wet(e: &Engine, impulse: Option<Id>) -> Fx {
    let mut f = new_fx(9100, FxKind::Iconv, e.project().bpm);
    f.params.insert("dry".into(), 0.0);
    f.params.insert("wet".into(), 100.0);
    f.params.insert("norm".into(), 0.0);
    f.impulse = impulse;
    f
}

fn put(e: &Engine, insert_id: Id, fx: Fx) -> Result<u64, EngineError> {
    e.apply(&[Op::PutFx { insert_id, fx, index: None }], false, None)
}

/// How long the impulse in the effect's window is.
fn seen(e: &Engine) -> Option<f64> {
    e.impulse_view(9100).view.map(|v| v.seconds)
}

/// Waits until the effect plays an impulse of `seconds` (made on a background thread).
fn wait_for(e: &Engine, seconds: f64) {
    let t = Instant::now();
    while e.impulse_view(9100).pending || seen(e).is_none_or(|s| (s - seconds).abs() > 1e-3) {
        assert!(t.elapsed() < Duration::from_secs(20), "no impulse of {seconds} s: {:?}", seen(e));
        std::thread::sleep(Duration::from_millis(5));
    }
}

/// Where the loudest sample is.
fn at(x: &[f32]) -> usize {
    x.iter().enumerate().fold((0, 0f32), |m, (i, x)| if x.abs() > m.1 { (i, x.abs()) } else { m }).0
}

#[test]
fn the_impulse_reaches_the_running_song_and_the_export() {
    let (e, ins) = setup("live");
    let a = echo(&e, "live", 9600);
    let mut rt = e.create_rt(SR as f32, BLOCK);
    run(&mut rt, BLOCK * 8);
    put(&e, ins, wet(&e, Some(a))).unwrap();
    run(&mut rt, BLOCK * 4);
    wait_for(&e, 9610.0 / SR as f64);
    e.play(0.0);
    let heard = run(&mut rt, SR as usize);
    e.stop().unwrap();
    let first = at(&heard);
    assert!(peak(&heard) > 0.05, "the echo is heard");

    // another sound as the impulse: 100 ms later
    let b = echo(&e, "live", 14_400);
    put(&e, ins, wet(&e, Some(b))).unwrap();
    run(&mut rt, SR as usize);
    wait_for(&e, 14_410.0 / SR as f64);
    run(&mut rt, BLOCK * 40);
    e.play(0.0);
    let later = run(&mut rt, SR as usize);
    e.stop().unwrap();
    assert_eq!(at(&later) - first, 4800);

    // the export has it from the first sample, at the same place and level
    let x = e.render(0.0, 4.0, 0.0, SR).unwrap();
    let left: Vec<f32> = x.iter().step_by(2).copied().collect();
    assert!((peak(&left) - peak(&later)).abs() < 0.01, "{} live, {} exported", peak(&later), peak(&left));
    assert_eq!(at(&left), 1200 + 14_400);
}

#[test]
fn it_follows_the_projects_sounds() {
    let (e, ins) = setup("ops");
    let a = echo(&e, "ops", 480);
    // only a Convolver has an impulse, and it is a sound of the project
    let mut eq = new_fx(9200, FxKind::Eq, 120.0);
    eq.impulse = Some(a);
    assert!(put(&e, ins, eq).is_err());
    assert!(put(&e, ins, wet(&e, Some(424_242))).is_err());
    let mut bad = wet(&e, Some(a));
    bad.maps = Some(WarpMaps { time: vec![], vol: vec![WarpSlot { name: String::new(), points: vec![AutoPoint::at(0.0, 1.5)] }] });
    assert!(put(&e, ins, bad).is_err());

    put(&e, ins, wet(&e, Some(a))).unwrap();
    wait_for(&e, 490.0 / SR as f64);
    let impulse = |e: &Engine| e.project().find_fx(9100).unwrap().1.impulse;
    // the sound is deleted: back to the built-in space; undo brings it back
    e.apply(&[Op::RemoveSource { id: a }], false, None).unwrap();
    assert_eq!(impulse(&e), None);
    let hall = 2.4 * 1.15;
    wait_for(&e, hall);
    e.undo();
    assert_eq!(impulse(&e), Some(a));
    wait_for(&e, 490.0 / SR as f64);
    // the effect goes: nothing is kept for it
    e.apply(&[Op::RemoveFx { fx_id: 9100 }], false, None).unwrap();
    let t = Instant::now();
    while seen(&e).is_some() {
        assert!(t.elapsed() < Duration::from_secs(5));
        std::thread::sleep(Duration::from_millis(5));
    }
}

/// Makes `convolver.mp3` in `LISTEN_DIR`: the same bar dry, through three built-in spaces, then
/// through each sound named in `LISTEN_IMPULSES` (separated by `;`).
#[test]
#[ignore = "makes a file to listen to"]
fn listen() {
    let Some(out) = std::env::var_os("LISTEN_DIR").map(std::path::PathBuf::from) else { return };
    let lib = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("library");
    let spaces = [(0.0, 1.0), (55.0, 1.0), (55.0, 2.0), (55.0, 3.0)].map(|(wet, space)| (wet, space, None));
    let own = std::env::var("LISTEN_IMPULSES").unwrap_or_default();
    let own = own.split(';').filter(|p| !p.is_empty()).map(|p| (55.0, 2.0, Some(std::path::PathBuf::from(p))));
    let mut all: Vec<f32> = vec![];
    for (wet, space, impulse) in spaces.into_iter().chain(own) {
        let mut p = Project::routed();
        for m in p.inserts.iter_mut() {
            m.fx.clear();
        }
        let e = Engine::new(p, Arc::new(NoPlugins));
        for (file, beat) in [("LISTEN_A", 0.0), ("LISTEN_B", 1.0), ("LISTEN_A", 2.0), ("LISTEN_B", 3.0)] {
            let name = std::env::var(file).unwrap();
            e.import_audio(&[lib.join(name)], Some((2, beat))).unwrap();
        }
        let id = impulse.map(|p| e.import_audio_with(&[p], None, false).unwrap().0[0]);
        let mut f = wet_fx(&e, id, wet, space);
        f.params.insert("norm".into(), 1.0);
        put(&e, e.project().tracks[2].insert, f).unwrap();
        all.extend(e.render(0.0, 9.0, 0.0, SR).unwrap());
    }
    let top = peak(&all);
    all.iter_mut().for_each(|x| *x *= 0.8 / top);
    sources::write_mp3(&out.join("convolver.mp3"), &all, SR, 192, Some("Infinite Convolver")).unwrap();
}

fn wet_fx(e: &Engine, impulse: Option<Id>, level: f64, space: f64) -> Fx {
    let mut f = wet(e, impulse);
    f.params.insert("dry".into(), 100.0);
    f.params.insert("wet".into(), level);
    f.params.insert("space".into(), space);
    f
}
