// The Stage (the other side): a mix seen from where you stand. Every insert that plays in the song is
// an orb on a half-circle in front of you: its distance is the level in dB, evenly (nearest = +6 dB,
// the edge = ${FAR_DB} dB and below), its direction is the pan (left of you = panned left). Pure
// geometry, shared by the view and its tests.
import type { Id, Project } from '../api/types';
import { clamp, gainLin } from './format';

/** The level at the nearest point and at the edge of the stage (dB). */
export const NEAR_DB = 6, FAR_DB = -40;
const faderDb = (vol: number) => (vol <= 0 ? -Infinity : 20 * Math.log10(gainLin(vol)));
const dbFader = (db: number) => Math.cbrt(Math.pow(10, db / 20) / 2);

/** Nearest an orb can come (a fraction of the stage's radius): the fader's top. */
export const NEAR = 0.08;
/** How wide the half-circle spreads the pan: hard left / right sit just above your shoulders. */
export const SPREAD = Math.PI * 0.45;

/** How far from you (a fraction of the radius) a level in dB sits. */
export const dbDistance = (db: number) => NEAR + clamp((NEAR_DB - db) / (NEAR_DB - FAR_DB), 0, 1) * (1 - NEAR);

/** Where an insert's orb sits, as a fraction of the radius from you (0..1) and an angle (radians, up = π/2). */
export function orbPlace(vol: number, pan: number): { d: number; a: number } {
  return { d: dbDistance(faderDb(clamp(vol, 0, 1))), a: Math.PI / 2 - clamp(pan, -1, 1) * SPREAD };
}

/** The fader and pan for a point (dx right, dy up from you) on a stage of radius `r`. */
export function placeToMix(dx: number, dy: number, r: number): { vol: number; pan: number } {
  const d = clamp(Math.hypot(dx, dy) / r, NEAR, 1);
  // behind you counts as the nearest side: the pan never flips over the top
  const a = Math.atan2(Math.max(dy, 0), dx);
  // the very edge is silence: a sound pushed all the way out is off, not just quiet
  const vol = d >= 0.995 ? 0 : dbFader(NEAR_DB - ((d - NEAR) / (1 - NEAR)) * (NEAR_DB - FAR_DB));
  return { vol: round(clamp(vol, 0, 1), 1000), pan: round(clamp((Math.PI / 2 - a) / SPREAD, -1, 1), 100) };
}

/** The pan snaps to centre within 3 % (like the Mixer's knob). */
export const snapPan = (p: number) => (Math.abs(p) < 0.03 ? 0 : p);

const round = (v: number, k: number) => Math.round(v * k) / k;

/**
 * The inserts on stage: every one something plays into (a track, a Channel Rack channel, or a
 * send from another insert), in Mixer order. The Master is where you stand, not an orb.
 */
export function stageInserts(p: Pick<Project, 'inserts' | 'tracks' | 'channels' | 'clips'>): Id[] {
  const used = new Set<Id>();
  p.tracks.forEach((t, i) => { if (p.clips.some(c => c.track === i)) used.add(t.insert); });
  for (const c of p.channels ?? []) if (c.insert != null) used.add(c.insert);
  for (const m of p.inserts) for (const s of m.sends ?? []) used.add(s.to);
  return p.inserts.filter(m => m.id !== 0 && used.has(m.id)).map(m => m.id);
}

/**
 * Where to draw orbs so none hides another: points closer than `gap` form a group, and a group of
 * several fans out on a small ring around its middle (the first one up, then clockwise). Each
 * result keeps `tx, ty`: the offset from where it is drawn back to where it really sits.
 */
export function fanOut<T extends { x: number; y: number }>(pts: T[], gap: number): (T & { tx: number; ty: number })[] {
  const groups: T[][] = [];
  for (const p of pts) {
    const g = groups.find(gr => gr.some(q => Math.hypot(q.x - p.x, q.y - p.y) < gap));
    if (g) g.push(p); else groups.push([p]);
  }
  return groups.flatMap(g => {
    if (g.length === 1) return [{ ...g[0], tx: 0, ty: 0 }];
    const ring = gap * 0.9 + g.length * 4;
    return g.map((p, i) => {
      const a = -Math.PI / 2 + (i / g.length) * Math.PI * 2;
      const x = p.x + Math.cos(a) * ring, y = p.y + Math.sin(a) * ring;
      return { ...p, x, y, tx: p.x - x, ty: p.y - y };
    });
  });
}
