// 808 tuner maths: the sample's own note (engine `bass_pitch`), the channel's root key, its
// Transpose / Fine, and the song key -> the Transpose and Fine that put it in tune.
// Two aims: `true` = every note plays the pitch it is written at (melodic 808s in the Piano roll);
// `home` = a channel whose notes all sit on its root key (808 programmed with steps) plays the
// song key's home note.
import { NOTE_NAMES } from './pitch';

export type Aim = 'true' | 'home';
export interface TunePlan { aim: Aim; semi: number; fine: number; target: number; offCents: number }

const wrap = (x: number) => x - 12 * Math.round(x / 12);
/** "E1 +38 c" for a fractional MIDI note (C4 = 60). */
export function noteText(m: number): string {
  const n = Math.round(m), c = Math.round((m - n) * 100);
  const name = NOTE_NAMES[((n % 12) + 12) % 12] + (Math.floor(n / 12) - 1);
  return c ? `${name} ${c > 0 ? '+' : '−'}${Math.abs(c)} c` : name;
}

/** Steps or notes all on the root key: aim for the song's home note, else for true pitch. */
export const aimFor = (notePitches: readonly number[], root: number): Aim =>
  notePitches.length > 0 && notePitches.every(p => p === root) ? 'home' : 'true';

/**
 * `sample`: the detected note of the raw file; `root`: the key the sample plays unshifted at;
 * `semi`/`fine`: the sampler's Transpose and Fine now; `keyRoot`: the song key's pitch class.
 * The new shift is the smallest one (within ±6 semitones) that lands the sample on the target
 * pitch class; `offCents` says how far off it is now (0 = already in tune).
 */
export function plan(sample: number, root: number, semi: number, fine: number, keyRoot: number, aim: Aim): TunePlan {
  const target = aim === 'true' ? root : root + wrap(keyRoot - root);
  const shift = wrap(target - sample);
  const s = Math.round(shift);
  const f = Math.round((shift - s) * 100);
  const now = sample + semi + fine / 100;
  return { aim, semi: s, fine: f || 0, target, offCents: Math.round(wrap(target - now) * 100) || 0 };
}
