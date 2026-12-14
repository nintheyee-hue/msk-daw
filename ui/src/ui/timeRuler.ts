// The time ruler of the Playlist, the Piano roll and the Pitch editor: one look and one set of
// gestures. Click = the start position (playback jumps there), drag = a loop range, drag a
// loop edge = move it, Shift+drag inside = move the whole loop, double-click = no loop. Snaps
// to the grid; Alt = free. Each view says what its beats are and where loops go. The bar lines
// and numbers follow the signature map (`sigs`, lib/signatures.ts): a bar is 4·num/den beats,
// so under mid-song meters the lines fall unevenly and the beat labels count within their own
// bar. No `sigs` (or an empty one) is the constant 4/4 ruler.
import { clamp } from '../lib/format';
import type { BeatRange } from '../lib/patLoop';
import { dragLoop, drawnLoop, loopEdgeAt, sameRange } from '../lib/rulerEdit';
import { snapRound } from '../lib/snap';
import { sigText, barAt, barBeatsAt, barLines, beatAtBar, isBarStart, type SigPoint } from '../lib/signatures';
import { t } from '../lib/i18n';
import { dblCheck, track } from './drag';
import { isCanvasLook, rgba, T } from './theme';

/** Ruler height (px). */
export const RULER_H = 26;

const BEAT_LABEL_MIN_PX = 48;
const SIXTEENTH_TICK_MIN_PX = 16;
// Infinite (board 9A): JetBrains Mono; every fourth bar number big and bright, the rest small
const BAR_FONT_MONO = '400 10px "JetBrains Mono", "Geist Mono Variable", monospace';
const BAR_FONT_BIG_MONO = '600 13px "JetBrains Mono", "Geist Mono Variable", monospace';
let BAR_FONT = BAR_FONT_MONO, BAR_FONT_BIG = BAR_FONT_BIG_MONO;
const BEAT_FONT = '400 10px "JetBrains Mono", "Geist Mono Variable", monospace';
const SIG_FONT = '600 10px "JetBrains Mono", "Geist Mono Variable", monospace';
const RULER_CLASSIC = { bg: '#121212', big: '#d8d2ca', small: '#8a8178', bigLine: 'rgba(216,210,202,.33)', line: '#2c2c2c', tick: '#3a3a3a' };
// Infinite Canvas look: quiet numbers in the light face on the warm black, the loop in gold
const RULER_CANVAS = { bg: '#0c0d10', big: '#a9aab0', small: '#5d6066', bigLine: 'rgba(255,255,255,.08)', line: '#1b1d21', tick: '#22242a' };
let RULER = RULER_CLASSIC;

/**
 * Draws the ruler `W` px wide: beat `b` at x = b × bw − offX. Bar numbers count from beat 0
 * (bar 1); `loop` is the green band, `start` the start marker (none: not drawn). `sigs` is
 * the stored signature list — the boundaries follow the map it compiles to.
 */
export function drawRuler(g: CanvasRenderingContext2D, offX: number, W: number, bw: number, loop: BeatRange | null | undefined, start: number | null, H = RULER_H, sigs?: readonly SigPoint[]) {
  const cv = isCanvasLook();
  RULER = cv ? RULER_CANVAS : RULER_CLASSIC;
  BAR_FONT = cv ? '400 11px "Fira Sans", "DM Sans", sans-serif' : BAR_FONT_MONO;
  BAR_FONT_BIG = cv ? '400 13px "Fira Sans", "DM Sans", sans-serif' : BAR_FONT_BIG_MONO;
  const loopCol = cv ? T.blue : T.green;
  g.fillStyle = RULER.bg; g.fillRect(0, 0, W, H);
  if (!(bw > 0)) return;
  g.save(); g.translate(-offX, 0);
  const x0 = offX, x1 = offX + W;
  if (loop) {
    g.fillStyle = rgba(loopCol, cv ? 0.08 : 0.16); g.fillRect(loop.a * bw, 0, (loop.b - loop.a) * bw, H);
  }
  // Sixteenths have short ticks. Only beats and bars have numbers.
  const sixteenthW = bw / 4;
  if (sixteenthW >= SIXTEENTH_TICK_MIN_PX) {
    g.fillStyle = RULER.tick;
    for (let s = Math.max(0, Math.floor(x0 / sixteenthW)); s * sixteenthW <= x1; s++) {
      if (s % 4) g.fillRect(Math.round(s * sixteenthW), H - 4, 1, 4);
    }
  }
  // Infinite Canvas (the drawings): no tick on every beat at song zoom, the ruler stays quiet
  if (bw >= 3 && (!cv || bw >= BEAT_LABEL_MIN_PX)) {
    g.font = BEAT_FONT;
    for (let b = Math.max(0, Math.floor(x0 / bw)); b * bw <= x1; b++) {
      const x = Math.round(b * bw);
      g.fillStyle = RULER.line; g.fillRect(x, H - 8, 1, 8);
      if (bw >= BEAT_LABEL_MIN_PX && !isBarStart(sigs ?? [], b)) {
        g.fillStyle = RULER.small;
        // bar:beat within its own bar, the first two fields of the transport's readout
        const bar = barAt(sigs ?? [], b);
        g.fillText(`${bar + 1}:${Math.round(b - beatAtBar(sigs ?? [], bar)) + 1}`, x + 4, H - 11);
      }
    }
  }
  // one line per bar line of the map, decimated at zooms too dense to number every bar
  const barW = bw * barBeatsAt(sigs ?? [], (x0 + x1) / (2 * bw));
  const step0 = barW < 4 ? 32 : barW < 9 ? 16 : barW < 16 ? 8 : barW < 36 ? 4 : barW < 64 ? 2 : 1;
  const barStep = cv && barW < 64 ? Math.max(step0 * 2, 4) : step0;
  for (const { beat, bar } of barLines(sigs ?? [], x0 / bw, x1 / bw + 1 / bw)) {
    if (bar % barStep) continue;
    const x = Math.round(beat * bw), big = bar % 4 === 0;
    g.fillStyle = big ? RULER.bigLine : RULER.line; if (cv) g.fillRect(x, H - 7, 1, 7); else g.fillRect(x, 0, 1, H);
    g.font = big ? BAR_FONT_BIG : BAR_FONT;
    g.fillStyle = big ? RULER.big : RULER.small; if (cv) g.globalAlpha = 0.55;
    if (!cv || barW >= 36) g.fillText(String(bar + 1), x + 3, H - 5); g.globalAlpha = 1;
  }
  if (loop) {
    g.fillStyle = loopCol; g.fillRect(Math.round(loop.a * bw), 0, 1, H); g.fillRect(Math.round(loop.b * bw) - 1, 0, 1, H);
  }
  if (start != null) {
    const sx = start * bw;
    g.fillStyle = loopCol; g.beginPath(); g.moveTo(sx - 5, 0); g.lineTo(sx + 5, 0); g.lineTo(sx, 7); g.closePath(); g.fill();
  }
  g.restore();
  if (!cv) { g.fillStyle = T.bg0; g.fillRect(0, H - 1, W, 1); }
}

/** Chip size of a signature label, and the hit radius around it. */
export const SIG_CHIP_R = 22;

/** Draws the signature changes as small "3/4" chips along the top of the ruler (the change
 *  lives on the ruler itself — no third strip). `hover` highlights the dragged/pointed one. */
export function drawSigChips(g: CanvasRenderingContext2D, offX: number, W: number, bw: number, sigs: readonly SigPoint[] | undefined, hover: number | null) {
  if (!(bw > 0)) return;
  g.save(); g.translate(-offX, 0);
  g.font = SIG_FONT;
  (sigs ?? []).forEach((p, i) => {
    const x = p.beat * bw;
    if (x < offX - SIG_CHIP_R || x > offX + W + SIG_CHIP_R) return;
    const label = sigText(p);
    const w = g.measureText(label).width + 8;
    const y = 2;
    g.fillStyle = i === hover ? rgba(T.blueHi, 0.95) : rgba(T.blue, 0.85);
    g.beginPath();
    const h = 14, r = 4;
    g.roundRect(x + 2, y, w, h, r);
    g.fill();
    g.fillStyle = '#0e1116';
    g.fillText(label, x + 6, y + 10.5);
  });
  g.restore();
}

/** The index of the signature change under client beat `beat` (within `SIG_CHIP_R` px),
 *  or null. Two overlapping chips pick the nearer. */
export function sigHit(sigs: readonly SigPoint[] | undefined, beat: number, bw: number): number | null {
  let best = -1, bd = SIG_CHIP_R / bw;
  (sigs ?? []).forEach((p, i) => {
    const d = Math.abs(p.beat - beat);
    if (d <= bd) { bd = d; best = i; }
  });
  return best >= 0 ? best : null;
}

/** What a ruler measures and where its gestures go. */
export interface RulerHost {
  /** Beat under client x (unsnapped; read live: the view may scroll during a drag). */
  beatAt(clientX: number): number;
  /** Px per beat now. */
  bw(): number;
  /** Grid unit in beats (Alt: free = 0). */
  unit(alt: boolean): number;
  /** Position snap for "Snap: bar": a host on the signature map snaps to its bar lines
   *  (which may fall between beats); the default snaps to plain `unit` multiples. */
  snapAt?(beat: number, alt: boolean): number;
  /** The last beat a position or a loop can reach. */
  max(): number;
  /** The loop range shown on this ruler. */
  loop(): BeatRange | null;
  /** A loop edit once the pointer really moves: `set` on each move, `end` on release (one undo step where loops are undoable). */
  edit(label: string): { set(r: BeatRange): void; end(): void };
  /** Double-click: the loop goes. */
  clear(): void;
  /** Click: the start position. */
  seek(beat: number): void;
  /** A loop was drawn (not an edge move): the view goes to its start. */
  drawn(r: BeatRange): void;
  /** Pointer tracking for drags (the Playlist's auto-scrolls at the edges). */
  track?: (move: (e: PointerEvent) => void, up: (e: PointerEvent) => void, cursor: string) => void;
  /** Double-click key: one per ruler. */
  key: string;
  /** The host handles double presses itself (the marker strip's empty space adds a marker
   *  on one): the ruler skips its own double-press stamp, so both share one tap tracker
   *  instead of fighting over it. */
  noDbl?: boolean;
  /** A right-click that did not drag (the ruler's menu). Opened on release, so a right-drag never pops it. */
  menu?: (e: PointerEvent) => void;
}

/** The cursor over a ruler at `e`: a loop edge resizes, Shift inside the loop grabs it. */
export function rulerCursor(h: RulerHost, e: PointerEvent | MouseEvent): string {
  const ed = loopEdgeAt(h.loop(), h.beatAt(e.clientX), h.bw(), e.shiftKey);
  return ed === 'a' || ed === 'b' ? 'ew-resize' : ed === 'body' ? 'grab' : 'pointer';
}

/**
 * A press on a ruler. Right-drag draws the loop as a left drag does (FL: a time selection with
 * either button), a right-click without a drag opens the ruler's menu instead.
 */
export function rulerDown(h: RulerHost, e: PointerEvent) {
  if (e.button === 2) return rightDown(h, e);
  if (e.button !== 0) return;
  e.preventDefault();
  if (!h.noDbl && dblCheck(h.key)) { if (h.loop()) h.clear(); return; }
  const tr = h.track ?? ((m, u, c) => track(m, u, c));
  const snapAt = (ev: PointerEvent) => clamp((h.snapAt ?? ((b, a) => snapRound(b, h.unit(a))))(h.beatAt(ev.clientX), ev.altKey), 0, h.max());
  const b0 = snapAt(e);
  let g: { set(r: BeatRange): void; end(): void } | null = null;
  // MSK: a plain press (or drag) only moves the start position, freely; Ctrl (Cmd) works the loop:
  // Ctrl+drag draws one, Ctrl on an existing loop's edge (Ctrl+Shift: its body) moves it
  const loopKey = e.ctrlKey || e.metaKey;
  if (!loopKey) {
    let at = b0;
    h.seek(b0);
    tr(ev => { const b = snapAt(ev); if (b !== at) { at = b; h.seek(b); } }, () => {}, 'ew-resize');
    return;
  }
  const lp = h.loop(), edge = loopEdgeAt(lp, h.beatAt(e.clientX), h.bw(), e.shiftKey);
  if (lp && edge) {
    const raw0 = h.beatAt(e.clientX);
    let last = lp;
    tr(ev => {
      if (!g && Math.abs(ev.clientX - e.clientX) > 2) g = h.edit(edge === 'body' ? t('a.pl.moveLoop') : t('a.pl.loopRange'));
      if (!g) return;
      const r = dragLoop(lp, edge, h.beatAt(ev.clientX), raw0, h.unit(ev.altKey), h.max(), h.snapAt ? (b: number) => h.snapAt!(b, ev.altKey) : undefined);
      if (sameRange(r, last)) return;
      last = r; g.set(r);
    }, () => { if (g) g.end(); else h.seek(b0); }, edge === 'body' ? 'grabbing' : 'ew-resize');
    return;
  }
  // Ctrl+drag draws the loop. A sloppy Ctrl+click leaves no loop (nor an undo step), only the start
  // position: the loop starts after a real drag that spans a grid unit.
  let last: BeatRange | null = lp;
  tr(ev => {
    const r = drawnLoop(b0, snapAt(ev));
    if (!g && r && Math.abs(ev.clientX - e.clientX) > 4) g = h.edit(t('a.pl.loop'));
    if (g && r && !sameRange(r, last)) { last = r; g.set(r); }
  }, () => {
    if (!g) { h.seek(b0); return; }
    g.end();
    const r = h.loop(); if (r) h.drawn(r);
  }, 'ew-resize');
}

/**
 * Right press (FL, checked in FL Studio 20.7). No loop yet: a drag draws one from the press point,
 * a click opens the ruler's menu. A loop already there: the press grabs its nearer boundary (the
 * start on a tie) and puts it under the pointer, and the drag moves that boundary; past the other
 * one the two swap. So a right-click alone shortens or extends the loop to where it was clicked.
 * The start position stays where it was.
 */
function rightDown(h: RulerHost, e: PointerEvent) {
  e.preventDefault();
  const tr = h.track ?? ((m, u, c) => track(m, u, c));
  const snapAt = (ev: PointerEvent) => clamp((h.snapAt ?? ((b, a) => snapRound(b, h.unit(a))))(h.beatAt(ev.clientX), ev.altKey), 0, h.max());
  const b0 = snapAt(e), lp = h.loop();
  let g: { set(r: BeatRange): void; end(): void } | null = null, last: BeatRange | null = lp;
  const put = (r: BeatRange | null) => { if (r && !sameRange(r, last)) { last = r; g!.set(r); } };
  if (lp) {
    const raw = h.beatAt(e.clientX), other = Math.abs(raw - lp.a) <= Math.abs(raw - lp.b) ? lp.b : lp.a;
    g = h.edit(t('a.pl.loopRange'));
    put(drawnLoop(other, b0));
    tr(ev => put(drawnLoop(other, snapAt(ev))), () => g!.end(), 'ew-resize');
    return;
  }
  tr(ev => {
    const r = drawnLoop(b0, snapAt(ev));
    if (!g && r && Math.abs(ev.clientX - e.clientX) > 4) g = h.edit(t('a.pl.loop'));
    if (g) put(r);
  }, ev => {
    if (!g) { h.menu?.(ev); return; }
    g.end();
    const r = h.loop(); if (r) h.drawn(r);
  }, 'ew-resize');
}
