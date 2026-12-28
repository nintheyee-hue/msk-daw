// The small stack's pictures (Layers): each screen as it looks from far away, drawn from the song.
// They stand in for the real panels, which rest while they are closed: a whole mixer or Piano roll kept
// alive to be shown the size of a stamp cost as much on every frame as one that is open.
// Everything here is in the sheet's own px; the caller scales.
import type { Channel, Id, Project } from '../api/types';
import { FXMETA } from '../ui/icons';
import type { SheetId } from '../lib/layers';
import { keyOf, velOf } from '../lib/pattern';
import { rgba } from '../ui/theme';

/** What the pictures show of the way a screen is set: scroll, zoom, the pattern and the sound. */
export interface MiniView {
  pat: Id | null; ch: Id | null; sel: Id | null;
  pl: { headW: number; bw: number; top: number; tops: readonly number[]; x: number; y: number };
}
type G = CanvasRenderingContext2D;
const BG = '#0c0d10', PANEL = '#101116', LINE = '#1b1d22', DIM = '#4b4e55', TEXT = '#a9a8a5', GOLD = '#e9b872';

const box = (g: G, c: string, x: number, y: number, w: number, h: number) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
/** A word, from far away. */
const word = (g: G, c: string, x: number, y: number, chars: number, max = 90) => box(g, c, x, y - 4, Math.min(max, Math.max(8, chars * 7)), 8);
const title = (g: G, W: number, h: number, chars: number) => { box(g, PANEL, 0, 0, W, h); box(g, '#3a3024', 16, h / 2 - 13, 27, 27); word(g, TEXT, 58, h / 2, chars); };

export function drawMini(id: SheetId, g: G, W: number, H: number, p: Project, v: MiniView) {
  box(g, BG, 0, 0, W, H);
  if (id === 'mix') mixer(g, W, H, p, v);
  else if (id === 'playlist') playlist(g, W, H, p, v);
  else if (id === 'roll') roll(g, W, H, p, v);
  else rack(g, W, H, p, v);
}

/** Room for the open insert's effects on the mixer's right, and a strip's width. */
const CHAIN_W = 336, STRIP = 88;
function mixer(g: G, W: number, H: number, p: Project, v: MiniView) {
  const right = Math.max(W * 0.5, W - CHAIN_W), sel = p.inserts.find(m => m.id === v.sel) ?? p.inserts[0];
  title(g, W, 44, 6);
  for (let i = 0; i < p.inserts.length && i * STRIP < right; i++) {
    const m = p.inserts[i], x = i * STRIP, w = Math.min(STRIP - 1, right - x);
    if (m === sel) box(g, '#1a1612', x, 46, w, H - 116);
    box(g, m.color, x, 45, w, 4);
    box(g, LINE, x + STRIP - 1, 46, 1, H - 116);
    m.fx.slice(0, Math.max(0, Math.floor((H * 0.4) / 22))).forEach((f, k) => {
      const y = 86 + k * 22;
      g.strokeStyle = f.bypass ? DIM : FXMETA[f.type].color; g.lineWidth = 3;
      g.beginPath(); g.arc(x + 19, y, 6, 0, 7); g.stroke();
      word(g, f.bypass ? DIM : TEXT, x + 31, y, 5);
    });
    const y0 = H - 340, len = 150;
    for (const y of [y0 - 120, y0 - 66]) { g.strokeStyle = '#33353b'; g.lineWidth = 4; g.beginPath(); g.arc(x + 44, y, 11, 0, 7); g.stroke(); }
    box(g, '#1d1f24', x + 13, y0, 11, len);
    box(g, '#1d1f24', x + 42, y0, 3, len);
    box(g, '#d8c5a6', x + 32, y0 + (1 - Math.min(1, m.vol)) * (len - 30), 23, 30);
    word(g, DIM, x + 20, H - 172, 6);
    g.strokeStyle = m === sel ? GOLD : '#2a2c32'; g.lineWidth = 2; g.strokeRect(x + 8, H - 100, 70, 22);
  }
  box(g, PANEL, right, 46, W - right, H - 46);
  sel?.fx.slice(0, 12).forEach((f, k) => {
    const y = 92 + k * 37;
    box(g, FXMETA[f.type].color, right + 44, y - 8, 4, 16);
    word(g, TEXT, right + 64, y - 5, 12); word(g, DIM, right + 64, y + 9, 5);
    g.strokeStyle = GOLD; g.lineWidth = 4; g.beginPath(); g.arc(right + 230, y, 9, 2.4, 7); g.stroke();
  });
}

function playlist(g: G, W: number, H: number, p: Project, v: MiniView) {
  const { headW, bw, top, tops, x: sx, y: sy } = v.pl, y0 = top + 7;
  box(g, PANEL, 0, 0, W, y0);
  for (let b = 0, x = headW - (sx % (bw * 4)); x < W; x += bw * 4, b++) if (x >= headW) { box(g, LINE, x, y0, 2, H); word(g, DIM, x + 6, y0 - 12, 2); }
  const laneY = (i: number) => y0 + (tops[i] ?? i * 58) - sy;
  p.tracks.forEach((t, i) => {
    const y = laneY(i), h = laneY(i + 1) - y;
    if (y > H || y + h < y0) return;
    box(g, LINE, 0, y + h - 1, W, 1);
    box(g, t.color, 0, y + 2, 4, h - 4); word(g, TEXT, 18, y + 14, t.name.length);
  });
  g.save(); g.beginPath(); g.rect(headW, y0, W - headW, H - y0); g.clip();
  const srcs = new Map(p.sources.map(s => [s.id, s])), pats = new Map(p.patterns.map(s => [s.id, s])), autos = new Map((p.automations ?? []).map(s => [s.id, s]));
  for (const c of p.clips) {
    const x = headW + c.start * bw - sx, w = Math.max(3, c.len * bw - 1), y = laneY(c.track) + 1, h = laneY(c.track + 1) - y - 2;
    if (x > W || x + w < headW || y > H || y + h < y0) continue;
    const pt = c.kind === 'pat' ? pats.get(c.ref) : undefined;
    const col = p.tracks[c.track]?.color && c.kind === 'comp' ? p.tracks[c.track].color : (pt ?? srcs.get(c.ref) ?? autos.get(c.ref))?.color ?? p.tracks[c.track]?.color ?? GOLD;
    g.globalAlpha = c.muted ? 0.4 : 1;
    box(g, rgba(col, 0.2), x, y, w, h); box(g, col, x, y, 4, h);
    if (pt) {
      for (const n of pt.notes.slice(0, 160)) { const nx = x + (n.step / 4) * bw; if (nx < x + w) box(g, rgba(col, 0.8), nx, y + 16 + ((n.p ?? n.ch * 5) * 7) % Math.max(6, h - 22), Math.max(4, (n.len / 4) * bw), 4); }
    } else if (c.kind === 'auto') {
      g.strokeStyle = col; g.lineWidth = 4; g.beginPath(); g.moveTo(x, y + h * 0.65); g.bezierCurveTo(x + w * 0.35, y, x + w * 0.65, y + h, x + w, y + h * 0.4); g.stroke();
    } else for (let k = 0; k < w; k += 12) { const a = h * (0.12 + 0.26 * Math.abs(Math.sin((k + c.id * 37) * 0.071) * Math.sin(k * 0.013 + c.id))); box(g, rgba(col, 0.75), x + k, y + 8 + h / 2 - a, 8, a * 2 - 8); }
  }
  g.globalAlpha = 1; g.restore();
}

/** The keyboard's width, the velocity lane's height. */
const KEYS = 48, LANE = 92;
function roll(g: G, W: number, H: number, p: Project, v: MiniView) {
  const pt = p.patterns.find(x => x.id === v.pat), ch = p.channels?.find(c => c.id === v.ch), top = 100, bottom = H - LANE;
  title(g, W, 44, 10);
  if (!pt || !ch) return;
  const notes = pt.notes.filter(n => n.ch === ch.id), keys = notes.map(n => keyOf(n, ch));
  // the notes' own height, centred, two octaves at least
  const lo = Math.min(...(keys.length ? keys : [60])), hi = Math.max(...(keys.length ? keys : [60])), rows = Math.max(26, hi - lo + 7), mid = (lo + hi) / 2;
  const rh = (bottom - top) / rows, steps = Math.max(16, pt.len * 4), pps = (W - KEYS) / steps, yOf = (k: number) => top + (mid + rows / 2 - k) * rh - rh / 2;
  for (let k = Math.ceil(mid - rows / 2); k < mid + rows / 2; k++) {
    const black = [1, 3, 6, 8, 10].includes(((k % 12) + 12) % 12), y = yOf(k);
    if (black) box(g, '#090a0c', KEYS, y, W, rh);
    box(g, black ? '#15161a' : '#d9d7d2', 0, y + 1, black ? KEYS * 0.62 : KEYS - 2, rh - 1.5);
  }
  for (let s = 0; s <= steps; s += 4) box(g, s % 16 ? '#15171b' : '#25282e', KEYS + s * pps, top, 2, bottom - top);
  for (const n of notes) {
    const x = KEYS + n.step * pps, a = velOf(n);
    g.globalAlpha = 0.45 + 0.55 * a;
    box(g, GOLD, x, yOf(keyOf(n, ch)) + 1, Math.max(6, n.len * pps - 2), Math.max(4, rh - 2));
    box(g, GOLD, x, H - 8 - (LANE - 20) * a, 4, (LANE - 20) * a);
  }
  g.globalAlpha = 1;
  box(g, LINE, 0, bottom, W, 2);
}

const ROW = 30, NAMES = 243;
function rack(g: G, W: number, H: number, p: Project, v: MiniView) {
  const pt = p.patterns.find(x => x.id === v.pat), top = 104;
  title(g, W, 44, 12);
  (p.channels ?? []).forEach((c: Channel, i) => {
    const y = top + i * ROW;
    if (y > H) return;
    if (c.id === v.ch) box(g, '#1a1612', 0, y, NAMES, ROW);
    box(g, c.color, 18, y + 8, 5, 14); word(g, c.mute ? DIM : TEXT, 66, y + 15, c.name.length, 110);
    const notes = pt?.notes.filter(n => n.ch === c.id) ?? [], steps = Math.max(16, (pt?.len ?? 4) * 4), cw = Math.min(30, (W - NAMES - 20) / steps);
    if (notes.some(n => !n.trig)) {
      const ks = notes.map(n => keyOf(n, c)), lo = Math.min(...ks), span = Math.max(8, Math.max(...ks) - lo);
      for (const n of notes) box(g, rgba(c.color, 0.9), NAMES + n.step * cw, y + ROW - 7 - ((keyOf(n, c) - lo) / span) * (ROW - 12), Math.max(4, n.len * cw - 1), 4);
      return;
    }
    const on = new Set(notes.map(n => Math.floor(n.step)));
    for (let s = 0; s < steps && s < 64; s++) box(g, on.has(s) ? c.color : (s >> 2) % 2 ? '#1c1e23' : '#24262c', NAMES + s * cw + 1, y + 4, Math.max(2, cw - 3), ROW - 8);
  });
}
