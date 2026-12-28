import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FlPreset } from '../api/backend';
import type { MockBackend } from '../api/mock';
import { syncEngine } from '../test/engine';
import type { PluginInfo } from '../api/types';

// A preset file dropped on an insert (state/actions.ts importFlPreset): what loads, with which
// settings, where it lands, and what the user is told about the rest.
const missing = vi.fn();
vi.mock('../ui/Confirm', () => ({ confirmUnsaved: async () => 'discard', confirmRecover: async () => 'later', showMissingPlugins: missing }));
beforeAll(() => {
  const noop = () => {};
  vi.stubGlobal('window', { addEventListener: noop, removeEventListener: noop, innerWidth: 1600, innerHeight: 900, setTimeout });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: noop, removeItem: noop });
});

let mock: MockBackend, A: typeof import('./actions'), store: typeof import('./store'), edit: typeof import('./edit'), ui: typeof import('./ui');
const G = '0123456789ABCDEF0123456789ABCDEF';
const proQ: PluginInfo = { format: 'vst3', path: 'C:/v/q.vst3', cid: G, name: 'Pro-Q 3', vendor: 'FabFilter', category: 'Fx' };
const sync = () => syncEngine(mock, store, edit);
const read = (p: Partial<FlPreset>) => vi.spyOn(mock, 'flPresetRead').mockResolvedValue({ kind: 'mixer', plugins: [], inserts: [], ...p } as never);
const ins = (id: number) => store.S.project.inserts.find(m => m.id === id)!;
let at: number;

beforeEach(async () => {
  vi.resetModules(); missing.mockClear();
  const backend = await import('../api/backend');
  mock = (await backend.getBackend()) as MockBackend;
  edit = await import('./edit'); A = await import('./actions'); store = await import('./store'); ui = await import('./ui');
  await sync();
  store.setS('catalog', await mock.fxCatalog());
  vi.spyOn(mock, 'pluginScan').mockResolvedValue({ plugins: [proQ], instruments: [], unavailable: {} });
  at = store.S.project.inserts.find(m => m.id !== 0 && m.fx.length > 0)!.id;
});

describe('dropping a preset file on an insert', () => {
  it('a mixer preset replaces the effects, brings a plugin with its settings, the mix knob, the fader and the bottom EQ, in one undo step', async () => {
    const before = store.plain(ins(at));
    read({
      plugins: [
        { internal: 'Fruity Wrapper', vstName: 'Pro-Q 3', vstGuid: G, vstFormat: 'vst3', vstState: 'STATE', insert: 0, slot: 1, mix: 0.5 },
        { internal: 'Fruity Soft Clipper', ints: [64, 128], insert: 0, slot: 0, enabled: false },
      ],
      inserts: [{ index: 0, pan: -0.25, eq: [300, 0, -200, 5777, 33145, 55825] }],
    });
    await A.importFlPreset('C:/p/voice.fst', at); await sync();
    const m = ins(at);
    expect(m.fx.map(f => f.type)).toEqual(['iclip', 'plugin']);
    expect(m.fx[0].bypass).toBe(true);
    expect(m.fx[1]).toMatchObject({ mix: 0.5, plugin: { name: 'Pro-Q 3', state: 'STATE' } });
    expect(m.pan).toBeCloseTo(-0.25);
    expect(m.eq).toMatchObject({ on: true, lo: 3, hi: -2, loF: 90 });
    expect(missing).not.toHaveBeenCalled();
    await A.undo(); await sync();
    expect(store.plain(ins(at)).fx).toEqual(before.fx);
  });
  it('a plugin that is not installed is named, and the ones that are still load', async () => {
    read({ plugins: [
      { internal: 'Fruity Wrapper', vstName: 'Pro-Q 3', vstGuid: G, vstFormat: 'vst3', insert: 0, slot: 0 },
      { internal: 'Fruity Wrapper', vstName: 'Nowhere Verb', vstVendor: 'Someone', insert: 0, slot: 1 },
    ] });
    await A.importFlPreset('C:/p/voice.fst', at); await sync();
    expect(ins(at).fx).toHaveLength(1);
    expect(missing).toHaveBeenCalledTimes(1);
    expect(missing.mock.calls[0]![2]).toMatchObject([{ name: 'Nowhere Verb', why: expect.stringContaining('Someone') }]);
  });
  it('when nothing in it can load, the effects that were there stay', async () => {
    const n = ins(at).fx.length;
    read({ plugins: [{ internal: 'Fruity Wrapper', vstName: 'Nowhere Verb', insert: 0, slot: 0 }] });
    await A.importFlPreset('C:/p/voice.fst', at); await sync();
    expect(ins(at).fx).toHaveLength(n);
    expect(missing).toHaveBeenCalled();
  });
  it('one plugin\'s own preset is added after what is there', async () => {
    const n = ins(at).fx.length;
    read({ kind: 'plugin', plugins: [{ internal: 'Fruity Wrapper', vstName: 'Pro-Q 3', vstGuid: G, vstFormat: 'vst3', vstState: 'S' }] });
    await A.importFlPreset('C:/p/air.vstpreset', at); await sync();
    expect(ins(at).fx).toHaveLength(n + 1);
    expect(ins(at).fx.at(-1)!.plugin).toMatchObject({ state: 'S' });
  });
  it('says so when the file cannot be read or holds nothing', async () => {
    const n = ins(at).fx.length;
    vi.spyOn(mock, 'flPresetRead').mockRejectedValueOnce(new Error('not a preset'));
    await A.importFlPreset('C:/p/bad.fst', at); expect(ui.U.readout).toContain('not a preset');
    read({}); await A.importFlPreset('C:/p/none.fst', at);
    expect(ui.U.readout).toContain('none.fst');
    expect(ins(at).fx).toHaveLength(n);
    expect(missing).not.toHaveBeenCalled();
  });
});
