// Settings ▸ Audio: with Output on "Default", the list says which device or driver that is, so a slow
// one (ASIO4ALL instead of the interface's own driver) cannot hide behind the word.
import { fireEvent, render, screen } from '@solidjs/testing-library';
import { afterEach, expect, it, vi } from 'vitest';
import type { MockBackend } from '../api/mock';
import { t } from '../lib/i18n';
import { watchAudio } from '../state/audioWatch';
import { setU } from '../state/ui';
import { nextTask, settle } from '../test/settle';
import { Settings } from './Settings';

afterEach(() => { setU('settings', false); settle(); });

it('names the output that Default opened, and only while it plays', async () => {
  const mock = (await (await import('../api/backend')).getBackend()) as MockBackend;
  await watchAudio(() => mock.audioGetConfig(), cb => mock.on('audio-status', cb), () => {});
  const cfg = await mock.audioGetConfig();
  const breathe = async () => { for (let i = 0; i < 4; i++) { await nextTask(); settle(); } };
  await mock.audioSetConfig({ ...cfg, host: 'asio', output: null, input: null });
  setU('settings', true); settle();
  render(() => <Settings />);
  await breathe();
  const tab = [...document.querySelectorAll<HTMLElement>('.setdlg button')].find(b => b.textContent?.trim() === t('d.set.tab.audio'));
  fireEvent.click(tab!);
  await breathe();
  const first = () => (screen.getByLabelText(t('d.set.output')) as HTMLSelectElement).options[0].textContent;
  expect(first()).toBe(t('d.set.defaultIs', { dev: 'Focusrite USB ASIO' }));
  expect(document.querySelector('.iadev b')?.textContent).toContain('Focusrite USB ASIO');

  // picking the driver by name reaches the backend and stays picked
  const list = screen.getByLabelText(t('d.set.output')) as HTMLSelectElement;
  fireEvent.change(list, { target: { value: 'Focusrite USB ASIO' } });
  await vi.waitFor(async () => expect((await mock.audioGetConfig()).output).toBe('Focusrite USB ASIO'));
  await breathe();
  expect(list.value).toBe('Focusrite USB ASIO');
  await mock.audioSetConfig({ ...(await mock.audioGetConfig()), output: null });

  await mock.setFocusritePresent(false);
  await breathe();
  expect(first()).toBe(t('d.set.default'));
});
