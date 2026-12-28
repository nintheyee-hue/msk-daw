// Vocal Suite (Infinite Canvas look): a whole vocal chain on one mixer insert, as eight rings with
// one knob each — Tune, EQ (air), Comp, De-ess, Double, Delay, Reverb, Limit. Pick a sound (Trap
// lead, R&B, Drill…) and the chain is built from the app's own effects in one undo step; drag a
// ring up/down (or scroll on it) to set how much, click its name to switch it on/off, double-click
// to open the full effect. A / B keeps two versions of the chain to compare.
// The rings are ordinary effects on the insert: the Mixer shows and edits them too.
import { createMemo, For, Show } from 'solid-js';
import { Portal } from '@solidjs/web';
import { createSignal } from '../lib/reactive';
import { commit, Gesture } from '../state/edit';
import { allocId, plain, S } from '../state/store';
import { say } from '../state/ui';
import { modal } from '../ui/modal';
import * as A from '../state/actions';
import { newFx } from '../lib/presets';
import type { AnyBuiltinKind, EqBand, Fx, Id, Insert, Op } from '../api/types';

const clamp = (v: number) => Math.max(0, Math.min(1, v));
const r1 = (v: number) => Math.round(v * 10) / 10;
const NOTE = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

interface Step {
  kind: AnyBuiltinKind; name: string; color: string;
  /** the one knob: 0..1 → the effect's settings */
  set: (f: Fx, a: number) => Fx;
  /** the knob read back from the effect */
  get: (f: Fx) => number;
  text: (f: Fx) => string;
}
const P = (f: Fx, k: string, d = 0) => f.params[k] ?? d;
const withP = (f: Fx, ps: Record<string, number>): Fx => ({ ...f, preset: null, params: { ...f.params, ...ps } });
const band = (type: EqBand['type'], fq: number, g: number, q: number): EqBand => ({ on: true, type, f: fq, g, q, slope: 12, place: 'stereo' });

const STEPS: Step[] = [
  { kind: 'tune', name: 'Tune', color: '#e58fb3',
    set: (f, a) => {
      const key = S.project.key;
      return withP(f, { retune: Math.round(400 * (1 - a) ** 2), key: key ?? 0, scale: key == null ? 0 : (S.project.scale ?? 2) === 1 ? 1 : 2, humanize: Math.round((1 - a) * 30) });
    },
    get: f => 1 - Math.sqrt(clamp(P(f, 'retune', 20) / 400)),
    text: f => { const k = S.project.key; return (k == null ? 'any note' : NOTE[k] + ((S.project.scale ?? 2) === 1 ? '' : 'm')) + ' · ' + (P(f, 'retune', 20) <= 5 ? 'hard' : Math.round(P(f, 'retune', 20)) + ' ms'); } },
  { kind: 'eq', name: 'EQ', color: '#7eaedc',
    set: (f, a) => ({ ...f, preset: null, bands: [band('lowcut', 90, 0, 0.71), band('peak', 300, r1(-3 * a), 1), band('peak', 3200, r1(1.5 * a), 0.9), band('highshelf', 10000, r1(6 * a), 0.71)] }),
    get: f => clamp((f.bands?.find(b => b.type === 'highshelf')?.g ?? 0) / 6),
    text: f => 'air +' + r1(f.bands?.find(b => b.type === 'highshelf')?.g ?? 0) + ' dB' },
  { kind: 'comp', name: 'Comp', color: '#e9b872',
    set: (f, a) => withP(f, { thr: r1(-6 - 30 * a), ratio: r1(2 + 6 * a), att: 5, rel: 120, gain: r1(9 * a) }),
    get: f => clamp((-6 - P(f, 'thr', -18)) / 30),
    text: f => r1(P(f, 'thr', -18)) + ' dB · ' + r1(P(f, 'ratio', 4)) + ':1' },
  { kind: 'deess', name: 'De-ess', color: '#8cc9a6',
    set: (f, a) => withP(f, { range: r1(2 + 12 * a), thr: r1(-20 - 20 * a), freq: 6500 }),
    get: f => clamp((P(f, 'range', 8) - 2) / 12),
    text: f => '−' + r1(P(f, 'range', 8)) + ' dB at ' + r1(P(f, 'freq', 6000) / 1000) + 'k' },
  { kind: 'chorus', name: 'Double', color: '#a99ae0',
    set: (f, a) => withP(f, { mix: Math.round(60 * a), depth: 30, delay: 18, width: 160 }),
    get: f => clamp(P(f, 'mix', 50) / 60),
    text: f => Math.round(P(f, 'mix', 50)) + '% wide' },
  { kind: 'delay', name: 'Delay', color: '#58b8b0',
    set: (f, a) => withP(f, { mix: Math.round(40 * a), fb: Math.round(20 + 30 * a) }),
    get: f => clamp(P(f, 'mix', 25) / 40),
    text: f => Math.round(P(f, 'mix', 25)) + '% · ' + Math.round(P(f, 'fb', 35)) + '% repeats' },
  { kind: 'reverb', name: 'Reverb', color: '#c9b08e',
    set: (f, a) => withP(f, { mix: Math.round(35 * a), lo: 250, pre: 30 }),
    get: f => clamp(P(f, 'mix', 15) / 35),
    text: f => Math.round(P(f, 'mix', 15)) + '% wet' },
  { kind: 'limit', name: 'Limit', color: '#e9876b',
    set: (f, a) => withP(f, { gain: r1(10 * a), ceil: -1 }),
    get: f => clamp(P(f, 'gain', 0) / 10),
    text: f => '+' + r1(P(f, 'gain', 0)) + ' dB · ceiling ' + r1(P(f, 'ceil', -1)) },
];
const SUITE = new Set<string>(STEPS.map(s => s.kind));

// one amount per step, in STEPS order; null = off
const SOUNDS: { name: string; blurb: string; a: (number | null)[] }[] = [
  { name: 'Trap lead · bright', blurb: 'hard tune, airy, upfront', a: [0.9, 0.7, 0.6, 0.5, 0.35, 0.3, 0.25, 0.5] },
  { name: 'Trap lead · dark', blurb: 'hard tune, warm, a bit more space', a: [0.85, 0.25, 0.65, 0.35, 0.25, 0.35, 0.3, 0.5] },
  { name: 'Melodic / auto-tune', blurb: 'the robot snap, wide and wet', a: [1, 0.6, 0.55, 0.45, 0.4, 0.45, 0.45, 0.45] },
  { name: 'R&B smooth', blurb: 'gentle tune, silky, big room', a: [0.55, 0.5, 0.45, 0.45, 0.3, 0.25, 0.55, 0.35] },
  { name: 'Drill', blurb: 'punchy and dry, short echo', a: [0.75, 0.45, 0.75, 0.4, null, 0.4, 0.15, 0.6] },
  { name: 'Ad-libs', blurb: 'wide, echoed, sits behind the lead', a: [0.9, 0.7, 0.6, 0.5, 0.5, 0.55, 0.45, 0.5] },
  { name: 'Natural', blurb: 'light touch, sounds like you', a: [0.3, 0.35, 0.35, 0.35, null, null, 0.3, 0.25] },
  { name: 'Podcast / talk', blurb: 'clear and even, no effects', a: [null, 0.4, 0.55, 0.5, null, null, null, 0.45] },
];

const [open, setOpen] = createSignal(false);
const [target, setTarget] = createSignal<Id | null>(null);
const [sound, setSound] = createSignal<string | null>(null);
/** A / B: two versions of the suite's effects per insert (the one not playing is kept here) */
const slots = new Map<Id, { cur: 'A' | 'B'; other: Fx[] | null }>();
const [abTick, setAbTick] = createSignal(0);

/** The insert the suite works on when none is given: the selected one, else an armed one, else the
 *  insert of an armed track. */
function guessInsert(): Id | null {
  const p = S.project;
  const sel = A.selectedInserts()[0];
  if (sel && sel !== 0) return sel;
  const armed = p.inserts.find(m => m.id !== 0 && m.arm); if (armed) return armed.id;
  const t = p.tracks.find(x => x.arm && x.insert !== 0); if (t) return t.insert;
  const named = p.inserts.find(m => m.id !== 0 && /vo(x|cal)|lead|verse|hook/i.test(m.name)); if (named) return named.id;
  return p.inserts.find(m => m.id !== 0)?.id ?? null;
}
export function openVocalSuite(insertId?: Id) {
  setTarget(insertId != null && insertId !== 0 ? insertId : guessInsert());
  setSound(null);
  setOpen(true);
}
export const closeVocalSuite = () => setOpen(false);

export function VocalSuite() {
  const ins = createMemo(() => S.project.inserts.find(m => m.id === target()) ?? null);
  const fxOf = (m: Insert | null, kind: string) => m?.fx.find(f => f.type === kind) ?? null;
  const insName = (m: Insert) => m.name || 'Insert ' + S.project.inserts.indexOf(m);

  const applySound = (i: number) => {
    const m = ins(), cat = S.catalog; if (!m || !cat) return;
    const ops: Op[] = [];
    STEPS.forEach((s, k) => {
      const a = SOUNDS[i].a[k], cur = fxOf(m, s.kind);
      if (a == null) { if (cur && !cur.bypass) ops.push({ op: 'putFx', insertId: m.id, fx: { ...plain(cur), bypass: true } }); return; }
      if (!cat.types[s.kind]) return;
      const base = cur ? plain(cur) : newFx(cat, allocId(), s.kind, S.project.bpm);
      ops.push({ op: 'putFx', insertId: m.id, fx: { ...s.set(base, a), bypass: false } });
    });
    void commit(ops, 'Vocal Suite: ' + SOUNDS[i].name);
    setSound(SOUNDS[i].name);
    say(insName(m) + ' · ' + SOUNDS[i].name);
  };
  const toggleStep = (s: Step) => {
    const m = ins(), cat = S.catalog; if (!m || !cat) return;
    const cur = fxOf(m, s.kind);
    if (cur) { A.toggleBypass(cur.id); return; }
    if (!cat.types[s.kind]) return;
    void commit([{ op: 'putFx', insertId: m.id, fx: s.set(newFx(cat, allocId(), s.kind, S.project.bpm), 0.5) }], 'Vocal Suite: add ' + s.name);
  };
  /** drag up/down (or scroll) on a ring: one undo step per drag */
  const ringDown = (e: PointerEvent, s: Step) => {
    const m = ins(), f = fxOf(m, s.kind); if (!m || !f || e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget as Element; el.setPointerCapture?.(e.pointerId);
    const y0 = e.clientY, a0 = s.get(f), g = new Gesture('Vocal Suite: ' + s.name);
    const move = (ev: PointerEvent) => {
      const cur = fxOf(ins(), s.kind); if (!cur) return;
      const a = clamp(a0 + (y0 - ev.clientY) / (ev.shiftKey ? 600 : 150));
      g.update([{ op: 'putFx', insertId: m.id, fx: { ...s.set(plain(cur), a), bypass: false } }]);
    };
    const up = () => { el.removeEventListener('pointermove', move as EventListener); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); g.end(); };
    el.addEventListener('pointermove', move as EventListener); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  };
  const ringWheel = (e: WheelEvent, s: Step) => {
    const m = ins(), f = fxOf(m, s.kind); if (!m || !f) return;
    e.preventDefault();
    const a = clamp(s.get(f) - Math.sign(e.deltaY) * 0.04);
    void commit([{ op: 'putFx', insertId: m.id, fx: { ...s.set(plain(f), a), bypass: false } }], 'Vocal Suite: ' + s.name);
  };

  const ab = () => { abTick(); const m = ins(); return m ? slots.get(m.id) ?? { cur: 'A' as const, other: null } : null; };
  const switchAb = (to: 'A' | 'B') => {
    const m = ins(); if (!m) return;
    const st = slots.get(m.id) ?? { cur: 'A' as const, other: null };
    if (st.cur === to) return;
    const now = m.fx.filter(f => SUITE.has(f.type)).map(f => plain(f));
    const next = st.other ?? now; // B starts as a copy of A
    const keep = new Set(next.map(f => f.id));
    const ops: Op[] = [
      ...now.filter(f => !keep.has(f.id)).map(f => ({ op: 'removeFx', fxId: f.id }) as Op),
      ...next.map(f => ({ op: 'putFx', insertId: m.id, fx: f }) as Op),
    ];
    slots.set(m.id, { cur: to, other: now });
    setAbTick(v => v + 1);
    void commit(ops, 'Vocal Suite: ' + to);
    say(insName(m) + ' · version ' + to + (st.other ? '' : ' (a copy of A: change it, then flip back to compare)'));
  };

  const RING = 2 * Math.PI * 17;
  return (
    <Show when={open()}>
      <Portal mount={document.body}>
        <div class="dna-back" style={{ background: 'rgba(0,0,0,.45)' }} onPointerDown={closeVocalSuite} />
        <div class="vs-pop" role="dialog" aria-label="Vocal Suite"
          ref={el => modal(el, { close: closeVocalSuite, passKeys: e => e.code === 'Space' || ((e.ctrlKey || e.metaKey) && /^[zys]$/i.test(e.key)) })}>
          <div class="ss-head">
            <b>Vocal Suite</b>
            <select class="vs-ins" aria-label="Insert" value={String(target() ?? '')} onChange={e => { setTarget(+e.currentTarget.value); setSound(null); }}>
              <For each={S.project.inserts.filter(m => m.id !== 0)}>{m => <option value={String(m.id)}>{insName(m)}</option>}</For>
            </select>
            <span>{sound() ?? 'pick a sound, then shape it with the rings'}</span>
            <Show when={ab()}>{st => (
              <div class="vs-ab" title="Two versions of this vocal chain: flip between them to compare">
                <button type="button" class={{ on: st().cur === 'A' }} onClick={() => switchAb('A')}>A</button>
                <button type="button" class={{ on: st().cur === 'B' }} onClick={() => switchAb('B')}>B</button>
              </div>
            )}</Show>
            <button type="button" class="ss-x" onClick={closeVocalSuite}>✕</button>
          </div>
          <Show when={ins()} fallback={<p class="vs-empty">Add a mixer insert for your vocal first (or use ✦ Smart Session).</p>}>{m => (
            <div class="vs-body">
              <div class="vs-sounds">
                <For each={SOUNDS}>{(x, i) => (
                  <button type="button" class={['vs-sound', { on: sound() === x.name }]} onClick={() => applySound(i())}><b>{x.name}</b><small>{x.blurb}</small></button>
                )}</For>
              </div>
              <div class="vs-chain">
                <For each={STEPS}>{s => {
                  const f = () => fxOf(m(), s.kind);
                  const a = () => { const x = f(); return x && !x.bypass ? s.get(x) : 0; };
                  return (
                    <div class={['vs-step', { off: !f() || f()!.bypass, none: !f() }]} style={{ '--sc': s.color }}>
                      <svg class="vs-ring" viewBox="0 0 44 44" role="slider" aria-label={s.name} aria-valuenow={Math.round(a() * 100)} aria-valuemin={0} aria-valuemax={100}
                        onPointerDown={e => ringDown(e, s)} onWheel={e => ringWheel(e, s)} onDblClick={() => { const x = f(); if (x) A.openPlug(x.id); }}>
                        <circle cx="22" cy="22" r="17" fill="none" stroke="#26282d" stroke-width="3" stroke-dasharray={`${RING * 0.75} ${RING}`} transform="rotate(135 22 22)" stroke-linecap="round" />
                        <circle cx="22" cy="22" r="17" fill="none" stroke={s.color} stroke-width="3" stroke-linecap="round" stroke-dasharray={`${RING * 0.75 * Math.max(0.02, a())} ${RING}`} transform="rotate(135 22 22)" />
                        <text x="22" y="26" text-anchor="middle">{f() && !f()!.bypass ? Math.round(a() * 100) : ''}</text>
                      </svg>
                      <button type="button" class="vs-name" title={f() ? (f()!.bypass ? 'Turn on' : 'Turn off') + ' · double-click the ring for every setting' : 'Add ' + s.name} onClick={() => toggleStep(s)}>
                        {s.name}<small>{!f() ? '+ add' : f()!.bypass ? 'off' : s.text(f()!)}</small>
                      </button>
                    </div>
                  );
                }}</For>
                <div class="vs-out">→ {insName(m())} → {m().master === false ? 'its sends' : 'Master'}</div>
              </div>
              <p class="vs-hint">Drag a ring up or down (Shift = fine) or scroll on it · click a name to switch it on or off · double-click a ring for every setting · everything is one Ctrl+Z.</p>
            </div>
          )}</Show>
        </div>
      </Portal>
    </Show>
  );
}
