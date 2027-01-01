// What the Channel Rack and the Piano roll windows share: sizing hooks, the window frame
// (move, resize and focus live in PanelFrame; here: keys that must not reach the playlist), channel and pattern menus.
import { createSignal, effect, onCleanup, onMount } from '../lib/reactive';
import { t, tName, soundName } from '../lib/i18n';
import type { Channel, Note, Pattern } from '../api/types';
import { barOf, barsText, channelStepsOf, clearChannel, fillEvery, loopStepsOf, notesText, rotate, stepsOf } from '../lib/pattern';
import { cleanGroup, rackGroups } from '../lib/rackGroups';
import { pluginScan, runPluginScan } from '../state/pluginScan';
import { isTypingKey } from '../state/typingKeys';
import { commit } from '../state/edit';
import { pickInsert, type InsertChoice } from '../ui/InsertPicker';
import { toggleChannelWindow } from './ChannelWindow';
import {
  addBar, addHybrid, addKeys, addMusicBox, addPlugin, addSynth, audition, chanKindLabel, chanOp, channels, clonePattern, cloneChannel, cloneChannels, curPat, deleteChannel,
  deletePattern, type InstrumentPick, newPattern, nextEmptyPattern, openPattern, openRack, openRoll, putBurnLoop, putChannelLoop, putNotes, recolorPattern, removeBar, renamePattern, scrollPattern, setChannel, setCurPattern, splitByChannel,
  rollMoved, deleteSelectedChannels, transposeRack,
} from '../state/pattern';
import { arrVersion, insName, S } from '../state/store';
import { midiOutputs } from '../state/midi';
import { openMenu, openRename, say, setU, U, type MenuItem, type PatWin } from '../state/ui';
import { synthCategoryGlyph, type MenuGlyph } from '../ui/menuIcons';
import { channelDevice, pluginDevice } from '../ui/deviceIcons';
import { theme } from '../ui/theme';
import { freezeChannel, midiExport, midiImport, unfreezeChannel } from '../state/actions';
import { openSpacePicker } from './SpacePicker';
import { openTune808 } from './Tune808Panel';
import { openSkullWheel } from './SkullWheel';
import { AddSearch, AddTiles, cardMenu, PatCard, type AddTile } from './popupCards';

/** Size of an element, tracked. */
export function useSize(el: () => HTMLElement | undefined) {
  const [size, setSize] = createSignal({ w: 0, h: 0 });
  onMount(() => {
    const ro = new ResizeObserver(() => { const e = el(); if (e) setSize({ w: e.clientWidth, h: e.clientHeight }); });
    const e = el(); if (e) ro.observe(e);
    onCleanup(() => ro.disconnect());
  });
  return size;
}

/** Bumped when anything the canvases show changes (pattern notes, channels, theme). */
export function useDataVersion(version = arrVersion) {
  const [v, setV] = createSignal(0);
  // The caller supplies the invalidation for its plain data, which avoids a deep walk on each edit.
  effect(() => { version(); curPat(); channels(); theme.epoch; setV(x => x + 1); });
  return v;
}

/**
 * Keys typed while a pattern window has the focus never edit the playlist behind it: selection,
 * delete, clipboard, mute (Alt+M) and nudge shortcuts stop here (Space, Ctrl+Z, Ctrl+M = metronome, F-keys and Esc stay global).
 * `own` handles the window's own keys first.
 */
export function guardKeys(e: KeyboardEvent, own?: (e: KeyboardEvent) => void) {
  if (isTypingKey(e)) return; // typing keyboard on: these keys play notes (App handles them)
  own?.(e);
  if (e.cancelBubble) return;
  const m = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (e.key === 'Delete' || e.key === 'Backspace' || e.key.startsWith('Arrow') || (m && !e.shiftKey && 'abcdxv'.includes(k) && k.length === 1) || (e.altKey && !m && e.code === 'KeyM')) { e.preventDefault(); e.stopPropagation(); }
  // the playlist's tool letters: a window that does not use one must not switch the tool behind it
  else if (!m && !e.altKey && k.length === 1 && 'pbdtce'.includes(k)) e.stopPropagation();
}

/** A pattern window's place, for `PanelFrame`. A move or resize by the user takes the Piano roll
 * out of full screen (it then stays where they put it). */
export function patGeom(key: 'rackWin' | 'rollWin') {
  return {
    geom: () => U[key]!,
    setGeom: (g: Partial<PatWin>) => { if (key === 'rollWin') rollMoved(); setU(key, o => o && { ...o, ...g }); },
  };
}

// ---------------------------------------------------------------- channel menus

export function insLabel(c: Channel): string {
  if (c.insert == null) return '—';
  const i = S.project.inserts.findIndex(m => m.id === c.insert);
  return i <= 0 ? 'M' : String(i);
}
export function insTitle(c: Channel): string {
  if (c.insert == null) return t('b.pe.insAuto');
  const m = S.project.inserts.find(x => x.id === c.insert);
  return t('b.pe.insTo', { name: m ? (m.id === 0 ? 'Master' : m.name) : '?' });
}
/** A channel's mixer box as an insert choice (the same one the channel window's MIXER picker makes). */
export function chanInsertChoice(c: Channel): InsertChoice {
  return { value: c.insert ?? null, nullLabel: t('b.cw.likeClipTrack'), ops: insert => [chanOp(c, { insert })], label: t('b.pe.mixCh'), wheelKey: 'cins' + c.id, free: { name: c.name, color: c.color } };
}

export function insertMenu(c: Channel, x: number, y: number) {
  const items: MenuItem[] = [{ t: 'title', label: t('b.pe.mixChName', { name: c.name }) },
    { t: 'item', label: t('b.pe.clipTrack'), kbd: c.insert == null ? '✓' : '', title: t('b.pe.clipTrackTitle'), act: () => pickInsert(chanInsertChoice(c), null) }, { t: 'sep' }];
  S.project.inserts.forEach(m => items.push({ t: 'item', label: insName(m), kbd: c.insert === m.id ? '✓' : '', act: () => pickInsert(chanInsertChoice(c), m.id) }));
  openMenu(x, y, items, Math.min(window.innerHeight - 20, 60 + items.length * 26));
}

/** Right-click on a channel: piano roll, step fills, rename / colour / clone / delete. */
/**
 * The Output-over-MIDI submenu (issue #477): each detected port plays the channel OUT over
 * that device (its notes leave as MIDI, the built-in instrument rests), "MIDI channel…"
 * picks the number the notes speak on, "Play locally" goes back to the instrument.
 */
function midiOutItems(c: Channel, x: number, y: number): MenuItem[] {
  const items: MenuItem[] = [];
  if (c.midiOut) {
    items.push({ t: 'item', label: t('b.st.outOff'), act: () => {
      setChannel(c, { midiOut: undefined }, t('b.st.outMidi'));
      say(t('b.st.outOff'));
    } });
  }
  for (const d of midiOutputs()) {
    const on = c.midiOut?.device === d.name;
    items.push({ t: 'item', label: (on ? '✓ ' : '') + d.name, act: () => {
      setChannel(c, { midiOut: { device: d.name, chan: c.midiOut?.chan ?? 0 } }, t('b.st.outMidi'));
      say(t('b.st.outSaid', { name: c.name, device: d.name }));
    } });
  }
  if (c.midiOut) {
    items.push({ t: 'item', label: t('b.st.outChan'), act: () => openRename(x, y, String(c.midiOut!.chan + 1), v => {
      const n = Math.round(Number(v.replace(',', '.')));
      if (!(n >= 1 && n <= 16)) { say(t('b.st.outChanBad')); return; }
      setChannel(c, { midiOut: { device: c.midiOut!.device, chan: n - 1 } }, t('b.st.outChan'));
    }, t('b.st.outChan')) });
  }
  if (!items.length) items.push({ t: 'item', label: t('d.set.noout'), disabled: true, act: () => {} });
  return items;
}

/**
 * A channel's right-click menu (MSK): the Skull Wheel, eight actions around the channel's skull;
 * the skull in the middle opens the full list (`chanListMenu`) at the same point.
 */
export function chanMenu(c: Channel, x: number, y: number, clipboardItems: MenuItem[]) {
  // Dec 11 redesign: right-click opens the full channel card straight away (the wheel's
  // eight tiles and its "more" list were two steps for one menu)
  if (S.project) return chanListMenu(c, x, y, clipboardItems);
  const pt = curPat(); if (!pt) return;
  const sub = (items: MenuItem[]) => (mx: number, my: number) => openMenu(mx, my, items, 360, 'chmenu', c.color);
  openSkullWheel({
    x, y, name: c.name, kind: chanKindLabel(c), color: c.color, device: channelDevice(c),
    more: (mx, my) => chanListMenu(c, mx, my, clipboardItems),
    tiles: [
      { label: t('b.cm.wPiano'), icon: 'M3 5h18v14H3z M8 5v8 M12 5v8 M16 5v8', title: t('b.cm.wPiano') + ' (F7)', act: () => openRoll(c.id) },
      { label: t('b.cm.wReplace'), icon: 'M4 8h14l-3-3 M20 16H6l3 3', title: t('b.cm.replaceTip'), act: () => openSpacePicker(c.id) },
      { label: t('b.cm.wPreview'), icon: 'M8 5l11 7-11 7z', title: t('b.pe.preview') + ' (' + t('b.pe.altClick') + ')', act: () => audition(c.id, undefined, 0.8, true) },
      { label: t('b.cm.wClone'), icon: 'M8 8h11v11H8z M5 16V5h11', act: () => cloneChannel(c) },
      { label: t('b.cm.wImport'), icon: 'M12 4v11 M7 10l5 5 5-5 M5 20h14', title: t('d.midi.mnImportChTip'), act: () => void midiImport({ into: { pattern: pt.id, ch: c.id } }) },
      { label: t('b.cm.wOutput'), icon: 'M12 20V9 M7 14l5-5 5 5 M5 4h14', title: t('b.st.outMidi'), act: (mx, my) => sub(midiOutItems(c, mx, my))(mx, my) },
      { label: t('b.cm.wLoop'), icon: 'M4 12a6 6 0 0 1 10-4.5L17 10 M20 12a6 6 0 0 1-10 4.5L7 14 M17 5v5h-5 M7 19v-5h5', title: t('b.rk.loop'), act: (mx, my) => sub(loopItems(pt, c))(mx, my) },
      { label: t('b.cm.wGroup'), icon: 'M4 4h7v7H4z M13 4h7v4h-7z M13 10h7v10h-7z M4 13h7v7H4z', title: t('b.rk.groupMenu'), act: (mx, my) => sub(groupItems(c, mx, my))(mx, my) },
    ],
  });
}

/** The full list (the Skull Wheel's middle): every channel action, in four coloured sections. */
export function chanListMenu(c: Channel, x: number, y: number, clipboardItems: MenuItem[]) {
  const pt = curPat(); if (!pt) return;
  // Fill and Shift work inside the channel's loop cell when it has one (anything past the
  // loop would be stored but never play); without a loop the span is the whole pattern
  const span = channelStepsOf(pt, c.id);
  const fills = [
    { step: 2, label: t('b.pe.fill2') },
    { step: 4, label: t('b.pe.fill4') },
    { step: 8, label: t('b.pe.fill8') },
  ];
  const edit = (notes: Note[], label: string) => commit([putNotes(pt, notes)], label);
  // MSK: four coloured sections (Play, Sound, Notes, Organise), the channel's colour down the side
  openMenu(x, y, [
    { t: 'title', label: c.name, detail: chanKindLabel(c), rename: {
      label: t('b.pe.renameChannel'), act: () => openRename(x, y, c.name, v => setChannel(c, { name: v }, t('b.pe.chName'))),
    } },
    { t: 'sec', label: t('b.cm.play'), color: '#22d3b6' },
    { t: 'item', label: 'Piano roll', kbd: 'F7', act: () => openRoll(c.id) },
    { t: 'item', label: t('b.pe.preview'), kbd: t('b.pe.altClick'), act: () => audition(c.id, undefined, 0.8, true) },
    { t: 'sec', label: t('b.cm.sound'), color: '#b9a6ff' },
    { t: 'item', label: t('b.cm.replace'), title: t('b.cm.replaceTip'), act: () => openSpacePicker(c.id) },
    { t: 'item', label: t('b.pe.clone'), act: () => cloneChannel(c) },
    ...(c.kind === 'sample' ? [{ t: 'item' as const, label: '808 tuner…', title: 'Hear the note this 808 or bass plays and tune it in one click', act: () => openTune808(c) }] : []),
    c.func?.frozen
      ? { t: 'item', label: 'Unfreeze', title: 'The plugin plays the notes again and the frozen audio track goes', act: () => unfreezeChannel(c) }
      : { t: 'item', label: 'Freeze', title: 'Render this channel to audio and put its plugin to sleep: no CPU, no lag', disabled: !S.project.patterns.some(p => p.notes.some(n => n.ch === c.id)), act: () => void freezeChannel(c) },
    { t: 'sec', label: t('b.cm.notes'), color: '#fbbf24' },
    ...clipboardItems,
    { t: 'sub', label: t('b.pe.transpose'), glyph: UP_DOWN, items: transposeItems([c], x, y) },
    { t: 'chips', label: t('b.pe.fillEvery'), options: fills.map(({ step }) => String(step)), active: -1,
      optionLabels: fills.map(({ label }) => label),
      pick: i => edit(fillEvery(pt.notes, c.id, span, fills[i].step), t('b.pe.fill')) },
    { t: 'item', label: t('b.pe.shiftL'), kbd: 'Shift+Ctrl+←', act: () => edit(rotate(pt.notes, c.id, span, -1), t('b.pe.shiftSteps')) },
    { t: 'item', label: t('b.pe.shiftR'), kbd: 'Shift+Ctrl+→', act: () => edit(rotate(pt.notes, c.id, span, 1), t('b.pe.shiftSteps')) },
    { t: 'sub', label: t('b.rk.loop'), items: loopItems(pt, c) },
    ...(loopStepsOf(pt, c.id) ? [{
      t: 'item', label: t('b.rk.loopBurn'), title: t('b.rk.loopBurnTip'),
      act: () => { commit([putBurnLoop(pt, c.id)], t('b.rk.loopBurn')); say(t('b.rk.loopBurnSaid', { name: c.name })); },
    } as const] : []),
    { t: 'item', label: t('d.midi.mnImportCh'), title: t('d.midi.mnImportChTip'), act: () => void midiImport({ into: { pattern: pt.id, ch: c.id } }) },
    { t: 'sub', label: t('b.st.outMidi'), items: midiOutItems(c, x, y) },
    { t: 'item', label: t('b.pe.clear'), disabled: !pt.notes.some(n => n.ch === c.id), act: () => edit(clearChannel(pt.notes, c.id), t('b.pe.clearCh')) },
    { t: 'sec', label: t('b.cm.organise'), color: '#f472b6' },
    { t: 'sub', label: t('b.rk.groupMenu'), items: groupItems(c, x, y) },
    { t: 'swatches', current: c.color, pick: col => setChannel(c, { color: col }, t('b.pe.chColor')) },
    { t: 'sep' },
    { t: 'item', label: t('b.pe.delete'), danger: true, act: () => deleteChannel(c) },
  ], 560, 'chmenu', c.color);
}

const arrow = (d: string): MenuGlyph => ({ vb: '0 0 24 24', d, stroke: true });
const UP = arrow('M12 19V5 M6 11l6-6 6 6'), DOWN = arrow('M12 5v14 M6 13l6 6 6-6'), UP_DOWN = arrow('M8 4v16 M4 8l4-4 4 4 M16 20V4 M12 16l4 4 4-4'), TYPE = arrow('M4 20h4L19 9l-4-4L4 16z');
/** Transpose: a semitone or an octave either way, or a typed amount, here or in every pattern. */
export function transposeItems(cs: Channel[], x: number, y: number): MenuItem[] {
  const ids = new Set(cs.map(c => c.id)), has = (p: Pattern) => p.notes.some(n => ids.has(n.ch));
  const ask = (all: boolean) => openRename(x, y, '', v => {
    const n = Number(v.trim().replace('−', '-'));
    if (!Number.isInteger(n) || n === 0 || Math.abs(n) > 127) { say(t('b.rk.trBad')); return; }
    transposeRack(cs, n, all);
  }, t('b.rk.trAskTitle'));
  const rows = (all: boolean, off: boolean): MenuItem[] => [
    ...([[1, 'b.rk.trUp', 'Shift+↑'], [-1, 'b.rk.trDown', 'Shift+↓'], [12, 'b.rk.trOctUp', 'Ctrl+↑'], [-12, 'b.rk.trOctDown', 'Ctrl+↓']] as const)
      .map(([n, key, kbd]): MenuItem => ({ t: 'item', label: t(key), glyph: n > 0 ? UP : DOWN, kbd: all ? undefined : kbd, disabled: off, act: () => transposeRack(cs, n, all) })),
    { t: 'item', label: t('b.rk.trAsk'), glyph: TYPE, disabled: off, act: () => ask(all) },
  ];
  const cur = curPat();
  return [
    { t: 'sec', label: t('b.rk.trHere') }, ...rows(false, !cur || !has(cur)),
    { t: 'sec', label: t('b.rk.trEvery') }, ...rows(true, !S.project.patterns.some(has)),
  ];
}

/** Right-click on one of several selected channels: what can be done to all of them at once. */
export function channelsMenu(cs: Channel[], x: number, y: number, clipboardItems: MenuItem[]) {
  const pt = curPat(); if (!pt) return;
  const ids = new Set(cs.map(c => c.id));
  openMenu(x, y, [
    { t: 'title', label: t('b.rk.nChannels', { n: cs.length }) },
    { t: 'sec', label: t('b.cm.notes'), color: '#fbbf24' },
    ...clipboardItems,
    { t: 'sub', label: t('b.pe.transpose'), glyph: UP_DOWN, items: transposeItems(cs, x, y) },
    { t: 'item', label: t('b.pe.clear'), disabled: !pt.notes.some(n => ids.has(n.ch)), act: () => {
      let notes: Note[] = pt.notes;
      for (const id of ids) notes = clearChannel(notes, id);
      commit([putNotes(pt, notes)], t('b.pe.clearCh'));
    } },
    { t: 'sec', label: t('b.cm.organise'), color: '#f472b6' },
    { t: 'item', label: t('b.rk.cloneN', { n: cs.length }), act: () => cloneChannels(cs) },
    { t: 'sep' },
    { t: 'item', label: t('b.rk.deleteN', { n: cs.length }), danger: true, act: deleteSelectedChannels },
  ], 300, 'chmenu');
}

/** FL 20.1's channel looping, as menu items: off, or the cell repeats to fill the pattern.
 * Counts stay below the pattern's length (looping the whole pattern is a no-op). */
function loopItems(pt: Pattern, c: Channel): MenuItem[] {
  const cur = loopStepsOf(pt, c.id), steps = stepsOf(pt);
  const set = (l: number) => {
    commit([putChannelLoop(pt, c.id, l)], t('b.rk.loopSet'));
    say(t('b.rk.loopSaid', { n: l, name: c.name }));
  };
  const clear = () => {
    commit([putChannelLoop(pt, c.id, 0)], t('b.rk.loopClear'));
    say(t('b.rk.loopOffSaid', { name: c.name }));
  };
  // update 30: each loop shows what it plays (▮ = the cell's first step repeating), and Fill every sits beside it
  const pic = (l: number) => Array.from({ length: 12 }, (_, i) => (i % l === 0 ? '▮' : '▯')).join('');
  const fill = (n: number) => commit([putNotes(pt, fillEvery(pt.notes, c.id, steps, n))], t('b.pe.fill'));
  return [
    { t: 'item', label: t('b.rk.loopOff'), checked: cur === 0, act: () => { if (cur) clear(); } },
    ...[1, 2, 3, 4, 6, 8, 16].filter(l => l < steps).map((l): MenuItem => ({
      t: 'item',
      label: l === 16 ? t('b.rk.loopBar') : l === 1 ? t('b.rk.loopN1') : l <= 4 ? t('b.rk.loopN2', { n: l }) : t('b.rk.loopN5', { n: l }),
      kbd: pic(l),
      checked: cur === l,
      act: () => set(l),
    })),
    { t: 'sec', label: t('b.pe.fillEvery') },
    ...[2, 4, 8].map((n): MenuItem => ({ t: 'item', label: t('b.rk.fillN', { n }), kbd: pic(n), act: () => fill(n) })),
  ];
}

/** FL's filter groups: put the channel in an existing group, a new one, or none. */
function groupItems(c: Channel, x: number, y: number): MenuItem[] {
  const groups = rackGroups(channels());
  const put = (g: string | undefined) => {
    setChannel(c, { group: g }, t('b.rk.groupSetGest'));
    say(g ? t('b.rk.groupJoined', { name: c.name, group: g }) : t('b.rk.groupLeft', { name: c.name }));
  };
  return [
    ...groups.map((g): MenuItem => ({ t: 'item', label: g.name, checked: c.group === g.name, act: () => put(g.name) })),
    ...(groups.length ? [{ t: 'sep' } as MenuItem] : []),
    { t: 'item', label: t('b.rk.groupNew'), act: () => openRename(x, y, '', v => { const g = cleanGroup(v); if (g) put(g); }, t('b.rk.groupNewTitle')) },
    { t: 'item', label: t('b.rk.groupClear'), disabled: !c.group, act: () => put(undefined) },
  ];
}

/** Presets and an initialized patch for each of the two editable synth engines. */
function presetItems(kind: 'synth' | 'hybrid', pick: (p: InstrumentPick) => void): MenuItem[] {
  const synth = S.catalog?.[kind];
  if (!synth) return [];
  const items: MenuItem[] = [];
  for (const category of synth.categories) {
    const presets = synth.presets.filter(p => p.category === category);
    if (!presets.length) continue;
    const glyph = synthCategoryGlyph(category);
    items.push({ t: 'sub', label: tName(category), glyph, items: presets.map(p => ({
      t: 'item', label: soundName(p.name), glyph, act: () => pick({ kind, preset: p.name }),
    })) });
  }
  items.push({
    t: 'item', label: t(kind === 'synth' ? 'b.pe.menuSynthEmpty' : 'b.pe.menuHybridEmpty'),
    device: { t: 'inst', kind }, act: () => pick({ kind, preset: null }),
  });
  return items;
}

/** Most instruments listed directly; more are grouped by vendor. */
const FLAT_PLUGINS = 12;

/** The scanned VST3 instruments (FL's generators), and a rescan for new ones. */
function pluginItems(pick: (p: InstrumentPick) => void, groupByVendor: boolean): MenuItem[] {
  const r = pluginScan();
  if (!r) return [{ t: 'item', label: t('b.pe.menuPluginsScanning'), disabled: true, act: () => {} }];
  const list = r.instruments ?? [];
  const item = (p: (typeof list)[number]): MenuItem => ({
    t: 'item', label: p.name, device: pluginDevice(p, true), title: [p.vendor, p.category, p.path].filter(Boolean).join(' · '),
    act: () => pick({ kind: 'plugin', plugin: p }),
  });
  const items: MenuItem[] = [];
  if (!list.length) items.push({ t: 'item', label: t('b.pe.menuPluginsNone'), title: t('b.pe.menuPluginsNoneTip'), disabled: true, act: () => {} });
  else if (!groupByVendor || list.length <= FLAT_PLUGINS) items.push(...list.map(item));
  else {
    const vendors = new Map<string, typeof list>();
    for (const p of list) { const v = p.vendor || '—'; vendors.set(v, [...(vendors.get(v) ?? []), p]); }
    for (const [v, ps] of [...vendors].sort((a, b) => a[0].localeCompare(b[0]))) items.push({ t: 'sub', label: v, device: { t: 'plugin', instrument: true, name: v }, items: ps.map(item) });
  }
  items.push({ t: 'item', label: t('b.pe.menuRescan'), title: t('b.pe.menuRescanTip'), act: () => {
    say(t('b.pe.rescanning'));
    void runPluginScan(true).then(s => say(t('b.pe.rescanDone', { n: (s.instruments ?? []).length })));
  } });
  return items;
}

export function addChannelMenu(x: number, y: number) {
  const add = (p: InstrumentPick) => {
    const before = U.selCh;
    if (p.kind === 'synth') addSynth(p.preset);
    else if (p.kind === 'hybrid') addHybrid(p.preset);
    else if (p.kind === 'keys') addKeys();
    else if (p.kind === 'musicbox') addMusicBox();
    else if (p.kind === 'plugin') addPlugin(p.plugin);
    // Open the instrument immediately so it can be played and edited.
    if (U.selCh != null && U.selCh !== before) toggleChannelWindow(U.selCh);
  };
  // Infinite Audios (update 30): one designed panel: a search over every instrument, sound and plugin,
  // the four instruments as big tiles, their sounds (›), samples, and the plugins as a grid
  const synth = presetItems('synth', add), hybrid = presetItems('hybrid', add);
  const flat = (items: MenuItem[], from: string): { label: string; sub: string; act: () => void }[] =>
    items.flatMap(it => it.t === 'item' && !it.disabled ? [{ label: it.label, sub: from, act: it.act }] : it.t === 'sub' ? flat(it.items, from) : []);
  const build = (): MenuItem[] => {
    const plugs = pluginItems(add, false);
    const tiles: AddTile[] = [
      { name: t('b.pe.menuSynth'), sub: t('b.pe.tPulseSub'), color: '#38bdf8', device: { t: 'inst', kind: 'synth' }, act: () => add({ kind: 'synth', preset: null }) },
      { name: 'Infinite Live', sub: t('b.pe.tLiveSub'), color: '#4ade80', device: { t: 'inst', kind: 'keys' }, act: () => add({ kind: 'keys' }) },
      { name: 'Infinite Halo', sub: t('b.pe.tHaloSub'), color: '#a78bfa', device: { t: 'inst', kind: 'hybrid' }, act: () => add({ kind: 'hybrid', preset: null }) },
      { name: t('b.pe.menuMusicBoxShort'), sub: t('b.pe.tTineSub'), color: '#f472b6', device: { t: 'inst', kind: 'musicbox' }, act: () => add({ kind: 'musicbox' }) },
    ];
    const entries = () => [
      ...tiles.map(tl => ({ label: tl.name, sub: tl.sub, act: tl.act })),
      ...flat(synth, 'Infinite Pulse'), ...flat(hybrid, 'Infinite Halo'), ...flat(plugs, 'VST3'),
    ];
    const items: MenuItem[] = [
      { t: 'title', label: t('b.pe.addTitle') },
      { t: 'el', el: () => <AddSearch placeholder={t('b.pe.addSearch')} none={t('b.pe.addNone')} entries={entries} /> },
      { t: 'sec', label: t('b.pe.secInstruments') },
      { t: 'el', el: () => <AddTiles tiles={tiles} /> },
    ];
    if (synth.length || hybrid.length) items.push({ t: 'sec', label: t('b.pe.secSounds') });
    if (synth.length) items.push({ t: 'sub', label: t('b.pe.pulseSounds'), device: { t: 'inst', kind: 'synth' }, items: synth });
    if (hybrid.length) items.push({ t: 'sub', label: t('b.pe.haloSounds'), device: { t: 'inst', kind: 'hybrid' }, items: hybrid });
    items.push(
      { t: 'sec', label: t('b.pe.secSamples') },
      { t: 'item', label: t('b.pe.menuBrowseSamples'), act: () => setU({ pickOpen: true, browserTab: 'library' }) },
      { t: 'sec', label: t('b.pe.menuPlugins') },
      ...plugs,
    );
    return cardMenu(items);
  };
  openMenu(x, y, build(), 560, 'addmenu pcardmenu'); // board 3: a 400px panel (width in infinite.css)
  const menu = U.menu;
  if (!pluginScan()) {
    // The rack starts scanning on mount. Keep this menu open and update it when that scan arrives.
    void runPluginScan(false).then(() => {
      if (menu && U.menu === menu) setU('menu', 'items', build());
    });
  }
}

// ---------------------------------------------------------------- pattern menu

/** F2: rename the current pattern in a small box at (x, y). */
export function renameCurrent(x: number, y: number) {
  const pt = curPat(); if (!pt) return;
  openRename(x, y, pt.name, v => renamePattern(pt, v));
}


/** What can be done to one pattern: rename, clone, split by channel, length, colour, delete. */
export function patItems(p: Pattern, x: number, y: number): MenuItem[] {
  return [...patActions(p, x, y), ...patShape(p), { t: 'sep' }, patDelete(p)];
}
/** Rename, Duplicate, Split per sound, Save as MIDI. */
function patActions(p: Pattern, x: number, y: number): MenuItem[] {
  return [
    { t: 'item', label: t('b.pm.rename'), kbd: p.id === curPat()?.id ? 'F2' : undefined, icon: 'M4 20l4.5-1L19 8.5 15.5 5 5 15.5z', act: () => openRename(x, y, p.name, v => renamePattern(p, v)) },
    { t: 'item', label: t('b.pm.clone'), kbd: p.id === curPat()?.id ? 'Shift+Ctrl+C' : undefined, icon: 'M8 8h12v12H8z M4 16V4h12', act: () => clonePattern(p) },
    { t: 'item', label: t('b.pm.split'), icon: 'M8 4v16 M16 4v16', disabled: new Set(p.notes.map(n => n.ch)).size < 2, title: t('b.pm.splitTitle'), act: () => splitByChannel(p) },
    { t: 'item', label: t('d.midi.mnExportPat'), icon: 'M9 18V5l11-2v13 M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0z M20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z', disabled: !p.notes.length, act: () => void midiExport(p.id) },
  ];
}
/** Length as one "− 1 bar +" control, and the colour. */
function patShape(p: Pattern): MenuItem[] {
  return [
    { t: 'chips', label: t('b.pm.length'), options: ['−', barsText(p.len / barOf(p)), '+'], active: 1,
      pick: i => { if (i === 2) addBar(p); else if (i === 0) { if (p.len > 4) removeBar(p); else say(t('b.pm.removeBarTitle')); } } },
    { t: 'swatches', current: p.color, pick: col => recolorPattern(p, col) },
  ];
}
function patDelete(p: Pattern): MenuItem {
  return { t: 'item', label: t('b.pm.delete'), danger: true, icon: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13', act: () => deletePattern(p) };
}
/** Right-click on a pattern in the browser (FL's picker panel): open it, then everything in `patItems`. */
export function patternItemMenu(p: Pattern, x: number, y: number) {
  // Infinite Audios (update 29): one card instead of a list (patternShared's actions, popupCards' look)
  const live = () => S.project.patterns.find(q => q.id === p.id) ?? p;
  const items: MenuItem[] = [{ t: 'el', el: () => <PatCard
    name={live().name} color={live().color} len={barsText(live().len / barOf(live()))}
    info={live().notes.length ? notesText(live().notes.length) + ' · ' + new Set(live().notes.map(n => n.ch)).size + ' ' + t('b.pm.cardSounds') : t('b.pm.empty')}
    labels={{ open: t('b.pm.open'), rename: t('b.pm.rename'), clone: t('b.pm.clone'), split: t('b.pm.split'), midi: t('d.midi.mnExportPat'), length: t('b.pm.length'), del: t('b.pm.delete') }}
    keys={{ rename: live().id === curPat()?.id ? 'F2' : undefined }}
    open={() => openPattern(p.id)} rename={() => openRename(x, y, live().name, v => renamePattern(live(), v))} clone={() => clonePattern(live())}
    split={new Set(live().notes.map(n => n.ch)).size < 2 ? null : () => splitByChannel(live())} splitTip={t('b.pm.splitTitle')}
    midi={live().notes.length ? () => void midiExport(p.id) : null}
    more={() => addBar(live())} less={() => { if (live().len > 4) removeBar(live()); else say(t('b.pm.removeBarTitle')); }}
    recolor={c => recolorPattern(live(), c)}
    del={() => deletePattern(live())} delTip={''}
    notes={live().notes.map(n => ({ step: n.step, len: n.len, p: n.p }))} span={live().len * 4} /> }];
  openMenu(x, y, items, 380, 'pcardmenu');
}

/** The pattern selector's menu (toolbar and Channel Rack title): pick, new, clone, rename, colour, split, delete. */
/** The pattern picker. From the toolbar (`showRack`), picking or making a pattern also opens the
 *  Channel Rack, where a pattern is edited; from the rack or the Piano roll it only switches. */
export function patternMenu(x: number, y: number, showRack = false) {
  const cur = curPat();
  const andRack = (f: () => void) => () => { f(); if (showRack) openRack(); };
  // MSK: colour-coded sections like the Channel Rack's menu: Create (teal), this pattern (violet),
  // its length and colour (amber), every pattern to switch to (pink)
  const items: MenuItem[] = [
    { t: 'sec', label: t('b.pm.secCreate'), color: '#22d3b6' },
    { t: 'item', label: t('b.pat.new'), icon: 'M12 5v14 M5 12h14', act: andRack(newPattern) },
    { t: 'item', label: t('b.pm.nextEmpty'), kbd: 'F4', icon: 'M5 12h14 M13 6l6 6-6 6', act: andRack(nextEmptyPattern) },
  ];
  if (cur) items.push(
    { t: 'sec', label: cur.name, color: '#b9a6ff' }, ...patActions(cur, x, y),
    { t: 'sec', label: t('b.pm.secLength'), color: '#fbbf24' }, ...patShape(cur), patDelete(cur),
  );
  items.push({ t: 'sec', label: t('b.pm.title'), color: '#f472b6' });
  S.project.patterns.forEach((p, i) => items.push({
    t: 'item', label: (i < 9 ? i + 1 + ' · ' : '') + p.name, icon: PAT_SKULL_PATH, iconColor: p.color,
    kbd: p.id === cur?.id ? '●' : p.notes.length ? barsText(p.len / barOf(p)) : t('b.pm.empty'),
    act: andRack(() => setCurPattern(p.id)),
  }));
  const h = Math.min(window.innerHeight - 20, 40 + items.length * 28);
  openMenu(x, y, items, h, 'patmenu chmenu', cur?.color);
}

/** A small skull (stroke paths, as menu icons are drawn): every pattern in the menu wears one in its colour. */
const PAT_SKULL_PATH = 'M12 3C7.6 3 5 6 5 10c0 2.3 1 3.8 2.3 4.8l.4 2.7h8.6l.4-2.7C18 13.8 19 12.3 19 10c0-4-2.6-7-7-7z M9 9.5v1.5 M15 9.5v1.5 M12 13l-1 1.5h2z M10 17.5V20 M14 17.5V20';

/** "3 notes · 2 bars" for status lines. */
export const patSummary = () => { const pt = curPat(); return pt ? notesText(pt.notes.length) + ' · ' + barsText(pt.len / barOf(pt)) : ''; };

/** The pattern an editor window shows, as a chip: its colour and name; a click lists the patterns. One for the Channel rack and the Piano roll. */
export function PatternChip(props: { pat: Pattern }) {
  // the wheel over the chip steps through the patterns, past the last one into a new blank one (FL)
  let acc = 0;
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    acc += e.deltaY || e.deltaX;
    if (Math.abs(acc) < 40) return;
    scrollPattern(acc > 0 ? 1 : -1); acc = 0;
  };
  return (
    <button class="patname" title={t('b.rk.patTitle')} onWheel={wheel} onClick={e => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); patternMenu(r.left, r.bottom + 4); }}>
      <span class="ell" style={{ color: props.pat.color }}>{props.pat.name}</span>
      <svg width="8" height="8" viewBox="0 0 8 8"><path d="M1 2.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.3" /></svg>
    </button>
  );
}
