import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot } from 'solid-js';
import type { MockBackend } from '../api/mock';
import type { Clip, Project, Source } from '../api/types';

// The bar along the bottom shows how loud the song is. The waveforms it needs come in the background:
// they must not make the Playlist draw itself again, nor the bar with each one.
beforeAll(() => {
  const noop = () => {};
  vi.stubGlobal('window', { addEventListener: noop, removeEventListener: noop, innerWidth: 1600, innerHeight: 900, setTimeout: (f: () => void, ms?: number) => setTimeout(f, ms) });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: noop, removeItem: noop });
});

const N = 9, LOUD = new Float32Array(400).fill(0.5).map((v, i) => (i % 2 ? v : -v));
let mock: MockBackend, P: typeof import('./peaks'), end: () => void;
beforeEach(() => { vi.resetModules(); vi.useFakeTimers(); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { end?.(); vi.useRealTimers(); vi.restoreAllMocks(); });

/** A song of `N` recordings, each answered by `peaks`, and the bar's shape of it. */
async function song(peaks: MockBackend['sourcePeaks']) {
  mock = (await (await import('../api/backend')).getBackend()) as MockBackend;
  P = await import('./peaks');
  const ask = vi.spyOn(mock, 'sourcePeaks').mockImplementation(peaks);
  const store = await import('./store'), { useSongShape } = await import('./songShape');
  const dto = await mock.getState(), base = dto.project;
  const sources = Array.from({ length: N }, (_, i) => ({ ...base.sources[0], id: 900 + i, name: 's' + i, path: `s${i}.wav`, dur: 2 }) as Source);
  const clips = sources.map((s, i) => ({ id: 9000 + i, track: 0, start: i * 4, len: 4, offset: 0, kind: 'audio', ref: s.id, muted: false, gain: 0, fadeIn: 0, fadeOut: 0, pitch: 0, stretch: 1, norm: false, rev: false }) as unknown as Clip);
  store.replaceState({ ...dto, project: { ...base, bpm: 120, tempoPoints: [], sources, clips, comps: [], tracks: base.tracks.map(t => ({ ...t, muted: false, solo: false })) } as Project });
  let shape!: ReturnType<typeof useSongShape>;
  end = createRoot(dispose => { shape = useSongShape(() => N * 4, () => N); return dispose; });
  return { ask, shape };
}
const pass = async (ms: number) => { for (let t = 0; t < ms; t += 50) await vi.advanceTimersByTimeAsync(50); };

describe('the song bar filling in', () => {
  it('gets every waveform, two at a time, without a redraw of the views, and works itself out at most once a second', async () => {
    let going = 0, most = 0, made = 0, last: unknown;
    const { ask, shape } = await song(() => { going++; most = Math.max(most, going); return new Promise(r => setTimeout(() => { going--; r(LOUD); }, 400)); });
    const v0 = P.peaksVersion();
    for (let t = 0; t < 6000; t += 50) { await vi.advanceTimersByTimeAsync(50); if (shape() !== last) { last = shape(); made++; } }
    expect(shape().whole).toBe(true);
    expect([...shape().v].every(v => v > 0.9)).toBe(true);
    expect(ask).toHaveBeenCalledTimes(N);
    expect(most).toBe(2);
    expect(P.peaksVersion()).toBe(v0);
    expect(made).toBeLessThanOrEqual(5); // nine arrivals in two seconds
  });

  it('one that could not be had is asked for again, and given up on after a few times', async () => {
    let bad = 2;
    const { ask, shape } = await song(async id => { if (id === 903 && bad-- > 0) throw new Error('busy'); if (id === 904) throw new Error('gone'); return LOUD; });
    await pass(2000);
    expect(shape().whole).toBe(false);
    await pass(60_000);
    expect(shape().need.map(n => n.ref)).toEqual([904]);
    expect(ask.mock.calls.filter(c => c[0] === 904)).toHaveLength(P.RETRY_ATTEMPTS);
    const n = ask.mock.calls.length;
    await pass(60_000);
    expect(ask).toHaveBeenCalledTimes(n);
  });
});
