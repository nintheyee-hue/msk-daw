// The mixer / Channel rack EQ's live spectrum: each shown strip EQ asks the engine to analyse its
// insert (watch id INSERT_TAP + insert id: what goes into the strip EQ and what comes out).
// App.tsx merges these with the open effect windows (the engine takes 8 at most).
import { createSignal } from '../lib/reactive';
import type { Id } from '../api/types';

/** rt.rs `INSERT_TAP` (bit 31; added, not OR-ed: JS bit operators are signed 32-bit). */
export const INSERT_TAP = 2147483648;
export const insertTapId = (insertId: Id) => INSERT_TAP + insertId;

const [shown, setShown] = createSignal<Id[]>([]);
/** The inserts whose strip EQ is on screen, newest first. */
export const watchedInserts = shown;

/** A strip EQ came on screen; call the returned function when it goes. */
export function watchInsert(id: Id): () => void {
  setShown(l => [id, ...l]);
  return () => setShown(l => { const i = l.indexOf(id); return i < 0 ? l : [...l.slice(0, i), ...l.slice(i + 1)]; });
}
