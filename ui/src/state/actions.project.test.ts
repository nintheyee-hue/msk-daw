import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import type { MockBackend } from '../api/mock';
import { syncEngine } from '../test/engine';

// The project-level guards: the unsaved-changes question (busy and cancel paths), Escape on the
// export dialog (abort an in-flight bounce, otherwise just close), and the autosave recovery copy.
vi.mock('../ui/Confirm', () => ({ confirmUnsaved: vi.fn(async () => 'discard'), confirmRecover: async () => 'later' }));
const noop = () => {};
beforeAll(() => {
  const doc = { addEventListener: noop, removeEventListener: noop };
  vi.stubGlobal('window', { addEventListener: noop, removeEventListener: noop, innerWidth: 1600, innerHeight: 900, setTimeout, document: doc });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => setTimeout(cb, 0));
});

let mock: MockBackend;
let store: typeof import('./store');
let ui: typeof import('./ui');
let edit: typeof import('./edit');
let A: typeof import('./actions');
const sync = () => syncEngine(mock, store, edit);
/** The mocked Confirm module's `confirmUnsaved`, to script the user's answer per test. */
async function confirmMock(): Promise<Mock> {
  return (await import('../ui/Confirm')).confirmUnsaved as unknown as Mock;
}

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  const backend = await import('../api/backend');
  mock = (await backend.getBackend()) as MockBackend;
  edit = await import('./edit');
  store = await import('./store');
  ui = await import('./ui');
  A = await import('./actions');
  await mock.on('state', edit.onStateEvent);
  await mock.projectOpen();
  await sync();
  const { confirmUnsaved } = await import('../ui/Confirm');
  (confirmUnsaved as unknown as Mock).mockClear();
});
afterEach(() => {
  mock.dispose(); // the backend's interval outlives resetModules otherwise
});

describe('guardUnsaved', () => {
  it('refuses while a project is opening, without asking', async () => {
    ui.setU('openingProject', true);
    expect(await A.guardUnsaved('closing the app')).toBe(false);
    expect(ui.U.readout).toContain('still opening');
    const { confirmUnsaved } = await import('../ui/Confirm');
    expect(confirmUnsaved).not.toHaveBeenCalled();
    ui.setU('openingProject', false);
  });

  it('cancel answers the question and stops there', async () => {
    await mock.applyOps([{ op: 'setBpm', bpm: 100 }]); // unsaved work: the question actually asks
    await sync();
    const m = await confirmMock();
    m.mockResolvedValueOnce('cancel');
    const open = vi.spyOn(mock, 'projectOpen');

    expect(await A.guardUnsaved('closing the app')).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it('discard on a clean project goes ahead', async () => {
    expect(store.S.dirty).toBe(false);
    expect(await A.guardUnsaved('closing the app')).toBe(true);
  });
});

describe('the opening screen', () => {
  it('opens for a new song, and never lies over one that was opened', async () => {
    const start = await import('./startScreen');
    expect(start.startClosed()).toBe(false); // every launch starts on it
    await A.projectNew(true); // the demo is a song already
    expect(start.startClosed()).toBe(true);
    await A.projectNew();
    expect(start.startClosed()).toBe(false);
    await A.projectOpen('C:/Songs/Night.wave');
    expect(store.S.path).toBeTruthy();
    expect(start.startClosed()).toBe(true);
    start.openStart();
    await A.projectOpen(store.S.path!); // the one on screen already: just show it
    expect(start.startClosed()).toBe(true);
  });

  it('stays when the open was cancelled', async () => {
    const start = await import('./startScreen');
    vi.spyOn(mock, 'projectOpen').mockResolvedValueOnce({ cancelled: true });
    await A.projectOpen();
    expect(start.startClosed()).toBe(false);
  });
});

describe('undo right after an edit', () => {
  it('takes it back although the news that there is something to undo is still on its way', async () => {
    const bpm = store.S.project.bpm;
    await mock.applyOps([{ op: 'setBpm', bpm: bpm + 20 }], { label: 'Tempo' });
    store.setS('canUndo', false);
    await A.undo();
    expect((await mock.getState()).project.bpm).toBe(bpm);
    store.setS('canRedo', false);
    await A.redo();
    expect((await mock.getState()).project.bpm).toBe(bpm + 20);
  });

  it('with nothing to take back it says so', async () => {
    const undo = vi.spyOn(mock, 'undo');
    await A.undo();
    expect(undo).not.toHaveBeenCalled();
    expect(ui.U.readout).toContain('Nothing to undo');
  });
});

describe('cancelExportOrClose (Escape on the export dialog)', () => {
  it('with no dialog open it is a no-op', () => {
    expect(ui.U.exportOpen).toBe(false);
    const cancel = vi.spyOn(mock, 'exportCancel');
    A.cancelExportOrClose();
    expect(cancel).not.toHaveBeenCalled();
    expect(ui.U.exportOpen).toBe(false);
  });

  it('while a bounce is in flight it cancels it and closes the dialog', async () => {
    ui.setU({ exportOpen: true, exportBusy: true });
    const cancel = vi.spyOn(mock, 'exportCancel');

    A.cancelExportOrClose();

    expect(cancel).toHaveBeenCalled();
    expect(ui.U.exportOpen).toBe(false);
    expect(ui.U.exportBusy).toBe(false);
    expect(ui.U.readout).toBe('Export cancelled');
  });

  it('a closed-but-idle dialog just closes, without cancelling anything', () => {
    ui.setU({ exportOpen: true, exportBusy: false });
    const cancel = vi.spyOn(mock, 'exportCancel');
    A.cancelExportOrClose();
    expect(cancel).not.toHaveBeenCalled();
    expect(ui.U.exportOpen).toBe(false);
  });
});

describe('recoveryTick', () => {
  it('enqueues a recovery write for a dirty project, which a later start would offer back', async () => {
    await mock.applyOps([{ op: 'setBpm', bpm: 90 }]); // unsaved: the snapshot has something to keep
    await sync();
    const write = vi.spyOn(mock, 'recoveryWrite');

    await A.recoveryTick();

    expect(write).toHaveBeenCalled();

    // the copy outlives the "crash": the next session lists it
    mock.simulateCrash();
    expect(await mock.recoveryList().then(l => l.length)).toBe(1);
    await sync();
  });
});
