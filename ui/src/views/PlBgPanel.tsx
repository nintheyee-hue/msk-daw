import { For, Show } from 'solid-js';
import { t } from '../lib/i18n';
import { choosePlBg, clearPlBg, PLBG_BLUR, plBg, plBgLook, setPlBgLook } from '../state/plBg';
import { openMenu, say } from '../state/ui';

// Board 1's "Playlist background" panel: a faded picture behind the whole Playlist (it can stay
// while you record). Opens as a card; like every card it can be detached (⧉).

const BLUR_NAMES = ['d.plbg.blur0', 'd.plbg.blur1', 'd.plbg.blur2', 'd.plbg.blur3'] as const;

function PlBgPanel() {
  const look = plBgLook;
  const pick = () => void choosePlBg().then(ok => { if (ok) say(t('a.mn.plBgSet')); });
  return (
    <div class="inf-plbgp">
      <Show when={plBg()} fallback={<div class="inf-plbgp-empty">{t('d.plbg.none')}</div>}>
        <label class="inf-plbgp-sl">
          <span class="inf-plbgp-lab"><span>{t('d.plbg.fade')}</span><b>{Math.round(look().fade * 100)}%</b></span>
          <input type="range" min="0" max="90" step="1" value={Math.round(look().fade * 100)} style={{ '--v': (look().fade / 0.9) * 100 + '%' }}
            onInput={e => setPlBgLook({ fade: Number(e.currentTarget.value) / 100 })} />
        </label>
        <label class="inf-plbgp-sl">
          <span class="inf-plbgp-lab"><span>{t('d.plbg.blur')}</span><b>{t(BLUR_NAMES[look().blur])}</b></span>
          <input type="range" min="0" max={PLBG_BLUR.length - 1} step="1" value={look().blur} style={{ '--v': (look().blur / (PLBG_BLUR.length - 1)) * 100 + '%' }}
            onInput={e => setPlBgLook({ blur: Number(e.currentTarget.value) })} />
        </label>
        <div class="inf-plbgp-seg" role="radiogroup" aria-label={t('d.plbg.fitLabel')}>
          <For each={['fill', 'fit'] as const}>{k => (
            <button type="button" role="radio" aria-checked={look().fit === k ? 'true' : 'false'} class={{ on: look().fit === k }} onClick={() => setPlBgLook({ fit: k })}>{t(k === 'fill' ? 'd.plbg.fill' : 'd.plbg.fit')}</button>
          )}</For>
        </div>
        <label class="inf-mv-row inf-plbgp-row">
          <span>{t('d.plbg.keepRec')}</span>
          <input type="checkbox" class="inf-switch" checked={look().keepRec} onChange={e => setPlBgLook({ keepRec: e.currentTarget.checked })} />
        </label>
      </Show>
      <div class="inf-plbgp-btns">
        <button type="button" class="inf-plbgp-change" onClick={pick}>{t(plBg() ? 'd.plbg.change' : 'd.plbg.choose')}</button>
        <Show when={plBg()}><button type="button" class="inf-plbgp-rm" onClick={() => { clearPlBg(); say(t('a.mn.plBgCleared')); }}>{t('d.plbg.remove')}</button></Show>
      </div>
    </div>
  );
}

/** Opens the panel at (x, y): from the View menu, or the Playlist's picture button. */
export function openPlBgPanel(x: number, y: number) {
  openMenu(x, y, [
    { t: 'title', label: t('d.plbg.title') },
    { t: 'el', el: () => <PlBgPanel /> },
  ], 300, 'inf-plbgmenu');
}
