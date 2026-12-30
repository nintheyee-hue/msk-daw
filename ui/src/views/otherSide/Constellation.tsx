// The other side · Constellation: your whole sound library as a sky, each file a star placed by how
// it sounds (left dark, right bright; top short, bottom long; gold tonal, blue noise; ringed = loop).
// Hover names a star, a click plays it and draws lines to the sounds most like it, a double-click or
// Enter puts it in the Channel Rack. Drag pans, the wheel zooms, arrows hop to the next star.
import { createMemo, Show } from 'solid-js';
import { createSignal, onCleanup, onMount } from '../../lib/reactive';
import { be } from '../../api/backend';
import { nearest, placeStars, stepStar, type Star } from '../../lib/constellation';
import * as A from '../../state/actions';
import { addSamplerFiles } from '../../state/pattern';
import { analysisPending, analysisVersion, sampleInfo } from '../../state/sampleInfo';
import { say, setU, U } from '../../state/ui';
import { addFrameTask } from '../../ui/frameLoop';
import { useSize } from '../patternShared';
import { libCut, libFiles, libState, loadLibrary, MAX_STARS } from './library';

const PAD = 60, PICK_PX = 14, NEIGHBOURS = 6;
type Kind = 'all' | 'oneShot' | 'loop';
// where you were looking stays while the app is open
const [view, setView] = createSignal({ zoom: 1, cx: 0.5, cy: 0.5 });

export function Constellation() {
  let box: HTMLDivElement | undefined, cv: HTMLCanvasElement | undefined;
  const size = useSize(() => box);
  const [kind, setKind] = createSignal<Kind>('all');
  const [query, setQuery] = createSignal('');
  const [hover, setHover] = createSignal(-1);
  const [sel, setSel] = createSignal(-1);
  onMount(() => void loadLibrary());

  const stars = createMemo(() => { analysisVersion(); return placeStars(libFiles(), p => sampleInfo(p)); });
  const feats = createMemo(() => stars().map(s => sampleInfo(s.path)?.feat ?? []));
  const shown = (s: Star) => kind() === 'all' || (kind() === 'loop') === s.loop;
  const q = () => query().trim().toLowerCase();
  const match = (s: Star) => !q() || s.name.toLowerCase().includes(q()) || s.group.toLowerCase().includes(q());
  const near = createMemo(() => (sel() >= 0 ? nearest(sel(), feats(), NEIGHBOURS * 3).filter(i => shown(stars()[i])).slice(0, NEIGHBOURS) : []));
  const matches = createMemo(() => (q() ? stars().filter(s => shown(s) && match(s)).length : 0));

  // star ↔ screen
  const toScreen = (s: { x: number; y: number }) => {
    const { w, h } = size(), v = view(), sc = Math.min(w, h) - PAD * 2;
    return { X: w / 2 + (s.x - v.cx) * sc * v.zoom * (w / Math.min(w, h)) * 0.95, Y: h / 2 + (s.y - v.cy) * sc * v.zoom };
  };
  const fromScreen = (X: number, Y: number) => {
    const { w, h } = size(), v = view(), sc = Math.min(w, h) - PAD * 2;
    return { x: v.cx + (X - w / 2) / (sc * v.zoom * (w / Math.min(w, h)) * 0.95), y: v.cy + (Y - h / 2) / (sc * v.zoom) };
  };
  const local = (e: MouseEvent) => { const r = cv!.getBoundingClientRect(), k = cv!.clientWidth / r.width || 1; return { X: (e.clientX - r.left) * k, Y: (e.clientY - r.top) * k }; };
  function pick(X: number, Y: number) {
    let best = -1, bd = PICK_PX * PICK_PX;
    for (const s of stars()) {
      if (!shown(s)) continue;
      const p = toScreen(s), d = (p.X - X) ** 2 + (p.Y - Y) ** 2;
      if (d < bd) { bd = d; best = s.i; }
    }
    return best;
  }

  const play = (i: number) => {
    const s = stars()[i]; if (!s) return;
    setSel(i);
    setU('previewPath', s.path);
    be().previewFile(s.path).catch(e => say(`Could not play ${s.name}: ${String(e)}`));
  };
  const load = (i: number) => {
    const s = stars()[i]; if (!s) return;
    void addSamplerFiles([libFiles().find(f => f.path === s.path) ?? { path: s.path }]).then(n => { if (n) say(`${s.name} is in the Channel Rack`); });
  };

  onMount(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement)?.closest?.('input, textarea, [contenteditable]')) return;
      const dir: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (dir[e.key]) {
        e.preventDefault();
        const list = stars();
        if (!list.length) return;
        const from = sel() >= 0 ? sel() : pick(size().w / 2, size().h / 2) >= 0 ? pick(size().w / 2, size().h / 2) : 0;
        const vis = list.filter(shown);
        const to = sel() < 0 ? from : stepStar(vis, vis.findIndex(s => s.i === from), ...dir[e.key]);
        const target = sel() < 0 ? from : vis[to]?.i ?? from;
        play(target);
        follow(target);
      } else if (e.key === 'Enter' && sel() >= 0) { e.preventDefault(); load(sel()); }
    };
    window.addEventListener('keydown', key);
    const stop = addFrameTask(draw);
    onCleanup(() => { window.removeEventListener('keydown', key); stop(); });
  });
  /** Keeps a star picked by the keys on screen. */
  function follow(i: number) {
    const s = stars()[i]; if (!s) return;
    const p = toScreen(s), { w, h } = size();
    if (p.X < 40 || p.X > w - 40 || p.Y < 40 || p.Y > h - 40) setView(v => ({ ...v, cx: s.x, cy: s.y }));
  }

  // drag pans; a press that does not move picks
  function down(e: PointerEvent) {
    if (e.button !== 0) return;
    const start = local(e), v0 = view(), at = pick(start.X, start.Y);
    let moved = false;
    const mv = (m: PointerEvent) => {
      const p = local(m);
      if (!moved && Math.hypot(p.X - start.X, p.Y - start.Y) < 4) return;
      moved = true;
      const a = fromScreen(start.X, start.Y), b = fromScreen(p.X, p.Y);
      setView(v => ({ ...v, cx: v0.cx - (b.x - a.x) * (v.zoom / v0.zoom), cy: v0.cy - (b.y - a.y) * (v.zoom / v0.zoom) }));
    };
    const up = () => {
      window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
      if (!moved) { if (at >= 0) play(at); else { setSel(-1); if (U.previewing) A.stopSamplePreview(); } }
    };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  }
  function wheel(e: WheelEvent) {
    e.preventDefault();
    const p = local(e), before = fromScreen(p.X, p.Y);
    setView(v => ({ ...v, zoom: Math.min(40, Math.max(0.8, v.zoom * (e.deltaY > 0 ? 1 / 1.18 : 1.18))) }));
    const after = fromScreen(p.X, p.Y);
    setView(v => ({ ...v, cx: v.cx + before.x - after.x, cy: v.cy + before.y - after.y }));
  }

  function draw(now: number) {
    const c = cv; if (!c) return;
    const { w, h } = size(), d = devicePixelRatio || 1;
    if (!w || !h) return;
    if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); }
    const x = c.getContext('2d'); if (!x) return;
    x.setTransform(d, 0, 0, d, 0, 0);
    x.clearRect(0, 0, w, h);
    const list = stars(), hv = hover(), sl = sel(), nb = near(), zoom = view().zoom;
    const r0 = Math.min(4.5, 2.2 + Math.log2(zoom) * 0.7);
    // constellation lines from the picked star to its look-alikes
    if (sl >= 0 && list[sl]) {
      const a = toScreen(list[sl]);
      x.strokeStyle = 'rgba(233,184,114,.35)'; x.lineWidth = 1;
      for (const i of nb) { const b = toScreen(list[i]); x.beginPath(); x.moveTo(a.X, a.Y); x.lineTo(b.X, b.Y); x.stroke(); }
    }
    for (const s of list) {
      if (!shown(s)) continue;
      const p = toScreen(s);
      if (p.X < -10 || p.Y < -10 || p.X > w + 10 || p.Y > h + 10) continue;
      const lit = match(s), hot = s.i === sl || s.i === hv || nb.includes(s.i);
      // gold for tonal, blue for noise
      const t = s.flat, col = `rgb(${Math.round(233 - 107 * t)},${Math.round(184 - 10 * t)},${Math.round(114 + 106 * t)})`;
      const twinkle = 0.8 + 0.2 * Math.sin(now / 700 + s.i * 1.7);
      x.globalAlpha = (q() && !lit ? 0.12 : 0.85) * (hot ? 1 : twinkle);
      x.fillStyle = col;
      if (hot) { x.shadowColor = col; x.shadowBlur = 12; }
      x.beginPath(); x.arc(p.X, p.Y, hot ? r0 + 1.6 : r0, 0, 6.283); x.fill();
      x.shadowBlur = 0;
      if (s.loop) { x.strokeStyle = col; x.lineWidth = 0.8; x.globalAlpha *= 0.6; x.beginPath(); x.arc(p.X, p.Y, r0 + 3, 0, 6.283); x.stroke(); }
    }
    x.globalAlpha = 1;
    // names: the picked star, the one under the mouse, the look-alikes, and search hits when few
    x.font = '14px "Infinite Text", "Fira Sans", sans-serif';
    const label = (i: number, strong: boolean) => {
      const s = list[i]; if (!s) return;
      const p = toScreen(s);
      x.fillStyle = strong ? '#e9e7e3' : '#8b8e95';
      x.fillText(s.name, p.X + 8, p.Y - 6);
      if (strong) { x.fillStyle = '#6f6a62'; x.font = '12.5px "Infinite Text", "Fira Sans", sans-serif'; x.fillText(s.group, p.X + 8, p.Y + 8); x.font = '14px "Infinite Text", "Fira Sans", sans-serif'; }
    };
    for (const i of nb) label(i, false);
    if (q() && matches() <= 30) for (const s of list) if (shown(s) && match(s) && s.i !== sl && s.i !== hv) label(s.i, false);
    if (hv >= 0 && hv !== sl) label(hv, true);
    if (sl >= 0) label(sl, true);
  }

  const status = () => {
    if (libState() === 'loading' || libState() === 'idle') return 'listing your library…';
    if (libState() === 'error') return '';
    const n = stars().length, wait = analysisPending();
    return `${n.toLocaleString()} sound${n === 1 ? '' : 's'}${wait ? ` · listening to ${wait.toLocaleString()} more…` : ''}${libCut() ? ` · showing the first ${MAX_STARS.toLocaleString()}` : ''}${q() ? ` · ${matches()} match` : ''}`;
  };

  return (
    <div class="os-grav" ref={box}>
      <div class="os-bar">
        <span class="os-grp">
          {(['all', 'oneShot', 'loop'] as Kind[]).map(k => (
            <button type="button" class={['os-txt', { on: kind() === k }]} onClick={() => setKind(k)}>{k === 'all' ? 'all' : k === 'loop' ? 'loops' : 'one-shots'}</button>
          ))}
        </span>
        <input class="os-find" type="search" placeholder="find a sound" value={query()} onInput={e => setQuery(e.currentTarget.value)}
          onKeyDown={e => { if (e.key === 'Escape' && query()) { e.stopPropagation(); setQuery(''); } }} aria-label="Find a sound by name" />
        <span class="os-dim">{status()}</span>
        <Show when={sel() >= 0 && stars()[sel()]}>
          <span class="os-picked">{stars()[sel()].name}</span>
          <button type="button" class="os-make" onClick={() => load(sel())} title="Add it to the Channel Rack as a sampler channel (Enter or double-click)">add to the rack</button>
        </Show>
      </div>
      <div class="os-world os-sky">
        <canvas ref={cv} class="os-canvas" style={{ width: size().w + 'px', height: size().h + 'px', cursor: hover() >= 0 ? 'pointer' : 'grab' }}
          onPointerDown={down} onWheel={wheel}
          onPointerMove={e => { const p = local(e); setHover(pick(p.X, p.Y)); }} onPointerLeave={() => setHover(-1)}
          onDblClick={e => { const p = local(e), i = pick(p.X, p.Y); if (i >= 0) load(i); }}
          aria-label="Constellation: your sounds as stars, placed by how they sound" />
        <span class="os-axis os-ax-l">darker</span><span class="os-axis os-ax-r">brighter</span>
        <span class="os-axis os-ax-t">short</span><span class="os-axis os-ax-b">long</span>
        <span class="os-legend"><i class="tonal" />tonal <i class="noisy" />noise <i class="ring" />loop</span>
        <Show when={libState() === 'error'}><div class="os-hint">Your library could not be read. Open the Library panel to check your kits and folders, then come back.</div></Show>
        <Show when={libState() === 'ready' && !libFiles().length}><div class="os-hint">No sounds yet: install a kit or add a folder in the Library, and they will show up here as stars.</div></Show>
        <Show when={libState() === 'ready' && libFiles().length > 0 && !stars().length}><div class="os-hint">Listening to your sounds… stars appear as each one is analysed.</div></Show>
      </div>
      <div class="os-foot os-foot-static">click plays a star and draws lines to the sounds most like it · double-click or Enter adds it to the rack · drag to move · wheel to zoom · arrows hop to the next star</div>
    </div>
  );
}
