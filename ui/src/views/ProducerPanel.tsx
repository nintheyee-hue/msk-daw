// Infinite Producer: type what you want ("dark trap, 140, F minor, bouncy hats with rolls, sliding
// 808") and it writes drums, an 808 or bass, chords and a melody, each on its own channel and
// pattern, placed in the Playlist — one undo step. "Hear it" (audio in, MIDI out) comes next.
import { For, Show } from 'solid-js';
import { createSignal } from '../lib/reactive';
import { buildIdea, keyLabel, parseIdea, type Part } from '../lib/producer';
import { addProducerParts } from '../state/pattern';
import { S } from '../state/store';
import { openMenu, say, setU } from '../state/ui';

const [text, setText] = createSignal('dark trap, 140, F minor, bouncy hats with rolls, sliding 808');
const [seed, setSeed] = createSignal(1 + Math.floor(Math.random() * 1e6));
const [off, setOff] = createSignal<Record<string, boolean>>({});
const [busy, setBusy] = createSignal(false);
const [tab, setTab] = createSignal<'ask' | 'hear'>('ask');

/** A part drawn small: drums as rows of hits, the others as notes by pitch. */
function MiniRoll(props: { part: Part; bars: number }) {
  const W = 330, H = 40, steps = () => props.bars * 16;
  const shapes = () => {
    const p = props.part, x = (s: number) => 2 + (s / steps()) * (W - 4);
    if (p.id === 'drums') {
      const row: Record<string, number> = { open: 4, hat: 13, snare: 22, kick: 31 };
      return p.notes.map(n => ({ x: x(n.step), y: row[n.part] ?? 31, w: Math.max(3, (n.len / steps()) * (W - 4) - 1), h: 5, slide: false }));
    }
    const ps = p.notes.map(n => n.p ?? 60), lo = Math.min(...ps), hi = Math.max(...ps), span = Math.max(1, hi - lo);
    return p.notes.map(n => ({ x: x(n.step), y: 3 + (1 - ((n.p ?? 60) - lo) / span) * (H - 10), w: Math.max(3, (n.len / steps()) * (W - 4) - 1), h: 4, slide: !!n.slide }));
  };
  return (
    <svg class="inf-prod-mini" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <For each={Array.from({ length: props.bars + 1 }, (_, b) => b)}>{b => <line x1={2 + (b / props.bars) * (W - 4)} x2={2 + (b / props.bars) * (W - 4)} y1="0" y2={H} stroke="rgba(255,255,255,0.08)" />}</For>
      <For each={shapes()}>{s => <rect x={s.x} y={s.y} width={s.w} height={s.h} rx="2" fill={s.slide ? '#f6d9a2' : '#e9b872'} opacity={s.slide ? 0.7 : 1} />}</For>
    </svg>
  );
}

function ProducerPanel() {
  const idea = () => parseIdea(text());
  const parts = () => buildIdea(idea(), seed());
  const chosen = () => parts().filter(p => !off()[p.id]);
  const add = async () => {
    if (busy()) return;
    const i = idea(), ps = chosen();
    if (!ps.length) { say('Tick at least one part'); return; }
    setBusy(true);
    try {
      const label = [i.mood ?? '', i.heard[0]].filter(Boolean).join(' ').toLowerCase();
      const n = await addProducerParts(ps, { bpm: i.bpm, key: i.key, minor: i.minor, bars: i.bars, label, song: S.project.clips.length === 0 });
      if (n) { say(`Infinite Producer: ${n} pattern${n === 1 ? '' : 's'} added (${keyLabel(i.key, i.minor, i.sharp)}, ${i.bpm} BPM)`); setU('menu', null); }
      else say('Infinite Producer: nothing could be added');
    } finally { setBusy(false); }
  };
  return (
    <div class="inf-prod">
      <div class="inf-prod-top">
        <div><div class="inf-prod-lbl">Infinite Producer</div><div class="inf-prod-sub">{tab() === 'ask' ? 'New idea' : 'Audio to MIDI'}</div></div>
        <div class="inf-prod-tabs">
          <button type="button" class={{ on: tab() === 'hear' }} onClick={() => setTab('hear')}>Hear it</button>
          <button type="button" class={{ on: tab() === 'ask' }} onClick={() => setTab('ask')}>Ask it</button>
        </div>
      </div>
      <Show when={tab() === 'ask'} fallback={
        <div class="inf-prod-soon">
          <b>Hear it is coming in the next update.</b>
          <span>Drop a song, a loop or a hum and get melody, 808, drums and chords as patterns. Until then: right-click an audio clip in the Playlist → Convert to MIDI.</span>
        </div>
      }>
        <textarea class="inf-prod-ask" rows={2} spellcheck={false} value={text()} placeholder="dark trap, 140, F minor, bouncy hats with rolls, sliding 808"
          onInput={e => setText(e.currentTarget.value)} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void add(); }} />
        <div class="inf-prod-chips"><For each={idea().heard}>{h => <span>{h}</span>}</For></div>
        <div class="inf-prod-parts">
          <For each={parts()}>{p => (
            <label class={['inf-prod-part', { off: !!off()[p.id] }]}>
              <input type="checkbox" checked={!off()[p.id]} onChange={e => setOff(o => ({ ...o, [p.id]: !e.currentTarget.checked }))} />
              <span class="inf-prod-name">{p.name}<small>{p.detail}</small></span>
              <MiniRoll part={p} bars={idea().bars} />
              <span class="inf-prod-snd">{p.sounds.length > 1 ? 'Kit' : (p.sounds[0].synth ?? p.sounds[0].name)}</span>
            </label>
          )}</For>
        </div>
        <div class="inf-prod-foot">
          <button type="button" class="inf-prod-btn" onClick={() => setSeed(s => s + 7919)}>↻ Another one</button>
          <button type="button" class="inf-prod-btn gold" disabled={busy()} onClick={() => void add()}>{busy() ? 'Adding…' : 'ADD TO SONG'}</button>
        </div>
        <div class="inf-prod-note">{S.project.clips.length === 0 ? 'Empty song: its tempo and key will be set too.' : 'Adds at the song position, on free tracks. Ctrl+Z takes it all back.'}</div>
      </Show>
    </div>
  );
}

/** Opens the Infinite Producer card, centred near the top of the window. */
export function openProducer() {
  openMenu(Math.max(16, innerWidth / 2 - 330), 90, [{ t: 'el', el: () => <ProducerPanel /> }], 560, 'inf-prodmenu');
}
