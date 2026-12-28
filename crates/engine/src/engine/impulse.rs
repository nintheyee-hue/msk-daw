//! The impulses of the Infinite Convolvers: made on a background thread, handed to the running
//! effects. One comparison per housekeeping tick finds every reason to make a new one (a knob, a
//! curve, another sound, a relinked file, undo, another sample rate, a rebuilt effect).

use std::collections::HashMap;
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::Arc;

use serde::Serialize;

use super::{send, Core, Engine};
use crate::dsp::convolver::{build, job, ImpulseView, Job, Key, Loaded};
use crate::model::{FxKind, Id};
use crate::rt::Cmd;

type Done = (Id, Key, Box<Loaded>, ImpulseView);

/// What an Infinite Convolver's window shows ([`Engine::impulse_view`]).
#[derive(Clone, Debug, Serialize)]
pub struct ImpulseNow {
    /// None until the first one is made.
    pub view: Option<ImpulseView>,
    /// A newer one is being made: ask again.
    pub pending: bool,
}

/// Rate the pictures are made for while no audio device runs.
const IDLE_RATE: f32 = 48_000.0;

#[derive(Default)]
pub(super) struct Impulses {
    /// What was last made for each effect.
    made: HashMap<Id, Key>,
    /// What the background thread is making. One per effect: while a curve is dragged the
    /// steps in between are skipped, never queued up.
    busy: HashMap<Id, Key>,
    views: HashMap<Id, Arc<ImpulseView>>,
    worker: Option<(Sender<Job>, Receiver<Done>)>,
}

impl Impulses {
    /// The effect was built anew: it has no impulse.
    pub(super) fn forget(&mut self, fx: Id) {
        self.made.remove(&fx);
    }

    pub(super) fn forget_all(&mut self) {
        self.made.clear();
    }

    fn submit(&mut self, j: Job) {
        if self.worker.is_none() {
            let (jtx, jrx) = channel::<Job>();
            let (dtx, drx) = channel::<Done>();
            let spawned = std::thread::Builder::new().name("wave-impulse".into()).spawn(move || {
                // ends when the engine (holding the job sender) is dropped
                while let Ok(j) = jrx.recv() {
                    let (loaded, view) = build(&j);
                    if dtx.send((j.fx, j.key, loaded, view)).is_err() {
                        break;
                    }
                }
            });
            match spawned {
                Ok(_) => self.worker = Some((jtx, drx)),
                Err(e) => {
                    log::error!("cannot start the impulse thread: {e}");
                    return;
                }
            }
        }
        let (fx, key) = (j.fx, j.key.clone());
        if self.worker.as_ref().is_some_and(|w| w.0.send(j).is_ok()) {
            self.busy.insert(fx, key);
        } else {
            // the thread died: the next tick starts another
            self.worker = None;
            self.busy.clear();
        }
    }
}

/// One tick: what is ready goes to the effects, what changed goes to the background thread.
pub(super) fn tick(c: &mut Core) {
    let any = c.project.inserts.iter().any(|m| m.fx.iter().any(|f| f.kind == FxKind::Iconv));
    if !any && c.impulses.busy.is_empty() {
        if !c.impulses.views.is_empty() {
            c.impulses.views.clear();
            c.impulses.made.clear();
        }
        return;
    }
    let sr = c.wires.as_ref().map_or(IDLE_RATE, |w| w.sr);
    let done: Vec<Done> = c.impulses.worker.as_ref().map(|w| w.1.try_iter().collect()).unwrap_or_default();
    for (fx, key, loaded, view) in done {
        c.impulses.busy.remove(&fx);
        if !key.is_for(sr) {
            continue;
        }
        if c.live_fx.get(&fx) == Some(&FxKind::Iconv) {
            send(c, Cmd::FxData { fx, data: loaded });
        }
        c.impulses.made.insert(fx, key);
        c.impulses.views.insert(fx, Arc::new(view));
    }
    let Core { project, sources, impulses, .. } = c;
    let here: Vec<&crate::model::Fx> = project.inserts.iter().flat_map(|m| m.fx.iter()).filter(|f| f.kind == FxKind::Iconv).collect();
    impulses.made.retain(|id, _| here.iter().any(|f| f.id == *id));
    impulses.views.retain(|id, _| here.iter().any(|f| f.id == *id));
    for f in here {
        if impulses.busy.contains_key(&f.id) {
            continue;
        }
        let Some(j) = job(f, sr, |id| sources.get(id).cloned()) else { continue };
        if impulses.made.get(&f.id) != Some(&j.key) {
            impulses.submit(j);
        }
    }
}

impl Engine {
    /// The impulse an Infinite Convolver plays, for its window.
    pub fn impulse_view(&self, fx: Id) -> ImpulseNow {
        let c = self.core.lock();
        let sr = c.wires.as_ref().map_or(IDLE_RATE, |w| w.sr);
        let want = c.project.find_fx(fx).and_then(|(_, f)| job(f, sr, |id| c.sources.get(id).cloned()));
        ImpulseNow {
            view: c.impulses.views.get(&fx).map(|v| v.as_ref().clone()),
            pending: want.is_some_and(|j| c.impulses.made.get(&fx) != Some(&j.key)),
        }
    }
}
