// The slice tool (C, FL): drag a line across notes and every one it crosses splits there when the
// button comes up, on the grid (Alt = exactly where the line is). A click cuts the note under it;
// Shift cuts at the press, without a line.
import { t } from '../../lib/i18n';
import { notesText } from '../../lib/pattern';
import { sliceNotes, type CutPt } from '../../lib/rollCmds';
import { unitOf, type Pt, type RollCtx, type RollMove, type RollPtr, type RollTool } from './types';

export function sliceDrag(ctx: RollCtx, e: RollPtr) {
  // content units, so the line stays on its notes while the view scrolls
  const at = (p: Pt): CutPt => ({ step: p.step, row: (p.y + ctx.geo().sy) / ctx.geo().rowH });
  const a = at(e.p);
  const cut = (m: RollMove | RollPtr) => {
    const r = sliceNotes(ctx.notes(), ctx.ch().id, ctx.ch(), a, at(m.p), unitOf(ctx, m));
    if (!r.cut) return ctx.say(t('b.pr.sliceNone'));
    ctx.commitNotes(r.notes, t('b.pr.gestSlice'));
    ctx.setSel(new Set<number>());
    ctx.say(t('b.pr.sliced', { x: notesText(r.cut) }));
  };
  if (e.shift) return cut(e);
  ctx.beginDrag({ frame: true, cursor: 'crosshair' }, m => {
    const G = ctx.geo();
    ctx.setCutLine({ x0: ctx.xOf(a.step), y0: a.row * G.rowH - G.sy, x1: m.p.x, y1: m.p.y });
  }, m => { ctx.setCutLine(null); cut(m); });
}

export const sliceTool: RollTool = {
  id: 'slice',
  cursor: () => 'crosshair',
  down(ctx, e) { sliceDrag(ctx, e); },
};
