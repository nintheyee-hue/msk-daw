// MSK's "Replace" picker for a Channel Rack channel: a galaxy. Each family is a planet (MSK
// Instruments, VST plugins, samples) and its sounds orbit it as glass orbs holding the MSK skull,
// lit in the sound's colour. Hover locks on (the orbit pauses, a card names it), a click loads it,
// Esc closes. Drag the sky to fly around, the wheel zooms, the search dims everything that does
// not match (Enter loads the first match). The orbits are CSS rotations only (compositor work).
import { createMemo, For, Show } from 'solid-js';
import { createSignal, onCleanup, onMount } from '../lib/reactive';
import type { Channel, Id } from '../api/types';
import { t, tName } from '../lib/i18n';
import { FACTORY_KIT, LIB_SCHEME } from '../lib/factory';
import { libGroup, loadStdLib, stdLibGroups } from '../state/library';
import { ensurePluginScan, pluginScan, runPluginScan } from '../state/pluginScan';
import { channels, replaceChannel, replaceWithFile, type InstrumentPick } from '../state/pattern';
import { S } from '../state/store';
import { say } from '../state/ui';

type Fam = 'msk' | 'vst' | 'smp';
interface Body { key: string; name: string; sub: string; fam: Fam; color: string; pick: () => void }

const [target, setTarget] = createSignal<Id | null>(null);
/** Opens the galaxy to replace channel `id`'s instrument. */
export const openSpacePicker = (id: Id) => setTarget(id);
const close = () => setTarget(null);

export function SpacePickerHost() {
  const c = () => { const id = target(); return id == null ? undefined : channels().find(x => x.id === id); };
  return <Show when={c()}>{ch => <Galaxy c={ch()} />}</Show>;
}

/** The planets: where each family sits in the world, its look and its label. */
const PLANETS: Record<Fam, { x: number; y: number; r: number; ring: boolean; c: string; grad: [string, string, string, string]; label: () => string }> = {
  msk: { x: 0, y: 0, r: 54, ring: true, c: '#b9a6ff', grad: ['#d8c8ff', '#8f6bff', '#2a1660', '#120830'], label: () => t('b.sp.famMsk') },
  vst: { x: 1250, y: -260, r: 46, ring: false, c: '#7dd3fc', grad: ['#c9f2ff', '#38bdf8', '#0b3a5c', '#061a2a'], label: () => t('b.sp.famVst') },
  smp: { x: 620, y: 760, r: 38, ring: true, c: '#fdba74', grad: ['#ffe0c2', '#fb923c', '#6a2a08', '#2a1004'], label: () => t('b.sp.famSmp') },
};
/** Orbs per ring grow with the ring; the first ring sits this far out, the next ones this much further. */
const RING0 = 150, RING_GAP = 112, ORB_SPACING = 104, ORB = 60;
const PLUG_COL: Record<string, string> = { synth: '#38bdf8', sampler: '#fb923c', keys: '#4ade80' };

function Galaxy(props: { c: Channel }) {
  onMount(() => { ensurePluginScan(); void loadStdLib(); });
  const pick = (p: InstrumentPick) => { replaceChannel(props.c, p); close(); };
  // ---- what is in the sky ----
  const bodies = createMemo<Body[]>(() => {
    const out: Body[] = [];
    const synth = S.catalog?.synth, hybrid = S.catalog?.hybrid;
    out.push({ key: 'synth:', name: t('b.sp.synthBlank'), sub: 'MSK Synth', fam: 'msk', color: '#3b82f6', pick: () => pick({ kind: 'synth', preset: null }) });
    for (const p of synth?.presets ?? []) out.push({ key: 'synth:' + p.name, name: tName(p.name), sub: 'MSK Synth · ' + tName(p.category), fam: 'msk', color: '#3b82f6', pick: () => pick({ kind: 'synth', preset: p.name }) });
    if (hybrid) {
      out.push({ key: 'hybrid:', name: t('b.sp.hybridBlank'), sub: 'MSK Hybrid', fam: 'msk', color: '#a855f7', pick: () => pick({ kind: 'hybrid', preset: null }) });
      for (const p of hybrid.presets) out.push({ key: 'hybrid:' + p.name, name: tName(p.name), sub: 'MSK Hybrid · ' + tName(p.category), fam: 'msk', color: '#a855f7', pick: () => pick({ kind: 'hybrid', preset: p.name }) });
    }
    out.push({ key: 'keys', name: t('b.pe.menuKeys'), sub: 'MSK Keys', fam: 'msk', color: '#22c55e', pick: () => pick({ kind: 'keys' }) });
    out.push({ key: 'musicbox', name: t('b.pe.menuMusicBox'), sub: 'MSK Music Box', fam: 'msk', color: '#f472b6', pick: () => pick({ kind: 'musicbox' }) });
    for (const p of pluginScan()?.instruments ?? []) {
      if (p.unsupported) continue;
      const k = /sampler|drum/i.test(p.category) ? 'sampler' : /piano|keys|organ/i.test(p.category) ? 'keys' : 'synth';
      out.push({ key: 'vst:' + p.cid + p.path, name: p.name, sub: [p.vendor, p.format.toUpperCase()].filter(Boolean).join(' · '), fam: 'vst', color: PLUG_COL[k], pick: () => pick({ kind: 'plugin', plugin: p }) });
    }
    for (const [g, fs] of stdLibGroups()) for (const f of fs) {
      out.push({ key: 'lib:' + f.path, name: f.name.replace(/\.(wav|flac|mp3|ogg|aiff?)$/i, ''), sub: libGroup(g), fam: 'smp', color: '#fb923c', pick: () => { void replaceWithFile(props.c, f); close(); } });
    }
    for (const s of S.project.sources.filter(s => !s.path.startsWith(LIB_SCHEME + FACTORY_KIT + '/'))) {
      out.push({ key: 'src:' + s.id, name: s.name, sub: t('b.sp.inProject') + ' · ' + s.dur.toFixed(1) + ' s', fam: 'smp', color: '#fdba74', pick: () => pick({ kind: 'sample', source: s.id }) });
    }
    return out;
  });
  /** Each family's sounds on rings around its planet: [ring radius, the orbs on it with their angle]. */
  const rings = createMemo(() => {
    const out: { fam: Fam; r: number; dur: number; rev: boolean; orbs: { b: Body; a: number }[] }[] = [];
    for (const fam of ['msk', 'vst', 'smp'] as Fam[]) {
      const list = bodies().filter(b => b.fam === fam);
      let i = 0, k = 0;
      while (i < list.length) {
        const r = RING0 + k * RING_GAP, cap = Math.max(4, Math.floor((2 * Math.PI * r) / ORB_SPACING));
        const on = list.slice(i, i + cap), off = (k * 0.37) % 1;
        out.push({ fam, r, dur: 160 + k * 70, rev: k % 2 === 1, orbs: on.map((b, j) => ({ b, a: ((j / on.length + off) * 360) })) });
        i += cap; k++;
      }
    }
    return out;
  });
  // ---- search and family filter ----
  const [q, setQ] = createSignal('');
  const [fam, setFam] = createSignal<Fam | null>(null);
  const hit = (b: Body) => (!fam() || b.fam === fam()) && (!q() || (b.name + ' ' + b.sub).toLowerCase().includes(q().toLowerCase()));
  const hits = createMemo(() => bodies().filter(hit));
  // ---- the camera: drag to fly, wheel to zoom (around the pointer) ----
  let sky!: HTMLDivElement, input!: HTMLInputElement;
  const [cam, setCam] = createSignal({ x: 0, y: 0, s: 0.7 });
  const fit = () => {
    const w = sky.clientWidth, h = sky.clientHeight;
    const ext = (f: Fam) => { const p = PLANETS[f], n = rings().filter(r => r.fam === f); const r = n.length ? n[n.length - 1].r + ORB : p.r * 2; return [p.x - r, p.y - r, p.x + r, p.y + r]; };
    const all = (['msk', 'vst', 'smp'] as Fam[]).map(ext);
    const x0 = Math.min(...all.map(e => e[0])), y0 = Math.min(...all.map(e => e[1])), x1 = Math.max(...all.map(e => e[2])), y1 = Math.max(...all.map(e => e[3]));
    const s = Math.max(0.28, Math.min(1, Math.min((w - 80) / (x1 - x0), (h - 200) / (y1 - y0))));
    setCam({ s, x: w / 2 - ((x0 + x1) / 2) * s, y: h / 2 + 30 - ((y0 + y1) / 2) * s });
  };
  const down = (e: PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.orb, .spui')) return;
    const sx = e.clientX, sy = e.clientY, c0 = cam();
    const move = (ev: PointerEvent) => setCam({ ...c0, x: c0.x + ev.clientX - sx, y: c0.y + ev.clientY - sy });
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); sky.classList.remove('flying'); };
    sky.classList.add('flying');
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const wheel = (e: WheelEvent) => {
    if ((e.target as HTMLElement).closest('.spui')) return;
    e.preventDefault();
    const c0 = cam(), r = sky.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
    const s = Math.max(0.2, Math.min(1.8, c0.s * Math.exp(-e.deltaY * 0.0015)));
    setCam({ s, x: px - ((px - c0.x) / c0.s) * s, y: py - ((py - c0.y) / c0.s) * s });
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Enter' && document.activeElement === input) { const b = hits()[0]; if (b) { e.preventDefault(); b.pick(); } }
  };
  onMount(() => {
    requestAnimationFrame(fit);
    setTimeout(() => input?.focus(), 0);
    window.addEventListener('keydown', key, true);
    sky.addEventListener('wheel', wheel, { passive: false });
    onCleanup(() => { window.removeEventListener('keydown', key, true); sky.removeEventListener('wheel', wheel); });
  });
  const [hover, setHover] = createSignal<string | null>(null);
  // ---- the radar: the planets and what the window shows of the world ----
  const RADAR = { w: 150, h: 92, x0: -700, y0: -700, x1: 1900, y1: 1300 };
  const rx = (x: number) => ((x - RADAR.x0) / (RADAR.x1 - RADAR.x0)) * RADAR.w, ry = (y: number) => ((y - RADAR.y0) / (RADAR.y1 - RADAR.y0)) * RADAR.h;
  const view = () => {
    const c = cam(), w = sky?.clientWidth ?? 1200, h = sky?.clientHeight ?? 800;
    const x0 = -c.x / c.s, y0 = -c.y / c.s, x1 = (w - c.x) / c.s, y1 = (h - c.y) / c.s;
    return { x: rx(x0), y: ry(y0), w: rx(x1) - rx(x0), h: ry(y1) - ry(y0) };
  };
  const vstCount = () => bodies().filter(b => b.fam === 'vst').length;
  return (
    <div class={['galaxy', { held: !!hover(), searching: !!q() || !!fam() }]} ref={sky} onPointerDown={down} role="dialog" aria-label={t('b.sp.title', { name: props.c.name })}>
      <div class="gx-neb" /><div class="gx-clouds" /><div class="gx-stars" /><div class="gx-stars far" />
      <i class="gx-twinkle" style={{ left: '22%', top: '14%' }} /><i class="gx-twinkle" style={{ left: '64%', top: '9%', 'animation-delay': '1.3s' }} />
      <i class="gx-twinkle" style={{ left: '89%', top: '36%', 'animation-delay': '2.1s' }} /><i class="gx-twinkle" style={{ left: '11%', top: '63%', 'animation-delay': '.7s' }} />
      <i class="gx-shoot" />
      {/* the world: planets and orbits, moved and zoomed by the camera */}
      <div class="gx-world" style={{ transform: `translate(${cam().x}px, ${cam().y}px) scale(${cam().s})` }}>
        <For each={['msk', 'vst', 'smp'] as Fam[]}>{f => {
          const p = PLANETS[f];
          return (
            <div class={['gx-planet', { ringed: p.ring, dim: !!fam() && fam() !== f }]} style={{ left: p.x + 'px', top: p.y + 'px', '--pc': p.c, '--r': p.r + 'px',
              '--g0': p.grad[0], '--g1': p.grad[1], '--g2': p.grad[2], '--g3': p.grad[3] }}>
              <div class="halo" /><div class="ringback" /><div class="ball" /><div class="ringfront" />
              <div class="plabel">{p.label()}<Show when={f === 'vst' && !vstCount()}><small>{pluginScan() ? t('b.sp.noVst') : t('b.pe.menuPluginsScanning')}</small></Show></div>
            </div>
          );
        }}</For>
        <For each={rings()}>{ring => {
          const p = PLANETS[ring.fam];
          return (
            <div class="gx-orbit" style={{ left: p.x + 'px', top: p.y + 'px', width: ring.r * 2 + 'px', height: ring.r * 2 + 'px', 'margin-left': -ring.r + 'px', 'margin-top': -ring.r + 'px',
              'animation-duration': ring.dur + 's', 'animation-direction': ring.rev ? 'reverse' : 'normal', '--pc': p.c }}>
              <For each={ring.orbs}>{o => (
                <div class="gx-slot" style={{ transform: `rotate(${o.a}deg) translateX(${ring.r}px) rotate(${-o.a}deg)` }}>
                  {/* counter-rotates the orbit, so the orb and its name stay upright */}
                  <div class="gx-upright" style={{ 'animation-duration': ring.dur + 's', 'animation-direction': ring.rev ? 'normal' : 'reverse' }}>
                    <button class={['orb', { dim: !hit(o.b), on: hover() === o.b.key }]} style={{ '--oc': o.b.color, width: ORB + 'px', height: ORB + 'px' }}
                      title={o.b.name + ' · ' + o.b.sub}
                      onPointerEnter={() => setHover(o.b.key)} onPointerLeave={() => setHover(h => (h === o.b.key ? null : h))}
                      onClick={() => o.b.pick()}>
                      <img src="/msk-skull-real.png" alt="" draggable={false} /><i class="tint" /><i class="gloss" />
                    </button>
                    <span class={['oname', { dim: !hit(o.b) }]}>{o.b.name}</span>
                    <Show when={hover() === o.b.key}>
                      <div class="gx-card" style={{ '--oc': o.b.color }}>
                        <b class="lock">{t('b.sp.locked')}</b>
                        <span class="nm">{o.b.name}</span>
                        <span class="meta">{o.b.sub}</span>
                        <span class="go">{t('b.sp.load')} ⏎</span>
                      </div>
                    </Show>
                  </div>
                </div>
              )}</For>
            </div>
          );
        }}</For>
      </div>
      {/* the controls float over the sky */}
      <div class="spui gx-head">
        <div class="kick">{t('b.sp.title', { name: props.c.name })}</div>
        <div class="big">{t('b.sp.big')}</div>
        <div class="hint">{t('b.sp.hint')}</div>
      </div>
      <label class="spui gx-search">
        <span>⌕</span>
        <input ref={input} value={q()} placeholder={t('b.sp.search')} onInput={e => setQ(e.currentTarget.value)} />
        <Show when={q() || fam()}><em>{t('b.sp.hits', { n: hits().length })}</em></Show>
      </label>
      <div class="spui gx-fams">
        <button class={{ on: !fam() }} onClick={() => setFam(null)}>{t('b.sp.all')}</button>
        <button class={{ on: fam() === 'msk' }} style={{ '--fc': '#b9a6ff' }} onClick={() => setFam('msk')}>{t('b.sp.famMsk')}</button>
        <button class={{ on: fam() === 'vst' }} style={{ '--fc': '#7dd3fc' }} onClick={() => setFam('vst')}>{t('b.sp.famVst')}</button>
        <button class={{ on: fam() === 'smp' }} style={{ '--fc': '#fdba74' }} onClick={() => setFam('smp')}>{t('b.sp.famSmp')}</button>
        <span class="sep" />
        <button onClick={() => { void replaceWithFile(props.c); close(); }}>{t('b.sp.file')}</button>
        <button onClick={() => { say(t('b.pe.rescanning')); void runPluginScan(true).then(s => say(t('b.pe.rescanDone', { n: (s.instruments ?? []).length }))); }}>{t('b.sp.rescan')}</button>
      </div>
      <div class="spui gx-radar" onClick={fit} title={t('b.sp.radarTip')}>
        <b>{t('b.sp.radar')}</b>
        <svg width={RADAR.w} height={RADAR.h}>
          <For each={['msk', 'vst', 'smp'] as Fam[]}>{f => <circle cx={rx(PLANETS[f].x)} cy={ry(PLANETS[f].y)} r="4" fill={PLANETS[f].c} />}</For>
          <rect x={view().x} y={view().y} width={Math.max(4, view().w)} height={Math.max(4, view().h)} fill="none" stroke="#22d3b6" stroke-opacity=".8" />
        </svg>
      </div>
      <button class="spui gx-close" onClick={close} title={t('b.sp.closeTip')} aria-label={t('b.sp.closeTip')}>✕</button>
    </div>
  );
}
