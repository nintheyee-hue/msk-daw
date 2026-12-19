//! A Windows SEH guard for VST3 plugin calls on the audio thread.
//!
//! A hosted VST3 plugin's `process` runs in-process on the real-time audio
//! thread. A buggy plugin can fault there -- most often an access violation
//! (`0xC0000005`), which brought the whole app down in the field (ZENOLOGY.vst3).
//! A Rust [`catch_unwind`](std::panic::catch_unwind) does not catch an OS
//! structured exception, so on MSVC we route the call through a tiny C
//! `__try`/`__except` shim (`csrc/seh.c`) that turns a fault into an error. The
//! processor then disables that one plugin and the app -- and the user's unsaved
//! song -- survives.
//!
//! The guard adds only a structured-exception frame around the call: no
//! allocation, no lock, no syscall and no logging on the success path, so it is
//! safe on the audio thread. On targets without the shim it is a direct call.

/// Outcome of [`guard`]: `Ok` if the closure ran to completion, or `Err(code)`
/// with the structured-exception code (`0xC0000005` = access violation) if it
/// faulted.
pub type Guarded = Result<(), u32>;

#[cfg(all(windows, target_env = "msvc"))]
mod imp {
    use core::ffi::c_void;

    extern "C" {
        fn wave_vst3_seh_guard(cb: extern "C" fn(*mut c_void), ctx: *mut c_void) -> u32;
    }

    extern "C" fn trampoline<F: FnMut()>(ctx: *mut c_void) {
        // SAFETY: `ctx` is the `&mut F` that `guard` passed; it is live for the
        // duration of the C call and used only here, on this thread.
        let f = unsafe { &mut *(ctx as *mut F) };
        // A Rust panic must never unwind across the C `__try` frame (undefined
        // behaviour). Plugins call back into host code (parameter changes, the
        // component handler) that is Rust and could panic, so trap it here; a
        // hardware fault is not a panic and still reaches the `__except`.
        let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(f));
    }

    pub fn guard<F: FnMut()>(mut f: F) -> super::Guarded {
        // SAFETY: `trampoline::<F>` matches `void (*)(void*)`, and the pointer is
        // to `f`, which outlives the call.
        let code = unsafe { wave_vst3_seh_guard(trampoline::<F>, (&mut f as *mut F).cast()) };
        if code == 0 {
            Ok(())
        } else {
            Err(code)
        }
    }
}

#[cfg(not(all(windows, target_env = "msvc")))]
mod imp {
    /// No structured-exception handling for this target: run the closure directly.
    pub fn guard<F: FnMut()>(mut f: F) -> super::Guarded {
        f();
        Ok(())
    }
}

/// Runs `f`, catching a Windows structured exception (an access violation and
/// kin) so a faulting VST3 plugin cannot tear the process down. See the module
/// docs.
pub use imp::guard;

#[cfg(all(test, windows, target_env = "msvc"))]
mod tests {
    use super::guard;

    #[test]
    fn catches_an_access_violation() {
        // A deliberate null-pointer write: proves the shim turns a 0xC0000005 into
        // an error instead of letting it terminate the test process.
        let result = guard(|| {
            let p = std::ptr::null_mut::<u8>();
            // `write_volatile` so the optimiser cannot elide the faulting store.
            unsafe { core::ptr::write_volatile(p, 1) };
        });
        assert_eq!(result, Err(0xC000_0005));
        // The thread is still alive and usable after the caught fault.
        assert!(guard(|| {}).is_ok());
    }

    #[test]
    fn normal_calls_pass_through() {
        let mut hits = 0;
        assert_eq!(guard(|| hits += 1), Ok(()));
        assert_eq!(hits, 1);
    }

    #[test]
    fn a_panic_is_contained_not_a_crash() {
        // A Rust panic inside the guard is trapped by the inner catch_unwind and
        // reported as a normal completion (the plugin "did nothing"), never a fault.
        assert_eq!(guard(|| panic!("host callback blew up")), Ok(()));
    }
}
