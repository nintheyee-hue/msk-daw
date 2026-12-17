// The CPU readout per effect and per instrument (FL Studio's per-track and per-plugin CPU): the
// engine times every effect and every synth or plugin channel and sends each one's share of one
// core, averaged over a quarter second. Views read it here, refreshed twice a second: a figure
// that changes every frame is unreadable.
import { createSignal } from '../lib/reactive';
import { tele } from './telemetry';
import { addFrameTask } from '../ui/frameLoop';

/** Below this share of a core a figure is not shown: it is noise next to the ones that matter. */
export const CPU_SHOW = 0.01;
/** At this share a figure is drawn hot (a few of these and a small buffer starts to crackle). */
export const CPU_HOT = 0.1;
const REFRESH_MS = 500;

const [readout, setReadout] = createSignal<{ fx: Map<number, number>; chan: Map<number, number> }>({ fx: new Map(), chan: new Map() });
let at = 0, started = false;

function start() {
  if (started) return;
  started = true;
  addFrameTask(now => {
    if (now - at < REFRESH_MS) return;
    at = now;
    setReadout({ fx: new Map(tele.frame.cpuFx), chan: new Map(tele.frame.cpuChan) });
  });
}

/** An effect's share of one core, or null when the engine has not reported it (not running). */
export function fxCpu(id: number): number | null {
  start();
  return readout().fx.get(id) ?? null;
}

/** An instrument channel's share of one core (synths and plugins; samples are not timed apart). */
export function chanCpu(id: number): number | null {
  start();
  return readout().chan.get(id) ?? null;
}

/** "0.4 %", "3.2 %", "18 %". */
export function cpuShare(v: number): string {
  const p = v * 100;
  return (p < 10 ? p.toFixed(1) : Math.round(p).toString()) + ' %';
}

/** The instrument channel using the most CPU right now, with its share, or null. */
export function heaviestChan(ok: (id: number) => boolean): { id: number; share: number } | null {
  start();
  let best: { id: number; share: number } | null = null;
  for (const [id, share] of readout().chan) if (ok(id) && (!best || share > best.share)) best = { id, share };
  return best;
}
