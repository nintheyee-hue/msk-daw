// The main window and its detached windows (FL's Detached) share the project through the engine;
// the UI choices that are not in the project — the current pattern, the selected channel — go
// between them here, so a detached Piano roll follows the pattern picked in the main window and back.
import type { Id } from '../api/types';
import { createDetachedRoot, watch } from '../lib/reactive';
import { DETACHED, closeThisWindow, onWin, postWin, type DetachedKind } from '../lib/detached';
import { be } from '../api/backend';
import { say, setU, U } from './ui';
import { chanById, openRack, openRoll, patById, setCurPattern } from './pattern';
import { showMixer } from './mixView';
import * as A from './actions';

/** Brings the main window to the front (what was asked for opens there). */
async function focusMain() {
  try { const m = await import('@tauri-apps/api/window'); const w = m.getCurrentWindow(); await w.unminimize(); await w.setFocus(); } catch { /* the browser build */ }
}

let started = false;
export function startWindowSync() {
  if (started) return;
  started = true;
  onWin(m => {
    if (m.t === 'sel') {
      if (m.pat != null && m.pat !== U.pat && patById(m.pat as Id)) setCurPattern(m.pat as Id, true);
      if (m.selCh != null && m.selCh !== U.selCh && chanById(m.selCh as Id)) setU('selCh', m.selCh as Id);
    } else if (m.t === 'hello') {
      postWin({ t: 'sel', pat: U.pat, selCh: U.selCh });
    } else if (m.t === 'back' && !DETACHED) {
      putBack(m.kind);
    } else if (m.t === 'open' && !DETACHED) {
      // asked by a detached window that cannot show it itself
      void focusMain();
      if (m.what === 'roll') openRoll(m.ch != null && chanById(m.ch as Id) ? (m.ch as Id) : undefined);
      else if (m.what === 'editor') A.openSampleEditor(m.target as Parameters<typeof A.openSampleEditor>[0]);
      else if (m.what === 'pitch') A.openPitchEditor(m.clip as Id, m.melody as Parameters<typeof A.openPitchEditor>[1]);
    }
  });
  createDetachedRoot(() => {
    watch([() => U.pat, () => U.selCh], ([pat, selCh]) => postWin({ t: 'sel', pat, selCh }), { defer: true });
  });
  // a window that just opened asks for the others' choices
  if (DETACHED) postWin({ t: 'hello' });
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

/** FL's Detached from the main window: open `kind` in its own OS window, then `hide` the main window's copy. */
export function detachWindow(kind: DetachedKind, arg?: string, hide?: () => void) {
  void be().openDetached(kind, arg).then(() => hide?.(), e => say(String(e)));
}

/** In a detached window: back into the main window, and this window closes. */
export function putBackHere(kind: DetachedKind) {
  postWin({ t: 'back', kind });
  void closeThisWindow();
}
