// Colour tokens. CSS reads the same names as variables (styles.css, `:root` / `[data-theme=light]`);
// canvas code reads them from `T`, which is mutated in place when the theme changes. Cached
// canvas layers include `theme.epoch` in their key (frameLoop `Layer`), so they re-render.
import { createSignal } from '../lib/reactive';
import { t } from '../lib/i18n';
import type { TranslationKey } from '../lib/i18n';

export interface Tokens {
  // surfaces
  bg0: string; bg1: string; bg2: string; bg3: string; bg4: string; bg5: string; bg6: string; bg7: string;
  line: string; line2: string; line3: string;
  // text
  fg: string; fgHi: string; fg2: string; fg3: string; fg4: string; fg5: string; fg6: string;
  // accents
  blue: string; blueHi: string; green: string; amber: string; pan: string; red: string; onBg: string;
  // plots (effect windows, editors)
  viz: string; vizPanel: string; vizGrid: string; vizGrid2: string; vizAxis: string; vizLabel: string;
  /** main curve / ink on plots */
  ink: string;
  /** "before" signal (spectrum pre, input pitch, input level) */
  pre: string;
  /** "after" signal (spectrum post, corrected pitch, output) */
  post: string;
  playhead: string;
  /** text drawn on a saturated fill */
  onFill: string;
  /** playlist */
  grid: string; gridBar: string; gridBeat: string; laneAlt: string; rulerBg: string; rulerText: string; clipBody: string;
  shade: string;
  /** piano keys (pitch views) */
  keyW: string; keyB: string; keyWText: string; keyBText: string;
  /** text on a band/accent-coloured handle */
  onBand: string;
  /** a light-tinted accent fill strength multiplier (light needs a bit more) */
  tint: number;
  /** playlist clips: body/header mixes of the clip colour with a base, ink for notes/waveforms */
  clipBase: string; clipBodyPct: number; clipHeadPct: number; clipHeadSelPct: number; clipHeadSelTo: string;
  clipInkTo: string; clipInkPct: number; clipText: string; clipTextSel: string; laneArm: string; gridShade: string;
}

export const DARK: Tokens = {
  // three clear elevations: the grid well (bg2), panels (bg3–bg5), raised items (bg6–bg7), 1px lines between
  bg0: '#0d0f13', bg1: '#111318', bg2: '#13161c', bg3: '#191c23', bg4: '#1a1e26', bg5: '#1c2028', bg6: '#242a34', bg7: '#2a303b',
  line: '#2a303b', line2: '#343b47', line3: '#3c4452',
  fg: '#dde1e8', fgHi: '#f4f6f9', fg2: '#c0c6cf', fg3: '#a8b0bb', fg4: '#98a1ae', fg5: '#808a99', fg6: '#687282',
  blue: '#4f8ef7', blueHi: '#8fb6ff', green: '#4ec08a', amber: '#e0a44a', pan: '#b18cf5', red: '#e05263', onBg: '#2c3a52',
  viz: '#0f1115', vizPanel: '#13161b', vizGrid: '#1a1e25', vizGrid2: '#242a33', vizAxis: '#303743', vizLabel: '#566070',
  ink: '#f4f6f9', pre: '#a8b0bb', post: '#8fb6ff', playhead: '#eef1f5', onFill: '#0b1220',
  grid: '#13161c', gridBar: '#2b323d', gridBeat: '#1d222a', laneAlt: '#16191f', rulerBg: '#191c23', rulerText: '#8d96a3', clipBody: '#12151a',
  shade: 'rgba(0,0,0,.55)',
  keyW: '#9aa1ad', keyB: '#1d2128', keyWText: '#1a1e24', keyBText: '#e6e9ee', onBand: '#0b1220', tint: 1,
  clipBase: '#12151a', clipBodyPct: 18, clipHeadPct: 50, clipHeadSelPct: 75, clipHeadSelTo: '#ffffff',
  clipInkTo: '#ffffff', clipInkPct: 85, clipText: '#f4f6f9', clipTextSel: '#0b1220', laneArm: '#1d161c', gridShade: 'rgba(255,255,255,.035)',
};

export const LIGHT: Tokens = {
  bg0: '#d9dde3', bg1: '#eef0f3', bg2: '#f6f7f9', bg3: '#f1f3f5', bg4: '#f7f8fa', bg5: '#e9ecf0', bg6: '#e2e6eb', bg7: '#ffffff',
  line: '#d3d8df', line2: '#c6ccd4', line3: '#bfc6cf',
  fg: '#2a3038', fgHi: '#0f1318', fg2: '#3c444f', fg3: '#525b67', fg4: '#69727e', fg5: '#858d98', fg6: '#9aa1ab',
  blue: '#2563d9', blueHi: '#1f56c2', green: '#1f9461', amber: '#b9770f', pan: '#7446d6', red: '#cf2f45', onBg: '#d6e3fb',
  viz: '#fbfcfd', vizPanel: '#f3f5f8', vizGrid: '#eceff3', vizGrid2: '#dfe3e9', vizAxis: '#c9cfd7', vizLabel: '#8a929d',
  ink: '#151a21', pre: '#7f8894', post: '#2563d9', playhead: '#11161c', onFill: '#ffffff',
  grid: '#f6f7f9', gridBar: '#cfd5dc', gridBeat: '#e3e7ec', laneAlt: '#eff1f4', rulerBg: '#eceff3', rulerText: '#5d6672', clipBody: '#ffffff',
  shade: 'rgba(255,255,255,.62)',
  keyW: '#eceff3', keyB: '#3a4049', keyWText: '#1a1e24', keyBText: '#eef1f4', onBand: '#0b1220', tint: 1.4,
  clipBase: '#ffffff', clipBodyPct: 16, clipHeadPct: 62, clipHeadSelPct: 100, clipHeadSelTo: '#000000',
  clipInkTo: '#000000', clipInkPct: 78, clipText: '#0f1318', clipTextSel: '#ffffff', laneArm: '#f7eef1', gridShade: 'rgba(0,0,0,.045)',
};

// ---- extra themes: generated from a hue/saturation for surfaces and an accent ----
function hsl(h: number, sat: number, l: number): string {
  const s = sat / 100, L = l / 100, k = (n: number) => (n + h / 30) % 12, a = s * Math.min(L, 1 - L);
  const f = (n: number) => Math.round(255 * (L - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)))).toString(16).padStart(2, '0');
  return '#' + f(0) + f(8) + f(4);
}

/** Extra CSS variables that are not canvas tokens. */
type Css = Record<string, string>;
export interface ThemeDef { id: string; name: string; light: boolean; t: Tokens; css: Css; swatch: [string, string, string] }

function darkTheme(id: string, name: string, h: number, s: number, accent: [string, string], o: { lift?: number; fgS?: number; warm?: [string, string, string] } = {}): ThemeDef {
  const d = o.lift ?? 0, L = (l: number) => hsl(h, s, Math.max(0, l + d)), F = (l: number) => hsl(h, o.fgS ?? Math.min(s, 14), l);
  const [green, amber, red] = o.warm ?? [DARK.green, DARK.amber, DARK.red];
  const t: Tokens = {
    ...DARK,
    bg0: L(4.5), bg1: L(6.5), bg2: L(8.4), bg3: L(9.8), bg4: L(10.6), bg5: L(11), bg6: L(13), bg7: L(14.8),
    line: L(17.6), line2: L(20.6), line3: L(21.8),
    fg: F(86), fgHi: F(96), fg2: F(74), fg3: F(64), fg4: F(53), fg5: F(40), fg6: F(32),
    blue: accent[0], blueHi: accent[1], green, amber, pan: DARK.pan, red, onBg: L(24),
    viz: L(5.5), vizPanel: L(7.5), vizGrid: L(11), vizGrid2: L(15), vizAxis: L(19), vizLabel: F(32),
    grid: L(8.4), gridBar: L(17), gridBeat: L(12.5), laneAlt: L(9.5), rulerBg: L(9.8), rulerText: F(53), clipBody: L(7.5),
    keyB: L(15), clipBase: L(7.5), laneArm: hsl(330, 18, 8.5 + d),
  };
  const css: Css = {
    '--sel-bg': L(17), '--sel-bg2': L(15), '--sel-ring': L(28), '--drag-bg': L(21), '--mixer-bg': L(7.6), '--dialog-bg': L(12.5),
    '--arm-bg': hsl(330, 14, 11 + d), '--knob-track': L(20.6), '--knob-cap': L(20.6), '--viz': t.viz,
  };
  return { id, name, light: false, t, css, swatch: [t.bg2, t.bg6, accent[0]] };
}

function lightTheme(id: string, name: string, h: number, s: number, accent: [string, string]): ThemeDef {
  const L = (l: number) => hsl(h, s, l), F = (l: number) => hsl(h, Math.min(s, 16), l);
  const t: Tokens = {
    ...LIGHT,
    bg0: L(86.5), bg1: L(94), bg2: L(97), bg3: L(95.5), bg4: L(97.5), bg5: L(93), bg6: L(90.5), bg7: L(99.5),
    line: L(85), line2: L(80.5), line3: L(78),
    fg: F(19), fgHi: F(7), fg2: F(27), fg3: F(36), fg4: F(45), fg5: F(56), fg6: F(64),
    blue: accent[0], blueHi: accent[1], onBg: hsl(h, 40, 90),
    viz: L(98.8), vizPanel: L(96.5), vizGrid: L(93.5), vizGrid2: L(89), vizAxis: L(81), grid: L(97), gridBar: L(83), gridBeat: L(91),
    laneAlt: L(94.5), rulerBg: L(93.5), clipBody: L(99.5), clipBase: L(99.5),
  };
  const css: Css = { '--sel-bg': hsl(h, 45, 90), '--sel-bg2': hsl(h, 40, 92), '--sel-ring': hsl(h, 45, 76), '--drag-bg': hsl(h, 45, 86), '--mixer-bg': L(91.5), '--dialog-bg': L(99.5), '--viz': t.viz };
  return { id, name, light: true, t, css, swatch: [t.bg2, t.bg6, accent[0]] };
}

/** A lighter grey-blue dark theme (One Dark-like panels): same elevation order as DARK, shifted up.
 *  Every CSS variable is set explicitly so nothing falls through to Grafit's `:root` values. */
const SLATE_T: Tokens = {
  // surfaces span a wide range (deep wells to raised panels) and text is near white: the first
  // version kept One Dark's narrow range and read as low-contrast grey on grey
  bg0: '#15171c', bg1: '#1d2026', bg2: '#282c34', bg3: '#2c313a', bg4: '#30353f', bg5: '#333945', bg6: '#3c424e', bg7: '#454c59',
  line: '#474e5b', line2: '#535b69', line3: '#606979',
  fg: '#d3d8e0', fgHi: '#f6f8fb', fg2: '#c4cad4', fg3: '#b6bdc9', fg4: '#a5adba', fg5: '#8f97a6', fg6: '#788190',
  blue: '#61afef', blueHi: '#a8d4fa', green: '#98c379', amber: '#e5c07b', pan: '#c678dd', red: '#e06c75', onBg: '#3d5270',
  viz: '#1a1d22', vizPanel: '#20242a', vizGrid: '#30353f', vizGrid2: '#3c424e', vizAxis: '#535b69', vizLabel: '#8f97a6',
  ink: '#f6f8fb', pre: '#b6bdc9', post: '#a8d4fa', playhead: '#ffffff', onFill: '#15171c',
  grid: '#282c34', gridBar: '#525a69', gridBeat: '#3a404b', laneAlt: '#2d323b', rulerBg: '#2c313a', rulerText: '#a5adba', clipBody: '#20242a',
  shade: 'rgba(0,0,0,.45)',
  keyW: '#d5d9e0', keyB: '#2c313a', keyWText: '#15171c', keyBText: '#f6f8fb', onBand: '#15171c', tint: 1,
  clipBase: '#20242a', clipBodyPct: 22, clipHeadPct: 52, clipHeadSelPct: 78, clipHeadSelTo: '#ffffff',
  clipInkTo: '#ffffff', clipInkPct: 85, clipText: '#f6f8fb', clipTextSel: '#15171c', laneArm: '#3a2c33', gridShade: 'rgba(255,255,255,.05)',
};
const SLATE: ThemeDef = {
  id: 'slate', name: 'Łupek', light: false, t: SLATE_T, swatch: [SLATE_T.bg2, SLATE_T.bg6, SLATE_T.blue],
  css: {
    '--sel-bg': '#48536a', '--sel-bg2': '#3c4556', '--sel-ring': '#7686a3', '--drag-bg': '#556078', '--mixer-bg': '#22262d', '--dialog-bg': '#333945',
    '--on-accent': '#15171c', '--on-warm': '#15171c', '--danger': '#f07f8a', '--arm-bg': '#44313a', '--playhead': SLATE_T.playhead,
    '--knob-track': '#535b69', '--knob-cap': '#606979', '--knob-ptr': '#ffffff', '--fader-cap': '#d5d9e0', '--shadow': 'rgba(0,0,0,.5)', '--shadow2': 'rgba(0,0,0,.36)',
    '--viz': SLATE_T.viz, '--win-close': '#c42b1c', '--on-band': SLATE_T.onBand,
  },
};

/** A mid-grey dark theme (Ableton's "Mid Dark" idea): surfaces around 20–30 % lightness, for
 *  bright rooms and for eyes that tire of near-black. Text stays near white so contrast holds. */
function midDarkTheme(id: string, name: string, h: number, s: number, accent: [string, string]): ThemeDef {
  const L = (l: number) => hsl(h, s, l), F = (l: number) => hsl(h, Math.min(s, 8), l);
  const t: Tokens = {
    ...DARK,
    bg0: L(12.5), bg1: L(16.5), bg2: L(20.5), bg3: L(22), bg4: L(23.5), bg5: L(24.5), bg6: L(28), bg7: L(31.5),
    line: L(34), line2: L(38.5), line3: L(43),
    fg: F(89), fgHi: F(98), fg2: F(83), fg3: F(76), fg4: F(68), fg5: F(60), fg6: F(51),
    blue: accent[0], blueHi: accent[1], green: '#6fcf98', amber: '#ebb35c', pan: '#b99cf7', red: '#f06b7a', onBg: hsl(218, 26, 38),
    viz: L(15), vizPanel: L(18), vizGrid: L(23.5), vizGrid2: L(28), vizAxis: L(38.5), vizLabel: F(60),
    ink: F(98), pre: F(76), post: accent[1], playhead: '#ffffff', onFill: L(12.5),
    grid: L(20.5), gridBar: L(38), gridBeat: L(27), laneAlt: L(22), rulerBg: L(22), rulerText: F(68), clipBody: L(18),
    shade: 'rgba(0,0,0,.4)', keyW: F(87), keyB: L(22), keyWText: L(12.5), keyBText: F(98), onBand: L(12.5),
    clipBase: L(18), clipBodyPct: 24, clipHeadPct: 54, clipHeadSelPct: 80, clipText: F(98), clipTextSel: L(12.5),
    laneArm: hsl(335, 12, 25), gridShade: 'rgba(255,255,255,.05)',
  };
  const css: Css = {
    '--sel-bg': hsl(218, 14, 37), '--sel-bg2': hsl(218, 12, 32), '--sel-ring': hsl(218, 20, 59), '--drag-bg': hsl(218, 14, 42),
    '--mixer-bg': L(18), '--dialog-bg': L(25), '--on-accent': L(12.5), '--on-warm': L(12.5), '--danger': '#ff8592',
    '--arm-bg': hsl(335, 14, 26), '--playhead': '#ffffff', '--knob-track': L(38.5), '--knob-cap': L(43), '--knob-ptr': '#ffffff',
    '--fader-cap': F(87), '--shadow': 'rgba(0,0,0,.45)', '--shadow2': 'rgba(0,0,0,.32)', '--viz': t.viz, '--win-close': '#c42b1c', '--on-band': L(12.5),
  };
  return { id, name, light: false, t, css, swatch: [t.bg2, t.bg6, accent[0]] };
}

/** A mid-grey light theme (Ableton's "Mid Light"): surfaces around 75–85 %, no glaring white,
 *  text and accents darkened so labels keep ≥ 4.5:1 against the panels. */
function midLightTheme(id: string, name: string, h: number, s: number, accent: [string, string]): ThemeDef {
  const L = (l: number) => hsl(h, s, l), F = (l: number) => hsl(h, Math.min(s, 14), l);
  const t: Tokens = {
    ...LIGHT,
    bg0: L(70), bg1: L(78.5), bg2: L(82), bg3: L(80.5), bg4: L(83.5), bg5: L(76.5), bg6: L(74), bg7: L(88),
    line: L(70), line2: L(66), line3: L(62),
    fg: F(14), fgHi: F(4), fg2: F(20), fg3: F(26), fg4: F(32), fg5: F(40), fg6: F(48),
    blue: accent[0], blueHi: accent[1], green: '#16784d', amber: '#8f5c08', pan: '#6a3fc4', red: '#b3243a', onBg: hsl(h, 30, 70),
    viz: L(85), vizPanel: L(81.5), vizGrid: L(78.5), vizGrid2: L(73), vizAxis: L(64), vizLabel: F(40),
    ink: F(6), pre: F(32), post: accent[0], playhead: F(4), onFill: '#ffffff',
    grid: L(82), gridBar: L(63), gridBeat: L(73.5), laneAlt: L(79.5), rulerBg: L(78.5), rulerText: F(26), clipBody: L(88),
    shade: 'rgba(200,205,212,.6)', keyW: L(94), keyWText: F(10), tint: 1.5,
    clipBase: L(88), clipBodyPct: 22, clipHeadPct: 66, clipText: F(4), laneArm: hsl(340, 14, 80), gridShade: 'rgba(0,0,0,.055)',
  };
  const css: Css = {
    '--sel-bg': hsl(h, 30, 74), '--sel-bg2': hsl(h, 26, 77), '--sel-ring': hsl(218, 40, 57), '--drag-bg': hsl(h, 32, 70),
    '--mixer-bg': L(75), '--dialog-bg': L(84), '--on-accent': '#ffffff', '--on-warm': '#ffffff', '--danger': '#a81c33',
    '--arm-bg': hsl(340, 16, 80), '--playhead': F(4), '--knob-track': L(66), '--knob-cap': L(91), '--knob-ptr': F(10),
    '--fader-cap': L(94), '--shadow': 'rgba(20,28,40,.28)', '--shadow2': 'rgba(20,28,40,.3)', '--viz': t.viz,
  };
  return { id, name, light: true, t, css, swatch: [t.bg2, t.bg6, accent[0]] };
}

/** Infinite Audios's own look: near-black with deep purple surfaces. Panels sit well above the wells,
 *  lines are bright enough to see, and text is near white with a lavender tint so everything
 *  reads clearly. Every CSS variable is set explicitly (nothing falls through to Grafit). */
const MSK_T: Tokens = {
  bg0: '#0a0710', bg1: '#120d1c', bg2: '#181226', bg3: '#1e1630', bg4: '#221a37', bg5: '#271e3e', bg6: '#332853', bg7: '#3e3166',
  line: '#41346a', line2: '#54447d', line3: '#665494',
  fg: '#ece7f8', fgHi: '#ffffff', fg2: '#d9d1ef', fg3: '#c2b7e2', fg4: '#ab9ed1', fg5: '#9082ba', fg6: '#7567a0',
  blue: '#a98bff', blueHi: '#cdbcff', green: '#5fe0a4', amber: '#f2b95a', pan: '#e08cff', red: '#ff6a85', onBg: '#3b2d63',
  viz: '#0c0814', vizPanel: '#130d20', vizGrid: '#20173a', vizGrid2: '#2c2150', vizAxis: '#44366f', vizLabel: '#9a8cc4',
  ink: '#ffffff', pre: '#c2b7e2', post: '#cdbcff', playhead: '#ffffff', onFill: '#0d0817',
  grid: '#181226', gridBar: '#46386e', gridBeat: '#281f42', laneAlt: '#1c1530', rulerBg: '#1e1630', rulerText: '#b4a8da', clipBody: '#130d20',
  shade: 'rgba(5,2,12,.55)',
  keyW: '#d2c9e8', keyB: '#1e1630', keyWText: '#170f26', keyBText: '#f1edff', onBand: '#0d0817', tint: 1,
  clipBase: '#130d20', clipBodyPct: 22, clipHeadPct: 55, clipHeadSelPct: 80, clipHeadSelTo: '#ffffff',
  clipInkTo: '#ffffff', clipInkPct: 85, clipText: '#ffffff', clipTextSel: '#0d0817', laneArm: '#2d1530', gridShade: 'rgba(255,255,255,.05)',
};
const MSK: ThemeDef = {
  id: 'msk', name: 'Infinite', light: false, t: MSK_T, swatch: [MSK_T.bg2, MSK_T.bg6, MSK_T.blue],
  css: {
    '--sel-bg': '#4a3a7e', '--sel-bg2': '#3a2d63', '--sel-ring': '#8f78d6', '--drag-bg': '#54428f', '--mixer-bg': '#150f22', '--dialog-bg': '#2a2044',
    '--on-accent': '#0d0817', '--on-warm': '#0d0817', '--danger': '#ff7a93', '--arm-bg': '#3a1a34', '--playhead': MSK_T.playhead,
    '--knob-track': '#54447d', '--knob-cap': '#665494', '--knob-ptr': '#ffffff', '--fader-cap': '#e6def8', '--shadow': 'rgba(0,0,0,.6)', '--shadow2': 'rgba(0,0,0,.45)',
    '--viz': MSK_T.viz, '--win-close': '#c42b1c', '--on-band': MSK_T.onBand,
  },
};


/** Nebula: the look of the new mixer, playlist and channel-rack mockups: deep blue-black surfaces,
 *  a teal accent and a violet second accent, soft rounded panels. Every CSS variable is explicit. */
const NEBULA_T: Tokens = {
  bg0: '#070b10', bg1: '#0b1118', bg2: '#0e151d', bg3: '#121b25', bg4: '#142029', bg5: '#172431', bg6: '#1f2f3e', bg7: '#2a3c4e',
  line: '#223140', line2: '#2c3f52', line3: '#3a5066',
  fg: '#e3ebf2', fgHi: '#ffffff', fg2: '#c9d5df', fg3: '#a9b9c7', fg4: '#8da0b1', fg5: '#71859a', fg6: '#586c80',
  blue: '#22d3b6', blueHi: '#7df0da', green: '#2fe0a8', amber: '#f2b95a', pan: '#a06af0', red: '#ff6a85', onBg: '#14473f',
  viz: '#090e14', vizPanel: '#0e151d', vizGrid: '#15202b', vizGrid2: '#1c2a38', vizAxis: '#2f4356', vizLabel: '#7d91a4',
  ink: '#ffffff', pre: '#a9b9c7', post: '#7df0da', playhead: '#ffffff', onFill: '#06110f',
  grid: '#0e151d', gridBar: '#2a3c4e', gridBeat: '#18242f', laneAlt: '#101922', rulerBg: '#121b25', rulerText: '#8da0b1', clipBody: '#0b1118',
  shade: 'rgba(3,6,10,.55)',
  keyW: '#cfd9e2', keyB: '#121b25', keyWText: '#0b1118', keyBText: '#e3ebf2', onBand: '#06110f', tint: 1,
  clipBase: '#0b1118', clipBodyPct: 22, clipHeadPct: 55, clipHeadSelPct: 80, clipHeadSelTo: '#ffffff',
  clipInkTo: '#ffffff', clipInkPct: 85, clipText: '#ffffff', clipTextSel: '#06110f', laneArm: '#2a1630', gridShade: 'rgba(255,255,255,.04)',
};
const NEBULA: ThemeDef = {
  id: 'nebula', name: 'Nebula', light: false, t: NEBULA_T, swatch: [NEBULA_T.bg2, '#a06af0', NEBULA_T.blue],
  css: {
    '--sel-bg': '#1b4a47', '--sel-bg2': '#143b3b', '--sel-ring': '#22d3b6', '--drag-bg': '#1f5a55', '--mixer-bg': '#0a1016', '--dialog-bg': '#142029',
    '--on-accent': '#06110f', '--on-warm': '#06110f', '--danger': '#ff7a93', '--arm-bg': '#3a1830', '--playhead': NEBULA_T.playhead,
    '--knob-track': '#2c3f52', '--knob-cap': '#3a5066', '--knob-ptr': '#ffffff', '--fader-cap': '#e3ebf2', '--shadow': 'rgba(0,0,0,.6)', '--shadow2': 'rgba(0,0,0,.45)',
    '--viz': NEBULA_T.viz, '--win-close': '#c42b1c', '--on-band': NEBULA_T.onBand,
  },
};


/** Infinite Canvas (Dec 13): the new look. Warm near-black, one gold accent, soft warm-white text.
 *  Its own CSS (infinite.css, `[data-skin="canvas"]`) drops the boxes, pills and capsules.
 *  View › Layout › Classic look brings back the theme that was in use before. */
const CANVAS_T: Tokens = {
  bg0: '#08090b', bg1: '#0c0d10', bg2: '#0f1013', bg3: '#131418', bg4: '#15171b', bg5: '#17191d', bg6: '#1f2126', bg7: '#272a30',
  line: '#1d1f24', line2: '#26282e', line3: '#33363d',
  fg: '#e9e7e3', fgHi: '#f6f4f0', fg2: '#cfccc6', fg3: '#b2afa9', fg4: '#96938d', fg5: '#77757a', fg6: '#5d5c60',
  blue: '#e9b872', blueHi: '#f3d29c', green: '#8cc9a6', amber: '#e7a95a', pan: '#a99ae0', red: '#e5675f', onBg: '#2b2416',
  viz: '#0b0c0e', vizPanel: '#0f1013', vizGrid: '#17191d', vizGrid2: '#1f2126', vizAxis: '#33363d', vizLabel: '#77757a',
  ink: '#f6f4f0', pre: '#b2afa9', post: '#f3d29c', playhead: '#f1efeb', onFill: '#1b1206',
  grid: '#0f1013', gridBar: '#2a2c31', gridBeat: '#18191d', laneAlt: '#111215', rulerBg: '#0f1013', rulerText: '#7d8087', clipBody: '#0c0d10',
  shade: 'rgba(4,4,6,.55)',
  keyW: '#d8d5cf', keyB: '#15171b', keyWText: '#141210', keyBText: '#ecebe8', onBand: '#1b1206', tint: 1,
  clipBase: '#0c0d10', clipBodyPct: 24, clipHeadPct: 52, clipHeadSelPct: 78, clipHeadSelTo: '#ffffff',
  clipInkTo: '#ffffff', clipInkPct: 85, clipText: '#f6f4f0', clipTextSel: '#1b1206', laneArm: '#241517', gridShade: 'rgba(255,255,255,.035)',
};
const CANVAS: ThemeDef = {
  id: 'canvas', name: 'Infinite Canvas', light: false, t: CANVAS_T, swatch: [CANVAS_T.bg2, '#e58fb3', CANVAS_T.blue],
  css: {
    '--sel-bg': '#2b2416', '--sel-bg2': '#221d13', '--sel-ring': '#e9b872', '--drag-bg': '#3a3020', '--mixer-bg': '#0c0d10', '--dialog-bg': '#15171b',
    '--on-accent': '#1b1206', '--on-warm': '#1b1206', '--danger': '#ef7d74', '--arm-bg': '#2a1517', '--playhead': CANVAS_T.playhead,
    '--knob-track': '#2a2c31', '--knob-cap': '#33363d', '--knob-ptr': '#f6f4f0', '--fader-cap': '#e9e7e3', '--shadow': 'rgba(0,0,0,.6)', '--shadow2': 'rgba(0,0,0,.45)',
    '--viz': CANVAS_T.viz, '--win-close': '#c42b1c', '--on-band': CANVAS_T.onBand,
  },
};

/** Infinite Canvas colour themes (Dec 13): the same layout, its accent and background swapped.
 *  infinite.css reads `--ia-acc` (and its rgb), `--ia-bg0..2`; the canvases read `T.blue`. */
const hexRgb = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)).join(', ');
function canvasPalette(id: string, name: string, acc: string, accHi: string, bg: [string, string, string]): ThemeDef {
  return {
    ...CANVAS, id, name, swatch: [bg[2], acc, accHi],
    t: { ...CANVAS_T, blue: acc, blueHi: accHi, post: accHi, bg1: bg[0], bg2: bg[1], bg4: bg[2], grid: bg[1], rulerBg: bg[1], clipBody: bg[0], clipBase: bg[0], vizPanel: bg[1] },
    css: { ...CANVAS.css, '--sel-ring': acc, '--mixer-bg': bg[0], '--dialog-bg': bg[2], '--ia-acc': acc, '--ia-acc-rgb': hexRgb(acc), '--ia-bg0': bg[0], '--ia-bg1': bg[1], '--ia-bg2': bg[2], '--inf-accent': acc },
  };
}
/** The colour themes of the one look; 'canvas' (gold) is the default. Ids are saved, never rename them. */
export const CANVAS_THEMES: ThemeDef[] = [
  canvasPalette('canvas', 'Gold', '#e9b872', '#f3d29c', ['#0c0d10', '#0f1013', '#15171b']),
  canvasPalette('canvas-teal', 'Teal', '#4fd1c5', '#9be7df', ['#0b0e10', '#0e1215', '#141a1d']),
  canvasPalette('canvas-violet', 'Violet', '#a99ae0', '#cfc6f0', ['#0d0c11', '#100f15', '#17151d']),
  canvasPalette('canvas-rose', 'Rose', '#e58fb3', '#f2bfd4', ['#100c0e', '#140f12', '#1b1518']),
  canvasPalette('canvas-sky', 'Sky', '#7eaedc', '#b5d2ee', ['#0b0d11', '#0e1116', '#14181e']),
  canvasPalette('canvas-ember', 'Ember', '#e9876b', '#f4b6a3', ['#100c0b', '#130f0d', '#1a1513']),
  canvasPalette('canvas-sage', 'Sage', '#8cc9a6', '#bfe2cd', ['#0b0e0c', '#0e120f', '#151a17']),
  canvasPalette('canvas-mono', 'Mono', '#e9e7e3', '#ffffff', ['#0c0c0d', '#101011', '#171718']),
];
/** Your own colours (Settings → Colour → Custom): an accent and a background of your choosing, the look
 *  itself unchanged. Saved on this computer under its own key; the theme id is 'canvas-custom'. */
const CANVAS_CUSTOM_KEY = 'msk.theme.canvasCustom';
export interface CanvasCustom { acc: string; bg: string }
const CANVAS_CUSTOM_DEFAULT: CanvasCustom = { acc: '#e9b872', bg: '#0c0d10' };
const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
export function loadCanvasCustom(): CanvasCustom {
  try {
    const v = JSON.parse(localStorage.getItem(CANVAS_CUSTOM_KEY) ?? 'null') as Partial<CanvasCustom> | null;
    return { acc: isHex(v?.acc) ? v!.acc! : CANVAS_CUSTOM_DEFAULT.acc, bg: isHex(v?.bg) ? v!.bg! : CANVAS_CUSTOM_DEFAULT.bg };
  } catch { return { ...CANVAS_CUSTOM_DEFAULT }; }
}
/** `hex` moved `t` (0..1) of the way to white. */
const toward = (hex: string, t: number, to = 255) => '#' + [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - t) + to * t).toString(16).padStart(2, '0')).join('');
function canvasCustomDef(): ThemeDef {
  const c = loadCanvasCustom();
  return canvasPalette('canvas-custom', 'Custom', c.acc, toward(c.acc, 0.45), [c.bg, toward(c.bg, 0.02), toward(c.bg, 0.05)]);
}
/** Save your own colours and switch to them. */
export function setCanvasCustom(c: Partial<CanvasCustom>) {
  const next = { ...loadCanvasCustom(), ...Object.fromEntries(Object.entries(c).filter(([, v]) => isHex(v))) } as CanvasCustom;
  try { localStorage.setItem(CANVAS_CUSTOM_KEY, JSON.stringify(next)); } catch { /* private mode */ }
  setTheme('canvas-custom');
}

/** The accent of the colour theme in use, for drawings (reactive: follows a theme change). */
export const accentHex = () => { themeVersion(); return T.blue; };

/** Every theme the settings offer. Ids are saved on this computer, never rename them. */
export const THEMES: ThemeDef[] = [
  CANVAS,
  NEBULA,
  MSK,
  { id: 'dark', name: 'Grafit', light: false, t: DARK, css: {}, swatch: [DARK.bg2, DARK.bg6, DARK.blue] },
  SLATE,
  midDarkTheme('dim', 'Przyciemniony', 220, 5, ['#6fa3ff', '#b0ccff']),
  darkTheme('midnight', 'Północ', 220, 34, ['#5b8cff', '#9db8ff'], { lift: 1 }),
  darkTheme('violet', 'Fiolet', 265, 22, ['#a07cf6', '#c6b0ff'], { lift: 1 }),
  darkTheme('forest', 'Las', 155, 16, ['#3fbf8a', '#86e0b8'], { warm: ['#5cc98f', '#e0a44a', '#e05263'] }),
  darkTheme('studio', 'Studio', 28, 14, ['#f0973f', '#ffc285'], { lift: 1, warm: ['#7fc06a', '#e8b04a', '#e05a4f'] }),
  darkTheme('rose', 'Róż', 340, 14, ['#f06292', '#ffa6c4']),
  darkTheme('oled', 'Czerń (OLED)', 220, 6, ['#4f8ef7', '#8fb6ff'], { lift: -4, fgS: 6 }),
  // Dec 10: the new themes from the redesign board (English names: they have no translation key)
  darkTheme('nebviolet', 'Nebula Violet', 268, 34, ['#b878ff', '#d9b8ff'], { lift: 1 }),
  darkTheme('ember', 'Ember', 20, 12, ['#ff8a3d', '#ffc08f'], { warm: ['#7fc06a', '#ffd166', '#e05a4f'] }),
  darkTheme('rosegold', 'Rose Gold', 345, 12, ['#f4a7b9', '#ffd3de'], { lift: 1, warm: ['#7fc06a', '#e7c27d', '#e05263'] }),
  darkTheme('matrix', 'Matrix', 130, 18, ['#45e06a', '#a6f5b9'], { warm: ['#45e06a', '#c9f26b', '#e05263'] }),
  midDarkTheme('studiogray', 'Studio Gray', 220, 6, ['#f0b45a', '#ffd699']),
  lightTheme('daylight', 'Daylight', 172, 22, ['#0f8f78', '#0b7462']),
  { id: 'light', name: 'Jasny', light: true, t: LIGHT, css: {}, swatch: [LIGHT.bg2, LIGHT.bg6, LIGHT.blue] },
  lightTheme('paper', 'Papier', 38, 30, ['#c2651b', '#a9530f']),
  lightTheme('sky', 'Błękit', 210, 35, ['#1f6fe0', '#1858b8']),
  midLightTheme('fog', 'Mgła', 215, 10, ['#1d55c4', '#1747a8']),
  midLightTheme('sand', 'Piasek', 36, 16, ['#a4480c', '#8a3b08']),
];

// ---- your own theme: a background colour, two accents, brightness, dark or light ----
export interface CustomTheme { light: boolean; bg: string; accent: string; accent2: string; lift: number }
export const CUSTOM_DEFAULT: CustomTheme = { light: false, bg: '#1a1f2b', accent: '#22d3b6', accent2: '#8f6bff', lift: 0 };
const CUSTOM_KEY = 'msk.theme.custom';
/** Hue (0..360) and saturation (0..100) of a #rrggbb colour. */
function hueSat(hex: string): [number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim()); if (!m) return [220, 10];
  const n = parseInt(m[1], 16), r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2;
  if (d === 0) return [0, 0];
  const sat = d / (1 - Math.abs(2 * l - 1));
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [Math.round((h * 60 + 360) % 360), Math.round(Math.min(1, sat) * 100)];
}
export function loadCustomTheme(): CustomTheme {
  try { const v = localStorage.getItem(CUSTOM_KEY); if (v) return { ...CUSTOM_DEFAULT, ...JSON.parse(v) as Partial<CustomTheme> }; } catch { /* ignore */ }
  return { ...CUSTOM_DEFAULT };
}
/** The theme built from the user's picks (the surfaces take the background colour's hue and tint). */
export function customDef(c: CustomTheme): ThemeDef {
  const [h, sat] = hueSat(c.bg);
  const def = c.light
    ? lightTheme('custom', 'Custom', h, Math.min(sat, 45), [c.accent, c.accent2])
    : darkTheme('custom', 'Custom', h, Math.min(sat, 50), [c.accent, c.accent2], { lift: Math.max(-4, Math.min(8, c.lift)) });
  def.css = { ...def.css, '--on-accent': c.light ? '#ffffff' : '#0a0d12' };
  return def;
}
const [customVersion, setCustomVersion] = createSignal(0);
export { customVersion };
/** Save the custom theme; it shows at once when it is the theme in use. */
export function setCustomTheme(c: CustomTheme) {
  try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(c)); } catch { /* private mode */ }
  setCustomVersion(v => v + 1);
  if (themeMode() === 'custom') apply(customDef(c));
}

const THEME_NAME_KEYS: Record<string, TranslationKey> = {
  nebula: 'd.theme.nebula', msk: 'd.theme.msk', dark: 'd.theme.dark', slate: 'd.theme.slate', midnight: 'd.theme.midnight', violet: 'd.theme.violet', forest: 'd.theme.forest', studio: 'd.theme.studio',
  rose: 'd.theme.rose', oled: 'd.theme.oled', light: 'd.theme.light', paper: 'd.theme.paper', sky: 'd.theme.sky',
  dim: 'd.theme.dim', fog: 'd.theme.fog', sand: 'd.theme.sand',
};
/** Display name of a theme in the current language (the Polish `name` stays as the data). */
export function themeName(th: ThemeDef): string { const k = THEME_NAME_KEYS[th.id]; return k ? t(k) : th.name; }

/** Current tokens (mutated in place on theme change; read at draw time). */
export const T: Tokens = { ...DARK };
/** A theme id from THEMES, or 'system' (Grafit / Jasny following the OS). */
export type ThemeMode = string;
export const theme = { epoch: 0, light: false };
const [themeVersion, setThemeVersion] = createSignal(0);
const [themeMode, setThemeModeSig] = createSignal<ThemeMode>('canvas');
export { themeMode, themeVersion };

const KEY = 'msk.theme';
let mq: MediaQueryList | null = null;
let cssSet: string[] = [];

function resolve(mode: ThemeMode): ThemeDef {
  if (mode === 'custom') return customDef(loadCustomTheme());
  if (mode === 'canvas-custom') return canvasCustomDef();
  const id = mode === 'system' ? (mq?.matches ? 'light' : 'dark') : mode;
  return CANVAS_THEMES.find(t => t.id === id) ?? THEMES.find(t => t.id === id) ?? CANVAS_THEMES[0];
}

const VAR_TOKENS = ['bg0', 'bg1', 'bg2', 'bg3', 'bg4', 'bg5', 'bg6', 'bg7', 'line', 'line2', 'line3', 'fg', 'fgHi', 'fg2', 'fg3', 'fg4', 'fg5', 'fg6', 'blue', 'blueHi', 'green', 'amber', 'pan', 'red', 'onBg'] as const;

function apply(def: ThemeDef) {
  Object.assign(T, def.t);
  theme.light = def.light;
  theme.epoch++;
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.dataset.theme = def.light ? 'light' : 'dark';
    root.dataset.skin = def.id.startsWith('canvas') ? 'canvas' : def.id; // lets styles.css give one theme its own shapes (Nebula's rounded cards)
    for (const k of cssSet) root.style.removeProperty(k);
    cssSet = [];
    if (def.id !== 'dark' && def.id !== 'light') {
      const vars: Css = { ...def.css };
      for (const k of VAR_TOKENS) vars['--' + k.replace(/[A-Z]/g, m => '-' + m.toLowerCase())] = def.t[k];
      for (const [k, v] of Object.entries(vars)) { root.style.setProperty(k, v); cssSet.push(k); }
    }
  }
  setThemeVersion(v => v + 1);
}

/** Switch theme (persisted). Infinite Audios (Dec 13): the app has one look, Infinite Canvas;
 *  the old themes and the Classic layout are gone, so every request lands on it. */
export function setTheme(want: ThemeMode) {
  const mode: ThemeMode = want === 'canvas-custom' || CANVAS_THEMES.some(t => t.id === want) ? want : 'canvas';
  try { localStorage.setItem(KEY, mode); } catch { /* private mode */ }
  setThemeModeSig(mode);
  apply(resolve(mode));
}

const CLASSIC_KEY = 'msk.theme.classic';
const LOOK_ONCE = 'inf.look.canvas';
/** The new look (Infinite Canvas) or the classic one (the theme used before it). */
export function setLook(_look: 'canvas' | 'classic') {
  // only the Infinite Canvas look remains
  try { localStorage.removeItem(CLASSIC_KEY); } catch { /* private mode */ }
  setTheme('canvas');
}
/** True while the Infinite Canvas look is on. */
export const isCanvasLook = () => {
  themeMode(); // tracked: views that read this redraw when the look changes
  return typeof document !== 'undefined' && document.documentElement?.dataset.skin === 'canvas';
};

/** Read the saved theme and follow the OS when set to "system". Call once at startup. */
export function initTheme() {
  if (typeof window === 'undefined') return;
  mq = window.matchMedia?.('(prefers-color-scheme: light)') ?? null;
  // Infinite Audios (Dec 13): always the Infinite Canvas look, whatever theme was saved before
  let mode: ThemeMode = 'canvas';
  try { const v = localStorage.getItem(KEY); if (v && (v === 'canvas-custom' || CANVAS_THEMES.some(t => t.id === v))) mode = v; } catch { /* ignore */ }
  try { localStorage.setItem(KEY, mode); localStorage.setItem(LOOK_ONCE, '1'); localStorage.removeItem(CLASSIC_KEY); } catch { /* private mode */ }
  setThemeModeSig(mode);
  apply(resolve(mode));
  mq?.addEventListener?.('change', () => { if (themeMode() === 'system') apply(resolve('system')); });
}

// ---- colour helpers for canvas ----
const rgbaCache = new Map<string, string>();
/** `hex` at opacity `a` (cached). */
export function rgba(hex: string, a: number): string {
  const k = hex + a;
  let v = rgbaCache.get(k);
  if (!v) {
    let h = hex.replace('#', '');
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    const n = parseInt(h.slice(0, 6), 16);
    v = `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
    rgbaCache.set(k, v);
  }
  return v;
}
