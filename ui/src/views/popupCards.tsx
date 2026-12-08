// Infinite Audios popups (design B): the blocks the typing keyboard, Record and knob/fader menus show
// instead of plain rows. Each is a menu `el` item (ui/Menu.tsx renders it); they read the live state,
// so a click updates them in place, and the ones that start something close the menu first.
import { For, Show } from 'solid-js';
import { closeMenu } from '../state/ui';

/** Ctrl+T style key caps. */
function Keys(props: { k: string }) {
  return <span class="pcard-keys"><For each={props.k.split('+')}>{x => <kbd>{x}</kbd>}</For></span>;
}

/** An on/off row: label, its shortcut, a switch. The menu stays open. */
export function SwitchRow(props: { label: string; kbd?: string; on: () => boolean; set: (v: boolean) => void; title?: string }) {
  return (
    <button type="button" class="pcard-switchrow" title={props.title} aria-pressed={props.on() ? 'true' : 'false'} onClick={() => props.set(!props.on())}>
      <span class="pcard-grow">{props.label}</span>
      <Show when={props.kbd}>{k => <Keys k={k()} />}</Show>
      <span class={['pcard-sw', { on: props.on() }]} aria-hidden="true" />
    </button>
  );
}

/** The typing keyboard's two layouts as picture cards: a piano, or only the song's scale. */
export function TypingCards(props: { layout: () => 'piano' | 'scale'; pick: (l: 'piano' | 'scale') => void; piano: string; pianoSub: string; scale: string; scaleSub: string }) {
  const keys = (scale: boolean) => [0, 1, 0, 1, 0, 0, 1, 0].map((black, i) => <i class={black ? 'b' : scale && i % 2 === 0 ? 's' : ''} />);
  const card = (l: 'piano' | 'scale', name: string, sub: string) => (
    <button type="button" class={['pcard-card', { on: props.layout() === l }]} aria-pressed={props.layout() === l ? 'true' : 'false'} onClick={() => props.pick(l)}>
      <span class="pcard-mini">{keys(l === 'scale')}</span>
      <b>{name}</b><small>{sub}</small>
    </button>
  );
  return <div class="pcard-cards">{card('piano', props.piano, props.pianoSub)}{card('scale', props.scale, props.scaleSub)}</div>;
}

export interface Chip { label: string; title?: string; on: () => boolean; set: (v: boolean) => void; disabled?: () => boolean }
/** A 2×2 grid of on/off chips (what Record captures). The menu stays open. */
export function ChipGrid(props: { chips: Chip[] }) {
  return (
    <div class="pcard-chips">
      <For each={props.chips}>{c => (
        <button type="button" class={['pcard-chip', { on: c.on() }]} disabled={c.disabled?.()} title={c.title} aria-pressed={c.on() ? 'true' : 'false'} onClick={() => c.set(!c.on())}>
          <span class="pcard-dot" />{c.label}
        </button>
      )}</For>
    </div>
  );
}

export interface ValueAction { label: string; act: () => void; disabled?: boolean; title?: string; primary?: boolean }
/** A knob's or fader's menu: its value big (a click types a new one), a bar, then the actions as buttons. */
export function ValueCard(props: { value: string; frac: number | null; typeTip: string; typeIn: (() => void) | null; actions: ValueAction[] }) {
  return (
    <div class="pcard-value">
      <button type="button" class="pcard-val" disabled={!props.typeIn} title={props.typeTip} onClick={() => { const f = props.typeIn; if (f) f(); }}>
        <span class="pcard-big">{props.value}</span>
        <Show when={props.typeIn}><small>{props.typeTip}</small></Show>
        <Show when={props.frac != null}><span class="pcard-bar"><i style={{ width: Math.round(Math.max(0, Math.min(1, props.frac!)) * 100) + '%' }} /></span></Show>
      </button>
      <div class="pcard-btns">
        <For each={props.actions}>{a => (
          <button type="button" class={['pcard-btn', { primary: !!a.primary }]} disabled={a.disabled} title={a.title} onClick={() => { closeMenu(); a.act(); }}>{a.label}</button>
        )}</For>
      </div>
    </div>
  );
}
