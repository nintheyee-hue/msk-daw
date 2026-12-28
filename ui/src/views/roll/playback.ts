// The playback tool (Y, FL): click a note to hear it, drag to scrub: every note under the pointer's
// time sounds for as long as the pointer is over it. Nothing is changed.
import { keyOf, noteWidth, velOf } from '../../lib/pattern';
import type { RollCtx, RollMove, RollPtr, RollTool } from './types';

export function scrubDrag(ctx: RollCtx, e: RollPtr, i: number) {
  const on = new Set<number>();
  const play = (want: Map<number, number>) => {
    for (const k of [...on]) if (!want.has(k)) { on.delete(k); ctx.typingNote(false, k, 0); }
    for (const [k, v] of want) if (!on.has(k)) { on.add(k); ctx.typingNote(true, k, v); }
  };
  const at = (step: number) => {
    const m = new Map<number, number>(), pps = ctx.geo().pps;
    for (const { n } of ctx.chanNotes()) {
      if (n.muted || n.slide || step < n.step || step >= n.step + noteWidth(n, pps) / pps) continue;
      const k = keyOf(n, ctx.ch());
      m.set(k, Math.max(m.get(k) ?? 0, velOf(n)));
    }
    return m;
  };
  const line = (x: number) => ctx.setCutLine({ x0: x, y0: 0, x1: x, y1: 1e5 });
  const n = i >= 0 ? ctx.notes()[i] : undefined;
  let moved = false;
  // a press on a note is that note alone; on empty grid, what sounds at that time
  play(n ? new Map([[keyOf(n, ctx.ch()), velOf(n)]]) : at(e.p.step));
  line(e.p.x);
  const run = (m: RollMove) => {
    if (!moved && Math.abs(m.p.x - e.p.x) < 3) return;
    moved = true;
    line(m.p.x);
    play(at(m.p.step));
  };
  const es = ctx.autoScroll(run, { x: true });
  ctx.beginDrag({ cursor: 'ew-resize' }, m => { run(m); if (moved) es.move(m); }, () => { es.stop(); play(new Map()); ctx.setCutLine(null); });
}

export const playTool: RollTool = {
  id: 'play',
  cursor: (_c, _p, _m, i) => (i >= 0 ? 'pointer' : 'ew-resize'),
  down(ctx, e, i) { scrubDrag(ctx, e, i); },
};
