// The song seen from far away: how loud each slice of it is, for the bar along the bottom. Worked out
// from what the clips play (recordings from their waveform, patterns from their notes), so it is the
// song's real shape and not a decoration.
import type { Clip, Comp, Id, Pattern, Project } from '../api/types';
import { tapeRate } from './clipOps';

/** Loudness (0..1) of recording `ref` over seconds [a, b); null while its waveform is not in yet. */
export type SoundLevel = (ref: Id, a: number, b: number, norm: boolean, rev: boolean) => number | null;

/** A drum hit is over soon, a held note goes on: how much of a note's level is left `steps` 16ths after its start. */
const fall = (steps: number) => 0.25 + 0.75 * Math.exp(-steps / 1.5);

/** Loudness per 16th of one pass of a pattern. */
export function patternLevels(pt: Pick<Pattern, 'notes' | 'len'>): Float32Array {
  const n = Math.max(1, Math.ceil(pt.len * 4)), out = new Float32Array(n);
  for (const x of pt.notes) {
    if (x.muted || x.slide) continue;
    const v = (x.v ?? 0.8) * 0.55, a = Math.floor(x.step), b = Math.min(n, Math.max(a + 1, Math.ceil(x.step + x.len)));
    for (let s = Math.max(0, a); s < b; s++) { const q = v * fall(s - a); out[s] += q * q; }
  }
  for (let s = 0; s < n; s++) out[s] = Math.sqrt(out[s]);
  return out;
}

/**
 * What the recordings give the shape and what it was worked out from (their clips as numbers), kept for the next
 * time: placing notes does not read every recording again. The one who keeps it lets go of it when a waveform changes.
 */
export interface ShapeKeep { now: { of: number[]; part: Float32Array } | null }
const sameNumbers = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Slices of `len` beats, `n` of them, each 0..1 against the loudest one. */
export function songShape(p: Pick<Project, 'clips' | 'tracks' | 'patterns' | 'comps' | 'bpm'>, len: number, n: number, sound: SoundLevel, keep: ShapeKeep = { now: null }): Float32Array {
  if (n <= 0 || len <= 0) return new Float32Array(Math.max(0, n));
  const spb = 60 / Math.max(1, p.bpm), per = len / n, pats = new Map(p.patterns.map(x => [x.id, x])), comps = new Map((p.comps ?? []).map(x => [x.id, x]));
  const levels = new Map<Id, Float32Array>();
  const solo = p.tracks.some(t => t.solo);
  const add = (c: Clip, out: Float32Array) => {
    const read = reader(c, pats.get(c.ref), comps.get(c.ref), spb, levels, sound);
    if (!read) return;
    const gain = Math.pow(10, c.gain / 20), k1 = Math.min(n, Math.ceil((c.start + c.len) / per));
    for (let k = Math.max(0, Math.floor(c.start / per)); k < k1; k++) {
      const a = Math.max(c.start, k * per), b = Math.min(c.start + c.len, (k + 1) * per);
      if (b <= a) continue;
      const v = read(a - c.start + c.offset, b - c.start + c.offset) * gain;
      // the part of the slice the clip fills: a clip that only just reaches in does not fill it
      out[k] += v * v * ((b - a) / per);
    }
  };
  const heard = p.clips.filter(c => { const tr = p.tracks[c.track]; return !(c.muted || c.kind === 'auto' || !tr || tr.muted || (solo && !tr.solo)); });
  const of = [len, n, spb];
  for (const c of heard) if (c.kind === 'audio') of.push(c.ref, c.start, c.len, c.offset, c.gain, c.stretch ?? 1, tapeRate(c), c.norm ? 1 : 0, c.rev ? 1 : 0);
  if (!keep.now || !sameNumbers(keep.now.of, of)) {
    const part = new Float32Array(n);
    for (const c of heard) if (c.kind === 'audio') add(c, part);
    keep.now = { of, part };
  }
  const out = keep.now.part.slice();
  for (const c of heard) if (c.kind !== 'audio') add(c, out);
  let top = 0;
  for (let k = 0; k < n; k++) { out[k] = Math.sqrt(out[k]); top = Math.max(top, out[k]); }
  if (top > 0) for (let k = 0; k < n; k++) out[k] /= top;
  return out;
}

/** What a clip plays between two of its own beats. */
function reader(c: Clip, pt: Pattern | undefined, comp: Comp | undefined, spb: number, levels: Map<Id, Float32Array>, sound: SoundLevel): ((a: number, b: number) => number) | null {
  if (c.kind === 'pat') {
    if (!pt) return null;
    let lv = levels.get(pt.id);
    if (!lv) levels.set(pt.id, lv = patternLevels(pt));
    const L = lv, n = L.length;
    return (a, b) => {
      // at most one whole pass of the pattern: a slice longer than it hears all of it
      const s0 = Math.floor(a * 4), s1 = Math.min(s0 + n, Math.max(s0 + 1, Math.ceil(b * 4)));
      let sum = 0;
      for (let s = s0; s < s1; s++) { const v = L[((s % n) + n) % n]; sum += v * v; }
      return Math.sqrt(sum / (s1 - s0));
    };
  }
  if (c.kind === 'audio') {
    const rate = spb * tapeRate(c) / (c.stretch ?? 1);
    return (a, b) => sound(c.ref, a * rate, b * rate, c.norm, c.rev) ?? 0;
  }
  if (!comp) return null;
  const takes = new Map(comp.takes.map(t => [t.id, t]));
  return (a, b) => {
    const m = (a + b) / 2, r = comp.regions.find(q => m >= q.from && m < q.to), t = r && takes.get(r.take);
    return t ? sound(t.ref, (a - t.start + t.offset) * spb, (b - t.start + t.offset) * spb, false, false) ?? 0 : 0;
  };
}
