// Smart Session (Infinite Canvas look): pick a starting point and the song is set up for it in one
// undo step: track names and colours, each track on its own insert, buses (a vocal or drum bus with
// its effects, a reverb and a delay return wired as sends), tempo and the Session DNA genre.
// Works on the first tracks and inserts of the song; Ctrl+Z puts everything back.
import { For, Show } from 'solid-js';
import { Portal } from '@solidjs/web';
import { createSignal } from '../lib/reactive';
import { commit } from '../state/edit';
import { allocId, plain, S } from '../state/store';
import { say } from '../state/ui';
import { modal } from '../ui/modal';
import { newFx } from '../lib/presets';
import { VOL_UNITY, type AnyBuiltinKind, type Insert, type Op, type SessionDna } from '../api/types';

interface Bus { name: string; color: string; fx: AnyBuiltinKind[] }
interface Preset {
  id: string; name: string; blurb: string; genre: string; bpm: number;
  tracks: { name: string; color: string; toBus?: boolean; verb?: number; delay?: number }[];
  /** the group bus the marked tracks feed (vocal or drum bus) */
  bus?: Bus;
  /** reverb and delay returns the bus (or the tracks) send to */
  verb?: boolean; delay?: boolean;
}

const C = { coral: '#e9876b', gold: '#e9b872', sage: '#8cc9a6', sky: '#7eaedc', lilac: '#a99ae0', rose: '#e58fb3', sand: '#c9b08e', teal: '#58b8b0' };

const PRESETS: Preset[] = [
  { id: 'trapvox', name: 'Trap vocal session', blurb: 'beat, lead, doubles, harmonies, ad-libs → vocal bus, reverb and delay', genre: 'Trap', bpm: 140,
    tracks: [{ name: 'Beat', color: C.gold }, { name: 'Lead vocal', color: C.rose, toBus: true }, { name: 'Doubles', color: C.lilac, toBus: true },
      { name: 'Harmonies', color: C.sky, toBus: true }, { name: 'Ad-libs', color: C.sage, toBus: true }],
    bus: { name: 'Vocal bus', color: C.rose, fx: ['tune', 'eq', 'comp', 'deess'] }, verb: true, delay: true },
  { id: 'rnb', name: 'R&B vocal stack', blurb: 'beat, lead, high and low harmonies, BGVs, ad-libs → vocal bus, lush reverb', genre: 'R&B', bpm: 90,
    tracks: [{ name: 'Beat', color: C.gold }, { name: 'Lead vocal', color: C.rose, toBus: true }, { name: 'Harmony high', color: C.lilac, toBus: true },
      { name: 'Harmony low', color: C.sky, toBus: true }, { name: 'BGVs', color: C.teal, toBus: true }, { name: 'Ad-libs', color: C.sage, toBus: true }],
    bus: { name: 'Vocal bus', color: C.rose, fx: ['eq', 'comp', 'deess'] }, verb: true, delay: true },
  { id: 'drill', name: 'Drill beat', blurb: 'drums, 808, melody, perc, FX → drum bus', genre: 'Drill', bpm: 142,
    tracks: [{ name: 'Drums', color: C.coral, toBus: true }, { name: '808', color: C.gold }, { name: 'Melody', color: C.lilac },
      { name: 'Perc', color: C.sand, toBus: true }, { name: 'FX', color: C.teal }],
    bus: { name: 'Drum bus', color: C.coral, fx: ['comp', 'eq'] }, verb: true },
  { id: 'beat', name: 'Beat only', blurb: 'drums, 808, melody, hats, perc, FX', genre: 'Hip-hop', bpm: 140,
    tracks: [{ name: 'Drums', color: C.coral }, { name: '808', color: C.gold }, { name: 'Melody', color: C.lilac },
      { name: 'Hats', color: C.sky }, { name: 'Perc', color: C.sand }, { name: 'FX', color: C.teal }] },
  { id: 'voice', name: 'Podcast / voice', blurb: 'two mics → voice bus with a clean chain', genre: 'Podcast', bpm: 0,
    tracks: [{ name: 'Host', color: C.sky, toBus: true }, { name: 'Guest', color: C.sage, toBus: true }],
    bus: { name: 'Voice bus', color: C.sky, fx: ['denoise', 'eq', 'comp', 'deess'] } },
];

/** The ops that set the song up as `pr`. Null when the song has too few tracks. */
export function smartOps(pr: Preset): Op[] | null {
  const p = S.project, cat = S.catalog;
  if (!cat || p.tracks.length < pr.tracks.length) return null;
  const ops: Op[] = [];
  const inserts = p.inserts.filter(m => m.id !== 0).map(m => plain(m));
  let next = 0;
  const fresh = (): Insert => ({ id: allocId(), name: '', color: '#8b93a1', vol: VOL_UNITY, pan: 0, muted: false, solo: false, fx: [] });
  /** the next existing insert (beyond the ones taken), or a new one: each set-up track gets its own */
  const take = (): Insert => inserts[next++] ?? fresh();
  const fxOps = (m: Insert, kinds: AnyBuiltinKind[]) => kinds.filter(k => cat.types[k]).forEach(k => ops.push({ op: 'putFx', insertId: m.id, fx: newFx(cat, allocId(), k, p.bpm) }));
  // the tracks' own inserts are the song's first inserts (track 1 → insert 1 …)
  const own = pr.tracks.map(() => take());
  // the returns and the bus are new inserts: the inserts other tracks play into are left alone
  const verb = pr.verb ? fresh() : null, delay = pr.delay ? fresh() : null, bus = pr.bus ? fresh() : null;
  if (verb) { ops.push({ op: 'putInsert', insert: { ...verb, name: 'Reverb', color: C.teal, master: true, sends: [] } }); if (!verb.fx.length) fxOps(verb, ['ireverb' in cat.types ? 'ireverb' : 'reverb']); }
  if (delay) { ops.push({ op: 'putInsert', insert: { ...delay, name: 'Delay', color: C.teal, master: true, sends: [] } }); if (!delay.fx.length) fxOps(delay, ['delay']); }
  if (bus && pr.bus) {
    const sends = [...(verb ? [{ to: verb.id, gain: 0.25 }] : []), ...(delay ? [{ to: delay.id, gain: 0.15 }] : [])];
    ops.push({ op: 'putInsert', insert: { ...bus, name: pr.bus.name, color: pr.bus.color, master: true, sends } });
    if (!bus.fx.length) fxOps(bus, pr.bus.fx);
  }
  pr.tracks.forEach((tr, i) => {
    const m = own[i], toBus = !!(tr.toBus && bus);
    const sends = toBus ? [{ to: bus!.id, gain: 1 }] : verb && !bus ? [{ to: verb.id, gain: 0.15 }] : [];
    ops.push({ op: 'putInsert', insert: { ...m, name: tr.name, color: tr.color, master: !toBus, sends } });
    ops.push({ op: 'putTrack', track: { ...plain(p.tracks[i]), name: tr.name, color: tr.color, insert: m.id } });
  });
  if (pr.bpm) ops.push({ op: 'setBpm', bpm: pr.bpm });
  const dna: SessionDna = { ...(p.dna ?? {}), genre: pr.genre };
  ops.push({ op: 'setDna', dna });
  return ops;
}

const [open, setOpen] = createSignal(false);
export const openSmartSession = () => setOpen(true);

export function SmartSession() {
  const [pick, setPick] = createSignal(PRESETS[0].id);
  const pr = () => PRESETS.find(x => x.id === pick())!;
  const create = () => {
    const ops = smartOps(pr());
    if (!ops) { say('This song needs at least ' + pr().tracks.length + ' tracks for that setup'); return; }
    void commit(ops, 'Smart Session');
    say(pr().name + ' is set up: ' + pr().tracks.length + ' tracks' + (pr().bus ? ', ' + pr().bus!.name : '') + (pr().verb ? ', reverb' : '') + (pr().delay ? ', delay' : '') + ' (Ctrl+Z undoes it)');
    setOpen(false);
  };
  return (
    <Show when={open()}>
      <Portal mount={document.body}>
        <div class="dna-back" style={{ background: 'rgba(0,0,0,.45)' }} onPointerDown={() => setOpen(false)} />
        <div class="ss-pop" role="dialog" aria-label="Smart Session" ref={el => modal(el, { close: () => setOpen(false) })}>
          <div class="ss-head"><b>✦ Smart Session</b><span>pick a starting point, everything gets wired for you</span><button type="button" class="ss-x" onClick={() => setOpen(false)}>✕</button></div>
          <div class="ss-body">
            <div class="ss-list">
              <For each={PRESETS}>{x => (
                <button type="button" class={['ss-item', { on: pick() === x.id }]} onClick={() => setPick(x.id)}><b>{x.name}</b><small>{x.blurb}</small></button>
              )}</For>
            </div>
            <div class="ss-prev">
              <div class="tv-lab">Tracks it sets up</div>
              <For each={pr().tracks}>{(tr, i) => (
                <div class="ss-row"><i style={{ background: tr.color }} /><span>{i() + 1}. {tr.name}</span><em>{tr.toBus && pr().bus ? '→ ' + pr().bus!.name : '→ Master'}</em></div>
              )}</For>
              <div class="tv-lab" style={{ 'margin-top': '14px' }}>Routing and effects</div>
              <Show when={pr().bus}>{b => <div class="ss-row"><i style={{ background: b().color }} /><span>{b().name}</span><em>{b().fx.join(' · ')}</em></div>}</Show>
              <Show when={pr().verb}><div class="ss-row"><i style={{ background: C.teal }} /><span>Reverb return</span><em>send {pr().bus ? '25%' : '15%'}</em></div></Show>
              <Show when={pr().delay}><div class="ss-row"><i style={{ background: C.teal }} /><span>Delay return</span><em>send 15%</em></div></Show>
              <div class="ss-dna">Session DNA: {pr().genre}{pr().bpm ? ' · ' + pr().bpm + ' bpm' : ''} · uses the first {pr().tracks.length} tracks and inserts · Ctrl+Z undoes it</div>
            </div>
          </div>
          <div class="ss-foot"><button type="button" class="dna-ghost" onClick={() => setOpen(false)}>Cancel</button><button type="button" class="dna-save" onClick={create}>Create session</button></div>
        </div>
      </Portal>
    </Show>
  );
}
