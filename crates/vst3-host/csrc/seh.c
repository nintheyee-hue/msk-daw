/* Windows SEH guard for VST3 plugin calls.
 *
 * A hosted VST3 plugin's `process` runs in-process on the real-time audio
 * thread.  When a plugin faults -- an access violation (0xC0000005) is the
 * common case, seen in the field from ZENOLOGY.vst3 -- the structured
 * exception would otherwise unwind straight through the host and terminate the
 * whole DAW, losing the user's unsaved song.  A Rust `catch_unwind` does NOT
 * catch an OS structured exception, so we wrap the call in `__try`/`__except`
 * here and turn a fault into a return code.  The caller then disables that one
 * plugin and the app keeps running.
 *
 * Only the MSVC toolchain compiles this (see build.rs); every other target
 * calls the plugin directly, without the guard (see src/seh.rs).
 */
#include <windows.h>

/* Runs cb(ctx).  Returns 0 on normal completion, or the structured-exception
 * code (always non-zero, e.g. 0xC0000005 for an access violation) if cb
 * faulted.  EXCEPTION_EXECUTE_HANDLER catches every structured exception the
 * plugin can raise on this thread. */
unsigned long wave_vst3_seh_guard(void (*cb)(void *), void *ctx) {
    __try {
        cb(ctx);
        return 0;
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        return (unsigned long)GetExceptionCode();
    }
}
