//! Infinite Audios has no terminal command. Older builds dropped `synkopa` / `wave` launchers into a
//! folder on the user's PATH (`%LOCALAPPDATA%\Microsoft\WindowsApps` on Windows,
//! `~/.local/bin` elsewhere); on start they are removed again, so the command goes away.

use std::path::PathBuf;

use serde::Serialize;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliStatus {
    pub installed: bool,
    pub command: String,
    pub path: Option<String>,
    pub note: Option<String>,
}

fn target_dir() -> Option<PathBuf> {
    if let Some(d) = std::env::var_os("WAVE_CLI_DIR") {
        return Some(PathBuf::from(d));
    }
    #[cfg(windows)]
    {
        std::env::var_os("LOCALAPPDATA").map(|p| PathBuf::from(p).join("Microsoft").join("WindowsApps"))
    }
    #[cfg(not(windows))]
    {
        std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local").join("bin"))
    }
}

/// Removes the launchers older builds installed (only ones that call this app's `--cli`: a file of
/// the same name the user put there for something else stays). Never fails the app.
pub fn uninstall() -> CliStatus {
    if let Some(dir) = target_dir() {
        for name in ["synkopa.cmd", "wave.cmd", "synkopa", "wave"] {
            let file = dir.join(name);
            if std::fs::read_to_string(&file).is_ok_and(|t| t.contains(" --cli ")) {
                let _ = std::fs::remove_file(&file);
            }
        }
    }
    CliStatus { installed: false, command: String::new(), path: None, note: None }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_launchers_of_this_app_are_removed() {
        let dir = tempfile::tempdir().unwrap();
        std::env::set_var("WAVE_CLI_DIR", dir.path());
        std::fs::write(dir.path().join("synkopa.cmd"), "@echo off\r\n\"C:\\x.exe\" --cli %*\r\n").unwrap();
        std::fs::write(dir.path().join("wave"), "#!/bin/sh\necho mine\n").unwrap();
        assert!(!uninstall().installed);
        assert!(!dir.path().join("synkopa.cmd").exists());
        assert!(dir.path().join("wave").exists());
        std::env::remove_var("WAVE_CLI_DIR");
    }
}
