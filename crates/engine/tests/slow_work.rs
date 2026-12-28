//! Slow work (copying and writing audio files) must not hold the engine lock: the UI keeps
//! reading state and the transport keeps serving commands while a file is written.

use std::sync::Arc;
use std::time::{Duration, Instant};

use wave_engine::*;

const SR: u32 = 48000;

#[test]
fn trimming_a_long_clip_does_not_block_the_engine() {
    let dir = std::env::temp_dir().join(format!("wave-slow-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("long.wav");
    // five minutes of audio: the copy and the wav write take at least tens of ms — long
    // enough that a lock held across them would stall every state() call in the window
    let data: Vec<f32> = (0..300 * SR as usize).flat_map(|_| [0.3f32, 0.3]).collect();
    wave_engine::sources::write_wav(&path, &data, SR).unwrap();
    drop(data);
    let mut p = Project::empty();
    for m in p.inserts.iter_mut() {
        m.fx.clear();
    }
    let e = Engine::new(p, Arc::new(NoPlugins));
    let clip_id = e.import_audio(std::slice::from_ref(&path), Some((0, 0.0))).unwrap().1[0];
    e.save(&dir.join("song.synkopa")).unwrap();

    let e2 = e.clone();
    let h = std::thread::spawn(move || e2.trim_clip(clip_id));
    // sample the engine while the trim copies and writes; the median keeps one scheduler
    // hiccup from failing the test
    let mut lats: Vec<Duration> = vec![];
    while !h.is_finished() {
        let t0 = Instant::now();
        let _ = e.state();
        lats.push(t0.elapsed());
        std::thread::sleep(Duration::from_millis(2));
    }
    let id = h.join().unwrap().unwrap();
    lats.sort();
    let med = lats[lats.len() / 2];
    eprintln!("state() median over {} samples while trimming: {:.2?}", lats.len(), med);
    assert!(med < Duration::from_millis(16), "the engine stalled {:.2?} during a trim", med);
    let p = e.project();
    let c = p.clips.iter().find(|c| c.id == clip_id).unwrap();
    assert_eq!(c.source, id, "the clip now plays the trimmed source");
    assert_eq!(c.offset, 0.0);
    let _ = std::fs::remove_dir_all(dir);
}

/// A host whose plugins take their time: `state` (a big plugin asked for its settings) and
/// `prewarm` (one starting) as long as `slow` says, and how often each was made under the lock.
struct SlowHost {
    slow: Duration,
    warmed: std::sync::Mutex<Vec<Id>>,
    asked: std::sync::atomic::AtomicUsize,
}
impl PluginFactory for SlowHost {
    fn create(&self, _: Id, p: &PluginRef, _: f32, _: usize, _: bool) -> Result<Box<dyn Processor>, String> {
        Err(format!("{} makes no sound here", p.name))
    }
    fn prewarm(&self, plugins: &[(Id, &PluginRef, bool)], _: f32, _: usize) {
        self.warmed.lock().unwrap().extend(plugins.iter().map(|p| p.0));
    }
    fn state(&self, id: Id) -> Option<String> {
        self.asked.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        std::thread::sleep(self.slow);
        Some(format!("state of {id}"))
    }
}
fn plugin(cid: &str) -> PluginRef {
    PluginRef {
        format: "vst3".into(),
        path: "C:/Slow.vst3".into(),
        cid: cid.into(),
        name: "Slow".into(),
        vendor: "Test".into(),
        state: None,
    }
}
/// A song whose insert 1 holds `n` slow plugins.
fn slow_song(n: usize, slow: Duration) -> (Arc<SlowHost>, Arc<Engine>, Vec<Id>) {
    let host = Arc::new(SlowHost { slow, warmed: Default::default(), asked: Default::default() });
    let mut p = Project::empty();
    let mut ids = vec![];
    for i in 0..n {
        let mut f = catalog::new_fx(p.alloc_id(), FxKind::Plugin, 120.0);
        f.plugin = Some(plugin(&format!("{i}")));
        ids.push(f.id);
        p.inserts[1].fx.push(f);
    }
    let e = Engine::new(p, host.clone());
    (host, e, ids)
}

#[test]
fn play_and_stop_answer_while_a_song_with_slow_plugins_is_saved() {
    let dir = std::env::temp_dir().join(format!("wave-slow-save-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("song.msk");
    let (host, e, ids) = slow_song(8, Duration::from_millis(60));
    let (e2, p2) = (e.clone(), path.clone());
    let save = std::thread::spawn(move || e2.save(&p2));
    while host.asked.load(std::sync::atomic::Ordering::Relaxed) == 0 {
        std::thread::sleep(Duration::from_millis(1));
    }
    let t0 = Instant::now();
    e.play(0.0);
    e.stop().unwrap();
    // an edit made while the file is on its way: it plays at once, and is not in the file
    e.apply(&[Op::SetBpm { bpm: 151.0 }], false, None).unwrap();
    let took = t0.elapsed();
    assert!(!save.is_finished(), "the save was over before anything was tried");
    assert!(took < Duration::from_millis(200), "play, stop and an edit waited {took:.2?} for the save");
    save.join().unwrap().unwrap();
    // the plugins' settings are in the file and in the open song
    let text = std::fs::read_to_string(&path).unwrap();
    for id in &ids {
        assert!(text.contains(&format!("state of {id}")), "plugin {id} was saved without its settings");
        assert!(e.project().find_fx(*id).unwrap().1.plugin.as_ref().unwrap().state.is_some());
    }
    assert_eq!(e.state().path.as_deref(), Some(path.to_str().unwrap()));
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn an_edit_made_during_a_save_is_still_unsaved_after_it() {
    let dir = std::env::temp_dir().join(format!("wave-slow-dirty-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("song.msk");
    let (_, e, _) = slow_song(1, Duration::from_millis(1));
    e.save(&path).unwrap();
    assert!(!e.state().dirty, "a saved song has nothing to save");
    let e2 = e.clone();
    let p2 = path.clone();
    let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let s2 = stop.clone();
    let saver = std::thread::spawn(move || {
        while !s2.load(std::sync::atomic::Ordering::Relaxed) {
            e2.save(&p2).unwrap();
        }
    });
    for i in 0..60 {
        e.apply(&[Op::SetBpm { bpm: 100.0 + i as f64 }], false, None).unwrap();
        std::thread::sleep(Duration::from_millis(3));
    }
    stop.store(true, std::sync::atomic::Ordering::Relaxed);
    saver.join().unwrap();
    // what the song says about itself is true either way
    let on_disk: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    let saved = on_disk["bpm"].as_f64().or_else(|| on_disk["project"]["bpm"].as_f64()).expect("a tempo in the file");
    let s = e.state();
    assert_eq!(s.dirty, saved != s.project.bpm, "file {saved}, song {}", s.project.bpm);
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn plugins_of_a_whole_strip_and_of_an_undo_start_before_the_engine_is_locked() {
    let (host, e, ids) = slow_song(2, Duration::from_millis(1));
    let _rt = e.create_rt(SR as f32, 256);
    let strip = e.project().inserts[1].clone();
    host.warmed.lock().unwrap().clear();
    e.apply(&[Op::PutInsert { insert: strip }], false, None).unwrap();
    assert_eq!(*host.warmed.lock().unwrap(), ids, "a strip put back whole");
    e.apply(&[Op::RemoveFx { fx_id: ids[0] }], false, None).unwrap();
    host.warmed.lock().unwrap().clear();
    assert!(e.undo());
    assert_eq!(*host.warmed.lock().unwrap(), vec![ids[0]], "only the plugin the undo brings back");
    host.warmed.lock().unwrap().clear();
    assert!(e.redo());
    assert!(host.warmed.lock().unwrap().is_empty(), "taking one away starts nothing");
}

#[test]
fn a_song_of_many_recordings_opens_with_every_file_in_its_place() {
    let dir = std::env::temp_dir().join(format!("wave-slow-open-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let paths: Vec<_> = (0..9).map(|i| dir.join(format!("take {i}.wav"))).collect();
    for (i, p) in paths.iter().enumerate() {
        // each its own level and length, so a mix-up shows
        let data = vec![0.05 * (i + 1) as f32; 2 * SR as usize * (1 + i % 3)];
        wave_engine::sources::write_wav(p, &data, SR).unwrap();
    }
    let e = Engine::new(Project::empty(), Arc::new(NoPlugins));
    e.import_audio(&paths, Some((0, 0.0))).unwrap();
    let song = dir.join("song.msk");
    e.save(&song).unwrap();
    std::fs::remove_file(&paths[4]).unwrap();
    let e = Engine::new(Project::empty(), Arc::new(NoPlugins));
    let warnings = e.open(&song).unwrap();
    assert_eq!(warnings.len(), 1, "only the deleted file is missing: {warnings:?}");
    assert!(warnings[0].contains("take 4.wav"), "{warnings:?}");
    let p = e.project();
    // (an empty song also holds a few sounds of the library)
    let takes: Vec<&Source> = p.sources.iter().filter(|s| s.name.starts_with("take")).collect();
    assert_eq!(takes.len(), 9);
    for (i, s) in takes.into_iter().enumerate().filter(|(i, _)| *i != 4) {
        // [min, max] pairs, a hundred a second
        let peaks = e.source_peaks(s.id, false, false).unwrap_or_else(|| panic!("{} is loaded", s.name));
        assert_eq!(peaks.len(), 200 * (1 + i % 3), "{}: its length", s.name);
        assert!((peaks[21] - 0.05 * (i + 1) as f32).abs() < 1e-3, "{}: its level, {}", s.name, peaks[21]);
    }
    let _ = std::fs::remove_dir_all(dir);
}
