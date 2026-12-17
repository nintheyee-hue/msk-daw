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
//! slot (the plugin header 212) they sit in.

use serde::Serialize;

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
    /// A VST3's settings in Infinite Audios' state envelope, base64 (`PluginRef::state`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vst_state: Option<String>,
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
    /// The insert's fader as a linear gain (1 = 0 dB) and pan -1..1.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ins_gain: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ins_pan: Option<f32>,
    /// The insert's own 3-band EQ (the one at the bottom of FL's mixer) in FL's units:
    /// [low, mid, high gain (±1800 = ±18 dB), low, mid, high frequency (0..65536, 10 Hz..16 kHz)].
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ins_eq: Option<Vec<i32>>,
}

const MAGIC: &[u8; 16] = b"WAVE-VST3-STATE1";
const EV_HEADER: u8 = 212;
const EV_INSERT: u8 = 236;
const EV_MIXER: u8 = 225;
const MAX_INTS: usize = 4096;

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
    let comp = comp?;
    let mut out = Vec::with_capacity(24 + comp.len() + ctrl.len());
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&(comp.len() as u32).to_le_bytes());
    out.extend_from_slice(&(ctrl.len() as u32).to_le_bytes());
    out.extend_from_slice(comp);
    out.extend_from_slice(ctrl);
    Some(out)
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02X}")).collect()
}

const EV_INTERNAL: u8 = 201;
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
            53 => p.vst_state = vst3_state(v).map(|b| b64(&b)),
            _ => {}
        }
        i += size;
    }
}

/// The plugins in an FL preset or project, in the order they appear.
pub fn read(bytes: &[u8]) -> Result<Vec<FlPlugin>, String> {
    read_at(bytes, 0)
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

fn read_at(bytes: &[u8], depth: u32) -> Result<Vec<FlPlugin>, String> {
    if bytes.len() < 22 || &bytes[0..4] != b"FLhd" {
        return Err("this is not an FL Studio preset (.fst) or project (.flp)".into());
    }
    let hlen = u32::from_le_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]) as usize;
    let mut i = 8 + hlen;
    if bytes.len() < i + 8 || &bytes[i..i + 4] != b"FLdt" {
        return Err("the FL file has no data chunk".into());
    }
    i += 8;
    let mut out: Vec<FlPlugin> = Vec::new();
    let mut inserts: Option<u32> = None; // count of insert events seen so far
    let mut mixer: Vec<u8> = Vec::new();
    while i < bytes.len() {
        let id = bytes[i];
        i += 1;
        let n = match id {
            0..=63 => 1,
            64..=127 => 2,
            128..=191 => 4,
            _ => {
                // variable-length size, 7 bits a byte
                let (mut len, mut shift) = (0usize, 0u32);
                loop {
                    let Some(&b) = bytes.get(i) else { return Ok(out) };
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
                    if p.internal.eq_ignore_ascii_case("fruity wrapper") {
                        vst_info(v, p);
                        if p.vst_name.is_none() {
                            p.vst_name = p.vst_path.as_deref().and_then(name_from_path);
                        }
                    } else if let (true, Some(at)) = (depth < 3 && p.ints.is_none(), find_flhd(v)) {
                        // a Patcher (or any plugin holding an FL patch): the plugins inside it, on the
                        // Patcher's own insert and slot, in place of the Patcher
                        let (ins, slot, mix, on) = (p.insert, p.slot, p.mix, p.enabled);
                        if let Ok(inner) = read_at(&v[at..], depth + 1) {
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
    // empty slots (FL writes an empty internal name for them)
    out.retain(|p| !p.internal.is_empty());
    apply_mixer(&mixer, &mut out);
    Ok(out)
}

/// The mixer parameter records (u32, u8 id, u8, u16 where, i32 value): `where` is a per-file base
/// plus insert × 64 plus slot. 0 slot on, 1 slot mix (12800 = 100%), 192 fader (12800 = 0 dB),
/// 193 pan (±6400), 208..210 and 216..218 the insert EQ's gains and frequencies (PyFLP).
fn apply_mixer(m: &[u8], out: &mut [FlPlugin]) {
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
        return;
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
        p.ins_gain = at(192, ins, 0).map(fl_fader_gain);
        p.ins_pan = at(193, ins, 0).map(|v| (v as f32 / 6400.0).clamp(-1.0, 1.0));
        // 208..210 the EQ's gains, 216..218 its frequencies; only an EQ that was turned is handed over
        let eq: Vec<i32> = [208u8, 209, 210, 216, 217, 218].iter().map(|&id| at(id, ins, 0).unwrap_or(0)).collect();
        if eq[..3].iter().any(|&g| g != 0) {
            p.ins_eq = Some(eq);
        }
    }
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
        let mut f = b"FLhd".to_vec();
        f.extend(6u32.to_le_bytes());
        f.extend([0u8; 6]);
        f.extend(b"FLdt");
        f.extend((body.len() as u32).to_le_bytes());
        f.extend(body);
        let ps = read(&f).unwrap();
        assert_eq!(ps.len(), 2);
        assert_eq!(ps[0].internal, "Fruity Limiter");
        assert_eq!(ps[1].vst_name.as_deref(), Some("Tube-Tech CL 1B"));
        assert_eq!(ps[1].vst_vendor.as_deref(), Some("Softube"));
        assert!(read(b"RIFF....").is_err());
    }
}
