import { describe, expect, it } from 'vitest';
import { lockedStepOk } from './drag';

describe('lockedStepOk', () => {
  it('takes small moves at any pace', () => {
    expect(lockedStepOk(0, -10, 0)).toBe(true);
    expect(lockedStepOk(3, 24, 0)).toBe(true);
  });
  it('drops a sudden jump from a slow drag (the fader-to-max glitch)', () => {
    expect(lockedStepOk(0, -60, 2)).toBe(false);
    expect(lockedStepOk(45, 0, 5)).toBe(false);
  });
  it('lets a drag that speeds up keep going', () => {
    let pace = 0;
    for (const dy of [8, 20, 40, 70]) {
      expect(lockedStepOk(0, dy, pace)).toBe(true);
      pace = pace * 0.5 + dy * 0.5;
    }
  });
  it('never takes a move past the hard limit', () => {
    expect(lockedStepOk(0, 200, 100)).toBe(false);
  });
});
