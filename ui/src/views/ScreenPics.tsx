// The four screens in the middle of the top bar, each as a small live picture of itself: click one to go
// there. The one that is open has the gold line; "all" puts every screen back in the stack (Layers). With
// Layers off the same pictures show and hide the panels and windows.
import { createMemo, For, Show, untrack } from 'solid-js';
import { effect } from '../lib/reactive';
import { settled } from '../lib/calm';
import { SHEETS, type SheetId } from '../lib/layers';
import { t } from '../lib/i18n';
import { detachPane } from '../state/docking';
import { openBeside, openSheet, openSheetMenu, panelShown, SHEET_KEY, sheetName, sheetOpen, showStack } from '../state/layers';
import { toggleMixer } from '../state/mixView';
import { curPat, selChan, toggleRackShown, toggleRollShown } from '../state/pattern';
import { projVersion, rawOf, S } from '../state/store';
import { openMenu, setU, U } from '../state/ui';
import { detachWindow } from '../state/windowSync';
import { themeVersion } from '../ui/theme';
import { geom } from './Playlist';
import { drawMini } from './sheetMini';

/** A picture is drawn again once the song has been left alone this long (ms): never during a drag. */
const PICTURE_MS = 400;
/** A picture, px, and the size its screen is drawn at before it is made small. */
const PIC = { w: 72, h: 36 }, FULL_W = 780;

export const detachScreen = (id: SheetId) => (id === 'playlist' ? detachWindow('playlist', undefined, () => setU('plHidden', true)) : detachPane(id));

export function ScreenPics() {
  const now = createMemo(() => ({ v: projVersion(), look: themeVersion(), pat: curPat()?.id ?? null, ch: selChan()?.id ?? null, sel: U.mixSel }));
  const shown = settled(now, PICTURE_MS);
  const pick = (e: MouseEvent, id: SheetId) => {
    if (!U.layers) return id === 'playlist' ? setU('plHidden', !U.plHidden) : id === 'mix' ? toggleMixer() : id === 'rack' ? toggleRackShown() : toggleRollShown();
    if (e.shiftKey && !sheetOpen(id)) return openBeside(id);
    // the open one again: back to the whole stack
    if (sheetOpen(id) && !U.mixView) showStack(); else openSheet(id);
  };
  const menu = (e: MouseEvent, id: SheetId) => {
    e.preventDefault(); e.stopPropagation();
    if (U.layers) return openSheetMenu(e.clientX, e.clientY, id);
    openMenu(e.clientX, e.clientY, [{ t: 'title', label: sheetName(id) }, { t: 'item', label: 'Detach (own window)', title: 'Open ' + sheetName(id) + ' in its own window: drag it onto another monitor', act: () => detachScreen(id) }], 90);
  };
  const tip = (id: SheetId) => {
    const main = U.sheets[0];
    if (!U.layers) return `${sheetName(id)} (${SHEET_KEY[id]}): show or hide it · right-click: its own window`;
    if (sheetOpen(id)) return `${sheetName(id)} (${SHEET_KEY[id]}): click again for all the screens · right-click: more`;
    return `${sheetName(id)} (${SHEET_KEY[id]}): click to open${main ? ' · Shift+click: open it under ' + sheetName(main) : ''} · right-click: more`;
  };
  return (
    <div class="scrpics" role="group" aria-label={t('a.tb.capWindows')}>
      <For each={SHEETS}>{id => (
        <button type="button" class={['scrpic', { on: panelShown(id), over: U.sheetOver === id }]} data-sheet={id} aria-pressed={panelShown(id) ? 'true' : 'false'} aria-label={sheetName(id)} title={tip(id)}
          onClick={e => pick(e, id)} onContextMenu={e => menu(e, id)}>
          <span class="scrframe"><Picture id={id} at={shown()} /></span>
          <span class="scrname">{sheetName(id)}</span>
        </button>
      )}</For>
      <Show when={U.layers}>
        <button type="button" class={['scrpic scrall', { on: !U.sheets.length }]} aria-pressed={!U.sheets.length ? 'true' : 'false'} title="Every screen in one stack" aria-label="All screens" onClick={showStack}>
          <span class="scrframe"><svg width="40" height="30" viewBox="0 0 40 30" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" aria-hidden="true"><path d="M9 2h28l-6 8H3z M9 11h28l-6 8H3z M9 20h28l-6 8H3z" /></svg></span>
          <span class="scrname">all</span>
        </button>
      </Show>
    </div>
  );
}

function Picture(props: { id: SheetId; at: { pat: number | null; ch: number | null; sel: number | null } }) {
  let cv!: HTMLCanvasElement;
  effect(() => {
    const s = props.at, id = props.id;
    const px = Math.max(1.5, Math.min(2, window.devicePixelRatio || 1)), W = Math.round(PIC.w * px), H = Math.round(PIC.h * px), k = W / FULL_W;
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const g = cv.getContext('2d'); if (!g) return;
    g.setTransform(k, 0, 0, k, 0, 0);
    untrack(() => drawMini(id, g, FULL_W, H / k, rawOf(S.project), {
      pat: s.pat, ch: s.ch, sel: s.sel, pl: { headW: U.headW, bw: U.bw, top: geom.top, tops: geom.tops, x: geom.x, y: geom.y },
    }));
  });
  return <canvas ref={cv} aria-hidden="true" />;
}
