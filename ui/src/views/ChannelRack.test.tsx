// The Channel Rack's Icons toggle (right-click the rack's title bar): every row shows its icon by
// default; off, the icon leaves the row, the name takes its room and is centred, and the choice
// stays for the next start.
import { cleanup, render } from '@solidjs/testing-library';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockBackend } from '../api/mock';
import { t } from '../lib/i18n';
import { syncEngine } from '../test/engine';
import { settle } from '../test/settle';

vi.mock('../ui/Confirm', () => ({ confirmUnsaved: async () => 'discard', confirmRecover: async () => 'later' }));

let mock: MockBackend;
let store: typeof import('../state/store');
let edit: typeof import('../state/edit');
let ui: typeof import('../state/ui');
let prefsMod: typeof import('../state/prefs');

beforeEach(async () => {
  const backend = await import('../api/backend');
  mock = (await backend.getBackend()) as MockBackend;
  store = await import('../state/store');
  edit = await import('../state/edit');
  ui = await import('../state/ui');
  prefsMod = await import('../state/prefs');
  await syncEngine(mock, store, edit);
  ui.setU({ menu: null, mixView: false });
  prefsMod.resetPrefs();
}, 30000);
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('channel rack icons', () => {
  it('icons show by default; off: the icon leaves every row and the name is centred', async () => {
    const { ChannelRack } = await import('./ChannelRack');
    ui.setU('rackWin', { x: 10, y: 60, w: 700, h: 400, z: 3 });
    render(() => <ChannelRack z={3} />);
    settle();
    const rows = () => document.querySelectorAll('.crow[data-ch]');
    expect(rows().length).toBeGreaterThan(0);
    // icons on by default
    expect(document.querySelector('.crow .cicon')).not.toBeNull();
    expect(document.querySelector('.cname.noicon')).toBeNull();
    // off: icons leave the rows, the name button is marked for centring
    prefsMod.setPref('rackIcons', false);
    settle();
    expect(document.querySelector('.crow .cicon')).toBeNull();
    expect(document.querySelector('.cname.noicon')).not.toBeNull();
    // the rows still read the channel names
    expect(document.querySelector('.cname.noicon .ell')?.textContent).toBe(store.S.project.channels![0].name);
    prefsMod.resetPrefs();
    settle();
    expect(document.querySelector('.crow .cicon')).not.toBeNull();
  });

  it('the rack title bar\'s right-click menu carries the toggle, and acting on it updates the rows and the saved prefs', async () => {
    const { ChannelRack } = await import('./ChannelRack');
    ui.setU('rackWin', { x: 10, y: 60, w: 700, h: 400, z: 3 });
    render(() => <ChannelRack z={3} />);
    settle();
    // a right-click as the browser sends it: the press, then contextmenu
    const hd = document.querySelector('.rackwin .winhd')!;
    const at = { bubbles: true, cancelable: true, button: 2, clientX: 40, clientY: 40 };
    hd.dispatchEvent(new PointerEvent('pointerdown', at));
    hd.dispatchEvent(new MouseEvent('contextmenu', at));
    settle();
    const items = () => (ui.U.menu?.items ?? []) as { label?: string; checked?: boolean; act?: () => void }[];
    const icons = () => items().find(i => i.label === t('b.dk.icons'));
    expect(icons()?.checked).toBe(true);
    // acting on the menu item is the user journey: rows lose their icons, the choice is saved
    icons()!.act!();
    settle();
    expect(prefsMod.prefs().rackIcons).toBe(false);
    expect(JSON.parse(localStorage.getItem('wave.prefs')!).rackIcons).toBe(false);
    expect(document.querySelector('.crow .cicon')).toBeNull();
    expect(document.querySelector('.cname.noicon')).not.toBeNull();
    // back on through the same path
    hd.dispatchEvent(new PointerEvent('pointerdown', at));
    hd.dispatchEvent(new MouseEvent('contextmenu', at));
    settle();
    expect(icons()?.checked).toBe(false);
    icons()!.act!();
    settle();
    expect(document.querySelector('.crow .cicon')).not.toBeNull();
    prefsMod.resetPrefs();
  });
});

describe('several channels at once', () => {
  it('Ctrl+click selects more, the right-click menu keeps them, and copy, paste and transpose act on all', async () => {
    const { ChannelRack } = await import('./ChannelRack');
    const pat = await import('../state/pattern');
    ui.setU('rackWin', { x: 10, y: 60, w: 700, h: 400, z: 3 });
    const [a, b] = pat.channels(), pt = pat.curPat()!;
    edit.commit([pat.putNotes(pt, [{ ch: a.id, step: 0, len: 1, p: 60 }, { ch: b.id, step: 2, len: 1, p: 64 }])], 'x');
    pat.selectChannel(a.id);
    render(() => <ChannelRack z={3} />);
    settle();
    const name = (id: number) => document.querySelector(`.crow[data-ch="${id}"] .cname`)!;
    const press = (el: Element, o: PointerEventInit) => { el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, ...o })); settle(); };
    press(name(b.id), { ctrlKey: true });
    expect(pat.selectedChannels().map(c => c.id)).toEqual([a.id, b.id]);
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true })); settle();
    press(name(b.id), { button: 2, clientX: 40, clientY: 40 });
    expect(pat.selectedChannels()).toHaveLength(2);
    type Item = { label?: string; act?: () => void; items?: Item[] };
    const items = () => (ui.U.menu?.items ?? []) as Item[];
    const find = (l: string) => items().find(i => i.label === l)!;
    const keys = (id: number) => store.S.project.patterns.find(p => p.id === id)!.notes.map(n => [n.ch, n.step, n.p]);
    find(t('b.pe.transpose')).items!.find(i => i.label === t('b.rk.trUp'))!.act!();
    settle();
    expect(keys(pt.id)).toEqual([[a.id, 0, 61], [b.id, 2, 65]]);
    // Shift+arrow does the same from the keyboard
    const key = (o: KeyboardEventInit) => { document.querySelector('.crow')!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...o })); settle(); };
    key({ key: 'ArrowDown', shiftKey: true });
    expect(keys(pt.id)).toEqual([[a.id, 0, 60], [b.id, 2, 64]]);
    // both rows go to the next pattern with one paste
    key({ key: 'c', ctrlKey: true });
    pat.newPattern(); settle();
    const next = pat.curPat()!.id;
    expect(next).not.toBe(pt.id);
    pat.selectChannel(a.id); pat.toggleChannelSelected(b.id); settle();
    key({ key: 'v', ctrlKey: true });
    expect(keys(next)).toEqual([[a.id, 0, 60], [b.id, 2, 64]]);
    // a right-click on a channel outside the selection is about that one
    press(name(pat.channels()[2].id), { button: 2, clientX: 40, clientY: 40 });
    expect(pat.selectedChannels()).toHaveLength(1);
  });
});

describe('Ctrl+drag over the channels', () => {
  it('selects every row it passes, gives them back on the way back, and keeps what was selected', async () => {
    const { ChannelRack } = await import('./ChannelRack');
    const pat = await import('../state/pattern');
    ui.setU('rackWin', { x: 10, y: 60, w: 700, h: 400, z: 3 });
    const ids = pat.channels().map(c => c.id), ROW = pat.RACK_ROW;
    pat.selectChannel(ids[0]);
    render(() => <ChannelRack z={3} />);
    settle();
    const name = (id: number) => document.querySelector(`.crow[data-ch="${id}"] .cname`)!;
    const at = (row: number) => ({ bubbles: true, cancelable: true, button: 0, ctrlKey: true, clientX: 5, clientY: row * ROW + 2 });
    const down = (el: Element, row: number) => { el.dispatchEvent(new PointerEvent('pointerdown', at(row))); settle(); };
    const move = (row: number) => { window.dispatchEvent(new PointerEvent('pointermove', { ...at(row), buttons: 1 })); settle(); };
    const up = (row: number) => { window.dispatchEvent(new PointerEvent('pointerup', at(row))); settle(); };
    const sel = () => pat.selectedChannels().map(c => c.id);
    const root = document.documentElement.style as unknown as { zoom: string };
    root.zoom = ''; // the saved interface size is 90 % here
    // from the channel already selected: a drag never takes it out
    down(name(ids[0]), 0); move(2);
    expect(sel()).toEqual(ids.slice(0, 3));
    move(1); up(1);
    expect(sel()).toEqual(ids.slice(0, 2));
    // over the steps: the rows are selected and no step is lit
    const before = JSON.stringify(pat.curPat()!.notes);
    down(document.querySelector('.rackgrid canvas')!, 3); move(4); up(4);
    expect(sel()).toEqual([ids[0], ids[1], ids[3], ids[4]]);
    expect(JSON.stringify(pat.curPat()!.notes)).toBe(before);
    // a screen drawn at half size (the browser build zooms the page): the row under the pointer, not one further
    root.zoom = '0.5';
    pat.selectChannel(ids[0]); settle();
    down(name(ids[0]), 0); move(1); up(1); // one full row down = two rows at half size
    root.zoom = '';
    expect(sel()).toEqual(ids.slice(0, 3));
    pat.selectChannels([ids[0], ids[1], ids[3], ids[4]]); settle();
    // a plain Ctrl+click still takes one out
    down(name(ids[3]), 3); up(3);
    expect(sel()).toEqual([ids[0], ids[1], ids[4]]);
  });
});

describe('pattern tabs', () => {
  it('shows a tab per pattern, the current one lit; a click switches and + adds a fresh pattern', async () => {
    const { ChannelRack } = await import('./ChannelRack');
    const pat = await import('../state/pattern');
    ui.setU('rackWin', { x: 10, y: 60, w: 700, h: 400, z: 3 });
    render(() => <ChannelRack z={3} />);
    settle();
    const tabs = () => [...document.querySelectorAll<HTMLButtonElement>('.pattab:not(.add)')];
    expect(tabs().length).toBe(store.S.project.patterns.length);
    expect(tabs().filter(b => b.classList.contains('on')).map(b => b.textContent)).toEqual([pat.curPat().name]);
    const before = store.S.project.patterns.length;
    document.querySelector<HTMLButtonElement>('.pattab.add')!.click();
    settle();
    expect(store.S.project.patterns.length).toBe(before + 1);
    expect(tabs().find(b => b.classList.contains('on'))!.textContent).toBe(pat.curPat().name);
    tabs()[0].click();
    settle();
    expect(pat.curPat().id).toBe(store.S.project.patterns[0].id);
    expect(tabs()[0].classList.contains('on')).toBe(true);
  });
});
