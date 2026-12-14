import { describe, expect, it } from 'vitest';
import type { Insert } from '../api/types';
import { diagnose, faderBy, type Heard, type InsStat } from './mixDoctor';

const ins = (id: number, name: string, extra: Partial<Insert> = {}): Insert =>
  ({ id, name, color: '#fff', vol: 0.7937, pan: 0, muted: false, solo: false, fx: [], ...extra });
const st = (peak: number, rms: number, n = 100, l = rms, r = rms): InsStat => ({ peak, rmsSum: rms * n, lSum: l * n, rSum: r * n, active: n });
const heard = (m: [number, InsStat][]): Heard => ({ frames: 100, ins: new Map(m), collisions: [] });
const name = (id: number) => ['Master', 'Kick', '808', 'Vocal', 'Hats'][id] ?? String(id);
const project = [ins(0, 'Master'), ins(1, 'Kick'), ins(2, '808'), ins(3, 'Vocal'), ins(4, 'Hats')];

describe('Mix Doctor', () => {
  it('moves a fader by decibels and keeps a closed one closed', () => {
    const t = faderBy(0.7937, -6);
    expect(20 * Math.log10(2 * t ** 3)).toBeCloseTo(-6, 1);
    expect(faderBy(0, 6)).toBe(0);
    expect(faderBy(0.99, 12)).toBe(1);
  });

  it('says nothing played when the master was silent', () => {
    expect(diagnose(project, heard([[0, st(0, 0, 0)]]), name).map(p => p.key)).toEqual(['silent']);
  });

  it('finds clipping, a buried vocal and a one-sided sound', () => {
    const h = heard([[0, st(1.4, 0.4)], [1, st(0.9, 0.3)], [2, st(0.8, 0.3)], [3, st(0.1, 0.03)], [4, st(0.2, 0.05, 100, 0.1, 0.002)]]);
    const keys = diagnose(project, h, name).map(p => p.key);
    expect(keys[0]).toBe('master-clip');
    expect(keys).toContain('buried-3');
    expect(keys).toContain('side-4');
  });

  it('turns solo off first and reports a healthy mix as empty', () => {
    const h = heard([[0, st(0.7, 0.2)], [1, st(0.5, 0.1)], [2, st(0.5, 0.1)], [3, st(0.5, 0.08)], [4, st(0.3, 0.05)]]);
    expect(diagnose(project, h, name)).toEqual([]);
    const solo = project.map(m => (m.id === 2 ? { ...m, solo: true } : m));
    expect(diagnose(solo, h, name)[0].key).toBe('solo');
  });
});
