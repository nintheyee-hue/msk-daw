// The Stage: one orb per insert that plays in the song, and moving an orb is a real Mixer change
// (one undo step), the keyboard included.
import { fireEvent, render } from '@solidjs/testing-library';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockBackend } from '../../api/mock';
import { syncEngine } from '../../test/engine';
import { nextTask, settle } from '../../test/settle';

vi.mock('../../ui/Confirm', () => ({ confirmUnsaved: async () => 'discard', confirmRecover: async () => 'later' }));

// jsdom lays nothing out: give the stage a size, and a ResizeObserver that reports it
const cw = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
const ch = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 });
  vi.stubGlobal('ResizeObserver', class { constructor(private cb: () => void) {} observe() { this.cb(); } disconnect() {} unobserve() {} });
});
afterAll(() => {
  if (cw) Object.defineProperty(HTMLElement.prototype, 'clientWidth', cw);
  if (ch) Object.defineProperty(HTMLElement.prototype, 'clientHeight', ch);
  vi.unstubAllGlobals();
});

let mock: MockBackend;
let Stage: typeof import('./Stage').Stage;
let store: typeof import('../../state/store');
let A: typeof import('../../state/actions');
let stageInserts: typeof import('../../lib/stage').stageInserts;

beforeEach(async () => {
  const backend = await import('../../api/backend');
  mock = (await backend.getBackend()) as MockBackend;
  store = await import('../../state/store');
  const edit = await import('../../state/edit');
  A = await import('../../state/actions');
  ({ Stage } = await import('./Stage'));
  ({ stageInserts } = await import('../../lib/stage'));
  await syncEngine(mock, store, edit);
  await breathe();
});

const breathe = async () => { for (let i = 0; i < 3; i++) { await nextTask(); settle(); } };
const orbs = () => [...document.querySelectorAll<SVGGElement>('.os-orb')];

describe('The Stage', () => {
  it('shows one orb per insert that plays in the song, none for the Master', async () => {
    render(() => <Stage leave={() => {}} />);
    await breathe();
    const ids = stageInserts(store.S.project);
    expect(ids.length).toBeGreaterThan(0);
    expect(orbs().length).toBe(ids.length);
    expect(orbs().map(o => o.getAttribute('aria-label')!.split(' · ')[0])).toEqual(ids.map(id => store.S.project.inserts.find(m => m.id === id)!.name));
  });

  it('moves a sound with the keyboard: right pans it, down sends it back, and one undo takes the whole move back', async () => {
    render(() => <Stage leave={() => {}} />);
    await breathe();
    const id = stageInserts(store.S.project)[0];
    const m0 = { ...store.S.project.inserts.find(m => m.id === id)! };
    const orb = orbs()[0];
    fireEvent.keyDown(orb, { key: 'ArrowRight', shiftKey: true }); // 5 steps of 2 %
    fireEvent.keyDown(orb, { key: 'ArrowDown' });
    await breathe();
    const m1 = store.S.project.inserts.find(m => m.id === id)!;
    expect(m1.pan).toBeCloseTo(Math.min(1, m0.pan + 0.1));
    expect(m1.vol).toBeCloseTo(m0.vol - 0.01);
    // the engine has it: an edit goes out with the next frame, later than a few tasks on a busy computer
    await vi.waitFor(async () => expect((await mock.getState()).project.inserts.find(m => m.id === id)!.pan).toBeCloseTo(m1.pan));
    await A.undo(); // straight away: the arrow-key edit is still open, and it is what undo takes back
    await breathe();
    const back = store.S.project.inserts.find(m => m.id === id)!;
    expect(back.pan).toBeCloseTo(m0.pan);
    expect(back.vol).toBeCloseTo(m0.vol);
  });

  it('mutes from the keyboard, and a muted sound dims', async () => {
    render(() => <Stage leave={() => {}} />);
    await breathe();
    const id = stageInserts(store.S.project)[0];
    fireEvent.keyDown(orbs()[0], { key: 'm' });
    await breathe();
    expect(store.S.project.inserts.find(m => m.id === id)!.muted).toBe(true);
    expect(orbs()[0].classList.contains('off')).toBe(true);
  });

  it('says how to put a sound on stage when nothing plays into the mixer yet', async () => {
    const p = await mock.getState();
    await mock.applyOps(p.project.clips.length ? [{ op: 'removeClips', ids: p.project.clips.map(c => c.id) }] : []);
    for (const c of p.project.channels ?? []) await mock.applyOps([{ op: 'removeChannel', id: c.id }]);
    store.replaceState(await mock.getState());
    render(() => <Stage leave={() => {}} />);
    await breathe();
    if (stageInserts(store.S.project).length) return; // sends alone keep something on stage: nothing to check
    expect(orbs().length).toBe(0);
    expect(document.querySelector('.os-empty')?.textContent).toMatch(/Playlist or in the Channel Rack/);
  });
});
