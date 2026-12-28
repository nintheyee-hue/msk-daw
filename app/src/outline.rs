//! A project file seen from far away: what plays where, and nothing else. The logo menu draws the
//! last projects from it without opening them, so everything that makes a project file big (plugin
//! states, automation, note details) is skipped while reading, not kept and thrown away.

use std::path::Path;

use serde::{Deserialize, Serialize};

#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Outline {
    bpm: f64,
    tracks: Vec<Lane>,
    clips: Vec<Piece>,
    patterns: Vec<Notes>,
    comps: Vec<Takes>,
}

#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct Lane {
    muted: bool,
    solo: bool,
}

#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct Piece {
    track: u32,
    start: f64,
    len: f64,
    offset: f64,
    kind: String,
    #[serde(rename = "ref")]
    source: u64,
    muted: bool,
    gain: f64,
}

#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct Notes {
    id: u64,
    len: f64,
    notes: Vec<Hit>,
}

#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct Hit {
    step: f64,
    len: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    v: Option<f64>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    muted: bool,
}

#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct Takes {
    id: u64,
    takes: Vec<Pass>,
    regions: Vec<Region>,
}

#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct Pass {
    id: u64,
    #[serde(rename = "ref")]
    source: u64,
    start: f64,
    offset: f64,
}

#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct Region {
    take: u64,
    from: f64,
    to: f64,
}

#[derive(Deserialize)]
struct File {
    project: Outline,
}

/// Reads the outline of the project saved at `path`.
pub fn read(path: &Path) -> Result<Outline, String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
    serde_json::from_str::<File>(&text).map(|f| f.project).map_err(|e| format!("{}: {e}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn file(name: &str, text: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("ia-outline-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join(name);
        std::fs::write(&p, text).unwrap();
        p
    }

    #[test]
    fn a_saved_project_reads_as_what_plays_where() {
        // a real project file: what the engine writes, not a hand-made one
        let project = wave_engine::demo::demo_project();
        let p = file("demo.msk", &json!({ "format": "wave-project", "version": 2, "project": project }).to_string());
        let o = read(&p).unwrap();
        assert_eq!(o.bpm, project.bpm);
        assert_eq!(o.tracks.len(), project.tracks.len());
        assert_eq!(o.clips.len(), project.clips.len());
        assert_eq!(o.patterns.len(), project.patterns.len());
        for (a, b) in o.clips.iter().zip(&project.clips) {
            assert_eq!((a.track, a.start, a.len, a.source, a.muted), (b.track, b.start, b.len, b.source, b.muted));
            assert_eq!(json!(a.kind), json!(b.kind));
        }
        let notes = |n: usize| project.patterns[n].notes.len();
        assert!(o.patterns.iter().enumerate().all(|(i, p)| p.notes.len() == notes(i)));
        // the names the window reads are the project's own
        let v = serde_json::to_value(&o).unwrap();
        assert!(v["clips"][0]["ref"].is_number());
    }

    #[test]
    fn an_old_or_empty_project_still_reads() {
        let p = file("old.synkopa", r#"{ "project": { "bpm": 90, "clips": [{ "start": 4, "len": 8, "kind": "audio", "ref": 3 }] } }"#);
        let o = read(&p).unwrap();
        assert_eq!((o.bpm, o.clips.len(), o.tracks.len(), o.comps.len()), (90.0, 1, 0, 0));
    }

    #[test]
    fn a_file_that_is_no_project_is_an_error_not_a_picture() {
        assert!(read(&file("broken.msk", "{ not json")).is_err());
        assert!(read(&file("other.msk", "[1, 2]")).is_err());
        assert!(read(Path::new("Z:/nowhere/none.msk")).is_err());
    }
}
