// Settings ▸ Plugins: what did not open is named with its reason and can be tried again, and plugins in
// folders nobody searches are offered for adding.
import { fireEvent, render, screen } from '@solidjs/testing-library';
import { expect, it, vi } from 'vitest';
import type { MockBackend } from '../api/mock';
import { t } from '../lib/i18n';
import { nextTask, settle } from '../test/settle';
import { PluginSettings } from './PluginSettings';

const breathe = async () => { for (let i = 0; i < 4; i++) { await nextTask(); settle(); } };
const button = (name: string) => screen.getByRole('button', { name, hidden: true }) as HTMLButtonElement;

it('names what did not open, tries it again, and adds plugins found elsewhere', async () => {
  const mock = (await (await import('../api/backend')).getBackend()) as MockBackend;
  render(() => <PluginSettings />);
  const again = t('d.ps.again') + ': Balance Meter';
  await vi.waitFor(async () => { await breathe(); expect(button(again).disabled).toBe(false); });
  expect(screen.getByText(t('d.ps.failed')).closest('summary')!.querySelector('small')!.textContent).toBe('2');
  expect(screen.getByText(t('d.ps.why.crashed'))).toBeTruthy();
  expect(screen.getByText(t('d.ps.why.bits32'))).toBeTruthy();
  expect(screen.queryByRole('button', { name: t('d.ps.again') + ': Old Recorder', hidden: true })).toBeNull();

  fireEvent.click(button(again));
  await breathe();
  expect(screen.getByText(t('d.ps.trying'))).toBeTruthy();
  await vi.waitFor(async () => { await breathe(); expect(screen.getByText(t('d.ps.failed')).closest('summary')!.querySelector('small')!.textContent).toBe('1'); });
  expect(screen.queryByText('Balance Meter')).toBeNull();

  fireEvent.click(button(t('d.ps.pc')));
  const add = t('d.ps.pc.add') + ': /home/me/Music/Plugins';
  await vi.waitFor(async () => { await breathe(); expect(button(add).disabled).toBe(false); });
  expect(screen.getByText('Tape Room, Vocal Air')).toBeTruthy();
  fireEvent.click(button(add));
  await vi.waitFor(async () => { await breathe(); expect((await mock.pluginSearchFolders()).custom).toContain('/home/me/Music/Plugins'); });
  await vi.waitFor(async () => { await breathe(); expect(screen.getByText(t('d.ps.pc.none'))).toBeTruthy(); });
});
