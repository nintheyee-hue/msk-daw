// Song sections as whole blocks of the arrangement (the song map, Infinite Canvas look): copy a
// section right after itself, or swap it with its neighbour. Clips crossing a section edge are
// cut there first (like the slice tool), so a long clip keeps playing the same audio; markers
// move with their section. Pure: the caller commits the returned ops as one undo step.
import type { Clip, Marker, Op } from '../api/types';
import { sliceClip } from './clipOps';

const EPS = 1e-6;

/** `clips` cut at every beat in `cuts` that falls strictly inside one. */
export function cutAt(clips: readonly Clip[], cuts: readonly number[], alloc: () => number): Clip[] {
  let out = [...clips];
  for (const b of cuts) {
    out = out.flatMap(c => (b > c.start + EPS && b < c.start + c.len - EPS ? sliceClip(c, b, alloc())! : [c]));
  }
  return out;
}

const inSpan = (x: number, a: number, b: number) => x >= a - EPS && x < b - EPS;

/** The ops turning `before` into `after` (clips and markers): removed ids, changed and new ones. */
export function diffOps(before: readonly Clip[], after: readonly Clip[], mBefore: readonly Marker[], mAfter: readonly Marker[]): Op[] {
  const ops: Op[] = [];
  const keep = new Set(after.map(c => c.id));
  const gone = before.filter(c => !keep.has(c.id)).map(c => c.id);
  if (gone.length) ops.push({ op: 'removeClips', ids: gone });
  const old = new Map(before.map(c => [c.id, JSON.stringify(c)]));
  const put = after.filter(c => old.get(c.id) !== JSON.stringify(c));
  if (put.length) ops.push({ op: 'putClips', clips: put });
  const oldM = new Map(mBefore.map(m => [m.id, JSON.stringify(m)]));
  for (const m of mAfter) if (oldM.get(m.id) !== JSON.stringify(m)) ops.push({ op: 'putMarker', marker: m });
  return ops;
}

/**
 * Copy the section [a, b) to right after itself: everything from `b` on moves later by its
 * length, and its clips and markers play again there. Null when the song would run past `total`.
 */
export function copySection(clips: readonly Clip[], markers: readonly Marker[], a: number, b: number, total: number, alloc: () => number): Op[] | null {
  const L = b - a;
  if (!(L > EPS)) return null;
  const end = Math.max(0, ...clips.map(c => c.start + c.len));
  if (end + L > total + EPS) return null;
  const cut = cutAt(clips, [a, b], alloc);
  const moved = cut.map(c => (c.start >= b - EPS ? { ...c, start: c.start + L } : c));
  const copies = cut.filter(c => inSpan(c.start, a, b)).map(c => ({ ...c, id: alloc(), start: c.start + L }));
  const mMoved = markers.map(m => (m.at >= b - EPS ? { ...m, at: m.at + L } : m));
  const mCopies = markers.filter(m => inSpan(m.at, a, b)).map(m => ({ ...m, id: alloc(), at: m.at + L }));
  return diffOps(clips, [...moved, ...copies], markers, [...mMoved, ...mCopies]);
}

/** Swap the neighbouring sections [a, m) and [m, b): the later one now starts at `a`. */
export function swapSections(clips: readonly Clip[], markers: readonly Marker[], a: number, m: number, b: number, alloc: () => number): Op[] | null {
  const L1 = m - a, L2 = b - m;
  if (!(L1 > EPS && L2 > EPS)) return null;
  const cut = cutAt(clips, [a, m, b], alloc);
  const shift = (x: number) => (inSpan(x, a, m) ? x + L2 : inSpan(x, m, b) ? x - L1 : x);
  const after = cut.map(c => ({ ...c, start: shift(c.start) }));
  const mAfter = markers.map(mk => ({ ...mk, at: shift(mk.at) }));
  return diffOps(clips, after, markers, mAfter);
}
