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

/** How big a closed sheet gets on its way to its button in the bottom bar, px across. */
const GONE_W = 90;

export interface SheetPlace {
  /** The sheet as laid out (px in the area): the size and place it has when it is open. */
  x: number; y: number; w: number; h: number;
  /** Where it lies while it is closed: `matrix(a, b, c, d, tx, ty)` from its place above; null when it is open. */
  m: Matrix | null;
  /** Its slot in the stack (kept free while it is open), its corners clockwise from the top left. */
  slot: { x: number; y: number }[];
  /** Middle of its slot's left edge, for its name in the whole stack. */
  label: { x: number; y: number };
}
type Matrix = [number, number, number, number, number, number];

/** The slant of a sheet in the whole stack. */
const ALL = { a: 0.95, b: 0.045, c: -0.3, d: 0.31 };
/** Room for the names left of the whole stack, and around it. */
const NAME_W = 150, PAD = 22;

/** Two open sheets' heights in `h` px: `share` is the first one's part. */
export function splitHeights(h: number, share: number): [number, number] {
  const room = Math.max(0, h - SHEET_SPLIT), min = Math.min(SHEET_MIN_H, room / 2);
  const a = Math.round(Math.max(min, Math.min(room - min, room * share)));
  return [a, room - a];
}

/**
 * Where every sheet lies in an area of `w` × `h` px with `open` sheets out. Open ones have the whole area;
 * the closed ones have gone down out of it, each to its button in the bottom bar (`to`: the buttons' middles,
 * px from the area's left edge). With none open they are the stack.
 */
export function placeSheets(w: number, h: number, open: readonly SheetId[], share = 0.6, to?: Partial<Record<SheetId, number>>): Record<SheetId, SheetPlace> {
  const fw = Math.max(1, w), n = SHEETS.length, { a, b, c, d } = ALL;
  const bw = a * fw - c * h, bh = b * fw + d * h;
  // the whole stack is as wide as the area lets it; every sheet shows most of itself under the next
  const s = Math.min(1, (w - NAME_W - PAD * 2) / bw, (h - PAD * 2) / (bh * (1 + (n - 1) * 0.72)));
  const step = Math.min((h - PAD * 2 - bh * s) / (n - 1), bh * s * 1.02);
  const used = step * (n - 1) + bh * s, y0 = PAD + Math.max(0, (h - PAD * 2 - used) / 2);
  const left = NAME_W + PAD + Math.max(0, (w - NAME_W - PAD * 2 - bw * s) / 2);
  const [h1, h2] = open.length > 1 ? splitHeights(h, share) : [h, h];
  const out = {} as Record<SheetId, SheetPlace>;
  SHEETS.forEach((id, i) => {
    const at = open.indexOf(id), y = at === 1 ? h1 + SHEET_SPLIT : 0;
    const sx = left - c * h * s, sy = y0 + i * step, k = GONE_W / fw;
    const m: Matrix = !open.length ? [a * s, b * s, c * s, d * s, sx, sy]
      : [k, 0, -0.2 * k, k, (to?.[id] ?? w * (0.3 + 0.03 * i)) - GONE_W / 2 + 0.1 * h * k, h + 12];
    const at0 = (px: number, py: number) => ({ x: sx + s * (a * px + c * py), y: sy + s * (b * px + d * py) });
    out[id] = {
      x: 0, y, w: fw, h: at === 0 ? h1 : at === 1 ? h2 : h,
      m: at >= 0 ? null : m,
      slot: [at0(0, 0), at0(fw, 0), at0(fw, h), at0(0, h)],
      label: at0(0, h / 2),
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
export interface LayersSaved { on: boolean; open: SheetId[]; share: number; before: PanelsOpen | null; lift: LiftedPane[] }
/** A screen lifted out of the stack: it floats over the open one, here, and shows or is closed. */
export interface LiftedPane { id: Exclude<SheetId, 'playlist'>; x: number; y: number; w: number; h: number; shown: boolean }
export interface PanelsOpen { playlist: boolean; rack: boolean; roll: boolean; mix: boolean }

/** The saved state (`null`: none yet, so Layers starts on, showing the whole stack). */
export function parseLayers(raw: string | null): LayersSaved {
  const d: LayersSaved = { on: true, open: [], share: 0.6, before: null, lift: [] };
  if (!raw) return d;
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return d; }
  if (!v || typeof v !== 'object') return d;
  const o = v as Record<string, unknown>, b = o.before as Record<string, unknown> | null | undefined;
  const open = Array.isArray(o.open) ? o.open.filter((x, i, l): x is SheetId => SHEETS.includes(x as SheetId) && l.indexOf(x) === i).slice(0, 2) : [];
  const lift: LiftedPane[] = [];
  for (const x of Array.isArray(o.lift) ? (o.lift as Record<string, unknown>[]) : []) {
    if (!x || !['mix', 'roll', 'rack'].includes(x.id as string) || lift.some(l => l.id === x.id) || ![x.x, x.y, x.w, x.h].every(v => Number.isFinite(v))) continue;
    lift.push({ id: x.id as LiftedPane['id'], x: x.x as number, y: x.y as number, w: x.w as number, h: x.h as number, shown: x.shown === true });
  }
  return {
    on: o.on !== false, open: open.filter(id => !lift.some(l => l.id === id)), lift,
    share: typeof o.share === 'number' && o.share >= SHARE_MIN && o.share <= SHARE_MAX ? o.share : 0.6,
    before: b && typeof b === 'object' ? { playlist: b.playlist !== false, rack: b.rack === true, roll: b.roll === true, mix: b.mix === true } : null,
  };
}
