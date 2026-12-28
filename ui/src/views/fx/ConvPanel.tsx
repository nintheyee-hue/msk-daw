// Infinite Convolver's row under the picture: what it plays through. One button names the impulse
// and opens the list of built-in spaces and "Open a sound"; a sound dropped on the window works too.
import { Show } from 'solid-js';
import type { Fx } from '../../api/types';
import { t, tName } from '../../lib/i18n';
import { openImpulse, setImpulse } from '../../state/pattern';
import { S } from '../../state/store';
import { openMenu } from '../../state/ui';

const spaces = () => S.catalog?.types.iconv?.params.find(p => p.id === 'space')?.options ?? [];

export function ConvPanel(props: { fx: Fx }) {
  const source = () => (props.fx.impulse == null ? undefined : S.project.sources.find(s => s.id === props.fx.impulse));
  const space = () => Math.round(props.fx.params.space ?? 2);
  const lost = () => props.fx.impulse != null && (!source() || S.missing[props.fx.impulse] != null);
  const menu = (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    openMenu(r.left, r.bottom + 4, [
      { t: 'title', label: t('c.conv.spaces') },
      ...spaces().map((name, i) => ({ t: 'item' as const, label: tName(name), checked: props.fx.impulse == null && space() === i, act: () => setImpulse(props.fx.id, { space: i }) })),
      { t: 'sep' },
      { t: 'item', label: t('c.conv.open'), act: () => void openImpulse(props.fx.id) },
    ], 200);
  };
  return (
    <div class="ctlrow convrow" data-convolver-impulse>
      <span class="lab">{t('c.conv.impulse')}</span>
      <button class="smallbtn convpick" title={t('c.conv.pickTip')} onClick={menu}>
        <span class="ell">{source()?.name ?? tName(spaces()[space()] ?? '')}</span>
        <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      <Show when={lost()} fallback={<span class="convhint ell">{t('c.conv.drop')}</span>}>
        <span class="convhint convlost ell" role="status" title={source()?.path}>{t('c.conv.lost')}</span>
      </Show>
    </div>
  );
}
