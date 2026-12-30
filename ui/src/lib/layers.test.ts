import { describe, expect, it } from 'vitest';
import { nextSheets, onSheet, parseLayers, placeSheets, SHEET_MIN_H, SHEET_SPLIT, SHEETS, splitHeights, type SheetId } from './layers';

describe('nextSheets: which sheets are out after a screen opened or closed', () => {
  it('a screen that opens takes the place of the one that was out', () => {
    expect(nextSheets([], ['playlist'])).toEqual(['playlist']);
    expect(nextSheets(['playlist'], ['playlist', 'rack'])).toEqual(['rack']);
    expect(nextSheets(['playlist', 'mix'], ['playlist', 'mix', 'roll'])).toEqual(['roll']);
  });
  it('one asked for beside it comes out under the first', () => {
    expect(nextSheets(['playlist'], ['mix', 'playlist'], 'mix')).toEqual(['playlist', 'mix']);
    expect(nextSheets(['playlist', 'mix'], ['mix', 'playlist', 'rack'], 'rack')).toEqual(['playlist', 'rack']);
    expect(nextSheets([], ['mix'], 'mix')).toEqual(['mix']);
  });
  it('a screen that closes leaves the other one, or the whole stack', () => {
    expect(nextSheets(['playlist', 'mix'], ['mix'])).toEqual(['mix']);
    expect(nextSheets(['mix'], [])).toEqual([]);
    expect(nextSheets(['playlist', 'mix'], ['mix', 'playlist'])).toEqual(['playlist', 'mix']);
  });
});

describe('placeSheets', () => {
  const sizes: [number, number][] = [[1369, 774], [2300, 1200], [900, 520], [420, 300]];
  it.each(sizes)('the whole stack stays inside a %i × %i area, the Mixer on top', (w, h) => {
    const p = placeSheets(w, h, []);
    for (const id of SHEETS) for (const q of p[id].slot) {
      expect(q.x).toBeGreaterThanOrEqual(0); expect(q.x).toBeLessThanOrEqual(w + 0.5);
      expect(q.y).toBeGreaterThanOrEqual(0); expect(q.y).toBeLessThanOrEqual(h + 0.5);
    }
    for (let i = 1; i < SHEETS.length; i++) expect(p[SHEETS[i]].m![5]).toBeGreaterThan(p[SHEETS[i - 1]].m![5]);
  });
  it.each(sizes)('beside an open sheet the closed ones have gone down out of a %i × %i area, each to its button', (w, h) => {
    const up = { mix: 300, playlist: 400, rack: 600 }, p = placeSheets(w, h, ['roll'], 0.6, up);
    for (const id of ['mix', 'playlist', 'rack'] as const) {
      const c = [[0, 0], [p[id].w, 0], [p[id].w, p[id].h], [0, p[id].h]].map(([x, y]) => onSheet(p[id], x, y));
      for (const q of c) expect(q.y).toBeGreaterThan(h);
      expect((c[0].x + c[2].x) / 2).toBeCloseTo(up[id], 6);
    }
  });
  it('an open sheet lies flat over the whole area, and has the same size in the stack (so it is never laid out again)', () => {
    const all = placeSheets(1400, 800, []), one = placeSheets(1400, 800, ['rack']);
    expect(one.rack).toMatchObject({ m: null, x: 0, y: 0, w: 1400, h: 800 });
    for (const id of SHEETS) expect([all[id].w, all[id].h]).toEqual([one[id].w, one[id].h]);
  });
  it('two open sheets share the height', () => {
    const p = placeSheets(1400, 800, ['playlist', 'mix'], 0.5);
    expect(p.playlist.y).toBe(0);
    expect(p.mix.y).toBe(p.playlist.h + SHEET_SPLIT);
    expect(p.playlist.h + p.mix.h + SHEET_SPLIT).toBe(800);
  });
  it('a point of a tilted sheet lands on its slot', () => {
    const p = placeSheets(1400, 800, []).mix, q = onSheet(p, p.w, p.h);
    expect(q.x).toBeCloseTo(p.slot[2].x, 6); expect(q.y).toBeCloseTo(p.slot[2].y, 6);
  });
});

it('splitHeights keeps both sheets usable', () => {
  expect(splitHeights(800, 0.01)[0]).toBe(SHEET_MIN_H);
  expect(splitHeights(800, 0.99)[1]).toBe(SHEET_MIN_H);
  const [a, b] = splitHeights(200, 0.9);
  expect(a + b).toBe(200 - SHEET_SPLIT); expect(b).toBe(a);
});

describe('parseLayers', () => {
  it('starts on, with the whole stack, when nothing (or nonsense) is saved', () => {
    for (const raw of [null, '', 'x{', '7', 'null']) expect(parseLayers(raw)).toEqual({ on: true, open: [], share: 0.6, before: null, lift: [] });
  });
  it('takes back what was saved and drops what it does not know', () => {
    const open = ['mix', 'mix', 'eq', 'rack', 'roll'] as SheetId[];
    expect(parseLayers(JSON.stringify({ on: false, open, share: 9, before: { playlist: true, mix: true } })))
      .toEqual({ on: false, open: ['mix', 'rack'], share: 0.6, before: { playlist: true, rack: false, roll: false, mix: true }, lift: [] });
  });
  it('keeps the floating screens, once each and only with a real place; a floating screen is not an open sheet', () => {
    const mix = { id: 'mix', x: 40, y: 60, w: 900, h: 400, shown: true };
    const lift = [mix, { ...mix, x: 1 }, { ...mix, id: 'playlist' }, { id: 'rack', x: 1, y: null, w: 3, h: 4 }, { ...mix, id: 'roll', shown: 'yes' }, null];
    const d = parseLayers(JSON.stringify({ open: ['mix', 'playlist'], lift }));
    expect(d.lift).toEqual([mix, { ...mix, id: 'roll', shown: false }]);
    expect(d.open).toEqual(['playlist']);
  });
});
