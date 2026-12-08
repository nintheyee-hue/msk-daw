// MSK's "Replace" picker for a Channel Rack channel: the wheel + list. A small wheel on the left
// picks a family (MSK instruments, plugins, samples, or everything); the list on the right holds
// what is in it, each row a real button (click = load it). The search narrows the list, the chips
// narrow plugins to VST3 or VST2, ↑ ↓ walk the rows, Enter loads the lit one, Esc closes.
import { createMemo, For, Show } from 'solid-js';
import { createSignal, onCleanup, onMount } from '../lib/reactive';
import type { Channel, Id } from '../api/types';
import { t, tName, soundName } from '../lib/i18n';
import { FACTORY_KIT, LIB_SCHEME } from '../lib/factory';
import { libGroup, loadStdLib, stdLibGroups } from '../state/library';
import { ensurePluginScan, pluginScan, runPluginScan } from '../state/pluginScan';
import { channels, replaceChannel, replaceWithFile, type InstrumentPick } from '../state/pattern';
import { S } from '../state/store';
import { say } from '../state/ui';
import { DeviceIcon, pluginDevice, type DeviceRef } from '../ui/deviceIcons';
import { Icon } from '../ui/icons';

type Fam = 'msk' | 'vst' | 'smp';
interface Body { key: string; name: string; sub: string; fam: Fam; color: string; icon: DeviceRef | null; format?: string; pick: () => void }

const [target, setTarget] = createSignal<Id | null>(null);
/** Opens the galaxy to replace channel `id`'s instrument. */
export const openSpacePicker = (id: Id) => setTarget(id);
const close = () => setTarget(null);

export function SpacePickerHost() {
  const c = () => { const id = target(); return id == null ? undefined : channels().find(x => x.id === id); };
  return <Show when={c()}>{ch => <Galaxy c={ch()} />}</Show>;
}

/** The wheel's families: where each sits (top, right, bottom, left), its colour and label. */
const FAMS: { f: Fam | null; c: string; label: () => string; short: () => string }[] = [
  { f: 'msk', c: '#b9a6ff', label: () => t('b.sp.famMsk'), short: () => t('b.sp.wMsk') },
  { f: 'vst', c: '#7dd3fc', label: () => t('b.sp.famVst'), short: () => t('b.sp.wVst') },
  { f: 'smp', c: '#fdba74', label: () => t('b.sp.famSmp'), short: () => t('b.sp.wSmp') },
  { f: null, c: '#86efac', label: () => t('b.sp.all'), short: () => t('b.sp.wAll') },
];
const SMP_GLYPH = 'M2 12h3l2-6 3 12 3-14 3 16 2-8h4';
const WHEEL = 230, MID = WHEEL / 2, R0 = 58, R1 = 108;
const PLUG_COL: Record<string, string> = { synth: '#38bdf8', sampler: '#fb923c', keys: '#4ade80' };

function Galaxy(props: { c: Channel }) {
  onMount(() => { ensurePluginScan(); void loadStdLib(); });
  const pick = (p: InstrumentPick) => { replaceChannel(props.c, p); close(); };
  const bodies = createMemo<Body[]>(() => {
    const out: Body[] = [];
    const synth = S.catalog?.synth, hybrid = S.catalog?.hybrid;
    const inst = (kind: 'synth' | 'hybrid' | 'keys' | 'musicbox'): DeviceRef => ({ t: 'inst', kind });
    out.push({ key: 'synth:', name: t('b.sp.synthBlank'), sub: 'Infinite Pulse', fam: 'msk', color: '#3b82f6', icon: inst('synth'), pick: () => pick({ kind: 'synth', preset: null }) });
    for (const p of synth?.presets ?? []) out.push({ key: 'synth:' + p.name, name: soundName(p.name), sub: 'Infinite Pulse · ' + tName(p.category), fam: 'msk', color: '#3b82f6', icon: inst('synth'), pick: () => pick({ kind: 'synth', preset: p.name }) });
    if (hybrid) {
      out.push({ key: 'hybrid:', name: t('b.sp.hybridBlank'), sub: 'Infinite Halo', fam: 'msk', color: '#a855f7', icon: inst('hybrid'), pick: () => pick({ kind: 'hybrid', preset: null }) });
      for (const p of hybrid.presets) out.push({ key: 'hybrid:' + p.name, name: soundName(p.name), sub: 'Infinite Halo · ' + tName(p.category), fam: 'msk', color: '#a855f7', icon: inst('hybrid'), pick: () => pick({ kind: 'hybrid', preset: p.name }) });
    }
    out.push({ key: 'keys', name: t('b.pe.menuKeys'), sub: 'Infinite Live', fam: 'msk', color: '#22c55e', icon: inst('keys'), pick: () => pick({ kind: 'keys' }) });
    out.push({ key: 'musicbox', name: t('b.pe.menuMusicBox'), sub: 'Infinite Tine', fam: 'msk', color: '#f472b6', icon: inst('musicbox'), pick: () => pick({ kind: 'musicbox' }) });
    for (const p of pluginScan()?.instruments ?? []) {
      if (p.unsupported) continue;
      const k = /sampler|drum/i.test(p.category) ? 'sampler' : /piano|keys|organ/i.test(p.category) ? 'keys' : 'synth';
      out.push({ key: 'vst:' + p.cid + p.path, name: p.name, sub: p.vendor || p.format.toUpperCase(), fam: 'vst', color: PLUG_COL[k], icon: pluginDevice(p, true), format: p.format.toUpperCase(), pick: () => pick({ kind: 'plugin', plugin: p }) });
    }
    for (const [g, fs] of stdLibGroups()) for (const f of fs) {
      out.push({ key: 'lib:' + f.path, name: f.name.replace(/\.(wav|flac|mp3|ogg|aiff?)$/i, ''), sub: libGroup(g), fam: 'smp', color: '#fb923c', icon: null, pick: () => { void replaceWithFile(props.c, f); close(); } });
    }
    for (const s of S.project.sources.filter(s => !s.path.startsWith(LIB_SCHEME + FACTORY_KIT + '/'))) {
      out.push({ key: 'src:' + s.id, name: s.name, sub: t('b.sp.inProject') + ' · ' + s.dur.toFixed(1) + ' s', fam: 'smp', color: '#fdba74', icon: null, pick: () => pick({ kind: 'sample', source: s.id }) });
    }
    return out;
  });
  // ---- family, format chips, search ----
  const [fam, setFam] = createSignal<Fam | null>(props.c.kind === 'plugin' ? 'vst' : props.c.kind === 'sample' ? 'smp' : 'msk');
  const [fmt, setFmt] = createSignal<string | null>(null);
  const [q, setQ] = createSignal('');
  const inFam = () => bodies().filter(b => !fam() || b.fam === fam());
  const hits = createMemo(() => {
    const needle = q().trim().toLowerCase();
    return inFam().filter(b => (!fmt() || b.format === fmt()) && (!needle || (b.name + ' ' + b.sub).toLowerCase().includes(needle)));
  });
  const formats = createMemo(() => { const m = new Map<string, number>(); for (const b of inFam()) if (b.format) m.set(b.format, (m.get(b.format) ?? 0) + 1); return [...m.entries()].sort(); });
  const [lit, setLit] = createSignal(0);
  const litBody = () => hits()[Math.min(lit(), hits().length - 1)];
  let list!: HTMLDivElement, input!: HTMLInputElement;
  const show = (i: number) => { setLit(i); list?.querySelectorAll('.wl-row')[i]?.scrollIntoView({ block: 'nearest' }); };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    const n = hits().length;
    if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); if (n) show((lit() + 1) % n); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); if (n) show((lit() - 1 + n) % n); }
    else if (e.key === 'Enter') { const b = litBody(); if (b) { e.preventDefault(); e.stopPropagation(); b.pick(); } }
  };
  onMount(() => {
    setTimeout(() => input?.focus(), 0);
    window.addEventListener('keydown', key, true);
    onCleanup(() => window.removeEventListener('keydown', key, true));
  });
  const choose = (f: Fam | null) => { setFam(f); setFmt(null); setLit(0); list?.scrollTo({ top: 0 }); };
  // ---- the wheel: four wedges around the channel's skull ----
  const wedge = (i: number) => {
    const g = 0.05, a0 = -Math.PI / 2 - Math.PI / 4 + i * Math.PI / 2 + g, a1 = a0 + Math.PI / 2 - 2 * g;
    const p = (r: number, a: number) => `${MID + r * Math.cos(a)} ${MID + r * Math.sin(a)}`;
    const mid = (a0 + a1) / 2;
    return { d: `M${p(R1, a0)}A${R1} ${R1} 0 0 1 ${p(R1, a1)}L${p(R0, a1)}A${R0} ${R0} 0 0 0 ${p(R0, a0)}Z`, tx: MID + 83 * Math.cos(mid), ty: MID + 83 * Math.sin(mid) };
  };
  const famCount = (f: Fam | null) => bodies().filter(b => !f || b.fam === f).length;
  return (
    <div class="wlpick-back" onPointerDown={e => { if (e.target === e.currentTarget) close(); }}>
      <div class="wlpick" role="dialog" aria-label={t('b.sp.title', { name: props.c.name })}>
        <div class="wl-left">
          <div class="wl-kick">{t('b.sp.title', { name: props.c.name })}</div>
          <div class="wl-wheelbox" style={{ width: WHEEL + 'px', height: WHEEL + 'px' }}>
          <svg class="wl-wheel" width={WHEEL} height={WHEEL} role="radiogroup" aria-label={t('b.sp.famsLabel')}>
            <For each={FAMS}>{(F, i) => {
              const w = wedge(i());
              const on = () => fam() === F.f;
              return (
                <g class={['wl-wedge', { on: on() }]} role="radio" aria-checked={on() ? 'true' : 'false'} onClick={() => choose(F.f)} style={{ '--fc': F.c }}>
                  <title>{F.label() + ' · ' + famCount(F.f)}</title>
                  <path d={w.d} />
                  <text x={w.tx} y={w.ty + 4} text-anchor="middle">{F.short()}</text>
                </g>
              );
            }}</For>
          </svg>
          <div class="wl-hub">
            <Show when={litBody()?.icon} fallback={<Icon d={SMP_GLYPH} size={34} sw={1.6} />}>{d => <DeviceIcon d={d()} size={60} />}</Show>
          </div>
          </div>
          <div class="wl-now"><b>{litBody()?.name ?? '—'}</b><i>{litBody()?.sub ?? ''}</i></div>
          <div class="wl-acts">
            <button onClick={() => { void replaceWithFile(props.c); close(); }}>{t('b.sp.file')}</button>
            <button onClick={() => { say(t('b.pe.rescanning')); void runPluginScan(true).then(s => say(t('b.pe.rescanDone', { n: (s.instruments ?? []).length }))); }}>{t('b.sp.rescan')}</button>
          </div>
        </div>
        <div class="wl-right">
          <div class="wl-top">
            <label class="wl-search">
              <Icon d="M11 5a6 6 0 1 0 0 12a6 6 0 1 0 0-12z M20 20l-4.5-4.5" size={15} />
              <input ref={input} value={q()} placeholder={t('b.sp.search')} onInput={e => { setQ(e.currentTarget.value); setLit(0); }} />
            </label>
            <button class="wl-x" onClick={close} title={t('b.sp.closeTip')} aria-label={t('b.sp.closeTip')}>✕</button>
          </div>
          <div class="wl-chips">
            <button class={{ on: !fmt() }} onClick={() => { setFmt(null); setLit(0); }}>{t('b.sp.all')} {inFam().length}</button>
            <For each={formats()}>{([f, n]) => <button class={{ on: fmt() === f }} onClick={() => { setFmt(f); setLit(0); }}>{f} {n}</button>}</For>
          </div>
          <div class="wl-list" ref={list} role="listbox" aria-label={t('b.sp.title', { name: props.c.name })}>
            <For each={hits()} fallback={<div class="wl-empty">{fam() === 'vst' && !famCount('vst') ? (pluginScan() ? t('b.sp.noVst') : t('b.pe.menuPluginsScanning')) : t('b.sp.none')}</div>}>{(b, i) => (
              <button class={['wl-row', { on: i() === Math.min(lit(), hits().length - 1) }]} role="option" aria-selected={i() === lit() ? 'true' : 'false'} style={{ '--oc': b.color }}
                onPointerEnter={() => setLit(i())} onClick={() => b.pick()} title={b.name + ' · ' + b.sub}>
                <span class="wl-ic"><Show when={b.icon} fallback={<Icon d={SMP_GLYPH} size={16} sw={1.7} />}>{d => <DeviceIcon d={d()} size={28} />}</Show></span>
                <span class="wl-tx"><b>{b.name}</b><i>{b.sub}</i></span>
                <Show when={b.format}><span class={'wl-f ' + b.format}>{b.format}</span></Show>
              </button>
            )}</For>
          </div>
        </div>
      </div>
    </div>
  );
}
