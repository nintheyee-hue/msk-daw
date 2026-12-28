// Infinite Convolver's picture: on the left the impulse with its volume curve, on the right its
// spectrum with the EQ curve. Both curves read like FL's: the middle changes nothing, the top is
// +12 dB, the bottom is silence.
import type { AutoPoint, Fx, ImpulseView } from '../../api/types';
import type { FxFrame } from '../../api/telemetry';
import { be } from '../../api/backend';
import { clamp } from '../../lib/format';
import { valueAt } from '../../lib/automation';
import { t } from '../../lib/i18n';
import * as A from '../../state/actions';
import { findFx } from '../../state/store';
import { FXMETA } from '../../ui/icons';
import { rgba, T } from '../../ui/theme';
import { MONO10, SANS10, type Viz } from './common';
import { curveDown, curveHit, drawCurve, hitCursor, sameHit, type Box, type Curve, type CurveHit } from './curveEdit';

const FLAT: AutoPoint[] = [{ t: 0, v: 0.5 }, { t: 1, v: 0.5 }];
const PAD = 14, GAP = 22, FOOT = 20;
const gain = (v: number) => (2 * v) ** 2;
const dbText = (v: number) => { const d = 20 * Math.log10(gain(v)); return v <= 0 ? '−∞ dB' : (Math.abs(d) < 0.05 ? '0' : (d > 0 ? '+' : '−') + Math.abs(d).toFixed(1)) + ' dB'; };
const hz = (x: number) => 20 * 1000 ** x;
const hzText = (f: number) => (f >= 1000 ? (f / 1000).toFixed(f >= 10000 ? 0 : 1) + ' kHz' : Math.round(f) + ' Hz');
export const secText = (s: number) => (s < 1 ? Math.round(s * 1000) + ' ms' : s.toFixed(s < 10 ? 2 : 1) + ' s');

/** Curve `slot` of the effect (`Fx.maps.vol`): 0 = the impulse's volume, 1 = its EQ. */
function curve(slot: 0 | 1, box: Curve['box'], label: Curve['label']): Curve {
  return {
    box, label, flat: FLAT,
    read: fx => { const p = fx.maps?.vol?.[slot]?.points; return p?.length ? p : FLAT; },
    write: (fx, pts) => {
      const vol = [0, 1].map(k => ({ name: k ? 'EQ' : 'Volume', points: (k === slot ? pts : fx.maps?.vol?.[k]?.points ?? FLAT).map(p => ({ ...p })) }));
      return A.fxOp({ ...fx, maps: { time: [], vol }, preset: null });
    },
  };
}
const split = (W: number) => Math.round((W - 2 * PAD - GAP) * 0.62);
const volBox = (W: number, H: number): Box => ({ x: PAD, y: PAD, w: split(W), h: H - PAD - FOOT });
const eqBox = (W: number, H: number): Box => { const x = PAD + split(W) + GAP; return { x, y: PAD, w: W - PAD - x, h: H - PAD - FOOT }; };

/** The impulse the engine plays, asked for again until it has caught up with the last change. */
export class ImpulseWatch {
  view: ImpulseView | null = null;
  private asked = '';
  private pending = true;
  private next = 0;
  private busy = false;
  constructor(private fxId: number, private changed: () => void) {}
  poll(fx: Fx, now: number) {
    const key = JSON.stringify([fx.params, fx.maps, fx.impulse]);
    if (key !== this.asked) { this.asked = key; this.pending = true; this.next = now + 60; }
    if (!this.pending || this.busy || now < this.next) return;
    this.busy = true;
    be().impulseView(this.fxId).then(r => {
      this.pending = r.pending || key !== this.asked;
      if (r.view) this.view = r.view;
      this.changed();
    }).catch(e => { this.pending = false; console.error('[wave] impulse picture', e); })
      .finally(() => { this.busy = false; this.next = performance.now() + 120; });
  }
}

export class InfConvViz implements Viz {
  cursor = 'crosshair';
  hover: { on: 0 | 1; hit: CurveHit } | null = null;
  private dirty = true;
  readonly watch: ImpulseWatch;
  readonly curves = [curve(0, volBox, p => t('c.conv.atTime', { at: secText(p.t * (this.watch.view?.seconds ?? 0)), gain: dbText(p.v) })),
    curve(1, eqBox, p => t('c.conv.atFreq', { at: hzText(hz(p.t)), gain: dbText(p.v) }))] as const;
  constructor(fxId: number) { this.watch = new ImpulseWatch(fxId, () => { this.dirty = true; }); }
  update(fx: Fx, _a: FxFrame | null, now: number) {
    this.watch.poll(fx, now);
    const d = this.dirty; this.dirty = false; return d;
  }
  /** Which graph `x, y` is over, if any. */
  over(x: number, y: number, W: number, H: number): 0 | 1 | null {
    const i = this.curves.findIndex(c => { const b = c.box(W, H); return x >= b.x - 8 && x <= b.x + b.w + 8 && y >= b.y - 8 && y <= b.y + b.h + 8; });
    return i < 0 ? null : i as 0 | 1;
  }
  draw(g: CanvasRenderingContext2D, W: number, H: number, fx: Fx) {
    const col = FXMETA.iconv.color, v = this.watch.view, [vol, eq] = this.curves;
    g.fillStyle = T.viz; g.fillRect(0, 0, W, H);
    const a = vol.box(W, H), b = eq.box(W, H);
    g.lineWidth = 1; g.font = MONO10; g.textAlign = 'center';
    const line = (x0: number, y0: number, x1: number, y1: number, c: string) => { g.strokeStyle = c; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); };
    // time: a round step that leaves the numbers room
    if (v) {
      const step = [0.05, 0.1, 0.25, 0.5, 1, 2, 5].find(s => a.w * s / v.seconds >= 46) ?? 5;
      for (let s = 0; s < v.seconds - step * 0.4; s += step) {
        const x = Math.round(a.x + s / v.seconds * a.w) + 0.5;
        line(x, a.y, x, a.y + a.h, T.vizGrid);
        g.fillStyle = T.vizLabel; g.fillText(s === 0 ? '0' : secText(s), Math.max(x, a.x + 4), H - 7);
      }
    }
    for (const f of [100, 1000, 10000]) {
      const x = Math.round(b.x + Math.log10(f / 20) / 3 * b.w) + 0.5;
      line(x, b.y, x, b.y + b.h, T.vizGrid);
      g.fillStyle = T.vizLabel; g.fillText(f >= 1000 ? f / 1000 + 'k' : String(f), x, H - 7);
    }
    for (const q of [a, b]) line(q.x, Math.round(q.y + q.h / 2) + 0.5, q.x + q.w, Math.round(q.y + q.h / 2) + 0.5, T.vizGrid2);
    if (v) {
      // the sound as it is (dim) and as it plays; square roots, or a tail would be a flat line
      const n = v.peaks.length, w = a.w / n, mid = a.y + a.h / 2, pts = vol.read(fx);
      const wave = (c: string, k: (i: number) => number) => {
        g.fillStyle = c;
        for (let i = 0; i < n; i++) { const h = Math.min(1, Math.sqrt(v.peaks[i] * k(i))) * a.h / 2; if (h > 0.2) g.fillRect(a.x + i * w, mid - h, Math.max(w, 1), h * 2); }
      };
      wave(rgba(col, 0.16), () => 1);
      wave(rgba(col, 0.42), i => gain(clamp(valueAt(pts, (i + 0.5) / n) ?? 0.5, 0, 1)));
      const m = v.spectrum.length;
      g.beginPath(); g.moveTo(b.x, b.y + b.h);
      for (let i = 0; i < m; i++) g.lineTo(b.x + i / (m - 1) * b.w, b.y + b.h - clamp((v.spectrum[i] + 60) / 60, 0, 1) * b.h);
      g.lineTo(b.x + b.w, b.y + b.h); g.closePath(); g.fillStyle = rgba(col, 0.32); g.fill();
    }
    drawCurve(g, a, vol.read(fx), this.hover?.on === 0 ? this.hover.hit : null, T.fg);
    g.globalAlpha = (fx.params.eqamt ?? 100) > 0 ? 1 : 0.35;
    drawCurve(g, b, eq.read(fx), this.hover?.on === 1 ? this.hover.hit : null, T.fg);
    g.globalAlpha = 1;
    // on the right, where an impulse has died away
    g.font = SANS10; g.textAlign = 'right'; g.fillStyle = T.vizLabel;
    g.fillText(t('c.conv.volume'), a.x + a.w - 5, a.y + 11); g.fillText('EQ', b.x + b.w - 5, b.y + 11); g.textAlign = 'left';
  }
}

const rel = (e: PointerEvent, cv: HTMLCanvasElement) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top, r.width, r.height] as const; };
export function convDown(e: PointerEvent, cv: HTMLCanvasElement, fxId: number, v: InfConvViz, redraw: () => void) {
  const on = v.over(...rel(e, cv));
  if (on != null) curveDown(e, cv, fxId, v.curves[on], redraw);
}
export function convHover(e: PointerEvent, cv: HTMLCanvasElement, fxId: number, v: InfConvViz): boolean {
  const ff = findFx(fxId); if (!ff) return false;
  const at = rel(e, cv), on = v.over(...at), was = v.hover;
  v.hover = on == null ? null : { on, hit: curveHit(v.curves[on], ff.f, ...at) };
  cv.style.cursor = on == null ? 'default' : hitCursor(v.hover!.hit);
  return was?.on !== v.hover?.on || !sameHit(was?.hit ?? null, v.hover?.hit ?? null);
}
