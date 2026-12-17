// The other side · The Stage: mix by moving sounds around you. Every insert that plays in the song is
// a glowing orb on a half-circle in front of you (the Master). Drag an orb nearer to raise its fader,
// back to lower it, left or right to pan it; one drag is one undo step. The wheel over an orb is its
// brightness (the strip EQ's high band). Orbs pulse with their real level, and the mix assistant's
// collisions light up red with the range they fight over. Everything here is the Mixer's own data.
import { createMemo, For, Show } from 'solid-js';
import { createSignal, onCleanup, onMount } from '../../lib/reactive';
import type { Id, Insert } from '../../api/types';
import { VOL_UNITY } from '../../api/types';
import { clamp, panText, volText } from '../../lib/format';
import { dbDistance, fanOut, orbPlace, placeToMix, snapPan, stageInserts } from '../../lib/stage';
import { eqOf, EQ_GAIN } from '../../lib/stripEq';
import * as A from '../../state/actions';
import { isAutomated } from '../../state/automation';
import { Gesture, wheelEdit } from '../../state/edit';
import { collisions, collisionText } from '../../state/mixAssist';
import { showMixer } from '../../state/mixView';
import { prefs } from '../../state/prefs';
import { heardInserts, S } from '../../state/store';
import { tele } from '../../state/telemetry';
import { openMenu, say } from '../../state/ui';
import { track } from '../../ui/drag';
import { addFrameTask } from '../../ui/frameLoop';
import { useSize } from '../patternShared';

const ins = (id: Id) => S.project.inserts.find(m => m.id === id);
const describe = (m: Pick<Insert, 'name' | 'vol' | 'pan'>) => `${m.name} · ${volText(m.vol)} · ${panText(m.pan)}`;

export function Stage(props: { leave: () => void }) {
  let box: HTMLDivElement | undefined;
  const size = useSize(() => box);
  const [held, setHeld] = createSignal<Id | null>(null);
  const [focus, setFocus] = createSignal<Id | null>(null);
  // the stage: you at the bottom centre, the half-circle above
  const geo = createMemo(() => {
    const { w, h } = size();
    const r = Math.max(120, Math.min(w / 2 - 70, h - 120));
    return { w, h, r, cx: w / 2, cy: h - 54 };
  });
  const ids = createMemo(() => stageInserts(S.project));
  const at = (m: Insert) => { const g = geo(), { d, a } = orbPlace(m.vol, m.pan); return { x: g.cx + Math.cos(a) * d * g.r, y: g.cy - Math.sin(a) * d * g.r }; };
  // orbs on the same spot (every new song starts with all of them at 0 dB, centre) fan out around it,
  // each with a thread back to where it really sits: one is never hidden under another
  const shown = createMemo(() => {
    const pts = ids().map(id => { const m = ins(id); return m ? { id, ...at(m) } : null; }).filter(x => !!x);
    // the orb in your hand follows the pointer exactly
    const h = held(), free = pts.filter(q => q.id !== h), mine = pts.filter(q => q.id === h).map(q => ({ ...q, tx: 0, ty: 0 }));
    return new Map([...fanOut(free, 34), ...mine].map(q => [q.id, q]));
  });
  const clashes = createMemo(() => (prefs().mixAssistant ? collisions().filter(c => ids().includes(c.masker) && ids().includes(c.protect)) : []));
  const clashing = (id: Id) => clashes().some(c => c.masker === id || c.protect === id);

  // live level: each orb's halo swells with its insert's RMS (written straight to the element, no Solid churn)
  const halos = new Map<Id, SVGCircleElement>();
  onMount(() => {
    const smooth = new Map<Id, number>();
    const stop = addFrameTask(() => {
      for (const [id, el] of halos) {
        const e = tele.frame.ins.get(id), lv = e ? Math.max(e.rl, e.rr) : 0;
        const db = lv > 1e-5 ? 20 * Math.log10(lv) : -90, k = clamp((db + 48) / 48, 0, 1);
        const s = Math.max(k, (smooth.get(id) ?? 0) * 0.88); smooth.set(id, s);
        el.style.transform = `scale(${1 + s * 0.9})`; el.style.opacity = String(0.25 + s * 0.6);
      }
    });
    onCleanup(stop);
  });

  const locked = (id: Id) => {
    if (isAutomated({ kind: 'insertVol', id }) || isAutomated({ kind: 'insertPan', id })) {
      say(`${ins(id)?.name ?? 'This insert'} has volume or pan automation: change it on the Playlist, or delete the automation first`);
      return true;
    }
    return false;
  };

  const grab = (e: PointerEvent, id: Id) => {
    if (e.button === 2) return;
    e.preventDefault(); e.stopPropagation();
    (e.currentTarget as SVGElement).focus();
    setFocus(id);
    if (e.button !== 0 || locked(id)) return;
    const rect = box!.getBoundingClientRect();
    let g: Gesture | null = null;
    setHeld(id);
    track(ev => {
      const m = ins(id); if (!m) return;
      const { cx, cy, r } = geo();
      // the page may be zoomed (Interface size): the pointer is in screen pixels, the stage in its own
      const k = box!.clientWidth / (rect.width || 1);
      const p = placeToMix((ev.clientX - rect.left) * k - cx, cy - (ev.clientY - rect.top) * k, r);
      const patch = { vol: ev.shiftKey ? m.vol : p.vol, pan: ev.ctrlKey ? m.pan : snapPan(p.pan) };
      const op = A.insertOp(id, patch); if (!op) return;
      g ??= new Gesture('Move on the Stage');
      g.update([op]);
      say(describe({ name: m.name, ...patch }));
    }, () => { g?.end(); setHeld(null); }, 'grabbing');
  };

  /** The wheel over an orb: brighter (up) or darker (down), the strip EQ's high band in 1 dB steps. */
  const bright = (e: WheelEvent, id: Id) => {
    e.preventDefault();
    const m = ins(id); if (!m) return;
    const eq = eqOf(m);
    if (!eq.on) { say(`${m.name}: its strip EQ is switched off. Switch it on in the Mixer to change the brightness here`); return; }
    const hi = clamp(Math.round(eq.hi + (e.deltaY < 0 ? 1 : -1)), -EQ_GAIN, EQ_GAIN);
    const op = A.insertOp(id, { eq: { ...m.eq, hi } }); if (!op) return;
    wheelEdit('stagehi' + id, 'Brightness', [op]);
    say(`${m.name} · brightness ${hi > 0 ? '+' : ''}${hi} dB (strip EQ highs)`);
  };

  const openInMixer = (id: Id) => { props.leave(); A.selectInsert(id); showMixer(); };
  const reset = (id: Id) => { if (!locked(id)) A.setInsert(id, { vol: VOL_UNITY, pan: 0 }, 'Reset level and pan'); };

  const menu = (e: MouseEvent, id: Id) => {
    e.preventDefault(); e.stopPropagation();
    const m = ins(id); if (!m) return;
    openMenu(e.clientX, e.clientY, [
      { t: 'title', label: m.name, detail: describe(m) },
      { t: 'item', label: m.muted ? 'Unmute' : 'Mute', kbd: 'M', act: () => A.setInsert(id, { muted: !m.muted }, 'Mute') },
      { t: 'item', label: m.solo ? 'Unsolo' : 'Solo', kbd: 'S', act: () => A.toggleInsertSolo(id) },
      { t: 'item', label: 'Reset level and pan', kbd: 'Alt+click', act: () => reset(id) },
      { t: 'sep' },
      { t: 'item', label: 'Open in the Mixer', act: () => openInMixer(id) },
    ]);
  };

  /** Keys on a focused orb: ← → pan, ↑ ↓ nearer / further, M mute, S solo, Enter = the Mixer. */
  const key = (e: KeyboardEvent, id: Id) => {
    const m = ins(id); if (!m) return;
    const step = e.shiftKey ? 5 : 1;
    const move = (dv: number, dp: number) => {
      e.preventDefault();
      if (locked(id)) return;
      const patch = { vol: clamp(m.vol + dv * step, 0, 1), pan: snapPan(clamp(m.pan + dp * step, -1, 1)) };
      const op = A.insertOp(id, patch); if (op) wheelEdit('stagekey' + id, 'Move on the Stage', [op]);
      say(describe({ name: m.name, ...patch }));
    };
    if (e.key === 'ArrowLeft') move(0, -0.02);
    else if (e.key === 'ArrowRight') move(0, 0.02);
    else if (e.key === 'ArrowUp') move(0.01, 0);
    else if (e.key === 'ArrowDown') move(-0.01, 0);
    else if (e.key === 'm' || e.key === 'M') { e.preventDefault(); A.setInsert(id, { muted: !m.muted }, 'Mute'); }
    else if (e.key === 's' || e.key === 'S') { e.preventDefault(); A.toggleInsertSolo(id); }
    else if (e.key === 'Enter') { e.preventDefault(); openInMixer(id); }
    else return;
    e.stopPropagation();
  };

  const unity = () => dbDistance(0);
  const arc = (d: number) => { const g = geo(), rr = d * g.r; return `M${g.cx - rr} ${g.cy} A${rr} ${rr} 0 0 1 ${g.cx + rr} ${g.cy}`; };

  return (
    <div class="os-stage" ref={box}>
      <Show when={size().w > 0}>
        <svg width={geo().w} height={geo().h} class="os-stage-svg" role="group" aria-label="The Stage: each sound is an orb; nearer is louder, left and right is the pan">
          <defs>
            <radialGradient id="os-floor" cx="50%" cy="100%" r="100%">
              <stop offset="0" stop-color="rgba(233,184,114,.10)" /><stop offset="1" stop-color="rgba(233,184,114,0)" />
            </radialGradient>
          </defs>
          <path d={arc(1) + ' Z'} fill="url(#os-floor)" />
          <path d={arc(1)} class="os-ring" />
          <For each={[-12, -24, -36]}>{db => <>
            <path d={arc(dbDistance(db))} class="os-ring" />
            <text x={geo().cx + dbDistance(db) * geo().r + 6} y={geo().cy - 4} class="os-label">{db} dB</text>
          </>}</For>
          <path d={arc(unity())} class="os-ring os-unity" />
          <text x={geo().cx + unity() * geo().r + 6} y={geo().cy - 4} class="os-label">0 dB</text>
          <text x={geo().cx} y={geo().cy - geo().r - 12} class="os-label" text-anchor="middle">off · far</text>
          <text x={geo().cx - geo().r} y={geo().cy + 18} class="os-label" text-anchor="middle">L</text>
          <text x={geo().cx + geo().r} y={geo().cy + 18} class="os-label" text-anchor="middle">R</text>
          {/* the clashes the mix assistant reports: a red line between the two, with the range */}
          <For each={clashes()}>{c => {
            const a = () => shown().get(c.masker) ?? null, b = () => shown().get(c.protect) ?? null;
            return <Show when={a() && b()}><line x1={a()!.x} y1={a()!.y} x2={b()!.x} y2={b()!.y} class="os-clash"><title>{collisionText(c)}</title></line></Show>;
          }}</For>
          <circle cx={geo().cx} cy={geo().cy} r={9} class="os-you" />
          <text x={geo().cx} y={geo().cy + 28} class="os-label" text-anchor="middle">you · Master</text>
          <For each={ids()}>{id => {
            const m = () => ins(id)!;
            const p = () => shown().get(id) ?? { ...at(m()), tx: 0, ty: 0 };
            const rad = () => 22 - orbPlace(m().vol, m().pan).d * 9;
            const heard = () => heardInserts().has(id);
            const hi = () => eqOf(m()).hi;
            onCleanup(() => halos.delete(id));
            return (
              <Show when={ins(id)}>
                <g class={['os-orb', { held: held() === id, off: !heard(), clash: clashing(id), focus: focus() === id }]}
                  transform={`translate(${p().x} ${p().y})`} tabindex="0" role="slider"
                  aria-label={describe(m()) + (m().muted ? ' · muted' : '')} aria-valuetext={describe(m())}
                  style={{ '--orb': clashing(id) ? '#ff5a4a' : m().color }}
                  onPointerDown={e => (e.altKey ? (e.preventDefault(), reset(id)) : grab(e, id))}
                  onDblClick={() => openInMixer(id)}
                  onContextMenu={e => menu(e, id)} onWheel={e => bright(e, id)}
                  onKeyDown={e => key(e, id)} onFocus={() => setFocus(id)}>
                  <title>{describe(m())}{'\n'}Drag: nearer = louder, sideways = pan · Shift: pan only · Ctrl: level only · wheel: brightness · double-click: open in the Mixer</title>
                  <Show when={p().tx || p().ty}><line x1={0} y1={0} x2={p().tx} y2={p().ty} class="os-thread" /><circle cx={p().tx} cy={p().ty} r={2.5} class="os-true" /></Show>
                  <circle r={rad() * 2.2} class="os-halo" ref={el => { halos.set(id, el); }} />
                  <circle r={rad()} class="os-core" style={{ 'fill-opacity': String(0.55 + hi() / EQ_GAIN * 0.35) }} />
                  <Show when={hi() !== 0}><circle r={rad() + 4} class="os-bright" style={{ 'stroke-opacity': String(Math.abs(hi()) / EQ_GAIN) }} stroke-dasharray={hi() < 0 ? '2 4' : undefined} /></Show>
                  <text y={rad() + 16} class="os-name" text-anchor="middle">{m().name}</text>
                  <Show when={held() === id || focus() === id}><text y={-rad() - 10} class="os-val" text-anchor="middle">{volText(m().vol)} · {panText(m().pan)}</text></Show>
                </g>
              </Show>
            );
          }}</For>
        </svg>
        <Show when={!ids().length}>
          <div class="os-empty">Nothing plays into the mixer yet. Put a sound on the Playlist or in the Channel Rack, and it shows up here as an orb.</div>
        </Show>
        <div class="os-foot">
          <span>drag nearer = louder · sideways = pan · wheel = brighter / darker · right-click = mute, solo</span>
          <Show when={clashes().length}><span class="os-clashnote">{clashes().length === 1 ? collisionText(clashes()[0]) : `${clashes().length} pairs of sounds cover each other (red lines)`}</span></Show>
        </div>
      </Show>
    </div>
  );
}

