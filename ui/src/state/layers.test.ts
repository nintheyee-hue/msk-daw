import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockBackend } from '../api/mock';
import { syncEngine } from '../test/engine';

// Layers: every way of opening or closing a screen works on the stack of sheets, one is out at a
// time (or two asked for together), nothing floats, and turning it off gives the panels back.
vi.mock('../ui/Confirm', () => ({ confirmUnsaved: async () => 'discard', confirmRecover: async () => 'later' }));
const noop = () => {};
let under: { id: string } | null = null;
beforeAll(() => {
  const el = () => (under ? { closest: () => ({ dataset: { sheet: under!.id } }) } : null);
  const doc = { addEventListener: noop, removeEventListener: noop, querySelector: () => null, activeElement: null, elementFromPoint: el };
  vi.stubGlobal('window', { addEventListener: noop, removeEventListener: noop, innerWidth: 1600, innerHeight: 900, setTimeout, document: doc });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => setTimeout(cb, 0));
});

let mock: MockBackend;
let ui: typeof import('./ui');
let L: typeof import('./layers');
let P: typeof import('./pattern');
let M: typeof import('./mixView');
let D: typeof import('./docking');
const saved = new Map<string, string>();

async function boot() {
  vi.resetModules();
  vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) });
  const backend = await import('../api/backend');
  mock = (await backend.getBackend()) as MockBackend;
  const edit = await import('./edit'), store = await import('./store');
  ui = await import('./ui');
  L = await import('./layers'); P = await import('./pattern'); M = await import('./mixView'); D = await import('./docking');
  await mock.on('state', edit.onStateEvent);
  await mock.projectOpen();
  await syncEngine(mock, store, edit);
  L.startLayers();
}
beforeEach(async () => { saved.clear(); under = null; await boot(); });
afterEach(() => { vi.useRealTimers(); mock.dispose(); });
const out = () => ui.U.sheets.join('+') || 'stack';

describe('Layers', () => {
  it('starts on the whole stack, and no panel floats', () => {
    expect(ui.U.layers).toBe(true);
    expect(out()).toBe('stack');
    P.openRack(); P.openRoll();
    expect(P.rackFloating()).toBe(false); expect(P.rollFloating()).toBe(false);
  });
  it('the shortcuts slide a screen out in place of the last one, and back in', () => {
    P.toggleRack(); expect(out()).toBe('rack');
    P.toggleRoll(); expect(out()).toBe('roll'); expect(ui.U.rackWin).toBeNull();
    M.toggleMixer(); expect(out()).toBe('mix');
    L.togglePlaylistSheet(); expect(out()).toBe('playlist'); expect(ui.U.mixMin).toBe(true);
    L.togglePlaylistSheet(); expect(out()).toBe('stack');
    M.toggleMixer(); M.toggleMixer(); expect(out()).toBe('stack');
  });
  it('a screen something else opens (a menu, a double-click) comes out too', () => {
    ui.setU('plHidden', false); expect(out()).toBe('playlist');
    P.openPattern(ui.U.pat!); expect(out()).toBe('rack');
    M.showInsert(1); expect(out()).toBe('mix');
  });
  it('two together: the second goes under the first, and the button has one alone again', () => {
    L.openSheet('playlist'); L.openBeside('rack');
    expect(out()).toBe('playlist+rack');
    L.togglePair('rack'); expect(out()).toBe('rack');
    L.togglePair('rack'); expect(out()).toBe('rack+playlist');
    P.closeRack(); expect(out()).toBe('playlist');
    L.showStack(); expect(out()).toBe('stack');
  });
  it('a title bar offers the stack, not the edges to dock to, and keeps the rack\'s own choices', () => {
    P.openRack();
    const labels = D.dockMenu('rack').flatMap(m => ('label' in m ? [m.label] : []));
    expect(labels).toEqual(expect.arrayContaining(['Only this screen', 'Together with Mixer', 'Back to the stack', 'Detach (own window)', 'Auto height']));
    expect(labels).toContain('Floating');
    expect(labels.join()).not.toMatch(/Dock /);
    const pair = D.dockMenu('rack').find(m => 'label' in m && m.label === 'Together with Mixer') as { act: () => void };
    pair.act(); expect(out()).toBe('rack+mix');
  });
  it('a sound held over a sheet opens it; one that only passes does not', () => {
    vi.useFakeTimers();
    L.openSheet('playlist');
    under = { id: 'rack' };
    L.dragOverSheets(10, 10); expect(ui.U.sheetOver).toBe('rack');
    vi.advanceTimersByTime(200); under = { id: 'playlist' }; L.dragOverSheets(20, 10);
    vi.advanceTimersByTime(1000); expect(out()).toBe('playlist'); expect(ui.U.sheetOver).toBeNull();
    under = { id: 'rack' }; L.dragOverSheets(10, 10); vi.advanceTimersByTime(500);
    expect(out()).toBe('rack');
  });
  it('full screen: needs an open screen, stays on from one to the next, and ends with the stack', () => {
    L.toggleSheetFull(); expect(ui.U.sheetFull).toBe(false); expect(ui.U.readout).toContain('Open a screen first');
    L.openSheet('mix'); L.toggleSheetFull(); expect(ui.U.sheetFull).toBe(true);
    P.toggleRoll(); expect(out()).toBe('roll'); expect(ui.U.sheetFull).toBe(true);
    L.toggleSheetFull(); expect(ui.U.sheetFull).toBe(false); expect(out()).toBe('roll');
    L.toggleSheetFull(); P.closeRoll(); expect(out()).toBe('stack'); expect(ui.U.sheetFull).toBe(false);
    L.openSheet('rack'); L.toggleSheetFull(); L.toggleLayers(); expect(ui.U.sheetFull).toBe(false);
  });
  it('a lifted screen floats over the Playlist, keeps its key, and goes back with the others', async () => {
    const F = await import('./lift');
    M.toggleMixer(); expect(out()).toBe('mix');
    F.liftPane('mix', { x: 200, y: 120, w: 900, h: 420 });
    expect(ui.docked('mix')).toBe(false);
    expect(out()).toBe('playlist'); // the Playlist has the whole window under it
    expect(ui.U.mixMin).toBe(false); expect(ui.U.mixWin).toMatchObject({ x: 200, y: 120, w: 900, h: 420 });
    M.toggleMixer(); expect(ui.U.mixMin).toBe(true); expect(out()).toBe('playlist');
    M.toggleMixer(); expect(ui.U.mixMin).toBe(false); expect(ui.docked('mix')).toBe(false);
    // working in the Playlist tucks other windows behind it, not this one
    ui.setU('tuckZ', ui.U.zTop); F.keepLifted(); expect(ui.U.mixWin.z).toBeGreaterThan(ui.U.tuckZ);
    F.settlePane('mix'); expect(ui.docked('mix')).toBe(true); expect(ui.U.lift).toEqual([]);
  });
  it('floating screens are where they were at the next start, on the page even if it is smaller now', async () => {
    const F = await import('./lift');
    F.liftPane('rack', { x: 1500, y: 700, w: 800, h: 300 });
    await new Promise(r => setTimeout(r, 400));
    expect(JSON.parse(saved.get('wave.layers')!).lift).toMatchObject([{ id: 'rack', x: 1500, y: 700, shown: true }]);
    vi.stubGlobal('window', { ...window, innerWidth: 1000, innerHeight: 600 });
    await boot();
    expect(ui.U.lift).toEqual(['rack']);
    expect(ui.U.rackWin!.x).toBeLessThanOrEqual(880); expect(ui.U.rackWin!.y).toBeLessThanOrEqual(520);
    vi.stubGlobal('window', { ...window, innerWidth: 1600, innerHeight: 900 });
  });
  it('the open screens are there again at the next start', async () => {
    L.openSheet('playlist'); L.openBeside('mix'); L.setShare(0.4);
    mock.dispose();
    await boot();
    expect(out()).toBe('playlist+mix'); expect(ui.U.sheetShare).toBe(0.4); expect(ui.U.mixMin).toBe(false);
  });
  it('off gives back the panels as they were before, and stays off at the next start', async () => {
    L.toggleLayers(); // to panels: as they were at the first start
    expect(ui.U.layers).toBe(false); expect(ui.U.plHidden).toBe(false); expect(ui.U.mixMin).toBe(false); expect(ui.U.rackWin).toBeNull();
    P.openRack(); M.hideMixer();
    const dock = JSON.stringify(ui.U.dock);
    L.toggleLayers(); expect(out()).toBe('stack');
    L.openSheet('mix');
    L.toggleLayers();
    expect(ui.U.rackWin).not.toBeNull(); expect(ui.U.mixMin).toBe(true); expect(ui.U.plHidden).toBe(false);
    expect(JSON.stringify(ui.U.dock)).toBe(dock);
    mock.dispose();
    await boot();
    expect(ui.U.layers).toBe(false);
  });
});
