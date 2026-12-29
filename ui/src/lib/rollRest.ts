// What the piano roll can keep from one frame to the next while some of its notes are dragged.
import type { Channel, Id, Note } from '../api/types';

/** What the picture of the resting notes was made from (`RollRest` in views/patternDraw.ts). */
export interface RestOf { key: string; pt: Id; notes: Note[]; sel: Set<number>; ch: Channel; chans: Map<Id, Channel>; /** The channel loops in the pattern: its repeats are drawn from every note, picked or not. */ loop: number }
const sameNote = (a: Note, b: Note) => a === b || (a.ch === b.ch && a.step === b.step && a.len === b.len && a.p === b.p && a.v === b.v && !a.muted === !b.muted && !a.slide === !b.slide && !a.trig === !b.trig);
/** The list is made anew after every edit; the channels in it are the same objects while they do not change. */
const sameChans = (a: Map<Id, Channel>, b: Map<Id, Channel>) => {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  for (const [id, c] of a) if (b.get(id) !== c) return false;
  return true;
};
/** A note of the edited channel that is picked: it is drawn over the picture, not in it. */
const picked = (o: RestOf, i: number) => o.sel.has(i) && o.notes[i].ch === o.ch.id;
/** Notes drawn onto a picture that is kept, at most. */
const GREW_MAX = 8;
/**
 * The notes to add to the picture of `a` to have the one of `b` (their places in `b.notes`), or null when it
 * takes more than that. A note placed after another is this: the one before it is let go and comes to rest. They
 * must come after all that is in the picture, which is drawn in that order.
 */
export function restGrew(a: RestOf, b: RestOf): number[] | null {
  if (a.key !== b.key || a.pt !== b.pt || a.loop || b.loop || a.ch !== b.ch || !sameChans(a.chans, b.chans)) return null;
  const add: number[] = [];
  let i = 0;
  for (let j = 0; j < b.notes.length; j++) {
    if (picked(b, j)) continue;
    while (i < a.notes.length && picked(a, i)) i++;
    if (i < a.notes.length) { if (!sameNote(a.notes[i++], b.notes[j])) return null; continue; }
    if (b.notes[j].ch !== b.ch.id || add.push(j) > GREW_MAX) return null;
  }
  while (i < a.notes.length && picked(a, i)) i++;
  return i < a.notes.length ? null : add;
}
/**
 * Whether everything but the selected notes looks the same in both: a drag moves the selection and
 * nothing else, a hover not even that. Cheap next to drawing them: one comparison per note.
 */
export function sameRest(a: RestOf, b: RestOf): boolean {
  if (a.key !== b.key || a.pt !== b.pt || a.loop !== b.loop || a.ch !== b.ch || !sameChans(a.chans, b.chans) || a.notes.length !== b.notes.length || a.sel.size !== b.sel.size) return false;
  if (a.sel !== b.sel) for (const i of a.sel) if (!b.sel.has(i)) return false;
  if (a.notes === b.notes) return true;
  const free = (n: Note, i: number) => !a.loop && a.sel.has(i) && n.ch === a.ch.id;
  return a.notes.every((n, i) => (free(n, i) && b.notes[i].ch === n.ch) || sameNote(n, b.notes[i]));
}
