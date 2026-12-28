import { describe, expect, it } from 'vitest';
import type { FlPlugin } from '../api/backend';
import type { PluginInfo } from '../api/types';
import { matchPlugin, settingsFor } from './presetMatch';

const have = (name: string, x: Partial<PluginInfo> = {}): PluginInfo => ({ format: 'vst3', path: 'C:/v/' + name + '.vst3', cid: '', name, vendor: '', category: 'Fx', ...x });
const want = (x: Partial<FlPlugin>): FlPlugin => ({ internal: 'Fruity Wrapper', vstFormat: 'vst3', ...x });
const find = (p: FlPlugin, ...lists: PluginInfo[][]) => { const m = matchPlugin(p, lists); return m ? [m.hit.name, m.standIn] : null; };

describe('matching a preset to an installed plugin', () => {
  const G = '0123456789ABCDEF0123456789ABCDEF';
  it('goes by the plugin id before any name, in either byte order', () => {
    const list = [have('Pro-Q 3', { cid: 'F'.repeat(32) }), have('Renamed EQ', { cid: G })];
    expect(find(want({ vstGuid: G, vstName: 'Pro-Q 3' }), list)).toEqual(['Renamed EQ', false]);
    expect(find(want({ vstGuid: '67452301AB89EFCD0123456789ABCDEF', vstName: 'x' }), list)).toEqual(['Renamed EQ', false]);
  });
  it('finds it under its name without its maker, and as the other standard', () => {
    expect(find(want({ vstName: 'FabFilter Pro-C 2', vstVendor: 'FabFilter' }), [have('Pro-C 2', { vendor: 'FabFilter' })])).toEqual(['Pro-C 2', false]);
    expect(find(want({ vstFormat: 'vst2', vstUid: '1234', vstName: 'Serum_x64' }), [have('Serum')])).toEqual(['Serum', false]);
  });
  it('names a near version as a stand-in, by whole words only', () => {
    expect(find(want({ vstName: 'Pro-R' }), [have('Pro-R 2')])).toEqual(['Pro-R 2', true]);
    expect(find(want({ vstName: 'Harmony Engine' }), [have('Harmony Engine 4x')])).toEqual(['Harmony Engine 4x', true]);
    expect(find(want({ vstName: 'Vital' }), [have('Vitalizer')])).toBeNull();
  });
  it('an exact name in a later list beats a near one in the first', () => {
    expect(find(want({ vstName: 'Kontakt' }), [have('Kontakt FX')], [have('Kontakt')])).toEqual(['Kontakt', false]);
  });
  it('skips a plugin that cannot run here', () => {
    expect(find(want({ vstName: 'Old One' }), [have('Old One', { unsupported: '32-bit' })])).toBeNull();
  });
  it('hands the settings over only to the plugin and standard they are for', () => {
    const p = want({ vstGuid: G, vstName: 'A', vstState: 'xyz' });
    expect(settingsFor(p, have('A', { cid: G }))).toBe('xyz');
    expect(settingsFor(p, have('A', { cid: 'E'.repeat(32) }))).toBeUndefined();
    expect(settingsFor(p, have('A', { cid: G, format: 'vst2' }))).toBeUndefined();
    expect(settingsFor(want({ vstName: 'A', vstState: 'xyz' }), have('A', { cid: G }))).toBe('xyz');
  });
});
