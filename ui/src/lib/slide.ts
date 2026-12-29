// Something that is moved many times a second by the app: a fader an automation drives, the handle of
// a scrollbar under a zoom. A position written into its style makes the browser put every layer of the
// page together again on each step (8 ms a time in a big Mixer on a slow computer, a quarter of the
// frames); the same position as an animation costs nothing. It is written into the style once it rests,
// so nothing keeps a layer of its own while it stands still.

/** Still for this long (ms): it rests. Longer than the time between two steps of an automation, also in the
 *  stack of screens (`AUTO_FAR_MS`), or it would stop and start with each one. */
export const SLIDE_REST = 450;

export interface Slide {
  /** Be at `transform` now. `atRest` runs when it rests and may give the transform it keeps (a stretched box takes its real size). */
  to(transform: string, atRest?: () => string): void;
  /** Its element goes. */
  stop(): void;
}

export function createSlide(el: () => HTMLElement | undefined): Slide {
  let run: Animation | null = null, timer: ReturnType<typeof setTimeout> | undefined, due = 0, at: string | null = null, end: (() => string) | undefined;
  const rest = () => {
    clearTimeout(timer); timer = undefined;
    const e = el(), old = run; run = null;
    // what it rests at is what the next move is told from: the same words can then mean another place
    if (e && at !== null) e.style.transform = at = end?.() ?? at;
    end = undefined;
    old?.cancel();
  };
  /** One timer for a whole move, looked at again when it ends: a new one on every step costs more than the step. */
  const check = () => { const ms = due - Date.now(); if (ms > 0) timer = setTimeout(check, ms); else rest(); };
  return {
    to(transform, atRest) {
      const e = el(), first = at === null;
      if (!e || transform === at) return;
      at = transform; end = atRest;
      // where it starts, or no animations here (a test, an old webview): simply written
      if (first || typeof e.animate !== 'function') return rest();
      const old = run;
      run = e.animate([{ transform }, { transform }], { duration: SLIDE_REST * 2, fill: 'forwards' });
      old?.cancel();
      due = Date.now() + SLIDE_REST;
      timer ??= setTimeout(check, SLIDE_REST);
    },
    stop() { clearTimeout(timer); timer = undefined; run?.cancel(); run = null; },
  };
}
