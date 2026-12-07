// The PIANO button's pop-up (MSK): a piano you can click, playing the selected channel, with the
// computer key that plays each note written on it. Opening it turns the typing keyboard on (the
// letters then play too); closing it turns that off again. PageUp / PageDown (or the arrows here)
// move the keys an octave.
import { Show } from 'solid-js';
import { createSignal } from '../lib/reactive';
import { t } from '../lib/i18n';
import { noteName } from '../lib/pitch';
import { S } from '../state/store';
import { U } from '../state/ui';
import { keyFor, setTypingOn, shiftOctave, typingBase, typingOn } from '../state/typingKeys';
import { PianoKeys } from '../ui/PianoKeys';

const [pianoOpen, setPianoOpen] = createSignal(false);
export { pianoOpen };

/** The PIANO button: open the piano (and the typing keyboard), or close both. */
export function togglePiano() {
  const open = !pianoOpen();
  setPianoOpen(open);
  if (open !== typingOn()) setTypingOn(open);
}

/** The computer keys the typing keyboard plays, in order (FL's layout: two rows of an octave and a half). */
const CODES = ['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM', 'Comma', 'KeyL', 'Period', 'Semicolon', 'Slash',
  'KeyQ', 'Digit2', 'KeyW', 'Digit3', 'KeyE', 'KeyR', 'Digit5', 'KeyT', 'Digit6', 'KeyY', 'Digit7', 'KeyU', 'KeyI', 'Digit9', 'KeyO', 'Digit0', 'KeyP', 'BracketLeft', 'Equal', 'BracketRight'];
const PUNCT: Record<string, string> = { Comma: ',', Period: '.', Semicolon: ';', Slash: '/', BracketLeft: '[', Equal: '=', BracketRight: ']' };
const label = (code: string) => PUNCT[code] ?? code.replace(/^Key|^Digit/, '');

/** The channel the piano plays: the selected one, else the first in the Channel Rack. */
const target = () => U.selCh ?? S.project.channels?.[0]?.id ?? null;

export function PianoPop() {
  const letters = () => {
    typingBase();
    const m = new Map<number, string>();
    for (const c of CODES) { const k = keyFor(c); if (k != null && !m.has(k)) m.set(k, label(c)); }
    return m;
  };
  const lo = () => Math.max(0, Math.floor(typingBase() / 12) * 12 - 12);
  const chName = () => { const id = target(); return S.project.channels?.find(c => c.id === id)?.name ?? null; };
  const close = () => { setPianoOpen(false); if (typingOn()) setTypingOn(false); };
  return (
    <Show when={pianoOpen()}>
      <div class="pianopop" role="dialog" aria-label={t('a.pp.title')} onPointerDown={e => e.stopPropagation()}>
        <div class="pphd">
          <span class="pptag">{t('a.pp.title')}</span>
          <Show when={chName()} fallback={<span class="ppch">{t('a.pp.none')}</span>}>{n => <span class="ppch">{t('a.pp.plays')} <b>{n()}</b></span>}</Show>
          <span style={{ flex: 1 }} />
          <span class="ppoct">
            <button aria-label={t('a.pp.octDown')} title={t('a.pp.octDown') + ' (PageDown)'} onClick={() => shiftOctave(-1)}>◀</button>
            <span class="mono">{noteName(typingBase())}</span>
            <button aria-label={t('a.pp.octUp')} title={t('a.pp.octUp') + ' (PageUp)'} onClick={() => shiftOctave(1)}>▶</button>
          </span>
          <button class={['ppkb', { on: typingOn() }]} aria-pressed={typingOn() ? 'true' : 'false'} title={t('a.pp.kbTip')} onClick={() => setTypingOn(!typingOn())}>⌨ {typingOn() ? t('d.set.r.on') : t('d.set.r.off')}</button>
          <button class="ppx" aria-label={t('d.upd.btn.close')} title={t('d.upd.btn.close')} onClick={close}>✕</button>
        </div>
        <Show when={target()} keyed fallback={<p class="pphint">{t('a.pp.none')}</p>}>
          {ch => <PianoKeys player={{ ch }} lo={lo()} hi={lo() + 47} letters={typingOn() ? letters() : undefined} />}
        </Show>
        <p class="pphint">{t('a.pp.hint')}</p>
      </div>
    </Show>
  );
}
