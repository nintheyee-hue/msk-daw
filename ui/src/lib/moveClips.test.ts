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
