import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGlide, ease, isNotch } from './glide';

let now = 0, queue: ((t: number) => void)[] = [];
beforeEach(() => {
  now = 0; queue = [];
  vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => queue.push(f));
  vi.stubGlobal('cancelAnimationFrame', () => { queue = []; });
  vi.spyOn(performance, 'now').mockImplementation(() => now);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const frame = (ms: number) => { now += ms; const q = queue; queue = []; for (const f of q) f(now); };

describe('glide', () => {
  /** Frames of `ms` until the view stands at 100. */
  const travel = (ms: number) => {
    let x = 0; const at: number[] = [], g = createGlide();
    g.run(k => { x = ease(x, 100, k, 0.5); at.push(x); return x !== 100; });
    for (let i = 0; i < 200 && g.active; i++) frame(ms);
    return { at, ms: at.length * ms, active: g.active };
  };
  it('ends exactly at the goal, soon, never past it and never backwards', () => {
    const r = travel(16.7);
    expect(r.at.at(-1)).toBe(100);
    expect(r.active).toBe(false);
    expect(r.ms).toBeLessThan(260);
    r.at.reduce((a, b) => { expect(b).toBeGreaterThan(a); return b; }, 0);
  });
  it('starts moving on the first frame, by a good part of the way', () => {
    expect(travel(16.7).at[0]).toBeGreaterThan(25);
  });
  it('takes as long on a slow computer as on a fast one', () => {
    expect(Math.abs(travel(50).ms - travel(8.3).ms)).toBeLessThan(80);
  });
  it('a new step takes over from the one that runs, and stop ends it', () => {
    const g = createGlide(), a = vi.fn(() => true), b = vi.fn(() => true);
    g.run(a); frame(16); g.run(b); frame(16); frame(16);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(2);
    g.stop(); frame(16);
    expect(b).toHaveBeenCalledTimes(2);
    expect(g.active).toBe(false);
  });
});

it('a wheel notch glides, a touchpad moves as it is', () => {
  expect(isNotch({ deltaMode: 0, deltaX: 0, deltaY: 100 })).toBe(true);
  expect(isNotch({ deltaMode: 1, deltaX: 0, deltaY: -3 })).toBe(true);
  expect(isNotch({ deltaMode: 0, deltaX: 0, deltaY: -7 })).toBe(false);
});
