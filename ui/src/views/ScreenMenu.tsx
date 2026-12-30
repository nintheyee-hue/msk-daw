// The right-click menu of a screen (its button in the bottom bar, its sheet in the stack, its title bar):
// the ways to place it, drawn as they look, instead of a list of words. The way it is now is lit.
import { For, Show } from 'solid-js';
import type { JSX } from '@solidjs/web';
import type { SheetId } from '../lib/layers';
import { closeScreen, screenAlone, screenFloat, screenOwn, screenPlace, screenShown, screenWith, SHEET_KEY, sheetName, setScreenMenuFace, splitWith } from '../state/layers';
import { closeMenu } from '../state/ui';

type Way = 'full' | 'float' | 'split' | 'own';
/** The song under a screen, as a few of its lines. */
const Song = (p: { y: number }) => <path class="smsong" d={`M8 ${p.y}h14 M26 ${p.y}h9 M12 ${p.y + 5}h20 M8 ${p.y + 10}h10 M24 ${p.y + 10}h15`} />;
const DRAW: Record<Way, () => JSX.Element> = {
  full: () => <><rect class="smme" x="3" y="3" width="58" height="36" /><path class="smframe" d="M2.500 2.500h59v37h-59z" /></>,
  float: () => <><Song y={9} /><path class="smframe" d="M2.500 2.500h59v37h-59z" /><rect class="smme" x="22" y="16" width="34" height="18" /></>,
  split: () => <><rect class="smme" x="3" y="3" width="58" height="19" /><Song y={27} /><path class="smframe" d="M2.500 2.500h59v37h-59z" /></>,
  own: () => <><path class="smframe" d="M2.500 6.500h27v24h-27z M37.500 6.500h24v24h-24z M12 36.500h8 M45 36.500h9" /><rect class="smme" x="38" y="7" width="23" height="23" /></>,
};
const WAYS: readonly { way: Way; name: string; tip: (n: string) => string; act: (id: SheetId) => void }[] = [
  { way: 'full', name: 'Full', tip: n => n + ' on its own, over the whole window', act: screenAlone },
  { way: 'float', name: 'Floating', tip: n => n + ' floats over the Playlist: move and size it (dragging its title bar does the same)', act: id => screenFloat(id) },
  { way: 'split', name: 'Split', tip: n => n + ' with another screen under it', act: id => screenWith(id, splitWith(id)) },
  { way: 'own', name: 'Own window', tip: n => n + ' in a window of its own, for another monitor (dragging its title bar off this window does the same)', act: screenOwn },
];

export function ScreenMenu(props: { id: SheetId }) {
  const name = () => sheetName(props.id);
  const go = (f: () => void) => { closeMenu(); f(); };
  return (
    <div class="screenmenu" role="group" aria-label={name()}>
      <div class="smhead"><b>{name()}</b><span>{SHEET_KEY[props.id]}</span></div>
      <div class="smways">
        <For each={WAYS.filter(w => w.way !== 'float' || props.id !== 'playlist')}>{w => (
          <button type="button" class={{ on: screenPlace(props.id) === w.way }} aria-pressed={screenPlace(props.id) === w.way ? 'true' : 'false'} title={w.tip(name())} onClick={() => go(() => w.act(props.id))}>
            <svg width="64" height="42" viewBox="0 0 64 42" fill="none" aria-hidden="true">{DRAW[w.way]()}</svg>
            <span>{w.name}</span>
          </button>
        )}</For>
      </div>
      <div class="smwith">
        <span>Split with</span>
        <For each={(['playlist', 'roll', 'rack', 'mix'] as SheetId[]).filter(o => o !== props.id)}>{o => (
          <button type="button" class={{ on: screenPlace(props.id) === 'split' && splitWith(props.id) === o }} onClick={() => go(() => screenWith(props.id, o))}>{sheetName(o)}</button>
        )}</For>
      </div>
      <Show when={screenShown(props.id)}>
        <button type="button" class="smclose" onClick={() => go(() => closeScreen(props.id))}><span>Close</span><span>{SHEET_KEY[props.id]}</span></button>
      </Show>
    </div>
  );
}
setScreenMenuFace(id => <ScreenMenu id={id} />);
