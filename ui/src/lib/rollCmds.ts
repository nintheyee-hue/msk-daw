// The Piano roll's FL commands that work on the notes alone (pure): the slice line, quantize with
// ends, discard lengths, insert / delete space, the Select menu, and the articulate, flam, flip,
// limit and scale levels tools. Units as in `pattern.ts`: note `step` / `len` in 16ths, `p` a MIDI
// key, `v` 0..1. Every function returns a new list and leaves the notes it does not touch alone.
import type { Channel, Id, Note } from '../api/types';
import { keyOf, velOf } from './pattern';
import { FREE_STEP } from './snap';
import { fineOf, FINE_MAX, MAX_STEP, quantizeStarts } from './rollEdit';

const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

// ---------------------------------------------------------------- slice

/** A point of the slice line: time in steps, height in rows from the top key (127 = row 0). */
export interface CutPt { step: number; row: number }

/**
 * FL's slice tool: every note of channel `ch` the line `a`–`b` crosses is split where it crosses it
 * (at the middle of the note's row), rounded to `unit` steps (0 = exactly there). A cut that would
 * land on a note's own start or end does nothing. Step triggers and slide notes have no length to
 * split. `cut` = how many notes were split.
 */
export function sliceNotes(notes: readonly Note[], ch: Id, chan: Channel | undefined, a: CutPt, b: CutPt, unit: number): { notes: Note[]; cut: number } {
  const lo = Math.min(a.row, b.row), hi = Math.max(a.row, b.row), dr = b.row - a.row;
  const out: Note[] = [];
  let cut = 0;
  for (const n of notes) {
    const row = 127 - keyOf(n, chan);
    if (n.ch !== ch || n.trig || n.slide || row + 1 <= lo || row > hi) { out.push(n); continue; }
    const f = Math.abs(dr) < 1e-9 ? 0 : clamp((row + 0.5 - a.row) / dr, 0, 1);
    const x = a.step + (b.step - a.step) * f;
    // the line has to cross the note itself; only the cut is moved to the grid
    if (x < n.step || x > n.step + n.len) { out.push(n); continue; }
    const at = r6(unit > 0 ? Math.round(x / unit) * unit : x);
    if (at - n.step < FREE_STEP / 2 || n.step + n.len - at < FREE_STEP / 2) { out.push(n); continue; }
    out.push({ ...n, len: r6(at - n.step) }, { ...n, step: at, len: r6(n.step + n.len - at) });
    cut++;
  }
  return { notes: out, cut };
}

// ---------------------------------------------------------------- lengths

/** Ctrl+Q: starts and ends of notes `idx` go to the nearest grid line; no note gets shorter than one unit. */
export function quantizeNotes(notes: readonly Note[], idx: readonly number[], unit: number): { notes: Note[]; moved: number } {
  const r = quantizeStarts(notes, idx, unit);
  if (!(unit > 0)) return r;
  let moved = 0;
  for (const i of idx) {
    const n = notes[i]; if (!n) continue;
    if (!n.trig) {
      const s = r.notes[i].step, end = r6(Math.round((n.step + n.len) / unit) * unit);
      const len = r6(Math.min(MAX_STEP - s, Math.max(unit, end - s)));
      if (Math.abs(len - n.len) > 1e-4) r.notes[i] = { ...r.notes[i], len };
    }
    if (r.notes[i] !== n) moved++;
  }
  return { notes: r.notes, moved };
}

/** Shift+D: notes `idx` get the shortest length the grid allows (FL's Discard lengths). */
export function discardLengths(notes: readonly Note[], idx: readonly number[], unit: number): { notes: Note[]; changed: number } {
  const len = unit || FREE_STEP, out = notes.slice();
  let changed = 0;
  for (const i of idx) {
    const n = notes[i]; if (!n || n.trig || Math.abs(n.len - len) < 1e-6) continue;
    out[i] = { ...n, len }; changed++;
  }
  return { notes: out, changed };
}

/** Drags the start of notes `idx` by `d` steps while their ends stay (FL's "Resize from left"): the
 *  last of `idx` leads and lands on the grid, the others move by as much. */
export function resizeLeft(orig: readonly Note[], idx: readonly number[], d: number, unit: number): Note[] {
  const lead = orig[idx[idx.length - 1]]; if (!lead) return orig.slice();
  const by = (unit > 0 ? r6(Math.round((lead.step + d) / unit) * unit) : lead.step + d) - lead.step;
  const min = unit || FREE_STEP, out = orig.slice();
  for (const i of idx) {
    const n = orig[i], end = n.step + n.len;
    const step = r6(clamp(n.step + by, 0, Math.max(0, end - Math.min(min, n.len))));
    out[i] = { ...n, step, len: r6(end - step), trig: false };
  }
  return out;
}

// ---------------------------------------------------------------- time selection

/** Ctrl+Enter: the span of notes `idx` in steps, out to the grid lines around it. */
export function spanOnGrid(notes: readonly Note[], idx: readonly number[], unit: number): { from: number; to: number } | null {
  let from = Infinity, to = -Infinity;
  for (const i of idx) { const n = notes[i]; if (n) { from = Math.min(from, n.step); to = Math.max(to, n.step + n.len); } }
  if (!(to > from)) return null;
  if (unit > 0) { from = r6(Math.floor(from / unit + 1e-4) * unit); to = r6(Math.ceil(to / unit - 1e-4) * unit); }
  return { from, to };
}

/** Indices of channel `ch`'s notes that start inside [from, to). */
export const notesIn = (notes: readonly Note[], ch: Id, from: number, to: number): number[] =>
  notes.flatMap((n, i) => (n.ch === ch && n.step >= from - 1e-4 && n.step < to - 1e-4 ? [i] : []));

/** Ctrl+B with a time selection: copies of notes `idx` one interval of `span` steps later. */
export function duplicateBy(notes: readonly Note[], idx: readonly number[], span: number): { notes: Note[]; idx: number[] } | null {
  const copies = idx.map(i => ({ ...notes[i], step: r6(notes[i].step + span) }));
  if (copies.some(n => n.step + n.len > MAX_STEP + 1e-9)) return null;
  return { notes: [...notes, ...copies], idx: copies.map((_, k) => notes.length + k) };
}

/** Ctrl+Insert: `span` empty steps at `at` in channel `ch`; notes from there on move later. `slice`
 *  (Ctrl+Alt+Insert) also splits the notes that sound across `at`. Null when a note would leave the song. */
export function insertSpace(notes: readonly Note[], ch: Id, at: number, span: number, slice = false): Note[] | null {
  const out: Note[] = [];
  for (const n of notes) {
    if (n.ch !== ch || n.step + n.len <= at + 1e-4) { out.push(n); continue; }
    if (n.step >= at - 1e-4) { out.push({ ...n, step: r6(n.step + span) }); continue; }
    if (!slice || n.trig || n.slide) { out.push(n); continue; }
    out.push({ ...n, len: r6(at - n.step) }, { ...n, step: r6(at + span), len: r6(n.step + n.len - at) });
  }
  return out.some(n => n.step + n.len > MAX_STEP + 1e-9) ? null : out;
}

/** Ctrl+Delete: channel `ch`'s notes starting in [from, to) go, and what follows moves back over the gap. */
export function deleteSpace(notes: readonly Note[], ch: Id, from: number, to: number): Note[] {
  const gone = new Set(notesIn(notes, ch, from, to));
  return notes.flatMap((n, i) => (gone.has(i) ? [] : n.ch === ch && n.step >= to - 1e-4 ? [{ ...n, step: r6(n.step - (to - from)) }] : [n]));
}

// ---------------------------------------------------------------- the Select menu

export type SelectWhat = 'odd' | 'muted' | 'overlapping' | 'stacked';

/** The Select menu's picks among `idx`: notes off the eighth grid ("odd", the ones swing moves), muted
 *  ones, all but the lowest of notes that sound at the same time, all but the lowest that start and
 *  end together. */
export function selectNotes(notes: readonly Note[], idx: readonly number[], chan: Channel | undefined, what: SelectWhat): number[] {
  if (what === 'odd') return idx.filter(i => { const r = notes[i].step % 2; return Math.min(r, 2 - r) > 1e-3; });
  if (what === 'muted') return idx.filter(i => notes[i].muted);
  /** Lower on the keyboard; of two on one key, the earlier in the list. */
  const below = (a: number, b: number) => { const d = keyOf(notes[a], chan) - keyOf(notes[b], chan); return d < 0 || (d === 0 && a < b); };
  const byStart = [...idx].sort((a, b) => notes[a].step - notes[b].step), out = new Set<number>();
  // only the notes still sounding are compared, so a long pattern costs its own overlaps and not n²
  let live: number[] = [];
  for (const i of byStart) {
    const n = notes[i];
    live = live.filter(j => notes[j].step + notes[j].len > n.step + 1e-4);
    for (const j of live) {
      const m = notes[j];
      if (what === 'stacked' && (Math.abs(m.step - n.step) > 1e-4 || Math.abs(m.len - n.len) > 1e-4)) continue;
      out.add(below(i, j) ? j : i);
    }
    live.push(i);
  }
  return idx.filter(i => out.has(i));
}

/** Shift+R: one note of `idx` at random. Shift+M: one more on top of `sel`. */
export function pickRandom(idx: readonly number[], sel: ReadonlySet<number>, more: boolean, rnd: () => number = Math.random): Set<number> {
  const pool = more ? idx.filter(i => !sel.has(i)) : idx;
  const s = new Set(more ? sel : []);
  if (pool.length) s.add(pool[Math.min(pool.length - 1, Math.floor(rnd() * pool.length))]);
  return s;
}

// ---------------------------------------------------------------- the note tools

export type ArticulateMode = 'legato' | 'portato' | 'staccato' | 'multiply';
const ARTICULATE: Record<Exclude<ArticulateMode, 'multiply'>, number> = { legato: 1, portato: 0.75, staccato: 0.5 };

/** Alt+L: each note of `idx` lasts a part of the way to the next start: legato all of it, portato
 *  three quarters, staccato half, each times `amount`. "Multiply" scales the lengths as they are. */
export function articulate(notes: readonly Note[], idx: readonly number[], mode: ArticulateMode, amount: number): Note[] {
  const out = notes.slice();
  const starts = [...new Set(idx.filter(i => notes[i]).map(i => notes[i].step))].sort((a, b) => a - b);
  for (const i of idx) {
    const n = notes[i]; if (!n || n.slide) continue;
    let len: number;
    if (mode === 'multiply') len = n.len * amount;
    else {
      const next = starts.find(s => s > n.step + 1e-3);
      if (next == null) continue; // the last one has nothing to reach
      len = (next - n.step) * ARTICULATE[mode] * amount;
    }
    out[i] = { ...n, len: r6(clamp(len, FREE_STEP, MAX_STEP - n.step)), trig: false };
  }
  return out;
}

/** Alt+F: a quick stroke of `time` steps at `vel` × the note's velocity ahead of each note of `idx`.
 *  `before`: the stroke comes before the beat and the note stays (at the pattern's start, where there is
 *  no room, it goes on the beat); else the stroke takes the beat and the note comes after it. */
export function flam(notes: readonly Note[], idx: readonly number[], time: number, vel: number, before: boolean): Note[] {
  const out = notes.slice(), add: Note[] = [];
  for (const i of idx) {
    const n = notes[i]; if (!n || n.slide) continue;
    const early = before && n.step >= time - 1e-6;
    add.push({ ...n, step: early ? r6(n.step - time) : n.step, len: time, v: Math.round(clamp(velOf(n) * vel, 0, 1) * 100) / 100, trig: false });
    if (!early) {
      const len = n.trig ? n.len : Math.max(FREE_STEP, n.len - time);
      if (n.step + time + len <= MAX_STEP) out[i] = { ...n, step: r6(n.step + time), len: r6(len) };
    }
  }
  return [...out, ...add];
}

/** Alt+Y: mirrors notes `idx` in time and / or pitch inside their own span. `keepStarts`: the rhythm of
 *  the starts is mirrored (first and last note stay on their beats); else the exact mirror image. */
export function flip(notes: readonly Note[], idx: readonly number[], chan: Channel | undefined, o: { time: boolean; pitch: boolean; keepStarts: boolean }): Note[] {
  const ns = idx.map(i => notes[i]).filter(Boolean), out = notes.slice();
  if (!ns.length) return out;
  const from = Math.min(...ns.map(n => n.step)), to = Math.max(...ns.map(n => n.step + n.len)), last = Math.max(...ns.map(n => n.step));
  const lo = Math.min(...ns.map(n => keyOf(n, chan))), hi = Math.max(...ns.map(n => keyOf(n, chan)));
  for (const i of idx) {
    const n = notes[i]; if (!n) continue;
    const m = { ...n };
    if (o.time) m.step = r6(o.keepStarts ? from + last - n.step : from + to - n.step - n.len);
    if (o.pitch) m.p = lo + hi - keyOf(n, chan);
    out[i] = m;
  }
  return out;
}

/** Alt+K: notes `idx` outside the keys `lo`..`hi` move by whole octaves into it; in a range too small to
 *  hold the note's octave, to its nearest edge. `scale` puts each one on the song's key first. */
export function limitKeys(notes: readonly Note[], idx: readonly number[], chan: Channel | undefined, lo: number, hi: number, scale?: (key: number) => number): Note[] {
  const [a, b] = [Math.min(lo, hi), Math.max(lo, hi)], out = notes.slice();
  for (const i of idx) {
    const n = notes[i]; if (!n) continue;
    const k0 = keyOf(n, chan);
    let k = scale ? scale(k0) : k0;
    if (k > b) k -= Math.ceil((k - b) / 12) * 12;
    else if (k < a) k += Math.ceil((a - k) / 12) * 12;
    k = clamp(k, a, b);
    if (k !== k0) out[i] = { ...n, p: k };
  }
  return out;
}

/** Which note value a level tool works on (what the lane under the grid shows). */
export type Level = 'velocity' | 'pan' | 'fine';

/** Alt+X: the velocities, pans or fine pitches of notes `idx`, flipped over when `invert`, then
 *  multiplied and moved by `add` (−1..1 of the whole range). Velocity counts from silence, pan and
 *  pitch from the centre. */
export function scaleLevels(notes: readonly Note[], idx: readonly number[], what: Level, mul: number, add: number, invert: boolean): Note[] {
  const out = notes.slice();
  for (const i of idx) {
    const n = notes[i]; if (!n || n.slide) continue;
    if (what === 'velocity') {
      const v = invert ? 1 - velOf(n) : velOf(n);
      out[i] = { ...n, v: Math.round(clamp(v * mul + add, 0, 1) * 100) / 100 };
      continue;
    }
    const top = what === 'pan' ? 1 : FINE_MAX, x = (what === 'pan' ? n.pan ?? 0 : fineOf(n)) * (invert ? -1 : 1);
    const y = clamp(x * mul + add * top, -top, top), { pan, fine, ...rest } = n;
    if (what === 'pan') { const p = Math.round(y * 100) / 100; out[i] = { ...rest, ...(fine ? { fine } : {}), ...(p ? { pan: p } : {}) }; }
    else { const f = Math.round(y); out[i] = { ...rest, ...(pan ? { pan } : {}), ...(f ? { fine: f } : {}) }; }
  }
  return out;
}

/** The lane's Alt+click: note `n` back to that value's default (full velocity, centre, in tune). */
export function resetLevel(n: Note, what: Level): Note {
  if (what === 'velocity') return { ...n, v: 1 };
  const { pan, fine, ...rest } = n;
  return what === 'pan' ? { ...rest, ...(fine ? { fine } : {}) } : { ...rest, ...(pan ? { pan } : {}) };
}
