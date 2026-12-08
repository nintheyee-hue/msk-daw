//! The projects the program ships with: the empty project it starts on (eight tracks, the
//! starter kit in the Channel Rack), the finished 2026 trap demo project (`demo_project`), and
//! the small fixed song tests and benchmarks build on (`sketch_project`).
//!
//! The demo is a project made in the program itself and kept as `demo_project.json`. To change
//! it, edit it in Synkopa, save it, and run `python scripts/update-demo.py <file.synkopa>`.

use crate::catalog::{load_preset, new_fx};
use crate::model::*;

const TC: [&str; 10] = ["#4f8ef7", "#5aa9e6", "#69c3d6", "#47b8a8", "#5fbf8a", "#7c8cf8", "#e0a44a", "#9a8cf0", "#d9678f", "#8b93a1"];
const COLORS: [usize; 8] = [0, 6, 5, 3, 4, 8, 9, 9];

fn base(names: &[&str], ins_names: &[&str]) -> Project {
    let mut p = Project {
        version: PROJECT_VERSION,
        bpm: 128.0,
        tempo_points: vec![],
        sig_points: vec![],
        cc_maps: vec![],
        tracks: vec![],
        inserts: vec![Insert {
            id: 0,
            name: "Master".into(),
            color: "#d5dae2".into(),
            vol: VOL_UNITY,
            pan: 0.0,
            width: 1.0,
            muted: false,
            solo: false,
            arm: false,
            fx: vec![],
            sends: vec![],
            master: true,
            eq: Default::default(),
            input: None,
        }],
        patterns: vec![],
        sources: vec![],
        clips: vec![],
        loop_range: None,
        automations: vec![],
        comps: vec![],
        channels: vec![],
        notebook: Notebook::default(),
        markers: vec![],
        key: None,
        scale: 1,
        mask_ignore: vec![],
        next_id: 1000,
    };
    for (i, name) in ins_names.iter().enumerate() {
        p.inserts.push(Insert {
            id: i as Id + 1,
            name: (*name).into(),
            color: TC[COLORS[i]].into(),
            vol: VOL_UNITY,
            pan: 0.0,
            width: 1.0,
            muted: false,
            solo: false,
            arm: false,
            fx: vec![],
            sends: vec![],
            master: true,
            eq: Default::default(),
            input: None,
        });
    }
    for (i, name) in names.iter().enumerate() {
        p.tracks.push(Track {
            id: i as Id + 1,
            name: (*name).into(),
            color: TC[COLORS[i]].into(),
            muted: false,
            solo: false,
            arm: false,
            vol: VOL_UNITY,
            h: 56.0,
            insert: i as Id + 1,
            icon: None,
        });
    }
    let limiter = new_fx(900, FxKind::Limit, p.bpm);
    p.inserts[0].fx.push(limiter);
    p
}

/// The empty project with track n sent to insert n (a multitrack session): what tests and
/// benchmarks that put effects on single tracks build on.
pub fn routed_project() -> Project {
    let mut p = base(
        &["Track 1", "Track 2", "Track 3", "Track 4", "Track 5", "Track 6", "Track 7", "Track 8"],
        &["Insert 1", "Insert 2", "Insert 3", "Insert 4", "Insert 5", "Insert 6", "Insert 7", "Insert 8"],
    );
    p.add_starter_kit();
    // one empty pattern, as in FL Studio: the Channel Rack and the Piano roll have something to edit
    p.patterns.push(Pattern {
        id: 1,
        name: "Pattern 1".into(),
        color: TC[0].into(),
        len: 4.0,
        min_len: 4.0,
        bar: 4.0,
        notes: vec![],
        swing: 0.0,
        channel_loops: std::collections::BTreeMap::new(),
    });
    p
}

/// Playlist tracks a new project has.
pub const EMPTY_TRACKS: usize = 30;

/// What the program starts with. Playlist tracks are plain lanes, as in FL Studio: none is tied
/// to a mixer insert (they play into the master); routing belongs to the channels, and a track
/// is sent to an insert by hand. As in FL Studio's default template, the starter kit's Kick,
/// Clap, Hat and Snare play into inserts 1-4, named after them, so a fader or an effect there
/// acts on the drum at once.
pub fn empty_project() -> Project {
    let mut p = routed_project();
    for t in &mut p.tracks {
        t.insert = 0;
    }
    // room to arrange from the start (FL Studio opens with many empty tracks): the first eight
    // keep their colours, the rest are plain lanes like a track added later
    for i in p.tracks.len()..EMPTY_TRACKS {
        p.tracks.push(Track {
            id: i as Id + 1,
            name: format!("Track {}", i + 1),
            color: "#8b93a1".into(),
            muted: false,
            solo: false,
            arm: false,
            vol: VOL_UNITY,
            h: 56.0,
            insert: 0,
            icon: None,
        });
    }
    let kit: Vec<(Id, String)> = p.channels.iter().take(STARTER_KIT.len()).map(|c| (c.id, c.name.clone())).collect();
    for (i, (ch, name)) in kit.into_iter().enumerate() {
        let ins = i as Id + 1;
        if let Some(c) = p.channels.iter_mut().find(|c| c.id == ch) {
            c.insert = Some(ins);
        }
        if let Some(m) = p.inserts.iter_mut().find(|m| m.id == ins) {
            m.name = name;
        }
    }
    p
}

/// One row of the Pro Studio Hybrid mixer map: insert number, name, colour, and where it plays
/// to (an insert number; 0 is the master).
const STUDIO_MIXER: [(Id, &str, &str, Id); 20] = [
    (1, "Kick", "#e5484d", 15),
    (2, "Snare", "#f76b15", 15),
    (3, "Hi-Hats", "#f5d90a", 15),
    (4, "Percussion", "#d4a72c", 15),
    (5, "808", "#8e4ec6", 15),
    (6, "Bass", "#6e56cf", 15),
    (7, "Piano", "#3e63dd", 16),
    (8, "Keys", "#3e63dd", 16),
    (9, "Synths", "#12a594", 16),
    (10, "Guitar", "#0d9b8a", 16),
    (11, "Lead Vocal", "#30a46c", 17),
    (12, "Vocal Doubles", "#30a46c", 17),
    (13, "Ad-libs", "#8ad8a4", 17),
    (14, "Harmonies", "#8ad8a4", 17),
    (15, "Drum Bus", "#e5484d", 20),
    (16, "Instrument Bus", "#3e63dd", 20),
    (17, "Vocal Bus", "#30a46c", 20),
    (18, "Reverb Send", "#8b93a1", 20),
    (19, "Delay Send", "#8b93a1", 20),
    (20, "Mix Bus", "#e8ecf2", 0),
];

/// The Pro Studio Hybrid playlist lanes: name, and the insert the lane plays into (0: none).
const STUDIO_LANES: [(&str, Id); 16] = [
    ("DRUMS - Kick", 1),
    ("DRUMS - Snare", 2),
    ("DRUMS - Hi-Hats", 3),
    ("DRUMS - Percussion", 4),
    ("BASS - 808", 5),
    ("BASS - Bass", 6),
    ("KEYS - Piano", 7),
    ("KEYS - Electric Keys", 8),
    ("INSTRUMENTS - Synths", 9),
    ("INSTRUMENTS - Guitar", 10),
    ("VOCALS - Lead", 11),
    ("VOCALS - Doubles", 12),
    ("VOCALS - Ad-libs", 13),
    ("VOCALS - Harmonies", 14),
    ("FX - Risers / Impacts", 0),
    ("REFERENCE", 0),
];

/// The Pro Studio Hybrid song sections, in beats: Intro, then 16-bar hooks and longer verses
/// (bars 1, 9, 25, 57, 73 and 105 of the starter MIDI file).
const STUDIO_MARKERS: [(f64, &str); 6] =
    [(0.0, "INTRO"), (32.0, "HOOK"), (96.0, "VERSE 1"), (224.0, "HOOK 2"), (288.0, "VERSE 2"), (416.0, "OUTRO")];

/// What File > New and the first start open with: the Pro Studio Hybrid template. 120 BPM in
/// 4/4, sixteen named Playlist lanes (drums, bass, keys, instruments, vocals, FX, reference)
/// with the section markers on the ruler, and a mixer of 20 named, coloured inserts: sources
/// play into the Drum, Instrument and Vocal buses, those and the two sends into the Mix Bus,
/// and the Mix Bus into the empty Master. Each lane plays into its insert, so a take recorded on
/// an armed insert lands on its own lane. The starter kit plays into Kick, Snare, Hi-Hats
/// and Percussion.
pub fn studio_project() -> Project {
    let mut p = routed_project();
    p.bpm = 120.0;
    // the master stays empty while recording and building the mix
    p.inserts[0].fx.clear();
    p.inserts.truncate(1);
    for &(id, name, color, to) in STUDIO_MIXER.iter() {
        p.inserts.push(Insert {
            id,
            name: name.into(),
            color: color.into(),
            vol: VOL_UNITY,
            pan: 0.0,
            width: 1.0,
            muted: false,
            solo: false,
            arm: false,
            fx: vec![],
            sends: if to == 0 { vec![] } else { vec![InsertSend { to, gain: 1.0 }] },
            master: to == 0,
            eq: Default::default(),
            input: None,
        });
    }
    // lanes: the named ones first, then plain ones up to the usual count
    p.tracks.clear();
    for (i, &(name, insert)) in STUDIO_LANES.iter().enumerate() {
        let color = STUDIO_MIXER.iter().find(|m| m.0 == insert).map_or("#8b93a1", |m| m.2);
        p.tracks.push(Track {
            id: i as Id + 1,
            name: name.into(),
            color: color.into(),
            muted: false,
            solo: false,
            arm: false,
            vol: VOL_UNITY,
            h: 56.0,
            insert,
            icon: None,
        });
    }
    for i in p.tracks.len()..EMPTY_TRACKS {
        p.tracks.push(Track {
            id: i as Id + 1,
            name: format!("Track {}", i + 1),
            color: "#8b93a1".into(),
            muted: false,
            solo: false,
            arm: false,
            vol: VOL_UNITY,
            h: 56.0,
            insert: 0,
            icon: None,
        });
    }
    // the starter kit: Kick, Snare, Hat and Clap into inserts 1-4
    for c in p.channels.iter_mut().take(STARTER_KIT.len()) {
        c.insert = match c.name.as_str() {
            "Kick" => Some(1),
            "Snare" => Some(2),
            "Hat" => Some(3),
            "Clap" => Some(4),
            _ => c.insert,
        };
    }
    for &(at, name) in STUDIO_MARKERS.iter() {
        let id = p.alloc_id();
        p.markers.push(Marker { id, at, name: name.into() });
    }
    p
}

/// A sketch of a song: three short patterns (beat, hats, bass line) on the starter kit plus
/// a gated 808 bass, with a vocal chain and a drum-bus compressor. Small and fixed: tests,
/// benchmarks and examples build on it.
pub fn sketch_project() -> Project {
    let mut p = base(
        &["Drums", "Hats", "Bass", "Pad", "Perc", "Vocal", "Track 7", "Track 8"],
        &["Drums", "Hats", "Bass", "Pad", "Perc", "Vocal", "Insert 7", "Insert 8"],
    );
    p.tracks[5].arm = true;
    let [kick, clap, hat, _snare] = p.add_starter_kit();
    let bass = p.factory_channel("bass-808.flac").expect("a standard-library file");
    for c in p.channels.iter_mut().filter(|c| c.id == bass) {
        c.name = "Bass".into();
        if let ChannelSrc::Sample { sampler, .. } = &mut c.src {
            sampler.env = true;
        }
    }
    let n = |c: Id, step: f32, len: f32, key: Option<u8>| Note::new(c, step, len, key);
    p.patterns = vec![
        Pattern {
            id: 1,
            name: "Beat".into(),
            color: "#4f8ef7".into(),
            len: 4.0,
            min_len: 4.0,
            bar: 4.0,
            notes: [(0., kick), (4., kick), (8., kick), (12., kick), (10., kick), (4., clap), (12., clap)]
                .iter()
                .map(|&(s, i)| Note::trigger(i, s, None))
                .collect(),
            swing: 0.0,
            channel_loops: std::collections::BTreeMap::new(),
        },
        Pattern {
            id: 2,
            name: "Hats".into(),
            color: "#e0a44a".into(),
            len: 4.0,
            min_len: 4.0,
            bar: 4.0,
            notes: [2., 6., 10., 14., 15., 7.].iter().map(|&s| Note::trigger(hat, s, None)).collect(),
            swing: 0.0,
            channel_loops: std::collections::BTreeMap::new(),
        },
        Pattern {
            id: 3,
            name: "Bass".into(),
            color: "#7c8cf8".into(),
            len: 8.0,
            min_len: 4.0,
            bar: 4.0,
            notes: [
                (0., 3., 33),
                (4., 2., 33),
                (6., 2., 40),
                (8., 4., 36),
                (14., 2., 38),
                (16., 3., 29),
                (20., 2., 29),
                (22., 2., 36),
                (24., 6., 31),
                (30., 2., 34),
            ]
            .iter()
            .map(|&(s, l, k)| n(bass, s, l, Some(k)))
            .collect(),
            swing: 0.0,
            channel_loops: std::collections::BTreeMap::new(),
        },
    ];
    let clip = |id, track, start, len, pat| Clip {
        id,
        track,
        start,
        len,
        offset: 0.0,
        kind: ClipKind::Pat,
        source: pat,
        muted: false,
        gain: 0.0,
        fade_in: 0.0,
        fade_out: 0.0,
        pan: 0.0,
        norm: false,
        rev: false,
        tune: None,
        stretch: 1.0,
        resample: false,
        follow_tempo: false,
        pitch: 0.0,
        insert: None,
        root: crate::model::CLIP_ROOT,
        warp: Vec::new(),
        polarity: false,
        swap_stereo: false,
    };
    p.clips = vec![clip(1, 0, 0.0, 16.0, 1), clip(2, 0, 16.0, 16.0, 1), clip(3, 1, 8.0, 24.0, 2), clip(4, 2, 0.0, 32.0, 3)];
    // Vocal chain: EQ (custom) → comp → reverb, drum bus comp.
    let mut eq = new_fx(902, FxKind::Eq, p.bpm);
    load_preset(&mut eq, 1, p.bpm);
    p.inserts[6].fx = vec![eq, new_fx(903, FxKind::Comp, p.bpm), new_fx(904, FxKind::Reverb, p.bpm)];
    let mut comp = new_fx(905, FxKind::Comp, p.bpm);
    load_preset(&mut comp, 2, p.bpm);
    p.inserts[1].fx = vec![comp];
    p
}

/// Beats per minute of the 2026 trap demo ("OBSIDIAN 2093").
pub const DEMO_BPM: f64 = 136.0;

/// The demo project: 40 bars (160 beats) of dark trap in D# minor at 136 BPM, arranged and mixed
/// in Synkopa itself (`demo_project.json`, see the module comment).
///
/// Every sample is a standard-library file (`lib:Standard/…`) and every instrument and effect
/// is built in, so it opens and plays the same on every computer without a download: layered
/// drums and an 808, two stretched loops, three synths, a Beat Bus whose Half-Speed, reverb and
/// low-pass are automated across the arrangement, a ready vocal chain and a bar-synced Notebook.
pub fn demo_project() -> Project {
    let file = serde_json::from_str(include_str!("demo_project.json")).expect("demo_project.json is JSON");
    // read like any project file, so one saved by an older version still opens — and what the
    // demo() constructors hand out is this build's format (migrate is idempotent)
    let mut p = Project::from_json(file).expect("demo_project.json is a valid project");
    p.migrate();
    p
}

#[cfg(test)]
mod studio_tests {
    use super::*;

    #[test]
    fn the_studio_template_is_the_pro_studio_hybrid_layout() {
        let p = studio_project();
        assert_eq!(p.bpm, 120.0);
        // master + 20 inserts, the master empty
        assert_eq!(p.inserts.len(), 21);
        assert!(p.inserts[0].fx.is_empty());
        let name = |id: Id| p.inserts.iter().find(|m| m.id == id).unwrap().name.clone();
        assert_eq!((name(1), name(11), name(15), name(20)), ("Kick".into(), "Lead Vocal".into(), "Drum Bus".into(), "Mix Bus".into()));
        // every insert's routing is one the mixer accepts
        for m in p.inserts.iter().skip(1) {
            crate::routing::validate(&p, m).unwrap_or_else(|e| panic!("insert {} ({}): {e}", m.id, m.name));
        }
        // sources → buses → Mix Bus → master
        let ins = |id: Id| p.inserts.iter().find(|m| m.id == id).unwrap();
        assert_eq!(ins(1).sends.iter().map(|s| s.to).collect::<Vec<_>>(), vec![15]);
        assert!(!ins(1).master);
        assert_eq!(ins(15).sends.iter().map(|s| s.to).collect::<Vec<_>>(), vec![20]);
        assert_eq!(ins(18).sends.iter().map(|s| s.to).collect::<Vec<_>>(), vec![20]);
        assert!(ins(20).master && ins(20).sends.is_empty());
        // the mixer has no loop and every insert reaches the master
        let o = crate::routing::order(&p);
        assert_eq!(o.sends.iter().map(|v| v.len()).sum::<usize>(), 19);
        // lanes and markers
        assert_eq!(p.tracks.len(), EMPTY_TRACKS);
        assert_eq!(p.tracks[10].name, "VOCALS - Lead");
        assert_eq!(p.tracks[10].insert, 11);
        assert_eq!(p.tracks[14].insert, 0);
        let marks: Vec<_> = p.markers.iter().map(|m| (m.at, m.name.as_str())).collect();
        assert_eq!(marks, vec![(0.0, "INTRO"), (32.0, "HOOK"), (96.0, "VERSE 1"), (224.0, "HOOK 2"), (288.0, "VERSE 2"), (416.0, "OUTRO")]);
        // the starter kit plays into its inserts
        let kick = p.channels.iter().find(|c| c.name == "Kick").unwrap();
        assert_eq!(kick.insert, Some(1));
        // a saved copy reads back the same
        let mut again = Project::from_json(serde_json::to_value(&p).unwrap()).unwrap();
        again.migrate();
        assert_eq!(again.inserts.len(), 21);
        assert_eq!(again.markers.len(), 6);
    }
}
