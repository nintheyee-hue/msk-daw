import { afterEach, describe, expect, it, vi } from 'vitest';
import { stateOf } from './backend';

/** A frame as app/src/state_event.rs writes it. */
const frame = (head: object, project: object) => {
  const enc = new TextEncoder(), h = enc.encode(JSON.stringify(head)), p = enc.encode(JSON.stringify(project)), out = new Uint8Array(4 + h.length + p.length);
  new DataView(out.buffer).setUint32(0, h.length, true); out.set(h, 4); out.set(p, 4 + h.length);
  return out.buffer;
};
const project = { nextId: 41, bpm: 128, notebook: 'Zażółć 🎹', patterns: [{ id: 3, notes: [] }] };
afterEach(() => vi.restoreAllMocks());

describe('a state from the engine', () => {
  it('has everything that was sent, also names that are not plain letters', () => {
    const s = stateOf(frame({ revision: 7, nextId: 41, dirty: true, undoLabel: 'Нота' }, project));
    expect(s).toMatchObject({ revision: 7, nextId: 41, dirty: true, undoLabel: 'Нота' });
    expect(s.project).toEqual(project);
    expect({ ...s }.project, 'and a copy of it too').toEqual(project);
  });
  it('reads the project only when it is asked for, and once', () => {
    const parse = vi.spyOn(JSON, 'parse'), s = stateOf(frame({ revision: 7 }, project));
    expect(s.revision).toBe(7);
    expect(parse).toHaveBeenCalledTimes(1);
    expect(s.project).toBe(s.project);
    expect(parse).toHaveBeenCalledTimes(2);
  });
});
