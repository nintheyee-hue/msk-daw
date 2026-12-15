//! The thread external plugins live on.
//!
//! VST3 and VST2 put everything but audio processing on one "main" thread: creating and
//! initialising an instance, its state, its parameters, its editor. On Windows that thread
//! used to be the app's own UI thread, so a heavy plugin starting up (a big synth loading its
//! sounds for seconds) froze the whole window. Here, on Windows, plugins get a thread of their
//! own with its own Win32 message loop: the plugins' main thread, and the owner of their editor
//! windows (a Win32 window is pumped by the thread that created it). The app window keeps
//! drawing and taking clicks while a plugin loads.
//!
//! Jobs reach the thread through a hidden message-only window, not a thread message: a modal
//! loop (dragging a plugin window, a plugin's own dialog) dispatches window messages but drops
//! thread messages, and the jobs must run then too.
//!
//! Plugin windows are still *owned* by the app window (they stay in front of it). Across threads
//! that attaches the two threads' input queues, so while a plugin is busy loading, a click on
//! an open plugin window can hold up input to the app until the load ends; drawing and audio
//! do not wait, and the app window is never blocked by a load on its own.
//!
//! Elsewhere (Linux: GTK's loop already serves the plugin windows and the plugins' run loop)
//! the plugins stay on the app's main thread, as before.

use tauri::AppHandle;

/// A unit of plugin work.
pub type Job = Box<dyn FnOnce() + Send + 'static>;

/// Run `setup` on the plugins' thread and wait for it: start that thread (Windows) and make it
/// the VST3 / VST2 main thread. `setup` builds what must belong to that thread (the plugin
/// window service and its handlers) and its result is handed back. Call once, from the app's
/// setup.
pub fn start<T: Send + 'static>(h: &AppHandle, setup: impl FnOnce() -> T + Send + 'static) -> T {
    imp::start(h, setup)
}

/// Run `job` on the plugins' thread without waiting (inline when already there).
pub fn post(h: &AppHandle, job: impl FnOnce() + Send + 'static) -> Result<(), String> {
    imp::post(h, Box::new(job))
}

/// Run `f` on the plugins' thread and wait for its answer. `timeout`: give up waiting after it
/// (`None`: wait as long as it takes; a plugin may legitimately be busy, a licence dialog).
pub fn run<T: Send + 'static>(
    h: &AppHandle,
    timeout: Option<std::time::Duration>,
    f: impl FnOnce() -> T + Send + 'static,
) -> Result<T, String> {
    if imp::on_plugin_thread() {
        return Ok(f());
    }
    let (tx, rx) = std::sync::mpsc::channel();
    post(h, move || {
        let _ = tx.send(f());
    })?;
    match timeout {
        Some(t) => rx.recv_timeout(t).map_err(|_| "the plugin thread did not answer in time".to_string()),
        None => rx.recv().map_err(|_| "the plugin thread is gone".to_string()),
    }
}

#[cfg(windows)]
mod imp {
    use std::cell::RefCell;
    use std::panic::{catch_unwind, AssertUnwindSafe};
    use std::sync::mpsc::{channel, Receiver, Sender};
    use std::sync::OnceLock;
    use std::thread::ThreadId;

    use tauri::AppHandle;
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::System::Ole::OleInitialize;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, PostMessageW, RegisterClassW, TranslateMessage, HWND_MESSAGE, MSG,
        WM_APP, WNDCLASSW,
    };

    use super::Job;

    /// "Jobs are waiting": posted to the message-only window once per job.
    const WM_JOBS: u32 = WM_APP + 0x51;

    struct Thread {
        id: ThreadId,
        jobs: Sender<Job>,
        /// The message-only window (an `HWND`, kept as an integer to be `Send`).
        wake: isize,
    }

    static THREAD: OnceLock<Thread> = OnceLock::new();

    thread_local! {
        /// The plugin thread's end of the job queue.
        static JOBS: RefCell<Option<Receiver<Job>>> = const { RefCell::new(None) };
    }

    pub(super) fn on_plugin_thread() -> bool {
        THREAD.get().is_some_and(|t| t.id == std::thread::current().id())
    }

    /// Queue `job` for the plugin thread (inline there). Before the thread exists, the app's
    /// main thread takes it, as it always did.
    fn send(job: Job) -> Result<(), String> {
        let Some(t) = THREAD.get() else { return Err("the plugin thread has not started".into()) };
        if t.id == std::thread::current().id() {
            job();
            return Ok(());
        }
        t.jobs.send(job).map_err(|_| "the plugin thread is gone".to_string())?;
        // SAFETY: posting a message to a window handle; a stale handle only fails the call.
        if unsafe { PostMessageW(t.wake as HWND, WM_JOBS, 0, 0) } == 0 {
            return Err("could not wake the plugin thread".into());
        }
        Ok(())
    }

    pub(super) fn post(h: &AppHandle, job: Job) -> Result<(), String> {
        if THREAD.get().is_none() {
            return h.run_on_main_thread(job).map_err(|e| e.to_string());
        }
        send(job)
    }

    /// Runs every queued job, one at a time: a job may run a nested message loop (a plugin's
    /// dialog) that delivers `WM_JOBS` again, so the queue is never borrowed while a job runs.
    fn drain() {
        while let Some(job) = JOBS.with(|q| q.borrow().as_ref().and_then(|rx| rx.try_recv().ok())) {
            if catch_unwind(AssertUnwindSafe(job)).is_err() {
                log::error!("a job on the plugin thread panicked");
            }
        }
    }

    unsafe extern "system" fn wake_proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
        if msg == WM_JOBS {
            drain();
            return 0;
        }
        // SAFETY: the default handling of a message for our own window.
        unsafe { DefWindowProcW(hwnd, msg, w, l) }
    }

    /// The hidden message-only window jobs are posted to; null when it could not be made.
    fn message_window() -> HWND {
        let class: Vec<u16> = "SynkopaPluginThread\0".encode_utf16().collect();
        // SAFETY: a window class and a message-only window with our own procedure; the class
        // name outlives both calls (it is static for the process once registered).
        unsafe {
            let instance = GetModuleHandleW(std::ptr::null());
            let wc = WNDCLASSW { lpfnWndProc: Some(wake_proc), hInstance: instance, lpszClassName: class.as_ptr(), ..std::mem::zeroed() };
            RegisterClassW(&wc);
            CreateWindowExW(
                0,
                class.as_ptr(),
                std::ptr::null(),
                0,
                0,
                0,
                0,
                0,
                HWND_MESSAGE,
                std::ptr::null_mut(),
                instance,
                std::ptr::null(),
            )
        }
    }

    pub(super) fn start<T: Send + 'static>(h: &AppHandle, setup: impl FnOnce() -> T + Send + 'static) -> T {
        let (ready, built) = channel::<Result<T, (Box<dyn FnOnce() -> T + Send>, &'static str)>>();
        let setup: Box<dyn FnOnce() -> T + Send> = Box::new(setup);
        let spawned = std::thread::Builder::new().name("plugin-ui".into()).spawn(move || {
            // an OLE apartment, as on the app's main thread: plugins register drag and drop
            // (and use the clipboard) in their windows. SAFETY: no memory is passed.
            let ole = unsafe { OleInitialize(std::ptr::null()) };
            if ole < 0 {
                log::warn!("the plugin thread could not join OLE ({ole:#x})");
            }
            let wake = message_window();
            if wake.is_null() {
                // no message window: give the setup back for the main thread
                let _ = ready.send(Err((setup, "could not create the plugin thread's message window")));
                return;
            }
            let (jobs, rx) = channel::<Job>();
            JOBS.with(|q| *q.borrow_mut() = Some(rx));
            let _ = THREAD.set(Thread { id: std::thread::current().id(), jobs, wake: wake as isize });
            // this thread is the plugins' main thread from now on (recorded by the call)
            wave_vst3::set_main_thread_executor(|job| {
                let _ = send(job);
            });
            wave_vst2::set_main_thread_executor(|job| {
                let _ = send(job);
            });
            let _ = ready.send(Ok(setup()));
            // SAFETY: the standard message loop of this thread; `msg` is a plain out value.
            unsafe {
                let mut msg: MSG = std::mem::zeroed();
                while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                    TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            }
        });
        let fallback = |setup: Box<dyn FnOnce() -> T + Send>, why: &str| {
            log::warn!("{why}: plugins run on the app's main thread");
            main_thread_executors(h);
            setup()
        };
        spawned.expect("could not start the plugin thread");
        match built.recv() {
            Ok(Ok(made)) => made,
            Ok(Err((setup, why))) => fallback(setup, why),
            Err(_) => panic!("the plugin thread died while starting"),
        }
    }

    /// The old way: plugin work posted to the app's main thread.
    fn main_thread_executors(h: &AppHandle) {
        let mh = h.clone();
        wave_vst3::set_main_thread_executor(move |job| {
            let _ = mh.run_on_main_thread(job);
        });
        let mh2 = h.clone();
        wave_vst2::set_main_thread_executor(move |job| {
            let _ = mh2.run_on_main_thread(job);
        });
    }
}

#[cfg(not(windows))]
mod imp {
    use tauri::AppHandle;

    use super::Job;

    /// The app's main thread, recorded by `start` (which the app's setup calls on it).
    static MAIN: std::sync::OnceLock<std::thread::ThreadId> = std::sync::OnceLock::new();

    pub(super) fn on_plugin_thread() -> bool {
        MAIN.get().is_some_and(|id| *id == std::thread::current().id())
    }

    pub(super) fn post(h: &AppHandle, job: Job) -> Result<(), String> {
        h.run_on_main_thread(job).map_err(|e| e.to_string())
    }

    /// The plugins' thread is the app's main thread: `setup` runs right here (the app's setup
    /// runs on it) and plugin work is posted to it.
    pub(super) fn start<T: Send + 'static>(h: &AppHandle, setup: impl FnOnce() -> T + Send + 'static) -> T {
        let _ = MAIN.set(std::thread::current().id());
        let mh = h.clone();
        wave_vst3::set_main_thread_executor(move |job| {
            let _ = mh.run_on_main_thread(job);
        });
        let mh2 = h.clone();
        wave_vst2::set_main_thread_executor(move |job| {
            let _ = mh2.run_on_main_thread(job);
        });
        setup()
    }
}
