import { isFullscreen, setFullscreen, toggleFullscreen } from '../state/fullscreen';
import { heaviestChan } from '../state/cpuReadout';
import { openVocalSuite } from './VocalSuite';
import { rackFloating, rollFloating, toggleRackShown, toggleRollShown } from '../state/pattern';
import { APP_GLYPH as G } from '../ui/menuIcons';
import { drafts, forgetRecent, recent, recentLabels, refreshRecent, templates } from '../state/recent';
import { samePath } from '../lib/paths';
import { lang, t, type TranslationKey } from '../lib/i18n';
import { setTypingOn, typingOn } from '../state/typingKeys';
import { prefs, setPref, UI_SCALES } from '../state/prefs';
import { tempoLaneMenuItem } from '../state/tempoLaneView';
import { createMemo, For, Show } from 'solid-js';
import { focusName } from './crumb';
import { trackViewOf } from './TrackView';
import { createSignal, onCleanup, onMount, watch } from '../lib/reactive';
import { be } from '../api/backend';
import { notify } from '../state/notice';
import { baseName, clamp, fmtPos } from '../lib/format';
import { compiledSig } from '../lib/signatures';

/** Bar numbers follow the song's meters. */
const sigs = createMemo(() => compiledSig(S.project.sigPoints));
import * as A from '../state/actions';
import * as MK from '../state/markers';
import { S } from '../state/store';
import { tele } from '../state/telemetry';
import { closeMenu, openMenu, openRename, say, setU, U, type MenuItem, type Tool } from '../state/ui';
import { toggleFollow } from '../state/follow';
import { anyTucked } from '../state/winOrder';
import { toggleMixer, toggleMixView } from '../state/mixView';
import { sheetName, toggleLayers, toggleSheetFull } from '../state/layers';
import { consoleLayout, detachPane, dockMenu, resetLayout } from '../state/docking';
import { detachWindow } from '../state/windowSync';
import { accentHex } from '../ui/theme';
import { toggleSongMap } from './SongMap';
import { toggleFlow } from './SignalFlow';
import { openStart, startShown } from './StartScreen';
import { DnaLine } from './SessionDna';
import { openSmartSession } from './SmartSession';
import { otherSideOpen, toggleOtherSide } from './otherSide/OtherSide';
import { heldLabel, midiFlash, midiHeld, midiStatus } from '../state/midi';
import { addFrameTask } from '../ui/frameLoop';
import { Icon, WIN_ICON } from '../ui/icons';
import { knobDown } from '../ui/Knob';
import { plBg } from '../state/plBg';
import { openPlBgPanel } from './PlBgPanel';
import { openProducer } from './ProducerPanel';
import { openMixDoctor } from './MixDoctorPanel';
import { UpdateChip } from './Updates';
import { setCommandMenus, setPaletteOpen } from './Palette';
import { MissingChip } from './MissingAudio';
import { VOL_UNITY } from '../api/types';
import { volText } from '../lib/format';
import { loadProgramVolume, programVolume, setProgramVolume } from '../state/programVolume';
import { resetMasterClip } from '../state/masterClip';
import { cpuBand, cpuText, resetUnderruns, underrunFlash, underruns } from '../state/underruns';
import { audioStatus, openAudioSettings } from '../state/audioWatch';
import { authUser, signOut } from '../state/auth';
import { Portal } from '@solidjs/web';
import { AppMenu, type AppMenus } from './AppMenu';
import { BottomBar } from './BottomBar';
import { detachScreen, ScreenPics } from './ScreenPics';
import { pageZoom } from '../lib/pageZoom';
import { ChipBoundary, DialogBoundary } from '../ui/PanelBoundary';
import { modal } from '../ui/modal';

export const TOOLS: [Tool, string, TranslationKey][] = [
  ['draw', 'P', 'a.tb.toolDraw'], ['paint', 'B', 'a.tb.toolPaint'], ['erase', 'D', 'a.tb.toolErase'], ['mute', 'T', 'a.tb.toolMute'], ['slip', 'S', 'a.tb.toolSlip'], ['slice', 'C', 'a.tb.toolSlice'], ['select', 'E', 'a.tb.toolSelect'],
];
export const TOOL_HINT: Record<Tool, TranslationKey> = { draw: 'a.tb.hint_draw', paint: 'a.tb.hint_paint', erase: 'a.tb.hint_erase', mute: 'a.tb.hint_mute', slip: 'a.tb.hint_slip', slice: 'a.tb.hint_slice', select: 'a.tb.hint_select' };

const detachVault = () => detachWindow('vault', undefined, () => setU('pickOpen', false));

function vaultMenu(e: MouseEvent) {
  e.preventDefault(); e.stopPropagation();
  openMenu(e.clientX, e.clientY, [{ t: 'title', label: 'Sound Vault' }, { t: 'item', label: 'Detach (own window)', title: 'Open the Sound Vault in its own window: drag it onto another monitor (FL Studio: Detached)', act: detachVault }], 90);
}

export function Toolbar() {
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
  // The mark and the song on the left, the screens in the middle, the sound and everything else on the right.
  // Each part sits behind its own error boundary: a failed part says so in its place; the others,
  // the window buttons (outside every part) and the drag areas keep working.
  return (
    <div class={['topbar', { native: !!win }]} onMouseDown={dragDown}>
      <div class="tpleft" data-drag>
        <ChipBoundary name={t('d.ui.pn.menus')}>
          <MenuBar />
          <div class="tpproj" data-drag>
            <b data-drag title={(S.path ?? t('a.tb.unsavedProj')) + (S.dirty ? t('a.tb.unsavedChanges') : '')}>{S.path ? baseName(S.path) : t('a.tb.untitled')}<Show when={S.dirty}><span data-drag class="dirty">•</span></Show></b>
            <DnaLine />
          </div>
          {/* where you are, once you are inside something: a section, a track of its own */}
          <Show when={focusName() || trackViewOf() != null}>
            <span class="tpcrumb" data-drag>
              <Show when={focusName()}>{n => <span>{n()}</span>}</Show>
              <Show when={trackViewOf() != null && S.project.tracks[trackViewOf()!]}>{tr => <b>{tr().name}</b>}</Show>
            </span>
          </Show>
        </ChipBoundary>
      </div>
      <div class="tpscreens" data-drag><ChipBoundary name={t('d.ui.pn.panels')}><ScreenPics /></ChipBoundary></div>
      {/* everything that plays is the bar along the bottom of the window */}
      <Portal mount={document.body}><BottomBar /></Portal>
      <div class="tpright" data-drag>
        <ChipBoundary name={t('d.ui.pn.panels')}>
          <FreezeTip />
          <MissingChip />
          <UpdateChip />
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
          <MainVolume />
          <button type="button" class="tpword tpsmart" title="Smart Session: set the song up for vocals, a beat or a podcast in one click" onClick={openSmartSession}>smart session</button>
          <button type="button" class={['tpword', { on: otherSideOpen() }]} aria-pressed={otherSideOpen() ? 'true' : 'false'} title="The other side: whole new ways to work on this song (Esc goes back)" onClick={toggleOtherSide}>∞ other side</button>
          <InfCpu />
          <Show when={wins()}>
            <button class={['tpicon winsbtn', { on: !anyTucked() }]} onClick={() => (anyTucked() ? A.showPlugs() : A.playlistFront())}
              title={anyTucked() ? t('a.tb.showWins', { n: wins() }) : t('a.tb.hideWins')} aria-label={t('a.tb.windows', { n: wins() })}>
              <Icon d="M4 8h12v11H4z M8 8V4h12v11h-4" size={16} sw={1.6} /><span class="cnt">{wins()}</span>
            </button>
          </Show>
          <button class={['tpicon', { on: U.pickOpen }]} onClick={() => setU('pickOpen', !U.pickOpen)} onContextMenu={vaultMenu} title={t('a.tb.browserTip')} aria-label={t('a.mn.browser')} aria-pressed={U.pickOpen ? 'true' : 'false'}>
            <Icon d="M4 5h16v14H4z M10 5v14" size={16} sw={1.6} />
          </button>
          <button class="tpicon tpfull" disabled={!U.layers || !U.sheets.length} onClick={toggleSheetFull} aria-label="Full screen"
            title={!U.layers ? 'Full screen for a screen needs Layers (∞ → Studio)' : !U.sheets.length ? 'Open a screen first: this gives it the whole window' : 'Give ' + sheetName(U.sheets[0]) + ' the whole window (Shift+F11)'}>
            <Icon d={WIN_ICON.full} size={16} sw={1.6} />
          </button>
        </ChipBoundary>
      </div>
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
function MenuBar() {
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
  const menus: AppMenus = [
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
      ...(authUser() ? [{ t: 'item', label: t('d.login.signOut', { name: authUser()!.name }), act: () => void signOut() } as MenuItem] : []),
      ...(win ? [{ t: 'item', label: t('a.mb.exit'), glyph: G.exit, kbd: 'Alt+F4', act: () => void win.close() } as MenuItem] : []),
    ]],
    ['a.mn.view', () => [
      { t: 'sec', label: 'sound card, plugins, midi' },
      { t: 'item', label: t('a.mb.settings'), glyph: G.settings, kbd: 'F10', act: () => setU('settings', true) },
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
        { t: 'item', label: 'Song map (sections as tiles)', act: () => { setU('plHidden', false); toggleSongMap(); } },
        { t: 'item', label: 'Opening screen', act: openStart },
        { t: 'item', label: 'Open the demo song (sections like the drawings)', act: () => void A.projectNew(true) },
        { t: 'item', label: 'Signal flow (tracks → inserts → Master)', act: () => { setU('plHidden', false); toggleFlow(); } },
        { t: 'item', label: 'Vocal Suite (one-knob vocal chain)', act: () => openVocalSuite() },
        ...(U.layers ? [] : [{ t: 'item', label: t('a.mn.layoutReset'), title: t('a.mn.layoutResetTip'), act: resetLayout }] as MenuItem[]),
      ] },
      { t: 'sub', label: 'Detach (own window)', glyph: G.windows, items: [
        { t: 'item', label: t('a.mn.playlist'), act: () => detachScreen('playlist') },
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
      { t: 'item', label: t('a.mb.follow'), kbd: 'F', checked: U.follow, act: toggleFollow },
      tempoLaneMenuItem(),
      { t: 'item', label: t('a.mn.zoomIn'), glyph: G.zoomIn, kbd: 'Ctrl+=', act: () => A.zoomAt(1.25) },
      { t: 'item', label: t('a.mn.zoomOut'), glyph: G.zoomOut, kbd: 'Ctrl+−', act: () => A.zoomAt(0.8) },
      // board 1: one panel for the picture (fade, blur, fill / fit, keep while recording)
      { t: 'item', label: t('d.plbg.menu'), checked: !!plBg(), act: () => { const r = document.querySelector('.plbody')?.getBoundingClientRect(); setTimeout(() => openPlBgPanel(r ? r.right - 270 : innerWidth / 2 - 130, r ? r.top + 12 : 120), 0); } },
      { t: 'sec', label: t('a.mb.screen') },
      { t: 'item', label: 'Fill the window', title: 'The open screen over the whole window, with only the bar along the bottom (Esc leaves)', kbd: 'Shift+F11', checked: U.sheetFull, disabled: !U.layers || (!U.sheets.length && !U.sheetFull), act: toggleSheetFull },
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
      { t: 'item', label: 'How to use Infinite Audios', glyph: G.docs, act: () => void be().openDocs().catch(err => notify(String(err))) },
    ]],
  ];
  setCommandMenus(menus);
  const openIt = (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect(), z = pageZoom();
    closeMenu();
    openMenu(r.left / z, ((document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? r.bottom) + 1) / z, [{ t: 'el', el: () => <AppMenu menus={menus} allRecent={recentItems} developer={() => void be().openInstagram().catch(err => notify(String(err)))} /> }], 420, 'appmenu2');
  };
  return (
    <button type="button" class="inf-mark" title="Menu: Project, Studio, Edit, Guide" aria-label="Menu" aria-haspopup="menu"
      /* the opening screen is its own start: the menu waits until a choice (or Esc) closes it */
      disabled={startShown()} onClick={openIt}>
      <svg width="30" height="16" viewBox="0 0 30 16" aria-hidden="true"><path d="M15 8c-2.6-3.6-4.6-5.4-7.2-5.4a5.4 5.4 0 0 0 0 10.8c2.6 0 4.6-1.8 7.2-5.4s4.6-5.4 7.2-5.4a5.4 5.4 0 0 1 0 10.8c-2.6 0-4.6-1.8-7.2-5.4z" fill="none" stroke={accentHex()} stroke-width="1.5" /></svg>
    </button>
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
    ['Give the open screen the whole window', 'Shift+F11'],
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
    [t('a.sc.rollMore'), 'T · C · Z · Y · N · K'],
    [t('a.sc.89'), 'Shift + ↑ ↓ · Ctrl + ↑ ↓'],
    [t('a.sc.90'), 'Ctrl+B'],
    [t('a.sc.91'), 'Ctrl+C · X · V'],
    [t('a.sc.112'), t('a.sc.113')],
    [t('a.sc.178'), t('a.sc.179')],
    [t('a.sc.180'), t('a.sc.181')],
    [t('a.sc.98'), t('a.sc.29')],
    [t('a.sc.182'), t('a.sc.183')],
    [t('a.sc.rollTools'), 'Alt + S · L · F · Y · K · R · X'],
    [t('a.sc.rollTime'), t('a.sc.rollTimeKeys')],
    [t('a.sc.rollSpace'), 'Ctrl + Insert · Ctrl + Delete'],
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
      <span class="tpfreeze" title="The engine is close to its limit and may crackle. Freezing renders a channel to audio and puts its plugin to sleep.">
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
  return <span class={['tpcpu', { hot: pct() >= 85 }]} title="How much of each audio buffer the engine uses (near 100 % it crackles: raise the buffer in Settings → Sound card)" onClick={openAudioSettings}>cpu {pct()}%</span>;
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
