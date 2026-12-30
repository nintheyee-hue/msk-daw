// A detached Channel Rack (its own OS window) replaces sounds like the docked one: right-click a
// channel → Replace opens the sound cards in that window, and a drag let go on another window is
// found on this one's page from its screen position.
import { cleanup, render } from '@solidjs/testing-library';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockBackend } from '../api/mock';
import { toPage, toScreen } from '../lib/detached';
import { syncEngine } from '../test/engine';
import { settle } from '../test/settle';

vi.mock('../ui/Confirm', () => ({ confirmUnsaved: async () => 'discard', confirmRecover: async () => 'later', ConfirmDialog: () => null }));

let mock: MockBackend;
let store: typeof import('../state/store');
let edit: typeof import('../state/edit');

beforeEach(async () => {
  const backend = await import('../api/backend');
  mock = (await backend.getBackend()) as MockBackend;
  store = await import('../state/store');
  edit = await import('../state/edit');
  await syncEngine(mock, store, edit);
}, 30000);
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('detached channel rack', () => {
  it('opens the Replace sound cards inside the detached window', async () => {
    const { DetachedApp } = await import('./Detached');
    const { openSpacePicker } = await import('./SpacePicker');
    render(() => <DetachedApp kind="rack" />);
    settle();
    const ch = store.S.project.channels![0];
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    openSpacePicker(ch.id);
    settle();
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.getAttribute('aria-label') ?? dialog!.textContent).toContain(ch.name);
  });

  it('a Mixer in its own window opens its menus and the effect picker there', async () => {
    const { DetachedApp } = await import('./Detached');
    const { openMenu, setU } = await import('../state/ui');
    render(() => <DetachedApp kind="mixer" />);
    settle();
    openMenu(10, 10, [{ t: 'item', label: 'Only here', act: () => {} }]);
    settle();
    expect(document.body.textContent).toContain('Only here');
    setU('menu', null); settle();
    expect(document.querySelector('.fxpick')).toBeNull();
    setU('fxPicker', { insId: store.S.project.inserts[1].id, x: 20, y: 20 }); settle();
    expect(document.querySelector('.fxpick')).not.toBeNull();
    setU('fxPicker', null); settle();
  });

  it('maps a screen point to this page and back, at any display scale; outside the page is null', () => {
    const g = { x: 1920, y: 40, k: 1.5 }; // a window on a second 150 % monitor
    const s = toScreen(g, 100, 50);
    expect(s).toEqual({ sx: 2070, sy: 115 });
    expect(toPage(g, s.sx, s.sy)).toEqual({ x: 100, y: 50 });
    // the main window's drag left it to the left: a negative page point is still a screen point
    expect(toScreen({ x: 0, y: 0, k: 1 }, -30, 10)).toEqual({ sx: -30, sy: 10 });
    expect(toPage(g, 1900, 115)).toBeNull();
    expect(toPage(g, 1920 + window.innerWidth * 1.5 + 1, 115)).toBeNull();
  });
});
