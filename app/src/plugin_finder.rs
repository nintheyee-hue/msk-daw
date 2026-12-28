//! "Search the whole PC": folders outside the plugin search folders that hold plugins the scan
//! does not know, for the user to add. It reads folder listings and the start of a file, and
//! **opens no plugin**: that waits for the user to add the folder and for the scan's own worker
//! processes. Plugins the scan already lists (or already reports as failed) are left out by file
//! name, so a downloaded installer's copy of an installed plugin is not offered.

use std::collections::{BTreeMap, HashSet};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use parking_lot::{Condvar, Mutex};
use serde::Serialize;

use crate::plugins::ScanResult;

/// A disk that takes longer is answered with what was found so far.
const TIME_LIMIT: Duration = Duration::from_secs(90);
/// Listing folders waits for the disk, not the processor; few enough to leave playback alone.
const WORKERS: usize = 4;
/// The VST2 entry's name is looked for in DLLs up to this size.
const MAX_DLL: u64 = 256 << 20;

/// Folders with nothing a user installed: system files, caches and build output.
const SKIP: &[&str] = &[
    "windows",
    "windows.old",
    "windowsapps",
    "winsxs",
    "system volume information",
    "recovery",
    "perflogs",
    "msocache",
    "proc",
    "sys",
    "dev",
    "node_modules",
    "temp",
    "tmp",
    "cache",
    "caches",
    "package cache",
    "inetcache",
];

/// One folder to offer, with the plugin files in it (and below it).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Found {
    folder: PathBuf,
    plugins: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct Search {
    folders: Vec<Found>,
    /// False when the time ran out before every folder was looked at.
    complete: bool,
}

pub fn search(scan: &ScanResult) -> Result<Search, String> {
    let paths = scan.plugins.iter().chain(&scan.instruments).map(|p| &p.path).chain(scan.failed.iter().map(|p| &p.path));
    let known: HashSet<String> = paths.filter_map(|path| Path::new(path).file_name()).map(|name| lower(name.as_ref())).collect();
    let mut covered = wave_vst3::search_folders();
    covered.extend(wave_vst2::search_folders());
    covered.extend(crate::plugin_folders::custom().map_err(|e| e.to_string())?);
    Ok(search_in(drives(), &covered, &known, TIME_LIMIT))
}

fn lower(path: &Path) -> String {
    path.to_string_lossy().to_lowercase()
}

/// Windows: every fixed or removable drive (a letter standing for a folder of another drive is
/// that drive already). Elsewhere: the user's own files and `/opt`.
fn drives() -> Vec<PathBuf> {
    #[cfg(windows)]
    {
        extern "system" {
            fn GetDriveTypeW(root: *const u16) -> u32;
        }
        const REMOVABLE: u32 = 2;
        const FIXED: u32 = 3;
        let is_disk = |root: &PathBuf| {
            let wide: Vec<u16> = root.to_string_lossy().encode_utf16().chain([0]).collect();
            // SAFETY: `wide` is a NUL-terminated string that outlives the call.
            let kind = unsafe { GetDriveTypeW(wide.as_ptr()) };
            let real = root.canonicalize().is_ok_and(|real| lower(&real).ends_with(&lower(root)));
            (kind == REMOVABLE || kind == FIXED) && real
        };
        ('A'..='Z').map(|letter| PathBuf::from(format!("{letter}:\\"))).filter(is_disk).collect()
    }
    #[cfg(not(windows))]
    {
        std::env::var_os("HOME").map(PathBuf::from).into_iter().chain([PathBuf::from("/opt")]).collect()
    }
}

/// The folders still to look at, and how many workers are looking at one.
struct Queue {
    folders: Vec<PathBuf>,
    busy: usize,
}

fn search_in(roots: Vec<PathBuf>, covered: &[PathBuf], known: &HashSet<String>, limit: Duration) -> Search {
    let deadline = Instant::now() + limit;
    let covered: HashSet<String> = covered.iter().map(|folder| lower(folder)).collect();
    let queue = Mutex::new(Queue { folders: roots, busy: 0 });
    let more = Condvar::new();
    let found: Mutex<BTreeMap<PathBuf, Vec<String>>> = Mutex::new(BTreeMap::new());
    std::thread::scope(|scope| {
        for _ in 0..WORKERS {
            scope.spawn(|| loop {
                let folder = {
                    let mut q = queue.lock();
                    loop {
                        if Instant::now() >= deadline {
                            return;
                        }
                        if let Some(folder) = q.folders.pop() {
                            q.busy += 1;
                            break folder;
                        }
                        if q.busy == 0 {
                            return; // nothing left, and nobody who could add more
                        }
                        more.wait_for(&mut q, Duration::from_millis(100));
                    }
                };
                let inside = look(&folder, &covered, known, &found);
                let mut q = queue.lock();
                q.folders.extend(inside);
                q.busy -= 1;
                more.notify_all();
            });
        }
    });
    let complete = queue.into_inner().folders.is_empty();
    Search { folders: merge(found.into_inner()), complete }
}

/// Notes the plugins directly in `folder`; returns the folders in it to look at.
fn look(folder: &Path, covered: &HashSet<String>, known: &HashSet<String>, found: &Mutex<BTreeMap<PathBuf, Vec<String>>>) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(folder) else { return Vec::new() };
    let vst2_folder = cfg!(windows) && lower(folder).contains("vst");
    let mut inside = Vec::new();
    let mut plugins = Vec::new();
    for entry in entries.flatten() {
        let name = lower(entry.file_name().as_ref());
        // a link is not followed: what it leads to is on one of the drives by itself
        let Ok(kind) = entry.file_type() else { continue };
        let ending = name.rsplit_once('.').map_or("", |(_, ending)| ending);
        let path = entry.path();
        let plugin = match ending {
            "vst3" if !known.contains(&name) => runs_here(&path, kind.is_dir()),
            "dll" if vst2_folder && kind.is_file() && !known.contains(&name) => runs_here(&path, false) && has_vst2_entry(&path),
            _ => false,
        };
        if plugin {
            plugins.push(path.file_stem().map(|stem| stem.to_string_lossy().into_owned()).unwrap_or_default());
        } else if kind.is_dir() && !is_skipped(&name, ending) && !covered.contains(&lower(&path)) {
            inside.push(path);
        }
    }
    if !plugins.is_empty() {
        plugins.sort_by_key(|name| name.to_lowercase());
        found.lock().insert(folder.to_path_buf(), plugins);
    }
    inside
}

fn is_skipped(name: &str, ending: &str) -> bool {
    // a bundle's insides are its own, not plugins to add
    SKIP.contains(&name) || name.starts_with(['$', '.']) || matches!(ending, "vst3" | "bundle" | "aaxplugin" | "app" | "component")
}

/// Whether this build could load the module: a bundle with a binary for it, or a 64-bit file.
fn runs_here(path: &Path, is_dir: bool) -> bool {
    if is_dir {
        let contents = path.join("Contents");
        return if cfg!(windows) { contents.join("x86_64-win").is_dir() } else { contents.is_dir() };
    }
    cfg!(windows) && is_64_bit(path).unwrap_or(false)
}

/// The machine type in a Windows binary's header.
fn is_64_bit(path: &Path) -> std::io::Result<bool> {
    const AMD64: u16 = 0x8664;
    let mut file = std::fs::File::open(path)?;
    let mut offset = [0; 4];
    file.seek(SeekFrom::Start(0x3c))?;
    file.read_exact(&mut offset)?;
    let mut head = [0; 6];
    file.seek(SeekFrom::Start(u64::from(u32::from_le_bytes(offset))))?;
    file.read_exact(&mut head)?;
    Ok(&head[..4] == b"PE\0\0" && u16::from_le_bytes([head[4], head[5]]) == AMD64)
}

/// The name of the VST2 entry is somewhere in the DLL (its export table holds it as text).
fn has_vst2_entry(path: &Path) -> bool {
    const ENTRY: &[u8] = b"VSTPluginMain\0";
    std::fs::metadata(path).is_ok_and(|meta| meta.len() <= MAX_DLL)
        && std::fs::read(path).is_ok_and(|bytes| bytes.windows(ENTRY.len()).any(|part| part == ENTRY))
}

/// A folder inside another found folder joins it: adding a folder searches everything below it.
fn merge(found: BTreeMap<PathBuf, Vec<String>>) -> Vec<Found> {
    let mut folders: Vec<Found> = Vec::new();
    for (folder, plugins) in found {
        match folders.last_mut().filter(|above| folder.starts_with(&above.folder)) {
            Some(above) => above.plugins.extend(plugins),
            None => folders.push(Found { folder, plugins }),
        }
    }
    folders
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Just enough of a Windows binary for the header check, for 64-bit or 32-bit.
    fn binary(path: &Path, machine: u16, text: &[u8]) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let mut bytes = vec![0; 0x40];
        bytes[0x3c] = 0x40;
        bytes.extend(b"PE\0\0");
        bytes.extend(machine.to_le_bytes());
        bytes.extend(text);
        std::fs::write(path, bytes).unwrap();
    }

    fn bundle(path: &Path) {
        std::fs::create_dir_all(path.join("Contents").join("x86_64-win")).unwrap();
    }

    fn found(dir: &Path, covered: &[PathBuf], known: &[&str]) -> Vec<(String, Vec<String>)> {
        let known = known.iter().map(|name| (*name).to_string()).collect();
        let search = search_in(vec![dir.to_path_buf()], covered, &known, Duration::from_secs(20));
        assert!(search.complete);
        let name = |folder: &Path| folder.strip_prefix(dir).unwrap().to_string_lossy().replace('\\', "/");
        search.folders.into_iter().map(|f| (name(&f.folder), f.plugins)).collect()
    }

    #[test]
    fn plugins_outside_the_search_folders_are_offered_by_folder() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        bundle(&root.join("Music").join("Plugs").join("New Synth.vst3"));
        bundle(&root.join("Music").join("Plugs").join("Deep").join("Er.vst3"));
        bundle(&root.join("VST3").join("Listed already.vst3"));
        bundle(&root.join("Downloads").join("Setup").join("Pro-Q.vst3"));
        bundle(&root.join("Cache").join("Old.vst3"));
        std::fs::create_dir_all(root.join("Music").join("Not a plugin")).unwrap();
        assert_eq!(
            found(root, &[root.join("VST3")], &["pro-q.vst3"]),
            vec![("Music/Plugs".to_string(), vec!["New Synth".to_string(), "Er".to_string()])],
            "searched folders, installed plugins and caches are left out; a folder below joins the one above"
        );
    }

    #[cfg(windows)]
    #[test]
    fn only_dlls_that_are_64_bit_vst2_plugins_are_offered() {
        let dir = tempfile::tempdir().unwrap();
        let vst = dir.path().join("My VSTs");
        binary(&vst.join("Good.dll"), 0x8664, b"..VSTPluginMain\0..");
        binary(&vst.join("Helper.dll"), 0x8664, b"nothing here");
        binary(&vst.join("Old 32.dll"), 0x014c, b"..VSTPluginMain\0..");
        binary(&vst.join("Flat.vst3"), 0x8664, b"");
        binary(&vst.join("Flat 32.vst3"), 0x014c, b"");
        binary(&dir.path().join("Some app").join("Lib.dll"), 0x8664, b"..VSTPluginMain\0..");
        assert_eq!(found(dir.path(), &[], &[]), vec![("My VSTs".to_string(), vec!["Flat".to_string(), "Good".to_string()])]);
    }

    #[test]
    fn a_search_out_of_time_says_so() {
        let dir = tempfile::tempdir().unwrap();
        let search = search_in(vec![dir.path().to_path_buf()], &[], &HashSet::new(), Duration::ZERO);
        assert!(!search.complete && search.folders.is_empty());
    }
}
