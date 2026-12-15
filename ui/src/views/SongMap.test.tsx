// The song map's sections: the one-pass calculation gives exactly what the per-track scan gave.
import { describe, expect, it } from 'vitest';
import { songSections } from './SongMap';
import { SECTION_COLORS } from './playlistDraw';

type Clip = { track: number; start: number; len: number };
type Song = { clips: Clip[]; tracks: { name: string; color: string }[]; markers?: { at: number; name?: string }[] };

/** The calculation as it was: every section scans every track, every track scans every clip. */
function reference(p: Song) {
  const end = Math.max(32, ...p.clips.map(c => c.start + c.len));
  const ms = [...(p.markers ?? [])].sort((x, y) => x.at - y.at);
  const cuts = ms.length
    ? (ms[0].at > 0 ? [{ name: 'Start', a: 0 }] : []).concat(ms.map(m => ({ name: m.name || 'Section', a: m.at })))
    : Array.from({ length: Math.ceil(end / 32) }, (_, i) => ({ name: `Bars ${i * 8 + 1}–${i * 8 + 8}`, a: i * 32 }));
  return cuts.map((c, i) => {
    const a = c.a, b = Math.max(a + 4, cuts[i + 1]?.a ?? Math.max(end, a + 16));
    const tracks = p.tracks.map((t, ti) => {
      let cover = 0;
      for (const cl of p.clips) {
        if (cl.track !== ti) continue;
        cover += Math.max(0, Math.min(b, cl.start + cl.len) - Math.max(a, cl.start));
      }
      return { name: t.name, color: t.color, cover: Math.min(1, cover / (b - a)) };
    }).filter(t => t.cover > 0);
    return { name: c.name, a, b, color: SECTION_COLORS[i % SECTION_COLORS.length], tracks };
  });
}

/** A small deterministic random generator (the test must not change between runs). */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function song(seed: number, clips: number, tracks: number, markers: number): Song {
  const r = rng(seed);
  return {
    tracks: Array.from({ length: tracks }, (_, i) => ({ name: `T${i}`, color: `#${(i * 997).toString(16).padStart(6, '0').slice(-6)}` })),
    // some clips sit on a track that does not exist (a stale index): never counted
    clips: Array.from({ length: clips }, () => ({ track: Math.floor(r() * (tracks + 2)) - 1, start: Math.round(r() * 400) / 4, len: Math.round(r() * 64 + 1) / 4 })),
    // markers out of order, some a beat apart (a section shorter than a bar), some unnamed
    markers: Array.from({ length: markers }, (_, i) => ({ at: Math.round(r() * 100), name: i % 3 ? `M${i}` : undefined })),
  };
}

describe('song map sections', () => {
  it('match the per-track scan exactly, with and without markers', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const p = song(seed, seed * 7, 1 + (seed % 9), seed % 4 === 0 ? 0 : seed % 7);
      expect(songSections(p)).toEqual(reference(p));
    }
  });

  it('an empty song is eight bars of nothing', () => {
    const p: Song = { clips: [], tracks: [{ name: 'A', color: '#fff' }] };
    expect(songSections(p)).toEqual(reference(p));
    expect(songSections(p)).toHaveLength(1);
    expect(songSections(p)[0].tracks).toEqual([]);
  });

  it('a large song is worked out quickly', () => {
    // the benchmark's large song: 64 tracks, 1,400 clips, a section every 8 bars
    const p = song(7, 1400, 64, 0);
    p.clips.forEach((c, i) => { c.start = (i % 200) * 4; c.track = i % 64; });
    const t0 = performance.now();
    for (let i = 0; i < 10; i++) songSections(p);
    expect((performance.now() - t0) / 10).toBeLessThan(20);
    expect(songSections(p)).toEqual(reference(p));
  });
});
