import { rememberSample } from './recentSamples';
// Pattern commands: the current pattern (FL's pattern selector), the Channel Rack and Piano roll
// windows, pattern and channel edits, auditions and the pattern loop preview.
// Every edit is an op (putPattern / putChannel / removeChannel) and one undo step.
import { openOwn, toggleOwn } from './windowSync';
import { pageZoom } from '../lib/pageZoom';
import { createRoot, untrack } from 'solid-js';
import { forwardToMain } from '../lib/detached';
import { createSignal, watch } from '../lib/reactive';
import { inFilter, liveFilter, type RackFilter } from '../lib/rackGroups';
import { topFloating } from './winOrder';
import { t, tName, soundName } from '../lib/i18n';
import { HYBRID_DEFAULT_INSTRUMENT, hybridView, newHybridChannel, newSynthChannel } from '../lib/synth';
import { nextChannelColor } from '../lib/color';
import { prefs } from './prefs';
import { be } from '../api/backend';
import { keysInstrument } from '../lib/keysCatalog';
import { KEYS_DEFAULT_INSTRUMENT, KEYS_DYNAMICS, MB_BODY, MB_BRIGHTNESS, MB_MECHANICAL, MB_RELEASE, MB_RING, MB_SPREAD, SAMPLE_ROOT, samplerDefault, TOTAL_BEATS, tuneActive, VOL_UNITY, type Clip, type Channel, type Fx, type Id, type LibFile, type Note, type Op, type Pattern, type PluginInfo, type Project } from '../api/types';
import { baseName, clamp, mod } from '../lib/format';
import { barBeatsAt, compiledSig } from '../lib/signatures';
import { barOf, barsText, burnChannelLoop, cloneNotes, loopStepsOf, notesText, setChannelLoop, stepsOf, transposeChannels } from '../lib/pattern';
import { exclusiveSoloOps, toggleLight } from '../lib/audibility';
import { fitOnScreen, rackFitWidth } from '../lib/rack';
import { dockKeyAction } from '../lib/layout';
import { commit, enqueue, resync } from './edit';
import { newClip, newTrack } from '../lib/clipOps';
import { factoryFile, libPath } from '../lib/factory';
import { freeTrack } from '../lib/recTarget';
import type { Part } from '../lib/producer';
import { planMoveNotes } from '../lib/moveNotes';
import { allocId, arrVersion, findFx, plain, plainNotes, rawOf, S } from './store';
import { curBeat, tele } from './telemetry';
import { loopSpan, type BeatRange } from '../lib/patLoop';
import { docked, say, setU, tucked, U } from './ui';
import { warnIfNoAudio } from './audioWatch';
import { markPlayCmd } from './telemetry';
import { lowestTop } from '../ui/drag';
import { leaveMixView } from './mixView';
import { planRoute, rangeSelect, routeNewChannels, toggleSelect } from '../lib/mixer';

/** Channel Rack geometry shared with the view (sizes the window to its content). */
export const RACK_LEFT = 244, RACK_HEAD = 34, RACK_ROW = 30; // board 2A: 30px rows, the left column fits the 130px name pill
/** Frame around the step grid (px): left of the first step and right of the last; above and below the rows. */
export const RACK_PAD_X = 10, RACK_PAD_Y = 8;
/** The column of select lights right of the step grid (FL), px. */
export const RACK_SEL_W = 18;
/** Horizontal room around the step grid in the rack: its left margin, the select lights, the border. */
export const RACK_FRAME_X = RACK_PAD_X + RACK_SEL_W + 2;
/**
 * Channel Rack step cell width and the inset of its button (px), per the "Step spacing" setting.
 * Every spacing keeps a 16 px button; only the gap between neighbours grows (4 / 8 / 12 px).
 * Fixed per setting: resizing the window shows more or fewer steps (the grid scrolls) instead of
 * stretching or squeezing them.
 */
export const RACK_SPACINGS = { normal: { cw: 20, pad: 2 }, roomy: { cw: 24, pad: 4 }, wide: { cw: 28, pad: 6 } } as const;
export type RackSpacing = keyof typeof RACK_SPACINGS;
const spacing = () => RACK_SPACINGS[prefs().rackSpacing] ?? RACK_SPACINGS.normal;
/** Step cell width in the Channel Rack (px). */
export const stepW = () => spacing().cw;
/** Inset of a step button inside its cell (px): half the gap between two buttons. */
export const stepPad = () => spacing().pad;
/** The Channel Rack window's narrowest width (px). */
export const RACK_MIN_W = 480;

/** The pattern the engine loops on its own (PAT mode / preview). */
let previewId: Id | null = null;

const PCOLORS = ['#4f8ef7', '#e0a44a', '#7c8cf8', '#47b8a8', '#d9678f', '#5fbf8a', '#9a8cf0', '#69c3d6'];

export const patById = (id: Id | undefined | null) => (id == null ? undefined : S.project.patterns.find(p => p.id === id));
export const chanById = (id: Id | undefined | null) => (id == null ? undefined : S.project.channels?.find(c => c.id === id));
export const channels = () => S.project.channels ?? [];
/** The current pattern (the toolbar's pattern selector); the first one when it is gone. */
export const curPat = () => patById(U.pat) ?? S.project.patterns[0];
/** The selected channel (Piano roll, graph editor, typing keyboard); the first one when it is gone. */
export const selChan = () => chanById(U.selCh) ?? channels()[0];

// ---------------------------------------------------------------- current pattern

/** Make `id` the current pattern (FL's pattern selector): the rack, the roll and PAT mode follow, and the playlist paints it. */
export function setCurPattern(id: Id, quiet = false) {
  const pt = patById(id); if (!pt) return;
  // keep the selected channel; with none yet, the first one this pattern plays
  const selCh = chanById(U.selCh) ? U.selCh : channels().find(c => pt.notes.some(n => n.ch === c.id))?.id ?? channels()[0]?.id ?? null;
  setU({ pat: id, selCh, cur: { kind: 'pat', ref: id, clipId: null } });
  if (!quiet) say(t('b.st.curPat', { n: S.project.patterns.indexOf(pt) + 1, name: pt.name }));
}
createRoot(() => {
  // a pattern picked in the playlist or the browser (the paint brush) becomes the current one
  // (its fields, not its identity: a store write merges into the same object)
  watch(() => (U.cur?.kind === 'pat' ? U.cur.ref : null), ref => { if (ref != null && ref !== U.pat && patById(ref)) setU('pat', ref); });
  // PAT mode keeps looping the current pattern when it changes (FL)
  watch(() => curPat()?.id, id => { if (id != null && U.patPlaying && previewId !== id) void togglePreview(id); }, { defer: true });
});
/**
 * After the user switched patterns: a pattern that changed with no pattern window open would be
 * invisible (and a closed rack is hard to find), so the Channel Rack shows it. An open Piano roll
 * or rack already follows the current pattern; the Mix view is left alone.
 */
export function showPatternWindow() {
  if (!U.rackWin && !U.rollWin && !U.mixView) openRack();
}
/** Numpad + / −: the next / previous pattern (wraps). */
export function stepPattern(d: number) {
  const ps = S.project.patterns; if (!ps.length) return;
  const i = Math.max(0, ps.findIndex(p => p.id === curPat()?.id));
  setCurPattern(ps[mod(i + d, ps.length)].id);
  showPatternWindow();
}
/** The blank pattern the wheel opened past the last one; dropped again if left untouched (FL). */
let scratchPat: Id | null = null;
const isBlank = (p: Pattern) => !p.notes.length && !S.project.clips.some(c => c.kind === 'pat' && c.ref === p.id);
/**
 * The wheel over a pattern selector (FL): previous / next without wrapping; past the last pattern a
 * new blank one. That blank pattern only stays once something is put in it: wheeling back off it
 * removes it again, so browsing does not leave a trail of empty patterns.
 */
export function scrollPattern(d: number) {
  const ps = S.project.patterns; if (!ps.length) return;
  const i = Math.max(0, ps.findIndex(p => p.id === curPat()?.id));
  if (d > 0 && i === ps.length - 1) {
    if (isBlank(ps[i])) { showPatternWindow(); return; } // already on a blank one: nothing to add
    newPattern(); scratchPat = curPat()?.id ?? null;
    showPatternWindow();
    return;
  }
  const j = clamp(i + d, 0, ps.length - 1); if (j === i) return;
  const left = ps[i];
  setCurPattern(ps[j].id);
  if (left.id === scratchPat) {
    scratchPat = null;
    if (isBlank(left)) commit([{ op: 'removePattern', id: left.id }], t('b.st.delPat'));
  }
  showPatternWindow();
}
/** Numpad 1–9: the n-th pattern (1-based). */
export function pickPatternNum(n: number) {
  const pt = S.project.patterns[n - 1];
  if (!pt) { say(t('b.st.noPatN', { n })); return; }
  setCurPattern(pt.id);
  showPatternWindow();
}
/** F4: the first empty pattern after the current one, or a new one (FL "next empty pattern"). */
export function nextEmptyPattern() {
  const ps = S.project.patterns, i = ps.findIndex(p => p.id === curPat()?.id);
  const empty = [...ps.slice(i + 1), ...ps.slice(0, Math.max(0, i))].find(p => !p.notes.length);
  if (empty) setCurPattern(empty.id); else newPattern();
  showPatternWindow();
}

// ---------------------------------------------------------------- windows

type WinKey = 'rackWin' | 'rollWin';
const dockOf = (k: WinKey) => docked(k === 'rackWin' ? 'rack' : 'roll');
/** The Channel Rack / Piano roll is open as a floating window (not docked): it counts among the window layer's windows. */
export const rackFloating = () => !!U.rackWin && !docked('rack');
export const rollFloating = () => !!U.rollWin && !docked('roll');
/** Bring a pattern window to the front of the window layer (showing the layer if it was tucked away). A docked panel has no front. */
function front(k: WinKey) {
  const w = U[k]; if (!w || dockOf(k)) return;
  if (w.z === U.zTop && !tucked(w.z)) return;
  const z = U.zTop + 1;
  setU('zTop', z); setU(k, 'z', z);
}
export const rackFront = () => front('rackWin');
export const rollFront = () => front('rollWin');
/** The window is open and visible on top of every other floating window. */
/** The floating pattern window is the one in front of every floating window (F6 / F7 then hide it). */
function onTop(k: WinKey) {
  return !!U[k] && !dockOf(k) && topFloating()?.kind === (k === 'rackWin' ? 'rack' : 'roll');
}
const SEL: Record<WinKey, string> = { rackWin: '.rackwin', rollWin: '.rollwin' };
/** The pattern window (floating or docked) has the keyboard. */
const hasFocus = (k: WinKey) => !!document.querySelector(SEL[k])?.contains(document.activeElement);
/** Give a pattern window the keyboard once it is on screen. */
const focusSoon = (k: WinKey) => requestAnimationFrame(() => (document.querySelector(SEL[k]) as HTMLElement | null)?.focus({ preventScroll: true }));

/**
 * The Channel Rack's width for a pattern of `steps` steps at window position `x`: the pattern and
 * its greyed extra bar at the comfortable step width, up to ~4 bars and the screen's right edge.
 */
export const rackWidthFor = (steps: number, x: number) => rackFitWidth(steps, { left: RACK_LEFT, cw: stepW(), pad: RACK_FRAME_X, min: RACK_MIN_W, room: window.innerWidth - x - 10 });
/** The rack's place and width for `steps` steps: as wide as the pattern needs, sliding left before it would scroll (the screen is the only limit). */
export const rackPlaceFor = (steps: number, x: number) => fitOnScreen(x, rackWidthFor(steps, 10), window.innerWidth);
/** F6: open the Channel Rack (or bring it to the front). */
export function openRack() {
  if (openOwn('rack')) return;
  leaveMixView(); // the pattern windows live in the arrange layout
  if (!S.project.patterns.length) { say(t('b.st.noPatterns')); return; }
  if (docked('rack')) focusSoon('rackWin');
  if (U.rackWin) { rackFront(); return; }
  const pt = curPat()!, rows = Math.max(4, channels().length + 1);
  const w = rackWidthFor(stepsOf(pt), 30);
  const need = RACK_HEAD + rows * RACK_ROW + 12 + 2 * RACK_PAD_Y;
  const z = U.zTop + 1;
  // where it was when it was last closed (kept on screen), else centred under the toolbar
  const g = U.rackFloat;
  const x = g ? clamp(g.x, 0, Math.max(0, window.innerWidth - 120)) : Math.max(20, Math.round((window.innerWidth - w) / 2));
  const y = g ? clamp(g.y, 0, lowestTop()) : 64;
  const h = clamp(Math.max(need, g?.h ?? 0), 220, Math.max(220, window.innerHeight - y - 20));
  // as wide as when it was closed if that is wider (patterns browsed before), like FL
  const fit = rackPlaceFor(stepsOf(pt), x), pl = g && g.w > fit.w ? fitOnScreen(x, g.w, window.innerWidth) : fit;
  // a docked rack keeps the floating place for when it floats again; opening it docked does not show the window layer
  setU({ zTop: z, rackWin: { x: pl.x, y, w: pl.w, h, z } });
}
/** Close the Channel Rack; it reopens where it was (`rackFloat`: kept across restarts). */
export function closeRack() { const w = U.rackWin; if (w) setU('rackFloat', { x: w.x, y: w.y, w: w.w, h: w.h }); setU('rackWin', null); }
/** A docked panel's F6 / F7: show it, give it the keyboard, or hide it when it already has the keyboard. */
function dockKey(k: WinKey, open: () => void, close: () => void) {
  const a = dockKeyAction(!!U[k], hasFocus(k));
  if (a === 'hide') close(); else if (a === 'show') open(); else focusSoon(k);
}
export function toggleRack() {
  if (toggleOwn('rack')) return;
  if (leaveMixView()) return openRack(); // F6 in the Mix view: back to arrange, rack shown
  if (U.layers && docked('rack')) return U.rackWin ? closeRack() : openRack(); // Layers: out of the stack, back in it
  if (docked('rack')) return dockKey('rackWin', openRack, closeRack);
  if (onTop('rackWin')) closeRack(); else openRack();
}
/** View menu: show / hide the Channel Rack (the check mark is whether it is open). */
export function toggleRackShown() { if (toggleOwn('rack')) return; if (leaveMixView()) return openRack(); if (docked('rack')) { if (U.rackWin) closeRack(); else openRack(); } else toggleRack(); }
/** A pattern panel that was docked floats again: kept on screen, in front, with the keyboard. */
export function patWinFloated(which: 'rack' | 'roll') {
  const k: WinKey = which === 'rack' ? 'rackWin' : 'rollWin';
  if (!U[k]) return;
  keepOnScreen(); front(k); focusSoon(k);
}

/** F7: open the Piano roll on `ch` (default: the selected channel), or bring it to the front. */
export function openRoll(ch?: Id) {
  // a detached Channel rack (or mixer …) cannot show the roll: the main window opens it
  if (forwardToMain('roll', { t: 'open', what: 'roll', ch: ch ?? U.selCh })) return;
  leaveMixView();
  if (!S.project.patterns.length) { say(t('b.st.noPatterns')); return; }
  if (ch != null) selectChannel(ch);
  if (!selChan()) { say(t('b.st.noChannels')); return; }
  if (openOwn('roll')) return;
  // the roll takes the keyboard (tools, arrows, Ctrl+C/V) as soon as it is shown
  focusSoon('rollWin');
  if (U.rollWin) { rollFront(); return; }
  const z = U.zTop + 1, g = U.rollFloat, W = window.innerWidth, H = window.innerHeight;
  // full screen by default, like FL's piano roll (a melody needs the room; the Channel Rack stays
  // one F6 away). A window the user made smaller reopens where they left it.
  // lifted out of the stack: exactly where and as big as it was left
  if (g && U.layers && !docked('roll')) { setU({ zTop: z, rollMax: false, rollWin: { x: clamp(g.x, 0, Math.max(0, W - 120)), y: clamp(g.y, 0, lowestTop()), w: g.w, h: g.h, z } }); return; }
  if (g && !U.rollMax) {
    // Infinite: never reopens small: at least 75% of the window wide and 70% tall
    const w = clamp(Math.max(g.w, Math.round(W * 0.75)), 640, Math.max(640, W - 20)), h = clamp(Math.max(g.h, Math.round(H * 0.7)), 360, Math.max(360, H - 20));
    setU({ zTop: z, rollWin: { x: clamp(g.x, 0, Math.max(0, W - 120)), y: clamp(g.y, 0, lowestTop()), w, h, z } });
    return;
  }
  setU({ zTop: z, rollMax: true, rollWin: { ...fullArea(), z } });
}
/** Everything under the toolbar: where the maximised Piano roll goes (it covers the browser and the mixer too). */
function fullArea() {
  // a CSS interface zoom (browser fallback, see prefs.applyScale) scales what the screen measures:
  // the window's own size is set in unzoomed pixels
  const z = pageZoom();
  const W = window.innerWidth / z, H = window.innerHeight / z;
  const y = Math.round((document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 54 * z) / z);
  // the transport bar at the bottom (Infinite look) stays visible: the roll ends above it, so its
  // own tool row (Snap, tools) is never hidden behind the play controls
  const tp = document.querySelector('.inf-tpbar')?.getBoundingClientRect();
  const bottom = tp && tp.height > 0 && tp.top / z > y ? Math.round(tp.top / z) : H;
  return { x: 0, y, w: Math.max(640, W), h: Math.max(360, bottom - y) };
}
let rollRestore: { x: number; y: number; w: number; h: number } | null = null;
/** Double-click on the floating Piano roll's title bar: go back to the size before, or fill the screen again. Docked, it has no such size. */
export function toggleRollMax() {
  const w = U.rollWin; if (!w || docked('roll')) return;
  // filling the screen brings it to the front too (FL), so a Channel Rack raised in front of it
  // does not stay on top of the maximised roll
  if (!U.rollMax) { rollRestore = { x: w.x, y: w.y, w: w.w, h: w.h }; const z = U.zTop + 1; setU({ zTop: z, rollMax: true }); setU('rollWin', v => v && { ...v, ...fullArea(), z }); return; }
  const W = window.innerWidth, H = window.innerHeight;
  const b = rollRestore ?? { w: clamp(Math.round(W * 0.62), 640, W - 40), h: clamp(Math.round(H * 0.58), 360, H - 100), x: Math.round(W * 0.19), y: 96 };
  setU('rollMax', false);
  setU('rollWin', v => v && { ...v, ...b });
}
/** A drag or resize of the Piano roll's frame: it is no longer full screen. */
export function rollMoved() { if (U.rollMax) setU('rollMax', false); }
/** Close the Piano roll; it reopens where it was (`rollFloat`: kept across restarts). */
export function closeRoll() { const w = U.rollWin; if (w) setU('rollFloat', { x: w.x, y: w.y, w: w.w, h: w.h }); setU('rollWin', null); }
export function toggleRoll() {
  if (toggleOwn('roll')) return;
  if (leaveMixView()) return openRoll();
  if (U.layers && docked('roll')) return U.rollWin ? closeRoll() : openRoll();
  if (docked('roll')) return dockKey('rollWin', () => openRoll(), closeRoll);
  if (onTop('rollWin')) closeRoll(); else openRoll();
}
/** View menu: show / hide the Piano roll (the check mark is whether it is open). */
export function toggleRollShown() { if (toggleOwn('roll')) return; if (leaveMixView()) return openRoll(); if (docked('roll')) { if (U.rollWin) closeRoll(); else openRoll(); } else toggleRoll(); }
/** Escape: close the top floating pattern window when it is above every effect window (never a docked panel). True when one closed. */
/**
 * Open a pattern (make it current, show the Channel Rack). `dbl`: the Playlist's double-click (the
 * grid, or its "Edit pattern" menu item): with the setting on (FL's "Edit patterns in > Piano
 * roll"), a pattern that plays through exactly one channel opens the Piano roll on that channel
 * instead; several channels (or none) always open the rack, which shows every row. Every other
 * caller (a Browser click, the pattern panel's Open) keeps the rack — a click on a browser row
 * must not throw a full-screen roll, and its tooltip says so.
 */
export function openPattern(id: Id, dbl = false) {
  setCurPattern(id, true);
  const pt = patById(id); if (!pt) return;
  const used = [...new Set(pt.notes.map(n => n.ch))];
  if (used.length !== 1 || !chanById(used[0])) return openRack();
  selectChannel(used[0]);
  if (dbl && prefs().dblPatternRoll) openRoll(used[0]); else openRack();
}
/** Select a channel; the mixer follows to the insert it plays through (FL), so mixing it needs no hunt for the strip. */
export function selectChannel(id: Id) {
  if (U.chSel.length) setU('chSel', []);
  if (U.selCh === id) return;
  setU('selCh', id);
  // the global MIDI links' selected-channel targets follow the selection: the boot-time
  // watcher on U.selCh (App onMount) tells the engine — other writers of selCh (project
  // restore, channel removal, multi-select bookkeeping) reach it the same way
  const ins = chanById(id)?.insert, m = ins ? S.project.inserts.find(x => x.id === ins) : undefined;
  if (m && U.mixSel !== m.id) setU({ mixSel: m.id, fxSel: m.fx[0]?.id ?? null });
}

/** Shift+click on a channel name: select the channels from the selected one to this one (the selected one stays the anchor). */
export function selectChannelRange(id: Id) {
  const anchor = selChan()?.id ?? null;
  if (anchor == null) return selectChannel(id);
  setU('chSel', rangeSelect(channels().map(c => c.id), anchor, id));
}
/** Shift+Ctrl+click: add the channel to the selection or take it out. */
export function toggleChannelSelected(id: Id) {
  const anchor = selChan()?.id ?? null;
  const next = toggleSelect(U.chSel.filter(x => chanById(x)), anchor, id);
  if (!next.length) return setU('chSel', []);
  // the anchor (the Piano roll's channel) stays a selected one
  if (anchor == null || !next.includes(anchor)) setU('selCh', next[next.length - 1]);
  setU('chSel', next.length > 1 ? next : []);
}
/** Selects exactly these channels (Ctrl+drag over the rack); the Piano roll's channel stays one of them. */
export function selectChannels(ids: Id[]) {
  if (!ids.length) return;
  if (U.selCh == null || !ids.includes(U.selCh)) setU('selCh', ids[0]);
  setU('chSel', ids.length > 1 ? ids : []);
}
/** The selected Channel Rack channels, in rack order: the multi-selection, else the selected channel (as the rack highlights it; none without channels). */
export function selectedChannels(): Channel[] {
  if (!U.chSel.length) { const c = selChan(); return c ? [c] : []; }
  const ids = new Set(U.chSel);
  return channels().filter(c => ids.has(c.id));
}
export const isChannelSelected = (id: Id) => (U.chSel.length ? U.chSel.includes(id) : selChan()?.id === id);

/**
 * FL's Ctrl+L / Shift+Ctrl+L: route the selected channels to the insert `insId`, or one per insert
 * from it on (creating the missing inserts, named after their channel). One undo step.
 */
export function routeSelectedChannels(insId: Id, spread: boolean) {
  const cs = selectedChannels();
  if (!cs.length) { say(t('c.mv.noSel')); return; }
  const at = S.project.inserts.findIndex(m => m.id === insId);
  if (spread && at === 0) { say(t('c.mv.spreadMaster')); return; }
  const plan = planRoute(cs, S.project.inserts, insId, spread, allocId);
  if (!plan) return;
  const ops: Op[] = plan.create.map(n => ({ op: 'putInsert' as const, insert: { id: n.id, name: n.name, color: '#8b93a1', vol: VOL_UNITY, pan: 0, muted: false, solo: false, fx: [] } }));
  for (const [ch, ins] of plan.assign) { const c = chanById(ch); if (c && c.insert !== ins) ops.push(chanOp(c, { insert: ins })); }
  if (!ops.length) { say(t('c.mv.already')); return; }
  commit(ops, t(spread ? 'c.mv.undoSpread' : 'c.mv.undoRoute'));
  const label = (id: Id) => { const i = S.project.inserts.findIndex(m => m.id === id); return i === 0 ? 'Master' : t('b.pe.insWord', { n: i }); };
  const last = plan.assign[plan.assign.length - 1][1];
  say(spread
    ? t('c.mv.saySpread', { n: cs.length, from: label(insId), to: label(last) }) + (plan.create.length ? t('c.mv.sayNew', { n: plan.create.length }) : '')
    : t('c.mv.sayRoute', { names: cs.length > 3 ? t('c.mv.nChannels', { n: cs.length }) : cs.map(c => c.name).join(', '), to: label(insId) }));
}

// ---------------------------------------------------------------- patterns

/** The pattern with other notes. Copies only the new notes (once per frame of a drag: the old ones are dropped anyway). */
export const putNotes = (pt: Pattern, notes: Note[]): Op => {
  const { notes: _old, ...rest } = rawOf(pt);
  return { op: 'putPattern', pattern: { ...plain(rest), notes: plainNotes(notes) } };
};
export const patOp = (pt: Pattern, patch: Partial<Pattern>): Op => ({ op: 'putPattern', pattern: { ...plain(pt), ...plain(patch) } });
/** The channel's loop set/clear (`loop` steps, 0 clears — FL 20.1's channel looping). */
export const putChannelLoop = (pt: Pattern, ch: Id, loop: number): Op => ({ op: 'putPattern', pattern: plain(setChannelLoop(rawOf(pt), ch, loop)) });
/** The channel's loop burned into steps: every repeat a real step, loop gone (FL's "Burn to pattern"). */
export const putBurnLoop = (pt: Pattern, ch: Id): Op => ({ op: 'putPattern', pattern: plain(burnChannelLoop(rawOf(pt), ch)) });

const freshName = (base: string) => {
  const names = new Set(S.project.patterns.map(p => p.name));
  if (!names.has(base)) return base;
  for (let k = 2; ; k++) if (!names.has(base + ' ' + k)) return base + ' ' + k;
};
export function newPattern() {
  const n = S.project.patterns.length;
  // INHERIT the signature where the user is working (the playhead): a pattern created in a
  // 3/4 section gets 3-beat bars — and keeps them, wherever it is placed later
  const id = allocId(), bar = barBeatsAt(compiledSig(S.project.sigPoints), U.start);
  const pt: Pattern = { id, name: freshName('Pattern ' + (n + 1)), color: PCOLORS[n % PCOLORS.length], len: bar, minLen: bar, bar, notes: [] };
  commit([{ op: 'putPattern', pattern: pt }], t('b.pat.new'));
  setCurPattern(pt.id, true);
  say(t('b.st.newSay', { name: pt.name }));
}
/**
 * A new pattern made of `notes` (a take from the other side), `bars` long, named `base` (or
 * "base 2"...), made current: one undo step. Returns it.
 */
export function newPatternFrom(base: string, notes: Note[], bars: number, label: string): Pattern {
  const n = S.project.patterns.length, bar = barBeatsAt(compiledSig(S.project.sigPoints), U.start);
  const pt: Pattern = { id: allocId(), name: freshName(base), color: PCOLORS[n % PCOLORS.length], len: bar * bars, minLen: bar * bars, bar, notes: plainNotes(notes) };
  commit([{ op: 'putPattern', pattern: pt }], label);
  setCurPattern(pt.id, true);
  return pt;
}
/** Shift+Ctrl+C (FL "Clone"): a copy of the pattern right after it, made current. */
export function clonePattern(pt = curPat()) {
  if (!pt) return;
  const np: Pattern = { ...plain(pt), id: allocId(), name: freshName(pt.name) };
  commit([{ op: 'putPattern', pattern: np }], t('b.st.clonePat'));
  setCurPattern(np.id, true);
  say(t('b.st.clonedPat', { name: pt.name, to: np.name }));
}
/** Delete a pattern and every playlist clip that plays it (one undo step). */
export function deletePattern(pt = curPat()) {
  if (!pt) return;
  const clips = S.project.clips.filter(c => c.kind === 'pat' && c.ref === pt.id).map(c => c.id);
  const i = S.project.patterns.findIndex(p => p.id === pt.id);
  // the last pattern can go too: a fresh empty one takes its place (a project always has one)
  const fresh: Pattern | null = S.project.patterns.length > 1 ? null
    : { id: allocId(), name: 'Pattern 1', color: PCOLORS[0], len: pt.bar ?? 4, minLen: pt.bar ?? 4, bar: pt.bar ?? 4, notes: [] };
  commit([...(clips.length ? [{ op: 'removeClips', ids: clips } as Op] : []), { op: 'removePattern', id: pt.id }, ...(fresh ? [{ op: 'putPattern', pattern: fresh } as Op] : [])], t('b.st.delPat'));
  if (fresh) { setCurPattern(fresh.id, true); say(t('b.st.deletedPat', { name: pt.name, clips: clips.length })); return; }
  const next = S.project.patterns[Math.min(i, S.project.patterns.length - 1)];
  if (next) setCurPattern(next.id, true);
  say(t('b.st.deletedPat', { name: pt.name, clips: clips.length }));
}
export function renamePattern(pt: Pattern, name: string) {
  const v = name.trim(); if (!v || v === pt.name) return;
  commit([patOp(pt, { name: v })], t('b.st.renamePat'));
}
export function recolorPattern(pt: Pattern, color: string) { commit([patOp(pt, { color })], t('b.st.colorPat')); }
/**
 * FL "Split by channel": one new pattern per channel the pattern plays (named after the
 * channel), its clips replaced by one clip per channel on consecutive tracks.
 */
export function splitByChannel(pt = curPat()) {
  if (!pt) return;
  const used = channels().filter(c => pt.notes.some(n => n.ch === c.id));
  if (used.length < 2) { say(t('b.st.splitOne')); return; }
  const ops: Op[] = [], made: Pattern[] = [];
  for (const c of used) {
    const np: Pattern = { id: allocId(), name: freshName(pt.name + ' – ' + c.name), color: c.color, len: pt.len, minLen: pt.minLen ?? barOf(pt), bar: barOf(pt), swing: pt.swing, notes: plain(pt.notes.filter(n => n.ch === c.id)), ...(loopStepsOf(pt, c.id) > 0 ? { channelLoops: { [String(c.id)]: loopStepsOf(pt, c.id) } } : {}) };
    made.push(np); ops.push({ op: 'putPattern', pattern: np });
  }
  const old = S.project.clips.filter(c => c.kind === 'pat' && c.ref === pt.id);
  // one clip per channel on the tracks below the original; tracks that do not exist yet are
  // added (the clips used to pile up on the last track)
  let nt = S.project.tracks.length;
  const clips = [], need = old.length ? Math.max(...old.map(c => c.track)) + made.length : 0;
  for (; nt < need; nt++) ops.push({ op: 'putTrack', track: newTrack(allocId(), nt) });
  for (const c of old) for (let k = 0; k < made.length; k++) clips.push({ ...plain(c), id: allocId(), track: c.track + k, ref: made[k].id });
  if (old.length) ops.push({ op: 'removeClips', ids: old.map(c => c.id) }, { op: 'putClips', clips });
  ops.push({ op: 'removePattern', id: pt.id });
  commit(ops, t('b.st.splitPat'));
  setCurPattern(made[0].id, true);
  say(t('b.st.splitSay', { name: pt.name, n: made.length }));
}
/**
 * Moves notes `idx` of `pt` to a new pattern at the same steps (one undo step), made current.
 * The playlist keeps sounding the same: every clip of `pt` gets a clip of the new one beside it.
 */
export function moveNotesToNewPattern(pt: Pattern, idx: readonly number[]) {
  const P = rawOf(S.project), src = rawOf(pt);
  const chs = new Set(idx.map(i => src.notes[i]?.ch));
  const ch = chs.size === 1 ? channels().find(c => chs.has(c.id)) : undefined;
  const name = freshName(src.name + ' – ' + (ch?.name ?? t('b.st.movePart')));
  const color = ch?.color ?? PCOLORS[P.patterns.length % PCOLORS.length];
  const plan = planMoveNotes(plain(P), plain(src), idx, name, color, allocId);
  if (!plan) { say(t('b.pe.noSel')); return; }
  commit(plan.ops, t('b.st.moveNotes'));
  setCurPattern(plan.pattern.id, true);
  say(t(plan.placed ? 'b.st.movedNotesClips' : 'b.st.movedNotes', { x: notesText(plan.pattern.notes.length), name: plan.pattern.name, n: plan.placed }));
}
/** "+ bar": keep one more (empty) bar at the end of the pattern. */
/** One bar of the grid the pattern's bars use: the signature at its earliest clip (4/4 standalone). */
const patBar = (pt: Pattern) => barOf(pt);
/** "+ bar": keep one more (empty) bar at the end of the pattern. */
export function addBar(pt = curPat()) {
  if (!pt) return;
  const bar = patBar(pt);
  if (pt.len + bar > TOTAL_BEATS) return;
  commit([patOp(pt, { minLen: pt.len + bar })], t('b.st.patLen'));
  say(t('b.st.barsSay', { name: pt.name, bars: barsText((pt.len + bar) / bar) }));
}
/** "− bar": drop the last bar, with the notes that start in it (notes running into it end at the new end).
 * Refused while a channel loop would stick out of the shorter pattern (raise or burn it first). */
export function removeBar(pt = curPat()) {
  if (!pt) return;
  const bar = patBar(pt);
  if (pt.len <= bar) return;
  const newSteps = Math.round((pt.len - bar) * 4);
  const sticking = Object.entries(pt.channelLoops ?? {}).find(([, l]) => l > newSteps);
  if (sticking) {
    say(t('b.rk.loopBarTip', { n: sticking[1] }));
    return;
  }
  const end = (pt.len - bar) * 4;
  const gone = pt.notes.filter(n => n.step >= end - 1e-4).length;
  const notes = pt.notes.filter(n => n.step < end - 1e-4).map(n => (n.step + n.len > end ? { ...n, len: end - n.step } : n));
  commit([patOp(pt, { minLen: pt.len - bar, notes })], t('b.st.patLen'));
  say(t('b.st.barsSay', { name: pt.name, bars: barsText((pt.len - bar) / bar) }) + (gone ? t('b.st.barGone', { x: notesText(gone) }) : ''));
}

// ---------------------------------------------------------------- channels

/** The Channel Rack's group filter (FL's filter groups): every channel, the unsorted ones (''), or one group. */
const [rackFilterRaw, setRackFilter] = createSignal<RackFilter>(null);
/** The filter in force: one whose last channel left falls back to every channel. */
export const rackFilter = () => liveFilter(channels(), rackFilterRaw());
export { setRackFilter };
/** The channels the rack shows. */
export const rackChannels = () => { const f = rackFilter(); return f == null ? channels() : channels().filter(c => inFilter(c, f)); };

export function chanOp(c: Channel, patch: Partial<Channel> = {}, index?: number): Op {
  const ch = { ...plain(c), ...patch } as Channel;
  // a channel added while the rack shows one group joins it (FL)
  const f = rackFilter();
  if (f && ch.group === undefined && !channels().some(x => x.id === ch.id)) ch.group = f;
  if (!ch.group) delete ch.group;
  return { op: 'putChannel', channel: ch, ...(index != null ? { index } : {}) };
}
export function setChannel(c: Channel, patch: Partial<Channel>, label: string) { commit([chanOp(c, patch)], label); }
/** Channel audition uses the same mute and solo flags as the audio engine. */
export const chanAudible = (c: Channel, all: readonly Channel[] = channels()) => !c.mute && (!all.some(x => x.solo) || !!c.solo);

export function toggleChanMute(c: Channel) {
  const anySolo = channels().some(x => x.solo);
  const audible = !c.mute && (!anySolo || c.solo);
  const { muted, solo } = toggleLight(audible, anySolo);
  setChannel(c, { mute: muted, solo }, t('b.st.muteCh'));
  say(c.name + t(muted ? 'b.st.muted' : 'b.st.unmuted'));
}

export function toggleChanSolo(c: Channel) {
  const ops = exclusiveSoloOps(channels(), c, (item, solo) =>
    chanOp(item, { solo, mute: solo ? false : item.mute }));
  commit(ops, t('b.st.soloCh'));
  say(channels().some(x => x.solo) ? c.name + t('b.st.soloOn') : t('b.st.soloOff'));
}

/**
 * The ops that add `made` (`index`: the rack place of each, default the end): with "route new
 * channels to a free mixer insert" off, just the channels; on, each also lands on a mixer insert
 * of its own (FL): the first free one, else a new one after the last, named and coloured after
 * the channel. The inserts go first, so the whole thing stays one undo step with the channels.
 */
function addChannelOps(made: Channel[], index?: (k: number) => number | undefined): Op[] {
  if (!prefs().routeFreeInsert || !made.length) return made.map((c, k) => chanOp(c, {}, index?.(k)));
  const plan = routeNewChannels(rawOf(S.project), made, allocId);
  return [...plan.inserts.map(m => ({ op: 'putInsert', insert: m }) as Op), ...made.map((c, k) => chanOp(c, { insert: plan.ids[k] }, index?.(k)))];
}

/** A new channel of the built-in synth playing factory preset `name` (or the blank patch). */
export function addSynth(name: string | null) {
  const cat = S.catalog?.synth; if (!cat) { say(t('b.st.synthNA')); return; }
  const c = newSynthChannel(cat, allocId(), name, freshColor());
  commit(addChannelOps([c]), t('b.st.addSynth'));
  selectChannel(c.id);
  say(t('b.st.synthSay', { name: name ? soundName(name) : t('b.st.emptySound') }));
}
/** A new Hybrid channel playing factory preset `name` (or the grand piano's recordings alone). */
export function addHybrid(name: string | null) {
  const cat = S.catalog; if (!cat?.hybrid) { say(t('b.st.synthNA')); return; }
  const c = newHybridChannel(hybridView(cat.synth, cat.hybrid), allocId(), name, freshColor());
  commit(addChannelOps([c]), t('b.st.addHybrid'));
  selectChannel(c.id);
  say(t('b.st.hybridSay', { name: name ? soundName(name) : keysInstrument(HYBRID_DEFAULT_INSTRUMENT)?.name ?? 'Infinite Grand' }));
}
/** A new channel's colour: one the rack uses least, so its steps and notes stand apart. */
const freshColor = () => nextChannelColor(channels().map(c => c.color));
const keysChannel = (id: Id): Channel => ({ id, name: keysInstrument(KEYS_DEFAULT_INSTRUMENT)?.name ?? 'Infinite Grand', color: '#e0a44a', kind: 'keys', keys: { instrument: KEYS_DEFAULT_INSTRUMENT, dynamics: KEYS_DYNAMICS.def, own: true }, vol: 0.7937, pan: 0, mute: false, solo: false, insert: null, root: 60 });
/** A new Music Box channel: the modeled tine instrument. */
const musicBoxChannel = (id: Id): Channel => ({
  id, name: 'Infinite Tine', color: '#cf8e52', kind: 'musicbox',
  musicBox: { ring: MB_RING.def, brightness: MB_BRIGHTNESS.def, body: MB_BODY.def, mechanical: MB_MECHANICAL.def, spread: MB_SPREAD.def, release: MB_RELEASE.def },
  vol: 0.7937, pan: 0, mute: false, solo: false, insert: null, root: 60,
});
/** `root`: the key at which the file plays at its own pitch (a library file may know it). */
const samplerChannel = (id: Id, s: { id: Id; name: string; color: string }, root: number = SAMPLE_ROOT): Channel => ({ id, name: s.name, color: s.color, kind: 'sample', source: s.id, sampler: samplerDefault(), vol: 0.7937, pan: 0, mute: false, solo: false, insert: null, root });

/** A channel hosting a scanned VST3 instrument, from its default sound (no saved state yet). */
const pluginChannel = (id: Id, p: PluginInfo): Channel => ({
  id, name: p.name, color: '#9b7cf8', kind: 'plugin',
  plugin: { format: p.format === 'vst2' ? 'vst2' : 'vst3', path: p.path, cid: p.cid, name: p.name, vendor: p.vendor },
  vol: 0.7937, pan: 0, mute: false, solo: false, insert: null, root: 60,
});

/**
 * What a channel can play, for "add" and "replace": a synth preset, Synkopa Instruments, a sampler of a source (`root`: the
 * file's own pitch, if known), or a scanned VST3 instrument.
 */
export type InstrumentPick =
  | { kind: 'synth'; preset: string | null } | { kind: 'hybrid'; preset: string | null } | { kind: 'keys' } | { kind: 'musicbox' } | { kind: 'sample'; source: Id; root?: number }
  | { kind: 'plugin'; plugin: PluginInfo };
function makeChannel(id: Id, pick: InstrumentPick): Channel | null {
  switch (pick.kind) {
    case 'synth': { const cat = S.catalog?.synth; if (!cat) { say(t('b.st.synthNA')); return null; } return newSynthChannel(cat, id, pick.preset, freshColor()); }
    case 'hybrid': { const cat = S.catalog; if (!cat?.hybrid) { say(t('b.st.synthNA')); return null; } return newHybridChannel(hybridView(cat.synth, cat.hybrid), id, pick.preset, freshColor()); }
    case 'keys': return keysChannel(id);
    case 'musicbox': return musicBoxChannel(id);
    case 'sample': { const src = S.project.sources.find(x => x.id === pick.source); return src ? samplerChannel(id, src, pick.root) : null; }
    case 'plugin': return pluginChannel(id, pick.plugin);
  }
}
/**
 * FL "Replace": the channel plays another instrument. Its notes, level, pan, mute/solo, mixer
 * routing and colour stay; the name and the root key come from the new instrument. One undo step.
 */
export function replaceChannel(c: Channel, pick: InstrumentPick) {
  const fresh = makeChannel(c.id, pick); if (!fresh) return;
  const keep = { id: c.id, color: c.color, vol: c.vol, pan: c.pan, mute: c.mute, solo: c.solo, insert: c.insert, ...(c.group ? { group: c.group } : {}) };
  commit([{ op: 'putChannel', channel: { ...fresh, ...keep } }], t('b.st.replaceCh'));
  say(t('b.st.replacedCh', { from: c.name, to: fresh.name }));
}
/** An audio file to make a sampler of: a library file (which may know its root key) or a path dropped from disk. */
export type SampleFile = Pick<LibFile, 'path'> & Partial<LibFile>;
/** Imports files and waits until their sources are in the store (the import's state event may still be in flight). */
export async function importSources(files: SampleFile[]): Promise<Id[]> {
  const r = await be().importAudio({ paths: files.map(f => f.path), step: false }); // the channel made from them is the undo step
  for (let k = 0; k < 50 && !r.sourceIds.every(id => S.project.sources.some(s => s.id === id)); k++) await new Promise(res => setTimeout(res, 20));
  if (r.sourceIds.length) for (const f of files) if (!r.errors.some(e => e.path === f.path)) rememberSample(f);
  return r.sourceIds;
}
/**
 * Make `c` a sampler of a file: a library file, or the first one picked in the file dialog.
 * A sampler keeps its own settings (envelope, cut group …): only the sample changes.
 */
export async function replaceWithFile(c: Channel, file?: SampleFile) {
  try {
    const path = file?.path ?? (await be().pickAudioFiles())?.[0];
    if (!path) return;
    const [id] = await importSources([file ?? { path }]);
    if (id == null) return;
    replaceWithSource(c, id, file?.root);
  } catch (e) { say(t('b.st.samplerErr', { err: String(e) })); }
}
/** Make `c` a sampler of project source `id` (`root`: the file's own pitch, if known). A sampler keeps its settings. */
export function replaceWithSource(c: Channel, id: Id, root?: number) {
  const live = chanById(c.id) ?? c, src = S.project.sources.find(s => s.id === id);
  if (!src) return;
  if (live.kind === 'sample') {
    if (live.source === id) return;
    commit([chanOp(live, { source: id, name: src.name, root: root ?? live.root } as Partial<Channel>)], t('b.cw.changeSample'));
    say(t('b.st.replacedCh', { from: live.name, to: src.name }));
  } else replaceChannel(live, { kind: 'sample', source: id, root });
}

/**
 * The sampler channel whose window is showing (the sample editor opened on a channel), else null.
 * A window tucked behind the workspace does not count: the user cannot see what it would load.
 */
export function openSampler(): Extract<Channel, { kind: 'sample' }> | null {
  const ed = U.editor;
  if (ed?.kind !== 'channel' || tucked(ed.z)) return null;
  const c = chanById(ed.id);
  return c?.kind === 'sample' ? c : null;
}
/**
 * Where a Browser sample goes on a middle-click or "Send to selected sampler" (FL: "Send to selected
 * channel or focused plugin"): the sampler whose window is showing, else the selected Channel Rack
 * channel when it is a sampler. Otherwise `why` says what to do (nothing is created or replaced).
 */
export type SamplerTarget = { ch: Extract<Channel, { kind: 'sample' }>; via: 'window' | 'selected' } | { ch: null; why: string };
export function samplerTarget(): SamplerTarget {
  const open = openSampler();
  if (open) return { ch: open, via: 'window' };
  if (U.chSel.length > 1) return { ch: null, why: t('b.st.sendSeveral') };
  const c = selChan();
  if (!c) return { ch: null, why: t('b.st.sendNone') };
  if (c.kind !== 'sample') return { ch: null, why: t('b.st.sendNotSampler', { name: c.name }) };
  return { ch: c, via: 'selected' };
}
/** What a Browser row offers to a sampler: a library / disk file, or a project source (Audio tab). */
export type SamplerLoad = { file: SampleFile } | { source: Id };
let loadSeq = 0;
/**
 * Sources this session's middle-clicks brought into the project. Auditioning leaves no trail (FL's
 * Current project lists only the samples in use): one that nothing plays any more leaves with the
 * next load, in that load's undo step. A source the user imported, recorded or placed is never here.
 */
const auditioned = new Set<Id>();
/** A project was opened or created: ids are per project, so last project's auditions mean nothing here. */
export function forgetAuditioned() { auditioned.clear(); }
/** Whether anything in the project plays source `id`: an audio clip, a sampler, a comp's take, a tune reference. */
export function sourceInUse(p: Pick<Project, 'clips' | 'channels' | 'comps' | 'inserts'>, id: Id): boolean {
  return p.clips.some(c => (c.kind === 'audio' && c.ref === id) || (!!c.tune?.reference && !c.tune.reference.melody && c.tune.reference.source === id))
    || (p.channels ?? []).some(c => c.kind === 'sample' && c.source === id)
    || (p.comps ?? []).some(c => c.takes.some(x => x.ref === id))
    || p.inserts.some(m => m.fx.some(f => f.impulse === id));
}

// ---------- Infinite Convolver ----------
/** What an Infinite Convolver plays through: a sound of the project, or built-in space `space`. */
export function setImpulse(fxId: Id, to: { source: Id } | { space: number }) {
  const f = findFx(fxId)?.f; if (f?.type !== 'iconv') return;
  const { impulse: _, ...rest } = f;
  if ('source' in to && f.impulse === to.source) return;
  const next: Fx = 'source' in to ? { ...rest, impulse: to.source } : { ...rest, params: { ...f.params, space: to.space } };
  commit([{ op: 'putFx', insertId: findFx(fxId)!.m.id, fx: plain({ ...next, preset: null }) }], t('c.conv.change'));
}
/** The impulse from a file: a library file, a dropped one, or one picked in the file dialog. */
export async function openImpulse(fxId: Id, file?: SampleFile) {
  try {
    const path = file?.path ?? (await be().pickAudioFiles())?.[0];
    if (!path) return;
    const [source] = await importSources([file ?? { path }]);
    if (source == null) return;
    setImpulse(fxId, { source });
    say(t('c.conv.now', { name: S.project.sources.find(s => s.id === source)?.name ?? '' }));
  } catch (e) { say(t('c.conv.failed', { err: String(e) })); }
}
/**
 * FL: a middle-click on a sample in the Browser loads it into the sampler `samplerTarget` names (the
 * open sampler window, else the selected sampler channel). The sampler keeps its root key and every
 * other setting; only the sample (and the channel's name) change, as one undo step. Without a target
 * nothing changes and the status line says why. Clicks in quick succession: the last one wins (an
 * earlier file that finishes importing later does not overwrite it).
 * Resolves whether the sample was loaded.
 */
export async function loadIntoSampler(item: SamplerLoad): Promise<boolean> {
  if ('file' in item && /\.midi?$/i.test(item.file.path)) return false; // a MIDI file is never a sample
  const to = samplerTarget();
  if (!to.ch) { say(to.why); return false; }
  const target = to.ch;
  const seq = ++loadSeq, chId = target.id;
  try {
    let id: Id | undefined;
    if ('source' in item) id = item.source;
    else {
      const had = new Set(S.project.sources.map(s => s.id));
      id = (await importSources([item.file]))[0];
      if (id != null && !had.has(id)) auditioned.add(id);
    }
    if (id == null || seq !== loadSeq) return false;
    const live = chanById(chId); // deleted (or replaced by another instrument) while the file loaded
    const src = S.project.sources.find(s => s.id === id);
    if (live?.kind !== 'sample' || !src) return false;
    if (live.source === id) return true; // the same sample again: nothing to do
    // the project after the swap: the auditioned samples nothing plays any more leave with it
    const after = { ...S.project, channels: (S.project.channels ?? []).map(c => (c.id === chId ? { ...c, source: id } as Channel : c)) };
    const drop = [...auditioned].filter(x => x !== id && S.project.sources.some(s => s.id === x) && !sourceInUse(after, x));
    commit([chanOp(live, { source: id, name: src.name } as Partial<Channel>), ...drop.map(x => ({ op: 'removeSource', id: x }) as Op)], t('b.cw.changeSample'));
    for (const x of drop) auditioned.delete(x);
    say(t('b.st.replacedCh', { from: live.name, to: src.name }));
    return true;
  } catch (e) { say(t('b.st.samplerErr', { err: String(e) })); return false; }
}

/** A new channel playing a scanned VST3 instrument (the engine loads it; a failure shows on the channel). */
export function addPlugin(p: PluginInfo) {
  const c = { ...pluginChannel(allocId(), p), color: freshColor() };
  commit(addChannelOps([c]), t('b.st.addPlugin'));
  selectChannel(c.id);
  say(t('b.st.pluginSay', { name: p.name }));
}
/** The ops that add a channel for each instrument preset (`state`: its settings, else the plugin starts at its own), and the new ids. */
export function pluginPresetOps(list: { info: PluginInfo; state?: string; name: string }[]): { ops: Op[]; ids: Id[] } {
  const colors = channels().map(c => c.color);
  const made = list.map(p => {
    const c = pluginChannel(allocId(), p.info), color = nextChannelColor(colors);
    colors.push(color);
    return { ...c, name: p.name, color, ...(c.kind === 'plugin' && p.state ? { plugin: { ...c.plugin, state: p.state } } : {}) } as Channel;
  });
  return { ops: addChannelOps(made), ids: made.map(c => c.id) };
}
/** A new Synkopa Instruments channel: the sampled grand piano. */
export function addKeys() {
  const c = { ...keysChannel(allocId()), color: freshColor() };
  commit(addChannelOps([c]), t('b.st.addKeys'));
  selectChannel(c.id);
  say(t('b.st.keysSay'));
}
/**
 * Make a Keys channel play another instrument of the catalog (one undo step). Its articulation
 * and a release override belong to the old instrument and are dropped; a channel still named
 * after its instrument (or the default name) takes the new one's name.
 */
export function setKeysInstrument(id: Id, instrument: string) {
  const c = chanById(id);
  const inst = keysInstrument(instrument);
  if (c?.kind !== 'keys' || !inst) return;
  const was = c.keys.instrument ?? KEYS_DEFAULT_INSTRUMENT;
  if (was === instrument) return;
  const named = c.name === 'Synkopa Keys' || c.name === 'Infinite Keys' || c.name === 'MSK Keys' || c.name === keysInstrument(was)?.name;
  // the sound-shaping knobs stay (browsing instruments keeps the channel's tone); the release and
  // the articulation were the old instrument's
  const keys = { ...c.keys, instrument };
  delete keys.release;
  delete keys.articulation;
  commit([chanOp(c, { name: named ? inst.name : c.name, keys } as Partial<Channel>)], t('b.kp.instCh'));
  say(t('b.kp.instSay', { name: named ? inst.name : c.name, inst: inst.name }));
}
/** The instrument's own voice, or the plain recording. */
export function setKeysOwn(id: Id, own: boolean) {
  const c = chanById(id);
  if (c?.kind !== 'keys' || !!c.keys.own === own) return;
  const { own: _was, ...plain } = c.keys;
  const keys = own ? { ...plain, own } : plain;
  commit([chanOp(c, { keys } as Partial<Channel>)], t('b.kp.ownCh'));
}
/** Pick the articulation a Keys channel plays (the keyswitch key; `undefined` = the instrument's default). */
export function setKeysArticulation(id: Id, key: number | undefined) {
  const c = chanById(id);
  if (c?.kind !== 'keys' || c.keys.articulation === key) return;
  const keys = { ...c.keys, articulation: key };
  if (key == null) delete keys.articulation;
  commit([chanOp(c, { keys } as Partial<Channel>)], t('b.kp.artCh'));
}
/** A new Music Box channel: the modeled tine instrument. */
export function addMusicBox() {
  const c = { ...musicBoxChannel(allocId()), color: freshColor() };
  commit(addChannelOps([c]), t('b.st.addMusicBox'));
  selectChannel(c.id);
  say(t('b.st.musicBoxSay'));
}
/** A new sampler channel of a project source, at `index` in the rack (default: the end). Without a `root` it starts at
 *  the root its audio clips were given in the sample editor (FL: the audio clip channel's root note). */
export function addSampler(sourceId: Id, root?: number, index?: number) {
  const s = S.project.sources.find(x => x.id === sourceId); if (!s) return;
  const clipRoot = S.project.clips.find(x => x.kind === 'audio' && x.ref === sourceId && x.root != null)?.root;
  const c = { ...samplerChannel(allocId(), s, root ?? clipRoot), color: freshColor() };
  commit(addChannelOps([c], () => index), t('b.st.addSampler'));
  selectChannel(c.id);
  say(t('b.st.samplerSay', { name: s.name }));
}
/** A sampler channel playing exactly what audio clip `clipId` plays — its part of the file, pitch and stretch
 *  (`Backend.clipSample`) — at `index` of the rack (default: the end), in the rack's shown group and on a free mixer
 *  insert when that preference is on, like every new channel. One undo step, a rendered source included.
 *  Resolves to the new channel's id, null when it could not be made. */
export async function samplerFromClip(clipId: Id, index?: number): Promise<Id | null> {
  const c = S.project.clips.find(x => x.id === clipId);
  if (!c || c.kind !== 'audio') return null;
  const name = S.project.sources.find(s => s.id === c.ref)?.name ?? '';
  // a stretched or pitched clip is rendered first: that can take a moment on a long clip
  const renders = ((c.stretch ?? 1) !== 1 && !c.resample) || ((c.pitch ?? 0) !== 0 && !c.resample) || (!!c.warp?.length && !c.resample) || tuneActive(c.tune);
  if (renders) say(t('b.st.clipSamplerBusy', { name }));
  try {
    const r = await enqueue(() => be().clipSample(clipId));
    // a rendered source arrived with the engine's state; the channel below is the undo step that takes it
    await resync();
    const src = S.project.sources.find(s => s.id === r.sourceId);
    if (!src) throw new Error("the clip's sample is missing");
    // the clip's gain and pan: the channel plays as loud and as placed as the clip did
    const ch = { ...samplerChannel(allocId(), { id: r.sourceId, name: r.name, color: r.color }, r.root), sampler: r.sampler, vol: r.vol, pan: r.pan } as Channel;
    // a refused channel is taken back by the commit's recovery: there is no channel to return then
    if (!await commit(addChannelOps([ch], () => index), t('b.st.addSampler'))) return null;
    selectChannel(ch.id);
    say(t(r.rendered ? 'b.st.clipSamplerRendered' : 'b.st.clipSamplerSay', { name }));
    return ch.id;
  } catch (e) {
    say(t('b.st.clipSamplerFail', { err: String(e) }));
    void resync();
  }
  return null;
}
/**
 * Import audio files and add one sampler channel per file: library files (which may know their
 * root key), or with nothing given the files picked in the dialog. Resolve the insertion index
 * after import so it follows its anchor if the rack order changes while loading the files.
 */
/** How many sampler channels were added (0 when cancelled or failed). */
export async function addSamplerFiles(files?: SampleFile[] | null, index?: () => number | undefined): Promise<number> {
  try {
    const list: SampleFile[] | undefined = files ?? (await be().pickAudioFiles())?.map(path => ({ path }));
    if (!list?.length) return 0;
    const ids = await importSources(list);
    const at = index?.();
    if (ids.length === 1) { const n = channels().length; addSampler(ids[0], list[0]?.root, at); return channels().length - n; }
    // several files dropped at once are one edit: one Ctrl+Z takes them all back
    const colors = channels().map(c => c.color); // each new channel its own colour, not all the next free one
    const made = ids.flatMap((id, k) => {
      const s = S.project.sources.find(x => x.id === id); if (!s) return [];
      const clipRoot = S.project.clips.find(x => x.kind === 'audio' && x.ref === id && x.root != null)?.root;
      const color = nextChannelColor(colors); colors.push(color);
      return [{ ...samplerChannel(allocId(), s, list[k]?.root ?? clipRoot), color }];
    });
    if (!made.length) return 0;
    commit(addChannelOps(made, k => (at != null ? at + k : undefined)), t('b.st.addSampler'));
    selectChannel(made[made.length - 1].id);
    say(t('b.st.samplersSay', { n: made.length }));
    return made.length;
  } catch (e) { say(t('b.st.samplerErr', { err: String(e) })); return 0; }
}
export async function cloneChannel(c: Channel) {
  // A plugin clone starts as a fresh instance, the way adding the plugin from the rack does:
  // copying the running instance's saved state into a second ZENOLOGY made it crash when its
  // window opened. The clone gets the plugin's default sound; pick the patch again in it.
  let src = c;
  if (c.kind === 'plugin') {
    const { state: _drop, ...rest } = c.plugin;
    src = { ...c, plugin: rest };
  }
  const id = allocId(), idx = channels().findIndex(x => x.id === c.id) + 1;
  const ops: Op[] = [chanOp({ ...src, id, name: c.name + ' 2', mute: false, solo: false }, {}, idx)];
  // FL clones the channel's steps too: in every pattern — and the clone keeps the loop, so
  // it plays exactly like the original
  for (const pt of S.project.patterns) {
    const l = rawOf(pt).channelLoops?.[String(c.id)];
    if (pt.notes.some(n => n.ch === c.id)) {
      const notes = cloneNotes(pt.notes, c.id, id);
      const op = putNotes(pt, notes) as Extract<Op, { op: 'putPattern' }>;
      if (l != null) op.pattern.channelLoops = { ...op.pattern.channelLoops, [String(id)]: l };
      ops.push(op);
    } else if (l != null) {
      ops.push(patOp(pt, { channelLoops: { ...rawOf(pt).channelLoops, [String(id)]: l } }));
    }
  }
  commit(ops, t('b.st.cloneCh'));
  selectChannel(id);
  say(c.kind === 'plugin' ? `Cloned ${c.name} as a fresh copy (default sound): pick the patch again in its window` : t('b.st.cloned', { name: c.name }));
}
/** Clones several channels with their steps, each below its original, as one undo step; the clones are selected. */
export function cloneChannels(cs: Channel[]) {
  if (!cs.length) return;
  if (cs.length === 1) return void cloneChannel(cs[0]);
  const order = channels().map(c => c.id), ids = new Map<Id, Id>(), ops: Op[] = [];
  [...cs].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)).forEach((c, k) => {
    const id = allocId(); ids.set(c.id, id);
    // a plugin's clone starts fresh, see cloneChannel
    let src = c;
    if (c.kind === 'plugin') { const { state: _drop, ...rest } = c.plugin; src = { ...c, plugin: rest }; }
    ops.push(chanOp({ ...src, id, name: c.name + ' 2', mute: false, solo: false }, {}, order.indexOf(c.id) + 1 + k));
  });
  for (const pt of S.project.patterns) {
    let notes = rawOf(pt).notes as Note[];
    const loops = { ...rawOf(pt).channelLoops };
    let looped = false;
    for (const [from, to] of ids) {
      if (notes.some(n => n.ch === from)) notes = cloneNotes(notes, from, to);
      if (loops[String(from)] != null) { loops[String(to)] = loops[String(from)]; looped = true; }
    }
    if (notes === rawOf(pt).notes && !looped) continue;
    const op = putNotes(pt, notes) as Extract<Op, { op: 'putPattern' }>;
    if (looped) op.pattern.channelLoops = loops;
    ops.push(op);
  }
  commit(ops, t('b.st.cloneCh'));
  const made = [...ids.values()];
  selectChannel(made[0]); setU('chSel', made);
  say(t('b.st.cloned', { name: cs.map(c => c.name).join(', ') }));
}
/**
 * Moves the channels' notes `semis` semitones up or down, in the pattern shown or in every
 * pattern, as one undo step. They move together: if a note would leave the keyboard, none does.
 */
export function transposeRack(cs: Channel[], semis: number, everyPattern = false) {
  if (!cs.length || !semis) return;
  const cur = curPat(), ids = new Set(cs.map(c => c.id));
  const pats = (everyPattern ? S.project.patterns : cur ? [cur] : []).filter(p => p.notes.some(n => ids.has(n.ch)));
  const names = cs.length > 3 ? t('b.rk.nChannels', { n: cs.length }) : cs.map(c => c.name).join(', ');
  // a frozen channel plays its recording: its notes would move without being heard
  const frozen = cs.find(c => c.func?.frozen);
  if (frozen) { say(t('b.rk.trFrozen', { name: frozen.name })); return; }
  if (!pats.length) { say(everyPattern ? t('b.rk.trNone', { name: names }) : t('b.rk.noNotes', { name: names, pat: cur?.name ?? '' })); return; }
  const ops: Op[] = [];
  for (const p of pats) {
    const notes = transposeChannels(rawOf(p).notes, cs, semis);
    if (!notes) { say(t('b.rk.trRange', { name: names })); return; }
    ops.push(putNotes(p, notes));
  }
  commit(ops, t('b.pe.transpose'));
  say(t('b.rk.trSaid', { name: names, n: (semis > 0 ? '+' : '') + semis, where: everyPattern ? t('b.rk.trAll') : cur?.name ?? '' }));
}
export function deleteChannel(c: Channel) {
  const used = S.project.patterns.filter(pt => pt.notes.some(n => n.ch === c.id)).length;
  commit([{ op: 'removeChannel', id: c.id }], t('b.st.delCh'));
  if (U.selCh === c.id) setU('selCh', channels()[0]?.id ?? null);
  say(t('b.st.deletedCh', { name: c.name, used: used ? t(used === 1 ? 'b.st.usedIn1' : 'b.st.usedInN', { n: used }) : '' }));
}
/** Deletes the selected Channel Rack channels (the multi-selection, else the selected one) in one undo step. */
export function deleteSelectedChannels() {
  const cs = selectedChannels();
  if (!cs.length) return;
  if (cs.length === 1) return deleteChannel(cs[0]);
  const gone = new Set(cs.map(c => c.id));
  commit(cs.map(c => ({ op: 'removeChannel', id: c.id }) as Op), t('b.st.delCh'));
  setU('chSel', []);
  if (U.selCh == null || gone.has(U.selCh)) setU('selCh', channels()[0]?.id ?? null);
  say(t('b.st.deletedCh', { name: cs.map(c => c.name).join(', '), used: '' }));
}
export const chanSource = (c: Channel) => (c.kind === 'sample' ? S.project.sources.find(s => s.id === c.source) : undefined);
export const chanKindLabel = (c: Channel) => {
  switch (c.kind) {
    case 'synth': return t('b.st.kindSynth', { name: c.synth.preset ? tName(c.synth.preset) : t('b.st.kindCustom') });
    case 'hybrid': return t('b.st.kindHybrid', { name: c.hybrid.preset ? tName(c.hybrid.preset) : keysInstrument(c.hybrid.instrument)?.name ?? c.hybrid.instrument });
    case 'keys': return t('b.st.kindKeys');
    case 'musicbox': return t('b.st.kindMusicBox');
    case 'plugin': return t('b.st.kindPlugin', { name: [c.plugin.name, c.plugin.vendor].filter(Boolean).join(' · ') });
    case 'sample': return t('b.st.kindSample', { name: chanSource(c) ? baseName(chanSource(c)!.path) : t('b.cw.noFile') });
  }
};

// ---------------------------------------------------------------- sound

export function audition(ch: Id, key?: number, vel = 0.8, force = false) {
  if (!force && !prefs().noteAudition) return;
  be().noteAudition({ ch, key, vel, pattern: curPat()?.id }).catch(e => console.warn(e));
}


// FL's PAT / SONG switch (L): in PAT mode Space loops the current pattern, in SONG the playlist.
const MODE_KEY = 'wave.patMode';
const [patMode, setPatModeS] = createSignal((() => { try { const v = localStorage.getItem(MODE_KEY); return v == null ? true : v === '1'; } catch { return true; } })());
export { patMode };
export function setPatMode(on: boolean) {
  setPatModeS(on);
  try { localStorage.setItem(MODE_KEY, on ? '1' : '0'); } catch { /* private window */ }
  say(on ? t('b.st.modePat', { name: modePattern()?.name ?? '—' }) : t('b.st.modeSong'));
}
/** The pattern PAT mode plays: the current one. */
export const modePattern = () => curPat();
export const previewPattern = () => (U.patPlaying ? previewId : null);
export async function togglePreview(id: Id) {
  try {
    if (U.patPlaying && previewId === id) { await stopPreview(); say(t('b.st.prevStopped')); return; }
    previewId = id;
    warnIfNoAudio();
    markPlayCmd();
    if (U.playing) setU('playing', false);
    // queued behind pending edits: a pattern made a moment ago must reach the engine first
    const pt = patById(id);
    await enqueue(() => be().patternPlay(id, { from: pt ? patFrom(pt) : 0, range: patLoopOf(id) }));
    markPlayCmd();
    setU('patPlaying', true);
    if (S.transport.rec && S.transport.recNotes && patMode()) return say(t('d.act.recPatNow', { name: patById(id)?.name ?? '' }));
    say(t('b.st.prevSay', { mode: t(patMode() ? 'b.st.modePatWord' : 'b.st.modePrevWord'), name: patById(id)?.name ?? t('b.st.patternWord'), hint: patMode() ? '' : t('b.st.prevHint') }));
  } catch (e) { say(t('b.st.prevErr', { err: String(e) })); }
}
// ---- the pattern loop's start position and range (the Piano roll's ruler, FL's pattern-mode
// position and time selection): per pattern, for this session — not saved, not an edit.
const [patLoops, setPatLoops] = createSignal<ReadonlyMap<Id, BeatRange>>(new Map());
const [patStarts, setPatStarts] = createSignal<ReadonlyMap<Id, number>>(new Map());
/** The part of pattern `id` its loop plays (null = all of it). */
export const patLoopOf = (id: Id): BeatRange | null => patLoops().get(id) ?? null;
/** Where pattern `id`'s loop starts playing (beats), as last clicked on its ruler. */
export const patStartOf = (id: Id): number => patStarts().get(id) ?? 0;
/** Where the loop of `pt` starts: its start position when inside the loop range, else the range's start. */
export function patFrom(pt: Pattern): number {
  const r = loopSpan(patLoopOf(pt.id), pt.len), s = patStartOf(pt.id);
  return s >= r.a && s < r.b ? s : r.a;
}
/** Sets (null clears) the loop range of pattern `id`; a loop of it that plays follows at once. */
export function setPatLoop(id: Id, r: BeatRange | null) {
  setPatLoops(m => { const n = new Map(m); if (r) n.set(id, { a: r.a, b: r.b }); else n.delete(id); return n; });
  if (U.patPlaying && previewId === id) void enqueue(() => be().patternLoop(r)).catch(e => say(t('b.st.prevErr', { err: String(e) })));
}
/** The loop of pattern `id` starts at `beat` from now on; a loop of it that plays jumps there. */
export function setPatStart(id: Id, beat: number) {
  setPatStarts(m => new Map(m).set(id, Math.max(0, beat)));
  if (U.patPlaying && previewId === id) {
    const pt = patById(id); if (!pt) return;
    void enqueue(() => be().patternPlay(id, { from: patFrom(pt), range: patLoopOf(id) })).catch(e => say(t('b.st.prevErr', { err: String(e) })));
  }
}
export async function stopPreview() {
  markPlayCmd();
  try { await enqueue(() => be().patternPlay(null)); markPlayCmd(); setU('patPlaying', false); } catch (e) { console.warn(e); }
}

/** The song's clips of each pattern, in song order: looked up on every frame by all that follows a pattern, in songs of thousands of clips. */
let patClips = new Map<Id, Clip[]>(), patClipsAt = -1, patClipsOf: Clip[] | null = null;
function clipsOfPat(id: Id): Clip[] {
  const clips = rawOf(S.project).clips, at = untrack(arrVersion);
  if (at !== patClipsAt || clips !== patClipsOf) {
    patClipsAt = at; patClipsOf = clips; patClips = new Map();
    for (const c of clips) if (c.kind === 'pat') { const l = patClips.get(c.ref); if (l) l.push(c); else patClips.set(c.ref, [c]); }
  }
  return patClips.get(id) ?? [];
}

/**
 * Where the playhead is inside pattern `pt` (beats), or −1: the loop preview of this pattern,
 * else the song playhead over a clip that plays it.
 */
export function patPlayhead(pt: Pattern): number {
  if (U.patPlaying && previewId === pt.id && tele.frame.patBeat >= 0) return tele.frame.patBeat;
  if (!U.playing) return -1;
  const b = curBeat();
  for (const c of clipsOfPat(pt.id)) {
    if (c.muted || b < c.start || b >= c.start + c.len) continue;
    return mod(b - c.start + c.offset, pt.len);
  }
  return -1;
}
export const playStep = (pt: Pattern) => { const b = patPlayhead(pt); return b < 0 ? -1 : Math.floor(b * 4 + 1e-6) % stepsOf(pt); };

// The Channel Rack grows with its channels (a new channel and the "+ Channel" row used to land
// below the window's edge), and both pattern windows stay reachable when the app window shrinks.
createRoot(() => {
  watch(() => channels().length, (n, prev) => {
    // with auto height the rack fits itself, both ways (views/ChannelRack.tsx)
    const w = U.rackWin; if (!w || docked('rack') || prev == null || n <= prev || prefs().rackAutoH) return;
    const need = RACK_HEAD + (n + 1) * RACK_ROW + 12 + 2 * RACK_PAD_Y;
    if (need > w.h) setU('rackWin', 'h', Math.min(need, Math.max(220, window.innerHeight - w.y - 20)));
  });
  if (typeof window !== 'undefined') window.addEventListener('resize', keepOnScreen);
});
/** Keep the floating pattern windows reachable (the app window shrank, or a docked panel floats again at an old place). */
function keepOnScreen() {
  if (U.rollWin && U.rollMax) { const a = fullArea(); setU('rollWin', v => v && { ...v, ...a }); }
  for (const k of ['rackWin', 'rollWin'] as const) {
    const w = U[k]; if (!w) continue;
    const x = clamp(w.x, 0, Math.max(0, window.innerWidth - 120)), y = clamp(w.y, 0, lowestTop());
    if (x !== w.x || y !== w.y) setU(k, v => v && { ...v, x, y });
  }
  // effect windows, the sample editor and the floating mixer too: leaving full screen used to strand
  // them past the right or bottom edge, title bar and all, with no way to grab them back
  const cx = (x: number, w: number) => clamp(x, Math.min(0, window.innerWidth - w), Math.max(0, window.innerWidth - Math.min(w, 160)));
  const cy = (y: number) => clamp(y, 0, Math.max(0, window.innerHeight - 60));
  for (const pw of U.plugs) {
    const x = cx(pw.x, pw.w), y = cy(pw.y);
    if (x !== pw.x || y !== pw.y) setU('plugs', p => p.fxId === pw.fxId, { x, y });
  }
  const ed = U.editor;
  if (ed) { const x = cx(ed.x, ed.w), y = cy(ed.y); if (x !== ed.x || y !== ed.y) setU('editor', v => v && { ...v, x, y }); }
  const mw = U.mixWin;
  { const x = cx(mw.x, mw.w), y = cy(mw.y); if (x !== mw.x || y !== mw.y) setU('mixWin', v => ({ ...v, x, y })); }
}

// ---------------------------------------------------------------- FL Studio instruments
/**
 * FL Studio's stock instruments as Infinite ones (Dec 13): a channel plugin in a dragged FL
 * preset or project loads the closest Infinite instrument instead of "FL only". The synths are
 * the built-in synth with a starting patch in the FL instrument's character (from FL's manual:
 * 3x Osc's stacked oscillators, TS404's resonant acid filter and glide, DX10's FM bell…); FL Keys
 * is the sampled grand; the kick makers play the project's kick sample. FL's saved settings for
 * these are not decoded yet, so each one starts from this patch.
 */
const FL_SYNTHS: [RegExp, string, Record<string, number>][] = [
  // three oscillators, mixed FL's way (osc 2 and 3 take their share from the ones before them)
  [/^3x ?osc$/i, '3x Osc (Infinite)', { o1_wave: 0, o1_level: 50, o2_wave: 0, o2_level: 25, o2_coarse: -12, o3_wave: 0, o3_level: 25, o3_coarse: -24, flt_cutoff: 20000, flt_res: 0, amp_a: 2, amp_d: 300, amp_s: 100, amp_r: 150 }],
  [/^simsynth/i, 'SimSynth (Infinite)', { o1_wave: 2, o2_wave: 2, o2_level: 60, o2_fine: 8, flt_cutoff: 2500, flt_res: 20, flt_env: 3, mod_d: 400, mod_s: 0, amp_r: 200 }],
  [/^wasp( xt)?$/i, 'Wasp (Infinite)', { o1_wave: 2, o2_wave: 3, o2_level: 70, o2_fine: -6, flt_cutoff: 1800, flt_res: 35, flt_env: 3.5, mod_d: 300, mod_s: 0, amp_d: 400, amp_s: 70 }],
  [/^boobass$/i, 'BooBass (Infinite)', { o1_wave: 2, o1_level: 70, sub_level: 60, flt_cutoff: 700, flt_res: 10, flt_env: 2, mod_d: 180, mod_s: 0, amp_a: 1, amp_d: 600, amp_s: 30, amp_r: 120 }],
  [/^ts ?404/i, 'TS404 (Infinite)', { o1_wave: 2, flt_cutoff: 400, flt_res: 75, flt_env: 5, mod_d: 200, mod_s: 0, amp_d: 300, amp_s: 60, amp_r: 60, v_glide: 60 }],
  [/dx ?10/i, 'DX10 (Infinite)', { o1_wave: 0, o1_warp: 4, o1_wamt: 45, o2_wave: 0, o2_level: 0, o2_coarse: 12, flt_cutoff: 20000, flt_res: 0, amp_a: 1, amp_d: 900, amp_s: 20, amp_r: 400 }],
  [/^plucked!?$/i, 'Plucked! (Infinite)', { o1_wave: 2, o1_level: 80, o2_wave: 1, o2_level: 30, o2_coarse: 12, flt_cutoff: 3000, flt_res: 5, flt_env: 3, mod_d: 150, mod_s: 0, amp_a: 1, amp_d: 700, amp_s: 0, amp_r: 300 }],
  [/^gms$/i, 'GMS (Infinite)', { o1_wave: 2, o2_wave: 2, o2_level: 70, o2_fine: 10, uni_detune: 40, flt_cutoff: 3500, flt_res: 15, amp_a: 300, amp_d: 800, amp_s: 80, amp_r: 900, fx_chorus: 30, fx_reverb: 25 }],
  [/^(sytrus|harmor|harmless|flex|toxic biohazard|poizone|morphine|ogun|sakura|transistor bass|3xosc)$/i, '', {}],
];
const FL_KEYS = /^(fl keys|fruity keys)$/i;
const FL_KICKS = /^(fruit kick|fruity kick|bassdrum|bass drum|fruity drumsynth live|drumsynth live)$/i;
const FL_SAMPLERS = /^(fpc|drumpad|fruity slicer|slicex|fruity granulizer|directwave|autogun|fruity drumpad)$/i;

/**
 * Loads FL instrument `internal` (FL's internal plugin name) as a new Infinite channel. Returns
 * what happened in a few words, or null when it is not one of FL's stock instruments.
 */
export function addFlInstrument(internal: string): string | null {
  const name = internal.trim();
  const syn = FL_SYNTHS.find(([re]) => re.test(name));
  if (syn && syn[1]) {
    const cat = S.catalog?.synth; if (!cat) return null;
    const c = newSynthChannel(cat, allocId(), null, freshColor());
    const ch: Channel = { ...c, name: syn[1], kind: 'synth', synth: { preset: null, params: { ...(c.kind === 'synth' ? c.synth.params : {}), ...syn[2] } } } as Channel;
    commit(addChannelOps([ch]), 'FL instrument: ' + syn[1]);
    return syn[1];
  }
  if (FL_KEYS.test(name)) {
    commit(addChannelOps([keysChannel(allocId())]), 'FL Keys (Infinite Grand)');
    return 'FL Keys → Infinite Grand';
  }
  if (FL_KICKS.test(name)) {
    const kick = channels().find(c => c.kind === 'sample' && /kick/i.test(c.name));
    if (kick && kick.kind === 'sample') {
      commit(addChannelOps([samplerChannel(allocId(), { id: kick.source, name: name + ' (Infinite)', color: kick.color }, kick.root)]), 'FL instrument: ' + name);
      return name + ' → your kick sample';
    }
    return name + ': add a kick sample first (the kick makers play it)';
  }
  if (FL_SAMPLERS.test(name)) return name + ': a sampler, load your sample in an Infinite sampler channel';
  if (syn) return name + ': no Infinite version yet';
  return null;
}

/**
 * Infinite Producer ("Ask it"): the parts become channels (standard-library samples and synth
 * presets), one pattern each, placed on free Playlist tracks from the bar of the song position —
 * all one undo step. `song`: also set the song's tempo and key (an empty song). Returns the
 * number of patterns added.
 */
export async function addProducerParts(parts: Part[], o: { bpm: number; key: number; minor: boolean; bars: number; label: string; song: boolean }): Promise<number> {
  if (!parts.length) return 0;
  const cat = S.catalog?.synth;
  // the library files first: a sampler channel needs its source in the project
  const files = [...new Set(parts.flatMap(p => p.sounds.flatMap(x => (x.sample ? [x.sample] : []))))];
  if (files.length) {
    const missing = files.filter(f => !S.project.sources.some(x => x.path === libPath(f)));
    if (missing.length) await importSources(missing.map(f => ({ path: libPath(f) })));
  }
  const colors = channels().map(c => c.color);
  const made: Channel[] = [], ops: Op[] = [];
  const end = o.bars * 4, start = Math.max(0, Math.floor(U.start / 4) * 4);
  const tracks = [...S.project.tracks], clips = [...S.project.clips];
  let placed = 0;
  for (const part of parts) {
    const chOf = new Map<string, Id>();
    for (const snd of part.sounds) {
      const color = nextChannelColor(colors); colors.push(color);
      let c: Channel | null = null;
      if (snd.sample) {
        const src = [...S.project.sources].reverse().find(x => x.path === libPath(snd.sample!));
        if (src) c = { ...samplerChannel(allocId(), { id: src.id, name: snd.name, color }, factoryFile(libPath(snd.sample))?.root ?? SAMPLE_ROOT), name: snd.name };
      } else if (cat) c = { ...newSynthChannel(cat, allocId(), snd.synth ?? null, color), name: snd.name };
      if (!c) continue;
      made.push(c); chOf.set(snd.part, c.id);
    }
    const notes: Note[] = part.notes.flatMap(n => {
      const ch = chOf.get(n.part); if (ch == null) return [];
      return [{ ch, step: n.step, len: n.len, v: n.v, ...(n.p != null ? { p: n.p } : {}), ...(n.slide ? { slide: true } : {}) }];
    });
    if (!notes.length) continue;
    const n = S.project.patterns.length + placed;
    const pt: Pattern = { id: allocId(), name: freshName(part.name + ' · ' + o.label), color: PCOLORS[n % PCOLORS.length], len: end, minLen: end, bar: 4, notes };
    ops.push({ op: 'putPattern', pattern: pt });
    // a free track at the song position, or a new one at the bottom
    let tr = freeTrack({ ...S.project, tracks, clips } as Project, start, start + end);
    if (tr < 0) { const t0 = newTrack(allocId(), tracks.length); tracks.push(t0); ops.push({ op: 'putTrack', track: t0 }); tr = tracks.length - 1; }
    const clip = newClip(allocId(), tr, start, end, 'pat', pt.id);
    clips.push(clip); ops.push({ op: 'putClips', clips: [clip] });
    placed++;
  }
  if (!placed) return 0;
  const songOps: Op[] = o.song ? [{ op: 'setBpm', bpm: o.bpm }, { op: 'setKey', key: o.key, scale: o.minor ? 2 : 1 }] : [];
  commit([...songOps, ...addChannelOps(made), ...ops], 'Infinite Producer: ' + o.label);
  if (made.length) selectChannel(made[0].id);
  return placed;
}
