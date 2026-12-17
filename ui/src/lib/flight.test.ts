import { describe, expect, it } from 'vitest';
import type { Clip, Op, Project } from '../api/types';
import { cutBarOps, dropBeatOps, energyAt, isVocalTrack, repeatBarOps } from './flight';

const clip = (id: number, track: number, start: number, len: number, extra: Partial<Clip> = {}): Clip =>
  ({ id, track, start, len, offset: 0, kind: 'pat', ref: 1, muted: false, gain: 1, ...extra }) as Clip;
const song = (clips: Clip[], extra: Partial<Project> = {}) =>
  ({ clips, markers: [], tempoPoints: [], sigPoints: [], tracks: [{ name: 'Drums' }, { name: 'Vocal' }, { name: 'Bass' }], ...extra }) as unknown as Project;
const ids = () => { let n = 100; return () => n++; };
/** The clips after the ops, as [track, start, len, muted, offset]. */
function apply(p: Project, ops: Op[]) {
  let cs = [...p.clips];
  for (const o of ops) {
    if (o.op === 'removeClips') cs = cs.filter(c => !o.ids.includes(c.id));
    if (o.op === 'putClips') for (const c of o.clips) { const i = cs.findIndex(x => x.id === c.id); if (i >= 0) cs[i] = c; else cs.push(c); }
  }
  return cs.map(c => [c.track, c.start, c.len, c.muted, c.offset]).sort((x, y) => (x[0] as number) - (y[0] as number) || (x[1] as number) - (y[1] as number));
}

describe('Song Flight edits', () => {
  it('cuts a bar: what was in it goes, what came after closes the gap, a long clip loses that bar of its middle', () => {
    const p = song([clip(1, 0, 0, 16), clip(2, 2, 8, 4), clip(3, 2, 4, 2)], { markers: [{ id: 9, at: 8, name: 'Hook' }, { id: 8, at: 5, name: 'In' }] });
    const ops = cutBarOps(p, 4, 8, ids());
    expect(apply(p, ops)).toEqual([[0, 0, 4, false, 0], [0, 4, 8, false, 8], [2, 4, 4, false, 0]]);
    const ms = ops.filter(o => o.op === 'putMarker').map(o => (o as { marker: { name: string; at: number } }).marker);
    expect(ms).toEqual([{ id: 8, at: 4, name: 'In' }, { id: 9, at: 4, name: 'Hook' }]);
  });
  it('repeats a bar: a copy follows it and the rest moves on by a bar', () => {
    const p = song([clip(1, 0, 0, 16), clip(2, 2, 8, 4)], { markers: [{ id: 9, at: 8, name: 'Hook' }], tempoPoints: [{ beat: 0, bpm: 120 }, { beat: 12, bpm: 140 }] });
    const ops = repeatBarOps(p, 4, 8, ids());
    expect(apply(p, ops)).toEqual([[0, 0, 4, false, 0], [0, 4, 4, false, 4], [0, 8, 4, false, 4], [0, 12, 8, false, 8], [2, 12, 4, false, 0]]);
    expect(ops.find(o => o.op === 'putMarker')).toEqual({ op: 'putMarker', marker: { id: 9, at: 12, name: 'Hook' } });
    expect(ops.find(o => o.op === 'setTempoPoints')).toEqual({ op: 'setTempoPoints', points: [{ beat: 0, bpm: 120 }, { beat: 16, bpm: 140 }] });
  });
  it('drops the beat for one bar: everything but the vocal is muted there, and only there', () => {
    const p = song([clip(1, 0, 0, 16), clip(2, 1, 0, 16, { kind: 'audio' }), clip(3, 2, 6, 4)]);
    const { ops, quiet } = dropBeatOps(p, 4, 8, ids(), new Set());
    expect(quiet).toEqual(['Drums', 'Bass']);
    expect(apply(p, ops)).toEqual([
      [0, 0, 4, false, 0], [0, 4, 4, true, 4], [0, 8, 8, false, 8],
      [1, 0, 16, false, 0],
      [2, 6, 2, true, 0], [2, 8, 2, false, 2],
    ]);
  });
  it('drops nothing when only vocals play there', () => {
    expect(dropBeatOps(song([clip(2, 1, 0, 16)]), 4, 8, ids(), new Set()).ops).toEqual([]);
  });
  it('knows a vocal track by its name or by a recorded take on it', () => {
    expect(isVocalTrack({ name: 'Lead vox' }, false)).toBe(true);
    expect(isVocalTrack({ name: 'Adlibs' }, false)).toBe(true);
    expect(isVocalTrack({ name: 'Track 7' }, true)).toBe(true);
    expect(isVocalTrack({ name: '808' }, false)).toBe(false);
  });
  it('measures how busy the song is at a point', () => {
    const p = song([clip(1, 0, 0, 16), clip(2, 1, 8, 8), clip(3, 2, 0, 4, { muted: true })]);
    expect(energyAt(p, 2)).toBeCloseTo(1 / 3);
    expect(energyAt(p, 9)).toBeCloseTo(2 / 3);
  });
});
