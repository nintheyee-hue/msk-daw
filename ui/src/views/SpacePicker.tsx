// MSK's "Replace" picker for a Channel Rack channel: sound cards. A big search on top, the families
// (everything, Infinite instruments, plugins, samples) and their folders as colour chips, then a grid
// of cards, one per sound. Hovering stays quiet: the play button on a sample's card (or walking to it
// with the arrow keys) plays it, and once heard the card draws its real waveform; a click on the card
// (or Enter on the lit card) loads it. ← → ↑ ↓ walk the cards, Esc closes.
import { createMemo, For, Show } from 'solid-js';
import { createSignal, onCleanup, onMount } from '../lib/reactive';
import type { Channel, Id } from '../api/types';
import { be } from '../api/backend';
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
/** A sound card: `group` is its folder chip (a library folder, a plugin format, an instrument). */
interface Body {
  key: string; name: string; sub: string; fam: Fam; group: string; icon: DeviceRef | null; format?: string;
  /** What plays it alone (samples only). */
  hear?: () => Promise<{ secs: number; peaks: number[] }>;
  pick: () => void;
}

const [target, setTarget] = createSignal<Id | null>(null);
/** Opens the picker to replace channel `id`'s instrument. */
export const openSpacePicker = (id: Id) => setTarget(id);
const close = () => { setTarget(null); void be().previewStop().catch(() => {}); };

export function SpacePickerHost() {
  const c = () => { const id = target(); return id == null ? undefined : channels().find(x => x.id === id); };
  return <Show when={c()}>{ch => <Cards c={ch()} />}</Show>;
}

const PLUG_ICON = 'M9 3v5 M15 3v5 M6 8h12v3a6 6 0 0 1-12 0z M12 17v4';
const INF_ICON = 'M6 9a3 3 0 1 0 0 6c3 0 9-6 12-6a3 3 0 1 1 0 6c-3 0-9-6-12-6z';
const FAM_COL: Record<Fam, string> = { msk: '#b9a6ff', vst: '#7dd3fc', smp: '#e9b872' };
const SMP_GLYPH = 'M2 12h3l2-6 3 12 3-14 3 16 2-8h4';

/** A folder's colour: drums by what they are (kicks gold, snares pink, hats teal, 808s violet), else its family's. */
export function groupColor(group: string, fam: Fam): string {
  const g = group.toLowerCase();
  if (/kick|kik|bd\b/.test(g)) return '#e9b872';
  if (/snare|clap|rim/.test(g)) return '#d4537e';
  if (/hat|cymbal|ride|crash|perc|shaker/.test(g)) return '#5dcaa5';
  if (/808|bass|sub/.test(g)) return '#7f77dd';
  if (/vox|vocal/.test(g)) return '#f0997b';
  return FAM_COL[fam];
}

/** Waveforms of the sounds heard in this session, keyed by card (bounded: the oldest go first). */
const WAVES = new Map<string, string>();
const WAVES_MAX = 400;
const [waveVer, setWaveVer] = createSignal(0);
/** An SVG path (viewBox 0 0 100 32) of [min,max] peak pairs, in 50 columns. */
export function wavePath(peaks: number[]): string {
  const n = Math.floor(peaks.length / 2);
  if (!n) return '';
  const cols = 50, top: string[] = [], bot: string[] = [];
  let peak = 0;
  for (let i = 0; i < peaks.length; i++) peak = Math.max(peak, Math.abs(peaks[i]));
  const k = peak > 0 ? 1 / peak : 1;
  for (let c = 0; c < cols; c++) {
    const a = Math.floor((c * n) / cols), b = Math.max(a + 1, Math.floor(((c + 1) * n) / cols));
    let lo = 0, hi = 0;
    for (let i = a; i < b && i < n; i++) { lo = Math.min(lo, peaks[2 * i]); hi = Math.max(hi, peaks[2 * i + 1]); }
    const x = (c * 100) / (cols - 1);
    top.push(`${x.toFixed(1)} ${(16 - hi * k * 14).toFixed(1)}`);
    bot.push(`${x.toFixed(1)} ${(16 - lo * k * 14).toFixed(1)}`);
  }
  return 'M' + top.join('L') + 'L' + bot.reverse().join('L') + 'Z';
}
function keepWave(key: string, peaks: number[]) {
  WAVES.delete(key);
  WAVES.set(key, wavePath(peaks));
  while (WAVES.size > WAVES_MAX) WAVES.delete(WAVES.keys().next().value!);
  setWaveVer(v => v + 1);
}

function Cards(props: { c: Channel }) {
  onMount(() => { ensurePluginScan(); void loadStdLib(); });
  const pick = (p: InstrumentPick) => { replaceChannel(props.c, p); close(); };
  const bodies = createMemo<Body[]>(() => {
    const out: Body[] = [];
    const synth = S.catalog?.synth, hybrid = S.catalog?.hybrid;
    const inst = (kind: 'synth' | 'hybrid' | 'keys' | 'musicbox'): DeviceRef => ({ t: 'inst', kind });
    out.push({ key: 'synth:', name: t('b.sp.synthBlank'), sub: 'Infinite Pulse', fam: 'msk', group: 'Infinite Pulse', icon: inst('synth'), pick: () => pick({ kind: 'synth', preset: null }) });
    for (const p of synth?.presets ?? []) out.push({ key: 'synth:' + p.name, name: soundName(p.name), sub: tName(p.category), fam: 'msk', group: 'Infinite Pulse', icon: inst('synth'), pick: () => pick({ kind: 'synth', preset: p.name }) });
    if (hybrid) {
      out.push({ key: 'hybrid:', name: t('b.sp.hybridBlank'), sub: 'Infinite Halo', fam: 'msk', group: 'Infinite Halo', icon: inst('hybrid'), pick: () => pick({ kind: 'hybrid', preset: null }) });
      for (const p of hybrid.presets) out.push({ key: 'hybrid:' + p.name, name: soundName(p.name), sub: tName(p.category), fam: 'msk', group: 'Infinite Halo', icon: inst('hybrid'), pick: () => pick({ kind: 'hybrid', preset: p.name }) });
    }
    out.push({ key: 'keys', name: t('b.pe.menuKeys'), sub: 'Infinite Live', fam: 'msk', group: 'Infinite Live', icon: inst('keys'), pick: () => pick({ kind: 'keys' }) });
    out.push({ key: 'musicbox', name: t('b.pe.menuMusicBox'), sub: 'Infinite Tine', fam: 'msk', group: 'Infinite Tine', icon: inst('musicbox'), pick: () => pick({ kind: 'musicbox' }) });
    for (const p of pluginScan()?.instruments ?? []) {
      if (p.unsupported) continue;
      const fmt = p.format.toUpperCase();
      out.push({ key: 'vst:' + p.cid + p.path, name: p.name, sub: p.vendor || fmt, fam: 'vst', group: fmt, icon: pluginDevice(p, true), format: fmt, pick: () => pick({ kind: 'plugin', plugin: p }) });
    }
    for (const [g, fs] of stdLibGroups()) for (const f of fs) {
      const group = libGroup(g);
      out.push({ key: 'lib:' + f.path, name: f.name.replace(/\.(wav|flac|mp3|ogg|aiff?|wv)$/i, ''), sub: group, fam: 'smp', group, icon: null,
        hear: () => be().previewFile(f.path), pick: () => { void replaceWithFile(props.c, f); close(); } });
    }
    for (const s of S.project.sources.filter(s => !s.path.startsWith(LIB_SCHEME + FACTORY_KIT + '/'))) {
      out.push({ key: 'src:' + s.id, name: s.name, sub: s.dur.toFixed(1) + ' s', fam: 'smp', group: t('b.sp.inProject'), icon: null,
        hear: () => be().previewSource(s.id), pick: () => pick({ kind: 'sample', source: s.id }) });
    }
    return out;
  });
  // ---- one chip row: All, each sample folder in its colour, then Plugins and Synths; and the search ----
  type Chip = { key: string; label: string; n: number; color: string | null; icon?: string; has: (b: Body) => boolean };
  const chips = createMemo<Chip[]>(() => {
    const all = bodies(), out: Chip[] = [{ key: 'all', label: t('b.sp.all'), n: all.length, color: null, has: () => true }];
    const m = new Map<string, number>();
    for (const b of all) if (b.fam === 'smp') m.set(b.group, (m.get(b.group) ?? 0) + 1);
    for (const [g, n] of m) out.push({ key: 'g:' + g, label: g, n, color: groupColor(g, 'smp'), has: b => b.fam === 'smp' && b.group === g });
    const vst = all.filter(b => b.fam === 'vst').length, msk = all.filter(b => b.fam === 'msk').length;
    out.push({ key: 'vst', label: t('b.sp.famVst'), n: vst, color: null, icon: PLUG_ICON, has: b => b.fam === 'vst' });
    out.push({ key: 'msk', label: t('b.sp.synths'), n: msk, color: null, icon: INF_ICON, has: b => b.fam === 'msk' });
    return out;
  });
  // until a chip is clicked: a plugin channel opens on Plugins, an instrument on Synths, a sample
  // channel on its own folder when one is named like it (KICK → Kicks), else on All
  const [picked, setChip] = createSignal<string | null>(null);
  const opening = () => {
    if (props.c.kind === 'plugin') return 'vst';
    if (props.c.kind !== 'sample') return 'msk';
    const stem = props.c.name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 3);
    const g = stem.length === 3 && chips().find(c => c.key.startsWith('g:') && c.label.toLowerCase().replace(/[^a-z0-9]/g, '').includes(stem));
    return g ? g.key : 'all';
  };
  const chip = () => picked() ?? opening();
  const [q, setQ] = createSignal('');
  const cur = () => chips().find(c => c.key === chip()) ?? chips()[0];
  const hits = createMemo(() => {
    const needle = q().trim().toLowerCase(), c = cur();
    return bodies().filter(b => c.has(b) && (!needle || (b.name + ' ' + b.sub + ' ' + b.group).toLowerCase().includes(needle)));
  });
  const [lit, setLit] = createSignal(0);
  const litIdx = () => Math.min(lit(), hits().length - 1);
  const litBody = () => hits()[litIdx()];
  let grid!: HTMLDivElement, input!: HTMLInputElement;
  // ---- hearing: the play button, or the arrow keys (a short wait, so walking fast stays quiet) ----
  const [playing, setPlaying] = createSignal<string | null>(null);
  let hearTimer = 0;
  const hear = (b: Body | undefined, now = false) => {
    window.clearTimeout(hearTimer);
    if (!b?.hear) return;
    const go = () => {
      setPlaying(b.key);
      b.hear!().then(w => keepWave(b.key, w.peaks)).catch(e => { setPlaying(null); say(t('d.br.preverr', { err: String(e) })); });
    };
    if (now) go(); else hearTimer = window.setTimeout(go, 220);
  };
  onCleanup(() => window.clearTimeout(hearTimer));
  const show = (i: number) => { setLit(i); grid?.querySelectorAll('.sc-card')[i]?.scrollIntoView({ block: 'nearest' }); hear(hits()[i]); };
  const columns = () => (grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : 1) || 1;
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    const n = hits().length;
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' ? columns() : e.key === 'ArrowUp' ? -columns() : 0;
    if (step) {
      // ← → stay in the search box while it holds text (they move the caret there)
      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && e.target === input && q()) return;
      e.preventDefault(); e.stopPropagation();
      if (n) show(Math.max(0, Math.min(n - 1, litIdx() + step)));
    } else if (e.key === 'Enter') { const b = litBody(); if (b) { e.preventDefault(); e.stopPropagation(); b.pick(); } }
  };
  onMount(() => {
    setTimeout(() => input?.focus(), 0);
    window.addEventListener('keydown', key, true);
    onCleanup(() => window.removeEventListener('keydown', key, true));
  });
  const reset = () => { setLit(0); grid?.scrollTo({ top: 0 }); };
  const famCount = (f: Fam) => bodies().filter(b => b.fam === f).length;
  const wave = (k: string) => { waveVer(); return WAVES.get(k); };
  return (
    <div class="sc-back" onPointerDown={e => { if (e.target === e.currentTarget) close(); }}>
      <div class="sc-pick" role="dialog" aria-label={t('b.sp.title', { name: props.c.name })}>
        <div class="sc-top">
          <label class="sc-search">
            <Icon d="M11 5a6 6 0 1 0 0 12a6 6 0 1 0 0-12z M20 20l-4.5-4.5" size={16} />
            <input ref={input} value={q()} placeholder={t('b.sp.title', { name: props.c.name })} aria-label={t('b.sp.search')}
              onInput={e => { setQ(e.currentTarget.value); reset(); }} />
            <kbd>Esc</kbd>
          </label>
          <button class="sc-x" onClick={close} title={t('b.sp.closeTip')} aria-label={t('b.sp.closeTip')}>✕</button>
        </div>
        <div class="sc-chips" role="tablist" aria-label={t('b.sp.famsLabel')}>
          <For each={chips()}>{c => (
            <button role="tab" aria-selected={chip() === c.key ? 'true' : 'false'} class={{ on: chip() === c.key }} style={{ '--gc': c.color ?? '#e9b872' }}
              onClick={() => { setChip(c.key); reset(); }}>
              <Show when={c.icon} fallback={<Show when={c.color}><i /></Show>}>{d => <Icon d={d()} size={13} />}</Show>{c.label} <em>{c.n}</em>
            </button>
          )}</For>
          <div style={{ flex: 1 }} />
          <button class="sc-act" onClick={() => { void replaceWithFile(props.c); close(); }}>{t('b.sp.file')}</button>
          <button class="sc-act" onClick={() => { say(t('b.pe.rescanning')); void runPluginScan(true).then(s => say(t('b.pe.rescanDone', { n: (s.instruments ?? []).length }))); }}>{t('b.sp.rescan')}</button>
        </div>
        <div class="sc-grid" ref={grid} role="listbox" aria-label={t('b.sp.title', { name: props.c.name })}>
          <For each={hits()} fallback={<div class="sc-empty">{chip() === 'vst' && !famCount('vst') ? (pluginScan() ? t('b.sp.noVst') : t('b.pe.menuPluginsScanning')) : t('b.sp.none')}</div>}>{(b, i) => {
            const on = () => i() === litIdx();
            const col = groupColor(b.group, b.fam);
            return (
              <div class={['sc-card', { on: on(), playing: playing() === b.key }]} role="option" aria-selected={on() ? 'true' : 'false'} style={{ '--cc': col }}
                title={b.name + ' · ' + b.sub} onPointerEnter={() => setLit(i())} onClick={() => b.pick()}>
                <div class="sc-art">
                  <Show when={b.hear} fallback={<Show when={b.icon}>{d => <DeviceIcon d={d()} size={40} />}</Show>}>
                    <Show when={wave(b.key)} fallback={<Icon d={SMP_GLYPH} size={22} sw={1.6} />}>{d => (
                      <svg viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true"><path d={d()} /></svg>
                    )}</Show>
                    <button class="sc-play" aria-label={b.name} onClick={e => { e.stopPropagation(); setLit(i()); hear(b, true); }}>
                      <Icon d="M8 5v14l11-7z" size={12} />
                    </button>
                  </Show>
                </div>
                <div class="sc-name">{b.name}</div>
                <div class="sc-foot">
                  <span class="sc-sub">{b.sub}</span>
                  <Show when={b.format}><span class={'sc-f ' + b.format}>{b.format}</span></Show>
                  <span class="sc-use">{t('b.sp.use')}</span>
                </div>
              </div>
            );
          }}</For>
        </div>
      </div>
    </div>
  );
}
