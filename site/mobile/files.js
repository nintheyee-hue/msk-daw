// Bytes: WAV files, ZIP archives, the picture of a recording and finding clicks in one.

/** 16-bit WAV from Float32 or Int16 channels. */
export function wav(channels, sr) {
  const n = channels[0].length;
  const ch = channels.length;
  const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const tag = (at, s) => { for (let i = 0; i < 4; i++) out.setUint8(at + i, s.charCodeAt(i)); };
  tag(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); tag(8, 'WAVE'); tag(12, 'fmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true); out.setUint32(24, sr, true);
  out.setUint32(28, sr * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true);
  tag(36, 'data'); out.setUint32(40, n * ch * 2, true);
  let at = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++, at += 2) out.setInt16(at, channels[c] instanceof Int16Array ? channels[c][i] : toInt16(channels[c][i]), true);
  return new Uint8Array(out.buffer);
}
const toInt16 = (v) => Math.round(Math.max(-1, Math.min(1, v)) * 32767);
export const int16 = (f) => Int16Array.from(f, toInt16);

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** An uncompressed ZIP of `[{ name, bytes }]`, as a list of pieces for a Blob. */
export function zip(files) {
  const pieces = [];
  const central = [];
  let at = 0;
  const push = (b) => { pieces.push(b); at += b.length; };
  for (const { name, bytes } of files) {
    const path = new TextEncoder().encode(name);
    const crc = crc32(bytes);
    const fields = (v, from) => {
      v.setUint16(from, 20, true); v.setUint16(from + 2, 0x0800, true); v.setUint16(from + 4, 0, true); v.setUint16(from + 6, 0, true); v.setUint16(from + 8, 0x21, true);
      v.setUint32(from + 10, crc, true); v.setUint32(from + 14, bytes.length, true); v.setUint32(from + 18, bytes.length, true); v.setUint16(from + 22, path.length, true);
    };
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); fields(local, 4);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true); entry.setUint16(4, 20, true); fields(entry, 6); entry.setUint32(42, at, true);
    central.push(new Uint8Array(entry.buffer), path);
    push(new Uint8Array(local.buffer)); push(path); push(bytes);
  }
  const start = at;
  central.forEach(push);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, at - start, true); end.setUint32(16, start, true);
  push(new Uint8Array(end.buffer));
  return pieces;
}

/** Peaks (0..1) that draw a recording, ten a second. */
export function shapeOf(pcm, secs) {
  const size = Math.max(1, Math.ceil(pcm.length / Math.max(30, secs * 10)));
  const out = [];
  for (let i = 0; i < pcm.length; i += size) {
    let p = 0;
    for (let k = i; k < Math.min(pcm.length, i + size); k++) p = Math.max(p, Math.abs(pcm[k]));
    out.push(Math.round((pcm instanceof Int16Array ? p / 32768 : Math.min(1, p)) * 100) / 100);
  }
  return out;
}

/**
 * How late the clicks played at `times` (seconds) come back in a recording: the middle one of the
 * delays, or null when they were not clearly heard.
 */
export function findDelay(pcm, sr, times, longest = 0.45) {
  const hop = Math.max(1, Math.round(sr / 2000));
  const level = (at) => { let p = 0; for (let k = at; k < Math.min(pcm.length, at + hop); k++) p = Math.max(p, Math.abs(pcm[k])); return p; };
  const quiet = [];
  for (let i = 0; i < Math.min(pcm.length, Math.floor(times[0] * sr)); i += hop) quiet.push(level(i));
  quiet.sort((a, b) => a - b);
  const noise = quiet[Math.floor(quiet.length * 0.9)] ?? 0;
  const found = [];
  for (const t of times) {
    const from = Math.floor(t * sr);
    const levels = [];
    for (let i = from; i < from + longest * sr && i < pcm.length; i += hop) levels.push(level(i));
    const peak = Math.max(0, ...levels);
    if (peak < Math.max(noise * 4, 0.004)) continue;
    found.push((levels.findIndex((v) => v >= peak * 0.4) * hop) / sr);
  }
  if (found.length < Math.ceil(times.length * 0.6)) return null;
  found.sort((a, b) => a - b);
  const mid = found[Math.floor(found.length / 2)];
  const agree = found.filter((d) => Math.abs(d - mid) < 0.012).length;
  return agree >= Math.ceil(times.length * 0.6) ? mid : null;
}
