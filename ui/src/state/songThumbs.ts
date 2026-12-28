// The last projects as little pictures in the logo menu: how loud each part of the song is. The song
// that is open leaves its own when it is saved (waveforms and all, see SongStrip); a project not
// opened since this was added is read from its file (what plays where, without its waveforms).
import { be } from '../api/backend';
import { songEnd } from '../lib/export';
import { createSignal } from '../lib/reactive';
import { songShape } from '../lib/songShape';
import type { Project, ProjectOutline, RecentProject } from '../api/types';

/** Bars in a picture. */
export const THUMB_BARS = 120;
/** Pictures kept: a little more than the recent list, so a project that comes back still has its own. */
const KEEP = 24;
const KEY = 'ia.songThumbs';
/** `at`: when it was made; a file saved later than that is read again. `v`: a digit (base 36) a bar. */
interface Thumb { at: number; v: string }

const id = (path: string) => path.replace(/\\/g, '/').toLowerCase();
function load(): Record<string, Thumb> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Thumb>;
    return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x?.v === 'string' && typeof x.at === 'number')) : {};
  } catch { return {}; }
}
const [thumbs, setThumbs] = createSignal<Record<string, Thumb>>(load());
const pack = (v: ArrayLike<number>) => Array.from({ length: v.length }, (_, i) => Math.round(Math.max(0, Math.min(1, v[i])) * 35).toString(36)).join('');
const unpack = (s: string) => Float32Array.from(s, c => (parseInt(c, 36) || 0) / 35);

function put(path: string, v: string, at: number) {
  const next = { ...thumbs(), [id(path)]: { at, v } };
  const old = Object.entries(next).sort((a, b) => b[1].at - a[1].at).slice(0, KEEP);
  setThumbs(Object.fromEntries(old));
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(old))); } catch { /* a picture less */ }
}

/** Fewer bars out of many: each is the loudest of those under it. */
export function squeeze(v: ArrayLike<number>, n: number): Float32Array {
  const out = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const a = Math.floor(k * v.length / n), b = Math.max(a + 1, Math.floor((k + 1) * v.length / n));
    for (let i = a; i < b && i < v.length; i++) out[k] = Math.max(out[k], v[i]);
  }
  return out;
}

/** The song open right now, as saved at `path`. */
export function keepThumb(path: string, shape: ArrayLike<number>) {
  const v = pack(squeeze(shape, THUMB_BARS));
  if (thumbs()[id(path)]?.v !== v) put(path, v, Date.now());
}

/** What a file says plays where, as a picture. */
export function outlineThumb(o: ProjectOutline): Float32Array {
  const p = o as unknown as Project;
  // no waveforms here: a recording is as loud as its clip is set
  return songShape(p, songEnd(p), THUMB_BARS, () => 0.35);
}

const fresh = (r: RecentProject) => { const x = thumbs()[id(r.path)]; return x && x.at + 5000 >= (r.savedMs ?? 0) ? x : null; };
/** The picture of a recent project; null while it is not known. */
export const thumbOf = (r: RecentProject): Float32Array | null => { const x = fresh(r); return x ? unpack(x.v) : null; };

let reading = false;
const failed = new Set<string>();
/** Reads the pictures still missing from `list`, one file after the other. */
export async function readThumbs(list: readonly RecentProject[]) {
  if (reading) return;
  reading = true;
  try {
    for (const r of list) {
      if (!r.exists || fresh(r) || failed.has(r.path + r.savedMs)) continue;
      try { put(r.path, pack(outlineThumb(await be().projectOutline(r.path))), Math.max(Date.now(), r.savedMs ?? 0)); }
      catch (e) { failed.add(r.path + r.savedMs); console.warn('[wave] project_outline', r.path, e); }
    }
  } finally { reading = false; }
}
/** For tests. */
export function resetThumbs() { setThumbs({}); failed.clear(); try { localStorage.removeItem(KEY); } catch { /* private window */ } }
