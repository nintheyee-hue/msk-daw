// The screens as a short row of line pictures beside the pattern in the bottom bar (FL's window buttons):
// click one to go there. The open ones are gold with a line under them; the last one puts every screen
// back in the stack (Layers). With Layers off the same row shows and hides the panels and windows.
import { For, Show } from 'solid-js';
import type { JSX } from '@solidjs/web';
import type { SheetId } from '../lib/layers';
import { t } from '../lib/i18n';
import './ScreenMenu';
import { closeSheets, openBeside, openSheet, openSheetMenu, panelShown, screenOwn, SHEET_KEY, sheetName, sheetOpen, showStack } from '../state/layers';
import { lifted } from '../state/lift';
import { toggleMixer } from '../state/mixView';
import { toggleRackShown, toggleRollShown } from '../state/pattern';
import { openMenu, setU, U } from '../state/ui';

/** Left to right as in FL: the song, the notes, the sounds, the mix. */
const ORDER: readonly SheetId[] = ['playlist', 'roll', 'rack', 'mix'];
const PIC: Record<SheetId, () => JSX.Element> = {
  playlist: () => <path d="M3 5.500h8 M9 10h10 M3 14.500h6 M12 14.500h5" stroke-width="2.600" stroke-linecap="butt" />,
  roll: () => <><path d="M3.500 3v14" stroke-width="1.500" /><path d="M7 5.500h5 M11 10h7 M7 14.500h4" stroke-width="2.600" stroke-linecap="butt" /></>,
  rack: () => <g fill="currentColor" stroke="none"><circle cx="4.500" cy="6.500" r="2" /><circle cx="17" cy="6.500" r="2" /><circle cx="10.750" cy="13.500" r="2" /><circle cx="17" cy="13.500" r="2" /><g opacity=".4"><circle cx="10.750" cy="6.500" r="2" /><circle cx="4.500" cy="13.500" r="2" /></g></g>,
  mix: () => <><path d="M4.500 3v14 M11 3v14 M17.500 3v14" stroke-width="1.300" /><path d="M2.300 12h4.400 M8.800 6h4.400 M15.300 9.500h4.400" stroke-width="3" stroke-linecap="butt" /></>,
};

export function ScreenSwitch() {
  const pick = (e: MouseEvent, id: SheetId) => {
    if (!U.layers) return id === 'playlist' ? setU('plHidden', !U.plHidden) : id === 'mix' ? toggleMixer() : id === 'rack' ? toggleRackShown() : toggleRollShown();
    if (e.shiftKey && !sheetOpen(id)) return openBeside(id);
    // a floating one: in front, or closed when it is there already
    if (lifted(id)) return id === 'mix' ? toggleMixer() : id === 'rack' ? toggleRackShown() : toggleRollShown();
    // the open one again: back to the whole stack
    if (sheetOpen(id) && !U.mixView) closeSheets(); else openSheet(id);
  };
  const menu = (e: MouseEvent, id: SheetId) => {
    e.preventDefault(); e.stopPropagation();
    if (U.layers) return openSheetMenu(e.clientX, e.clientY, id);
    openMenu(e.clientX, e.clientY, [{ t: 'title', label: sheetName(id) }, { t: 'item', label: 'Own window', title: 'Open ' + sheetName(id) + ' in its own window: put it on another monitor', act: () => screenOwn(id) }], 90);
  };
  const tip = (id: SheetId) => {
    const main = U.sheets[0];
    if (!U.layers) return `${sheetName(id)} (${SHEET_KEY[id]}): show or hide it · right-click: its own window`;
    if (lifted(id)) return `${sheetName(id)} (${SHEET_KEY[id]}): show or hide it (it floats) · right-click: more`;
    if (sheetOpen(id)) return `${sheetName(id)} (${SHEET_KEY[id]}): click again for all the screens · right-click: more`;
    return `${sheetName(id)} (${SHEET_KEY[id]}): click to open${main ? ' · Shift+click: open it under ' + sheetName(main) : ''} · right-click: more`;
  };
  return (
    <div class="scrsw" role="group" aria-label={t('a.tb.capWindows')}>
      <For each={ORDER}>{id => (
        <button type="button" class={['scrbtn', { on: panelShown(id), over: U.sheetOver === id }]} data-sheet={id} aria-pressed={panelShown(id) ? 'true' : 'false'} aria-label={sheetName(id)} title={tip(id)}
          onClick={e => pick(e, id)} onContextMenu={e => menu(e, id)}>
          <svg width="22" height="20" viewBox="0 0 22 20" fill="none" stroke="currentColor" aria-hidden="true">{PIC[id]()}</svg>
        </button>
      )}</For>
      <Show when={U.layers}>
        <button type="button" class={['scrbtn scrall', { on: !U.sheets.length }]} aria-pressed={!U.sheets.length ? 'true' : 'false'} title="Every screen in one stack" aria-label="All screens" onClick={showStack}>
          <svg width="22" height="20" viewBox="0 0 22 20" fill="none" stroke="currentColor" stroke-width="1.300" stroke-linejoin="round" aria-hidden="true"><path d="M6 2.500h13l-3 4.200H3z M6 8h13l-3 4.200H3z M6 13.500h13l-3 4.200H3z" /></svg>
        </button>
      </Show>
    </div>
  );
}
