// The other side of the studio: whole worlds that work on the open song in new ways, one click from
// the top bar (or the menu). It covers the workspace, not the transport, so the song keeps playing
// and every change lands in the same project and the same undo history. Esc goes back.
import { For, Show } from 'solid-js';
import type { JSX } from '@solidjs/web';
import { createSignal } from '../../lib/reactive';
import { Flight } from './Flight';
import { Gravity } from './Gravity';
import { Stage } from './Stage';

export type World = 'stage' | 'gravity' | 'flight';
const WORLDS: { id: World; name: string; tip: string; view: (leave: () => void) => JSX.Element }[] = [
  { id: 'stage', name: 'The Stage', tip: 'Mix by moving sounds around you: nearer is louder, sideways is the pan', view: leave => <Stage leave={leave} /> },
  { id: 'gravity', name: 'Gravity', tip: 'Beats made by physics: draw lines, balls bounce off them and play their sounds', view: () => <Gravity /> },
  { id: 'flight', name: 'Song Flight', tip: 'Drive through your song: ← cuts the bar you are in, → repeats it, ↓ drops the beat', view: () => <Flight /> },
];

const [open, setOpen] = createSignal(false);
const [world, setWorld] = createSignal<World>('stage');
export const otherSideOpen = open;
export const toggleOtherSide = () => setOpen(v => !v);
export const closeOtherSide = () => setOpen(false);
export function openWorld(w: World) { setWorld(w); setOpen(true); }

export function OtherSide() {
  return (
    <Show when={open()}>
      <OtherSideBody />
    </Show>
  );
}

function OtherSideBody() {
  // Esc and the studio's shortcuts: App.tsx's key handler (it knows what is open over this)
  const cur = () => WORLDS.find(w => w.id === world()) ?? WORLDS[0];
  return (
    <section class="otherside" aria-label="The other side">
      <header class="os-head">
        <span class="os-mark" aria-hidden="true">∞</span>
        <nav class="os-worlds" role="tablist" aria-label="Worlds">
          <For each={WORLDS}>{w => (
            <button type="button" role="tab" aria-selected={world() === w.id ? 'true' : 'false'} class={['os-tab', { on: world() === w.id }]} title={w.tip} onClick={() => setWorld(w.id)}>{w.name}</button>
          )}</For>
        </nav>
        <span class="os-tip">{cur().tip}</span>
        <button type="button" class="os-back" title="Back to the studio (Esc)" onClick={closeOtherSide}>back to the studio <kbd>Esc</kbd></button>
      </header>
      <div class="os-body">{cur().view(closeOtherSide)}</div>
    </section>
  );
}
