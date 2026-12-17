//! "Extract stems" (FL Studio's *Extract stems from sample*): an audio clip split into drums,
//! bass, other and vocals by HTDemucs (`crates/stems`), each stem a new track right below the
//! clip, the clip muted, one undo step. The same function answers the app's dialog (with
//! progress and cancel), the session socket and `synkopa --project FILE stems`.
//!
//! The separation runs off the engine lock: the region is copied out first
//! ([`wave_engine::Engine::stem_region`]), the stems stream to WAV files in the project's media
//! folder as the separator finishes them, and only then are they placed
//! ([`wave_engine::Engine::place_stems`]), which checks that the clip is still there.

use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use wave_engine::errors::ERR_NO_STEM_MODEL;
use wave_engine::sources::Audio;
use wave_engine::{Engine, PlacedStems, StemFile};

use crate::actions::{arg, need_u64, Host, R};
use crate::models;

/// Seconds of the source either side of the clip's region the separator also hears, so the
/// first and last notes are separated with what leads into them (not cut from silence).
pub const CONTEXT_S: f64 = 3.0;

/// The stems, in the model's order: id, the name new tracks get, their colour.
pub const STEMS: [(&str, &str, &str); 4] =
    [("drums", "Drums", "#e8a33d"), ("bass", "Bass", "#8f6ee8"), ("other", "Other", "#47b8a8"), ("vocals", "Vocals", "#e05a8a")];

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StemModelStatus {
    pub id: &'static str,
    pub name: &'static str,
    pub bytes: u64,
    pub installed: bool,
    pub license_note: &'static str,
    pub license_url: &'static str,
    pub path: String,
    pub stems: Vec<&'static str>,
}

pub fn status() -> StemModelStatus {
    let path = wave_stems::model_path();
    StemModelStatus {
        id: wave_stems::MODEL_ID,
        name: wave_stems::MODEL_NAME,
        bytes: wave_stems::MODEL_BYTES,
        installed: path.is_file(),
        license_note: wave_stems::LICENSE_NOTE,
        license_url: wave_stems::LICENSE_URL,
        path: path.display().to_string(),
        stems: STEMS.iter().map(|s| s.0).collect(),
    }
}

pub fn download() -> models::Download {
    models::Download {
        url: wave_stems::MODEL_URL,
        sha256: wave_stems::MODEL_SHA256,
        bytes: wave_stems::MODEL_BYTES,
        dst: wave_stems::model_path(),
    }
}

pub fn control(app: &dyn Host, cmd: &str, a: &Value, _if_revision: Option<u64>) -> Option<R<Value>> {
    Some(match cmd {
        "stems_model" => Ok(json!(status())),
        // the download (~90 MB) is checked inside `fetch`; session requests run on their own thread
        "stems_model_install" => models::fetch(&download(), None, |_, _| {}).map(|_| json!(status())),
        "extract_stems" => (|| {
            let clip = need_u64(a, "clipId")?;
            let which = stems_arg(a)?;
            let e = app.engine();
            match extract(e, clip, &which, &AtomicBool::new(false), &|_, _| {})? {
                Some(p) => Ok(placed_json(&p, e.revision())),
                None => Ok(json!({ "cancelled": true })),
            }
        })(),
        "stems_cloud_status" => Ok(json!(cloud_status())),
        "extract_stems_cloud" => (|| {
            let clip = need_u64(a, "clipId")?;
            let which = stems_arg(a)?;
            let token = arg(a, "token").and_then(Value::as_str).unwrap_or("");
            let e = app.engine();
            match extract_cloud(e, clip, &which, token, &AtomicBool::new(false), &|_, _| {})? {
                Some(p) => Ok(placed_json(&p, e.revision())),
                None => Ok(json!({ "cancelled": true })),
            }
        })(),
        _ => return None,
    })
}

/// `stems`: the ids to extract (default: all four), in any order.
pub fn stems_arg(a: &Value) -> R<Vec<String>> {
    match arg(a, "stems") {
        None | Some(Value::Null) => Ok(STEMS.iter().map(|s| s.0.to_string()).collect()),
        Some(Value::Array(v)) => {
            v.iter().map(|x| x.as_str().map(str::to_owned).ok_or("`stems`: a list of stem names".to_string())).collect()
        }
        Some(Value::String(s)) => Ok(s.split(',').map(|x| x.trim().to_lowercase()).filter(|x| !x.is_empty()).collect()),
        Some(_) => Err("`stems`: a list of stem names (drums, bass, other, vocals)".into()),
    }
}

pub fn placed_json(p: &PlacedStems, revision: u64) -> Value {
    json!({ "sourceIds": p.source_ids, "clipIds": p.clip_ids, "track": p.track, "mutedClip": p.muted_clip, "revision": revision })
}

/// One extraction at a time: a second would double the memory (each holds the model, ~2.5 GB
/// while running) and halve the speed of both.
static RUNNING: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Separates clip `clip_id` into the stems `which` and places them (see the module docs).
/// `progress(stage, frac)` reports `"prepare"`, `"load"` (the model), `"separate"` (0..1) and
/// `"place"`. `Ok(None)` when `cancel` was raised: nothing is left behind.
pub fn extract(
    engine: &Engine,
    clip_id: u64,
    which: &[String],
    cancel: &AtomicBool,
    progress: &dyn Fn(&'static str, f64),
) -> R<Option<PlacedStems>> {
    let picked: Vec<usize> = (0..STEMS.len()).filter(|&i| which.iter().any(|w| w.eq_ignore_ascii_case(STEMS[i].0))).collect();
    if let Some(bad) = which.iter().find(|w| !STEMS.iter().any(|s| s.0.eq_ignore_ascii_case(w))) {
        return Err(format!("no stem called `{bad}` (drums, bass, other, vocals)"));
    }
    if picked.is_empty() {
        return Err("pick at least one stem".into());
    }
    let model = wave_stems::model_path();
    if !model.is_file() {
        return Err(format!(
            "{ERR_NO_STEM_MODEL} the stem separation model is not installed ({} MB download; `synkopa stems --install` or the Extract stems dialog)",
            (wave_stems::MODEL_BYTES as f64 / 1e6).round()
        ));
    }
    let Ok(_one) = RUNNING.try_lock() else {
        return Err("stems are already being extracted from another clip; wait for it or cancel it".into());
    };
    progress("prepare", 0.0);
    let region = engine.stem_region(clip_id, CONTEXT_S).map_err(|e| e.to_string())?;
    let (mut l, mut r): (Vec<f32>, Vec<f32>) = region.data.as_chunks::<2>().0.iter().map(|f| (f[0], f[1])).unzip();
    if region.sr != wave_stems::SR {
        // HTDemucs runs at 44.1 kHz; the stems stay there (any rate plays, and resampling them
        // back would only cost time and a second filter)
        let (from, to) = (f64::from(region.sr), f64::from(wave_stems::SR));
        (l, r) = std::thread::scope(|s| {
            let a = s.spawn(|| wave_stems::resample(&l, from, to));
            let b = wave_stems::resample(&r, from, to);
            (a.join().unwrap_or_default(), b)
        });
    }
    if cancel.load(Ordering::Relaxed) {
        return Ok(None);
    }
    progress("load", 0.0);
    let sep = wave_stems::Separator::load(&model, wave_stems::default_threads())?;
    let idx: Vec<usize> = picked
        .iter()
        .map(|&i| sep.sources().iter().position(|s| s == STEMS[i].0).ok_or(format!("the installed model has no `{}` stem", STEMS[i].0)))
        .collect::<R<_>>()?;
    std::fs::create_dir_all(&region.dir).map_err(|e| format!("{}: {e}", region.dir.display()))?;
    let paths: Vec<PathBuf> =
        picked.iter().map(|&i| fresh_path(&region.dir, &format!("{} - {}", sanitize(&region.name), STEMS[i].1))).collect();
    let cleanup = |paths: &[PathBuf]| {
        for p in paths {
            let _ = std::fs::remove_file(p);
        }
    };
    let spec = hound::WavSpec { channels: 2, sample_rate: wave_stems::SR, bits_per_sample: 32, sample_format: hound::SampleFormat::Float };
    let mut writers = Vec::with_capacity(paths.len());
    for p in &paths {
        match hound::WavWriter::create(p, spec) {
            Ok(w) => writers.push(w),
            Err(e) => {
                drop(writers);
                cleanup(&paths);
                return Err(format!("{}: {e}", p.display()));
            }
        }
    }
    let res = sep.separate(
        &l,
        &r,
        |f| {
            progress("separate", f64::from(f));
            !cancel.load(Ordering::Relaxed)
        },
        |stems| {
            for (w, &i) in writers.iter_mut().zip(&idx) {
                for v in &stems[i] {
                    w.write_sample(*v).map_err(|e| e.to_string())?;
                }
            }
            Ok(())
        },
    );
    // the model's memory goes before the stems are decoded
    drop(sep);
    drop((l, r));
    let finished: Result<(), String> = writers.into_iter().try_for_each(|w| w.finalize().map_err(|e| e.to_string()));
    match res {
        Err(wave_stems::Error::Cancelled) => {
            cleanup(&paths);
            return Ok(None);
        }
        Err(e) => {
            cleanup(&paths);
            return Err(e.to_string());
        }
        Ok(()) => {}
    }
    if let Err(e) = finished {
        cleanup(&paths);
        return Err(format!("writing the stems: {e}"));
    }
    if cancel.load(Ordering::Relaxed) {
        cleanup(&paths);
        return Ok(None);
    }
    progress("place", 1.0);
    let mut files = Vec::with_capacity(paths.len());
    for (p, &i) in paths.iter().zip(&picked) {
        match Audio::load(p) {
            Ok(audio) => files.push(StemFile { label: STEMS[i].1.into(), color: STEMS[i].2.into(), path: p.clone(), audio }),
            Err(e) => {
                cleanup(&paths);
                return Err(format!("{}: {e}", p.display()));
            }
        }
    }
    match engine.place_stems(&region, files) {
        Ok(p) => Ok(Some(p)),
        Err(e) => {
            cleanup(&paths);
            Err(e.to_string())
        }
    }
}

/// Like the engine's media names: letters, digits, spaces, `-` and `_`.
fn sanitize(s: &str) -> String {
    // short enough that the folder, the stem name and a counter stay far below Windows' MAX_PATH
    s.chars().take(80).map(|ch| if ch.is_alphanumeric() || ch == ' ' || ch == '-' || ch == '_' { ch } else { '_' }).collect()
}

/// `dir/stem.wav`, or `dir/stem (2).wav` … when taken (never overwrite media another project uses).
fn fresh_path(dir: &Path, stem: &str) -> PathBuf {
    let mut p = dir.join(format!("{stem}.wav"));
    let mut k = 2;
    while p.exists() {
        p = dir.join(format!("{stem} ({k}).wav"));
        k += 1;
    }
    p
}

// --- Cloud separation ----------------------------------------------------------------------------
//
// The same journey as `extract`, but the separation runs on our server instead of on the user's
// machine, so the model's weights never ship (a from-source build has no endpoint and falls back to
// local). The clip's region is cut exactly as for local ([`Engine::stem_region`]) and the stems are
// placed exactly as for local ([`Engine::place_stems`]); only the middle — "run HTDemucs here" —
// becomes "upload the audio, let the server run it, download the stems".
//
// Protocol (what the deployed server must speak):
//   POST {SYNKOPA_STEMS_CLOUD_URL}?stems=drums,bass,…&sr={rate}
//     Authorization: Bearer {account access token}   (the server verifies the licence before any work)
//     Content-Type: audio/wav                         (16-bit PCM, stereo, the region)
//   200 -> { "stems": [ { "id": "drums", "url": "https://…/drums.wav" }, … ] }   (a URL per stem)
//   4xx/5xx -> { "error": "…" }                       (shown to the user)
// The endpoint is baked in at build time so an open-source build simply has no cloud (no dead toggle).

/// The stem-separation server for this build, or `None` (then cloud separation is not offered and
/// only local runs). Set `SYNKOPA_STEMS_CLOUD_URL` at build time to point the official build at it.
pub fn cloud_url() -> Option<&'static str> {
    match option_env!("SYNKOPA_STEMS_CLOUD_URL") {
        Some(u) if !u.is_empty() => Some(u),
        _ => None,
    }
}

/// Whether the dialog may offer cloud separation (the server endpoint is set in this build). The
/// account's entitlement is enforced by the server, not here.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudStatus {
    pub available: bool,
    pub reason: Option<String>,
}

pub fn cloud_status() -> CloudStatus {
    match cloud_url() {
        Some(_) => CloudStatus { available: true, reason: None },
        None => CloudStatus { available: false, reason: Some("Cloud separation is not set up in this build.".into()) },
    }
}

#[derive(Deserialize)]
struct CloudStem {
    id: String,
    url: String,
}

#[derive(Deserialize)]
struct CloudReply {
    stems: Vec<CloudStem>,
}

/// Interleaved stereo `f32` [-1, 1] to a 16-bit PCM WAV in memory (half the bytes of float, ample
/// for a separator's input, and what torchaudio/ffmpeg read without fuss).
fn wav_i16(data: &[f32], sr: u32) -> R<Vec<u8>> {
    let mut cur = Cursor::new(Vec::<u8>::new());
    {
        let spec = hound::WavSpec { channels: 2, sample_rate: sr, bits_per_sample: 16, sample_format: hound::SampleFormat::Int };
        let mut w = hound::WavWriter::new(&mut cur, spec).map_err(|e| e.to_string())?;
        for &x in data {
            w.write_sample((x.clamp(-1.0, 1.0) * 32767.0).round() as i16).map_err(|e| e.to_string())?;
        }
        w.finalize().map_err(|e| e.to_string())?;
    }
    Ok(cur.into_inner())
}

fn parse_reply(body: &str) -> R<Vec<CloudStem>> {
    let reply: CloudReply = serde_json::from_str(body).map_err(|e| format!("cloud stem separation: the reply could not be read ({e})"))?;
    if reply.stems.is_empty() {
        return Err("cloud stem separation returned no stems".into());
    }
    Ok(reply.stems)
}

/// A non-2xx reply turned into a message the user can act on (the server's `error` text when it
/// sends one).
fn cloud_error(status: u16, body: &str) -> String {
    let server = serde_json::from_str::<Value>(body).ok().and_then(|v| v.get("error").and_then(Value::as_str).map(str::to_owned));
    match (status, server) {
        (401 | 403, m) => format!(
            "cloud stem separation was refused{} — sign in again, or your plan may not include it",
            m.map(|m| format!(" ({m})")).unwrap_or_default()
        ),
        (413, _) => "the clip is too long to separate in the cloud; split it first".into(),
        (_, Some(m)) => format!("cloud stem separation failed: {m}"),
        (_, None) => format!("cloud stem separation failed (HTTP {status})"),
    }
}

/// Uploads the region and returns the server's per-stem URLs. Blocks until the server replies (the
/// separation happens inside this call); there is no progress from the server yet, so the caller
/// reports an indeterminate "separate" stage around it.
fn cloud_separate(endpoint: &str, token: &str, wav: &[u8]) -> R<Vec<CloudStem>> {
    let mut resp = crate::net::agent()
        .post(endpoint)
        .config()
        .http_status_as_error(false)
        .build()
        .header("Authorization", &format!("Bearer {token}"))
        .header("Content-Type", "audio/wav")
        .send(wav)
        .map_err(|e| format!("cloud stem separation failed: {}", crate::net::explain(&e)))?;
    let status = resp.status().as_u16();
    let body = resp.body_mut().read_to_string().map_err(|e| format!("cloud stem separation: reading the reply failed ({e})"))?;
    if !(200..300).contains(&status) {
        return Err(cloud_error(status, &body));
    }
    parse_reply(&body)
}

/// Streams a stem the server returned to `dst` (no checksum: the file is our own server's over
/// HTTPS, and it is decoded right after). `Ok(false)` when `cancel` was raised; nothing is left.
fn fetch_stem(url: &str, dst: &Path, cancel: &AtomicBool, limit: u64) -> R<bool> {
    let scrub = |file: std::fs::File, dst: &Path| {
        drop(file);
        let _ = std::fs::remove_file(dst);
    };
    let mut resp = crate::net::agent().get(url).call().map_err(|e| format!("downloading a stem failed: {}", crate::net::explain(&e)))?;
    let mut body = resp.body_mut().with_config().limit(limit).reader();
    let mut file = std::fs::File::create(dst).map_err(|e| format!("{}: {e}", dst.display()))?;
    let mut buf = vec![0u8; 1 << 20];
    loop {
        if cancel.load(Ordering::Relaxed) {
            scrub(file, dst);
            return Ok(false);
        }
        let n = match body.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) => {
                scrub(file, dst);
                return Err(format!("downloading a stem failed: {e}"));
            }
        };
        if let Err(e) = file.write_all(&buf[..n]) {
            scrub(file, dst);
            return Err(format!("{}: {e}", dst.display()));
        }
    }
    Ok(true)
}

/// Separates clip `clip_id` into `which` on the server and places the stems (see the module docs
/// and [`extract`]). `token` is the account's access token the server checks. `progress` reports
/// `"upload"` (0..1), `"separate"` (0, indeterminate — the server streams none yet) and `"place"`.
/// `Ok(None)` when `cancel` was raised: nothing is left behind.
pub fn extract_cloud(
    engine: &Engine,
    clip_id: u64,
    which: &[String],
    token: &str,
    cancel: &AtomicBool,
    progress: &dyn Fn(&'static str, f64),
) -> R<Option<PlacedStems>> {
    let picked: Vec<usize> = (0..STEMS.len()).filter(|&i| which.iter().any(|w| w.eq_ignore_ascii_case(STEMS[i].0))).collect();
    if let Some(bad) = which.iter().find(|w| !STEMS.iter().any(|s| s.0.eq_ignore_ascii_case(w))) {
        return Err(format!("no stem called `{bad}` (drums, bass, other, vocals)"));
    }
    if picked.is_empty() {
        return Err("pick at least one stem".into());
    }
    let Some(url) = cloud_url() else {
        return Err("cloud stem separation is not available in this build".into());
    };
    let Ok(_one) = RUNNING.try_lock() else {
        return Err("stems are already being extracted from another clip; wait for it or cancel it".into());
    };
    progress("upload", 0.0);
    let region = engine.stem_region(clip_id, CONTEXT_S).map_err(|e| e.to_string())?;
    let wav = wav_i16(&region.data, region.sr)?;
    if cancel.load(Ordering::Relaxed) {
        return Ok(None);
    }
    let ids: Vec<&str> = picked.iter().map(|&i| STEMS[i].0).collect();
    let endpoint = format!("{url}{}stems={}&sr={}", if url.contains('?') { "&" } else { "?" }, ids.join(","), region.sr);
    progress("upload", 1.0);
    progress("separate", 0.0);
    let reply = cloud_separate(&endpoint, token, &wav)?;
    // the uploaded audio is no longer needed; the stems are usually about this size
    drop(wav);
    if cancel.load(Ordering::Relaxed) {
        return Ok(None);
    }
    progress("place", 1.0);
    std::fs::create_dir_all(&region.dir).map_err(|e| format!("{}: {e}", region.dir.display()))?;
    // a generous ceiling per stem so a wrong URL can't fill the disk: float stereo at the region's
    // rate, doubled for safety, plus a header
    let frames = (region.data.len() / 2) as u64;
    let limit = frames.saturating_mul(8 * 2).saturating_add(1 << 20);
    let mut paths: Vec<PathBuf> = Vec::with_capacity(picked.len());
    let mut files = Vec::with_capacity(picked.len());
    let cleanup = |paths: &[PathBuf]| {
        for p in paths {
            let _ = std::fs::remove_file(p);
        }
    };
    for &i in &picked {
        let Some(stem) = reply.iter().find(|s| s.id.eq_ignore_ascii_case(STEMS[i].0)) else {
            cleanup(&paths);
            return Err(format!("the server did not return the `{}` stem", STEMS[i].0));
        };
        let p = fresh_path(&region.dir, &format!("{} - {}", sanitize(&region.name), STEMS[i].1));
        match fetch_stem(&stem.url, &p, cancel, limit) {
            Ok(true) => {}
            Ok(false) => {
                cleanup(&paths);
                return Ok(None);
            }
            Err(e) => {
                cleanup(&paths);
                return Err(e);
            }
        }
        match Audio::load(&p) {
            Ok(audio) => {
                files.push(StemFile { label: STEMS[i].1.into(), color: STEMS[i].2.into(), path: p.clone(), audio });
                paths.push(p);
            }
            Err(e) => {
                let _ = std::fs::remove_file(&p);
                cleanup(&paths);
                return Err(format!("{}: {e}", p.display()));
            }
        }
    }
    match engine.place_stems(&region, files) {
        Ok(p) => Ok(Some(p)),
        Err(e) => {
            cleanup(&paths);
            Err(e.to_string())
        }
    }
}

#[cfg(test)]
mod cloud_tests {
    use super::*;

    #[test]
    fn a_from_source_build_has_no_cloud() {
        // this test build sets no SYNKOPA_STEMS_CLOUD_URL, so cloud is off and the toggle is hidden
        assert!(cloud_url().is_none());
        let s = cloud_status();
        assert!(!s.available);
        assert!(s.reason.is_some());
    }

    #[test]
    fn the_wav_is_a_valid_16_bit_stereo_file_at_the_region_rate() {
        // interleaved L,R; clamps out-of-range; decodes back to the same frames
        let data = [0.0f32, 1.0, -1.0, 0.5, 2.0, -2.0];
        let bytes = wav_i16(&data, 48_000).unwrap();
        let mut r = hound::WavReader::new(Cursor::new(bytes)).unwrap();
        assert_eq!(r.spec().channels, 2);
        assert_eq!(r.spec().sample_rate, 48_000);
        assert_eq!(r.spec().bits_per_sample, 16);
        let got: Vec<i16> = r.samples::<i16>().map(Result::unwrap).collect();
        assert_eq!(got, vec![0, 32767, -32767, 16384, 32767, -32767]);
    }

    #[test]
    fn the_reply_is_the_stem_urls_or_a_clear_error() {
        let ok = parse_reply(r#"{"stems":[{"id":"drums","url":"https://x/d.wav"},{"id":"vocals","url":"https://x/v.wav"}]}"#).unwrap();
        assert_eq!(ok.len(), 2);
        assert_eq!(ok[0].id, "drums");
        assert_eq!(ok[1].url, "https://x/v.wav");
        assert!(parse_reply(r#"{"stems":[]}"#).is_err());
        assert!(parse_reply("not json").is_err());
    }

    #[test]
    fn server_errors_become_messages_the_user_can_act_on() {
        assert!(cloud_error(403, r#"{"error":"device limit reached"}"#).contains("device limit reached"));
        assert!(cloud_error(401, "").contains("sign in"));
        assert!(cloud_error(413, "").contains("too long"));
        assert!(cloud_error(500, r#"{"error":"boom"}"#).contains("boom"));
        assert!(cloud_error(502, "<html>").contains("502"));
    }
}
