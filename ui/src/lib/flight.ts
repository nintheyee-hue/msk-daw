// Song Flight (the other side): drive through the song. The three moves you make at the wheel are
// arrangement edits on one bar [a, b): cut it (the song closes up), repeat it (a copy follows it and
// the rest moves on), or drop the beat in it (everything but the vocals is muted for that bar).
// Pure: each returns the ops for one undo step.
import type { Clip, Id, Marker, Op, Project, TempoPoint, Track } from '../api/types';
import { sliceClip } from './clipOps';

type Song = Pick<Project, 'clips' | 'markers' | 'tempoPoints' | 'sigPoints' | 'tracks'>;
const EPS = 1e-6;

/** The clips cut at `a` and `b`: a piece wholly before a, inside [a, b), or from b on. */
function splitAt(clips: readonly Clip[], a: number, b: number, alloc: () => Id): Clip[] {
  const out: Clip[] = [];
  for (const c of clips) {
    let parts: Clip[] = [c];
    for (const x of [a, b]) parts = parts.flatMap(p => sliceClip(p, x, alloc()) ?? [p]);
    out.push(...parts);
  }
  return out;
}
const shiftMarkers = (ms: readonly Marker[], from: number, by: number) => ms.filter(m => m.at >= from - EPS).map(m => ({ op: 'putMarker' as const, marker: { ...m, at: m.at + by } }));
const shiftPoints = <T extends { beat: number }>(ps: readonly T[] | undefined, from: number, by: number, drop?: [number, number]) =>
  (ps ?? []).filter(p => !drop || p.beat < drop[0] - EPS || p.beat >= drop[1] - EPS).map(p => (p.beat >= from - EPS && p.beat > EPS ? { ...p, beat: p.beat + by } : p));

/** Cut bar [a, b): what was in it goes, everything after moves back to close the gap. */
export function cutBarOps(p: Song, a: number, b: number, alloc: () => Id): Op[] {
  const len = b - a;
  const parts = splitAt(p.clips, a, b, alloc);
  const gone = parts.filter(c => c.start >= a - EPS && c.start < b - EPS);
  const keep = parts.filter(c => !gone.includes(c)).map(c => (c.start >= b - EPS ? { ...c, start: c.start - len } : c));
  const removedIds = p.clips.map(c => c.id).filter(id => !keep.some(k => k.id === id));
  const ops: Op[] = [];
  if (removedIds.length) ops.push({ op: 'removeClips', ids: removedIds });
  if (keep.length) ops.push({ op: 'putClips', clips: keep });
  const ms = p.markers ?? [];
  const inside = ms.filter(m => m.at >= a - EPS && m.at < b - EPS);
  // a section that started inside the cut bar now starts where the bar was
  ops.push(...inside.map(m => ({ op: 'putMarker' as const, marker: { ...m, at: a } })));
  ops.push(...shiftMarkers(ms.filter(m => !inside.includes(m)), b, -len));
  if (p.tempoPoints?.length) ops.push({ op: 'setTempoPoints', points: shiftPoints<TempoPoint>(p.tempoPoints, b, -len, [a, b]) });
  if (p.sigPoints?.length) ops.push({ op: 'setSigPoints', points: shiftPoints(p.sigPoints, b, -len, [a, b]) });
  return ops;
}

/** Repeat bar [a, b): a copy of it follows straight after, and everything after moves on by a bar. */
export function repeatBarOps(p: Song, a: number, b: number, alloc: () => Id): Op[] {
  const len = b - a;
  const parts = splitAt(p.clips, a, b, alloc);
  const moved = parts.map(c => (c.start >= b - EPS ? { ...c, start: c.start + len } : c));
  const copies = parts.filter(c => c.start >= a - EPS && c.start < b - EPS).map(c => ({ ...c, id: alloc(), start: c.start + len }));
  const ops: Op[] = [{ op: 'putClips', clips: [...moved, ...copies] }];
  ops.push(...shiftMarkers(p.markers ?? [], b, len));
  if (p.tempoPoints?.length) ops.push({ op: 'setTempoPoints', points: shiftPoints<TempoPoint>(p.tempoPoints, b, len) });
  if (p.sigPoints?.length) ops.push({ op: 'setSigPoints', points: shiftPoints(p.sigPoints, b, len) });
  return ops;
}

/** A track that carries the vocal: named so, or holding a recorded take. */
export const isVocalTrack = (t: Pick<Track, 'name'>, hasTake: boolean) => hasTake || /vox|vocal|voc\b|rap|adlib|ad-lib|lead|verse|hook|sing/i.test(t.name);

/**
 * Drop the beat in bar [a, b): every clip playing there is muted for that bar (cut at its edges),
 * except on vocal tracks, so the voice carries on alone. `takeTracks`: tracks holding a recorded
 * take. Returns the ops and the names of the tracks that went quiet.
 */
export function dropBeatOps(p: Song, a: number, b: number, alloc: () => Id, takeTracks: ReadonlySet<number>): { ops: Op[]; quiet: string[] } {
  const vocal = (i: number) => { const t = p.tracks[i]; return !t || isVocalTrack(t, takeTracks.has(i)); };
  const hit = p.clips.filter(c => !c.muted && !vocal(c.track) && c.start < b - EPS && c.start + c.len > a + EPS);
  if (!hit.length) return { ops: [], quiet: [] };
  const parts = splitAt(hit, a, b, alloc).map(c => (c.start >= a - EPS && c.start < b - EPS ? { ...c, muted: true } : c));
  const quiet = [...new Set(hit.map(c => p.tracks[c.track]?.name ?? 'Track ' + (c.track + 1)))];
  return { ops: [{ op: 'putClips', clips: parts }], quiet };
}

/** How busy the song is at `beat`: the share of tracks with a clip sounding there (0..1). */
export function energyAt(p: Pick<Project, 'clips' | 'tracks'>, beat: number): number {
  const on = new Set<number>();
  for (const c of p.clips) if (!c.muted && c.start <= beat && c.start + c.len > beat) on.add(c.track);
  const used = new Set(p.clips.map(c => c.track)).size;
  return used ? on.size / used : 0;
}
