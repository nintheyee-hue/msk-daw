// 808 tuner: hears the note an 808 / bass sample really plays (engine `bass_pitch`, down to
// 25 Hz), shows it next to the song key and sets the sampler's Transpose and Fine in one click
// (one undo step). Steps-only 808s go to the key's home note; melodic ones play true pitch.
import { Show } from 'solid-js';
import { createSignal, onMount } from '../lib/reactive';
import { be } from '../api/backend';
import type { Channel, Id } from '../api/types';
import { aimFor, noteText, plan } from '../lib/tune808';
import { commit } from '../state/edit';
import { audition, chanById, chanOp } from '../state/pattern';
import { keyName, songKey } from '../state/songKey';
import { plain, S } from '../state/store';
import { openMenu, say, setU } from '../state/ui';

type Sampled = Extract<Channel, { kind: 'sample' }>;

function Tune808Panel(props: { id: Id }) {
  const ch = () => { const c = chanById(props.id); return c && c.kind === 'sample' ? (c as Sampled) : null; };
  type Heard = Awaited<ReturnType<ReturnType<typeof be>['sourceBassPitch']>>;
  const [heard, setHeard] = createSignal<Heard>(null);
  const [loading, setLoading] = createSignal(true);
  onMount(() => {
    const c = ch();
    if (!c) { setLoading(false); return; }
    be().sourceBassPitch(c.source).then(h => setHeard(h), () => setHeard(null)).finally(() => setLoading(false));
  });
  const key = songKey();
  const pitches = () => S.project.patterns.flatMap(p => p.notes.filter(n => n.ch === props.id && !n.muted).map(n => n.p ?? ch()!.root));
  const tp = () => {
    const c = ch(), h = heard();
    return c && h ? plan(h.midi, c.root, c.sampler.semi, c.sampler.fine, key.root, aimFor(pitches(), c.root)) : null;
  };
  const apply = () => {
    const c = ch(), p = tp(); if (!c || !p) return;
    void commit([chanOp(c, { sampler: { ...plain(c.sampler), semi: p.semi, fine: p.fine } })], '808 tuner');
    say(`${c.name} tuned: Transpose ${p.semi > 0 ? '+' : ''}${p.semi}, Fine ${p.fine > 0 ? '+' : ''}${p.fine} c`);
    audition(c.id, p.target, 0.8, true);
  };
  const inTune = () => Math.abs(tp()?.offCents ?? 999) < 5;
  return (
    <div class="inf-prod inf-t808">
      <div class="inf-prod-top">
        <div><div class="inf-prod-lbl">808 tuner</div><div class="inf-prod-sub">{ch()?.name ?? 'Channel'}</div></div>
      </div>
      <Show when={!loading()} fallback={<div class="inf-t808-msg">Listening to the 808…</div>}>
        <Show when={heard() && tp()} fallback={<div class="inf-t808-msg">No clear note found in this sample. It may be a noise, a kick without a tone or too short.</div>}>
          <div class="inf-t808-row">
            <div class="inf-t808-box"><small>808 plays</small><b class={{ off: !inTune() }}>{noteText(heard()!.midi + ch()!.sampler.semi + ch()!.sampler.fine / 100)}</b><small>{Math.round(heard()!.hz * 10) / 10} Hz raw{heard()!.confidence < 0.6 ? ' · unsure' : ''}</small></div>
            <span class="inf-t808-arrow">→</span>
            <div class="inf-t808-box"><small>{tp()!.aim === 'home' ? 'Song key' : 'Your notes'}</small><b class="gold">{tp()!.aim === 'home' ? (key.from === 'none' ? 'C (no key set)' : keyName(key)) : 'True pitch'}</b><small>{tp()!.aim === 'home' ? 'steps play its home note' : 'every note plays as written'}</small></div>
            <span style={{ flex: 1 }} />
            <button type="button" class="inf-prod-btn gold" onClick={apply}>{inTune() ? '✓ In tune' : 'TUNE IT'}</button>
          </div>
          <div class="inf-prod-note">{inTune() ? 'Already in tune. Ctrl+Click the channel to hear it.' : `Off by ${Math.abs(tp()!.offCents)} cents. Sets Transpose ${tp()!.semi > 0 ? '+' : ''}${tp()!.semi} and Fine ${tp()!.fine > 0 ? '+' : ''}${tp()!.fine} c. Ctrl+Z undoes it.`}</div>
        </Show>
      </Show>
    </div>
  );
}

/** Opens the 808 tuner for a sample channel. */
export function openTune808(c: Channel) {
  if (c.kind !== 'sample') { say('The 808 tuner works on sample channels'); return; }
  setU('menu', null);
  setTimeout(() => openMenu(Math.max(16, innerWidth / 2 - 280), 110, [{ t: 'el', el: () => <Tune808Panel id={c.id} /> }], 520, 'inf-prodmenu'), 0);
}
