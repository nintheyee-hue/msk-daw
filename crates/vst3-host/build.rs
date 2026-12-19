//! Compiles the Windows SEH guard (`csrc/seh.c`) that wraps VST3 plugin calls on
//! the audio thread, so a plugin access violation disables that plugin instead of
//! crashing the whole app.
//!
//! Only the MSVC toolchain supports the `__try`/`__except` the shim uses, so we
//! build it only there. Every other target (Linux, macOS, windows-gnu) calls the
//! plugin directly without the guard -- see the fallback in `src/seh.rs`.

fn main() {
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let target_env = std::env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();
    if target_os == "windows" && target_env == "msvc" {
        println!("cargo:rerun-if-changed=csrc/seh.c");
        cc::Build::new().file("csrc/seh.c").compile("wave_vst3_seh");
    }
}
