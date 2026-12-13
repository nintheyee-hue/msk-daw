import { describe, expect, it } from 'vitest';
import type { Clip, Marker, Op } from '../api/types';
import { copySection, swapSections } from './sectionOps';

const clip = (id: number, start: number, len: number, track = 0): Clip => ({
  id, track, start, len, offset: 0, kind: 'pat', ref: 1, muted: false, gain: 0, fadeIn: 0, fadeOut: 0, pan: 0, norm: false, rev: false,
} as Clip);
const mk = (id: number, at: number, name: string): Marker => ({ id, at, name } as Marker);
const apply = (clips: Clip[], markers: Marker[], ops: Op[]) => {
  let cs = [...clips], ms = [...markers];
  for (const o of ops) {
    if (o.op === 'removeClips') cs = cs.filter(c => !o.ids.includes(c.id));
    if (o.op === 'putClips') for (const c of o.clips) cs = [...cs.filter(x => x.id !== c.id), c];
    if (o.op === 'putMarker') ms = [...ms.filter(x => x.id !== o.marker.id), o.marker];
  }
  return { cs: cs.sort((x, y) => x.start - y.start || x.track - y.track), ms: ms.sort((x, y) => x.at - y.at) };
};

describe('song sections', () => {
  it('copies a section after itself and moves the rest later', () => {
    let id = 100;
    const clips = [clip(1, 0, 16), clip(2, 16, 16), clip(3, 0, 48, 1)];
    const marks = [mk(10, 0, 'Intro'), mk(11, 16, 'Hook'), mk(12, 32, 'Verse')];
    const ops = copySection(clips, marks, 16, 32, 1024, () => id++)!;
    const r = apply(clips, marks, ops);
    expect(r.ms.map(m => [m.name, m.at])).toEqual([['Intro', 0], ['Hook', 16], ['Hook', 32], ['Verse', 48]]);
    // track 0: intro, hook, the hook again
    expect(r.cs.filter(c => c.track === 0).map(c => [c.start, c.len])).toEqual([[0, 16], [16, 16], [32, 16]]);
    // the long clip on track 1 is cut at the edges; its pieces keep their audio (offset)
    expect(r.cs.filter(c => c.track === 1).map(c => [c.start, c.len, c.offset])).toEqual([[0, 16, 0], [16, 16, 16], [32, 16, 16], [48, 16, 32]]);
  });
  it('swaps two neighbouring sections', () => {
    let id = 100;
    const clips = [clip(1, 0, 8), clip(2, 8, 16)];
    const marks = [mk(10, 0, 'A'), mk(11, 8, 'B')];
    const r = apply(clips, marks, swapSections(clips, marks, 0, 8, 24, () => id++)!);
    expect(r.ms.map(m => [m.name, m.at])).toEqual([['B', 0], ['A', 16]]);
    expect(r.cs.map(c => [c.id, c.start])).toEqual([[2, 0], [1, 16]]);
  });
  it('refuses a copy that would run past the end', () => {
    expect(copySection([clip(1, 0, 16)], [], 0, 16, 20, () => 9)).toBeNull();
  });
});
