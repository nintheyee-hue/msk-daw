import { describe, expect, it } from 'vitest';
import type { SampleInfo } from '../api/types';
import { F_CENTROID, F_FLAT, F_LENGTH, nearest, placeStars, stepStar } from './constellation';

const info = (centroid: number, length: number, flat = 0.2, loop = false): SampleInfo => {
  const feat = Array(17).fill(0);
  feat[F_CENTROID] = centroid; feat[F_LENGTH] = length; feat[F_FLAT] = flat;
  return { dur: 2 ** length, kind: loop ? 'loop' : 'oneShot', feat };
};
const file = (name: string) => ({ path: '/lib/' + name + '.wav', name, group: 'Kit' });

describe('Constellation', () => {
  it('puts bright sounds right and long sounds low, and leaves out files not analysed yet', () => {
    const db: Record<string, SampleInfo | null> = { '/lib/kick.wav': info(5, -2), '/lib/hat.wav': info(9, -3, 0.9), '/lib/pad.wav': info(7, 3, 0.1, true), '/lib/bad.wav': null };
    const stars = placeStars([file('kick'), file('hat'), file('pad'), file('bad'), file('new')], p => db[p]);
    expect(stars.map(s => s.name)).toEqual(['kick', 'hat', 'pad']);
    const [kick, hat, pad] = stars;
    expect(kick.x).toBeLessThan(0.05);
    expect(hat.x).toBeGreaterThan(0.95);
    expect(pad.y).toBeGreaterThan(0.95);
    expect(hat.y).toBeLessThan(0.05);
    expect(hat.flat).toBe(0.9);
    expect(pad.loop).toBe(true);
  });
  it('keeps two files that measure the same apart, the same way every time', () => {
    const a = placeStars([file('a'), file('b'), file('c')], p => (p.endsWith('c.wav') ? info(9, 3) : info(5, 0)));
    const b = placeStars([file('a'), file('b'), file('c')], p => (p.endsWith('c.wav') ? info(9, 3) : info(5, 0)));
    expect(a[0].x).not.toBe(a[1].x);
    expect(a).toEqual(b);
  });
  it('finds the sounds closest over the whole fingerprint, not just where they sit', () => {
    const f = (c: number, l: number, band: number) => { const x = info(c, l).feat; x[0] = band; return x; };
    const feats = [f(5, 0, 0), f(5, 0, 0.1), f(5, 0, 5), f(9, 3, 0)];
    expect(nearest(0, feats, 2)).toEqual([1, 2]);
    expect(nearest(0, [], 2)).toEqual([]);
  });
  it('steps to the nearest star in a direction, or stays put when there is none', () => {
    const s = [{ x: 0.5, y: 0.5 }, { x: 0.6, y: 0.52 }, { x: 0.9, y: 0.5 }, { x: 0.5, y: 0.2 }].map((p, i) => ({ ...p, path: '' + i, name: '', group: '', flat: 0, loop: false, i }));
    expect(stepStar(s, 0, 1, 0)).toBe(1);
    expect(stepStar(s, 0, 0, -1)).toBe(3);
    expect(stepStar(s, 0, -1, 0)).toBe(0);
  });
});
