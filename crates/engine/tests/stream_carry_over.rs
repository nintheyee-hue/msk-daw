//! A rebuilt audio stream (another buffer size, sample rate or device) keeps the hosted plugins
//! its factory can carry over: the rebuild asks for each again and the factory gives the running
//! instance a new audio-thread side, without a reload, a state read or a release. The others are
//! released and load again from their saved state, as before.

use std::collections::HashSet;
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use std::sync::{Arc, Mutex};

use wave_engine::*;

const SR: f32 = 48000.0;

struct Silent;
impl Instrument for Silent {
    fn prepare(&mut self, _: f32, _: usize) {}
    fn process(&mut self, _: &[InstEvent], l: &mut [f32], r: &mut [f32], _: &ProcessCtx) {
        l.fill(0.0);
        r.fill(0.0);
    }
}

/// Carries over plugins whose class id starts with "keep" (as the app carries VST3 over).
#[derive(Default)]
struct Factory {
    loaded: AtomicUsize,
    renewed: Mutex<Vec<(Id, usize)>>,
    released: Mutex<Vec<Id>>,
    states_read: Mutex<Vec<Id>>,
    carry: Mutex<HashSet<Id>>,
    offered: Mutex<Vec<Id>>,
    done: AtomicUsize,
}

impl PluginFactory for Factory {
    fn create(&self, _: Id, p: &PluginRef, _: f32, _: usize, _: bool) -> Result<Box<dyn Processor>, String> {
        Err(format!("{} is an instrument", p.name))
    }
    fn create_instrument(&self, id: Id, _: &PluginRef, _: f32, max_block: usize, live: bool) -> Result<Box<dyn Instrument>, String> {
        if live && self.carry.lock().unwrap().remove(&id) {
            self.renewed.lock().unwrap().push((id, max_block));
        } else {
            self.loaded.fetch_add(1, Relaxed);
        }
        Ok(Box::new(Silent))
    }
    fn release(&self, id: Id) {
        self.released.lock().unwrap().push(id);
    }
    fn state(&self, id: Id) -> Option<String> {
        self.states_read.lock().unwrap().push(id);
        Some("read".into())
    }
    fn carry_over(&self, live: &[(Id, &PluginRef, bool)]) -> Vec<Id> {
        self.offered.lock().unwrap().extend(live.iter().map(|(id, _, _)| *id));
        let ids: Vec<Id> = live.iter().filter(|(_, p, inst)| *inst && p.cid.starts_with("keep")).map(|(id, _, _)| *id).collect();
        *self.carry.lock().unwrap() = ids.iter().copied().collect();
        ids
    }
    fn carry_over_done(&self) {
        self.done.fetch_add(1, Relaxed);
        let left: Vec<Id> = self.carry.lock().unwrap().drain().collect();
        for id in left {
            self.release(id);
        }
    }
}

fn plugin(cid: &str) -> PluginRef {
    PluginRef {
        format: "vst3".into(),
        path: "C:\\Program Files\\Common Files\\VST3\\Big.vst3".into(),
        cid: cid.into(),
        name: "Big Synth".into(),
        vendor: "Test".into(),
        state: Some("saved".into()),
    }
}

/// Two plugin channels: one the factory carries over, one it reloads.
fn song() -> (Project, Id, Id) {
    let mut p = Project::routed();
    p.inserts[0].fx.clear();
    let keep = p.alloc_id();
    p.channels.push(Channel::new(keep, "Keep", "#9b7cf8", ChannelSrc::Plugin { plugin: plugin("keep01") }));
    let reload = p.alloc_id();
    p.channels.push(Channel::new(reload, "Reload", "#4f8ef7", ChannelSrc::Plugin { plugin: plugin("other02") }));
    (p, keep, reload)
}

#[test]
fn a_buffer_size_change_keeps_carried_plugins_running_and_reloads_the_rest() {
    let (p, keep, reload) = song();
    let f = Arc::new(Factory::default());
    let e = Engine::new(p, f.clone());
    let rt = e.create_rt(SR, 256);
    assert_eq!(f.loaded.load(Relaxed), 2, "the first stream loads both plugins");
    drop(rt); // the device closes the old stream before it opens the new one
    f.states_read.lock().unwrap().clear();

    let _rt = e.create_rt(SR, 64);
    let mut offered = f.offered.lock().unwrap().clone();
    offered.sort_unstable();
    assert_eq!(offered, vec![keep, reload], "both live instances are offered for carrying over");
    assert_eq!(*f.renewed.lock().unwrap(), vec![(keep, 64)], "the carried one gets a side at the new block size");
    assert_eq!(f.loaded.load(Relaxed), 3, "only the other one loads again");
    assert_eq!(*f.released.lock().unwrap(), vec![reload], "the carried instance is never released");
    assert_eq!(*f.states_read.lock().unwrap(), vec![reload], "nor asked for its state: it keeps running");
    assert_eq!(f.done.load(Relaxed), 2, "every rebuild closes its carry-over");
    let saved = e.project();
    assert_eq!(saved.channel(reload).unwrap().plugin().unwrap().state.as_deref(), Some("read"), "the reloaded one kept its live state");
}

#[test]
fn a_factory_that_carries_nothing_reloads_every_plugin_as_before() {
    struct Plain(Factory);
    impl PluginFactory for Plain {
        fn create(&self, id: Id, p: &PluginRef, sr: f32, b: usize, live: bool) -> Result<Box<dyn Processor>, String> {
            self.0.create(id, p, sr, b, live)
        }
        fn create_instrument(&self, id: Id, p: &PluginRef, sr: f32, b: usize, live: bool) -> Result<Box<dyn Instrument>, String> {
            self.0.create_instrument(id, p, sr, b, live)
        }
        fn release(&self, id: Id) {
            self.0.release(id);
        }
    }
    let (p, keep, reload) = song();
    let f = Arc::new(Plain(Factory::default()));
    let e = Engine::new(p, f.clone());
    drop(e.create_rt(SR, 256));
    let _rt = e.create_rt(SR, 512);
    let mut released = f.0.released.lock().unwrap().clone();
    released.sort_unstable();
    assert_eq!(released, vec![keep, reload]);
    assert_eq!(f.0.loaded.load(Relaxed), 4);
}
