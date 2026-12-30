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
import { keyFor, setTypingOn, shiftOctave, typingBase, typingHeld, typingOn } from '../state/typingKeys';
import { heldLabel, midiHeld } from '../state/midi';
import { PianoKeys } from '../ui/PianoKeys';
import { lowestTop } from '../ui/drag';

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
  // board 4B: two octaves from the typing keyboard's C
  const lo = () => Math.max(0, Math.floor(typingBase() / 12) * 12);
  const chName = () => { const id = target(); return S.project.channels?.find(c => c.id === id)?.name ?? null; };
  const close = () => { setPianoOpen(false); if (typingOn()) setTypingOn(false); };
  // what sounds right now, as on the board: "C4 E4 G4 = C major"
  const held = () => [...new Set([...typingHeld(), ...midiHeld()])].sort((a, b) => a - b);
  const heldText = () => {
    const ks = held(); if (!ks.length) return '';
    const names = ks.map(k => noteName(k)).join(' '), l = heldLabel(ks);
    return l?.chord ? names + ' = ' + l.text : names;
  };
  // Detach: the card leaves its place over the playlist and floats where you drag it (kept until closed)
  const [pos, setPos] = createSignal<{ x: number; y: number } | null>(null);
  let card!: HTMLDivElement;
  const detach = () => {
    if (pos()) { setPos(null); return; }
    const r = card.getBoundingClientRect();
    setPos({ x: r.left, y: r.top });
  };
  const headDown = (e: PointerEvent) => {
    const p = pos();
    if (!p || e.button !== 0 || (e.target as Element).closest('button')) return;
    const sx = e.clientX - p.x, sy = e.clientY - p.y;
    const move = (m: PointerEvent) => setPos({ x: Math.max(0, Math.min(window.innerWidth - 120, m.clientX - sx)), y: Math.max(0, Math.min(lowestTop(), m.clientY - sy)) });
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  return (
    <Show when={pianoOpen()}>
      <div ref={card} class={['pianopop', 'inf-piano', { detached: !!pos() }]} role="dialog" aria-label={t('a.pp.title')} onPointerDown={e => e.stopPropagation()}
        style={pos() ? { left: pos()!.x + 'px', top: pos()!.y + 'px', right: 'auto', bottom: 'auto', transform: 'none' } : undefined}>
        <div class="inf-piano-hd" onPointerDown={headDown}>
          <img class="inf-piano-mark" src="/infinite-mark.png" alt="" draggable={false} />
          <Show when={chName()} fallback={<span class="inf-piano-ch dim">{t('a.pp.none')}</span>}>{n => <span class="inf-piano-ch">{n()}</span>}</Show>
          <Show when={heldText()}><span class="inf-piano-held">· {heldText()}</span></Show>
          <span style={{ flex: 1 }} />
          <span class="inf-piano-oct">
            <button aria-label={t('a.pp.octDown')} title={t('a.pp.octDown') + ' (PageDown)'} onClick={() => shiftOctave(-1)}>‹</button>
            <span>{noteName(lo())}</span>
            <button aria-label={t('a.pp.octUp')} title={t('a.pp.octUp') + ' (PageUp)'} onClick={() => shiftOctave(1)}>›</button>
          </span>
          <button class={['inf-piano-typing', { on: typingOn() }]} aria-pressed={typingOn() ? 'true' : 'false'} title={t('a.pp.kbTip')} onClick={() => setTypingOn(!typingOn())}>{t(typingOn() ? 'a.pp.typingOn' : 'a.pp.typingOff')}</button>
          <button class={['inf-piano-btn', { on: !!pos() }]} aria-label={t('d.ui.detach')} title={t('d.ui.detach')} onClick={detach}>⧉</button>
          <button class="inf-piano-btn" aria-label={t('d.upd.btn.close')} title={t('d.upd.btn.close')} onClick={close}>×</button>
        </div>
        <Show when={target()} keyed fallback={<p class="pphint">{t('a.pp.none')}</p>}>
          {ch => <PianoKeys player={{ ch }} lo={lo()} hi={lo() + 23} letters={typingOn() ? letters() : undefined} />}
        </Show>
      </div>
    </Show>
  );
}
