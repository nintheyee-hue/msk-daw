import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush } from 'solid-js';
import { calm, edges, settled } from './calm';
import { createDetachedRoot, createSignal } from './reactive';

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(10_000); });
afterEach(() => vi.useRealTimers());
const rig = (make: typeof calm) => createDetachedRoot(dispose => { const [v, set] = createSignal(0); return { out: make(v, 100), put: (n: number) => { set(n); flush(); }, dispose }; });
const wait = (ms: number) => { vi.advanceTimersByTime(ms); flush(); };

describe('values that keep changing', () => {
  it('calm: the first change at once, then at most one per interval, and always the last one', () => {
    const r = rig(calm);
    wait(200); r.put(1); flush(); expect(r.out()).toBe(1);
    for (let i = 2; i < 9; i++) { r.put(i); wait(10); }
    expect(r.out()).toBe(1);
    wait(100); expect(r.out()).toBe(8);
    r.dispose();
  });
  it('edges: a single change at once, and of a drag only its first and last step', () => {
    const r = rig(edges);
    r.put(1); flush(); expect(r.out()).toBe(1);
    wait(200); expect(r.out()).toBe(1);
    r.put(2); flush(); expect(r.out()).toBe(2);
    for (let i = 3; i < 40; i++) { wait(50); r.put(i); flush(); expect(r.out()).toBe(2); }
    wait(100); expect(r.out()).toBe(39);
    r.put(40); flush(); expect(r.out()).toBe(40);
    r.put(41); r.dispose(); wait(500); expect(r.out()).toBe(40);
  });
  it('settled: nothing while it changes, the last value once it stops', () => {
    const r = rig(settled);
    for (let i = 1; i < 40; i++) { r.put(i); wait(50); }
    expect(r.out()).toBe(0);
    wait(100); expect(r.out()).toBe(39);
    r.put(40); r.dispose(); wait(500); expect(r.out()).toBe(39);
  });
});
