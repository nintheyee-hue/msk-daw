import { For, Show } from 'solid-js';
import { U } from '../state/ui';
import { findFx } from '../state/store';
import { WindowBoundary } from '../ui/PanelBoundary';
import { FxWindow } from './FxWindow';
import { MixView } from './Mixer';
import { ChannelRack } from './ChannelRack';
import { PianoRoll } from './PianoRoll';
import { curPat, selChan } from '../state/pattern';
import { Playlist } from './Playlist';
import { Browser } from './Browser';
import { ChannelWindow } from './ChannelWindow';
import { Popups } from './Popups';
import { osDragEnd, osDragOver, osDrop } from './Browser';
import { be } from '../api/backend';
import { effect, onCleanup, onMount } from '../lib/reactive';
import { insertTapId, watchedInserts } from '../state/insertWatch';
import { SampleEditor } from './SampleEditor';
import { PanelBoundary } from '../ui/PanelBoundary';
import { closeThisWindow, postWin, type DetachedKind } from '../lib/detached';
import * as A from '../state/actions';
import { t as tl } from '../lib/i18n';

/**
 * A detached window (FL Studio's *Detached*): one panel filling its own OS window, plus what
 * that panel pops up (menus, questions, effect windows). The project comes through the same
 * engine events as the main window, so an edit in either shows in both.
 */
export function DetachedApp(props: { kind: DetachedKind }) {
  // files dropped on this window from Explorer land where they are dropped, as in the main window
  onMount(() => {
    let off: (() => void) | null = null, gone = false;
    void be().onOsDrop(ev => {
      if (ev.type === 'over') osDragOver(ev.x, ev.y, ev.paths);
      else if (ev.type === 'drop' && ev.paths.length) osDrop(ev.paths, ev.x, ev.y, U.alt);
      else osDragEnd();
    }).then(u => { if (gone) u(); else off = u; });
    onCleanup(() => { gone = true; off?.(); });
  });
  // the spectrum behind the EQs shown here: the main window asks the engine for both windows' effects
  let last = '';
  effect(() => {
    const fx = U.plugs.map(p => p.fxId).filter(id => { const f = findFx(id)?.f; return f && f.type !== 'plugin'; });
    const ids = [...new Set([...[...new Set(watchedInserts())].slice(0, 2).map(insertTapId), ...fx])];
    const key = ids.join(',');
    if (key !== last) { last = key; postWin({ t: 'watch', kind: props.kind, ids }); }
  });
  return (
    <div class="detached-root" data-detached={props.kind}>
      <Show when={props.kind === 'mixer'}>
        <MixView />
      </Show>
      <Show when={props.kind === 'rack'}>
        <Show when={curPat()} fallback={<DetachedEmpty kind="rack" msg="No pattern yet. Make one in the main window." />}>
          <ChannelRack z={0} docked />
        </Show>
      </Show>
      <Show when={props.kind === 'roll'}>
        <Show when={curPat() && selChan()} fallback={<DetachedEmpty kind="roll" msg={!curPat() ? 'No pattern yet. Make one in the main window.' : 'No channel yet. Add one in the Channel rack.'} />}>
          <PianoRoll z={0} docked />
        </Show>
      </Show>
      <Show when={props.kind === 'playlist'}>
        <div class="workcol"><div class="workrow">
          <PanelBoundary name={tl('d.ui.pn.playlist')}><Playlist /></PanelBoundary>
        </div></div>
      </Show>
      <Show when={props.kind === 'vault'}>
        <Browser />
      </Show>
      <Show when={props.kind === 'chan' || props.kind === 'editor'}>
        <ChannelWindow />
        <SampleEditor />
      </Show>
      <Show when={props.kind !== 'chan' && props.kind !== 'editor'}><SampleEditor /></Show>
      <For each={U.plugs}>{pw => (
        <Show when={findFx(pw.fxId)}>
          <WindowBoundary name={tl('d.ui.pn.fx')} class="fxwin" geom={() => pw} z={100 + pw.z} front={() => A.plugFront(pw.fxId)} close={() => A.closePlug(pw.fxId)}
            closeTip={tl('c.fx.close')} move={(x, y) => A.movePlug(pw.fxId, x, y)}>
            <FxWindow pw={pw} z={100 + pw.z} />
          </WindowBoundary>
        </Show>
      )}</For>
      <Popups />
    </div>
  );
}

function DetachedEmpty(props: { kind: DetachedKind; msg: string }) {
  return (
    <div class="detached-empty">
      <div>{props.msg}</div>
      <button class="quiet" onClick={() => { postWin({ t: 'back', kind: props.kind }); void closeThisWindow(); }}>Put back in main window</button>
    </div>
  );
}
