// FL Studio stock-plugin settings → the Infinite effects' parameters, from the plugin data words
// `fl_preset.rs` hands over (`FlPlugin.ints`). Only what has been decoded from real FL files is
// translated; anything else keeps the Infinite effect's defaults.
//
// Fruity Parametric EQ 2 (data version 7 / 8): [ver, level×7, freq×7, width×7, type×7, order×7, main, …]
//   level: 0.01 dB · freq: 0..65536 → 20 Hz × 1000^(v/65536) (FL's own scale: 200 Hz = 1/3, 2 kHz = 2/3)
//   type: 1 low pass, 2 band pass, 3 high pass, 4 notch, 5 low shelf, 6 peaking, 7 high shelf
// Soundgoodizer (version 3): [ver, mode 0..3 = A..D, amount ‰]
// Fruity Limiter (version 5 to 7, one layout): gain / saturation / ceiling as linear ×1000 (1000 = 0 dB)
// Fruity Compressor (version 1 to 3, one layout) → MSK Comp: [ver, thr 0.1 dB, ratio ×10, gain 0.1 dB,
//   attack 0.1 ms, release ms, type (Hard, Medium, Vintage, Soft, then the same four with /R = TCR),
//   report latency, sidechain] — the same ranges as MSK Comp's knobs
// The layouts of the older effects (Parametric EQ, Flanger, Phaser, Delay, Delay Bank, Reeverb) are the
// field lists of the DawVert project; their scales were read off FL's own factory presets.
// Fruity Soft Clipper: [threshold 1..127 (127 = 0 dB), post 0..160 (128 = 0 dB)]   (PyFLP)
// Fruity Fast Dist: [pre 64..192 (128 = 100 %), threshold 1..10, A/B, mix 0..128, post 0..128]   (PyFLP)
// Fruity Blood Overdrive: [(marker), pre band, color, pre amp 0..10000, x100, post filter, post gain 0..10000]   (PyFLP)
// Fruity Multiband Compressor (read off FL's own knob hints, factory presets loaded in FL 2026):
//   [ver, master gain, limiter, ?, HIGH: mode, freq, gain, thr, ratio, attack, release, knee;
//   MID: mode, freq H, freq L, gain, thr, ratio, attack, release, knee; LOW: mode, freq, gain, thr,
//   ratio, attack, release, knee; meter flags, display speed]. Mode 0 A(ctive) / 1 M(ute) / 2 B(ypass).
//   See `fmbcParams` for the scales.
// Fruity Peak Controller (read off FL 2026's hint bar with its 3 factory presets): [peak base 0..65536,
//   peak volume ±256 (179 = 100 %, ±200 % at the ends), peak tension, decay speed (0..128 = 0..100 %),
//   LFO base 0..65536, LFO volume ±256 = ±100 %, LFO tension 0..128, LFO speed (tempo: 10272 = 1:00,
//   32950 = 16:00), LFO shape (0 sine … 3 saw, 4 random), …]. See `fpeakParams`.
// Fruity Flangus: [order, depth, speed, delay, spread, cross, dry, wet] — order and the ±128 mix
//   knobs (dry, wet, cross), depth (1024 = 100 %) and spread (128 = 100 %) are read; speed and
//   delay keep their defaults until their scales are known
import type { FlConvolver } from '../api/backend';
import type { BandType, EqBand, Fx, StripEq } from '../api/types';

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
  if (ints.length < 37 || ints[0] < 2 || ints[0] > 8) return null; // one layout since version 2
  const at = (k: number, i: number) => ints[1 + k * 7 + i];
  const bands: EqBand[] = [];
  for (let i = 0; i < 7; i++) {
    const type = PEQ2_TYPE[at(3, i)] ?? 'peak';
    // −3..3: Steep 8, 6, 4 · 2 · Gentle 4, 6, 8 poles
    const order = Math.abs(at(4, i));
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

/** FL's word → crossover Hz, as FL's hint bar shows it (FL's knob curve isn't a simple formula). */
const FMBC_HZ: [number, number][] = [
  [0, 18], [20, 20], [1764, 38], [2430, 50], [3556, 83], [5758, 221], [6014, 246], [6299, 277], [6500, 300],
  [7389, 428], [8318, 610], [11437, 1801], [14577, 4706], [14720, 4904], [17000, 9237], [17288, 9975],
];
/** FL's word → band output dB, as FL's hint bar shows it (0 dB at 1/3, +16.9 dB at the top). */
const FMBC_DB: [number, number][] = [
  [0, -17.3], [12343, -6.4], [13326, -5.6], [20821, -0.6], [21845, 0], [26709, 2.5], [27392, 2.8],
  [34625, 6.0], [50944, 12.1], [65536, 16.9],
];
/** Piecewise interpolation through measured points (log-space for Hz); extrapolates the last slope. */
function lerpTable(t: [number, number][], v: number, log: boolean): number {
  const f = (y: number) => (log ? Math.log(y) : y);
  const g = (y: number) => (log ? Math.exp(y) : y);
  let i = 1;
  while (i < t.length - 1 && v > t[i][0]) i++;
  const [x0, y0] = t[i - 1], [x1, y1] = t[i];
  return g(f(y0) + ((v - x0) / (x1 - x0)) * (f(y1) - f(y0)));
}

/**
 * Fruity Multiband Compressor's data words as Infinite Multiband's parameters (knobs are 0..65536).
 * Every scale here was checked against FL 2026's hint bar with FL's factory presets loaded:
 * threshold −60 dB × (1 − x) (Default 45875 = −18 dB, Comp 6 39322 = −24 dB, Mosquite 6554 = −54 dB);
 * ratio 1/(1 − x) (32768 = 2:1, 21955 = 1.5:1, 19661 = 1.4:1); knee x × 100 % (52429 = 80 %);
 * attack/release in 0.1 ms (100 = 10 ms, 1000 = 100 ms); master gain amplitude (8x² + 1)/3
 * (32768 = 0 dB, 51773 = 6.0 dB, 65536 = 9.5 dB); band gain and crossovers from the tables above.
 */
export function fmbcParams(w: number[]): Record<string, number> | null {
  if (w.length < 29) return null;
  const x = (v: number) => clamp(v, 0, 65536) / 65536;
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const hz = (v: number) => Math.round(clamp(lerpTable(FMBC_HZ, clamp(v, 0, 65536), true), 20, 20000));
  const gain = (v: number) => r1(clamp(lerpTable(FMBC_DB, clamp(v, 0, 65536), false), -60, 17));
  const thr = (v: number) => r1(-60 * (1 - x(v)));
  const ratio = (v: number) => r1(clamp(1 / Math.max(1e-3, 1 - x(v)), 1, 100));
  const knee = (v: number) => Math.round(x(v) * 100);
  const att = (v: number) => clamp(v / 10, 0.1, 100);
  const rel = (v: number) => clamp(v / 10, 10, 1000);
  const mode = (v: number) => clamp(Math.round(v), 0, 2);
  const g = x(w[1]);
  return {
    gain: r1(clamp(db((8 * g * g + 1) / 3), -24, 24)),
    limit: w[2] ? 1 : 0,
    hstate: mode(w[4]), xhl: hz(w[5]), hgain: gain(w[6]), hthr: thr(w[7]), hratio: ratio(w[8]), hatt: att(w[9]), hrel: rel(w[10]), hknee: knee(w[11]),
    mstate: mode(w[12]), xmh: hz(w[13]), xml: hz(w[14]), mgain: gain(w[15]), mthr: thr(w[16]), mratio: ratio(w[17]), matt: att(w[18]), mrel: rel(w[19]), mknee: knee(w[20]),
    lstate: mode(w[21]), xlh: hz(w[22]), lgain: gain(w[23]), lthr: thr(w[24]), lratio: ratio(w[25]), latt: att(w[26]), lrel: rel(w[27]), lknee: knee(w[28]),
  };
}

/**
 * Fruity Peak Controller's data words as Infinite Peak Controller's parameters. Read off FL: base and
 * LFO base 0..65536 = 0..100 %, LFO volume ±256 = ±100 %, tensions and decay speed 0..128 = 0..100 %
 * (66 = 52 %), shape 0 sine / 3 saw / 4 random. Peak volume is ±200 % on a squared knob (179 = 100 %).
 * Estimated, as Infinite works in other units: decay speed 52 % (FL's default) = 200 ms, faster to
 * the right; the LFO speed is a tempo time (1:00 at 10272, 16:00 at 32950) → a synced cycle in beats.
 */
export function fpeakParams(w: number[]): Record<string, number> | null {
  if (w.length < 9) return null;
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const pct = (v: number) => r1(clamp(v / 655.36, 0, 100));
  const vol = Math.sign(w[1]) * 100 * (w[1] / 179) ** 2;
  return {
    base: pct(w[0]),
    vol: r1(clamp(vol, -200, 200)),
    tension: r1(clamp(w[2] / 1.28, -100, 100)),
    decay: Math.round(clamp(2000 * Math.pow(0.0115, clamp(w[3], 0, 128) / 128), 1, 2000)),
    lbase: pct(w[4]),
    lvol: r1(clamp(w[5] / 2.56, -100, 100)),
    ltension: r1(clamp(w[6] / 1.28, -100, 100)),
    lsync: 1,
    lbeats: Math.round(clamp(Math.pow(2, (w[7] - 10272) / 5669.5), 0.25, 32) * 100) / 100,
    shape: clamp(Math.round(w[8]), 0, 4),
    // the last word holds the Ramp / Mute switches: 0 (both off, FL's default) must let the audio
    // through, or a vocal chain with a Peak Controller in it goes silent
    ramp: w.length > 9 && w[9] & 1 ? 1 : 0,
    mute: w.length > 9 && w[9] & 2 ? 1 : 0,
  };
}

const peq1Q = (width: number, type: BandType) => {
  const n = clamp(width / 65536, 0, 1);
  return type === 'peak' || type === 'bandpass' || type === 'notch'
    ? clamp(0.9 * Math.pow(10, (n - 17500 / 65536) * 1.4), 0.3, 10) : clamp(0.71 * Math.pow(10, (n - 24000 / 65536) * 0.8), 0.4, 2);
};
/**
 * The first Fruity Parametric EQ: [level×7 0.01 dB, freq×7, width×7, type×7, main 0..256 (128 = 0 dB)].
 * The frequency scale is the insert EQ's (`flEqFreq`: FL's "11khz limit" preset lands on 11.0 kHz), the
 * types are Parametric EQ 2's (0 = band off). Width: left is wider; its curve is estimated.
 */
export function peq1Bands(w: number[]): { bands: EqBand[]; out: number } | null {
  if (w.length < 28) return null;
  const bands: EqBand[] = [];
  for (let i = 0; i < 7; i++) {
    const on = w[21 + i] >= 1 && w[21 + i] <= 7, type = PEQ2_TYPE[w[21 + i]] ?? 'peak';
    bands.push({
      on, type, f: Math.round(clamp(flEqFreq(w[7 + i]), 20, 20000)), g: Math.round(clamp(w[i] / 100, -18, 18) * 10) / 10,
      q: Math.round(peq1Q(w[14 + i], type) * 100) / 100, slope: 12,
    });
  }
  return { bands, out: w.length > 28 ? Math.round(clamp(db(w[28] / 128), -18, 18) * 10) / 10 : 0 };
}

/**
 * Fruity Delay Bank: [ver, dry, wet, in, feedback (128 = 100 %), 8 banks × 16 words, oversampling,
 * 8 banks × 32 bytes]. A bank's words: pan, vol, filter ×3, feedback pan, vol, separation, time (480 = a
 * step), offset, feedback filter ×3, out pan, out vol, to next. Its bytes: the filters' types and
 * slopes, then feedback mode (0 off, 1 normal, 2 inverted, 3 ping pong) and the on switch. The input
 * filter, the grain stage and the feedback's own pan have no counterpart here.
 */
export function dbankParams(w: number[]): Record<string, number> | null {
  if (w.length < 198) return null;
  const pc = (v: number) => Math.round(clamp(v / 1.28, 0, 100) * 10) / 10, bi = (v: number) => Math.round(clamp(v / 1.28, -100, 100) * 10) / 10;
  const out: Record<string, number> = { dry: pc(w[1]), wet: pc(w[2]), in: pc(w[3]), fb: pc(w[4]) };
  for (let k = 0; k < 8; k++) {
    const v = (i: number) => w[5 + 16 * k + i], e = (i: number) => (w[134 + 8 * k + (i >> 2)] >>> (8 * (i & 3))) & 255, b = 'b' + (k + 1);
    Object.assign(out, {
      [b + 'on']: e(29) ? 1 : 0, [b + 'pan']: bi(v(0)), [b + 'in']: pc(v(1)), [b + 'fb']: pc(v(6)),
      [b + 'time']: Math.round(clamp(v(8) / 480, 0.02, 16) * 1000) / 1000, [b + 'mode']: [0, 2, 1, 3][e(17)] ?? 2,
      [b + 'cut']: e(8) === 1 ? Math.round(clamp(flEqFreq(v(10)), 200, 22000)) : 22000, // a low pass in the feedback
      [b + 'opan']: bi(v(13)), [b + 'out']: bi(v(14)), [b + 'next']: bi(v(15)),
    });
  }
  return out;
}

/** The FL plugin's settings applied onto a freshly made Infinite effect (in place). */
export function applyFlSettings(fx: Fx, internal: string, ints: number[] | undefined) {
  if (!ints?.length) return;
  const name = internal.trim().toLowerCase();
  if (name === 'fruity parametric eq 2' && fx.type === 'eq') {
    const r = peq2Bands(ints);
    if (r) { fx.bands = r.bands; fx.params = { ...fx.params, out: r.out }; fx.preset = null; }
  } else if (name === 'fruity parametric eq' && fx.type === 'eq') {
    const r = peq1Bands(ints);
    if (r) { fx.bands = r.bands; fx.params = { ...fx.params, out: r.out }; fx.preset = null; }
  } else if (name === 'fruity delay bank' && fx.type === 'idbank') {
    const r = dbankParams(ints);
    if (r) { fx.params = { ...fx.params, ...r }; fx.preset = null; }
  } else if (name === 'fruity flanger' && fx.type === 'iflanger' && ints.length >= 13 && ints[0] === 1) {
    // [ver, delay 1024 = 20 ms, depth, rate 5000 = 5 Hz, phase in degrees, damp, shape, feed %, invert
    // feedback, invert wet, dry, wet, cross 5000 = 0 dB]; the depth is taken as 5000 = 5 ms
    const lvl = (v: number) => Math.round(clamp(db(v / 5000), -60, 0) * 10) / 10;
    fx.params = {
      ...fx.params,
      delay: clamp(ints[1] / 51.2, 0, 20), depth: clamp(ints[2] / 1000, 0, 10), rate: clamp(ints[3] / 1000, 0, 5),
      phase: clamp(ints[4], 0, 360), damp: clamp(ints[5] / 50, 0, 100), shape: clamp(ints[6] / 10.24, 0, 100), feed: clamp(ints[7], 0, 100),
      invfb: ints[8] >= 512 ? 1 : 0, invwet: ints[9] >= 512 ? 1 : 0, dry: lvl(ints[10]), wet: lvl(ints[11]), cross: lvl(ints[12]),
    };
    fx.preset = null;
  } else if (name === 'fruity phaser' && fx.type === 'iphaser' && ints.length >= 10) {
    // [ver, sweep 0..5000, min and max depth 0..1000, range small..large, stereo 1024 = 360°, stages,
    // feedback ‰, dry-wet 0 (all wet) .. 1024 (all dry), gain 2500 = 0 dB]. The two depths are taken as
    // places on the whole 20 Hz - 20 kHz range
    const hz = (v: number) => Math.round(20 * Math.pow(1000, clamp(v / 1000, 0, 1)));
    fx.params = {
      ...fx.params,
      sweep: clamp(ints[1] / 50, 0, 100), dmin: hz(ints[2]), dmax: hz(ints[3]), range: ints[4] >= 512 ? 1 : 0,
      stereo: Math.round(clamp(ints[5] / 1024 * 360, 0, 360)), stages: clamp(ints[6], 1, 23), fb: clamp(ints[7] / 10, 0, 95),
      mix: Math.round(clamp(100 - ints[8] / 10.24, 0, 100)), gain: Math.round(clamp(db(ints[9] / 2500), -12, 24) * 10) / 10,
    };
    fx.preset = null;
  } else if (name === 'fruity delay' && fx.type === 'idly1' && ints.length >= 7) {
    // [ver, input, feedback, cutoff, tempo, steps, mode], knobs 0..1024: cutoff at the top = off, tempo 0 =
    // the song's (the top is near 300 bpm: FL's "Half step at 140"), the mode in three equal parts
    fx.params = {
      ...fx.params,
      input: clamp(ints[1] / 10.24, 0, 100), fb: clamp(ints[2] / 10.24, 0, 100), cut: Math.round(500 * Math.pow(44, clamp(ints[3] / 1024, 0, 1))),
      tempo: Math.round(clamp(ints[4] / 1024 * 300, 0, 300)), steps: clamp(ints[5], 0.25, 16), mode: clamp(Math.floor(ints[6] / 341.4), 0, 2),
    };
    fx.preset = null;
  } else if (name === 'fruity reeverb' && fx.type === 'irevc' && ints.length >= 11 && ints[0] === 1) {
    // The first Reeverb: [ver, low cut, high cut, pre-delay ms, size, diffusion, colour 0..40, decay, high
    // damping, dry, reverb], knobs 0..65536. High cut and damping run to 20 kHz and the decay to 20 s:
    // FL's factory presets then read 2900 / 3260 / 5100 Hz and 0.5 / 0.6 / 2.2 / 4.5 s
    const x = (v: number) => clamp(v / 65536, 0, 1);
    fx.params = {
      ...fx.params,
      lcut: Math.round(clamp(x(ints[1]) * 3000, 20, 1000)), hcut: Math.round(clamp(x(ints[2]) * 20000, 1000, 20000)), pre: clamp(ints[3], 0, 200),
      size: x(ints[4]) * 100, diff: x(ints[5]) * 100, color: clamp(Math.round(ints[6] / 10), 0, 4), dec: Math.round(clamp(x(ints[7]) * 20, 0.1, 20) * 100) / 100,
      hdamp: Math.round(clamp(x(ints[8]) * 20000, 1000, 20000)), dry: x(ints[9]) * 100, rev: x(ints[10]) * 100,
    };
    fx.preset = null;
  } else if (name === 'fruity multiband compressor' && fx.type === 'imb') {
    const r = fmbcParams(ints);
    if (r) { fx.params = { ...fx.params, ...r }; fx.preset = null; }
  } else if (name === 'fruity peak controller' && fx.type === 'ipeak') {
    const r = fpeakParams(ints);
    if (r) { fx.params = { ...fx.params, ...r }; fx.preset = null; }
  } else if (name === 'soundgoodizer' && fx.type === 'imax' && ints.length >= 3) {
    fx.params = { ...fx.params, mode: clamp(ints[1], 0, 3), amount: clamp(ints[2] / 10, 0, 100) };
    fx.preset = null;
  } else if (name === 'fruity compressor' && fx.type === 'comp' && ints.length >= 7 && ints[0] >= 1 && ints[0] <= 3) {
    fx.params = {
      ...fx.params,
      thr: clamp(ints[1] / 10, -60, 0),
      ratio: clamp(ints[2] / 10, 0.4, 30),
      gain: clamp(ints[3] / 10, -30, 30),
      att: clamp(ints[4] / 10, 0.1, 400),
      rel: clamp(ints[5], 1, 4000),
      // the last four types are the first four with /R (TCR); word 7 is "Report latency", not TCR
      knee: clamp(ints[6], 0, 7) % 4, tcr: ints[6] >= 4 ? 1 : 0,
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
    fx.params = { ...fx.params, ord: clamp(ints[0], 1, 16), depth: clamp(ints[1] / 10.24, 0, 100), sprd: clamp(ints[4] / 1.28, 0, 100), cross: clamp(ints[5] / 128 * 100, -100, 100), dry: clamp(ints[6] / 128 * 100, -100, 100), wet: clamp(ints[7] / 128 * 100, -100, 100) };
    fx.preset = null;
  } else if (name === 'fruity limiter' && fx.type === 'ilimit' && ints.length >= 4 && ints[0] >= 5) {
    fx.params = {
      ...fx.params,
      gain: Math.round(clamp(db(ints[1] / 1000), -12, 24) * 10) / 10,
      sat: Math.round(clamp(db(ints[2] / 1000), -12, 0) * 10) / 10,
      ceil: Math.round(clamp(db(ints[3] / 1000), -24, 12) * 10) / 10,
      // field names from fileformats.org (DawVert): gain, saturation, ceiling, attack, attack curve,
      // release, release curve, sustain, threshold, knee, ratio, RMS attack, RMS release, RMS curve,
      // RMS sustain, gate gain, gate threshold, gate release; then a spare copy, scroll speed, mode.
      // Level words are linear ×1000 like gain; knee and ratio ±1000 (a ratio below 0 expands: FL's
      // "Drum expanding" preset); times keep the defaults (their scale is not known yet)
      ...(ints.length >= 19 ? {
        lacurve: clamp(ints[5], 1, 8), lrcurve: clamp(ints[7], 1, 8),
        thr: Math.round(clamp(db(ints[9] / 1000), -60, 0) * 10) / 10,
        knee: clamp(ints[10] / 10, 0, 100),
        ratio: Math.round(clamp(1 / Math.max(0.033, 1 - ints[11] / 1000), 0.5, 30) * 100) / 100,
        ccurve: clamp(ints[14], 1, 8),
        ggain: clamp(ints[16] / 10, 0, 100),
        // FL's gate threshold all the way down is the gate off (a 0 word read as −60 dB used to
        // switch a gate on that FL never had: it chattered and popped on quiet parts)
        gthr: ints[17] <= 0 ? -80 : Math.round(clamp(db(ints[17] / 1000), -80, 0) * 10) / 10,
      } : {}),
      ...(ints.length >= 39 ? { tab: ints[38] ? 1 : 0 } : {}),
    };
    fx.preset = null;
  } else if (name === 'fruity delay 3' && fx.type === 'idly3' && ints.length >= 27) {
    // fileformats.org (DawVert names): version, wet, delay type, tempo sync, keep pitch, time, offset,
    // smoothing, stereo, mod rate / time / cutoff, diffusion level / spread, distortion type, feedback,
    // ?, feedback cutoff / resonance, distortion level / knee / symmetry, sample rate, bits, wet 2,
    // tone, dry. Knobs are 0..6000 (3000 = the middle of a ± knob; FL's defaults read that way)
    const pc = (v: number) => clamp(v / 60, 0, 100), bi = (v: number) => clamp((v - 3000) / 30, -100, 100);
    fx.params = {
      ...fx.params,
      inwet: clamp(ints[1] / 60, 0, 100), model: clamp(ints[2], 0, 3), sync: ints[3] ? 1 : 0, keep: ints[4] ? 1 : 0,
      tsteps: clamp(ints[5] / 64, 0.02, 16), offset: bi(ints[6]), smooth: pc(ints[7]), stereo: pc(ints[8]),
      mrate: clamp(ints[9] / 300, 0, 20), mtime: pc(ints[10]), mcut: pc(ints[11]), dlevel: pc(ints[12]), dspread: pc(ints[13]),
      dtype: ints[14] ? 1 : 0, fb: clamp(ints[15] / 60, 0, 120),
      cut: Math.round(20 * Math.pow(1000, clamp(ints[17] / 6000, 0, 1))), res: pc(ints[18]),
      xlevel: pc(ints[19]), knee: pc(ints[20]), sym: pc(ints[21]),
      srate: Math.round(1000 * Math.pow(48, clamp(ints[22] / 60000, 0, 1))), bits: Math.round(2 + 22 * clamp(ints[23] / 6000, 0, 1)),
      wet: pc(ints[24]), tone: clamp(ints[25] / 30, -100, 100), dry: pc(ints[26]),
    };
    fx.preset = null;
  } else if (name === 'fruity delay 2' && fx.type === 'idly2' && ints.length >= 8) {
    // [input pan ±128, input vol, dry, feedback vol, time, stereo offset ±128, feedback mode, feedback cut]
    // (fileformats.org); 128 = 100 %, time 64 = 1 step (FL's default 192 = 3 steps)
    fx.params = {
      ...fx.params,
      inpan: clamp(ints[0] / 1.28, -100, 100), invol: clamp(ints[1] / 1.28, 0, 100), dry: clamp(ints[2] / 1.28, 0, 100),
      fbvol: clamp(ints[3] / 1.28, 0, 100), time: clamp(ints[4] / 64, 0.02, 16), ofs: clamp(ints[5] / 1.28, -100, 100),
      fbmode: clamp(ints[6], 0, 2), fbcut: Math.round(200 * Math.pow(110, clamp(ints[7] / 128, 0, 1))),
    };
    fx.preset = null;
  } else if (name === 'fruity reeverb 2' && fx.type === 'ireverb' && ints.length >= 14) {
    // [version, low cut Hz, high cut ×100 Hz, pre-delay ms, size, diffusion %, decay ×0.1 s, damping
    // ×100 Hz, bass ×0.01, crossover Hz, stereo ±64, dry, early, wet (128 = 100 %), mod speed, mod ‰]
    // (fileformats.org field order; units read from FL's defaults)
    fx.params = {
      ...fx.params,
      lcut: clamp(ints[1], 20, 2000), hcut: clamp(ints[2] * 100, 1000, 20000), delay: clamp(ints[3], 0, 300),
      size: clamp(ints[4], 0, 100), diff: clamp(ints[5], 0, 100), dec: clamp(ints[6] / 10, 0.1, 20),
      damp: clamp(ints[7] * 100, 1000, 20000), bass: clamp(ints[8] / 100, 0.2, 3), cross: clamp(ints[9], 50, 1000),
      sep: clamp(100 + ints[10] / 64 * 100, 0, 100),
      dry: clamp(ints[11] / 1.28, 0, 100), er: clamp(ints[12] / 1.28, 0, 100), wet: clamp(ints[13] / 1.28, 0, 100),
      // FL's default is no modulation, and presets from before it existed have none
      mod: ints.length >= 16 ? clamp(ints[15] / 10, 0, 100) : 0,
    };
    fx.preset = null;
  } else if ((name === 'fruity balance' || name === 'fruity stereo enhancer') && fx.type === 'stereo' && ints.length >= 2) {
    // PyFLP's layouts: Balance [pan −128..127, volume 0..320 (256 = 0 dB)]; Stereo Enhancer
    // [pan, volume, stereo separation −96..96 (left = wider, right = toward mono), phase offset,
    // effect position, phase inversion 0 none / 1 left / 2 right]. The phase offset (a short delay
    // between the sides) has no knob here yet and is left out
    fx.params = {
      ...fx.params,
      pan: Math.round(clamp(ints[0] / 128 * 100, -100, 100)),
      gain: Math.round(clamp(db(clamp(ints[1], 0, 320) / 256), -60, 24) * 10) / 10,
      ...(name === 'fruity stereo enhancer' && ints.length >= 3 ? { width: Math.round(clamp(100 - ints[2] / 96 * 100, 0, 200)) } : {}),
      ...(name === 'fruity stereo enhancer' && ints.length >= 6 ? { invl: ints[5] === 1 ? 1 : 0, invr: ints[5] === 2 ? 1 : 0 } : {}),
    };
    fx.preset = null;
  } else if (name === 'maximus' && fx.type === 'imaximus' && ints.length >= 61 && [16, 18, 29, 31].every(i => ints[i] >= 1 && ints[i] <= 8)) {
    // Maximus: one block of 13 words per strip, Low at word 9, then Mid, High, Master (the oldest files
    // are laid out differently: there the four curve words, 1..8, are not where they should be). Measured from presets saved in FL: a gain word is
    // 1000 + 50 per dB (Pre +6.3 dB saved as 1316, Ceiling -3 dB as 852); Pre is the block's first
    // word, Post its second, Ceiling its fifth, and a band's switch (On, Comp off, Muted, Off) its last.
    // Before the strips: low crossover, its slope, high crossover (Parametric EQ 2's scale), its slope,
    // look-ahead, LMH mix ‰, a display word, the Master's switch. The compression curve, attack and release are not mapped and keep the defaults
    const db = (w: number, lo: number, hi: number) => Math.round(clamp((w - 1000) / 50, lo, hi) * 10) / 10;
    const next = { ...fx.params };
    (['lo', 'mid', 'hi', 'm'] as const).forEach((b, k) => {
      const at = 9 + 13 * k;
      next[b + '_pre'] = db(ints[at], -24, 24);
      next[b + '_post'] = db(ints[at + 1], -24, 24);
      next[b + '_ceil'] = db(ints[at + 4], -24, 0);
      next[b + '_mode'] = clamp(b === 'm' ? ints[8] : ints[at + 12], 0, 3);
    });
    const hz = (w: number, lo: number, hi: number) => Math.round(clamp(20 * Math.pow(1000, clamp(w, 0, 65536) / 65536), lo, hi));
    next.lowf = hz(ints[1], 20, 2000); next.highf = hz(ints[3], 500, 16000); next.lmhmix = clamp(ints[6] / 10, 0, 100);
    fx.params = next;
    fx.preset = null;
  } else if (name === 'fruity stereo shaper' && fx.type === 'ishaper' && ints.length >= 5) {
    // Stereo Shaper: [0, right into left, left, right, left into right, delay, phase, in/out difference,
    // post] (FL's own "LR to LL", "LR to RR" and "Invert left" presets tell the four apart). A matrix
    // word is 12800 at 0 dB and 8076 at the -6 dB of its mid/side presets, so its curve is a power of
    // 1.5. The delay and phase words keep our defaults (their scales are unconfirmed)
    const pc = (v: number) => Math.round(clamp(Math.sign(v) * Math.pow(Math.abs(v) / 12800, 1.505) * 100, -200, 200));
    fx.params = { ...fx.params, rl: pc(ints[1]), ll: pc(ints[2]), rr: pc(ints[3]), lr: pc(ints[4]), pre: ints.length < 9 || ints[8] ? 1 : 0 };
    fx.preset = null;
  } else if (name === 'pitcher' && fx.type === 'tune' && ints.length >= 39) {
    // Pitcher's twelve note switches (C..B, one byte each, at bytes 144-155 of its saved state): the
    // scale they make becomes Tune's key and scale; any other set (or all twelve) stays chromatic
    const notes: boolean[] = [];
    for (let w = 36; w < 39; w++) for (let k = 0; k < 4; k++) notes.push(((ints[w] >>> (8 * k)) & 0xff) !== 0);
    const on = notes.map((x, i) => (x ? i : -1)).filter(i => i >= 0);
    const SHAPES: [number, number[]][] = [[1, [0, 2, 4, 5, 7, 9, 11]], [3, [0, 2, 4, 7, 9]], [5, [0, 2, 3, 5, 7, 8, 11]]];
    let found: { key: number; scale: number } | null = on.length === 12 ? { key: 0, scale: 0 } : null;
    for (const [scale, iv] of SHAPES) for (let k = 0; k < 12 && !found; k++) {
      const set = iv.map(x => (x + k) % 12).sort((a, b) => a - b);
      if (set.length === on.length && set.every((x, i) => x === on[i])) found = { key: k, scale };
    }
    if (found) { fx.params = { ...fx.params, key: found.key, scale: found.scale }; fx.preset = null; }
  } else if (name === 'fruity chorus' && fx.type === 'ichorus' && ints.length >= 13) {
    // [version, delay, depth, stereo, 3 LFO rates, 3 LFO waves, cross type, cross cutoff, wet only]
    // (fileformats.org); FL's own defaults (0.5, 0.45, 0.333, 0.3 / 0.5 / 0.7, 0.5) are 512, 2250,
    // 341, 1500 / 2500 / 3500 and 2500, so delay and stereo are /1024 and the rest /5000
    const n = (v: number, d: number) => clamp(v / d, 0, 1), rate = (v: number) => Math.round(0.187 * Math.pow(12.5, n(v, 5000)) * 100) / 100;
    fx.params = {
      ...fx.params,
      delay: n(ints[1], 1024) * 30, depth: clamp(n(ints[2], 5000) * 11.1, 0, 20), stereo: n(ints[3], 1024) * 270,
      f1: rate(ints[4]), f2: rate(ints[5]), f3: rate(ints[6]),
      ...(ints[7] <= 2 ? { w1: ints[7] } : {}), ...(ints[8] <= 2 ? { w2: ints[8] } : {}), ...(ints[9] <= 2 ? { w3: ints[9] } : {}),
      ctype: ints[10] ? 1 : 0, ccut: Math.round(20 * Math.pow(1000, n(ints[11], 5000))), wetonly: ints[12] ? 1 : 0,
    };
    fx.preset = null;
  }
}

/**
 * FL's mixer-insert EQ frequency (0..65536) in Hz. PyFLP gives the ends (0 = 10 Hz, 65536 = 16 kHz)
 * and the bands' defaults (5777 = 90 Hz, 33145 = 1.5 kHz, 55825 = 8 kHz); between them the scale
 * is taken as straight in log-frequency.
 */
const FL_EQ_F: [number, number][] = [[0, 10], [5777, 90], [33145, 1500], [55825, 8000], [65536, 16000]];
export function flEqFreq(v: number): number {
  const x = clamp(v, 0, 65536);
  for (let i = 1; i < FL_EQ_F.length; i++) {
    const [x0, f0] = FL_EQ_F[i - 1], [x1, f1] = FL_EQ_F[i];
    if (x <= x1) return f0 * Math.pow(f1 / f0, (x - x0) / (x1 - x0));
  }
  return 16000;
}

/** FL's insert EQ (`FlPlugin.insEq`) as the strip EQ's bands, inside the strip EQ's ranges. */
export function flStripEq(e: number[]): Partial<StripEq> | null {
  if (e.length < 6) return null;
  const g = (v: number) => Math.round(clamp(v / 100, -18, 18) * 10) / 10;
  const f = (v: number, a: number, b: number) => Math.round(clamp(flEqFreq(v), a, b));
  return { on: true, lo: g(e[0]), mid: g(e[1]), hi: g(e[2]), loF: f(e[3], 20, 1000), midF: f(e[4], 100, 10000), hiF: f(e[5], 1000, 20000) };
}

/**
 * Fruity Convolver's knobs and curves on ours. Dry, wet, the separations (left = wider, right =
 * mono), self-convolution and the EQ amount are thousandths. FL publishes no scale for the other
 * two: the delay is taken as milliseconds and the stretch as an octave down and up (half to twice
 * as long).
 */
export function applyFlConvolver(fx: Fx, c: FlConvolver) {
  const pct = (v: number, lo = 0) => clamp(v / 10, lo, 100);
  fx.params = {
    ...fx.params,
    dry: pct(c.dry), wet: pct(c.wet), insep: pct(c.inSep, -100), wetsep: pct(c.wetSep, -100), pre: clamp(c.delay, 0, 1000),
    len: clamp(100 * 2 ** (c.stretch / 1000), 50, 200), self: pct(c.selfConv), eqamt: pct(c.eqAmount), norm: c.normalize ? 1 : 0,
  };
  const slot = (name: string, pts: FlConvolver['volume']) => ({ name, points: pts.length > 1 ? pts.map(([t, v, tension]) => ({ t, v, ...(tension ? { tension } : {}) })) : [{ t: 0, v: 0.5 }, { t: 1, v: 0.5 }] });
  if (c.volume.length || c.eq.length) fx.maps = { time: [], vol: [slot('Volume', c.volume), slot('EQ', c.eq)] };
  fx.preset = null;
}
