// Displays of the Infinite distortions (dsp::infinite_dist): Infinite Blood Overdrive's drive
// curve, Infinite Fast Dist's FL-style curve graph (orange on rust, like the Fruity one), and
// Infinite WaveShaper's editable curve (`curveEdit`).
import type { Fx } from '../../api/types';
import type { FxFrame } from '../../api/telemetry';
import { clamp } from '../../lib/format';
import { t } from '../../lib/i18n';
import { waveshaperMap } from '../../lib/presets';
import * as A from '../../state/actions';
import { findFx } from '../../state/store';
import { MONO10, SANS10, TeleGate, type Viz } from './common';
import { curveHit, drawCurve, hitCursor, sameHit, type Curve, type CurveHit } from './curveEdit';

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
/** Its curve (`Fx.maps.vol[0]`): x = input level, y = output, 0..1. */
export const WS_CURVE: Curve = {
  box: (W, H) => ({ x: 14, y: 14, w: W - 28, h: H - 28 }),
  read: fx => fx.maps?.vol?.[0]?.points ?? waveshaperMap().vol[0].points,
  write: (fx, pts) => A.fxOp({ ...fx, maps: { time: fx.maps?.time ?? [], vol: [{ name: 'Curve', points: pts.map(p => ({ ...p })) }] }, preset: null }),
  label: p => t('c.cv.at', { x: Math.round(p.t * 100), y: Math.round(p.v * 100) }),
};
export class InfWsViz implements Viz {
  cursor = 'crosshair';
  private p = new Peaks();
  hover: CurveHit = null;
  update(_fx: Fx, a: FxFrame | null) { return this.p.step(a); }
  draw(g: CanvasRenderingContext2D, W: number, H: number, fx: Fx) {
    g.fillStyle = '#3d5a73'; g.fillRect(0, 0, W, H);
    const b = WS_CURVE.box(W, H);
    g.strokeStyle = 'rgba(255,255,255,.10)'; g.lineWidth = 1;
    for (let k = 1; k < 16; k++) {
      const q = Math.round(b.x + b.w * k / 16) + 0.5, r = Math.round(b.y + b.h * k / 16) + 0.5;
      g.beginPath(); g.moveTo(q, b.y); g.lineTo(q, b.y + b.h); g.moveTo(b.x, r); g.lineTo(b.x + b.w, r); g.stroke();
    }
    g.strokeStyle = 'rgba(255,255,255,.22)';
    if ((fx.params.bipolar ?? 0) >= 0.5) { g.beginPath(); g.moveTo(b.x, b.y + b.h / 2); g.lineTo(b.x + b.w, b.y + b.h / 2); g.moveTo(b.x + b.w / 2, b.y); g.lineTo(b.x + b.w / 2, b.y + b.h); g.stroke(); }
    drawCurve(g, b, WS_CURVE.read(fx), this.hover, '#ffffff');
    g.font = MONO10; g.fillStyle = 'rgba(255,255,255,.55)';
    g.fillText((fx.params.bipolar ?? 0) >= 0.5 ? 'BIPOLAR' : 'UNIPOLAR', b.x + 4, b.y + 12);
  }
}
export function wsHover(e: PointerEvent, cv: HTMLCanvasElement, fxId: number, v: InfWsViz): boolean {
  const ff = findFx(fxId); if (!ff) return false;
  const r = cv.getBoundingClientRect(), h = curveHit(WS_CURVE, ff.f, e.clientX - r.left, e.clientY - r.top, r.width, r.height), was = v.hover;
  v.hover = h; cv.style.cursor = hitCursor(h);
  return !sameHit(was, h);
}
