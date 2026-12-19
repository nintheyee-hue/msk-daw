import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { MockBackend } from './mock';
import { t } from '../lib/i18n';
import { notice, dismissNotice, notify } from '../state/notice';

// The app emits `plugin-crashed` when wave_vst3's crash guard disables a faulting plugin
// (see app/src/lib.rs). The mock mirrors that so the UI wiring can be tested without the engine.
// The mock delivers events on the next tick (like a real IPC event), so wait one.
const tick = () => new Promise(r => setTimeout(r, 0));

describe('plugin crash notice', () => {
  beforeAll(() => { vi.stubGlobal('window', {}); });
  beforeEach(() => dismissNotice());

  it('the mock reports a plugin crash to listeners, like the app', async () => {
    const be = new MockBackend();
    const seen: { id: number; name: string }[] = [];
    const off = await be.on('plugin-crashed', p => seen.push(p));
    be.simulatePluginCrash(7, 'Zenology');
    await tick();
    expect(seen).toEqual([{ id: 7, name: 'Zenology' }]);
    off();
  });

  it('a subscriber turns the crash into a notice that names the plugin', async () => {
    const be = new MockBackend();
    const off = await be.on('plugin-crashed', ({ name }) => notify(t('d.plugin.crashed', { name }), [], 15000));
    be.simulatePluginCrash(3, 'Zenology');
    await tick();
    expect(notice()?.msg).toContain('Zenology');
    off();
  });
});
