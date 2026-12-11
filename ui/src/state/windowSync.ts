// The main window and its detached windows (FL's Detached) share the project through the engine;
// the UI choices that are not in the project — the current pattern, the selected channel — go
// between them here, so a detached Piano roll follows the pattern picked in the main window and back.
import type { Id } from '../api/types';
import { createDetachedRoot, watch } from '../lib/reactive';
import { DETACHED, onWin, postWin, type DetachedKind } from '../lib/detached';
import { setU, U } from './ui';
import { chanById, openRack, openRoll, patById, setCurPattern } from './pattern';
import { showMixer } from './mixView';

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
  else openRack();
}
