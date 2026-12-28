// Dispatch: every pointer-down on the roll grid runs the shared guards in order, then the
// active tool — the one place that knows the whole interaction order (FL's):
// properties-popover cancel → middle-button pan → Ctrl+right zoom box → right-click clears
// the selection → the keyboard lane → note double-click properties → Ctrl selection →
// ghost channel switch → the mute sweep (a double right-click on empty grid) → the tool
// itself. `rollMove` is the matching hover: the tool's cursor plus its previews (the stamp
// ghost, the chord under the pointer).
import { t } from '../../lib/i18n';
import { notesText } from '../../lib/pattern';
import { notesOfKey } from '../../lib/rollEdit';
import { noteName } from '../../lib/pitch';
import { chordName } from '../../lib/transforms';
import { moveDrag, drawTool, drumTool, paintTool, lenDrawDown } from './draw';
import { eraseDrag, eraseTool } from './erase';
import { muteSweep, muteTool } from './mute';
import { playTool } from './playback';
import { sliceTool } from './slice';
import { armMuteSweep, takeMuteSweep } from '../../lib/muteArm';
import { selectTool, marqueeDrag } from './select';
import { stampAt, stampEraseDrag, stampTool } from './stamp';
import { zoomBoxDown, zoomTool } from './zoombox';
import { keyboardDrag } from './keys';
import { KW, type RollCtx, type RollMove, type RollPtr, type RollTool, type Tool } from './types';

/** The tools by id — the roll header's strip picks from the same registry the dispatch runs. */
export const TOOL_BY_ID: Record<Tool, RollTool> = {
  draw: drawTool,
  paint: paintTool,
  drum: drumTool,
  select: selectTool,
  erase: eraseTool,
  mute: muteTool,
  slice: sliceTool,
  zoom: zoomTool,
  play: playTool,
  stamp: stampTool,
};

/** The tools that shape notes: a double-click with them opens the note's properties. The others act on
 * every click, so two quick ones are just two. */
const SHAPES: ReadonlySet<Tool> = new Set(['draw', 'paint', 'select']);
/** The tools with a meaning of their own for Shift, or none: it never selects or clones there. */
const OWN_SHIFT: ReadonlySet<Tool> = new Set(['slice', 'mute', 'drum', 'play', 'zoom']);

/** The whole grid pointer-down, in the order above. */
export function rollDown(ctx: RollCtx, e: RollPtr): void {
  if (ctx.propsOpen()) ctx.closeProps(); // a click elsewhere cancels the properties popover
  if (ctx.pan(e.raw)) { ctx.setDragging(true); return; }
  if (e.button !== 0 && e.button !== 2) return;
  e.raw?.preventDefault();
  ctx.setDragging(true);
  const p = e.p;
  if (e.button === 2 && (e.ctrl || ctx.tool() === 'zoom') && p.x >= KW) return zoomBoxDown(ctx, e);
  // every right press consumes the armed click: true for the second press of a double
  // right-click that began with a clean click on empty grid (FL's quick mute)
  const muteNow = e.button === 2 && takeMuteSweep('roll', p.x, p.y);
  // a right-click anywhere in the roll (keyboard, ghost notes, empty grid) drops the selection
  if (e.button === 2 && ctx.sel().size) ctx.setSel(new Set<number>());
  if (p.x < KW) {
    if (e.button !== 0) return;
    // Ctrl+click on a key: every note of that pitch (Shift too = add to the selection)
    if (e.ctrl) {
      const ks = notesOfKey(ctx.notes(), ctx.ch().id, ctx.ch(), p.key);
      const s = e.shift ? new Set([...ctx.sel(), ...ks]) : new Set(ks);
      ctx.setSel(s);
      ctx.say(ks.length ? t('b.pr.keySel', { key: noteName(p.key), x: notesText(s.size) }) : t('b.pr.keyNone', { key: noteName(p.key) }));
      return;
    }
    return keyboardDrag(ctx, e);
  }
  const tool = TOOL_BY_ID[ctx.tool()];
  const i = ctx.hit(p.step, p.key);
  // double-click a note: its properties (the selection's when it is selected). The first
  // click's move-drag has not moved anything (it starts after 3 px), so nothing is nudged.
  // Only the note-shaping tools open it: a double-click with the stamp is just two stamps.
  if (e.button === 0 && i >= 0 && !e.ctrl && !e.shift && SHAPES.has(tool.id) && ctx.dbl('rn' + i)) {
    const idx = ctx.sel().has(i)
      ? [...ctx.sel()].filter(k => k !== i && ctx.notes()[k]?.ch === ctx.ch().id).concat(i)
      : [i];
    if (!ctx.sel().has(i)) ctx.setSel(new Set([i]));
    ctx.openProps(idx);
    return;
  }
  // FL: Ctrl+drag selects with any tool; Ctrl+click picks that one note alone, Ctrl+Shift+click adds
  // it to the selection (or takes it out)
  if (e.button === 0 && e.ctrl) {
    if (i < 0) return marqueeDrag(ctx, e, e.shift);
    const s = e.shift ? new Set(ctx.sel()) : new Set<number>();
    if (e.shift && s.has(i)) s.delete(i); else s.add(i);
    ctx.setSel(s);
    ctx.say(s.size ? t('b.pe.selCopy', { x: notesText(s.size) }) : t('b.pe.noSel'));
    return;
  }
  if (e.button === 2 && i < 0) {
    // a ghost note of another channel under the pointer: double right-click edits that channel
    const gi = ctx.ghostAt(p.step, p.key);
    if (gi >= 0) {
      if (ctx.dbl('ghost' + ctx.notes()[gi].ch)) ctx.switchChannel(ctx.notes()[gi].ch);
      return;
    }
    // FL's quick mute: double right-click on empty grid, hold the second press and sweep.
    // A right press on a note never gets here, so it always deletes (the eraser below).
    if (muteNow) return muteSweep(ctx, e);
  }
  // a clean right-click on empty grid (deleted nothing, no drag) arms the mute sweep
  const arm = e.button === 2 && i < 0 ? () => armMuteSweep('roll', p.x, p.y) : undefined;
  // the stamp tool: a click writes the chord rooted at the clicked key (right-click still erases, below)
  if (tool.id === 'stamp' && e.button === 0 && !e.ctrl && !e.shift) return stampAt(ctx, e);
  // Shift with any tool: drag on empty space adds a box to the roll's marquee or clones (FL).
  // The draw tool is the exception FL makes: Shift+drag there draws a new note to the dragged
  // length (Shift+click leaves one grid step). The additive box keeps a gesture anyway —
  // Ctrl+Shift+drag, which the Ctrl branch above already reads (`marqueeDrag`'s add flag).
  if (e.button === 0 && e.shift && !OWN_SHIFT.has(tool.id)) {
    if (i < 0) {
      if (tool.id === 'draw') return lenDrawDown(ctx, e);
      return marqueeDrag(ctx, e, true);
    }
    const toggle = () => {
      const s = new Set(ctx.sel()); if (s.has(i)) s.delete(i); else s.add(i); ctx.setSel(s);
      ctx.say(s.size ? t('b.pe.selCopy', { x: notesText(s.size) }) : t('b.pe.noSel'));
    };
    if (tool.id === 'erase') return toggle();
    const picked = ctx.sel().has(i);
    const idx = picked
      ? [...ctx.sel()].filter(k => k !== i && ctx.notes()[k]?.ch === ctx.ch().id).concat(i)
      : [i];
    ctx.setLastLen(ctx.notes()[i].len, !!ctx.notes()[i].trig); ctx.setLastVel(ctx.notes()[i].v ?? 1);
    // a note the pencil grabbed (not a selection) stays the drawing tool's pick: no stretch handle
    const drawn = !picked && (tool.id === 'draw' || tool.id === 'paint');
    return moveDrag(ctx, e, idx, 'move', undefined, toggle, drawn);
  }
  // the stamp tool's right button: the chord is the unit, so the whole chord at the
  // clicked step goes (the plain eraser keeps its per-note sweep on every other tool)
  if (tool.id === 'stamp' && e.button === 2) return stampEraseDrag(ctx, e, arm);
  if (e.button === 2 || tool.id === 'erase') return eraseDrag(ctx, e, arm);
  if (tool.id === 'select') return selectTool.down(ctx, e, i);
  return tool.down(ctx, e, i);
}

/** The hover over the grid: returns the cursor, and updates the previews. The component
 * calls it only when no button is held (like the old `move` did). */
export function rollMove(ctx: RollCtx, m: RollMove): string {
  const p = m.p;
  if (p.x < KW) { ctx.setHoverChord(''); return 'pointer'; }
  const i = ctx.hit(p.step, p.key);
  const tool = TOOL_BY_ID[ctx.tool()];
  // previews run whatever modifiers are held (old move() did): only the cursor switches to
  // the crosshair, which says the click will select, not stamp
  if (tool.hover) tool.hover(ctx, m, i);
  else if (i >= 0) {
    // the chord sounding under the pointer: every note of the channel at that step
    const s0 = ctx.notes()[i].step;
    const ps = ctx.notes().filter(n => n.ch === ctx.ch().id && n.step === s0 && n.p != null).map(n => n.p!);
    ctx.setHoverChord(ps.length >= 2 ? chordName(ps) : '');
  } else ctx.setHoverChord('');
  return m.ctrl ? 'crosshair' : tool.cursor(ctx, p, m, i);
}
