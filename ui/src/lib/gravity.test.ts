import { describe, expect, it } from 'vitest';
import { hitsToNotes, hitVelocity, newWorld, stepWorld, WORLD_H, type Line, type Spout } from './gravity';

const run = (secs: number, lines: Line[], spouts: Spout[], bpm = 120, every = 1) => {
  const w = newWorld(), hits = [];
  for (let i = 0; i < secs * 60; i++) hits.push(...stepWorld(w, 1 / 60, lines, spouts, bpm, every));
  return { w, hits };
};
const flat = (id: number, ch: number, y: number, x1 = 300, x2 = 700): Line => ({ id, ch, x1, y1: y, x2, y2: y });

describe('Gravity', () => {
  it('drops a ball on every beat from each spout that is on, and never from one that is off', () => {
    const { hits } = run(1.7, [flat(1, 7, 400)], [{ id: 1, x: 500, on: true }, { id: 2, x: 100, on: false }]);
    // 120 bpm: balls at 0, .5 and 1 s each fall the same 391 units (0.68 s) before their first hit,
    // and the first ball's bounce comes back at 1.74 s: three hits, half a second apart
    expect(hits.length).toBe(3);
    expect(hits[1].t - hits[0].t).toBeCloseTo(0.5, 2);
    expect(hits[2].t - hits[1].t).toBeCloseTo(0.5, 2);
    expect(hits.every(h => h.line.ch === 7)).toBe(true);
  });
  it('is the same every run (the take you hear is the take you get)', () => {
    const lines = [flat(1, 1, 300, 380, 620), { id: 2, ch: 2, x1: 420, y1: 480, x2: 700, y2: 440 }];
    const a = run(3, lines, [{ id: 1, x: 480, on: true }]).hits.map(h => [h.line.id, h.t.toFixed(5)]);
    const b = run(3, lines, [{ id: 1, x: 480, on: true }]).hits.map(h => [h.line.id, h.t.toFixed(5)]);
    expect(a).toEqual(b);
  });
  it('bounces a ball off a tilted line towards the low side', () => {
    const w = newWorld();
    const tilt: Line = { id: 1, ch: 1, x1: 300, y1: 300, x2: 700, y2: 380 }; // falls to the right
    for (let i = 0; i < 40; i++) stepWorld(w, 1 / 60, [tilt], [{ id: 1, x: 500, on: true }], 120, 100);
    expect(w.balls[0].vx).toBeGreaterThan(0);
  });
  it('lets balls go once they leave the world, so it never fills up', () => {
    const { w } = run(6, [], [{ id: 1, x: 500, on: true }], 240, 0.5);
    expect(w.balls.every(b => b.y < WORLD_H + 40)).toBe(true);
    expect(w.balls.length).toBeLessThan(12);
  });
  it('plays harder for a faster hit, never silently', () => {
    expect(hitVelocity(10)).toBe(0.35);
    expect(hitVelocity(450)).toBe(0.5);
    expect(hitVelocity(5000)).toBe(1);
  });
  it('turns a take into steps: on the grid or where they fell, looping past the end, the louder of two on one step', () => {
    const hits = [
      { ch: 1, beat: 4.02, speed: 300 }, // step 0.08 → 0 on the grid
      { ch: 1, beat: 4.0, speed: 900 }, // same step, louder: wins
      { ch: 2, beat: 5.26, speed: 500 }, // step 5.04
      { ch: 2, beat: 8.5, speed: 500 }, // one bar from beat 4 → step 18 wraps to 2
      { ch: 3, beat: 3.9, speed: 500 }, // before the take: dropped
    ];
    expect(hitsToNotes(hits, 4, 1, true)).toEqual([
      { ch: 1, step: 0, len: 1, v: 1 }, { ch: 2, step: 2, len: 1, v: 0.56 }, { ch: 2, step: 5, len: 1, v: 0.56 },
    ]);
    expect(hitsToNotes(hits, 4, 1, false).find(n => n.ch === 2 && n.step > 4)?.step).toBeCloseTo(5.04);
  });
});
