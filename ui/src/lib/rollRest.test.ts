import { describe, expect, it } from 'vitest';
import type { Channel, Note } from '../api/types';
import { sameRest } from './rollRest';

const ch = { id: 1, color: '#e9b872' } as Channel, chans = new Map([[1, ch]]);
const notes: Note[] = [{ ch: 1, step: 0, len: 2, p: 60 }, { ch: 1, step: 4, len: 2, p: 62 }, { ch: 2, step: 0, len: 4, p: 48 }];
const of = (n: Note[], sel: number[], o: Partial<Parameters<typeof sameRest>[0]> = {}) => ({ key: 'v', pt: 7, notes: n, sel: new Set(sel), ch, chans, loop: 0, ...o });
const put = (i: number, n: Partial<Note>) => notes.map((x, k) => (k === i ? { ...x, ...n } : { ...x }));

describe('what a drag in the piano roll leaves alone', () => {
  it('is the same while only the picked notes move, resize or get louder', () => {
    expect(sameRest(of(notes, [1]), of(put(1, { step: 9, p: 70, len: 1, v: 0.2 }), [1]))).toBe(true);
  });
  it('is not the same when another note changed in any way it is drawn by', () => {
    for (const d of [{ step: 1 }, { len: 3 }, { p: 61 }, { v: 0.4 }, { muted: true }, { slide: true }, { trig: true }])
      expect(sameRest(of(notes, [1]), of(put(0, d), [1])), JSON.stringify(d)).toBe(false);
  });
  it('is not the same with another selection, view, channel, pattern or number of notes', () => {
    const a = of(notes, [1]);
    expect(sameRest(a, of(notes, [0]))).toBe(false);
    expect(sameRest(a, of(notes, [0, 1]))).toBe(false);
    expect(sameRest(a, of(notes, [1], { key: 'w' }))).toBe(false);
    expect(sameRest(a, of(notes, [1], { pt: 8 }))).toBe(false);
    expect(sameRest(a, of(notes, [1], { ch: { ...ch } }))).toBe(false);
    expect(sameRest(a, of(notes.slice(0, 2), [1]))).toBe(false);
    expect(sameRest(a, of(notes, [1], { chans: new Map([[1, ch], [2, ch]]) }))).toBe(false);
    expect(sameRest(a, of(notes, [1], { chans: new Map(chans) }))).toBe(true); // a new list of the same channels
  });
  it('counts the picked notes too where they are drawn faintly: a looping channel, another channel', () => {
    expect(sameRest(of(notes, [1], { loop: 8 }), of(put(1, { p: 70 }), [1], { loop: 8 }))).toBe(false);
    expect(sameRest(of(notes, [2]), of(put(2, { p: 50 }), [2]))).toBe(false);
  });
});
