// Infinite Canvas look: Signal Flow. How the sound travels: each track that plays → the mixer insert
// it feeds → (sends) → the Master → your interface. Lines are coloured by the track; a thicker line =
// a louder insert. Drag a track onto another insert to re-route it (one undo step); click an insert to
// open it in the Mixer, a track to open it.
import { createMemo, For, Show } from 'solid-js';
import { createSignal } from '../lib/reactive';
import { S } from '../state/store';
import { say } from '../state/ui';
import * as A from '../state/actions';
import { showMixer } from '../state/mixView';
import { isCanvasLook } from '../ui/theme';
import { openTrackView } from './TrackView';
import type { Id } from '../api/types';

const [open, setOpen] = createSignal(false);
export const flowOpen = () => open() && isCanvasLook();
export const toggleFlow = () => setOpen(v => !v);
export const closeFlow = () => setOpen(false);

const COL = { track: 30, ins: 330, bus: 600, master: 840 };
const NODE_H = 40, GAP = 10;

export function SignalFlow() {
  const [drag, setDrag] = createSignal<{ track: number; x: number; y: number } | null>(null);
  const [over, setOver] = createSignal<Id | null>(null);
  let box!: HTMLDivElement;
  /** Tracks with clips (or armed), the inserts they feed, and the inserts those send to. */
  const g = createMemo(() => {
    const p = S.project;
    const tracks = p.tracks.map((t, i) => ({ t, i })).filter(({ t, i }) => t.arm || p.clips.some(c => c.track === i));
    const used = new Set<Id>(tracks.map(x => x.t.insert).filter(id => id !== 0));
    const ins = p.inserts.filter(m => m.id !== 0 && (used.has(m.id) || (m.sends ?? []).length || m.fx.length));
    const sendTargets = new Set<Id>(ins.flatMap(m => (m.sends ?? []).map(s => s.to)).filter(id => id !== 0));
    const firstCol = ins.filter(m => !sendTargets.has(m.id) || used.has(m.id));
    const busCol = p.inserts.filter(m => m.id !== 0 && sendTargets.has(m.id) && !used.has(m.id));
    return { tracks, firstCol, busCol, master: p.inserts.find(m => m.id === 0) };
  });
  const y = (k: number) => 30 + k * (NODE_H + GAP);
  const insY = (id: Id) => {
    const a = g().firstCol.findIndex(m => m.id === id); if (a >= 0) return { x: COL.ins, y: y(a) };
    const b = g().busCol.findIndex(m => m.id === id); if (b >= 0) return { x: COL.bus, y: y(b) };
    return { x: COL.master, y: y(0) };
  };
  const height = () => Math.max(260, 60 + Math.max(g().tracks.length, g().firstCol.length, g().busCol.length, 3) * (NODE_H + GAP));
  const insNo = (id: Id) => S.project.inserts.findIndex(m => m.id === id);
  const curve = (x1: number, y1: number, x2: number, y2: number) => { const mx = (x1 + x2) / 2; return `M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`; };
  const wid = (vol: number) => 1.5 + Math.max(0, Math.min(1, vol)) * 3;

  const down = (e: PointerEvent, track: number) => {
    if (e.button !== 0) return;
    const r = box.getBoundingClientRect();
    setDrag({ track, x: e.clientX - r.left + box.scrollLeft, y: e.clientY - r.top + box.scrollTop });
    const move = (ev: PointerEvent) => {
      setDrag(d => d && { ...d, x: ev.clientX - r.left + box.scrollLeft, y: ev.clientY - r.top + box.scrollTop });
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-flow-ins]') as HTMLElement | null;
      setOver(el ? Number(el.dataset.flowIns) : null);
    };
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      const d = drag(), to = over(); setDrag(null); setOver(null);
      if (!d || to == null) return;
      const t = S.project.tracks[d.track]; if (!t || t.insert === to) return;
      A.setTrack(d.track, { insert: to }, 'Route track');
      const m = S.project.inserts.find(x => x.id === to);
      say(t.name + ' → ' + (to === 0 ? 'Master' : m?.name ?? 'insert'));
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const openIns = (id: Id) => { A.selectInsert(id); showMixer(); };

  return (
    <Show when={flowOpen()}>
      <div class="sf-view" role="region" aria-label="Signal flow">
        <div class="sm-head">
          <b>Signal flow</b>
          <span>tracks → inserts → buses → Master → your interface · drag a track onto another insert to re-route it · click an insert to open it</span>
          <button type="button" class="sm-close" onClick={closeFlow}>Back to the tracks ✕</button>
        </div>
        <div class="sf-box" ref={box}>
          <div class="sf-canvas" style={{ height: height() + 'px' }}>
            <svg class="sf-lines" width="1160" height={height()}>
              <For each={g().tracks}>{({ t }, k) => {
                const to = () => insY(t.insert);
                return <path d={curve(COL.track + 180, y(k()) + NODE_H / 2, to().x, to().y + NODE_H / 2)} stroke={t.color} stroke-width={wid(t.vol)} fill="none" opacity=".75" />;
              }}</For>
              <For each={[...g().firstCol, ...g().busCol]}>{m => {
                const from = () => insY(m.id);
                return <>
                  <For each={m.sends ?? []}>{s => { const to = () => insY(s.to); return <path d={curve(from().x + 200, from().y + NODE_H / 2, to().x, to().y + NODE_H / 2)} stroke={m.color} stroke-width={1.5} stroke-dasharray="4 4" fill="none" opacity=".6" />; }}</For>
                  <Show when={m.master !== false}><path d={curve(from().x + 200, from().y + NODE_H / 2, COL.master, y(0) + NODE_H / 2)} stroke={m.color} stroke-width={wid(m.vol)} fill="none" opacity=".7" /></Show>
                </>;
              }}</For>
              <path d={`M${COL.master + 130} ${y(0) + NODE_H / 2} L${COL.master + 160} ${y(0) + NODE_H / 2}`} stroke="#f1efeb" stroke-width="4" />
              <Show when={drag()}>{d => { const k = g().tracks.findIndex(x => x.i === d().track); return <path d={curve(COL.track + 180, y(Math.max(0, k)) + NODE_H / 2, d().x, d().y)} stroke="#e9b872" stroke-width="2" stroke-dasharray="5 4" fill="none" />; }}</Show>
            </svg>
            <div class="sf-col-l" style={{ left: COL.track + 'px' }}>Tracks</div>
            <div class="sf-col-l" style={{ left: COL.ins + 'px' }}>Inserts</div>
            <Show when={g().busCol.length}><div class="sf-col-l" style={{ left: COL.bus + 'px' }}>Buses</div></Show>
            <For each={g().tracks}>{({ t, i }, k) => (
              <div class="sf-node sf-track" style={{ left: COL.track + 'px', top: y(k()) + 'px', '--nc': t.color }} title="Drag onto an insert to route this track there · double-click to open it"
                onPointerDown={e => down(e, i)} onDblClick={() => { closeFlow(); openTrackView(i); }}>
                <i /><b>{t.name}</b><small>{S.project.clips.filter(c => c.track === i).length} clips</small>
              </div>
            )}</For>
            <For each={[...g().firstCol.map(m => ({ m, x: COL.ins })), ...g().busCol.map(m => ({ m, x: COL.bus }))]}>{({ m, x }) => {
              const yy = () => insY(m.id).y;
              return (
                <button type="button" class={['sf-node sf-ins', { over: over() === m.id }]} data-flow-ins={m.id} style={{ left: x + 'px', top: yy() + 'px', '--nc': m.color }}
                  onClick={() => openIns(m.id)} title={'Open ' + m.name + ' in the Mixer'}>
                  <i /><b>{m.name}</b><small>Insert {insNo(m.id)} · {m.fx.length} effect{m.fx.length === 1 ? '' : 's'}{(m.sends ?? []).length ? ' · ' + (m.sends ?? []).length + ' send' : ''}</small>
                </button>
              );
            }}</For>
            <button type="button" class={['sf-node sf-master', { over: over() === 0 }]} data-flow-ins={0} style={{ left: COL.master + 'px', top: y(0) + 'px' }} onClick={() => openIns(0)}>
              <b>MASTER</b><small>{g().master?.fx.length ?? 0} effects</small>
            </button>
            <div class="sf-out" style={{ left: COL.master + 165 + 'px', top: y(0) + 8 + 'px' }}>your interface</div>
          </div>
        </div>
      </div>
    </Show>
  );
}
