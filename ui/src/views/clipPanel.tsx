// The audio clip's panel (template 22 · 3A): a double-click on a vocal or any audio clip in the
// Playlist. Its waveform with the fades, Level / Pitch / Fades knobs as sliders, and the quick
// jobs (reverse, normalize, tune, turn into MIDI, the full sample editor) one click away.
import { createMemo, For, Show } from 'solid-js';
import { CLIP_PITCH, type Clip, type Id } from '../api/types';
import { commit } from '../state/edit';
import { getClipPeaks } from '../state/peaks';
import { plain, S } from '../state/store';
import { closeMenu, openMenu, say } from '../state/ui';
import * as A from '../state/actions';
import { openAudioMidi } from '../state/audioMidi';

const ACC = '#2fd6b5';

function put(id: Id, patch: Partial<Clip>, label: string) {
  const c = S.project.clips.find(x => x.id === id); if (!c) return;
  void commit([{ op: 'putClips', clips: [{ ...plain(c), ...patch }] }], label);
}

function Slider(props: { label: string; min: number; max: number; step: number; value: () => number; text: (v: number) => string; set: (v: number) => void; color?: string }) {
  return (
    <label class="clp-sl" style={{ '--sc': props.color ?? ACC }}>
      <span class="clp-sl-l">{props.label}</span>
      <input type="range" min={props.min} max={props.max} step={props.step} value={props.value()}
        onDblClick={e => { e.preventDefault(); props.set(props.min < 0 ? 0 : props.min); }}
        onChange={e => props.set(+e.currentTarget.value)} />
      <b>{props.text(props.value())}</b>
    </label>
  );
}

function ClipPanel(props: { id: Id }) {
  const c = () => S.project.clips.find(x => x.id === props.id);
  const src = () => { const cl = c(); return cl ? S.project.sources.find(s => s.id === cl.ref) : undefined; };
  const bars = createMemo(() => {
    const cl = c(); if (!cl) return [] as number[];
    const pk = getClipPeaks(cl); if (!pk || !pk.length) return [];
    const n = 120, out: number[] = [], per = Math.max(1, Math.floor(pk.length / n));
    for (let i = 0; i < n; i++) {
      let m = 0;
      for (let j = i * per; j < Math.min(pk.length, (i + 1) * per); j++) m = Math.max(m, Math.abs(pk[j]));
      out.push(m);
    }
    const top = Math.max(1e-6, ...out);
    return out.map(v => v / top);
  });
  const beats = (b: number) => b ? (b * 60000 / Math.max(1, S.project.bpm)).toFixed(0) + ' ms' : 'off';
  return (
    <Show when={c()}>{cl => (
      <div class="clp">
        <div class="clp-hd">
          <span class="clp-sw" />
          <span class="clp-tx"><b>{src()?.name ?? 'Audio clip'}</b><small>{(src()?.dur ?? 0).toFixed(1)} s{cl().insert != null ? ' · insert ' + cl().insert : ''}</small></span>
          <button type="button" class="clp-chip" onClick={() => { closeMenu(); A.openEditor(props.id); }}>Edit in sample editor ↗</button>
        </div>
        <svg class="clp-wave" viewBox="0 0 240 64" preserveAspectRatio="none" aria-hidden="true">
          <For each={bars()}>{(v, i) => <rect x={i() * 2} y={32 - v * 30} width="1.4" height={Math.max(1, v * 60)} fill={ACC} opacity={cl().muted ? 0.35 : 0.9} />}</For>
          <Show when={cl().fadeIn > 0}><path d={`M0 64 L${Math.min(240, cl().fadeIn / Math.max(1e-6, cl().len) * 240)} 0`} stroke="#ffffff88" fill="none" /></Show>
          <Show when={cl().fadeOut > 0}><path d={`M240 64 L${240 - Math.min(240, cl().fadeOut / Math.max(1e-6, cl().len) * 240)} 0`} stroke="#ffffff88" fill="none" /></Show>
        </svg>
        <div class="clp-secs">
          <div class="clp-sec"><span class="clp-h">LEVEL</span>
            <Slider label="Gain" min={-24} max={12} step={0.1} value={() => cl().gain} text={v => (v > 0 ? '+' : '') + v.toFixed(1) + ' dB'} set={v => put(props.id, { gain: v }, 'Clip gain')} />
            <Slider label="Pan" min={-1} max={1} step={0.01} value={() => cl().pan} text={v => Math.abs(v) < 0.005 ? 'C' : Math.round(Math.abs(v) * 100) + (v < 0 ? ' L' : ' R')} set={v => put(props.id, { pan: v }, 'Clip pan')} />
          </div>
          <div class="clp-sec"><span class="clp-h" style={{ color: '#b48cff' }}>PITCH</span>
            <Slider label="Semitones" color="#b48cff" min={-CLIP_PITCH} max={CLIP_PITCH} step={0.01} value={() => cl().pitch ?? 0} text={v => (v > 0 ? '+' : '') + v.toFixed(2)} set={v => put(props.id, { pitch: v }, 'Clip pitch')} />
          </div>
          <div class="clp-sec"><span class="clp-h" style={{ color: '#f29b38' }}>FADES</span>
            <Slider label="In" color="#f29b38" min={0} max={Math.max(0.01, cl().len / 2)} step={0.005} value={() => cl().fadeIn} text={beats} set={v => put(props.id, { fadeIn: v }, 'Fade in')} />
            <Slider label="Out" color="#f29b38" min={0} max={Math.max(0.01, cl().len / 2)} step={0.005} value={() => cl().fadeOut} text={beats} set={v => put(props.id, { fadeOut: v }, 'Fade out')} />
          </div>
        </div>
        <div class="clp-chips">
          <button type="button" class={['clp-chip', { on: cl().rev }]} onClick={() => put(props.id, { rev: !cl().rev }, 'Reverse')}>Reverse</button>
          <button type="button" class={['clp-chip', { on: cl().norm }]} onClick={() => put(props.id, { norm: !cl().norm }, 'Normalize')}>Normalize</button>
          <button type="button" class="clp-chip" style={{ '--cc': '#b48cff' }} onClick={() => { closeMenu(); A.openPitchEditor(props.id); }}>Tune (pitch editor)</button>
          <button type="button" class="clp-chip" style={{ '--cc': '#e070d0' }} onClick={() => { closeMenu(); openAudioMidi(props.id); }}>Turn into MIDI</button>
          <button type="button" class={['clp-chip', { on: cl().muted }]} onClick={() => { put(props.id, { muted: !cl().muted }, 'Mute clip'); say(cl().muted ? 'Clip on' : 'Clip muted'); }}>Mute</button>
        </div>
      </div>
    )}</Show>
  );
}

/** Opens the clip panel at (x, y). The full sample editor is one button away on it. */
export function openClipPanel(id: Id, x: number, y: number) {
  if (!S.project.clips.some(c => c.id === id && c.kind === 'audio')) return;
  openMenu(x, y, [{ t: 'el', el: () => <ClipPanel id={id} /> }], 420, 'clpmenu');
}
