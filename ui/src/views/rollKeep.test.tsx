import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Channel, Note } from '../api/types';
import type { RestOf } from '../lib/rollRest';
import { RollKeep, type RollGeo } from './patternDraw';

// Scrolling and zooming the piano roll moves the notes that are already drawn and draws only what
// comes into view. A canvas has no pixels here: the geometry is what is checked.
beforeAll(() => { vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ setTransform() {}, clearRect() {} } as unknown as null); });
afterAll(() => vi.restoreAllMocks());

const W = 1056, H = 400, KW = 56, ch = { id: 1 } as Channel, notes: Note[] = [{ ch: 1, step: 0, len: 2, p: 60 }];
const G = (o: Partial<RollGeo> = {}): RollGeo => ({ pps: 10, sx: 500, sy: 300, rowH: 16, kw: KW, steps: 256, ...o });
const of = (o: Partial<RestOf> = {}): RestOf => ({ key: 'k', loop: 0, pt: 1, notes, sel: new Set(), ch, chans: new Map(), ...o });
let keep: RollKeep, draw: ReturnType<typeof vi.fn<(g: CanvasRenderingContext2D) => void>>;
const get = (g: RollGeo, o?: Partial<RestOf>, dpr = 1) => keep.get(of(o), g, W, H, dpr, draw);
beforeEach(() => { keep = new RollKeep(); draw = vi.fn(); keep.get(of(), G(), W, H, 1, draw); draw.mockClear(); get(G()); draw.mockClear(); });

describe('the notes of a piano roll that is scrolled or zoomed', () => {
  it('are drawn once and moved along; only the edge that comes into view is new', () => {
    const k = get(G({ sx: 600 }))!;
    expect(draw).not.toHaveBeenCalled();
    expect([k.x, k.y, k.w, k.h, k.exact]).toEqual([KW - 100, 0, W - KW, H, false]);
    expect(k.bare).toEqual([[W - 100, 0, W, H]]);
    expect(get(G({ sx: 450, sy: 340 }))!.bare).toEqual([[KW, 0, KW + 50, H], [KW + 50, H - 40, W, H]]);
  });

  it('stay on whole screen pixels in a scroll, or they would blur', () => {
    expect(get(G({ sx: 512.3 }))!.x).toBe(KW - 12);
    expect(get(G({ sx: 512.3 }), undefined, 2)!.x).toBe(KW - 12.5);
  });

  it('are drawn anew once much of the view is new', () => {
    const k = get(G({ sx: 500 + (W - KW) * 0.45 }))!;
    expect(draw).toHaveBeenCalledTimes(1);
    expect([k.x, k.bare, k.exact]).toEqual([KW, [], true]);
  });

  it('are stretched under a zoom only where drawing them takes long', () => {
    keep.cost = 0.5;
    expect(get(G({ pps: 11 }))).toBeNull();
    keep.cost = 6; get(G()); draw.mockClear();
    const k = get(G({ pps: 11, sx: 560 }))!;
    expect(draw).not.toHaveBeenCalled();
    // the note at step 60 (px 156 before) is at 60 * 11 - 560 + 56 = 156 now, and so it is in the picture
    expect(k.x + (156 - KW) * (k.w / (W - KW))).toBeCloseTo(156, 6);
    get(G({ pps: 17, sx: 860 }));
    expect(draw).toHaveBeenCalledTimes(1); // stretched too far
  });

  it('a taller row stretches them the same way', () => {
    keep.cost = 6;
    const k = get(G({ rowH: 18, sy: 340 }))!;
    // the row at 24 * 16 - 300 = 84 px is at 24 * 18 - 340 = 92 px now
    expect(k.y + 84 * (k.h / H)).toBeCloseTo(92, 6);
  });

  it('are drawn themselves while notes are dragged in a view that scrolls along', () => {
    expect(get(G({ sx: 520 }), { notes: [...notes] })).toBeNull();
    expect(get(G({ sx: 540 }), { notes: [...notes] })).toBeNull();
  });

  it('are drawn anew when something else about them changed: the selection, the channel, the window', () => {
    for (const o of [{ sel: new Set([0]) }, { ch: { id: 1 } as Channel }, { key: 'wider' }]) {
      draw.mockClear();
      expect(get(G({ sx: 520 }), o)!.exact).toBe(true);
      expect(draw).toHaveBeenCalledTimes(1);
    }
  });
});
