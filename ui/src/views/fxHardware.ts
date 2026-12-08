// MSK's built-in effects dressed as studio hardware (FxWindow: `data-fx`, `data-form`, `data-knob`
// and the faceplate variables). Three formats: a rack unit (ears and screws), a slim 500-series
// module, and a stomp box (whose footswitch is the effect's real bypass). The controls, screens and
// values are each effect's own; this only sets the panel, the knob kind and the lettering.
// The plain names (Compressor, Reverb, …) stay in lists and the picker, where they are searched.
import type { FxKind } from '../api/types';

export type HwForm = 'rack' | 'module' | 'pedal' | 'inf';
export type HwKnob = 'silver' | 'black' | 'chicken' | 'cream' | 'pedal' | 'ring';
export interface Hw { name: string; model: string; form: HwForm; face: string; ink: string; knob: HwKnob; font?: string; light?: boolean }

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

// Infinite Audios faceplates: every built-in effect keeps its name and model, on one family of dark
// panels tinted with the effect's own colour (`--fxc`): the mark and name in the header, ring knobs,
// screens in rounded wells. styles.css `[data-form="inf"]`. The hardware table above stays as the source
// of the names; its faces, forms and knob kinds are not used any more.
const INF_FACE = 'linear-gradient(180deg, color-mix(in srgb, var(--fxc) 15%, #15141c), #0d0d13 70%)';
export const HW: Partial<Record<FxKind, Hw>> = Object.fromEntries(
  Object.entries(HARDWARE).map(([k, h]) => [k, { name: h!.name, model: h!.model, form: 'inf' as const, face: INF_FACE, ink: '#ecebf3', knob: 'ring' as const }]),
);
