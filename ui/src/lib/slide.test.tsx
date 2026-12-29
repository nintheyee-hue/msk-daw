import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSlide, SLIDE_REST } from './slide';

describe('a thing the app moves many times a second', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const box = () => {
    const el = document.createElement('div'), live = new Set<object>(), seen: string[] = [];
    (el as unknown as { animate: unknown }).animate = (k: { transform: string }[]) => {
      const a = { cancel: () => live.delete(a) };
      live.add(a); seen.push(k[k.length - 1].transform);
      return a;
    };
    return { el, live, seen };
  };

  it('starts where it is put, without an animation', () => {
    const b = box(), s = createSlide(() => b.el);
    s.to('translateY(10%)');
    expect(b.el.style.transform).toBe('translateY(10%)');
    expect(b.live.size).toBe(0);
  });

  it('moves as an animation, one at a time, and leaves the style alone meanwhile', () => {
    const b = box(), s = createSlide(() => b.el);
    s.to('translateY(10%)'); s.to('translateY(11%)'); s.to('translateY(12%)'); s.to('translateY(12%)');
    expect(b.seen).toEqual(['translateY(11%)', 'translateY(12%)']);
    expect(b.live.size).toBe(1);
    expect(b.el.style.transform).toBe('translateY(10%)');
  });

  it('is written into the style once it rests, and no animation is left', () => {
    const b = box(), s = createSlide(() => b.el);
    s.to('translateY(10%)'); s.to('translateY(11%)');
    vi.advanceTimersByTime(SLIDE_REST - 1); s.to('translateY(12%)'); vi.advanceTimersByTime(SLIDE_REST - 1);
    expect(b.live.size).toBe(1);
    vi.advanceTimersByTime(1);
    expect(b.el.style.transform).toBe('translateY(12%)');
    expect(b.live.size).toBe(0);
  });

  it('keeps what the rest gives it', () => {
    const b = box(), s = createSlide(() => b.el);
    s.to('translateX(0px)');
    s.to('translateX(5px) scaleX(1.1)', () => { b.el.style.width = '110px'; return 'translateX(5px)'; });
    expect(b.el.style.width).toBe('');
    vi.advanceTimersByTime(SLIDE_REST);
    expect([b.el.style.width, b.el.style.transform]).toEqual(['110px', 'translateX(5px)']);
  });

  it('moves on from where it rests, also by the same step again', () => {
    const b = box(), s = createSlide(() => b.el);
    let from = 0;
    const by = (y: number) => s.to(`translateY(${y - from}%)`, () => { from = y; b.el.style.top = y + '%'; return 'none'; });
    by(10);
    expect([b.el.style.top, b.el.style.transform]).toEqual(['10%', 'none']);
    by(15); vi.advanceTimersByTime(SLIDE_REST);
    by(20); vi.advanceTimersByTime(SLIDE_REST);
    expect(b.seen).toEqual(['translateY(5%)', 'translateY(5%)']);
    expect([b.el.style.top, b.el.style.transform]).toEqual(['20%', 'none']);
  });

  it('is simply written where there are no animations', () => {
    const el = document.createElement('div'), s = createSlide(() => el);
    s.to('translateX(0px)'); s.to('translateX(5px)');
    expect(el.style.transform).toBe('translateX(5px)');
  });

  it('leaves nothing running when its element goes', () => {
    const b = box(), s = createSlide(() => b.el);
    s.to('translateY(1%)'); s.to('translateY(2%)'); s.stop();
    vi.advanceTimersByTime(SLIDE_REST * 2);
    expect(b.live.size).toBe(0);
    expect(b.el.style.transform).toBe('translateY(1%)');
  });
});
