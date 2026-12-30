// Docking the Channel Rack, the Piano roll and the Mixer (#90): to the left, right or bottom edge,
// beside or sharing a strip with another docked panel, or floating. The where is `lib/dock.ts`; this
// is the doing: the title bar's dock button and right-click menu, the View menu, and dragging a
// title bar onto the dock guides (Visual Studio's), docked panels included (they float off first).
import { createSignal } from '../lib/reactive';
import { t, type TranslationKey } from '../lib/i18n';
import { clamp } from '../lib/format';
import {
  consoleDock, defaultDock, defaultHomes, defaultSizes, dockGuides, edgeTarget, EDGES, guideAt, homeOf, placePane, removePane,
  type DockTarget, type Edge, type Guide, type PaneId, type PaneRect, type Rect,
} from '../lib/dock';
import { lowestTop, track } from '../ui/drag';
import type { MenuItem } from './ui';
import { docked, openMenu, say, setU, U } from './ui';
import { hideMixer, leaveMixView, mixFloated, mixFront, showMixer } from './mixView';
import { layerMenu, openSheetMenu, pairButton } from './layers';
import { liftPane, liftSize } from './lift';
import { DETACHED, pageGeom, toScreen, type DetachedKind, type PageGeom, type ScreenPlace } from '../lib/detached';
import { detachWindow, putBackHere } from './windowSync';
import { closeRack, closeRoll, curPat, openRack, openRoll, patWinFloated, RACK_LEFT, RACK_MIN_W, RACK_FRAME_X, rollMoved, stepW } from './pattern';
import { rackDockFitWidth } from '../lib/rack';
import { prefs, setPref } from './prefs';
import { stepsOf } from '../lib/pattern';
import { isCanvasLook } from '../ui/theme';

const NAME: Record<PaneId, TranslationKey> = { rack: 'a.mn.rack', roll: 'a.mn.roll', mix: 'a.mn.mixer' };
const WHERE: Record<Edge, TranslationKey> = { left: 'b.dk.atLeft', right: 'b.dk.atRight', bottom: 'b.dk.atBottom' };
export const paneName = (id: PaneId) => t(NAME[id]);

/** The panel is open (shown), docked or floating. */
export const paneOpen = (id: PaneId) => (id === 'rack' ? !!U.rackWin : id === 'roll' ? !!U.rollWin : !U.mixMin);
function showPane(id: PaneId) { if (id === 'rack') openRack(); else if (id === 'roll') openRoll(); else showMixer(); }

/** Dock `id` at `target` and show it. */
export function dockPane(id: PaneId, target: DockTarget) {
  leaveMixView();
  if (id === 'mix' && U.mixFree) setU('mixFree', false);
  const l = placePane(U.dock, id, target);
  setU({ dock: l, dockHome: { ...U.dockHome, [id]: homeOf(l, id, U.dockHome[id]) } });
  say(t('b.dk.dockedAt', { name: paneName(id), where: t(WHERE[target.edge]) }));
  // after the message: opening can say why it cannot (no pattern, no channel)
  showPane(id);
}
/** Float `id` as a window (its dock place is remembered for the dock button). */
export function floatPane(id: PaneId) {
  if (!docked(id)) return;
  leaveMixView();
  setU({ dockHome: { ...U.dockHome, [id]: homeOf(U.dock, id, U.dockHome[id]) }, dock: removePane(U.dock, id) });
  say(t('b.dk.floats', { name: paneName(id) }));
  if (id === 'mix') { if (U.mixMin) setU('mixMin', false); mixFloated(); }
  else if (paneOpen(id)) patWinFloated(id); else showPane(id);
}
/** Dock `id` to an edge (menus): where it was on that edge before, else beside the Playlist. A panel already on that edge stays where it is. */
export function dockPaneTo(id: PaneId, edge: Edge) {
  const f = U.dock[edge].some(s => s.some(p => p.id === id));
  if (f) { if (!paneOpen(id)) showPane(id); return; }
  const h = U.dockHome[id];
  dockPane(id, edgeTarget(U.dock, id, edge, h.edge === edge && h.outer));
}
/** The title bar's dock button: a docked panel floats, a floating one goes back to where it was docked. */
export function toggleDock(id: PaneId) {
  if (docked(id)) floatPane(id); else dockPaneTo(id, U.dockHome[id].edge);
}
/** View → Reset window layout: the first-launch layout (the Mixer docked at the bottom, the pattern windows floating). */
export function resetLayout() {
  leaveMixView();
  setU({ dock: defaultDock(), paneSize: defaultSizes(), dockHome: defaultHomes(), mixMin: false, pickOpen: true });
  say(t('b.dk.reset'));
}

/** View → Console layout (template 2): the Channel Rack and the Mixer side by side under the
 *  Playlist, both open; the Sound Vault stays where it is. `quiet`: no message (the first start). */
export function consoleLayout(quiet = false) {
  leaveMixView();
  const h = Math.max(300, U.paneSize.mix.h, U.paneSize.rack.h);
  setU({ dock: consoleDock(), paneSize: { ...U.paneSize, rack: { ...U.paneSize.rack, h }, mix: { ...U.paneSize.mix, h } }, mixMin: false });
  showMixer();
  if (curPat()) openRack();
  if (!quiet) say('Console layout: Channel Rack and Mixer under the Playlist');
}
/** Once, on the first start after the Dec 12 update (or a new install): the Console layout. */
export function consoleOnce() {
  try {
    if (localStorage.getItem('inf.console')) return;
    localStorage.setItem('inf.console', '1');
  } catch { return; }
  consoleLayout(true);
}

/** The dock / float choices for a panel (its title bar's right-click menu and the View menu). */
const KIND: Record<PaneId, DetachedKind> = { mix: 'mixer', roll: 'roll', rack: 'rack' };
/** FL's Detached: the panel in its own OS window (another monitor); the main window hides its copy. */
export function detachPane(id: PaneId, place?: ScreenPlace) {
  detachWindow(KIND[id], undefined, id === 'mix' ? hideMixer : id === 'roll' ? closeRoll : closeRack, place);
}
/** In a detached window: back into the main window, and this window closes. */
export function putBackPane(id: PaneId) { putBackHere(KIND[id]); }

export function dockMenu(id: PaneId): MenuItem[] {
  const name = paneName(id);
  if (DETACHED) {
    return [{ t: 'item', label: 'Put back in main window', title: 'Close this window and show the ' + name + ' in the main window again', act: () => putBackPane(id) } as MenuItem];
  }
  // Layers: the panel is a sheet of the stack, there is no edge to dock it to
  if (U.layers) return [...layerMenu(id), ...rackItems(id)];
  const on = (e: Edge) => U.dock[e].some(s => s.some(p => p.id === id));
  const item = (e: Edge, label: TranslationKey, paletteLabel: TranslationKey): MenuItem => ({
    t: 'item', label: t(label), paletteLabel: t(paletteLabel, { name }), checked: on(e), act: () => dockPaneTo(id, e),
  });
  return [
    item('left', 'b.dk.toLeft', 'b.dk.panelLeft'),
    item('right', 'b.dk.toRight', 'b.dk.panelRight'),
    item('bottom', 'b.dk.toBottom', 'b.dk.panelBottom'),
    { t: 'item', label: t('b.dk.toFloat'), paletteLabel: t('b.dk.panelFloat', { name }), checked: !docked(id), act: () => (docked(id) ? floatPane(id) : showPane(id)) },
    {
      t: 'item', label: 'Detach (own window)', paletteLabel: 'Detach ' + name + ' (own window)', title: 'Open the ' + name + ' in its own window: drag it onto another monitor (FL Studio: Detached)',
      act: () => detachPane(id),
    } as MenuItem,
    ...rackItems(id),
  ];
}
/** The Channel Rack's own choices, at the end of its menu wherever it is. */
function rackItems(id: PaneId): MenuItem[] {
  return [
    ...(id === 'rack' ? [{ t: 'sep' } as MenuItem, {
      t: 'item', label: t('b.dk.autoH'), title: t('b.dk.autoHTip'), checked: prefs().rackAutoH,
      act: () => { const on = !prefs().rackAutoH; setPref('rackAutoH', on); say(t(on ? 'b.dk.autoHOn' : 'b.dk.autoHOff')); },
    } as MenuItem, {
      t: 'item', label: t('b.dk.icons'), title: t('b.dk.iconsTip'), checked: prefs().rackIcons,
      act: () => { const on = !prefs().rackIcons; setPref('rackIcons', on); say(t(on ? 'b.dk.iconsOn' : 'b.dk.iconsOff')); },
    } as MenuItem] : []),
  ];
}
/** The title bar's dock button: what it does, as a tooltip. */
export function dockTip(id: PaneId) {
  return docked(id) ? t('b.dk.floatTip') : t('b.dk.dockTip', { where: t(WHERE[U.dockHome[id].edge]) });
}

// ---------------------------------------------------------------- dragging a title bar

/** The dock guides on screen while a panel's title bar is dragged, and the one under the pointer. */
export const [guides, setGuides] = createSignal<{ list: Guide[]; hot: Guide | null } | null>(null);

const rectOf = (el: Element | null): Rect | null => {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
};
/** The guides for the layout on screen now (the dragged panel already floats, so it is not among them). */
function readGuides(id: PaneId): Guide[] {
  const stage = rectOf(document.querySelector('.stage')), center = rectOf(document.querySelector('.workrow > .plwrap'));
  const row = rectOf(document.querySelector('.workrow')), col = rectOf(document.querySelector('.workcol'));
  if (!stage || !center || !row || !col) return [];
  const panes: PaneRect[] = [];
  for (const el of document.querySelectorAll<HTMLElement>('[data-dockpane]')) {
    const r = rectOf(el), [edge, strip, at] = (el.dataset.dockpane ?? '').split(':');
    if (r && EDGES.includes(edge as Edge)) panes.push({ edge: edge as Edge, strip: +strip, at: +at, rect: r, id: U.dock[edge as Edge][+strip]?.[+at]?.id });
  }
  // a rack docked at its automatic width (0) is as wide as the pattern's steps (PatDock)
  const want = { ...U.paneSize[id] };
  if (id === 'rack' && !want.w) { const pt = curPat(); want.w = rackDockFitWidth(pt ? stepsOf(pt) : 16, { left: RACK_LEFT, cw: stepW(), pad: RACK_FRAME_X, min: RACK_MIN_W }); }
  return dockGuides(stage, center, panes, { row, col, drag: id, want });
}

/** The pointer has clearly left the app's window (over another monitor, or the desktop beside it). */
const offWindow = (e: PointerEvent) => e.clientX < -12 || e.clientY < -12 || e.clientX > window.innerWidth + 12 || e.clientY > window.innerHeight + 12;

/** A panel's floating place, read and moved through the same paths as its frame. */
function floatGeo(id: PaneId) {
  if (id === 'mix') return { get: () => U.mixWin, set: (x: number, y: number) => setU('mixWin', w => ({ ...w, x, y })) };
  const k = id === 'rack' ? 'rackWin' : 'rollWin';
  return { get: () => U[k], set: (x: number, y: number) => { if (k === 'rollWin') rollMoved(); setU(k, w => w && { ...w, x, y }); } };
}

/**
 * A press on a dockable panel's title bar (floating or docked). A drag moves the window — a docked
 * panel floats off under the pointer first — and, over a dock slot, shows that slot's guide; let go
 * on it docks the panel there, anywhere else it stays a window where it was dropped (a plain move
 * of a window covers no edges with guides). Let go outside the app (another monitor) it becomes a
 * window of its own there. In Layers the drag lifts the screen out of the stack (state/lift.ts).
 * Without a drag nothing happens.
 */
export function paneHeadDown(e: PointerEvent, id: PaneId) {
  if (e.button !== 0 || (e.target as HTMLElement).closest('button,select,input,.miniknob,.numf,.seg')) return;
  e.preventDefault();
  let geom: PageGeom | null = null, outside = false;
  void pageGeom().then(g => { geom = g; });
  const sx = e.clientX, sy = e.clientY, head = (e.currentTarget as HTMLElement).getBoundingClientRect();
  let off: { dx: number; dy: number } | null = null;
  const g = floatGeo(id), low = lowestTop();
  track(ev => {
    if (!off) {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
      if (U.layers && docked(id)) {
        const s = liftSize(id);
        off = { dx: Math.round(clamp(((sx - head.left) / Math.max(1, head.width)) * s.w, 60, s.w - 60)), dy: clamp(sy - head.top, 4, 34) };
        liftPane(id, { x: sx - off.dx, y: sy - off.dy, ...s });
      } else if (docked(id)) {
        // off the dock under the pointer, at its floating size, held where the title bar was grabbed
        // (a full-screen Piano roll comes off at a window's size: full screen it could not be dropped anywhere)
        const wasMax = id === 'roll' && U.rollMax;
        if (wasMax) rollMoved();
        floatPane(id);
        const o = g.get(); if (!o) return;
        if (wasMax) setU('rollWin', v => v && { ...v, w: Math.round(window.innerWidth * 0.62), h: Math.round(window.innerHeight * 0.58) });
        const w = g.get()!.w;
        off = { dx: Math.round(clamp(((sx - head.left) / Math.max(1, head.width)) * w, 40, Math.max(40, w - 40))), dy: clamp(sy - head.top, 4, 24) };
      } else if (id === 'mix' && isCanvasLook() && !U.mixFree && !U.layers) {
        // Infinite Canvas: the drawer pinned to the bottom comes free under the pointer, a window
        // narrower than the screen held where it was grabbed (closing it pins it back)
        const r = document.querySelector('.mixwin:not(.docked)')?.getBoundingClientRect();
        if (!r || r.width <= 0) return;
        const w = Math.round(Math.min(r.width, Math.max(480, window.innerWidth * 0.7)));
        const x = Math.round(sx - (sx - r.left) * (w / r.width)), y = Math.round(r.top);
        setU({ mixFree: true, mixWin: { ...U.mixWin, x, y, w, h: Math.round(r.height) } });
        off = { dx: sx - x, dy: sy - y };
      } else {
        const o = g.get(); if (!o) return;
        off = { dx: sx - o.x, dy: sy - o.y };
      }
      if (id === 'mix') mixFront();
      if (!U.layers) setGuides({ list: readGuides(id), hot: null });
    }
    const o = g.get(); if (!o) return;
    g.set(clamp(ev.clientX - off.dx, 80 - o.w, window.innerWidth - 80), clamp(ev.clientY - off.dy, 0, low));
    const out = offWindow(ev);
    if (out !== outside) { outside = out; say(out ? 'Let go: the ' + paneName(id) + ' opens in its own window here' : paneName(id)); }
    const gs = guides();
    if (gs) { const hot = guideAt(gs.list, ev.clientX, ev.clientY); if (hot !== gs.hot) setGuides({ ...gs, hot }); }
  }, ev => {
    const gs = guides();
    setGuides(null);
    const o = g.get();
    if (off && o && geom && ev.type === 'pointerup' && offWindow(ev)) {
      const p = toScreen(geom, ev.clientX - off.dx, ev.clientY - off.dy);
      return detachPane(id, { x: Math.round(p.sx), y: Math.round(p.sy), w: Math.round(o.w * geom.k), h: Math.round(o.h * geom.k) });
    }
    if (!off || !gs) return;
    const hot = guideAt(gs.list, ev.clientX, ev.clientY);
    if (hot) dockPane(id, hot.target);
  }, 'grabbing');
}

const DOCK_ICON: Record<Edge, string> = { left: 'M4 5h16v14H4z M10 5v14', right: 'M4 5h16v14H4z M14 5v14', bottom: 'M4 5h16v14H4z M4 13h16' };
const FLOAT_ICON = 'M9 9h11v10H9z M5 15H4V5h11v1';
/** The dock / float switch of a panel's title bar (`WinControls`): its glyph shows the edge it docks to. */
export function paneDock(id: PaneId) {
  if (DETACHED) return { docked: true, toggle: () => putBackPane(id), tip: 'Put back in main window', icon: DOCK_ICON.bottom };
  if (U.layers) return pairButton(id);
  const d = docked(id);
  return { docked: d, toggle: () => toggleDock(id), tip: dockTip(id), icon: d ? FLOAT_ICON : DOCK_ICON[U.dockHome[id].edge] };
}
/** Right-click on a dockable panel's title bar: where it can go. */
/** A pane's own items at the top of its title bar's menu (the Mixer's strip sizes), registered by the pane. */
const menuExtras: Partial<Record<PaneId, () => MenuItem[]>> = {};
export function setPaneMenuExtra(id: PaneId, items: () => MenuItem[]) { menuExtras[id] = items; }

export function openDockMenu(e: MouseEvent, id: PaneId) {
  if ((e.target as HTMLElement).closest('button,select,input')) return;
  e.preventDefault(); e.stopPropagation();
  // Layers: the ways to place a screen, drawn, with the panel's own choices under them
  if (U.layers && !DETACHED) return openSheetMenu(e.clientX, e.clientY, id, [...(menuExtras[id]?.() ?? []), ...rackItems(id)]);
  // Infinite (board 5): the Piano roll's menu is the wide card with its tools and edit commands
  if (id === 'roll') { openMenu(e.clientX, e.clientY, [{ t: 'title', label: paneName(id) }, ...(menuExtras[id]?.() ?? []), ...dockMenu(id)], 560, 'inf-rollmenu'); return; }
  openMenu(e.clientX, e.clientY, [{ t: 'title', label: paneName(id) }, ...(menuExtras[id]?.() ?? []), ...dockMenu(id)], 170);
}
