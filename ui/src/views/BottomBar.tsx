// The bar along the bottom (FL's transport panel): the whole song across the top of it, and under that
// everything that plays and records. Words and thin icons, lit in gold when on; what is off is dim.
import { createMemo, For, Show } from 'solid-js';
import { Portal } from '@solidjs/web';
import { createSignal, effect, onCleanup, onMount } from '../lib/reactive';
import { be } from '../api/backend';
import type { MetronomeSound } from '../api/types';
import { clamp, TapTracker } from '../lib/format';
import { t, type TranslationKey } from '../lib/i18n';
import { pageZoom } from '../lib/pageZoom';
import { noteName } from '../lib/pitch';
import { bpmAt, compiledTempo } from '../lib/tempoLane';
import * as A from '../state/actions';
import { commit, enqueue, Gesture, wheelEdit } from '../state/edit';
import { notify } from '../state/notice';
import { curPat, newPattern, openRack, patMode, scrollPattern, setPatStart } from '../state/pattern';
import { shownPreview } from '../state/previewWave';
import { S } from '../state/store';
import { curBeat, tele } from '../state/telemetry';
import { scaleText, setTypingLayout, setTypingOn, typingBase, typingLayout, typingOn, typingQ, typingZ } from '../state/typingKeys';
import { openMenu, say, U } from '../state/ui';
import { followPaused, toggleFollow } from '../state/follow';
import { track } from '../ui/drag';
import { addFrameTask } from '../ui/frameLoop';
import { Icon } from '../ui/icons';
import { ChipBoundary } from '../ui/PanelBoundary';
import { KeyBadge } from './KeyBadge';
import { patternMenu } from './patternShared';
import { pianoOpen, togglePiano } from './PianoPop';
import { ChipGrid, MetroCards, SwitchRow, TypingCards } from './popupCards';
import { SongStrip } from './SongStrip';
import { PreviewLine } from './ToolbarParts';

const clampBpm = (v: number) => clamp(Math.round(v * 100) / 100, 20, 999);
const METRONOME_SOUNDS: [MetronomeSound, TranslationKey][] = [
  ['classic', 'a.tb.metroClassic'], ['wood', 'a.tb.metroWood'], ['softPulse', 'a.tb.metroSoftPulse'],
];

/** The transport's loop button (Infinite Canvas): off when a loop is set; else the section the start
 *  marker is in (marker to marker), or 4 bars from the start marker. */
function toggleInfLoop() {
  if (S.project.loop) { A.setLoop(null); return; }
  const ms = [...(S.project.markers ?? [])].sort((x, y) => x.at - y.at), at = U.start;
  const i = ms.findIndex((m, k) => m.at <= at && (ms[k + 1]?.at ?? Infinity) > at);
  const a = i >= 0 ? ms[i].at : Math.floor(at / 4) * 4, b = i >= 0 && ms[i + 1] ? ms[i + 1].at : a + 16;
  A.setLoop({ a, b });
}

/** How long the last message stays in the bar before it fades, ms. */
const SAID_MS = 6000;

export function BottomBar() {
  let inEl!: HTMLDivElement;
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
  const [tempoPop, setTempoPop] = createSignal<{ x: number; y: number } | null>(null);
  const bpmMenu = (e: MouseEvent) => {
    e.preventDefault(); e.stopPropagation();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    // the card opens upwards, above the whole bar
    const bar = (e.currentTarget as HTMLElement).closest('.inf-tpbar')!.getBoundingClientRect(), z = pageZoom();
    setTempoPop({ x: Math.max(8, Math.min(r.left, window.innerWidth - 336 * z)) / z, y: (window.innerHeight - bar.top + 6) / z });
  };
  const closeTempo = () => setTempoPop(null);
  const nudge = (d: number, e: MouseEvent) => setB(S.project.bpm + d * (e.shiftKey ? 0.1 : 1), d > 0 ? t('a.td.up') : t('a.td.down'));
  const TEMPO_PRESETS: [number, string][] = [[80, 'lo-fi'], [90, 'boom bap'], [100, ''], [110, ''], [120, 'house'], [128, 'EDM'], [140, 'trap'], [160, 'drill']];
  const tempoDial = (pos: { x: number; y: number }) => {
    const b = () => S.project.bpm;
    const hasAudio = () => S.project.clips.some(c => c.kind === 'audio');
    return (
      <Portal mount={document.body}>
        <div class="tdialback" onPointerDown={closeTempo} onContextMenu={e => { e.preventDefault(); closeTempo(); }} />
        <div class="tdial" role="dialog" aria-label={t('a.td.title')} tabindex={-1} style={{ left: pos.x + 'px', bottom: pos.y + 'px', top: 'auto' }}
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
  const flag = (on: boolean) => (on ? 'true' as const : 'false' as const);
  // FL's hint panel: what the last action did, for a few seconds, then the bar is quiet again
  const [said, setSaid] = createSignal(false);
  let saidTimer = 0;
  effect(() => {
    void U.readout;
    clearTimeout(saidTimer);
    setSaid(U.readout !== t('d.ui.ready'));
    saidTimer = window.setTimeout(() => setSaid(false), SAID_MS);
  });
  onCleanup(() => clearTimeout(saidTimer));
  const toStart = () => { const p = patMode() ? curPat() : undefined; if (p) setPatStart(p.id, 0); else A.seekSong(0); };
  const typingTip = () => (!typingOn() ? t('a.tb.typOff') : typingLayout() === 'scale' ? t('a.tb.typOnScale', { scale: scaleText(), z: noteName(typingZ()), q: noteName(typingQ()) }) : t('a.tb.typOn', { z: noteName(typingBase()), q: noteName(typingBase() + 12) })) + ' · ' + t('a.tb.pianoTip');
  return (
    <div class="inf-tpbar botbar">
      <ChipBoundary name={t('d.ui.pn.transport')}><SongStrip /></ChipBoundary>
      <div class="bbrow">
        <ChipBoundary name={t('d.ui.pn.transport')}>
          <div class="bbplay">
            <button class="bbstart" title="Back to the start" aria-label="Back to the start" onClick={toStart}>
              <svg width="12" height="12" viewBox="0 0 12 12"><path d="M1.500 1.500v9 M10.500 1.500L4 6l6.500 4.500z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" /></svg>
            </button>
            <button title={patMode() ? t('a.tb.playPat') : t('a.tb.playSong')} aria-label="Play" data-act="play" class={['bbgo', { play: U.playing || U.patPlaying }]} onClick={() => void A.togglePlay()}>
              <svg width="20" height="22" viewBox="0 0 20 22"><path d="M1.500 1.500v19L18.500 11z" fill="currentColor" /></svg>
            </button>
            <button title={t('a.tb.stopTip')} aria-label="Stop" class="bbstop" onClick={() => void A.stop(!(U.playing || U.patPlaying))}>
              <svg width="12" height="12" viewBox="0 0 12 12"><rect width="12" height="12" fill="currentColor" /></svg>
            </button>
            <button title={t('a.tb.recTip', { what: A.recFilterName() })} aria-label="Record" aria-pressed={flag(!!T().rec)} class={['bbrec rec', { armed: T().rec }]} onClick={A.toggleRec} onContextMenu={recMenu}>
              <svg width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="6.500" fill="currentColor" /></svg>
            </button>
          </div>
        </ChipBoundary>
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
            {/* the word is the tap button: tap it in time */}
            <button class={['tapbtn', { on: tapping() }]} data-tap title={t('a.tb.tapTip')} aria-label="Tap tempo" onClick={e => doTap(e)}>{tapping() ? 'tap' : 'bpm'}</button>
          </div>
        </ChipBoundary>
        <ChipBoundary name={t('d.ui.pn.transport')}><KeyBadge class="bbkey" lazy /></ChipBoundary>
        <ChipBoundary name={t('d.ui.pn.transport')}><PatSelector /></ChipBoundary>
        <div class="bbstatus">
          <ChipBoundary name={t('d.ui.pn.transport')}>
            <Show when={T().rec}><span class="recdest" title={recDest().tip}>recording to {recDest().label}</span></Show>
            <div class="inrow" title={t('a.tb.inLevel')} style={{ display: T().rec || T().monitor ? 'flex' : 'none' }}>
              <span>in</span><div class="inmeter"><div ref={inEl} /></div>
            </div>
            <Show when={U.alt}><span class="offgrid">off grid</span></Show>
            <Show when={shownPreview()} fallback={<span class={['readout', { on: said() }]} data-readout title={U.readout}>{U.readout}</span>}><PreviewLine /></Show>
          </ChipBoundary>
        </div>
        <ChipBoundary name={t('d.ui.pn.transport')}>
          <div class="bbwords">
            <button class={['bbw', { on: !!S.project.loop }]} aria-pressed={flag(!!S.project.loop)} title={S.project.loop ? 'Loop on: click to turn it off' : 'Loop the section the start marker is in, or 4 bars from it'} onClick={toggleInfLoop}>
              <Icon d="M6 7.500h10.500a3 3 0 0 1 3 3V12 M18 16.500H7.500a3 3 0 0 1-3-3V12 M9 4.500l-3 3 3 3 M15 13.500l3 3-3 3" size={16} sw={1.7} /><span>loop</span>
            </button>
            <button class={['bbw metrobtn', { on: T().metro }]} aria-pressed={flag(T().metro)} title={t('a.tb.metroTip')} onClick={() => void A.setTransportFlag('metro', !T().metro)} onContextMenu={metroMenu}>
              <Icon d="M8 19.500l2.300-15h3.400l2.300 15z M12 15l6-9" size={16} sw={1.7} /><span>click</span>
            </button>
            <button class={['bbw count', { on: T().countIn }]} aria-pressed={flag(T().countIn)} title={t('a.tb.countTip')} onClick={() => void A.setTransportFlag('countIn', !T().countIn)}>
              <Icon d="M12 6.750a6.750 6.750 0 1 0 0 13.500a6.750 6.750 0 1 0 0-13.500z M12 13.500V9.750 M9.750 3.750h4.500" size={16} sw={1.7} /><span>1 bar in</span>
            </button>
            <button class={['bbw typkb pianobtn', { on: typingOn() || pianoOpen() }]} aria-pressed={flag(typingOn() || pianoOpen())} title={typingTip()} aria-label={t('a.tb.pianoLabel')} onClick={togglePiano} onContextMenu={typingMenu}>
              <Icon d="M3.750 5.500h16.500v13H3.750z M8 5.500v7 M12 5.500v7 M16 5.500v7" size={16} sw={1.7} /><span>keys<Show when={typingOn()}><i class="typoct">{noteName(typingZ())}</i></Show></span>
            </button>
            <button class={['bbw follow', { on: U.follow && !followPaused(), paused: followPaused() }]} aria-label="Follow" aria-pressed={followPaused() ? 'mixed' : flag(U.follow)}
              title={followPaused() ? 'Follow is waiting: you moved away from the playhead. Click to catch up (F)' : U.follow ? 'Follow on: the view scrolls with the playhead (F)' : 'Follow off: the view stays where it is (F)'} onClick={toggleFollow}>
              <Icon d="M4.500 12h14 M13 6.500l5.500 5.500-5.500 5.500" size={16} sw={1.7} /><span>{followPaused() ? 'catch up' : 'follow'}</span>
            </button>
          </div>
          <div class="patsong" title={t('a.tb.patSongTip')}>
            <button class={['pat', { on: patMode() }]} aria-pressed={flag(patMode())} onClick={() => A.switchMode(true)}>pattern</button>
            <button class={['song', { on: !patMode() }]} aria-pressed={flag(!patMode())} onClick={() => A.switchMode(false)}>song</button>
          </div>
        </ChipBoundary>
      </div>
      <Show when={tempoPop()}>{pos => tempoDial(pos())}</Show>
    </div>
  );
}

/**
 * FL's pattern selector: the current pattern (number, colour, name). Click = the patterns menu
 * (pick, new, clone, rename, split, delete); wheel = previous / next; + = new pattern.
 */
function PatSelector() {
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
        <Show when={curPat()} fallback={<span class="ell">no pattern</span>}>
          {p => <span class="ell" style={{ color: p().color }}>{p().name}</span>}
        </Show>
      </button>
      <button class="patselarrow" title={t('b.ps.list')} aria-label={t('b.ps.list')}
        onClick={e => { const r = (e.currentTarget.previousElementSibling as HTMLElement).getBoundingClientRect(); patternMenu(r.left, r.bottom + 4, true); }}>
        <svg width="9" height="9" viewBox="0 0 8 8"><path d="M1 2.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.3" /></svg>
      </button>
      <button class="patselnew" title={t('b.pat.new')} onClick={() => { newPattern(); openRack(); }}><Icon d="M12 5v14 M5 12h14" size={11} /></button>
    </div>
  );
}

