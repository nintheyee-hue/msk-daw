import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockBackend } from '../api/mock';
import type { Clip, StateDto } from '../api/types';
import { syncEngine } from '../test/engine';

// After an edit of ours the engine's state is taken in full once the interface is idle. What the engine
// does by itself in between (a take that lands, a change from the CLI) must not be drawn over by it.
const noop = () => {};
let whenIdle: (() => void)[] = [];
beforeAll(() => {
  const doc = { addEventListener: noop, removeEventListener: noop };
  vi.stubGlobal('window', { addEventListener: noop, removeEventListener: noop, innerWidth: 1600, innerHeight: 900, setTimeout, document: doc });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => setTimeout(cb, 0));
  vi.stubGlobal('requestIdleCallback', (cb: () => void) => { whenIdle.push(cb); });
});

let mock: MockBackend;
let store: typeof import('./store');
let edit: typeof import('./edit');
/** What the engine makes of the project on the way (it may round or correct what we sent). */
let engineSays: (dto: StateDto) => StateDto;

beforeEach(async () => {
  vi.resetModules();
  whenIdle = [];
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: noop, removeItem: noop });
  const backend = await import('../api/backend');
  mock = (await backend.getBackend()) as MockBackend;
  edit = await import('./edit');
  store = await import('./store');
  engineSays = dto => dto;
  await mock.on('state', dto => edit.onStateEvent(engineSays(dto)));
  await mock.projectOpen();
  await syncEngine(mock, store, edit);
  whenIdle = [];
});

const clip = (id: number): Clip => store.plain(store.S.project.clips.find(c => c.id === id)!);
/** Our own edit, answered; its full state waits for an idle moment. */
async function editOfOurs(id: number, start: number) {
  edit.commit([{ op: 'putClips', clips: [{ ...clip(id), start }] }], 'test: move');
  await vi.waitFor(() => expect(whenIdle.length).toBe(1));
}

describe('the full state of an edit, taken when idle', () => {
  it('does not undo on screen what the engine changed after it', async () => {
    const [a, b] = store.S.project.clips.map(c => c.id);
    await editOfOurs(a, 12);
    await mock.applyOps([{ op: 'putClips', clips: [{ ...clip(b), start: 20 }] }]); // not through the interface
    await vi.waitFor(() => expect(clip(b).start).toBe(20));
    const shown = store.S.revision;
    whenIdle.forEach(f => f());
    expect(clip(b).start, 'still where the engine has it').toBe(20);
    expect(clip(a).start).toBe(12);
    expect(store.S.revision).toBe(shown);
  });

  it('is still taken when nothing came after it', async () => {
    const a = store.S.project.clips[0].id;
    engineSays = dto => ({ ...dto, project: { ...dto.project, bpm: 99 } });
    await editOfOurs(a, 12);
    expect(store.S.project.bpm).not.toBe(99);
    whenIdle.forEach(f => f());
    expect(store.S.project.bpm).toBe(99);
    expect(clip(a).start).toBe(12);
  });
});
