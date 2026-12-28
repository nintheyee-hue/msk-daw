import { describe, expect, it } from 'vitest';
import type { Note } from '../api/types';
import {
  articulate, deleteSpace, discardLengths, duplicateBy, flam, flip, insertSpace, limitKeys, notesIn, pickRandom, quantizeNotes,
  resetLevel, resizeLeft, scaleLevels, selectNotes, sliceNotes, spanOnGrid,
} from './rollCmds';
import { MAX_STEP } from './rollEdit';

const CH = 1, n = (step: number, p: number, len = 4, x: Partial<Note> = {}): Note => ({ ch: CH, step, len, p, ...x });
const row = (key: number) => 127 - key + 0.5;
const places = (ns: readonly Note[]) => ns.map(x => [x.step, x.len, x.p]);

describe('slice', () => {
  it('splits at the line on each row, and leaves other channels, steps and slides whole', () => {
    const notes = [n(0, 64), n(0, 60), n(0, 62, 1, { trig: true }), n(0, 62, 4, { slide: true }), { ...n(0, 62), ch: 2 }];
    const r = sliceNotes(notes, CH, undefined, { step: 1, row: row(64) }, { step: 3, row: row(60) }, 1);
    expect(r.cut).toBe(2);
    expect(places(r.notes.filter(x => x.p === 64))).toEqual([[0, 1, 64], [1, 3, 64]]);
    expect(places(r.notes.filter(x => x.p === 60))).toEqual([[0, 3, 60], [3, 1, 60]]);
    expect(r.notes).toHaveLength(7);
  });
  it('a cut on the note\'s own edge does nothing', () => {
    const r = sliceNotes([n(4, 60)], CH, undefined, { step: 4.2, row: row(60) }, { step: 4.2, row: row(60) }, 1);
    expect(r.cut).toBe(0); expect(r.notes).toEqual([n(4, 60)]);
  });
});

describe('lengths', () => {
  it('quantize takes ends too, never below a grid step, and leaves steps their cell', () => {
    const r = quantizeNotes([n(0.2, 60, 1.7), n(4.1, 60, 0.2), n(8.2, 60, 1, { trig: true }), n(12, 60, 2)], [0, 1, 2, 3], 1);
    expect(places(r.notes)).toEqual([[0, 2, 60], [4, 1, 60], [8, 1, 60], [12, 2, 60]]);
    expect(r.moved).toBe(3);
  });
  it('discard lengths leaves one grid step', () => {
    expect(places(discardLengths([n(0, 60, 9), n(4, 60, 1)], [0, 1], 1).notes)).toEqual([[0, 1, 60], [4, 1, 60]]);
    expect(discardLengths([n(0, 60, 1)], [0], 1).changed).toBe(0);
  });
  it('resize from the start keeps the end and at least a grid step', () => {
    expect(places(resizeLeft([n(4, 60), n(4, 62, 2)], [1, 0], -2.2, 1))).toEqual([[2, 6, 60], [2, 4, 62]]);
    expect(places(resizeLeft([n(4, 60)], [0], 20, 1))).toEqual([[7, 1, 60]]);
    expect(places(resizeLeft([n(1, 60)], [0], -20, 1))).toEqual([[0, 5, 60]]);
  });
});

describe('time selection', () => {
  const notes = [n(0, 60), n(4, 62), n(8, 64), { ...n(8, 50), ch: 2 }];
  it('the span of the notes, out to the grid', () => {
    expect(spanOnGrid([n(1.2, 60, 1.5)], [0], 1)).toEqual({ from: 1, to: 3 });
    expect(spanOnGrid([], [], 1)).toBeNull();
  });
  it('duplicates by the interval, not by the notes\' length', () => {
    const r = duplicateBy(notes, notesIn(notes, CH, 0, 8), 16)!;
    expect(r.idx).toEqual([4, 5]);
    expect(places(r.notes.slice(4))).toEqual([[16, 4, 60], [20, 4, 62]]);
    expect(duplicateBy([n(MAX_STEP - 4, 60)], [0], 16)).toBeNull();
  });
  it('inserts and deletes space in the one channel', () => {
    expect(insertSpace(notes, CH, 4, 8)!.map(x => x.step)).toEqual([0, 12, 16, 8]);
    expect(places(insertSpace([n(0, 60, 8)], CH, 4, 4, true)!)).toEqual([[0, 4, 60], [8, 4, 60]]);
    expect(insertSpace([n(MAX_STEP - 4, 60)], CH, 0, 4)).toBeNull();
    expect(places(deleteSpace(notes, CH, 4, 8))).toEqual([[0, 4, 60], [4, 4, 64], [8, 4, 50]]);
  });
});

describe('selecting', () => {
  it('odd, muted, overlapping, stacked', () => {
    const ns = [n(0, 60), n(0, 64), n(1, 67), n(6, 60, 2, { muted: true }), n(6.5, 72, 1)], all = [0, 1, 2, 3, 4];
    expect(selectNotes(ns, all, undefined, 'odd')).toEqual([2, 4]);
    expect(selectNotes(ns, all, undefined, 'muted')).toEqual([3]);
    expect(selectNotes(ns, all, undefined, 'overlapping')).toEqual([1, 2, 4]);
    expect(selectNotes(ns, all, undefined, 'stacked')).toEqual([1]);
    // two identical notes: one of them is the extra
    expect(selectNotes([n(0, 60), n(0, 60)], [0, 1], undefined, 'stacked')).toEqual([1]);
  });
  it('one at random, then more on top until none are left', () => {
    expect([...pickRandom([3, 5, 7], new Set([3]), false, () => 0.5)]).toEqual([5]);
    expect([...pickRandom([3, 5, 7], new Set([3]), true, () => 0.99)]).toEqual([3, 7]);
    expect([...pickRandom([3], new Set([3]), true)]).toEqual([3]);
  });
});

describe('the note tools', () => {
  it('articulate reaches part of the way to the next start and leaves the last note', () => {
    const ns = [n(0, 60, 1), n(4, 62, 1), n(4, 65, 1), n(8, 64, 3)];
    expect(articulate(ns, [0, 1, 2, 3], 'legato', 1).map(x => x.len)).toEqual([4, 4, 4, 3]);
    expect(articulate(ns, [0, 1, 2, 3], 'staccato', 1).map(x => x.len)).toEqual([2, 2, 2, 3]);
    expect(articulate(ns, [0, 3], 'multiply', 2).map(x => x.len)).toEqual([2, 1, 1, 6]);
  });
  it('flam puts a softer stroke ahead, or on the beat where there is no room before it', () => {
    const r = flam([n(4, 60, 2), n(0, 60, 2)], [0, 1], 0.25, 0.5, true);
    expect(r[2]).toMatchObject({ step: 3.75, len: 0.25, v: 0.5 });
    expect(r[0]).toMatchObject({ step: 4, len: 2 });
    expect(r[3]).toMatchObject({ step: 0, len: 0.25 });
    expect(r[1]).toMatchObject({ step: 0.25, len: 1.75 });
  });
  it('flip mirrors time and pitch, exactly or keeping the starts', () => {
    const ns = [n(0, 60, 2), n(4, 67, 4)];
    expect(places(flip(ns, [0, 1], undefined, { time: true, pitch: false, keepStarts: false }))).toEqual([[6, 2, 60], [0, 4, 67]]);
    expect(places(flip(ns, [0, 1], undefined, { time: true, pitch: true, keepStarts: true }))).toEqual([[4, 2, 67], [0, 4, 60]]);
  });
  it('limit moves by octaves into the range, to the edge in a narrow one, and onto the key', () => {
    const ns = [n(0, 36), n(0, 95), n(0, 60)];
    expect(limitKeys(ns, [0, 1, 2], undefined, 48, 71).map(x => x.p)).toEqual([48, 71, 60]);
    expect(limitKeys([n(0, 70)], [0], undefined, 60, 62).map(x => x.p)).toEqual([60]);
    expect(limitKeys([n(0, 61)], [0], undefined, 48, 71, k => k - 1).map(x => x.p)).toEqual([60]);
  });
  it('scale levels multiplies, moves and flips the value the lane shows', () => {
    expect(scaleLevels([n(0, 60, 4, { v: 0.8 })], [0], 'velocity', 0.5, 0.1, false)[0].v).toBe(0.5);
    expect(scaleLevels([n(0, 60, 4, { v: 0.8 })], [0], 'velocity', 1, 0, true)[0].v).toBe(0.2);
    expect(scaleLevels([n(0, 60, 4, { pan: 0.5, fine: 100 })], [0], 'pan', 1, 0, true)[0]).toMatchObject({ pan: -0.5, fine: 100 });
    expect(scaleLevels([n(0, 60, 4, { fine: 100 })], [0], 'fine', 0, 0, false)[0]).not.toHaveProperty('fine');
  });
  it('reset takes one value back and leaves the others', () => {
    expect(resetLevel(n(0, 60, 4, { v: 0.3, pan: 0.5 }), 'velocity')).toMatchObject({ v: 1, pan: 0.5 });
    expect(resetLevel(n(0, 60, 4, { fine: 20, pan: 0.5 }), 'pan')).toEqual(n(0, 60, 4, { fine: 20 }));
  });
});
