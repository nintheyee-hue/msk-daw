import { describe, expect, it } from 'vitest';
import { encodeFrame, TelemetryDecoder } from './telemetry';

const base = { seq: 1, beat: 0, playing: true, recording: false, previewing: false, inLevel: 0, previewPos: -1, cpu: 0.2, ins: [], fx: [], rec: null };

describe('the CPU readout in telemetry', () => {
  it('splits effects from instruments by their tag and keeps the ids', () => {
    const d = new TelemetryDecoder();
    expect(d.decode(encodeFrame({ ...base, costs: [{ id: 41, inst: false, share: 0.02 }, { id: 7, inst: true, share: 0.31 }] }))).toBe(true);
    expect(d.frame.cpuFx.get(41)).toBeCloseTo(0.02);
    expect(d.frame.cpuChan.get(7)).toBeCloseTo(0.31);
    expect(d.frame.cpuFx.has(7)).toBe(false);
  });

  it('forgets what the next frame no longer reports (a removed plugin)', () => {
    const d = new TelemetryDecoder();
    d.decode(encodeFrame({ ...base, costs: [{ id: 41, inst: false, share: 0.02 }] }));
    d.decode(encodeFrame({ ...base, costs: [] }));
    expect(d.frame.cpuFx.size).toBe(0);
  });

  it('reads an older frame without the readout as empty', () => {
    const d = new TelemetryDecoder();
    const buf = encodeFrame({ ...base });
    expect(d.decode(buf.slice(0, buf.byteLength - 4))).toBe(true);
    expect(d.frame.cpuFx.size + d.frame.cpuChan.size).toBe(0);
  });
});
