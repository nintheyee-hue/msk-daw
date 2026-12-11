// FL Studio stock-plugin settings → the Infinite effects' parameters, from the plugin data words
// `fl_preset.rs` hands over (`FlPlugin.ints`). Only what has been decoded from real FL files is
// translated; anything else keeps the Infinite effect's defaults.
//
// Fruity Parametric EQ 2 (data version 7 / 8): [ver, level×7, freq×7, width×7, type×7, order×7, main, …]
//   level: 0.01 dB · freq: 0..65536 → 20 Hz × 1000^(v/65536) (FL's own scale: 200 Hz = 1/3, 2 kHz = 2/3)
//   type: 1 low pass, 2 band pass, 3 high pass, 4 notch, 5 low shelf, 6 peaking, 7 high shelf
// Soundgoodizer (version 3): [ver, mode 0..3 = A..D, amount ‰]
// Fruity Limiter (version 7): gain / saturation / ceiling as linear ×1000 (1000 = 0 dB)
// Fruity Compressor (version 3) → MSK Comp: [ver, thr 0.1 dB, ratio ×10, gain 0.1 dB, attack 0.1 ms,
//   release ms, type (Hard, Medium, Vintage, Soft), TCR, …] — the same ranges as MSK Comp's knobs
// Fruity Soft Clipper: [threshold 1..127 (127 = 0 dB), post 0..160 (128 = 0 dB)]   (PyFLP)
// Fruity Fast Dist: [pre 64..192 (128 = 100 %), threshold 1..10, A/B, mix 0..128, post 0..128]   (PyFLP)
// Fruity Blood Overdrive: [(marker), pre band, color, pre amp 0..10000, x100, post filter, post gain 0..10000]   (PyFLP)
// Fruity Flangus: [order, depth, speed, delay, spread, cross, dry, wet] — order and the ±128 mix
//   knobs (dry, wet, cross) are read; depth, speed, delay and spread keep their defaults for now
import type { BandType, EqBand, Fx } from '../api/types';

const db = (lin: number) => (lin > 0 ? 20 * Math.log10(lin) : -60);
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

const PEQ2_TYPE: Record<number, BandType> = { 1: 'highcut', 2: 'bandpass', 3: 'lowcut', 4: 'notch', 5: 'lowshelf', 6: 'peak', 7: 'highshelf' };

/**
 * PEQ2's width knob (0..65536) as a Q. FL shows it only as a percentage; this curve puts FL's
 * default bell width (25412) at Q 0.9 and spans about Q 8 (narrowest) to Q 0.2 (widest).
 * To be checked against FL by ear: it is the one EQ value not read from FL's own readouts.
 */
export function peq2Q(width: number, type: BandType): number {
  const n = clamp(width / 65536, 0, 1);
  if (type === 'lowcut' || type === 'highcut') return clamp(0.71 * Math.pow(10, (40124 / 65536 - n) * 1.2), 0.5, 4);
  if (type === 'lowshelf' || type === 'highshelf') return clamp(0.71 * Math.pow(10, (40124 / 65536 - n) * 1.2), 0.3, 2);
  return clamp(0.9 * Math.pow(10, (25412 / 65536 - n) * 2.4), 0.2, 8);
}

export function peq2Bands(ints: number[]): { bands: EqBand[]; out: number } | null {
  if (ints.length < 37 || ints[0] < 5) return null;
  const at = (k: number, i: number) => ints[1 + k * 7 + i];
  const bands: EqBand[] = [];
  for (let i = 0; i < 7; i++) {
    const type = PEQ2_TYPE[at(3, i)] ?? 'peak';
    const order = at(4, i);
    bands.push({
      on: true,
      type,
      f: Math.round(clamp(20 * Math.pow(1000, at(1, i) / 65536), 20, 20000)),
      g: Math.round(clamp(at(0, i) / 100, -18, 18) * 10) / 10,
      q: Math.round(peq2Q(at(2, i), type) * 100) / 100,
      slope: type === 'lowcut' || type === 'highcut' ? (order >= 3 ? 48 : order === 2 ? 36 : order === 1 ? 24 : 12) : 12,
    });
  }
  return { bands, out: Math.round(clamp(ints[36] / 100, -18, 18) * 10) / 10 };
}

/** The FL plugin's settings applied onto a freshly made Infinite effect (in place). */
export function applyFlSettings(fx: Fx, internal: string, ints: number[] | undefined) {
  if (!ints?.length) return;
  const name = internal.trim().toLowerCase();
  if (name === 'fruity parametric eq 2' && fx.type === 'eq') {
    const r = peq2Bands(ints);
    if (r) { fx.bands = r.bands; fx.params = { ...fx.params, out: r.out }; fx.preset = null; }
  } else if (name === 'soundgoodizer' && fx.type === 'imax' && ints.length >= 3) {
    fx.params = { ...fx.params, mode: clamp(ints[1], 0, 3), amount: clamp(ints[2] / 10, 0, 100) };
    fx.preset = null;
  } else if (name === 'fruity compressor' && fx.type === 'comp' && ints.length >= 7 && ints[0] >= 3) {
    fx.params = {
      ...fx.params,
      thr: clamp(ints[1] / 10, -60, 0),
      ratio: clamp(ints[2] / 10, 0.4, 30),
      gain: clamp(ints[3] / 10, -30, 30),
      att: clamp(ints[4] / 10, 0.1, 400),
      rel: clamp(ints[5], 1, 4000),
      knee: clamp(Math.round(ints[6]), 0, 3),
      ...(ints.length >= 8 ? { tcr: ints[7] ? 1 : 0 } : {}),
    };
    fx.preset = null;
  } else if (name === 'fruity soft clipper' && fx.type === 'iclip' && ints.length >= 2) {
    fx.params = {
      ...fx.params,
      thres: Math.round(clamp(db(clamp(ints[0], 1, 127) / 127), -24, 0) * 10) / 10,
      post: Math.round(clamp(db(clamp(ints[1], 0, 160) / 128), -24, 12) * 10) / 10,
    };
    fx.preset = null;
  } else if (name === 'fruity fast dist' && fx.type === 'ifdist' && ints.length >= 5) {
    // the A/B switch is the third word in PyFLP's layout; a file with it last is read that way too
    const third = ints[2] === 0 || ints[2] === 1;
    const [mix, post, kind] = third ? [ints[3], ints[4], ints[2]] : [ints[2], ints[3], ints[4]];
    fx.params = { ...fx.params, pre: clamp(ints[0] / 128 * 100, 50, 150), thres: clamp(ints[1], 1, 10), kind: kind ? 1 : 0, mix: clamp(mix / 128 * 100, 0, 100), post: clamp(post / 128 * 100, 0, 100) };
    fx.preset = null;
  } else if (name === 'fruity blood overdrive' && fx.type === 'iblood' && ints.length >= 6) {
    const o = ints.length >= 9 ? 1 : 0; // a 36-byte state starts with a marker word
    const pct = (v: number) => clamp(v / 100, 0, 100);
    fx.params = { ...fx.params, preband: pct(ints[o]), color: pct(ints[o + 1]), preamp: pct(ints[o + 2]), x100: ints[o + 3] ? 1 : 0, postfilter: pct(ints[o + 4]), postgain: pct(ints[o + 5]) };
    fx.preset = null;
  } else if (name === 'fruity flangus' && fx.type === 'iflang' && ints.length >= 8) {
    fx.params = { ...fx.params, ord: clamp(ints[0], 1, 16), cross: clamp(ints[5] / 128 * 100, -100, 100), dry: clamp(ints[6] / 128 * 100, -100, 100), wet: clamp(ints[7] / 128 * 100, -100, 100) };
    fx.preset = null;
  } else if (name === 'fruity limiter' && fx.type === 'ilimit' && ints.length >= 4 && ints[0] >= 7) {
    fx.params = {
      ...fx.params,
      gain: Math.round(clamp(db(ints[1] / 1000), -12, 24) * 10) / 10,
      sat: Math.round(clamp(db(ints[2] / 1000), -12, 0) * 10) / 10,
      ceil: Math.round(clamp(db(ints[3] / 1000), -24, 12) * 10) / 10,
    };
    fx.preset = null;
  }
}
