// The Playlist's marker strip: a thin row above the ruler that shows the song's time markers
// (FL Studio's time markers) as flags with their names. Only drawn while the song has markers.
import type { Id, Marker } from '../api/types';
import { LABEL_PAD, layoutMarkers, type MarkerBox } from '../lib/markers';
import { isCanvasLook, rgba, T } from '../ui/theme';
import { SECTION_COLORS } from './playlistDraw';

/** Strip height (px). */
export const MARKER_H = 18;
/** The strip's height in the current look: the Infinite Canvas look writes each section's name large. */
export const markerH = () => (isCanvasLook() ? 54 : MARKER_H);
export const MARKER_FONT = '500 11px "Geist Variable", "Geist", system-ui, sans-serif';

let measureCtx: CanvasRenderingContext2D | null = null;
/** Text width in the strip's font (a shared offscreen context: hit tests need it before a paint). */
export function markerTextWidth(s: string): number {
  if (!measureCtx) {
    measureCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
    if (!measureCtx) return s.length * 6.5;
  }
  measureCtx.font = MARKER_FONT;
  return measureCtx.measureText(s).width;
}

// The last layout: hit tests run it on every pointer move and the ruler on every paint, while it
// only changes with the markers (position, name) and the zoom. One entry, keyed by content (the
// store may change the array in place), so a stale layout is impossible and memory stays bounded.
let lastKey = '';
let lastBoxes: MarkerBox[] = [];

/** Boxes of `markers` at `bw` px per beat (see `layoutMarkers`). */
export function markerBoxes(markers: readonly Marker[] | undefined, bw: number): MarkerBox[] {
  let key = String(bw);
  for (const m of markers ?? []) key += '|' + m.id + ',' + m.at + ',' + JSON.stringify(m.name);
  if (key !== lastKey) {
    lastBoxes = layoutMarkers(markers, bw, markerTextWidth);
    lastKey = key;
  }
  return lastBoxes;
}

/**
 * Draws the strip `W` px wide from content x `offX`. `focus` = the marker under the pointer or
 * being dragged (drawn brighter).
 */
export function drawMarkers(g: CanvasRenderingContext2D, offX: number, W: number, boxes: readonly MarkerBox[], focus: Id | null, H = markerH(), names: readonly string[] = [], bw = 0) {
  g.fillStyle = T.rulerBg; g.fillRect(0, 0, W, H);
  g.save(); g.translate(-offX, 0);
  g.font = MARKER_FONT; g.textBaseline = 'middle';
  const cv = isCanvasLook();
  for (let k = 0; k < boxes.length; k++) {
    const b = boxes[k];
    // Infinite Canvas: a section spans to the next marker, so it draws while any of it is in view
    // (zoomed in, its start and its label are often off to the left)
    const end = cv ? (boxes[k + 1]?.x ?? offX + W + 4000) : b.x1;
    if (end < offX - 4 || b.x - 4 > offX + W) continue;
    const on = b.id === focus, x = Math.round(b.x);
    if (cv) {
      // Infinite Canvas: the section's colour washes down from the top, its name large and light
      const col = SECTION_COLORS[k % SECTION_COLORS.length], next = end, tx = x;
      const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, rgba(col, 0.2)); gr.addColorStop(1, rgba(col, 0.15));
      g.fillStyle = gr; g.fillRect(x, 0, next - x, H);
      g.fillStyle = rgba('#ffffff', on ? 0.25 : 0.06); g.fillRect(x, 0, 1, H);
      // an all-caps name ("INTRO") is shown the way the drawings set it: "Intro"
      const raw = names[k] ?? b.text, name = raw && raw.length > 1 && raw === raw.toUpperCase() && /[A-Z]/.test(raw) ? raw[0] + raw.slice(1).toLowerCase() : raw;
      if (name) {
        g.save(); g.beginPath(); g.rect(x, 0, Math.max(0, next - x - 6), H); g.clip();
        g.font = '300 24px "Infinite Text", "Fira Sans", system-ui, sans-serif';
        g.fillStyle = on ? T.fgHi : col; g.fillText(name, tx + 12, 22);
        // how long the section is, quiet, under its name (drawing 2: "Hook" over "8 bars")
        const nx = boxes[k + 1]?.x;
        if (bw > 0 && nx != null) {
          const bars = Math.round((nx - b.x) / bw / 4);
          if (bars > 0) {
            g.font = '400 10.5px "DM Sans", system-ui, sans-serif'; g.fillStyle = rgba('#ffffff', 0.34);
            // zoomed into the section (it fills most of the view, drawing 3): which bars it spans
            const first = Math.round(b.x / bw / 4) + 1, inside = nx - b.x > W * 0.6;
            g.fillText(inside ? 'bars ' + first + ' – ' + (first + bars - 1) : bars + (bars === 1 ? ' bar' : ' bars'), tx + 13, 44);
          }
        }
        g.restore(); g.font = MARKER_FONT;
      }
      continue;
    }
    if (b.text) {
      g.fillStyle = rgba(T.amber, on ? 0.32 : 0.16);
      g.fillRect(x, 2, Math.max(0, b.x1 - x), H - 5);
    }
    g.fillStyle = T.amber; g.fillRect(x, 0, on ? 2 : 1.5, H - 1);
    if (b.text) { g.fillStyle = on ? T.fgHi : T.fg2; g.fillText(b.text, x + LABEL_PAD, (H - 1) / 2 + 0.5); }
  }
  g.restore();
  g.fillStyle = T.bg0; g.fillRect(0, H - 1, W, 1);
}

/** Thin lines on the ruler under each marker, so a section's start reads against the bar numbers. */
export function drawMarkerTicks(g: CanvasRenderingContext2D, offX: number, W: number, markers: readonly Marker[] | undefined, bw: number, H: number) {
  if (!markers?.length) return;
  g.fillStyle = rgba(T.amber, 0.7);
  for (const m of markers) {
    const x = Math.round(m.at * bw - offX);
    if (x >= -1 && x <= W + 1) g.fillRect(x, 0, 1, H - 1);
  }
}
