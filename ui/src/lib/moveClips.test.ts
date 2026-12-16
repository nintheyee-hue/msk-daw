import { describe, expect, it } from 'vitest';
import type { Clip } from '../api/types';
import { moveClips } from './clipOps';

const clip = (p: Partial<Clip> = {}): Clip => ({ id: 1, track: 0, start: 4, len: 3, offset: 0, kind: 'audio', ref: 9, muted: false, gain: 0, fadeIn: 0, fadeOut: 0, pan: 0, norm: false, rev: false, ...p });
// track 0 plays on insert 5 (the vocal's effects), track 1 on insert 6, track 2 on the Master
const tracks = [{ insert: 5 }, { insert: 6 }, { insert: 0 }];

describe('moveClips', () => {
  it('a recorded vocal moved to another track plays on that track\'s insert, not the one it left', () => {
    const [m] = moveClips([clip({ insert: 5 })], 0, 1, tracks);
    expect(m.track).toBe(1);
    expect(m.insert ?? null).toBeNull();
  });

  it('a clip routed to an insert of its own keeps it on any track (FL: the sample\'s mixer track)', () => {
    const [m] = moveClips([clip({ insert: 9 })], 0, 2, tracks);
    expect(m.track).toBe(2);
    expect(m.insert).toBe(9);
  });

  it('moving along the same track changes nothing but the start', () => {
    const [m] = moveClips([clip({ insert: 5 })], 2, 0, tracks);
    expect(m).toMatchObject({ start: 6, track: 0, insert: 5 });
  });

  it('a clip without an insert of its own stays without one', () => {
    const [m] = moveClips([clip()], 0, 1, tracks);
    expect(m.insert ?? null).toBeNull();
  });
});
