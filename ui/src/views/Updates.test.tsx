// @vitest-environment jsdom
// The update popup and its chip: a check that finds nothing says so, a found release pops up with
// its version and notes, "Update now" downloads and installs in one go, and a failed download or
// install shows the error and offers Try again. The controller is a per-process singleton,
// so the cases run in journey order and share its phase.
import { cleanup, fireEvent, render, screen } from '@solidjs/testing-library';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTask, settle } from '../test/settle';
import { t } from '../lib/i18n';
import { MOCK_NEXT, MOCK_START } from '../api/mockUpdates';
import type { MockBackend } from '../api/mock';

let mock: MockBackend;
let upd: typeof import('../state/updates');
let view: typeof import('./Updates');

/** Waits until a macrotask passed and the awaited controller work landed (bounded). */
const tick = async (probe?: () => void) =>
  await vi.waitFor(async () => { await nextTask(); settle(); if (probe) probe(); }, { timeout: 5000, interval: 25 });

beforeEach(async () => {
  localStorage.clear();
  localStorage.setItem('wave.mock.noauto', '1'); // the journey is clicked through, not auto-downloaded
  const backend = await import('../api/backend');
  mock = (await backend.getBackend()) as MockBackend;
  upd = await import('../state/updates');
  view = await import('./Updates');
  await upd.initUpdates(); // idempotent: one controller per process, its phase carries over
  const r = render(() => <><view.Updates /><view.UpdateChip /><view.UpdatesSettings OnOff={() => null} /></>);
  void r;
  await settle();
});

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await nextTask();
});

const dlg = () => document.querySelector('.upd2');
const goBtn = () => dlg()!.querySelector<HTMLButtonElement>('.upd2go')!;

describe('the update dialog', () => {
  it('a check that finds nothing marks the app up to date and shows no chip', async () => {
    localStorage.setItem('wave.mock.version', MOCK_NEXT); // the mock "finds" only a version above this
    await upd.checkUpdates(true);
    await tick();
    expect(upd.upd().phase).toBe('idle');
    expect(screen.getByText(t('d.upd.uptodate'))).toBeTruthy();
    expect(document.querySelector('.updsw')).toBeNull();
  });

  it('a failed check surfaces the error in the Settings row', async () => {
    vi.spyOn(mock, 'updateCheck').mockRejectedValue(new Error('github is down'));
    await upd.checkUpdates(true);
    await tick(() => { expect(upd.upd().error).toBe('github is down'); });
    const err = screen.getByText(t('d.upd.err', { err: 'github is down' }));
    expect(err.getAttribute('role')).toBe('alert');
  });

  it('a found release opens the dialog with the new version and its notes', async () => {
    await upd.checkUpdates(true);
    await tick(() => { expect(upd.upd().phase).toBe('available'); });
    expect(dlg()!.querySelector('.upd2ver')!.textContent).toBe('v' + MOCK_NEXT + t('d.upd.from', { cur: MOCK_START }));
    expect(goBtn().textContent).toBe(t('d.upd.btn.update'));
    expect(dlg()!.textContent).toContain("What's new after every update");
    expect(dlg()!.textContent).toContain(view.fmtDate('2026-11-10'));
  });

  const toAvailable = async () => {
    await upd.checkUpdates(true);
    await tick(() => { expect(upd.upd().phase).toBe('available'); });
  };

  it('a failed download shows the error and the button becomes Retry', async () => {
    await toAvailable();
    vi.spyOn(mock, 'updateDownload').mockRejectedValue(new Error('network gone'));
    fireEvent.click(goBtn());
    await tick(() => { expect(upd.upd().error).toBe('network gone'); });
    const err = dlg()!.querySelector('[role="alert"]')!;
    expect(err.textContent).toContain('network gone');
    expect(goBtn().textContent).toBe(t('d.upd.btn.retry'));
  });

  it('Update now downloads and installs; a failed install keeps the download, and Try again installs it', async () => {
    await toAvailable();
    const download = vi.spyOn(mock, 'updateDownload').mockResolvedValue(undefined);
    const install = vi.spyOn(mock, 'updateInstall').mockRejectedValueOnce(new Error('restart failed')).mockResolvedValue(undefined);
    fireEvent.click(goBtn());
    await tick(() => { expect(upd.upd().error).toBe('restart failed'); });
    expect(upd.upd().phase).toBe('ready'); // the old version still runs
    expect(dlg()!.querySelector('[role="alert"]')!.textContent).toContain('restart failed');
    expect(document.querySelector('.updsw')!.getAttribute('aria-label')).toBe(t('d.upd.chip.ready'));
    expect(goBtn().textContent).toBe(t('d.upd.btn.retry'));
    fireEvent.click(goBtn());
    await tick(() => { expect(upd.upd().phase).toBe('installing'); });
    expect(download).toHaveBeenCalledTimes(1);
    expect(install).toHaveBeenCalledTimes(2);
    expect(dlg()!.textContent).toContain(t('d.upd.installing'));
  });
});
