//! FL Studio presets dragged in (`.fst`: a mixer track or channel state, also a whole `.flp`):
//! which plugins they hold, so Infinite Audios can load its own effects for FL's stock ones
//! (Fruity Limiter → Infinite Limiter …) and the real plugin for every VST.
//!
//! FL's files are a stream of events after an `FLhd` header and an `FLdt` chunk (the format the
//! open-source PyFLP project documents): an id byte, then 1, 2 or 4 bytes for ids below 64, 128
//! and 192, or a variable-length size and that many bytes. Only the plugin events are read:
//! 201 the plugin's internal name ("Fruity Limiter", "Fruity Wrapper" for a VST), 203 the name
//! the user gave it, and 213 its data, which for a VST holds sub-events with its name (54),
//! path (55) and vendor (56). Settings inside FL's own plugins are not documented and are not read.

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
}

const EV_INTERNAL: u8 = 201;
const EV_NAME: u8 = 203;
const EV_DATA: u8 = 213;

/// FL writes text as UTF-16LE since FL 11.5, as 8-bit before.
fn text(b: &[u8]) -> String {
    let utf16 = b.len() >= 2 && b.len() % 2 == 0 && b.iter().skip(1).step_by(2).filter(|&&c| c == 0).count() * 2 >= b.len() / 2;
    let s = if utf16 {
        let u: Vec<u16> = b.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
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
            _ => {}
        }
        i += size;
    }
}

/// The plugins in an FL preset or project, in the order they appear.
pub fn read(bytes: &[u8]) -> Result<Vec<FlPlugin>, String> {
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
            EV_INTERNAL => out.push(FlPlugin { internal: text(v), ..Default::default() }),
            EV_NAME => {
                if let Some(p) = out.last_mut() {
                    p.name = Some(text(v)).filter(|s| !s.is_empty());
                }
            }
            EV_DATA => {
                if let Some(p) = out.last_mut() {
                    if p.internal.eq_ignore_ascii_case("fruity wrapper") {
                        vst_info(v, p);
                    }
                }
            }
            _ => {}
        }
    }
    // empty slots (FL writes an empty internal name for them)
    out.retain(|p| !p.internal.is_empty());
    Ok(out)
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
