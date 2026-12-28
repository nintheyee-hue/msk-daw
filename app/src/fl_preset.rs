//! FL Studio presets dragged in (`.fst`: a mixer track or channel state, also a whole `.flp`):
//! which plugins they hold, so Infinite Audios can load its own effects for FL's stock ones
//! (Fruity Limiter → Infinite Limiter …) and the real plugin for every VST.
//!
//! FL's files are a stream of events after an `FLhd` header and an `FLdt` chunk (the format the
//! open-source PyFLP project documents): an id byte, then 1, 2 or 4 bytes for ids below 64, 128
//! and 192, or a variable-length size and that many bytes. Only the plugin events are read:
//! 201 the plugin's internal name ("Fruity Limiter", "Fruity Wrapper" for a VST), 203 the name
//! the user gave it, and 213 its data, which for a VST holds sub-events with its name (54),
//! path (55), vendor (56), class id (52) and state (53).
//!
//! Settings come along too: a stock plugin's data (213) is handed over as its 32-bit words for the
//! UI to translate into the Infinite effect's parameters; a VST3's state (FL keeps the component
//! and controller streams as records 3 and 4) is repacked in Infinite Audios' own envelope; and
//! the mixer's parameter list (225: 12-byte records) gives each slot's mix knob and on/off and each
//! insert's fader and pan. Plugins are tagged with the insert (the count of 236 events) and the
//! slot (the plugin header 212) they sit in. A VST2's settings (its chunk, or its parameter values)
//! are repacked for Infinite Audios' VST2 host.
//!
//! A preset of one plugin and a channel preset are read too (a channel's sample is event 196), and
//! so are the presets plugins save themselves: `.vstpreset`, `.fxp` and `.fxb`, see [`open`].

use serde::Serialize;

/// What was saved: a whole project, one channel, one plugin or one mixer track.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    #[default]
    Project,
    Channel,
    Plugin,
    Mixer,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FlPreset {
    pub kind: Kind,
    pub plugins: Vec<FlPlugin>,
    /// The mixer inserts' own settings, also of an insert without plugins.
    pub inserts: Vec<FlInsert>,
    /// A channel preset's sound file.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sample: Option<FlSample>,
}

/// The sound of a channel preset. `clip`: an audio clip (it goes on the Playlist), else a sampler.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FlSample {
    pub path: String,
    pub clip: bool,
    /// Whether the file is on this computer (at that path, or next to the preset: then `path` says so).
    pub found: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FlInsert {
    /// 0 = the first insert in the file.
    pub index: u32,
    /// The fader as a linear gain (1 = 0 dB) and pan -1..1.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gain: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pan: Option<f32>,
    /// The insert's own 3-band EQ (the one at the bottom of FL's mixer) in FL's units:
    /// [low, mid, high gain (±1800 = ±18 dB), low, mid, high frequency (0..65536, 10 Hz..16 kHz)].
    /// Only an EQ that was turned.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub eq: Option<Vec<i32>>,
}

/// Which plugin standard a VST's settings (`vst_state`) belong to.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum VstFormat {
    Vst2,
    Vst3,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FlPlugin {
    /// FL's internal name: "Fruity Limiter", "Fruity Reeverb 2", "Fruity Wrapper" (a VST) …
    pub internal: String,
    /// The name shown in FL (the user may have renamed it).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// A VST's own name, vendor and file, from the wrapper's data.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vst_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vst_vendor: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vst_path: Option<String>,
    /// A VST3's class id (52), 32 hex digits as FL stores the 16 bytes.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vst_guid: Option<String>,
    /// A VST2's unique id, as the plugin scan writes it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vst_uid: Option<String>,
    /// A VST's settings in Infinite Audios' state envelope, base64 (`PluginRef::state`), and the
    /// standard they are for: a VST2's settings mean nothing to the VST3 of the same plugin.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vst_state: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vst_format: Option<VstFormat>,
    /// A stock plugin's data as little-endian 32-bit words (its settings, in FL's own units).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ints: Option<Vec<i32>>,
    /// The mixer insert (0 = the first one in the file) and slot (0..9); `None` for a channel's plugin.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub insert: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub slot: Option<u32>,
    /// The slot's mix knob, 0..1 (FL 0..12800), and whether the slot is on.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mix: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub enabled: Option<bool>,
}

const MAGIC: &[u8; 16] = b"WAVE-VST3-STATE1";
const EV_HEADER: u8 = 212;
const EV_INSERT: u8 = 236;
const EV_MIXER: u8 = 225;
const MAX_INTS: usize = 4096;
/// Three bytes long, although ids 128 to 191 otherwise have four (FL Studio 25 and 26 write it near
/// the start of the file). Read as four, everything after it is out of step.
const EV_THREE_BYTES: u8 = 172;
const EV_CHANNEL_TYPE: u8 = 21;
const EV_SAMPLE: u8 = 196;
/// `EV_CHANNEL_TYPE` of an audio clip.
const AUDIO_CLIP: u8 = 4;

fn b64(b: &[u8]) -> String {
    use base64::Engine as _;
    base64::engine::general_purpose::STANDARD.encode(b)
}

/// FL's VST3 state: u32 version, u32, u32 header size, u32, the header, then (u32 id, u64 size,
/// bytes) records: 3 the component's stream, 4 the controller's.
fn vst3_state(st: &[u8]) -> Option<Vec<u8>> {
    if st.len() < 16 || st[0..4] != [1, 0, 0, 0] {
        return None;
    }
    let h = u32::from_le_bytes([st[8], st[9], st[10], st[11]]) as usize;
    let mut i = 16usize.checked_add(h)?;
    let (mut comp, mut ctrl): (Option<&[u8]>, &[u8]) = (None, &[]);
    while i + 12 <= st.len() {
        let id = u32::from_le_bytes([st[i], st[i + 1], st[i + 2], st[i + 3]]);
        let mut sz = [0u8; 8];
        sz.copy_from_slice(&st[i + 4..i + 12]);
        let size = u64::from_le_bytes(sz) as usize;
        i += 12;
        if size > st.len() - i {
            return None;
        }
        match id {
            3 => comp = Some(&st[i..i + size]),
            4 => ctrl = &st[i..i + size],
            _ => {}
        }
        i += size;
    }
    Some(vst3_envelope(comp?, ctrl))
}

/// The two streams as `PluginRef::state` keeps them.
fn vst3_envelope(comp: &[u8], ctrl: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(24 + comp.len() + ctrl.len());
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&(comp.len() as u32).to_le_bytes());
    out.extend_from_slice(&(ctrl.len() as u32).to_le_bytes());
    out.extend_from_slice(comp);
    out.extend_from_slice(ctrl);
    out
}

/// Settings for Infinite Audios' VST2 host (`save_state` in crates/vst2-host): `mode` 0 the plugin's
/// whole chunk, 1 parameter values, 2 the chunk of one program; the program number is left alone.
fn vst2_envelope(mode: u8, count: usize, body: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(14 + body.len());
    out.extend_from_slice(b"MSK2");
    out.extend_from_slice(&[1, mode]);
    out.extend_from_slice(&(-1i32).to_le_bytes());
    out.extend_from_slice(&(count as u32).to_le_bytes());
    out.extend_from_slice(body);
    out
}

/// The most parameters read from a file.
const MAX_PARAMS: usize = 8192;

/// FL's VST2 state: i32 -9, u8, i32 -2, u32 chunk size, u32, u32, then the plugin's chunk; or, for a
/// plugin without chunks (size 0), u32 count and that many f32 parameter values.
fn vst2_state(st: &[u8]) -> Option<Vec<u8>> {
    let u32_at = |i: usize| st.get(i..i + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize);
    if st.get(0..4)? != (-9i32).to_le_bytes() {
        return None;
    }
    let size = u32_at(9)?;
    if size > 0 {
        return Some(vst2_envelope(0, size, st.get(21..21usize.checked_add(size)?)?));
    }
    let n = u32_at(21)?;
    if n == 0 || n > MAX_PARAMS {
        return None;
    }
    Some(vst2_envelope(1, n, st.get(25..25 + n * 4)?))
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02X}")).collect()
}

const EV_INTERNAL: u8 = 201;
/// FL's internal name for every VST.
const WRAPPER: &str = "Fruity Wrapper";
const EV_NAME: u8 = 203;
const EV_DATA: u8 = 213;

/// FL writes text as UTF-16LE since FL 11.5, as 8-bit before.
fn text(b: &[u8]) -> String {
    let utf16 = b.len() >= 2 && b.len().is_multiple_of(2) && b.iter().skip(1).step_by(2).filter(|&&c| c == 0).count() * 2 >= b.len() / 2;
    let s = if utf16 {
        let u: Vec<u16> = b.as_chunks::<2>().0.iter().map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
        String::from_utf16_lossy(&u)
    } else {
        String::from_utf8_lossy(b).into_owned()
    };
    s.trim_matches(char::from(0)).trim().to_string()
}

/// A VST wrapper's data: a u32 kind, then (u32 id, u64 size, bytes) records.
fn vst_info(d: &[u8], p: &mut FlPlugin) {
    if d.len() < 4 {
        return;
    }
    let mut i = 4;
    while i + 12 <= d.len() {
        let id = u32::from_le_bytes([d[i], d[i + 1], d[i + 2], d[i + 3]]);
        let mut sz = [0u8; 8];
        sz.copy_from_slice(&d[i + 4..i + 12]);
        let size = u64::from_le_bytes(sz) as usize;
        i += 12;
        if size > d.len() - i {
            break;
        }
        let v = &d[i..i + size];
        match id {
            54 => p.vst_name = Some(text(v)).filter(|s| !s.is_empty()),
            55 => p.vst_path = Some(text(v)).filter(|s| !s.is_empty()),
            56 => p.vst_vendor = Some(text(v)).filter(|s| !s.is_empty()),
            52 if v.len() == 16 => p.vst_guid = Some(hex(v)),
            51 if v.len() == 4 && v != [0; 4] => p.vst_uid = Some(i32::from_le_bytes([v[0], v[1], v[2], v[3]]).to_string()),
            53 => {
                let (state, format) = match (vst3_state(v), vst2_state(v)) {
                    (Some(b), _) => (Some(b), Some(VstFormat::Vst3)),
                    (None, Some(b)) => (Some(b), Some(VstFormat::Vst2)),
                    (None, None) => (None, None),
                };
                p.vst_state = state.map(|b| b64(&b));
                p.vst_format = format;
            }
            _ => {}
        }
        i += size;
    }
}

/// What an FL preset or project holds, its plugins in the order they appear.
pub fn read(bytes: &[u8]) -> Result<FlPreset, String> {
    read_at(bytes, 0)
}

/// Any preset file dropped on the window: FL's (`.fst`, `.flp`) or one a plugin saved itself
/// (`.vstpreset`, `.fxp`, `.fxb`). Told apart by what is inside, not by the name.
pub fn open(path: &std::path::Path) -> Result<FlPreset, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("could not read {}: {e}", path.display()))?;
    let own = match bytes.get(0..4) {
        Some(b"VST3") => Some(vst3_preset(&bytes)),
        Some(b"CcnK") => Some(vst2_preset(&bytes)),
        _ => None,
    };
    if let Some(p) = own {
        let p = p.ok_or("this preset file is damaged")?;
        return Ok(FlPreset { kind: Kind::Plugin, plugins: vec![p], ..Default::default() });
    }
    let mut p = read(&bytes)?;
    if let Some(s) = &mut p.sample {
        // a preset someone sent often has its sound lying next to it
        let beside = s.path.rsplit(['\\', '/']).next().and_then(|name| Some(path.parent()?.join(name)));
        if std::path::Path::new(&s.path).is_file() {
            s.found = true;
        } else if let Some(b) = beside.filter(|b| b.is_file()) {
            s.path = b.display().to_string();
            s.found = true;
        }
    }
    Ok(p)
}

/// A `.vstpreset` (VST3 SDK): "VST3", i32 version, the class id as 32 hex digits, i64 where the list
/// is; there "List", i32 count and (4-byte id, i64 offset, i64 size) for each part. `Comp` is the
/// component's stream, `Cont` the controller's.
fn vst3_preset(b: &[u8]) -> Option<FlPlugin> {
    let i64_at = |i: usize| -> Option<usize> { usize::try_from(i64::from_le_bytes(b.get(i..i + 8)?.try_into().ok()?)).ok() };
    let cid = std::str::from_utf8(b.get(8..40)?).ok().filter(|s| s.bytes().all(|c| c.is_ascii_hexdigit()))?;
    let list = i64_at(40)?;
    let head = b.get(list..list.checked_add(8)?)?;
    if &head[0..4] != b"List" {
        return None;
    }
    let count = u32::from_le_bytes([head[4], head[5], head[6], head[7]]).min(64) as usize;
    let (mut comp, mut ctrl): (Option<&[u8]>, &[u8]) = (None, &[]);
    for k in 0..count {
        let at = list + 8 + k * 20;
        let (id, off, size) = (b.get(at..at + 4)?, i64_at(at + 4)?, i64_at(at + 12)?);
        let part = b.get(off..off.checked_add(size)?)?;
        match id {
            b"Comp" => comp = Some(part),
            b"Cont" => ctrl = part,
            _ => {}
        }
    }
    Some(FlPlugin {
        internal: WRAPPER.into(),
        vst_guid: Some(cid.to_uppercase()),
        vst_state: Some(b64(&vst3_envelope(comp?, ctrl))),
        vst_format: Some(VstFormat::Vst3),
        ..Default::default()
    })
}

/// A `.fxp` or `.fxb` (VST2 SDK, big-endian): "CcnK", size, what it is, version, the plugin's id,
/// its version, a count; then a 28-byte name (a preset) or 128 spare bytes (a bank) and the settings.
fn vst2_preset(b: &[u8]) -> Option<FlPlugin> {
    let be = |i: usize| b.get(i..i + 4).map(|v| u32::from_be_bytes([v[0], v[1], v[2], v[3]]));
    let chunk = |at: usize, mode: u8| {
        let size = be(at)? as usize;
        Some(vst2_envelope(mode, size, b.get(at + 4..(at + 4).checked_add(size)?)?))
    };
    let params = |at: usize| {
        // `at`: where a preset inside a bank (or the file) starts
        let n = be(at + 24)? as usize;
        let v = b.get(at + 56..(at + 56).checked_add(n.min(MAX_PARAMS) * 4)?)?;
        let le: Vec<u8> = v.as_chunks::<4>().0.iter().flat_map(|c| [c[3], c[2], c[1], c[0]]).collect();
        Some(vst2_envelope(1, le.len() / 4, &le))
    };
    let state = match b.get(8..12)? {
        b"FPCh" => chunk(56, 2)?,
        b"FBCh" => chunk(156, 0)?,
        b"FxCk" => params(0)?,
        b"FxBk" if b.get(156..160)? == b"CcnK" && b.get(164..168)? == b"FxCk" => params(156)?,
        _ => return None,
    };
    Some(FlPlugin {
        internal: WRAPPER.into(),
        // the file holds only the id; the synths people trade these presets for are worth a name
        vst_name: match b.get(16..20)? {
            b"XfsX" => Some("Serum".into()),
            b"syl1" => Some("Sylenth1".into()),
            _ => None,
        },
        vst_uid: Some((be(16)? as i32).to_string()),
        vst_state: Some(b64(&state)),
        vst_format: Some(VstFormat::Vst2),
        ..Default::default()
    })
}

/// Where an FL file starts inside a plugin's data (Patcher keeps its whole patch as one).
fn find_flhd(d: &[u8]) -> Option<usize> {
    d.windows(4).position(|w| w == b"FLhd")
}

/// A VST's name from its file when the wrapper did not store one ("C:\\VST\\Pro-Q 3.dll" → "Pro-Q 3").
fn name_from_path(path: &str) -> Option<String> {
    let file = path.rsplit(['\\', '/']).next()?;
    let stem = file.rsplit_once('.').map_or(file, |(a, _)| a).trim();
    Some(stem.to_string()).filter(|s| !s.is_empty())
}

fn read_at(bytes: &[u8], depth: u32) -> Result<FlPreset, String> {
    if bytes.len() < 22 || &bytes[0..4] != b"FLhd" {
        return Err("this is not an FL Studio preset (.fst) or project (.flp)".into());
    }
    let hlen = u32::from_le_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]) as usize;
    let mut i = 8 + hlen;
    if bytes.len() < i + 8 || &bytes[i..i + 4] != b"FLdt" {
        return Err("the FL file has no data chunk".into());
    }
    i += 8;
    let kind = match u16::from_le_bytes([bytes[8], bytes[9]]) {
        0x20 => Kind::Channel,
        0x30 | 0x31 => Kind::Plugin,
        0x40 | 0x41 => Kind::Mixer,
        _ => Kind::Project,
    };
    let (mut clip, mut sample): (bool, Option<String>) = (false, None);
    let mut out: Vec<FlPlugin> = Vec::new();
    let mut inserts: Option<u32> = None; // count of insert events seen so far
    let mut mixer: Vec<u8> = Vec::new();
    while i < bytes.len() {
        let id = bytes[i];
        i += 1;
        let n = match id {
            0..=63 => 1,
            64..=127 => 2,
            EV_THREE_BYTES => 3,
            128..=191 => 4,
            _ => {
                // variable-length size, 7 bits a byte
                let (mut len, mut shift) = (0usize, 0u32);
                while let Some(&b) = bytes.get(i) {
                    i += 1;
                    len |= ((b & 0x7f) as usize) << shift;
                    if b & 0x80 == 0 || shift > 28 {
                        break;
                    }
                    shift += 7;
                }
                len
            }
        };
        if i + n > bytes.len() {
            break;
        }
        let v = &bytes[i..i + n];
        i += n;
        match id {
            EV_CHANNEL_TYPE => clip = v[0] == AUDIO_CLIP,
            EV_SAMPLE if sample.is_none() => sample = Some(text(v)).filter(|s| !s.is_empty()),
            EV_INSERT => inserts = Some(inserts.map_or(0, |n| n + 1)),
            EV_MIXER => mixer = v.to_vec(),
            EV_INTERNAL => out.push(FlPlugin { internal: text(v), insert: inserts, ..Default::default() }),
            EV_HEADER => {
                // the plugin header after the name: u32 kind, u32 slot (mixer plugins)
                // (a mixer-track preset's plugins have it too, with no insert marker before them)
                if let (Some(p), true) = (out.last_mut(), v.len() >= 8) {
                    if p.insert.is_some() || !p.internal.is_empty() {
                        p.slot = Some(u32::from_le_bytes([v[4], v[5], v[6], v[7]]));
                    }
                }
            }
            EV_NAME => {
                if let Some(p) = out.last_mut() {
                    p.name = Some(text(v)).filter(|s| !s.is_empty());
                }
            }
            EV_DATA => {
                if let Some(p) = out.last_mut() {
                    if p.internal.eq_ignore_ascii_case(WRAPPER) {
                        vst_info(v, p);
                        if p.vst_name.is_none() {
                            p.vst_name = p.vst_path.as_deref().and_then(name_from_path);
                        }
                    } else if let (true, Some(at)) = (depth < 3 && p.ints.is_none(), find_flhd(v)) {
                        // a Patcher (or any plugin holding an FL patch): the plugins inside it, on the
                        // Patcher's own insert and slot, in place of the Patcher
                        let (ins, slot, mix, on) = (p.insert, p.slot, p.mix, p.enabled);
                        if let Ok(FlPreset { plugins: inner, .. }) = read_at(&v[at..], depth + 1) {
                            if !inner.is_empty() {
                                out.pop();
                                out.extend(inner.into_iter().map(|q| FlPlugin {
                                    insert: ins,
                                    slot,
                                    mix: q.mix.or(mix),
                                    enabled: q.enabled.or(on),
                                    ..q
                                }));
                            }
                        }
                    } else if p.ints.is_none() {
                        p.ints = Some(
                            v.as_chunks::<4>().0.iter().take(MAX_INTS).map(|c| i32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect(),
                        );
                    }
                }
            }
            _ => {}
        }
    }
    // empty slots (FL writes an empty internal name for them), and a wrapper that holds no plugin
    out.retain(|p| {
        let wrapper = p.internal.eq_ignore_ascii_case(WRAPPER);
        !p.internal.is_empty() && !(wrapper && p.vst_name.is_none() && p.name.is_none() && p.vst_guid.is_none() && p.vst_uid.is_none())
    });
    let inserts = apply_mixer(&mixer, kind, &mut out);
    // a project's channels have sounds of their own: only a channel preset is about one
    let sample = sample.filter(|_| kind == Kind::Channel).map(|path| FlSample { path, clip, found: false });
    Ok(FlPreset { kind, plugins: out, inserts, sample })
}

/// The mixer parameter records (u32, u8 id, u8, u16 where, i32 value): `where` is a per-file base
/// plus insert × 64 plus slot. 0 slot on, 1 slot mix (12800 = 100%), 192 fader (12800 = 0 dB),
/// 193 pan (±6400), 208..210 and 216..218 the insert EQ's gains and frequencies (PyFLP).
/// Gives the plugins their slots' settings and returns the inserts' own.
fn apply_mixer(m: &[u8], kind: Kind, out: &mut [FlPlugin]) -> Vec<FlInsert> {
    let recs: Vec<(u8, u16, i32)> = m
        .as_chunks::<12>()
        .0
        .iter()
        .map(|r| (r[4], u16::from_le_bytes([r[6], r[7]]), i32::from_le_bytes([r[8], r[9], r[10], r[11]])))
        .collect();
    // the base: the lowest insert's fader; a mixer-track preset without fader records still has
    // its slots' records, whose lowest `where` rounds down to the same base
    let Some(base) =
        recs.iter().filter(|r| r.0 == 192).map(|r| r.1 & !63).min().or_else(|| recs.iter().filter(|r| r.0 <= 1).map(|r| r.1 & !63).min())
    else {
        return vec![];
    };
    let at = |pid: u8, ins: u32, slot: u32| {
        recs.iter()
            .find(|r| r.0 == pid && r.1 >= base && ((r.1 - base) >> 6) as u32 == ins && ((r.1 - base) & 63) as u32 == slot)
            .map(|r| r.2)
    };
    // a mixer-track preset (.fst) can hold its slots without the insert marker (236): they are the
    // one insert in the file
    let lone = out.iter().all(|p| p.insert.is_none()) && out.iter().any(|p| p.slot.is_some());
    for p in out.iter_mut() {
        if lone && p.slot.is_some() {
            p.insert = Some(0);
        }
        let Some(ins) = p.insert else { continue };
        if let Some(slot) = p.slot {
            p.mix = at(1, ins, slot).map(|v| (v as f32 / 12800.0).clamp(0.0, 1.0));
            p.enabled = at(0, ins, slot).map(|v| v != 0);
        }
    }
    // the inserts with plugins, and a mixer-track preset's one insert even without any
    let mut used: Vec<u32> = out.iter().filter_map(|p| p.insert).collect();
    if kind == Kind::Mixer {
        used.push(0);
    }
    used.sort_unstable();
    used.dedup();
    used.into_iter()
        .map(|index| {
            // 208..210 the EQ's gains, 216..218 its frequencies
            let eq: Vec<i32> = [208u8, 209, 210, 216, 217, 218].iter().map(|&id| at(id, index, 0).unwrap_or(0)).collect();
            FlInsert {
                index,
                gain: at(192, index, 0).map(fl_fader_gain),
                pan: at(193, index, 0).map(|v| (v as f32 / 6400.0).clamp(-1.0, 1.0)),
                eq: eq[..3].iter().any(|&g| g != 0).then_some(eq),
            }
        })
        .collect()
}

/// FL's fader: 12800 = 0 dB, 16000 = +5.6 dB, 0 = silence; fitted to FL's readouts
/// (0.8 → 0 dB, 0.598 → -6 dB, 1.0 → +5.6 dB of the 0..16000 range).
pub fn fl_fader_gain(v: i32) -> f32 {
    let p = (v.max(0) as f32) / 12800.0;
    ((2.4 * p).exp() - 1.0) / (2.4f32.exp() - 1.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn utf16(s: &str) -> Vec<u8> {
        let mut v: Vec<u8> = s.encode_utf16().flat_map(|c| c.to_le_bytes()).collect();
        v.extend([0, 0]);
        v
    }
    fn ev(out: &mut Vec<u8>, id: u8, data: &[u8]) {
        out.push(id);
        let mut n = data.len();
        loop {
            let b = (n & 0x7f) as u8;
            n >>= 7;
            if n == 0 {
                out.push(b);
                break;
            }
            out.push(b | 0x80);
        }
        out.extend_from_slice(data);
    }

    /// An FL file of `format` holding `body`'s events.
    fn file(format: u16, body: &[u8]) -> Vec<u8> {
        let mut f = b"FLhd".to_vec();
        f.extend(6u32.to_le_bytes());
        f.extend(format.to_le_bytes());
        f.extend([0u8; 4]);
        f.extend(b"FLdt");
        f.extend((body.len() as u32).to_le_bytes());
        f.extend(body);
        f
    }
    /// A VST wrapper's data with these records.
    fn wrapper(recs: &[(u32, &[u8])]) -> Vec<u8> {
        let mut d = 10u32.to_le_bytes().to_vec();
        for (id, v) in recs {
            d.extend(id.to_le_bytes());
            d.extend((v.len() as u64).to_le_bytes());
            d.extend(*v);
        }
        d
    }
    fn state_of(p: &FlPlugin) -> Vec<u8> {
        use base64::Engine as _;
        base64::engine::general_purpose::STANDARD.decode(p.vst_state.as_ref().unwrap()).unwrap()
    }
    /// The start of FL's VST2 state, for a chunk of `size` bytes.
    fn fl_vst2(size: u32) -> Vec<u8> {
        let mut st = (-9i32).to_le_bytes().to_vec();
        st.push(if size > 0 { 0x0d } else { 0x05 });
        st.extend((-2i32).to_le_bytes());
        st.extend(size.to_le_bytes());
        st.extend([0u8; 8]);
        st
    }
    fn temp(name: &str, bytes: &[u8]) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("wave-flpreset-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let p = d.join(name);
        std::fs::write(&p, bytes).unwrap();
        p
    }

    /// FL 25 and 26 write one event three bytes long. Read as four, the reader slips one byte and
    /// swallows what follows; depending on what that is, the whole plugin was lost.
    #[test]
    fn new_fl_versions_stay_in_step() {
        let mut body = vec![28, 1, EV_THREE_BYTES, 1, 1, 0];
        ev(&mut body, 192, &utf16("FL Studio 25.2.3.5171"));
        body.extend([37, 1, 149, 0xcb, 0xd0, 0xde, 0, 42, 1, 95, 0x7e, 0]);
        ev(&mut body, 204, &utf16("vocal"));
        ev(&mut body, EV_INTERNAL, &utf16("Fruity Wrapper"));
        ev(&mut body, EV_DATA, &wrapper(&[(54, b"Vital"), (51, &[1, 0, 0, 0])]));
        let p = read(&file(0x30, &body)).unwrap();
        assert_eq!((p.kind, p.plugins.len()), (Kind::Plugin, 1));
        assert_eq!((p.plugins[0].vst_name.as_deref(), p.plugins[0].vst_uid.as_deref()), (Some("Vital"), Some("1")));
    }

    #[test]
    fn a_vst2s_settings_come_along() {
        let chunk = b"FFBS settings";
        let mut st = fl_vst2(chunk.len() as u32);
        st.extend(chunk);
        let mut p = FlPlugin::default();
        vst_info(&wrapper(&[(54, b"Pro-Q 4"), (51, &(-7i32).to_le_bytes()), (53, &st)]), &mut p);
        assert_eq!((p.vst_format, p.vst_uid.as_deref()), (Some(VstFormat::Vst2), Some("-7")));
        assert_eq!(state_of(&p), vst2_envelope(0, chunk.len(), chunk));

        // a plugin without a chunk: its parameter values, then its programs' names
        let mut st = fl_vst2(0);
        st.extend(2u32.to_le_bytes());
        st.extend(0.25f32.to_le_bytes());
        st.extend(1.0f32.to_le_bytes());
        st.extend(1u32.to_le_bytes());
        st.extend([0u8; 25]);
        let mut p = FlPlugin::default();
        vst_info(&wrapper(&[(53, &st)]), &mut p);
        assert_eq!(state_of(&p), vst2_envelope(1, 2, &[0.25f32.to_le_bytes(), 1.0f32.to_le_bytes()].concat()));

        // cut short or not a state at all: no settings, no panic
        for bad in [&st[..24], &st[..3], b"\0\0\0\0sub3", &fl_vst2(u32::MAX)[..]] {
            let mut p = FlPlugin::default();
            vst_info(&wrapper(&[(54, b"X"), (53, bad)]), &mut p);
            assert_eq!((p.vst_name.as_deref(), p.vst_state, p.vst_format), (Some("X"), None, None));
        }
    }

    #[test]
    fn a_mixer_track_without_plugins_still_has_its_fader_and_eq() {
        let mut m = Vec::new();
        for (id, value) in [(192u8, 6400i32), (193, -3200), (208, 600), (217, 33000)] {
            m.extend(0u32.to_le_bytes());
            m.extend([id, 0x1f]);
            m.extend((0x4000u16).to_le_bytes());
            m.extend(value.to_le_bytes());
        }
        let mut body = Vec::new();
        ev(&mut body, EV_MIXER, &m);
        let p = read(&file(0x40, &body)).unwrap();
        assert!(p.plugins.is_empty());
        assert_eq!(p.inserts.len(), 1);
        assert_eq!((p.inserts[0].index, p.inserts[0].pan, p.inserts[0].eq.clone()), (0, Some(-0.5), Some(vec![600, 0, 0, 0, 33000, 0])));
        assert!(p.inserts[0].gain.unwrap() < 1.0);
    }

    #[test]
    fn a_channel_preset_names_its_sound_and_finds_it_next_to_the_preset() {
        let mut body = vec![EV_CHANNEL_TYPE, AUDIO_CLIP];
        ev(&mut body, EV_SAMPLE, &utf16("C:\\nobody\\here\\loop.wav"));
        let preset = temp("loop.fst", &file(0x20, &body));
        let p = open(&preset).unwrap();
        assert_eq!(p.sample, Some(FlSample { path: "C:\\nobody\\here\\loop.wav".into(), clip: true, found: false }));
        let beside = temp("loop.wav", b"RIFF");
        assert_eq!(open(&preset).unwrap().sample, Some(FlSample { path: beside.display().to_string(), clip: true, found: true }));
        assert_eq!(read(&file(0, &body)).unwrap().sample, None, "a project's channels are not one preset");
    }

    #[test]
    fn reads_the_presets_plugins_save_themselves() {
        // a .vstpreset: header, the two streams, the list
        let cid = "56545356714D4135564F582041525449";
        let mut f = b"VST3".to_vec();
        f.extend(1i32.to_le_bytes());
        f.extend(cid.as_bytes());
        f.extend(55i64.to_le_bytes());
        f.extend(b"compctl");
        f.extend(b"List");
        f.extend(2i32.to_le_bytes());
        for (id, off, size) in [(b"Comp", 48i64, 4i64), (b"Cont", 52, 3)] {
            f.extend(id);
            f.extend(off.to_le_bytes());
            f.extend(size.to_le_bytes());
        }
        let p = open(&temp("a.vstpreset", &f)).unwrap();
        assert_eq!((p.kind, p.plugins[0].vst_guid.as_deref()), (Kind::Plugin, Some(cid)));
        assert_eq!(state_of(&p.plugins[0]), vst3_envelope(b"comp", b"ctl"));
        assert!(open(&temp("cut.vstpreset", &f[..60])).is_err());

        // a .fxp with a chunk, and one with parameter values
        let head = |magic: &[u8; 4], count: u32| {
            let mut f = b"CcnK\0\0\0\0".to_vec();
            f.extend(magic);
            f.extend(1u32.to_be_bytes());
            f.extend(b"XfsX");
            f.extend(1u32.to_be_bytes());
            f.extend(count.to_be_bytes());
            f.extend([0u8; 28]);
            f
        };
        let mut f = head(b"FPCh", 1);
        f.extend(5u32.to_be_bytes());
        f.extend(b"serum");
        let p = open(&temp("a.fxp", &f)).unwrap();
        assert_eq!(p.plugins[0].vst_uid, Some(i32::from_be_bytes(*b"XfsX").to_string()));
        assert_eq!(p.plugins[0].vst_name.as_deref(), Some("Serum"));
        assert_eq!(state_of(&p.plugins[0]), vst2_envelope(2, 5, b"serum"));
        let mut f = head(b"FxCk", 1);
        f.extend(0.5f32.to_be_bytes());
        assert_eq!(state_of(&open(&temp("b.fxp", &f)).unwrap().plugins[0]), vst2_envelope(1, 1, &0.5f32.to_le_bytes()));
        assert!(open(&temp("cut.fxp", &head(b"FPCh", 1))).is_err());
        assert!(open(&temp("not.fst", b"RIFF....")).is_err());
    }

    #[test]
    fn reads_fruity_and_vst_plugins() {
        let mut body = Vec::new();
        body.extend([65, 1, 0]); // a word event to skip
        ev(&mut body, EV_INTERNAL, &utf16("Fruity Limiter"));
        ev(&mut body, EV_NAME, &utf16("Limiter"));
        ev(&mut body, EV_INTERNAL, &utf16("Fruity Wrapper"));
        ev(&mut body, EV_NAME, &utf16("Tube-Tech CL 1B"));
        let mut d = 10u32.to_le_bytes().to_vec();
        for (id, s) in [(54u32, "Tube-Tech CL 1B"), (56, "Softube"), (55, "C:\\VST3\\Tube-Tech CL 1B.vst3")] {
            d.extend(id.to_le_bytes());
            d.extend((s.len() as u64).to_le_bytes());
            d.extend(s.as_bytes());
        }
        ev(&mut body, EV_DATA, &d);
        ev(&mut body, EV_INTERNAL, &utf16(""));
        let ps = read(&file(0x40, &body)).unwrap().plugins;
        assert_eq!(ps.len(), 2);
        assert_eq!(ps[0].internal, "Fruity Limiter");
        assert_eq!(ps[1].vst_name.as_deref(), Some("Tube-Tech CL 1B"));
        assert_eq!(ps[1].vst_vendor.as_deref(), Some("Softube"));
        assert!(read(b"RIFF....").is_err());
    }
}
