// Mix Doctor: what it heard while the song played (per-insert peaks and RMS from telemetry, the
// mix assistant's collisions) turned into plain-words problems, each with one fix. Pure: the
// listening and the fixing live in state/mixDoctor.ts; mixDoctor.test.ts pins the rules.
import type { Collision } from '../api/telemetry';
import type { Id, Insert } from '../api/types';
import { clamp } from './format';

/** What one insert did while the doctor listened (linear levels, sums over active frames). */
export interface InsStat { peak: number; rmsSum: number; lSum: number; rSum: number; active: number }
export interface Heard { frames: number; ins: Map<Id, InsStat>; collisions: Collision[] }

export type Fix =
  | { kind: 'vol'; changes: { id: Id; db: number }[] }
  | { kind: 'unsolo'; ids: Id[] }
  | { kind: 'mono'; id: Id }
  | { kind: 'unmask'; c: Collision };
export interface Problem { key: string; level: 'bad' | 'warn'; title: string; detail: string; fix?: { label: string; act: Fix } }

/** A level that counts as "playing" (about −50 dB RMS). */
export const ACTIVE = 0.003;
export const toDb = (g: number) => (g > 1e-6 ? 20 * Math.log10(g) : -120);
/** Fader position (0..1, gain 2·t³) moved by `db`; a closed fader stays closed. */
export function faderBy(t: number, db: number): number {
  if (t <= 0.002) return t;
  const g = 2 * t * t * t * Math.pow(10, db / 20);
  return clamp(Math.cbrt(g / 2), 0, 1);
}
const r1 = (x: number) => Math.round(x * 10) / 10;

const VOCAL_NAME = /voc|vox|vocal|adlib|ad-lib|rap|verse|sing|acap|lead v|chorus v|bgv|dub/i;
const VOCAL_FX = new Set(['tune', 'deess', 'voice', 'rider']);
export const isVocal = (m: Insert) => VOCAL_NAME.test(m.name) || m.fx.some(f => !f.bypass && VOCAL_FX.has(f.type)) || !!m.arm;

/** Everything the doctor finds, worst first. `name` gives an insert's shown name. */
export function diagnose(inserts: readonly Insert[], h: Heard, name: (id: Id) => string): Problem[] {
  const out: Problem[] = [];
  const soloed = inserts.filter(m => m.id !== 0 && m.solo);
  if (soloed.length) out.push({
    key: 'solo', level: 'warn', title: soloed.length === 1 ? `${name(soloed[0].id)} is soloed` : `${soloed.length} inserts are soloed`,
    detail: 'While something is soloed you only hear part of the mix, so the other checks are not fair.',
    fix: { label: 'Turn solo off', act: { kind: 'unsolo', ids: soloed.map(m => m.id) } },
  });

  const master = h.ins.get(0);
  if (!h.frames || !master || master.active < 3) {
    out.push({ key: 'silent', level: 'warn', title: 'Nothing played', detail: 'The doctor heard no sound. Put the playhead on a part of the song with music and check again.' });
    return out;
  }
  const avg = (s: InsStat) => s.rmsSum / Math.max(1, s.active);
  const strips = inserts.filter(m => m.id !== 0 && !m.muted);
  const playing = strips.filter(m => { const s = h.ins.get(m.id); return !!s && s.active >= Math.max(3, h.frames * 0.15); });

  // the master clips: everything down together, so the balance stays
  const mDb = toDb(master.peak);
  if (mDb > 0) {
    const down = r1(-(mDb + 1));
    out.push({
      key: 'master-clip', level: 'bad', title: `Your mix is clipping (+${r1(mDb)} dB on the Master)`,
      detail: 'The Master goes over 0 dB, so the loud parts crackle and distort when you export.',
      fix: { label: `Turn every insert down ${-down} dB`, act: { kind: 'vol', changes: strips.filter(m => m.vol > 0.002).map(m => ({ id: m.id, db: down })) } },
    });
  }

  // one insert in the red
  for (const m of strips) {
    const s = h.ins.get(m.id); if (!s) continue;
    const d = toDb(s.peak);
    if (d > 0) out.push({
      key: 'hot-' + m.id, level: mDb > 0 ? 'warn' : 'bad', title: `${name(m.id)} is too loud (+${r1(d)} dB)`,
      detail: 'Its meter goes into the red. Turning it down keeps room for the rest of the mix.',
      fix: { label: `Turn it down ${r1(d + 1)} dB`, act: { kind: 'vol', changes: [{ id: m.id, db: -r1(d + 1) }] } },
    });
  }

  // collisions from the mix assistant (crates/engine/src/masking.rs)
  for (const c of h.collisions) {
    out.push({
      key: `mask-${c.masker}-${c.protect}`, level: 'warn', title: `${name(c.masker)} and ${name(c.protect)} fight`,
      detail: `${name(c.masker)} covers ${name(c.protect)} at ${hz(c.lo, c.hi)}. The fix ducks ${name(c.masker)} in that range only while ${name(c.protect)} hits.`,
      fix: { label: `Make room for ${name(c.protect)}`, act: { kind: 'unmask', c } },
    });
  }

  // the vocal is buried under the beat
  const vocals = playing.filter(isVocal), beat = playing.filter(m => !isVocal(m));
  if (vocals.length && beat.length) {
    const loud = Math.max(...beat.map(m => toDb(avg(h.ins.get(m.id)!))));
    for (const v of vocals) {
      const vDb = toDb(avg(h.ins.get(v.id)!)), gap = loud - vDb;
      if (gap > 6) {
        const up = r1(Math.min(6, gap - 3));
        out.push({
          key: 'buried-' + v.id, level: 'warn', title: `${name(v.id)} is buried`,
          detail: `It sits ${r1(gap)} dB under the loudest part of the beat, so the words get lost.`,
          fix: { label: `Turn it up ${up} dB`, act: { kind: 'vol', changes: [{ id: v.id, db: up }] } },
        });
      }
    }
  }

  // one sound drowns the rest
  if (playing.length >= 3) {
    const lv = playing.map(m => ({ m, db: toDb(avg(h.ins.get(m.id)!)) })).sort((a, b) => b.db - a.db);
    const gap = lv[0].db - lv[1].db;
    if (gap > 12 && !isVocal(lv[0].m)) out.push({
      key: 'drown-' + lv[0].m.id, level: 'warn', title: `${name(lv[0].m.id)} drowns everything`,
      detail: `It is ${r1(gap)} dB louder than anything else, so the other sounds disappear behind it.`,
      fix: { label: `Turn it down ${r1(gap - 8)} dB`, act: { kind: 'vol', changes: [{ id: lv[0].m.id, db: -r1(gap - 8) }] } },
    });
  }

  // plays in one speaker only, with the pan in the middle
  for (const m of playing) {
    const s = h.ins.get(m.id)!;
    if (Math.abs(m.pan) > 0.1 || (m.width ?? 1) < 0.05) continue;
    const side = toDb(s.lSum / s.active) - toDb(s.rSum / s.active);
    if (Math.abs(side) > 9) out.push({
      key: 'side-' + m.id, level: 'warn', title: `${name(m.id)} only plays on the ${side > 0 ? 'left' : 'right'}`,
      detail: 'The sound itself is one-sided although its pan is in the middle, so on headphones it pulls to one ear.',
      fix: { label: 'Put it in the middle (mono)', act: { kind: 'mono', id: m.id } },
    });
  }

  // the whole mix is very quiet
  if (mDb < -12) out.push({
    key: 'quiet', level: 'warn', title: `Your mix is quiet (peaks at ${r1(mDb)} dB)`,
    detail: 'There is a lot of unused room. Turning the Master up makes it easier to judge next to other songs.',
    fix: { label: `Turn the Master up ${r1(Math.min(6, -mDb - 6))} dB`, act: { kind: 'vol', changes: [{ id: 0, db: r1(Math.min(6, -mDb - 6)) }] } },
  });

  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === 'bad' ? -1 : 1));
}

/** "44–56 Hz", "180 Hz–1.1 kHz". */
export function hz(lo: number, hi: number): string {
  const f = (x: number) => (x >= 1000 ? (x / 1000).toFixed(x >= 10000 ? 0 : 1) : String(Math.round(x)));
  if (lo >= 1000) return `${f(lo)}–${f(hi)} kHz`;
  if (hi >= 1000) return `${f(lo)} Hz–${f(hi)} kHz`;
  return `${f(lo)}–${f(hi)} Hz`;
}
