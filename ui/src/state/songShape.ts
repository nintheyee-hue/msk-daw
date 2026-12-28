// The song's shape for the bar along the bottom (lib/songShape.ts), kept in step with the project. Each
// recording's waveform is boiled down once to a few numbers a second and kept: asking for the waveforms
// themselves on every edit would push out the ones the Playlist needs in a song with many recordings.
import { createMemo } from 'solid-js';
import { settled } from '../lib/calm';
import { watch } from '../lib/reactive';
import { songShape } from '../lib/songShape';
import type { Id } from '../api/types';
import { getPeaks, loudness, peaksVersion } from './peaks';
import { projVersion, rawOf, S } from './store';

/** Loudness values kept per second of a recording. */
const PER_S = 4;
/** Waveforms asked for at a time: the rest follow as these come in. */
const ASK = 2;
const low = new Map<string, Float32Array>();

/** `v`: how loud each slice is. `path`: the project it was worked out for. `whole`: every waveform it needs was in. */
export interface Shape { v: Float32Array; path: string | null; whole: boolean }

/** The whole song (`len` beats) in `n` slices, worked out again once the song has been left alone. */
export function useSongShape(len: () => number, n: () => number): () => Shape {
  // the ids start over in every project
  watch(() => S.path, () => low.clear(), { defer: true });
  const now = createMemo(() => ({ v: projVersion(), w: peaksVersion(), len: len(), n: n(), path: S.path }), { equals: (a, b) => a.v === b.v && a.w === b.w && a.len === b.len && a.n === b.n && a.path === b.path });
  const calm = settled(now, 300);
  return createMemo(() => {
    const at = calm(), p = rawOf(S.project), srcs = new Map(p.sources.map(s => [s.id, s]));
    let asked = 0, whole = true;
    const lowOf = (ref: Id, norm: boolean) => {
      const s = srcs.get(ref); if (!s) return null;
      const key = `${ref}|${norm ? 1 : 0}|${s.dur}|${s.path}`, had = low.get(key);
      if (had) return had;
      const pk = asked < ASK ? getPeaks(ref, norm) : null;
      if (!pk) { asked++; whole = false; return null; }
      const out = new Float32Array(Math.max(1, Math.ceil(pk.length / 200 * PER_S)));
      for (let i = 0; i < out.length; i++) out[i] = loudness(pk, i * 100 / PER_S, (i + 1) * 100 / PER_S);
      low.set(key, out);
      return out;
    };
    const v = songShape(p, at.len, at.n, (ref, a, b, norm, rev) => {
      const q = lowOf(ref, norm); if (!q) return null;
      let i0 = Math.floor(a * PER_S), i1 = Math.max(i0 + 1, Math.ceil(b * PER_S));
      if (rev) [i0, i1] = [q.length - i1, q.length - i0];
      i0 = Math.max(0, i0); i1 = Math.min(q.length, i1);
      let sum = 0;
      for (let i = i0; i < i1; i++) sum += q[i] * q[i];
      return i1 > i0 ? Math.sqrt(sum / (i1 - i0)) : 0;
    });
    return { v, path: at.path, whole };
  });
}
