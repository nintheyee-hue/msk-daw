// Wheel scrolling and zooming that glides. A mouse wheel sends one big jump per notch; shown as it
// comes, the view hops a few rows at a time. Here a notch only moves the goal, and the view covers a
// share of what is left on every frame: quick at first, then settling (about a tenth of a second).

/** Time in which the view covers 63 % of what is left (ms). */
const TAU = 38;

/** True for a wheel notch; false for a touchpad or a free-spinning wheel, whose many small steps are smooth already. */
export const isNotch = (e: { deltaMode: number; deltaX: number; deltaY: number }) =>
  e.deltaMode !== 0 || Math.max(Math.abs(e.deltaX), Math.abs(e.deltaY)) >= 50;

/** Where `from` is after the share `k` of the way to `to`; exactly there once it is closer than `eps`. */
export const ease = (from: number, to: number, k: number, eps: number) => (Math.abs(to - from) <= eps ? to : from + (to - from) * k);

export interface Glide {
  /** Calls `step(k)` on the coming frames until it returns false. Replaces the step that runs. */
  run(step: (k: number) => boolean): void;
  stop(): void;
  readonly active: boolean;
}

export function createGlide(): Glide {
  let raf = 0, last = 0, step: ((k: number) => boolean) | null = null;
  const tick = (now: number) => {
    raf = 0;
    // a frame that came late covers the distance of the ones it replaces
    const dt = Math.min(100, Math.max(1, now - last)); last = now;
    if (step?.(1 - Math.exp(-dt / TAU))) raf = requestAnimationFrame(tick); else step = null;
  };
  return {
    run(s) {
      step = s;
      if (!raf) { last = performance.now() - 16; raf = requestAnimationFrame(tick); }
    },
    stop() { step = null; if (raf) cancelAnimationFrame(raf); raf = 0; },
    get active() { return !!step; },
  };
}
