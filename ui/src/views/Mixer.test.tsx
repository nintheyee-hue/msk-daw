// The Mixer behind its error boundary (ui/PanelBoundary.tsx): a strip that fails to render shows
// the failure in the mixer, the rest of the app keeps updating, and "Try again" rebuilds it.
import { fireEvent, render, screen } from '@solidjs/testing-library';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockBackend } from '../api/mock';
import { syncEngine } from '../test/engine';
import { settle } from '../test/settle';

// a strip's name row fails to render for one name while `bug.on` (a stand-in for any render-time bug)
const bug = vi.hoisted(() => ({ on: true }));
vi.mock('../lib/mixer', async orig => {
  const real = await orig<typeof import('../lib/mixer')>();
  return { ...real, stripLabel: (name: string, idx: number) => { if (bug.on && name === 'Boom') throw new Error('strip exploded'); return real.stripLabel(name, idx); } };
});
vi.mock('../ui/Confirm', () => ({ confirmUnsaved: async () => 'discard', confirmRecover: async () => 'later' }));

let mock: MockBackend;
let store: typeof import('../state/store');
let edit: typeof import('../state/edit');
let A: typeof import('../state/actions');
let ui: typeof import('../state/ui');
let prefs: typeof import('../state/prefs');
let SC: typeof import('../state/sidechain');
let MixDockPane: typeof import('./Mixer').MixDockPane;
let MixView: typeof import('./Mixer').MixView;

/** Errors reported on a microtask (the boundary's report, as an uncaught error). */
let reported: unknown[] = [];
beforeEach(async () => {
  reported = []; bug.on = true;
  localStorage.clear();
  vi.spyOn(globalThis, 'queueMicrotask').mockImplementation(cb => { Promise.resolve().then(() => { try { cb(); } catch (e) { reported.push(e); } }); });
  const backend = await import('../api/backend');
  mock = (await backend.getBackend()) as MockBackend;
  store = await import('../state/store');
  edit = await import('../state/edit');
  A = await import('../state/actions');
  ui = await import('../state/ui');
  prefs = await import('../state/prefs');
  SC = await import('../state/sidechain');
  ({ MixDockPane, MixView } = await import('./Mixer'));
  store.setS('catalog', await mock.fxCatalog());
  await syncEngine(mock, store, edit);
  ui.setU({ mixView: false });
});
afterEach(() => { vi.restoreAllMocks(); });

const strip = (id: number) => document.querySelector(`.strip[data-ins="${id}"]`);

describe('Mixer error boundary', () => {
  it('a strip that fails to render shows the failure in the mixer; the app keeps working; it comes back with its cause', async () => {
    const id = store.S.project.inserts[1].id, name = store.S.project.inserts[1].name;
    render(() => <><MixDockPane /><output data-testid="readout">{ui.U.readout}</output></>);
    settle();
    expect(strip(id)).not.toBeNull();

    A.setInsert(id, { name: 'Boom' }, 'Rename');
    settle();
    await Promise.resolve(); await Promise.resolve();
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Mixer');
    expect(alert.textContent).toContain('strip exploded');
    expect(strip(id)).toBeNull();
    expect(reported.length).toBeGreaterThan(0); // reported as uncaught, once per failed computation
    expect(new Set(reported.map(e => (e as Error).message))).toEqual(new Set(['strip exploded']));
    // the mixer's title bar is outside the boundary: it still hides, docks and maximizes the mixer
    expect(document.querySelector('.mixhd')).not.toBeNull();
    // the rest of the app was not halted: later writes still reach the screen
    ui.say('still alive');
    expect(screen.getByTestId('readout').textContent).toBe('still alive');

    // a change to what the failed part read (here: the rename undone) rebuilds it by itself
    A.setInsert(id, { name }, 'Rename');
    settle();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(strip(id)).not.toBeNull();
  });

  it('Try again rebuilds the mixer when the cause was outside the project', async () => {
    const id = store.S.project.inserts[1].id;
    render(() => <MixDockPane />);
    settle();
    A.setInsert(id, { name: 'Boom' }, 'Rename');
    settle();
    await Promise.resolve(); await Promise.resolve();
    expect(screen.getByRole('alert')).toBeTruthy();
    bug.on = false; // nothing reactive changed: the failure stays on screen until asked
    ui.say('unrelated');
    expect(screen.getByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    settle();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(strip(id)?.textContent).toContain('Boom');
  });
});

describe('a strip shows less in a shorter mixer', () => {
  it('adds one thing at a time as the strip row grows, and never takes one back', async () => {
    const { stripLayout } = await import('./Mixer');
    // not measured yet: everything the strip size has
    expect(stripLayout('wide', 0)).toEqual({ knobs: 'full', foot: true, scale: true, eq: 'knobs', fx: true, io: true, send: true, props: true });
    // the shortest docked mixer (170 px, a 142 px strip row): names, faders and meters only
    expect(stripLayout('normal', 142)).toEqual({ knobs: 'none', foot: false, scale: false, eq: 'none', fx: false, io: false, send: false, props: false });
    expect(stripLayout('normal', 172)).toMatchObject({ knobs: 'mini', foot: false });
    // then the dB readout, full knobs, the EQ line, the effect rows
    expect(stripLayout('normal', 192)).toMatchObject({ knobs: 'mini', foot: true, eq: 'none', fx: false });
    expect(stripLayout('normal', 304)).toMatchObject({ knobs: 'full', foot: true, eq: 'none', fx: false });
    expect(stripLayout('normal', 324)).toMatchObject({ knobs: 'full', eq: 'line', fx: false });
    expect(stripLayout('normal', 484)).toMatchObject({ knobs: 'full', eq: 'line', fx: true });
    // a wide strip has its light beside the knobs, so both come sooner; its EQ knobs come last
    expect(stripLayout('wide', 280)).toMatchObject({ knobs: 'full', eq: 'none' });
    expect(stripLayout('wide', 324)).toMatchObject({ knobs: 'full', eq: 'line', fx: false });
    expect(stripLayout('wide', 484)).toMatchObject({ eq: 'knobs', fx: true });
    expect(stripLayout('compact', 900)).toMatchObject({ knobs: 'full', eq: 'none', fx: true });
    const rank = (l: ReturnType<typeof stripLayout>) => +l.foot + ['none', 'mini', 'full'].indexOf(l.knobs) + +l.scale + +l.fx + ['none', 'line', 'knobs'].indexOf(l.eq);
    for (const size of ['compact', 'normal', 'wide'] as const) for (const full of [false, true]) {
      let last = -1;
      for (let h = 100; h <= 1200; h++) { const r = rank(stripLayout(size, h, full)); expect(r, `${size} ${h}`).toBeGreaterThanOrEqual(last); last = r; }
    }
  });

  it('leaves out what the Mixer menu switched off, and gives the room to what comes next', async () => {
    const { stripLayout } = await import('./Mixer');
    const all = { fx: true, eq: true, vals: true, foot: true, routing: true };
    // effects only in the rack: no rows however tall the mixer (the fader takes the room)
    expect(stripLayout('normal', 900, false, { ...all, fx: false })).toMatchObject({ knobs: 'full', eq: 'line', fx: false });
    // the EQ off the strips: none on any width, and the effect rows come sooner
    expect(stripLayout('wide', 900, false, { ...all, eq: false })).toMatchObject({ eq: 'none', fx: true });
    expect(stripLayout('normal', 420, false, all).fx).toBe(false);
    expect(stripLayout('normal', 420, false, { ...all, eq: false }).fx).toBe(true);
    // no dB readout: the full knobs do not wait for it, and come 20 px sooner
    expect(stripLayout('normal', 285, false, all)).toMatchObject({ knobs: 'mini', foot: true });
    expect(stripLayout('normal', 285, false, { ...all, foot: false })).toMatchObject({ knobs: 'full', foot: false });
    // knobs without their values are 12 px lower each (pan and width are stacked)
    expect(stripLayout('normal', 280, false, all).knobs).toBe('mini');
    expect(stripLayout('normal', 280, false, { ...all, vals: false }).knobs).toBe('full');
    // the maximized mixer always keeps its send dots: the docked cables switch does not free that row
    expect(stripLayout('normal', 450, true, all).fx).toBe(false);
    expect(stripLayout('normal', 450, true, { ...all, routing: false }).fx).toBe(false);
    // not measured yet: everything that is switched on
    expect(stripLayout('wide', 0, false, { ...all, fx: false, foot: false, eq: false })).toEqual({ knobs: 'full', foot: false, scale: true, eq: 'none', fx: false, io: true, send: true, props: true });
  });

  it('keeps the track EQ under a short effect chain, and drops it only when the effects need the room', async () => {
    const { eqRoom } = await import('./StripEq');
    expect(eqRoom(0, 3)).toBe('graph'); // not measured yet
    // tall panels: as before, whatever the chain (its list scrolls)
    expect(eqRoom(410, 12)).toBe('graph');
    expect(eqRoom(200, 12)).toBe('graph'); // a long chain scrolls above the graph
    // a short panel: the header stays while the effects and "+ Add effect" fit above it
    expect(eqRoom(170, 2)).toBe('head');
    expect(eqRoom(170, 3)).toBe('head');
    expect(eqRoom(100, 0)).toBe('head');
    expect(eqRoom(90, 0)).toBe('none');
    // a short chain leaves the graph its room well under 410 px
    expect(eqRoom(260, 1)).toBe('graph');
    expect(eqRoom(260, 4)).toBe('graph');
  });

  it('the send port row costs the next thing down when the docked lane shows (#437)', async () => {
    const { stripLayout } = await import('./Mixer');
    const all = { fx: true, eq: true, vals: true, foot: true, routing: true };
    // at 300 px the docked strips keep their full knobs without the lane; with it, the port row (26 px) drops them to the small row
    expect(stripLayout('normal', 300, false, all)).toMatchObject({ knobs: 'full' });
    expect(stripLayout('normal', 300, false, all, true)).toMatchObject({ knobs: 'mini', foot: true });
    // routing switched off: no port row is carried, however tall the lane setting
    expect(stripLayout('normal', 300, false, { ...all, routing: false }, true)).toMatchObject({ knobs: 'full' });
    // and the ladder stays monotonic with the port row too
    const rank = (l: ReturnType<typeof stripLayout>) => +l.foot + ['none', 'mini', 'full'].indexOf(l.knobs) + +l.scale + +l.fx + ['none', 'line', 'knobs'].indexOf(l.eq);
    for (const size of ['compact', 'normal', 'wide'] as const) {
      let last = -1;
      for (let h = 100; h <= 1200; h++) { const r = rank(stripLayout(size, h, false, all, true)); expect(r, `${size} ${h}`).toBeGreaterThanOrEqual(last); last = r; }
    }
  });
});

describe("the docked mixer's cable lane (#437)", () => {
  /** The first insert, named Kick (the boundary tests above leave a strip named 'Boom', their
   *  render bug), and a fresh insert two strips past it, with a send kick → bass and a Compressor
   *  on bass listening to kick. Each call adds its own bass (the store outlives the tests here),
   *  named uniquely so a test can tell its SC cable from an earlier pair's. */
  let pairN = 0;
  /** Kick (the first insert, renamed so the boundary tests' leftover 'Boom' strip cannot trip their
   *  bug mock), then two fresh inserts two strips past it: kick sends to both, and the SECOND target
   *  also sidechains from kick — the reviewed worst case (two sends and a sidechain of one source,
   *  far enough that the depth formula clamps). */
  async function routedPair(): Promise<{ kick: number; bass: number; bass2: number; bass2Name: string }> {
    const [kick] = store.S.project.inserts.filter(m => m.id !== 0).slice(0, 1).map(m => m.id);
    A.addInsert();
    A.addInsert();
    await syncEngine(mock, store, edit);
    const nonMaster = store.S.project.inserts.filter(m => m.id !== 0);
    const bass = nonMaster[nonMaster.length - 2].id, bass2 = nonMaster[nonMaster.length - 1].id;
    const bass2Name = 'Side target ' + ++pairN;
    A.setInsert(kick, { name: 'Kick' }, 'Rename');
    A.setInsert(bass2, { name: bass2Name }, 'Rename');
    A.addFx(bass2, 'comp');
    await syncEngine(mock, store, edit);
    const comp = store.S.project.inserts.find(m => m.id === bass2)!.fx.find(f => f.type === 'comp')!;
    await SC.setKey(comp.id, kick);
    const { sendTo } = await import('../state/routing');
    sendTo(kick, bass);
    await syncEngine(mock, store, edit);
    sendTo(kick, bass2);
    await syncEngine(mock, store, edit);
    return { kick, bass, bass2, bass2Name };
  }
  const cables = (sel = '') => document.querySelectorAll(`.routelane .cable${sel}`);

  it('shows the routing under the strips: sends, the SC cable with its tag, and the send port on the strips', async () => {
    const { kick } = await routedPair();
    render(() => <MixDockPane />);
    settle();
    expect(document.querySelector('.mixdock .routelane')).not.toBeNull();
    // one solid cable per send and one dashed per sidechain (kick → bass, both here)
    expect(cables().length).toBeGreaterThanOrEqual(2);
    expect(document.querySelector('.routelane .cable.sc')).not.toBeNull();
    // hovering the SC cable names the effect that listens (the issue's ask)
    const scTip = document.querySelector('.routelane .cable.sc title')?.textContent ?? '';
    expect(scTip).toMatch(/Compressor/);
    expect(scTip).toContain('Kick');
    // the docked strips carry the drag dot while the lane shows (no M button: the master route is a cable)
    expect(document.querySelector(`.strip[data-ins="${kick}"] .rtdot`)).not.toBeNull();
    expect(document.querySelector('.strip .rtm')).toBeNull();
    // and the SC tag reads SC, as in the maximized mixer
    expect(document.querySelector('.routelane .cable.sc text')?.textContent).toBe('SC');
    // a send and a sidechain between the same strips never share a curve in the compact lane (#444 review)
    const byTitle = (t: string) => [...document.querySelectorAll('.routelane .cable')]
      .find(c => (c.querySelector('title')?.textContent ?? '').includes(t))?.querySelector('path')?.getAttribute('d');
    // the reviewed worst case: a second send of the same source, whose target also sidechains —
    // the second send and the sidechain sit between the SAME strips, one depth step apart
    const send2Path = byTitle('Kick → Side target');
    const scPath = document.querySelector('.routelane .cable.sc path')?.getAttribute('d');
    expect(send2Path).toBeTruthy();
    expect(scPath).toBeTruthy();
    expect(send2Path).not.toBe(scPath);
    // and no two cables of the lane ever render one curve (the depth step survives the clamp)
    const ds = [...document.querySelectorAll('.routelane .cable path')].map(p => p.getAttribute('d'));
    expect(new Set(ds).size).toBe(ds.length);
    // the lane's plate carries a faint trace under every strip's centre
    expect(document.querySelectorAll('.routelane .trace').length).toBe(store.S.project.inserts.length);
  });

  it('the compact lane keeps its level chips to the selected insert; the SC tag always shows', async () => {
    const { kick } = await routedPair();
    ui.setU({ mixSel: 0 });
    render(() => <MixDockPane />);
    settle();
    // nothing selected (the Master is): no level chips on the compact lane, the curves still show
    expect(cables(':not(.sc)').length).toBeGreaterThanOrEqual(1);
    expect(cables(':not(.sc) .clabel').length).toBe(0);
    expect(cables('.sc .clabel').length).toBeGreaterThanOrEqual(1);
    // selecting an insert lights its cables' chips, editable as in the maximized mixer
    A.selectInsert(kick);
    settle();
    expect(cables(':not(.sc) .clabel').length).toBeGreaterThanOrEqual(1);
    // a send chip and the SC tag of the same strips keep their hit areas apart (re-review of #444)
    const chip = [...document.querySelectorAll('.routelane .cable:not(.sc) .clabel')]
      .find(el => (el.querySelector('title')?.textContent ?? '').includes('Kick → Side target'))
      ?.querySelector('rect');
    const tag = document.querySelector('.routelane .cable.sc .clabel rect')!;
    expect(chip).toBeTruthy();
    expect(Number(tag.getAttribute('y'))).toBeGreaterThanOrEqual(Number(chip!.getAttribute('y')) + 16);
    // a send cable's own hover names the route even without a chip
    const tip = cables(':not(.sc) path title')[0]?.textContent ?? '';
    expect(tip).toMatch(/→/);
  });

  it('right-click on the SC cable offers Remove sidechain (and click opens the effect)', async () => {
    const { bass2, bass2Name } = await routedPair();
    render(() => <MixDockPane />);
    settle();
    // this pair's cable: earlier pairs' sidechains still hang in the lane (the store outlives the tests)
    const label = [...document.querySelectorAll('.routelane .cable.sc .clabel')]
      .find(el => (el.querySelector('title')?.textContent ?? '').includes(bass2Name))!;
    expect(label).toBeTruthy();
    fireEvent.pointerDown(label, { button: 2, clientX: 30, clientY: 30 });
    expect(ui.U.menu).not.toBeNull();
    expect(ui.U.menu!.items.some(i => i.t === 'item' && i.label === 'Remove sidechain')).toBe(true);
    // removing it clears the key: the cable (and its menu) goes away
    const remove = ui.U.menu!.items.find(i => i.t === 'item' && i.label === 'Remove sidechain') as { act: () => void };
    ui.closeMenu();
    // left-click opens the first effect that listens
    fireEvent.pointerDown(label, { button: 0, clientX: 30, clientY: 30 });
    expect(ui.U.fxSel).not.toBeNull();
    expect(ui.U.plugs.some(w => w.fxId === ui.U.fxSel)).toBe(true);
    remove.act();
    await syncEngine(mock, store, edit);
    expect(store.S.project.inserts.find(m => m.id === bass2)!.fx.every(f => f.key == null)).toBe(true);
  });

  it("a strip's second send lands: the op's sends are plain objects, not store proxies", async () => {
    const [kick] = store.S.project.inserts.filter(m => m.id !== 0).slice(0, 1).map(m => m.id);
    A.addInsert();
    A.addInsert();
    await syncEngine(mock, store, edit);
    const nonMaster = store.S.project.inserts.filter(m => m.id !== 0);
    const t1 = nonMaster[nonMaster.length - 2].id, t2 = nonMaster[nonMaster.length - 1].id;
    const { sendTo } = await import('../state/routing');
    sendTo(kick, t1);
    await syncEngine(mock, store, edit);
    sendTo(kick, t2); // used to die: the op carried the first send's store proxy ("could not be cloned")
    await syncEngine(mock, store, edit);
    const tos = store.S.project.inserts.find(m => m.id === kick)!.sends?.map(s => s.to) ?? [];
    expect(tos).toContain(t1);
    expect(tos).toContain(t2);
  });

  it("the title bar's Cables chip hides the lane docked and maximized, and the choice sticks", async () => {
    const { kick } = await routedPair();
    render(() => <MixDockPane />);
    settle();
    expect(prefs.prefs().mixRouting).toBe(true);
    const chip = document.querySelector('.mvcables')!;
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(chip);
    settle();
    expect(prefs.prefs().mixRouting).toBe(false);
    expect(document.querySelector('.mixdock .routelane')).toBeNull();
    expect(document.querySelector('.mixdock .strips.routed')).toBeNull();
    // the strips keep no send port without routing
    expect(document.querySelector(`.strip[data-ins="${kick}"] .rtdot`)).toBeNull();
    expect(JSON.parse(localStorage.getItem('wave.prefs')!).mixRouting).toBe(false);
    // the maximized mixer keeps its lane and dots: the switch is the docked Mixer's
    ui.setU({ mixView: true });
    render(() => <MixView />);
    settle();
    expect(document.querySelector('.mixview .routelane')).not.toBeNull();
    expect(document.querySelector(`.mixview .strip[data-ins="${kick}"] .rtdot`)).not.toBeNull();
    expect(document.querySelector('.mixview .mvcables')).toBeNull();
    prefs.setPref('mixRouting', true);
  });

  it("draws only the selected insert's cable to the Master; right-click cuts it, a drag onto the Master restores it", async () => {
    const { kick, bass } = await routedPair();
    ui.setU({ mixView: true, mixSel: 0 });
    // jsdom has no layout: without places of their own every strip would sit at x 0 and every cable on one curve
    const rects = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const i = this.matches('.strip') ? [...this.parentElement!.children].indexOf(this) : 0;
      return new DOMRect(i * 80, 0, 80, 300);
    });
    render(() => <MixView />);
    settle();
    rects.mockRestore();
    const master = () => document.querySelectorAll('.mixview .routelane .cable.master');
    // the Master selected: no cable to itself, and none for the unselected inserts
    expect(master().length).toBe(0);
    A.selectInsert(bass);
    settle();
    expect(master().length).toBe(1);
    expect(master()[0].querySelector('title')?.textContent).toMatch(/→ Master/);
    A.selectInsert(kick);
    settle();
    expect(master().length).toBe(1);
    expect(master()[0].querySelector('title')?.textContent).toContain('Kick');
    // drawn like a send: the same chip, here naming the Master; a click on it offers Disconnect too
    expect(master()[0].querySelector('.clabel text')?.textContent).toBe('Master');
    fireEvent.pointerDown(master()[0].querySelector('.clabel')!, { button: 0, clientX: 40, clientY: 40 });
    expect(ui.U.menu!.items.some(i => i.t === 'item' && i.label === 'Disconnect from the Master')).toBe(true);
    ui.closeMenu();
    // the master cable never shares a curve with the strip's sends or sidechain
    const md = master()[0].querySelector('path')!.getAttribute('d');
    const others = [...document.querySelectorAll('.mixview .routelane .cable:not(.master) path')].map(p => p.getAttribute('d'));
    expect(others).not.toContain(md);
    // right-click: disconnect from the Master (the kick still sends to its bass inserts)
    fireEvent.contextMenu(master()[0].querySelector('path')!, { clientX: 40, clientY: 40 });
    const cut = ui.U.menu!.items.find(i => i.t === 'item' && i.label === 'Disconnect from the Master') as { act: () => void };
    expect(cut).toBeTruthy();
    ui.closeMenu();
    cut.act();
    await syncEngine(mock, store, edit);
    settle();
    expect(store.S.project.inserts.find(m => m.id === kick)!.master).toBe(false);
    expect(master().length).toBe(0);
    // undo brings the cable back
    await A.undo();
    await syncEngine(mock, store, edit);
    settle();
    expect(store.S.project.inserts.find(m => m.id === kick)!.master).not.toBe(false);
    expect(master().length).toBe(1);
  });
});

describe("FL's send switches and track properties", () => {
  it('sends the selected track with the up-arrow under another strip, then removes it with the small arrow', async () => {
    // two strips among the first ones (the row builds only the strips near its view), plain routing
    const a = store.S.project.inserts[2].id, b = store.S.project.inserts[3].id;
    for (const id of [a, b]) A.setInsert(id, { sends: [], master: true }, 'Reset routing');
    await syncEngine(mock, store, edit);
    ui.setU({ mixView: true, mixSel: a });
    render(() => <MixView />);
    settle();
    // the selected track shows the green arrow, the others an up-arrow (the Master: lit, a plays into it)
    expect(document.querySelector(`.mixview .strip[data-ins="${a}"] .sendsw.st-src .sdown`)).not.toBeNull();
    expect(document.querySelector('.mixview .strip[data-ins="0"] .sendsw.st-mon')).not.toBeNull();
    const up = document.querySelector<HTMLButtonElement>(`.mixview .strip[data-ins="${b}"] .sendsw .sup`)!;
    expect(up).not.toBeNull();
    fireEvent.click(up);
    await syncEngine(mock, store, edit);
    settle();
    expect(store.S.project.inserts.find(m => m.id === a)!.sends?.map(s => s.to)).toEqual([b]);
    // now the send's knob and its remove arrow; b selected, a's switch is grey (it would loop)
    expect(document.querySelector(`.mixview .strip[data-ins="${b}"] .sendsw.st-on .miniknob`)).not.toBeNull();
    A.selectInsert(b);
    settle();
    expect(document.querySelector<HTMLButtonElement>(`.mixview .strip[data-ins="${a}"] .sendsw .sup`)!.disabled).toBe(true);
    A.selectInsert(a);
    settle();
    fireEvent.click(document.querySelector(`.mixview .strip[data-ins="${b}"] .sendsw .sdesel`)!);
    await syncEngine(mock, store, edit);
    expect(store.S.project.inserts.find(m => m.id === a)!.sends ?? []).toEqual([]);
  });

  it('Route selected to this track only: one undo step, the master link cut', async () => {
    A.addInsert();
    A.addInsert();
    A.addInsert();
    await syncEngine(mock, store, edit);
    const nonMaster = store.S.project.inserts.filter(m => m.id !== 0);
    const [x, y, bus] = nonMaster.slice(-3).map(m => m.id);
    const { routeMany } = await import('../state/routing');
    routeMany([x, y], [bus], true);
    await syncEngine(mock, store, edit);
    for (const id of [x, y]) {
      const m = store.S.project.inserts.find(v => v.id === id)!;
      expect(m.sends?.map(s => s.to)).toEqual([bus]);
      expect(m.master).toBe(false);
    }
    await A.undo();
    await syncEngine(mock, store, edit);
    expect(store.S.project.inserts.find(v => v.id === x)!.sends ?? []).toEqual([]);
    expect(store.S.project.inserts.find(v => v.id === y)!.sends ?? []).toEqual([]);
  });

  it('invert phase and swap are kept with the strip and survive an EQ reset', async () => {
    const { toggleProp } = await import('./Mixer');
    const id = store.S.project.inserts[1].id;
    toggleProp(id, 'phase');
    toggleProp(id, 'swap');
    await syncEngine(mock, store, edit);
    const eq = () => store.S.project.inserts.find(m => m.id === id)!.eq;
    expect(eq()?.phase).toBe(true);
    expect(eq()?.swap).toBe(true);
    toggleProp(id, 'swap');
    await syncEngine(mock, store, edit);
    expect(eq()?.swap).toBeUndefined();
    expect(eq()?.phase).toBe(true);
  });
});

describe("FL's recording pickup", () => {
  it('the Record row picks where a take comes from, one undo step each, and Input clears it', async () => {
    const id = store.S.project.inserts[1].id;
    ui.setU({ mixSel: id });
    render(() => <MixDockPane />);
    settle();
    const row = screen.getByRole('radiogroup', { name: 'Record' });
    const radio = (name: string) => screen.getByRole('radio', { name });
    const pickup = () => store.S.project.inserts.find(m => m.id === id)!.pickup;
    expect(pickup()).toBeUndefined();
    expect(radio('Input').getAttribute('aria-checked')).toBe('true');
    expect(row.querySelectorAll('[role="radio"]')).toHaveLength(4);

    fireEvent.click(radio('Post FX'));
    await syncEngine(mock, store, edit);
    settle();
    expect(pickup()).toBe('postFx');
    expect(radio('Post FX').getAttribute('aria-checked')).toBe('true');
    expect(radio('Input').getAttribute('aria-checked')).toBe('false');

    fireEvent.click(radio('Post'));
    await syncEngine(mock, store, edit);
    expect(pickup()).toBe('postTrack');
    await A.undo();
    await syncEngine(mock, store, edit);
    expect(pickup()).toBe('postFx');

    fireEvent.click(radio('Input'));
    await syncEngine(mock, store, edit);
    expect(pickup()).toBeUndefined();
  });

  it('the master has no Record row (it never records)', async () => {
    ui.setU({ mixSel: store.S.project.inserts[0].id });
    render(() => <MixDockPane />);
    settle();
    expect(screen.queryByRole('radiogroup', { name: 'Record' })).toBeNull();
  });
});
