import { beforeEach, describe, expect, it } from 'vitest';
import { FOLLOW_SETTLE_MS, FollowHold, followPaused, toggleFollow } from './follow';
import { sync as flush } from '../lib/reactive';
import { setU, U } from './ui';

const set = (k: 'follow' | 'playing', v: boolean) => { setU(k, v); flush(); };
const later = 1000 + FOLLOW_SETTLE_MS;

describe('following the playhead', () => {
  beforeEach(() => { set('follow', true); set('playing', true); });

  it('goes on by itself after a scroll or zoom that keeps the playhead in view', () => {
    const h = new FollowHold();
    expect(h.follows(1000, true)).toBe(true);
    h.moved(1000);
    expect(h.follows(1100, true)).toBe(false); // still moving: it does not pull against the hand
    expect(h.follows(later, true)).toBe(true);
    flush();
    expect(followPaused()).toBe(false);
  });

  it('waits once the view is away from the playhead, says so, and goes on when the playhead comes into view', () => {
    const h = new FollowHold();
    h.moved(1000);
    expect(h.follows(later, false)).toBe(false);
    flush();
    expect(followPaused()).toBe(true);
    expect(h.follows(later + 5000, false)).toBe(false);
    expect(h.follows(later + 6000, true)).toBe(true);
    flush();
    expect(followPaused()).toBe(false);
  });

  it('catches up on a click while it waits, and only then turns off', () => {
    const h = new FollowHold();
    h.moved(1000); h.follows(later, false); flush();
    toggleFollow(); flush();
    expect(U.follow).toBe(true);
    expect(h.follows(later + 1, false)).toBe(true);
    toggleFollow(); flush();
    expect(U.follow).toBe(false);
    toggleFollow(); flush();
    expect(U.follow).toBe(true);
  });

  it('keeps the Piano roll where it was put, also when the loop brings the playhead back', () => {
    const h = new FollowHold(true);
    h.moved(1000);
    expect(h.follows(later, true)).toBe(false);
    flush();
    expect(followPaused()).toBe(true);
    h.release(); flush();
    expect(followPaused()).toBe(false);
    expect(h.follows(later, false)).toBe(true);
  });

  it('is not held by a scroll while nothing plays or while it is off', () => {
    const h = new FollowHold();
    set('playing', false); h.moved(1000);
    expect(h.follows(1001, false)).toBe(true);
    set('playing', true); set('follow', false); h.moved(1000);
    expect(h.follows(1001, false)).toBe(true);
  });
});
