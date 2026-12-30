// The main window and its detached windows (FL's Detached) share the project through the engine;
// the UI choices that are not in the project (the current pattern, the selected channel and mixer
// insert) go between them here, so a detached Piano roll follows the pattern picked in the main
// window and back.
//
// A panel given its own window keeps it: F9, F6 and F7 show and close that window, where it was left,
// until it is put back in the main window.
import type { Id } from '../api/types';
import { createDetachedRoot, watch } from '../lib/reactive';
import { SharedChoice, type Choice } from '../lib/sharedChoice';
import { DETACHED, closeThisWindow, onWin, postWin, type DetachedKind, type ScreenPlace } from '../lib/detached';
import { be } from '../api/backend';
import { say, setU, U } from './ui';
import { chanById, openRack, openRoll, patById, setCurPattern } from './pattern';
import { showMixer } from './mixView';
import { S } from './store';
import * as A from './actions';

/** Brings the main window to the front (what was asked for opens there). */
export async function focusMain() {
  try { const m = await import('@tauri-apps/api/window'); const w = m.getCurrentWindow(); await w.unminimize(); await w.setFocus(); } catch { /* the browser build */ }
}

// ---------------------------------------------------------------- panels with a window of their own

const OWN_KEY = 'wave.ownWindows', PLACE_KEY = 'wave.windowPlace.';
/** The panels the user moved into their own window, kept between launches. */
const own = new Set<DetachedKind>();
/** The detached windows that are open now. */
const openNow = new Set<DetachedKind>();
try { for (const k of JSON.parse(localStorage.getItem(OWN_KEY) ?? '[]') as DetachedKind[]) if (k === 'mixer' || k === 'rack' || k === 'roll') own.add(k); } catch { /* none kept */ }
const keepOwn = () => { try { localStorage.setItem(OWN_KEY, JSON.stringify([...own])); } catch { /* private window */ } };
const placeOf = (kind: DetachedKind): ScreenPlace | undefined => {
  try { const p = JSON.parse(localStorage.getItem(PLACE_KEY + kind) ?? 'null') as ScreenPlace | null; return p && [p.x, p.y, p.w, p.h].every(Number.isFinite) ? p : undefined; } catch { return undefined; }
};

/** The panel lives in its own window: that window comes up (or to the front) in place of the panel here. */
export function openOwn(kind: DetachedKind): boolean {
  if (DETACHED || !own.has(kind)) return false;
  void be().openDetached(kind, undefined, placeOf(kind)).catch(() => { own.delete(kind); keepOwn(); putBack(kind); });
  return true;
}
/** The panel's key again: its own window closes when it is open, opens when it is not. */
export function toggleOwn(kind: DetachedKind): boolean {
  if (DETACHED || !own.has(kind)) return false;
  if (openNow.has(kind)) postWin({ t: 'close', kind }); else openOwn(kind);
  return true;
}

let onKeyFrom: ((k: { code: string; key: string; down: boolean; shift: boolean; ctrl: boolean; alt: boolean }) => void) | null = null;
/** The main window's keyboard, for the keys a detached window passes on. */
export function onWindowKey(fn: typeof onKeyFrom) { onKeyFrom = fn; }
let onWatch: ((kind: DetachedKind, ids: number[]) => void) | null = null;
export function onWindowWatch(fn: typeof onWatch) { onWatch = fn; }

let started = false;
export function startWindowSync() {
  if (started) return;
  started = true;
  const picked = new SharedChoice({
    guest: !!DETACHED, post: postWin,
    read: () => ({ pat: U.pat, selCh: U.selCh, ins: U.mixSel }),
    write: (c: Choice) => {
      const pat = c.pat != null && patById(c.pat as Id) ? (c.pat as Id) : U.pat;
      const selCh = c.selCh != null && chanById(c.selCh as Id) ? (c.selCh as Id) : U.selCh;
      const ins = c.ins == null ? undefined : S.project.inserts.find(x => x.id === c.ins);
      if (pat !== U.pat) setCurPattern(pat as Id, true);
      if (selCh !== U.selCh) setU('selCh', selCh);
      if (ins && ins.id !== U.mixSel) setU({ mixSel: ins.id, fxSel: ins.fx[0]?.id ?? null });
      return { pat, selCh, ins: ins?.id ?? U.mixSel };
    },
  });
  onWin(m => {
    if (m.t === 'sel') {
      picked.hear(m);
    } else if (m.t === 'hello') {
      if (!DETACHED) { openNow.add(m.kind); picked.tell(true); }
    } else if (m.t === 'gone') {
      openNow.delete(m.kind); onWatch?.(m.kind, []);
    } else if (m.t === 'who') {
      if (DETACHED) postWin({ t: 'hello', kind: DETACHED });
    } else if (m.t === 'close') {
      if (DETACHED === m.kind) void closeThisWindow();
    } else if (m.t === 'key') {
      if (!DETACHED) onKeyFrom?.(m);
    } else if (m.t === 'watch') {
      if (!DETACHED) onWatch?.(m.kind, m.ids);
    } else if (m.t === 'back' && !DETACHED) {
      own.delete(m.kind); keepOwn(); putBack(m.kind);
    } else if (m.t === 'open' && !DETACHED) {
      // asked by a detached window that cannot show it itself
      if (m.what === 'roll') { if (!own.has('roll')) void focusMain(); openRoll(m.ch != null && chanById(m.ch as Id) ? (m.ch as Id) : undefined); return; }
      void focusMain();
      if (m.what === 'editor') A.openSampleEditor(m.target as Parameters<typeof A.openSampleEditor>[0]);
      else if (m.what === 'pitch') A.openPitchEditor(m.clip as Id, m.melody as Parameters<typeof A.openPitchEditor>[1]);
    }
  });
  createDetachedRoot(() => {
    watch([() => U.pat, () => U.selCh, () => U.mixSel], () => picked.changed(), { defer: true });
    // a new pattern or channel picked in another window can be heard of before it is here
    watch([() => S.project.patterns.length, () => S.project.channels?.length], () => { picked.settle(); }, { defer: true });
  });
  // a window that just opened asks for the others' choices; the main window asks who is there (it was reloaded)
  if (DETACHED) {
    postWin({ t: 'hello', kind: DETACHED });
    const kind = DETACHED;
    window.addEventListener('pagehide', () => postWin({ t: 'gone', kind }));
    void keepPlace(kind);
  } else postWin({ t: 'who' });
}

/** A detached window: where the user leaves it, it opens again. */
async function keepPlace(kind: DetachedKind) {
  if (kind === 'chan' || kind === 'editor') return;
  try {
    const w = (await import('@tauri-apps/api/window')).getCurrentWindow();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const save = async () => {
      if (await w.isMinimized()) return;
      const [p, s] = await Promise.all([w.outerPosition(), w.innerSize()]);
      localStorage.setItem(PLACE_KEY + kind, JSON.stringify({ x: p.x, y: p.y, w: s.width, h: s.height }));
    };
    const later = () => { clearTimeout(timer); timer = setTimeout(() => void save().catch(() => {}), 300); };
    await w.onMoved(later); await w.onResized(later);
  } catch { /* the browser build */ }
}

/** Main window: a detached panel came back. */
function putBack(kind: DetachedKind) {
  if (kind === 'mixer') showMixer();
  else if (kind === 'roll') openRoll();
  else if (kind === 'rack') openRack();
  else if (kind === 'playlist') setU('plHidden', false);
  else if (kind === 'vault') setU('pickOpen', true);
  // a channel's or a clip's window simply closes: it opens again from the rack or the clip
}

/** FL's Detached from the main window: open `kind` in its own OS window (at `place`, else where it was last), then `hide` the main window's copy. */
export function detachWindow(kind: DetachedKind, arg?: string, hide?: () => void, place?: ScreenPlace) {
  void be().openDetached(kind, arg, place ?? (arg ? undefined : placeOf(kind))).then(() => {
    hide?.();
    if (kind === 'mixer' || kind === 'rack' || kind === 'roll') { own.add(kind); keepOwn(); }
  }, e => say(String(e)));
}

/** In a detached window: back into the main window, and this window closes. */
export function putBackHere(kind: DetachedKind) {
  postWin({ t: 'back', kind });
  void closeThisWindow();
}
