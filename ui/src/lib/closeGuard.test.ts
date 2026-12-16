import { describe, expect, it } from 'vitest';
import { closeGuard, PENDING_MS, STUCK_MS, type GuardResult } from './closeGuard';

function rig(results: (GuardResult | 'hang')[], asking = false) {
  let t = 0, closed = 0, stuck = 0, calls = 0;
  const h = closeGuard({
    guard: () => { const r = results[calls++] ?? true; return r === 'hang' ? new Promise(() => {}) : Promise.resolve(r); },
    asking: () => asking,
    stuck: () => { stuck++; },
    now: () => t,
  });
  const destroy = async () => { closed++; };
  return { x: () => h(destroy), at: (v: number) => { t = v; }, get closed() { return closed; }, get stuck() { return stuck; }, get calls() { return calls; } };
}

describe('closeGuard', () => {
  it('closes when the guard says so', async () => {
    const r = rig([true]); await r.x(); expect(r.closed).toBe(1);
  });
  it('stays open when the user cancels, and asks again next time', async () => {
    const r = rig([false, false]); await r.x(); await r.x();
    expect(r.closed).toBe(0); expect(r.calls).toBe(2);
  });
  it('a second X after a close that could not finish closes anyway', async () => {
    const r = rig(['stuck']); await r.x();
    expect(r.closed).toBe(0); expect(r.stuck).toBe(1);
    r.at(STUCK_MS - 1); await r.x(); expect(r.closed).toBe(1);
  });
  it('a long time after a stuck close, X asks again', async () => {
    const r = rig(['stuck', false]); await r.x(); r.at(STUCK_MS + 1); await r.x();
    expect(r.closed).toBe(0); expect(r.calls).toBe(2);
  });
  it('a second X while the close hangs closes (no question on screen)', async () => {
    const r = rig(['hang']); void r.x();
    r.at(PENDING_MS - 1); await r.x(); expect(r.closed).toBe(0); // a quick double click is not insisting
    r.at(PENDING_MS); await r.x(); expect(r.closed).toBe(1);
    expect(r.calls).toBe(1);
  });
  it('never overrides the unsaved-changes question', async () => {
    const r = rig(['hang'], true); void r.x(); r.at(60_000); await r.x();
    expect(r.closed).toBe(0);
  });
  it('a guard that throws counts as stuck', async () => {
    let n = 0, closed = 0;
    const h = closeGuard({ guard: async () => { n++; throw new Error('x'); }, asking: () => false, stuck: () => {}, now: () => 0 });
    await h(async () => { closed++; }); expect(closed).toBe(0);
    await h(async () => { closed++; }); expect(closed).toBe(1); expect(n).toBe(1);
  });
});
