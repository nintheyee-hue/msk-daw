// Mix Doctor: plays the song for a few seconds (or listens to what already plays), collects each
// insert's levels from telemetry and the mix assistant's collisions, then lists the problems
// (lib/mixDoctor.ts) with a one-click fix each. Every fix is one undo step.
import { createSignal } from 'solid-js';
import type { Collision } from '../api/telemetry';
import type { Id, Op } from '../api/types';
import { ACTIVE, diagnose, faderBy, type Fix, type Heard, type Problem } from '../lib/mixDoctor';
import { insertOp, play, stop } from './actions';
import { commit } from './edit';
import { collisions, fixCollision } from './mixAssist';
import { insName, S } from './store';
import { onFrameTap } from './telemetry';
import { say, U } from './ui';

export const LISTEN_S = 12;
const [phase, setPhase] = createSignal<'idle' | 'listening' | 'done'>('idle');
const [progress, setProgress] = createSignal(0);
const [problems, setProblems] = createSignal<Problem[]>([]);
const [fixed, setFixed] = createSignal<Record<string, boolean>>({});
export { phase, progress, problems, fixed };

let heard: Heard = { frames: 0, ins: new Map(), collisions: [] };
let untap: (() => void) | null = null, timer = 0, startedPlay = false;
const seen = new Map<string, Collision>();

export const nameOf = (id: Id) => {
  if (id === 0) return 'Master';
  const m = S.project.inserts.find(x => x.id === id);
  return m ? m.name || insName(m) : 'Insert ' + id;
};

function take(f: { playing: boolean; patBeat: number; ins: Map<number, { l: number; r: number; rl: number; rr: number }>; collisions: Collision[] }) {
  if (!f.playing && f.patBeat < 0) return;
  heard.frames++;
  for (const [id, v] of f.ins) {
    let s = heard.ins.get(id);
    if (!s) heard.ins.set(id, s = { peak: 0, rmsSum: 0, lSum: 0, rSum: 0, active: 0 });
    s.peak = Math.max(s.peak, v.l, v.r);
    const rms = (v.rl + v.rr) / 2;
    if (rms > ACTIVE) { s.active++; s.rmsSum += rms; s.lSum += v.rl; s.rSum += v.rr; }
  }
  for (const c of f.collisions) seen.set(c.masker + ':' + c.protect, c);
}

/** Starts a check: plays from the start marker when nothing plays, listens LISTEN_S seconds. */
export async function startCheck() {
  if (phase() === 'listening') return;
  heard = { frames: 0, ins: new Map(), collisions: [] }; seen.clear();
  setFixed({}); setProblems([]); setProgress(0); setPhase('listening');
  untap?.(); untap = onFrameTap(take);
  startedPlay = !U.playing && !U.patPlaying;
  if (startedPlay) await play();
  const t0 = performance.now();
  clearInterval(timer);
  timer = window.setInterval(() => {
    const p = (performance.now() - t0) / (LISTEN_S * 1000);
    setProgress(Math.min(1, p));
    if (p >= 1) void finish();
  }, 100);
}

/** Ends the check early (or on time) and shows what was found. */
export async function finish() {
  if (phase() !== 'listening') return;
  clearInterval(timer); untap?.(); untap = null;
  if (startedPlay && U.playing) await stop();
  for (const c of collisions()) seen.set(c.masker + ':' + c.protect, c);
  heard.collisions = [...seen.values()];
  setProblems(diagnose(S.project.inserts, heard, nameOf));
  setProgress(1); setPhase('done');
}

/** Closing the panel mid-check: stop listening without a report. */
export function cancelCheck() {
  if (phase() !== 'listening') return;
  clearInterval(timer); untap?.(); untap = null;
  if (startedPlay && U.playing) void stop();
  setPhase('idle');
}

function fixOps(f: Fix): Op[] {
  const ins = S.project.inserts;
  if (f.kind === 'vol') return f.changes.map(c => {
    const m = ins.find(x => x.id === c.id);
    return m ? insertOp(c.id, { vol: faderBy(m.vol, c.db) }) : null;
  }).filter((o): o is Op => !!o);
  if (f.kind === 'unsolo') return f.ids.map(id => insertOp(id, { solo: false })).filter((o): o is Op => !!o);
  if (f.kind === 'mono') { const o = insertOp(f.id, { width: 0 }); return o ? [o] : []; }
  return [];
}

/** Applies one problem's fix (one undo step). */
export async function applyFix(p: Problem): Promise<boolean> {
  if (!p.fix || fixed()[p.key]) return false;
  const a = p.fix.act;
  if (a.kind === 'unmask') await fixCollision(a.c);
  else {
    const ops = fixOps(a);
    if (!ops.length) return false;
    await commit(ops, 'Mix Doctor: ' + p.fix.label.toLowerCase());
    say('Mix Doctor: ' + p.fix.label);
  }
  setFixed(x => ({ ...x, [p.key]: true }));
  return true;
}

/** Applies every fix not applied yet, one after another. */
export async function fixAll() {
  let n = 0;
  for (const p of problems()) if (p.fix && !fixed()[p.key] && await applyFix(p)) n++;
  say(n ? `Mix Doctor: ${n} fix${n === 1 ? '' : 'es'} applied. Ctrl+Z undoes them one by one.` : 'Mix Doctor: nothing left to fix');
}
