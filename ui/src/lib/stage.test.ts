import { describe, expect, it } from 'vitest';
import { dbDistance, fanOut, NEAR, orbPlace, placeToMix, snapPan, stageInserts } from './stage';
import { VOL_UNITY, type Project } from '../api/types';

describe('the Stage geometry', () => {
  it('puts a loud insert near you and a quiet one at the back', () => {
    expect(orbPlace(1, 0).d).toBeCloseTo(NEAR);
    expect(orbPlace(0, 0).d).toBe(1);
    expect(orbPlace(0.002, 0).d).toBe(1); // far below the edge's -40 dB: at the edge
    expect(orbPlace(0.5, 0).a).toBeCloseTo(Math.PI / 2); // centre = straight ahead
  });
  it('spaces the levels evenly in dB: each ring is the same step quieter', () => {
    const d = (db: number) => dbDistance(db);
    expect(d(-12) - d(0)).toBeCloseTo(d(-24) - d(-12));
    expect(placeToMix(0, d(0) * 300, 300).vol).toBeCloseTo(VOL_UNITY, 2);
  });
  it('turns the pan into a direction: left of you is panned left', () => {
    expect(Math.cos(orbPlace(0.5, -1).a)).toBeLessThan(0);
    expect(Math.cos(orbPlace(0.5, 1).a)).toBeGreaterThan(0);
  });
  it('reads back the fader and pan it drew (a drag that does not move changes nothing)', () => {
    for (const [vol, pan] of [[0.79, 0], [0.4, -0.6], [0.95, 0.35], [0.3, 1]]) {
      const { d, a } = orbPlace(vol, pan), r = 300;
      const back = placeToMix(Math.cos(a) * d * r, Math.sin(a) * d * r, r);
      expect(back.vol).toBeCloseTo(vol, 2);
      expect(back.pan).toBeCloseTo(pan, 2);
    }
  });
  it('keeps a drag past the edge or behind you on the stage', () => {
    expect(placeToMix(0, 900, 300).vol).toBe(0);
    expect(placeToMix(0, 0, 300).vol).toBeCloseTo(1, 2); // +6 dB, the fader's top
    expect(placeToMix(-200, -80, 300).pan).toBe(-1); // behind and left: hard left, never flipped right
  });
  it('snaps a nearly centred pan to the centre', () => {
    expect(snapPan(0.02)).toBe(0);
    expect(snapPan(-0.2)).toBe(-0.2);
  });
  it('shows the inserts something plays into, in Mixer order, never the Master', () => {
    const ins = (id: number, sends: number[] = []) => ({ id, name: 'I' + id, color: '#fff', vol: 0.8, pan: 0, muted: false, solo: false, fx: [], sends: sends.map(to => ({ to, gain: 1 })) });
    const p = {
      inserts: [ins(0), ins(1), ins(2, [5]), ins(3), ins(4), ins(5)],
      tracks: [{ insert: 2 }, { insert: 3 }, { insert: 0 }],
      clips: [{ track: 0 }, { track: 2 }],
      channels: [{ insert: 4 }, { insert: null }],
    } as unknown as Project;
    expect(stageInserts(p)).toEqual([2, 4, 5]); // track 2 has no clips: insert 3 is empty
  });
  it('fans out orbs on the same spot so none hides another, each with its way back to the true spot', () => {
    const out = fanOut([{ x: 100, y: 100 }, { x: 101, y: 100 }, { x: 100, y: 101 }, { x: 300, y: 100 }], 34);
    expect(out[3]).toEqual({ x: 300, y: 100, tx: 0, ty: 0 }); // alone: untouched
    const ring = out.slice(0, 3);
    for (const a of ring) for (const b of ring) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(30);
    expect(ring[0].x + ring[0].tx).toBeCloseTo(100);
    expect(ring[2].y + ring[2].ty).toBeCloseTo(101);
  });
});
