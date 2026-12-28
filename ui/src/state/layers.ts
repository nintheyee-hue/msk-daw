// Layers: the Mixer, the Playlist, the Piano roll and the Channel Rack as a stack of see-through
// sheets instead of windows over each other. Click one and it slides out flat; the others wait in a
// small stack beside it. The screens are the same panels as ever (views/LayersStage.tsx): only how
// you get from one to the next is different.
//
// What is open is still what it always was (`U.rackWin`, `U.rollWin`, `U.mixMin`, `U.plHidden`), so
// every button, shortcut and menu that opens or closes a screen works on the sheets without knowing
// them. One watcher here keeps `U.sheets` in step: a screen that opens slides out and the one before
// it goes back in the stack. While Layers is on `docked()` is true for every panel: none floats.
import { batch, createDetachedRoot, effect, watch } from '../lib/reactive';
import { DETACHED } from '../lib/detached';
import { clamp } from '../lib/format';
import { nextSheets, parseLayers, SHARE_MAX, SHARE_MIN, SHEETS, type LayersSaved, type PanelsOpen, type SheetId } from '../lib/layers';
import type { PaneId } from '../lib/dock';
import { detachPane, paneName } from './docking';
import { hideMixer, leaveMixView, showMixer } from './mixView';
import { closeRack, closeRoll, openRack, openRoll } from './pattern';
import { openMenu, say, setU, U, type MenuItem } from './ui';
import { t } from '../lib/i18n';
import { detachWindow } from './windowSync';

const KEY = 'wave.layers';
const SHOWN: Record<SheetId, () => boolean> = {
  playlist: () => !U.plHidden, rack: () => !!U.rackWin, roll: () => !!U.rollWin, mix: () => !U.mixMin,
};
/** Whether a screen shows, Layers or not. */
export const panelShown = (id: SheetId) => SHOWN[id]();
export const sheetName = (id: SheetId) => (id === 'playlist' ? t('a.mn.playlist') : paneName(id));
/** The key that opens and closes a sheet. */
export const SHEET_KEY: Record<SheetId, string> = { playlist: 'F5', rack: 'F6', roll: 'F7', mix: 'F9' };
export const sheetOpen = (id: SheetId) => U.sheets.includes(id);

/** The panels as they were before Layers was turned on: what turning it off gives back. */
let before: PanelsOpen | null = null;
/** The sheet being opened under the one that is out, instead of in its place. */
let beside: SheetId | null = null;
/** The screen last shown together with each one: what the title bar's button brings back. */
const partner: Record<SheetId, SheetId> = { playlist: 'mix', mix: 'playlist', roll: 'rack', rack: 'roll' };

/** Slide a sheet out (the Mix view gives way to it). */
export function openSheet(id: SheetId) {
  leaveMixView();
  if (SHOWN[id]()) return;
  if (id === 'playlist') setU('plHidden', false);
  else if (id === 'mix') showMixer();
  else {
    if (id === 'rack') openRack(); else openRoll();
    // no pattern or no channel yet: the sheet comes out all the same and says what to do about it
    if (!SHOWN[id]()) setU(id === 'rack' ? 'rackWin' : 'rollWin', { x: 60, y: 90, w: 900, h: 460, z: U.zTop });
  }
}
/** Put a sheet back in the stack. */
export function closeSheet(id: SheetId) {
  if (!SHOWN[id]()) return;
  if (id === 'playlist') setU('plHidden', true);
  else if (id === 'mix') hideMixer();
  else if (id === 'rack') closeRack(); else closeRoll();
}
/** Open a sheet under the one that is out, so both show. */
export function openBeside(id: SheetId) {
  const main = U.sheets[0];
  if (!main || sheetOpen(id)) return openSheet(id);
  partner[main] = id; partner[id] = main;
  beside = id;
  try { openSheet(id); } finally { beside = null; }
}
/** Only this screen: the one shown with it goes back in the stack. */
export function alone(id: SheetId) { for (const s of [...U.sheets]) if (s !== id) closeSheet(s); }
/** A title bar's button: bring the other screen in under this one, or have this one alone again. */
export function togglePair(id: SheetId) { if (U.sheets.length > 1) alone(id); else openBeside(partner[id]); }
/** Every sheet back in the stack: the whole of it shows. */
export function showStack() {
  leaveMixView();
  batch(() => { setU({ plHidden: true, mixMin: true, mixFree: false }); closeRack(); closeRoll(); });
}
/** F5 with no window to tuck away: the Playlist comes out, or goes back. */
export function togglePlaylistSheet() { if (sheetOpen('playlist')) closeSheet('playlist'); else openSheet('playlist'); }

/** Full screen: the open screen over the whole window, the bar along the bottom aside; the next screen opened keeps it. */
export function toggleSheetFull() {
  if (U.sheetFull) return setU('sheetFull', false);
  if (!U.sheets.length) return say('Open a screen first: full screen is for the one that is open');
  leaveMixView();
  setU('sheetFull', true);
}
/** The title bar's full screen button while the screens are sheets. */
export const sheetMax = () => ({ on: U.sheetFull, toggle: toggleSheetFull, tip: U.sheetFull ? 'Leave full screen (Esc)' : 'Full screen (Shift+F11)' });

export const setShare = (v: number) => setU('sheetShare', clamp(v, SHARE_MIN, SHARE_MAX));

const panels = (): PanelsOpen => ({ playlist: SHOWN.playlist(), rack: SHOWN.rack(), roll: SHOWN.roll(), mix: SHOWN.mix() });
function enter(open: readonly SheetId[], was: PanelsOpen) {
  before = was;
  leaveMixView();
  batch(() => {
    setU({ layers: true, sheets: [...open], plHidden: !open.includes('playlist'), mixMin: !open.includes('mix'), mixFree: false });
    if (!open.includes('rack')) closeRack();
    if (!open.includes('roll')) closeRoll();
  });
  for (const id of open) openSheet(id);
}
function leave() {
  const b = before ?? { playlist: true, rack: false, roll: false, mix: true };
  before = null;
  leaveMixView();
  closeRack(); closeRoll();
  setU({ layers: false, sheets: [], sheetFull: false, plHidden: !b.playlist, mixMin: true });
  if (b.mix) showMixer();
  if (b.roll) openRoll();
  if (b.rack) openRack();
}
/** View → Layers: the stack, or the panels and windows as they were before it. */
export function toggleLayers() {
  if (U.layers) { leave(); say('Layers off: the screens are panels and windows again'); } else { enter([], panels()); say('Layers on: click a screen to slide it out'); }
}

/** Start Layers as it was left (on, showing the whole stack, the first time). Once, when the project is in. */
export function startLayers() {
  if (DETACHED) return;
  let s: LayersSaved;
  try { s = parseLayers(localStorage.getItem(KEY)); } catch { s = parseLayers(null); }
  setU('sheetShare', s.share);
  if (s.on) enter(s.open, s.before ?? panels());
  createDetachedRoot(() => {
    watch(() => (U.layers ? SHEETS.filter(id => SHOWN[id]()).join() : ''), key => {
      if (!U.layers) return;
      const now = key ? (key.split(',') as SheetId[]) : [], next = nextSheets(U.sheets, now, beside);
      // a screen that gives way to the one opening closes without a message of its own
      if (now.includes('mix') && !next.includes('mix')) setU({ mixMin: true, mixFree: false });
      if (now.includes('playlist') && !next.includes('playlist')) setU('plHidden', true);
      if (now.includes('rack') && !next.includes('rack')) closeRack();
      if (now.includes('roll') && !next.includes('roll')) closeRoll();
      if (next.join() === U.sheets.join()) return;
      releaseFocus(next);
      setU('sheets', next);
      if (!next.length) setU('sheetFull', false);
    });
    effect(() => {
      const v: LayersSaved = { on: U.layers, open: [...U.sheets], share: U.sheetShare, before: U.layers ? before : null };
      try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* private window */ }
    });
  });
}
/** A screen going back in the stack lets go of the keyboard (its keys must not work out of sight). */
function releaseFocus(open: readonly SheetId[]) {
  if (typeof document === 'undefined') return;
  const ae = document.activeElement as HTMLElement | null, id = ae?.closest<HTMLElement>('[data-sheet]')?.dataset.sheet as SheetId | undefined;
  if (id && !open.includes(id)) ae!.blur();
}

/** What a panel's title bar offers on a right-click while Layers is on (in place of where to dock it). */
export function layerMenu(id: SheetId): MenuItem[] {
  const main = U.sheets.length > 1 && sheetOpen(id);
  return [
    { t: 'item', label: 'Only this screen', checked: sheetOpen(id) && !main, act: () => { if (sheetOpen(id)) alone(id); else openSheet(id); } },
    ...SHEETS.filter(o => o !== id).map(o => ({
      t: 'item' as const, label: 'Together with ' + sheetName(o), checked: main && sheetOpen(o),
      act: () => { if (main && sheetOpen(o)) return; if (!sheetOpen(id)) openSheet(id); alone(id); openBeside(o); },
    })),
    { t: 'item', label: 'Back to the stack', kbd: SHEET_KEY[id], disabled: !sheetOpen(id), act: () => closeSheet(id) },
    { t: 'sep' },
    { t: 'item', label: 'Detach (own window)', title: 'Open ' + sheetName(id) + ' in its own window: drag it onto another monitor', act: () => (id === 'playlist' ? detachWindow('playlist', undefined, () => setU('plHidden', true)) : detachPane(id as PaneId)) },
  ];
}
/** Right-click on a sheet in the stack. */
export function openSheetMenu(x: number, y: number, id: SheetId) {
  const main = U.sheets[0];
  openMenu(x, y, [
    { t: 'title', label: sheetName(id) },
    { t: 'item', label: 'Open', kbd: SHEET_KEY[id], act: () => openSheet(id) },
    ...(main ? [{ t: 'item' as const, label: 'Open under ' + sheetName(main), title: 'Both on screen (Shift+click does the same)', act: () => openBeside(id) }] : []),
    ...layerMenu(id).slice(-2),
  ], 190);
}
/** The title bar's button (where the dock button is without Layers). */
export function pairButton(id: PaneId) {
  const two = U.sheets.length > 1, other = two ? U.sheets.find(s => s !== id) : partner[id];
  return {
    docked: two, toggle: () => togglePair(id), icon: two ? 'M4 5h16v14H4z' : 'M4 5h16v14H4z M4 13h16',
    tip: two ? 'Only this screen' : 'Show ' + sheetName(other ?? 'playlist') + ' under this one · right-click: pick another',
  };
}

// ---------------------------------------------------------------- dragging a sound over the stack

/** Held over a sheet this long, a sound being dragged opens it, so it can be dropped on it. */
const SPRING_MS = 420;
let spring: { id: SheetId; timer: ReturnType<typeof setTimeout> } | null = null;
/** A drag is at `x, y` (null: over, or out of the window): the sheet of the stack under it opens after a moment. */
export function dragOverSheets(x: number | null, y = 0) {
  const el = x == null || !U.layers ? null : document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-sheet]');
  const id = (el?.dataset.sheet as SheetId | undefined) ?? null, over = id && !sheetOpen(id) ? id : null;
  if (over === (spring?.id ?? null)) return;
  if (spring) { clearTimeout(spring.timer); spring = null; }
  if (over) spring = { id: over, timer: setTimeout(() => { spring = null; openSheet(over); }, SPRING_MS) };
  if (U.sheetOver !== over) setU('sheetOver', over);
}
