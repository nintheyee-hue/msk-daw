// User preferences kept on this computer (localStorage), applied live. The theme lives in
// ui/theme.ts; audio and MIDI devices are saved by the engine.
import { createSignal } from '../lib/reactive';
import { setLang, type Lang } from '../lib/i18n';
import { getBackend } from '../api/backend';
import * as A from './actions';
import { U } from './ui';
import { setFullscreen } from './fullscreen';
import { setAssistant } from './mixAssist';

export interface Prefs {
  /** interface language */
  lang: Lang;
  /** interface zoom, 0.8–1.5 */
  uiScale: number;
  /** the zoom follows the window: worked out from the screen size and Windows scale (`autoScale`),
   *  so the studio fits laptops and 4K alike; picking a size turns it off */
  uiAuto: boolean;
  /** instrument icons on playlist clips */
  clipIcons: boolean;
  /** the Piano roll shows the song's key (when one is known): rows out of it dimmed, its own lifted,
   *  and the same on the roll's keyboard */
  rollKeyHl: boolean;
  /** the Piano roll shows the pattern's other channels as ghost notes (FL: Alt+V) */
  rollGhosts: boolean;
  /** a note can also be resized from its start (FL: "Allow resizing from left", Ctrl+Alt+Home) */
  rollLeftEdge: boolean;
  /** play notes while drawing / dragging them in the piano roll (and the rack's key lane), and presets
   *  while browsing them; lighting a Channel Rack step is silent, as in FL */
  noteAudition: boolean;
  /** autosave interval in minutes (0 = off): a saved project is saved to its file, one that
   *  was never saved gets a crash-recovery copy (app/src/recovery.rs) */
  autosaveMin: number;
  /** show the tool hint in the toolbar's hint line */
  hints: boolean;
  /** FL's CPU meter (load + underrun count) in the toolbar's output block, beside the volume; on
   *  by default. The underrun count is always in Settings → Audio. */
  cpuMeter: boolean;
  /** open the app in full screen (F11 toggles it any time) */
  startFullscreen: boolean;
  /** room between the Channel Rack's step buttons (state/pattern.ts RACK_SPACINGS) */
  rackSpacing: 'normal' | 'roomy' | 'wide';
  /** FL's Channel Rack "Auto resize: Minimum height": the rack is as tall as its channels need
   *  (floating, or alone in a bottom dock strip), up to the room there is */
  rackAutoH: boolean;
  /** each channel row shows its icon before its name (right-click the rack's title bar). Off: the
   *  name gets the icon's room — long plugin names fit — and is centred */
  rackIcons: boolean;
  /** the mix assistant: while playing, inserts covering each other get a badge on their strip */
  mixAssistant: boolean;
  /** the Ask ChatGPT button in the toolbar (F1 and Help → Ask ChatGPT work either way) */
  askButton: boolean;
  /** the toolbar clock shows minutes:seconds:centiseconds instead of bar:beat:16th (FL: click the time display) */
  clockTime: boolean;
  /** FL's "Edit patterns in > Piano roll": double-click on a playlist pattern clip that plays
   *  through one channel opens the Piano roll on that channel; off (and patterns on several
   *  channels, or none): the Channel Rack always */
  dblPatternRoll: boolean;
  /** FL's auto routing: every new channel (a sampler, a synth or plugin, a MIDI import) also lands
   *  on a mixer insert of its own — the first free one, else a new one after the last, named and
   *  coloured after the channel */
  routeFreeInsert: boolean;
  /** the keyboard at the bottom of an instrument's window (the Synth, Synkopa Instruments, a Music Box, a
   *  plugin's settings): hidden until the piano button in its title bar shows it, for every such window */
  chanKeys: boolean;
  /** how wide the Mixer's strips are (right-click the Mixer's title bar): compact leaves the
   *  strip EQ out, normal shows its curve, wide also a knob per band and filter */
  mixStrip: MixStrip;
  /** the strip EQ's editor under the selected insert's effects is open */
  mixEqOpen: boolean;
  /** Infinite: the Channel Rack's EQ box opens on its own (not with the mixer's) */
  rackEqOpen: boolean;
  /** what the Mixer's strips show (right-click the Mixer's title bar or a strip): the insert's
   *  effects as rows (off: the rack beside the strips is the one place for them, and the faders
   *  and meters take the room) */
  mixFxRows: boolean;
  /** the strip EQ on Normal and Wide strips (its curve; knobs too on Wide) */
  mixStripEq: boolean;
  /** the values under the pan and stereo knobs */
  mixKnobVals: boolean;
  /** the fader's dB readout at the foot of a strip */
  mixDbFoot: boolean;
  /** the routing cables, send dots and "M" buttons of the maximized Mixer */
  mixRouting: boolean;
  /** the Playlist's tempo lane above the ruler (Settings → Look, View → Tempo lane); off by
   *  default. A song with a tempo map shows the lane either way (lib/tempoLane tempoLaneShown) */
  tempoLane: boolean;
  /** third-party plugins drawn as a glyph of their category, or as their initials */
  pluginIcons: 'glyph' | 'letters';
}

export type MixStrip = 'compact' | 'normal' | 'wide';
export const MIX_STRIPS: MixStrip[] = ['compact', 'normal', 'wide'];

/** the interface scales offered (Settings → Look, View → Interface scale) */
export const UI_SCALES = [0.8, 0.9, 1, 1.1, 1.25, 1.5] as const;

const KEY = 'wave.prefs';
const DEFAULTS: Prefs = { lang: 'en', uiScale: 0.9, uiAuto: true, clipIcons: true, rollKeyHl: true, rollGhosts: true, rollLeftEdge: false, noteAudition: true, autosaveMin: 2, hints: true, cpuMeter: true, startFullscreen: false, rackSpacing: 'normal', rackAutoH: true, rackIcons: true, mixAssistant: true, askButton: true, clockTime: false, dblPatternRoll: false, routeFreeInsert: false, chanKeys: false, pluginIcons: 'glyph', mixStrip: 'normal', mixEqOpen: false, rackEqOpen: false, mixFxRows: true, mixStripEq: false, mixKnobVals: true, mixDbFoot: true, mixRouting: true, tempoLane: false };

/** The defaults (Settings marks what differs from them and puts a row back). */
export const PREF_DEFAULTS: Readonly<Prefs> = DEFAULTS;

function load(): Prefs {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    // Infinite: the studio opens zoomed out (90%) once after this update, even if 100% was saved;
    // a size picked after that is kept
    if (!localStorage.getItem('msk.zoom90')) { if (v.uiScale == null || v.uiScale === 1) v.uiScale = 0.9; localStorage.setItem('msk.zoom90', '1'); }
    // the fitting zoom: on for a new install and for the 90% everyone was given; a size the user
    // picked themselves stays theirs
    if (typeof v.uiAuto !== 'boolean') v.uiAuto = v.uiScale == null || v.uiScale === 0.9;
    return { ...DEFAULTS, ...v, lang: v.lang === 'pl' ? 'pl' : 'en', uiScale: (UI_SCALES as readonly number[]).includes(v.uiScale) ? v.uiScale : DEFAULTS.uiScale, rackSpacing: ['roomy', 'wide'].includes(v.rackSpacing) ? v.rackSpacing : 'normal', pluginIcons: 'glyph', mixStrip: MIX_STRIPS.includes(v.mixStrip) ? v.mixStrip : 'normal' }; } catch { return { ...DEFAULTS }; }
}

const [prefs, setPrefsSig] = createSignal<Prefs>(DEFAULTS);
export { prefs };

export function setPref<K extends keyof Prefs>(k: K, v: Prefs[K]) {
  const next = { ...prefs(), [k]: v };
  setPrefsSig(next);
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private window */ }
  applyPref(k, next);
}

export function resetPrefs() {
  setPrefsSig({ ...DEFAULTS });
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
  for (const k of Object.keys(DEFAULTS) as (keyof Prefs)[]) applyPref(k, DEFAULTS);
}

let timer: ReturnType<typeof setInterval> | null = null;

function applyPref(k: keyof Prefs, p: Prefs) {
  if (k === 'lang') setLang(p.lang);
  // off: no hint line under the menus, and no status / hint line at the bottom of the Channel
  // rack and the Piano roll either (styles.css `.nohints`)
  if (k === 'hints' && typeof document !== 'undefined') document.documentElement.classList.toggle('nohints', !p.hints);
  if (k === 'uiScale' || k === 'uiAuto') void applyScale(p.uiAuto ? autoScale() : p.uiScale);
  // switching it on (or off) in Settings shows what it does now, not only at the next start
  if (k === 'startFullscreen') void setFullscreen(p.startFullscreen);
  if (k === 'mixAssistant') void setAssistant(p.mixAssistant);
  if (k === 'autosaveMin') {
    if (timer) clearInterval(timer);
    timer = null;
    // the autosave is a recovery snapshot (recovery.rs), saved project or not: it never writes
    // over the project's own file, so the last save stays as the user made it
    if (p.autosaveMin > 0) timer = setInterval(() => {
      if (U.openingProject) return;
      void A.recoveryTick(); // also drops a stale snapshot once nothing is unsaved
    }, p.autosaveMin * 60_000);
  }
}

/** The zoom in effect and how it was applied: a webview zoom changes the window's CSS size, a CSS zoom doesn't. */
let applied = { z: 1, webview: false };
/** The window's size at 100% zoom, in CSS pixels (so Windows' own 125 % / 150 % is already in it). */
const baseSize = () => {
  const k = applied.webview ? applied.z : 1;
  return { w: (typeof innerWidth === 'number' ? innerWidth : 1600) * k, h: (typeof innerHeight === 'number' ? innerHeight : 900) * k };
};
/**
 * The zoom that fits this screen: the studio is laid out for about 1550 × 870 CSS pixels, so a
 * 1920 × 1080 screen at 100 % (the window's frame and taskbar taken off) shows it at 110 %: the
 * 10–11 px labels were hard to read at 100 %, and the layout fits at that size. A smaller window (a
 * laptop, Windows at 125–150 %) zooms out to fit, a large one (1440p, 4K at 100–150 %) zooms in
 * a little. In 5 % steps, 67 %..125 %.
 */
export function autoScale(size = baseSize()): number {
  const fit = Math.min(size.w / 1550, size.h / 870);
  return Math.round(Math.min(1.25, Math.max(0.67, fit)) * 20) / 20;
}
let refit = 0;
if (typeof window !== 'undefined') window.addEventListener('resize', () => {
  if (!prefs().uiAuto) return;
  clearTimeout(refit);
  refit = window.setTimeout(() => { const z = autoScale(); if (Math.abs(z - applied.z) >= 0.05) void applyScale(z); }, 300);
});

async function applyScale(z: number) {
  // the webview's own zoom keeps text crisp; a browser (or a refusing webview) falls back to CSS zoom.
  // The saved scale is applied at startup, before the backend is up: wait for it (be() would throw
  // and the scale silently stayed at 100% on every launch).
  const b = await getBackend();
  if (await b.win?.setZoom(z) === true) { applied = { z, webview: true }; return; }
  applied = { z, webview: false };
  // CSS zoom. 100vh is measured before the zoom, so the app would be z times the window's
  // height and its bottom (the mixer) cut off: --ui-zoom lets the layout divide it back out.
  const st = document.documentElement.style as CSSStyleDeclaration & { zoom: string };
  st.zoom = z === 1 ? '' : String(z);
  if (z === 1) st.removeProperty('--ui-zoom'); else st.setProperty('--ui-zoom', String(z));
}

/** Load and apply saved preferences. Call once at startup. */
export function initPrefs() {
  const p = load();
  setPrefsSig(p);
  setLang(p.lang);
  // full screen needs the window (the backend): main.tsx applies it once that is up
  for (const k of Object.keys(p) as (keyof Prefs)[]) if (k !== 'startFullscreen' && k !== 'uiAuto' && p[k] !== DEFAULTS[k]) applyPref(k, p);
  // the fitting zoom is worked out from this window, every start
  if (p.uiAuto) applyPref('uiAuto', p);
  // autosave is a timer, not a value: it must start at the default interval too (it never ran
  // until the setting was changed once)
  if (p.autosaveMin === DEFAULTS.autosaveMin) applyPref('autosaveMin', p);
}
