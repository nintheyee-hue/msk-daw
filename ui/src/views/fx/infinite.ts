// Displays of the Infinite effects (boards 12–15): Infinite Limiter's scrolling levels and gain
// reduction, Infinite Reverb's room, Infinite Maximizer's amount ring and band meters, and Infinite
// Soft Clipper's input / output curve. Telemetry meters per effect: see `dsp::infinite`.
import type { Fx } from '../../api/types';
import type { FxFrame } from '../../api/telemetry';
import { clamp } from '../../lib/format';
import { MONO10, MONO11, SANS10, rgba, TeleGate, type Viz } from './common';

const TEAL = '#2fd6b5', VIOLET = '#8f6bff', PINK = '#ff7a9a', AMBER = '#f0b45a', GREEN = '#7ee08a', BLUE = '#5ab8ff';
const db = (x: number) => (x > 1e-6 ? 20 * Math.log10(x) : -120);

function bg(g: CanvasRenderingContext2D, W: number, H: number) {
  g.fillStyle = '#0a0c10'; g.fillRect(0, 0, W, H);
}

// ------------------------------------------------------------------ Infinite Limiter
const LN = 400;
export class InfLimitViz implements Viz {
  cursor = 'pointer';
  private gate = new TeleGate();
  private hin = new Float32Array(LN).fill(-90);
  private hout = new Float32Array(LN).fill(-90);
  private hgr = new Float32Array(LN);
  private head = 0; private n = 0;
  /** Click on the display: pause (FL). */
  paused = false;

  update(_fx: Fx, a: FxFrame | null): boolean {
    if (this.paused || !this.gate.fresh(a, LN)) return false;
    this.hin[this.head] = db(a!.inPeak);
    this.hout[this.head] = db(a!.outPeak);
    this.hgr[this.head] = (a!.meters[0] ?? 0) + (a!.meters[1] ?? 0);
    this.head = (this.head + 1) % LN; this.n = Math.min(LN, this.n + 1);
    return true;
  }
  draw(g: CanvasRenderingContext2D, W: number, H: number, fx: Fx) {
    bg(g, W, H);
    const y = (d: number) => H - clamp((d + 48) / 54, 0, 1) * H * 0.92;
    g.strokeStyle = '#15181e'; g.lineWidth = 1;
    for (let d = -42; d <= 6; d += 6) { const q = Math.round(y(d)) + 0.5; g.beginPath(); g.moveTo(0, q); g.lineTo(W, q); g.stroke(); }
    const L = this.n, at = (i: number) => (this.head - L + i + LN) % LN, x = (i: number) => (i + LN - L) / (LN - 1) * W;
    const area = (h: Float32Array, col: string) => {
      if (L < 2) return;
      g.beginPath(); g.moveTo(x(0), H);
      for (let i = 0; i < L; i++) g.lineTo(x(i), y(h[at(i)]));
      g.lineTo(x(L - 1), H); g.closePath(); g.fillStyle = col; g.fill();
    };
    area(this.hin, rgba(VIOLET, 0.5));
    area(this.hout, rgba(TEAL, 0.5));
    // gain reduction: a white line from the top, 0 to 24 dB
    if (L > 1) {
      g.beginPath();
      for (let i = 0; i < L; i++) { const v = 14 + clamp(-this.hgr[at(i)] / 24, 0, 1) * (H * 0.6); i ? g.lineTo(x(i), v) : g.moveTo(x(i), v); }
      g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = 1.6; g.stroke();
    }
    const p = fx.params, line = (d: number, col: string, txt: string, dash: number[]) => {
      const q = Math.round(y(d)) + 0.5;
      g.setLineDash(dash); g.strokeStyle = col; g.lineWidth = 1.5; g.beginPath(); g.moveTo(0, q); g.lineTo(W, q); g.stroke(); g.setLineDash([]);
      g.font = MONO10; g.fillStyle = col; g.textAlign = 'right'; g.fillText(txt, W - 8, q - 5); g.textAlign = 'left';
    };
    line(p.ceil ?? 0, GREEN, 'CEIL ' + (p.ceil ?? 0).toFixed(1), [6, 4]);
    if (Math.abs((p.ratio ?? 1) - 1) > 0.01 && (p.thr ?? 0) < -0.05) line(p.thr ?? 0, BLUE, 'THRES ' + (p.thr ?? 0).toFixed(1), [2, 4]);
    g.font = SANS10; g.fillStyle = 'rgba(255,255,255,.75)'; g.fillText(this.paused ? 'PAUSED · click to go on' : 'GAIN REDUCTION', 10, 12);
    g.font = MONO11; g.fillStyle = '#c9ced8';
    const gr = L ? this.hgr[at(L - 1)] : 0;
    g.fillText('GR ' + (gr < -0.05 ? gr.toFixed(1) : '0.0') + ' dB', 10, H - 10);
  }
}

// ------------------------------------------------------------------ Infinite Reverb
export class InfReverbViz implements Viz {
  cursor = 'default';
  private gate = new TeleGate();
  private lvl = 0;
  update(_fx: Fx, a: FxFrame | null): boolean {
    if (!this.gate.fresh(a, 60)) return false;
    const target = clamp((db(a!.outPeak) + 60) / 60, 0, 1);
    this.lvl += (target - this.lvl) * 0.25;
    return true;
  }
  draw(g: CanvasRenderingContext2D, W: number, H: number, fx: Fx) {
    bg(g, W, H);
    const p = fx.params, size = clamp((p.size ?? 50) / 100, 0, 1), dec = p.dec ?? 2.5, diff = clamp((p.diff ?? 100) / 100, 0, 1);
    const cx = W / 2, rx = Math.min(W * 0.42, 60 + size * W * 0.32), ry = rx * 0.22, top = H * 0.16, h = H * (0.42 + size * 0.3);
    const glow = g.createRadialGradient(cx, top + h / 2, 10, cx, top + h / 2, rx * 1.3);
    glow.addColorStop(0, rgba(VIOLET, 0.18 + this.lvl * 0.25)); glow.addColorStop(1, rgba(VIOLET, 0));
    g.fillStyle = glow; g.fillRect(0, 0, W, H);
    const grd = g.createLinearGradient(cx - rx, 0, cx + rx, 0); grd.addColorStop(0, TEAL); grd.addColorStop(1, '#b48cff');
    const rings = 5 + Math.round(diff * 6);
    for (let k = 0; k <= rings; k++) {
      const t = k / rings, yy = top + t * h, r = rx * (1 - t * 0.12);
      g.beginPath(); g.ellipse(cx, yy, r, ry, 0, 0, Math.PI * 2);
      g.strokeStyle = grd; g.globalAlpha = k === 0 || k === rings ? 1 : 0.32; g.lineWidth = k === 0 || k === rings ? 1.6 : 1; g.stroke();
    }
    g.globalAlpha = 0.3; g.strokeStyle = '#b9a6ff'; g.lineWidth = 0.8;
    for (let k = 0; k < 16; k++) {
      const an = k / 16 * Math.PI * 2;
      g.beginPath(); g.moveTo(cx + rx * Math.cos(an), top + ry * Math.sin(an)); g.lineTo(cx + rx * 0.88 * Math.cos(an), top + h + ry * Math.sin(an)); g.stroke();
    }
    g.globalAlpha = 1;
    g.font = SANS10; g.fillStyle = '#8b93a1'; g.textAlign = 'center';
    g.fillText('ROOM ' + Math.round(size * 100) + '  ·  DECAY ' + (dec < 10 ? dec.toFixed(1) : dec.toFixed(0)) + ' s  ·  ' + ((p.side ?? 0) >= 0.5 ? 'SIDE' : 'MID'), cx, H - 10);
    g.textAlign = 'left';
  }
}

// ------------------------------------------------------------------ Infinite Maximizer
/** Board 14 (1:1): the big AMOUNT ring, the A–D buttons, the LOW / MID / HIGH reduction bars,
 *  IN / OUT / LOUDER, and the Level match switch under the modes. Everything is drawn here;
 *  `InfMaxViz.hit` tells the window what a press landed on. */
export type MaxHit = { k: 'ring' } | { k: 'mode'; m: number } | { k: 'match' } | null;
export class InfMaxViz implements Viz {
  cursor = 'default';
  hover: MaxHit = null;
  private gate = new TeleGate();
  private gr = [0, 0, 0, 0];
  private io = [-90, -90];
  static geom(W: number, H: number) {
    const R = Math.min(W * 0.27, (H - 150) * 0.5), cx = W / 2, cy = 18 + R;
    const by = cy + R + 26, bh = 44, gap = 10, bw = (W - 40 - gap * 3) / 4;
    return { cx, cy, R, by, bh, bw, gap, my: by + bh + 12, my2: by + bh + 40, iy: H - 12 };
  }
  static hit(x: number, y: number, W: number, H: number): MaxHit {
    const G = InfMaxViz.geom(W, H);
    if (Math.hypot(x - G.cx, y - G.cy) <= G.R * 1.05) return { k: 'ring' };
    if (y >= G.by && y <= G.by + G.bh) {
      const m = Math.floor((x - 20) / (G.bw + G.gap));
      if (m >= 0 && m < 4 && x - 20 - m * (G.bw + G.gap) <= G.bw) return { k: 'mode', m };
    }
    if (y >= G.my - 12 && y <= G.my + 6 && x >= W - 132 && x <= W - 20) return { k: 'match' };
    return null;
  }
  update(_fx: Fx, a: FxFrame | null): boolean {
    if (!this.gate.fresh(a, 30)) return false;
    for (let k = 0; k < 4; k++) this.gr[k] += ((a!.meters[k] ?? 0) - this.gr[k]) * 0.4;
    for (let k = 0; k < 2; k++) { const v = a!.meters[4 + k] ?? -90; this.io[k] = v > this.io[k] ? v : this.io[k] + (v - this.io[k]) * 0.15; }
    return true;
  }
  draw(g: CanvasRenderingContext2D, W: number, H: number, fx: Fx) {
    bg(g, W, H);
    const amt = clamp((fx.params.amount ?? 50) / 100, 0, 1), mode = Math.round(fx.params.mode ?? 0), match = (fx.params.match ?? 0) >= 0.5;
    const G = InfMaxViz.geom(W, H), { cx, cy, R } = G;
    // the glow behind the ring
    const halo = g.createRadialGradient(cx, cy, R * 0.6, cx, cy, R * 1.25);
    halo.addColorStop(0, rgba(VIOLET, 0.16 * (0.4 + amt))); halo.addColorStop(1, rgba(VIOLET, 0));
    g.fillStyle = halo; g.beginPath(); g.arc(cx, cy, R * 1.25, 0, Math.PI * 2); g.fill();
    // 48 ticks, teal → violet → pink, lit up to the amount
    const grd = g.createLinearGradient(cx - R, cy + R, cx + R, cy - R);
    grd.addColorStop(0, TEAL); grd.addColorStop(0.55, VIOLET); grd.addColorStop(1, PINK);
    for (let k = 0; k < 48; k++) {
      const an = (135 + k * 270 / 47) * Math.PI / 180, on = k / 47 <= amt + 1e-6;
      g.beginPath(); g.moveTo(cx + R * 0.86 * Math.cos(an), cy + R * 0.86 * Math.sin(an)); g.lineTo(cx + R * Math.cos(an), cy + R * Math.sin(an));
      g.strokeStyle = on ? grd : '#1d2129'; g.lineWidth = Math.max(3, R * 0.045); g.lineCap = 'round'; g.stroke();
    }
    g.lineCap = 'butt';
    // the knob face and its pointer
    const fr = R * 0.74, face = g.createRadialGradient(cx - fr * 0.3, cy - fr * 0.4, fr * 0.1, cx, cy, fr);
    face.addColorStop(0, '#222630'); face.addColorStop(1, '#0d0f14');
    g.fillStyle = face; g.beginPath(); g.arc(cx, cy, fr, 0, Math.PI * 2); g.fill();
    g.strokeStyle = this.hover?.k === 'ring' ? '#3a4150' : '#262b35'; g.lineWidth = 1.5; g.stroke();
    g.strokeStyle = '#1a1e26'; g.beginPath(); g.arc(cx, cy, fr * 0.9, 0, Math.PI * 2); g.stroke();
    const pa = (135 + amt * 270) * Math.PI / 180;
    g.strokeStyle = '#eceef2'; g.lineWidth = Math.max(3, R * 0.035); g.lineCap = 'round';
    g.beginPath(); g.moveTo(cx + fr * 0.55 * Math.cos(pa), cy + fr * 0.55 * Math.sin(pa)); g.lineTo(cx + fr * 0.82 * Math.cos(pa), cy + fr * 0.82 * Math.sin(pa)); g.stroke();
    g.lineCap = 'butt';
    g.textAlign = 'center'; g.fillStyle = '#eceef2'; g.font = '700 ' + Math.round(R * 0.26) + 'px "Infinite Text", "Fira Sans", sans-serif';
    g.fillText(Math.round(amt * 100) + '%', cx, cy + R * 0.08);
    g.font = '700 ' + Math.max(9, Math.round(R * 0.075)) + 'px "Infinite Text", "Fira Sans", sans-serif'; g.fillStyle = '#7c8492';
    g.fillText('A M O U N T', cx, cy + R * 0.3);
    // A B C D
    for (let m = 0; m < 4; m++) {
      const x0 = 20 + m * (G.bw + G.gap), on = m === mode, hv = this.hover?.k === 'mode' && this.hover.m === m;
      g.fillStyle = on ? '#1c1833' : hv ? '#151922' : '#11141a'; roundRect(g, x0, G.by, G.bw, G.bh, 8); g.fill();
      g.strokeStyle = on ? VIOLET : '#262b35'; g.lineWidth = on ? 1.5 : 1; g.stroke();
      g.fillStyle = on ? '#eceef2' : '#6b7280'; g.font = '800 18px "Infinite Text", "Fira Sans", sans-serif'; g.fillText('ABCD'[m], x0 + G.bw / 2, G.by + G.bh / 2 + 6);
    }
    // Level match, a small switch under the modes
    const sx = W - 20 - 26, sy = G.my - 10;
    g.textAlign = 'right'; g.font = SANS10; g.fillStyle = match ? TEAL : '#7c8492'; g.fillText('LEVEL MATCH', sx - 8, G.my - 1);
    g.fillStyle = match ? TEAL : '#232831'; roundRect(g, sx, sy, 26, 13, 6.5); g.fill();
    g.fillStyle = '#fff'; g.beginPath(); g.arc(match ? sx + 19.5 : sx + 6.5, sy + 6.5, 4.8, 0, Math.PI * 2); g.fill();
    // LOW / MID / HIGH (D: one compressor and the limiter)
    const names = mode === 3 ? ['COMP', 'LIMIT', ''] : ['LOW', 'MID', 'HIGH'], idx = mode === 3 ? [0, 3, -1] : [0, 1, 2], cols = [TEAL, VIOLET, PINK];
    const cw = (W - 40 - 28) / 3;
    for (let k = 0; k < 3; k++) {
      if (!names[k]) continue;
      const x0 = 20 + k * (cw + 14), y0 = G.my2, v = this.gr[idx[k]], f = clamp(-v / 12, 0, 1);
      g.textAlign = 'left'; g.font = SANS10; g.fillStyle = '#a9b0bc'; g.fillText(names[k], x0, y0 - 6);
      g.textAlign = 'right'; g.font = MONO10; g.fillStyle = cols[k]; g.fillText((v <= -0.05 ? '−' + (-v).toFixed(1) : '0.0') + ' dB', x0 + cw, y0 - 6);
      g.fillStyle = '#1b1f27'; roundRect(g, x0, y0, cw, 6, 3); g.fill();
      if (f > 0) { g.fillStyle = cols[k]; roundRect(g, x0, y0, Math.max(6, cw * f), 6, 3); g.fill(); }
    }
    // IN · OUT · LOUDER
    const [pin, pout] = this.io, live = pin > -89;
    const db = (v: number) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(1) + ' dB';
    g.font = MONO10;
    g.textAlign = 'left'; g.fillStyle = '#7c8492'; g.fillText('IN ' + (live ? db(pin) : '—'), 20, G.iy);
    g.textAlign = 'center'; g.fillStyle = TEAL; g.fillText('OUT ' + (live ? db(pout) : '—'), W / 2, G.iy);
    g.textAlign = 'right'; g.fillStyle = '#7c8492'; g.fillText('LOUDER ' + (live ? db(pout - pin) : '—'), W - 20, G.iy);
    g.textAlign = 'left';
  }
}
function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

// ------------------------------------------------------------------ Infinite Soft Clipper
/** `dsp::infinite::clip_curve`. */
export function clipCurve(x: number, thrDb: number, hard: boolean) {
  const t = Math.pow(10, Math.min(0, thrDb) / 20), a = Math.abs(x);
  if (hard) return clamp(x, -t, t);
  if (t >= 0.999 || a <= t) return x;
  const k = 1 - t;
  return Math.sign(x) * (t + k * Math.tanh((a - t) / k));
}
/** Board 15 (1:1): THRES and POST knobs and the HARD / SOFT switch on the left, the L / R output
 *  meters with peak hold, then the input / output graph (drag it for the threshold) with the live
 *  level as a pink dot. `InfClipViz.hit` tells the window what a press landed on. */
export type ClipHit = 'thres' | 'post' | 'hard' | 'graph' | null;
function knob(g: CanvasRenderingContext2D, cx: number, cy: number, r: number, f: number, col: string, label: string, val: string, hot: boolean) {
  const a0 = 135 * Math.PI / 180, a1 = a0 + clamp(f, 0, 1) * 270 * Math.PI / 180;
  g.lineCap = 'round'; g.lineWidth = 3.5;
  g.strokeStyle = '#232831'; g.beginPath(); g.arc(cx, cy, r, a0, a0 + 1.5 * Math.PI); g.stroke();
  g.strokeStyle = col; g.beginPath(); g.arc(cx, cy, r, a0, Math.max(a0 + 0.02, a1)); g.stroke();
  g.fillStyle = hot ? '#1a1e26' : '#13161c'; g.beginPath(); g.arc(cx, cy, r - 6, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#2a2f38'; g.lineWidth = 1; g.stroke();
  g.strokeStyle = '#eceef2'; g.lineWidth = 2.5; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + (r - 10) * Math.cos(a1), cy + (r - 10) * Math.sin(a1)); g.stroke();
  g.lineCap = 'butt'; g.textAlign = 'center';
  g.font = SANS10; g.fillStyle = '#8b93a1'; g.fillText(label, cx, cy + r + 16);
  g.font = MONO10; g.fillStyle = '#eceef2'; g.fillText(val, cx, cy + r + 29);
}
export class InfClipViz implements Viz {
  cursor = 'default';
  hover: ClipHit = null;
  private gate = new TeleGate();
  private pk = [-90, -90];
  private hold = [-90, -90];
  private inPk = -90;
  update(_fx: Fx, a: FxFrame | null): boolean {
    if (!this.gate.fresh(a, 30)) return false;
    for (let c = 0; c < 2; c++) {
      const v = a!.meters[c] ?? -90;
      this.pk[c] = v > this.pk[c] ? v : this.pk[c] - 1.2;
      this.hold[c] = v > this.hold[c] ? v : this.hold[c] - 0.3;
    }
    const vi = a!.meters[2] ?? Math.max(this.pk[0], this.pk[1]);
    this.inPk = vi > this.inPk ? vi : this.inPk - 1.2;
    return true;
  }
  static col(H: number) { return { kx: 52, ty: Math.round(H * 0.3), py: Math.round(H * 0.3) + 112, hy: Math.round(H * 0.3) + 182, r: 26 }; }
  /** The graph's square (px), for the threshold drag in FxWindow. */
  static box(W: number, H: number) { const S = Math.max(120, Math.min(H - 40, W - 190)); return { x: W - S - 20, y: 20, s: S }; }
  static hit(x: number, y: number, W: number, H: number): ClipHit {
    const c = InfClipViz.col(H), b = InfClipViz.box(W, H);
    if (Math.hypot(x - c.kx, y - c.ty) <= c.r + 4) return 'thres';
    if (Math.hypot(x - c.kx, y - c.py) <= c.r + 4) return 'post';
    if (Math.abs(x - c.kx) <= 30 && y >= c.hy - 2 && y <= c.hy + 48) return 'hard';
    if (x >= b.x && x <= b.x + b.s && y >= b.y && y <= b.y + b.s) return 'graph';
    return null;
  }
  draw(g: CanvasRenderingContext2D, W: number, H: number, fx: Fx) {
    bg(g, W, H);
    const thr = fx.params.thres ?? -6, postDb = fx.params.post ?? 0, hard = (fx.params.hard ?? 0) >= 0.5, post = Math.pow(10, postDb / 20);
    // the knob column
    const c = InfClipViz.col(H);
    knob(g, c.kx, c.ty, c.r, (thr + 24) / 24, AMBER, 'THRES', thr.toFixed(1) + ' dB', this.hover === 'thres');
    knob(g, c.kx, c.py, c.r, (postDb + 24) / 36, TEAL, 'POST', (postDb > 0 ? '+' : '') + postDb.toFixed(1) + ' dB', this.hover === 'post');
    g.strokeStyle = this.hover === 'hard' ? '#3a4150' : '#2a2f38'; g.lineWidth = 1;
    g.fillStyle = '#0d0f14'; g.fillRect(c.kx - 29, c.hy, 58, 46); g.strokeRect(c.kx - 28.5, c.hy + 0.5, 57, 45);
    g.fillStyle = hard ? TEAL : 'transparent'; if (hard) g.fillRect(c.kx - 28, c.hy + 1, 56, 22);
    g.fillStyle = !hard ? TEAL : 'transparent'; if (!hard) g.fillRect(c.kx - 28, c.hy + 23, 56, 22);
    g.font = '800 12.5px "Infinite Text", "Fira Sans", sans-serif'; g.textAlign = 'center';
    g.fillStyle = hard ? '#071512' : '#8b93a1'; g.fillText('HARD', c.kx, c.hy + 15);
    g.fillStyle = !hard ? '#071512' : '#8b93a1'; g.fillText('SOFT', c.kx, c.hy + 38);
    // output meters
    const { x, y, s } = InfClipViz.box(W, H);
    for (let k = 0; k < 2; k++) {
      const x0 = x - 64 + k * 22, h = s - 18, v = clamp((this.pk[k] + 48) / 48, 0, 1), hv = clamp((this.hold[k] + 48) / 48, 0, 1);
      g.fillStyle = '#1b1f27'; g.fillRect(x0, y, 14, h);
      const gr = g.createLinearGradient(0, y + h, 0, y); gr.addColorStop(0, TEAL); gr.addColorStop(0.7, GREEN); gr.addColorStop(1, AMBER);
      g.fillStyle = gr; g.fillRect(x0, y + h * (1 - v), 14, h * v);
      g.fillStyle = AMBER; g.fillRect(x0, y + h * (1 - hv) - 1, 14, 2);
      g.font = SANS10; g.fillStyle = '#8b93a1'; g.textAlign = 'center'; g.fillText(k ? 'R' : 'L', x0 + 7, y + s);
    }
    g.textAlign = 'left';
    g.fillStyle = '#0d0f14'; g.fillRect(x, y, s, s);
    g.strokeStyle = '#15181e'; g.lineWidth = 1;
    for (let k = 1; k < 6; k++) { const q = Math.round(x + s * k / 6) + 0.5, r = Math.round(y + s * k / 6) + 0.5; g.beginPath(); g.moveTo(q, y); g.lineTo(q, y + s); g.moveTo(x, r); g.lineTo(x + s, r); g.stroke(); }
    g.setLineDash([4, 4]); g.strokeStyle = '#2a2f38'; g.beginPath(); g.moveTo(x, y + s); g.lineTo(x + s, y); g.stroke(); g.setLineDash([]);
    // threshold: linear axis 0..1.25 (0 dB at 80 %)
    const span = 1.25, tx = x + Math.pow(10, Math.min(0, thr) / 20) / span * s;
    g.fillStyle = rgba(PINK, 0.06); g.fillRect(tx, y, x + s - tx, s);
    g.strokeStyle = AMBER; g.lineWidth = 1.5; g.beginPath(); g.moveTo(tx, y); g.lineTo(tx, y + s); g.stroke();
    const grd = g.createLinearGradient(x, y + s, x + s, y); grd.addColorStop(0, TEAL); grd.addColorStop(1, PINK);
    g.beginPath();
    for (let i = 0; i <= 160; i++) { const xin = i / 160 * span, yo = clipCurve(xin, thr, hard) * post; const px = x + xin / span * s, py = y + s - clamp(yo / span, 0, 1.02) * s; i ? g.lineTo(px, py) : g.moveTo(px, py); }
    g.strokeStyle = grd; g.lineWidth = 2.4; g.stroke();
    // the live level on the curve
    if (this.inPk > -60) {
      const xin = clamp(Math.pow(10, this.inPk / 20), 0, span), yo = clipCurve(xin, thr, hard) * post;
      g.fillStyle = PINK; g.beginPath(); g.arc(x + xin / span * s, y + s - clamp(yo / span, 0, 1.02) * s, 4.5, 0, Math.PI * 2); g.fill();
    }
    g.font = MONO10; g.fillStyle = AMBER; g.fillText('THRES ' + thr.toFixed(1) + ' dB · drag', Math.min(tx + 6, x + s - 130), y + 14);
    g.font = SANS10; g.fillStyle = '#7c8492'; g.fillText('↑ OUTPUT', x + 8, y + 18); g.fillText('INPUT →', x + 8, y + s - 8);
  }
}

// ------------------------------------------------------------------ Infinite Flangus
/** The stacked flangers as moving lines: one per voice, its delay swept by its own speed (as the engine spreads them). */
export class InfFlangViz implements Viz {
  cursor = 'default';
  private t0 = 0;
  update(): boolean { return true; }
  draw(g: CanvasRenderingContext2D, W: number, H: number, fx: Fx, _a: FxFrame | null, ex: { now: number }) {
    bg(g, W, H);
    if (!this.t0) this.t0 = ex.now;
    const p = fx.params, n = Math.max(1, Math.min(16, Math.round(p.ord ?? 4))), spr = (p.sprd ?? 60) / 100;
    const depth = (p.depth ?? 40) / 100, rate = p.spd ?? 0.5, t = (ex.now - this.t0) / 1000;
    const grd = g.createLinearGradient(0, 0, W, 0); grd.addColorStop(0, TEAL); grd.addColorStop(0.6, VIOLET); grd.addColorStop(1, PINK);
    for (let k = 0; k < n; k++) {
      const u = n > 1 ? k / (n - 1) * 2 - 1 : 0, y = H * (0.15 + 0.7 * (n > 1 ? k / (n - 1) : 0.5));
      const ph = 2 * Math.PI * rate * (1 + spr * u * 0.5) * t + k * 0.618 * 2 * Math.PI;
      const x = W * (0.12 + 0.5 * (1 + spr * u * 0.8) * 0.5 + depth * 0.3 * (1 + Math.sin(ph)) * 0.5);
      g.strokeStyle = 'rgba(255,255,255,.06)'; g.lineWidth = 1; g.beginPath(); g.moveTo(12, y); g.lineTo(W - 12, y); g.stroke();
      g.fillStyle = grd; g.beginPath(); g.arc(x, y, 4, 0, Math.PI * 2); g.fill();
    }
    g.font = SANS10; g.fillStyle = '#8b93a1';
    g.fillText(n + ' FLANGERS · ' + (p.del ?? 5).toFixed(1) + ' ms · ' + rate.toFixed(2) + ' Hz', 12, H - 8);
  }
}

// ------------------------------------------------------------------ Infinite Multiband
/** The three bands as filter shapes (FL's cutoff graph) with each band's live gain reduction under it. */
export class InfMbViz implements Viz {
  cursor = 'default';
  private gate = new TeleGate();
  private gr = [0, 0, 0, 0];
  update(_fx: Fx, a: FxFrame | null): boolean {
    if (!this.gate.fresh(a, 30)) return false;
    for (let k = 0; k < 4; k++) this.gr[k] += ((a!.meters[k] ?? 0) - this.gr[k]) * 0.4;
    return true;
  }
  draw(g: CanvasRenderingContext2D, W: number, H: number, fx: Fx) {
    bg(g, W, H);
    const p = fx.params, fx2 = (f: number) => 12 + Math.log(Math.max(20, f) / 20) / Math.log(1000) * (W - 24);
    const top = 14, bot = H - 40;
    g.strokeStyle = '#15181e'; g.lineWidth = 1;
    for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) { const x = Math.round(fx2(f)) + 0.5; g.beginPath(); g.moveTo(x, top); g.lineTo(x, bot); g.stroke(); }
    const edges: [number, number, string, number][] = [[20, p.xlh ?? 200, PINK, 0], [p.xml ?? 200, p.xmh ?? 3000, VIOLET, 1], [p.xhl ?? 3000, 20000, BLUE, 2]];
    const names = ['LOW', 'MID', 'HIGH'];
    for (const [a, b, col, k] of edges) {
      const st = Math.round(p[['l', 'm', 'h'][k] + 'state'] ?? 0), x0 = fx2(a), x1 = fx2(b), s = 18;
      g.beginPath(); g.moveTo(k === 0 ? x0 : x0 - s, bot); g.lineTo(x0, top + 8); g.lineTo(x1, top + 8); g.lineTo(k === 2 ? x1 : x1 + s, bot);
      g.strokeStyle = st === 1 ? '#3a404b' : col; g.lineWidth = 2; g.stroke();
      g.fillStyle = rgba(col, st === 1 ? 0.02 : 0.08); g.fill();
      const v = clamp(-this.gr[k] / 12, 0, 1), cx = (x0 + x1) / 2, w = Math.max(30, Math.min(90, x1 - x0 - 10));
      g.fillStyle = '#1b1f27'; g.fillRect(cx - w / 2, H - 20, w, 6); g.fillStyle = col; g.fillRect(cx - w / 2, H - 20, w * v, 6);
      g.font = SANS10; g.textAlign = 'center'; g.fillStyle = '#8b93a1';
      g.fillText(names[k] + (st === 1 ? ' · MUTED' : st === 2 ? ' · BYPASS' : ' ' + this.gr[k].toFixed(1)), cx, H - 26);
    }
    g.textAlign = 'left';
    if ((p.limit ?? 1) >= 0.5) { g.font = MONO10; g.fillStyle = AMBER; g.fillText('LIMITER ' + this.gr[3].toFixed(1), W - 96, top + 2); }
  }
}

// ------------------------------------------------------------------ the delays and modulation effects
/** A level history for the delays, flanger, chorus and phaser: input violet, output teal, scrolling. */
export class InfLevelViz implements Viz {
  cursor = 'default';
  private gate = new TeleGate();
  private hin = new Float32Array(LN).fill(-90);
  private hout = new Float32Array(LN).fill(-90);
  private head = 0; private n = 0;
  update(_fx: Fx, a: FxFrame | null): boolean {
    if (!this.gate.fresh(a, LN)) return false;
    this.hin[this.head] = db(a!.inPeak);
    this.hout[this.head] = db(a!.outPeak);
    this.head = (this.head + 1) % LN; this.n = Math.min(LN, this.n + 1);
    return true;
  }
  draw(g: CanvasRenderingContext2D, W: number, H: number) {
    bg(g, W, H);
    const y = (d: number) => H - clamp((d + 54) / 60, 0, 1) * H * 0.9, L = this.n;
    const at = (i: number) => (this.head - L + i + LN) % LN, x = (i: number) => (i + LN - L) / (LN - 1) * W;
    const area = (h: Float32Array, col: string) => {
      if (L < 2) return;
      g.beginPath(); g.moveTo(x(0), H);
      for (let i = 0; i < L; i++) g.lineTo(x(i), y(h[at(i)]));
      g.lineTo(x(L - 1), H); g.closePath(); g.fillStyle = col; g.fill();
    };
    area(this.hin, rgba(VIOLET, 0.45));
    area(this.hout, rgba(TEAL, 0.45));
    g.font = SANS10; g.fillStyle = '#8b93a1'; g.fillText('IN', 10, 14); g.fillStyle = TEAL; g.fillText('OUT', 30, 14);
  }
}
