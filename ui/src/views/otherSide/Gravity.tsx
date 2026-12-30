// The other side · Gravity: beats made by physics. Draw lines, and balls dropping from the spouts at
// the song's tempo bounce off them; every line is a Channel Rack sound, so each bounce plays it
// (harder for a longer fall). Tilted lines throw balls sideways into other lines, and grooves fall
// out that nobody would program by hand. Record a take of 1, 2 or 4 bars and it becomes a pattern.
import { For, Show } from 'solid-js';
import { createSignal, onCleanup, onMount } from '../../lib/reactive';
import type { Id } from '../../api/types';
import { be } from '../../api/backend';
import { BALL_R, hitsToNotes, hitVelocity, newWorld, stepWorld, WORLD_H, WORLD_W, type Hit, type Line, type Spout } from '../../lib/gravity';
import { barBeatsAt, compiledSig } from '../../lib/signatures';
import { newPatternFrom } from '../../state/pattern';
import { S } from '../../state/store';
import { openMenu, say, U } from '../../state/ui';
import { addFrameTask } from '../../ui/frameLoop';
import { useSize } from '../patternShared';

// the world you built stays while the app is open (leaving and coming back keeps your lines)
const [lines, setLines] = createSignal<Line[]>([]);
const [spouts, setSpouts] = createSignal<Spout[]>([{ id: 1, x: 500, on: true }, { id: 2, x: 300, on: false }, { id: 3, x: 700, on: false }]);
let lineId = 1;

const EVERY: { v: number; label: string }[] = [{ v: 0.5, label: '½' }, { v: 1, label: '1' }, { v: 2, label: '2' }];
const BARS = [1, 2, 4];

export function Gravity() {
  let box: HTMLDivElement | undefined, cv: HTMLCanvasElement | undefined;
  const size = useSize(() => box);
  const [running, setRunning] = createSignal(false);
  const [every, setEvery] = createSignal(1);
  const [brush, setBrush] = createSignal<Id | null>(S.project.channels?.[0]?.id ?? null);
  const [bars, setBars] = createSignal(2);
  const [grid, setGrid] = createSignal(true);
  // a take: armed (waits for the next bar), rolling, or done with its hits
  const [take, setTake] = createSignal<{ from: number; hits: { ch: Id; beat: number; speed: number }[]; done: boolean } | null>(null);
  const [beatNow, setBeatNow] = createSignal(0);

  const chans = () => S.project.channels ?? [];
  const chan = (id: Id) => chans().find(c => c.id === id);
  const barBeats = () => barBeatsAt(compiledSig(S.project.sigPoints), U.start);
  let world = newWorld();
  const flashes: { x: number; y: number; c: string; a: number }[] = [];
  let drawing: { x1: number; y1: number; x2: number; y2: number } | null = null;
  let lastSound = 0;

  // world units ↔ canvas pixels: the world keeps its shape and fits the box
  const fit = () => { const { w, h } = size(); const k = Math.min(w / WORLD_W, (h - 8) / WORLD_H); return { k, ox: (w - WORLD_W * k) / 2, oy: 4 }; };
  const toWorld = (e: PointerEvent | MouseEvent) => {
    const r = cv!.getBoundingClientRect(), z = cv!.clientWidth / (r.width || 1), f = fit();
    return { x: ((e.clientX - r.left) * z - f.ox) / f.k, y: ((e.clientY - r.top) * z - f.oy) / f.k };
  };

  const play = (h: Hit) => {
    const c = chan(h.line.ch); if (!c) return;
    flashes.push({ x: h.x, y: h.y, c: c.color, a: 1 });
    const now = performance.now();
    if (now - lastSound < 25) return; // the engine is not asked for more than 40 notes a second
    lastSound = now;
    be().noteAudition({ ch: c.id, vel: hitVelocity(h.speed) }).catch(() => {});
  };

  const start = () => { world = newWorld(); setRunning(true); };
  const stop = () => { setRunning(false); const tk = take(); if (tk && !tk.done) setTake(null); world = newWorld(); };

  const record = () => {
    if (!chans().length || !lines().length) return say('Draw a line first: the take records the bounces');
    if (!running()) start();
    const bb = barBeats(), b = world.t * S.project.bpm / 60;
    setTake({ from: Math.ceil((b + 0.001) / bb) * bb, hits: [], done: false });
    say(`Recording ${bars()} ${bars() === 1 ? 'bar' : 'bars'} from the next bar`);
  };

  const makePattern = () => {
    const tk = take(); if (!tk?.done) return;
    const notes = hitsToNotes(tk.hits, tk.from, bars(), grid(), barBeats());
    if (!notes.length) return say('That take caught no bounces: record again');
    const pt = newPatternFrom('Gravity', notes, bars(), 'Gravity take');
    say(`${pt.name}: ${notes.length} hits as a ${bars()}-bar pattern. It is the current pattern: put it on the Playlist, or open it in the Channel Rack`);
    setTake(null);
  };

  onMount(() => {
    let last = performance.now();
    const stopTask = addFrameTask(now => {
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      if (running()) {
        const hits = stepWorld(world, dt, lines(), spouts(), S.project.bpm, every());
        const tk = take();
        for (const h of hits) {
          play(h);
          if (tk && !tk.done && h.beat >= tk.from) tk.hits.push({ ch: h.line.ch, beat: h.beat, speed: h.speed });
        }
        const b = world.t * S.project.bpm / 60;
        setBeatNow(b);
        if (tk && !tk.done && b >= tk.from + bars() * barBeats()) {
          setTake({ ...tk, done: true });
          say(`Take done: ${tk.hits.length} bounces. Make it a pattern, or record again`);
        }
      }
      draw();
    });
    onCleanup(stopTask);
  });

  function draw() {
    const c = cv; if (!c) return;
    const { w, h } = size(), d = devicePixelRatio || 1;
    if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); }
    const x = c.getContext('2d'); if (!x) return;
    const f = fit();
    x.setTransform(d, 0, 0, d, 0, 0);
    x.clearRect(0, 0, w, h);
    x.setTransform(d * f.k, 0, 0, d * f.k, d * f.ox, d * f.oy);
    // the world's frame: a faint floor so you see where balls leave
    x.strokeStyle = 'rgba(233,184,114,.10)'; x.lineWidth = 1 / f.k;
    x.strokeRect(0, 0, WORLD_W, WORLD_H);
    // spouts
    for (const s of spouts()) {
      x.fillStyle = s.on ? '#e9b872' : 'rgba(233,184,114,.25)';
      x.fillRect(s.x - 16, 0, 32, 5);
      if (s.on) { x.globalAlpha = .18; x.fillRect(s.x - 1, 5, 2, 30); x.globalAlpha = 1; }
    }
    // lines
    x.lineCap = 'round';
    for (const L of lines()) {
      const col = chan(L.ch)?.color ?? '#777';
      x.strokeStyle = col; x.lineWidth = 6;
      x.beginPath(); x.moveTo(L.x1, L.y1); x.lineTo(L.x2, L.y2); x.stroke();
      x.fillStyle = col; x.globalAlpha = .75; x.font = '15px "Infinite Text", "Fira Sans", sans-serif';
      const lx = L.x1 < L.x2 ? L.x1 : L.x2, ly = L.x1 < L.x2 ? L.y1 : L.y2;
      x.fillText(chan(L.ch)?.name ?? 'missing sound', lx, ly - 10); x.globalAlpha = 1;
    }
    if (drawing) { x.strokeStyle = chan(brush()!)?.color ?? '#e9b872'; x.globalAlpha = .6; x.lineWidth = 6; x.beginPath(); x.moveTo(drawing.x1, drawing.y1); x.lineTo(drawing.x2, drawing.y2); x.stroke(); x.globalAlpha = 1; }
    // hit rings
    for (const fl of flashes) { x.globalAlpha = fl.a; x.strokeStyle = fl.c; x.lineWidth = 2; x.beginPath(); x.arc(fl.x, fl.y, (1 - fl.a) * 46 + 6, 0, 6.283); x.stroke(); fl.a -= 0.04; }
    for (let i = flashes.length - 1; i >= 0; i--) if (flashes[i].a <= 0) flashes.splice(i, 1);
    x.globalAlpha = 1;
    // balls
    x.fillStyle = '#e9e7e3'; x.shadowColor = '#e9b872'; x.shadowBlur = 12;
    for (const b of world.balls) { x.beginPath(); x.arc(b.x, b.y, BALL_R, 0, 6.283); x.fill(); }
    x.shadowBlur = 0;
  }

  // ---- the pointer: drag on empty space draws a line; a spout drags sideways, a click turns it on/off
  const spoutAt = (p: { x: number; y: number }) => spouts().find(s => Math.abs(s.x - p.x) < 22 && p.y < 26);
  const lineAt = (p: { x: number; y: number }) => {
    let best: Line | null = null, bd = 14;
    for (const L of lines()) {
      const dx = L.x2 - L.x1, dy = L.y2 - L.y1, u = Math.max(0, Math.min(1, ((p.x - L.x1) * dx + (p.y - L.y1) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(p.x - (L.x1 + u * dx), p.y - (L.y1 + u * dy));
      if (d < bd) { bd = d; best = L; }
    }
    return best;
  };
  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const p = toWorld(e), s = spoutAt(p);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    if (s) {
      let moved = false;
      const mv = (ev: PointerEvent) => { const q = toWorld(ev); if (Math.abs(q.x - p.x) > 3) moved = true; if (moved) setSpouts(ss => ss.map(o => o.id === s.id ? { ...o, x: Math.max(20, Math.min(WORLD_W - 20, q.x)) } : o)); };
      const up = () => { cv!.removeEventListener('pointermove', mv); cv!.removeEventListener('pointerup', up); if (!moved) setSpouts(ss => ss.map(o => o.id === s.id ? { ...o, on: !o.on } : o)); };
      cv!.addEventListener('pointermove', mv); cv!.addEventListener('pointerup', up);
      return;
    }
    if (brush() == null || !chan(brush()!)) return say('Pick a sound above first: every line plays one Channel Rack sound');
    drawing = { x1: p.x, y1: p.y, x2: p.x, y2: p.y };
    const mv = (ev: PointerEvent) => { const q = toWorld(ev); if (drawing) { drawing.x2 = q.x; drawing.y2 = q.y; } };
    const up = () => {
      cv!.removeEventListener('pointermove', mv); cv!.removeEventListener('pointerup', up);
      const dl = drawing; drawing = null;
      if (!dl || Math.hypot(dl.x2 - dl.x1, dl.y2 - dl.y1) < 24) return;
      setLines(ls => [...ls, { id: lineId++, ch: brush()!, ...dl }]);
    };
    cv!.addEventListener('pointermove', mv); cv!.addEventListener('pointerup', up);
  };
  const menu = (e: MouseEvent) => {
    e.preventDefault();
    const L = lineAt(toWorld(e)); if (!L) return;
    openMenu(e.clientX, e.clientY, [
      { t: 'title', label: chan(L.ch)?.name ?? 'Line' },
      { t: 'sub', label: 'Sound', items: chans().map(c => ({ t: 'item' as const, label: c.name, checked: c.id === L.ch, act: () => setLines(ls => ls.map(o => o.id === L.id ? { ...o, ch: c.id } : o)) })) },
      { t: 'item', label: 'Delete line', danger: true, act: () => setLines(ls => ls.filter(o => o.id !== L.id)) },
    ]);
  };

  const takeText = () => {
    const tk = take(); if (!tk) return '';
    if (tk.done) return `${tk.hits.length} bounces in the take`;
    const b = beatNow();
    if (b < tk.from) return `starts in ${Math.ceil(tk.from - b)} ${Math.ceil(tk.from - b) === 1 ? 'beat' : 'beats'}`;
    return `recording · bar ${Math.floor((b - tk.from) / barBeats()) + 1} of ${bars()} · ${tk.hits.length} hits`;
  };

  return (
    <div class="os-grav">
      <div class="os-bar">
        <button type="button" class={['os-txt', 'os-run', { on: running() }]} onClick={() => (running() ? stop() : start())} title="Start or stop the drops (at the song's tempo)">{running() ? '■ stop' : '▶ drop'}</button>
        <span class="os-grp" role="radiogroup" aria-label="Drop every">
          <span class="os-dim">every</span>
          <For each={EVERY}>{o => <button type="button" role="radio" aria-checked={every() === o.v ? 'true' : 'false'} class={['os-txt', { on: every() === o.v }]} onClick={() => setEvery(o.v)}>{o.label}</button>}</For>
          <span class="os-dim">beat</span>
        </span>
        <span class="os-grp os-sounds" role="radiogroup" aria-label="The sound a new line plays">
          <Show when={chans().length} fallback={<span class="os-dim">no sounds in the Channel Rack yet</span>}>
            <For each={chans()}>{c => (
              <button type="button" role="radio" aria-checked={brush() === c.id ? 'true' : 'false'} class={['os-txt', 'os-chip', { on: brush() === c.id }]} style={{ '--chip': c.color }} title={`New lines play ${c.name}`} onClick={() => setBrush(c.id)}>
                <i aria-hidden="true" />{c.name}
              </button>
            )}</For>
          </Show>
        </span>
        <span class="os-fill" />
        <span class="os-grp" role="radiogroup" aria-label="Take length">
          <For each={BARS}>{n => <button type="button" role="radio" aria-checked={bars() === n ? 'true' : 'false'} class={['os-txt', { on: bars() === n }]} disabled={!!take() && !take()!.done} onClick={() => setBars(n)}>{n}</button>}</For>
          <span class="os-dim">{bars() === 1 ? 'bar' : 'bars'}</span>
        </span>
        <button type="button" class={['os-txt', { on: grid() }]} aria-pressed={grid() ? 'true' : 'false'} title="On: each hit lands on the nearest 16th. Off: where it fell, swing and all" onClick={() => setGrid(g => !g)}>on the grid</button>
        <button type="button" class={['os-txt', 'os-rec', { on: !!take() && !take()!.done }]} onClick={record} title="Record the next bars of bounces">◉ record</button>
        <Show when={take()?.done}>
          <button type="button" class="os-txt os-make" onClick={makePattern} title="Make the take a new pattern (one undo step)">make pattern</button>
        </Show>
        <span class="os-dim os-take" aria-live="polite">{takeText()}</span>
      </div>
      <div class="os-world" ref={box}>
        <canvas ref={cv} class="os-canvas" style={{ width: size().w + 'px', height: size().h + 'px' }}
          onPointerDown={down} onContextMenu={menu} aria-label="Gravity: drag to draw a line; balls bounce off it and play its sound" />
        <Show when={!lines().length}>
          <div class="os-hint">{chans().length ? 'Drag to draw a line. Each line plays the sound picked above; tilt it to throw the balls into the next one. Click a spout at the top to turn it on, drag it to move it.' : 'Add a sound to the Channel Rack first: every line plays one of its sounds.'}</div>
        </Show>
      </div>
      <div class="os-foot os-foot-static">
        <span>drag = draw a line · right-click a line = its sound or delete · spouts: click = on / off, drag = move</span>
        <Show when={lines().length}><button type="button" class="os-txt" onClick={() => setLines([])}>clear lines</button></Show>
      </div>
    </div>
  );
}
