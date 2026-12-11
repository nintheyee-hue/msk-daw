import { For, Show } from 'solid-js';
import { U } from '../state/ui';
import { findFx } from '../state/store';
import { ContextMenu } from '../ui/Menu';
import { ConfirmDialog } from '../ui/Confirm';
import { SelectPopup } from '../ui/SelectPopup';
import { WindowBoundary } from '../ui/PanelBoundary';
import { FxWindow } from './FxWindow';
import { MixView } from './Mixer';
import type { DetachedKind } from '../lib/detached';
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
    </div>
  );
}
