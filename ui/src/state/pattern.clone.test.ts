import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { MockBackend } from '../api/mock';
const noop = () => {};
beforeAll(() => {
  const doc = { addEventListener: noop, removeEventListener: noop };
  vi.stubGlobal('window', { addEventListener: noop, removeEventListener: noop, innerWidth: 1600, innerHeight: 900, setTimeout, document: doc });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: noop, removeItem: noop });
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => setTimeout(cb, 0));
});

let mock: MockBackend;
let store: typeof import('./store');
let pattern: typeof import('./pattern');

beforeEach(async () => {
  vi.resetModules();
  const backend = await import('../api/backend');
  mock = (await backend.getBackend()) as MockBackend;
  store = await import('./store');
  pattern = await import('./pattern');
  await mock.on('state', store.replaceState); // main.tsx wires this in the app
  await mock.projectOpen();
  store.replaceState(await mock.getState());
});
afterEach(() => {
  mock.dispose();
});

it('several channels are cloned in one undo step, each below its original, and stay selected', async () => {
  const [a, , c] = pattern.channels(), pt = store.S.project.patterns[0];
  await mock.applyOps([{ op: 'putPattern', pattern: { ...pt, notes: [{ ch: a.id, step: 0, len: 1 }, { ch: c.id, step: 4, len: 1, p: 40 }], channelLoops: { [String(c.id)]: 8 } } }]);
  await (await import('./edit')).settled();
  store.replaceState(await mock.getState());
  const before = pattern.channels().map(x => x.id);
  pattern.cloneChannels([a, c]);
  await (await import('./edit')).settled();
  store.replaceState(await mock.getState());
  const now = pattern.channels(), i = now.findIndex(x => x.id === a.id), j = now.findIndex(x => x.id === c.id);
  expect([now[i + 1].name, now[j + 1].name]).toEqual([a.name + ' 2', c.name + ' 2']);
  const p = store.S.project.patterns[0];
  expect(p.notes.find(n => n.ch === now[j + 1].id)).toMatchObject({ step: 4, p: 40 });
  expect(p.channelLoops?.[String(now[j + 1].id)]).toBe(8);
  expect(pattern.selectedChannels().map(x => x.id)).toEqual([now[i + 1].id, now[j + 1].id]);
  await mock.undo();
  store.replaceState(await mock.getState());
  expect(pattern.channels().map(x => x.id)).toEqual(before);
});

it('transposes several channels together, here or in every pattern, or not at all', async () => {
  const [a, b, c] = pattern.channels(), pt = store.S.project.patterns[0];
  const settled = async () => { await (await import('./edit')).settled(); store.replaceState(await mock.getState()); };
  const notes = [{ ch: a.id, step: 0, len: 1, p: 60 }, { ch: b.id, step: 0, len: 1, p: 120 }, { ch: c.id, step: 0, len: 1, p: 50 }];
  await mock.applyOps([{ op: 'putPattern', pattern: { ...pt, notes } }, { op: 'putPattern', pattern: { ...pt, id: 9876, name: 'Other', notes } }]);
  await settled();
  pattern.setCurPattern(pt.id);
  const keys = (id: number) => store.S.project.patterns.find(p => p.id === id)!.notes.map(n => n.p);
  pattern.transposeRack([a, b], 3); await settled();
  expect([keys(pt.id), keys(9876)]).toEqual([[63, 123, 50], [60, 120, 50]]);
  await mock.undo(); await settled();
  expect(keys(pt.id)).toEqual([60, 120, 50]);
  pattern.transposeRack([a, b], -12, true); await settled();
  expect([keys(pt.id), keys(9876)]).toEqual([[48, 108, 50], [48, 108, 50]]);
  // 108 + 24 is off the keyboard: neither channel moves
  pattern.transposeRack([a, b], 24); await settled();
  expect(keys(pt.id)).toEqual([48, 108, 50]);
});

it('cloneChannel keeps the loop, so the clone plays like the original', async () => {
  const pt = store.S.project.patterns[0];
  const hat = pattern.channels().find(c => c.name === 'Hat')!;
  const notes = [{ ch: hat.id, step: 0, len: 1, trig: true }, { ch: hat.id, step: 2, len: 1, trig: true }];
  await mock.applyOps([{ op: 'putPattern', pattern: { ...pt, notes, channelLoops: { [String(hat.id)]: 3 } } }]);
  store.replaceState(await mock.getState());

  await pattern.cloneChannel(pattern.channels().find(c => c.id === hat.id)!);

  const clone = pattern.channels().find(c => c.name === 'Hat 2')!;
  const p1 = store.S.project.patterns[0];
  expect(p1.notes.some(n => n.ch === clone.id)).toBe(true);
  expect(p1.notes.filter(n => n.ch === clone.id).map(n => n.step).sort((a, b) => a - b)).toEqual([0, 2]);
  expect(p1.channelLoops?.[String(clone.id)]).toBe(3);
  // the original keeps its own loop
  expect(p1.channelLoops?.[String(hat.id)]).toBe(3);
});
