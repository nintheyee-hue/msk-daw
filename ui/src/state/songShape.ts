// The song's shape for the bar along the bottom (lib/songShape.ts), kept in step with the project. Each
// recording's waveform is boiled down once to a few numbers a second and kept: asking for the waveforms
// themselves on every edit would push out the ones the Playlist needs in a song with many recordings.
// They load one after another in the background, and the bar fills in now and then rather than with each.
import { createMemo } from 'solid-js';
import { settled } from '../lib/calm';
import { createSignal, onCleanup, watch } from '../lib/reactive';
import { type ShapeKeep, songShape } from '../lib/songShape';
import type { Id } from '../api/types';
import { loadPeaks, loudness, RETRY_ATTEMPTS, retryDelay } from './peaks';
import { projVersion, rawOf, S } from './store';

/** Loudness values kept per second of a recording. */
const PER_S = 4;
/** Waveforms asked for at a time: the rest follow as these come in. */
const ASK = 2;
/** While they come in, the shape is worked out again at most this often (ms). */
const FILL_MS = 1000;
/** The song was left alone this long (ms). */
const REST_MS = 600;
const low = new Map<string, Float32Array>();
interface Need { key: string; ref: Id; norm: boolean }

/** `v`: how loud each slice is. `path`: the project it was worked out for. `whole`: every waveform it needs was in; `need`: those that were not. */
export interface Shape { v: Float32Array; path: string | null; whole: boolean; need: Need[] }

const boil = (pk: Float32Array) => {
  const out = new Float32Array(Math.max(1, Math.ceil(pk.length / 200 * PER_S)));
  for (let i = 0; i < out.length; i++) out[i] = loudness(pk, i * 100 / PER_S, (i + 1) * 100 / PER_S);
  return out;
};

/** The whole song (`len` beats) in `n` slices, worked out again once the song has been left alone. */
export function useSongShape(len: () => number, n: () => number): () => Shape {
  // the ids start over in every project
  let need: Need[] = [], round = 0, timer: ReturnType<typeof setTimeout> | undefined, due = 0;
  const keep: ShapeKeep = { now: null };
  let files = '';
  const going = new Set<string>(), failed = new Map<string, { n: number; at: number }>();
  const [filled, setFilled] = createSignal(0);
  /** Work it out again in `ms`, or sooner when that is already asked for. */
  const fill = (ms: number) => {
    const at = Date.now() + ms;
    if (timer && due <= at) return;
    clearTimeout(timer); due = at;
    timer = setTimeout(() => { timer = undefined; setFilled(x => x + 1); }, ms);
  };
  onCleanup(() => { round++; need = []; clearTimeout(timer); });
  watch(() => S.path, () => { round++; low.clear(); keep.now = null; failed.clear(); going.clear(); need = []; }, { defer: true });
  const load = () => {
    while (going.size < ASK && need.length) {
      const q = need.shift()!, mine = round;
      going.add(q.key);
      void loadPeaks(q.ref, q.norm).then(pk => {
        if (mine !== round) return;
        going.delete(q.key);
        if (pk) low.set(q.key, boil(pk));
        else { const n = (failed.get(q.key)?.n ?? 0) + 1; failed.set(q.key, { n, at: Date.now() + retryDelay(n) }); }
        load();
        fill(going.size ? FILL_MS : 0);
      });
    }
  };
  const now = createMemo(() => ({ v: projVersion(), w: filled(), len: len(), n: n(), path: S.path }), { equals: (a, b) => a.v === b.v && a.w === b.w && a.len === b.len && a.n === b.n && a.path === b.path });
  const calm = settled(now, REST_MS);
  const shape = createMemo<Shape>(() => {
    const at = calm(), p = rawOf(S.project), srcs = new Map(p.sources.map(s => [s.id, s])), miss = new Map<string, Need>();
    // another file behind a recording: its waveform is another one
    const f = p.sources.map(s => `${s.id}|${s.dur}|${s.path}`).join('\n');
    if (f !== files) { files = f; keep.now = null; }
    // asked for once per slice of every clip: found once per recording
    const found = [new Map<Id, Float32Array | null>(), new Map<Id, Float32Array | null>()];
    const lowOf = (ref: Id, norm: boolean) => {
      const of = found[norm ? 1 : 0], q = of.get(ref);
      if (q !== undefined) return q;
      const r = look(ref, norm); of.set(ref, r);
      return r;
    };
    const look = (ref: Id, norm: boolean) => {
      const s = srcs.get(ref); if (!s) return null;
      const key = `${ref}|${norm ? 1 : 0}|${s.dur}|${s.path}`, had = low.get(key);
      if (!had) miss.set(key, { key, ref, norm });
      return had ?? null;
    };
    const v = songShape(p, at.len, at.n, (ref, a, b, norm, rev) => {
      const q = lowOf(ref, norm); if (!q) return null;
      let i0 = Math.floor(a * PER_S), i1 = Math.max(i0 + 1, Math.ceil(b * PER_S));
      if (rev) [i0, i1] = [q.length - i1, q.length - i0];
      i0 = Math.max(0, i0); i1 = Math.min(q.length, i1);
      let sum = 0;
      for (let i = i0; i < i1; i++) sum += q[i] * q[i];
      return i1 > i0 ? Math.sqrt(sum / (i1 - i0)) : 0;
    }, keep);
    if (miss.size) keep.now = null; // some are still to come in
    return { v, path: at.path, whole: !miss.size, need: [...miss.values()] };
  });
  watch(shape, s => {
    const now = Date.now(), again = s.need.filter(q => !going.has(q.key) && (failed.get(q.key)?.n ?? 0) < RETRY_ATTEMPTS), at = (q: Need) => failed.get(q.key)?.at ?? 0;
    need = again.filter(q => at(q) <= now);
    load();
    // one that could not be had is asked for again later, a few times
    if (!going.size && again.length) fill(Math.min(...again.map(at)) - now + 1);
  });
  return shape;
}
