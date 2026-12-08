// MSK's device icons: a skull per effect and instrument (viewBox 0 0 100 100, no background).
// Every one shares the bone skull; the eyes, what it wears and its colour say which device it is.
// Rendered via innerHTML (FxTile, DeviceIcon), so static markup without ids (no gradients).
import type { FxKind } from '../api/types';
import type { BuiltinInstrument } from './instArt';

/** The bone, its outline and the dark of the sockets. */
const BONE = '#ece3cf', INK = '#231a12', HOLE = '#140e0a';

type Eyes = 'round' | 'x' | 'angry' | 'diamond' | 'heart' | 'goggles' | 'visor' | 'spiral' | 'stars' | 'patch' | 'sleepy' | 'bars';
type Wear = 'none' | 'headphones' | 'bandana' | 'flames' | 'waves' | 'halo' | 'tophat' | 'antenna' | 'stitches' | 'mohawk' | 'sparkles'
  | 'mic' | 'drip' | 'cap' | 'ghost' | 'bolt' | 'wings' | 'horns' | 'crack' | 'flower' | 'crown' | 'monocle' | 'bow' | 'swirl';

export interface SkullLook { eyes: Eyes; wear: Wear; color: string }

const CRANIUM = 'M50 14C29 14 17 29 17 47c0 11 5 19 13 23v9c0 4 3 7 7 7h26c4 0 7-3 7-7v-9c8-4 13-12 13-23 0-18-12-33-33-33z';

/** Both eyes of a style, drawn at (38, 50) and (62, 50). */
function eyes(e: Eyes, c: string): string {
  const both = (f: (x: number, s: 1 | -1) => string) => f(38, 1) + f(62, -1);
  const socket = (x: number) => `<ellipse cx="${x}" cy="50" rx="9" ry="10" fill="${HOLE}"/>`;
  switch (e) {
    case 'round': return both(x => socket(x) + `<circle cx="${x}" cy="51" r="3.4" fill="${c}"/><circle cx="${x - 1}" cy="50" r="1.1" fill="#fff"/>`);
    case 'x': return both(x => socket(x) + `<path d="M${x - 4.5} ${45.5}l9 9M${x + 4.5} ${45.5}l-9 9" stroke="${c}" stroke-width="3" stroke-linecap="round"/>`);
    case 'angry': return both((x, s) => `<path d="M${x - 10 * s} 44L${x + 9 * s} 50c-1 7-5 11-10 10s-9-6-9-11z" fill="${HOLE}"/><circle cx="${x}" cy="53" r="3" fill="${c}"/>`.replace(/c-1 7-5 11-10 10s-9-6-9-11z/, s === 1 ? 'c-1 7-5 11-10 10s-9-6-9-11z' : 'c1 7 5 11 10 10s9-6 9-11z'));
    case 'diamond': return both(x => `<path d="M${x} 39l10 11-10 11-10-11z" fill="${HOLE}"/><path d="M${x} 45l4.5 5-4.5 5-4.5-5z" fill="${c}"/>`);
    case 'heart': return both(x => socket(x) + `<path d="M${x} 56c-6-4-7-7-6-9 1-2.5 4.5-2.5 6 0 1.5-2.5 5-2.5 6 0 1 2 0 5-6 9z" fill="${c}"/>`);
    case 'goggles': return `<path d="M27 50h46" stroke="${INK}" stroke-width="4"/>` + both(x => `<circle cx="${x}" cy="50" r="11" fill="${c}" stroke="${INK}" stroke-width="3"/><circle cx="${x}" cy="50" r="6" fill="${HOLE}"/><circle cx="${x - 2}" cy="48" r="1.6" fill="#fff"/>`);
    case 'visor': return `<rect x="22" y="42" width="56" height="15" rx="7.5" fill="${c}" stroke="${INK}" stroke-width="3"/><path d="M28 47h18" stroke="#fff" stroke-opacity=".75" stroke-width="2.5" stroke-linecap="round"/>`;
    case 'spiral': return both(x => socket(x) + `<path d="M${x} 50m0 0a1.5 1.5 0 0 1 3 0a3 3 0 0 1-6 0a4.5 4.5 0 0 1 9 0a6 6 0 0 1-12 0" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round"/>`);
    case 'stars': return both(x => socket(x) + `<path d="M${x} 43.5l1.9 4.2 4.6.5-3.4 3.1 1 4.5-4.1-2.4-4.1 2.4 1-4.5-3.4-3.1 4.6-.5z" fill="${c}"/>`);
    case 'patch': return socket(38) + `<circle cx="38" cy="51" r="3.4" fill="${c}"/><path d="M19 36L81 58" stroke="${INK}" stroke-width="2.5"/><ellipse cx="62" cy="50" rx="11" ry="11.5" fill="${HOLE}" stroke="${c}" stroke-width="2.5"/>`;
    case 'sleepy': return both(x => socket(x) + `<path d="M${x - 9} 49h18v-4c-2-2-5-4-9-4s-7 2-9 4z" fill="${BONE}"/><path d="M${x - 8} 49h16" stroke="${c}" stroke-width="2.5" stroke-linecap="round"/>`);
    case 'bars': return both(x => socket(x) + `<path d="M${x - 4} 56v-5M${x} 56v-9M${x + 4} 56v-6" stroke="${c}" stroke-width="2.4" stroke-linecap="round"/>`);
  }
}

/** What sits behind the skull (drawn first) and on top of it. */
function wear(w: Wear, c: string): [string, string] {
  const k = `stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"`;
  switch (w) {
    case 'none': case 'swirl': return ['', w === 'swirl' ? `<path d="M50 22a5 5 0 1 1-5 5a9 9 0 1 1 9 9" fill="none" stroke="${c}" stroke-width="3" stroke-linecap="round"/>` : ''];
    case 'headphones': return [`<path d="M17 50C17 16 83 16 83 50" fill="none" stroke="${INK}" stroke-width="9"/><path d="M17 50C17 16 83 16 83 50" fill="none" stroke="${c}" stroke-width="5"/>`,
      `<rect x="7" y="40" width="14" height="24" rx="6" fill="${c}" ${k}/><rect x="79" y="40" width="14" height="24" rx="6" fill="${c}" ${k}/>`];
    case 'bandana': return ['', `<path d="M19 38C30 30 70 30 81 38v8C70 38 30 38 19 46z" fill="${c}" ${k}/><path d="M81 40l12-6-3 10 5 6-14-4" fill="${c}" ${k}/><circle cx="34" cy="38" r="1.6" fill="#fff"/><circle cx="50" cy="36" r="1.6" fill="#fff"/><circle cx="66" cy="38" r="1.6" fill="#fff"/>`];
    case 'flames': return [`<path d="M24 30C18 18 26 12 26 2c8 8 10 10 12 18 2-10 8-14 12-20 4 6 10 10 12 20 2-8 4-10 12-18 0 10 8 16 2 28z" fill="${c}" ${k}/><path d="M38 24c0-6 4-8 6-14 2 6 4 8 4 14M56 24c0-5 3-7 5-12 2 5 3 7 3 12" fill="#ffe08a" opacity=".85"/>`, ''];
    case 'waves': return ['', `<path d="M11 38c-5 8-5 16 0 24M5 33c-8 11-8 23 0 34M89 38c5 8 5 16 0 24M95 33c8 11 8 23 0 34" fill="none" stroke="${c}" stroke-width="3.5" stroke-linecap="round"/>`];
    case 'halo': return [`<ellipse cx="50" cy="9" rx="24" ry="6" fill="none" stroke="${INK}" stroke-width="7"/><ellipse cx="50" cy="9" rx="24" ry="6" fill="none" stroke="${c}" stroke-width="3.5"/>`, ''];
    case 'tophat': return ['', `<path d="M33 24V4h34v20z" fill="${c}" ${k}/><path d="M33 17h34" stroke="${INK}" stroke-width="4"/><path d="M22 26c8-4 48-4 56 0-6 4-50 4-56 0z" fill="${c}" ${k}/>`];
    case 'antenna': return [`<path d="M38 18L30 4M62 18l8-14" stroke="${INK}" stroke-width="3" stroke-linecap="round"/><circle cx="30" cy="5" r="4.5" fill="${c}" ${k}/><circle cx="70" cy="5" r="4.5" fill="${c}" ${k}/>`, ''];
    case 'stitches': return ['', `<path d="M30 74c8 3 32 3 40 0" fill="none" stroke="${c}" stroke-width="3" stroke-linecap="round"/><path d="M36 70v8M43 71v8M50 71v8M57 71v8M64 70v8" stroke="${c}" stroke-width="2.5" stroke-linecap="round"/>`];
    case 'mohawk': return [`<path d="M34 22L30 2l10 12L44 0l6 13 6-13 4 14 10-12-4 20z" fill="${c}" ${k}/>`, ''];
    case 'sparkles': return ['', `<path d="M12 22l2.5 6 6 2.5-6 2.5-2.5 6-2.5-6-6-2.5 6-2.5zM88 12l2 5 5 2-5 2-2 5-2-5-5-2 5-2zM86 70l1.6 4 4 1.6-4 1.6-1.6 4-1.6-4-4-1.6 4-1.6z" fill="${c}"/>`];
    case 'mic': return ['', `<path d="M80 58v10c0 8-14 8-14 0" fill="none" stroke="${INK}" stroke-width="3"/><rect x="77" y="36" width="14" height="26" rx="7" fill="${c}" ${k}/><path d="M80 44h8M80 50h8" stroke="${INK}" stroke-width="1.8"/><path d="M84 62v12M78 76h12" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>`];
    case 'drip': return ['', `<path d="M22 58c0 10 4 14 4 18a3.5 3.5 0 0 1-7 0c0-4 3-6 3-18zM78 60c0 8 3 10 3 13a3 3 0 0 1-6 0c0-3 3-5 3-13zM50 14c-6 0-8 6-8 10a2.5 2.5 0 0 0 5 0c0-3 3-4 3-10z" fill="${c}"/>`];
    case 'cap': return ['', `<path d="M18 36C18 12 82 12 82 36z" fill="${c}" ${k}/><path d="M82 36c8 0 14 2 14 6H70" fill="${c}" ${k}/><path d="M50 13v23" stroke="${INK}" stroke-width="2" opacity=".5"/><circle cx="50" cy="13" r="2.5" fill="${INK}"/>`];
    case 'ghost': return [`<g transform="translate(-9 -6)" opacity=".45"><path d="${CRANIUM}" fill="${c}"/></g><g transform="translate(9 -6)" opacity=".3"><path d="${CRANIUM}" fill="${c}"/></g>`, ''];
    case 'bolt': return ['', `<path d="M53 15L41 34h9l-5 14 15-21h-9l6-12z" fill="${c}" ${k}/>`];
    case 'wings': return [`<path d="M20 44C6 40 2 28 4 18c6 8 12 8 16 8-6 4-6 8-2 10-6 2-4 6 2 8zM80 44c14-4 18-16 16-26-6 8-12 8-16 8 6 4 6 8 2 10 6 2 4 6-2 8z" fill="${c}" ${k}/>`, ''];
    case 'horns': return [`<path d="M26 28C14 22 8 10 12 2c4 10 12 14 22 16zM74 28c12-6 18-18 14-26-4 10-12 14-22 16z" fill="${c}" ${k}/>`, ''];
    case 'crack': return ['', `<path d="M60 15l-6 9 7 5-8 9 5 6" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><path d="M60 15l-6 9 7 5-8 9 5 6" fill="none" stroke="${c}" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>`];
    case 'flower': return ['', `<g transform="translate(26 22)"><circle cx="0" cy="-7" r="6" fill="${c}" ${k}/><circle cx="7" cy="0" r="6" fill="${c}" ${k}/><circle cx="0" cy="7" r="6" fill="${c}" ${k}/><circle cx="-7" cy="0" r="6" fill="${c}" ${k}/><circle r="4.5" fill="#ffe08a" ${k}/></g>`];
    case 'crown': return ['', `<path d="M28 24L29 6l10 9 11-13 11 13 10-9 1 18z" fill="${c}" ${k}/><circle cx="50" cy="14" r="2.6" fill="#fff"/><path d="M28 24h44" stroke="${INK}" stroke-width="3"/>`];
    case 'monocle': return ['', `<circle cx="62" cy="50" r="12.5" fill="none" stroke="${c}" stroke-width="3"/><path d="M73 56c4 8 6 16 4 24" fill="none" stroke="${c}" stroke-width="2" stroke-dasharray="3 2"/>`];
    case 'bow': return ['', `<path d="M64 20l-12-9v18zM64 20l12-9v18z" fill="${c}" ${k}/><circle cx="64" cy="20" r="4" fill="${c}" ${k}/>`];
  }
}

/** One skull, as an svg string. `data-skull` names its look (tests, debugging). */
export function skullSvg(look: SkullLook, name = ''): string {
  const [back, front] = wear(look.wear, look.color);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="none" width="100%" height="100%" data-skull="${name}">`
    + back
    + `<path d="${CRANIUM}" fill="${BONE}" stroke="${INK}" stroke-width="3.2"/>`
    // shading: light on the brow, shadow down the right side and under the cheekbones
    + `<path d="M23 46c0-14 9-24 21-27" stroke="#fff" stroke-opacity=".55" stroke-width="4" stroke-linecap="round"/>`
    + `<path d="M75 66c5-5 8-11 8-19" stroke="#8a7a5c" stroke-opacity=".55" stroke-width="5" stroke-linecap="round"/>`
    + `<path d="M30 64c4 3 9 4 13 3M70 64c-4 3-9 4-13 3" stroke="#8a7a5c" stroke-opacity=".5" stroke-width="2.5" stroke-linecap="round"/>`
    + eyes(look.eyes, look.color)
    // nose and teeth
    + `<path d="M50 59l-5 8.5h10z" fill="${HOLE}"/>`
    + `<path d="M34 73.5h32" stroke="${INK}" stroke-width="2.4" stroke-linecap="round"/><path d="M40 73.5v8M45.3 73.5v9M50.6 73.5v9M56 73.5v9M61 73.5v8" stroke="${INK}" stroke-width="1.8"/>`
    + front
    + `</svg>`;
}

/** The look of each effect: its eyes and what it wears say what it does, its colour is the effect's own. */
export const FX_SKULL: Record<FxKind, SkullLook> = {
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
