// Displays of the Infinite distortions (dsp::infinite_dist): Infinite Blood Overdrive's drive
// curve, Infinite Fast Dist's FL-style curve graph (orange on rust, like the Fruity one), and
// Infinite WaveShaper's editable curve: drag a point, drag the dot in the middle of a segment
// up / down for its tension, right-click the line to add a point, right-click a point for its
// shape or to delete it (Alt+click deletes too), double-click to add.
import type { AutoPoint, CurveShape, Fx, WarpMaps } from '../../api/types';
import type { FxFrame } from '../../api/telemetry';
import { clamp } from '../../lib/format';
import { curveAt, valueAt } from '../../lib/automation';
import { waveshaperMap } from '../../lib/presets';
import * as A from '../../state/actions';
import { commit, Gesture } from '../../state/edit';
import { findFx } from '../../state/store';
import { openMenu, say } from '../../state/ui';
import { track } from '../../ui/drag';
import { MONO10, SANS10, TeleGate, type Viz } from './common';

const db = (x: number) => (x > 1e-6 ? 20 * Math.log10(x) : -120);

// ------------------------------------------------------------------ shared: level meters
function meters(g: CanvasRenderingContext2D, x0: number, H: number, pk: number[], col: string) {
  for (let c = 0; c < 2; c++) {
    const x = x0 + c * 16, h = H - 36, v = clamp((pk[c] + 48) / 48, 0, 1);
    g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(x, 12, 11, h);
    g.fillStyle = col; g.fillRect(x, 12 + h * (1 - v), 11, h * v);
    g.font = SANS10; g.fillStyle = 'rgba(255,255,255,.45)'; g.textAlign = 'center'; g.fillText(c ? 'R' : 'L', x + 5.5, H - 8);
  }
  g.textAlign = 'left';
}
class Peaks {
  private gate = new TeleGate();
  pk = [-90, -90];
  step(a: FxFrame | null): boolean {
    if (!this.gate.fresh(a, 30)) return false;
    const v = db(a!.outPeak);
    for (let c = 0; c < 2; c++) this.pk[c] = v > this.pk[c] ? v : this.pk[c] - 1.5;
    return true;
  }
}

// ------------------------------------------------------------------ Infinite Blood Overdrive
/** dsp::infinite_dist `tube`. */
const tube = (x: number) => (x >= 0 ? Math.tanh(x) : -(-x / (1 + 0.5 * -x)));
export class InfBloodViz implements Viz {
  cursor = 'default';
  private p = new Peaks();
  update(_fx: Fx, a: FxFrame | null) { return this.p.step(a); }
  draw(g: CanvasRenderingContext2D, W: number, H: number, fx: Fx) {
    // a dark red amp panel with a lightning glow
    const bgG = g.createLinearGradient(0, 0, 0, H); bgG.addColorStop(0, '#1d1214'); bgG.addColorStop(1, '#100a0b');
    g.fillStyle = bgG; g.fillRect(0, 0, W, H);
    const pa = fx.params, drive = Math.pow(10, 36 * (pa.preamp ?? 0) / 100 / 20) * ((pa.x100 ?? 0) >= 0.5 ? 100 : 1);
    const comp = 1 / (1 + 0.25 * Math.max(0, Math.log10(drive))), post = clamp((pa.postgain ?? 100) / 100, 0, 1);
    const S = H - 24, x0 = (W - S) / 2, y0 = 12;
    g.strokeStyle = 'rgba(255,255,255,.05)'; g.lineWidth = 1;
    for (let k = 1; k < 4; k++) { const q = Math.round(x0 + S * k / 4) + 0.5, r = Math.round(y0 + S * k / 4) + 0.5; g.beginPath(); g.moveTo(q, y0); g.lineTo(q, y0 + S); g.moveTo(x0, r); g.lineTo(x0 + S, r); g.stroke(); }
    g.strokeStyle = 'rgba(255,255,255,.12)'; g.setLineDash([3, 4]); g.beginPath(); g.moveTo(x0, y0 + S); g.lineTo(x0 + S, y0); g.stroke(); g.setLineDash([]);
    g.beginPath();
    for (let i = 0; i <= 200; i++) {
      const xin = i / 100 - 1, yo = clamp(tube(xin * drive) * comp * post, -1.1, 1.1);
      const px = x0 + (xin + 1) / 2 * S, py = y0 + S - (yo + 1) / 2 * S;
      i ? g.lineTo(px, py) : g.moveTo(px, py);
    }
    g.shadowColor = 'rgba(255,40,30,.8)'; g.shadowBlur = 12; g.strokeStyle = '#ff3b2f'; g.lineWidth = 2.2; g.stroke(); g.shadowBlur = 0;
    meters(g, 14, H, this.p.pk, '#ff3b2f');
    g.font = MONO10; g.fillStyle = 'rgba(255,255,255,.4)';
    g.fillText('DRIVE ×' + (drive >= 100 ? Math.round(drive) : drive.toFixed(1)), W - 92, H - 8);
  }
}

// ------------------------------------------------------------------ Infinite Fast Dist
/** dsp::infinite_dist `fast_dist`. */
export function fastDist(x: number, t: number, b: boolean): number {
  const a = Math.abs(x), s = Math.sign(x), knee = 0.04 + 0.6 * t;
  let y: number;
  if (b) y = a <= knee ? a / knee * 0.75 : 0.75 + (a - knee) * 0.25 / Math.max(0.05, 1 - knee);
  else { const k = 1 / knee; y = 0.75 * (2 / Math.PI) * Math.atan(a * k * Math.PI / 2) / (Math.atan(Math.PI / 2 * k) * 2 / Math.PI) + 0.25 * a; }
  return s * Math.min(1.2, y);
}
export class InfFastDistViz implements Viz {
  cursor = 'default';
  private p = new Peaks();
  update(_fx: Fx, a: FxFrame | null) { return this.p.step(a); }
  draw(g: CanvasRenderingContext2D, W: number, H: number, fx: Fx) {
    g.fillStyle = '#26282e'; g.fillRect(0, 0, W, H);
    const pa = fx.params, t = clamp((pa.thres ?? 10) / 10, 0.1, 1), b = (pa.kind ?? 0) >= 0.5;
    const pre = clamp((pa.pre ?? 100) / 100, 0.5, 1.5), mix = clamp((pa.mix ?? 100) / 100, 0, 1), post = clamp((pa.post ?? 100) / 100, 0, 1);
    // the rust graph on the right, FL's look
    const gw = Math.min(W * 0.62, (H - 16) * 1.9), gx = W - gw - 8, gy = 8, gh = H - 16;
    g.fillStyle = '#7a3a2a'; g.fillRect(gx, gy, gw, gh);
    g.strokeStyle = 'rgba(255,255,255,.12)'; g.lineWidth = 1;
    for (let k = 1; k < 4; k++) { const q = Math.round(gx + gw * k / 4) + 0.5; g.beginPath(); g.moveTo(q, gy); g.lineTo(q, gy + gh); g.stroke(); }
    for (let k = 1; k < 3; k++) { const r = Math.round(gy + gh * k / 3) + 0.5; g.beginPath(); g.moveTo(gx, r); g.lineTo(gx + gw, r); g.stroke(); }
    g.beginPath();
    for (let i = 0; i <= 200; i++) {
      const xin = i / 200, dry = xin * pre, y = (dry + (fastDist(dry, t, b) - dry) * mix) * post;
      const px = gx + xin * gw, py = gy + gh - clamp(y / 1.2, 0, 1) * gh;
      i ? g.lineTo(px, py) : g.moveTo(px, py);
    }
    g.strokeStyle = '#ffb648'; g.lineWidth = 2.2; g.stroke();
    meters(g, 14, H, this.p.pk, '#ffb648');
    g.font = 'italic 700 15px ' + 'var(--sans, sans-serif)'; g.fillStyle = 'rgba(255,255,255,.18)';
    g.fillText('FAST DIST ' + (b ? 'B' : 'A'), 52, H - 12);
  }
}

// ------------------------------------------------------------------ Infinite WaveShaper
const curveOf = (fx: Fx): AutoPoint[] => fx.maps?.vol?.[0]?.points ?? waveshaperMap().vol[0].points;
/** The graph inside the canvas. */
export function wsBox(W: number, H: number) { const pad = 14; return { x: pad, y: pad, w: W - 2 * pad, h: H - 2 * pad }; }

export class InfWsViz implements Viz {
  cursor = 'crosshair';
  private p = new Peaks();
  hover: { kind: 'pt' | 'ten'; i: number } | null = null;
  update(_fx: Fx, a: FxFrame | null) { return this.p.step(a); }
  draw(g: CanvasRenderingContext2D, W: number, H: number, fx: Fx) {
    g.fillStyle = '#3d5a73'; g.fillRect(0, 0, W, H);
    const b = wsBox(W, H), pts = curveOf(fx);
    g.strokeStyle = 'rgba(255,255,255,.10)'; g.lineWidth = 1;
    for (let k = 1; k < 16; k++) {
      const q = Math.round(b.x + b.w * k / 16) + 0.5, r = Math.round(b.y + b.h * k / 16) + 0.5;
      g.beginPath(); g.moveTo(q, b.y); g.lineTo(q, b.y + b.h); g.moveTo(b.x, r); g.lineTo(b.x + b.w, r); g.stroke();
    }
    g.strokeStyle = 'rgba(255,255,255,.22)';
    if ((fx.params.bipolar ?? 0) >= 0.5) { g.beginPath(); g.moveTo(b.x, b.y + b.h / 2); g.lineTo(b.x + b.w, b.y + b.h / 2); g.moveTo(b.x + b.w / 2, b.y); g.lineTo(b.x + b.w / 2, b.y + b.h); g.stroke(); }
    // the curve
    g.beginPath();
    for (let i = 0; i <= 240; i++) {
      const x = i / 240, v = valueAt(pts, x) ?? x;
      const px = b.x + x * b.w, py = b.y + b.h - clamp(v, 0, 1) * b.h;
      i ? g.lineTo(px, py) : g.moveTo(px, py);
    }
    g.strokeStyle = '#ffffff'; g.lineWidth = 2; g.stroke();
    // tension dots (middle of each segment) and points
    for (let i = 1; i < pts.length; i++) {
      const m = wsMid(pts, i), px = b.x + m.x * b.w, py = b.y + b.h - m.y * b.h;
      const hot = this.hover?.kind === 'ten' && this.hover.i === i;
      g.beginPath(); g.arc(px, py, hot ? 4.5 : 3, 0, Math.PI * 2); g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 1.2; g.stroke();
    }
    pts.forEach((q, i) => {
      const px = b.x + q.t * b.w, py = b.y + b.h - q.v * b.h, hot = this.hover?.kind === 'pt' && this.hover.i === i;
      if (i === 0 || i === pts.length - 1) { g.fillStyle = '#fff'; g.fillRect(px - 3, py - 3, 6, 6); }
      else { g.beginPath(); g.arc(px, py, hot ? 6 : 4.5, 0, Math.PI * 2); g.fillStyle = hot ? '#fff' : 'rgba(255,255,255,.18)'; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.stroke(); }
    });
    g.font = MONO10; g.fillStyle = 'rgba(255,255,255,.55)';
    g.fillText((fx.params.bipolar ?? 0) >= 0.5 ? 'BIPOLAR' : 'UNIPOLAR', b.x + 4, b.y + 12);
  }
}

/** The tension handle of the segment ending at point i: its middle (x) on the curve (y). */
export function wsMid(pts: AutoPoint[], i: number) {
  const a = pts[i - 1], c = pts[i], x = (a.t + c.t) / 2;
  const f = curveAt(c.shape, c.tension, 0.5);
  return { x, y: a.v + (c.v - a.v) * f };
}

function hit(pts: AutoPoint[], x: number, y: number, W: number, H: number): { kind: 'pt' | 'ten'; i: number } | null {
  const b = wsBox(W, H);
  for (let i = 0; i < pts.length; i++) {
    const px = b.x + pts[i].t * b.w, py = b.y + b.h - pts[i].v * b.h;
    if (Math.hypot(px - x, py - y) <= 8) return { kind: 'pt', i };
  }
  for (let i = 1; i < pts.length; i++) {
    const m = wsMid(pts, i), px = b.x + m.x * b.w, py = b.y + b.h - m.y * b.h;
    if (Math.hypot(px - x, py - y) <= 7) return { kind: 'ten', i };
  }
  return null;
}

/** A copy of the effect with the curve replaced (one op). */
function withCurve(fx: Fx, pts: AutoPoint[]) {
  const maps: WarpMaps = { time: fx.maps?.time ?? [], vol: [{ name: 'Curve', points: pts.map(p => ({ ...p })) }] };
  return A.fxOp({ ...fx, maps, preset: null });
}
const clone = (pts: AutoPoint[]) => pts.map(p => ({ ...p }));

export function wsHover(e: PointerEvent, cv: HTMLCanvasElement, fxId: number, v: InfWsViz): boolean {
  const ff = findFx(fxId); if (!ff) return false;
  const r = cv.getBoundingClientRect(), h = hit(curveOf(ff.f), e.clientX - r.left, e.clientY - r.top, r.width, r.height);
  const same = (h?.kind ?? null) === (v.hover?.kind ?? null) && (h?.i ?? -1) === (v.hover?.i ?? -1);
  v.hover = h;
  cv.style.cursor = h?.kind === 'pt' ? 'grab' : h?.kind === 'ten' ? 'ns-resize' : 'crosshair';
  return !same;
}

let lastClick = 0;
export function wsDown(e: PointerEvent, cv: HTMLCanvasElement, fxId: number, redraw: () => void) {
  const ff = findFx(fxId); if (!ff) return;
  e.preventDefault();
  const r = cv.getBoundingClientRect(), W = r.width, H = r.height, b = wsBox(W, H);
  const pts = clone(curveOf(ff.f));
  const at = (cx: number, cy: number) => ({ t: clamp((cx - r.left - b.x) / b.w, 0, 1), v: clamp((r.top + b.y + b.h - cy) / b.h, 0, 1) });
  const h = hit(pts, e.clientX - r.left, e.clientY - r.top, W, H);
  const add = () => {
    const p = at(e.clientX, e.clientY);
    const i = Math.max(1, Math.min(pts.length - 1, pts.findIndex(q => q.t > p.t)));
    pts.splice(i < 0 ? pts.length - 1 : i, 0, { t: p.t, v: p.v });
    commit([withCurve(findFx(fxId)!.f, pts)], 'Add point'); redraw();
  };
  const del = (i: number) => {
    if (i === 0 || i === pts.length - 1) return;
    pts.splice(i, 1); commit([withCurve(findFx(fxId)!.f, pts)], 'Delete point'); redraw();
  };
  const setShape = (i: number, shape: CurveShape) => { pts[i].shape = shape; if (shape !== 'curve') pts[i].tension = 0; commit([withCurve(findFx(fxId)!.f, pts)], 'Curve shape'); redraw(); };
  if (e.button === 2) {
    if (h?.kind === 'pt') {
      openMenu(e.clientX, e.clientY, [
        { t: 'title', label: 'Point' },
        { t: 'item', label: 'Single curve', checked: !pts[h.i].shape || pts[h.i].shape === 'curve', act: () => setShape(h.i, 'curve') },
        { t: 'item', label: 'Double curve', checked: pts[h.i].shape === 'double', act: () => setShape(h.i, 'double') },
        { t: 'item', label: 'Hold', checked: pts[h.i].shape === 'hold', act: () => setShape(h.i, 'hold') },
        { t: 'sep' },
        { t: 'item', label: 'Delete', disabled: h.i === 0 || h.i === pts.length - 1, act: () => del(h.i) },
      ]);
    } else if (h?.kind === 'ten') {
      pts[h.i].tension = 0; commit([withCurve(ff.f, pts)], 'Reset tension'); redraw();
    } else add();
    return;
  }
  if (e.button !== 0) return;
  if (h?.kind === 'pt' && e.altKey) { del(h.i); return; }
  const dbl = performance.now() - lastClick < 300; lastClick = performance.now();
  if (!h) { if (dbl) add(); return; }
  const g = new Gesture(h.kind === 'pt' ? 'Move point' : 'Tension');
  const y0 = e.clientY, t0 = pts[h.i].tension ?? 0;
  track(ev => {
    if (h.kind === 'pt') {
      const p = at(ev.clientX, ev.clientY), i = h.i, last = pts.length - 1;
      // the ends stay at the left and right edges; the others between their neighbours
      pts[i].t = i === 0 ? 0 : i === last ? 1 : clamp(ev.shiftKey ? pts[i].t : p.t, pts[i - 1].t, pts[i + 1].t);
      pts[i].v = ev.ctrlKey ? pts[i].v : p.v;
      say('Point ' + Math.round(pts[i].t * 100) + '% → ' + Math.round(pts[i].v * 100) + '%');
    } else {
      const k = (ev.ctrlKey ? 0.002 : 0.008) * (y0 - ev.clientY);
      const up = pts[h.i].v >= pts[h.i - 1].v;
      pts[h.i].tension = clamp(t0 + (up ? -k : k), -1, 1);
      pts[h.i].shape ??= 'curve';
    }
    const ff2 = findFx(fxId); if (ff2) g.update([withCurve(ff2.f, pts)]);
    redraw();
  }, () => g.end(), h.kind === 'pt' ? 'grabbing' : 'ns-resize');
}
