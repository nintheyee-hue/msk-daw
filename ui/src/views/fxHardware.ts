// MSK's built-in effects dressed as studio hardware (FxWindow: `data-fx`, `data-form`, `data-knob`
// and the faceplate variables). Three formats: a rack unit (ears and screws), a slim 500-series
// module, and a stomp box (whose footswitch is the effect's real bypass). The controls, screens and
// values are each effect's own; this only sets the panel, the knob kind and the lettering.
// The plain names (Compressor, Reverb, …) stay in lists and the picker, where they are searched.
import type { FxKind } from '../api/types';

export type HwForm = 'rack' | 'module' | 'pedal' | 'inf' | 'slab' | 'glass' | 'console';
export type HwKnob = 'silver' | 'black' | 'chicken' | 'cream' | 'pedal' | 'ring' | 'gold' | 'neon' | 'flat';
/** How a plugin's screens are framed (styles.css `[data-scr]`). */
export type HwScreen = 'paper' | 'amber' | 'led' | 'crt' | 'dark' | 'glass' | 'lcd' | 'lcd2' | 'neon' | 'light' | 'glow';
export interface Hw { name: string; model: string; form: HwForm; face: string; ink: string; knob: HwKnob; font?: string; light?: boolean; /** the panel's accent (lit buttons, the console's side name) */ acc?: string; scr?: HwScreen }

const brushed = (a: string, b: string) => `repeating-linear-gradient(90deg, ${a} 0 1px, ${b} 1px 3px), ${a}`;

const HARDWARE: Partial<Record<FxKind, Hw>> = {
  comp: { name: 'CRUSHER', model: 'CR-76', form: 'rack', face: '#151515', ink: '#e8e8e8', knob: 'silver' },
  fet: { name: 'CRUSHER', model: 'CR-76 FET', form: 'rack', face: '#151515', ink: '#e8e8e8', knob: 'silver' },
  gate: { name: 'GATEKEEPER', model: 'DG-1', form: 'rack', face: 'linear-gradient(180deg, #5b6a7a, #465463)', ink: '#e8eef4', knob: 'black' },
  multiband: { name: 'TRIBAND', model: 'MB-3', form: 'rack', face: brushed('#c9c4b8', '#bdb7aa'), ink: '#2a2620', knob: 'black', light: true },
  limit: { name: 'THE WALL', model: 'LW-2', form: 'rack', face: '#202020', ink: '#e0e0e0', knob: 'black' },
  master: { name: 'CROWN', model: 'MX-1', form: 'rack', face: brushed('#2b2b2b', '#242424'), ink: '#e2c27a', knob: 'silver' },
  reverb: { name: 'CATHEDRAL', model: 'RV-480', form: 'rack', face: 'linear-gradient(180deg, #2c3540, #222a33)', ink: '#c9d6e2', knob: 'black' },
  delay: { name: 'ECHO TAPE', model: 'RE-201', form: 'rack', face: '#3d4a3a', ink: '#e8dcc0', knob: 'chicken' },
  half: { name: 'SLOWMO', model: 'HS-50', form: 'rack', face: brushed('#b8b8b8', '#adadad'), ink: '#222222', knob: 'black', light: true },
  warp: { name: 'VORTEX', model: 'WP-12', form: 'rack', face: '#101315', ink: '#dddddd', knob: 'black' },
  tune: { name: 'AUTOMATON', model: 'AT-1', form: 'rack', face: 'linear-gradient(180deg, #9aa3ad, #7e8790)', ink: '#111111', knob: 'black', light: true },
  voice: { name: 'VOX BOX', model: 'VX-5', form: 'rack', face: '#4a2b1a', ink: '#f0dcc0', knob: 'cream' },
  eq: { name: 'SPECTRA', model: 'SP-3', form: 'rack', face: 'linear-gradient(180deg, #1b2238, #121828)', ink: '#c9d0e6', knob: 'silver' },
  analyzer: { name: 'SCOPE', model: 'SC-7', form: 'rack', face: '#151d15', ink: '#b9d9b9', knob: 'black' },
  stereo: { name: 'WIDE BOY', model: 'WB-2', form: 'rack', face: '#1d1622', ink: '#e9d5f2', knob: 'silver' },
  deess: { name: 'HUSH', model: 'DS-5', form: 'module', face: brushed('#dedad2', '#d2cdc3'), ink: '#222222', knob: 'black', light: true },
  rider: { name: 'RIDER', model: 'VR-5', form: 'module', face: '#1a1a1a', ink: '#e8c55a', knob: 'silver' },
  denoise: { name: 'SCRUB', model: 'NR-5', form: 'module', face: brushed('#e9eef3', '#dde4eb'), ink: '#13263f', knob: 'black', light: true },
  bloom: { name: 'Blossom', model: 'BL-9', form: 'pedal', face: 'linear-gradient(180deg, #f4c6d3, #e8a6ba)', ink: '#5a1630', knob: 'pedal', font: 'italic 700 22px Georgia, serif', light: true },
  chorus: { name: 'CHOIR', model: 'CH-2', form: 'pedal', face: 'linear-gradient(180deg, #5fb3e6, #3b8fc4)', ink: '#ffffff', knob: 'pedal', font: '900 22px Helvetica, Arial, sans-serif' },
  phaser: { name: 'phase', model: 'PH-90', form: 'pedal', face: 'linear-gradient(180deg, #ff8a2b, #e5631a)', ink: '#1a0a00', knob: 'pedal', font: 'italic 900 26px Georgia, serif', light: true },
  filter: { name: 'SWEEP', model: 'SW-1', form: 'pedal', face: 'linear-gradient(180deg, #2a2a2a, #111111)', ink: '#ff7a59', knob: 'pedal', font: '900 23px Impact, Arial, sans-serif' },
  sat: { name: 'INFERNO', model: 'IN-3', form: 'pedal', face: 'linear-gradient(180deg, #b3191e, #7d0f12)', ink: '#ffd9a0', knob: 'pedal', font: '900 22px Impact, Arial, sans-serif' },
  patina: { name: 'Dusty', model: 'DU-78', form: 'pedal', face: 'linear-gradient(180deg, #d8c7a3, #b69c6e)', ink: '#3a2410', knob: 'pedal', font: '700 23px Georgia, serif', light: true },
};


// Infinite Audios: every built-in effect has its own build (rack unit, stomp pedal, slim module,
// solid slab, frosted glass, or a console with its name down the side), its own material, knob kind,
// screen frame and lettering, and is named INFINITE (effect). styles.css `[data-form]`, `[data-knob]`, `[data-scr]`.
export const HW: Partial<Record<FxKind, Hw>> = {
  comp: { name: 'INFINITE COMPRESSOR', model: HARDWARE.comp?.model ?? '', form: 'rack', face: 'repeating-linear-gradient(90deg,#c9c9cc 0 1px,#bdbdc1 1px 3px)', ink: '#1b1b1e', acc: '#e5532d', knob: 'black', scr: 'paper', font: "900 15px var(--sans)", light: true },
  fet: { name: 'INFINITE COMPRESSOR FET', model: HARDWARE.fet?.model ?? '', form: 'rack', face: '#141416', ink: '#e8e8ea', acc: '#4aa3ff', knob: 'silver', scr: 'amber', font: "900 15px var(--sans)" },
  gate: { name: 'INFINITE GATE', model: HARDWARE.gate?.model ?? '', form: 'slab', face: 'linear-gradient(180deg,#3b6fa8,#24507f)', ink: '#eef5ff', acc: '#ff4d4d', knob: 'black', scr: 'led', font: "700 14px var(--mono)" },
  multiband: { name: 'INFINITE MULTIBAND', model: HARDWARE.multiband?.model ?? '', form: 'console', face: 'linear-gradient(180deg,#e7dcc3,#d3c6a6)', ink: '#2a2418', acc: '#d97a1e', knob: 'cream', scr: 'crt', font: "900 15px var(--sans)", light: true },
  limit: { name: 'INFINITE LIMITER', model: HARDWARE.limit?.model ?? '', form: 'slab', face: '#0d0d0f', ink: '#f2f2f2', acc: '#ff2b2b', knob: 'flat', scr: 'led', font: "400 17px Impact, 'Arial Black', sans-serif" },
  master: { name: 'INFINITE MASTER', model: HARDWARE.master?.model ?? '', form: 'slab', face: 'radial-gradient(120% 80% at 30% 0,#2a2418,#0b0a08)', ink: '#f0d48a', acc: '#e2b84a', knob: 'gold', scr: 'dark', font: "700 16px Georgia, 'Times New Roman', serif" },
  eq: { name: 'INFINITE PARAMETRIC EQ', model: HARDWARE.eq?.model ?? '', form: 'glass', face: 'linear-gradient(160deg,#16224a,#0a1026)', ink: '#d6e0ff', acc: '#7b8cff', knob: 'ring', scr: 'glass', font: "900 15px var(--sans)" },
  filter: { name: 'INFINITE FILTER', model: HARDWARE.filter?.model ?? '', form: 'slab', face: 'linear-gradient(180deg,#ff8a3d,#e8601a)', ink: '#1a0b00', acc: '#1a0b00', knob: 'black', scr: 'dark', font: "400 17px Impact, 'Arial Black', sans-serif", light: true },
  deess: { name: 'INFINITE DE-ESSER', model: HARDWARE.deess?.model ?? '', form: 'module', face: 'linear-gradient(180deg,#e9e9ec,#d4d4d9)', ink: '#222222', acc: '#5a9a1e', knob: 'black', scr: 'lcd', font: "900 15px var(--sans)", light: true },
  reverb: { name: 'INFINITE REVERB', model: HARDWARE.reverb?.model ?? '', form: 'glass', face: 'linear-gradient(160deg,#bfe6ff,#7fb8e6 60%,#4b84b8)', ink: '#06243d', acc: '#06243d', knob: 'ring', scr: 'glass', font: "900 15px var(--sans)", light: true },
  delay: { name: 'INFINITE DELAY', model: HARDWARE.delay?.model ?? '', form: 'rack', face: '#3d4a3a', ink: '#efe2c4', acc: '#e8c46a', knob: 'chicken', scr: 'amber', font: "700 16px Georgia, 'Times New Roman', serif" },
  bloom: { name: 'INFINITE BLOOM', model: HARDWARE.bloom?.model ?? '', form: 'pedal', face: 'linear-gradient(180deg,#ffd3e0,#f2a6c0)', ink: '#5a1630', acc: '#c2185b', knob: 'cream', scr: 'glass', font: "italic 700 20px 'Brush Script MT', 'Segoe Script', cursive", light: true },
  chorus: { name: 'INFINITE CHORUS', model: HARDWARE.chorus?.model ?? '', form: 'pedal', face: 'linear-gradient(180deg,#6cc0f0,#3b8fc4)', ink: '#ffffff', acc: '#ffffff', knob: 'black', scr: 'dark', font: "400 17px Impact, 'Arial Black', sans-serif" },
  phaser: { name: 'INFINITE PHASER', model: HARDWARE.phaser?.model ?? '', form: 'pedal', face: 'linear-gradient(180deg,#ff9a3c,#e5631a)', ink: '#1a0a00', acc: '#1a0a00', knob: 'black', scr: 'dark', font: "700 16px Georgia, 'Times New Roman', serif", light: true },
  warp: { name: 'INFINITE WARP', model: HARDWARE.warp?.model ?? '', form: 'slab', face: '#0a0612', ink: '#e9d8ff', acc: '#b26bff', knob: 'neon', scr: 'neon', font: "700 14px var(--mono)" },
  half: { name: 'INFINITE HALF-SPEED', model: HARDWARE.half?.model ?? '', form: 'slab', face: 'linear-gradient(180deg,#f5f5f7,#dcdce0)', ink: '#1d1d1f', acc: '#1d1d1f', knob: 'flat', scr: 'lcd', font: "900 15px var(--sans)", light: true },
  tune: { name: 'INFINITE PITCH CORRECT', model: HARDWARE.tune?.model ?? '', form: 'console', face: 'linear-gradient(180deg,#8e9aa6,#6d7883)', ink: '#0d1216', acc: '#22d3b6', knob: 'black', scr: 'lcd2', font: "700 14px var(--mono)", light: true },
  voice: { name: 'INFINITE VOICE', model: HARDWARE.voice?.model ?? '', form: 'rack', face: 'linear-gradient(180deg,#5a3520,#3b2010)', ink: '#f3dfc0', acc: '#ffb24a', knob: 'cream', scr: 'amber', font: "700 16px Georgia, 'Times New Roman', serif" },
  rider: { name: 'INFINITE VOCAL RIDER', model: HARDWARE.rider?.model ?? '', form: 'module', face: '#151515', ink: '#e8c55a', acc: '#e8c55a', knob: 'silver', scr: 'amber', font: "900 15px var(--sans)" },
  denoise: { name: 'INFINITE DENOISER', model: HARDWARE.denoise?.model ?? '', form: 'glass', face: 'linear-gradient(180deg,#ffffff,#e8eef5)', ink: '#13263f', acc: '#2f7de1', knob: 'ring', scr: 'light', font: "900 15px var(--sans)", light: true },
  sat: { name: 'INFINITE SATURATOR', model: HARDWARE.sat?.model ?? '', form: 'rack', face: 'repeating-linear-gradient(45deg,#8b1013 0 2px,#7a0d10 2px 4px)', ink: '#ffe0b0', acc: '#ffb347', knob: 'silver', scr: 'glow', font: "400 17px Impact, 'Arial Black', sans-serif" },
  patina: { name: 'INFINITE PATINA', model: HARDWARE.patina?.model ?? '', form: 'console', face: 'linear-gradient(180deg,#8a5a34,#6b4325)', ink: '#f3e3c3', acc: '#e7c98a', knob: 'cream', scr: 'paper', font: "700 16px Georgia, 'Times New Roman', serif" },
  stereo: { name: 'INFINITE STEREO', model: HARDWARE.stereo?.model ?? '', form: 'glass', face: 'linear-gradient(135deg,#3a1d5c,#120a22)', ink: '#ecdcff', acc: '#d8b4fe', knob: 'neon', scr: 'neon', font: "900 15px var(--sans)" },
  analyzer: { name: 'INFINITE ANALYZER', model: HARDWARE.analyzer?.model ?? '', form: 'slab', face: '#061208', ink: '#9dffb0', acc: '#3dff6a', knob: 'flat', scr: 'crt', font: "700 14px var(--mono)" },
};
