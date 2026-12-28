import { untrack } from 'solid-js';
import { createSignal, onCleanup, watch } from './reactive';

/** `src`, passed on once it has not changed for `ms` (nothing during a drag, however long). */
export function settled<T>(src: () => T, ms: number): () => T {
  const [out, setOut] = createSignal<{ v: T }>({ v: untrack(src) });
  let timer: ReturnType<typeof setTimeout> | undefined;
  watch(src, () => { clearTimeout(timer); timer = setTimeout(() => setOut({ v: untrack(src) }), ms); }, { defer: true });
  onCleanup(() => clearTimeout(timer));
  return () => out().v;
}

/** `src`, passed on at once when it was quiet, then only once it has not changed for `ms` (a drag: its first step and its end). */
export function edges<T>(src: () => T, ms: number): () => T {
  const [out, setOut] = createSignal<{ v: T }>({ v: untrack(src) });
  let timer: ReturnType<typeof setTimeout> | undefined, held = false;
  watch(src, () => {
    if (timer === undefined) setOut({ v: untrack(src) }); else held = true;
    clearTimeout(timer);
    timer = setTimeout(() => { timer = undefined; if (held) { held = false; setOut({ v: untrack(src) }); } }, ms);
  }, { defer: true });
  onCleanup(() => clearTimeout(timer));
  return () => out().v;
}

/** `src`, passed on at once when it was quiet and at most every `ms` while it keeps changing (a drag). */
export function calm<T>(src: () => T, ms: number): () => T {
  const [out, setOut] = createSignal<{ v: T }>({ v: untrack(src) });
  let timer: ReturnType<typeof setTimeout> | undefined, last = -Infinity;
  const send = () => { timer = undefined; last = performance.now(); setOut({ v: untrack(src) }); };
  watch(src, () => {
    if (timer) return;
    const wait = last + ms - performance.now();
    if (wait <= 0) send(); else timer = setTimeout(send, wait);
  }, { defer: true });
  onCleanup(() => clearTimeout(timer));
  return () => out().v;
}
