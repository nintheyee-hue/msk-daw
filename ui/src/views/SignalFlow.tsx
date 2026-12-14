// Infinite Canvas look: Signal Flow. How the sound travels: each track → the mixer insert it plays
// into → sends to buses → the Master → your interface. Every change is one undo step:
//  - drag a track's dot onto an insert (or MASTER) to route the track there
//  - drag an insert's dot onto another insert to add a send (a bus)
//  - the ✕ on a line unhooks it: a track goes back to the Master, a send is removed, an insert's
//    line to the Master is cut (only while it sends somewhere else, so it never goes silent)
// Click an insert to open it in the Mixer; double-click a track to open it.
import { createMemo, For, Show } from 'solid-js';
import { createSignal } from '../lib/reactive';
import { commit } from '../state/edit';
import { plain, S } from '../state/store';
import { say } from '../state/ui';
import * as A from '../state/actions';
import { showMixer } from '../state/mixView';
import { routingError, sendsOf, toMaster } from '../lib/routing';
import { accentHex, isCanvasLook } from '../ui/theme';
import { openTrackView } from './TrackView';
import type { Id, Insert } from '../api/types';

const [open, setOpen] = createSignal(false);
export const flowOpen = () => open() && isCanvasLook();
export const toggleFlow = () => setOpen(v => !v);
export const closeFlow = () => setOpen(false);

const COL = { track: 24, ins: 300, bus: 590, master: 870 };
const NODE_H = 42, GAP = 12, TW = 190, IW = 220;

type Drag = { kind: 'track'; i: number; x0: number; y0: number; x: number; y: number } | { kind: 'ins'; id: Id; x0: number; y0: number; x: number; y: number };
interface Edge { x1: number; y1: number; x2: number; y2: number; color: string; w: number; dash?: boolean; label: string; cut: () => void }

export function SignalFlow() {
  const [drag, setDrag] = createSignal<Drag | null>(null);
  const [over, setOver] = createSignal<Id | null>(null);
  const [all, setAll] = createSignal(false);
  let box!: HTMLDivElement;

  const g = createMemo(() => {
    const p = S.project;
    const tracks = p.tracks.map((t, i) => ({ t, i })).filter(({ t, i }) => all() || t.arm || p.clips.some(c => c.track === i));
    const used = new Set<Id>(tracks.map(x => x.t.insert).filter(id => id !== 0));
    const sendTargets = new Set<Id>(p.inserts.flatMap(m => sendsOf(m).map(s => s.to)));
    const shown = p.inserts.filter(m => m.id !== 0 && (all() || used.has(m.id) || sendTargets.has(m.id) || sendsOf(m).length > 0));
    // an insert that only receives sends (and no track plays into it) is a bus: the column after
    const busCol = shown.filter(m => sendTargets.has(m.id) && !used.has(m.id));
    const firstCol = shown.filter(m => !busCol.includes(m));
    return { tracks, firstCol, busCol };
  });
  const y = (k: number) => 34 + k * (NODE_H + GAP);
  const pos = (id: Id): { x: number; y: number; w: number } => {
    if (id === 0) return { x: COL.master, y: y(0), w: 140 };
    const a = g().firstCol.findIndex(m => m.id === id); if (a >= 0) return { x: COL.ins, y: y(a), w: IW };
    const b = g().busCol.findIndex(m => m.id === id); if (b >= 0) return { x: COL.bus, y: y(b), w: IW };
    return { x: COL.master, y: y(0), w: 140 };
  };
  const height = () => 70 + Math.max(g().tracks.length, g().firstCol.length, g().busCol.length, 3) * (NODE_H + GAP);
  const insNo = (id: Id) => S.project.inserts.findIndex(m => m.id === id);
  const curve = (e: { x1: number; y1: number; x2: number; y2: number }) => { const mx = (e.x1 + e.x2) / 2; return `M${e.x1} ${e.y1} C${mx} ${e.y1} ${mx} ${e.y2} ${e.x2} ${e.y2}`; };
  const wid = (v: number) => 1.5 + Math.max(0, Math.min(1, v)) * 3;
  const insName = (id: Id) => (id === 0 ? 'Master' : S.project.inserts.find(m => m.id === id)?.name ?? 'insert');

  /** Put an insert changed by `f`, refusing a loop or a silent insert (the reason is said). */
  const putIns = (id: Id, f: (m: Insert) => Insert, label: string, done: string) => {
    const m = S.project.inserts.find(x => x.id === id); if (!m) return;
    const next = f(plain(m));
    if (!toMaster(next) && !sendsOf(next).length) { say(insName(id) + ' would go nowhere: it needs the Master or a send'); return; }
    const err = routingError(S.project, next);
    if (err) { say('Can’t do that: ' + err); return; }
    void commit([{ op: 'putInsert', insert: next }], label);
    say(done);
  };
  const routeTrack = (i: number, to: Id) => {
    const t = S.project.tracks[i]; if (!t || t.insert === to) return;
    A.setTrack(i, { insert: to }, 'Route track');
    say(t.name + ' → ' + insName(to));
  };
  const addSend = (from: Id, to: Id) => {
    if (from === to || to === 0) { if (to === 0 && from !== 0) putIns(from, m => ({ ...m, master: true }), 'Route to Master', insName(from) + ' → Master'); return; }
    if (sendsOf(S.project.inserts.find(x => x.id === from)!).some(s => s.to === to)) { say(insName(from) + ' already sends to ' + insName(to)); return; }
    putIns(from, m => ({ ...m, sends: [...sendsOf(m), { to, gain: 0.5 }] }), 'Add send', insName(from) + ' now sends to ' + insName(to) + ' (50%)');
  };

  const edges = createMemo<Edge[]>(() => {
    const out: Edge[] = [];
    g().tracks.forEach(({ t, i }, k) => {
      const to = pos(t.insert);
      out.push({ x1: COL.track + TW, y1: y(k) + NODE_H / 2, x2: to.x, y2: to.y + NODE_H / 2, color: t.color, w: wid(t.vol), label: t.name + ' → ' + insName(t.insert),
        cut: () => (t.insert === 0 ? say(t.name + ' already plays straight into the Master') : routeTrack(i, 0)) });
    });
    for (const m of [...g().firstCol, ...g().busCol]) {
      const from = pos(m.id);
      for (const s of sendsOf(m)) {
        const to = pos(s.to);
        out.push({ x1: from.x + from.w, y1: from.y + NODE_H / 2, x2: to.x, y2: to.y + NODE_H / 2, color: m.color, w: 1.5, dash: true, label: m.name + ' → ' + insName(s.to) + ' (' + Math.round(s.gain * 100) + '%)',
          cut: () => putIns(m.id, x => ({ ...x, sends: sendsOf(x).filter(o => o.to !== s.to) }), 'Remove send', 'Send ' + m.name + ' → ' + insName(s.to) + ' removed') });
      }
      if (toMaster(m)) out.push({ x1: from.x + from.w, y1: from.y + NODE_H / 2, x2: COL.master, y2: y(0) + NODE_H / 2, color: m.color, w: wid(m.vol), label: m.name + ' → Master',
        cut: () => putIns(m.id, x => ({ ...x, master: false }), 'Unhook from Master', m.name + ' no longer goes to the Master (only its sends)') });
    }
    return out;
  });

  const startDrag = (e: PointerEvent, d: { kind: 'track'; i: number } | { kind: 'ins'; id: Id }, x0: number, y0: number) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const r = box.getBoundingClientRect();
    const at = (ev: PointerEvent) => ({ x: ev.clientX - r.left + box.scrollLeft, y: ev.clientY - r.top + box.scrollTop });
    setDrag({ ...d, x0, y0, ...at(e) } as Drag);
    const move = (ev: PointerEvent) => {
      setDrag(v => v && ({ ...v, ...at(ev) }));
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-flow-ins]') as HTMLElement | null;
      setOver(el ? Number(el.dataset.flowIns) : null);
    };
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      const v = drag(), to = over(); setDrag(null); setOver(null);
      if (!v || to == null) return;
      if (v.kind === 'track') routeTrack(v.i, to); else addSend(v.id, to);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const openIns = (id: Id) => { A.selectInsert(id); showMixer(); };

  return (
    <Show when={flowOpen()}>
      <div class="sf-view" role="region" aria-label="Signal flow">
        <div class="sm-head">
          <b>Signal flow</b>
          <label class="sf-all"><input type="checkbox" checked={all()} onChange={e => setAll(e.currentTarget.checked)} /> show every track and insert</label>
          <button type="button" class="sm-close" onClick={closeFlow}>Back to the tracks ✕</button>
        </div>
        <div class="sf-help">
          <span><b>●</b> drag a track's dot onto an insert or MASTER to route it</span>
          <span><b>●</b> drag an insert's dot onto another insert to send to it</span>
          <span><b>✕</b> on a line unhooks it</span>
          <span>click an insert to open it in the Mixer · double-click a track to open it</span>
        </div>
        <div class="sf-box" ref={box}>
          <div class="sf-canvas" style={{ height: height() + 'px' }}>
            <svg class="sf-lines" width="1160" height={height()}>
              <For each={edges()}>{e => <path d={curve(e)} stroke={e.color} stroke-width={e.w} stroke-dasharray={e.dash ? '5 4' : undefined} fill="none" opacity=".75" />}</For>
              <path d={`M${COL.master + 140} ${y(0) + NODE_H / 2} L${COL.master + 170} ${y(0) + NODE_H / 2}`} stroke="#f1efeb" stroke-width="4" />
              <Show when={drag()}>{d => <path d={curve({ x1: d().x0, y1: d().y0, x2: d().x, y2: d().y })} stroke={accentHex()} stroke-width="2" stroke-dasharray="5 4" fill="none" />}</Show>
            </svg>
            <For each={edges()}>{e => (
              <button type="button" class="sf-cut" style={{ left: (e.x1 + e.x2) / 2 - 9 + 'px', top: (e.y1 + e.y2) / 2 - 9 + 'px' }} title={'Unhook: ' + e.label} onClick={e.cut}>✕</button>
            )}</For>
            <div class="sf-col-l" style={{ left: COL.track + 'px' }}>Tracks</div>
            <div class="sf-col-l" style={{ left: COL.ins + 'px' }}>Inserts</div>
            <Show when={g().busCol.length}><div class="sf-col-l" style={{ left: COL.bus + 'px' }}>Buses (sends)</div></Show>
            <For each={g().tracks}>{({ t, i }, k) => (
              <div class="sf-node sf-track" style={{ left: COL.track + 'px', top: y(k()) + 'px', '--nc': t.color, width: TW + 'px' }} onDblClick={() => { closeFlow(); openTrackView(i); }} title="Double-click to open this track">
                <i /><b>{t.name}</b><small>{S.project.clips.filter(c => c.track === i).length} clips · → {insName(t.insert)}</small>
                <span class="sf-port" title="Drag onto an insert or MASTER to route this track there" onPointerDown={e => startDrag(e, { kind: 'track', i }, COL.track + TW, y(k()) + NODE_H / 2)} />
              </div>
            )}</For>
            <For each={[...g().firstCol, ...g().busCol]}>{m => {
              const p = () => pos(m.id);
              return (
                <div role="button" tabindex={0} class={['sf-node sf-ins', { over: over() === m.id }]} data-flow-ins={m.id} style={{ left: p().x + 'px', top: p().y + 'px', '--nc': m.color, width: IW + 'px' }}
                  onClick={() => openIns(m.id)} onKeyDown={e => { if (e.key === 'Enter') openIns(m.id); }} title={'Open ' + m.name + ' in the Mixer'}>
                  <i /><b>{m.name}</b><small>Insert {insNo(m.id)} · {m.fx.length} effect{m.fx.length === 1 ? '' : 's'}{sendsOf(m).length ? ' · ' + sendsOf(m).length + ' send' + (sendsOf(m).length > 1 ? 's' : '') : ''}{toMaster(m) ? '' : ' · not to Master'}</small>
                  <span class="sf-port" title="Drag onto another insert to send to it (or onto MASTER to route it there)" onClick={e => e.stopPropagation()} onPointerDown={e => startDrag(e, { kind: 'ins', id: m.id }, p().x + IW, p().y + NODE_H / 2)} />
                </div>
              );
            }}</For>
            <div role="button" tabindex={0} class={['sf-node sf-master', { over: over() === 0 }]} data-flow-ins={0} style={{ left: COL.master + 'px', top: y(0) + 'px', width: '140px' }} onClick={() => openIns(0)}>
              <b>MASTER</b><small>{S.project.inserts.find(m => m.id === 0)?.fx.length ?? 0} effects</small>
            </div>
            <div class="sf-out" style={{ left: COL.master + 176 + 'px', top: y(0) + 12 + 'px' }}>your interface</div>
          </div>
        </div>
      </div>
    </Show>
  );
}
