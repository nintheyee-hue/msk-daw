// Canvas rendering of the pattern windows: the Channel Rack step grid and graph editor, the
// velocity lane and the piano roll. Static parts (cell backgrounds, key rows, grid lines, the keyboard) are cached
// offscreen in `Layer`s keyed by geometry and theme; notes are drawn on top on change only.
import { shadeBands, shadeUnit } from '../lib/gridShade';
import type { Channel, Id, Note, Pattern } from '../api/types';
import { t } from '../lib/i18n';
import { mix } from '../lib/color';
import { clamp } from '../lib/format';
import { BEAT_GAP, gridW, inScale, keyOf, loopStepsOf, noteWidth, stepAt, stepSpans, stepX, panOf, velOf } from '../lib/pattern';
import { isBlack, noteName } from '../lib/pitch';
import { fonts, Layer } from '../ui/frameLoop';
import { isCanvasLook, rgba, T, theme } from '../ui/theme';
import { FINE_MAX, fineOf } from '../lib/rollEdit';
import { type RestOf, restGrew, sameRest } from '../lib/rollRest';

/** How a muted note (the Piano roll's Mute) shows in the Channel rack: there, but faint. */
const MUTED_ALPHA = 0.3;

const MONO8 = '600 8px "Geist Mono Variable", "Geist Mono", monospace';
const MONO9 = '500 9px "Geist Mono Variable", "Geist Mono", monospace';
const SANS10 = '500 10px "Geist Variable", Geist, system-ui, sans-serif';

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

/** Piano roll "Gold light" (Infinite Canvas look): the gold and the warm black. */
const GOLD = '#e9b872', GOLD_HI = '#f6d9a2', GOLD_LO = '#c8954c', GOLD_BG = '#0b0a09';

/**
 * Step-grid geometry: cell width, scroll offsets (px), row height, rows, `end` = the pattern's
 * steps and `steps` = the steps shown (the pattern plus one greyed bar: a click there extends it).
 */
export interface RackGeo { cw: number; sx: number; sy: number; rh: number; steps: number; end: number; rows: number; /** a step button's inset in its cell (half the gap between buttons) */ pad: number }

const STEP_VPAD = 5, STEP_R = 4; // board 2A: 20px steps in a 30px row, 4px corners
/** Unlit step colours (board 2A): alternating groups of four (beats), two dark greys. */
function stepOff(s: number) {
  return Math.floor(s / 4) % 2 ? '#20242b' : '#272b33';
}
/** A lit step (board 2A): the channel's own colour; velocity = brightness. Muted channels go dull. */
function stepOn(v: number, dim: boolean, accent: string | null = null) {
  const c = accent ? mix(accent, Math.round(55 + 45 * v), '#1b1e24') : mix('#f2f3f5', Math.round(55 + 45 * v), '#7a8088');
  return dim ? mix(c, 45, '#2a2f37') : c;
}
/** The Nebula skin (theme.ts sets `data-skin`): lit pads in the accents, teal and violet by row, with a glow. */
// Infinite Audios: the Channel Rack is FL-classic in every skin (grey pads, no glass lanes in the channel colours)
const nebulaSkin = (): boolean => false;
/** Infinite Canvas look: the radius of a step dot. */
const dotR = (G: RackGeo) => Math.max(3, Math.min((G.cw - 2 * G.pad) / 2, (G.rh - 2 * STEP_VPAD) / 2, 8));

/** MSK glass lanes: the height of a step pill in a row. */
const pillH = (G: RackGeo) => Math.max(7, Math.round((G.rh - 2 * STEP_VPAD) * 0.5));
/** MSK glass lanes: each channel's lane, a glass strip in its own colour (it carries on the row's name part, ChannelRack `.crow`). */
function glassLane(g: CanvasRenderingContext2D, G: RackGeo, y: number, color: string, sel: boolean) {
  const x0 = -G.sx - 24, x1 = gridW(G.end, G.cw) - G.sx + 4, top = y + 3, h = G.rh - 6;
  const grd = g.createLinearGradient(x0, 0, Math.max(x0 + 1, x1), 0);
  grd.addColorStop(0, rgba(color, sel ? 0.2 : 0.13)); grd.addColorStop(0.45, rgba(color, sel ? 0.07 : 0.035)); grd.addColorStop(1, rgba(color, 0.02));
  g.fillStyle = grd; g.beginPath(); rr(g, x0, top, x1 - x0, h, 12); g.fill();
  g.strokeStyle = rgba(color, sel ? 0.55 : 0.27); g.lineWidth = 1; g.beginPath(); rr(g, x0 + 0.5, top + 0.5, x1 - x0 - 1, h - 1, 12); g.stroke();
}
/** Cell backgrounds, bar lines, the greyed extra bar. Cached: depends only on geometry and theme. */
function rackBg(g: CanvasRenderingContext2D, W: number, H: number, G: RackGeo) {
  const s0 = Math.max(0, stepAt(G.sx, G.cw)), s1 = Math.min(G.steps - 1, stepAt(G.sx + W, G.cw));
  const r0 = Math.max(0, Math.floor(G.sy / G.rh)), r1 = Math.min(G.rows - 1, Math.ceil((G.sy + H) / G.rh));
  for (let r = r0; r <= r1; r++) {
    const y = r * G.rh - G.sy;
    for (let s = s0; s <= s1; s++) {
      const x = stepX(s, G.cw) - G.sx;
      g.globalAlpha = s >= G.end ? 0.35 : 1;
      if (nebulaSkin()) {
        // MSK glass lanes: an unlit step is a faint light pill in the middle of the lane
        const ph = pillH(G), pw = G.cw - 2 * G.pad - 2;
        g.fillStyle = rgba(T.fgHi, Math.floor(s / 4) % 2 ? 0.05 : 0.085);
        g.beginPath(); rr(g, x + G.pad + 1, y + (G.rh - ph) / 2, pw, ph, ph / 2); g.fill();
        continue;
      }
      if (isCanvasLook()) {
        // Infinite Canvas look: every step is a round dot (the drawings), beats told apart by shade
        g.fillStyle = Math.floor(s / 4) % 2 ? '#1c1e23' : '#25272d';
        g.beginPath(); g.arc(x + G.cw / 2, y + G.rh / 2, dotR(G), 0, Math.PI * 2); g.fill();
        continue;
      }
      g.fillStyle = stepOff(s);
      g.beginPath(); rr(g, x + G.pad, y + STEP_VPAD, G.cw - 2 * G.pad, G.rh - 2 * STEP_VPAD, STEP_R); g.fill();
    }
  }
  g.globalAlpha = 1;
  // bar lines; the pattern's end a little stronger
  const h = Math.min(H, G.rows * G.rh - G.sy);
  for (let s = Math.ceil(s0 / 16) * 16; s <= s1 + 1; s += 16) {
    if (s <= 0 || s >= G.steps) continue;
    g.fillStyle = s === G.end ? T.line3 : T.line2;
    g.fillRect(Math.round(stepX(s, G.cw) - G.sx - BEAT_GAP / 2) - 0.5, 0, 1, h);
  }
}

export function drawRack(g: CanvasRenderingContext2D, W: number, H: number, G: RackGeo, layer: Layer, pt: Pattern, chans: Channel[], selCh: Id | null, roll: Set<Id>, anySolo: boolean) {
  g.clearRect(0, 0, W, H);
  const bg = layer.get(W, H, ['rack', G.cw, G.pad, G.sx, G.sy, G.rh, G.steps, G.end, G.rows, nebulaSkin() ? 'glass' : isCanvasLook() ? 'dots' : 'pads'].join('|'), (gg, w, h) => rackBg(gg, w, h, G));
  g.drawImage(bg, 0, 0, W, H);
  const vpad = STEP_VPAD;
  const neb = nebulaSkin();
  const r0 = Math.max(0, Math.floor(G.sy / G.rh)), r1 = Math.min(chans.length - 1, Math.ceil((G.sy + H) / G.rh));
  for (let r = r0; r <= r1; r++) {
    const c = chans[r], y = r * G.rh - G.sy;
    const dim = c.mute || (anySolo && !c.solo);
    if (neb) glassLane(g, G, y, c.color, c.id === selCh);
    else if (c.id === selCh) { g.fillStyle = rgba(T.blue, theme.light ? 0.07 : 0.06); g.fillRect(0, y, W, G.rh); }
    // FL 20.1's channel looping: the tail dims and a line in the channel's colour marks the
    // loop's end, on every kind of row — steps, a mini roll, or an empty looped channel
    const loop = loopStepsOf(pt, c.id);
    if (loop > 0) {
      g.fillStyle = rgba('#000000', theme.light ? 0.07 : 0.14);
      g.fillRect(stepX(loop, G.cw) - G.sx, y, W, G.rh);
      g.fillStyle = rgba(c.color, 0.85);
      g.fillRect(stepX(loop, G.cw) - G.sx - 1, y + 2, 2, G.rh - 4);
    }
    const notes = pt.notes.filter(n => n.ch === c.id);
    if (!notes.length) continue;
    if (roll.has(c.id)) {
      // more than steps (lengths, chords): a mini piano roll over the pattern; a click opens the Piano roll
      const keys = notes.map(n => keyOf(n, c)), lo = Math.min(...keys), hi = Math.max(...keys);
      // the key range always fits the row: a wide range squeezes the keys, never spills into the next channel
      const span = hi - lo + 1, ih = G.rh - 2 * vpad, nh = Math.min(4, ih / span);
      const top = y + vpad + (ih - nh * span) / 2;
      g.fillStyle = T.bg2; g.beginPath(); rr(g, -G.sx, y + vpad - 1, gridW(G.end, G.cw), G.rh - 2 * vpad + 2, 2); g.fill();
      // the mini roll's background painted over the row's early boundary: redraw the tail
      // dim and the loop line above it
      if (loop > 0) {
        g.fillStyle = rgba('#000000', theme.light ? 0.07 : 0.14);
        g.fillRect(stepX(loop, G.cw) - G.sx, y, W, G.rh);
        g.fillStyle = rgba(c.color, 0.85);
        g.fillRect(stepX(loop, G.cw) - G.sx - 1, y + 2, 2, G.rh - 4);
      }
      g.save(); g.beginPath(); g.rect(0, y + vpad, W, ih); g.clip();
      for (const n of notes) {
        const x = stepX(n.step, G.cw) - G.sx, w = Math.max(2, stepX(n.step + n.len, G.cw) - G.sx - x - 1);
        if (x > W || x + w < 0) continue;
        // a muted note (Piano roll Mute) stays visible, faint: it does not play
        g.globalAlpha = n.muted ? MUTED_ALPHA : 1;
        g.fillStyle = stepOn(velOf(n), dim);
        g.fillRect(x, top + (hi - keyOf(n, c)) * nh, w, Math.max(1.5, nh - 0.5));
        g.globalAlpha = 1;
      }
      // the loop's repeats, faint like the step rows show them
      if (loop > 0) {
        const cell = notes.filter(n => n.step < loop && !n.muted);
        for (let k = 1; ; k++) {
          const s0 = k * loop;
          if (s0 >= G.end) break;
          if (stepX(s0, G.cw) - G.sx > W) break;
          for (const n of cell) {
            if (n.step + s0 >= G.end) continue;
            const x = stepX(n.step + s0, G.cw) - G.sx, w = Math.max(2, stepX(n.step + n.len + s0, G.cw) - G.sx - x - 1);
            if (x > W || x + w < 0) continue;
            g.globalAlpha = 0.38;
            g.fillStyle = stepOn(velOf(n), dim);
            g.fillRect(x, top + (hi - keyOf(n, c)) * nh, w, Math.max(1.5, nh - 0.5));
            g.globalAlpha = 1;
          }
        }
      }
      g.restore();
      continue;
    }
    // a trigger off the grid (a triplet) sits at its place inside the cell, as wide as the gap to the next one
    const spans = stepSpans(notes);
    const spanOf = new Map(notes.map((n, i) => [n, spans[i]]));
    const drawStepAt = (n: Note, step: number, alpha = 1) => {
      const x = stepX(step, G.cw) - G.sx, cw = G.cw * (spanOf.get(n) ?? 1);
      if (x > W || x + cw < 0) return;
      g.globalAlpha = alpha;
      // board 2A: a lit step is a flat rounded square in the channel's colour
      g.fillStyle = stepOn(velOf(n), dim, c.color);
      if (isCanvasLook() && (spanOf.get(n) ?? 1) === 1) { g.beginPath(); g.arc(x + cw / 2, y + G.rh / 2, dotR(G), 0, Math.PI * 2); g.fill(); }
      else { g.beginPath(); rr(g, x + G.pad, y + vpad, Math.max(3, cw - 2 * G.pad), G.rh - 2 * vpad, Math.min(isCanvasLook() ? 8 : STEP_R, cw / 4)); g.fill(); }
      // a step with its own key (graph editor): its note name, or a tick when the cell is narrow
      if (n.p != null && n.p !== c.root) {
        g.fillStyle = T.onFill;
        if (cw >= 18) { g.font = MONO8; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(noteName(n.p), x + cw / 2, y + G.rh / 2 + 1); }
        else g.fillRect(x + cw / 2 - 1, y + G.rh - vpad - 4, 2, 2);
      }
      g.globalAlpha = 1;
    };
    notes.forEach(n => drawStepAt(n, n.step, n.muted ? MUTED_ALPHA : 1));
    // FL 20.1's channel looping: the cell repeats as faint ghost steps — exactly what the
    // engine plays (repeats land inside the pattern only; the boundary and the dim are
    // drawn above, on every kind of row)
    if (loop > 0) {
      const cellSteps = notes.filter(n => n.step < loop && !n.muted);
      for (let k = 1; ; k++) {
        const s0 = k * loop;
        if (s0 >= G.end) break;
        if (stepX(s0, G.cw) - G.sx > W) break;
        for (const n of cellSteps) if (n.step + s0 < G.end) drawStepAt(n, n.step + s0, 0.38);
      }
    }
  }
}

/** The playhead column of the step grid (separate overlay canvas, redrawn only when the step changes).
 * `loopRows`: the looped channels' row indices and loop lengths — those rows show their cell position. */
export function drawRackHead(g: CanvasRenderingContext2D, W: number, H: number, G: RackGeo, step: number, loopRows: { row: number; loop: number }[] = []) {
  g.clearRect(0, 0, W, H);
  if (step < 0) return;
  const x = stepX(step, G.cw) - G.sx, h = Math.min(H, G.rows * G.rh - G.sy);
  g.fillStyle = rgba(T.playhead, theme.light ? 0.10 : 0.09);
  g.fillRect(x, 0, G.cw, h);
  g.fillStyle = rgba(T.playhead, 0.55);
  g.fillRect(x + 1, 0, G.cw - 2, 2);
  // a looped row plays its cell, not the pattern: its playhead is the wrapped position
  for (const { row, loop } of loopRows) {
    const y = row * G.rh - G.sy;
    if (y + G.rh < 0 || y > H) continue;
    g.clearRect(0, y, W, G.rh);
    const cx = stepX(step % loop, G.cw) - G.sx;
    g.fillStyle = rgba(T.playhead, theme.light ? 0.10 : 0.09);
    g.fillRect(cx, y + 1, G.cw, G.rh - 2);
    g.fillStyle = rgba(T.playhead, 0.55);
    g.fillRect(cx + 1, y + 1, G.cw - 2, 2);
  }
}

/** One velocity bar per note of the selected channel. `x0`: where step 0 is (px), `cw` px per step. */
export function drawLane(g: CanvasRenderingContext2D, W: number, H: number, o: {
  x0: number; cw: number; sx: number; steps: number; notes: { n: Note; i: number }[]; color: string; sel?: Set<number>; cells: boolean; muted: boolean; beatGap?: boolean;
  /** What a bar shows, 0..1 (default: the velocity); `bipolar` bars grow from the centre line (pan). */
  value?: (n: Note) => number; bipolar?: boolean;
}) {
  g.clearRect(0, 0, W, H);
  const top = 6, bh = H - top - 3;
  const valueOf = o.value ?? velOf, mid = top + bh / 2;
  const px = (s: number) => (o.beatGap ? stepX(s, o.cw) : s * o.cw);
  const endX = Math.min(W, o.x0 + (o.beatGap ? gridW(o.steps, o.cw) : o.steps * o.cw) - o.sx);
  g.fillStyle = T.vizPanel; g.fillRect(0, 0, W, H);
  g.fillStyle = T.viz; g.fillRect(o.x0, 0, endX - o.x0, H);
  g.fillStyle = T.vizGrid2;
  for (const f of [0.25, 0.5, 0.75]) g.fillRect(o.x0, Math.round(top + bh * (1 - f)) + 0.5, endX - o.x0, 1);
  g.fillStyle = T.vizAxis; g.fillRect(o.x0, top, endX - o.x0, 1);
  if (o.bipolar) {
    g.fillRect(o.x0, Math.round(mid) + 0.5, endX - o.x0, 1);
  }
  const spans = o.cells ? stepSpans(o.notes.map(x => x.n)) : [];
  o.notes.forEach(({ n, i }, k) => {
    const v = valueOf(n);
    // in cells a bar stays in its step's column, wherever in the cell the note starts (its shift)
    const x = o.x0 + px(o.cells ? Math.floor(n.step + 1e-3) : n.step) - o.sx, cw = o.cw * (spans[k] ?? 1);
    const w = o.cells ? Math.max(2, cw - 6) : Math.max(3, Math.min(8, n.len * o.cw - 2));
    const bx = o.cells ? x + (cw - w) / 2 : x;
    if (bx > W || bx + w < o.x0 - 4) return;
    const sel = !!o.sel?.has(i);
    const y = top + bh * (1 - v), base = o.bipolar ? mid : top + bh;
    g.fillStyle = rgba(o.color, (o.muted ? 0.35 : 0.75) * (sel ? 1.25 : 1));
    g.fillRect(bx, Math.min(y, base), w, Math.max(1, Math.abs(base - y)));
    g.fillStyle = sel ? T.fgHi : mix(o.color, 60, T.fgHi);
    g.fillRect(bx, y - 1, w, 2);
  });
  // which way is which, over the bars (the first step's bar sits right under the labels)
  if (o.bipolar) {
    g.fillStyle = T.fgHi; g.font = MONO8; g.textAlign = 'right'; g.textBaseline = 'middle';
    g.fillText('R', endX - 4, top + 7); g.fillText('L', endX - 4, top + bh - 6);
  }
}

/** The colour of the Piano roll lane's handles: one per target, so the lane says what it edits. */
/** What the Piano roll's lane edits: the notes' velocity, their own pan, or their fine pitch. */
export type RollLaneMode = 'vel' | 'pan' | 'fine';
export const laneColor = (mode: RollLaneMode) => (mode === 'pan' ? T.pan : mode === 'fine' ? T.green : isCanvasLook() ? GOLD : T.blue);

/**
 * The Piano roll's lane (FL's event editor): one handle per note of the channel — a stem from the
 * base line to the value, a head, and a flag as long as the note. Velocity grows from the floor, pan
 * from the centre line (up = right). Notes that start together (a chord) share a stem position; their
 * flags differ by length, and with a selection the other notes fade and the selected ones are drawn
 * last, in white: those are the ones a stroke changes.
 */
export function drawRollLane(g: CanvasRenderingContext2D, W: number, H: number, o: {
  x0: number; pps: number; sx: number; steps: number; notes: { n: Note; i: number }[]; sel: Set<number>; muted: boolean; mode: RollLaneMode;
  /** While the view scrolls the handles are moved along with it; `of`: what they are drawn from. */
  keep?: RollKeep; moving?: boolean; of?: RestOf;
}): boolean {
  g.clearRect(0, 0, W, H);
  // pan and fine pitch grow both ways from a centre line
  const top = 7, bh = H - top - 5, pan = o.mode !== 'vel';
  const endX = Math.min(W, o.x0 + o.steps * o.pps - o.sx);
  const gold = isCanvasLook();
  g.fillStyle = gold ? GOLD_BG : T.vizPanel; g.fillRect(0, 0, W, H);
  g.fillStyle = gold ? '#080807' : T.viz; g.fillRect(o.x0, 0, endX - o.x0, H);
  g.fillStyle = gold ? 'rgba(255,255,255,0.035)' : T.vizGrid2;
  for (const f of [0.25, 0.5, 0.75]) if (!(pan && f === 0.5)) g.fillRect(o.x0, Math.round(top + bh * (1 - f)) + 0.5, endX - o.x0, 1);
  g.fillStyle = T.vizAxis; g.fillRect(o.x0, top, endX - o.x0, 1);
  const base = pan ? Math.round(top + bh / 2) + 0.5 : top + bh;
  g.fillRect(o.x0, base, endX - o.x0, 1);
  if (pan) {
    g.fillStyle = T.fg6; g.font = MONO8; g.textAlign = 'left'; g.textBaseline = 'middle';
    const fine = o.mode === 'fine';
    g.fillText(fine ? '+12 st' : 'R', o.x0 + 4, top + 7); g.fillText(fine ? '−12 st' : 'L', o.x0 + 4, top + bh - 6);
  }
  const col = laneColor(o.mode), some = o.sel.size > 0;
  /** The flag's, the stem's and the head's colour, for each way a note can look (worked out once a drawing). */
  const inks: string[][] = [];
  // the first note's head reaches a little out of the grid; a note that starts before the view has its head out of sight
  const left = o.x0 - 4;
  let from = left, to = W;
  const one = (g: CanvasRenderingContext2D, { n, i }: { n: Note; i: number }) => {
    const x = Math.round(o.x0 + n.step * o.pps - o.sx), fw = Math.max(5, n.len * o.pps - 2);
    if (x > to + 4 || x + fw < from - 4) return;
    const sel = o.sel.has(i), y = pan ? base - (bh / 2) * (o.mode === 'fine' ? fineOf(n) / FINE_MAX : panOf(n)) : top + bh * (1 - velOf(n));
    const quiet = o.muted || n.muted, a = (quiet ? 0.45 : 1) * (some && !sel ? 0.5 : 1), c = sel ? T.fgHi : col;
    const ink = inks[(quiet ? 1 : 0) + (sel ? 2 : 0)] ??= [rgba(c, 0.3 * a), rgba(c, 0.85 * a), rgba(c, a)];
    g.fillStyle = ink[0]; g.fillRect(x, y - 1, fw, 2); // the flag: the note's length
    g.fillStyle = ink[1]; g.fillRect(x, Math.min(y, base), 2, Math.abs(y - base)); // the stem
    g.fillStyle = ink[2]; g.beginPath(); g.arc(x + 1, y, 3.2, 0, Math.PI * 2); g.fill(); // the head
  };
  const all = (g: CanvasRenderingContext2D) => {
    for (const x of o.notes) if (!o.sel.has(x.i)) one(g, x);
    if (some) for (const x of o.notes) if (o.sel.has(x.i)) one(g, x);
  };
  const dpr = window.devicePixelRatio || 1, had = o.moving && o.of ? o.keep?.get(o.of, { pps: o.pps, sx: o.sx - 4, sy: 0, rowH: 1, kw: left, steps: o.steps }, W, H, dpr, all) : null;
  const part = (x0: number, x1: number, draw: () => void) => { g.save(); g.beginPath(); g.rect(x0, 0, x1 - x0, H); g.clip(); draw(); g.restore(); };
  if (!had) { part(left, W, () => all(g)); return false; }
  part(left, W, () => g.drawImage(had.pic, left * dpr, 0, (W - left) * dpr, H * dpr, had.x, 0, had.w, H));
  for (const b of had.bare) { from = b[0]; to = b[2]; part(from, to, () => all(g)); }
  return !had.exact;
}

/**
 * The graph editor's key lane: one bar per step of the selected channel, its height the key
 * relative to the channel's root (the middle line), ± `span` semitones. `off`: the channel is a
 * melodic line (edit it in the piano roll) — the lane says so instead.
 */
export function drawKeyGraph(g: CanvasRenderingContext2D, W: number, H: number, o: {
  cw: number; sx: number; steps: number; notes: { n: Note; i: number }[]; color: string; root: number; span: number; off: boolean;
}) {
  g.clearRect(0, 0, W, H);
  const top = 6, bh = H - top - 3, endX = Math.min(W, gridW(o.steps, o.cw) - o.sx);
  g.fillStyle = T.vizPanel; g.fillRect(0, 0, W, H);
  g.fillStyle = T.viz; g.fillRect(0, 0, endX, H);
  const yOf = (k: number) => top + bh * (1 - (k - o.root + o.span) / (2 * o.span));
  g.fillStyle = T.vizGrid2;
  for (const d of [-12, -7, -5, 5, 7, 12]) if (Math.abs(d) <= o.span) g.fillRect(0, Math.round(yOf(o.root + d)) + 0.5, endX, 1);
  g.fillStyle = T.vizAxis; g.fillRect(0, Math.round(yOf(o.root)) + 0.5, endX, 1);
  if (o.off) {
    g.fillStyle = T.fg5; g.font = SANS10; g.textAlign = 'left'; g.textBaseline = 'middle';
    g.fillText(t('b.rk.keyOff'), 10, H / 2);
    return;
  }
  g.font = MONO8; g.textAlign = 'center'; g.textBaseline = 'bottom';
  const spans = stepSpans(o.notes.map(x => x.n));
  for (const [j, { n }] of o.notes.entries()) {
    const k = n.p ?? o.root, cw = o.cw * spans[j];
    const x = stepX(n.step, o.cw) - o.sx, w = Math.max(2, cw - 6), bx = x + (cw - w) / 2;
    if (bx > W || bx + w < 0) continue;
    const y0 = yOf(o.root), y = yOf(Math.max(o.root - o.span, Math.min(o.root + o.span, k)));
    g.fillStyle = rgba(o.color, 0.75);
    g.fillRect(bx, Math.min(y, y0), w, Math.max(2, Math.abs(y - y0)));
    g.fillStyle = mix(o.color, 60, T.fgHi); g.fillRect(bx, y - 1, w, 2);
    if (k !== o.root && cw >= 22) { g.fillStyle = T.fg3; g.fillText(noteName(k), x + cw / 2, Math.min(y, y0) - 1); }
  }
}

/** Piano-roll geometry: px per step, scroll (px), row height, keyboard width, steps. */
export interface RollGeo { pps: number; sx: number; sy: number; rowH: number; kw: number; steps: number }
export const rollY = (G: RollGeo, key: number) => (127 - key) * G.rowH - G.sy;
export const rollX = (G: RollGeo, step: number) => G.kw + step * G.pps - G.sx;

/**
 * The note grid's colours, from the theme's tokens. Pitch is read by tone, time by lines:
 * black-key rows are a step darker than white-key rows (FL, Bitwig: a band, not a border), every
 * row has a faint seam (two white keys meet at E/F and B/C) and the octave seam under each C is
 * the strongest horizontal line. Vertically the snap grid's lines are barely there, beats are
 * clear and bars clearer, so the eye finds the bar first and the 16th only when it looks for it.
 */
export function rollPalette() {
  const L = theme.light;
  const ink = T.fgHi;
  return {
    white: L ? T.viz : mix(T.viz, 35, T.bg5),
    black: L ? mix(T.bg5, 90, T.viz) : mix(T.viz, 70, T.bg0),
    // the song's key (Settings → Look → Highlight the key): rows out of it go back under a veil
    // (black and white keep their order beneath it) and its own rows come up a touch, so the
    // scale reads as a pattern without hiding a note written out of it on purpose
    outKey: L ? rgba(T.fg, 0.045) : rgba('#000000', 0.24),
    inKey: L ? rgba(T.blue, 0.025) : rgba('#ffffff', 0.025),
    root: rgba(T.blue, L ? 0.12 : 0.13),
    seam: L ? rgba(ink, 0.05) : rgba('#000000', 0.55),
    octave: rgba(ink, L ? 0.2 : 0.13),
    sub: rgba(ink, L ? 0.045 : 0.035),
    beat: rgba(ink, L ? 0.11 : 0.08),
    bar: rgba(ink, L ? 0.26 : 0.2),
  };
}

/**
 * Piano roll "Gold light" (the Infinite Canvas look): warm black, the rows of the song's key lit
 * softly gold (the root a little more), hairline beats and bars, a cream-and-black keyboard.
 */
function rollBgGold(g: CanvasRenderingContext2D, W: number, H: number, G: RollGeo, root: number, mask: number, grid: number, spb = 16) {
  const k0 = Math.max(0, Math.floor(127 - (G.sy + H) / G.rowH)), k1 = Math.min(127, Math.ceil(127 - G.sy / G.rowH));
  const keyed = root >= 0;
  g.fillStyle = GOLD_BG; g.fillRect(0, 0, W, H);
  for (let k = k0; k <= k1; k++) {
    const y = rollY(G, k);
    if (isBlack(k)) { g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(G.kw, y, W - G.kw, G.rowH); }
    if (!keyed) continue;
    const isRoot = (((k - root) % 12) + 12) % 12 === 0;
    if (isRoot) { g.fillStyle = rgba(GOLD, 0.09); g.fillRect(G.kw, y, W - G.kw, G.rowH); }
    else if (inScale(k, root, mask)) { g.fillStyle = rgba(GOLD, 0.045); g.fillRect(G.kw, y, W - G.kw, G.rowH); }
  }
  const s0 = Math.max(0, Math.floor(G.sx / G.pps)), s1 = Math.ceil((G.sx + W - G.kw) / G.pps);
  for (let k = k0; k <= k1; k++) {
    if (k % 12 === 0) continue;
    g.fillStyle = 'rgba(255,255,255,0.022)'; g.fillRect(G.kw, Math.round(rollY(G, k) + G.rowH) - 1, W - G.kw, 1);
  }
  const u = grid > 0 && grid < 4 ? grid : 1;
  if (u * G.pps >= 7) {
    g.fillStyle = 'rgba(255,255,255,0.022)';
    for (let i = Math.floor(s0 / u); i * u <= s1; i++) {
      const s = i * u;
      if (Math.abs(s / 4 - Math.round(s / 4)) < 1e-6) continue;
      g.fillRect(Math.round(rollX(G, s)), 0, 1, H);
    }
  }
  for (let s = Math.ceil(s0 / 4) * 4; s <= s1; s += 4) {
    g.fillStyle = s % spb === 0 ? 'rgba(255,255,255,0.13)' : 'rgba(255,255,255,0.05)';
    g.fillRect(Math.round(rollX(G, s)), 0, 1, H);
  }
  g.fillStyle = 'rgba(255,255,255,0.08)';
  for (let k = Math.ceil(k0 / 12) * 12; k <= k1; k += 12) g.fillRect(G.kw, Math.round(rollY(G, k) + G.rowH) - 1, W - G.kw, 1);
  const endX = rollX(G, G.steps);
  if (endX < W) { g.fillStyle = 'rgba(0,0,0,0.4)'; g.fillRect(Math.max(G.kw, endX), 0, W - Math.max(G.kw, endX), H); }
}

/** The keyboard beside it: cream and near-black keys with rounded ends; the root's keys warm gold. */
function rollKeysGold(g: CanvasRenderingContext2D, H: number, G: RollGeo, root: number, mask: number) {
  const k0 = Math.max(0, Math.floor(127 - (G.sy + H) / G.rowH)), k1 = Math.min(127, Math.ceil(127 - G.sy / G.rowH));
  const keyed = root >= 0;
  g.fillStyle = GOLD_BG; g.fillRect(0, 0, G.kw, H);
  for (let k = k0; k <= k1; k++) {
    const y = rollY(G, k), b = isBlack(k), kw = b ? G.kw * 0.62 : G.kw - 2;
    const inKey = keyed && inScale(k, root, mask), isRoot = keyed && (((k - root) % 12) + 12) % 12 === 0;
    g.fillStyle = isRoot ? (b ? '#7a5a2e' : '#ecd3a6') : b ? '#17181b' : '#d9d6cf';
    g.beginPath(); rr(g, 0, y + 0.5, kw, G.rowH - 1, Math.min(2, G.rowH / 4)); g.fill();
    if (k % 12 === 0 && G.rowH >= 9) {
      g.fillStyle = '#55524d'; g.font = MONO9; g.textBaseline = 'middle'; g.textAlign = 'right';
      g.fillText(noteName(k), G.kw - 5, y + G.rowH / 2 + 0.5);
    } else if (G.rowH >= 11 && inKey) {
      g.fillStyle = b ? 'rgba(233,184,114,0.8)' : 'rgba(85,82,77,0.8)'; g.font = MONO8; g.textBaseline = 'middle'; g.textAlign = 'right';
      g.fillText(noteName(k).replace(/-?\d+$/, ''), (b ? G.kw * 0.62 : G.kw) - 5, y + G.rowH / 2 + 0.5);
    }
  }
  g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(G.kw - 1, 0, 1, H);
}

function rollBg(g: CanvasRenderingContext2D, W: number, H: number, G: RollGeo, root: number, mask: number, grid: number, spb = 16) {
  if (isCanvasLook()) { rollBgGold(g, W, H, G, root, mask, grid, spb); return; }
  const k0 = Math.max(0, Math.floor(127 - (G.sy + H) / G.rowH)), k1 = Math.min(127, Math.ceil(127 - G.sy / G.rowH));
  // root < 0: no key to show (none is known, or the highlight is off in Settings)
  const P = rollPalette(), keyed = root >= 0, scaled = keyed && mask !== 0xfff;
  g.fillStyle = P.white; g.fillRect(0, 0, W, H);
  for (let k = k0; k <= k1; k++) {
    const y = rollY(G, k);
    if (isBlack(k)) { g.fillStyle = P.black; g.fillRect(G.kw, y, W - G.kw, G.rowH); }
    if (!keyed) continue;
    const isRoot = (((k - root) % 12) + 12) % 12 === 0;
    if (isRoot) { g.fillStyle = P.root; g.fillRect(G.kw, y, W - G.kw, G.rowH); }
    else if (scaled) { g.fillStyle = inScale(k, root, mask) ? P.inKey : P.outKey; g.fillRect(G.kw, y, W - G.kw, G.rowH); }
  }
  // vertical lines: the snap grid's own lines (16ths, triplets, ... when there is room), then
  // beats and bars over them. A grid of a beat or longer shows 16ths, like 1/16.
  const s0 = Math.max(0, Math.floor(G.sx / G.pps)), s1 = Math.ceil((G.sx + W - G.kw) / G.pps);
  // every other beat (bar when zoomed out) a shade lighter, over the key rows and under the lines (4 steps = a beat)
  g.fillStyle = T.gridShade;
  for (const [b, n] of shadeBands(s0 / 4, s1 / 4, shadeUnit(G.pps * 4))) {
    const xa = Math.max(G.kw, Math.round(rollX(G, b * 4))), xb = Math.round(rollX(G, (b + n) * 4));
    if (xb > xa) g.fillRect(xa, 0, xb - xa, H);
  }
  // a seam under every row (the octave's is drawn last, stronger)
  for (let k = k0; k <= k1; k++) {
    if (k % 12 === 0) continue;
    g.fillStyle = P.seam; g.fillRect(G.kw, Math.round(rollY(G, k) + G.rowH) - 1, W - G.kw, 1);
  }
  const u = grid > 0 && grid < 4 ? grid : 1;
  if (u * G.pps >= 7) {
    g.fillStyle = P.sub;
    for (let i = Math.floor(s0 / u); i * u <= s1; i++) {
      const s = i * u;
      if (Math.abs(s / 4 - Math.round(s / 4)) < 1e-6) continue;
      g.fillRect(Math.round(rollX(G, s)), 0, 1, H);
    }
  }
  for (let s = Math.ceil(s0 / 4) * 4; s <= s1; s += 4) {
    g.fillStyle = s % spb === 0 ? P.bar : P.beat;
    g.fillRect(Math.round(rollX(G, s)), 0, 1, H);
  }
  // the octave seam (B under C) over the time lines, so octaves read as one block each
  g.fillStyle = P.octave;
  for (let k = Math.ceil(k0 / 12) * 12; k <= k1; k += 12) g.fillRect(G.kw, Math.round(rollY(G, k) + G.rowH) - 1, W - G.kw, 1);
  // past the pattern end: drawing there makes the pattern longer
  const endX = rollX(G, G.steps);
  if (endX < W) { g.fillStyle = T.shade; g.fillRect(Math.max(G.kw, endX), 0, W - Math.max(G.kw, endX), H); }
}

/** The keyboard beside the grid. A picture of its own: a view that moves in time leaves it as it is. */
function rollKeys(g: CanvasRenderingContext2D, H: number, G: RollGeo, root: number, mask: number) {
  if (isCanvasLook()) { rollKeysGold(g, H, G, root, mask); return; }
  const k0 = Math.max(0, Math.floor(127 - (G.sy + H) / G.rowH)), k1 = Math.min(127, Math.ceil(127 - G.sy / G.rowH));
  const keyed = root >= 0;
  g.fillStyle = T.vizPanel; g.fillRect(0, 0, G.kw, H);
  for (let k = k0; k <= k1; k++) {
    const y = rollY(G, k), b = isBlack(k), kw = b ? G.kw * 0.62 : G.kw - 1;
    const inKey = keyed && inScale(k, root, mask), isRoot = keyed && (((k - root) % 12) + 12) % 12 === 0;
    // the keyboard stays a plain piano (the grid rows already show the song's key): only the root is
    // tinted and the key's notes are lettered, so it never reads as a second, busier pattern
    g.fillStyle = b ? T.keyB : T.keyW;
    g.fillRect(0, y + 0.5, kw, G.rowH - 1);
    if (isRoot) { g.fillStyle = rgba(T.blue, b ? 0.35 : 0.18); g.fillRect(0, y + 0.5, kw, G.rowH - 1); }
    if (k % 12 === 0 && G.rowH >= 9) {
      g.fillStyle = T.keyWText; g.font = MONO9; g.textBaseline = 'middle'; g.textAlign = 'right';
      g.fillText(noteName(k), G.kw - 4, y + G.rowH / 2 + 0.5);
    } else if (G.rowH >= 11 && keyed && inKey) {
      // the other notes of the song's key, by letter only (the octave is on the C): where the scale is on the keyboard
      g.fillStyle = b ? rgba(T.keyBText, 0.8) : rgba(T.keyWText, 0.75); g.font = MONO8; g.textBaseline = 'middle'; g.textAlign = 'right';
      g.fillText(noteName(k).replace(/-?\d+$/, ''), (b ? G.kw * 0.62 : G.kw) - 4, y + G.rowH / 2 + 0.5);
    }
  }
  g.fillStyle = T.line2; g.fillRect(G.kw - 1, 0, 1, H);
}

/** How far a gold note's glow reaches, in device px (a canvas blur does not scale with the page). */
const GLOW = 8, GLOW_SEL = 12;
const goldStamps = new Map<string, HTMLCanvasElement | ImageBitmap>();
/**
 * A gold note with its glow, painted once per size and then stamped. Blurring every note again on
 * every frame is what made a drag in an ordinary beat run at 10 frames a second on a slow computer.
 * `w`, `h` and `r` (the bar and its corners) in device px.
 */
function goldStamp(w: number, h: number, r: number, sel: boolean): HTMLCanvasElement | ImageBitmap {
  const key = w + '|' + h + '|' + r + '|' + sel;
  const had = goldStamps.get(key); if (had) return had;
  // zooming goes through many sizes: start over rather than keep them all
  if (goldStamps.size > 400) goldStamps.clear();
  const blur = sel ? GLOW_SEL : GLOW, pad = blur * 2;
  // a finished picture is cheaper to stamp than a canvas, which the browser copies first on every use
  const off = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w + pad * 2, h + pad * 2) : null, cv = off ?? document.createElement('canvas');
  cv.width = w + pad * 2; cv.height = h + pad * 2;
  const g = cv.getContext('2d') as CanvasRenderingContext2D;
  const grd = g.createLinearGradient(0, pad, 0, pad + h);
  grd.addColorStop(0, sel ? '#fff4dc' : GOLD_HI); grd.addColorStop(1, sel ? GOLD_HI : GOLD_LO);
  g.shadowColor = rgba(GOLD, sel ? 0.9 : 0.5); g.shadowBlur = blur; g.fillStyle = grd;
  g.beginPath(); rr(g, pad, pad, w, h, r); g.fill();
  const pic = off?.transferToImageBitmap ? off.transferToImageBitmap() : (cv as HTMLCanvasElement);
  goldStamps.set(key, pic);
  return pic;
}
/** Draws a gold note's bar at (x, y) css px, on a canvas set to device px. A long one is a stamp's two ends with its middle stretched between them. */
function goldBar(g: CanvasRenderingContext2D, dpr: number, x: number, y: number, w: number, h: number, r: number, sel: boolean) {
  const X = Math.round(x * dpr), Y = Math.round(y * dpr), W = Math.max(1, Math.round((x + w) * dpr) - X), H = Math.max(1, Math.round((y + h) * dpr) - Y);
  const blur = sel ? GLOW_SEL : GLOW, pad = blur * 2, R = Math.min(Math.round(r * dpr), W / 2, H / 2);
  // an end holds the corner and the stretch in which the glow above and below fades towards it
  const end = Math.ceil(r * dpr) + pad, full = end * 2 + 2;
  if (W <= full) g.drawImage(goldStamp(W, H, R, sel), X - pad, Y - pad);
  else {
    const cv = goldStamp(full, H, R, sel), a = pad + end, hh = H + pad * 2;
    g.drawImage(cv, 0, 0, a, hh, X - pad, Y - pad, a, hh);
    g.drawImage(cv, a, 0, 2, hh, X - pad + a, Y - pad, W - end * 2, hh);
    g.drawImage(cv, a + 2, 0, a, hh, X + W - end, Y - pad, a, hh);
  }
}

/**
 * The grid with every note that is not selected, kept as one picture while only the selection moves
 * (a drag, a resize) or nothing does (the pointer passing over the keys, a marquee, the stamp's
 * ghost). A view that moves is painted on the second frame that can use it, so scrolling and zooming,
 * where every frame is a new view, never pay for a picture that is thrown away. An edit in a view that
 * rests is painted at once, and a note that is placed is only added to the picture there is.
 */
export class RollRest {
  private readonly layer = new Layer();
  private of: RestOf | null = null;
  private n = 0;
  /** The picture for `of`, or null while this frame should be drawn directly. */
  get(of: RestOf, W: number, H: number, draw: (g: CanvasRenderingContext2D) => void, add: (g: CanvasRenderingContext2D, notes: number[]) => void): CanvasImageSource | null {
    const was = this.of;
    if (!was || !sameRest(was, of)) {
      this.of = of;
      const more = was && restGrew(was, of), pic = more && this.layer.add(W, H, String(this.n), g => add(g, more));
      if (pic) return pic;
      this.n++;
      if (!was || was.key !== of.key) return null;
    }
    return this.layer.get(W, H, String(this.n), draw);
  }
}

/** A full drawing of the notes that takes longer than this (ms) does not fit in a frame next to the rest of the app. */
const HEAVY_MS = 2;
/** More of the grid than this is new to a kept picture: a new one is made. */
const MAX_BARE = 0.4;
/** Where a kept picture of the notes goes (canvas px), and the parts of the grid it leaves bare (x0, y0, x1, y1). */
export interface Kept { pic: CanvasImageSource; x: number; y: number; w: number; h: number; bare: [number, number, number, number][]; /** It is the view itself, as sharp as drawn. */ exact: boolean; /** Under a zoom: its shapes are not true until it rests. */ stretched: boolean }
/**
 * Scrolling and zooming the roll: the notes as they were drawn last are moved along, and only the edges
 * that come into view are drawn. A zoom stretches them, so it does this only where a full drawing takes
 * long (many notes, a small computer). All of it is drawn sharp again once the view rests.
 */
export class RollKeep {
  /** How long the last full drawing took (ms). */
  cost = 0;
  private readonly layer = new Layer();
  private of: RestOf | null = null;
  private notes: Note[] | null = null;
  private g: RollGeo | null = null; private n = 0;
  /** Null: draw the notes themselves. */
  get(of: RestOf, G: RollGeo, W: number, H: number, dpr: number, draw: (g: CanvasRenderingContext2D) => void): Kept | null {
    const was = this.g, zoomed = !!was && (was.pps !== G.pps || was.rowH !== G.rowH), edited = this.notes !== of.notes;
    this.notes = of.notes;
    // notes under a drag that scrolls the view: every frame is another picture
    if (edited || (zoomed && this.cost < HEAVY_MS)) { this.of = null; this.g = G; return null; }
    if (was && this.of && sameRest(this.of, of)) {
      const rx = G.pps / was.pps, ry = G.rowH / was.rowH, snap = (v: number, r: number) => (r === 1 ? Math.round(v * dpr) / dpr : v);
      const x = snap(G.kw + was.sx * rx - G.sx, rx), y = snap(was.sy * ry - G.sy, ry), w = (W - G.kw) * rx, h = H * ry;
      const x0 = clamp(x, G.kw, W), x1 = clamp(x + w, G.kw, W), y0 = clamp(y, 0, H), y1 = clamp(y + h, 0, H);
      if (rx > 0.6 && rx < 1.6 && ry > 0.6 && ry < 1.6 && (x1 - x0) * (y1 - y0) > (W - G.kw) * H * (1 - MAX_BARE)) {
        const bare = ([[G.kw, 0, x0, H], [x1, 0, W, H], [x0, 0, x1, y0], [x0, y1, x1, H]] as Kept['bare']).filter(b => b[2] - b[0] > 0.01 && b[3] - b[1] > 0.01);
        return { pic: this.layer.get(W, H, String(this.n), draw), x, y, w, h, bare, exact: !bare.length && rx === 1 && ry === 1 && x === G.kw && y === 0, stretched: rx !== 1 || ry !== 1 };
      }
    }
    this.of = of; this.g = G; this.n++;
    return { pic: this.layer.get(W, H, String(this.n), draw), x: G.kw, y: 0, w: W - G.kw, h: H, bare: [], exact: true, stretched: false };
  }
}

/** Draws the grid and its notes; true when they were moved along with a view that is under way, to be drawn again once it rests. */
export function drawRoll(g: CanvasRenderingContext2D, W: number, H: number, G: RollGeo, layer: Layer, o: {
  pt: Pattern; ch: Channel; chans: Map<Id, Channel>; sel: Set<number>; root: number; mask: number;
  /** Snap grid in steps: its lines are drawn (triplet grids get triplet lines). */
  grid: number; hoverKey: number | null; lit?: number[]; marquee: { x0: number; y0: number; x1: number; y1: number } | null;
  /** Steps in one bar of the pattern's own grid (the signature where it plays, 16 in 4/4). */
  spb?: number;
  /** Ctrl+right-drag: the box the view will zoom to (dashed, no fill: it selects nothing). */
  zoomBox?: { x0: number; y0: number; x1: number; y1: number } | null;
  /** Chord-stamp tool: what a click at this cell would write (ghosted, dashed outline). */
  stampGhost?: { s: number; len: number; pitches: number[] } | null;
  /** The slice tool's line, or the playback tool's scrub line (canvas px). */
  cutLine?: { x0: number; y0: number; x1: number; y1: number } | null;
  /** Alt+V (FL): the other channels' notes are not shown. */
  noGhosts?: boolean;
  /** The time selection (steps): the loop range, faint over the grid. */
  range?: { from: number; to: number } | null;
  /** Keeps the keyboard. */
  keys: Layer;
  /** Keeps what a drag leaves alone from frame to frame. */
  rest?: RollRest;
  /** The view is moving right now: the notes are moved along with it. */
  keep?: RollKeep; moving?: boolean;
}): boolean {
  const gold = isCanvasLook(), view = ['roll', gold ? 'gold' : 'std', G.pps, G.sx, G.sy, G.rowH, G.kw, G.steps, o.root, o.mask, o.grid, o.spb].join('|');
  const dpr = window.devicePixelRatio || 1;
  /** The part of the grid being drawn (canvas px): all of it, or an edge that comes into view (its notes' glow reaches in from beside it). */
  let from = G.kw, to = W, top = 0, bottom = H, near = 0, names = true;
  const outside = (x: number, y: number, w: number) => x > to + near || x + w < from - near || y > bottom + near || y + G.rowH < top - near;
  const note = (g: CanvasRenderingContext2D, n: Note, i: number) => {
    if (n.ch !== o.ch.id) return;
    const k = keyOf(n, o.ch), x = rollX(G, n.step), y = rollY(G, k), w = noteWidth(n, G.pps);
    if (outside(x, y, w)) return;
    const sel = o.sel.has(i), v = velOf(n);
    if (n.muted) {
      // FL's muted note: still there, greyed out — a dark body with its channel's outline, so it
      // reads apart from the borderless ghosts of other channels
      g.fillStyle = sel ? mix(o.ch.color, 30, theme.light ? '#000000' : '#ffffff') : mix(o.ch.color, 14, T.viz);
      g.beginPath(); rr(g, x, y + 0.5, w, G.rowH - 1, 2.5); g.fill();
      g.strokeStyle = sel ? T.fgHi : rgba(o.ch.color, 0.7); g.lineWidth = 1;
      g.beginPath(); rr(g, x + 0.5, y + 1, w - 1, G.rowH - 2, 2.5); g.stroke();
      if (names && w > 26 && G.rowH >= 11) { g.fillStyle = rgba(sel ? T.onFill : T.fgHi, 0.45); g.fillText(noteName(k), x + 4, y + G.rowH / 2 + 0.5); }
      return;
    }
    if (n.slide) {
      // FL's slide note: a note like the others, darker (it has no sound of its own), with a ramp
      // triangle at its start (the slide icon)
      g.fillStyle = sel ? mix(o.ch.color, 40, theme.light ? '#000000' : '#ffffff') : mix(o.ch.color, 38, T.viz);
      g.beginPath(); rr(g, x, y + 0.5, w, G.rowH - 1, 2.5); g.fill();
      g.strokeStyle = sel ? T.fgHi : o.ch.color; g.lineWidth = 1;
      g.beginPath(); rr(g, x + 0.5, y + 1, w - 1, G.rowH - 2, 2.5); g.stroke();
      const th = G.rowH - 5, tw = Math.min(w - 3, Math.max(5, th * 1.3));
      g.fillStyle = sel ? T.fgHi : mix(o.ch.color, 70, '#ffffff');
      g.beginPath(); g.moveTo(x + 2, y + G.rowH - 2.5); g.lineTo(x + 2 + tw, y + G.rowH - 2.5); g.lineTo(x + 2 + tw, y + G.rowH - 2.5 - th); g.closePath(); g.fill();
      if (names && w > tw + 26 && G.rowH >= 11) { g.fillStyle = sel ? rgba(T.onFill, 0.9) : T.fgHi; g.fillText(noteName(k), x + 5 + tw, y + G.rowH / 2 + 0.5); }
      return;
    }
    if (gold) {
      // Gold light: a glowing gold bar, louder = brighter; a selected note is lit near-white
      const r = Math.min(4, (G.rowH - 1) / 2), a = 0.45 + 0.55 * v;
      g.globalAlpha = sel ? 1 : a;
      g.setTransform(1, 0, 0, 1, 0, 0);
      goldBar(g, dpr, x, y + 0.5, w, G.rowH - 1, r, sel);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.globalAlpha = 1;
      if (sel) { g.strokeStyle = '#ffffff'; g.lineWidth = 1; g.beginPath(); rr(g, x + 0.5, y + 1, w - 1, G.rowH - 2, r); g.stroke(); }
      if (n.trig || w > 10) { g.fillStyle = 'rgba(42,29,12,0.35)'; g.fillRect(x + w - 3, y + 3, 1, G.rowH - 6); }
      if (names && w > 26 && G.rowH >= 11) { g.fillStyle = '#2a1d0c'; g.fillText(noteName(k), x + 5, y + G.rowH / 2 + 0.5); }
      return;
    }
    g.fillStyle = sel ? mix(o.ch.color, 55, theme.light ? '#000000' : '#ffffff') : mix(o.ch.color, Math.round(45 + 55 * v), T.viz);
    g.beginPath(); rr(g, x, y + 0.5, w, G.rowH - 1, 2.5); g.fill();
    g.strokeStyle = sel ? T.fgHi : rgba('#000000', theme.light ? 0.25 : 0.45); g.lineWidth = 1;
    g.beginPath(); rr(g, x + 0.5, y + 1, w - 1, G.rowH - 2, 2.5); g.stroke();
    // resize grip
    if (n.trig || w > 10) { g.fillStyle = rgba(T.onFill, 0.35); g.fillRect(x + w - 3, y + 3, 1, G.rowH - 6); }
    if (names && w > 26 && G.rowH >= 11) { g.fillStyle = rgba(T.onFill, 0.85); g.fillText(noteName(k), x + 4, y + G.rowH / 2 + 0.5); }
  };
  const inGrid = (g: CanvasRenderingContext2D, draw: () => void) => {
    g.save();
    g.beginPath(); g.rect(from, top, to - from, bottom - top); g.clip();
    draw();
    g.restore();
  };
  const grid = (g: CanvasRenderingContext2D) => {
    g.clearRect(0, 0, W, H);
    const bg = layer.get(W, H, view, (gg, w, h) => rollBg(gg, w, h, G, o.root, o.mask, o.grid, o.spb));
    g.drawImage(bg, 0, 0, W, H);
    const keys = o.keys.get(G.kw, H, ['keys', gold ? 'gold' : 'std', G.sy, G.rowH, G.kw, o.root, o.mask].join('|'), gg => rollKeys(gg, H, G, o.root, o.mask));
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(keys, 0, 0); g.restore();
    if (o.range) {
      const r = o.range;
      inGrid(g, () => {
        const x0 = rollX(G, r.from), x1 = rollX(G, r.to), c = gold ? T.blue : T.green;
        g.fillStyle = rgba(c, 0.045); g.fillRect(x0, 0, x1 - x0, H);
        g.fillStyle = rgba(c, 0.35); g.fillRect(Math.round(x0), 0, 1, H); g.fillRect(Math.round(x1) - 1, 0, 1, H);
      });
    }
  };
  /** The other channels' notes and this one's: without the selected ones, or with them on top. */
  const notes = (g: CanvasRenderingContext2D, all: boolean) => {
    // ghost notes: the pattern's other channels, faint (double right-click one to edit its channel)
    if (!o.noGhosts) for (const n of o.pt.notes) {
      if (n.ch === o.ch.id) continue;
      const c = o.chans.get(n.ch); if (!c) continue;
      const x = rollX(G, n.step), y = rollY(G, keyOf(n, c)), w = noteWidth(n, G.pps);
      if (outside(x, y, w)) continue;
      g.fillStyle = rgba(c.color, gold ? 0.12 : 0.16); g.fillRect(x, y + 1, w, G.rowH - 2);
    }
    // this channel's loop (FL 20.1's channel looping): its cell repeats, faint like the
    // other ghosts — what actually sounds past the step you are editing
    const loop = loopStepsOf(o.pt, o.ch.id);
    if (loop > 0) {
      const end = Math.round(o.pt.len * 4);
      for (const n of o.pt.notes) {
        if (n.ch !== o.ch.id || n.step >= loop) continue;
        const y = rollY(G, keyOf(n, o.ch)), w = noteWidth(n, G.pps);
        for (let k = 1; ; k++) {
          const s = n.step + k * loop;
          if (s >= end) break;
          const x = rollX(G, s);
          if (x > to) break;
          if (x + w < from) continue;
          g.fillStyle = rgba(o.ch.color, 0.16);
          g.fillRect(x, y + 1, w, G.rowH - 2);
        }
      }
    }
    g.font = SANS10; g.textBaseline = 'middle'; g.textAlign = 'left';
    o.pt.notes.forEach((n, i) => { if (!o.sel.has(i)) note(g, n, i); });
    // the selection on top: it is what moves
    if (all) for (const i of o.sel) if (o.pt.notes[i]) note(g, o.pt.notes[i], i);
  };
  const some = (g: CanvasRenderingContext2D, which: Iterable<number>) => {
    g.font = SANS10; g.textBaseline = 'middle'; g.textAlign = 'left';
    for (const i of which) if (o.pt.notes[i]) note(g, o.pt.notes[i], i);
  };
  const of = (key: unknown[]): RestOf => ({ key: key.join('|'), loop: loopStepsOf(o.pt, o.ch.id), pt: o.pt.id, notes: o.pt.notes, sel: o.sel, ch: o.ch, chans: o.chans });
  // the notes themselves know where they are: a moved view is the same picture, moved
  const flat = o.moving ? o.keep?.get(of([gold, G.kw, W, H, theme.epoch, fonts.epoch, !!o.noGhosts, o.pt.len, dpr]), G, W, H, dpr, gg => inGrid(gg, () => notes(gg, true))) : null;
  if (flat) {
    grid(g);
    inGrid(g, () => g.drawImage(flat.pic, G.kw * dpr, 0, (W - G.kw) * dpr, H * dpr, flat.x, flat.y, flat.w, flat.h));
    near = GLOW_SEL; names = !flat.stretched; // an edge under a zoom is there for a moment: its notes get their names when it rests
    for (const b of flat.bare) { [from, top, to, bottom] = b; inGrid(g, () => notes(g, true)); }
    from = G.kw; to = W; top = near = 0; bottom = H; names = true;
  } else {
    const t0 = performance.now();
    const picture = o.rest?.get(of([view, o.range?.from, o.range?.to, !!o.noGhosts, o.pt.len, dpr]), W, H, gg => { grid(gg); inGrid(gg, () => notes(gg, false)); },
      (gg, more) => inGrid(gg, () => some(gg, more)));
    if (picture) {
      g.clearRect(0, 0, W, H); g.drawImage(picture, 0, 0, W, H);
      inGrid(g, () => some(g, o.sel));
    } else { grid(g); inGrid(g, () => notes(g, true)); if (o.keep) o.keep.cost = performance.now() - t0; }
  }
  g.save();
  g.beginPath(); g.rect(G.kw, 0, W - G.kw, H); g.clip();
  if (o.stampGhost) {
    const gh = o.stampGhost, w = Math.max(3, gh.len * G.pps - 1), x = rollX(G, gh.s);
    for (const k of gh.pitches) {
      const y = rollY(G, k);
      g.fillStyle = rgba(o.ch.color, 0.32);
      g.beginPath(); rr(g, x, y + 0.5, w, G.rowH - 1, 2.5); g.fill();
      g.strokeStyle = rgba(o.ch.color, 0.95); g.lineWidth = 1; g.setLineDash([3, 2]);
      g.beginPath(); rr(g, x + 0.5, y + 1, w - 1, G.rowH - 2, 2.5); g.stroke();
      g.setLineDash([]);
    }
  }
  if (o.marquee) {
    const m = o.marquee, x = Math.min(m.x0, m.x1), y = Math.min(m.y0, m.y1);
    g.fillStyle = rgba(T.blue, 0.12); g.fillRect(x, y, Math.abs(m.x1 - m.x0), Math.abs(m.y1 - m.y0));
    g.strokeStyle = rgba(T.blue, 0.8); g.strokeRect(x + 0.5, y + 0.5, Math.abs(m.x1 - m.x0), Math.abs(m.y1 - m.y0));
  }
  if (o.cutLine) {
    const l = o.cutLine;
    g.strokeStyle = T.fgHi; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(l.x0, l.y0); g.lineTo(l.x1, l.y1); g.stroke();
  }
  if (o.zoomBox) {
    const m = o.zoomBox, x = Math.min(m.x0, m.x1), y = Math.min(m.y0, m.y1);
    g.strokeStyle = T.fgHi; g.lineWidth = 1; g.setLineDash([4, 3]);
    g.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(Math.abs(m.x1 - m.x0)), Math.round(Math.abs(m.y1 - m.y0)));
    g.setLineDash([]);
  }
  g.restore();
  // keys sounding: clicked on the keyboard, or played from the typing keyboard
  for (const k of o.hoverKey != null ? [o.hoverKey, ...(o.lit ?? [])] : o.lit ?? []) {
    const y = rollY(G, k);
    if (y > H || y + G.rowH < 0) continue;
    g.fillStyle = gold ? rgba(GOLD, 0.85) : rgba(T.blue, 0.45); g.fillRect(0, y + 0.5, G.kw - 1, G.rowH - 1);
  }
  return !!flat && !flat.exact;
}

/** A note of a pattern recording that runs (telemetry `RecNoteF`): steps, MIDI key, velocity 0..1. */
export interface LiveRecNote { ch: Id; key: number; vel: number; step: number; len: number }

/**
 * The pattern recording's notes over the roll, as they are played (FL shows a take while it is
 * recorded): the shown channel's like its notes with a record-red outline, a held key's note
 * growing to the playhead with a red end; other channels' faint, like ghost notes. Drawn on
 * top of the roll (`drawRoll` drew it just before).
 */
export function drawRecNotes(g: CanvasRenderingContext2D, W: number, H: number, G: RollGeo, chId: Id, chans: Map<Id, Channel>, done: readonly (LiveRecNote | undefined)[], held: readonly LiveRecNote[]) {
  if (!done.length && !held.length) return;
  g.save();
  g.beginPath(); g.rect(G.kw, 0, W - G.kw, H); g.clip();
  g.font = SANS10; g.textBaseline = 'middle'; g.textAlign = 'left';
  const one = (n: LiveRecNote, open: boolean) => {
    const c = chans.get(n.ch); if (!c) return;
    const x = rollX(G, n.step), y = rollY(G, n.key), w = Math.max(3, n.len * G.pps - 1);
    if (x > W || x + w < G.kw || y > H || y + G.rowH < 0) return;
    if (n.ch !== chId) { g.fillStyle = rgba(c.color, 0.22); g.fillRect(x, y + 1, w, G.rowH - 2); return; }
    g.fillStyle = mix(c.color, Math.round(45 + 55 * Math.min(1, Math.max(0, n.vel))), T.viz);
    g.beginPath(); rr(g, x, y + 0.5, w, G.rowH - 1, 2.5); g.fill();
    g.strokeStyle = T.red; g.lineWidth = 1.5;
    g.beginPath(); rr(g, x + 0.75, y + 1.25, w - 1.5, G.rowH - 2.5, 2.5); g.stroke();
    if (open) { g.fillStyle = T.red; g.fillRect(x + w - 2, y + 1, 2, G.rowH - 2); }
    if (w > 26 && G.rowH >= 11) { g.fillStyle = rgba(T.onFill, 0.85); g.fillText(noteName(n.key), x + 4, y + G.rowH / 2 + 0.5); }
  };
  for (const n of done) if (n) one(n, false);
  for (const n of held) one(n, true);
  g.restore();
}
