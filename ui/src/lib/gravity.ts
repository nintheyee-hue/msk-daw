// Gravity (the other side): beats made by physics. Balls fall from spouts at the song's tempo and
// bounce off lines you draw; every line is a Channel Rack sound, so each bounce plays it, harder
// for a faster hit. A take of the bounces becomes a pattern. Pure and deterministic: the view runs
// `stepWorld` on a fixed clock and plays the hits it returns; the tests run the same code.
import type { Id, Note } from '../api/types';

/** The world is laid out in these units whatever the canvas size (it scales to fit). */
export const WORLD_W = 1000, WORLD_H = 600;
export const BALL_R = 7;
const G = 1700; // units / s²
const BOUNCE = 0.8; // of the speed into a line kept going out of it
const TICK = 1 / 240;
/** A line may sound again for one ball only after this many seconds (a ball rolling on it does not machine-gun). */
const REHIT = 0.07;
const MAX_BALLS = 48;

export interface Line { id: number; ch: Id; x1: number; y1: number; x2: number; y2: number }
export interface Spout { id: number; x: number; on: boolean }
export interface Ball { x: number; y: number; vx: number; vy: number; born: number; last: Map<number, number> }
export interface Hit { line: Line; t: number; beat: number; speed: number; x: number; y: number }
export interface World { t: number; balls: Ball[]; acc: number }

export const newWorld = (): World => ({ t: 0, balls: [], acc: 0 });

/**
 * Run the world `dt` seconds on. Each spout that is on drops a ball on every multiple of `every`
 * beats (at `bpm`); the hits come back in time order. Balls that leave the world go.
 */
export function stepWorld(w: World, dt: number, lines: readonly Line[], spouts: readonly Spout[], bpm: number, every: number): Hit[] {
  const hits: Hit[] = [];
  const beatLen = 60 / bpm;
  w.acc += Math.min(dt, 0.25); // a stalled frame does not explode into a burst
  while (w.acc >= TICK) {
    w.acc -= TICK;
    const t0 = w.t, t1 = w.t + TICK;
    // drops: every `every` beats, on the beat (beat 0 included)
    const d0 = Math.ceil(t0 / (beatLen * every) - 1e-9), d1 = Math.ceil(t1 / (beatLen * every) - 1e-9);
    for (let k = d0; k < d1; k++) for (const s of spouts) if (s.on && w.balls.length < MAX_BALLS) w.balls.push({ x: s.x, y: BALL_R + 2, vx: 0, vy: 0, born: k * beatLen * every, last: new Map() });
    w.t = t1;
    for (const b of w.balls) {
      b.vy += G * TICK;
      b.x += b.vx * TICK; b.y += b.vy * TICK;
      for (const L of lines) {
        const dx = L.x2 - L.x1, dy = L.y2 - L.y1, len2 = dx * dx + dy * dy;
        if (len2 < 1) continue;
        const u = Math.max(0, Math.min(1, ((b.x - L.x1) * dx + (b.y - L.y1) * dy) / len2));
        const px = L.x1 + u * dx, py = L.y1 + u * dy;
        let nx = b.x - px, ny = b.y - py;
        const d = Math.hypot(nx, ny);
        if (d >= BALL_R || d < 1e-6) continue;
        nx /= d; ny /= d;
        const into = b.vx * nx + b.vy * ny; // < 0: moving into the line
        // out of the line in any case (a resting ball does not sink through)
        b.x = px + nx * BALL_R; b.y = py + ny * BALL_R;
        if (into >= 0) continue;
        b.vx -= (1 + BOUNCE) * into * nx; b.vy -= (1 + BOUNCE) * into * ny;
        const speed = -into;
        if (speed < 60) continue; // rolling, not hitting
        const prev = b.last.get(L.id);
        if (prev != null && w.t - prev < REHIT) continue;
        b.last.set(L.id, w.t);
        hits.push({ line: L, t: w.t, beat: w.t / beatLen, speed, x: px, y: py });
      }
    }
    w.balls = w.balls.filter(b => b.y < WORLD_H + 40 && b.x > -40 && b.x < WORLD_W + 40 && w.t - b.born < 20);
  }
  return hits;
}

/** A hit's loudness: soft taps quiet, a long fall full (0.35..1). */
export const hitVelocity = (speed: number) => Math.round(Math.min(1, Math.max(0.35, speed / 900)) * 100) / 100;

/**
 * A take of hits as pattern notes: `bars` long (4 beats each, 4 steps a beat), from beat `from`.
 * Hits past the end wrap round (the take loops); with `grid`, each lands on the nearest 16th,
 * otherwise where it fell. One note per sound per step: the louder hit wins.
 */
export function hitsToNotes(hits: readonly { ch: Id; beat: number; speed: number }[], from: number, bars: number, grid: boolean, beatsPerBar = 4): Note[] {
  const steps = bars * beatsPerBar * 4;
  const out = new Map<string, Note>();
  for (const h of hits) {
    if (h.beat < from) continue;
    let step = (h.beat - from) * 4;
    step = grid ? Math.round(step) : Math.round(step * 100) / 100;
    step = ((step % steps) + steps) % steps;
    if (grid && step >= steps - 1e-9) step = 0;
    const v = hitVelocity(h.speed), key = h.ch + ':' + step;
    const was = out.get(key);
    if (!was || (was.v ?? 0) < v) out.set(key, { ch: h.ch, step, len: 1, v });
  }
  return [...out.values()].sort((a, b) => a.step - b.step || a.ch - b.ch);
}
