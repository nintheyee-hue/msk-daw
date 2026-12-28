import { describe, expect, it } from 'vitest';
import type { Fx } from '../api/types';
import { applyFlSettings, peq2Bands } from './flSettings';

// The saved words of FL's own factory presets (and the plugin database defaults), read into our effects.
const read = (name: string, type: string, ints: number[], params: Record<string, number> = {}) => {
  const fx = { id: 1, type, params, bypass: false, preset: 'x' } as unknown as Fx;
  applyFlSettings(fx, name, ints);
  return fx;
};
const p = (...a: Parameters<typeof read>) => read(...a).params;

describe('Fruity Compressor', () => {
  it('reads every version it was saved in, and TCR from the type, not from "Report latency"', () => {
    expect(p('Fruity Compressor', 'comp', [2, -160, 30, 90, 180, 440, 3, 1])).toMatchObject({ thr: -16, ratio: 3, gain: 9, att: 18, rel: 440, knee: 3, tcr: 0 });
    expect(p('Fruity Compressor', 'comp', [2, -200, 66, 90, 150, 438, 6, 1])).toMatchObject({ knee: 2, tcr: 1 }); // Vintage/R
    expect(p('Fruity Compressor', 'comp', [2, -130, 100, 130, 0, 800, 4, 0])).toMatchObject({ knee: 0, tcr: 1 }); // Hard/R
    expect(p('Fruity Compressor', 'comp', [1, -102, 73, 4, 87, 710, 1])).toMatchObject({ thr: -10.2, knee: 1, tcr: 0 });
  });
});

describe('Fruity Limiter', () => {
  const lim = (thr: number, knee: number, ratio: number, v = 7) => p('Fruity Limiter', 'ilimit', [v, 1000, 1000, 1000, 1115, 3, 5000, 3, 2882, thr, knee, ratio, 0, 6666, 1, 650, 1000, 0, 4187]);
  it('takes the knee before the ratio: a knee alone does not compress', () => {
    expect(lim(304, 456, 0)).toMatchObject({ knee: 45.6, ratio: 1 });
    expect(lim(296, 0, 868)).toMatchObject({ knee: 0, ratio: 7.58, thr: -10.6 });
  });
  it('reads the older versions too, and a ratio below 1:1', () => {
    expect(lim(200, 0, 1000, 6).ratio).toBe(30);
    expect(lim(192, 0, -776, 5).ratio).toBe(0.56); // FL's "Drum expanding"
  });
});

describe('the equalizers', () => {
  it('Parametric EQ 2: a steep order counts like a gentle one, and old versions are read', () => {
    const w = [3, -1800, 0, 0, 0, 0, 0, 0, 10923, 20000, 25486, 32768, 40050, 47332, 54613, 40124, 25412, 25412, 25412, 25412, 25412, 40124, 3, 6, 6, 6, 6, 6, 7, -3, 0, 0, 0, 0, 0, 1, 0];
    const r = peq2Bands(w)!;
    expect(r.bands[0]).toMatchObject({ type: 'lowcut', slope: 48, f: 63 });
    expect(r.bands[6]).toMatchObject({ type: 'highshelf', f: 6324 });
  });
  it('the first Parametric EQ: FL\'s "11khz limit" lands on 11 kHz, an unused band is off', () => {
    const fx = read('Fruity Parametric EQ', 'eq', [-1800, -1800, 150, 200, 150, 0, 0, 3328, 61495, 60275, 0, 0, 0, 0, 33024, 32000, 16384, 0, 0, 0, 0, 5, 7, 6, 0, 0, 0, 0, 128]);
    expect(fx.bands).toHaveLength(7);
    expect(fx.bands![2]).toMatchObject({ on: true, type: 'peak', g: 1.5 });
    expect(fx.bands![2].f / 11000).toBeCloseTo(1, 2);
    expect(fx.bands![3].on).toBe(false);
    expect(fx.params.out).toBeCloseTo(0);
  });
});

describe('delays, reverbs and modulation', () => {
  it('Delay Bank: banks, their mode, time in steps and the low pass in the feedback', () => {
    const w = Array(198).fill(0); w.splice(0, 5, 16, 128, 128, 128, 96);
    const bank = (k: number, v: number[], fbType: number, mode: number, on: number) => { w.splice(5 + 16 * k, 16, ...v); w[134 + 8 * k + 2] = fbType; w[134 + 8 * k + 4] = mode << 8; w[134 + 8 * k + 7] = (on << 8) | (1 << 24); };
    bank(0, [0, 128, 33145, 17500, 0, 0, 64, 0, 1440, 0, 33145, 17500, 0, 0, 128, 0], 1, 1, 1);
    bank(1, [-64, 64, 33145, 17500, 0, 0, 32, 0, 1920, 0, 33145, 17500, 0, 0, 128, -64], 0, 3, 1);
    expect(p('Fruity Delay Bank', 'idbank', w)).toMatchObject({
      dry: 100, fb: 75, b1on: 1, b1time: 3, b1mode: 2, b1fb: 50, b1cut: 1500,
      b2on: 1, b2time: 4, b2mode: 3, b2in: 50, b2pan: -50, b2next: -50, b2cut: 22000, b3on: 0,
    });
  });
  it('Reeverb: the decays and cutoffs of FL\'s rooms', () => {
    expect(p('Fruity Reeverb', 'irevc', [1, 1789, 9503, 0, 23069, 65536, 20, 1966, 9437, 65536, 19792])).toMatchObject({ hcut: 2900, hdamp: 2880, dec: 0.6, color: 2, dry: 100, diff: 100 });
    expect(p('Fruity Reeverb', 'irevc', [1, 338, 4981, 70, 59113, 65536, 28, 14746, 7930, 65536, 26345])).toMatchObject({ dec: 4.5, pre: 70, color: 3 });
  });
  it('Reeverb 2 without modulation has none here either', () => {
    expect(p('Fruity Reeverb 2', 'ireverb', [10001, 19, 89, 27, 40, 100, 45, 31, 300, 298, 0, 128, 128, 45, 684, 0], { mod: 20 }).mod).toBe(0);
    expect(p('Fruity Reeverb 2', 'ireverb', [10000, 75, 16, 0, 68, 100, 19, 107, 103, 500, 0, 128, 64, 48], { mod: 20 }).mod).toBe(0);
  });
  it('Flanger and Phaser', () => {
    expect(p('Fruity Flanger', 'iflanger', [1, 512, 2000, 2000, 119, 0, 1024, 24, 1024, 0, 5000, 2500, 0])).toMatchObject({ delay: 10, rate: 2, phase: 119, shape: 100, feed: 24, invfb: 1, invwet: 0, dry: 0, wet: -6, cross: -60 });
    expect(p('Fruity Phaser', 'iphaser', [1, 2500, 0, 1000, 1024, 512, 7, 400, 512, 2500])).toMatchObject({ sweep: 50, dmin: 20, dmax: 20000, range: 1, stereo: 180, stages: 7, fb: 40, mix: 50, gain: 0 });
  });
});

describe('Maximus and Stereo Shaper', () => {
  it('Maximus: band switches, crossovers and gains, and a file laid out the old way is left alone', () => {
    const strip = (pre: number, post: number, mode: number) => [pre, post, 0, 0, 852, 1115, 0, 2, 5000, 3, 2882, 0, mode];
    const w = [917507, 19800, 1, 48065, 1, 1115, 500, 32768, 1, ...strip(1316, 1000, 0), ...strip(1000, 1500, 1), ...strip(1000, 1000, 3), ...strip(1000, 1000, 0)];
    expect(p('Maximus', 'imaximus', w)).toMatchObject({ lo_pre: 6.3, lo_ceil: -3, lo_mode: 0, mid_post: 10, mid_mode: 1, hi_mode: 3, m_mode: 1, lmhmix: 50, lowf: 161, highf: 3172 });
    expect(p('Maximus', 'imaximus', [2, 0, ...w.slice(1)], { lo_pre: 0 })).toEqual({ lo_pre: 0 });
  });
  it('Stereo Shaper: FL\'s own matrix presets', () => {
    const s = (...w: number[]) => p('Fruity Stereo Shaper', 'ishaper', w);
    expect(s(0, 0, 12800, 0, 12800, 0, 0, 0, 1)).toMatchObject({ ll: 100, rl: 0, lr: 100, rr: 0, pre: 1 }); // LR to LL
    expect(s(0, 12800, 0, 12800, 0, 0, 0, 0, 1)).toMatchObject({ ll: 0, rl: 100, lr: 0, rr: 100 }); // LR to RR
    expect(s(0, 8076, 8076, -8076, 8076, 0, 0, 0, 0)).toMatchObject({ ll: 50, rl: 50, lr: 50, rr: -50, pre: 0 }); // LR to MS
    expect(s(0, 0, 19000, 19000, 0, 0, 0, 0, 1).ll).toBe(181);
  });
});
