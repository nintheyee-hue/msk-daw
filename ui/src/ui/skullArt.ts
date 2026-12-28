// Device marks (viewBox 0 0 100 100, no background). Infinite: these were skulls; each device is
// now a thin bar in its own colour. The looks below keep each device's colour (and old names).
// Rendered via innerHTML (FxTile, DeviceIcon), so static markup without ids (no gradients).
import type { FxKind } from '../api/types';
import type { BuiltinInstrument } from './instArt';

type Eyes = 'round' | 'x' | 'angry' | 'diamond' | 'heart' | 'goggles' | 'visor' | 'spiral' | 'stars' | 'patch' | 'sleepy' | 'bars';
type Wear = 'none' | 'headphones' | 'bandana' | 'flames' | 'waves' | 'halo' | 'tophat' | 'antenna' | 'stitches' | 'mohawk' | 'sparkles'
  | 'mic' | 'drip' | 'cap' | 'ghost' | 'bolt' | 'wings' | 'horns' | 'crack' | 'flower' | 'crown' | 'monocle' | 'bow' | 'swirl';

export interface SkullLook { eyes: Eyes; wear: Wear; color: string }

/**
 * Infinite: no skulls. A device shows as a thin bar in its own colour (the effect picker and mixer
 * mockups: names do the talking, the colour tells the families apart). The name is kept on the
 * element (`data-skull`) for tests and debugging.
 */
export function skullSvg(look: SkullLook, name = ''): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="none" width="100%" height="100%" data-skull="${name}">`
    + `<rect x="44" y="20" width="12" height="60" rx="6" fill="${look.color}"/>`
    + `</svg>`;
}

/** The look of each effect: its eyes and what it wears say what it does, its colour is the effect's own. */
const FX_SKULL_BASE: Omit<Record<FxKind, SkullLook>, 'ilimit' | 'ireverb' | 'imax' | 'iclip' | 'iflang' | 'imb' | 'idly1' | 'idly2' | 'idly3' | 'idbank' | 'iflanger' | 'ichorus' | 'iphaser' | 'irevc' | 'iblood' | 'ifdist' | 'iwshape' | 'ipeak' | 'ishaper' | 'isqueeze' | 'ivocoder' | 'imaximus' | 'iconv'> = {
  eq: { eyes: 'round', wear: 'headphones', color: '#5aa9e6' },
  comp: { eyes: 'angry', wear: 'bandana', color: '#e0a44a' },
  sat: { eyes: 'angry', wear: 'flames', color: '#ff6a3d' },
  delay: { eyes: 'diamond', wear: 'waves', color: '#7c8cf8' },
  reverb: { eyes: 'round', wear: 'halo', color: '#47d0bc' },
  limit: { eyes: 'x', wear: 'tophat', color: '#e05263' },
  tune: { eyes: 'round', wear: 'antenna', color: '#5fbf8a' },
  deess: { eyes: 'x', wear: 'stitches', color: '#6fd0e8' },
  fet: { eyes: 'angry', wear: 'mohawk', color: '#f07f4f' },
  denoise: { eyes: 'diamond', wear: 'sparkles', color: '#8fb3ff' },
  voice: { eyes: 'heart', wear: 'mic', color: '#c77ddb' },
  warp: { eyes: 'spiral', wear: 'swirl', color: '#3fd0c9' },
  half: { eyes: 'sleepy', wear: 'drip', color: '#a3d65f' },
  rider: { eyes: 'round', wear: 'cap', color: '#e8c55a' },
  chorus: { eyes: 'round', wear: 'ghost', color: '#6cc4ff' },
  phaser: { eyes: 'visor', wear: 'none', color: '#c58cff' },
  gate: { eyes: 'patch', wear: 'none', color: '#e0c34a' },
  filter: { eyes: 'goggles', wear: 'none', color: '#ff7a59' },
  stereo: { eyes: 'round', wear: 'wings', color: '#f58bd5' },
  multiband: { eyes: 'diamond', wear: 'horns', color: '#ff9e3d' },
  patina: { eyes: 'sleepy', wear: 'crack', color: '#e8875a' },
  bloom: { eyes: 'stars', wear: 'flower', color: '#ff9fb8' },
  master: { eyes: 'stars', wear: 'crown', color: '#f2b84b' },
  analyzer: { eyes: 'bars', wear: 'monocle', color: '#9fb4d0' },
  plugin: { eyes: 'round', wear: 'none', color: '#9a8cf0' },
};
export const FX_SKULL: Record<FxKind, SkullLook> = { ...FX_SKULL_BASE, ilimit: FX_SKULL_BASE.limit, ireverb: FX_SKULL_BASE.reverb, imax: FX_SKULL_BASE.multiband, iclip: FX_SKULL_BASE.sat, iflang: FX_SKULL_BASE.chorus, imb: FX_SKULL_BASE.multiband, idly1: FX_SKULL_BASE.delay, idly2: FX_SKULL_BASE.delay, idly3: FX_SKULL_BASE.delay, idbank: FX_SKULL_BASE.delay, iflanger: FX_SKULL_BASE.chorus, ichorus: FX_SKULL_BASE.chorus, iphaser: FX_SKULL_BASE.phaser, irevc: FX_SKULL_BASE.reverb, iblood: FX_SKULL_BASE.sat, ifdist: FX_SKULL_BASE.sat, iwshape: FX_SKULL_BASE.sat, ipeak: FX_SKULL_BASE.gate, ishaper: FX_SKULL_BASE.stereo, isqueeze: FX_SKULL_BASE.sat, ivocoder: FX_SKULL_BASE.voice, imaximus: FX_SKULL_BASE.multiband, iconv: FX_SKULL_BASE.reverb };

/** The look of each built-in instrument (drawn on a round plate: a round plate means "instrument"). */
export const INST_SKULL: Record<BuiltinInstrument, SkullLook> = {
  synth: { eyes: 'visor', wear: 'bolt', color: '#3b82f6' },
  hybrid: { eyes: 'goggles', wear: 'horns', color: '#a855f7' },
  keys: { eyes: 'round', wear: 'tophat', color: '#22c55e' },
  musicbox: { eyes: 'stars', wear: 'bow', color: '#f472b6' },
};

/** Third-party instruments by the kind their scan reports (synth, sampler, keys). */
export const PLUGIN_INST_SKULL: Record<'synth' | 'sampler' | 'keys', SkullLook> = {
  synth: { eyes: 'visor', wear: 'antenna', color: '#38bdf8' },
  sampler: { eyes: 'bars', wear: 'cap', color: '#fb923c' },
  keys: { eyes: 'round', wear: 'crown', color: '#4ade80' },
};

const memo = new Map<string, string>();
const cached = (key: string, look: SkullLook) => { let s = memo.get(key); if (!s) { s = skullSvg(look, key); memo.set(key, s); } return s; };
export const fxSkull = (k: FxKind) => cached(k, FX_SKULL[k] ?? FX_SKULL.plugin);
export const instSkull = (k: BuiltinInstrument) => cached('inst-' + k, INST_SKULL[k]);
export const pluginInstSkull = (k: keyof typeof PLUGIN_INST_SKULL) => cached('plug-' + k, PLUGIN_INST_SKULL[k]);
