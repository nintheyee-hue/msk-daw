import { describe, expect, it } from 'vitest';
import type { Clip, Project } from '../api/types';
import { patternLevels, songShape } from './songShape';

const clip = (o: Partial<Clip>): Clip => ({ id: 1, track: 0, start: 0, len: 4, offset: 0, kind: 'audio', ref: 1, muted: false, gain: 0, fadeIn: 0, fadeOut: 0, pan: 0, norm: false, rev: false, ...o });
const song = (clips: Clip[], more: Partial<Project> = {}) => ({ bpm: 120, clips, patterns: [], comps: [], tracks: [0, 1, 2].map(() => ({ muted: false, solo: false })), ...more }) as unknown as Project;
const loud = () => 0.5;
const r = (a: Float32Array) => [...a].map(x => +x.toFixed(2));

describe('songShape', () => {
  it('is loud where something plays and flat where nothing does', () => {
    expect(r(songShape(song([clip({ start: 4, len: 4 })]), 16, 4, loud))).toEqual([0, 1, 0, 0]);
  });
  it('more at once is louder, and the loudest slice fills it', () => {
    const s = songShape(song([clip({ len: 8 }), clip({ id: 2, track: 1, start: 4, len: 4 })]), 8, 2, loud);
    expect(s[1]).toBe(1); expect(s[0]).toBeCloseTo(Math.SQRT1_2, 5);
  });
  it('reads the part of the recording the clip plays, in seconds of the recording', () => {
    const asked: number[][] = [];
    songShape(song([clip({ start: 8, len: 4, offset: 2 })]), 12, 3, (_, a, b) => { asked.push([a, b]); return 1; });
    expect(asked).toEqual([[1, 3]]); // 120 bpm: beat 2..6 of the recording
    asked.length = 0;
    songShape(song([clip({ len: 4, stretch: 2 })]), 4, 1, (_, a, b) => { asked.push([a, b]); return 1; });
    expect(asked).toEqual([[0, 1]]); // twice as slow: half the recording
  });
  it('leaves out what is not heard: muted clips and tracks, tracks beside a soloed one, automation', () => {
    expect(r(songShape(song([clip({ muted: true })]), 4, 1, loud))).toEqual([0]);
    expect(r(songShape(song([clip({ kind: 'auto' })]), 4, 1, loud))).toEqual([0]);
    const tracks = [{ muted: false, solo: false }, { muted: false, solo: true }] as Project['tracks'];
    expect(r(songShape(song([clip({}), clip({ id: 2, track: 1, start: 4 })], { tracks }), 8, 2, loud))).toEqual([0, 1]);
  });
  it('a pattern clip goes round its pattern', () => {
    const patterns = [{ id: 7, len: 4, notes: [{ ch: 1, step: 0, len: 1 }] }] as unknown as Project['patterns'];
    const s = r(songShape(song([clip({ kind: 'pat', ref: 7, len: 8 })], { patterns }), 8, 8, loud));
    expect(s[0]).toBe(1); expect(s[4]).toBe(1); expect(s.filter(x => x > 0)).toHaveLength(2);
  });
  it('a take group plays the take chosen for each part, and silence between them', () => {
    const comps = [{ id: 9, name: '', xfade: 0, takes: [{ id: 1, name: '', ref: 11, start: 0, len: 12, offset: 0 }, { id: 2, name: '', ref: 12, start: 0, len: 12, offset: 0 }], regions: [{ take: 1, from: 0, to: 4 }, { take: 2, from: 8, to: 12 }] }];
    expect(r(songShape(song([clip({ kind: 'comp', ref: 9, len: 12 })], { comps }), 12, 3, ref => (ref === 11 ? 0.5 : 1)))).toEqual([0.5, 0, 1]);
  });
  it('a waveform that is not in yet, a missing track and an empty song draw nothing', () => {
    expect(r(songShape(song([clip({})]), 4, 2, () => null))).toEqual([0, 0]);
    expect(r(songShape(song([clip({ track: 40 })]), 4, 1, loud))).toEqual([0]);
    expect(r(songShape(song([]), 4, 2, loud))).toEqual([0, 0]);
    expect(songShape(song([]), 4, 0, loud)).toHaveLength(0);
  });
});

it('patternLevels: a hit falls off while a held note goes on; muted and slide notes are silent', () => {
  const l = patternLevels({ len: 2, notes: [{ ch: 1, step: 2, len: 4, v: 1 }, { ch: 1, step: 7, len: 1, muted: true }, { ch: 1, step: 0, len: 1, slide: true }] });
  expect(l).toHaveLength(8);
  expect(l[0]).toBe(0); expect(l[7]).toBe(0);
  expect(l[2]).toBeGreaterThan(l[3]); expect(l[5]).toBeGreaterThan(0.1);
});
