// Drum kits and single sounds from the musician's own files: what is in a ZIP, and which pad each
// sound belongs on.
import { pitches } from './tune.js';

const AUDIO = /\.(wav|mp3|flac|m4a|aac|ogg|aif|aiff)$/i;
const PRESET = /\.fst$/i;
export const isAudio = (name) => AUDIO.test(name);
export const isPreset = (name) => PRESET.test(name);

/** The files in a ZIP, read from its list at the end: `[{ name, size, open() }]`. Nothing is unpacked before `open`. */
export async function unzip(file) {
  const at = async (from, n) => new DataView(await file.slice(from, from + n).arrayBuffer());
  const tail = Math.min(file.size, 66000);
  const end = await at(file.size - tail, tail);
  let e = tail - 22;
  while (e >= 0 && end.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('That ZIP could not be read. It may not have finished downloading.');
  let size = end.getUint32(e + 12, true), from = end.getUint32(e + 16, true);
  if (from === 0xffffffff || size === 0xffffffff) { // bigger than 4 GB: the numbers are in a second list
    const where = Number(end.getBigUint64(e - 20 + 8, true));
    const big = await at(where, 56);
    size = Number(big.getBigUint64(40, true)); from = Number(big.getBigUint64(48, true));
  }
  const list = await at(from, size);
  const out = [];
  for (let i = 0; i + 46 <= list.byteLength && list.getUint32(i, true) === 0x02014b50;) {
    const [n, extra, note] = [28, 30, 32].map((k) => list.getUint16(i + k, true));
    const name = new TextDecoder().decode(new Uint8Array(list.buffer, i + 46, n));
    const how = list.getUint16(i + 10, true), locked = list.getUint16(i + 8, true) & 1;
    const packed = list.getUint32(i + 20, true), full = list.getUint32(i + 24, true);
    let start = list.getUint32(i + 42, true);
    if (start === 0xffffffff) {
      for (let k = i + 46 + n; k < i + 46 + n + extra;) {
        const id = list.getUint16(k, true), len = list.getUint16(k + 2, true);
        if (id === 1) start = Number(list.getBigUint64(k + 4 + (full === 0xffffffff ? 8 : 0) + (packed === 0xffffffff ? 8 : 0), true));
        k += 4 + len;
      }
    }
    i += 46 + n + extra + note;
    if (name.endsWith('/') || /(^|\/)(__MACOSX|\._)/.test(name)) continue;
    out.push({
      name, size: full,
      async open() {
        if (locked) throw new Error('That ZIP has a password. Unpack it first.');
        const head = await at(start, 30);
        const from = start + 30 + head.getUint16(26, true) + head.getUint16(28, true);
        const raw = file.slice(from, from + packed);
        if (how === 0) return raw;
        if (how !== 8 || typeof DecompressionStream === 'undefined') throw new Error('This phone cannot unpack that ZIP. Unpack it in Files, then pick the sounds.');
        return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
      },
    });
  }
  return out;
}

const WORDS = [
  [5, /\b(808s?|sub|bass(es)?)\b/], [4, /\b(open ?hats?|open ?hh?|ohs?|ophats?|opens?)\b/], [0, /\b(kicks?|bd|kik)\b/], [2, /\b(claps?|snaps?)\b/], [1, /\b(snares?|sd|snr|rims?|rimshots?)\b/],
  [3, /\b(hats?|hi ?hats?|hhs?|ch|shakers?|closed)\b/], [6, /\b(pianos?|keys?|chords?|pads?|strings?|rhodes)\b/], [7, /\b(leads?|bells?|plucks?|synths?|flutes?|guitars?)\b/],
];
const clean = (s) => s.replace(/\.[^.]*$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[^A-Za-z0-9#]+/g, ' ').toLowerCase().trim();
/** The pad a file belongs on, from its name, then from the folder it is in. -1: cannot tell, or a loop. */
export function laneOf(path) {
  if (/\bloops?\b|\b\d{2,3} ?bpm\b|\bmidi\b/.test(clean(path.replaceAll('/', ' ') + '.x'))) return -1;
  for (const bit of path.split('/').reverse()) { const words = clean(bit.includes('.') ? bit : `${bit}.x`); for (const [lane, re] of WORDS) if (re.test(words)) return lane; }
  return -1;
}
/** What to call it: the file's name without the kit's tags around it. */
export const nameOf = (path) => {
  const plain = path.split('/').at(-1).replace(/\.[^.]*$/, '').replace(/[[(][^\])]*[\])]/g, ' ').replace(/@\S+/g, ' ').replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9#+)!?]+$/g, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return (plain || path.split('/').at(-1).replace(/\.[^.]*$/, '')).slice(0, 40);
};
/** The note a sound plays as it is: named in the file, else heard in it, else C. */
export function rootOf(path, pcm, sr, lane) {
  const middle = lane === 5 ? 36 : 60;
  const said = /(?:^|[\s_([-])([A-Ga-g])(#|b|♯|♭)?(?:m|min|maj)?\d?(?=$|[\s_)\].-])/.exec(path.split('/').at(-1).replace(/\.[^.]*$/, ''));
  if (said && (said[1] === said[1].toUpperCase())) {
    const n = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[said[1]] + (/[#♯]/.test(said[2]) ? 1 : said[2] ? -1 : 0);
    return middle + (n > 5 ? n - 12 : n);
  }
  const x = Float32Array.from(pcm.subarray(0, Math.min(pcm.length, sr * 2)), (v) => v / 32768);
  let hz = [...pitches(x, sr)].slice(6).filter(Boolean).sort((a, b) => a - b);
  // an 808 is lower than a voice ever is: look again at double speed, where it is in range
  if (lane === 5) { const low = [...pitches(x, sr * 2)].slice(12).filter(Boolean).map((f) => f / 2).sort((a, b) => a - b); if (low.length > hz.length) hz = low; }
  if (hz.length < 5) return middle;
  const m = Math.round(69 + 12 * Math.log2(hz[hz.length >> 1] / 440));
  return lane === 5 ? m : Math.max(24, Math.min(108, m));
}
