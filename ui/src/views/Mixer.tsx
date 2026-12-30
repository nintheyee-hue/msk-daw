import { editMark } from '../ui/editMotion';
import { AudibilityLight } from '../ui/AudibilityLight';
import { motionOK } from '../ui/reorderMotion';
import { createMemo, For, Show, untrack } from 'solid-js';
import { createSignal, effect, onCleanup, onMount, watch } from '../lib/reactive';
import { calm } from '../lib/calm';
import { createSlide } from '../lib/slide';
import { PLUGIN_FORMAT_LABEL, unsafeReason, VOL_UNITY, type Fx, type Id, type Insert, type InsertInput, type Op, type RecPickup } from '../api/types';
import { audioStatus, refreshAudioStatus } from '../state/audioWatch';
import { clamp, panText, volText, widthText as widText } from '../lib/format';
import { stripLabel } from '../lib/mixer';
import { t as tr, tName } from '../lib/i18n';
import { routeSelectedChannels, selectedChannels } from '../state/pattern';
import { hideMixer, mixFront, revealed, toggleMixView } from '../state/mixView';
import { openDockMenu, paneDock, paneHeadDown } from '../state/docking';
import { findPane } from '../lib/dock';
import { PanelFrame, WinControls } from './PanelFrame';
import { presetInfo } from '../lib/presets';
import * as A from '../state/actions';
import { PanelBoundary } from '../ui/PanelBoundary';
import { commit, Gesture, wheelEdit } from '../state/edit';
import { autoDisplay, autoTweak, autoWheel, isAutomated, isOverridden, noteManualTweak, paramMenu, type Tweak } from '../state/automation';
import { locateMatches } from '../state/locate';
import { MiniKnob } from '../ui/Knob';
import { heardInserts, insName, S } from '../state/store';
import { tele } from '../state/telemetry';
import { closeMenu, openMenu, openRename, say, setU, U, type MenuItem, docked } from '../state/ui';
import { resting } from '../state/sheetRest';
import { dragCursor, KNOB_TRAVEL, knobDblPress, knobDrag, lockDrag, track } from '../ui/drag';
import { addFrameTask, fitCanvas } from '../ui/frameLoop';
import { FXMETA, Icon } from '../ui/icons';
import { DeviceIcon, fxDevice } from '../ui/deviceIcons';
import { CpuTag, cpuTip } from '../ui/CpuTag';
import { fxCpu } from '../state/cpuReadout';
import { guessIcon, InstIcon, trackIcon } from '../ui/instIcons';
import { openFxPicker } from './FxPicker';
import { canSaveChain, ChainMenuCard, openFxChains, saveFxChain } from './FxChains';
import { CardSegs, InsertCardHead } from './popupCards';
import { useSize } from './patternShared';
import { canSend, SEND_MAX, sendsOf, toMaster } from '../lib/routing';
import { drivesKey, pct, removeSend, routeMany, routeSummary, sendBlock, sendGainOp, sendTo, setToMaster } from '../state/routing';
import { listening, sidechainItems, sidechainSources, sidechainTo, unkey } from '../state/sidechain';
import { collisionText, fixCollision, ignoreCollision, maskedBy } from '../state/mixAssist';
import { keyedEffects } from '../lib/mixAssist';
import { MIX_STRIPS, prefs, setPref, type MixStrip } from '../state/prefs';
import { setPaneMenuExtra } from '../state/docking';
import { OutDeck } from './Toolbar';
import { MixPic } from './barPics';
import { sheetMax, toggleSheetFull } from '../state/layers';
import { DETACHED } from '../lib/detached';
import { EqPanel, StripEqMini } from './StripEq';
import { openVocalSuite } from './VocalSuite';
import { isCanvasLook, themeVersion } from '../ui/theme';
import { eqOf } from '../lib/stripEq';

const L30 = 51.84, C30 = 69.12;

/**
 * A strip's meter bar (RMS). A canvas: these move on every frame the song plays, and as styled boxes
 * (a `clip-path` per bar) they made the browser rebuild every layer of the page each time, 18 ms a
 * frame on a slow computer against 1 ms this way.
 */
interface Bar { g: CanvasRenderingContext2D | null; w: number; h: number; fill: CanvasGradient | null; look: number; top: number }
const bars = new WeakMap<HTMLCanvasElement, Bar>();
/** The meters on screen per insert, left and right, drawn from the frame loop. */
const rmsEls = new Map<Id, [HTMLCanvasElement, HTMLCanvasElement]>();
const barSizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(es => {
  for (const e of es) {
    const b = bars.get(e.target as HTMLCanvasElement);
    if (b) { b.w = e.contentRect.width; b.h = e.contentRect.height; b.fill = null; }
  }
});
let barAccent = '', barClip = '', barLook = -1;
function drawBar(cv: HTMLCanvasElement, v: number) {
  const b = bars.get(cv);
  if (!b?.g || !b.w || !b.h) return;
  const fresh = !b.fill || b.look !== barLook;
  if (fresh) {
    fitCanvas(cv, b.w, b.h);
    // green, then the accent from -5 dB, then red over 0 dBFS
    const f = b.fill = b.g.createLinearGradient(0, cv.height, 0, 0);
    for (const [at, c] of [[0, '#5fae86'], [0.55, '#8cc9a6'], [0.84, barAccent], [0.895, '#e9876b'], [0.909, barClip]] as const) f.addColorStop(at, c);
    b.look = barLook;
  }
  // the bar grows up from the strip's bottom: 0 at -60 dB
  const db = v > 1e-5 ? 20 * Math.log10(v) : -90, H = cv.height;
  const top = Math.round(H * (1 - clamp((db + METER_SPAN - METER_TOP) / METER_SPAN, 0, 1)));
  if (!fresh && top === b.top) return;
  b.top = top;
  b.g.clearRect(0, 0, cv.width, H);
  if (top < H) { b.g.fillStyle = b.fill!; b.g.fillRect(0, top, cv.width, H - top); }
}
function meterTask() {
  if (resting('mix') && !U.mixView) return; // put away in the stack: nobody sees them
  const look = untrack(themeVersion);
  if (look !== barLook) {
    const css = getComputedStyle(document.documentElement);
    barAccent = css.getPropertyValue('--ia-acc').trim() || '#e9b872';
    barClip = css.getPropertyValue('--meter-clip').trim() || '#ff3b30';
    barLook = look;
  }
  const ins = tele.frame.ins;
  for (const [id, [l, r]] of rmsEls) { const e = ins.get(id); drawBar(l, e?.rl ?? 0); drawBar(r, e?.rr ?? 0); }
}

export function openFxMenu(x: number, y: number, insId: Id) {
  openFxPicker(insId, x, y);
}

/** Save / load the insert's whole effect chain as a preset in the user's library. */
function chainItems(x: number, y: number, m: Insert): MenuItem[] {
  return [
    { t: 'item', label: tr('e.fxc.mnSave'), disabled: !canSaveChain(m), title: canSaveChain(m) ? undefined : tr('e.fxc.mnSaveNone'), act: () => saveFxChain(m.id, x, y) },
    { t: 'item', label: tr('e.fxc.mnLoad'), act: () => openFxChains(m.id, x, y) },
  ];
}

function openChainMenu(x: number, y: number, m: Insert) {
  // Infinite Audios (popup B): search your chains, load one with a click, save this one
  openMenu(x, y, [{ t: 'title', label: tr('e.fxc.mnTitle', { ins: insName(m) }) }, { t: 'el', el: () => <ChainMenuCard insId={m.id} x={x} y={y} /> }], 300, 'pcardmenu');
}

/** Route-to-insert items (FL's "link selected channels"): disabled, saying why, until channels are selected in the Channel Rack. */
function routeItems(id: Id): MenuItem[] {
  const n = selectedChannels().length, master = id === 0;
  const none = n ? undefined : tr('c.mv.noSelTip');
  return [
    { t: 'item', label: n > 1 ? tr('c.mv.routeN', { n }) : tr('c.mv.route'), kbd: 'Ctrl+L', disabled: !n, title: none, act: () => routeSelectedChannels(id, false) },
    { t: 'item', label: tr('c.mv.spread'), kbd: 'Shift+Ctrl+L', disabled: !n || master, title: none ?? (master ? tr('c.mv.spreadMaster') : undefined), act: () => routeSelectedChannels(id, true) },
  ];
}

function openStripMenu(x: number, y: number, id: Id) {
  const m = S.project.inserts.find(v => v.id === id); if (!m) return;
  // template "Insert A": a card — the insert in its colour, three big buttons, its colours, a
  // Reset · Phase · Swap bar, then a short list (effects, routing, layout) and Remove last
  const sel = selectedChannels().length;
  const num = id === 0 ? 'M' : String(S.project.inserts.findIndex(v => v.id === id));
  const sub = (id === 0 ? 'Master' : 'Insert ' + num) + ' · ' + m.fx.length + (m.fx.length === 1 ? ' effect' : ' effects') + ' · ' + volText(m.vol);
  const routing: MenuItem[] = [...trackRoutingItems(id), ...(sel ? routeItems(id) : []), ...(id === 0 ? [] : sendItems(m))];
  openMenu(x, y, [
    { t: 'el', el: () => <InsertCardHead num={num} name={insName(m)} sub={sub} color={m.color} tiles={[
      { icon: 'M4 20l4.5-1L19 8.5 15.5 5 5 15.5z', label: tr('c.mix.rename'), color: '#4aa3ff', act: () => openRename(x, y, m.name, v => A.setInsert(id, { name: v }, tr('c.mix.undoName'))) },
      { icon: 'M12 12m-6 0a6 6 0 1 0 12 0a6 6 0 1 0-12 0', label: 'Arm rec', color: '#ff6b7d', on: !!m.arm, act: () => A.armInsert(id) },
      { icon: 'M12 5v14 M5 12h14', label: tr('c.mix.addFx'), color: '#2fd6b5', act: () => openFxMenu(x, y, id) },
    ]} /> },
    { t: 'swatches', current: m.color, pick: col => A.setInsert(id, { color: col }, tr('c.mix.undoColor')) },
    { t: 'el', el: () => <CardSegs items={[
      { label: 'Reset', title: tr('c.mix.resetVolPan'), act: () => A.setInsert(id, { vol: VOL_UNITY, pan: 0 }, tr('c.mix.undoReset')) },
      { label: 'Phase', on: !!m.eq?.phase, title: tr('c.mix.phaseTip'), act: () => toggleProp(id, 'phase') },
      { label: 'Swap L/R', on: !!m.eq?.swap, title: tr('c.mix.swapTip'), act: () => toggleProp(id, 'swap') },
    ]} /> },
    { t: 'sub', label: tr('c.mix.fxChain'), items: chainItems(x, y, m) },
    ...(id === 0 ? [] : [{ t: 'item' as const, label: 'Vocal Suite… (one-knob vocal chain)', act: () => openVocalSuite(id) }]),
    ...(m.fx.length ? [{ t: 'item' as const, label: m.fx.every(f => f.bypass) ? 'Turn all effects on' : 'Turn all effects off', act: () => A.toggleInsertFx(id) }] : []),
    { t: 'sub', label: 'Route to…', items: routing },
    { t: 'item', label: 'Solo', checked: !!m.solo, act: () => A.toggleInsertSolo(id) },
    { t: 'sub', label: tr('c.mix.layout'), items: stripSizeItems() },
    ...(id === 0 ? [] : [{ t: 'sep' }, { t: 'item', label: tr('c.mix.removeInsert'), danger: true, act: () => A.removeInsert(id) }] as MenuItem[]),
  ], 460, 'inscardmenu');
}

/** FL's track properties (invert phase, swap left/right): kept with the strip EQ (engine `StripEq`), not bypassed with it. */
export function toggleProp(id: Id, k: 'phase' | 'swap') {
  const m = S.project.inserts.find(v => v.id === id); if (!m) return;
  const on = !m.eq?.[k];
  const eq = { ...eqOf(m) };
  if (on) eq[k] = true; else delete eq[k];
  A.setInsert(id, { eq }, tr(k === 'phase' ? 'c.mix.phase' : 'c.mix.swap'));
  say(insName(m) + ' · ' + tr(k === 'phase' ? 'c.mix.phase' : 'c.mix.swap') + ' ' + (on ? tr('c.mix.on') : tr('c.mix.off')));
}

/**
 * FL's "Track routing ▸" on a strip ("this track"): the strips selected with Ctrl+Shift+click
 * routed to it (or "only" to it: their master link cut), or this track routed to them.
 */
function trackRoutingItems(id: Id): MenuItem[] {
  const others = A.selectedInserts().filter(x => x !== id);
  const none = others.length ? undefined : tr('c.rt.selNone');
  const fromSel = others.filter(x => x !== 0), toSel = others;
  return [{
    t: 'sub', label: tr('c.rt.trackRouting'), items: [
      { t: 'sec', label: tr('c.rt.selToThis') },
      { t: 'item', label: tr('c.rt.routeSelHere'), disabled: !fromSel.length, title: none, act: () => routeMany(fromSel, [id], false) },
      { t: 'item', label: tr('c.rt.routeSelHereOnly'), disabled: !fromSel.length, title: none, act: () => routeMany(fromSel, [id], true) },
      { t: 'item', label: tr('c.rt.scSelHere'), disabled: !fromSel.length || id === 0, title: none, act: () => { for (const f of fromSel) void sidechainTo(f, id); } },
      { t: 'sec', label: tr('c.rt.thisToSel') },
      { t: 'item', label: tr('c.rt.routeHereToSel'), disabled: !toSel.length || id === 0, title: none, act: () => routeMany([id], toSel, false) },
      { t: 'item', label: tr('c.rt.routeHereToSelOnly'), disabled: !toSel.length || id === 0, title: none, act: () => routeMany([id], toSel, true) },
    ],
  }];
}

/**
 * FL's send switch, under every strip, for the selected track (the source): its own strip shows
 * the green arrow; every other strip an up-arrow (click = send there), or, where it already
 * sends, the send's level knob and the small arrow that removes it. Grey where a send would
 * loop. On the Master the switch is the selected track's output into the master.
 */
function SendSwitch(props: { m: Insert }) {
  const me = () => props.m;
  const src = () => S.project.inserts.find(x => x.id === U.mixSel);
  const send = () => { const s = src(); return s ? sendsOf(s).find(v => v.to === me().id) : undefined; };
  // something else sends here (FL's small arrow above the switch)
  const fed = () => me().id === 0 ? S.project.inserts.some(x => x.id !== 0 && toMaster(x)) : S.project.inserts.some(x => sendsOf(x).some(v => v.to === me().id));
  const state = (): 'none' | 'src' | 'on' | 'off' | 'blocked' | 'mon' | 'moff' => {
    const s = src(); if (!s) return 'none';
    if (s.id === me().id) return me().id === 0 ? 'none' : 'src';
    if (s.id === 0) return 'none';
    if (me().id === 0) return toMaster(s) ? 'mon' : 'moff';
    if (send()) return 'on';
    return sendBlock(s.id, me().id) ? 'blocked' : 'off';
  };
  const stop = (e: Event) => e.stopPropagation();
  const menu = (e: MouseEvent) => {
    e.preventDefault(); e.stopPropagation();
    const s = src(); if (!s || s.id === me().id || s.id === 0) return;
    if (me().id === 0) return openMenu(e.clientX, e.clientY, [
      { t: 'title', label: nameOf(s.id) + ' → Master' },
      { t: 'item', label: toMaster(s) ? tr('c.rt.masterCut') : tr('c.rt.masterOnItem'), act: () => setToMaster(s.id, !toMaster(s)) },
    ], 200);
    const on = !!send(), why = on ? null : sendBlock(s.id, me().id);
    openMenu(e.clientX, e.clientY, [
      { t: 'title', label: nameOf(s.id) + ' → ' + nameOf(me().id) },
      { t: 'item', label: tr('c.rt.routeOnlyHere'), disabled: !!why, title: why ?? undefined, act: () => routeMany([s.id], [me().id], true) },
      { t: 'item', label: tr('c.rt.scHere'), title: tr('c.sc.toTip', { from: nameOf(s.id), to: nameOf(me().id) }), act: () => void sidechainTo(s.id, me().id) },
      ...(on ? [
        { t: 'item' as const, label: tr('c.rt.reset100'), act: () => { const op = sendGainOp(s.id, me().id, 1); if (op) commit([op], tr('c.rt.undoLevel')); } },
        { t: 'sep' as const },
        { t: 'item' as const, label: tr('c.rt.removeSend'), danger: true, act: () => removeSend(s.id, me().id) },
      ] : []),
    ], 220);
  };
  let g: Gesture | null = null;
  const gain = () => send()?.gain ?? 0;
  return (
    <div class={['sendsw', 'st-' + state(), { fed: fed() && state() !== 'src' }]} onPointerDown={stop} onContextMenu={menu}>
      <Show when={state() === 'src'}>
        <span class="sdown" title={tr('c.rt.srcTip')}>
          <svg width="14" height="14" viewBox="0 0 14 14"><path d="M5 1h4v6h3l-5 6-5-6h3z" fill="currentColor" /></svg>
        </span>
      </Show>
      <Show when={state() === 'off' || state() === 'blocked' || state() === 'moff'}>
        <button class="sup" disabled={state() === 'blocked'}
          title={state() === 'blocked' ? sendBlock(U.mixSel, me().id) ?? '' : state() === 'moff' ? tr('c.rt.masterOnTip', { a: nameOf(U.mixSel) }) : tr('c.rt.sendSwTip', { a: nameOf(U.mixSel), b: nameOf(me().id) })}
          onClick={e => { e.stopPropagation(); if (state() === 'moff') setToMaster(U.mixSel, true); else sendTo(U.mixSel, me().id); }}>
          <svg width="12" height="8" viewBox="0 0 12 8"><path d="M6 0l6 8H0z" fill="currentColor" /></svg>
        </button>
      </Show>
      <Show when={state() === 'mon'}>
        <button class="sdesel" title={tr('c.rt.masterCutTip', { a: nameOf(U.mixSel) })} onClick={e => { e.stopPropagation(); setToMaster(U.mixSel, false); }}>
          <svg width="8" height="5" viewBox="0 0 8 5"><path d="M4 0l4 5H0z" fill="currentColor" /></svg>
        </button>
        <span class="smaster" title={tr('c.rt.masterSwTip', { a: nameOf(U.mixSel) })} />
      </Show>
      <Show when={state() === 'on'}>
        <button class="sdesel" title={tr('c.rt.removeSendTip', { a: nameOf(U.mixSel), b: nameOf(me().id) })} onClick={e => { e.stopPropagation(); removeSend(U.mixSel, me().id); }}>
          <svg width="8" height="5" viewBox="0 0 8 5"><path d="M4 0l4 5H0z" fill="currentColor" /></svg>
        </button>
        <MiniKnob key={'snd' + U.mixSel + ':' + me().id} color="var(--green)" title={levelText(U.mixSel, me().id, gain())}
          t={() => gain() / SEND_MAX}
          onStart={() => { g = new Gesture(tr('c.rt.undoLevel')); }}
          onChange={t => { const v = Math.abs(t * SEND_MAX - 1) < 0.03 ? 1 : t * SEND_MAX; const op = sendGainOp(U.mixSel, me().id, v); if (op) g?.update([op]); say(levelText(U.mixSel, me().id, v)); }}
          onEnd={() => { g?.end(); g = null; }}
          onReset={() => { const op = sendGainOp(U.mixSel, me().id, 1); if (op) commit([op], tr('c.rt.undoLevel')); }}
          onWheel={t => { const op = sendGainOp(U.mixSel, me().id, t * SEND_MAX); if (op) wheelEdit('snd' + U.mixSel + ':' + me().id, tr('c.rt.undoLevel'), [op]); say(levelText(U.mixSel, me().id, t * SEND_MAX)); }}
          onMenu={(x, y) => menu(new MouseEvent('contextmenu', { clientX: x, clientY: y }))} />
      </Show>
    </div>
  );
}

/** FL's track property switches on a strip: invert phase, swap left and right, all effects on / off. */
function StripProps(props: { m: Insert }) {
  const m = () => props.m;
  const stop = (e: Event) => e.stopPropagation();
  const fxOff = () => m().fx.length > 0 && m().fx.every(f => f.bypass);
  return (
    <div class="sprops" onPointerDown={stop}>
      <button class={['sprop', { on: !!m().eq?.phase }]} aria-pressed={m().eq?.phase ? 'true' : 'false'} title={tr('c.mix.phaseTip')} aria-label={tr('c.mix.phase')}
        onClick={e => { e.stopPropagation(); toggleProp(m().id, 'phase'); }}>
        <svg width="12" height="12" viewBox="0 0 12 12"><path d="M6 0l3.5 4.5h-7zM6 12l3.5-4.5h-7z" fill="currentColor" /></svg>
      </button>
      <button class={['sprop', { on: !!m().eq?.swap }]} aria-pressed={m().eq?.swap ? 'true' : 'false'} title={tr('c.mix.swapTip')} aria-label={tr('c.mix.swap')}
        onClick={e => { e.stopPropagation(); toggleProp(m().id, 'swap'); }}>
        <svg width="14" height="12" viewBox="0 0 14 12"><path d="M0 6l5-4.5v9zM14 6l-5-4.5v9z" fill="currentColor" /></svg>
      </button>
      <button class={['sprop fxall', { on: m().fx.length > 0 && !fxOff(), off: fxOff() }]} disabled={!m().fx.length}
        title={m().fx.length ? tr('c.mix.fxCountTip', { n: m().fx.length }) + ' · ' + tr('c.mix.fxToggleTip') : tr('c.mix.fxAllNone')} aria-label={tr('c.mix.fxAll')}
        onClick={e => { e.stopPropagation(); A.toggleInsertFx(m().id); }}>
        <svg width="10" height="13" viewBox="0 0 10 13"><path d="M2 0v3M8 0v3M0 3h10v3a5 5 0 0 1-10 0zM5 11v2" fill="none" stroke="currentColor" stroke-width="1.4" /></svg>
      </button>
    </div>
  );
}

/**
 * A plugin slot's right-click: its parameter list (it never pops up by itself; automation and MIDI
 * learn live there) and, for a plugin the safety check refused, Load anyway.
 */
function pluginSlotMenu(x: number, y: number, f: Fx) {
  const items: MenuItem[] = [{ t: 'title', label: A.fxName(f) },
    { t: 'item', label: tr('c.mix.fxParams'), title: tr('c.mix.fxParamsTip'), act: () => { setU('fxSel', f.id); A.openPlug(f.id, true); } }];
  if (unsafeReason(S.fxErrors[f.id])) {
    items.push({ t: 'item', label: tr('c.fx.loadAnyway'), title: tr('c.fx.loadAnywayTip'), act: () => A.openPlug(f.id) });
  }
  openMenu(x, y, items, 180);
}

/** The mix assistant's dot: what this insert covers, and the two answers (make room / ignore). */
function openMaskMenu(x: number, y: number, id: Id) {
  const items: MenuItem[] = [{ t: 'title', label: tr('c.mask.title') }];
  for (const c of maskedBy(id)) {
    const other = S.project.inserts.find(m => m.id === c.protect);
    const name = other ? other.name || insName(other) : '';
    const masker = S.project.inserts.find(m => m.id === c.masker);
    const existing = [
      ...(masker ? keyedEffects(masker, c.protect).map(f => ({ f, insert: masker.id })) : []),
      ...(other ? keyedEffects(other, c.masker).map(f => ({ f, insert: other.id })) : []),
    ];
    items.push({ t: 'sec', label: collisionText(c) });
    if (existing.length) {
      for (const { f, insert } of existing) {
        items.push({ t: 'item', label: tr('c.mask.review', { fx: A.fxName(f) }), title: tr('c.mask.reviewTip'),
          act: () => { setU({ mixSel: insert, fxSel: f.id }); A.openPlug(f.id); } });
      }
    } else {
      items.push({ t: 'item', label: tr('c.mask.fix', { b: name }), title: tr('c.mask.fixTip'), act: () => void fixCollision(c) });
    }
    items.push({ t: 'item', label: tr('c.mask.ignore'), title: tr('c.mask.ignoreTip'), act: () => void ignoreCollision(c) });
  }
  openMenu(x, y, items, 160);
}

/** "Send to ▸" (the master, then every other insert: checked = sends there, click = add / remove;
 *  greyed when it would loop, with why) and "Sidechain to ▸". */
function sendItems(m: Insert): MenuItem[] {
  const sends = sendsOf(m);
  const targets = S.project.inserts.filter(x => x.id !== 0 && x.id !== m.id);
  // the master is the first target: unticking it is FL's "route to this track only"
  const master: MenuItem = { t: 'item', label: 'Master', checked: toMaster(m), title: tr('c.rt.toMasterTip'), act: () => setToMaster(m.id, !toMaster(m)) };
  return [
    { t: 'sub', label: tr('c.rt.sendTo'), items: [master, { t: 'sep' }, ...(targets.length ? targets.map(x => {
      const s = sends.find(v => v.to === x.id), why = s ? null : sendBlock(m.id, x.id);
      return { t: 'item' as const, label: insName(x), checked: !!s, kbd: s ? pct(s.gain) : undefined, disabled: !!why, title: why ?? undefined,
        act: () => (s ? removeSend(m.id, x.id) : sendTo(m.id, x.id)) };
    }) : [{ t: 'item' as const, label: tr('c.mix.addInsert'), act: A.addInsert }])] },
    sidechainItems(m),
  ];
}

/** One insert's strip. `full`: in the Mix view (with the level readout and what plays through it); docked it stays lean. */
/** The least height (px) of a docked strip's meters and fader once its effect rows show. */
const FADER_H = 150;
/** The fader's dB marks as [dB, fader position 0..1]; the gain law is 2t³ (`gainLin`), so 0 dB sits at 0.7937. */
const FADER_MARKS: [number, number][] = [6, 0, -6, -12, -24, -48].map(db => [db, Math.cbrt(Math.pow(10, db / 20) / 2)]);
/** The meters' scale: -60…+6 dB, linear in dB (`meterTask`); the marks its numbers sit at. */
const METER_TOP = 6, METER_SPAN = 66, METER_MARKS = [0, -6, -12, -24, -48];
/** Effect rows the maximized mixer always has room for (and the "+ effect" row after them). */
const FX_ROWS_FULL = 5;
/** One effect row in a strip, its 2 px gap included. */
const FX_ROW = 20;
/** How far an empty effect area pulls the strip up (`.strip .sfx:empty` in styles.css). */
const SFX_EMPTY_PULL = 6;

/**
 * The insert's effects as rows, in the room a taller mixer leaves above the knobs (the strip below
 * keeps its size): the effect's icon and name (click = open it), a dot (on / bypassed). As many as
 * fit; the last row then says how many more there are (click = the chain beside the strips), or
 * offers to add one when there is room.
 */
function StripFx(props: { m: Insert; full: boolean; rows: number }) {
  let el!: HTMLDivElement;
  const size = useSize(() => el);
  // `.sfx:empty` pulls the strip 6 px up, which makes the empty box 6 px taller: measured as is,
  // a mixer at just the wrong height fits a row, shows it, loses the 6 px, hides it… every frame
  // (#160). The room is measured without that margin, so both states agree.
  const room = () => Math.floor((size().h - (el?.firstElementChild ? 0 : SFX_EMPTY_PULL) + 2) / FX_ROW);
  const fit = () => { const r = room(), n = props.m.fx.length; return n + 1 <= r ? n : Math.max(0, r - 1); };
  const stop = (e: Event) => e.stopPropagation();
  return (
    <div ref={el} class="sfx" style={{ flex: props.full ? `0 0 ${(FX_ROWS_FULL + 1) * FX_ROW}px` : `0 1 ${props.rows * FX_ROW}px` }}>
      <Show when={room() > 0}>
        <For each={props.m.fx.slice(0, fit())}>{f => (
          <div class={['sfxr', { off: f.bypass, on: U.fxSel === f.id }]} title={A.fxName(f) + ' · ' + tr('c.mix.fxRowTip') + cpuTip(fxCpu(f.id))}
            onClick={() => { setU('fxSel', f.id); A.openPlug(f.id); }}>
            <Show when={isCanvasLook()} fallback={<DeviceIcon d={fxDevice(f)} size={14} dim={f.bypass} />}>
              {/* Infinite Canvas: each effect is a ring in its colour, full when on and fully wet */}
              <svg class="sfxring" viewBox="0 0 16 16" aria-hidden="true">
                <circle cx="8" cy="8" r="6" fill="none" stroke="#26282d" stroke-width="2" />
                <circle cx="8" cy="8" r="6" fill="none" stroke={f.bypass ? '#3a3c42' : FXMETA[f.type].color} stroke-width="2" stroke-linecap="round"
                  stroke-dasharray={`${37.7 * (f.bypass ? 0.08 : Math.max(0.15, f.mix ?? 1))} 37.7`} transform="rotate(-90 8 8)" />
              </svg>
            </Show>
            <span class="ell">{A.fxName(f)}</span>
            <Show when={!f.bypass}><CpuTag share={fxCpu(f.id)} /></Show>
            <button class="sfxled" title={f.bypass ? tr('c.fx.bypassOn') : tr('c.fx.bypassOff')} aria-label={f.bypass ? tr('c.fx.bypassOn') : tr('c.fx.bypassOff')}
              onPointerDown={stop} onClick={e => { e.stopPropagation(); A.toggleBypass(f.id); }}
              onContextMenu={e => { e.preventDefault(); e.stopPropagation(); paramMenu(e.clientX, e.clientY, { kind: 'mix', fxId: f.id }, null, FXMETA[f.type].color); }} />
          </div>
        )}</For>
        <Show when={props.m.fx.length > fit()} fallback={
          <div class="sfxr add" title={tr('c.mix.addFxTip')} aria-label={tr('c.mix.addFxTip')} onClick={e => openFxMenu(e.clientX, e.clientY, props.m.id)}>+</div>
        }>
          <div class="sfxr more" title={tr('c.mix.fxMoreTip')} onClick={() => A.selectInsert(props.m.id)}>{tr('c.mix.fxMore', { n: props.m.fx.length - fit() })}</div>
        </Show>
      </Show>
    </div>
  );
}

function Strip(props: { m: Insert; idx: number; full: boolean; routed?: boolean; lay: StripLayout; fxRows: number }) {
  const m = () => props.m;
  const lay = () => props.lay, wide = () => prefs().mixStrip === 'wide';
  let rl!: HTMLCanvasElement, rr!: HTMLCanvasElement;
  onMount(() => {
    for (const cv of [rl, rr]) {
      bars.set(cv, { g: cv.getContext('2d'), w: cv.clientWidth, h: cv.clientHeight, fill: null, look: -1, top: -1 });
      barSizes?.observe(cv);
    }
    rmsEls.set(props.m.id, [rl, rr]);
  });
  onCleanup(() => { rmsEls.delete(props.m.id); for (const cv of [rl, rr]) if (cv) barSizes?.unobserve(cv); });
  // solo follows the routing: a soloed bus keeps what feeds it (lib/routing.ts)
  const audible = () => heardInserts().has(m().id);
  // the playlist tracks that play into this insert ("Track 1"; '' when none does). Instrument
  // and sample names are left out: the strip is numbered by its track, as the user asked
  const sources = () => m().id === 0 ? '' : [...new Set(S.project.tracks.filter(t => t.insert === m().id).map(t => t.name))].join(', ');
  const route = () => m().id === 0 ? 'OUT' : sources() || '—';
  const panT = () => ({ kind: 'insertPan' as const, id: m().id }), volT = () => ({ kind: 'insertVol' as const, id: m().id });
  const shownPan = () => autoDisplay(panT()) ?? m().pan, shownVol = () => autoDisplay(volT()) ?? m().vol;
  // the fader's cap slides (lib/slide.ts): an automation moves it 30 times a second. Its tip says the volume to who points at it
  let capway: HTMLDivElement | undefined, capAt = 0;
  const slide = createSlide(() => capway), [over, setOver] = createSignal(false);
  /** The volume in dB. Under an automation it changes ten times a second: more cannot be read, and each one lays the strip out again. */
  const volRead = calm(() => volText(shownVol()), 100);
  const placeCap = () => {
    const y = (1 - shownVol()) * 100;
    // resting it is placed by its `top`, on whole pixels of the screen, and moved by nothing: with no transform
    // at all, every stop and start would change how the page is built
    slide.to(`translateY(${y - capAt}%)`, () => { capAt = y; (capway!.firstElementChild as HTMLElement).style.top = y + '%'; return 'translateY(0%)'; });
  };
  effect(placeCap);
  onMount(() => untrack(placeCap));
  onCleanup(() => slide.stop());
  const pan = () => { const t = (shownPan() + 1) / 2; return { dash: Math.abs(t - 0.5) * L30 + 'px ' + C30 + 'px', off: -Math.min(t, 0.5) * L30 + 'px', angle: -135 + t * 270 }; };
  const put = (patch: Partial<Insert>) => A.insertOp(m().id, patch)!;
  // stereo width: 0 = mono, 100 % = as is, 200 % = extra wide (arc grows from the 100 % centre)
  const widT = () => ({ kind: 'insertWidth' as const, id: m().id });
  const wid = () => autoDisplay(widT()) ?? m().width ?? 1;
  const widArc = () => { const t = wid() / 2; return { dash: Math.abs(t - 0.5) * L30 + 'px ' + C30 + 'px', off: -Math.min(t, 0.5) * L30 + 'px', angle: -135 + t * 270 }; };
  // the envelope's normalized value is width / 2 (`AutoTarget` insertWidth)
  const widOps = (n: number) => [put({ width: Math.round(clamp(n * 2, 0, 2) * 100) / 100 })];
  // knobs as in FL: drag ↕ (Ctrl = fine); double click, Alt+click or middle click = default; right-click = automate / MIDI learn / type in
  const widDown = (e: PointerEvent) => {
    if (e.button === 2) { e.preventDefault(); e.stopPropagation(); return paramMenu(e.clientX, e.clientY, widT(), () => A.setInsert(m().id, { width: 1 }, tr('c.mix.width')), m().color); }
    if (e.button !== 0 && e.button !== 1) return; e.preventDefault(); e.stopPropagation(); A.selectInsert(m().id);
    if (e.button === 1 || e.altKey || knobDblPress('wid' + m().id)) return A.setInsert(m().id, { width: 1 }, tr('c.mix.width'));
    const g = autoTweak(widT(), tr('c.mix.width'), widOps); let v = wid(), raw = v;
    // 100 % (as is) holds for a few px, so the drag can stop on it
    knobDrag(e, e.currentTarget as Element, dy => { raw = clamp(raw + dy / KNOB_TRAVEL * 2, 0, 2); v = Math.abs(raw - 1) < 0.03 ? 1 : raw; g.move(v / 2); say(tr('c.mix.sayWidth', { v: widText(v) })); }, () => g.end(), 'wid' + m().id);
  };
  const widWheel = (e: WheelEvent) => {
    const d = e.deltaY || e.deltaX; if (!d) return; e.preventDefault(); e.stopPropagation();
    const v = clamp(Math.round((wid() + (d < 0 ? 1 : -1) * 0.05 * (e.shiftKey ? 0.2 : 1)) * 100) / 100, 0, 2);
    autoWheel(widT(), 'wid' + m().id, tr('c.mix.width'), v / 2, widOps); say(tName(m().name) + ' · ' + tr('c.mix.widthLc') + ' ' + widText(v));
  };
  const select = (e: PointerEvent) => {
    if (e.button === 2) { e.preventDefault(); return openStripMenu(e.clientX, e.clientY, m().id); }
    // FL: Ctrl+Shift+click selects several mixer tracks; their faders and mutes then move together
    if (e.button === 0 && (e.ctrlKey || e.metaKey) && e.shiftKey) return A.toggleInsertSelected(m().id);
    A.selectInsert(m().id);
  };
  const panDown = (e: PointerEvent) => {
    if (e.button === 2) { e.preventDefault(); e.stopPropagation(); return paramMenu(e.clientX, e.clientY, panT(), () => A.setInsert(m().id, { pan: 0 }, tr('c.mix.pan')), m().color); }
    if (e.button !== 0 && e.button !== 1) return; e.preventDefault(); e.stopPropagation(); A.selectInsert(m().id);
    if (e.button === 1 || e.altKey || knobDblPress('pan' + m().id)) return A.setInsert(m().id, { pan: 0 }, tr('c.mix.pan'));
    const g = autoTweak(panT(), tr('c.mix.pan'), n => [put({ pan: n * 2 - 1 })]); let v = shownPan();
    knobDrag(e, e.currentTarget as Element, dy => { v = clamp(v + dy / KNOB_TRAVEL * 2, -1, 1); g.move((v + 1) / 2); say('Pan ' + panText(v)); }, () => g.end(), 'pan' + m().id);
  };
  const faderDown = (e: PointerEvent) => {
    if (e.button === 2) { e.preventDefault(); e.stopPropagation(); return paramMenu(e.clientX, e.clientY, volT(), () => A.setInsert(m().id, { vol: VOL_UNITY }, tr('c.mix.volume')), m().color); }
    if (e.button !== 0) return; e.preventDefault(); e.stopPropagation(); A.selectInsert(m().id);
    if (e.altKey || knobDblPress('vol' + m().id)) return A.setInsert(m().id, { vol: VOL_UNITY }, tr('c.mix.volume'));
    const el = e.currentTarget as HTMLElement, h = Math.max(40, el.getBoundingClientRect().height - 14);
    // the other selected strips move by the same fader travel, each from where it was (only
    // while writing static values: a capture records the grabbed fader's envelope)
    const v0 = shownVol(), group = A.selectedInserts().includes(m().id) ? A.selectedInserts().filter(id => id !== m().id).map(id => ({ id, vol: S.project.inserts.find(x => x.id === id)?.vol ?? VOL_UNITY })) : [];
    const g = autoTweak(volT(), tr('c.mix.volume'), n => {
      // the linked strips are manual writes too: their envelopes must yield like the grabbed one's
      for (const o of group) noteManualTweak({ kind: 'insertVol', id: o.id });
      const linked = group.map(o => A.insertOp(o.id, { vol: clamp(o.vol + (n - v0), 0, 1) })).filter((o): o is Op => !!o);
      return [put({ vol: n }), ...linked];
    });
    let v = shownVol();
    // the pointer is hidden and held for the drag (a fine drag would leave the cap behind), then put back on the cap
    lockDrag(e, el, (_dx, dy) => {
      if (!dy) return;
      v = clamp(v - dy / h, 0, 1);
      g.move(v); say(tr('c.mix.volume') + ' ' + volText(v) + (group.length ? ' · +' + group.length : ''));
    }, () => g.end(), { key: 'vol' + m().id, land: () => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 7 + (1 - v) * (r.height - 14) }; } });
  };
  const wheel = (k: 'pan' | 'vol') => (e: WheelEvent) => {
    const d = e.deltaY || e.deltaX; if (!d) return;
    e.preventDefault(); e.stopPropagation();
    const n = d < 0 ? 1 : -1, f = e.shiftKey ? 0.2 : 1;
    if (k === 'pan') { const v = clamp(shownPan() + n * 0.04 * f, -1, 1); autoWheel(panT(), 'pan' + m().id, tr('c.mix.pan'), (v + 1) / 2, nv => [put({ pan: nv * 2 - 1 })]); say(tName(m().name) + ' · pan ' + panText(v)); }
    else { const v = clamp(shownVol() + n * 0.015 * f, 0, 1); autoWheel(volT(), 'vol' + m().id, tr('c.mix.volume'), v, nv => [put({ vol: nv })]); say(tName(m().name) + ' · ' + volText(v)); }
  };
  const stop = (e: Event) => e.stopPropagation();
  const icon = () => { if (m().id === 0) return null; const t = S.project.tracks.find(x => x.insert === m().id); return guessIcon(m().name) ?? (t ? trackIcon(t) : null); };
  const label = () => stripLabel(m().name, props.idx);
  // the instrument icon gives way when the name would be cut off (it is decoration; the name is the information)
  let nmEl: HTMLSpanElement | undefined, nmText: HTMLSpanElement | undefined;
  const [tight, setTight] = createSignal(false);
  const measure = () => { if (nmEl && nmText) setTight(nmText.getBoundingClientRect().width + ICON_W > nmEl.clientWidth); };
  effect(() => { label(); icon(); U.mixView; m().fx.length; requestAnimationFrame(measure); });
  onMount(() => { void document.fonts?.ready.then(measure); });
  const rename = (e: MouseEvent) => openRename(e.clientX, e.clientY, m().name, v => A.setInsert(m().id, { name: v }, tr('c.mix.undoName')));
  // a send being dragged over this strip: would it be taken?
  const dropHere = () => { const d = routeDrag(); return d && d.over === m().id && d.from !== m().id ? (canSend(S.project, d.from, m().id) ? 'ok' : 'no') : null; };
  // the selected insert sends here (its targets are marked while its cables are lit)
  const sendsHere = () => props.full && !!S.project.inserts.find(x => x.id === U.mixSel)?.sends?.some(s => s.to === m().id);
  const portDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation(); A.selectInsert(m().id);
    const from = m().id;
    const at = (ev: PointerEvent) => {
      const r = laneEl?.getBoundingClientRect(); if (!r) return null;
      const x = ev.clientX - r.left, y = clamp(ev.clientY - r.top, -24, LANE_H - 4);
      // the strip really under the pointer (strips differ in width: the master's is wider, gaps between)
      const hit = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>('.strip[data-ins]');
      const hitId = hit ? Number(hit.dataset.ins) : NaN;
      const over = Number.isFinite(hitId) ? hitId : (S.project.inserts[stripIndexAt(x)]?.id ?? null);
      return { from, x, y, over: over === from ? null : over };
    };
    setRouteDrag(at(e)); say(tr('c.rt.dragHint'));
    track(ev => setRouteDrag(at(ev)), ev => {
      const d = at(ev); setRouteDrag(null);
      if (d?.over == null || ev.type !== 'pointerup') return;
      // onto the Master: the output into the master (a send cannot go there; FL's master route)
      if (d.over === 0) { const src = S.project.inserts.find(x => x.id === from); if (src && !toMaster(src)) setToMaster(from, true); else say(tr('c.rt.alreadyMaster', { a: tName(src?.name ?? '') || 'Insert ' + from })); }
      else sendTo(from, d.over);
    }, 'copy');
  };
  return (
    <div data-ins={m().id} style={{ '--c': m().color }} onPointerDown={select}
      class={['strip', { on: U.mixSel === m().id, multi: U.mixSel !== m().id && A.selectedInserts().includes(m().id), dimmed: !audible(), 'rt-ok': dropHere() === 'ok', 'rt-no': dropHere() === 'no', 'rt-to': sendsHere() }]}>
      <div class="bar" style={{ background: m().color }} />
      {/* one row: the insert's number and name (a default "Insert 7" is just its number), the effect count on the right */}
      <div class="nmrow" title={tName(label().full) + ' — ' + tr('c.mix.nameTip')} onDblClick={rename}>
        <Show when={label().num}><span class={['num', { only: !label().name && (props.full || !sources()) }]}>{label().num}</span></Show>
        <Show when={m().id === 0}><span class="num mnum">M</span></Show>
        {/* docked, an insert without its own name: what is routed to it, quiet, after the number */}
        <Show when={!props.full && !label().name && sources()}>
          <span class="nm src" title={sources()}>{sources()}</span>
        </Show>
        <Show when={label().name}>
          <span ref={nmEl} class="nm" style={{ color: audible() ? 'var(--fg-hi)' : 'var(--fg4)' }}>
            <Show when={!tight() && !maskedBy(m().id).length && icon()}>{id => <span class="micon" style={{ color: m().color }}><InstIcon id={id()} size={11} /></span>}</Show><span ref={nmText}>{tName(label().name)}</span></span>
        </Show>
        {/* the mix assistant: this insert covers another one (only while it does; it takes the instrument icon's room) */}
        <Show when={maskedBy(m().id).length}>
          <button class="maskdot" onPointerDown={stop} onDblClick={stop}
            onClick={e => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); openMaskMenu(r.left, r.bottom + 2, m().id); }}
            title={maskedBy(m().id).map(collisionText).join('\n') + ' — ' + tr('c.mask.dotTip')} aria-label={tr('c.mask.title')} />
        </Show>
        <Show when={m().fx.length}>
          {/* docked: a dot and the count; the wider Mix view strips spell out "3 FX" */}
          <button class={['fxn', { off: m().fx.every(f => f.bypass) }]} onPointerDown={stop} onDblClick={stop} onClick={() => A.toggleInsertFx(m().id)}
            title={tr('c.mix.fxCountTip', { n: m().fx.length }) + ' · ' + tr('c.mix.fxToggleTip')} aria-label={tr('c.mix.fxCountTip', { n: m().fx.length })}>
            <span class="fxdot" /><span class="fxt">{m().fx.length}<span class="fxw"> FX</span></span></button>
        </Show>
      </div>
      <Show when={lay().fx}><StripFx m={m()} full={props.full} rows={props.fxRows} /></Show>
      <Show when={lay().eq !== 'none'}>
        <StripEqMini m={m()} wide={lay().eq === 'knobs'} w={stripPx() - 14} />
      </Show>
      {/* the light, pan and width. The shortest mixer leaves them out (faders and meters only). A short mixer: one row of small controls (light and pan; a wide
          strip has room for width too, the master shows its clip light instead of pan). With room:
          full knobs with their values, the light on a row of its own (beside them on a wide strip) */}
      <Show when={lay().knobs !== 'none'}>
      <div class={['sctl', 'k-' + lay().knobs]}>
        <div class="ledg">
          <AudibilityLight class="mixled" name={insName(m())} audible={audible()} muted={m().muted} solo={m().solo}
            onToggle={() => A.toggleInsertLed(m().id)} onSolo={m().id === 0 ? undefined : () => A.soloInsertLed(m().id)} />
          {/* M and S, as on a console: mute this insert / hear it alone (Ctrl+S adds to the solo) */}
          <button class={['msbtn', 'mute', { on: m().muted }]} onPointerDown={stop} aria-pressed={m().muted ? 'true' : 'false'}
            title={tr('c.mix.muteTip') + (m().id === 0 ? '' : ' · ' + tr('c.mix.muteSoloTip'))} onClick={e => { e.stopPropagation(); A.toggleInsertMute(m().id); }}
            onContextMenu={e => { e.preventDefault(); e.stopPropagation(); if (m().id !== 0) A.soloInsertLed(m().id); }}>M</button>
          <Show when={m().id !== 0}>
            <button class={['msbtn', 'solo', { on: m().solo }]} onPointerDown={stop} aria-pressed={m().solo ? 'true' : 'false'}
              title={tr('c.mix.soloTip')} onClick={e => { e.stopPropagation(); A.toggleInsertSolo(m().id, e.ctrlKey || e.metaKey); }}>S</button>
          </Show>
          {/* FL-style record arm: click to arm this insert for recording (on the IN button when the strip has room for it) */}
          <Show when={!lay().io}>
          <button
            class={['armbtn', { on: !!m().arm }]}
            onPointerDown={stop}
            onClick={e => { e.stopPropagation(); A.armInsert(m().id); }}
            title={m().arm ? tr('c.mix.disarmTip') || 'Disarm recording' : tr('c.mix.armTip') || 'Arm for recording'}
            aria-label={m().arm ? 'Disarm' : 'Arm for recording'}
            aria-pressed={m().arm ? 'true' : 'false'}
          >
            <span class="armdot" />
          </button>
          </Show>
          {/* Infinite Audios: no clip light on the master (the meters say how loud it is) */}
        </div>
        {/* pan above width (MSK: stacked, not side by side) */}
        <div class="kcol">
        <Show when={lay().knobs === 'full' || wide() || m().id !== 0}>
          <div class="kn" data-k={tr('c.mix.panShort')}>
            <div class={['pandial', { auto: isAutomated(panT()), 'loc-pulse': locateMatches(panT()) }]} onPointerDown={panDown} onWheel={wheel('pan')} onContextMenu={e => e.preventDefault()} title={tr('c.mix.panTip')}>
              <svg width="30" height="30" viewBox="0 0 30 30" style={{ position: 'absolute', inset: 0 }}>
                <circle cx="15" cy="15" r="11" fill="none" transform="rotate(135 15 15)" style={{ stroke: 'var(--knob-track)', 'stroke-width': '2.5px', 'stroke-linecap': 'round', 'stroke-dasharray': '51.84px 69.12px' }} />
                <circle cx="15" cy="15" r="11" fill="none" transform="rotate(135 15 15)" style={{ stroke: 'var(--pan)', 'stroke-width': '2.5px', 'stroke-linecap': 'round', 'stroke-dasharray': pan().dash, 'stroke-dashoffset': pan().off }} />
              </svg>
              <div class="pcap" />
              <div class="pptr" style={{ transform: `rotate(${pan().angle}deg)` }} />
            </div>
            <span class={['pantxt', { def: Math.abs(shownPan()) < 1e-4 }]}>{panText(shownPan())}</span>
          </div>
        </Show>
        <Show when={lay().knobs === 'full' || (wide() && m().id !== 0)}>
          <div class="kn" data-k={tr('c.mix.widthShort')}>
            <div class={['pandial wdial', { auto: isAutomated(widT()), 'loc-pulse': locateMatches(widT()) }]} onPointerDown={widDown} onWheel={widWheel} onContextMenu={e => e.preventDefault()} title={tr('c.mix.widthTip')}>
              <svg width="30" height="30" viewBox="0 0 30 30" style={{ position: 'absolute', inset: 0 }}>
                <circle cx="15" cy="15" r="11" fill="none" transform="rotate(135 15 15)" style={{ stroke: 'var(--knob-track)', 'stroke-width': '2.5px', 'stroke-linecap': 'round', 'stroke-dasharray': '51.84px 69.12px' }} />
                <circle cx="15" cy="15" r="11" fill="none" transform="rotate(135 15 15)" style={{ stroke: 'var(--green)', 'stroke-width': '2.5px', 'stroke-linecap': 'round', 'stroke-dasharray': widArc().dash, 'stroke-dashoffset': widArc().off }} />
              </svg>
              <div class="pcap" />
              <div class="pptr" style={{ transform: `rotate(${widArc().angle}deg)` }} />
            </div>
            <span class={['pantxt', { def: widText(wid()) === widText(1) }]}>{widText(wid())}</span>
          </div>
        </Show>
        </div>
      </div>
      </Show>
      {/* the fader takes the room the rest leaves. Docked, the effect rows first get the room the
          longest chain needs (the fader keeps at least `FADER_H`), a taller mixer then lengthens
          the fader; maximized, the rows have a fixed room (five and "+ effect") */}
      <div class="fwrap" style={!props.full && lay().fx ? { flex: `1 0 ${FADER_H}px` } : { flex: '1 1 0' }}>
        {/* 0 dBFS on the meters themselves (the scale is −60…+6 dB): above it, the signal clips at the output */}
        {/* left and right in one frame; the level's dB scale beside them (numbers on the master and under the pointer) */}
        <div class="meters">
          <div class="mscale" aria-hidden="true">
            <For each={METER_MARKS}>{db => <span class={{ u: db === 0 }} style={{ top: `${(METER_TOP - db) / METER_SPAN * 100}%` }}>{db === 0 ? '0' : String(-db)}</span>}</For>
          </div>
          <div class="meter"><canvas class="rms" ref={rl} /><div class="m0" /></div>
          <div class="meter"><canvas class="rms" ref={rr} /><div class="m0" /></div>
        </div>
        <div class={['fader', { auto: isAutomated(volT()), 'loc-pulse': locateMatches(volT()) }]} onPointerDown={faderDown} onWheel={wheel('vol')} onContextMenu={e => e.preventDefault()} title={tr('c.mix.faderTip') + ' · ' + volText(over() ? shownVol() : m().vol)} onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}>
          <div class="fslot" />
          {/* the fader's travel: a tick per mark (0 dB the long one); the numbers are the meters' */}
          <For each={FADER_MARKS}>{([db, t]) => (
            <div class={['tick', { u: db === 0 }]} style={{ top: `calc(${1 - t} * (100% - 14px) + 7px)` }} />
          )}</For>
          <div ref={capway} class="capway"><div class="cap"><div /></div></div>
        </div>
        {/* FL console: the track's name written upright beside its fader (the number is on top) */}
        <span class="vname" title={tName(label().full)} onDblClick={rename}>{tName(label().name) || 'Insert ' + label().num}</span>
      </div>
      <Show when={lay().foot}><span class={['db', { unity: Math.abs(shownVol() - VOL_UNITY) < 1e-4 }]}>{volRead()}</span></Show>
      <Show when={lay().props}><StripProps m={m()} /></Show>
      <Show when={lay().io}>
        <div class="siorow" onPointerDown={stop}>
          <Show when={m().id !== 0} fallback={<span class="siomaster">{tr('c.mix.masterOut')}</span>}>
            <StripInput m={m()} />
            <button class={['inbtn', { on: !!m().arm }]} aria-pressed={m().arm ? 'true' : 'false'}
              title={m().arm ? tr('c.mix.disarmTip') : tr('c.mix.armTip')} onClick={e => { e.stopPropagation(); A.armInsert(m().id); }}>IN</button>
          </Show>
        </div>
      </Show>
      <Show when={props.full}><span class="route" title={route()}>{route()}</span></Show>
      {/* routing (the cables below the strips): drag the dot onto another strip = a send, onto the
          Master = its output back into the master. Always maximized; docked while the cable lane
          shows (#437): the lane's hint and drags assume the dot is there. The output into the
          master is the selected insert's cable to the Master (FL), not a button per strip */}
      <Show when={props.full || props.routed || lay().send}>
        <div class="rtport">
          <SendSwitch m={m()} />
          <Show when={m().id !== 0 && (props.full || props.routed)}>
            {/* heard nowhere (no master, no send, no sidechain it drives): the dot warns, as FL's unrouted insert */}
            <span class={['rtdot', { silent: !toMaster(m()) && !sendsOf(m()).length && !drivesKey(m().id) }]}
              title={!toMaster(m()) && !sendsOf(m()).length && !drivesKey(m().id) ? tr('c.rt.unroutedTip') : tr('c.rt.portTip')} onPointerDown={portDown} />
          </Show>
        </div>
      </Show>
    </div>
  );
}

/** The mixer strip under a point, other than `from` (an effect drag's target), marked for the drop. */
let fxTarget: HTMLElement | null = null;
function fxDropAt(x: number, y: number, from: Id): Insert | null {
  const el = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('.strip[data-ins]') ?? null;
  const m = el ? S.project.inserts.find(i => i.id === Number(el.dataset.ins)) : undefined;
  const hit = m && m.id !== from ? el : null;
  if (fxTarget !== hit) { if (fxTarget) delete fxTarget.dataset.fxDrop; fxTarget = hit; if (hit) hit.dataset.fxDrop = '1'; }
  return hit ? m! : null;
}
const fxDropEnd = () => { if (fxTarget) delete fxTarget.dataset.fxDrop; fxTarget = null; setU('ghost', null); };
/** The ghost label of an effect drag over a strip ("Move to Insert 3", Ctrl: "Copy to …"). */
const fxGhost = (x: number, y: number, m: Insert | null, copy: boolean, color: string) =>
  setU('ghost', m ? { x: x + 12, y: y + 8, name: tr(copy ? 'c.mix.dropCopy' : 'c.mix.dropMove', { name: insName(m) }), color } : null);

async function dropFx(ids: Id[], target: Id, copy: boolean) {
  if (!await A.moveFxTo(ids, target, copy)) return;
  const header = document.querySelector<HTMLElement>(`.strip[data-ins="${target}"] .nmrow`);
  if (header) editMark(header, 2, header.clientHeight - 2, Math.max(1, header.clientWidth - 4), 2);
}

function FxSlot(props: { f: Fx; n: number; insId: Id }) {
  const f = () => props.f;
  const info = () => presetInfo(S.catalog, f(), S.project.bpm);
  const mixT = () => ({ kind: 'mix' as const, fxId: f().id });
  const mixV = () => autoDisplay(mixT()) ?? f().mix ?? 1;
  let mg: Tweak | null = null;
  const mixOp = (v: number): Op[] => [A.fxOp({ ...JSON.parse(JSON.stringify(f())), mix: Math.round(clamp(v, 0, 1) * 1000) / 1000 }, props.insId)];
  const down = (e: PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button,.miniknob')) return;
    e.preventDefault();
    const slot = e.currentTarget as HTMLElement, list = slot.parentElement!;
    const next = slot.nextElementSibling as HTMLElement | null;
    const rowH = next ? next.offsetTop - slot.offsetTop || 34 : 34;
    const animate = motionOK();
    const heldRow = () => list.querySelector<HTMLElement>(`[data-motion-fx="${fxId}"]`);
    const sy = e.clientY, ins0 = S.project.inserts.find(m => m.id === props.insId)!;
    const i0 = ins0.fx.findIndex(x => x.id === f().id), fxId = f().id;
    let g: Gesture | null = null;
    setU('fxSel', fxId);
    const sx = e.clientX, color = FXMETA[f().type].color;
    let moved = false, onto: Insert | null = null, copy = false;
    track(ev => {
      const dy = ev.clientY - sy;
      if (!moved) { if (Math.hypot(ev.clientX - sx, dy) < 4) return; moved = true; setU('fxDrag', fxId); dragCursor('grabbing'); }
      // over another insert's strip: the effect goes there on release; anywhere else it reorders its own chain
      copy = ev.ctrlKey || ev.metaKey;
      onto = fxDropAt(ev.clientX, ev.clientY, props.insId);
      fxGhost(ev.clientX, ev.clientY, onto, copy, color);
      const held = animate ? heldRow() : null;
      if (onto) { held?.style.removeProperty('translate'); return; }
      const ins = S.project.inserts.find(m => m.id === props.insId); if (!ins) return;
      const cur = ins.fx.findIndex(x => x.id === fxId), to = clamp(i0 + Math.round(dy / rowH), 0, ins.fx.length - 1);
      if (cur >= 0 && to !== cur) {
        const offsets = new Map<string, number>();
        if (animate) for (const row of list.querySelectorAll<HTMLElement>('[data-motion-fx]')) {
          offsets.set(row.dataset.motionFx!, row.getBoundingClientRect().top);
        }
        g ??= new Gesture(tr('c.mix.fxOrder')); g.update([{ op: 'moveFx', fxId, to }]);
        if (offsets.size) queueMicrotask(() => {
          for (const row of list.querySelectorAll<HTMLElement>('[data-motion-fx]')) {
            const start = offsets.get(row.dataset.motionFx!);
            if (start == null || row.dataset.motionFx === String(fxId)) continue;
            for (const animation of row.getAnimations()) if (animation.id === 'fx-order') animation.cancel();
            const dy = start - row.getBoundingClientRect().top;
            if (dy) row.animate([{ translate: '0 ' + dy + 'px' }, { translate: '0 0' }], { id: 'fx-order', duration: 100, easing: 'ease-out' });
          }
        });
      }
      if (animate) {
        const node = heldRow();
        if (node) node.style.translate = '0 ' + (dy - (to - i0) * rowH) + 'px';
      }
    }, ev => {
      heldRow()?.style.removeProperty('translate');
      fxDropEnd();
      if (!moved) return A.openPlug(fxId);
      dragCursor(null); setU('fxDrag', null);
      if (g) { g.end(); if (!onto) say(tr('c.mix.fxOrderDone')); }
      if (onto && ev.type === 'pointerup') void dropFx([fxId], onto.id, copy);
    });
  };
  return (
    <div data-motion-fx={f().id} class={['slot', { on: U.fxSel === f().id, drag: U.fxDrag === f().id }]} onPointerDown={down} title={tr('c.mix.slotTip')}
      onContextMenu={e => { if (f().type !== 'plugin') return; e.preventDefault(); e.stopPropagation(); pluginSlotMenu(e.clientX, e.clientY, f()); }}>
      {/* the row drags by its grip (and anywhere else on it): the order is the signal path */}
      <span class="grip" aria-hidden="true"><svg width="8" height="14" viewBox="0 0 8 14"><g fill="currentColor"><circle cx="2" cy="2" r="1.2" /><circle cx="6" cy="2" r="1.2" /><circle cx="2" cy="7" r="1.2" /><circle cx="6" cy="7" r="1.2" /><circle cx="2" cy="12" r="1.2" /><circle cx="6" cy="12" r="1.2" /></g></svg></span>
      <DeviceIcon d={fxDevice(f())} size={22} dim={f().bypass} />
      <div style={{ flex: 1, 'min-width': 0, display: 'flex', 'flex-direction': 'column', gap: '1px' }}>
        <span style={{ display: 'flex', 'align-items': 'baseline', gap: '6px', 'min-width': 0 }} title={cpuTip(fxCpu(f().id)).trim()}>
          <span class="ell" style={{ font: '500 12px var(--sans)', color: f().bypass ? 'var(--fg4)' : 'var(--fg-hi)' }}>{A.fxName(f())}</span>
          <Show when={!f().bypass}><CpuTag share={fxCpu(f().id)} /></Show>
        </span>
        <Show when={S.fxErrors[f().id]} fallback={
          <span class="ell mono" style={{ 'font-size': '12.5px', color: 'var(--fg4)' }}>{f().type === 'plugin' ? (f().plugin?.vendor || PLUGIN_FORMAT_LABEL[f().plugin?.format ?? 'vst3'] || 'Plugin') : tName(info().name) + (info().mod ? ' *' : '')}</span>
        }>
          {e => <span class="ell mono" style={{ 'font-size': '12.5px', color: 'var(--red)' }} title={unsafeReason(e()) ?? e()}>{tr(unsafeReason(e()) ? 'c.mix.pluginUnsafe' : 'c.mix.pluginNotLoaded')}</span>}
        </Show>
      </div>
      {/* MSK: every effect has its Mix, outside plugins too (the engine blends dry and wet for any slot) */}
      <Show when={true}>
        <div class="slotmix" title={'Mix ' + Math.round(mixV() * 100) + '%'}>
          <MiniKnob key={'smix' + f().id} title={tr('c.mix.slotMixTip', { v: Math.round(mixV() * 100) })} t={mixV} automated={() => isAutomated(mixT())} overridden={() => isOverridden(mixT())} locate={() => locateMatches(mixT())}
            onStart={() => { mg = autoTweak(mixT(), 'Mix', mixOp); }} onChange={t => { mg?.move(t); say(A.fxName(f()) + ' · Mix ' + Math.round(t * 100) + '%'); }}
            onEnd={() => { mg?.end(); mg = null; }} onReset={() => commit(mixOp(1), 'Mix')} onWheel={t => autoWheel(mixT(), 'smix' + f().id, 'Mix', t, mixOp)}
            onMenu={(x, y) => paramMenu(x, y, mixT(), () => commit(mixOp(1), 'Mix'), FXMETA[f().type].color)} />
          <span class="mono">{Math.round(mixV() * 100)}</span>
        </div>
      </Show>
      {/* left click: on / off · right click: the effect's Mix menu (make an automation clip, link a
          controller …), so the dot never switches the effect off by accident (MSK) */}
      <button class="ledbtn" title={(f().bypass ? tr('c.fx.bypassOn') : tr('c.fx.bypassOff')) + ' · ' + tr('c.mix.ledMenuTip')}
        onPointerDown={e => { e.stopPropagation(); if (e.button === 0) A.toggleBypass(f().id); }}
        onContextMenu={e => { e.preventDefault(); e.stopPropagation(); paramMenu(e.clientX, e.clientY, mixT(), () => commit(mixOp(1), 'Mix'), FXMETA[f().type].color); }}>
        <span class="led" style={{ background: f().bypass ? 'var(--line2)' : 'var(--green)' }} />
      </button>
      <button class="ledbtn xdel" title={tr('c.mix.removeFx')} onPointerDown={e => e.stopPropagation()} onClick={() => A.removeFx(f().id)}>×</button>
    </div>
  );
}

/** A strip's pitch (its width and the 2 px between strips) per strip size; how many strips past each edge stay built. */
const STRIP_PX: Record<MixStrip, number> = { compact: 64, normal: 86, wide: 124 };
export const stripPx = () => STRIP_PX[prefs().mixStrip];
const STRIP_MARGIN = 4;

/** What of the strip EQ a strip shows: nothing, its line, or its line and knobs. */
type EqRoom = 'none' | 'line' | 'knobs';
/**
 * What a strip shows in the height it has. `knobs`: nothing (the shortest mixer is faders and
 * meters only), the light with pan (and width) as one row of small controls, or full knobs with
 * their values. `foot`: the fader's dB readout. `scale`: the
 * numbers on the fader's dB scale. `eq`: the strip EQ. `fx`: the effect rows.
 */
export interface StripLayout { knobs: 'none' | 'mini' | 'full'; foot: boolean; scale: boolean; eq: EqRoom; fx: boolean; io: boolean; send: boolean; props: boolean }
/** What the user keeps on the strips (the Mixer's menu, `prefs`): each one left out gives its room to the faders and meters. */
export interface StripShow { fx: boolean; eq: boolean; vals: boolean; foot: boolean; routing: boolean }
const SHOW_ALL: StripShow = { fx: true, eq: true, vals: true, foot: true, routing: true };
const stripShow = (): StripShow => { const p = prefs(); return { fx: p.mixFxRows, eq: p.mixStripEq, vals: p.mixKnobVals, foot: p.mixDbFoot, routing: p.mixRouting }; };
/** Heights (px) the layout counts with; they match styles.css (`.strip`, `.sctl`, `.seq`). `knobs` / `knobsBare`: one knob with / without its value (pan and width are stacked, `kgap` apart); `route` / `port`: the Mix view's foot (what plays into the insert; the send dot and "M"). */
const LAY = { gap: 8, head: 26, pad: 8, mini: 24, miniTall: 48, foot: 12, knobs: 42, knobsBare: 30, kgap: 10, led: 19, eqLine: 24, eqKnobs: 32, route: 20, port: 26, io: 50, props: 18 };
/**
 * The strip's layout for a strip row `h` px tall (0 = not measured yet: everything). One list in
 * the order a mix needs it: the fader always; then, each only while the fader keeps a good
 * length after it, the light with pan, the dB readout, full pan and width knobs, the EQ's line,
 * the effect rows, and the EQ's knobs (Wide). A short mixer is thus a simpler one, never a
 * squeezed one. `full`: the Mix view (its effect rows have a fixed room, its strips a routing foot).
 * `routed` (docked with the cable lane, #437): the strips also carry the send port row.
 */
export function stripLayout(size: MixStrip, h: number, full = false, show: StripShow = SHOW_ALL, routed = false): StripLayout {
  const want: EqRoom = !show.eq || size === 'compact' ? 'none' : size === 'wide' ? 'knobs' : 'line';
  if (!h) return { knobs: 'full', foot: show.foot, scale: true, eq: want, fx: show.fx, io: true, send: true, props: true };
  const L = LAY;
  // the fader's length with the least a strip shows: its name (the Mix view's strips carry the
  // route row and, while routing shows, the send port; docked with the cable lane (#437), just the port)
  let f = h - L.head - L.gap - L.pad - (full ? L.route + L.port : routed && show.routing ? L.port : 0);
  /** Show a section that costs the fader `cost` px, if the fader still has `keep` px after it. */
  const take = (cost: number, keep: number) => (f - cost >= keep ? (f -= cost, true) : false);
  // a compact strip has no room for the pan beside the light, M, S and record: it takes a line of its own
  const rowH = size === 'compact' ? L.miniTall : L.mini;
  const mini = take(rowH + L.gap, 96);
  const foot = show.foot && mini && take(L.foot + L.gap, 88);
  // full knobs replace the small row; a wide strip keeps the light beside them, the others give it a row of its own
  // pan and width stacked: two knobs and the room between them
  const kh = 2 * (show.vals ? L.knobs : L.knobsBare) + L.kgap;
  const knobs = mini && (foot || !show.foot) && take(size === 'wide' ? kh - rowH : kh + L.gap + L.led - rowH, 104);
  const line = want !== 'none' && knobs && take(L.eqLine + L.gap, 96);
  const fx = show.fx && knobs && (full ? take((FX_ROWS_FULL + 1) * FX_ROW + L.gap, 120) : take(3 * FX_ROW + L.gap, FADER_H));
  const eqKnobs = want === 'knobs' && line && fx && take(L.eqKnobs + 3, full ? 120 : FADER_H);
  const scale = f >= 112;
  // last, so it never costs anything above: the input picker and IN (record) under the fader
  const io = knobs && take(L.io + L.gap, FADER_H);
  // FL's send switches (the selected track's sends): the port row carries them where it shows;
  // without it they take a row of their own once the fader keeps a usable length
  const send = full || (routed && show.routing) || take(L.port, 88);
  // FL's track property switches (phase, swap, effects): the last thing a strip gets
  const props = mini && take(L.props + L.gap, 120);
  return { knobs: knobs ? 'full' : mini ? 'mini' : 'none', foot, scale, eq: eqKnobs ? 'knobs' : line ? 'line' : 'none', fx, io, send, props };
}

/** Infinite (board 5): the Mixer view panel in the "⋯" menu. */
function MixViewPanel(props: { sendable: number; send: () => void }) {
  const name: Record<MixStrip, string> = { compact: tr('c.mix.stripCompact'), normal: tr('c.mix.stripNormal'), wide: tr('c.mix.stripWide') };
  const compact = () => prefs().mixStrip === 'compact';
  const rows: { k: 'mixRouting' | 'mixFxRows' | 'mixStripEq' | 'mixKnobVals' | 'mixDbFoot'; label: () => string; tip: () => string; off?: () => boolean }[] = [
    { k: 'mixRouting', label: () => tr('c.mv.showWires'), tip: () => tr('c.mix.showRoutingTip') },
    { k: 'mixFxRows', label: () => tr('c.mix.showFx'), tip: () => tr('c.mix.showFxTip') },
    { k: 'mixStripEq', label: () => tr('c.mix.showEq'), tip: () => tr(compact() ? 'c.mix.showEqCompact' : 'c.mix.showEqTip'), off: compact },
    { k: 'mixKnobVals', label: () => tr('c.mix.showVals'), tip: () => tr('c.mix.showValsTip') },
    { k: 'mixDbFoot', label: () => tr('c.mix.showDb'), tip: () => tr('c.mix.showDbTip') },
  ];
  return (
    <div class="inf-mixview">
      <div class="inf-mv-group">
        <span class="inf-mv-cap">{tr('c.mix.stripW')}</span>
        <div class="inf-mv-seg" role="radiogroup" aria-label={tr('c.mix.stripW')}>
          <For each={MIX_STRIPS}>{k => (
            <button type="button" role="radio" aria-checked={prefs().mixStrip === k ? 'true' : 'false'} class={{ on: prefs().mixStrip === k }} onClick={() => setPref('mixStrip', k)}>{name[k]}</button>
          )}</For>
        </div>
      </div>
      <div class="inf-mv-group">
        <span class="inf-mv-cap">{tr('c.mv.showOn')}</span>
        <For each={rows}>{row => (
          <label class={['inf-mv-row', { dis: !!row.off?.() }]} title={row.tip()}>
            <span>{row.label()}</span>
            <input type="checkbox" class="inf-switch" checked={prefs()[row.k]} disabled={!!row.off?.()} onChange={e => setPref(row.k, e.currentTarget.checked)} />
          </label>
        )}</For>
      </div>
      <button type="button" class="inf-mv-send" disabled={!props.sendable} title={props.sendable ? tr('c.mv.selHint', { n: props.sendable }) : tr('c.mv.sendHereNone')} onClick={props.send}>
        <span>{tr('c.mv.sendHere')}</span><kbd>Ctrl+L</kbd>
      </button>
    </div>
  );
}

/** The strip sizes (FL's mixer layouts): the Mixer's title-bar menu. Compact leaves the EQ out. */
export function stripSizeItems(): MenuItem[] {
  const name: Record<MixStrip, string> = { compact: tr('c.mix.stripCompact'), normal: tr('c.mix.stripNormal'), wide: tr('c.mix.stripWide') };
  return [{ t: 'sec', label: tr('c.mix.stripW') }, ...MIX_STRIPS.map(k => ({ t: 'item' as const, label: name[k], checked: prefs().mixStrip === k, act: () => setPref('mixStrip', k) })), ...stripShowItems()];
}
/** What the strips show (the Mixer's title-bar menu and a strip's): each is a switch, kept on this computer. */
export function stripShowItems(): MenuItem[] {
  const sw = (k: 'mixFxRows' | 'mixStripEq' | 'mixKnobVals' | 'mixDbFoot' | 'mixRouting', label: string, title: string, disabled = false): MenuItem =>
    ({ t: 'item', label, title, checked: prefs()[k], disabled, act: () => setPref(k, !prefs()[k]) });
  const compact = prefs().mixStrip === 'compact';
  return [
    { t: 'sec', label: tr('c.mix.show') },
    sw('mixFxRows', tr('c.mix.showFx'), tr('c.mix.showFxTip')),
    sw('mixStripEq', tr('c.mix.showEq'), tr(compact ? 'c.mix.showEqCompact' : 'c.mix.showEqTip'), compact),
    sw('mixKnobVals', tr('c.mix.showVals'), tr('c.mix.showValsTip')),
    sw('mixDbFoot', tr('c.mix.showDb'), tr('c.mix.showDbTip')),
    sw('mixRouting', tr('c.mix.showRouting'), tr('c.mix.showRoutingTip')),
  ];
}
setPaneMenuExtra('mix', () => [...stripSizeItems(), { t: 'sep' }]);
/** Where each strip row was scrolled (the docked row is built again after the Mix view, and the other way round). */
const stripScroll = { dock: 0, full: 0 };

/**
 * The mouse wheel over the strip row scrolls it sideways (FL's mixer): the row only scrolls
 * horizontally, so a plain wheel did nothing. Faders and knobs take the wheel themselves (they
 * stop it), and a list inside a strip that can scroll vertically keeps its own wheel.
 */
export function wheelStrips(row: HTMLElement, e: WheelEvent) {
  if (e.defaultPrevented || e.ctrlKey || row.scrollWidth <= row.clientWidth) return;
  const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : 0; // a sideways wheel/trackpad already scrolls
  if (!d) return;
  for (let n = e.target as HTMLElement | null; n && n !== row; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight) return;
  }
  e.preventDefault();
  row.scrollLeft += e.deltaMode === 1 ? d * stripPx() / 3 : e.deltaMode === 2 ? d * row.clientWidth : d;
}

/**
 * The strip row. Only strips in (or near) the visible part are built; the others are empty
 * placeholders of the same size. Out of view they look the same, and the browser no longer
 * lays every strip of a 60-insert mixer into the compositor on each frame of playback.
 * One strip row is mounted at a time (docked or Mix view): it runs the meters of its strips.
 */
function Strips(props: { full: boolean }) {
  let el!: HTMLDivElement;
  const key = props.full ? 'full' : 'dock';
  const [view, setView] = createSignal({ x: 0, w: window.innerWidth, h: 0 });
  const sync = () => { stripScroll[key] = el.scrollLeft; if (el.scrollLeft !== view().x || el.clientWidth !== view().w || el.clientHeight !== view().h) setView({ x: el.scrollLeft, w: el.clientWidth, h: el.clientHeight }); };
  // the cable lane: always in the maximized Mixer (it is where routing is done); docked and
  // floating while the Show menu's "Cables in docked Mixer" is on — the title bar's Cables chip
  // and Settings flip it too (#437). Docked it asks for room first: below the breakpoint it would
  // cost the strips their knob row, so it waits for a taller Mixer
  const routed = () => props.full || (prefs().mixRouting && (!view().h || view().h >= LANE_DOCK_FROM));
  // the strip row's own height (the Mix view's routing lane is under it; docked, its compact lane)
  const lay = createMemo(() => stripLayout(prefs().mixStrip, view().h && Math.max(1, view().h - (routed() ? (props.full ? LANE_H : LANE_DOCK) : 0)), props.full, stripShow(), routed()), { equals: (a, b) => JSON.stringify(a) === JSON.stringify(b) });
  onMount(() => {
    el.scrollLeft = stripScroll[key];
    sync();
    el.addEventListener('scroll', sync, { passive: true });
    const wheel = (e: WheelEvent) => wheelStrips(el, e);
    el.addEventListener('wheel', wheel, { passive: false });
    const ro = new ResizeObserver(sync); ro.observe(el);
    const stop = addFrameTask(meterTask);
    onCleanup(() => { el.removeEventListener('scroll', sync); el.removeEventListener('wheel', wheel); ro.disconnect(); stop(); });
  });
  // docked, every strip's effect area is as tall as the longest chain needs (and "+ effect"), up to ten rows
  const fxRows = createMemo(() => Math.min(10, Math.max(3, ...S.project.inserts.map(m => m.fx.length + 1))));
  // an insert asked for elsewhere (double-click on a window's header, a track's number): scroll its strip into view
  // (a request already shown is not repeated when the row mounts again: it keeps its own scroll)
  let seen = revealed()?.n;
  effect(() => {
    const r = revealed(); if (!r || r.n === seen) return;
    seen = r.n;
    const i = S.project.inserts.findIndex(m => m.id === r.id); if (i < 0) return;
    // docked, the pinned Master covers the row's first strip width: an insert under it is hidden
    const sw = stripPx(), pin = !props.full && i > 0 ? sw : 0;
    const left = i * sw, w = el.clientWidth;
    if (left < el.scrollLeft + pin || left + sw > el.scrollLeft + w) el.scrollTo({ left: Math.max(0, left - pin - (w - pin - sw) / 2), behavior: 'smooth' });
  });
  // the Master (first) strip is always built: the docked row keeps it pinned at the left while the rest scrolls
  const near = (i: number) => { if (i === 0) return true; const v = view(), sw = stripPx(), m = STRIP_MARGIN * sw; return (i + 1) * sw > v.x - m && i * sw < v.x + v.w + m; };
  return (
    <div ref={el} class={['strips', 'sw-' + prefs().mixStrip, { routed: props.full || routed(), noscale: !lay().scale, bare: lay().knobs === 'none', novals: !prefs().mixKnobVals }]} style={{ '--strip-w': stripPx() + 'px' }}>
      <div class="striprow">
        <For each={S.project.inserts}>{(m, i) => <Show when={near(i())} fallback={<div class="strip" />}><Strip m={m} idx={i()} full={props.full} routed={routed()} lay={lay()} fxRows={fxRows()} /></Show>}</For>
        <button class="addIns" onClick={A.addInsert} title={tr('c.mix.addInsert')}>+</button>
      </div>
      <Show when={routed()}><RouteLane compact={!props.full} scrollX={view().x} /></Show>
    </div>
  );
}

// ---- routing cables (the maximized mixer, and docked while the Cables chip is on #437): one per send, from the source strip to the target's

/** Height (px) of the cable lane under the strips. */
const LANE_H = 86;
/** Height (px) of the docked cable lane: the same curves with room for their depth steps (a busy
 *  routing must not draw its cables on top of each other), shallower so the strips keep their room. */
const LANE_DOCK = 64;
/** Docked, the lane shows from this strips' height up: below it, it would cost the strips their
 *  knob row, so it waits for a taller Mixer (a docked Mixer of 305 px carries the lane and keeps
 *  the rungs it had without cables). */
const LANE_DOCK_FROM = 305;
/** A send being dragged from a strip's dot: lane coordinates, and the strip under the pointer. */
const [routeDrag, setRouteDrag] = createSignal<{ from: Id; x: number; y: number; over: Id | null } | null>(null);
/** Width (px) of one strip in the maximized mixer, as laid out (measured by the lane). */
const [stripW, setStripW] = createSignal(112);
/** Centre (px, lane coordinates) of each strip as laid out: cables start and end on the real strips. */
const [stripCx, setStripCx] = createSignal<number[]>([]);
/** The strip index at lane x, from the measured centres (falls back to equal widths). */
function stripIndexAt(x: number): number {
  const cs = stripCx();
  if (!cs.length) return Math.floor(x / stripW());
  let best = 0;
  for (let i = 1; i < cs.length; i++) if (Math.abs(cs[i] - x) < Math.abs(cs[best] - x)) best = i;
  return best;
}
let laneEl: HTMLDivElement | undefined;

/** The cable lane under the strips. `compact`: docked / floating (shallower curves; a send's level chip only on the selected insert's cables). */
function RouteLane(props: { compact?: boolean; scrollX?: number }) {
  const laneH = () => props.compact ? LANE_DOCK : LANE_H;
  let el!: HTMLDivElement;
  // set once mounted; the watch below (made here in the body: Solid 2 forbids creating an effect
  // inside onMount) re-measures when the strips change
  let measure: (() => void) | null = null;
  watch(() => [S.project.inserts.length, prefs().mixStrip], () => { if (measure) requestAnimationFrame(measure); }, { defer: true });
  onMount(() => {
    laneEl = el;
    const m = () => {
      const all = el.parentElement ? [...el.parentElement.querySelectorAll<HTMLElement>('.striprow > .strip')] : [];
      const s = all[1] ?? all[0]; if (s?.offsetWidth) setStripW(s.offsetWidth);
      const lr = el.getBoundingClientRect();
      if (all.length) setStripCx(all.map(x => { const r = x.getBoundingClientRect(); return r.left - lr.left + r.width / 2; }));
    };
    measure = m;
    m();
    const ro = new ResizeObserver(m); ro.observe(el.parentElement!);
    onCleanup(() => { ro.disconnect(); measure = null; if (laneEl === el) laneEl = undefined; });
  });
  const index = createMemo(() => new Map(S.project.inserts.map((m, i) => [m.id, i])));
  // keyed "from:to:k" strings: a level change keeps the cable's elements (a drag on its label goes on)
  const cables = createMemo(() => S.project.inserts.flatMap(m => sendsOf(m).filter(s => index().has(s.to)).map((s, k) => `${m.id}:${s.to}:${k}`)));
  // sidechains (a Compressor on "to" listening to "from"): dashed, they carry no sound into the mix
  const scCables = createMemo(() => S.project.inserts.flatMap(t => sidechainSources(t).filter(k => index().has(k.id)).map(k => `${k.id}:${t.id}`)));
  const cx = (i: number) => stripCx()[i] ?? i * stripW() + stripW() / 2;
  // the selected insert's output into the master (FL shows only the selected one's, so a big
  // project's lane stays readable): docked, the Master is pinned at the left of the scrolled row
  const masterCable = createMemo(() => {
    const m = S.project.inserts.find(x => x.id === U.mixSel);
    const mi = index().get(0);
    if (!m || m.id === 0 || !toMaster(m) || mi == null) return null;
    const x2 = props.compact && mi === 0 ? Math.max(cx(0), (props.scrollX ?? 0) + stripW() / 2) : cx(mi);
    // drawn as a send is, one depth step below the strip's sends and sidechain (no shared curve)
    const sc = S.project.inserts.some(t => t.id !== m.id && sidechainSources(t).some(k => k.id === m.id)) ? 1 : 0;
    return { id: m.id, color: m.color, ...geo(index().get(m.id) ?? 0, mi, sendsOf(m).length + sc, x2) };
  });
  const masterMenu = (e: MouseEvent, id: Id) => {
    e.preventDefault(); e.stopPropagation();
    const m = S.project.inserts.find(x => x.id === id); if (!m) return;
    const sends = sendsOf(m).length > 0;
    openMenu(e.clientX, e.clientY, [
      { t: 'title', label: nameOf(id) + ' → Master' },
      { t: 'sep' },
      { t: 'item', label: tr('c.rt.masterCut'), danger: true, title: sends ? tr('c.rt.toMasterTip') : tr('c.rt.masterCutNo'), act: () => setToMaster(id, false) },
    ], 220);
  };
  // a cable dips lower the farther it goes, and one more step per send of the same strip (no stacking).
  // Compact: the dip is bounded by the room LEFT AFTER the depth step, so the step survives even
  // where the distance term would clamp — two cables of one strip never land on one curve (a busy
  // docked lane must stay readable, #444 review, then the user's "cables on top of each other")
  function geo(a: number, b: number, k: number, bx?: number) {
    const x1 = cx(a), x2 = bx ?? cx(b), dip = Math.min(44, Math.abs(x2 - x1) * 0.12);
    const depth = props.compact
      ? Math.min(laneH() - 6, 16 + k * 9 + Math.min(26, dip))
      : Math.min(laneH() - 14, 16 + dip + k * 9);
    return { d: `M${x1} 0 C${x1} ${depth} ${x2} ${depth} ${x2} 0`, mx: (x1 + x2) / 2, my: depth * 0.75, depth };
  }
  const labelDown = (e: PointerEvent, from: Id, to: Id) => {
    e.stopPropagation(); A.selectInsert(from);
    if (e.button === 2) { e.preventDefault(); return cableMenu(e.clientX, e.clientY, from, to); }
    if (e.button !== 0) return;
    e.preventDefault();
    if (e.altKey || knobDblPress('rt' + from + ':' + to)) { const op = sendGainOp(from, to, 1); if (op) commit([op], tr('c.rt.undoLevel')); return say(levelText(from, to, 1)); }
    const g = new Gesture(tr('c.rt.undoLevel'));
    let v = sendsOf(S.project.inserts.find(m => m.id === from)!).find(s => s.to === to)?.gain ?? 1, raw = v;
    // 100 % holds for a few px, so the drag can stop on it
    knobDrag(e, e.currentTarget as Element, dy => {
      raw = clamp(raw + dy / 100, 0, 2); v = Math.abs(raw - 1) < 0.03 ? 1 : raw;
      const op = sendGainOp(from, to, v); if (op) g.update([op]);
      say(levelText(from, to, v));
    }, () => g.end(), 'rt' + from + ':' + to);
  };
  const labelWheel = (e: WheelEvent, from: Id, to: Id, gain: number) => {
    const dy = e.deltaY || e.deltaX; if (!dy) return;
    e.preventDefault(); e.stopPropagation();
    const v = clamp(Math.round((gain + (dy < 0 ? 1 : -1) * 0.05 * (e.shiftKey ? 0.2 : 1)) * 100) / 100, 0, 2);
    const op = sendGainOp(from, to, v); if (op) wheelEdit('rt' + from + ':' + to, tr('c.rt.undoLevel'), [op]);
    say(levelText(from, to, v));
  };
  const lit = (from: Id, to: Id) => U.mixSel === from || U.mixSel === to;
  return (
    <div ref={el} class={['routelane', { compact: props.compact }]} style={{ height: laneH() + 'px', width: (S.project.inserts.length * stripW()) + 'px' }}>
      <svg width={S.project.inserts.length * stripW()} height={laneH()}>
        {/* a faint trace per strip, under its centre (the lane as the strips' circuit board) */}
        <For each={S.project.inserts}>{(_, i) => (
          <g class="trace">
            <line x1={cx(i()) + 0.5} y1={0} x2={cx(i()) + 0.5} y2={laneH() - 3} />
            <circle cx={cx(i()) + 0.5} cy={laneH() - 3} r="1.6" />
          </g>
        )}</For>
        <Show when={masterCable()}>{mc => (
          // the same cable as a send's (lit: it belongs to the selected insert); its chip names the
          // Master — the route has no level of its own — and a click or right-click offers Disconnect
          <g class="cable master">
            <path d={mc().d} fill="none" stroke={mc().color} stroke-width={2.5} stroke-linecap="round" pathLength="1" onContextMenu={e => masterMenu(e, mc().id)}>
              <title>{tr('c.rt.masterTip', { a: nameOf(mc().id) })}</title>
            </path>
            <g class="clabel mlabel" onPointerDown={e => { e.stopPropagation(); if (e.button === 0 || e.button === 2) masterMenu(e, mc().id); }} onContextMenu={e => e.preventDefault()}>
              <title>{tr('c.rt.masterTip', { a: nameOf(mc().id) })}</title>
              <rect x={mc().mx - 23} y={mc().my - 8} width="46" height="16" rx="3" stroke={mc().color} />
              <text x={mc().mx} y={mc().my + 3.5} text-anchor="middle">Master</text>
            </g>
          </g>
        )}</Show>
        <For each={cables()}>{key => {
          const [fromId, to, k] = key.split(':').map(Number);
          const src = () => S.project.inserts[index().get(fromId) ?? 0];
          const c = {
            get from() { return src(); }, to, k,
            get gain() { return sendsOf(src()).find(x => x.to === to)?.gain ?? 1; },
          };
          const g = () => geo(index().get(fromId) ?? 0, index().get(to) ?? 0, k);
          return (
            <g class={['cable', { dim: !lit(c.from.id, c.to) }]}>
              <path d={g().d} fill="none" stroke={c.from.color} stroke-width={lit(c.from.id, c.to) ? 2.5 : 1.5} stroke-linecap="round" pathLength="1">
                {/* the curve itself names the route (compact lane: the level chip shows only while lit) */}
                <title>{tr('c.rt.cableTip', { a: nameOf(c.from.id), b: nameOf(c.to), v: pct(c.gain) })}</title>
              </path>
              {/* compact: a level chip on the selected insert's cables only — the rest stay readable curves */}
              <Show when={!props.compact || lit(c.from.id, c.to)}>
                <g class="clabel" onPointerDown={e => labelDown(e, c.from.id, c.to)} onWheel={e => labelWheel(e, c.from.id, c.to, c.gain)} onContextMenu={e => e.preventDefault()}>
                  <title>{tr('c.rt.cableTip', { a: nameOf(c.from.id), b: nameOf(c.to), v: pct(c.gain) })}</title>
                  <rect x={g().mx - 19} y={g().my - 8} width="38" height="16" rx="3" stroke={c.from.color} />
                  <text x={g().mx} y={g().my + 3.5} text-anchor="middle">{pct(c.gain)}</text>
                </g>
              </Show>
            </g>
          );
        }}</For>
        <For each={scCables()}>{key => {
          const [fromId, to] = key.split(':').map(Number);
          const src = () => S.project.inserts[index().get(fromId) ?? 0];
          // below the source's sends, so the two never share a curve
          const g = () => geo(index().get(fromId) ?? 0, index().get(to) ?? 0, sendsOf(src()).length);
          // compact, sharing the pair with a send: the tag drops under that send's level chip
          const ly = () => props.compact && sendsOf(src()).some(s => s.to === to)
            ? Math.min(g().depth * 0.75 + 12, laneH() - 8)
            : g().my;
          return (
            <g class={['cable sc', { dim: !lit(fromId, to) }]}>
              <path d={g().d} fill="none" stroke={src().color} stroke-width={lit(fromId, to) ? 2 : 1.25} stroke-dasharray="4 3" stroke-linecap="round" />
              <g class="clabel" onPointerDown={e => scLabelDown(e, fromId, to)} onContextMenu={e => e.preventDefault()}>
                <title>{tr('c.sc.cableTip', { a: nameOf(fromId), b: nameOf(to), fx: scFx(fromId, to) })}</title>
                <rect x={g().mx - 13} y={ly() - 8} width="26" height="16" rx="3" stroke={src().color} stroke-dasharray="3 2" />
                <text x={g().mx} y={ly() + 3.5} text-anchor="middle">SC</text>
              </g>
            </g>
          );
        }}</For>
        <Show when={routeDrag()}>{d => {
          const x1 = () => cx(index().get(d().from) ?? 0);
          return <path class="rtghost" d={`M${x1()} 0 C${x1()} 36 ${d().x} 36 ${d().x} ${d().y}`} fill="none" stroke-width="2" stroke-dasharray="5 4" />;
        }}</Show>
      </svg>
      <Show when={!cables().length && !scCables().length && !masterCable() && !routeDrag()}><div class="lanehint">{tr('c.rt.laneEmpty')}</div></Show>
    </div>
  );
}

const nameOf = (id: Id) => { const m = S.project.inserts.find(x => x.id === id); return m ? tName(m.name) || 'Insert ' + id : String(id); };
/** The effects on `to` that listen to `from` (the sidechain cable's hover names them: they are what to open). */
const scFx = (from: Id, to: Id) => { const dst = S.project.inserts.find(m => m.id === to); return dst ? listening(dst, from).map(f => A.fxName(f)).join(', ') : ''; };
const levelText = (from: Id, to: Id, v: number) => tr('c.rt.level', { a: nameOf(from), b: nameOf(to), v: pct(v) });

/** A sidechain cable's tag: click opens the effect that listens; right-click offers removing it. */
function scLabelDown(e: PointerEvent, from: Id, to: Id) {
  e.stopPropagation(); e.preventDefault();
  const dst = S.project.inserts.find(m => m.id === to); if (!dst) return;
  const comps = listening(dst, from);
  A.selectInsert(to);
  if (e.button === 0 && comps.length) { setU({ fxSel: comps[0].id }); A.openPlug(comps[0].id); return; }
  if (e.button !== 2) return;
  openMenu(e.clientX, e.clientY, [
    { t: 'title', label: nameOf(from) + ' → ' + nameOf(to) + ' (SC)' },
    ...comps.map(f => ({ t: 'item' as const, label: tr('c.sc.open', { name: A.fxName(f) }), act: () => A.openPlug(f.id) })),
    { t: 'sep' },
    { t: 'item', label: tr('c.sc.remove'), danger: true, act: () => unkey(from, to) },
  ], 220);
}

/** Right-click on a cable's level: 100 %, only here (not to the master), remove. */
function cableMenu(x: number, y: number, from: Id, to: Id) {
  const m = S.project.inserts.find(v => v.id === from); if (!m) return;
  openMenu(x, y, [
    { t: 'title', label: nameOf(from) + ' → ' + nameOf(to) },
    { t: 'item', label: tr('c.rt.reset100'), act: () => { const op = sendGainOp(from, to, 1); if (op) commit([op], tr('c.rt.undoLevel')); } },
    { t: 'item', label: tr('c.rt.onlyHere'), checked: !toMaster(m), title: tr('c.rt.toMasterTip'), act: () => setToMaster(from, !toMaster(m)) },
    { t: 'sep' },
    { t: 'item', label: tr('c.rt.removeSend'), danger: true, act: () => removeSend(from, to) },
  ], 220);
}

/** Drag the effect chain's header onto a mixer strip: every effect of the insert goes there (Ctrl: copies). */
function chainDown(e: PointerEvent, ins: Insert) {
  if (e.button !== 0 || !ins.fx.length || (e.target as HTMLElement).closest('button')) return;
  e.preventDefault();
  const sx = e.clientX, sy = e.clientY, ids = ins.fx.map(f => f.id);
  let moved = false, onto: Insert | null = null, copy = false;
  track(ev => {
    if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
    moved = true;
    copy = ev.ctrlKey || ev.metaKey;
    onto = fxDropAt(ev.clientX, ev.clientY, ins.id);
    fxGhost(ev.clientX, ev.clientY, onto, copy, ins.color);
  }, ev => {
    fxDropEnd();
    if (moved && onto && ev.type === 'pointerup') void dropFx(ids, onto.id, copy);
  }, 'grabbing');
}

/**
 * FL's Input selector, under the effects and the EQ: which input of the audio interface feeds this
 * insert. Stereo pairs first, then single (mono) inputs, like FL's list. Arm the insert to hear the
 * input through its effects and to record it; it reaches the master only through the insert's own
 * routing (its master link and sends), never directly.
 */
function InputRow(props: { m: Insert }) {
  // the count is known once the interface input is open; until then offer a full Apollo-sized list
  // (the real count is read again on every arm and every time the list is opened)
  const chans = () => audioStatus()?.inputChannels || 10;
  effect(() => { void props.m.arm; void refreshAudioStatus(); });
  const keyOf = (i: InsertInput | null | undefined) => (i ? `${i.stereo ? 's' : 'm'}${i.ch}` : '');
  const cur = () => keyOf(props.m.input);
  const pairs = () => Array.from({ length: Math.floor(chans() / 2) }, (_, i) => i * 2);
  const monos = () => Array.from({ length: chans() }, (_, i) => i);
  /** The saved choice stays visible even when the interface is unplugged or has fewer inputs now. */
  const orphan = () => {
    const c = props.m.input;
    if (!c) return false;
    return c.stereo ? c.ch + 1 >= chans() : c.ch >= chans();
  };
  const orphanText = () => {
    const c = props.m.input;
    return !c ? '' : c.stereo ? tr('c.mix.inPair', { a: c.ch + 1, b: c.ch + 2 }) : tr('c.mix.inMono', { n: c.ch + 1 });
  };
  const pick = (v: string) => {
    const input: InsertInput | null = v ? (v[0] === 's' ? { ch: +v.slice(1), stereo: true } : { ch: +v.slice(1) }) : null;
    A.setInsert(props.m.id, { input }, tr('c.mix.inLabel'));
  };
  return (
    <div class="iorow" title={chans() ? tr('c.mix.inTip') : tr('c.mix.inNoDevice')}>
      <span class="iolbl">{tr('c.mix.inLabel')}</span>
      <select class="sel iosel" aria-label={tr('c.mix.inLabel')} onPointerDown={() => void refreshAudioStatus()} onChange={e => pick(e.currentTarget.value)}>
        <option value="" selected={cur() === ''}>{tr('c.mix.inNone')}</option>
        <Show when={orphan()}><option value={cur()} selected>{orphanText()}</option></Show>
        <optgroup label={audioStatus()?.input ?? 'Audio interface'}>
          <For each={monos()}>{c => <option value={'m' + c} selected={cur() === 'm' + c}>{tr('c.mix.inMono', { n: c + 1 })}</option>}</For>
        </optgroup>
        <optgroup label={tr('c.mix.inStereoGrp')}>
          <For each={pairs()}>{c => <option value={'s' + c} selected={cur() === 's' + c}>{tr('c.mix.inPair', { a: c + 1, b: c + 2 })}</option>}</For>
        </optgroup>
      </select>
    </div>
  );
}

const PICKUPS = [
  { v: 'input', key: 'c.mix.pkInput', tip: 'c.mix.pkInputTip' },
  { v: 'preFx', key: 'c.mix.pkPre', tip: 'c.mix.pkPreTip' },
  { v: 'postFx', key: 'c.mix.pkPost', tip: 'c.mix.pkPostTip' },
  { v: 'postTrack', key: 'c.mix.pkTrack', tip: 'c.mix.pkTrackTip' },
] as const satisfies readonly { v: RecPickup; key: string; tip: string }[];

/**
 * FL's recording pickup, next to the Input: what a recording on this insert takes. Input records the
 * interface input dry; Pre FX everything coming in (the input plus audio routed here) before the
 * effects; Post FX after them; Post track after the EQ, fader, pan and mute too. The last three also
 * record with no input picked (resampling what plays through the insert).
 */
function PickupRow(props: { m: Insert }) {
  const cur = () => props.m.pickup ?? 'input';
  const pick = (v: RecPickup) => {
    if (v !== cur()) A.setInsert(props.m.id, { pickup: v === 'input' ? undefined : v }, tr('c.mix.pkLabel'));
  };
  return (
    <div class="iorow pkrow" role="radiogroup" aria-label={tr('c.mix.pkLabel')}>
      <span class="iolbl">{tr('c.mix.pkLabel')}</span>
      <For each={PICKUPS}>{p => (
        <button class={['ipbtn', { on: cur() === p.v }]} role="radio" aria-checked={cur() === p.v ? 'true' : 'false'} title={tr(p.tip)} onClick={() => pick(p.v)}>{tr(p.key)}</button>
      )}</For>
    </div>
  );
}

/** The strip's own input picker (the mockup's dropdown above IN): the same choices as InputRow, short labels. */
function StripInput(props: { m: Insert }) {
  const chans = () => audioStatus()?.inputChannels || 10;
  const keyOf = (i: InsertInput | null | undefined) => (i ? `${i.stereo ? 's' : 'm'}${i.ch}` : '');
  const cur = () => keyOf(props.m.input);
  const pick = (v: string) => {
    const input: InsertInput | null = v ? (v[0] === 's' ? { ch: +v.slice(1), stereo: true } : { ch: +v.slice(1) }) : null;
    A.setInsert(props.m.id, { input }, tr('c.mix.inLabel'));
  };
  return (
    <select class="siosel" aria-label={tr('c.mix.inLabel')} title={tr('c.mix.inTip')} onPointerDown={() => void refreshAudioStatus()} onChange={e => pick(e.currentTarget.value)}>
      <option value="" selected={cur() === ''}>{tr('c.mix.inNone')}</option>
      <For each={Array.from({ length: chans() }, (_, i) => i)}>{c => <option value={'m' + c} selected={cur() === 'm' + c}>{'In ' + (c + 1)}</option>}</For>
      <For each={Array.from({ length: Math.floor(chans() / 2) }, (_, i) => i * 2)}>{c => <option value={'s' + c} selected={cur() === 's' + c}>{'In ' + (c + 1) + '-' + (c + 2)}</option>}</For>
    </select>
  );
}

/** The selected insert's effects; its small header names the insert the slots belong to. */
function FxChain() {
  const selIns = () => S.project.inserts.find(m => m.id === U.mixSel) ?? S.project.inserts[0];
  return (
    <Show when={selIns()}>
      {ins => (
        <div class="fxchain" data-ins={ins().id}>
          <div class={['hd', { grab: ins().fx.length > 0 }]} title={ins().fx.length ? tr('c.mix.chainDragTip') : ''} onPointerDown={e => chainDown(e, ins())}>
            <span style={{ width: '8px', height: '8px', 'border-radius': '2px', background: ins().color }} />
            <span class="ell" style={{ flex: 1, font: '600 11px var(--sans)', color: 'var(--fg-hi)' }}>{insName(ins())}</span>
            <span class="mono ell" style={{ 'font-size': '12.5px', color: 'var(--fg5)', 'max-width': '45%' }} title={routeSummary(ins().id)}>{routeSummary(ins().id)}</span>
            <button class="chainbtn" title={tr('e.fxc.btnTip')} onClick={e => { const r = e.currentTarget.getBoundingClientRect(); openChainMenu(r.left, r.bottom + 4, ins()); }}>{tr('e.fxc.btn')}</button>
          </div>
          {/* FL: the track's audio input is the first thing in its inspector (not on the master) */}
          <Show when={ins().id !== 0}><InputRow m={ins()} /><PickupRow m={ins()} /></Show>
          <div style={{ flex: 1, 'min-height': 0, overflow: 'auto' }}>
            <For each={ins().fx}>{(f, i) => <FxSlot f={f} n={i() + 1} insId={ins().id} />}</For>
            <div class="slot addslot" title={tr('c.mix.addFxTip')} aria-label={tr('c.mix.addFxLabel')} role="button" onPointerDown={e => { if (e.button === 0) openFxMenu(e.clientX, e.clientY, ins().id); }}>
              <span class="n">{ins().fx.length + 1}</span>
              {/* MSK: just the plus, no "Add effect" text (its name is in the tooltip and for screen readers) */}
              <span class="addplus">+</span>
            </div>
            {/* FL's ten numbered slots: the free ones wait as "<empty>" (a click adds an effect there, at the end of the chain) */}
            <For each={Array.from({ length: Math.max(0, 10 - ins().fx.length - 1) }, (_, i) => ins().fx.length + 2 + i)}>{n => (
              <div class="slot emptyslot" title={tr('c.mix.addFxTip')} onPointerDown={e => { if (e.button === 0) openFxMenu(e.clientX, e.clientY, ins().id); }}>
                <span class="en">{n}</span><span class="et">+</span>
              </div>
            )}</For>
          </div>
          {/* the track's own EQ, after the effects above (the signal path reads top to bottom) */}
          <EqPanel m={ins()} fxCount={ins().fx.length} />
          {/* FL's track properties and where the track goes */}
          <div class="iprops">
            <button class={['ipbtn', { on: !!ins().eq?.phase }]} aria-pressed={ins().eq?.phase ? 'true' : 'false'} title={tr('c.mix.phaseTip')} onClick={() => toggleProp(ins().id, 'phase')}>{tr('c.mix.phaseShort')}</button>
            <button class={['ipbtn', { on: !!ins().eq?.swap }]} aria-pressed={ins().eq?.swap ? 'true' : 'false'} title={tr('c.mix.swapTip')} onClick={() => toggleProp(ins().id, 'swap')}>{tr('c.mix.swapShort')}</button>
            <span class="ipout ell" title={routeSummary(ins().id)}>
              <span class="iolbl">{tr('c.mix.outLabel')}</span>{ins().id === 0 ? (audioStatus()?.output ?? tr('c.mix.toOutput')) : routeSummary(ins().id).replace(/^→ /, '')}
            </span>
          </div>
        </div>
      )}
    </Show>
  );
}


/** Height of the Mixer's title bar (px). */
const MIXHD_H = 28;

/**
 * The Mixer's title bar, the same docked, floating or maximized (FL: every window has one):
 * its name, what Ctrl+L would route, then dock / float, maximize, hide. Double-click = maximize.
 */
function MixHead() {
  const n = () => selectedChannels().length;
  // MSK minimal bar: the title, where the selected insert plays to, then small icon buttons and a ⋯ menu
  const sel = () => S.project.inserts.find(x => x.id === U.mixSel);
  const dest = () => {
    const m = sel(); if (!m) return '';
    if (m.id === 0) return tr('c.mv.out');
    const to = sendsOf(m).map(v => S.project.inserts.find(x => x.id === v.to)).filter(Boolean).map(x => insName(x!));
    return [...(toMaster(m) ? ['Master'] : []), ...to].join(', ') || tr('c.mv.nowhere');
  };
  const wires = () => { const on = !prefs().mixRouting; setPref('mixRouting', on); say(tr(on ? 'c.mv.cablesOn' : 'c.mv.cablesOff')); };
  // Infinite (board 5): the "⋯" menu is the Mixer view panel: track width, what the strips show
  // (each a switch), and Send the selected channels here
  const more = (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    openMenu(r.right - 300, r.bottom + 4, [
      { t: 'title', label: tr('c.mv.viewTitle') },
      { t: 'el', el: () => <MixViewPanel sendable={n()} send={() => { closeMenu(); routeSelectedChannels(U.mixSel, false); }} /> },
    ], 420, 'inf-mixmenu');
  };
  return (
    <>
      <span class="wintitle">{tr('c.mv.mixer')}</span>
      <Show when={sel()}>{m => (
        <span class="mvcrumb" title={tr('c.mv.crumbTip')}><b>{insName(m())}</b><Icon d="M5 12h13 M13 7l5 5-5 5" size={13} sw={1.5} /><span>{dest()}</span></span>
      )}</Show>
      <MixPic />
      <span class="mvtools" onPointerDown={e => e.stopPropagation()} onDblClick={e => e.stopPropagation()}>
        <Show when={!U.mixView}>
          <button class={['mvib mvcables', { on: prefs().mixRouting }]} title={tr('c.mv.cablesTip')} aria-label={tr('c.mv.showWires')} aria-pressed={prefs().mixRouting ? 'true' : 'false'} onClick={wires}>
            <Icon d="M4 6c6 0 6 12 16 12 M4 4a2 2 0 1 0 0 4a2 2 0 1 0 0-4z M20 16a2 2 0 1 0 0 4a2 2 0 1 0 0-4z" size={14} />
          </button>
        </Show>
        {/* channels picked in the Channel rack go to the selected insert (Ctrl+L); the badge counts them */}
        <Show when={n()}>
          <button class="mvib send" title={tr('c.mv.selHint', { n: n() })} aria-label={tr('c.mv.sendHere')} onClick={e => routeSelectedChannels(U.mixSel, e.shiftKey)}>
            <Icon d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1 M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1" size={14} /><em>{n()}</em>
          </button>
        </Show>
        <button class="mvib" title={tr('c.mv.more')} aria-label={tr('c.mv.more')} onClick={more}>⋯</button>
      </span>
    </>
  );
}
function MixControls() {
  return (
    <WinControls
      dock={paneDock('mix')}
      max={U.layers && !U.mixView && !DETACHED && docked('mix') ? sheetMax() : { on: U.mixView, toggle: toggleMixView }}
      close={{ tip: tr('c.mv.hideTip'), act: hideMixer }} />
  );
}
/** The title bar of the docked and the maximized Mixer (the floating one gets it from `PanelFrame`). Docked, it drags the mixer off onto the dock guides. */
function MixBar(props: { docked?: boolean }) {
  return (
    <div class="winhd mixhd" style={{ height: MIXHD_H + 'px' }}
      onPointerDown={e => { if (props.docked) paneHeadDown(e, 'mix'); }}
      onContextMenu={e => {
        if (props.docked) return openDockMenu(e, 'mix');
        if ((e.target as HTMLElement).closest('button')) return;
        e.preventDefault(); openMenu(e.clientX, e.clientY, [{ t: 'title', label: tr('c.mv.mixer') }, ...stripSizeItems()], 170);
      }}
      onDblClick={e => { if ((e.target as HTMLElement).closest('button')) return; if (props.docked && U.layers) toggleSheetFull(); else toggleMixView(); }}>
      <MixHead />
      <div style={{ flex: 1 }} />
      {/* MSK: the output lives here (the top bar has none): master level, main volume, CPU */}
      {/* a sheet of the stack has the title bar of the Mixer's window, which shows none of this */}
      <Show when={!(props.docked && U.layers)}><OutDeck /></Show>
      <div style={{ flex: 1 }} />
      <MixControls />
    </div>
  );
}

/** The instrument icon's width in a strip's name, its margin included (px). */
const ICON_W = 14;

/**
 * The Mixer docked (in a strip of the main window, `PatDock.tsx` sizes it): its title bar floats,
 * moves, maximizes or hides it. While maximized the pane keeps its size (so the Playlist under the
 * full view does not move) and builds no strips.
 */
export function MixDockPane() {
  return (
    <div class="mixdock">
      <MixBar docked />
      {/* on a side edge the mixer is narrow and tall: the effect chain goes under the strips */}
      <div class={['mixer docked', { side: !U.layers && findPane(U.dock, 'mix')?.edge !== 'bottom' }]}>
        <Show when={!U.mixView}>
          <PanelBoundary name={tr('c.mv.mixer')}>
            <Strips full={false} />
            <FxChain />
          </PanelBoundary>
        </Show>
      </div>
    </div>
  );
}

/** The floating Mixer: the same window frame as the Channel Rack and the Piano roll. */
export function MixerWindow(props: { z: number }) {
  return (
    <PanelFrame name={tr('c.mv.mixer')} geom={() => U.mixWin} setGeom={g => setU('mixWin', w => ({ ...w, ...g }))} z={props.z} class={U.mixFree || U.layers ? 'mixwin free' : 'mixwin'} dockId="mix" minW={480} minH={260}
      front={mixFront} onHeadDbl={toggleMixView} head={<MixHead />} controls={<MixControls />}>
      {/* PanelFrame keeps its content behind an error boundary */}
      <div class="mixer floating">
        <Show when={!U.mixView}>
          <Strips full={false} />
          <FxChain />
        </Show>
      </div>
    </PanelFrame>
  );
}

/** The Mixer maximized over the whole workspace (its title bar's maximize, or a double-click on it). */
export function MixView() {
  return (
    <div class="mixview" role="region" aria-label={tr('c.mv.title')}>
      <MixBar />
      <div class="mixer full">
        <PanelBoundary name={tr('c.mv.mixer')}>
          <Strips full />
          <FxChain />
        </PanelBoundary>
      </div>
    </div>
  );
}

