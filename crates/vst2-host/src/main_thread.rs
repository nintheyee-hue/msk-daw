//! Running plugin work on the UI ("main") thread, like the VST3 host does: a VST2 plugin is
//! created, configured, asked for its state and shown on the UI thread; only `process` and
//! parameter automation run on the audio thread. Plugins built on frameworks (JUCE, VSTGUI)
//! bind their timers to the thread that created them, so an instance made on a worker thread
//! never repaints its window.

#![allow(dead_code)]

use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::OnceLock;
use std::thread::ThreadId;

/// A unit of plugin work for the UI thread.
pub type MainThreadJob = Box<dyn FnOnce() + Send + 'static>;

struct Executor {
    thread: ThreadId,
    post: Box<dyn Fn(MainThreadJob) + Send + Sync>,
}

static EXECUTOR: OnceLock<Executor> = OnceLock::new();

/// Install how plugin work reaches the UI thread. Call it once, on the UI thread, before the
/// first VST2 plugin is created. Returns `false` when one was installed already.
pub fn set_main_thread_executor(post: impl Fn(MainThreadJob) + Send + Sync + 'static) -> bool {
    EXECUTOR.set(Executor { thread: std::thread::current().id(), post: Box::new(post) }).is_ok()
}

/// Run `job` on the UI thread and wait for it (inline on the UI thread, or with no executor:
/// the safety check's worker process and tests).
pub(crate) fn run<R: Send + 'static>(job: impl FnOnce() -> R + Send + 'static) -> Result<R, String> {
    let executor = match EXECUTOR.get() {
        Some(executor) if executor.thread != std::thread::current().id() => executor,
        _ => return catch_unwind(AssertUnwindSafe(job)).map_err(|_| "the plugin panicked".to_owned()),
    };
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    (executor.post)(Box::new(move || {
        let _ = tx.send(catch_unwind(AssertUnwindSafe(job)));
    }));
    match rx.recv() {
        Ok(Ok(result)) => Ok(result),
        Ok(Err(_)) => Err("the plugin panicked".to_owned()),
        Err(_) => Err("the UI thread is not running".to_owned()),
    }
}

/// Run `job` on the UI thread without waiting (inline when already there).
pub(crate) fn post(job: impl FnOnce() + Send + 'static) {
    match EXECUTOR.get() {
        Some(executor) if executor.thread != std::thread::current().id() => (executor.post)(Box::new(job)),
        _ => job(),
    }
}
