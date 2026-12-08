// The Playlist's own bar: the edit tools and Snap. They act on the Playlist only, so they sit in
// its header (over the track names) instead of the app bar.
import { t } from '../lib/i18n';
import { autoSnap, SNAPS, snapName } from '../lib/snap';
import * as A from '../state/actions';
import { say, setU, U } from '../state/ui';
import { ToolSeg } from '../ui/EditorBar';
import { Show, For } from 'solid-js';
import { createSignal, onCleanup } from '../lib/reactive';
import { Icon, ICONS } from '../ui/icons';
import { TOOL_HINT, TOOLS } from './Toolbar';
import { barToolToRoll } from './PianoRoll';
import type { Tool } from '../state/ui';

/** A tool from the app bar (update 29): the Playlist's, and the Piano roll's too while it is open (FL: the
 *  bar's tools work in whichever editor you use). Mute, Slip and Slice exist on the Playlist only. */
function pickTool(id: Tool) {
  setU('tool', id);
  if (U.rollWin && !barToolToRoll(id)) say(t('b.pe.rollToolNA', { tool: t(TOOLS.find(x => x[0] === id)![2]) }));
}

export function PlaylistTools() {
  return (
    <div class="pltools" style={{ 'min-width': U.headW + 'px' }} onPointerDown={e => e.stopPropagation()}>
      {/* Infinite Audios top bar: each group with its caption under it (styles.css .toolbar [data-cap]) */}
      <span class="capgrp" data-cap={t('a.tb.capTools1')}>
        <ToolSeg label={t('a.pl.toolsLabel')} size={13} sw={1.9} value={U.tool} onPick={id => pickTool(id)}
          tools={TOOLS.map(([id, key, title]) => ({ id, icon: ICONS[id], title: t(title) + ' (' + key + ') — ' + t(TOOL_HINT[id]) }))} />
      </span>
      {/* MSK: Snap and Edges in one panel (one chip on the bar, both columns in its dropdown) */}
      <span class="capgrp" data-cap={t('a.tb.capSnap')}><SnapEdges /></span>
    </div>
  );
}

/** The grid sizes the panel lists, coarse to fine. */
const SNAP_ROWS = SNAPS.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
const MAGNET = 'M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4z';
const CUT = 'M6 4v16 M18 4v16 M6 12h12';
const STRETCH = 'M3 12h18 M7 8l-4 4 4 4 M17 8l4 4-4 4';

/** One chip ("Snap 1/8 · Cut"): its panel sets the grid on the left and what a clip's edge does on the right. */
function SnapEdges() {
  const [open, setOpen] = createSignal(false);
  let root!: HTMLDivElement;
  const unit = () => (U.snap < 0 ? autoSnap(U.bw) : U.snap);
  const snapLabel = () => (U.snap < 0 ? 'auto ' + snapName(unit()) : U.snap === 0 ? t('a.snap.offName') : snapName(U.snap));
  const edge = () => (U.stretchMode ? t('a.pl.modeStretch') : t('a.pl.modeTrim'));
  const setEdge = (stretch: boolean) => { if (stretch !== U.stretchMode) A.toggleStretchMode(); };
  const done = () => { window.removeEventListener('pointerdown', away, true); window.removeEventListener('keydown', key, true); };
  const shut = () => { setOpen(false); done(); };
  const away = (e: PointerEvent) => { if (!root.contains(e.target as Node)) shut(); };
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); shut(); } };
  const toggle = () => {
    if (open()) return shut();
    setOpen(true);
    window.addEventListener('pointerdown', away, true); window.addEventListener('keydown', key, true);
  };
  onCleanup(done);
  const row = (label: string, on: boolean, act: () => void, icon?: string, note?: string) => (
    <button type="button" role="menuitemradio" aria-checked={on ? 'true' : 'false'} class={['seop', { on }]} onClick={() => { act(); }}>
      <span class="seic">{icon ? <Icon d={icon} size={13} sw={1.8} /> : null}</span>
      <span class="setx">{label}<Show when={note}><i>{note}</i></Show></span>
      <Show when={on}><span class="seck">✓</span></Show>
    </button>
  );
  return (
    <div class="snapedges" ref={root}>
      <button type="button" class={['chip', 'sechip', { on: open() }]} aria-haspopup="true" aria-expanded={open() ? 'true' : 'false'}
        title={(U.snap < 0 ? t('a.tb.snapTipAuto', { unit: snapName(unit()) }) : t('a.tb.snapTip')) + ' · ' + t(U.stretchMode ? 'a.pl.modeStretchTip' : 'a.pl.modeTrimTip')}
        onClick={toggle}>
        <Icon d={MAGNET} size={12} sw={1.9} /><b class="gcval">{snapLabel()}</b><span class="sedot">·</span><b class="gcval">{edge()}</b>
        <svg width="8" height="8" viewBox="0 0 8 8"><path d="M1 2.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.3" /></svg>
      </button>
      <Show when={open()}>
        <div class="sepanel" role="menu" onPointerDown={e => e.stopPropagation()}>
          <div class="secol">
            <div class="sehd" style={{ color: '#22d3b6' }}>{t('a.pl.seSnap')}</div>
            {row(t('a.pl.seAuto'), U.snap < 0, () => A.setSnap(-1), MAGNET, t('a.snap.autoNow', { unit: snapName(autoSnap(U.bw)) }))}
            <For each={SNAP_ROWS}>{([label, v]) => row(label.replace(/^Snap: /, ''), U.snap === v, () => A.setSnap(v))}</For>
            {row(t('a.pl.seOff'), U.snap === 0, () => A.setSnap(0))}
          </div>
          <div class="secol">
            <div class="sehd" style={{ color: '#b9a6ff' }}>{t('a.pl.edges')}</div>
            {row(t('a.pl.modeTrim'), !U.stretchMode, () => setEdge(false), CUT, t('a.pl.seCutNote'))}
            {row(t('a.pl.modeStretch'), U.stretchMode, () => setEdge(true), STRETCH, t('a.pl.seStretchNote'))}
            <div class="sekbd"><kbd>Shift M</kbd> {t('a.pl.seSwap')}</div>
          </div>
        </div>
      </Show>
    </div>
  );
}
