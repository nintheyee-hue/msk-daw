import { For, Show } from 'solid-js';
import { U } from '../state/ui';
import { findFx } from '../state/store';
import { ContextMenu } from '../ui/Menu';
import { ConfirmDialog } from '../ui/Confirm';
import { SelectPopup } from '../ui/SelectPopup';
import { WindowBoundary } from '../ui/PanelBoundary';
import { FxWindow } from './FxWindow';
import { MixView } from './Mixer';
import { ChannelRack } from './ChannelRack';
import { PianoRoll } from './PianoRoll';
import { curPat, selChan } from '../state/pattern';
import { Playlist } from './Playlist';
import { Browser } from './Browser';
import { ChannelWindow } from './ChannelWindow';
import { SampleEditor } from './SampleEditor';
import { SpacePickerHost } from './SpacePicker';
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
      <For each={U.plugs}>{pw => (
        <Show when={findFx(pw.fxId)}>
          <WindowBoundary name={tl('d.ui.pn.fx')} class="fxwin" geom={() => pw} z={100 + pw.z} front={() => A.plugFront(pw.fxId)} close={() => A.closePlug(pw.fxId)}
            closeTip={tl('c.fx.close')} move={(x, y) => A.movePlug(pw.fxId, x, y)}>
            <FxWindow pw={pw} z={100 + pw.z} />
          </WindowBoundary>
        </Show>
      )}</For>
      <ContextMenu />
      <SelectPopup />
      <ConfirmDialog />
      {/* right-click a channel → Replace, in a detached Channel Rack too */}
      <SpacePickerHost />
      {/* the label beside a drag: from this window's own Sound Vault, or one coming in from another window */}
      <Show when={U.ghost}>{g => <div class="ghost" style={{ left: g().x + 'px', top: g().y + 'px', 'box-shadow': `inset 0 0 0 1px ${g().color},0 6px 16px rgba(0,0,0,.45)` }}>{g().name}</div>}</Show>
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
