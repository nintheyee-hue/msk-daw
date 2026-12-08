// Infinite Audios start-up splash: the skull and the MSK wordmark, gone on a click or after a few seconds.
import { Show } from 'solid-js';
import { createSignal, onCleanup, onMount } from '../lib/reactive';

export function MskSplash() {
  const [open, setOpen] = createSignal(true);
  const [fade, setFade] = createSignal(false);
  const close = () => { setFade(true); setTimeout(() => setOpen(false), 500); };
  onMount(() => { const id = setTimeout(close, 3200); onCleanup(() => clearTimeout(id)); });
  return (
    <Show when={open()}>
      <div class={['msksplash', { fade: fade() }]} onClick={close} role="presentation">
        <svg viewBox="0 0 100 120" aria-hidden="true">
          <path d="M50 4C24 4 8 22 8 46c0 15 7 25 16 31v17c0 5 4 8 8 8h36c4 0 8-3 8-8V77c9-6 16-16 16-31C92 22 76 4 50 4z" fill="#ece6d6" />
          <ellipse cx="32" cy="50" rx="13" ry="15" fill="#121317" /><ellipse cx="68" cy="50" rx="13" ry="15" fill="#121317" />
          <circle cx="32" cy="53" r="4" fill="#e5322d" /><circle cx="68" cy="53" r="4" fill="#e5322d" />
          <path d="M50 62l-7 15h14z" fill="#121317" /><path d="M34 100V87m11 13V87m10 13V87m11 13V87" stroke="#121317" stroke-width="3" />
        </svg>
        <h1>INFINITE AUDIOS</h1>
        <p>Click to start</p>
      </div>
    </Show>
  );
}
