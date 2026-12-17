// Infinite Canvas look: the opening screen ("What are we making tonight?"). Shown once per launch
// while the song is new and empty: three ways in (a beat, vocals, a mix), the song's tempo and key
// (its Session DNA) and the recent songs. Every choice does what the matching menu does; "Start
// empty" or Escape just closes it.
import { For, Show } from 'solid-js';
import { createSignal, onCleanup, onMount } from '../lib/reactive';
import { commit } from '../state/edit';
import { S } from '../state/store';
import { say, U } from '../state/ui';
import * as A from '../state/actions';
import { newPattern, openRack } from '../state/pattern';
import { showMixer } from '../state/mixView';
import { recent, recentLabels, refreshRecent } from '../state/recent';
import { baseName } from '../lib/format';
import { isCanvasLook } from '../ui/theme';
import { openSmartSession } from './SmartSession';
import { NOTE_NAMES } from '../lib/pitch';

import { closeStart, openStart, startClosed } from '../state/startScreen';
export { closeStart, openStart };
/** Whether the opening screen is showing now. */
export const startShown = () => isCanvasLook() && !startClosed() && !U.openingProject;

const TEMPOS: [number, string][] = [[80, 'lo-fi'], [90, 'boom bap'], [100, ''], [120, 'house'], [128, 'EDM'], [140, 'trap'], [160, 'drill']];
const C = { beat: '#e9876b', vox: '#e58fb3', mix: '#7eaedc' };

/** A soft waveform for a choice (drawn once; decoration, not audio). */
function Wave(props: { color: string; on: boolean }) {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const n = 110, pts: number[] = [];
  let e = 0;
  for (let i = 0; i < n; i++) {
    const syl = Math.max(0, Math.sin((i / n) * Math.PI * 9)) ** 2;
    const tgt = syl * (0.55 + rnd() * 0.45) + rnd() * 0.12;
    e = tgt > e ? e * 0.4 + tgt * 0.6 : e * 0.85 + tgt * 0.15;
    pts.push(Math.min(1, 0.06 + e));
  }
  const top = pts.map((v, i) => `${(i / (n - 1)) * 300},${35 - v * 32}`).join(' ');
  const bot = pts.map((v, i) => `${((n - 1 - i) / (n - 1)) * 300},${35 + pts[n - 1 - i] * 32}`).join(' ');
  return (
    <svg class="st-wave" viewBox="0 0 300 70" preserveAspectRatio="none" aria-hidden="true">
      <polygon points={top + ' ' + bot} fill={props.color} opacity={props.on ? 0.95 : 0.45} />
    </svg>
  );
}

export function StartScreen() {
  // every launch opens here (over the song that was reopened, with a way to carry on with it), and
  // so does every new song (Project › New calls openStart)
  const shown = startShown;
  onMount(() => void refreshRecent());
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && shown()) { e.stopPropagation(); closeStart(); } };
  onMount(() => window.addEventListener('keydown', key, true));
  onCleanup(() => window.removeEventListener('keydown', key, true));
  const [hover, setHover] = createSignal<'beat' | 'vox' | 'mix'>('vox');

  const go = (what: 'beat' | 'vox' | 'mix') => {
    closeStart();
    if (what === 'beat') {
      // a new song has no pattern yet: make one, then open the Channel Rack on it
      if (!S.project.patterns.length) newPattern();
      requestAnimationFrame(() => openRack());
    } else if (what === 'mix') showMixer();
    else {
      // nothing is armed (FL Studio): a take goes to the first free track, so a beat dropped on
      // Track 1 later is never recorded over or left sitting on an armed track
      showMixer();
      say('Press record (the red dot at the bottom) when you are ready: the take goes on the first free track');
    }
  };
  const setBpm = (b: number) => void commit([{ op: 'setBpm', bpm: b }], 'Tempo');
  const setKey = (root: number | null, minor: boolean) => void commit([{ op: 'setKey', key: root, scale: minor ? 2 : 1 }], 'Key');
  const root = () => S.project.key ?? null;
  const minor = () => (S.project.scale ?? 2) === 2;
  const list = () => recent().filter(r => r.exists).slice(0, 4);

  return (
    <Show when={shown()}>
      <div class="st-screen" role="dialog" aria-label="What are we making tonight?">
        <div class="st-head">
          <div class="st-mark">∞</div>
          <h1>What are we making tonight?</h1>
          <p>{Math.round(S.project.bpm)} bpm · {root() == null ? 'no key yet' : NOTE_NAMES[root()!] + (minor() ? ' minor' : ' major')} · pick one to start, or start empty</p>
        </div>
        <div class="st-choices">
          {([['beat', 'Make a beat', 'Channel Rack, pads, 808s and patterns'], ['vox', 'Record vocals', 'Takes go on the first free track'], ['mix', 'Mix & finish', 'Mixer, buses and effects']] as const).map(([id, title, sub]) => (
            <button type="button" class={['st-choice', { on: hover() === id }]} style={{ '--sc': C[id] }} onPointerEnter={() => setHover(id)} onFocus={() => setHover(id)} onClick={() => go(id)}>
              <Wave color={C[id]} on={hover() === id} />
              <b>{title}</b>
              <small>{sub}</small>
            </button>
          ))}
        </div>
        <div class="st-row">
          <span class="st-lab">Session DNA</span>
          <span class="st-sub">Tempo</span>
          <For each={TEMPOS}>{([b, name]) => (
            <button type="button" class={['st-chip', { on: Math.round(S.project.bpm) === b }]} title={name ? `${b} bpm · ${name}` : `${b} bpm`} onClick={() => setBpm(b)}>{b}</button>
          )}</For>
          <span class="st-sub">Key</span>
          <select class="st-sel" value={root() == null ? '' : String(root())} aria-label="Key"
            onChange={e => setKey(e.currentTarget.value === '' ? null : +e.currentTarget.value, minor())}>
            <option value="">none</option>
            <For each={NOTE_NAMES}>{(n, i) => <option value={String(i())}>{n}</option>}</For>
          </select>
          <button type="button" class={['st-chip', { on: minor() }]} disabled={root() == null} onClick={() => setKey(root(), true)}>minor</button>
          <button type="button" class={['st-chip', { on: !minor() }]} disabled={root() == null} onClick={() => setKey(root(), false)}>major</button>
          <button type="button" class="st-smart" onClick={() => { closeStart(); openSmartSession(); }}>✦ Smart Session: set up tracks, buses and effects</button>
        </div>
        <Show when={S.path}>
          <button type="button" class="st-continue" onClick={closeStart}>Continue <b>{baseName(S.path!)}</b> →</button>
        </Show>
        <div class="st-row st-recent">
          <span class="st-lab">Recent</span>
          <Show when={list().length} fallback={<span class="st-sub">Your saved songs show up here.</span>}>
            <For each={list()}>{(r, i) => (
              <button type="button" class="st-song" title={r.path} onClick={() => { closeStart(); void A.projectOpen(r.path); }}>
                <span class="st-bars" aria-hidden="true"><i /><i /><i /><i /><i /></span>
                <b>{recentLabels(list())[i()]}</b>
              </button>
            )}</For>
          </Show>
          <button type="button" class="st-empty" onClick={closeStart}>Start empty →</button>
        </div>
      </div>
    </Show>
  );
}
