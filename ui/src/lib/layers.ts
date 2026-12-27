// Layers: the main window's screens as a stack of see-through sheets. This is the part without a
// DOM: which sheets are open after something opened or closed, and where every sheet lies. The
// screens themselves are the real panels, laid out at the size they have when open and only moved
// with a transform, so going between the stack and a screen never lays one out again.

export type SheetId = 'mix' | 'playlist' | 'roll' | 'rack';
/** Top to bottom in the stack: the sound goes up from the Channel Rack to the Mixer. */
export const SHEETS: readonly SheetId[] = ['mix', 'playlist', 'roll', 'rack'];

/**
 * The open sheets (none: the whole stack; one; or two, the first above the second) after `now` was
 * found open. A sheet that opened comes out alone, or under the first one when it was asked for
 * `beside` it. Two that opened at once share the room.
 */
export function nextSheets(prev: readonly SheetId[], now: readonly SheetId[], beside: SheetId | null = null): SheetId[] {
  const kept = prev.filter(id => now.includes(id)), fresh = now.filter(id => !prev.includes(id));
  if (!fresh.length) return kept;
  if (beside != null && fresh.includes(beside) && kept.length) return [kept[0], beside];
  return fresh.slice(0, 2);
}

/** Room between two open sheets (their splitter). */
export const SHEET_SPLIT = 8;
/** The least height of one of two open sheets. */
export const SHEET_MIN_H = 170;
export const SHARE_MIN = 0.2, SHARE_MAX = 0.8;

/** Width of the small stack beside an open sheet. */
export const railWidth = (w: number) => Math.round(Math.max(96, Math.min(188, w * 0.125)));

export interface SheetPlace {
  /** The sheet as laid out (px in the area): the size and place it has when it is open. */
  x: number; y: number; w: number; h: number;
  /** Where it lies in the stack: `matrix(a, b, c, d, tx, ty)` from its place above; null when it is open. */
  m: Matrix | null;
  /** Its slot in the stack (kept free while it is open), its corners clockwise from the top left. */
  slot: { x: number; y: number }[];
  /** Middle of its slot's left edge, for its name in the whole stack. */
  label: { x: number; y: number };
  /** The bottom of its slot, for its name in the small stack. */
  foot: number;
}
type Matrix = [number, number, number, number, number, number];

/** The slant of a sheet in the whole stack, and the steeper one of the small stack, where a sheet has to stay readable at a tenth of its size. */
const ALL = { a: 0.95, b: 0.045, c: -0.3, d: 0.31 }, RAIL = { a: 0.97, b: 0.07, c: -0.12, d: 0.74 };
/** Room for the names left of the whole stack, and around it. */
const NAME_W = 150, PAD = 22;

/** Two open sheets' heights in `h` px: `share` is the first one's part. */
export function splitHeights(h: number, share: number): [number, number] {
  const room = Math.max(0, h - SHEET_SPLIT), min = Math.min(SHEET_MIN_H, room / 2);
  const a = Math.round(Math.max(min, Math.min(room - min, room * share)));
  return [a, room - a];
}

/** Where every sheet lies in an area of `w` × `h` px with `open` sheets out. */
export function placeSheets(w: number, h: number, open: readonly SheetId[], share = 0.6): Record<SheetId, SheetPlace> {
  const rail = railWidth(w), fw = Math.max(1, w - rail), n = SHEETS.length, all = !open.length;
  const { a, b, c, d } = all ? ALL : RAIL;
  const bw = a * fw - c * h, bh = b * fw + d * h;
  // the whole stack is as wide as the area lets it; every sheet shows most of itself under the next
  const s = all
    ? Math.min(1, (w - NAME_W - PAD * 2) / bw, (h - PAD * 2) / (bh * (1 + (n - 1) * 0.72)))
    : Math.min((rail - 22) / bw, (h - 40) / (bh * n * 0.86));
  const top = all ? PAD : 30, bottom = all ? PAD : 14;
  const step = Math.min((h - top - bottom - bh * s) / (n - 1), bh * s * (all ? 1.02 : 1.28));
  const used = step * (n - 1) + bh * s, y0 = top + Math.max(0, (h - top - bottom - used) / 2);
  const left = all ? NAME_W + PAD + Math.max(0, (w - NAME_W - PAD * 2 - bw * s) / 2) : (rail - bw * s) / 2;
  const [h1, h2] = open.length > 1 ? splitHeights(h, share) : [h, h];
  const out = {} as Record<SheetId, SheetPlace>;
  SHEETS.forEach((id, i) => {
    const at = open.indexOf(id), y = at === 1 ? h1 + SHEET_SPLIT : 0;
    const sx = left - c * h * s, sy = y0 + i * step;
    const m: Matrix = [a * s, b * s, c * s, d * s, sx - rail, sy];
    const at0 = (px: number, py: number) => ({ x: sx + s * (a * px + c * py), y: sy + s * (b * px + d * py) });
    out[id] = {
      x: rail, y, w: fw, h: at === 0 ? h1 : at === 1 ? h2 : h,
      m: at >= 0 ? null : m,
      slot: [at0(0, 0), at0(fw, 0), at0(fw, h), at0(0, h)],
      label: at0(0, h / 2), foot: sy + bh * s,
    };
  });
  return out;
}

/** A point of a sheet (its own px) as it lies in the area. */
export function onSheet(p: SheetPlace, x: number, y: number): { x: number; y: number } {
  if (!p.m) return { x: p.x + x, y: p.y + y };
  const [a, b, c, d, tx, ty] = p.m;
  return { x: p.x + a * x + c * y + tx, y: p.y + b * x + d * y + ty };
}

/** What Layers keeps between launches: on, the open sheets, their share, and the panels as they were before. */
export interface LayersSaved { on: boolean; open: SheetId[]; share: number; before: PanelsOpen | null }
export interface PanelsOpen { playlist: boolean; rack: boolean; roll: boolean; mix: boolean }

/** The saved state (`null`: none yet, so Layers starts on, showing the whole stack). */
export function parseLayers(raw: string | null): LayersSaved {
  const d: LayersSaved = { on: true, open: [], share: 0.6, before: null };
  if (!raw) return d;
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return d; }
  if (!v || typeof v !== 'object') return d;
  const o = v as Record<string, unknown>, b = o.before as Record<string, unknown> | null | undefined;
  const open = Array.isArray(o.open) ? o.open.filter((x, i, l): x is SheetId => SHEETS.includes(x as SheetId) && l.indexOf(x) === i).slice(0, 2) : [];
  return {
    on: o.on !== false, open,
    share: typeof o.share === 'number' && o.share >= SHARE_MIN && o.share <= SHARE_MAX ? o.share : 0.6,
    before: b && typeof b === 'object' ? { playlist: b.playlist !== false, rack: b.rack === true, roll: b.roll === true, mix: b.mix === true } : null,
  };
}
