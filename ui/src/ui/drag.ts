// Pointer drag helper: window-level move/up listeners plus a forced cursor while dragging.
import { clamp } from '../lib/format';
import { edgeSpeed } from '../lib/viewNav';

/**
 * Force `cursor` on the whole page until `null`: a drag shows its own cursor (a closed hand while
 * something is held) even over elements that set their own, such as a canvas showing `grab` on hover.
 * It goes on the one element under the pointer and moves along with it. A rule for the whole page
 * (`html.dragcur *`) restyled every element at each press and release: a pause of 130 ms on a slow
 * computer before anything moved. The `dragcur` class only says that a drag shows its cursor.
 */
export function dragCursor(cursor: string | null) {
  const root = document.documentElement;
  if (cursor) {
    if (!dragCur) window.addEventListener('pointermove', cursorFollows, true);
    dragCur = cursor;
    root.classList.add('dragcur');
    wear(under());
  } else if (dragCur) {
    dragCur = null;
    window.removeEventListener('pointermove', cursorFollows, true);
    root.classList.remove('dragcur');
    wear(null);
  }
}
let dragCur: string | null = null;
/** The element that shows the drag's cursor, that cursor, and the inline one it had of its own. */
let worn: { el: HTMLElement | SVGElement; put: string; own: string } | null = null;
const cursorFollows = (e: Event) => wear(e.target as Element | null);
/** The element the pointer is on (its last event may be a while ago). */
function under(): Element | null {
  try { return [...document.querySelectorAll(':hover')].pop() ?? null; } catch { return null; }
}
function wear(target: Element | null) {
  const el = target && 'style' in target ? target as HTMLElement | SVGElement : null;
  // a view may set its own cursor on the element meanwhile: that one is what it gets back
  const kept = !!worn && worn.el.style.cursor === worn.put;
  if (kept && worn!.el === el && worn!.put === dragCur) return;
  if (worn && kept) { worn.el.style.removeProperty('cursor'); if (worn.own) worn.el.style.cursor = worn.own; }
  worn = null;
  if (!el || !dragCur) return;
  worn = { el, put: dragCur, own: el.style.cursor };
  el.style.setProperty('cursor', dragCur, 'important');
}

export function track(move: (e: PointerEvent) => void, up?: ((e: PointerEvent) => void) | null, cursor?: string) {
  const u = (ev: PointerEvent) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', u);
    window.removeEventListener('pointercancel', u);
    if (cursor) dragCursor(null);
    up?.(ev);
  };
  if (cursor) dragCursor(cursor);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', u);
  window.addEventListener('pointercancel', u);
}

/** The bottom bar's height (`.botbar` in bars.css), for places set before the bar is drawn. */
export const BAR_H = 68;
/**
 * The lowest a window's top may go: `title` px of it stay in reach above the bottom bar, which lies in
 * front of every window (let go lower, its title bar was behind the bar and could not be grabbed again).
 */
export function lowestTop(title = 40): number {
  const bar = document.querySelector('.botbar')?.getBoundingClientRect();
  return Math.max(0, (bar && bar.height > 0 ? Math.min(bar.top, window.innerHeight) : window.innerHeight) - title);
}

/** Move a fixed window by its header. */
export function moveWindow(e: PointerEvent, get: () => { x: number; y: number; w: number }, set: (x: number, y: number) => void) {
  if (e.button !== 0 || (e.target as HTMLElement).closest('button,select,input,.miniknob')) return;
  e.preventDefault();
  const sx = e.clientX, sy = e.clientY, o = { ...get() }, low = lowestTop();
  track(ev => set(clamp(o.x + ev.clientX - sx, 80 - o.w, window.innerWidth - 80), clamp(o.y + ev.clientY - sy, 0, low)), null, 'grabbing');
}

/** How far (px) the pointer may travel between or during the two presses of a double click. */
export const DBL_SLOP = 4;
let lastTap: { k: string; t: number; x: number; y: number } | null = null;
/** Where and when the press being handled went down (recorded in capture, before any view's handler). */
let press: { x: number; y: number; t: number } | null = null;
let watching = false;
/**
 * A double click is two presses in one place. Without this, grabbing a knob again right after a
 * drag (or pressing two controls that share a key) counted as one and reset the value.
 */
function watchPresses() {
  if (watching || typeof window === 'undefined' || !window.addEventListener) return;
  watching = true;
  window.addEventListener('pointerdown', (e: PointerEvent) => { press = { x: e.clientX, y: e.clientY, t: e.timeStamp }; }, true);
  window.addEventListener('pointermove', (e: PointerEvent) => {
    // the first press turned into a drag: the next press starts over
    if (lastTap && e.buttons && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) > DBL_SLOP) lastTap = null;
  }, true);
}
/**
 * True when this is the second press on `key` within 320 ms, at the same spot, with no drag in
 * between (pointerdown-based double click).
 */
export function dblCheck(key: string): boolean {
  watchPresses();
  // the time of the press itself, not of its handling: what the first press opens may keep a slow computer
  // busy for longer than a double click lasts, and the second one waits in line meanwhile
  const at = press ?? { x: 0, y: 0, t: performance.now() }, now = at.t;
  const d = !!lastTap && lastTap.k === key && now - lastTap.t < 320 && Math.hypot(at.x - lastTap.x, at.y - lastTap.y) <= DBL_SLOP;
  lastTap = d ? null : { k: key, t: now, x: at.x, y: at.y };
  return d;
}
watchPresses(); // from page load, so the first double click of a session counts too
/** Test hook: forget the last press. */
export function resetDblCheck() { lastTap = null; press = null; }

/** Drag speed for a continuous control: Ctrl or Shift is fine adjust (FL uses Ctrl; Shift is kept). */
export const fineMul = (e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => (e.shiftKey || e.ctrlKey || e.metaKey ? 0.2 : 1);

/** Full travel of a knob drag (px from one end to the other, before the fine factor). */
export const KNOB_TRAVEL = 150;
/** Largest locked move (px) taken as real in one pointermove; bigger ones are lock glitches. */
const MAX_LOCKED_STEP = 80;
/** A locked move this small is always taken as real (px). */
const CALM_STEP = 24;
/** A locked move may be at most this many times the hand's recent pace; a bigger one is a glitch. */
const STEP_GROWTH = 4;

/** Whether a locked move is one a hand made: a real drag speeds up over a few events, while the
 *  webview's glitches jump from a slow pace straight to tens of px, often several in a row,
 *  and threw a fader to its end on a small drag. `pace`: the recent real move size (px). */
export function lockedStepOk(dx: number, dy: number, pace: number): boolean {
  const m = Math.max(Math.abs(dx), Math.abs(dy));
  return m <= MAX_LOCKED_STEP && m <= Math.max(CALM_STEP, pace * STEP_GROWTH);
}

/** Longest gap (ms) from releasing a knob to pressing it again that still makes a double click. */
const KNOB_DBL_MS = 320;
/** The knob last clicked without turning it (its `knobDrag` key), and when it was released. */
let lastKnobClick: { key: string; t: number } | null = null;
/**
 * Is this left press on the knob `key` the second click of a double click (it then resets the
 * knob instead of dragging)? Only a press the pointer did not move during counts as the first:
 * two quick nudges (or a sideways drag and a press) stay two presses. The drag's pointer lock keeps the pointer still, so a
 * position check (`dblCheck`) cannot tell a nudge from a click; `knobDrag` records the clicks.
 */
export function knobDblPress(key: string): boolean {
  const dbl = !!lastKnobClick && lastKnobClick.key === key && performance.now() - lastKnobClick.t < KNOB_DBL_MS;
  lastKnobClick = null;
  return dbl;
}
/** Test hook: forget the last knob click. */
export function resetKnobClick() { lastKnobClick = null; }

/** Where a locked drag puts the pointer back (client px), or null to leave it where it pressed. */
export type DragLand = () => { x: number; y: number } | null;
/** Puts the system pointer at a client position (the desktop app; a browser cannot). Set by `main.tsx`. */
let warp: ((x: number, y: number) => void) | null = null;
export function setPointerWarp(fn: ((x: number, y: number) => void) | null) { warp = fn; }
/** Pointer lock is used for drags here (off where the webview's lock misbehaves). */
let lockOk = true;
export function setPointerLock(on: boolean) { lockOk = on; }

/**
 * A drag with the pointer hidden and held where it pressed (pointer lock), as FL Studio's
 * controls do it: a long or a fine (Ctrl / Shift) drag never runs the pointer away from the
 * control or into the screen's edge. `move(dx, dy, ev)` gets each event's travel in px (right and
 * down positive), already scaled for fine adjust. After the release the pointer is back where it
 * pressed, or at `land()` for a control whose grip moved with the drag (a fader's cap, an EQ
 * point) where the app can place the pointer. Where the lock is refused, the pointer moves as usual.
 * `key`: the control's name for `knobDblPress`.
 */
export function lockDrag(e: PointerEvent, el: Element, move: (dx: number, dy: number, ev: PointerEvent) => void, end?: () => void, opts: { key?: string; land?: DragLand; cursor?: string } = {}) {
  let lx = e.clientX, ly = e.clientY, done = false, travel = 0, everLocked = false;
  const sx = e.clientX, sy = e.clientY, key = opts.key;
  const doc = el.ownerDocument;
  const release = () => { if (doc.pointerLockElement === el) doc.exitPointerLock(); };
  const off = () => { doc.removeEventListener('pointerlockchange', onLock); doc.removeEventListener('pointerlockerror', off); };
  // the pointer comes back where it pressed when the lock ends: only then can it be put on the grip
  const landNow = () => {
    const at = everLocked ? opts.land?.() : null;
    if (at && warp && Math.hypot(at.x - sx, at.y - sy) > 2) warp(at.x, at.y);
  };
  // the lock is granted asynchronously: one that lands after a quick click is let go at once
  const onLock = () => {
    if (!done) return;
    if (doc.pointerLockElement === el) return release();
    off(); landNow();
  };
  doc.addEventListener('pointerlockchange', onLock);
  doc.addEventListener('pointerlockerror', off);
  try {
    if (!lockOk) off();
    else {
      // raw mouse input (no pointer acceleration): Chromium's Windows lock then reads the mouse
      // itself instead of re-centering the cursor, the source of its movement spikes
      type Lockable = Element & { requestPointerLock?: (o?: { unadjustedMovement?: boolean }) => Promise<void> | void };
      const lock = (o?: { unadjustedMovement?: boolean }) => (el as Lockable).requestPointerLock?.(o);
      const p = lock({ unadjustedMovement: true });
      const fail = () => off();
      if (p && typeof p.then === 'function') p.then(() => { if (done) release(); }, () => {
        // a webview without raw input refuses the option: take the ordinary lock
        if (done) return fail();
        doc.addEventListener('pointerlockchange', onLock); doc.addEventListener('pointerlockerror', off);
        const q = lock();
        if (q && typeof q.then === 'function') q.then(() => { if (done) release(); }, fail);
      });
      else if (!('requestPointerLock' in el)) off();
    }
  } catch { off(); /* no lock: an ordinary drag */ }
  let wasLocked = false, pace = 0;
  track(ev => {
    // locked, the pointer stands still (clientX / clientY do not change) and reports only its
    // movement. Asked per event: the lock is in place before its change event arrives
    const locked = doc.pointerLockElement === el;
    let dx = locked ? ev.movementX : ev.clientX - lx, dy = locked ? ev.movementY : ev.clientY - ly;
    lx = ev.clientX; ly = ev.clientY;
    // Chromium on Windows (WebView2) warps the cursor when the lock engages and reports that
    // warp as the first locked move, and now and then a locked move spikes by hundreds of px:
    // either one threw the control to its end on a tiny drag. Skip the move that enters the lock
    // and any locked move no hand makes in one event.
    if (locked && (!wasLocked || !lockedStepOk(dx, dy, pace))) dx = dy = 0;
    else if (locked) pace = pace * 0.5 + Math.max(Math.abs(dx), Math.abs(dy)) * 0.5;
    wasLocked = locked; everLocked ||= locked;
    // how far the hand moved, any direction (locked: the reported movement; else: from the press)
    travel = locked ? travel + Math.hypot(ev.movementX, ev.movementY) : Math.max(travel, Math.hypot(ev.clientX - sx, ev.clientY - sy));
    if (dx || dy) { const k = fineMul(ev); move(dx * k, dy * k, ev); }
  }, () => {
    done = true;
    // a click (the pointer stayed put) may be the first of a double click (`knobDblPress`)
    if (key != null && travel <= DBL_SLOP) lastKnobClick = { key, t: performance.now() };
    if (doc.pointerLockElement === el) release();
    end?.();
  }, opts.cursor ?? 'ns-resize');
}

/**
 * A knob's drag, as in FL Studio: vertical only (up raises), relative to where the knob was,
 * Ctrl or Shift for fine steps, the pointer hidden and held where it pressed (`lockDrag`).
 * `move(dy)` gets each event's travel in px (positive = up), already scaled for fine adjust.
 */
export function knobDrag(e: PointerEvent, el: Element, move: (dy: number) => void, end?: () => void, key?: string) {
  lockDrag(e, el, (_dx, dy) => { if (dy) move(-dy); }, end, { key });
}

/** `track` with the moves coalesced to one per animation frame (high-rate mice and touchpads send
 * several pointermoves per frame; each one re-applied a whole pattern). The last move is flushed
 * before `up`. */
export function trackFrame(move: (e: PointerEvent) => void, up?: ((e: PointerEvent) => void) | null, cursor?: string) {
  let last: PointerEvent | null = null, raf = 0;
  const run = () => { raf = 0; const e = last; last = null; if (e) move(e); };
  track(e => { last = e; if (!raf) raf = requestAnimationFrame(run); }, e => { if (raf) cancelAnimationFrame(raf); run(); up?.(e); }, cursor);
}

/**
 * Auto-scroll while dragging near the edge of a view. Call `move(e)` from the drag's move
 * handler and `stop()` when it ends. While the pointer sits in an edge zone of `rect()`, every
 * frame `scrollBy(dx, dy)` is called (return false when the view could not scroll any further)
 * and `replay(e)` re-runs the drag with the last pointer event, so what is dragged keeps up
 * with the view. `axes`: which directions scroll.
 */
export function edgeScroller(
  rect: () => { left: number; top: number; right: number; bottom: number },
  scrollBy: (dx: number, dy: number) => boolean,
  replay: (e: PointerEvent) => void,
  axes: { x?: boolean; y?: boolean } = { x: true, y: true },
) {
  let last: PointerEvent | null = null, raf = 0;
  const tick = () => {
    raf = 0;
    const e = last; if (!e) return;
    const r = rect();
    const dx = axes.x ? edgeSpeed(e.clientX, r.left, r.right) : 0, dy = axes.y ? edgeSpeed(e.clientY, r.top, r.bottom) : 0;
    if (!dx && !dy) return;
    if (scrollBy(dx, dy)) { replay(e); raf = requestAnimationFrame(tick); }
  };
  return {
    move(e: PointerEvent) { last = e; if (!raf) raf = requestAnimationFrame(tick); },
    stop() { last = null; if (raf) cancelAnimationFrame(raf); raf = 0; },
  };
}

/**
 * Middle-button pan (FL): call from pointerdown; returns true when it took the event. `at()` is
 * the view's scroll (px), `set(x, y)` applies a new one (the view clamps it).
 */
export function panDrag(e: PointerEvent, at: () => { x: number; y: number }, set: (x: number, y: number) => void): boolean {
  if (e.button !== 1) return false;
  e.preventDefault();
  const o = at(), sx = e.clientX, sy = e.clientY;
  track(ev => set(o.x - (ev.clientX - sx), o.y - (ev.clientY - sy)), null, 'grabbing');
  return true;
}

/** Escape cancels a drag (capture-phase on window, so it wins over the app's own Escape
 * handling): while `lifted()` is true, the key marks the drag cancelled and calls `onCancel`.
 * The returned `off` removes the listener — call it when the pointer interaction ends. */
export function escCancels(lifted: () => boolean, onCancel: () => void): { off: () => void } {
  const esc = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape' || !lifted()) return;
    ev.preventDefault(); ev.stopPropagation(); onCancel();
  };
  window.addEventListener('keydown', esc, true);
  return { off: () => window.removeEventListener('keydown', esc, true) };
}
