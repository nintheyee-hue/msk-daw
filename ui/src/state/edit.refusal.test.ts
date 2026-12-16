import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockBackend } from '../api/mock';
import type { Clip, Op } from '../api/types';
import { syncEngine } from '../test/engine';

// A clip that snaps back when it is dragged was refused by the engine. Every refusal (a commit,
// a drag frame, a drag's last frame) goes to app.log with the engine's reason and where the clip
// was going, once per label and reason while it repeats, so the next report can be traced.
const noop = () => {};
beforeAll(() => {
  const doc = { addEventListener: noop, removeEventListener: noop };
  vi.stubGlobal('window', { addEventListener: noop, removeEventListener: noop, innerWidth: 1600, innerHeight: 900, setTimeout, document: doc });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => setTimeout(cb, 0));
});

let mock: MockBackend;
let store: typeof import('./store');
let edit: typeof import('./edit');
const sync = () => syncEngine(mock, store, edit);

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  const backend = await import('../api/backend');
  mock = (await backend.getBackend()) as MockBackend;
  edit = await import('./edit');
  store = await import('./store');
  await mock.on('state', edit.onStateEvent);
  await mock.projectOpen();
  await sync();
});

const firstClip = (): Clip => {
  const c = store.S.project.clips[0];
  if (!c) throw new Error('the demo project has no clip');
  return store.plain(c);
};
const moved = (c: Clip, start: number): Op[] => [{ op: 'putClips', clips: [{ ...c, start }] }];
const refusals = (log: { mock: { calls: unknown[][] } }) => log.mock.calls.map(a => String(a[0])).filter(m => m.startsWith('edit refused'));

describe('refused edits go to app.log', () => {
  it('a refused drag writes one line with the reason and where the clip was going, and snaps back', async () => {
    const c = firstClip();
    const log = vi.spyOn(mock, 'uiLog');
    vi.spyOn(mock, 'applyOps').mockRejectedValue(new Error('insert 7 does not exist'));

    const g = new edit.Gesture('Move clips');
    g.update(moved(c, c.start + 1));
    await new Promise(r => setTimeout(r, 20)); // the first frame flushes and is refused
    g.update(moved(c, c.start + 2));
    await new Promise(r => setTimeout(r, 20)); // a second frame, refused for the same reason
    g.end();
    await vi.waitFor(() => expect(refusals(log).length).toBeGreaterThan(0));
    await sync();

    const lines = refusals(log);
    expect(lines).toHaveLength(1); // the same label and reason, frame after frame: one line
    expect(lines[0]).toContain('Move clips');
    expect(lines[0]).toContain('insert 7 does not exist');
    expect(lines[0]).toContain(`${c.kind} ${c.id}→t${c.track}@${c.start + 1}`);
    // the refused move is not left on screen
    expect(store.S.project.clips.find(x => x.id === c.id)?.start).toBe(c.start);
  });

  it('a refused commit is logged, and a new reason writes again', async () => {
    const c = firstClip();
    const log = vi.spyOn(mock, 'uiLog');
    const apply = vi.spyOn(mock, 'applyOps');
    apply.mockRejectedValueOnce(new Error('clip has an invalid range'));
    expect(await edit.commit(moved(c, c.start + 4), 'Nudge')).toBe(false);
    apply.mockRejectedValueOnce(new Error('track 9 does not exist'));
    expect(await edit.commit(moved(c, c.start + 4), 'Nudge')).toBe(false);
    await sync();

    const lines = refusals(log);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('(Nudge): clip has an invalid range');
    expect(lines[1]).toContain('(Nudge): track 9 does not exist');
  });

  it('describes many clips briefly', () => {
    const c = firstClip();
    const clips = Array.from({ length: 6 }, (_, i) => ({ ...c, id: 100 + i, start: i * 4, insert: 3 }));
    const line = edit.describeRefusal('Move clips', [{ op: 'putClips', clips }, { op: 'removeClips', ids: [1, 2] }], new Error('no'));
    expect(line).toBe(`edit refused (Move clips): no · putClips ${c.kind} 100→t${c.track}@0 ins 3, ${c.kind} 101→t${c.track}@4 ins 3, `
      + `${c.kind} 102→t${c.track}@8 ins 3, ${c.kind} 103→t${c.track}@12 ins 3 +2; removeClips ×2`);
  });
});
