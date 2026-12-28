// The curve editor inside an effect's picture (Infinite WaveShaper, Infinite Convolver): drag a
// point, drag the dot in the middle of a segment up / down for its tension, right-click or
// double-click the empty graph to add a point, right-click a point for its shape or to delete it
// (Alt+click deletes too).
import type { AutoPoint, CurveShape, Fx, Op } from '../../api/types';
import { clamp } from '../../lib/format';
import { curveAt, valueAt } from '../../lib/automation';
import { t } from '../../lib/i18n';
import { commit, Gesture } from '../../state/edit';
import { findFx } from '../../state/store';
import { openMenu, say } from '../../state/ui';
import { track } from '../../ui/drag';

export interface Box { x: number; y: number; w: number; h: number }
/** One curve of an effect: where it is drawn, where it is kept and how a point reads. */
export interface Curve {
  box(W: number, H: number): Box;
  read(fx: Fx): AutoPoint[];
  /** The op that keeps `pts` as the curve. */
  write(fx: Fx, pts: AutoPoint[]): Op;
  label(p: AutoPoint): string;
  /** The curve "Reset curve" returns to; without one the menu does not offer it. */
  flat?: AutoPoint[];
}
export type CurveHit = { kind: 'pt' | 'ten'; i: number } | null;
export const sameHit = (a: CurveHit, b: CurveHit) => a?.kind === b?.kind && a?.i === b?.i;
export const hitCursor = (h: CurveHit) => (h?.kind === 'pt' ? 'grab' : h?.kind === 'ten' ? 'ns-resize' : 'crosshair');

/** The tension handle of the segment ending at point i: its middle (x) on the curve (y). */
function middle(pts: AutoPoint[], i: number) {
  const a = pts[i - 1], c = pts[i];
  return { x: (a.t + c.t) / 2, y: a.v + (c.v - a.v) * curveAt(c.shape, c.tension, 0.5) };
}

/** The curve with its points and tension dots, in `col`. */
export function drawCurve(g: CanvasRenderingContext2D, b: Box, pts: AutoPoint[], hover: CurveHit, col: string) {
  g.beginPath();
  for (let i = 0; i <= 240; i++) {
    const x = i / 240, v = valueAt(pts, x) ?? x;
    const px = b.x + x * b.w, py = b.y + b.h - clamp(v, 0, 1) * b.h;
    i ? g.lineTo(px, py) : g.moveTo(px, py);
  }
  g.strokeStyle = col; g.lineWidth = 2; g.stroke();
  for (let i = 1; i < pts.length; i++) {
    const m = middle(pts, i), hot = hover?.kind === 'ten' && hover.i === i;
    g.beginPath(); g.arc(b.x + m.x * b.w, b.y + b.h - m.y * b.h, hot ? 4.5 : 3, 0, Math.PI * 2);
    g.globalAlpha = 0.75; g.lineWidth = 1.2; g.stroke(); g.globalAlpha = 1;
  }
  g.fillStyle = col;
  pts.forEach((q, i) => {
    const px = b.x + q.t * b.w, py = b.y + b.h - q.v * b.h, hot = hover?.kind === 'pt' && hover.i === i;
    if (i === 0 || i === pts.length - 1) { const r = hot ? 4.5 : 3; g.fillRect(px - r, py - r, r * 2, r * 2); }
    else { g.beginPath(); g.arc(px, py, hot ? 6 : 4.5, 0, Math.PI * 2); g.globalAlpha = hot ? 1 : 0.18; g.fill(); g.globalAlpha = 1; g.lineWidth = 1.5; g.stroke(); }
  });
}

/** What of the curve is at `x, y` of a canvas of `W` × `H`. */
export function curveHit(c: Curve, fx: Fx, x: number, y: number, W: number, H: number): CurveHit {
  const b = c.box(W, H), pts = c.read(fx);
  const near = (px: number, py: number, r: number) => Math.hypot(b.x + px * b.w - x, b.y + b.h - py * b.h - y) <= r;
  const p = pts.findIndex(q => near(q.t, q.v, 8));
  if (p >= 0) return { kind: 'pt', i: p };
  for (let i = 1; i < pts.length; i++) { const m = middle(pts, i); if (near(m.x, m.y, 7)) return { kind: 'ten', i }; }
  return null;
}

let lastClick = { at: 0, x: 0, y: 0 };
export function curveDown(e: PointerEvent, cv: HTMLCanvasElement, fxId: number, c: Curve, redraw: () => void) {
  const ff = findFx(fxId); if (!ff) return;
  e.preventDefault();
  const r = cv.getBoundingClientRect(), b = c.box(r.width, r.height);
  const pts = c.read(ff.f).map(p => ({ ...p })), last = pts.length - 1;
  const at = (cx: number, cy: number) => ({ t: clamp((cx - r.left - b.x) / b.w, 0, 1), v: clamp((r.top + b.y + b.h - cy) / b.h, 0, 1) });
  const h = curveHit(c, ff.f, e.clientX - r.left, e.clientY - r.top, r.width, r.height);
  const put = (to: AutoPoint[], label: string) => { const now = findFx(fxId); if (now) commit([c.write(now.f, to)], label); redraw(); };
  const add = () => {
    const p = at(e.clientX, e.clientY), i = pts.findIndex(q => q.t > p.t);
    pts.splice(i < 0 ? last : Math.max(1, i), 0, p);
    put(pts, t('c.cv.add'));
  };
  const del = (i: number) => { if (i === 0 || i === last) return; pts.splice(i, 1); put(pts, t('c.cv.del')); };
  const setShape = (i: number, shape: CurveShape) => { pts[i].shape = shape; if (shape !== 'curve') pts[i].tension = 0; put(pts, t('c.cv.shape')); };
  if (e.button === 2) {
    const flat = c.flat;
    if (h?.kind === 'pt') {
      openMenu(e.clientX, e.clientY, [
        { t: 'title', label: t('c.cv.point') },
        { t: 'item', label: t('c.cv.single'), checked: !pts[h.i].shape || pts[h.i].shape === 'curve', act: () => setShape(h.i, 'curve') },
        { t: 'item', label: t('c.cv.double'), checked: pts[h.i].shape === 'double', act: () => setShape(h.i, 'double') },
        { t: 'item', label: t('c.cv.hold'), checked: pts[h.i].shape === 'hold', act: () => setShape(h.i, 'hold') },
        { t: 'sep' },
        { t: 'item', label: t('c.cv.delete'), disabled: h.i === 0 || h.i === last, act: () => del(h.i) },
        ...(flat ? [{ t: 'item' as const, label: t('c.cv.reset'), act: () => put(flat, t('c.cv.reset')) }] : []),
      ]);
    } else if (h?.kind === 'ten') { pts[h.i].tension = 0; put(pts, t('c.cv.tensionReset')); }
    else add();
    return;
  }
  if (e.button !== 0) return;
  if (h?.kind === 'pt' && e.altKey) { del(h.i); return; }
  const now = performance.now(), dbl = now - lastClick.at < 300 && Math.hypot(e.clientX - lastClick.x, e.clientY - lastClick.y) < 6;
  lastClick = { at: now, x: e.clientX, y: e.clientY };
  if (!h) { if (dbl) add(); return; }
  const g = new Gesture(t(h.kind === 'pt' ? 'c.cv.move' : 'c.cv.tension'));
  const y0 = e.clientY, t0 = pts[h.i].tension ?? 0;
  track(ev => {
    if (h.kind === 'pt') {
      const p = at(ev.clientX, ev.clientY), i = h.i;
      // the ends stay at the left and right edges; the others between their neighbours
      pts[i].t = i === 0 ? 0 : i === last ? 1 : clamp(ev.shiftKey ? pts[i].t : p.t, pts[i - 1].t, pts[i + 1].t);
      pts[i].v = ev.ctrlKey ? pts[i].v : p.v;
      say(c.label(pts[i]));
    } else {
      const k = (ev.ctrlKey ? 0.002 : 0.008) * (y0 - ev.clientY);
      const up = pts[h.i].v >= pts[h.i - 1].v;
      pts[h.i].tension = clamp(t0 + (up ? -k : k), -1, 1);
      pts[h.i].shape ??= 'curve';
    }
    const now = findFx(fxId); if (now) g.update([c.write(now.f, pts)]);
    redraw();
  }, () => g.end(), h.kind === 'pt' ? 'grabbing' : 'ns-resize');
}
