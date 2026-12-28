// A picture that is part of a bar (the title bars, the song along the bottom): a still part, drawn
// again only when what it shows changed, and a moving part over it, drawn only when it moved. A
// canvas: moving a styled box makes the browser put the whole page together again on every step.
import { untrack } from 'solid-js';
import { effect, onCleanup, onMount } from '../lib/reactive';
import { addFrameTask, fitCanvas } from './frameLoop';

type Draw = (g: CanvasRenderingContext2D, w: number, h: number) => void;

export function LivePic(props: {
  /** What the still part shows: read to know when to draw it again. */
  of: () => unknown;
  /** The still part. */
  still: Draw;
  /** The same picture lit, shown left of `litTo` (px): the played part of a song. */
  lit?: Draw; litTo?: () => number;
  /** The moving part, and a cheap value that changes when it has to be drawn again. */
  over?: Draw; pulse?: () => string | number;
  /** Nobody sees it: draw nothing. */
  off?: () => boolean;
  class?: string;
}) {
  let cv!: HTMLCanvasElement;
  let W = 0, H = 0, stale = true, last: string | number = NaN;
  const still = document.createElement('canvas'), lit = document.createElement('canvas');
  effect(() => { props.of(); stale = true; });
  onMount(() => {
    const read = () => { if (cv.clientWidth !== W || cv.clientHeight !== H) { W = cv.clientWidth; H = cv.clientHeight; stale = true; } };
    read();
    if (typeof ResizeObserver !== 'undefined') { const ro = new ResizeObserver(read); ro.observe(cv); onCleanup(() => ro.disconnect()); }
    onCleanup(addFrameTask(() => untrack(() => {
      if (!W || !H || props.off?.()) return;
      const pulse = props.pulse?.() ?? 0;
      if (!stale && pulse === last) return;
      const dpr = window.devicePixelRatio || 1, g = cv.getContext('2d');
      if (!g) return;
      const paint = (to: HTMLCanvasElement, draw: Draw) => {
        fitCanvas(to, W, H);
        const c = to.getContext('2d')!;
        c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, H); draw(c, W, H);
      };
      if (stale) { paint(still, props.still); if (props.lit) paint(lit, props.lit); fitCanvas(cv, W, H); }
      stale = false; last = pulse;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, cv.width, cv.height);
      g.drawImage(still, 0, 0);
      const to = props.lit && props.litTo ? Math.round(Math.max(0, Math.min(W, props.litTo())) * dpr) : 0;
      if (to > 0) { g.clearRect(0, 0, to, cv.height); g.drawImage(lit, 0, 0, to, cv.height, 0, 0, to, cv.height); }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      props.over?.(g, W, H);
    })));
  });
  return <canvas ref={cv} class={props.class} aria-hidden="true" />;
}
