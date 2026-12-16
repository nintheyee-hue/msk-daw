import { describe, expect, it } from 'vitest';
import type { Clip } from '../api/types';
import { moveClips } from './clipOps';

const clip = (o: Partial<Clip>): Clip => ({ id: 1, kind: 'audio', ref: 1, track: 2, start: 0, len: 4, offset: 0, ...o } as Clip);

describe('moveClips', () => {
  // FL: an audio clip keeps its mixer insert on whichever Playlist track it sits, so a
  // recorded vocal dragged to another track keeps playing through its effects
  it('a vocal moved to another track keeps its insert and effects', () => {
    const [m] = moveClips([clip({ kind: 'comp', insert: 3 })], 2, 1);
    expect(m.insert).toBe(3);
    expect(m.track).toBe(3);
    expect(m.start).toBe(2);
  });
  it('a clip without its own insert stays without one', () => {
    expect(moveClips([clip({})], 0, 2)[0].insert).toBeUndefined();
  });
});

describe('moveClips onto another track', () => {
  const tracks = [{ insert: 1 }, { insert: 2 }, { insert: 3 }, { insert: 5 }] as never;
  it('a vocal playing through its track insert keeps that insert on the new track', () => {
    const [m] = moveClips([clip({ track: 1 })], 0, 2, tracks);
    expect(m.track).toBe(3);
    expect(m.insert).toBe(2);
  });
  it('sliding in time on the same track pins nothing', () => {
    expect(moveClips([clip({ track: 1 })], 4, 0, tracks)[0].insert).toBeUndefined();
  });
  it('a pattern clip still follows the track', () => {
    expect(moveClips([clip({ kind: 'pat', track: 1 })], 0, 2, tracks)[0].insert).toBeUndefined();
  });
});
