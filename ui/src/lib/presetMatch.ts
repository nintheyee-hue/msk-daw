// Which installed plugin a dropped preset is for (`FlPlugin`, app/src/fl_preset.rs). Presets come
// from other people's computers: the same plugin may be a VST2 there and a VST3 here, be named with
// or without its maker, or sit inside another version of a Waves shell.
import type { FlPlugin } from '../api/backend';
import type { PluginInfo } from '../api/types';

/** FL's internal name for every VST. */
export const isVstSlot = (p: Pick<FlPlugin, 'internal'>) => /^fruity wrapper$/i.test(p.internal);

/** Names compared without case, spaces, the plugin standard or the file extension. */
const plain = (s: string) => s.toLowerCase().replace(/[ _(-]x(64|86)\)?|\.dll|\.vst3|\bvst3?\b|_vst3?/g, ' ');
export const plugKey = (s: string) => plain(s).replace(/[^a-z0-9]/g, '');
/** The name's words joined from the front: "Harmony Engine 4x" gives harmony, harmonyengine, harmonyengine4x. */
const fronts = (s: string) => { const w = plain(s).split(/[^a-z0-9]+/).filter(Boolean); return w.map((_, i) => w.slice(0, i + 1).join('')); };
/** … and from the back: "Bertom_AirShelf" gives airshelf too. */
const backs = (s: string) => { const w = plain(s).split(/[^a-z0-9]+/).filter(Boolean); return w.map((_, i) => w.slice(i).join('')); };

/** A class id with the byte order of its first three parts turned round: Windows and other files differ in it. */
const swapped = (g: string) => g.length === 32
  ? g.slice(6, 8) + g.slice(4, 6) + g.slice(2, 4) + g.slice(0, 2) + g.slice(10, 12) + g.slice(8, 10) + g.slice(14, 16) + g.slice(12, 14) + g.slice(16) : g;

const sameId = (p: FlPlugin, q: PluginInfo) => {
  const guid = p.vstGuid?.toUpperCase(), cid = q.cid?.toUpperCase();
  return q.format === 'vst2' ? !!p.vstUid && q.cid === p.vstUid : !!guid && q.format === 'vst3' && (cid === guid || cid === swapped(guid));
};

/**
 * The installed plugin for `p`, or undefined. `groups`: the lists to look in, the likeliest first
 * (effects, then instruments, for a mixer slot). A surer kind of match in any list beats a looser
 * one in the first: the plugin's id, its exact name, its name with or without its maker's. `standIn`:
 * only a near one is installed ("Pro-R 2" for "Pro-R", "Auto-Tune Pro" for "Auto-Tune").
 */
export function matchPlugin<T extends PluginInfo>(p: FlPlugin, groups: T[][]): { hit: T; standIn: boolean } | undefined {
  const vend = plugKey(p.vstVendor ?? '');
  const want = plugKey(p.vstName || p.name || '');
  const keys = [p.vstName, p.name, (p.vstPath ?? '').split(/[\\/]/).pop()].filter((x): x is string => !!x).map(plugKey)
    .flatMap(k => vend && k.startsWith(vend) && k.length > vend.length + 2 ? [k, k.slice(vend.length)] : [k]).filter(k => k.length > 1);
  const steps: ((q: T) => boolean)[] = [
    q => q.format === p.vstFormat && sameId(p, q),
    q => sameId(p, q),
    q => /waveshell/i.test(p.vstName ?? '') && !!p.name && plugKey(q.name) === plugKey(p.name),
    q => want.length > 1 && plugKey(q.name) === want,
    q => { const k = plugKey(q.name), kv = plugKey((q.vendor ?? '') + q.name); return keys.some(w => w === k || w === kv); },
  ];
  for (const fits of steps) for (const list of groups) {
    const hits = list.filter(q => !q.unsupported && fits(q));
    // the copy of the same standard can take the preset's settings
    if (hits.length) return { hit: hits.find(q => q.format === p.vstFormat) ?? hits[0], standIn: false };
  }
  // by whole words only: "Vital" is not "Vitalizer". The shortest name is the plainest version of it.
  const names = [p.vstName, p.name].filter((x): x is string => !!x);
  const whole = new Set(names.map(plugKey).filter(k => k.length > 3));
  const parts = new Set(names.flatMap(n => [...fronts(n), ...backs(n)]).filter(k => k.length > 5));
  const near = groups.flat().filter(q => !q.unsupported && (parts.has(plugKey(q.name)) || fronts(q.name).some(k => whole.has(k))));
  near.sort((a, b) => a.name.length - b.name.length || Number(b.format === p.vstFormat) - Number(a.format === p.vstFormat));
  return near.length ? { hit: near[0], standIn: true } : undefined;
}

/**
 * The preset's settings when `hit` can read them: a VST2's say nothing to the VST3 of the same plugin,
 * and another plugin's could be anything (a file that names no id is trusted by name).
 */
export const settingsFor = (p: FlPlugin, hit: PluginInfo): string | undefined =>
  p.vstState && p.vstFormat === hit.format && (sameId(p, hit) || !(hit.format === 'vst2' ? p.vstUid : p.vstGuid)) ? p.vstState : undefined;
