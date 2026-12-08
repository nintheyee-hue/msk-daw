//! A VST2 plugin's own window, inside a Infinite Audios plugin window (under its header). UI thread
//! only: the open windows live in a thread-local table, like the LV2 host's.

use std::cell::RefCell;
use std::collections::HashMap;
use std::ffi::c_void;
use std::rc::Rc;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Weak};

use wave_plugin_windows::{Label, Service, Window, WindowEvent, WindowOptions, WindowSize};

use crate::host::HostData;
use crate::plugin::{dispatch, Raw, Shared};
use crate::sys::*;

const FALLBACK: WindowSize = WindowSize { width: 640, height: 420 };
const NULL: *mut c_void = std::ptr::null_mut();

struct Session {
    raw: Raw,
    window: Window,
    shared: Weak<Shared>,
    host: *const HostData,
    size: WindowSize,
}

impl Session {
    /// The window's tick: resize requests, the plugin's idle call. `true` when it is to close.
    fn pump(&mut self) -> bool {
        // the plugin is going away: its window closes before it does
        if self.shared.strong_count() == 0 {
            return true;
        }
        let mut closed = false;
        for event in self.window.drain_events() {
            if event == WindowEvent::Closed {
                closed = true;
            }
        }
        // SAFETY: the host data lives until the plugin is closed, which happens only after
        // this session is gone.
        if let Some((w, h)) = unsafe { self.host.as_ref() }.and_then(HostData::take_resize) {
            let wanted = WindowSize::new(w, h);
            if wanted != self.size {
                self.size = wanted;
                let _ = self.window.set_client_size(wanted.clamped());
            }
        }
        // SAFETY: a live instance with an open editor.
        unsafe { dispatch(self.raw.0, EFF_EDIT_IDLE, 0, 0, NULL, 0.0) };
        closed
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.window.set_tick_handler(None);
        // the plugin's window goes before its parent
        // SAFETY: a live instance with an open editor, closed once.
        unsafe { dispatch(self.raw.0, EFF_EDIT_CLOSE, 0, 0, NULL, 0.0) };
        let _ = self.window.close();
    }
}

thread_local! {
    /// Open windows by their plugin (`Shared`'s address).
    static SESSIONS: RefCell<HashMap<usize, Session>> = RefCell::new(HashMap::new());
}

fn key(shared: &Arc<Shared>) -> usize {
    Arc::as_ptr(shared) as usize
}

/// The size the plugin says its window has.
fn rect(raw: Raw) -> Option<WindowSize> {
    let mut r: *mut ERect = std::ptr::null_mut();
    // SAFETY: a live instance; it hands back a pointer to its own rectangle.
    unsafe {
        dispatch(raw.0, EFF_EDIT_GET_RECT, 0, 0, (&mut r as *mut *mut ERect).cast(), 0.0);
        let r = r.as_ref()?;
        let (w, h) = (i32::from(r.right) - i32::from(r.left), i32::from(r.bottom) - i32::from(r.top));
        (w > 1 && h > 1).then(|| WindowSize::new(w as u32, h as u32))
    }
}

/// Open the plugin's window, or bring it forward.
pub(crate) fn open(shared: &Arc<Shared>, windows: &Service, label: &Label) -> Result<(), String> {
    if !windows.on_owner_thread() {
        return Err("plugin windows are opened on the UI thread".into());
    }
    let k = key(shared);
    let raised = SESSIONS.with(|s| {
        s.borrow().get(&k).map(|session| {
            let _ = session.window.show();
        })
    });
    if raised.is_some() {
        return Ok(());
    }
    if shared.flags() & FLAG_HAS_EDITOR == 0 {
        return Err(crate::NO_EDITOR.into());
    }
    let raw = shared.raw;
    let size = rect(raw).unwrap_or(FALLBACK);
    let window = windows.open_window(&WindowOptions::labelled(label, size.clamped()).resizable(false)).map_err(|e| e.to_string())?;
    let parent = window.native_handle();
    if parent == 0 {
        let _ = window.close();
        return Err("the plugin's window could not be made".into());
    }
    // SAFETY: a live instance; the parent window outlives the editor (the session closes the
    // editor before the window).
    unsafe { dispatch(raw.0, EFF_EDIT_OPEN, 0, 0, parent as *mut c_void, 0.0) };
    let size = rect(raw).unwrap_or(size);
    let _ = window.set_client_size(size.clamped());
    let session = Session { raw, window, shared: Arc::downgrade(shared), host: shared.host_ptr(), size };
    let _ = session.window.show();
    let tick: Rc<dyn Fn()> = Rc::new(move || {
        // a nested tick (a plugin running its own loop inside idle) skips
        let closed = SESSIONS.with(|s| s.try_borrow_mut().ok().and_then(|mut m| m.get_mut(&k).map(Session::pump)));
        if closed == Some(true) {
            let gone = SESSIONS.with(|s| s.try_borrow_mut().ok().and_then(|mut m| m.remove(&k)));
            if let Some(gone) = gone {
                let weak = gone.shared.clone();
                drop(gone);
                if let Some(shared) = weak.upgrade() {
                    shared.editor_open.store(false, Ordering::Release);
                }
            }
        }
    });
    session.window.set_tick_handler(Some(tick)).map_err(|e| e.to_string())?;
    SESSIONS.with(|s| s.borrow_mut().insert(k, session));
    shared.editor_open.store(true, Ordering::Release);
    Ok(())
}

/// Close the plugin's window (nothing when it is closed).
pub(crate) fn close(shared: &Arc<Shared>) {
    let gone = SESSIONS.with(|s| s.borrow_mut().remove(&key(shared)));
    drop(gone);
    shared.editor_open.store(false, Ordering::Release);
}

/// Keep the plugin's window on top of the app's.
pub(crate) fn set_pinned(shared: &Arc<Shared>, pinned: bool) {
    SESSIONS.with(|s| {
        if let Some(session) = s.borrow().get(&key(shared)) {
            let _ = session.window.set_pinned(pinned);
        }
    });
}

/// The plugin `key` is closing: its window goes first. `false` when the table is busy (a
/// tick is running) and the window could not be closed now.
pub(crate) fn forget(key: usize) -> bool {
    let Some(gone) = SESSIONS.try_with(|s| s.try_borrow_mut().ok().map(|mut m| m.remove(&key))).ok().flatten() else {
        return false;
    };
    drop(gone);
    true
}
