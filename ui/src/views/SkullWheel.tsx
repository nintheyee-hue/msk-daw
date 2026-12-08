// MSK's Skull Wheel: a Channel Rack channel's right-click menu as a ring around the cursor. Eight
// actions sit around the channel's skull (piano roll on top, then clockwise); a click on a tile runs
// it, the skull in the middle opens everything else (the full list menu: steps, colour, delete…).
// Esc, a click outside or a right-click anywhere closes it. Arrow keys / Tab walk the tiles, Enter runs one.
import { For, Show } from 'solid-js';
import { createSignal, onCleanup, onMount } from '../lib/reactive';
import { t } from '../lib/i18n';
import type { DeviceRef } from '../ui/deviceIcons';
import { DeviceIcon } from '../ui/deviceIcons';
import { Icon } from '../ui/icons';

export interface WheelTile {
  label: string;
  /** An `Icon` path (viewBox 0 0 24 24). */
  icon: string;
  title?: string;
  disabled?: boolean;
  /** Runs the action; `x`, `y` is the tile's centre (where a submenu opens). */
  act: (x: number, y: number) => void;
}
export interface WheelSpec {
  x: number; y: number;
  name: string; kind: string; color: string;
  device: DeviceRef | null;
  tiles: WheelTile[];
  /** The middle: everything else (the full menu at the same point). */
  more: (x: number, y: number) => void;
}

const [spec, setSpec] = createSignal<WheelSpec | null>(null);
/** Opens the wheel (a second right-click while it is open moves it). */
export const openSkullWheel = (s: WheelSpec) => setSpec(s);
export const closeSkullWheel = () => setSpec(null);
export const skullWheelOpen = () => spec() != null;

/** Ring radius and tile size (px): match styles.css `.skwheel`. */
const R = 122, TW = 92, TH = 68, SIZE = 2 * R + TW + 24;

export function SkullWheelHost() {
  return <Show when={spec()}>{s => <Wheel s={s()} />}</Show>;
}

function Wheel(props: { s: WheelSpec }) {
  let root!: HTMLDivElement;
  const [hot, setHot] = createSignal(-1);
  // the wheel stays on screen: its centre is pulled in from the edges
  const cx = () => Math.min(Math.max(props.s.x, SIZE / 2 + 6), window.innerWidth - SIZE / 2 - 6);
  const cy = () => Math.min(Math.max(props.s.y, SIZE / 2 + 6), window.innerHeight - SIZE / 2 - 6);
  const pos = (i: number) => {
    const a = -Math.PI / 2 + i * 2 * Math.PI / props.s.tiles.length;
    return { x: Math.cos(a) * R, y: Math.sin(a) * R };
  };
  const run = (i: number) => {
    const tile = props.s.tiles[i]; if (!tile || tile.disabled) return;
    const p = pos(i), x = cx() + p.x, y = cy() + p.y;
    closeSkullWheel();
    tile.act(x, y);
  };
  const more = () => { const x = cx(), y = cy(); closeSkullWheel(); props.s.more(x, y); };
  onMount(() => {
    const key = (e: KeyboardEvent) => {
      const n = props.s.tiles.length;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSkullWheel(); return; }
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) { e.preventDefault(); e.stopPropagation(); setHot(h => (h + 1 + n) % n); return; }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey)) { e.preventDefault(); e.stopPropagation(); setHot(h => (h < 0 ? n - 1 : (h - 1 + n) % n)); return; }
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); if (hot() >= 0) run(hot()); else more(); }
    };
    // a press outside closes it (and still reaches what it was on); a right-click elsewhere reopens there
    const down = (e: PointerEvent) => { if (!root.contains(e.target as Node)) closeSkullWheel(); };
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('blur', closeSkullWheel);
    onCleanup(() => { window.removeEventListener('keydown', key, true); window.removeEventListener('pointerdown', down, true); window.removeEventListener('blur', closeSkullWheel); });
    root.focus({ preventScroll: true });
  });
  return (
    <div ref={root} class="skwheel" role="menu" tabindex={-1} aria-label={props.s.name}
      style={{ left: cx() - SIZE / 2 + 'px', top: cy() - SIZE / 2 + 'px', width: SIZE + 'px', height: SIZE + 'px', '--acc': props.s.color }}
      onContextMenu={e => e.preventDefault()}>
      <div class="skring" />
      <For each={props.s.tiles}>{(tile, i) => {
        const p = () => pos(i());
        return (
          <button type="button" role="menuitem" class={['sktile', { hot: hot() === i() }]} disabled={tile.disabled} title={tile.title ?? tile.label}
            style={{ left: SIZE / 2 + p().x - TW / 2 + 'px', top: SIZE / 2 + p().y - TH / 2 + 'px', width: TW + 'px', height: TH + 'px' }}
            onPointerEnter={() => setHot(i())} onPointerLeave={() => setHot(h => (h === i() ? -1 : h))}
            onClick={() => run(i())}>
            <Icon d={tile.icon} size={17} sw={1.8} />
            <span>{tile.label}</span>
          </button>
        );
      }}</For>
      <button type="button" class="skhub" title={t('b.cm.wheelMore')} onClick={more}>
        <Show when={props.s.device}>{d => <DeviceIcon d={d()} size={46} />}</Show>
        <b>{props.s.name}</b>
        <i>{props.s.kind}</i>
        <em>{t('b.cm.wheelMoreShort')}</em>
      </button>
    </div>
  );
}
