// Settings: a rail (search, then the Studio and App tabs) and a page of one-line rows. Every row
// carries its explanation (the full text shows in the panel at the bottom for the row under the
// pointer or the focus), an amber dot when it differs from the default and ↺ to put it back.
// Typing in the search box looks through every tab at once (Plugins has its own search).
import { createMemo, For, Show } from 'solid-js';
import type { JSX } from '@solidjs/web';
import { createSignal, effect, onCleanup, onMount } from '../lib/reactive';
import { kept } from '../ui/keptValue';
import { be } from '../api/backend';
import { PLUGIN_FORMAT_LABEL, type AudioConfig, type AudioDevices, type AudioHost, type AudioStatus, type MidiDevice, type PluginInfo, type PluginScan } from '../api/types';
import * as A from '../state/actions';
import { cpuBand, cpuText, resetUnderruns, underruns } from '../state/underruns';
import { tele } from '../state/telemetry';
import { addFrameTask } from '../ui/frameLoop';
import { applyAudioConfig, audioApplyError, audioBusy, audioStatus, audioTabRequested, refreshAudioStatus, switchToWasapi, takeAudioTabRequest } from '../state/audioWatch';
import { DEFAULT_FIXED_VELOCITY, keyName, midiClockPorts, midiFlash, midiFollow, midiOutputs, midiStatus, refreshMidiOutputs, selectMidiDevice, setMidiClockPorts, setMidiFollow, setMidiTarget, setMidiVelocity } from '../state/midi';
import { S } from '../state/store';
import { say, setU, U } from '../state/ui';
import { authConfigured, authState, authUser, openCloudKey, openSignIn, signOut } from '../state/auth';
import { licenseState } from '../state/license';
import './Settings.css';
import { PREF_DEFAULTS, prefs, resetPrefs, setPref, UI_SCALES, type Prefs } from '../state/prefs';
import { RACK_SPACINGS, type RackSpacing } from '../state/pattern';
import { CANVAS_THEMES, loadCanvasCustom, setCanvasCustom, setTheme, themeMode } from '../ui/theme';
import { t } from '../lib/i18n';
import { checkUpdates, openUpdateDialog, setAutoUpdate, upd } from '../state/updates';
import { requestPluginScan } from '../state/pluginScan';
import { PluginSettings } from './PluginSettings';
import { VelocityCurveRows } from './VelocityCurveEditor';
import type { TranslationKey } from '../lib/i18n';
import { DialogBoundary } from '../ui/PanelBoundary';
import { modal } from '../ui/modal';
import { Icon } from '../ui/icons';

const RATES = [44100, 48000, 88200, 96000];
const BUFFERS = [32, 64, 128, 256, 512, 1024, 2048];
/** The output really playing; the chosen one while stopped. */
const outName = (s: AudioStatus) => (s.running && s.actualOutput) || s.output || 'System default output';
/** An ASIO driver that runs at one size only (UA's Apollo driver: the size set in UA Console). */
const asioLocked = (s: AudioStatus) => s.host === 'asio' && (s.bufferMin == null || s.bufferMin === s.bufferMax);
/** Windows audio through its mixer: every buffer runs at the mixer's fixed period (10 ms). */
const wasapiShared = (s: AudioStatus) => s.host === 'wasapi' && !ownPeriod(s);
/** Windows audio at a low delay (alone on the device, or shared with other apps): the buffer counts. */
const ownPeriod = (s: AudioStatus) => !!s.exclusiveActive || !!s.lowActive;
type Delay = 'normal' | 'low' | 'lowest';
const delayOf = (s: AudioStatus): Delay => s.exclusive ? 'lowest' : s.lowShared ? 'low' : 'normal';
/** What the chosen delay does right now, in words. */
function delayText(s: AudioStatus): string {
  const d = delayOf(s), micShared = !!s.actualInput && !s.inputExclusive && !s.inputLow;
  if (d === 'normal') return t('d.set.delay.normal.tip');
  if (d === 'low') return !s.lowActive ? t('d.set.delay.low.refused') : t(micShared ? 'd.set.delay.low.micshared' : s.inputLow ? 'd.set.delay.low.all' : 'd.set.delay.low.on', { ms: s.actualRate ? (s.actualBuffer / s.actualRate * 1000).toFixed(1) : '0' });
  return !s.exclusiveActive ? t('d.set.excl.refused') : micShared ? t('d.set.excl.micshared') : t('d.set.excl.on');
}
/** The sizes the driver takes: all of them, or (ASIO, low-delay Windows audio) the ones inside the range it reports. */
const bufChoices = (s: AudioStatus) => (s.host === 'asio' || ownPeriod(s)) && s.bufferMin != null && s.bufferMax != null
  ? BUFFERS.filter(b => b >= s.bufferMin! && b <= s.bufferMax!) : BUFFERS;

export function Settings() {
  return <Show when={U.settings}><DialogBoundary name={t('d.set.title')} close={() => setU('settings', false)}><SettingsDialog /></DialogBoundary></Show>;
}

type Tab = 'general' | 'workflow' | 'look' | 'audio' | 'record' | 'midi' | 'plugins' | 'updates';
interface TabDef { id: Tab; label: TranslationKey; desc: TranslationKey; icon: string; sec?: TranslationKey }
const TABS: TabDef[] = [
  { id: 'audio', sec: 'd.set.sec.studio', label: 'd.set.tab.audio', desc: 'd.set.tab.audio.desc', icon: 'M4 9h4l5-4v14l-5-4H4z M16.5 8.5a5 5 0 0 1 0 7 M19.5 5.5a9 9 0 0 1 0 13' },
  { id: 'record', label: 'd.set.tab.record', desc: 'd.set.tab.record.desc', icon: 'M12 12m-7 0a7 7 0 1 0 14 0a7 7 0 1 0-14 0 M12 12m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0' },
  { id: 'midi', label: 'd.set.tab.midi', desc: 'd.set.tab.midi.desc', icon: 'M3 5h18v14H3z M8 5v8 M12 5v8 M16 5v8 M3 13h18' },
  { id: 'plugins', label: 'd.set.tab.plugins', desc: 'd.ps.desc', icon: 'M8 3v5 M16 3v5 M6 8h12v3a6 6 0 0 1-12 0z M12 17v4' },
  { id: 'general', sec: 'd.set.sec.app', label: 'd.set.tab.general', desc: 'd.set.tab.general.desc', icon: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z' },
  { id: 'workflow', label: 'd.set.tab.workflow', desc: 'd.set.tab.workflow.desc', icon: 'M4 20l4.5-1L19 8.5 15.5 5 5 15.5z M13.5 7l3.5 3.5' },
  { id: 'look', label: 'd.set.tab.look', desc: 'd.set.tab.look.desc', icon: 'M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.8 1.8-1.8 0-.5-.2-.9-.5-1.2-.3-.3-.5-.8-.5-1.3 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3z M7.5 11.5h.01 M10 7.5h.01 M14.5 7.5h.01 M17 11h.01' },
  { id: 'updates', label: 'd.set.tab.about', desc: 'd.set.tab.updates.desc', icon: 'M20 12a8 8 0 1 1-2.35-5.65 M20 4v5h-5 M12 8v4l2.5 2.5' },
];
/** The tabs a search looks through (Plugins has a search of its own). */
const SEARCHED: Tab[] = ['general', 'workflow', 'look', 'audio', 'record', 'midi', 'updates'];
let lastTab: Tab = 'general';

// what the search box and the "changed" filter show, and the row the explanation panel is about
const [query, setQuery] = createSignal('');
const [onlyChanged, setOnlyChanged] = createSignal(false);
const [info, setInfo] = createSignal<{ label: string; desc: string } | null>(null);
const searching = () => !!query().trim() || onlyChanged();
/** Every word of the search in `text` (case ignored). */
const hit = (text: string) => { const q = query().trim().toLowerCase(); if (!q) return true; const s = text.toLowerCase(); return q.split(/\s+/).every(w => s.includes(w)); };

/** The preferences a row here can change (the amber "changed" count). */
const COUNTED: (keyof Prefs)[] = ['autosaveMin', 'clockTime', 'hints', 'noteAudition', 'dblPatternRoll', 'routeFreeInsert', 'mixRouting', 'mixAssistant', 'uiScale', 'startFullscreen', 'rackSpacing', 'clipIcons', 'tempoLane', 'rollKeyHl', 'cpuMeter'];
const changedCount = () => COUNTED.filter(k => prefs()[k] !== PREF_DEFAULTS[k]).length + (themeMode() === 'canvas' ? 0 : 1);

function SettingsDialog() {
  // the request itself is taken by the effect below (no write while rendering)
  if (audioTabRequested()) lastTab = 'audio';
  const [tab, setTab] = createSignal<Tab>(lastTab);
  const pickTab = (next: Tab) => { lastTab = next; setTab(next); setInfo(null); };
  // "Audio settings" on a notice while Settings is already open switches it to the Audio tab
  effect(() => { if (audioTabRequested() && takeAudioTabRequest()) { setQuery(''); setOnlyChanged(false); pickTab('audio'); } });
  onCleanup(() => { setQuery(''); setOnlyChanged(false); setInfo(null); });
  const cur = () => TABS.find(x => x.id === tab()) ?? TABS[0];
  onMount(() => { void refreshAudioStatus(); });
  const close = () => setU('settings', false);
  const title = () => onlyChanged() ? t('d.set.r.changedTitle') : query().trim() ? t('d.set.r.results', { q: query().trim() }) : t(cur().label);
  return (
    <div class="overlay" onPointerDown={close}>
      <div class={['dialog setdlg ia2', { searching: searching() }]} aria-label={t('d.set.title')} ref={el => modal(el, { close })} onPointerDown={e => e.stopPropagation()}>
        <div class="iabody">
          <nav class="iarail">
            <span class="iatitle">{t('d.set.title')}</span>
            <label class="iasearch">
              <Icon d="M16 16l5 5 M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0z" size={14} />
              <input type="search" aria-label={t('d.set.search')} placeholder={t('d.set.r.search')} value={query()}
                onInput={e => { setQuery(e.currentTarget.value); setOnlyChanged(false); }}
                onKeyDown={e => { if (e.key === 'Escape' && query()) { e.preventDefault(); e.stopPropagation(); setQuery(''); } }} />
            </label>
            <div class="iatabs" role="tablist" aria-orientation="vertical" onKeyDown={e => {
              if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
              e.preventDefault();
              const i = TABS.findIndex(x => x.id === tab()), next = TABS[(i + (e.key === 'ArrowDown' ? 1 : TABS.length - 1)) % TABS.length];
              setQuery(''); setOnlyChanged(false); pickTab(next.id);
              (e.currentTarget.querySelector(`[data-tab="${next.id}"]`) as HTMLElement | null)?.focus();
            }}>
              <For each={TABS}>{x => (
                <>
                  <Show when={x.sec}>{sec => <span class="iasec" aria-hidden="true">{t(sec())}</span>}</Show>
                  <button role="tab" data-tab={x.id} aria-label={t(x.label)} aria-selected={tab() === x.id ? 'true' : 'false'} tabindex={tab() === x.id ? 0 : -1}
                    data-autofocus={tab() === x.id || undefined} class={['iatab', { on: tab() === x.id && !searching() }]}
                    onClick={() => { setQuery(''); setOnlyChanged(false); pickTab(x.id); }}>
                    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d={x.icon} /></svg>
                    <span>{t(x.label)}</span>
                  </button>
                </>
              )}</For>
            </div>
          </nav>
          <div class="setmain">
            <div class="setph">
              <h2>{title()}</h2><Show when={!searching()}><p>{t(cur().desc)}</p></Show>
              <span class="iagrow" />
              <Show when={changedCount()}>
                <button class={['iachg', { on: onlyChanged() }]} aria-pressed={onlyChanged() ? 'true' : 'false'} title={t('d.set.r.changedTip')}
                  onClick={() => { setQuery(''); setOnlyChanged(!onlyChanged()); }}><span class="dot" />{t('d.set.r.changed', { n: changedCount() })}</button>
              </Show>
              <button class="setx" aria-label={t('d.upd.btn.close')} title={t('d.upd.btn.close')} onClick={close}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
              </button>
            </div>
            {/* keyed: each tab gets its own scroll box, so it starts at the top even while the old one
                is still finishing a smooth End / Page Down scroll (resetting scrollTop does not stop that) */}
            <Show when={searching()} fallback={
              <Show when={tab()} keyed>{id => <div class="setpane" data-tab={id} role="tabpanel" aria-label={t(cur().label)} tabindex="0"><TabBody tab={id} /></div>}</Show>
            }>
              <div class="setpane" role="tabpanel" aria-label={title()} tabindex="0">
                <For each={SEARCHED}>{id => <TabBody tab={id} />}</For>
                <p class="snone">{t('d.set.r.none')}</p>
              </div>
            </Show>
            <div class="sinfo" aria-live="polite">
              <Show when={info()} fallback={<span>{searching() ? t('d.set.r.searchHint') : t(cur().desc)}</span>}>
                {i => <span><b>{i().label}</b>{i().desc ? ' — ' + i().desc : ''}</span>}
              </Show>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function TabBody(p: { tab: Tab }) {
  return (
    <>
      <Show when={p.tab === 'general'}><StudioTab /></Show>
      <Show when={p.tab === 'workflow'}><WorkflowTab /></Show>
      <Show when={p.tab === 'look'}><LookTab /></Show>
      <Show when={p.tab === 'audio'}><AudioTab /></Show>
      <Show when={p.tab === 'record'}><RecordTab /></Show>
      <Show when={p.tab === 'midi'}><MidiTab /></Show>
      <Show when={p.tab === 'plugins'}><PluginSettings /></Show>
      <Show when={p.tab === 'updates'}><UpdatesTab /></Show>
    </>
  );
}

/** A group of rows under a quiet heading; while searching, the heading names the tab too, and a
 *  group whose tab or heading matches shows all its rows. */
function Group(p: { tab: Tab; title?: string; children: JSX.Element }) {
  const tabName = () => t(TABS.find(x => x.id === p.tab)!.label);
  const groupHit = () => !!query().trim() && !onlyChanged() && hit(tabName() + ' ' + (p.title ?? ''));
  return (
    <section class={['sgrp', { hit: groupHit() }]} data-tab={p.tab}>
      <Show when={p.title || searching()}><div class="sghd">{searching() ? tabName() + (p.title ? ' · ' + p.title : '') : p.title}</div></Show>
      {p.children}
    </section>
  );
}

/** One setting on one line: the amber dot (changed), its name, its explanation, the control, ↺. */
function Row(p: { label: string; desc?: string; changed?: boolean; reset?: () => void; wide?: boolean; children: JSX.Element }) {
  const hidden = () => (onlyChanged() && !p.changed) || !hit(p.label + ' ' + (p.desc ?? ''));
  const show = () => setInfo({ label: p.label, desc: p.desc ?? '' });
  return (
    <div class={['srow', { chg: !!p.changed, wide: !!p.wide }]} data-hidden={hidden() ? '' : undefined} onPointerEnter={show} ref={el => el.addEventListener('focusin', show)}>
      <span class="sdot" aria-hidden="true" />
      <span class="sname">{p.label}</span>
      <span class="sdesc">{p.desc}</span>
      <div class="sctl">{p.children}</div>
      <Show when={p.changed && p.reset} fallback={<span class="sreset" aria-hidden="true" />}>
        <button class="sreset" title={t('d.set.r.reset')} aria-label={t('d.set.r.reset') + ': ' + p.label} onClick={() => p.reset!()}>↺</button>
      </Show>
    </div>
  );
}

const OnOff = (p: { label: string; on: () => boolean; set: (v: boolean) => void; title?: string; disabled?: boolean }) =>
  <button type="button" class="setswitch" role="switch" aria-label={p.label} aria-checked={p.on() ? 'true' : 'false'} disabled={p.disabled}
    title={p.title} onClick={() => p.set(!p.on())}>{p.on() ? t('d.set.r.on') : t('d.set.r.off')}</button>;

/** A few short choices side by side (FL's radio buttons): the one in use lit. */
function Seg<T extends string | number>(p: { label: string; value: T; options: { v: T; label: string }[]; set: (v: T) => void; disabled?: boolean; title?: string }) {
  return (
    <div class="iaseg" role="radiogroup" aria-label={p.label} title={p.title}>
      <For each={p.options}>{o => (
        <button type="button" role="radio" aria-checked={o.v === p.value ? 'true' : 'false'} class={{ on: o.v === p.value }} disabled={p.disabled}
          onClick={() => { if (o.v !== p.value) p.set(o.v); }}>{o.label}</button>
      )}</For>
    </div>
  );
}

type BoolPref = { [K in keyof Prefs]: Prefs[K] extends boolean ? K : never }[keyof Prefs];
/** A row with an on / off preference: marked when it differs from the default, ↺ puts it back. */
function PrefSwitch(p: { k: BoolPref; label: TranslationKey; desc?: TranslationKey }) {
  return (
    <Row label={t(p.label)} desc={p.desc ? t(p.desc) : undefined} changed={prefs()[p.k] !== PREF_DEFAULTS[p.k]} reset={() => setPref(p.k, PREF_DEFAULTS[p.k])}>
      <OnOff label={t(p.label)} on={() => prefs()[p.k]} set={v => setPref(p.k, v)} />
    </Row>
  );
}

/** JACK (and PipeWire's JACK) runs every client at the server's rate and period. */
const serverFixed = (host: string) => host === 'jack';
const AUTOSAVE = [0, 1, 2, 5, 10];
const RACK_SPACING_KEYS = Object.keys(RACK_SPACINGS) as RackSpacing[];

function StudioTab() {
  let language: HTMLSelectElement | undefined;
  return (
    <>
      <Group tab="general">
        <Row label={t('settings.language')}>
          <div class="language-field" data-flag={prefs().lang}><select class="sel setchoice setlanguage" aria-label={t('settings.language')} ref={language}
            value={kept(language, prefs().lang)} onChange={e => setPref('lang', e.currentTarget.value === 'pl' ? 'pl' : 'en')}>
            <option value="en">{t('settings.english')}</option>
            <option value="pl">{t('settings.polish')}</option>
          </select></div>
        </Row>
        <Row label={t('d.set.clockFormat')} desc={t('d.set.r.clock.tip')} changed={prefs().clockTime !== PREF_DEFAULTS.clockTime} reset={() => setPref('clockTime', PREF_DEFAULTS.clockTime)}>
          <Seg label={t('d.set.clockFormat')} value={prefs().clockTime ? 'time' : 'bars'} set={v => setPref('clockTime', v === 'time')}
            options={[{ v: 'bars', label: t('d.set.clockBars') }, { v: 'time', label: t('d.set.clockTime') }]} />
        </Row>
        <PrefSwitch k="hints" label="d.set.hints" desc="d.set.hints.tip" />
      </Group>
      <Group tab="general" title={t('d.set.sec.saving')}>
        <Row label={t('d.set.autosave')} desc={t('d.set.autosave.tip')} changed={prefs().autosaveMin !== PREF_DEFAULTS.autosaveMin} reset={() => setPref('autosaveMin', PREF_DEFAULTS.autosaveMin)}>
          <Seg label={t('d.set.autosave')} value={prefs().autosaveMin} set={v => setPref('autosaveMin', v)}
            options={AUTOSAVE.map(m => ({ v: m, label: m ? t('d.set.min', { n: m }) : t('d.set.off') }))} />
        </Row>
      </Group>
      <Show when={authConfigured()}>
        <Group tab="general" title={t('d.set.sec.account')}>
          <Row label={t('d.set.account')} desc={authState() === 'in' ? (authUser()?.email ?? '') : t('d.set.account.desc')}>
            <Show when={authState() === 'in'} fallback={<button class="smallbtn" onClick={() => openSignIn()}>{t('d.set.signIn')}</button>}>
              <button class="smallbtn" onClick={() => void signOut()}>{t('d.set.signOut')}</button>
            </Show>
          </Row>
          <Show when={authState() === 'in'}>
            <Row label={t('d.set.cloud')} desc={t('d.set.cloud.desc')}>
              <Show when={licenseState() === 'active'} fallback={<button class="smallbtn" onClick={() => openCloudKey()}>{t('d.set.cloud.get')}</button>}>
                <span class="setswitch" role="status" aria-live="polite">{t('d.set.cloud.active')}</span>
              </Show>
            </Row>
          </Show>
        </Group>
      </Show>
      <div class="setfoot">
        <span class="note">{t('d.set.reset.note')}</span>
        <button class="smallbtn" onClick={() => { resetPrefs(); setTheme('canvas'); say(t('d.set.reset.say')); }}>{t('d.set.reset')}</button>
      </div>
    </>
  );
}

function WorkflowTab() {
  return (
    <>
      <Group tab="workflow" title={t('d.set.sec.pianoRack')}>
        <PrefSwitch k="noteAudition" label="d.set.audition" desc="d.set.audition.tip" />
      </Group>
      <Group tab="workflow" title={t('d.set.sec.playlist')}>
        <PrefSwitch k="dblPatternRoll" label="d.set.dblRoll" desc="d.set.dblRoll.tip" />
      </Group>
      <Group tab="workflow" title={t('d.set.sec.mixer')}>
        <PrefSwitch k="routeFreeInsert" label="d.set.routeFree" desc="d.set.routeFree.tip" />
        <PrefSwitch k="mixRouting" label="d.set.mixRoute" desc="d.set.mixRoute.tip" />
        <PrefSwitch k="mixAssistant" label="d.set.mixAssist" desc="d.set.mixAssist.tip" />
      </Group>
    </>
  );
}

function LookTab() {
  let scale: HTMLSelectElement | undefined;
  return (
    <>
      <Group tab="look" title={t('d.set.sec.theme')}>
        <Row label="Colour" desc="The Infinite Canvas look in another colour: the accent (gold by default) and the background change, the layout stays the same." changed={themeMode() !== 'canvas'} reset={() => setTheme('canvas')}>
          <div class="thchips" role="radiogroup" aria-label="Colour">
            <For each={CANVAS_THEMES}>{th => (
              <button class={['thchip', { on: themeMode() === th.id }]} role="radio" aria-checked={themeMode() === th.id ? 'true' : 'false'} aria-label={th.name} title={th.name}
                style={{ background: `linear-gradient(135deg, ${th.swatch[0]} 0 50%, ${th.swatch[1]} 50%)` }}
                onClick={() => { setTheme(th.id); say('Colour: ' + th.name); }} />
            )}</For>
            <span class="thname">{themeMode() === 'canvas-custom' ? 'Custom' : CANVAS_THEMES.find(x => x.id === themeMode())?.name ?? 'Gold'}</span>
          </div>
        </Row>
        <Row label="Your own colours" desc="Pick any accent and background: the buttons, the playhead and the highlights take the accent; the panels take the background. Choosing one switches the Colour to Custom."
          changed={themeMode() === 'canvas-custom'} reset={() => setTheme('canvas')}>
          <div class="thcustom">
            <label title="Accent: buttons, playhead, highlights">Accent
              <input type="color" value={loadCanvasCustom().acc} onInput={e => setCanvasCustom({ acc: e.currentTarget.value })} />
            </label>
            <label title="Background of the panels and the song">Background
              <input type="color" value={loadCanvasCustom().bg} onInput={e => setCanvasCustom({ bg: e.currentTarget.value })} />
            </label>
          </div>
        </Row>
      </Group>
      <Group tab="look" title={t('d.set.sec.screen')}>
        <Row label={t('d.set.scale')} desc={t('d.set.scale.tip')} changed={!prefs().uiAuto} reset={() => setPref('uiAuto', true)}>
          <select class="sel setchoice" ref={scale} aria-label={t('d.set.scale')}
            value={kept(scale, prefs().uiAuto ? 'auto' : String(prefs().uiScale))}
            onChange={e => { const v = e.currentTarget.value; if (v === 'auto') setPref('uiAuto', true); else { setPref('uiAuto', false); setPref('uiScale', Number(v)); } }}>
            <option value="auto">{t('a.mb.uiScaleFit')}</option>
            <For each={UI_SCALES}>{z => <option value={String(z)}>{Math.round(z * 100)}%</option>}</For>
          </select>
        </Row>
        <PrefSwitch k="startFullscreen" label="d.set.fullscreen" desc="d.set.fullscreen.tip" />
      </Group>
      <Group tab="look" title={t('d.set.sec.editors')}>
        <Row label={t('d.set.rackspacing')} desc={t('d.set.rackspacing.tip')} changed={prefs().rackSpacing !== PREF_DEFAULTS.rackSpacing} reset={() => setPref('rackSpacing', PREF_DEFAULTS.rackSpacing)}>
          <Seg label={t('d.set.rackspacing')} value={prefs().rackSpacing} set={v => setPref('rackSpacing', v)}
            options={RACK_SPACING_KEYS.map(k => ({ v: k, label: t(`d.set.rackspacing.${k}`) }))} />
        </Row>
        <PrefSwitch k="clipIcons" label="d.set.clipicons" desc="d.set.clipicons.tip" />
        <PrefSwitch k="tempoLane" label="d.set.tempoLane" desc="d.set.tempoLane.tip" />
        <PrefSwitch k="rollKeyHl" label="d.set.rollKeyHl" desc="d.set.rollKeyHl.tip" />
      </Group>
    </>
  );
}

/** Applies a change to the audio setup (the driver, a device, the rate or the buffer). */
const applyAudio = async (patch: Partial<AudioConfig>) => {
  const s = audioStatus(); if (!s) return;
  if (patch.host === 'wasapi' && s.host === 'asio' && s.unavailableOutput) return switchToWasapi();
  const cfg: AudioConfig = { host: s.host, output: s.output, input: s.input, sampleRate: s.sampleRate, bufferSize: s.bufferSize, inputChannel: s.inputChannel ?? null, mirror: s.mirror ?? false, mirrorOutput: s.mirrorOutput ?? null, exclusive: s.exclusive ?? false, lowShared: s.lowShared ?? false, ...patch };
  if (cfg.host !== s.host) { cfg.output = null; cfg.input = null; }
  return applyAudioConfig(cfg);
};
const opt = (v: string | number | null) => v == null ? '' : String(v);

/** The CPU load as a bar (FL's CPU meter): the engine's load per audio callback, held a moment so
 *  a spike stays visible; over 85 % the output starts to crackle. */
function SetCpu() {
  const [load, setLoad] = createSignal(0);
  let hold = 0, at = 0;
  onMount(() => onCleanup(addFrameTask(now => {
    hold = Math.max(Math.max(0, tele.frame.cpu || 0), hold * 0.92);
    if (now - at >= 250) { at = now; setLoad(hold); }
  })));
  return (
    <div class={['setstat cpu', cpuBand(load())]}>
      <small>CPU</small><b>{cpuText(load())}</b>
      <span class="setcpubar"><i style={{ width: Math.min(100, load() * 100) + '%' }} /></span>
    </div>
  );
}

function AudioTab() {
  const [hosts, setHosts] = createSignal<AudioHost[]>([]);
  const [devs, setDevs] = createSignal<AudioDevices>({ outputs: [], inputs: [] });
  const [err, setErr] = createSignal<string | null>(null);
  const st = audioStatus;
  const busy = audioBusy;
  onMount(() => { be().audioHosts().then(setHosts).catch(e => setErr(String(e))); });
  const host = createMemo(() => st()?.host);
  const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  /** Reads the device list; an unchanged list leaves the open dropdowns alone. `quiet`: a failed refresh says nothing. */
  const loadDevs = (h: string, alive: () => boolean, quiet: boolean) => {
    be().audioDevices(h).then(devices => {
      if (!alive()) return;
      const now = devs();
      if (!sameList(now.outputs, devices.outputs) || !sameList(now.inputs, devices.inputs)) setDevs(devices);
    }).catch(e => { if (alive() && !quiet) setErr(String(e)); });
  };
  effect(() => {
    const h = host();
    if (h === undefined) return;
    let current = true;
    // an interface plugged in (or pulled out) while this tab is open shows up on its own: the list
    // is read again every couple of seconds (listing ASIO drivers only reads the registry)
    const timer = setInterval(() => { if (!document.hidden) loadDevs(h, () => current, true); }, 2500);
    onCleanup(() => { current = false; clearInterval(timer); });
    setDevs({ outputs: [], inputs: [] });
    setErr(null);
    loadDevs(h, () => current, false);
  });
  // the Windows outputs Vox (Larp) can use (read when the list opens, and once now)
  const [mirrorOuts, setMirrorOuts] = createSignal<string[]>([]);
  const loadMirrorOuts = () => { be().audioDevices('wasapi').then(d => setMirrorOuts(d.outputs)).catch(() => {}); };
  loadMirrorOuts();
  /** FL's "Refresh device list". */
  const refreshDevs = () => { const h = st()?.host; if (h) loadDevs(h, () => true, false); };
  let outSel!: HTMLSelectElement, inSel!: HTMLSelectElement, chanSel!: HTMLSelectElement, rateSel!: HTMLSelectElement;
  return (
    <Show when={st()} fallback={<Group tab="audio"><span class="note snote">{err() ?? t('d.set.loading')}</span></Group>}>
      {s => (
        <>
          {/* template "Settings A": the sound card's state in big numbers first */}
          <div class="setstats">
            <div class="setstat iadev"><small>{s().running ? (s().host || 'audio') : t('d.set.stopped')}</small><b title={outName(s())}>{outName(s())}</b>
              <em>{s().running && s().actualRate ? (s().actualRate / 1000).toFixed(s().actualRate % 1000 ? 1 : 0) + ' kHz' : '—'}</em></div>
            <div class="setstat"><small>Buffer (real)</small><b>{s().running && s().actualBuffer ? s().actualBuffer : '—'}<em>{s().running && s().actualRate ? (s().actualBuffer / s().actualRate * 1000).toFixed(1) + ' ms' : ''}</em></b></div>
            <div class={['setstat', { warn: underruns() > 0 }]}><small>Dropouts</small><b>{underruns()}</b></div>
            <SetCpu />
          </div>
          <Group tab="audio" title={t('d.set.sec.device')}>
            <Row label={t('d.set.driver')} desc={t('d.set.r.driver.tip')}>
              <div class="row" style={{ gap: '6px' }}>
                {/* Infinite Audios (FL style): the drivers as buttons, the one in use lit */}
                <div class="drvchips" role="group" aria-label={t('d.set.driver')}>
                  <Show when={!hosts().some(h => h.id === s().host)}><button type="button" class="drvchip on" disabled>{s().host || t('d.set.default')}</button></Show>
                  <For each={hosts()}>{h => <button type="button" class={['drvchip', { on: h.id === s().host }]} aria-pressed={h.id === s().host ? 'true' : 'false'} disabled={busy()} onClick={() => { if (h.id !== s().host) void applyAudio({ host: h.id }); }}>{h.name}</button>}</For>
                </div>
                <button class="smallbtn" disabled={busy()} onClick={refreshDevs} title={t('d.set.devrefresh.tip')}>{t('d.set.devrefresh')}</button>
              </div>
            </Row>
            <Show when={!s().asioCompiled}><span class="note warn snote">{t('d.set.noasio')}</span></Show>
            <Row label={t('d.set.output')}>
              <select aria-label={t('d.set.output')} ref={outSel} class="sel" value={kept(outSel, opt(s().output))} disabled={busy()} onChange={e => applyAudio({ output: e.currentTarget.value || null })}>
                {/* the device Default found: a slow driver must not hide behind the word */}
                <option value="">{!s().output && s().running && s().actualOutput ? t('d.set.defaultIs', { dev: s().actualOutput! }) : t('d.set.default')}</option>
                <Show when={s().output}>{output => <Show when={!devs().outputs.includes(output())}>
                  <option value={output()}>{output()}</option>
                </Show>}</Show>
                <For each={devs().outputs}>{d => <option value={d}>{d}</option>}</For>
              </select>
            </Row>
            <Row label={t('d.set.input')}>
              <Show when={s().host !== 'asio'} fallback={<span class="note">{t('d.set.asio.sharedinput')}</span>}>
                <select aria-label={t('d.set.input')} ref={inSel} class="sel" value={kept(inSel, opt(s().input))} disabled={busy()} onChange={e => applyAudio({ input: e.currentTarget.value || null })}>
                  <option value="">{t('d.set.defaultnone')}</option>
                  <For each={devs().inputs}>{d => <option value={d}>{d}</option>}</For>
                </select>
              </Show>
            </Row>
            <Row label={t('d.set.inchan')} desc={s().inputChannels ? t('d.set.inchan.tip') : t('d.set.inchan.tip0')}>
              <select aria-label={t('d.set.inchan')} ref={chanSel} class="sel" value={kept(chanSel, String(s().inputChannel ?? 0))} disabled={busy() || s().inputChannels < 2}
                onChange={e => applyAudio({ inputChannel: +e.currentTarget.value })}>
                <For each={Array.from({ length: Math.max(s().inputChannels, (s().inputChannel ?? 0) + 1) }, (_, i) => i)}>{i => <option value={String(i)}>{t('d.set.inmono', { n: i + 1 })}</option>}</For>
              </select>
            </Row>
          </Group>
          <Group tab="audio" title={t('d.set.sec.perf')}>
            {/* FL's buffer box: the length in samples and milliseconds, big */}
            <div class="bufbig">
              <b>{t('d.set.bufbig', { n: s().actualBuffer, ms: s().actualRate ? (s().actualBuffer / s().actualRate * 1000).toFixed(1) : '0' })}</b>
              <span class={['bufstat', { off: !s().running }]}>{s().running ? t('d.set.flstatus', { rate: s().actualRate, ch: s().inputChannels, ms: s().latencyMs.toFixed(1) }) : t('d.set.stopped')}</span>
            </div>
            {/* a small buffer is fine on a fast PC; this only speaks up when the audio actually broke up */}
            <Show when={s().running && s().actualBuffer > 0 && s().actualBuffer < 128 && underruns() > 0}>
              <div class="audio-warning snote bufwarn" role="status">
                <span><b>{underruns()} dropout{underruns() === 1 ? '' : 's'} at {s().actualBuffer} samples</b> — the heavy plugins in this song need a little more headroom at this size.
                  To keep {s().actualBuffer}, freeze the heaviest track (right-click it in the Channel rack › Freeze). Or step up one size.</span>
                {/* ASIO: the driver's panel sets the size (asking an Apollo for another one crashed it) */}
                <Show when={!serverFixed(s().host) && !asioLocked(s()) && !wasapiShared(s()) && bufChoices(s()).some(b => b > s().actualBuffer)} fallback={<Show when={asioLocked(s())}><span>Change it in your interface's own panel (UA Console for an Apollo).</span></Show>}>
                  <button class="smallbtn primary" disabled={busy()} onClick={() => applyAudio({ bufferSize: bufChoices(s()).find(b => b > s().actualBuffer)! })}>Try {bufChoices(s()).find(b => b > s().actualBuffer)}</button>
                </Show>
              </div>
            </Show>
            <Row label={t('d.set.rate')}>
              <select aria-label={t('d.set.rate')} ref={rateSel} class="sel" value={kept(rateSel, opt(s().sampleRate))} disabled={busy() || serverFixed(s().host)} title={serverFixed(s().host) ? t('d.set.serverfixed') : ''} onChange={e => applyAudio({ sampleRate: e.currentTarget.value ? +e.currentTarget.value : null })}>
                <option value="">{t('d.set.auto')}</option>
                <For each={RATES}>{r => <option value={String(r)}>{r} Hz</option>}</For>
              </select>
            </Row>
            {/* Windows audio: normal; the lowest delay other apps can share; or the devices all to itself */}
            <Show when={s().host === 'wasapi'}>
              <Row label={t('d.set.delay')} desc={delayText(s())}>
                <Seg<Delay> label={t('d.set.delay')} value={delayOf(s())} disabled={busy()} set={v => void applyAudio({ lowShared: v === 'low', exclusive: v === 'lowest' })}
                  options={[{ v: 'normal', label: t('d.set.delay.normal') }, { v: 'low', label: t('d.set.delay.low') }, { v: 'lowest', label: t('d.set.delay.lowest') }]} />
              </Row>
            </Show>
            <Row label={t('d.set.buffer')} desc={wasapiShared(s()) ? t('d.set.buf.shared') : t('d.set.r.buffer.tip')}>
              <Seg label={t('d.set.buffer')} value={s().bufferSize ?? 0} set={v => void applyAudio({ bufferSize: v || null })}
                disabled={busy() || serverFixed(s().host) || asioLocked(s()) || wasapiShared(s())}
                title={serverFixed(s().host) ? t('d.set.serverfixed') : asioLocked(s()) ? 'This driver runs at the size set in its own panel (UA Console for an Apollo): ' + s().actualBuffer + ' samples now' : wasapiShared(s()) ? t('d.set.buf.shared') : undefined}
                options={[{ v: 0, label: ownPeriod(s()) && s().bufferMin ? t('d.set.buf.smallest', { n: s().bufferMin! }) : t('d.set.auto') }, ...bufChoices(s()).map(b => ({ v: b, label: String(b) }))]} />
            </Row>
            {/* FL's "Underruns" sits by the buffer length: a larger buffer is the cure */}
            <Row label={t('d.set.underruns')} desc={t('d.set.underruns.tip')}>
              <span class="note underruns">
                <span class={{ warn: underruns() > 0 }}>{underruns() ? t('d.set.underruns.note', { n: underruns() }) : t('d.set.underruns.none')}</span>
                <Show when={underruns() > 0}><button class="smallbtn" onClick={resetUnderruns}>{t('d.set.underruns.reset')}</button></Show>
              </span>
            </Row>
            <PrefSwitch k="cpuMeter" label="d.set.cpumeter" desc="d.set.cpumeter.tip" />
            <Row label={t('d.set.state')}>
              <span class="note mono" style={{ color: s().running ? 'var(--green)' : 'var(--danger)' }}>
                {t('d.set.statline', { state: s().running ? t('d.set.running') : t('d.set.stopped'), rate: s().actualRate, buf: s().actualBuffer, ms: s().latencyMs.toFixed(1), ch: s().inputChannels })}
              </span>
            </Row>
            <Show when={s().unavailableOutput}>{device => <div class="audio-warning snote" role="status">
              <span>{t('d.audio.unavailable', { device: device() })}<Show when={/focusrite/i.test(device())}> {t('d.audio.focusriteHint')}</Show></span>
              <Show when={s().host === 'asio'}>
                <button class="smallbtn primary" disabled={busy()} onClick={() => applyAudio({ host: 'wasapi' })}>{t('d.audio.wasapi')}</button>
                <button class="smallbtn" disabled={busy()} onClick={() => applyAudio({})}>{t('d.audio.retry')}</button>
              </Show>
            </div>}</Show>
            <Show when={s().error}><span class="note err snote">{s().host === 'wasapi' && s().error === 'no output device' ? t('d.audio.wasapi.nooutput') : s().error}</span></Show>
            <Show when={s().inputError}>{e => <span class="note warn snote">{t('d.audio.inputLost', { err: e() })}</span>}</Show>
            <Show when={s().note}><span class="note snote">{s().note}</span></Show>
            <Show when={audioApplyError() ?? err()}>{error => <span class="note err snote">{error()}</span>}</Show>
          </Group>
          {/* MSK: Vox (Larp), the copy to Windows audio, for ASIO only (on WASAPI the DAW is already in the Windows mix) */}
          {/* shown on every driver, so it can be found: off ASIO it says how to turn it on */}
          <Show when={s().host !== 'asio'}>
            <Group tab="audio" title={t('d.set.sec.mirror')}>
              <Row label={t('d.set.mirror')} desc={t('d.set.mirror.needAsio')}><span /></Row>
            </Group>
          </Show>
          <Show when={s().host === 'asio'}>
            <Group tab="audio" title={t('d.set.sec.mirror')}>
              <Row label={t('d.set.mirror')} desc={t('d.set.mirror.tip')}>
                <OnOff label={t('d.set.mirror')} on={() => !!s().mirror} set={v => void applyAudio({ mirror: v })} />
              </Row>
              <Row label={t('d.set.mirrorOut')} desc={s().mirror ? (s().mirrorActive ? t('d.set.mirror.on', { dev: s().mirrorActive! }) : t('d.set.mirror.off')) : t('d.set.mirror.hint')}>
                <select aria-label={t('d.set.mirrorOut')} class="sel" value={opt(s().mirrorOutput ?? null)} disabled={busy() || !s().mirror}
                  onPointerDown={loadMirrorOuts} onChange={e => applyAudio({ mirrorOutput: e.currentTarget.value || null })}>
                  <option value="">{t('d.set.mirrorDefault')}</option>
                  <Show when={s().mirrorOutput}>{o => <Show when={!mirrorOuts().includes(o())}><option value={o()}>{o()}</option></Show>}</Show>
                  <For each={mirrorOuts()}>{d => <option value={d}>{d}</option>}</For>
                </select>
              </Row>
            </Group>
          </Show>
        </>
      )}
    </Show>
  );
}

function RecordTab() {
  const st = audioStatus;
  return (
    <>
      <Group tab="record" title={t('d.set.sec.click')}>
        <Row label={t('d.set.metro')} desc={t('d.set.r.metro.tip')}><OnOff label={t('d.set.metro')} on={() => S.transport.metro} set={v => void A.setTransportFlag('metro', v)} /></Row>
        <Row label={t('d.set.countin')} desc={t('d.set.countin.tip')}><OnOff label={t('d.set.countin')} on={() => S.transport.countIn} set={v => void A.setTransportFlag('countIn', v)} /></Row>
      </Group>
      <Group tab="record" title={t('d.set.sec.timing')}>
        <Show when={st()} fallback={<span class="note snote">{t('d.set.loading')}</span>}>{s => <>
          <Row label={t('d.set.recoffset')} desc={t('d.set.offset.tip')} wide>
            <RecCalib st={s()} apply={applyAudio} busy={audioBusy()} />
          </Row>
          <Show when={s().inputUnderruns || s().inputOverruns}>
            <Row label={t('d.set.dropouts')}>
              <span class="note warn">{t('d.set.dropouts.note', { n: (s().inputUnderruns ?? 0) + (s().inputOverruns ?? 0) })}</span>
            </Row>
          </Show>
        </>}</Show>
      </Group>
    </>
  );
}

function MidiTab() {
  const [devs, setDevs] = createSignal<MidiDevice[]>([]);
  const [err, setErr] = createSignal<string | null>(null);
  const refresh = () => be().midiListDevices().then(setDevs).catch(e => setErr(String(e)));
  onMount(refresh);
  const run = (p: Promise<void>) => { setErr(null); p.catch(e => setErr(String(e))); };
  const st = midiStatus;
  /** The value "Fixed" comes back with after "From keyboard" (this visit). */
  let lastFixed = st()?.fixedVelocity ?? DEFAULT_FIXED_VELOCITY;
  const pitched = () => (S.project.channels ?? []);
  const targetVal = () => (midiFollow() ? 'follow' : String(st()?.target ?? ''));
  let devSel!: HTMLSelectElement, targetSel!: HTMLSelectElement, velSel!: HTMLSelectElement, velIn!: HTMLInputElement;
  const pickTarget = (v: string) => {
    if (v === 'follow') { setMidiFollow(true); const ch = U.selCh; if (ch != null) run(setMidiTarget(ch)); return; }
    setMidiFollow(false); run(setMidiTarget(v === '' ? null : +v));
  };
  return (
    <Group tab="midi" title={t('d.set.sec.midi')}>
      <Row label={t('d.set.device')} desc={t('d.set.r.midiDev.tip')}>
        <div class="row" style={{ gap: '6px' }}>
          <select aria-label={t('d.set.device')} ref={devSel} class="sel" value={kept(devSel, st()?.selected?.id ?? '')} onChange={e => run(selectMidiDevice(e.currentTarget.value || null))}>
            <option value="">{t('d.set.none')}</option>
            <Show when={st()?.selected && !devs().some(d => d.id === st()!.selected!.id)}>
              <option value={st()!.selected!.id}>{t('d.set.disconnected', { name: st()!.selected!.name })}</option>
            </Show>
            <For each={devs()}>{d => <option value={d.id}>{d.name}</option>}</For>
          </select>
          <button class="smallbtn" onClick={refresh} title={t('d.set.refresh.tip')}>{t('d.set.refresh')}</button>
        </div>
      </Row>
      <Row label={t('d.set.playson')} desc={t('d.set.playson.tip')}>
        <select aria-label={t('d.set.playson')} ref={targetSel} class="sel" value={kept(targetSel, targetVal())} onChange={e => pickTarget(e.currentTarget.value)}>
          <option value="follow">{t('d.set.follow')}</option>
          <option value="">{t('d.set.firstinst')}</option>
          <For each={pitched()}>{c => <option value={String(c.id)}>{c.name}</option>}</For>
        </select>
      </Row>
      <Row label={t('d.set.vel')} desc={t('d.set.vel.tip')}>
        <div class="row" style={{ gap: '6px' }}>
          <select aria-label={t('d.set.vel')} ref={velSel} class="sel" value={kept(velSel, st()?.fixedVelocity == null ? 'kbd' : 'fixed')}
            onChange={e => run(setMidiVelocity(e.currentTarget.value === 'fixed' ? lastFixed : null))}>
            <option value="kbd">{t('d.set.vel.kbd')}</option>
            <option value="fixed">{t('d.set.vel.fixed')}</option>
          </select>
          <Show when={st()?.fixedVelocity != null}>
            <input ref={velIn} class="textin" type="number" min="1" max="127" step="1" style={{ width: '64px' }} value={kept(velIn, st()!.fixedVelocity!)}
              aria-label={t('d.set.vel.fixed')}
              onChange={e => {
                const v = Math.round(+e.currentTarget.value);
                if (!Number.isFinite(v)) { e.currentTarget.value = String(st()!.fixedVelocity); return; }
                lastFixed = Math.min(127, Math.max(1, v)); e.currentTarget.value = String(lastFixed);
                run(setMidiVelocity(lastFixed));
              }} />
          </Show>
        </div>
      </Row>
      {/* the keyboard's own touch (curve, range, live preview): label / control pairs of their own */}
      <Show when={st()?.fixedVelocity == null}><div class="form ssub"><VelocityCurveRows run={run} /></div></Show>
      <Row label={t('d.set.outputs')} desc={t('d.set.clockTip')} wide>
        <div class="row" style={{ gap: '8px', 'align-items': 'flex-start' }}>
          <div style={{ flex: 1, display: 'grid', gap: '2px' }}>
            <Show when={midiOutputs().length} fallback={<span class="note">{t('d.set.noout')}</span>}>
              <For each={midiOutputs()}>
                {d => (
                  <label class="row" style={{ gap: '6px', 'justify-content': 'flex-start' }}>
                    <input type="checkbox" checked={midiClockPorts().includes(d.name)} onChange={e => {
                      const names = e.currentTarget.checked ? [...midiClockPorts(), d.name] : midiClockPorts().filter(n => n !== d.name);
                      setMidiClockPorts(names);
                    }} />
                    <span>{d.name}</span>
                    <span class="note">{t('d.set.clock')}</span>
                  </label>
                )}
              </For>
            </Show>
          </div>
          <button class="smallbtn" onClick={() => run(refreshMidiOutputs())} title={t('d.set.refresh.tip')}>{t('d.set.refresh')}</button>
        </div>
      </Row>
      <Row label={t('d.set.state')}>
        <span class="note mono row" style={{ gap: '6px' }}>
          <span class={['midiled', { on: !!st()?.connected, hit: midiFlash() }]} />
          <Show when={st()?.connected} fallback={<span style={{ color: 'var(--fg4)' }}>{st()?.selected ? t('d.set.waiting') : t('d.set.notchosen')}</span>}>
            {c => <span style={{ color: 'var(--green)' }}>{c().name}</span>}
          </Show>
          <Show when={st()?.lastNote}>{n => <span>{t('d.set.last', { key: keyName(n().key), vel: n().on ? ' v' + n().velocity : '' })}</span>}</Show>
        </span>
      </Row>
      <Show when={st()?.error || err()}><span class="note err snote">{st()?.error ?? err()}</span></Show>
    </Group>
  );
}

function UpdatesTab() {
  const s = () => upd();
  // off until the saved choice arrives; a failed save puts the switch back
  const [noCert, setNoCert] = createSignal(false);
  onMount(() => { be().netIgnoreCertErrors().then(setNoCert).catch(() => {}); });
  const pickNoCert = (on: boolean) => {
    const was = noCert(); setNoCert(on);
    be().netSetIgnoreCertErrors(on).catch(e => { setNoCert(was); say(String(e)); });
  };
  return (
    <>
      <Group tab="updates" title={t('d.set.sec.version')}>
        <Row label={t('d.upd.version')}><b class="mono">{s().current || '—'}</b></Row>
        <Row label={t('d.upd.auto')} desc={t('d.upd.auto.tip')}><OnOff label={t('d.upd.auto')} on={() => s().autoUpdate} set={v => void setAutoUpdate(v)} /></Row>
        <Row label={t('d.upd.check')} wide>
          <div class="updrow">
            <button class="smallbtn" disabled={s().phase !== 'idle' && s().phase !== 'available'} onClick={() => void checkUpdates(true)}>{s().phase === 'checking' ? t('d.upd.checking') : t('d.upd.check')}</button>
            <Show when={s().phase === 'available'}>
              <span>{t('d.upd.found', { v: s().info?.version ?? '' })}</span><button class="smallbtn primary" onClick={() => openUpdateDialog()}>{t('d.upd.view')}</button>
            </Show>
            <Show when={s().phase === 'downloading' || s().phase === 'ready' || s().phase === 'installing'}>
              <button class="smallbtn primary" onClick={() => openUpdateDialog()}>{t('d.upd.view')}</button>
            </Show>
            <Show when={s().phase !== 'available' && s().error}><span class="err" role="alert">{t('d.upd.err', { err: s().error! })}</span></Show>
            <Show when={s().phase !== 'available' && !s().error && s().upToDateAt != null}><span class="muted">{t('d.upd.uptodate')}</span></Show>
          </div>
        </Row>
      </Group>
      <Group tab="updates" title={t('d.set.sec.conn')}>
        <Row label={t('d.set.nocert')} desc={t('d.set.nocert.tip')}><OnOff label={t('d.set.nocert')} on={noCert} set={pickNoCert} /></Row>
      </Group>
    </>
  );
}

/** "Add plugin…" from the add-effect menu: a searchable list of scanned plugins (VST3; LV2 on Linux), with a rescan. */
export function VstPicker() {
  return <Show when={U.vstPicker}>{v => <DialogBoundary name={t('d.set.vst.title')} close={() => setU('vstPicker', null)}><PluginPickerDialog insId={v().insId} /></DialogBoundary>}</Show>;
}
function PluginPickerDialog(props: { insId: number }) {
  const [res, setRes] = createSignal<PluginScan | null>(null);
  const [q, setQ] = createSignal('');
  const [err, setErr] = createSignal<string | null>(null);
  const scan = (rescan: boolean) => {
    setRes(null); setErr(null);
    requestPluginScan(rescan).then(setRes).catch(e => { setErr(String(e)); setRes({ plugins: [], unavailable: {} }); });
  };
  onMount(() => scan(false));
  let input!: HTMLInputElement;
  onMount(() => setTimeout(() => input?.focus(), 0));
  const shown = () => { const s = q().toLowerCase(); return (res()?.plugins ?? []).filter(p => !s || (p.name + ' ' + p.vendor + ' ' + p.category + ' ' + p.format).toLowerCase().includes(s)); };
  const close = () => setU('vstPicker', null);
  const pick = (p: PluginInfo) => { if (A.addPlugin(props.insId, p)) close(); };
  return (
    <div class="overlay" onPointerDown={close}>
      <div class="dialog" aria-label={t('d.set.vst.title')} ref={el => modal(el, { close })} style={{ width: 'min(480px,92vw)', display: 'flex', 'flex-direction': 'column', gap: '10px' }} onPointerDown={e => e.stopPropagation()}>
        <div class="hd" style={{ 'margin-bottom': 0 }}><span>{t('d.set.vst.title')}</span><button aria-label={t('d.upd.btn.close')} onClick={close}>×</button></div>
        <div class="row" style={{ gap: '8px' }}>
          <input ref={input} data-autofocus class="textin" style={{ flex: 1 }} placeholder={t('d.set.search')} value={q()} onInput={e => setQ(e.currentTarget.value)}
            onKeyDown={e => { const first = shown().find(p => !p.unsupported); if (e.key === 'Enter' && first) pick(first); }} />
          <button class="smallbtn" style={{ height: '26px' }} onClick={() => scan(true)} title={t('d.set.rescan.tip')}>{t('d.set.rescan')}</button>
        </div>
        <Show when={err()}><span class="note err">{err()}</span></Show>
        <For each={Object.values(res()?.unavailable ?? {})}>{s => <span class="note" title={s}>{s}</span>}</For>
        <div class="plist" style={{ height: '300px' }}>
          <Show when={res()} fallback={<span class="note">{t('d.set.scanning')}</span>}>
            <For each={shown()} fallback={<span class="note">{t('d.set.novst')}</span>}>
              {p => (
                <div class="pi" onClick={() => pick(p)} style={p.unsupported ? { opacity: 0.55 } : undefined}
                  title={p.unsupported ? t('c.picker.unsupportedTip', { why: p.unsupported }) : p.path || p.cid}>
                  <span class="tile" style={{ width: '20px', height: '20px', background: '#9a8cf026' }}>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M4 6h16v12H4z M8 10v4 M12 9v6 M16 11v2" /></svg>
                  </span>
                  <span class="ell" style={{ flex: 1, font: '500 12px var(--sans)', color: 'var(--fg-hi)' }}>{p.name}</span>
                  <span class="fxp-badge" style={{ flex: 'none' }}>{PLUGIN_FORMAT_LABEL[p.format]}</span>
                  <span class="ell" style={{ font: '11px var(--sans)', color: 'var(--fg4)', 'max-width': '140px' }}>{p.unsupported ? t('c.picker.unsupported') : p.vendor}</span>
                </div>
              )}
            </For>
          </Show>
        </div>
      </div>
    </div>
  );
}

/** Recording offset: measured with clicks through the speakers / headphones into the mic. */
function RecCalib(props: { st: AudioStatus; apply: (p: Partial<AudioConfig>) => Promise<void>; busy: boolean }) {
  const [meas, setMeas] = createSignal(false);
  const [msg, setMsg] = createSignal<string | null>(null);
  const off = () => props.st.recOffsetMs ?? 0;
  let offIn!: HTMLInputElement;
  const set = (v: number) => void props.apply({ recOffsetMs: Math.round(Math.max(-200, Math.min(200, v)) * 10) / 10 });
  const measure = async () => {
    if (meas()) return;
    setMeas(true); setMsg(t('d.set.measuring'));
    try {
      const r = await be().audioMeasureLatency();
      if (r.confidence < 0.5) setMsg(t('d.set.unsure', { n: Math.round(r.confidence * 100) }));
      else { set(r.suggestedOffsetMs); setMsg(t('d.set.measured', { rt: r.roundTripMs.toFixed(1), rep: r.reportedMs.toFixed(1), off: r.suggestedOffsetMs.toFixed(1) })); }
    } catch (e) { setMsg(t('d.set.measfail', { err: String(e) })); }
    setMeas(false);
  };
  return (
    <div style={{ display: 'flex', 'flex-direction': 'column', gap: '4px' }}>
      <div class="row" style={{ gap: '8px' }}>
        <input ref={offIn} class="textin" type="number" step="0.5" style={{ width: '80px' }} value={kept(offIn, off())} disabled={props.busy}
          title={t('d.set.offset.tip')}
          onChange={e => { const v = parseFloat(e.currentTarget.value); if (isFinite(v)) set(v); }} />
        <span class="note">ms</span>
        <button class="smallbtn primary" disabled={meas() || props.busy} onClick={measure}
          title={t('d.set.measure.tip')}>{meas() ? t('d.set.measuring.btn') : t('d.set.measure')}</button>
        <Show when={off() !== 0}><button class="smallbtn" onClick={() => set(0)}>{t('d.set.zero')}</button></Show>
      </div>
      <Show when={msg()}><span class="note">{msg()}</span></Show>
    </div>
  );
}
