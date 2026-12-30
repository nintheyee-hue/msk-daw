// The bars around the screens: the logo's menu, the song along the bottom, and the pictures along the top.
import { fireEvent, render } from '@solidjs/testing-library';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockBackend } from '../api/mock';
import type { MenuItem } from '../state/ui';
import { syncEngine } from '../test/engine';
import { nextTask, settle } from '../test/settle';

vi.mock('../ui/Confirm', () => ({ confirmUnsaved: async () => 'discard', confirmRecover: async () => 'later' }));

let mock: MockBackend;
let ui: typeof import('../state/ui'), store: typeof import('../state/store'), A: typeof import('../state/actions'), L: typeof import('../state/layers'), pat: typeof import('../state/pattern');
beforeEach(async () => {
  mock = (await (await import('../api/backend')).getBackend()) as MockBackend;
  store = await import('../state/store');
  ui = await import('../state/ui'); A = await import('../state/actions'); L = await import('../state/layers'); pat = await import('../state/pattern');
  await syncEngine(mock, store, await import('../state/edit'));
  await nextTask(); settle();
});
afterEach(() => { vi.restoreAllMocks(); ui.setU({ menu: null, sheetFull: false }); });
const breathe = async () => { for (let i = 0; i < 4; i++) { await nextTask(); settle(); } };
const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
const $$ = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const words = (s: string) => $$(s).map(e => e.textContent);

describe('the menu behind the logo', () => {
  const ran: string[] = [];
  const item = (label: string, more: Partial<Extract<MenuItem, { t: 'item' }>> = {}): MenuItem => ({ t: 'item', label, act: () => void ran.push(label), ...more });
  const open = async () => {
    const { AppMenu } = await import('./AppMenu'), { t } = await import('../lib/i18n');
    ran.length = 0;
    render(() => <AppMenu developer={() => void ran.push('dev')} allRecent={() => [item('Old song')]} menus={[
      ['a.mn.file', () => [item(t('a.mn.new')), item(t('a.mn.save'), { disabled: true }), { t: 'sep' }, { t: 'sub', label: 'Import', items: [item('MIDI file')] }]],
      ['a.mn.view', () => [{ t: 'sec', label: 'Panels' }, item('Mixer', { checked: true }), item('Vault', { checked: false }), { t: 'sep' }, item('Off', { disabled: true })]],
    ]} />);
    await breathe();
  };
  it('groupsOf keeps the headings with their rows and drops empty groups', async () => {
    const { groupsOf } = await import('./AppMenu');
    expect(groupsOf([{ t: 'sep' }, item('a'), { t: 'sec', label: 'H' }, { t: 'sec', label: 'I' }, item('b'), item('c')]).map(g => [g.head, g.rows.length])).toEqual([['', 1], ['I', 2]]);
  });
  it('opens on the last songs with their pictures; one opens it', async () => {
    const go = vi.spyOn(A, 'projectOpen').mockResolvedValue(undefined as never);
    await open();
    const rows = (await mock.recentProjects()).filter(r => r.exists).slice(0, 4);
    expect($$('.amsong').length).toBe(rows.length);
    expect($$('.amsong .amthumb').length).toBe(rows.length);
    const other = $$('.amsong').find(e => !e.classList.contains('on')) ?? $$('.amsong')[0];
    fireEvent.click(other); await breathe();
    if (other.title !== store.S.path) expect(go).toHaveBeenCalledWith(other.title);
    expect(ui.U.menu).toBeNull();
  });
  it('the row of words runs the same commands; what cannot run now is off', async () => {
    await open();
    const quick = $$('.amquick button');
    expect(quick.map(b => b.textContent)).toEqual(['New', 'Save', 'More']);
    expect((quick[1] as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(quick[0]); expect(ran).toEqual(['New project']);
  });
  it('more, a submenu, and back again', async () => {
    await open();
    fireEvent.click($('.amquick .ammore')); await breathe();
    fireEvent.click($('.amsub')); await breathe();
    expect(words('.amrow span')).toEqual(['MIDI file']);
    fireEvent.click($('.amback')); await breathe();
    expect(words('.amrow span')).toContain('Import');
    fireEvent.click($('.amback')); await breathe();
    expect($('.amquick')).not.toBeNull();
  });
  it('works from the keyboard alone: up and down, in and out, Enter on a button is a click', async () => {
    await open();
    expect(document.activeElement).toBe($$('.amword')[0]);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' }); await breathe();
    expect($$('.amword')[1].classList.contains('on')).toBe(true);
    expect($$('.amrow').map(e => e.getAttribute('aria-checked'))).toEqual(['true', 'false', null]);
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(document.activeElement!.textContent).toBe('Mixer');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' }); // past the top: the last one that can be chosen
    expect(document.activeElement!.textContent).toBe('Vault');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe($$('.amword')[1]);
  });
});

describe('the song along the bottom', () => {
  const show = async () => {
    const { SongStrip } = await import('./SongStrip');
    render(() => <SongStrip />); await breathe();
    const el = $('.songstrip');
    el.getBoundingClientRect = () => ({ left: 0, width: 1000, top: 0, height: 34, right: 1000, bottom: 34, x: 0, y: 0, toJSON: () => '' });
    return el;
  };
  it('a press goes there, on the beat; the keys go bar by bar', async () => {
    A.switchMode(false); settle();
    const to = vi.spyOn(A, 'seekSong').mockImplementation(b => void ui.setU('start', b)), el = await show(), len = Number(el.getAttribute('aria-valuemax'));
    expect(len).toBeGreaterThanOrEqual(4);
    fireEvent.pointerDown(el, { button: 0, clientX: 500 }); fireEvent.pointerUp(window, { button: 0, clientX: 500 }); settle();
    expect(to).toHaveBeenLastCalledWith(Math.round(len / 2));
    ui.setU('start', 0); settle();
    fireEvent.keyDown(el, { key: 'ArrowRight' }); expect(to).toHaveBeenLastCalledWith(4);
    fireEvent.keyDown(el, { key: 'Home' }); expect(to).toHaveBeenLastCalledWith(0);
    fireEvent.keyDown(el, { key: 'End' }); expect(to).toHaveBeenLastCalledWith(len);
    to.mockClear(); fireEvent.pointerDown(el, { button: 2, clientX: 100 }); expect(to).not.toHaveBeenCalled();
  });
  it('in PAT it is the pattern: its length, and the place it starts from', async () => {
    A.switchMode(true); settle();
    const el = await show(), pt = pat.curPat()!;
    expect(Number(el.getAttribute('aria-valuemax'))).toBe(pt.len);
    fireEvent.pointerDown(el, { button: 0, clientX: 500 }); fireEvent.pointerUp(window, { button: 0, clientX: 500 }); settle();
    expect(pat.patStartOf(pt.id)).toBe(Math.round(pt.len / 2));
    pat.setPatStart(pt.id, 0);
  });
  it('a right-click turns the time into minutes and back', async () => {
    const { prefs, setPref } = await import('../state/prefs');
    setPref('clockTime', false); const el = await show();
    fireEvent.contextMenu(el); settle();
    const pick = (l: string) => (ui.U.menu!.items.find(m => 'label' in m && m.label === l) as { act: () => void }).act();
    pick('Time in minutes and seconds'); expect(prefs().clockTime).toBe(true); settle();
    fireEvent.contextMenu(el); settle(); pick('Time in bars and beats'); expect(prefs().clockTime).toBe(false);
  });
});

describe('the screens in the bottom bar', () => {
  const show = async () => { const { ScreenSwitch } = await import('./ScreenSwitch'); render(() => <ScreenSwitch />); await breathe(); };
  const pic = (id: string) => $(`.scrbtn[data-sheet="${id}"]`);
  it('Layers: a click opens one, Shift+click puts it under the open one, a click on the open one shows them all', async () => {
    L.startLayers(); if (!ui.U.layers) L.toggleLayers(); L.showStack(); settle();
    await show();
    expect($('.scrall').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(pic('mix')); settle(); expect(ui.U.sheets).toEqual(['mix']); expect(pic('mix').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(pic('playlist'), { shiftKey: true }); settle(); expect(ui.U.sheets).toEqual(['mix', 'playlist']);
    fireEvent.click(pic('rack')); settle(); expect(ui.U.sheets).toEqual(['rack']);
    fireEvent.click(pic('rack')); settle(); expect(ui.U.sheets).toEqual([]);
    fireEvent.click(pic('roll')); fireEvent.click($('.scrall')); settle(); expect(ui.U.sheets).toEqual([]);
  });
  it('the right-click menu places a screen: full, floating over the Playlist, split, and closed', async () => {
    L.startLayers(); if (!ui.U.layers) L.toggleLayers(); L.showStack(); settle();
    const { ScreenMenu } = await import('./ScreenMenu');
    const { cleanup } = await import('@solidjs/testing-library');
    const act = async (id: 'mix' | 'playlist', name: string | RegExp) => {
      render(() => <ScreenMenu id={id} />); await breathe();
      const b = $$('.screenmenu button').find(x => (typeof name === 'string' ? x.textContent === name : name.test(x.textContent!)))!;
      fireEvent.click(b); settle(); cleanup();
    };
    await act('mix', 'Full'); expect(ui.U.sheets).toEqual(['mix']);
    await act('mix', 'Floating'); expect(ui.U.lift).toEqual(['mix']); expect(ui.U.sheets).toEqual(['playlist']); expect(ui.U.mixMin).toBe(false);
    render(() => <ScreenMenu id="mix" />); await breathe();
    expect($$('.smways button[aria-pressed="true"]').map(b => b.textContent)).toEqual(['Floating']); cleanup();
    await act('mix', 'Split'); expect(ui.U.lift).toEqual([]); expect(ui.U.sheets).toContain('mix'); expect(ui.U.sheets).toHaveLength(2);
    await act('mix', /^Close/); expect(ui.U.sheets).not.toContain('mix');
    // the Playlist is what the others float over
    render(() => <ScreenMenu id="playlist" />); await breathe();
    expect($$('.smways button').map(b => b.textContent)).toEqual(['Full', 'Split', 'Own window']);
    L.showStack(); settle();
  });
  it('without Layers the same buttons show and hide the panels, and "all" is gone', async () => {
    if (ui.U.layers) L.toggleLayers(); settle();
    await show();
    expect($('.scrall')).toBeNull();
    const was = ui.U.plHidden; fireEvent.click(pic('playlist')); settle(); expect(ui.U.plHidden).toBe(!was);
    fireEvent.click(pic('playlist')); settle(); expect(ui.U.plHidden).toBe(was);
    const mix = ui.U.mixMin; fireEvent.click(pic('mix')); settle(); expect(ui.U.mixMin).toBe(!mix);
    fireEvent.click(pic('mix')); settle();
  });
});
