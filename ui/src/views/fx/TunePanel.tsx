// Infinite Tune, "The Loop": the Infinite Audios ribbon is the instrument. It glows gold while the
// voice is locked to a note, the bars under it move with the voice, and the ring of light around it
// is Speed (drag it up/down or use the wheel; double-click = default). The key sits in the middle
// (click it to change), scales and Detect key on the left, Amount / Sustain / Doubler and the
// Stabilizer / Voice buttons on the right, A/B at the top. Flex, Vibrato and the shifts stay as
// knobs under the loop.
import { For, Show } from 'solid-js';
import { createSignal, onCleanup, onMount } from '../../lib/reactive';
import type { Fx, Id, ParamDef } from '../../api/types';
import type { FxFrame } from '../../api/telemetry';
import { clamp } from '../../lib/format';
import { tName } from '../../lib/i18n';
import { NOTE_NAMES } from '../../lib/pitch';
import { knobVal, paramDefs, pFmt, pNorm } from '../../lib/presets';
import * as A from '../../state/actions';
import { autoDisplay, autoTweak, autoWheel } from '../../state/automation';
import { commit } from '../../state/edit';
import { findFx, insName, plain, S } from '../../state/store';
import { onFxFrame } from '../../state/telemetry';
import { openMenu, say } from '../../state/ui';
import { dblCheck, track } from '../../ui/drag';
import './tunePanel.css';

const defOf = (fx: Fx, id: string) => paramDefs(S.catalog, fx.type).find(p => p.id === id);
const cur = (fxId: Id) => findFx(fxId)?.f;
function put(fxId: Id, kv: Record<string, number>) {
  const f = cur(fxId); if (!f) return null;
  return A.fxOp({ ...plain(f), params: { ...plain(f.params), ...kv } });
}
const target = (fxId: Id, id: string) => ({ kind: 'fx' as const, fxId, param: id });
const valOf = (fxId: Id, p: ParamDef) => autoDisplay(target(fxId, p.id)) ?? cur(fxId)?.params[p.id] ?? p.def;
const setNow = (fxId: Id, kv: Record<string, number>, label: string) => { const op = put(fxId, kv); if (op) commit([op], label); };

const KEY_NAMES = NOTE_NAMES.map(n => n.replace('#', '♯'));
const MAIN_SCALES: [number, string][] = [[1, 'Major'], [2, 'Minor'], [0, 'Chromatic']];
const STAB = ['Off', 'Short', 'Mid', 'Long'];
const VOICE = ['Auto', 'Low male', 'Male', 'Female', 'Soprano'];
const BARS = 28;

// Speed ring: retune 0–400 ms on a square curve, so the fast end (where hard tuning lives) gets room
const speedNorm = (ms: number) => Math.sqrt(clamp(ms, 0, 400) / 400);
const speedMs = (n: number) => Math.round(400 * clamp(n, 0, 1) ** 2);
const speedWord = (ms: number) => (ms < 5 ? 'ROBOT' : ms < 25 ? 'HARD' : ms < 80 ? 'TIGHT' : 'NATURAL');

/** A/B: two snapshots of the settings per effect, kept while the app is open. */
const AB = new Map<Id, { slot: 0 | 1; saved: [Record<string, number> | null, Record<string, number> | null] }>();

/** A chrome knob bound to one parameter: drag up/down, wheel, double-click = default. */
function Chrome(props: { fx: Fx; id: string; label: string }) {
  const p = () => defOf(props.fx, props.id);
  return (
    <Show when={p()}>{pd => {
      const n = () => pNorm(pd(), valOf(props.fx.id, pd()));
      const down = (e: PointerEvent) => {
        e.preventDefault();
        if (e.altKey || dblCheck('tn' + props.id + props.fx.id)) { setNow(props.fx.id, { [props.id]: pd().def }, props.label); return; }
        const start = n(), y0 = e.clientY;
        const g = autoTweak(target(props.fx.id, props.id), props.label, m => { const op = put(props.fx.id, { [props.id]: knobVal(pd(), m) }); return op ? [op] : null; });
        track(ev => { const m = clamp(start - (ev.clientY - y0) / (ev.shiftKey ? 900 : 180), 0, 1); g.move(m); say(props.label + ' ' + pFmt(pd(), knobVal(pd(), m))); }, () => g.end(), 'ns-resize');
      };
      const wheel = (e: WheelEvent) => {
        e.preventDefault();
        const m = clamp(n() - Math.sign(e.deltaY) * (e.shiftKey ? 0.005 : 0.025), 0, 1);
        autoWheel(target(props.fx.id, props.id), 'tn' + props.fx.id + props.id, props.label, m, k => { const op = put(props.fx.id, { [props.id]: knobVal(pd(), k) }); return op ? [op] : null; });
        say(props.label + ' ' + pFmt(pd(), knobVal(pd(), m)));
      };
      return (
        <div class="itn-k" title={props.label + ': drag up/down · double-click resets'}>
          <div class="itn-knob" style={{ '--r': `${-135 + 270 * n()}deg` }} onPointerDown={down} onWheel={wheel} role="slider"
            aria-label={props.label} aria-valuenow={Math.round(valOf(props.fx.id, pd()))} tabindex={0} />
          <div class="itn-lbl">{props.label}</div>
          <div class="itn-v">{pFmt(pd(), valOf(props.fx.id, pd()))}</div>
        </div>
      );
    }}</Show>
  );
}

export function TunePanel(props: { fx: Fx }) {
  const fxId = props.fx.id;
  const P = (id: string, d = 0) => props.fx.params[id] ?? defOf(props.fx, id)?.def ?? d;
  const retune = () => { const pd = defOf(props.fx, 'retune'); return pd ? valOf(fxId, pd) : P('retune', 20); };
  const key = () => ((Math.round(P('key')) % 12) + 12) % 12;
  const scale = () => Math.round(P('scale'));
  const scaleOpts = () => defOf(props.fx, 'scale')?.options ?? [];
  const keyLine = () => {
    const s = scale();
    if (s === 0) return 'Chromatic';
    const name = scaleOpts()[s] ?? '';
    return KEY_NAMES[key()] + ' ' + (s === 1 || s === 2 ? name.toLowerCase() : name);
  };

  // ---- live: lock (0–1), the note being hit and the bars
  const [lock, setLock] = createSignal(0);
  const [note, setNote] = createSignal('');
  const [bars, setBars] = createSignal<number[]>(Array(BARS).fill(0));
  let last = 0, ring: number[] = Array(BARS).fill(0);
  onMount(() => {
    const off = onFxFrame(fxId, (a: FxFrame) => {
      const m = a.meters;
      const voiced = m[0] > 0 && m[1] > 0 && m[3] > 0.55;
      last = performance.now();
      // how close the output sits to the target: 1 dead on, 0 at 50 cents or more
      const outOff = voiced ? Math.abs(m[4] + m[5]) : 50;
      const l = voiced ? clamp(1 - outOff / 50, 0, 1) * clamp(m[3], 0, 1) : 0;
      setLock(x => x + (l - x) * 0.35);
      if (voiced) { const n = Math.round(12 * Math.log2(m[1] / 440) + 69); setNote(KEY_NAMES[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1)); }
      ring = [...ring.slice(1), voiced ? clamp(0.25 + 0.75 * m[3] * (0.4 + Math.min(1, Math.abs(m[5]) / 60) * 0.6), 0, 1) : 0];
      setBars(ring);
    });
    const iv = setInterval(() => {
      if (performance.now() - last < 250) return;
      setLock(x => (x < 0.02 ? 0 : x * 0.6));
      if (ring.some(v => v > 0)) { ring = [...ring.slice(1), 0].map(v => v * 0.8); setBars(ring); }
      if (performance.now() - last > 1200) setNote('');
    }, 60);
    onCleanup(() => { off(); clearInterval(iv); });
  });

  // ---- the Speed ring
  const R = 150, C = 2 * Math.PI * R;
  const arc = () => C * (0.08 + 0.84 * (1 - speedNorm(retune())));
  const ringDown = (e: PointerEvent) => {
    const pd = defOf(props.fx, 'retune'); if (!pd) return;
    e.preventDefault();
    if (e.altKey || dblCheck('tnring' + fxId)) { setNow(fxId, { retune: pd.def }, 'Speed'); return; }
    const start = speedNorm(retune()), y0 = e.clientY;
    const mk = (n: number) => { const op = put(fxId, { retune: speedMs(n) }); return op ? [op] : null; };
    const g = autoTweak(target(fxId, 'retune'), 'Speed', m => mk(m));
    // up = faster = harder
    track(ev => { const n = clamp(start + (ev.clientY - y0) / (ev.shiftKey ? 900 : 220), 0, 1); g.move(n); say('Speed ' + speedMs(n) + ' ms'); }, () => g.end(), 'ns-resize');
  };
  const ringWheel = (e: WheelEvent) => {
    e.preventDefault();
    const n = clamp(speedNorm(retune()) + Math.sign(e.deltaY) * (e.shiftKey ? 0.005 : 0.025), 0, 1);
    autoWheel(target(fxId, 'retune'), 'tnring' + fxId, 'Speed', n, m => { const op = put(fxId, { retune: speedMs(m) }); return op ? [op] : null; });
    say('Speed ' + speedMs(n) + ' ms');
  };

  // ---- menus
  const keyMenu = (e: MouseEvent) => openMenu(e.clientX, e.clientY, [{ t: 'title', label: 'Key' },
    ...KEY_NAMES.map((k, i) => ({ t: 'item' as const, label: k, kbd: i === key() ? '●' : '', act: () => setNow(fxId, { key: i }, 'Key ' + k) }))], 40 + 12 * 26);
  const scaleMenu = (e: MouseEvent) => openMenu(e.clientX, e.clientY, [{ t: 'title', label: 'Scale' },
    ...scaleOpts().map((s, i) => ({ t: 'item' as const, label: s, kbd: i === scale() ? '●' : '', act: () => setNow(fxId, { scale: i }, 'Scale ' + s) }))], 40 + scaleOpts().length * 26);
  const otherScale = () => !MAIN_SCALES.some(([i]) => i === scale());

  // ---- A/B
  const ab = AB.get(fxId) ?? { slot: 0 as 0 | 1, saved: [null, null] as [Record<string, number> | null, Record<string, number> | null] };
  AB.set(fxId, ab);
  const [slot, setSlot] = createSignal<0 | 1>(ab.slot);
  const pick = (s: 0 | 1) => {
    if (s === slot()) return;
    const f = cur(fxId); if (!f) return;
    ab.saved[slot()] = { ...plain(f.params) };
    const other = ab.saved[s];
    ab.slot = s; setSlot(s);
    if (other) { const op = A.fxOp({ ...plain(f), params: { ...other } }); commit([op], 'Infinite Tune ' + (s ? 'B' : 'A')); }
    else ab.saved[s] = { ...plain(f.params) };
    say('Infinite Tune: ' + (s ? 'B' : 'A'));
  };
  const copyAB = () => { const f = cur(fxId); if (!f) return; ab.saved[slot() ? 0 : 1] = { ...plain(f.params) }; say('Copied ' + (slot() ? 'B → A' : 'A → B')); };

  const cycle = (id: string, n: number, names: string[], label: string) => { const v = (Math.round(P(id)) + 1) % n; setNow(fxId, { [id]: v }, label + ' ' + names[v]); };
  const where = () => { const ff = findFx(fxId); return ff ? insName(ff.m) : ''; };

  return (
    <div class={['itn', { off: props.fx.bypass }]} style={{ '--lock': String(props.fx.bypass ? 0 : lock()) }}>
      <div class="itn-top">
        <div><div class="itn-lbl">Infinite Tune</div><div class="itn-where">{where()}</div></div>
        <div class="itn-ab">
          <button class={['itn-btn', { on: slot() === 0 }]} onClick={() => pick(0)} title="Settings A">A</button>
          <button class={['itn-btn', { on: slot() === 1 }]} onClick={() => pick(1)} title="Settings B">B</button>
          <button class="itn-btn ghost" onClick={copyAB} title="Copy these settings to the other slot">Copy {slot() ? 'B→A' : 'A→B'}</button>
        </div>
      </div>

      <div class="itn-stage">
        <svg class="itn-ring" viewBox="-180 -180 360 360" onPointerDown={ringDown} onWheel={ringWheel}>
          <defs>
            <linearGradient id={'itng' + fxId} x1="0" x2="1"><stop offset="0" stop-color="#f6d9a2" /><stop offset=".5" stop-color="#e9b872" /><stop offset="1" stop-color="#c47d3c" /></linearGradient>
            <filter id={'itnb' + fxId} x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="6" /></filter>
          </defs>
          <circle r={R} fill="none" class="itn-track" />
          <circle r={R} fill="none" class="itn-hit" />
          <circle r={R} fill="none" stroke={`url(#itng${fxId})`} stroke-width="5" stroke-linecap="round" stroke-dasharray={`${arc()} ${C}`} transform="rotate(-90)" filter={`url(#itnb${fxId})`} opacity=".85" />
          <circle r={R} fill="none" stroke="#f6d9a2" stroke-width="2.2" stroke-linecap="round" stroke-dasharray={`${arc()} ${C}`} transform="rotate(-90)" />
          <circle r="4.5" fill="#fff4dc" cx={R * Math.sin(2 * Math.PI * arc() / C)} cy={-R * Math.cos(2 * Math.PI * arc() / C)} />
        </svg>
        <img class="itn-logo" src="/infinite-ribbon.png" alt="" draggable={false} />
        <div class="itn-bars" aria-hidden="true"><For each={bars()}>{b => <i style={{ height: `${Math.round(3 + b * 30)}px`, opacity: 0.25 + b * 0.75 }} />}</For></div>
        <div class="itn-key">
          <button class="itn-big" onClick={keyMenu} title="Click to change the key">{keyLine()}</button>
          <div class="itn-lbl">SPEED {Math.round(retune())} MS · {speedWord(retune())}<Show when={note()}>{n => <span class="itn-note"> · {n()}</span>}</Show></div>
        </div>
        <span class="itn-tip">drag the ring = Speed</span>
      </div>

      <div class="itn-bottom">
        <div class="itn-left">
          <div class="itn-chips">
            <For each={MAIN_SCALES}>{([i, s]) => <button class={{ on: scale() === i }} onClick={() => setNow(fxId, { scale: i }, 'Scale ' + s)}>{s}</button>}</For>
            <button class={{ on: otherScale() }} onClick={scaleMenu}>{otherScale() ? scaleOpts()[scale()] : 'More'} ⌄</button>
          </div>
          <button class="itn-btn on" onClick={() => A.openMusicAnalysis({ fxId })} title="Listen to the song and set the key">● Detect key</button>
        </div>
        <div class="itn-right">
          <Chrome fx={props.fx} id="amount" label="Amount" />
          <Chrome fx={props.fx} id="humanize" label="Sustain" />
          <Chrome fx={props.fx} id="doubler" label="Doubler" />
          <div class="itn-stack">
            <button class={['itn-btn', { on: Math.round(P('stabilizer')) > 0 }]} onClick={() => cycle('stabilizer', 4, STAB, 'Stabilizer')}
              title="Holds the note through breathy moments so the tuning doesn't warble">Stabilizer · {STAB[Math.round(P('stabilizer'))] ?? 'Off'}</button>
            <button class={['itn-btn', { on: Math.round(P('voice')) > 0 }]} onClick={() => cycle('voice', 5, VOICE, 'Voice')}
              title="The singer's range, so a loud harmonic can't be taken for the note">Voice · {tName(VOICE[Math.round(P('voice'))] ?? 'Auto')}</button>
            <button class={['itn-btn', { on: P('lowlat') >= 0.5 }]} onClick={() => setNow(fxId, { lowlat: P('lowlat') >= 0.5 ? 0 : 1 }, P('lowlat') >= 0.5 ? 'Low latency off' : 'Low latency on')}
              title="Less delay while you sing through it live (about 17 ms less); the tuning reacts a little later">Low latency</button>
          </div>
        </div>
      </div>
    </div>
  );
}
