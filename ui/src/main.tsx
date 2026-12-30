import '@fontsource-variable/geist';
import { installNativeFeel } from './lib/nativeFeel';
import '@fontsource-variable/geist-mono';
import './styles.css';
import './infinite.css';
import './layers.css';
import './bars.css';
import { render } from '@solidjs/web';
import { getBackend } from './api/backend';
import { setPointerLock, setPointerWarp } from './ui/drag';
import { install, onStateEvent } from './state/edit';
import { S, setS } from './state/store';
import { openRack } from './state/pattern';
import { startTelemetry } from './state/telemetry';
import { restoreRecFilter } from './state/actions';
import './state/recFeedback';
import './state/patternFollow';
import { say, setU } from './state/ui';
import { watchAudio } from './state/audioWatch';
import { App } from './App';
import { DetachedApp } from './views/Detached';
import { DETACHED, DETACHED_ARG, DETACHED_TITLE, closeThisWindow, postWin, type DetachedKind } from './lib/detached';
import { topFloating, win as chanWinOpen } from './state/winOrder';
import { cancelCcLearn, ccLearning, startCcLearn } from './state/ccLearn';
import { openFxPicker } from './views/FxPicker';
import { toggleChannelWindow } from './views/ChannelWindow';
import { TOOLS } from './views/Toolbar';
import { t as tl } from './lib/i18n';
import { startWindowSync } from './state/windowSync';
import { startLayers } from './state/layers';
import { closeRack, closeRoll, openRoll, routeSelectedChannels } from './state/pattern';
import { watch, createDetachedRoot } from './lib/reactive';
import { typingIn } from './lib/keys';
import { modalOwnsKey, modalOpen } from './ui/modal';
import { closeMenu, U } from './state/ui';
import * as A from './state/actions';
import { AppBoundary } from './ui/PanelBoundary';
import { initTheme } from './ui/theme';
import { initPrefs, prefs } from './state/prefs';
import { setFullscreen, watchFullscreen } from './state/fullscreen';
import { initUpdates, offerWelcome } from './state/updates';
import { t } from './lib/i18n';
import { loadStdLib } from './state/library';
import { offerRecovery, projectOpen } from './state/actions';
import { restoreSession } from './state/auth';

import { installSelectPopups } from './ui/SelectPopup';
import { install as installModals } from './ui/modal';

initTheme();
installNativeFeel();
installSelectPopups();
installModals();
initPrefs();
if (import.meta.env.VITE_PERF) void import('./perfHook'); // perf harness only; compiled out otherwise

/** The start-up screen in index.html: what the app is doing, and when it is ready (or failed). */
const splash = (window as unknown as { __mskSplash?: { stage(s: string): void; ready(): void; fail(): void } }).__mskSplash;

async function boot() {
  restoreSession(); // MSK accounts: the saved session is checked while the studio loads
  splash?.stage('Starting the audio engine');
  const be = await getBackend();
  // a drag that hid the pointer puts it back on the control's grip (a fader's cap, an EQ point)
  if (be.win?.setCursor) setPointerWarp((x, y) => void be.win!.setCursor!(x, y));
  // the desktop app on Linux (WebKitGTK): dragging a knob has frozen the app there, and the
  // pointer lock is the one thing those drags do that no other drag does. Drags run unlocked
  // (the pointer shows and moves) until the lock is known to be safe there
  if (be.win && /Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent)) setPointerLock(false);
  watchFullscreen();
  if (prefs().startFullscreen) void setFullscreen(true);
  splash?.stage('Loading your project');
  const [catalog, state] = await Promise.all([be.fxCatalog(), be.getState()]);
  setS('catalog', catalog);
  install(state); // also arms the CC bindings the project boots with
  await be.on('state', onStateEvent);
  startWindowSync();
  await restoreRecFilter();
  await startTelemetry();
  void watchAudio(() => be.audioGetConfig(), cb => be.on('audio-status', cb), say)
    .catch(e => console.error('[wave] audio status', e));
  // the standard library's file list, so the first "add channel" menu already offers it
  void loadStdLib();
  // initial selection like the prototype: the Vocal insert with its compressor
  const voc = S.project.inserts.find(m => m.fx.length > 1) ?? S.project.inserts[1] ?? S.project.inserts[0];
  if (voc) setU({ mixSel: voc.id, fxSel: voc.fx[1]?.id ?? voc.fx[0]?.id ?? null });
  const p = S.project.patterns[0];
  setU('cur', p ? { kind: 'pat', ref: p.id, clipId: null } : S.project.sources[0] ? { kind: 'audio', ref: S.project.sources[0].id, clipId: null } : null);
  setU('playing', S.transport.playing);
  splash?.stage('Building the studio');
  startLayers(); // the screens as a stack of sheets, as it was left
  const root = document.getElementById('root')!;
  root.replaceChildren();
  // the last guard: a render failure no panel caught shows a full-window message (retry, reload)
  // instead of a frozen window
  render(() => <AppBoundary><App /></AppBoundary>, root);
  // nothing on the playlist yet: start on the Channel Rack, where a beat begins (FL)
  // (Layers starts on its stack: every screen is in sight there)
  if (!U.layers && !S.project.clips.length && S.project.patterns.length) openRack();
  splash?.ready();
  const updatesReady = initUpdates(); // version, "What's new" after an update, the first automatic check
  let offerStartupRecovery = true;
  let projectOpens = Promise.resolve();
  const openRequestedProjects = () => {
    projectOpens = projectOpens.then(async () => {
      const paths = await be.takeProjectOpenRequests();
      for (const path of paths) await projectOpen(path);
      // once, after the launch's own project opened (Explorer double-click after a crash too):
      // a restore replaces it only through the question, which names it, and guardUnsaved
      if (offerStartupRecovery) {
        offerStartupRecovery = false;
        await offerRecovery();
      }
    }).catch(e => console.error('[wave] project open request:', e));
  };
  await be.on('project-open-requested', openRequestedProjects);
  openRequestedProjects(); // also catch launches received while the webview was starting
  // the first start of a fresh install offers the demo project, unless it began with the user's own file
  void Promise.all([updatesReady, projectOpens]).then(() => offerWelcome(!S.path && !S.dirty));
}

/**
 * A detached window (FL's *Detached*: the Mixer in its own OS window). It loads the project and
 * follows the engine's events like the main window, but runs none of the main window's start-up
 * (recovery, project opening, updates, welcome) and shows only its panel.
 */
async function bootDetached(kind: DetachedKind) {
  const be = await getBackend();
  if (be.win?.setCursor) setPointerWarp((x, y) => void be.win!.setCursor!(x, y));
  const [catalog, state] = await Promise.all([be.fxCatalog(), be.getState()]);
  setS('catalog', catalog);
  install(state);
  await be.on('state', onStateEvent);
  await startTelemetry();
  setU('playing', S.transport.playing);
  const p = S.project.patterns[0];
  if (p) setU({ pat: p.id, cur: { kind: 'pat', ref: p.id, clipId: null } });
  if (kind === 'mixer') {
    const voc = S.project.inserts[1] ?? S.project.inserts[0];
    if (voc) setU({ mixSel: voc.id, fxSel: voc.fx[0]?.id ?? null, mixView: true });
  }
  startWindowSync(); // the main window answers with its current pattern, channel and insert
  await restoreRecFilter();
  startCcLearn();
  void loadStdLib();
  void be.globalMidiMaps().then(m => setS('globalMaps', m)).catch(() => {});
  void watchAudio(() => be.audioGetConfig(), cb => be.on('audio-status', cb), say).catch(e => console.error('[wave] audio status', e));
  document.title = DETACHED_TITLE[kind];
  window.addEventListener('keydown', detachedKey);
  window.addEventListener('keyup', e => { passKey(e, false); if (e.code === 'Space' && (e.target as HTMLElement | null)?.tagName === 'BUTTON' && !modalOpen()) e.preventDefault(); });
  const root = document.getElementById('root')!;
  root.replaceChildren();
  render(() => <AppBoundary><DetachedApp kind={kind} /></AppBoundary>, root);
  if (kind === 'rack') openRack();
  if (kind === 'roll') openRoll();
  if (kind === 'chan' && DETACHED_ARG) toggleChannelWindow(+DETACHED_ARG, true);
  if (kind === 'editor' && DETACHED_ARG) {
    const [k, id] = DETACHED_ARG.split('-');
    if ((k === 'clip' || k === 'channel') && id) A.openSampleEditor({ kind: k, id: +id });
  }
  // the panel's own close button closes its OS window (FL: closing a detached window)
  const shown = kind === 'rack' ? () => !!U.rackWin : kind === 'roll' ? () => !!U.rollWin
    : kind === 'chan' || kind === 'editor' ? () => !!chanWinOpen() || !!U.editor : null;
  if (shown) {
    if (!shown()) { void closeThisWindow(); return; } // the channel or clip is gone
    createDetachedRoot(() => watch(shown, open => { if (!open) void closeThisWindow(); }, { defer: true }));
  }
  if (kind === 'chan' || kind === 'editor') {
    createDetachedRoot(() => watch(() => {
      const ed = U.editor, w = chanWinOpen();
      const id = ed?.kind === 'channel' ? ed.id : w?.id;
      const name = id != null ? S.project.channels?.find(c => c.id === id)?.name : undefined;
      return name ? name + ' — Infinite Audios' : DETACHED_TITLE[kind];
    }, title => { document.title = title; be.setTitle(title); }));
  }
  splash?.ready();
}

/** The keys a detached window answers itself (the main window has the rest): play / stop, undo, save, metronome, panic. */
function detachedKey(e: KeyboardEvent) {
  if (e.defaultPrevented || modalOwnsKey(e)) return;
  if (typingIn(e.target as HTMLElement)) return;
  const k = e.key.toLowerCase(), m = e.ctrlKey || e.metaKey;
  if (e.code === 'Space' && !m && !e.altKey) {
    e.preventDefault();
    const ae = document.activeElement as HTMLElement | null;
    if (ae && /^(BUTTON|SELECT|INPUT)$/.test(ae.tagName)) { const w = ae.closest<HTMLElement>('.win'); if (w) w.focus({ preventScroll: true }); else ae.blur(); }
    if (!e.repeat) void A.togglePlay();
    return;
  }
  if (e.key === 'Alt') { e.preventDefault(); if (!U.alt) setU('alt', true); }
  if (e.key === 'Escape') {
    if (U.menu) { closeMenu(); return; }
    if (ccLearning()) { cancelCcLearn(); return; }
    // the window in front closes, as in the main window
    const top = topFloating();
    if (top?.kind === 'plug') { e.preventDefault(); A.closePlug(top.id!); return; }
    if (top?.kind === 'editor' && DETACHED !== 'editor' && DETACHED !== 'chan') { e.preventDefault(); A.closeEditor(); return; }
  }
  if (DETACHED === 'mixer') {
    if (e.key === 'F9' && !m && !e.altKey) { e.preventDefault(); if (e.shiftKey) { if (U.fxPicker) setU('fxPicker', null); else openFxPicker(U.mixSel); } else void closeThisWindow(); return; }
    if (m && !e.altKey && e.code === 'KeyL') { e.preventDefault(); routeSelectedChannels(U.mixSel, e.shiftKey); return; }
  }
  if (m && !e.altKey && k === 'z') { e.preventDefault(); void (e.shiftKey ? A.redo() : A.undo()); return; }
  if (m && !e.altKey && k === 'y') { e.preventDefault(); void A.redo(); return; }
  if (m && !e.altKey && k === 's') { e.preventDefault(); void A.projectSave(e.shiftKey); return; }
  if (m && !e.shiftKey && !e.altKey && e.code === 'KeyH') { e.preventDefault(); void (U.playing || U.patPlaying ? A.stop().then(() => A.silence()) : A.silence()); return; }
  if (m && !e.shiftKey && !e.altKey && k === 'm') { e.preventDefault(); void A.setTransportFlag('metro', !S.transport.metro); return; }
  if (DETACHED === 'playlist') {
    // the Playlist's own keys (the main window's, while you work in this one)
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); void (U.autoSel?.idx.length ? A.deleteAutoPoints() : A.delIds([...U.sel])); return; }
    if (m && !e.altKey && !e.shiftKey) {
      if (k === 'a') { e.preventDefault(); A.selectAll(); return; }
      if (k === 'b') { e.preventDefault(); void A.duplicate(); return; }
      if (k === 'c') { e.preventDefault(); void A.copy(); return; }
      if (k === 'x') { e.preventDefault(); void A.cut(); return; }
      if (k === 'v') { e.preventDefault(); void A.paste(); return; }
      if (k === 'd') { e.preventDefault(); setU('sel', []); return; }
    }
    if (e.altKey && !m && e.code === 'KeyM') { e.preventDefault(); void A.toggleMuteSel(); return; }
    if (e.key === 'Escape') { setU('sel', []); return; }
    if (!m && !e.altKey && !e.shiftKey) {
      const tool = TOOLS.find(x => x[1].toLowerCase() === k);
      if (tool) { setU('tool', tool[0]); say(tl('a.app.tool', { name: tl(tool[2]) })); return; }
    }
  }
  if (e.key === 'F7' && DETACHED === 'roll') { e.preventDefault(); closeRoll(); return; }
  if (e.key === 'F6' && DETACHED === 'rack') { e.preventDefault(); closeRack(); return; }
  passKey(e, true);
}

/**
 * A key this window has no use for goes to the main one, which has the rest: the typing keyboard, the
 * other screens (F5 to F9), record, the settings. Not what edits the Playlist's selection there: Delete
 * pressed over a Mixer on one monitor must not remove clips on the other.
 */
function passKey(e: KeyboardEvent, down: boolean) {
  if (!down && e.key === 'Alt') setU('alt', false);
  if (e.repeat || typingIn(e.target as HTMLElement) || modalOpen()) return;
  const m = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (e.key === 'Escape' || e.key === 'Delete' || e.key === 'Backspace' || e.key === 'Enter' || e.key === 'Tab' || e.code === 'Space' || e.key.startsWith('Arrow') || e.key === 'Alt' || e.key === 'Shift' || e.key === 'Control') return;
  if ((m && !e.altKey && 'abdcxv'.includes(k)) || (e.altKey && !m && e.code === 'KeyM')) return;
  if (down) e.preventDefault();
  postWin({ t: 'key', code: e.code, key: e.key, down, shift: e.shiftKey, ctrl: m, alt: e.altKey });
}

(DETACHED ? bootDetached(DETACHED) : boot()).catch(e => {
  console.error(e);
  splash?.fail();
  const pre = document.createElement('pre');
  pre.style.cssText = 'color:#e8607a;padding:20px;font:12px "Infinite Text", "Fira Sans", sans-serif';
  pre.textContent = t('startup.failed', { error: String(e?.stack ?? e) });
  document.getElementById('root')!.replaceChildren(pre);
});
