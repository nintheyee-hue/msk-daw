// Release builds are GUI apps on Windows (no console window behind the UI).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() -> std::process::ExitCode {
    wave_app::ensure_c_numeric_locale();
    // a plugin safety check (the app re-invokes itself to try a plugin before loading it)
    if wave_app::plugin_probe::run_if_requested() {
        return std::process::ExitCode::SUCCESS;
    }
    // a VST2 scan worker (Infinite Audios: the app re-invokes itself to read an unknown VST2 DLL safely)
    if wave_vst2::run_scan_worker_if_requested() {
        return std::process::ExitCode::SUCCESS;
    }
    // a VST3 scan worker (the app re-invokes itself to read unknown plugins safely)
    if wave_vst3::run_scan_worker_if_requested() {
        return std::process::ExitCode::SUCCESS;
    }
    let args: Vec<String> = std::env::args().skip(1).collect();
    // `Synkopa --cli …` is the `wave` command (see cli_shim): same binary, no window.
    if args.first().map(String::as_str) == Some("--cli") {
        attach_console();
        return wave_app::cli_main(args[1..].to_vec());
    }
    write_crashes_to_a_log();
    write_warnings_to_a_log();
    wave_app::run(args.first().map(String::as_str));
    std::process::ExitCode::SUCCESS
}

/// A GUI-subsystem exe has no console; borrow the terminal it was started from
/// so the CLI prints there (pipes and redirects work without this).
#[cfg(windows)]
fn attach_console() {
    extern "system" {
        fn AttachConsole(pid: u32) -> i32;
    }
    const ATTACH_PARENT_PROCESS: u32 = u32::MAX;
    unsafe {
        AttachConsole(ATTACH_PARENT_PROCESS);
    }
}

#[cfg(not(windows))]
fn attach_console() {}

/// Infinite Audios: a panic anywhere in the app (UI, engine, audio thread) is appended to
/// `%LOCALAPPDATA%\Infinite Audios\crash.log` (the temp folder elsewhere) with its thread and a
/// backtrace, so a crash can be traced; the usual report still follows.
fn write_crashes_to_a_log() {
    let dir = std::env::var_os("LOCALAPPDATA").map(std::path::PathBuf::from).unwrap_or_else(std::env::temp_dir).join("Infinite Audios");
    let prev = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let thread = std::thread::current().name().unwrap_or("unnamed").to_string();
        let bt = std::backtrace::Backtrace::force_capture();
        let text = format!("--- crash at unix time {secs}, v{} ---\nthread: {thread}\n{info}\n{bt}\n\n", env!("CARGO_PKG_VERSION"));
        let _ = std::fs::create_dir_all(&dir);
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join("crash.log")) {
            use std::io::Write;
            let _ = f.write_all(text.as_bytes());
        }
        prev(info);
    }));
}

/// Infinite Audios: warnings and errors from the app and the engine (a dropped audio command, a
/// device that failed, a take that could not be written) are appended to
/// `%LOCALAPPDATA%\Infinite Audios\app.log`; without a logger they went nowhere, so a stuck
/// playback or a hang could not be traced. A file past 1 MB starts over at the next start.
fn write_warnings_to_a_log() {
    struct FileLog(std::sync::Mutex<std::fs::File>);
    impl log::Log for FileLog {
        fn enabled(&self, m: &log::Metadata) -> bool {
            m.level() <= log::Level::Warn
        }
        fn log(&self, r: &log::Record) {
            if !self.enabled(r.metadata()) {
                return;
            }
            let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            if let Ok(mut f) = self.0.lock() {
                use std::io::Write;
                let _ = writeln!(f, "{secs} {} {}: {}", r.level(), r.target(), r.args());
            }
        }
        fn flush(&self) {}
    }
    let dir = std::env::var_os("LOCALAPPDATA").map(std::path::PathBuf::from).unwrap_or_else(std::env::temp_dir).join("Infinite Audios");
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join("app.log");
    if std::fs::metadata(&path).is_ok_and(|m| m.len() > 1 << 20) {
        let _ = std::fs::remove_file(&path);
    }
    let Ok(f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) else { return };
    if log::set_logger(Box::leak(Box::new(FileLog(std::sync::Mutex::new(f))))).is_ok() {
        log::set_max_level(log::LevelFilter::Warn);
        log::warn!("Infinite Audios v{} started", env!("CARGO_PKG_VERSION"));
    }
}
