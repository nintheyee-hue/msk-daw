// @vitest-environment jsdom
// The pointer-drag helpers every control and canvas view uses, on a real (jsdom) window and root.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dblCheck, dragCursor, fineMul, knobDblPress, lockDrag, lowestTop, moveWindow, panDrag, resetDblCheck, resetKnobClick, setPointerLock, setPointerWarp, track, trackFrame } from './drag';

const root = document.documentElement;
const fire = (type: string, init: PointerEventInit = {}) => window.dispatchEvent(new PointerEvent(type, { bubbles: true, ...init }));
afterEach(() => { fire('pointerup'); dragCursor(null); });

describe('drag cursor', () => {
  const over = (el: Element) => el.dispatchEvent(new PointerEvent('pointermove', { bubbles: true }));
  const pair = () => {
    const a = document.createElement('canvas'), b = document.createElement('div');
    a.style.cursor = 'grab';
    document.body.append(a, b);
    return { a, b, done: () => { a.remove(); b.remove(); } };
  };
  it('wins over the cursor of whatever the pointer is on, and gives each one its own back', () => {
    const { a, b, done } = pair();
    dragCursor('grabbing');
    expect(root.classList.contains('dragcur')).toBe(true);
    over(a);
    expect(a.style.cursor).toBe('grabbing');
    over(b);
    expect([a.style.cursor, b.style.cursor]).toEqual(['grab', 'grabbing']);
    dragCursor(null);
    expect([a.style.cursor, b.style.cursor]).toEqual(['grab', '']);
    expect(root.classList.contains('dragcur')).toBe(false);
    over(a);
    expect(a.style.cursor).toBe('grab');
    done();
  });
  it('a cursor the view sets during the drag is hidden by the drag and kept after it', () => {
    const { a, done } = pair();
    dragCursor('grabbing');
    over(a);
    a.style.cursor = 'copy';
    over(a);
    expect(a.style.cursor).toBe('grabbing');
    dragCursor('ew-resize');
    over(a);
    expect(a.style.cursor).toBe('ew-resize');
    dragCursor(null);
    expect(a.style.cursor).toBe('copy');
    done();
  });
  it('restyles nothing but that element: no style lands on the page itself', () => {
    const { a, done } = pair();
    dragCursor('grabbing');
    over(a);
    expect(root.getAttribute('style') ?? '').toBe('');
    dragCursor(null);
    done();
  });
  it('leaves the cursor alone for a drag that names none', () => {
    track(() => {});
    expect(root.classList.contains('dragcur')).toBe(false);
  });
});

describe('track', () => {
  it('follows moves until the release, then stops listening and releases the cursor', () => {
    const move = vi.fn(), up = vi.fn();
    track(move, up, 'grabbing');
    expect(root.classList.contains('dragcur')).toBe(true);
    fire('pointermove', { clientX: 5 });
    fire('pointerup');
    fire('pointermove', { clientX: 9 });
    expect(move).toHaveBeenCalledOnce();
    expect(up).toHaveBeenCalledOnce();
    expect(root.classList.contains('dragcur')).toBe(false);
  });
  it('a cancelled pointer ends it too, once', () => {
    const up = vi.fn();
    track(() => {}, up, 'grabbing');
    fire('pointercancel');
    fire('pointerup');
    expect(up).toHaveBeenCalledOnce();
    expect(root.classList.contains('dragcur')).toBe(false);
  });
});

describe('trackFrame', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] }));
  afterEach(() => vi.useRealTimers());
  it('coalesces the moves of one frame to the last one, and flushes it before the release', () => {
    const seen: number[] = [];
    const up = vi.fn(() => seen.push(-1));
    trackFrame(e => seen.push(e.clientX), up);
    fire('pointermove', { clientX: 1 }); fire('pointermove', { clientX: 2 }); fire('pointermove', { clientX: 3 });
    vi.advanceTimersToNextFrame();
    fire('pointermove', { clientX: 4 }); fire('pointermove', { clientX: 5 });
    fire('pointerup');
    vi.advanceTimersToNextFrame(); // the cancelled frame does not run the move again
    expect(seen).toEqual([3, 5, -1]);
  });
});

describe('panDrag (middle button)', () => {
  it('takes only the middle button, and pans opposite to the pointer', () => {
    const set = vi.fn();
    expect(panDrag(new PointerEvent('pointerdown', { button: 0 }), () => ({ x: 0, y: 0 }), set)).toBe(false);
    expect(panDrag(new PointerEvent('pointerdown', { button: 1, clientX: 100, clientY: 100 }), () => ({ x: 50, y: 20 }), set)).toBe(true);
    fire('pointermove', { clientX: 90, clientY: 130 });
    expect(set).toHaveBeenLastCalledWith(60, -10);
  });
});

describe('double click (dblCheck)', () => {
  let now = 0;
  const down = (x: number, y: number) => {
    const e = new PointerEvent('pointerdown', { bubbles: true, clientX: x, clientY: y });
    Object.defineProperty(e, 'timeStamp', { value: now });
    window.dispatchEvent(e);
  };
  beforeEach(() => { now = 1000; vi.spyOn(performance, 'now').mockImplementation(() => now); resetDblCheck(); });
  afterEach(() => vi.restoreAllMocks());

  it('is two presses on the same key in the same place within 320 ms', () => {
    down(10, 10); expect(dblCheck('a')).toBe(false);
    now += 200; down(11, 12); expect(dblCheck('a')).toBe(true);
    // a third press starts over
    now += 100; down(11, 12); expect(dblCheck('a')).toBe(false);
  });
  it('is not a slow second press, nor a press on another key', () => {
    down(10, 10); dblCheck('a');
    now += 400; down(10, 10); expect(dblCheck('a')).toBe(false);
    now += 100; down(10, 10); expect(dblCheck('b')).toBe(false);
  });
  it('counts from press to press, however long the first one keeps the app busy', () => {
    down(10, 10); expect(dblCheck('a')).toBe(false);
    // pressed again after 200 ms, handled only once what the first press opened was drawn
    now += 200; down(10, 10); now += 500;
    expect(dblCheck('a')).toBe(true);
    // two slow presses handled back to back are still two clicks
    now += 1000; down(10, 10); expect(dblCheck('a')).toBe(false);
    now += 600; down(10, 10); expect(dblCheck('a')).toBe(false);
  });
  it('is not a grab right after a drag: the first press moved', () => {
    down(10, 10); expect(dblCheck('knob')).toBe(false);
    fire('pointermove', { clientX: 10, clientY: 40, buttons: 1 });
    now += 150; down(10, 40); expect(dblCheck('knob')).toBe(false);
  });
  it('is not two presses apart from each other (two controls sharing a key)', () => {
    down(10, 10); dblCheck('nfGain');
    now += 150; down(90, 10); expect(dblCheck('nfGain')).toBe(false);
  });
  it('ignores hover moves between the presses (no button held)', () => {
    down(10, 10); dblCheck('a');
    fire('pointermove', { clientX: 12, clientY: 11, buttons: 0 });
    now += 150; down(12, 11); expect(dblCheck('a')).toBe(true);
  });
  it('fine adjust is Ctrl (FL) or Shift', () => {
    expect(fineMul({ shiftKey: false, ctrlKey: false, metaKey: false })).toBe(1);
    expect(fineMul({ shiftKey: false, ctrlKey: true, metaKey: false })).toBe(0.2);
    expect(fineMul({ shiftKey: true, ctrlKey: false, metaKey: false })).toBe(0.2);
  });
});

describe('a locked drag (the pointer hidden and held where it pressed)', () => {
  let lockEl: Element | null = null;
  const el = document.createElement('div');
  /** `el` grants the lock at once; `exitPointerLock` gives it back and says so. */
  const grant = () => {
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => lockEl });
    Object.defineProperty(el, 'requestPointerLock', { configurable: true, value: () => { lockEl = el; } });
    document.exitPointerLock = () => { lockEl = null; document.dispatchEvent(new Event('pointerlockchange')); };
  };
  const down = () => new PointerEvent('pointerdown', { clientX: 100, clientY: 100 });
  beforeEach(() => { lockEl = null; resetKnobClick(); });
  afterEach(() => {
    fire('pointerup');
    delete (document as { pointerLockElement?: unknown }).pointerLockElement;
    delete (el as { requestPointerLock?: unknown }).requestPointerLock;
    setPointerWarp(null); setPointerLock(true);
  });

  it('reports the hand\'s movement on both axes, fine with Ctrl or Shift, and skips the move that enters the lock', () => {
    grant();
    const moves: [number, number][] = [];
    lockDrag(down(), el, (dx, dy) => moves.push([dx, dy]));
    fire('pointermove', { clientX: 100, clientY: 100, movementX: 300, movementY: -200 }); // the lock's own warp
    fire('pointermove', { clientX: 100, clientY: 100, movementX: 10, movementY: -4 });
    fire('pointermove', { clientX: 100, clientY: 100, movementX: 10, movementY: 20, shiftKey: true });
    fire('pointermove', { clientX: 100, clientY: 100, movementX: 0, movementY: 400 }); // a spike no hand makes
    expect(moves).toEqual([[10, -4], [2, 4]]);
  });

  it('puts the pointer on the grip after the release, once the lock is gone', () => {
    grant();
    const warps: [number, number][] = [];
    setPointerWarp((x, y) => warps.push([x, y]));
    lockDrag(down(), el, () => {}, undefined, { land: () => ({ x: 140, y: 60 }) });
    fire('pointermove', { movementX: 1, movementY: 1 });
    fire('pointermove', { movementX: 40, movementY: -40 });
    expect(warps).toEqual([]);
    fire('pointerup');
    expect(lockEl).toBeNull();
    expect(warps).toEqual([[140, 60]]);
  });

  it('leaves the pointer alone when the grip is where it pressed, and when there never was a lock', () => {
    grant();
    const warps: unknown[] = [];
    setPointerWarp((x, y) => warps.push([x, y]));
    lockDrag(down(), el, () => {}, undefined, { land: () => ({ x: 101, y: 100 }) });
    fire('pointermove', { movementX: 1, movementY: 1 });
    fire('pointerup');
    // no lock here: the pointer moved with the drag, it is already on the grip
    setPointerLock(false);
    const moves: [number, number][] = [];
    lockDrag(down(), el, (dx, dy) => moves.push([dx, dy]), undefined, { land: () => ({ x: 300, y: 300 }) });
    fire('pointermove', { clientX: 110, clientY: 95 });
    fire('pointerup');
    expect(lockEl).toBeNull();
    expect(moves).toEqual([[10, -5]]);
    expect(warps).toEqual([]);
  });

  it('counts two still clicks as a double click, and two nudges as two drags', () => {
    grant();
    lockDrag(down(), el, () => {}, undefined, { key: 'vol1' });
    fire('pointerup');
    expect(knobDblPress('vol1')).toBe(true);
    lockDrag(down(), el, () => {}, undefined, { key: 'vol1' });
    fire('pointermove', { movementX: 0, movementY: 1 });
    fire('pointermove', { movementX: 0, movementY: 9 });
    fire('pointerup');
    expect(knobDblPress('vol1')).toBe(false);
  });
});

describe('windows stay above the bottom bar', () => {
  const bar = (top: number, height: number) => {
    const el = document.createElement('div'); el.className = 'botbar';
    el.getBoundingClientRect = () => ({ top, height, left: 0, right: 0, bottom: top + height, width: 100, x: 0, y: top, toJSON: () => '' });
    document.body.append(el); return () => el.remove();
  };
  it('a title bar let go at the very bottom ends above the bar, where it can be grabbed again', () => {
    const gone = bar(window.innerHeight - 68, 68), at: [number, number][] = [], head = document.createElement('div');
    const press = new PointerEvent('pointerdown', { button: 0, clientX: 300, clientY: 100 });
    Object.defineProperty(press, 'target', { value: head });
    moveWindow(press, () => ({ x: 200, y: 90, w: 500 }), (x, y) => at.push([x, y]));
    fire('pointermove', { clientX: 300, clientY: window.innerHeight + 200 }); fire('pointerup');
    expect(at.pop()).toEqual([200, window.innerHeight - 68 - 40]);
    gone();
  });
  it('without the bar (full screen, a window of its own) the whole height is there', () => {
    expect(lowestTop()).toBe(window.innerHeight - 40);
    const gone = bar(0, 0); expect(lowestTop()).toBe(window.innerHeight - 40); gone();
  });
});
