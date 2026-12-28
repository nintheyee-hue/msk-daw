// @vitest-environment happy-dom
// Infinite Convolver's window: the impulse row (what it plays through), the two curves, and what
// a deleted sound does to it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@solidjs/web';
import engine from '../../lib/__fixtures__/fx-catalog.json';
import { be, getBackend } from '../../api/backend';
import type { MockBackend } from '../../api/mock';
import { applyOp } from '../../lib/applyOps';
import { setsLatency } from '../../lib/automation';
import { newFx } from '../../lib/presets';
import { sync } from '../../lib/reactive';
import { commit } from '../../state/edit';
import { setImpulse, sourceInUse } from '../../state/pattern';
import { findFx, plain, S, setS } from '../../state/store';
import { closeMenu, U } from '../../state/ui';
import { syncEngine } from '../../test/engine';
import { ConvPanel } from './ConvPanel';
import { InfConvViz } from './convolver';

let mock: MockBackend, off: (() => void) | undefined;
const ID = 9100;
const fx = () => findFx(ID)!.f;
beforeEach(async () => {
  mock = (await getBackend()) as MockBackend;
  const store = await import('../../state/store'), edit = await import('../../state/edit');
  await syncEngine(mock, store, edit);
  setS('catalog', await mock.fxCatalog());
  if (!findFx(ID)) commit([{ op: 'putFx', insertId: S.project.inserts[1].id, fx: newFx(S.catalog!, ID, 'iconv', 120) }], 'Add');
  sync();
});
afterEach(() => { off?.(); off = undefined; closeMenu(); document.body.innerHTML = ''; vi.restoreAllMocks(); });
const mount = () => {
  const el = document.body.appendChild(document.createElement('div'));
  off = render(() => <ConvPanel fx={fx()} />, el); sync();
  return el;
};

describe('the impulse row', () => {
  it('names the built-in space, lists the others and a sound of the project takes over', () => {
    const el = mount(), pick = el.querySelector<HTMLButtonElement>('.convpick')!, sound = S.project.sources[0];
    expect(pick.textContent).toBe('Hall');
    pick.click(); sync();
    const items = U.menu!.items.filter(i => i.t === 'item');
    expect(items.map(i => i.label)).toEqual(['Room', 'Plate', 'Hall', 'Church', 'Open a sound…']);
    expect(items.map(i => !!i.checked)).toEqual([false, false, true, false, false]);
    items[1].act!(); sync();
    expect(pick.textContent).toBe('Plate');
    setImpulse(ID, { source: sound.id }); sync();
    expect(pick.textContent).toBe(sound.name);
    expect(sourceInUse({ ...plain(S.project), clips: [], channels: [], comps: [] }, sound.id)).toBe(true);
    // back to a space: the sound is let go
    setImpulse(ID, { space: 0 }); sync();
    expect([fx().impulse, pick.textContent]).toEqual([undefined, 'Room']);
  });
  it('says when the sound\'s file is missing', () => {
    const el = mount(), id = S.project.sources[0].id;
    setImpulse(ID, { source: id }); sync();
    expect(el.querySelector('.convlost')).toBeNull();
    setS('missing', { [id]: 'gone' }); sync();
    expect(el.querySelector('.convlost')?.textContent).toContain('missing');
    setS('missing', {}); sync();
  });
});

describe('the edits (engine ops.rs)', () => {
  it('only a Convolver has an impulse, it is a sound of the project, and deleting that sound lets it go', () => {
    const p = plain(S.project), ins = p.inserts[1].id, id = p.sources[0].id, conv = { ...plain(fx()), impulse: id };
    expect(() => applyOp(p, { op: 'putFx', insertId: ins, fx: { id: 9101, type: 'gate', bypass: false, params: {}, impulse: id } })).toThrow(/Convolver/);
    expect(() => applyOp(p, { op: 'putFx', insertId: ins, fx: { ...conv, impulse: 424242 } })).toThrow(/no source/);
    applyOp(p, { op: 'putFx', insertId: ins, fx: conv });
    applyOp(p, { op: 'removeSource', id });
    expect('impulse' in p.inserts[1].fx.find(f => f.id === ID)!).toBe(false);
  });
  it('a curve, an impulse and a side-chain source show at once, before the engine answers', () => {
    const maps = { time: [], vol: [{ name: 'Volume', points: [{ t: 0, v: 1 }, { t: 1, v: 0 }] }] }, id = S.project.sources[0].id, to = S.project.inserts[1].id;
    commit([{ op: 'putFx', insertId: to, fx: { ...plain(fx()), maps, impulse: id } }], 'x'); sync();
    expect([plain(fx().maps), fx().impulse]).toEqual([maps, id]);
    const { maps: _m, impulse: _i, ...bare } = plain(fx());
    commit([{ op: 'putFx', insertId: to, fx: bare }], 'x'); sync();
    expect(['maps' in fx(), 'impulse' in fx()]).toEqual([false, false]);
    commit([{ op: 'putFx', insertId: to, fx: { ...bare, impulse: id } }, { op: 'removeSource', id }], 'x'); sync();
    expect('impulse' in fx()).toBe(false);
  });
  it("the mock's Convolver is the engine's", () => {
    const eng = engine as unknown as { types: Record<string, unknown>; presets: Record<string, unknown> };
    expect(JSON.parse(JSON.stringify(plain(S.catalog!.types.iconv!)))).toEqual(eng.types.iconv);
    expect(plain(S.catalog!.presets.iconv!)).toEqual(eng.presets.iconv);
  });
  it('the knobs that make the impulse anew are not automated, the live ones are', () => {
    expect(S.catalog!.types.iconv!.params.filter(p => !setsLatency('iconv', p.id)).map(p => p.id)).toEqual(['dry', 'wet', 'insep', 'wetsep', 'pre']);
  });
});

describe('the picture', () => {
  it('asks again until the engine has caught up with the last change, then rests', async () => {
    const view = { seconds: 1, peaks: [1], spectrum: [0] };
    const ask = vi.spyOn(be(), 'impulseView').mockResolvedValueOnce({ view: null, pending: true }).mockResolvedValueOnce({ view, pending: true }).mockResolvedValue({ view: { ...view, seconds: 2 }, pending: false });
    const v = new InfConvViz(ID);
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const frames = async (n: number) => { for (let i = 0; i < n; i++) { now += 50; v.update(fx(), null, now); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); } };
    await frames(20);
    expect(ask).toHaveBeenCalledTimes(3);
    expect(v.watch.view!.seconds).toBe(2);
    setImpulse(ID, { space: 3 }); sync();
    await frames(20);
    expect(ask).toHaveBeenCalledTimes(4);
  });
  it('keeps the two curves apart: moving one writes the other as it was', () => {
    const v = new InfConvViz(ID), pts = [{ t: 0, v: 1 }, { t: 1, v: 0 }];
    const op = v.curves[1].write(plain(fx()), pts) as { fx: ReturnType<typeof fx> };
    expect(op.fx.maps!.vol.map(s => s.points)).toEqual([[{ t: 0, v: 0.5 }, { t: 1, v: 0.5 }], pts]);
    expect(v.curves[0].read(op.fx)).toEqual([{ t: 0, v: 0.5 }, { t: 1, v: 0.5 }]);
    expect(v.curves[1].read(op.fx)).toEqual(pts);
    // the left graph is the volume, the right one the EQ, nothing between them
    expect([v.over(60, 100, 860, 240), v.over(700, 100, 860, 240), v.over(527, 100, 860, 240)]).toEqual([0, 1, null]);
    expect(v.curves[1].label({ t: 1 / 3, v: 1 })).toBe('200 Hz → +12.0 dB');
  });
});
