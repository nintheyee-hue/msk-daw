import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockBackend } from '../api/mock';
import type { RecentProject } from '../api/types';

const noop = () => {};
let T: typeof import('./songThumbs');
let mock: MockBackend;
const kept = new Map<string, string>();
const row = (path: string, savedMs = 1000, exists = true): RecentProject => ({ path, name: path, dir: 'C:/', exists, savedMs });
const load = async () => {
  vi.resetModules();
  mock = (await (await import('../api/backend')).getBackend()) as MockBackend;
  T = await import('./songThumbs');
};
beforeEach(async () => {
  kept.clear();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  vi.stubGlobal('window', { addEventListener: noop, removeEventListener: noop, setTimeout });
  await load();
});

describe('pictures of the last songs', () => {
  it('squeeze keeps the loudest of what falls under a bar, and stretches a short song', () => {
    expect([...T.squeeze([0, 1, 0, 0.5], 2)]).toEqual([1, 0.5]);
    expect([...T.squeeze([0.25, 1], 4)]).toEqual([0.25, 0.25, 1, 1]);
    expect([...T.squeeze([], 2)]).toEqual([0, 0]);
  });
  it('a saved song leaves its picture, found again whatever way its path is written, and after a restart', async () => {
    T.keepThumb('C:\\Songs\\One.msk', new Float32Array(300).fill(1));
    const v = T.thumbOf(row('c:/songs/one.msk'))!;
    expect(v.length).toBe(T.THUMB_BARS); expect(v[60]).toBe(1);
    await load();
    expect(T.thumbOf(row('C:/Songs/One.msk'))![0]).toBe(1);
  });
  it('a file saved later than its picture (by another copy of the app) is read again', () => {
    T.keepThumb('a', [1]);
    expect(T.thumbOf(row('a', Date.now()))).not.toBeNull();
    expect(T.thumbOf(row('a', Date.now() + 60_000))).toBeNull();
  });
  it('reads what is missing once; a missing file is left alone and an unreadable one is not tried again', async () => {
    const read = vi.spyOn(mock, 'projectOutline').mockImplementation(async p => { if (p === 'bad') throw new Error('broken'); return { tracks: [], clips: [], patterns: [], channels: [], sources: [] } as never; });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const list = [row('ok'), row('gone', 1, false), row('bad')];
    await T.readThumbs(list); await T.readThumbs(list);
    expect(read.mock.calls.map(c => c[0])).toEqual(['ok', 'bad']);
    expect(T.thumbOf(list[0])).not.toBeNull(); expect(T.thumbOf(list[2])).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
  it('keeps 24, the oldest go; nonsense in the store starts empty', async () => {
    vi.useFakeTimers();
    for (let i = 0; i < 30; i++) { vi.setSystemTime(1_000_000 + i * 1000); T.keepThumb('p' + i, [i % 2]); }
    vi.useRealTimers();
    const left = Object.keys(JSON.parse(kept.get('ia.songThumbs')!) as object);
    expect(left.length).toBe(24); expect(left).toContain('p29'); expect(left).not.toContain('p5');
    kept.set('ia.songThumbs', '{"a":7,"b":{"at":1,"v":"z"}}'); await load();
    expect(T.thumbOf(row('a', 0))).toBeNull(); expect(T.thumbOf(row('b', 0))).not.toBeNull();
    kept.set('ia.songThumbs', 'x{'); await load();
    expect(T.thumbOf(row('b', 0))).toBeNull();
  });
});
