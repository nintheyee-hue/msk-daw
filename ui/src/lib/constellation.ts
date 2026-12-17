// Constellation (the other side): the sound library as a night sky, each file a star placed by how
// it sounds, from the engine's timbre fingerprint (`sample_info::fingerprint`): left dark, right
// bright (spectral centroid); top short and tight, bottom long (length). Colour says tonal (gold)
// or noise (blue) from the flatness. Pure: the view draws what this returns.
import type { SampleInfo } from '../api/types';

/** Fingerprint slots (engine `sample_info::fingerprint`): 12 band levels, then these. */
export const F_CENTROID = 12, F_FLAT = 13, F_ATTACK = 14, F_LENGTH = 15, F_ONSETS = 16;

export interface Star { path: string; name: string; group: string; x: number; y: number; flat: number; loop: boolean; i: number }

/** The value at fraction `q` (0..1) of the sorted list. */
function quantile(sorted: number[], q: number) {
  if (!sorted.length) return 0;
  const k = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))));
  return sorted[k];
}
/** Maps values onto 0..1 between the 2nd and 98th percentile (a few odd files don't squash the rest). */
function spread(values: number[]) {
  const s = [...values].sort((a, b) => a - b), lo = quantile(s, 0.02), hi = quantile(s, 0.98);
  const span = hi - lo || 1;
  return (v: number) => Math.min(1, Math.max(0, (v - lo) / span));
}
/** A small stable offset from the path, so files that measure the same don't sit on one point. */
function jitter(path: string, salt: number) {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < path.length; i++) h = Math.imul(h ^ path.charCodeAt(i), 16777619);
  return ((h >>> 0) / 4294967295 - 0.5) * 0.012;
}

/** The stars of the analysed files (files without an answer are left out), x and y in 0..1. */
export function placeStars(files: readonly { path: string; name: string; group: string }[], info: (path: string) => SampleInfo | null | undefined): Star[] {
  const known = files.flatMap(f => { const i = info(f.path); return i && i.feat.length > F_ONSETS ? [{ f, i }] : []; });
  const bx = spread(known.map(k => k.i.feat[F_CENTROID])), by = spread(known.map(k => k.i.feat[F_LENGTH]));
  return known.map(({ f, i }, n) => ({
    path: f.path, name: f.name, group: f.group,
    x: Math.min(1, Math.max(0, bx(i.feat[F_CENTROID]) + jitter(f.path, 1))),
    y: Math.min(1, Math.max(0, by(i.feat[F_LENGTH]) + jitter(f.path, 2))),
    flat: Math.min(1, Math.max(0, i.feat[F_FLAT])), loop: i.kind === 'loop', i: n,
  }));
}

/**
 * The `n` files that sound most like `of`: distance over the whole fingerprint, each slot scaled by
 * its spread across the library (so length, in octaves of seconds, does not outweigh the bands).
 */
export function nearest(of: number, feats: readonly (readonly number[])[], n: number): number[] {
  const d = feats[of]?.length ?? 0;
  if (!d) return [];
  const sd = Array.from({ length: d }, (_, k) => {
    let m = 0; for (const f of feats) m += f[k]; m /= feats.length;
    let v = 0; for (const f of feats) v += (f[k] - m) ** 2;
    return Math.sqrt(v / feats.length) || 1;
  });
  const q = feats[of];
  return feats.map((f, i) => {
    let s = 0; for (let k = 0; k < d; k++) s += ((f[k] - q[k]) / sd[k]) ** 2;
    return { i, s };
  }).filter(x => x.i !== of).sort((a, b) => a.s - b.s).slice(0, n).map(x => x.i);
}

/** The star a step from `from` in a direction (arrow keys): the closest one within a 45° cone that way. */
export function stepStar(stars: readonly Star[], from: number, dx: number, dy: number): number {
  const a = stars[from]; if (!a) return from;
  let best = from, bestD = Infinity;
  for (const s of stars) {
    if (s.i === from) continue;
    const vx = s.x - a.x, vy = s.y - a.y, along = vx * dx + vy * dy;
    if (along <= 0) continue;
    const across = Math.abs(vx * dy - vy * dx);
    if (across > along) continue;
    const d = along + across * 2;
    if (d < bestD) { bestD = d; best = s.i; }
  }
  return best;
}
