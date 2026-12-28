// The playhead's line. The browser moves it by itself between the app's updates (a running animation),
// so it is even while the app is busy, and it costs nothing: a position written on every frame made
// the browser rebuild every layer of the page each time (3 ms a frame, 10 ms on a slow computer).
// The app only corrects it: when it drifted, jumped (a loop, a seek), changed speed (tempo, zoom) or stopped.

/** How far the line may be from where it should be before it is put right: px, or the way it goes in this many ms (the song's position comes in steps of that size). */
const DRIFT_PX = 0.75, DRIFT_MS = 25;
/** How long one animation runs (ms): longer than any time without a correction. */
const RUN = 30_000;
/** A position that has not changed for this long (ms) stands: a count-in, a stalled engine. */
const STANDS = 80;

export interface Head {
  /** The line is at `x` px now; while the song plays it moves by `speed` px per ms (0: it stands). */
  at(x: number, speed: number): void;
  /** Forget where it is (its element was rebuilt), and stop. */
  reset(): void;
}

/** `offsets[i]` px is added to the position of `els()[i]`: two lines at one place in boxes that start elsewhere. */
export function createHead(els: () => readonly HTMLElement[], offsets: readonly number[] = []): Head {
  let runs: Animation[] = [], from = 0, since = 0, speed = 0, stood = NaN, last = NaN, changed = 0;
  const cancel = () => { for (const a of runs) a.cancel(); runs = []; };
  const css = (x: number, i: number) => `translateX(${(x + (offsets[i] ?? 0)).toFixed(2)}px)`;
  return {
    at(x, v) {
      const now = performance.now(), list = els();
      if (x !== last) { last = x; changed = now; }
      else if (!runs.length || now - changed > STANDS) v = 0;
      // no animations here (a test, an old webview): the position is simply written
      if (!v || typeof list[0]?.animate !== 'function') {
        if (!runs.length && stood === x) return;
        stood = x;
        list.forEach((e, i) => { e.style.transform = css(x, i); });
        cancel();
        return;
      }
      if (runs.length) {
        const t = now - since, off = Math.abs(from + speed * t - x);
        // a speed that differs a little shows up as drift soon enough
        if (off <= Math.max(DRIFT_PX, v * DRIFT_MS) && t < RUN * 0.8 && Math.abs(v - speed) <= speed * 0.02) return;
      }
      const old = runs;
      from = x; since = now; speed = v; stood = NaN;
      runs = list.map((e, i) => e.animate([{ transform: css(x, i) }, { transform: css(x + v * RUN, i) }], { duration: RUN, fill: 'forwards' }));
      for (const a of old) a.cancel();
    },
    reset() { cancel(); stood = last = NaN; },
  };
}
