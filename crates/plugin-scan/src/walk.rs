//! The walk over the plugin folders, shared by the hosts.
//!
//! Folders are entered whether they are real or **linked** (a Windows junction or symbolic
//! link): people move big plugin collections to another place and leave a link behind, and
//! `DirEntry::file_type` says "not a directory" about a link, so a plain recursive walk loses
//! everything behind it without a word.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

/// How deep to go under a search root (vendors nest one or two levels; the limit only bounds a
/// pathological tree).
const MAX_DEPTH: usize = 8;

/// What to do with one entry of a plugin folder.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Visit {
    /// It is a plugin module (a file, or a bundle directory, which is not entered).
    Module,
    /// A folder to look in (ignored for a file).
    Enter,
    /// Neither.
    Skip,
}

/// Every module under `roots`, sorted and deduplicated. `visit` is given each entry and whether
/// it is a directory; a root that is itself a module is taken as one. Missing or unreadable
/// folders are normal and yield nothing.
pub fn find_modules(roots: &[PathBuf], visit: impl Fn(&Path, bool) -> Visit) -> Vec<PathBuf> {
    let mut walk = Walk {
        visit,
        real_roots: roots.iter().filter_map(|root| root.canonicalize().ok()).collect(),
        followed: HashSet::new(),
        found: Vec::new(),
    };
    for root in roots {
        let Ok(meta) = std::fs::metadata(root) else { continue };
        match (walk.visit)(root, meta.is_dir()) {
            Visit::Module => walk.found.push(root.clone()),
            _ => walk.folder(root, 0),
        }
    }
    let mut found = walk.found;
    found.sort();
    found.dedup();
    found
}

struct Walk<V> {
    visit: V,
    real_roots: Vec<PathBuf>,
    /// Targets of the links entered so far: two links to one folder list it once.
    followed: HashSet<PathBuf>,
    found: Vec<PathBuf>,
}

impl<V: Fn(&Path, bool) -> Visit> Walk<V> {
    fn folder(&mut self, dir: &Path, depth: usize) {
        if depth > MAX_DEPTH {
            return;
        }
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(kind) = entry.file_type() else { continue };
            // only a link costs another look at the disk
            let linked = kind.is_symlink();
            let is_dir = kind.is_dir() || (linked && std::fs::metadata(&path).is_ok_and(|meta| meta.is_dir()));
            match (self.visit)(&path, is_dir) {
                Visit::Module => self.found.push(path),
                Visit::Enter if is_dir && (!linked || self.may_follow(dir, &path)) => self.folder(&path, depth + 1),
                _ => {}
            }
        }
    }

    /// Whether the link `path` (in `dir`) leads somewhere this walk does not reach on its own:
    /// not into a search root, not back up to a folder it is inside of, and not twice.
    fn may_follow(&mut self, dir: &Path, path: &Path) -> bool {
        let Ok(target) = path.canonicalize() else { return false };
        let inside_a_root = self.real_roots.iter().any(|root| target.starts_with(root));
        let back_up = dir.canonicalize().map_or(true, |dir| dir.starts_with(&target));
        !inside_a_root && !back_up && self.followed.insert(target)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::scratch_dir;

    fn visit(path: &Path, is_dir: bool) -> Visit {
        match path.extension() {
            Some(ext) if ext == "plug" => Visit::Module,
            _ if is_dir => Visit::Enter,
            _ => Visit::Skip,
        }
    }

    /// A folder link as an installer or a user makes one: a junction on Windows (needs no rights).
    fn link(target: &Path, at: &Path) {
        #[cfg(windows)]
        {
            let made = std::process::Command::new("cmd").args(["/c", "mklink", "/J"]).arg(at).arg(target).output().unwrap();
            assert!(made.status.success(), "{}", String::from_utf8_lossy(&made.stderr));
        }
        #[cfg(not(windows))]
        std::os::unix::fs::symlink(target, at).unwrap();
    }

    #[test]
    fn plugins_behind_a_linked_folder_are_found() {
        let dir = scratch_dir("walk-link");
        let (root, elsewhere) = (dir.path().join("VST3"), dir.path().join("Downloads").join("Vendor"));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::create_dir_all(elsewhere.join("EQs")).unwrap();
        std::fs::write(elsewhere.join("Comp.plug"), b"x").unwrap();
        std::fs::write(elsewhere.join("EQs").join("Eq.plug"), b"x").unwrap();
        link(&elsewhere, &root.join("Vendor"));

        let found = find_modules(std::slice::from_ref(&root), visit);
        assert_eq!(found, vec![root.join("Vendor").join("Comp.plug"), root.join("Vendor").join("EQs").join("Eq.plug")]);
    }

    #[test]
    fn links_never_list_a_plugin_twice_or_go_round_in_circles() {
        let dir = scratch_dir("walk-loop");
        let root = dir.path().join("VST3");
        let outside = dir.path().join("Shared");
        std::fs::create_dir_all(root.join("Vendor")).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(root.join("Vendor").join("One.plug"), b"x").unwrap();
        std::fs::write(outside.join("Two.plug"), b"x").unwrap();
        link(&root, &root.join("Vendor").join("back to the top"));
        link(dir.path(), &root.join("above the root"));
        link(&root.join("Vendor"), &root.join("Same vendor"));
        link(&outside, &root.join("Shared A"));
        link(&outside, &root.join("Shared B"));

        let names: Vec<String> = find_modules(std::slice::from_ref(&root), visit)
            .iter()
            .map(|path| path.file_name().unwrap().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names.iter().filter(|name| *name == "One.plug").count(), 1, "{names:?}");
        assert_eq!(names.iter().filter(|name| *name == "Two.plug").count(), 1, "{names:?}");
    }

    #[test]
    fn a_link_to_a_folder_that_is_gone_is_stepped_over() {
        let dir = scratch_dir("walk-dangling");
        let root = dir.path().join("VST3");
        let gone = dir.path().join("gone");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::create_dir_all(&gone).unwrap();
        std::fs::write(root.join("Here.plug"), b"x").unwrap();
        link(&gone, &root.join("Old vendor"));
        std::fs::remove_dir(&gone).unwrap();
        assert_eq!(find_modules(std::slice::from_ref(&root), visit), vec![root.join("Here.plug")]);
        assert!(find_modules(&[dir.path().join("missing")], visit).is_empty());
    }
}
