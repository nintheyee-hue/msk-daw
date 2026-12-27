import { isFullscreen, setFullscreen, toggleFullscreen } from '../state/fullscreen';
import { heaviestChan } from '../state/cpuReadout';
import { openVocalSuite } from './VocalSuite';
import { curPat, newPattern, openRack, patMode, rackFloating, rollFloating, scrollPattern, toggleRackShown, toggleRollShown } from '../state/pattern';
import { patternMenu } from './patternShared';
import { APP_GLYPH as G } from '../ui/menuIcons';
import { drafts, forgetRecent, recent, recentLabels, refreshRecent, templates } from '../state/recent';
import { samePath } from '../lib/paths';
import { lang, t, type TranslationKey } from '../lib/i18n';
import { scaleText, setTypingLayout, setTypingOn, typingBase, typingLayout, typingOn, typingQ, typingZ } from '../state/typingKeys';
import { noteName } from '../lib/pitch';
import { prefs, setPref, UI_SCALES } from '../state/prefs';
import { tempoLaneMenuItem } from '../state/tempoLaneView';
import { createMemo, For, Show } from 'solid-js';
import { focusName } from './crumb';
import { trackViewOf } from './TrackView';
import { createSignal, effect, onCleanup, onMount, watch } from '../lib/reactive';
import { be } from '../api/backend';
import { notify } from '../state/notice';
import { baseName, clamp, fmtPos, TapTracker } from '../lib/format';
import { compiledSig } from '../lib/signatures';

/** Bar numbers follow the song's meters. */
const sigs = createMemo(() => compiledSig(S.project.sigPoints));
import * as A from '../state/actions';
import * as MK from '../state/markers';
import { commit, enqueue, Gesture, wheelEdit } from '../state/edit';
import { S } from '../state/store';
import { curBeat, tele } from '../state/telemetry';
import { closeMenu, openMenu, openRename, say, setU, U, type MenuItem, type Tool } from '../state/ui';
import { anyTucked } from '../state/winOrder';
import { toggleMixer, toggleMixView } from '../state/mixView';
import { toggleLayers } from '../state/layers';
import { consoleLayout, detachPane, dockMenu, resetLayout } from '../state/docking';
import { detachWindow } from '../state/windowSync';
import { accentHex, isCanvasLook } from '../ui/theme';
import { toggleSongMap } from './SongMap';
import { toggleFlow } from './SignalFlow';
import { openStart, startShown } from './StartScreen';
import { DnaLine } from './SessionDna';
import { openSmartSession } from './SmartSession';
import { otherSideOpen, toggleOtherSide } from './otherSide/OtherSide';
import { heldLabel, midiFlash, midiHeld, midiStatus } from '../state/midi';
import { track } from '../ui/drag';
import { addFrameTask } from '../ui/frameLoop';
import { Icon } from '../ui/icons';
import { ChipGrid, MetroCards, SwitchRow, TypingCards } from './popupCards';
import { knobDown } from '../ui/Knob';
import { plBg } from '../state/plBg';
import { openPlBgPanel } from './PlBgPanel';
import { openProducer } from './ProducerPanel';
import { openMixDoctor } from './MixDoctorPanel';
import { UpdateChip } from './Updates';
import { setCommandMenus, setPaletteOpen } from './Palette';
import { MissingChip } from './MissingAudio';
import { VOL_UNITY, type MetronomeSound } from '../api/types';
import { volText } from '../lib/format';
import { loadProgramVolume, programVolume, setProgramVolume } from '../state/programVolume';
import { bpmAt, compiledTempo } from '../lib/tempoLane';
import { resetMasterClip } from '../state/masterClip';
import { mskSkull } from '../art/mskSkull';
import { cpuBand, cpuText, resetUnderruns, underrunFlash, underruns } from '../state/underruns';
import { audioStatus, openAudioSettings } from '../state/audioWatch';
import { fitLevel, FIT_MAX, gridFits } from '../lib/toolbarFit';
import { authUser, signOut } from '../state/auth';
import { Portal } from '@solidjs/web';
import { pianoOpen, togglePiano } from './PianoPop';
import { PosReadout, PreviewLine, SongPos } from './ToolbarParts';
import { shownPreview } from '../state/previewWave';
import { ChipBoundary, DialogBoundary } from '../ui/PanelBoundary';
import { modal } from '../ui/modal';

export const TOOLS: [Tool, string, TranslationKey][] = [
  ['draw', 'P', 'a.tb.toolDraw'], ['paint', 'B', 'a.tb.toolPaint'], ['erase', 'D', 'a.tb.toolErase'], ['mute', 'T', 'a.tb.toolMute'], ['slip', 'S', 'a.tb.toolSlip'], ['slice', 'C', 'a.tb.toolSlice'], ['select', 'E', 'a.tb.toolSelect'],
];
export const TOOL_HINT: Record<Tool, TranslationKey> = { draw: 'a.tb.hint_draw', paint: 'a.tb.hint_paint', erase: 'a.tb.hint_erase', mute: 'a.tb.hint_mute', slip: 'a.tb.hint_slip', slice: 'a.tb.hint_slice', select: 'a.tb.hint_select' };

/** The skull by the pattern's name (MSK): flat, in the pattern's colour (currentColor). */
const PAT_SKULL = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M12 2C7 2 3.5 5.4 3.5 10c0 2.6 1.1 4.4 2.7 5.6l.3 2.4c.1.9.8 1.5 1.7 1.5h7.6c.9 0 1.6-.6 1.7-1.5l.3-2.4c1.6-1.2 2.7-3 2.7-5.6C20.5 5.4 17 2 12 2zM8.6 8.2a2.3 2.5 0 1 1 0 5 2.3 2.5 0 0 1 0-5zm6.8 0a2.3 2.5 0 1 1 0 5 2.3 2.5 0 0 1 0-5zM12 13.4l1.4 2.8h-2.8z"/><path fill="currentColor" d="M9 20.5h1.2V23H9zm2.4 0h1.2V23h-1.2zm2.4 0H15V23h-1.2z"/></svg>';

const clampBpm = (v: number) => clamp(Math.round(v * 100) / 100, 20, 999);
const METRONOME_SOUNDS: [MetronomeSound, TranslationKey][] = [
  ['classic', 'a.tb.metroClassic'], ['wood', 'a.tb.metroWood'], ['softPulse', 'a.tb.metroSoftPulse'],
];

/** FL's Detached from the panel buttons: right-click one for "Detach (own window)". */
/** The transport's loop button (Infinite Canvas): off when a loop is set; else the section the start
 *  marker is in (marker to marker), or 4 bars from the start marker. */
function toggleInfLoop() {
  if (S.project.loop) { A.setLoop(null); return; }
  const ms = [...(S.project.markers ?? [])].sort((x, y) => x.at - y.at), at = U.start;
  const i = ms.findIndex((m, k) => m.at <= at && (ms[k + 1]?.at ?? Infinity) > at);
  const a = i >= 0 ? ms[i].at : Math.floor(at / 4) * 4, b = i >= 0 && ms[i + 1] ? ms[i + 1].at : a + 16;
  A.setLoop({ a, b });
}
/** Key names the transport bar shows (Infinite Canvas). */
const INF_KEYS = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

function detachMenu(e: MouseEvent, name: string, act: () => void) {
  e.preventDefault(); e.stopPropagation();
  openMenu(e.clientX, e.clientY, [{ t: 'title', label: name }, { t: 'item', label: 'Detach (own window)', title: 'Open the ' + name + ' in its own window: drag it onto another monitor (FL Studio: Detached)', act }], 90);
}
const detachPlaylist = () => detachWindow('playlist', undefined, () => setU('plHidden', true));
const detachVault = () => detachWindow('vault', undefined, () => setU('pickOpen', false));

export function Toolbar() {
  let inEl!: HTMLDivElement, barEl!: HTMLDivElement, gridEl!: HTMLDivElement;
  // the fit (lib/toolbarFit.ts): measured again when the bar's width or what it shows changes
  onMount(() => {
    const apply = (n: number) => { for (let i = 1; i <= FIT_MAX; i++) barEl.classList.toggle('f' + i, i <= n); };
    const fits = () => gridFits(gridEl);
    let raf = 0;
    const refit = () => { raf = 0; if (barEl.isConnected && barEl.clientWidth > 0) fitLevel(apply, fits); };
    const later = () => { if (!raf) raf = requestAnimationFrame(refit); };
    // what ticks while playing (the position, the status line, the meters) never changes what fits
    const ticking = (n: Node) => !!(n.nodeType === 1 ? (n as Element) : n.parentElement)?.closest('.clock, .clockbox, .tbstatus, .midinote, .cpumeter, .inmeter, .songpos');
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(later) : null;
    ro?.observe(barEl);
    const mo = typeof MutationObserver !== 'undefined' ? new MutationObserver(rs => { if (rs.some(r => !ticking(r.target))) later(); }) : null;
    mo?.observe(barEl, { childList: true, subtree: true, characterData: true });
    void document.fonts?.ready.then(later);
    later();
    onCleanup(() => { ro?.disconnect(); mo?.disconnect(); cancelAnimationFrame(raf); });
  });
  let inHold = 0;
  onMount(() => {
    const stop = addFrameTask(() => {
      if (!inEl) return;
      inHold = Math.max(tele.frame.inLevel, inHold * 0.9);
      inEl.style.transform = `scaleX(${Math.min(1, Math.sqrt(inHold))})`;
      inEl.style.background = inHold > 0.89 ? 'var(--red)' : inHold > 0.5 ? 'var(--amber)' : 'var(--green)';
    });
    onCleanup(stop);
  });
  const bpmDown = (e: PointerEvent) => {
    if (e.button !== 0) return; e.preventDefault();
    let g: Gesture | undefined;
    let v = S.project.bpm, lx = e.clientX, ly = e.clientY;
    track(ev => {
      const d = (ev.clientX - lx) + (ly - ev.clientY); lx = ev.clientX; ly = ev.clientY;
      if (!d) return;
      v = clamp(v + d * (ev.shiftKey ? 0.05 : 0.5), 20, 999);
      const b = clampBpm(ev.shiftKey ? v : Math.round(v));
      if (b !== S.project.bpm) (g ??= new Gesture('Tempo')).update([{ op: 'setBpm', bpm: b }]);
      say('Tempo ' + b.toFixed(2) + ' BPM');
    }, () => g?.end(), 'ns-resize');
  };
  const bpmWheel = (e: WheelEvent) => {
    const d = e.deltaY || e.deltaX; if (!d) return;
    e.preventDefault();
    const b = clampBpm(S.project.bpm + (d < 0 ? 1 : -1) * (e.shiftKey ? 0.01 : 1));
    wheelEdit('bpm', 'Tempo', [{ op: 'setBpm', bpm: b }]);
    say('Tempo ' + b.toFixed(2) + ' BPM');
  };
  // the readout shows the tempo AT THE PLAYHEAD when the map plays one (#292's "toolbar tempo
  // shows BPM-at-playhead when mapped"): a memo compiles the map reactively (Solid tracks the
  // elements' leaves, so the store's in-place state merges recompute it — an array-identity
  // cache would serve a stale tempo after an undo), and the frame task reads it per frame.
  // PAT mode plays one constant base tempo, so it keeps the base; the knob still edits the
  // base — and clears the map (a.tb.bpmTipMapped says so). The JSX fallback reads the base
  // reactively, so a broken project value fails this one cell (the boundary test bombs bpm).
  const mapped = () => !!S.project.tempoPoints?.length;
  const bpmTip = () => (mapped() ? t('a.tb.bpmTipMapped', { base: S.project.bpm.toFixed(2) }) : t('a.tb.bpmTip'));
  const compiled = createMemo(() => compiledTempo(S.project.tempoPoints));
  const [bpmShown, setBpmShown] = createSignal('');
  let lastBpmTxt = '';
  onMount(() => onCleanup(addFrameTask(() => {
    const pts = S.project.tempoPoints;
    const txt = !patMode() && pts?.length ? bpmAt(compiled(), S.project.bpm, curBeat()).toFixed(2) : S.project.bpm?.toFixed(2) ?? '';
    if (txt === lastBpmTxt) return;
    lastBpmTxt = txt;
    setBpmShown(txt);
  })));
  const [bpmEditing, setBpmEditing] = createSignal(false);
  let bpmField!: HTMLSpanElement;
  let bpmInput!: HTMLInputElement;
  const editBpm = () => {
    setBpmEditing(true);
    bpmInput.focus();
    bpmInput.select();
  };
  const finishBpm = (save: boolean, keyboard = false) => {
    if (!bpmEditing()) return;
    if (save) {
      const raw = bpmInput.value.trim();
      const bpm = /^\d+(?:[.,]\d{1,2})?$/.test(raw) ? Number(raw.replace(',', '.')) : NaN;
      if (bpm >= 20 && bpm <= 999) {
        if (bpm !== S.project.bpm) void commit([{ op: 'setBpm', bpm }], 'Tempo');
      } else if (keyboard) {
        bpmInput.setCustomValidity(t('a.tb.bpmInvalid'));
        bpmInput.reportValidity();
        return;
      } else {
        // clicked away from a tempo it cannot take: it closes, but says why nothing changed
        say(t('a.tb.bpmInvalid'));
      }
    }
    setBpmEditing(false);
    if (keyboard) bpmField.focus();
  };
  const [metroSound, setMetroSound] = createSignal<MetronomeSound>('classic');
  onMount(() => {
    void enqueue(() => be().metronomeSound()).then(setMetroSound).catch(() => {});
  });
  const metroMenu = (e: MouseEvent) => {
    e.preventDefault(); e.stopPropagation();
    // update 30: the sounds as picture cards, then the metronome and count-in switches (the menu stays open)
    const pick = (sound: MetronomeSound) => void enqueue(() => be().metronomeSound(sound)).then(setMetroSound)
      .catch(error => notify(t('a.tb.metroSoundError', { error: String(error) })));
    openMenu(e.clientX, e.clientY, [
      { t: 'title', label: t('a.tb.metroSound') },
      { t: 'el', el: () => <MetroCards sounds={METRONOME_SOUNDS.map(([sound, key]) => ({ id: sound, label: t(key) }))} cur={metroSound} pick={id => pick(id as MetronomeSound)} /> },
      { t: 'el', el: () => <SwitchRow label={t('a.mn.metro')} kbd="Ctrl+M" on={() => T().metro} set={v => void A.setTransportFlag('metro', v)} /> },
      { t: 'el', el: () => <SwitchRow label={t('a.mb.countIn')} on={() => T().countIn} set={v => void A.setTransportFlag('countIn', v)} /> },
    ], 260, 'pcardmenu');
  };
  const tapper = new TapTracker();
  const [tapping, setTapping] = createSignal(false);
  let tapTimer = 0;
  onCleanup(() => clearTimeout(tapTimer));
  const doTap = (e?: MouseEvent) => {
    const r = tapper.tap(performance.now(), !e?.shiftKey);
    setTapping(true);
    clearTimeout(tapTimer);
    tapTimer = window.setTimeout(() => setTapping(false), 2000);
    if (r.bpm != null) {
      wheelEdit('tap-bpm', 'Tap tempo', [{ op: 'setBpm', bpm: r.bpm }], 2000);
      say(`Tap tempo · ${r.bpm.toFixed(2)} BPM (${r.count}×)`);
    } else {
      say(t('a.tb.tapKeep'));
    }
  };
  const recDest = () => {
    const pat = A.patRecords() ? curPat() : undefined;
    if (pat) return { label: pat.name, tip: t('d.rec.destPat', { name: pat.name }) };
    const dest = A.recTargetName(U.start);
    return { label: dest, tip: t('d.rec.dest', { what: A.recFilterName(), dest }) };
  };
  // FL: right-click on Record chooses what a recording captures (Infinite Audios: a grid of chips,
  // the quantize as a dropdown row, the typing keyboard as a switch)
  const recMenu = (e: MouseEvent) => {
    e.preventDefault(); e.stopPropagation();
    const q = () => A.REC_QUANTIZE.find(x => x.beats === T().recQuantize);
    openMenu(e.clientX, e.clientY, [
      { t: 'title', label: t('a.tb.recWhatB') },
      { t: 'el', el: () => <ChipGrid chips={[
        { label: t('a.tb.recAudio'), title: t('a.tb.recAudioTip'), on: () => T().recAudio, set: v => void A.setRecFilter('audio', v) },
        { label: t('a.tb.recNotes'), title: t('a.tb.recNotesTip'), on: () => T().recNotes, set: v => void A.setRecFilter('notes', v) },
        { label: t('a.tb.recAutomation'), title: t('a.tb.recAutomationTip'), on: () => T().recAutomation, set: v => void A.setRecAutomation(v) },
        { label: t('a.tb.recAutoLatch'), title: t('a.tb.recAutoLatchTip'), on: () => T().recAutoLatch, set: v => void A.setRecAutoLatch(v), disabled: () => !T().recAutomation },
      ]} /> },
      { t: 'sec', label: t('a.tb.recQuantize') },
      { t: 'sub', label: q() ? t(q()!.label) : t('a.tb.recQuantize'), items: A.REC_QUANTIZE.map(x => ({ t: 'item' as const, label: t(x.label), checked: T().recQuantize === x.beats, act: () => void A.setRecQuantize(x.beats) })) },
      { t: 'sep' },
      { t: 'el', el: () => <SwitchRow label={t('a.tb.typSwitch')} kbd="Ctrl+T" title={t('a.tb.typOff')} on={typingOn} set={setTypingOn} /> },
    ], 260, 'pcardmenu');
  };
  // FL: right-click on the typing keyboard switch chooses its layout (Infinite Audios: two picture cards and a switch)
  const typingMenu = (e: MouseEvent) => {
    e.preventDefault(); e.stopPropagation();
    openMenu(e.clientX, e.clientY, [
      { t: 'title', label: t('a.tb.typMenu') },
      { t: 'el', el: () => <TypingCards layout={typingLayout} pick={setTypingLayout} piano={t('a.tb.typPiano')} pianoSub={t('a.tb.typPianoSub')} scale={t('a.tb.typScale')} scaleSub={t('a.tb.typScaleSub')} /> },
      { t: 'sep' },
      { t: 'el', el: () => <SwitchRow label={t('a.tb.typSwitch')} kbd="Ctrl+T" on={typingOn} set={setTypingOn} /> },
    ], 200, 'pcardmenu');
  };
  /** Sets the base tempo (clamped) as one undo step and says it. */
  const setB = (nb: number, label = 'Tempo') => {
    const c = clampBpm(nb);
    void commit([{ op: 'setBpm', bpm: c }], label);
    say('Tempo ' + c.toFixed(2) + ' BPM');
  };
  // MSK "Tempo Dial": the right-click on the tempo opens a small panel (not a list): the tempo big with
  // − / + beside it, buttons for typing, tapping, half and double time and finding the tempo, and presets
  const [tempoPop, setTempoPop] = createSignal<{ x: number; y: number; up?: boolean } | null>(null);
  const bpmMenu = (e: MouseEvent) => {
    e.preventDefault(); e.stopPropagation();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    // the tempo in the bottom bar (Infinite Canvas look): the card opens upwards
    const up = r.bottom > window.innerHeight * 0.6;
    setTempoPop({ x: Math.max(8, Math.min(r.left, window.innerWidth - 336)), y: up ? window.innerHeight - r.top + 6 : r.bottom + 6, up });
  };
  const closeTempo = () => setTempoPop(null);
  const nudge = (d: number, e: MouseEvent) => setB(S.project.bpm + d * (e.shiftKey ? 0.1 : 1), d > 0 ? t('a.td.up') : t('a.td.down'));
  const TEMPO_PRESETS: [number, string][] = [[80, 'lo-fi'], [90, 'boom bap'], [100, ''], [110, ''], [120, 'house'], [128, 'EDM'], [140, 'trap'], [160, 'drill']];
  const tempoDial = (pos: { x: number; y: number; up?: boolean }) => {
    const b = () => S.project.bpm;
    const hasAudio = () => S.project.clips.some(c => c.kind === 'audio');
    return (
      <Portal mount={document.body}>
        <div class="tdialback" onPointerDown={closeTempo} onContextMenu={e => { e.preventDefault(); closeTempo(); }} />
        <div class="tdial" role="dialog" aria-label={t('a.td.title')} tabindex={-1} style={pos.up ? { left: pos.x + 'px', bottom: pos.y + 'px', top: 'auto' } : { left: pos.x + 'px', top: pos.y + 'px' }}
          ref={el => requestAnimationFrame(() => el.focus())} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); closeTempo(); } }}>
          <div class="tdhead">
            <div class="tdtag">{t('a.td.title')}<Show when={mapped()}><span> · {t('a.tb.baseTag')}</span></Show></div>
            <div class="tdrow">
              <button class="tdnudge" aria-label={t('a.td.down')} title={t('a.td.down')} onClick={e => nudge(-1, e)}>−</button>
              <button class="tdbpm mono" title={t('a.tb.bpmEnter')} onClick={() => { closeTempo(); editBpm(); }}>{b().toFixed(2)}</button>
              <button class="tdnudge" aria-label={t('a.td.up')} title={t('a.td.up')} onClick={e => nudge(1, e)}>+</button>
            </div>
            <div class="tdhint">{t('a.td.hint')}</div>
          </div>
          <div class="tdgrid">
            <button onClick={() => { closeTempo(); editBpm(); }}><span class="tdg">⌨</span>{t('a.tb.bpmEnter')}</button>
            <button class={{ on: tapping() }} title={t('a.tb.tapKbd')} onClick={e => doTap(e)}><span class="tdg">◉</span>{t('a.tb.tapMenu')}</button>
            <button disabled={b() / 2 < 20} onClick={() => setB(b() / 2, t('a.tb.halfLabel'))}><span class="tdg">½</span>{t('a.tb.halfTempo', { bpm: clampBpm(b() / 2).toFixed(1) })}</button>
            <button disabled={b() * 2 > 999} onClick={() => setB(b() * 2, t('a.tb.doubleLabel'))}><span class="tdg">×2</span>{t('a.tb.doubleTempo', { bpm: clampBpm(b() * 2).toFixed(1) })}</button>
            <button class="wide" disabled={!hasAudio()} onClick={() => { closeTempo(); A.openMusicAnalysis({}); }}><span class="tdg">✦</span>{t('a.tb.detectProj')}</button>
          </div>
          <div class="tdtag tdsec">{t('a.tb.quickPick')}</div>
          <div class="tdpresets">
            <For each={TEMPO_PRESETS}>{([v, g]) => (
              <button class={{ on: Math.round(b()) === v }} onClick={() => setB(v)}><b class="mono">{v}</b><small>{g}</small></button>
            )}</For>
          </div>
        </div>
      </Portal>
    );
  };
  const T = () => S.transport;
  // custom title bar: empty toolbar areas and the project name drag the window, 2× click maximises
  const win = be().win;
  const [maxed, setMaxed] = createSignal(false);
  onMount(() => {
    if (!win) return;
    const upd = () => win.isMaximized().then(setMaxed).catch(() => {});
    upd();
    let off: (() => void) | null = null;
    win.onResized(upd).then(u => { off = u; });
    onCleanup(() => off?.());
  });
  let lastDown = 0;
  const dragDown = (e: MouseEvent) => {
    if (!win || e.button !== 0) return;
    const el = e.target as HTMLElement;
    // Drag only from the bar itself or an element marked data-drag, never from a
    // child of one (the cells hold every button: closest() swallowed their clicks).
    if (el !== e.currentTarget && !el.hasAttribute('data-drag')) return;
    const now = performance.now();
    if (isFullscreen()) return; // nothing to drag or maximize: the window is the screen
    if (now - lastDown < 350) { lastDown = 0; void win.toggleMaximize(); return; }
    lastDown = now;
    void win.startDragging();
  };
  const wins = () => U.plugs.length + (rackFloating() ? 1 : 0) + (rollFloating() ? 1 : 0);
  // The MSK bar: the mark, the menus and the status line on the left; the deck in the middle (mode,
  // transport, tempo, time and song position, pattern and the transport's switches, in one capsule);
  // the output, the panels and the view switches on the right.
  // Each part sits behind its own error boundary: a failed part says so in its place; the others,
  // the window buttons (outside every part) and the drag areas keep working.
  // the drawings' zoom meter: ticks from the whole song (left) to single beats (right), the gold one
  // is where the Playlist is; a click zooms there
  const ZOOM_TICKS = 14;
  const zoomAtTick = () => Math.round(Math.log(U.bw / A.BW_MIN) / Math.log(A.BW_MAX / A.BW_MIN) * (ZOOM_TICKS - 1));
  const zoomWord = () => (U.bw < 14 ? 'song' : U.bw < 48 ? 'section' : U.bw < 160 ? 'bars' : 'beats');
  const zoomTo = (i: number) => { const bw = A.BW_MIN * Math.pow(A.BW_MAX / A.BW_MIN, i / (ZOOM_TICKS - 1)); A.zoomAt(bw / U.bw); };
  const deck = () => (
    <div class="tbdeck">
      <div class="tbc tbmode">
        <ChipBoundary name={t('d.ui.pn.transport')}>
        <div class="seg patsong" title={t('a.tb.patSongTip')}>
          <button class={['pat', { on: patMode() }]} onClick={() => A.switchMode(true)}>PAT</button>
          <button class={['song', { on: !patMode() }]} onClick={() => A.switchMode(false)}>SONG</button>
        </div>
        </ChipBoundary>
      </div>
      <div class="tbc tbtransport" data-cap={t('a.tb.capTransport')}>
        <ChipBoundary name={t('d.ui.pn.transport')}>
        <div class="seg tport">
          <button title={patMode() ? t('a.tb.playPat') : t('a.tb.playSong')} data-act="play" class={{ play: U.playing || U.patPlaying }} onClick={() => void A.togglePlay()}>
            <svg width="11" height="11" viewBox="0 0 14 14"><path d="M3 1.5v11l9-5.5z" fill="currentColor" /></svg>
          </button>
          <button title={t('a.tb.stopTip')} onClick={() => void A.stop(!(U.playing || U.patPlaying))}><svg width="10" height="10" viewBox="0 0 12 12"><rect x="1" y="1" width="10" height="10" rx="1" fill="currentColor" /></svg></button>
          <button title={t('a.tb.recTip', { what: A.recFilterName() })} class={['rec', { armed: T().rec }]} onClick={A.toggleRec} onContextMenu={recMenu}>
            <svg width="10" height="10" viewBox="0 0 12 12"><circle cx="6" cy="6" r="5" fill="currentColor" /></svg>
          </button>
        </div>
        </ChipBoundary>
      </div>
      <div class="tbc tbtempo">
        <ChipBoundary name={t('d.ui.pn.transport')}>
          <div class="clockbox" onContextMenu={bpmMenu}>
            <Show when={bpmEditing()} fallback={
              <span ref={bpmField} class="bpm" role="button" tabindex={0} title={bpmTip()}
                onPointerDown={bpmDown} onWheel={bpmWheel} onDblClick={editBpm}
                onKeyDown={e => {
                  if (e.key !== 'Enter' && e.key !== ' ') return;
                  e.preventDefault(); e.stopPropagation(); editBpm();
                }}>{bpmShown() || S.project.bpm.toFixed(2)}</span>
            }>
              <input ref={bpmInput} class="bpm bpm-input" type="text" inputmode="decimal" aria-label="BPM"
                value={S.project.bpm.toFixed(2)} onInput={e => e.currentTarget.setCustomValidity('')}
                onBlur={() => finishBpm(true)} onContextMenu={e => e.stopPropagation()}
                onKeyDown={e => {
                  e.stopPropagation();
                  if (e.key === 'Enter' || e.key === 'Escape') {
                    e.preventDefault(); finishBpm(e.key === 'Enter', true);
                  }
                }} />
            </Show>
            <span class="tag9">BPM</span>
            <button class={['tapbtn', { on: tapping() }]} data-tap title={t('a.tb.tapTip')} onClick={e => doTap(e)}>TAP</button>
          </div>
        </ChipBoundary>
      </div>
      {/* Infinite Canvas (the drawings): the song's key beside the tempo */}
      <Show when={isCanvasLook()}>
        <div class="tbc tbkey" title="The song's key (set it on the opening screen or in the Piano roll)">
          <b>{S.project.key == null ? '—' : INF_KEYS[S.project.key % 12] + ((S.project.scale ?? 2) === 1 ? '' : 'm')}</b>
        </div>
      </Show>
      <div class="tbc tbtime" data-drag><PosReadout /></div>
      <div class="tbc tbpos"><ChipBoundary name={t('d.ui.pn.transport')}><SongPos /></ChipBoundary></div>
      <div class="tbc tbpat" data-cap={t('a.tb.capPattern')}><ChipBoundary name={t('d.ui.pn.transport')}><PatSelector /></ChipBoundary></div>
      {/* the transport's switches, under the pattern: plain icons, lit when on */}
      <div class="tbc tbtoggles" data-cap={t('a.tb.capRecord')}>
        <ChipBoundary name={t('d.ui.pn.transport')}>
          <button title={t('a.tb.metroTip')} class={['tsw metrobtn', { on: T().metro }]} aria-pressed={T().metro ? 'true' : 'false'} onClick={() => void A.setTransportFlag('metro', !T().metro)} onContextMenu={metroMenu}>
            <Icon d="M9 3h6l4 18H5z M12 16l6-9" size={13} />
          </button>
          <button class={['tsw count', { on: T().countIn }]} aria-pressed={T().countIn ? 'true' : 'false'} title={t('a.tb.countTip')} aria-label={t('a.tb.countTip')} onClick={() => void A.setTransportFlag('countIn', !T().countIn)}>
            {/* MSK: a stopwatch instead of the word, so the toolbar fits on smaller screens */}
            <Icon d="M9 2h6 M12 2v3 M12 5a8 8 0 1 0 0 16a8 8 0 1 0 0-16z M12 13V9 M12 13l3 2" size={13} />
          </button>
          {/* an input mode, like record and monitor: with the transport's switches */}
          {/* MSK: the PIANO button turns the computer keyboard into a piano and pops up a piano you can click */}
          <button class={['tsw typkb pianobtn', { on: typingOn() || pianoOpen() }]} aria-pressed={typingOn() || pianoOpen() ? 'true' : 'false'} title={(!typingOn() ? t('a.tb.typOff') : typingLayout() === 'scale' ? t('a.tb.typOnScale', { scale: scaleText(), z: noteName(typingZ()), q: noteName(typingQ()) }) : t('a.tb.typOn', { z: noteName(typingBase()), q: noteName(typingBase() + 12) })) + ' · ' + t('a.tb.pianoTip')}
            aria-label={t('a.tb.pianoLabel')} onClick={togglePiano} onContextMenu={typingMenu}>
            <Icon d="M3 6h18v12H3z M7 6v7 M11 6v7 M15 6v7 M19 6v7 M3 13h18" size={13} />
            <Show when={typingOn()}><span class="mono typoct">{noteName(typingZ())}</span></Show>
          </button>
        </ChipBoundary>
      </div>
      {/* the drawings' transport: back to the start, loop and follow, each with its word under it */}
      <Show when={isCanvasLook()}>
        <div class="tbc inf-tpx">
          <button type="button" class="inf-tpb" title="Back to the start of the song" onClick={() => A.seekSong(0)}>
            <Icon d="M6 5v14 M18 5l-9 7 9 7z" size={13} /><small>start</small>
          </button>
          <button type="button" class={['inf-tpb', { on: !!S.project.loop }]} title={S.project.loop ? 'Loop on: click to turn it off' : 'Loop the section the start marker is in (or 4 bars from it)'} onClick={toggleInfLoop}>
            <Icon d="M17 2l3 3-3 3 M3 11V9a4 4 0 0 1 4-4h13 M7 22l-3-3 3-3 M21 13v2a4 4 0 0 1-4 4H4" size={13} /><small>loop</small>
          </button>
          <button type="button" class={['inf-tpb', { on: U.follow }]} title={U.follow ? 'Follow on: the Playlist scrolls with the playhead' : 'Follow off: the Playlist stays where it is'} onClick={() => setU('follow', !U.follow)}>
            <Icon d="M5 12h14 M13 6l6 6-6 6" size={13} /><small>follow</small>
          </button>
        </div>
      </Show>
      <Show when={isCanvasLook()}>
        <div class="tbc tbzoom" title="Zoom: click a tick (left = the whole song, right = single beats)">
          <span class="tbzoom-l"><small>zoom</small>{zoomWord()}</span>
          <span class="tbzoom-m">
            <For each={Array.from({ length: ZOOM_TICKS }, (_, k) => k)}>{k => (
              <i class={{ on: zoomAtTick() === k }} style={{ height: 6 + ((k * 7) % 5) * 3 + 'px' }} onClick={() => zoomTo(k)} />
            )}</For>
          </span>
        </div>
      </Show>
    </div>
  );
  return (
    <div ref={barEl} class={['toolbar', { native: !!win }]} onMouseDown={dragDown}>
      <div ref={gridEl} class="tbgrid" data-drag>
        <div class="tbc tbmenus" data-drag>
          <ChipBoundary name={t('d.ui.pn.menus')}>
            {/* the MSK mark: the skull and the wordmark, first thing on the bar (drags the window like the bar) */}
            {/* update 30: the logo opens the maker's Instagram; GUIDE opens the Infinite Audios guide site */}
            <Show when={!isCanvasLook()}>
            <button type="button" class="mskmark mskmarkbtn" aria-label="Developer" title="Developer"
              onClick={() => void be().openInstagram().catch(e => notify(String(e)))}>
              <span class="mskskull" innerHTML={mskSkull('tb-')} />
              <span class="mskword">INFINITE<span>AUDIOS</span></span>
            </button>
            <button type="button" class="tbguide" title={t('a.tb.guideTip')} onClick={() => void be().openDocs().catch(e => notify(String(e)))}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z M4 21V5 M8 7h7" /></svg>
              {t('a.tb.guide')}
            </button>
            </Show>
            <MenuBar />
            <MissingChip />
            {/* the project's name is the window's (taskbar) title; here only the unsaved mark, with the path on hover */}
            <Show when={S.dirty}><span data-drag class="projName" title={(S.path ?? t('a.tb.unsavedProj')) + t('a.tb.unsavedChanges')}><span data-drag class="dirty">•</span></span></Show>
          </ChipBoundary>
        </div>
        {/* Infinite (board 1): the edit tools, Snap and Edges live in the Playlist's top strip */}
        {/* the status line (FL's hint bar): the Browser's preview while it plays, else what the last action did and what the tool does */}
        <div class="tbc tbstatus" data-drag>
          <ChipBoundary name={t('d.ui.pn.menus')}>
            <span class="hled" style={{ background: S.transport.rec && U.playing ? 'var(--red)' : U.playing ? 'var(--green)' : 'var(--fg6)' }} />
            <Show when={shownPreview()} fallback={<>
              <span class="readout" data-readout title={U.readout}>{U.readout}</span>
            </>}>
              <PreviewLine />
            </Show>
            <Show when={U.alt}><span class="offgrid">OFF GRID</span></Show>
            {/* Record armed: where the recording goes (the first free track, a new one, the looping pattern) */}
            <Show when={T().rec}>
              <span class="recdest" title={recDest().tip}>● {recDest().label}</span>
            </Show>
            <div class="row inrow" title={t('a.tb.inLevel')} style={{ gap: '6px', display: T().rec || T().monitor ? 'flex' : 'none' }}>
              <span class="tag9">IN</span>
              <div class="inmeter"><div ref={inEl} /></div>
            </div>
          </ChipBoundary>
        </div>
        {/* Infinite Canvas look: the song's name and its tempo and length, next to the menus (the drawings) */}
        <Show when={isCanvasLook()}>
          <div class="tbc inf-proj" data-drag>
            <b data-drag>{S.path ? baseName(S.path) : t('a.tb.untitled')}{S.dirty ? ' •' : ''}</b>
            <DnaLine />
          </div>
          {/* drawings 3 and 4: where you are, "Song / Hook / Lead vocal" */}
          <span class="tbc inf-crumb" data-drag>
            <span>Song</span>
            <Show when={focusName()}>{n => <><i>/</i><span>{n()}</span></>}</Show>
            <Show when={trackViewOf() != null && S.project.tracks[trackViewOf()!]}>{tr => <><i>/</i><b>{tr().name}</b></>}</Show>
          </span>
          <button type="button" class="tbc inf-smart" title="Smart Session: set the song up for vocals, a beat or a podcast in one click" onClick={openSmartSession}>✦ Smart Session</button>
          <button type="button" class={['tbc', 'inf-smart', 'inf-other', { on: otherSideOpen() }]} aria-pressed={otherSideOpen() ? 'true' : 'false'} title="The other side: whole new ways to work on this song (Esc goes back)" onClick={toggleOtherSide}>∞ other side</button>
        </Show>
        <div class="tbc tbfill tbfill0" data-drag />
        {/* MSK: the deck, one capsule in the middle of the bar with everything that plays: the mode
            (PAT over SONG), the big transport, the tempo display, the time over the song position, and the
            pattern over the transport's switches */}
        {/* Infinite Canvas look: the deck becomes the bar along the bottom of the window (the drawings) */}
        <Show when={isCanvasLook()} fallback={deck()}>
          <Portal mount={document.body}><div class="toolbar inf-tpbar">{deck()}</div></Portal>
        </Show>
        <div class="tbc tbfill" data-drag />
        {/* the output (main volume, master level, CPU) lives in the Mixer's title bar now: OutDeck below */}
        {/* Infinite Audios: the main volume sits on the lower row, before the window buttons */}
        <Show when={isCanvasLook()}><InfCpu /></Show>
        <FreezeTip />
        <div class="tbc tbvol" data-cap={t('a.tb.capVolume')}><ChipBoundary name={t('d.ui.pn.menus')}><MainVolume /></ChipBoundary></div>
        <div class="tbc tbpanels" data-cap={t('a.tb.capWindows')}>
          <ChipBoundary name={t('d.ui.pn.panels')}>
            {/* FL's window buttons: what is open is lit; a click brings a closed (or buried) window back. The Piano
                roll button opens the selected channel's notes (the last one played or picked), like F7 */}
            {/* MSK: one window switcher: the icons alone (the name on hover), a gold line under each open window, then the windows count */}
            <div class="panelstrip">
              <button class={['tbtn icon panelbtn', { on: !!U.rackWin }]} onClick={toggleRackShown} onContextMenu={e => detachMenu(e, t('a.mn.rack'), () => detachPane('rack'))} title={t('a.tb.rackTip')} aria-label={t('a.mn.rack')} aria-pressed={U.rackWin ? 'true' : 'false'}>
                <Icon d="M3 5h4v4H3z M10 5h4v4h-4z M17 5h4v4h-4z M3 15h4v4H3z M10 15h4v4h-4z M17 15h4v4h-4z" size={14} />
                <span class="lbl">{t('a.mn.rack')}</span>
              </button>
              <button class={['tbtn icon panelbtn rollbtn', { on: !!U.rollWin }]} onClick={toggleRollShown} onContextMenu={e => detachMenu(e, t('a.mn.roll'), () => detachPane('roll'))} title={t('a.tb.rollTip')} aria-label={t('a.mn.roll')} aria-pressed={U.rollWin ? 'true' : 'false'}>
                <Icon d="M3 4h18v16H3z M3 9h4 M3 14h4 M7 4v16 M10 7h5 M12 12h6 M10 17h4" size={14} />
                <span class="lbl">{t('a.mn.roll')}</span>
              </button>
              <button class={['tbtn icon panelbtn plbtn', { on: !U.plHidden }]} onClick={() => setU('plHidden', !U.plHidden)} onContextMenu={e => detachMenu(e, t('a.mn.playlist'), detachPlaylist)} title={t('a.mn.plTip')} aria-label={t('a.mn.playlist')} aria-pressed={!U.plHidden ? 'true' : 'false'}>
                <Icon d="M3 5h18v14H3z M3 10h18 M3 15h18 M9 5v14" size={14} />
                <span class="lbl">{t('a.mn.playlist')}</span>
              </button>
              <button class={['tbtn icon panelbtn', { on: !U.mixMin }]} onClick={toggleMixer} onContextMenu={e => detachMenu(e, t('a.mn.mixer'), () => detachPane('mix'))} title={t('a.tb.mixerTip')} aria-label={t('a.mn.mixer')} aria-pressed={!U.mixMin ? 'true' : 'false'}>
                <Icon d="M5 21v-7M5 10V3M12 21v-9M12 8V3M19 21v-5M19 12V3M2 14h6M9 8h6M16 16h6" size={14} />
                <span class="lbl">{t('a.mn.mixer')}</span>
              </button>
              <button class={['tbtn icon panelbtn', { on: U.pickOpen }]} onClick={() => setU('pickOpen', !U.pickOpen)} onContextMenu={e => detachMenu(e, 'Sound Vault', detachVault)} title={t('a.tb.browserTip')} aria-label={t('a.mn.browser')} aria-pressed={U.pickOpen ? 'true' : 'false'}>
                <Icon d="M3 5h18v14H3z M9 5v14 M5 9h2 M5 12h2 M5 15h2" size={14} />
                <span class="lbl">{t('a.mn.browser')}</span>
              </button>
              <Show when={wins()}><span class="psep" aria-hidden="true" /></Show>
              <Show when={wins()}>
                <button class={['tbtn icon winsbtn', { on: !anyTucked() }]} onClick={() => (anyTucked() ? A.showPlugs() : A.playlistFront())}
                  title={anyTucked() ? t('a.tb.showWins', { n: wins() }) : t('a.tb.hideWins')} aria-label={t('a.tb.windows', { n: wins() })}>
                  <Icon d="M4 7h12v12H4z M8 3h12v12" size={14} /><span class="cnt mono">{wins()}</span>
                </button>
              </Show>
            </div>
            <Show when={midiStatus()?.selected}>
              <button class="ibtn midibtn" onClick={() => setU('settings', true)}
                title={midiStatus()?.connected ? t('a.tb.midiOn', { name: midiStatus()!.connected!.name }) : t('a.tb.midiOff')}>
                <span class={['midiled', { on: !!midiStatus()?.connected, hit: midiFlash() }]} />
                {/* what is played right now (a key, or the chord), else the MIDI tag: a fixed width, so the bar never shifts */}
                <span class="midinote" aria-live="off">
                  <Show when={heldLabel(midiHeld())} fallback={<span class="tag9">MIDI</span>}>{l => <>
                    <Show when={l().chord}><Icon d="M4 7h9 M4 12h9 M4 17h9 M17 4v15" size={11} /></Show>
                    <span class={['mono', { chord: l().chord }]} title={l().chord ? t('a.tb.midiChord') : undefined}>{l().text}</span>
                  </>}</Show>
                </span>
              </button>
            </Show>
          </ChipBoundary>
        </div>
        {/* under the output and the panels: the loop range (when there is one) and Follow (F); what a tool does is on its button's hover */}
        <div class="tbc tbview" data-drag>
          <ChipBoundary name={t('d.ui.pn.panels')}>
            {/* a found, downloading or downloaded update: a quiet row 2 switch here, so the status line keeps its room */}
            <UpdateChip />
            <Show when={S.project.loop}>{l => (
              <span data-drag class="loopText" title={t('a.tb.loopTip')}
                onContextMenu={e => { e.preventDefault(); openMenu(e.clientX, e.clientY, [{ t: 'item', label: t('a.pl.deleteLoop'), act: () => { A.setLoop(null, t('a.pl.deleteLoop')); say(t('a.pl.loopDeleted')); } }]); }}>
                LOOP {fmtPos(l().a, sigs())} – {fmtPos(l().b, sigs())}
              </span>
            )}</Show>
            <button class={['tsw follow', { on: U.follow }]} aria-pressed={U.follow ? 'true' : 'false'} title={t('a.tb.followTip')} onClick={() => setU('follow', !U.follow)}>
              <Icon d="M5 4v16 M9 8l10 4-10 4z" size={12} />
              <span class="lbl">{t('a.tb.follow')}</span>
            </button>
          </ChipBoundary>
        </div>
      </div>
      <Show when={tempoPop()}>{pos => tempoDial(pos())}</Show>
      <Show when={win}>
        <div class="winbtns">
          <button title={t('a.tb.minimize')} aria-label={t('a.tb.minimize')} onClick={() => void win!.minimize()}><svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 5h10" stroke="currentColor" /></svg></button>
          <Show when={isFullscreen()}>
            <button title={t('a.tb.exitFull')} aria-label={t('a.tb.exitFull')} onClick={() => void setFullscreen(false)}>
              <svg width="10" height="10" viewBox="0 0 10 10"><path d="M3.5 .5v3h-3 M6.5 .5v3h3 M3.5 9.5v-3h-3 M6.5 9.5v-3h3" fill="none" stroke="currentColor" /></svg>
            </button>
          </Show>
          <button hidden={isFullscreen()} title={maxed() ? t('a.tb.restore') : t('a.tb.maximize')} aria-label={maxed() ? t('a.tb.restore') : t('a.tb.maximize')} onClick={() => void win!.toggleMaximize()}>
            <Show when={maxed()} fallback={<svg width="10" height="10" viewBox="0 0 10 10"><rect x=".5" y=".5" width="9" height="9" fill="none" stroke="currentColor" /></svg>}>
              <svg width="10" height="10" viewBox="0 0 10 10"><path d="M2.5 2.5V.5h7v7h-2 M.5 2.5h7v7h-7z" fill="none" stroke="currentColor" /></svg>
            </Show>
          </button>
          <button class="close" title={t('a.tb.close')} aria-label={t('a.tb.close')} onClick={() => void win!.close()}><svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 0l10 10M10 0L0 10" stroke="currentColor" stroke-width="1.1" /></svg></button>
        </div>
      </Show>
    </div>
  );
}

/**
 * The application menus. A press opens one under its title; while one is open, pressing or
 * moving over another title switches to it in one step (dismissal of presses elsewhere is
 * handled at the document level — see ContextMenu — so nothing covers the bar).
 */
/** The ∞ menu's marks for its menus (Project, Studio, Edit, Guide). */
const MENU_GLYPH: Partial<Record<string, (typeof G)[keyof typeof G]>> = { 'a.mn.file': G.open, 'a.mn.view': G.windows, 'a.mn.edit': G.undo, 'a.mn.help': G.docs };
/** How many recent projects the ∞ menu shows by name (FL lists about this many in its File menu). */
const QUICK_RECENT = 6;

function MenuBar() {
  const [open, setOpen] = createSignal(-1);
  effect(() => { if (!U.menu) setOpen(-1); });
  const win = be().win;
  const none = () => !U.sel.length;
  const wins = () => U.plugs.length + (rackFloating() ? 1 : 0) + (rollFloating() ? 1 : 0);
  onMount(() => void refreshRecent());
  /** File → Open recent: newest first, the open project ticked, a moved or deleted file shown but not openable. */
  const recentItems = (): MenuItem[] => {
    const list = recent();
    const sketchItems: MenuItem[] = drafts().map(d => {
      const date = new Date(d.savedMs).toLocaleString(lang(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      const details = d.details ? ' · ' + t('a.mn.draftDetails', { bpm: d.details.bpm, n: d.details.tracks }) : '';
      return { t: 'item', label: date + details, disabled: U.openingProject, act: () => void A.projectOpen(undefined, d.id) };
    });
    if (sketchItems.length) sketchItems.unshift({ t: 'sec', label: t('a.mn.drafts') });
    if (!list.length && sketchItems.length) return sketchItems;
    if (!list.length) return [{ t: 'item', label: t('a.mn.recentNone'), disabled: true, act: () => {} }];
    const labels = recentLabels(list);
    const items: MenuItem[] = list.map((r, i) => r.exists
      ? { t: 'item', label: labels[i], title: r.path, checked: samePath(r.path, S.path), disabled: U.openingProject, act: () => void A.projectOpen(r.path) }
      : { t: 'item', label: t('a.mn.recentMissing', { name: labels[i] }), title: t('a.mn.recentMissingTip', { path: r.path }), disabled: true, act: () => {} });
    items.push({ t: 'sep' });
    if (list.some(r => !r.exists)) {
      items.push({ t: 'item', label: t('a.mn.recentPrune'), act: () => { void (async () => { for (const r of list.filter(x => !x.exists)) await forgetRecent(r.path); })(); } });
    }
    items.push({ t: 'item', label: t('a.mn.recentClear'), act: () => void forgetRecent() });
    if (sketchItems.length) items.push({ t: 'sep' }, ...sketchItems);
    return items;
  };
  /** Edit › Markers: add at the song position, jump, and every marker of the song (the palette finds them by name). */
  const markerItems = (): MenuItem[] => {
    const ms = MK.markers(), none = !ms.length;
    const items: MenuItem[] = [
      { t: 'item', label: t('a.mk.add'), kbd: 'Alt+T', title: t('a.mk.addTip'), act: () => void MK.addMarker() },
      { t: 'item', label: t('a.mk.prev'), kbd: 'Alt+←', disabled: none, act: () => MK.jump(-1) },
      { t: 'item', label: t('a.mk.next'), kbd: 'Alt+→', disabled: none, act: () => MK.jump(1) },
    ];
    if (none) return items;
    items.push({ t: 'sec', label: t('a.mk.inSong', { n: ms.length }) });
    for (const m of ms) items.push({ t: 'item', label: (m.name || t('a.mk.unnamed')) + ' · ' + fmtPos(m.at, sigs()), title: t('a.mk.jumpTip'), act: () => MK.jumpTo(m.id) });
    return items;
  };
  /** File → New from template: every saved template, named rows like the recents'. */
  const templateItems = (): MenuItem[] => {
    const rows = templates();
    if (!rows.length) return [{ t: 'item', label: t('a.mn.templatesNone'), disabled: true, act: () => {} }];
    return rows.map(r => {
      const details = r.bpm != null ? ' · ' + t('a.mn.draftDetails', { bpm: r.bpm, n: r.tracks ?? 0 }) : '';
      return { t: 'item', label: r.name + details, title: t('a.mn.newTemplate.tip', { name: r.name }), disabled: U.openingProject, act: () => void A.templateNew(r.name) };
    });
  };
  // MSK's own menus (not FL's or the original's): Project, Studio, Edit, Guide, each in named sections
  const menus: [TranslationKey, () => MenuItem[]][] = [
    ['a.mn.file', () => [
      { t: 'sec', label: t('a.mb.start') },
      { t: 'item', label: t('a.mn.new'), glyph: G.new, kbd: 'Ctrl+Shift+N', disabled: U.openingProject, act: () => void A.projectNew() },
      { t: 'sub', label: t('a.mb.fromTemplate'), glyph: G.new, items: templateItems() },
      { t: 'item', label: t('a.mb.open'), glyph: G.open, kbd: 'Ctrl+O', disabled: U.openingProject, act: () => void A.projectOpen() },
      { t: 'sub', label: t('a.mb.recent'), glyph: G.open, items: recentItems() },
      { t: 'sec', label: t('a.mb.keep') },
      { t: 'item', label: t('a.mn.save'), glyph: G.save, kbd: 'Ctrl+S', act: () => void A.projectSave(false) },
      { t: 'item', label: t('a.mb.saveVersion'), glyph: G.saveAs, kbd: 'Ctrl+N', title: t('a.mn.saveVersionTip'), act: () => void A.projectSave(false, true) },
      { t: 'item', label: t('a.mn.saveAs'), glyph: G.saveAs, kbd: 'Ctrl+Shift+S', act: () => void A.projectSave(true) },
      { t: 'item', label: t('a.mb.saveTemplate'), glyph: G.saveAs, title: t('a.mn.saveTemplateTip'), act: () => {
        // the name prompt opens just below the menu bar (the menu itself is gone by now)
        const suggested = S.path ? baseName(S.path).replace(/\.(msk|synkopa|wave)$/i, '') : '';
        openRename(24, 40, suggested, v => void A.templateSave(v), t('a.mn.saveTemplate'));
      } },
      { t: 'sec', label: t('a.mb.bounce') },
      { t: 'item', label: t('a.mb.export'), glyph: G.export, kbd: 'Ctrl+Shift+R', act: () => setU('exportOpen', true) },
      { t: 'item', label: t('a.mb.inPlace'), glyph: G.export, kbd: 'Ctrl+Alt+E', title: t('a.pl.inPlaceTip'), disabled: !S.project.clips.some(c => U.sel.includes(c.id) && c.kind !== 'auto') && !S.project.loop, act: () => void A.exportInPlace() },
      { t: 'item', label: t('a.mb.inPlaceRange'), glyph: G.export, title: S.project.loop ? t('a.pl.inPlaceRangeTip') : t('d.act.inPlaceNoRange'), disabled: !A.rangeInPlaceClips().length, act: () => void A.exportRangeInPlace() },
      { t: 'item', label: t('a.mb.zip'), glyph: G.exportZip, disabled: U.projectZipBusy || U.openingProject, act: () => void A.projectExportZip() },
      { t: 'sec', label: 'MIDI' },
      { t: 'item', label: t('a.mb.midiIn'), glyph: G.midiImport, act: () => void A.midiImport() },
      { t: 'item', label: t('a.mb.midiOut'), glyph: G.midiExport, disabled: !S.project.clips.some(c => c.kind === 'pat' && !c.muted), act: () => void A.midiExport() },
      { t: 'item', label: t('a.mb.midiMaps'), glyph: G.midiMaps, kbd: 'Ctrl+Alt+M', title: t('a.mn.midiMapsTip'), act: () => setU('midiMaps', true) },
      { t: 'sep' },
      { t: 'item', label: t('a.mb.settings'), glyph: G.settings, act: () => setU('settings', true) },
      ...(authUser() ? [{ t: 'item', label: t('d.login.signOut', { name: authUser()!.name }), act: () => void signOut() } as MenuItem] : []),
      ...(win ? [{ t: 'item', label: t('a.mb.exit'), glyph: G.exit, kbd: 'Alt+F4', act: () => void win.close() } as MenuItem] : []),
    ]],
    ['a.mn.view', () => [
      { t: 'sec', label: t('a.mb.panels') },
      { t: 'item', label: t('a.mn.playlist'), checked: !U.plHidden, act: () => setU('plHidden', !U.plHidden) },
      { t: 'item', label: t('a.mn.rack'), kbd: 'F6', checked: !!U.rackWin, act: toggleRackShown },
      { t: 'item', label: t('a.mn.roll'), kbd: 'F7', checked: !!U.rollWin, act: toggleRollShown },
      { t: 'item', label: t('a.mn.mixer'), kbd: 'F9', checked: !U.mixMin, act: toggleMixer },
      { t: 'item', label: t('a.mb.mixMax'), checked: U.mixView, title: t('a.mn.mixMaxTip'), act: toggleMixView },
      { t: 'item', label: t('a.mb.browser'), kbd: 'Alt+F8', checked: U.pickOpen, act: () => setU('pickOpen', !U.pickOpen) },
      { t: 'item', label: t(anyTucked() ? 'a.mb.winsShow' : 'a.mb.winsHide'), glyph: G.windows, kbd: 'F5', disabled: !wins(), act: () => (anyTucked() ? A.showPlugs() : A.playlistFront()) },
      { t: 'item', label: 'Layers (screens in a stack)', checked: U.layers, title: 'Every screen is a sheet of one stack: click one and it slides out. Off: panels and windows', act: toggleLayers },
      { t: 'sub', label: t('a.mb.layout'), glyph: G.windows, items: [
        { t: 'sec', label: t('a.mn.rack') }, ...dockMenu('rack'),
        { t: 'sec', label: t('a.mn.roll') }, ...dockMenu('roll'),
        { t: 'sec', label: t('a.mn.mixer') }, ...dockMenu('mix'),
        { t: 'sep' },
        // the panels' own arrangements: not while the screens are a stack
        ...(U.layers ? [] : [{ t: 'item', label: 'Console layout (Channel Rack + Mixer at the bottom)', act: () => consoleLayout() }, { t: 'sep' }] as MenuItem[]),
        { t: 'item', label: 'The other side', checked: otherSideOpen(), act: toggleOtherSide },
        { t: 'item', label: 'Song map (sections as tiles)', disabled: !isCanvasLook(), act: () => { setU('plHidden', false); toggleSongMap(); } },
        { t: 'item', label: 'Opening screen', disabled: !isCanvasLook(), act: openStart },
        { t: 'item', label: 'Open the demo song (sections like the drawings)', act: () => void A.projectNew(true) },
        { t: 'item', label: 'Signal flow (tracks → inserts → Master)', disabled: !isCanvasLook(), act: () => { setU('plHidden', false); toggleFlow(); } },
        { t: 'item', label: 'Vocal Suite (one-knob vocal chain)', act: () => openVocalSuite() },
        ...(U.layers ? [] : [{ t: 'item', label: t('a.mn.layoutReset'), title: t('a.mn.layoutResetTip'), act: resetLayout }] as MenuItem[]),
      ] },
      { t: 'sub', label: 'Detach (own window)', glyph: G.windows, items: [
        { t: 'item', label: t('a.mn.playlist'), act: detachPlaylist },
        { t: 'item', label: 'Sound Vault', act: detachVault },
        { t: 'item', label: t('a.mn.rack'), act: () => detachPane('rack') },
        { t: 'item', label: t('a.mn.roll'), act: () => detachPane('roll') },
        { t: 'item', label: t('a.mn.mixer'), act: () => detachPane('mix') },
      ] },
      { t: 'sec', label: t('a.mb.recording') },
      { t: 'item', label: t('a.mn.metro'), kbd: 'Ctrl+M', checked: S.transport.metro, act: () => void A.setTransportFlag('metro', !S.transport.metro) },
      { t: 'item', label: t('a.mb.countIn'), checked: S.transport.countIn, act: () => void A.setTransportFlag('countIn', !S.transport.countIn) },
      { t: 'item', label: t('a.mb.typing'), checked: typingOn(), act: () => setTypingOn(!typingOn()) },
      { t: 'sec', label: t('a.mb.playlistSec') },
      { t: 'item', label: t('a.mb.follow'), kbd: 'F', checked: U.follow, act: () => setU('follow', !U.follow) },
      tempoLaneMenuItem(),
      { t: 'item', label: t('a.mn.zoomIn'), glyph: G.zoomIn, kbd: 'Ctrl+=', act: () => A.zoomAt(1.25) },
      { t: 'item', label: t('a.mn.zoomOut'), glyph: G.zoomOut, kbd: 'Ctrl+−', act: () => A.zoomAt(0.8) },
      // board 1: one panel for the picture (fade, blur, fill / fit, keep while recording)
      { t: 'item', label: t('d.plbg.menu'), checked: !!plBg(), act: () => { const r = document.querySelector('.plbody')?.getBoundingClientRect(); setTimeout(() => openPlBgPanel(r ? r.right - 270 : innerWidth / 2 - 130, r ? r.top + 12 : 120), 0); } },
      { t: 'sec', label: t('a.mb.screen') },
      { t: 'item', label: t('a.mn.fullscreen'), kbd: 'F11', checked: isFullscreen(), act: () => void toggleFullscreen() },
      // the whole interface's zoom, with its value in view: the same setting as Settings → Look
      { t: 'sub', label: prefs().uiAuto ? t('a.mb.uiScaleAuto') : t('a.mb.uiScale', { pct: Math.round(prefs().uiScale * 100) }), items: [
        { t: 'item' as const, label: t('a.mb.uiScaleFit'), checked: prefs().uiAuto, act: () => setPref('uiAuto', true) },
        ...UI_SCALES.map(z => ({
          t: 'item' as const, label: Math.round(z * 100) + '%', checked: !prefs().uiAuto && prefs().uiScale === z, act: () => { setPref('uiAuto', false); setPref('uiScale', z); },
        })),
      ] },
    ]],
    ['a.mn.edit', () => [
      { t: 'sec', label: t('a.mb.history') },
      { t: 'item', label: S.undoLabel ? `${t('a.mn.undo')}: ${S.undoLabel}` : t('a.mn.undo'), glyph: G.undo, kbd: 'Ctrl+Z', disabled: !S.canUndo, act: () => void A.undo() },
      { t: 'item', label: S.redoLabel ? `${t('a.mn.redo')}: ${S.redoLabel}` : t('a.mn.redo'), glyph: G.redo, kbd: 'Ctrl+Shift+Z', disabled: !S.canRedo, act: () => void A.redo() },
      { t: 'sec', label: t('a.mb.clips') },
      { t: 'item', label: t('a.mb.selAll'), glyph: G.selAll, kbd: 'Ctrl+A', disabled: !S.project.clips.length, act: A.selectAll },
      { t: 'item', label: t('a.mn.dup'), glyph: G.dup, kbd: 'Ctrl+B', disabled: none(), act: A.duplicate },
      { t: 'item', label: t('a.mn.copy'), glyph: G.copy, kbd: 'Ctrl+C', disabled: none(), act: A.copy },
      { t: 'item', label: t('a.mn.cut'), glyph: G.cut, kbd: 'Ctrl+X', disabled: none(), act: A.cut },
      { t: 'item', label: t('a.mn.paste'), glyph: G.paste, kbd: 'Ctrl+V', disabled: !A.hasClipboard(), act: () => A.paste() },
      { t: 'item', label: t('a.mb.del'), glyph: G.del, kbd: 'Del', danger: !none(), disabled: none(), act: () => A.delIds([...U.sel]) },
      { t: 'sec', label: t('a.mb.song') },
      { t: 'sub', label: t('a.mk.menu'), items: markerItems() },
      // type what you want, get drums, 808, chords and a melody as patterns
      { t: 'item', label: 'Infinite Producer…', act: () => setTimeout(openProducer, 0) },
      // plays a few seconds, lists mix problems in plain words with a one-click fix each
      { t: 'item', label: 'Mix Doctor…', act: () => setTimeout(openMixDoctor, 0) },
    ]],
    ['a.mn.help', () => [
      { t: 'item', label: t('a.mb.search'), glyph: G.shortcuts, kbd: 'Ctrl+K', act: () => setPaletteOpen(true) },
      { t: 'item', label: t('a.mb.shortcuts'), glyph: G.shortcuts, kbd: 'F1', act: () => setU('help', true) },
    ]],
  ];
  setCommandMenus(menus);
  // whether the open menu was opened by a press on its own title (vs a hover switch): a press
  // on the open title toggles closed only then — a press on a hover-switched title keeps it,
  // so "click Edit while File is open" ends with Edit's menu open either way
  let byPress = false;
  const show = (i: number, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    closeMenu(); // remount: an open panel keeps the position it was mounted at
    openMenu(r.left, r.bottom + 6, menus[i][1](), 340, 'appmenu');
    setOpen(i);
  };
  /** The ∞ menu's own Recent projects section: the last few that still exist, then the whole list. */
  const quickRecent = (): MenuItem[] => {
    const list = recent(), live = list.filter(r => r.exists);
    if (!live.length) return [];
    const labels = recentLabels(list);
    const items: MenuItem[] = [{ t: 'sep' }, { t: 'sec', label: t('a.mb.recent') }];
    for (const r of live.slice(0, QUICK_RECENT)) {
      items.push({ t: 'item', label: labels[list.indexOf(r)], title: r.path, glyph: G.open, checked: samePath(r.path, S.path), disabled: U.openingProject, act: () => void A.projectOpen(r.path) });
    }
    if (list.length > QUICK_RECENT) items.push({ t: 'sub', label: t('a.mn.recentAll'), items: recentItems() });
    return items;
  };
  // Infinite Canvas (the drawings): the menus live behind the ∞ mark, one button instead of a row of words
  const infMenu = (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    closeMenu();
    openMenu(r.left, r.bottom + 6, [
      // each menu with its own mark: Project a folder, Studio the windows, Edit undo, Guide the help book
      ...menus.map(([key, items]) => ({ t: 'sub' as const, label: t(key), items: items(), glyph: MENU_GLYPH[key] })),
      // FL's File menu: the last projects right here, one click each (the full list stays a level down)
      ...quickRecent(),
      { t: 'sep' as const },
      { t: 'item' as const, label: t('a.tb.guide'), glyph: G.docs, act: () => void be().openDocs().catch(err => notify(String(err))) },
      { t: 'item' as const, label: 'Developer', glyph: G.about, act: () => void be().openInstagram().catch(err => notify(String(err))) },
    ], 280, 'appmenu');
  };
  return (
    <Show when={isCanvasLook()} fallback={
    <div class={['menubar', { open: open() >= 0 }]} role="menubar">
      <For each={menus}>
        {([key], i) => (
          <button class={['mbtn', { on: open() === i() }]} role="menuitem" aria-haspopup="menu" aria-expanded={open() === i() ? 'true' : 'false'}
            onPointerDown={e => { if (e.button !== 0) return; e.preventDefault(); if (open() === i()) { if (byPress) closeMenu(); } else { byPress = true; show(i(), e.currentTarget); } }}
            onPointerEnter={e => { if (open() >= 0 && open() !== i()) { byPress = false; show(i(), e.currentTarget); } }}>{t(key)}</button>
        )}
      </For>
    </div>
    }>
    <button type="button" class="inf-mark" title="Menu: Project, Studio, Edit, Guide" aria-label="Menu" aria-haspopup="menu"
      /* the opening screen is its own start: the menu waits until a choice (or Esc) closes it */
      disabled={startShown()} onClick={infMenu}>
      <svg width="30" height="16" viewBox="0 0 30 16" aria-hidden="true"><path d="M15 8c-2.6-3.6-4.6-5.4-7.2-5.4a5.4 5.4 0 0 0 0 10.8c2.6 0 4.6-1.8 7.2-5.4s4.6-5.4 7.2-5.4a5.4 5.4 0 0 1 0 10.8c-2.6 0-4.6-1.8-7.2-5.4z" fill="none" stroke={accentHex()} stroke-width="1.5" /></svg>
    </button>
    </Show>
  );
}

/**
 * FL's pattern selector: the current pattern (number, colour, name). Click = the patterns menu
 * (pick, new, clone, rename, split, delete); wheel = previous / next; + = new pattern.
 */
function PatSelector() {
  const n = () => { const p = curPat(); return p ? S.project.patterns.indexOf(p) + 1 : 0; };
  let acc = 0;
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    acc += e.deltaY || e.deltaX;
    if (Math.abs(acc) < 40) return;
    scrollPattern(acc > 0 ? 1 : -1); acc = 0;
  };
  return (
    <div class="patselbox" data-patsel>
      {/* the name shows the pattern in the Channel Rack; the arrow (or a right-click) lists the patterns */}
      <button class="patselbtn" title={t('b.ps.title')} onWheel={wheel} onClick={() => openRack()}
        onContextMenu={e => { e.preventDefault(); const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); patternMenu(r.left, r.bottom + 4, true); }}>
        <Show when={curPat()} fallback={<span class="ell" style={{ color: 'var(--fg5)' }}>—</span>}>
          {p => <>
            <span class="num mono">{n()}</span>
            <span class="psk" style={{ color: p().color }} innerHTML={PAT_SKULL} />
            <span class="ell">{p().name}</span>
          </>}
        </Show>
      </button>
      <button class="patselarrow" title={t('b.ps.list')} aria-label={t('b.ps.list')}
        onClick={e => { const r = (e.currentTarget.previousElementSibling as HTMLElement).getBoundingClientRect(); patternMenu(r.left, r.bottom + 4, true); }}>
        <svg width="8" height="8" viewBox="0 0 8 8"><path d="M1 2.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.3" /></svg>
      </button>
      <button class="patselnew" title={t('b.pat.new')} onClick={() => { newPattern(); openRack(); }}><Icon d="M12 5v14 M5 12h14" size={11} /></button>
    </div>
  );
}

/** The keyboard shortcuts, in groups (Infinite Audios: the ? window shows one card per group). */
const shortcutGroups = (): [string, [string, string][]][] => [
  [t('a.scg.play'), [
    ['Play / Stop', t('a.sc.1')],
    [t('a.sc.9'), 'R'],
    [t('a.mn.metro'), 'Ctrl+M'],
    [t('a.sc.164'), 'Ctrl+T'],
    [t('a.sc.10'), 'F'],
    [t('a.sc.11'), 'Home'],
    [t('a.sc.99'), t('a.sc.100')],
  ]],
  [t('a.scg.windows'), [
    [t('a.sc.2'), 'F9'],
    [t('a.sc.3'), 'F5'],
    [t('a.sc.4'), t('a.sc.5')],
    [t('a.sc.107'), 'F7'],
    [t('a.sc.7'), t('a.sc.8')],
    [t('a.sc.6'), 'Shift+F9'],
    ['Browser', 'Alt+F8'],
    [t('d.br.search'), 'Ctrl+F'],
    [t('a.sc.12'), 'F8'],
    ['Settings', 'F10'],
    [t('a.mn.fullscreen'), 'F11'],
    ['Close all windows', 'F12'],
    [t('a.mn.shortcuts'), 'F1'],
  ]],
  [t('a.scg.project'), [
    [t('a.sc.56'), 'Ctrl+Shift+N · Ctrl+O'],
    [t('a.sc.57'), 'Ctrl+S · Ctrl+Shift+S'],
    [t('a.mn.saveVersion'), 'Ctrl+N'],
    [t('a.sc.58'), 'Ctrl+R · Ctrl+Shift+R'],
  ]],
  [t('a.scg.edit'), [
    [t('a.sc.36'), 'Ctrl+Z · Ctrl+Shift+Z'],
    [t('a.sc.31'), 'Ctrl+C · X · V'],
    [t('a.sc.32'), 'Del'],
    [t('a.sc.30'), 'Ctrl+B'],
    [t('a.sc.24'), 'Ctrl+A'],
    [t('a.sc.deselect'), 'Ctrl+D · Esc'],
    [t('a.sc.33'), 'Alt+M'],
    [t('a.sc.20'), t('a.sc.21')],
    [t('a.sc.22'), t('a.sc.23')],
    [t('a.sc.26'), t('a.sc.27')],
    [t('a.sc.28'), t('a.sc.29')],
    [t('a.sc.39'), t('a.sc.40')],
  ]],
  [t('a.scg.playlist'), [
    [t('a.sc.18'), 'P · B · D'],
    [t('a.sc.19'), 'T · S · C · E'],
    [t('a.sc.160'), t('a.sc.161')],
    [t('a.sc.162'), t('a.sc.163')],
    [t('a.sc.37'), t('a.sc.38')],
    [t('a.sc.34'), 'Shift + ← →'],
    [t('a.sc.35'), 'Shift + ↑ ↓'],
    [t('a.sc.stretchMode'), 'Shift+M'],
    [t('a.sc.41'), t('a.sc.14')],
    [t('a.sc.42'), t('a.sc.43')],
    [t('a.sc.44'), t('a.sc.45')],
    [t('a.sc.48'), t('a.sc.49')],
    [t('a.sc.140'), t('a.sc.141')],
    [t('a.sc.142'), 'PgUp · PgDn'],
    [t('a.sc.143'), 'Shift+1 2 3 · Shift+4'],
    [t('a.sc.144'), t('a.sc.145')],
    [t('a.sc.146'), t('a.sc.147')],
    [t('a.sc.46'), t('a.sc.47')],
    [t('a.sc.92'), t('a.sc.93')],
    [t('a.sc.94'), t('a.sc.95')],
    [t('a.sc.96'), t('a.sc.97')],
    [t('a.sc.mkAdd'), 'Alt+T'],
    [t('a.sc.mkJump'), 'Alt + ← → · Alt+Num / *'],
    [t('a.sc.mkStrip'), t('a.sc.mkStripKeys')],
  ]],
  [t('a.scg.rack'), [
    [t('a.sc.77'), t('a.sc.78')],
    [t('a.sc.79'), t('a.sc.80')],
    [t('a.sc.81'), t('a.sc.82')],
    [t('a.sc.148'), t('a.sc.149')],
    [t('a.sc.83'), t('a.sc.84')],
    [t('a.sc.85'), t('a.sc.86')],
    [t('a.sc.selCh'), t('a.sc.selChKeys')],
    [t('a.sc.150'), 'Alt + ↑ ↓'],
    [t('a.sc.151'), 'Ctrl+C · X · V'],
    [t('a.sc.152'), t('a.sc.153')],
    [t('a.sc.111'), 'G'],
    ['Velocity', t('a.sc.87')],
    [t('a.sc.routeCh'), 'Ctrl+L'],
    [t('a.sc.spreadCh'), 'Shift+Ctrl+L'],
    [t('a.sc.108'), 'F4 · F2'],
    [t('a.sc.109'), 'Num 1–9 · Num + −'],
    [t('a.sc.110'), 'Shift+Ctrl+C'],
  ]],
  [t('a.scg.roll'), [
    [t('a.sc.88'), 'P · B · E · D'],
    [t('a.sc.89'), 'Shift + ↑ ↓ · Ctrl + ↑ ↓'],
    [t('a.sc.90'), 'Ctrl+B'],
    [t('a.sc.91'), 'Ctrl+C · X · V'],
    [t('a.sc.112'), t('a.sc.113')],
    [t('a.sc.178'), t('a.sc.179')],
    [t('a.sc.180'), t('a.sc.181')],
    [t('a.sc.98'), t('a.sc.29')],
    [t('a.sc.182'), t('a.sc.183')],
    [t('a.sc.184'), t('a.sc.185')],
    [t('a.sc.186'), t('a.sc.187')],
    [t('a.sc.188'), t('a.sc.189')],
    [t('a.sc.170'), t('a.sc.171')],
    [t('a.sc.172'), t('a.sc.173')],
    [t('a.sc.174'), t('a.sc.175')],
    [t('a.sc.176'), t('a.sc.177')],
    [t('a.sc.114'), t('a.sc.115')],
  ]],
  [t('a.scg.takes'), [
    [t('a.sc.59'), t('a.sc.60')],
    [t('a.sc.61'), t('a.sc.62')],
    ['Comping (swipe)', t('a.sc.63')],
    [t('a.sc.64'), t('a.sc.65')],
    [t('a.sc.66'), 'Ctrl + ↑ ↓'],
    [t('a.sc.67'), t('a.sc.68')],
  ]],
  [t('a.scg.fx'), [
    [t('a.sc.69'), t('a.sc.70')],
    [t('a.sc.71'), t('a.sc.72')],
    [t('a.sc.50'), t('a.sc.51')],
    [t('a.sc.52'), t('a.sc.53')],
    [t('a.sc.101'), t('a.sc.102')],
    [t('a.sc.103'), t('a.sc.104')],
    [t('a.sc.105'), t('a.sc.106')],
    [t('a.sc.54'), t('a.sc.55')],
  ]],
  [t('a.scg.pitch'), [
    [t('a.sc.73'), t('a.sc.74')],
    [t('a.sc.75'), '1–6'],
    [t('a.sc.76'), 'F'],
  ]],
  [t('a.scg.notebook'), [
    [t('a.sc.13'), t('a.sc.14')],
    [t('a.sc.15'), t('a.sc.16')],
    [t('a.sc.17'), 'Esc'],
  ]],
];

/**
 * One alternative of a shortcut. A key combination ("Shift+Ctrl+L", "Ctrl + wheel") is drawn as key caps;
 * a gesture described in words ("double-click an audio clip") stays plain text: a cap around a sentence reads as a button.
 */
function KeyCombo(props: { k: string }) {
  // "Num + −" names two numpad keys, plus and minus: its "+" is a key, not a joiner
  const parts = () => (props.k.startsWith('Num ') ? [props.k] : props.k.split('+').map(x => x.trim()).filter(Boolean));
  const keys = () => parts().length > 0 && parts().every(x => x.length <= 9);
  return (
    <Show when={keys()} fallback={<span class="gesture">{props.k}</span>}>
      <span class="combo"><For each={parts()}>{x => <kbd>{x}</kbd>}</For></span>
    </Show>
  );
}

/** Inside its own group a shortcut drops the group's name in front ("Piano roll: duplicate" → "Duplicate" under Piano roll). */
function shortName(a: string, group: string) {
  const m = /^([^:]{2,30}):\s+(.+)$/.exec(a);
  if (!m || !group.toLowerCase().includes(m[1].toLowerCase())) return a;
  return m[2].charAt(0).toUpperCase() + m[2].slice(1);
}

export function Help() {
  // the list is for reading; finding a command by a word is the command palette's job (Ctrl+K), linked from the title
  const close = () => setU('help', false);
  return (
    <Show when={U.help}>
      <DialogBoundary name={t('a.tb.helpTitle')} close={close}>
      <div class="overlay" onPointerDown={close}>
        <div class="dialog helpdlg" aria-label={t('a.tb.helpTitle')} ref={el => modal(el, { close })} onPointerDown={e => e.stopPropagation()}>
          <div class="hd"><span>{t('a.tb.helpTitle')}</span>
            <button class="chip helpcmd" onClick={() => { close(); setPaletteOpen(true); }}>{t('a.cmd.title')}<kbd>Ctrl K</kbd></button>
            <button aria-label={t('a.tb.close')} onClick={close}>×</button></div>
          <div class="helplist helpcards">
            <For each={shortcutGroups()}>
              {([g, rows]) => (
                <section class="sccard">
                  <h4>{g}</h4>
                  <For each={rows}>
                    {([a, k]) => <div class="sc"><span class="a">{shortName(a, g)}</span><span class="k">{k.split(' · ').map(x => <KeyCombo k={x} />)}</span></div>}
                  </For>
                </section>
              )}
            </For>
          </div>
        </div>
      </div>
      </DialogBoundary>
    </Show>
  );
}


/**
 * FL Studio's main volume knob next to the transport: how loud the app plays (the song, pattern and
 * sample previews, the metronome), independent of the Master fader and not part of the project —
 * a per-user setting, not undone and not exported. Drag ↕ (Ctrl or Shift = fine), wheel, Alt+click or middle click = 0 dB.
 */
/**
 * FL Studio's main volume knob: how loud the app plays (the song, pattern and sample previews, the
 * metronome), independent of the Master fader and not part of the project — a per-user setting,
 * not undone and not exported. Drag ↕ (Ctrl or Shift = fine), wheel, Alt+click or middle click = 0 dB.
 */
function MainVolume() {
  onMount(loadProgramVolume);
  // Infinite Audios: turned well down (it is kept between launches, and a wheel over the top bar
  // moves it) it shows in the warning colour, and the app says so when it opens
  const low = () => { const d = parseFloat(volText(programVolume()).replace('−', '-')); return !(d > -12); };
  onMount(() => { const tm = window.setTimeout(() => { if (low()) say('Main volume is turned down (' + volText(programVolume()) + ') · double-click it at the top for 0 dB'); }, 2500); onCleanup(() => clearTimeout(tm)); });
  const tell = (v: number) => say(t('a.tb.mainVol') + ' · ' + volText(v));
  const set = (v: number) => { setProgramVolume(v); tell(v); };
  const tip = () => t('a.tb.mainVolTip', { v: volText(programVolume()) });
  // MSK (FL's main volume): a bare ring, nothing behind it; its gap is the pointer. Drag ↕ (Ctrl =
  // fine), wheel, double-click or Alt+click = unity, as every knob
  const R = 9, C = 2 * Math.PI * R, GAP = 34;
  const k = { t: programVolume, key: 'mainvol', onStart: () => {}, onChange: set, onEnd: () => {}, onReset: () => set(VOL_UNITY) };
  const rot = () => -135 + clamp(programVolume(), 0, 1) * 270 - 90 + GAP / 2;
  const wheel = (e: WheelEvent) => {
    const d = e.deltaY || e.deltaX; if (!d) return;
    e.preventDefault(); e.stopPropagation();
    set(clamp(programVolume() + (d < 0 ? 1 : -1) * 0.03 * (e.shiftKey ? 0.2 : 1), 0, 1));
  };
  return (
    <div class={['mainvol ring', { low: low() }]} title={tip()} role="slider" aria-label={t('a.tb.mainVol')} aria-valuetext={volText(programVolume())}
      onPointerDown={e => { if (e.detail >= 2) return; knobDown(e, k); }} onDblClick={e => { e.preventDefault(); e.stopPropagation(); set(VOL_UNITY); }}
      onWheel={wheel} onContextMenu={e => e.preventDefault()}>
      <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r={R} fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"
          stroke-dasharray={`${C * (1 - GAP / 360)} ${C * GAP / 360}`} transform={`rotate(${rot()} 12 12)`} />
      </svg>
      {/* MSK: the level as a number beside the ring, live while it moves (double-click = back to 0 dB) */}
      <span class="mvval mono" aria-hidden="true">{volText(programVolume())}</span>
    </div>
  );
}

/** The output section of the Mixer's title bar (MSK): the CPU load (MASTER OUT is gone; clips get their gain bump in the Playlist) (the main volume is the knob on the left of the top bar). */
export function OutDeck() {
  // a clip belongs to the mix it happened in
  watch(() => S.path, () => resetMasterClip(), { defer: true });
  return (
    <div class="outdeck" onPointerDown={e => e.stopPropagation()} onDblClick={e => e.stopPropagation()}>
      <Show when={prefs().cpuMeter}><CpuMeter /></Show>
    </div>
  );
}

/**
 * Freeze tip: when the engine stays over 80 % for 3 s while playing, a chip offers to freeze an
 * instrument channel: the one the engine measures as heaviest (its per-plugin CPU readout), or
 * before a reading, plugins first, then the one with the most notes. × hides the tip until restart.
 */
function FreezeTip() {
  const [hotFor, setHotFor] = createSignal(0);
  const [hidden, setHidden] = createSignal(false);
  let at = 0;
  onMount(() => onCleanup(addFrameTask(now => {
    if (now - at < 500) return;
    const dt = at ? now - at : 0; at = now;
    const hot = (tele.frame.playing || tele.frame.patBeat >= 0) && (tele.frame.cpu || 0) >= 0.8;
    setHotFor(h => (hot ? h + dt : 0));
  })));
  const pick = () => {
    const notes = (id: number) => S.project.patterns.reduce((n, p) => n + p.notes.filter(x => x.ch === id).length, 0);
    const cands = (S.project.channels ?? []).filter(c => c.kind !== 'sample' && !c.func?.frozen && !c.midiOut && notes(c.id) > 0);
    const top = heaviestChan(id => cands.some(c => c.id === id));
    if (top && top.share > 0) return cands.find(c => c.id === top.id) ?? null;
    return cands.sort((a, b) => Number(b.kind === 'plugin') - Number(a.kind === 'plugin') || notes(b.id) - notes(a.id))[0] ?? null;
  };
  return (
    <Show when={!hidden() && hotFor() >= 3000 && pick()}>{c => (
      <span class="tbc inf-freezetip" title="The engine is close to its limit and may crackle. Freezing renders a channel to audio and puts its plugin to sleep.">
        <span>CPU {Math.round((tele.frame.cpu || 0) * 100)} %</span>
        <button type="button" onClick={() => { setHotFor(0); void A.freezeChannel(c()); }}>❄ Freeze {c().name}</button>
        <button type="button" class="x" aria-label="Hide" onClick={() => setHidden(true)}>×</button>
      </span>
    )}</Show>
  );
}

/** The drawings' "cpu 18%" in the top bar (Infinite Canvas): the engine's load, reprinted 4 times a second. */
function InfCpu() {
  const [pct, setPct] = createSignal(0);
  let at = 0;
  onMount(() => onCleanup(addFrameTask(now => { if (now - at < 250) return; at = now; setPct(Math.round(Math.max(0, tele.frame.cpu || 0) * 100)); })));
  return <span class={['tbc inf-cpu', { hot: pct() >= 85 }]} title="How much of each audio buffer the engine uses (near 100 % it crackles: raise the buffer in Settings → Sound card)" onClick={openAudioSettings}>cpu {pct()}%</span>;
}

/** How often the CPU percentage is reprinted: a figure that changes 60 times a second is unreadable. */
const CPU_TEXT_MS = 250;

/**
 * FL Studio's toolbar CPU meter: how much of each audio buffer's time the engine spends rendering
 * it (near 100 % the output crackles), with the underrun count of its Audio settings. It flashes
 * red when the output runs dry; a click resets the count (like the master clip latch), or, with
 * nothing to reset, opens the audio settings where the buffer size is. Shown only when turned on
 * in Settings → Audio (the bar is short on room); the count is always there.
 */
function CpuMeter() {
  let bar!: HTMLSpanElement;
  let hold = 0, shownW = -1, textAt = 0;
  const [load, setLoad] = createSignal(0);
  const off = () => audioStatus()?.running === false;
  onMount(() => onCleanup(addFrameTask(now => {
    const c = Math.max(0, tele.frame.cpu || 0);
    // the engine already peak-holds per callback; this keeps a spike visible between frames
    hold = Math.max(c, hold * 0.92);
    const w = Math.min(1, hold);
    if (Math.abs(w - shownW) > 0.004) { shownW = w; bar.style.transform = `scaleX(${w})`; }
    if (now - textAt >= CPU_TEXT_MS) { textAt = now; setLoad(hold); }
  })));
  const tip = () => off() ? t('a.tb.cpuOff') : t('a.tb.cpuTip', {
    pct: cpuText(load()), n: underruns(),
    act: underruns() ? t('a.tb.cpuActReset') : t('a.tb.cpuActOpen'),
  });
  const click = () => {
    if (underruns() && !off()) { resetUnderruns(); say(t('a.tb.underrunReset')); }
    else openAudioSettings();
  };
  return (
    <button class={['cpumeter ' + cpuBand(load()), { flash: underrunFlash(), xrun: underruns() > 0, off: off() }]}
      title={tip()} aria-label={tip()} onClick={click}>
      <span class="cpuval mono">{off() ? '—' : cpuText(load())}</span>
      <span class="cpubar"><span ref={bar} /></span>
      <Show when={underruns() > 0 && !off()}><span class="cpuxr mono">{underruns() > 99 ? '99+' : underruns()}</span></Show>
    </button>
  );
}
