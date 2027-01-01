// @vitest-environment jsdom
// A song that plays an instrument whose recordings are not on this computer: the Export window
// says so and fetches them, then exports, instead of stopping at the engine's refusal.
import { cleanup, fireEvent, render } from '@solidjs/testing-library';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MockBackend } from '../api/mock';
import { t } from '../lib/i18n';
import { nextTask, settle } from '../test/settle';

let mock: MockBackend;
let ui: typeof import('../state/ui');

beforeEach(async () => {
  localStorage.clear();
  mock = (await (await import('../api/backend')).getBackend()) as MockBackend;
  ui = await import('../state/ui');
  const store = await import('../state/store');
  await mock.projectOpen();
  store.replaceState(await mock.getState());
  const real = await mock.keysStatus();
  const bells = real.instruments.find(i => i.id === 'glockenspiel')!;
  vi.spyOn(mock, 'keysStatus').mockResolvedValue({ instruments: [{ ...bells, state: 'missing', installed: false }] });
});
afterEach(() => { ui.setU({ exportOpen: false, exportBusy: false }); cleanup(); vi.restoreAllMocks(); });

const open = async () => {
  const { Export } = await import('./Export');
  ui.setU('exportOpen', true);
  render(() => <Export />);
  await vi.waitFor(async () => { await nextTask(); settle(); expect(get()).toBeTruthy(); }, { timeout: 5000 });
};
const get = () => [...document.querySelectorAll<HTMLButtonElement>('.exnote button')].find(b => b.textContent!.startsWith(t('a.ex.needGet', { size: '' }).slice(0, 10)));

it('names the missing instrument, downloads it, then exports', async () => {
  const install = vi.spyOn(mock, 'libraryInstall').mockResolvedValue();
  const bounce = vi.spyOn(mock, 'exportAudio').mockResolvedValue({ cancelled: true } as never);
  await open();
  expect(document.querySelector('.exnote')!.textContent).toContain('Glass Bells');
  fireEvent.click(get()!);
  await vi.waitFor(async () => { await nextTask(); expect(bounce).toHaveBeenCalledTimes(1); }, { timeout: 5000 });
  expect(install).toHaveBeenCalledWith('glockenspiel-keys');
});

it('a failed download says why, exports nothing and can be tried again', async () => {
  vi.spyOn(mock, 'libraryInstall').mockRejectedValue(new Error('no internet'));
  const bounce = vi.spyOn(mock, 'exportAudio');
  await open();
  fireEvent.click(get()!);
  await vi.waitFor(async () => { await nextTask(); settle(); expect(document.body.textContent).toContain('no internet'); }, { timeout: 5000 });
  expect(bounce).not.toHaveBeenCalled();
  expect(get()).toBeTruthy();
});
