// Layers: a screen lifted out of the stack. Drag the Mixer's, the Channel Rack's or the Piano roll's
// title bar and it floats over the screen that is open (the Playlist, when it was the only one), as big
// as you make it, and stays in front while you work in what is under it. Its title bar's button puts it
// back with the other screens; dragged off the window it becomes a window of its own (state/docking.ts).
import { batch } from '../lib/reactive';
import { clamp } from '../lib/format';
import type { PaneId } from '../lib/dock';
import type { LiftedPane, SheetId } from '../lib/layers';
import { stepsOf } from '../lib/pattern';
import { BAR_H } from '../ui/drag';
import { channels, curPat, RACK_HEAD, RACK_PAD_Y, RACK_ROW, rackWidthFor } from './pattern';
import { setU, U } from './ui';

export const lifted = (id: SheetId) => U.layers && id !== 'playlist' && U.lift.includes(id);
/** The same for a floating window's kind (state/winOrder.ts), which names the panels as they are. */
export const isLifted = (kind: string) => U.layers && U.lift.includes(kind as PaneId);

type Place = { x: number; y: number; w: number; h: number };
/** A screen's window, wherever it is kept; null while it is closed. */
const at = (id: PaneId): (Place & { z: number }) | null => (id === 'mix' ? (U.mixMin ? null : U.mixWin) : id === 'rack' ? U.rackWin : U.rollWin);
const last = (id: PaneId): Place | null => (id === 'mix' ? U.mixWin : id === 'rack' ? U.rackWin ?? U.rackFloat : U.rollWin ?? U.rollFloat);

/** How big a screen comes off the stack: as it floated last, else what it needs, never the whole window. */
export function liftSize(id: PaneId): { w: number; h: number } {
  const W = window.innerWidth, H = window.innerHeight, o = last(id), pt = curPat();
  const want = id === 'mix' ? { w: o!.w, h: o!.h }
    : id === 'rack' ? { w: Math.max(o?.w ?? 0, rackWidthFor(pt ? stepsOf(pt) : 16, 30)), h: Math.max(o?.h ?? 0, RACK_HEAD + Math.max(4, channels().length + 1) * RACK_ROW + 12 + 2 * RACK_PAD_Y) }
      : o && !U.rollMax ? { w: o.w, h: o.h } : { w: W * 0.62, h: H * 0.58 };
  return { w: Math.round(clamp(want.w, 480, Math.max(480, W * 0.86))), h: Math.round(clamp(want.h, 240, Math.max(240, H * 0.72))) };
}
function put(id: PaneId, g: Place) {
  const z = U.zTop + 1;
  setU('zTop', z);
  if (id === 'mix') setU({ mixMin: false, mixWin: { ...U.mixWin, ...g, z } });
  else if (id === 'rack') setU('rackWin', { ...g, z });
  else setU({ rollMax: false, rollWin: { ...g, z } });
}
/** Lift a screen out of the stack to float at `g`; the Playlist comes out under it when nothing else is open. */
export function liftPane(id: PaneId, g: Place) {
  const others = U.sheets.filter(s => s !== id);
  batch(() => {
    setU({ lift: [...U.lift.filter(x => x !== id), id], sheetFull: false });
    put(id, g);
    if (!others.length) setU('plHidden', false);
  });
}
/** Back with the other screens (it comes out as the open one). */
export function settlePane(id: PaneId) { setU({ lift: U.lift.filter(x => x !== id)}); }
/** Every lifted screen back in the stack. */
export function settleAll() { if (U.lift.length) setU('lift', []); }

/** The windows behind the workspace were tucked away: the lifted screens come forward again, in their order. */
export function keepLifted() {
  if (!U.layers) return;
  const up = U.lift.map(id => ({ id, z: at(id)?.z ?? 0 })).filter(x => x.z > 0 && x.z <= U.tuckZ).sort((a, b) => a.z - b.z);
  if (!up.length) return;
  let z = U.zTop;
  batch(() => {
    for (const { id } of up) { z++; if (id === 'mix') setU('mixWin', w => ({ ...w, z })); else setU(id === 'rack' ? 'rackWin' : 'rollWin', w => w && { ...w, z }); }
    setU('zTop', z);
  });
}

/** What is kept between launches. */
export const liftState = (): LiftedPane[] => U.lift.map(id => { const g = last(id); return g && { id, x: g.x, y: g.y, w: g.w, h: g.h, shown: !!at(id) }; }).filter((x): x is LiftedPane => !!x);
/** As it was left, on a window that may be smaller now. */
export function restoreLift(l: readonly LiftedPane[]) {
  const W = window.innerWidth, H = window.innerHeight;
  for (const p of l) {
    const g = { w: Math.min(p.w, W), h: Math.min(p.h, H - 40), x: 0, y: 0 };
    g.x = clamp(p.x, 0, Math.max(0, W - 120)); g.y = clamp(p.y, 0, Math.max(0, H - BAR_H - 40));
    setU('lift', [...U.lift, p.id]);
    if (p.shown) put(p.id, g);
    else if (p.id === 'mix') setU('mixWin', w => ({ ...w, ...g })); else setU(p.id === 'rack' ? 'rackFloat' : 'rollFloat', g);
  }
}
