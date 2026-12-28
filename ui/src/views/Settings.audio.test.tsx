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

it('offers a low delay that leaves other apps playing, next to the one that mutes them', async () => {
  const mock = (await (await import('../api/backend')).getBackend()) as MockBackend;
  await watchAudio(() => mock.audioGetConfig(), cb => mock.on('audio-status', cb), () => {});
  const breathe = async () => { for (let i = 0; i < 4; i++) { await nextTask(); settle(); } };
  // a setting saved before the shared one existed is the lowest delay, as it was
  await mock.audioSetConfig({ ...(await mock.audioGetConfig()), host: 'wasapi', output: null, input: null, bufferSize: null, exclusive: true, lowShared: undefined });
  setU('settings', true); settle();
  render(() => <Settings />);
  await breathe();
  fireEvent.click([...document.querySelectorAll<HTMLElement>('.setdlg button')].find(b => b.textContent?.trim() === t('d.set.tab.audio'))!);
  await breathe();
  const pick = (k: 'normal' | 'low' | 'lowest') => screen.getByRole('radio', { name: t(('d.set.delay.' + k) as never) });
  const buffers = () => [...screen.getByRole('radiogroup', { name: t('d.set.buffer') }).querySelectorAll('button')];
  expect(pick('lowest').getAttribute('aria-checked')).toBe('true');

  fireEvent.click(pick('low'));
  await vi.waitFor(async () => expect(await mock.audioGetConfig()).toMatchObject({ lowShared: true, exclusive: false, lowActive: true, exclusiveActive: false, inputExclusive: true }));
  await breathe();
  expect(pick('low').getAttribute('aria-checked')).toBe('true');
  expect(document.body.textContent).toContain(t('d.set.delay.low.on', { ms: '10.0' }));
  expect(buffers().every(b => !b.disabled)).toBe(true);

  fireEvent.click(pick('normal'));
  await vi.waitFor(async () => expect(await mock.audioGetConfig()).toMatchObject({ lowShared: false, exclusive: false, lowActive: false, inputExclusive: false }));
  await breathe();
  // the Windows mixer's own period: the sizes are there, but nothing they could change
  expect(buffers().every(b => b.disabled)).toBe(true);
});
