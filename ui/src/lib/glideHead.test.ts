import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHead } from './glideHead';

let now = 0;
beforeEach(() => { now = 0; vi.spyOn(performance, 'now').mockImplementation(() => now); });
afterEach(() => vi.restoreAllMocks());
const el = () => {
  const runs: { from: string; to: string; cancel: ReturnType<typeof vi.fn> }[] = [];
  const e = { style: { transform: '' }, animate: vi.fn((k: { transform: string }[]) => { const a = { from: k[0].transform, to: k[1].transform, cancel: vi.fn() }; runs.push(a); return a; }) };
  return { e: e as unknown as HTMLElement, runs, style: e.style };
};

describe('the playhead line', () => {
  it('runs by itself while the song plays on: one animation for many updates', () => {
    const { e, runs } = el(), h = createHead(() => [e]);
    for (let i = 0; i < 200; i++) { h.at(100 + now * 0.05 + (i % 2) * 0.3, 0.05); now += 16; }
    expect(runs).toHaveLength(1);
    expect(runs[0].from).toBe('translateX(100.00px)');
  });
  it('is put right after a loop jump, a tempo or zoom change, and before the animation runs out', () => {
    const { e, runs } = el(), h = createHead(() => [e]);
    h.at(100, 0.05); now += 16;
    h.at(20, 0.05); expect(runs).toHaveLength(2); expect(runs[0].cancel).toHaveBeenCalled();
    now += 16; h.at(20.8, 0.1); expect(runs).toHaveLength(3);
    now += 25_000; h.at(20.8 + 2500, 0.1); expect(runs).toHaveLength(4);
  });
  it('stands where it is told once the song stops', () => {
    const { e, runs, style } = el(), h = createHead(() => [e]);
    h.at(100, 0.05); now += 500; h.at(125, 0);
    expect(runs[0].cancel).toHaveBeenCalled();
    expect(style.transform).toBe('translateX(125.00px)');
  });
  it('stands during a count-in and when the engine stalls, instead of creeping on', () => {
    const { e, runs, style } = el(), h = createHead(() => [e]);
    h.at(0, 0); for (let i = 0; i < 20; i++) { now += 16; h.at(0, 0.05); }
    expect(runs).toHaveLength(0);
    now += 16; h.at(0.8, 0.05); expect(runs).toHaveLength(1);
    for (let i = 0; i < 10; i++) { now += 16; h.at(0.8, 0.05); }
    expect(runs.at(-1)!.cancel).toHaveBeenCalled(); expect(style.transform).toBe('translateX(0.80px)');
  });
  it('two lines keep their own offset', () => {
    const a = el(), b = el(), h = createHead(() => [a.e, b.e], [0, -48]);
    h.at(100, 0.05);
    expect([a.runs[0].from, b.runs[0].from]).toEqual(['translateX(100.00px)', 'translateX(52.00px)']);
  });
  it('without animations it writes the position', () => {
    const e = { style: { transform: '' } } as unknown as HTMLElement, h = createHead(() => [e]);
    h.at(10, 0.05); h.at(11.5, 0.05);
    expect(e.style.transform).toBe('translateX(11.50px)');
  });
});
