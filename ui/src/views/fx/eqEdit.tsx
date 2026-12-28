// EQ editing: canvas gestures (drag handles, wheel = Q, double-click = new bell, drag from a
// spectral peak = new bell there, right-click = band menu), and the compact panel for the
// selected band (shape, freq, gain, Q, slope, placement, dynamic). The per-band strips live in eqStrips.tsx.
import { Show } from 'solid-js';
import { MAX_BANDS, type BandType, type EqBand, type Fx, type Id, type Op, type Placement } from '../../api/types';
import { BTYPE_LABEL, BTYPE_ORDER, canBeDynamic, defaultFreq, defaultQ, fx2x, handleShown, shapePatch, handleDb, hasGain, isCut, newBand, placeOf, slopeOf, x2f } from '../../lib/eq';
import { defaultBands } from '../../lib/presets';
import { For } from 'solid-js';
import { clamp, dbText, hzText } from '../../lib/format';
import { t as tr } from '../../lib/i18n';
import { hzToMidi, noteName } from '../../lib/pitch';
import * as A from '../../state/actions';
import { commit, Gesture, wheelEdit } from '../../state/edit';
import { findFx, plain } from '../../state/store';
import { openMenu, say, setU, U, type MenuItem } from '../../state/ui';
import { dblCheck, fineMul, knobDblPress, lockDrag, track } from '../../ui/drag';
import { NumField, parseNum } from '../../ui/Knob';
import { bandColor } from './common';
import { dbY, EQ_PAD, eqInnerW, eqMon, eqRange, EqViz, handleX, PLACE_SHORT, yDb } from './eq';
import { createSignal } from '../../lib/reactive';

export { BTYPE_LABEL, BTYPE_ORDER };
const BTYPE_SHORT: Record<BandType, string> = { peak: 'Bell', lowshelf: 'Lo shelf', highshelf: 'Hi shelf', lowcut: 'Lo cut', highcut: 'Hi cut', notch: 'Notch', bandpass: 'BPass', tilt: 'Tilt' };
const PLACES: Placement[] = ['stereo', 'left', 'right', 'mid', 'side'];
const SLOPES = [12, 24, 36, 48];

// ---- ops ----
function withBands(fxId: Id, f: (bands: EqBand[]) => void): Op | null {
  const ff = findFx(fxId); if (!ff || !ff.f.bands) return null;
  const fx = plain(ff.f) as Fx;
  f(fx.bands!);
  return A.fxOp(fx, ff.m.id);
}
export const bandOp = (fxId: Id, i: number, patch: Partial<EqBand>) => withBands(fxId, b => { if (b[i]) b[i] = { ...b[i], ...patch }; });
export function updBand(fxId: Id, i: number, patch: Partial<EqBand>, label = 'Band EQ') { const op = bandOp(fxId, i, patch); if (op) commit([op], label); }
export function addBand(fxId: Id, band: EqBand): number {
  const ff = findFx(fxId); if (!ff?.f.bands) return -1;
  if (ff.f.bands.length >= MAX_BANDS) { say(tr('c.eq.maxBands', { n: MAX_BANDS })); return -1; }
  const i = ff.f.bands.length;
  const op = withBands(fxId, b => { b.push(band); });
  if (op) { commit([op], tr('c.eq.newBand')); setU('eqSel', fxId, i); }
  return i;
}
export function deleteBand(fxId: Id, i: number) {
  const op = withBands(fxId, b => { b.splice(i, 1); });
  if (!op) return;
  commit([op], tr('c.eq.deleteBand'));
  const sel = U.eqSel[fxId];
  setU('eqSel', fxId, sel == null || sel < i ? sel : sel === i ? (undefined as unknown as number) : sel - 1);
  say(tr('c.eq.bandDeleted', { n: i + 1 }));
}
/** Changing the shape keeps the band coherent: gain only where it means something, sensible Q. */
export function setShape(fxId: Id, i: number, type: BandType) {
  const b = findFx(fxId)?.f.bands?.[i]; if (!b) return;
  updBand(fxId, i, shapePatch(b, type), tr('c.eq.bandShape'));
}

const NOTE_NAMES12 = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** FL's Alt+click: the band back to its place in the default seven (a band past them: a flat bell). */
export function resetBand(fxId: Id, i: number) {
  const d = defaultBands()[i];
  const b = d ? { ...d, on: true } : newBand('peak', defaultFreq(i), 0);
  updBand(fxId, i, { ...b, q: d ? d.q : defaultQ(b.type) }, 'Reset band');
  say('Band ' + (i + 1) + ' reset');
}

/**
 * FL's band solo (hold Shift and press a band): while the mouse is held you hear only what that band
 * works on — a bell, notch or band pass through a band pass at its frequency; a low cut lets through what
 * it removes (a high cut there), and the other way round; shelves through the matching cut. Dragging
 * left / right changes the band's width, kept when you let go. The project is back as it was, plus the width.
 */
export function soloBand(e: PointerEvent, cv: Element, fxId: Id, i: number) {
  const ff = findFx(fxId); if (!ff?.f.bands) return;
  const orig = (plain(ff.f) as Fx).bands!.map(b => ({ ...b }));
  const b0 = orig[i];
  const g = new Gesture('Band solo');
  let q = b0.q;
  const listen = (): EqBand => {
    const t = b0.type;
    if (t === 'lowcut') return { ...b0, type: 'highcut', on: true, slope: 48 };
    if (t === 'highcut') return { ...b0, type: 'lowcut', on: true, slope: 48 };
    if (t === 'lowshelf') return { ...b0, type: 'highcut', g: 0, q: 0.71, on: true, slope: 24 };
    if (t === 'highshelf') return { ...b0, type: 'lowcut', g: 0, q: 0.71, on: true, slope: 24 };
    return { ...b0, type: 'bandpass', g: 0, q: clamp(q, 0.5, 18), on: true, place: b0.place };
  };
  const apply = () => { const op = withBands(fxId, bs => { bs.forEach((x, k) => { bs[k] = k === i ? listen() : { ...x, on: false }; }); }); if (op) g.update([op]); };
  apply();
  say('Band ' + (i + 1) + ' solo · ' + hzText(b0.f) + ' · drag left / right for width');
  let dx = 0;
  lockDrag(e, cv, mx => {
    dx += mx; if (!mx) return;
    q = clamp(b0.q * Math.pow(2, -dx / 60), 0.1, 18);
    apply();
    say('Band ' + (i + 1) + ' solo · width Q ' + q.toFixed(2));
  }, () => {
    const op = withBands(fxId, bs => { bs.splice(0, bs.length, ...orig.map((x, k) => (k === i ? { ...x, q } : x))); });
    if (op) g.update([op]);
    g.end();
  }, { key: 'eqsolo' + fxId + i, cursor: 'ew-resize' });
}

// ---- FL's A / B compare: the spare bank (kept while the app runs)
const spare = new Map<Id, { bands: EqBand[]; out: number }>();
export function compareStore(fxId: Id) {
  const ff = findFx(fxId); if (!ff?.f.bands) return;
  spare.set(fxId, { bands: (plain(ff.f) as Fx).bands!.map(b => ({ ...b })), out: ff.f.params.out ?? 0 });
  say('EQ saved to the compare slot (B) — click A⇄B to switch');
}
export function compareSwap(fxId: Id) {
  const ff = findFx(fxId); const sp = spare.get(fxId);
  if (!ff?.f.bands) return;
  if (!sp) { compareStore(fxId); return; }
  const cur = { bands: (plain(ff.f) as Fx).bands!.map(b => ({ ...b })), out: ff.f.params.out ?? 0 };
  const fx = plain(ff.f) as Fx;
  fx.bands = sp.bands.map(b => ({ ...b }));
  fx.params = { ...fx.params, out: sp.out };
  commit([A.fxOp(fx, ff.m.id)], 'EQ compare');
  spare.set(fxId, cur);
  say('EQ: switched to the other setting (A⇄B)');
}
export const hasSpare = (fxId: Id) => spare.has(fxId);

/** Under the graph (board 11): the analyser switch and the mouse hints. */
export function EqFooter(props: { fxId: Id }) {
  const [mode, setMode] = createSignal(eqMon.mode);
  const pick = (m: 'off' | 'in' | 'out') => { eqMon.mode = m; setMode(m); };
  return (
    <div class="eqfoot">
      <span class="eqfl">ANALYSER</span>
      <span class="eqseg">
        <button class={{ on: mode() === 'off' }} onClick={() => pick('off')}>Off</button>
        <button class={{ on: mode() === 'in' }} title="The sound going into the EQ" onClick={() => pick('in')}>In</button>
        <button class={{ on: mode() === 'out' }} title="The sound coming out of the EQ" onClick={() => pick('out')}>Out</button>
      </span>
      <div class="eqcompare">
        <span class="eqhq" title="HQ+ filters: bells and shelves keep their true shape up to 20 kHz (always on)">HQ+</span>
        <button class="chip" title="Save this EQ to the compare slot (FL: Compare)" onClick={() => compareStore(props.fxId)}>Save B</button>
        <button class="chip" title="Switch between this EQ and the saved one (A⇄B)" onClick={() => compareSwap(props.fxId)}>A⇄B</button>
      </div>
      <span class="eqhint" title="Double-click: new band · Shift+click: solo · Alt+click: reset · Wheel: width · Right-click: type, slope, key">Double-click: new band · Shift+click: solo · Alt+click: reset · Wheel: width · Right-click: type, slope, key</span>
    </div>
  );
}

const EQ_REGIONS: [string, number, number][] = [['SUB', 20, 60], ['BASS', 60, 250], ['LOW MID', 250, 500], ['MID', 500, 2000], ['HIGH MID', 2000, 4000], ['PRS', 4000, 6000], ['TREBLE', 6000, 20000]];
/** The rulers over the graph (FL Parametric EQ 2): the C of every octave, and the named ranges (sub … treble). */
export function EqRulers(props: { fxId: Id }) {
  const pos = (f: number) => 'calc(' + EQ_PAD + 'px + (100% - ' + 2 * EQ_PAD + 'px) * ' + (fx2x(f, 1)).toFixed(4) + ')';
  const cs = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(o => ({ o, f: 440 * Math.pow(2, ((o + 1) * 12 - 69) / 12) })).filter(c => c.f >= 20 && c.f <= 20000);
  return (
    <div class="eqrulers">
      <div class="eqrow notes"><For each={cs}>{c => <span style={{ left: pos(c.f) }}>C{c.o}</span>}</For></div>
      <div class="eqrow regions"><For each={EQ_REGIONS}>{r => <span style={{ left: pos(r[1]), width: 'calc((100% - ' + 2 * EQ_PAD + 'px) * ' + (fx2x(r[2], 1) - fx2x(r[1], 1)).toFixed(4) + ' - 2px)' }}>{r[0]}</span>}</For></div>
    </div>
  );
}

export function openBandMenu(x: number, y: number, fxId: Id, i: number) {
  const b = findFx(fxId)?.f.bands?.[i]; if (!b) return;
  const items: MenuItem[] = [
    { t: 'title', label: 'Band ' + (i + 1) + ' · ' + hzText(b.f) },
    { t: 'chips', label: tr('c.eq.shape'), options: BTYPE_ORDER.slice(0, 4).map(t => BTYPE_SHORT[t]), active: BTYPE_ORDER.indexOf(b.type), pick: k => setShape(fxId, i, BTYPE_ORDER[k]) },
    { t: 'chips', options: BTYPE_ORDER.slice(4).map(t => BTYPE_SHORT[t]), active: BTYPE_ORDER.indexOf(b.type) - 4, pick: k => setShape(fxId, i, BTYPE_ORDER[k + 4]) },
    { t: 'chips', label: tr('c.eq.slope'), options: SLOPES.map(s => s + ''), active: SLOPES.indexOf(slopeOf(b)), disabled: !isCut(b.type), pick: k => updBand(fxId, i, { slope: SLOPES[k] }, tr('c.eq.slope')) },
    { t: 'chips', label: tr('c.eq.channel'), options: PLACES.map(p => PLACE_SHORT[p]), active: PLACES.indexOf(placeOf(b)), pick: k => updBand(fxId, i, { place: PLACES[k] }, tr('c.eq.bandChannel')) },
    { t: 'sep' },
    { t: 'item', label: b.dynamic ? tr('c.eq.dynOff') : tr('c.eq.dynOn'), disabled: !canBeDynamic(b.type), title: canBeDynamic(b.type) ? '' : tr('c.eq.dynOnly'),
      act: () => updBand(fxId, i, { dynamic: b.dynamic ? null : { range: b.g > 0 ? -b.g : -6, thr: -30 } }, tr('c.eq.dynBand')) },
    { t: 'sub', label: 'Key', items: [1, 2, 3, 4, 5, 6, 7, 8].map(oct => ({ t: 'sub' as const, label: 'Octave ' + oct, items: NOTE_NAMES12.map((nm, k) => {
      const midi = (oct + 1) * 12 + k, f = 440 * Math.pow(2, (midi - 69) / 12);
      return { t: 'item' as const, label: nm + oct + '  ·  ' + hzText(f), checked: Math.abs(hzToMidi(b.f) - midi) < 0.05, act: () => updBand(fxId, i, { f, on: true }, 'Band key') };
    }) })) },
    { t: 'item', label: 'Reset band', kbd: 'Alt+click', act: () => resetBand(fxId, i) },
    { t: 'item', label: b.on ? tr('c.eq.disableBand') : tr('c.eq.enableBand'), kbd: tr('c.eq.dblClick'), act: () => updBand(fxId, i, { on: !b.on }) },
    { t: 'item', label: tr('c.eq.deleteBand'), kbd: '', danger: true, act: () => deleteBand(fxId, i) },
  ];
  openMenu(x, y, items, 330);
}

function openAddMenu(x: number, y: number, fxId: Id, f: number, g: number) {
  openMenu(x, y, [{ t: 'title', label: tr('c.eq.newBandAt', { hz: hzText(f) }) },
    ...BTYPE_ORDER.map(t => ({ t: 'item' as const, label: BTYPE_LABEL[t], act: () => addBand(fxId, newBand(t, f, hasGain(t) ? g : 0)) }))], 280);
}

// ---- canvas gestures ----
const HIT = 11;
export function eqHit(bands: EqBand[], px: number, py: number, W: number, H: number, sel?: number | null): number {
  const range = eqRange(bands);
  let best = -1, bd = HIT;
  bands.forEach((b, i) => { if (!handleShown(b, i, sel)) return; const d = Math.hypot(px - handleX(b.f, W), py - dbY(handleDb(b), H, range)); if (d <= bd) { bd = d; best = i; } });
  return best;
}

export function eqPointerDown(e: PointerEvent, cv: HTMLCanvasElement, fxId: Id, viz: EqViz) {
  const ff = findFx(fxId); if (!ff) return;
  // axis px: the graph's side margins (EQ_PAD) are outside 20 Hz to 20 kHz
  const r = cv.getBoundingClientRect(), W = eqInnerW(r.width), H = r.height, px = e.clientX - r.left - EQ_PAD, py = e.clientY - r.top;
  const bands = ff.f.bands ?? [], range = eqRange(bands);
  const hit = eqHit(bands, px, py, W, H, U.eqSel[fxId]);
  if (e.button === 2) {
    e.preventDefault();
    if (hit >= 0) { setU('eqSel', fxId, hit); openBandMenu(e.clientX, e.clientY, fxId, hit); }
    else openAddMenu(e.clientX, e.clientY, fxId, x2f(px, W), clamp(yDb(py, H, range), -30, 30));
    return;
  }
  if (e.button !== 0) return;
  e.preventDefault();
  if (hit >= 0) {
    setU('eqSel', fxId, hit);
    if (e.altKey) { resetBand(fxId, hit); return; }
    if (e.shiftKey) { soloBand(e, cv, fxId, hit); return; }
    if (knobDblPress('band' + fxId + hit)) { updBand(fxId, hit, { on: !bands[hit].on }); return; }
    const fine = e.ctrlKey || e.metaKey ? 0.2 : 1; // FL: Ctrl for fine moves
    // from where the handle is drawn (a band below 20 Hz sits at the margin), never past the margins
    const b0 = { ...bands[hit] }, x0 = handleX(b0.f, W), y0 = dbY(handleDb(b0), H, range);
    const gain = hasGain(b0.type), mul = b0.type === 'tilt' ? 2 : 1;
    let g: Gesture | null = null, dx = 0, dy = 0, nf = b0.f, ng = b0.g;
    // the pointer is hidden and held for the drag, then put back on the band's point
    lockDrag(e, cv, (mx, my) => {
      dx += mx * fine; dy += my * fine;
      if (!g) { if (Math.hypot(dx, dy) < 2) return; g = new Gesture('Band EQ'); }
      nf = dx === 0 ? b0.f : clamp(x2f(clamp(x0 + dx, -EQ_PAD, W + EQ_PAD), W), 10, 22000);
      ng = gain ? clamp(yDb(y0 + dy, H, range) * mul, -30, 30) : b0.g;
      const op = bandOp(fxId, hit, { f: nf, g: Math.round(ng * 100) / 100, on: true }); if (op) g.update([op]);
      say('Band ' + (hit + 1) + ' · ' + hzText(nf) + (gain ? ' · ' + dbText(ng) : '') + ' · ' + tr('c.eq.dragHint'));
    }, () => g?.end(), {
      key: 'band' + fxId + hit, cursor: 'move',
      land: () => { const q = cv.getBoundingClientRect(); return g ? { x: q.left + EQ_PAD + clamp(x0 + dx, -EQ_PAD, W + EQ_PAD), y: q.top + clamp(y0 + (gain ? dy : 0), 0, H) } : null; },
    });
    return;
  }
  // empty area
  if (dblCheck('eqempty' + fxId)) {
    const f = clamp(x2f(px, W), 10, 22000), gdb = clamp(yDb(py, H, range), -30, 30);
    if (addBand(fxId, newBand('peak', f, Math.round(gdb * 10) / 10)) >= 0) say(tr('c.eq.newBandSay', { hz: hzText(f) }));
    return;
  }
  const pk = viz.peak;
  if (pk && bands.length < MAX_BANDS) {
    // grab the resonance under the cursor: a new bell at the peak, gain follows the drag
    const i = bands.length, sy = e.clientY, f = clamp(pk.f, 10, 22000);
    let g: Gesture | null = null;
    track(ev => {
      const d = ev.clientY - sy;
      if (!g) { if (Math.abs(d) < 3) return; g = new Gesture(tr('c.eq.newBand')); setU('eqSel', fxId, i); }
      const gdb = clamp(-d / ((H / 2) * 0.86) * range * fineMul(ev), -30, 30);
      const op = withBands(fxId, b => { if (b.length === i) b.push(newBand('peak', f, 0)); b[i] = { ...b[i], q: 4, g: Math.round(gdb * 10) / 10 }; });
      if (op) g.update([op]);
      say(tr('c.eq.onResonance', { n: i + 1, hz: hzText(f), note: noteName(hzToMidi(f)), db: dbText(gdb) }));
    }, () => { if (g) g.end(); else setU('eqSel', fxId, undefined as unknown as number); }, 'ns-resize');
    return;
  }
  setU('eqSel', fxId, undefined as unknown as number);
}

export function eqHover(e: PointerEvent, cv: HTMLCanvasElement, fxId: Id, viz: EqViz) {
  const ff = findFx(fxId); if (!ff) return;
  const r = cv.getBoundingClientRect(), px = e.clientX - r.left - EQ_PAD, py = e.clientY - r.top;
  const hit = eqHit(ff.f.bands ?? [], px, py, eqInnerW(r.width), r.height, U.eqSel[fxId]);
  viz.hover = { x: px, y: py, band: hit >= 0 ? hit : null, inside: true };
  viz.hoverVersion++;
  cv.style.cursor = hit >= 0 ? 'move' : viz.peak ? 'ns-resize' : 'crosshair';
}
export function eqLeave(viz: EqViz) { viz.hover = null; viz.hoverVersion++; }

export function eqWheel(e: WheelEvent, fxId: Id, viz: EqViz) {
  const ff = findFx(fxId); if (!ff) return;
  const i = viz.hover?.band ?? U.eqSel[fxId]; if (i == null || !ff.f.bands?.[i]) return;
  const d = e.deltaY || e.deltaX; if (!d) return;
  e.preventDefault(); e.stopPropagation();
  const b = ff.f.bands[i], q = clamp(b.q * Math.pow(2, (d < 0 ? 1 : -1) * 0.15 * (e.shiftKey ? 0.2 : 1)), 0.1, 18);
  const op = bandOp(fxId, i, { q }); if (op) wheelEdit('eqq' + fxId, 'Q', [op]);
  say('Band ' + (i + 1) + ' · Q ' + q.toFixed(2));
}

// ---- panel ----
function dynField(fxId: Id, i: () => number, key: 'range' | 'thr') {
  let g: Gesture | null = null;
  return (v: number, mode: 'begin' | 'move' | 'end' | 'set' | 'wheel') => {
    const b = findFx(fxId)?.f.bands?.[i()]; if (!b?.dynamic) return;
    const op = bandOp(fxId, i(), { dynamic: { ...b.dynamic, [key]: v } });
    if (mode === 'begin') g = new Gesture(tr('c.eq.dynBand'));
    else if (mode === 'move') { if (op) g?.update([op]); }
    else if (mode === 'end') { g?.end(); g = null; }
    else if (mode === 'set') { if (op) commit([op], tr('c.eq.dynBand')); }
    else if (op) wheelEdit('eqd' + fxId + key, tr('c.eq.dynBand'), [op]);
  };
}

/** Below the graph only when the selected band is dynamic: its range and threshold (everything else
 * lives on the band bank, the graph and the band's right-click menu). */
export function EqPanel(props: { fx: Fx }) {
  const fxId = () => props.fx.id;
  const sel = () => { const i = U.eqSel[fxId()]; return i != null && props.fx.bands?.[i]?.dynamic ? i : null; };
  const si = () => sel() ?? 0;
  return (
    <Show when={sel() != null && props.fx.bands![si()]}>
      {band => (
        <div class="eqpanel bedit">
          <span class="bnum" style={{ color: bandColor(si()) }}>{si() + 1}</span>
          <span class="dyntag">{tr('c.eq.dynBand')}</span>
          <NumField label={tr('c.eq.range')} width={64} value={() => band().dynamic!.range} text={dbText} parse={parseNum}
            drag={(v, d) => clamp(Math.round((v + d * 0.05) * 10) / 10, -30, 30)} apply={dynField(fxId(), si, 'range')} />
          <NumField label={tr('c.eq.thresh')} width={64} value={() => band().dynamic!.thr} text={v => Math.round(v) + ' dB'} parse={parseNum}
            drag={(v, d) => clamp(Math.round(v + d * 0.1), -80, 0)} apply={dynField(fxId(), si, 'thr')} />
          <div style={{ flex: 1 }} />
          <button class="smallbtn" onClick={() => updBand(fxId(), si(), { dynamic: null }, tr('c.eq.dynBand'))}>{tr('c.eq.dynOff')}</button>
        </div>
      )}
    </Show>
  );
}
export { yDb };
