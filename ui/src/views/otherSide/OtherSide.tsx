// The other side of the studio: whole worlds that work on the open song in new ways, one click from
// the top bar (or the menu). It takes the whole window (you go through a warp to get there) with
// its own play control and message line; the song, its undo history and the engine stay the same,
// so everything done here is in the project when you come back. Esc goes back.
import { For, Show } from 'solid-js';
import type { JSX } from '@solidjs/web';
import { createSignal, onCleanup, onMount } from '../../lib/reactive';
import { barAt, beatAtBar, compiledSig } from '../../lib/signatures';
import * as A from '../../state/actions';
import { S } from '../../state/store';
import { curBeat } from '../../state/telemetry';
import { U } from '../../state/ui';
import { addFrameTask } from '../../ui/frameLoop';
import { Constellation } from './Constellation';
import { Flight } from './Flight';
import { Gravity } from './Gravity';
import { libFiles, libState, loadLibrary } from './library';
import { Stage } from './Stage';

export type World = 'stage' | 'gravity' | 'flight' | 'constellation';
const WORLDS: { id: World; name: string; tip: string; view: (leave: () => void) => JSX.Element }[] = [
  { id: 'stage', name: 'The Stage', tip: 'Mix by moving sounds around you: nearer is louder, sideways is the pan', view: leave => <Stage leave={leave} /> },
  { id: 'gravity', name: 'Gravity', tip: 'Beats made by physics: draw lines, balls bounce off them and play their sounds', view: () => <Gravity /> },
  { id: 'flight', name: 'Song Flight', tip: 'Drive through your song: ← cuts the bar you are in, → repeats it, ↓ drops the beat', view: () => <Flight /> },
  { id: 'constellation', name: 'Constellation', tip: 'Your sound library as a sky: every sound a star, placed by how it sounds', view: () => <Constellation /> },
];

/** The entrance: the first trip of a run takes its time, later ones are quick. */
const WARP_FIRST_MS = 2600, WARP_AGAIN_MS = 900, LEAVE_MS = 240;
const [open, setOpen] = createSignal(false);
const [leaving, setLeaving] = createSignal(false);
const [world, setWorld] = createSignal<World>('stage');
let trips = 0, leaveTimer = 0;
export const otherSideOpen = open;
export function closeOtherSide() {
  if (!open() || leaving()) return;
  setLeaving(true);
  leaveTimer = window.setTimeout(() => { setOpen(false); setLeaving(false); }, LEAVE_MS);
}
function enter() { clearTimeout(leaveTimer); setLeaving(false); setOpen(true); }
export const toggleOtherSide = () => (open() && !leaving() ? closeOtherSide() : enter());
export function openWorld(w: World) { setWorld(w); enter(); }

export function OtherSide() {
  return (
    <Show when={open()}>
      <OtherSideBody />
    </Show>
  );
}

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function OtherSideBody() {
  // Esc and the studio's shortcuts: App.tsx's key handler (it knows what is open over this)
  const cur = () => WORLDS.find(w => w.id === world()) ?? WORLDS[0];
  const ms = reduced() ? 300 : trips++ === 0 ? WARP_FIRST_MS : WARP_AGAIN_MS;
  const [arrived, setArrived] = createSignal(false);
  onMount(() => void loadLibrary());
  return (
    <section class={['otherside', { leaving: leaving() }]} aria-label="The other side">
      <Show when={!arrived()}><Warp ms={ms} done={() => setArrived(true)} /></Show>
      <div class={['os-inner', { arrived: arrived() }]}>
        <header class="os-head">
          <span class="os-mark" aria-hidden="true">∞</span>
          <nav class="os-worlds" role="tablist" aria-label="Worlds">
            <For each={WORLDS}>{w => (
              <button type="button" role="tab" aria-selected={world() === w.id ? 'true' : 'false'} class={['os-tab', { on: world() === w.id }]} title={w.tip} onClick={() => setWorld(w.id)}>{w.name}</button>
            )}</For>
          </nav>
          <span class="os-tip">{cur().tip}</span>
          <Transport />
          <button type="button" class="os-back" title="Back to the studio (Esc)" onClick={closeOtherSide}>back to the studio <kbd>Esc</kbd></button>
        </header>
        <div class="os-body"><Show when={arrived()}>{cur().view(closeOtherSide)}</Show></div>
        <div class="os-say" role="status" aria-live="polite">{U.readout}</div>
      </div>
    </section>
  );
}

/** Play / stop and where the song is, because the studio's transport is behind the other side. */
function Transport() {
  const [pos, setPos] = createSignal('1.1');
  onMount(() => {
    let last = '';
    const stop = addFrameTask(() => {
      const sig = compiledSig(S.project.sigPoints), b = Math.max(0, curBeat()), k = barAt(sig, b);
      const p = `${k + 1}.${Math.floor(b - beatAtBar(sig, k)) + 1}`;
      if (p !== last) { last = p; setPos(p); }
    });
    onCleanup(stop);
  });
  return (
    <span class="os-tp">
      <button type="button" class={['os-play', { on: U.playing }]} onClick={() => A.togglePlay()} title={U.playing ? 'Stop (Space)' : 'Play the song (Space)'} aria-label={U.playing ? 'Stop' : 'Play'}>
        {U.playing ? <svg width="10" height="10" viewBox="0 0 10 10"><rect x="1" y="1" width="8" height="8" fill="currentColor" /></svg> : <svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 1v8l7-4z" fill="currentColor" /></svg>}
      </button>
      <span class="os-pos" title="Bar . beat">{pos()}</span>
      <span class="os-bpm">{Math.round(S.project.bpm * 100) / 100} bpm</span>
    </span>
  );
}

/**
 * The way in: you fall through a field of stars into the other side while it gets ready. What it
 * says is real (your song's size, the library being listed), and a click or any key (but Esc,
 * which turns back) skips it.
 */
function Warp(props: { ms: number; done: () => void }) {
  let cv: HTMLCanvasElement | undefined;
  const [t, setT] = createSignal(0);
  const t0 = performance.now();
  const stars = Array.from({ length: 420 }, (_, i) => ({ a: (i * 2.399963) % 6.2832, r: Math.random(), z: Math.random(), hue: Math.random() }));
  let finished = false;
  const finish = () => { if (!finished) { finished = true; props.done(); } };
  onMount(() => {
    const key = (e: KeyboardEvent) => { if (e.key !== 'Escape') { e.preventDefault(); e.stopPropagation(); finish(); } };
    window.addEventListener('keydown', key, true);
    const stop = addFrameTask(now => {
      const p = Math.min(1, Math.max(0, now - t0) / props.ms);
      setT(p);
      draw(p);
      if (p >= 1) finish();
    });
    onCleanup(() => { stop(); window.removeEventListener('keydown', key, true); });
  });
  function draw(p: number) {
    const c = cv; if (!c) return;
    const w = c.clientWidth, h = c.clientHeight, d = devicePixelRatio || 1;
    if (!w || !h) return;
    if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); }
    const x = c.getContext('2d'); if (!x) return;
    x.setTransform(d, 0, 0, d, 0, 0);
    // trails: a translucent wash instead of a clear
    x.fillStyle = `rgba(5,4,4,${0.35 - 0.25 * p})`; x.fillRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2, R = Math.hypot(w, h) / 2;
    const speed = 0.004 + 0.05 * p * p; // it speeds up, then you are through
    for (const s of stars) {
      const z0 = s.z;
      s.z += speed; if (s.z > 1) { s.z -= 1; s.r = Math.random(); continue; }
      const k0 = z0 ** 3, k1 = s.z ** 3, dist = 0.05 + s.r * 0.95;
      x.strokeStyle = s.hue < 0.75 ? `rgba(233,184,114,${0.25 + 0.75 * s.z})` : `rgba(126,174,220,${0.2 + 0.6 * s.z})`;
      x.lineWidth = 0.6 + 1.6 * s.z;
      x.beginPath();
      x.moveTo(cx + Math.cos(s.a) * dist * R * k0, cy + Math.sin(s.a) * dist * R * k0);
      x.lineTo(cx + Math.cos(s.a) * dist * R * k1, cy + Math.sin(s.a) * dist * R * k1);
      x.stroke();
    }
    // the light at the end
    if (p > 0.7) {
      const g = x.createRadialGradient(cx, cy, 0, cx, cy, R * (p - 0.6) * 2.5);
      g.addColorStop(0, `rgba(255,236,200,${(p - 0.7) * 2.4})`); g.addColorStop(1, 'rgba(255,236,200,0)');
      x.fillStyle = g; x.fillRect(0, 0, w, h);
    }
  }
  const steps = () => {
    const tracks = new Set(S.project.clips.map(c => c.track)).size, ch = S.project.channels?.length ?? 0;
    const lib = libState() === 'ready' ? `${libFiles().length.toLocaleString()} sounds in your library` : libState() === 'error' ? 'your library could not be read' : 'listing your library…';
    return [`your song · ${tracks} track${tracks === 1 ? '' : 's'}, ${ch} sound${ch === 1 ? '' : 's'} in the rack`, lib, 'crossing over'];
  };
  const fade = () => Math.min(1, t() * 4) * (t() > 0.85 ? (1 - t()) / 0.15 : 1);
  return (
    <div class="os-warp" onPointerDown={finish} title="Click to skip">
      <canvas ref={cv} class="os-warp-cv" aria-hidden="true" />
      <div class="os-warp-mid" style={{ opacity: String(fade()) }}>
        <div class="os-warp-mark">∞</div>
        <div class="os-warp-title">the other side</div>
        <ul class="os-warp-steps">
          <For each={steps()}>{(s, i) => <li class={{ on: t() > 0.12 + i() * 0.22 }}>{s}</li>}</For>
        </ul>
        <div class="os-warp-bar"><i style={{ width: t() * 100 + '%' }} /></div>
      </div>
      <div class="os-warp-skip">click or press any key to skip · Esc turns back</div>
    </div>
  );
}
