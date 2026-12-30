// Layers (state/layers.ts): the work area as a stack of see-through sheets. The Mixer, the Playlist,
// the Piano roll and the Channel Rack are the real panels, each laid out once at the size it has when
// open and tilted into the stack with a transform; opening one only moves it, so its scroll, zoom and
// look never change. The others go down to their buttons in the bottom bar (views/ScreenSwitch.tsx) and rest there. A sheet in the stack is a picture you click: its panel is `inert` until it is flat
// (what a tilted panel would do with a pointer is off by its transform). The Sound Vault keeps its place
// on the left, so a sound can be dragged from it onto the open sheet, or held over one in the stack.
import { createMemo, For, Show, untrack } from 'solid-js';
import type { JSX } from '@solidjs/web';
import { captureOn, createSignal, effect, onCleanup, onMount, watch } from '../lib/reactive';
import { t } from '../lib/i18n';
import { onSheet, placeSheets, SHEET_SPLIT, SHEETS, splitHeights, type SheetId, type SheetPlace } from '../lib/layers';
import { dragOverSheets, openBeside, openSheet, openSheetMenu, setShare, SHEET_KEY, sheetName, toggleSheetFull } from '../state/layers';
import { lifted } from '../state/lift';
import { tuckOnClick } from '../state/actions';
import { resting, setResting } from '../state/sheetRest';
import { arrVersion, rawOf, S } from '../state/store';
import { setU, U } from '../state/ui';
import { track } from '../ui/drag';
import { pageZoom } from '../lib/pageZoom';
import { WIN_ICON, Icon } from '../ui/icons';
import { PanelBoundary } from '../ui/PanelBoundary';
import { Browser } from './Browser';
import { PaneBody } from './PatDock';
import { Playlist } from './Playlist';

/** How long a sheet takes to slide (`.sheet` in infinite.css). */
const SLIDE_MS = 460;

export function LayersStage() {
  let area!: HTMLDivElement;
  // `live`: the area now, for the open sheets; `calm`: once it stopped changing, for the ones in the stack
  // (dragging the Sound Vault's edge must not lay out four screens on every move)
  const [live, setLive] = createSignal({ w: 0, h: 0 }), [calm, setCalm] = createSignal({ w: 0, h: 0 });
  onMount(() => {
    let timer = 0;
    const read = () => { const n = { w: area.clientWidth, h: area.clientHeight }; if (n.w !== live().w || n.h !== live().h) setLive(n); return n; };
    const ro = new ResizeObserver(() => { const n = read(); clearTimeout(timer); timer = window.setTimeout(() => setCalm(n), calm().w ? 160 : 0); });
    setCalm(read()); ro.observe(area);
    onCleanup(() => { ro.disconnect(); clearTimeout(timer); });
  });
  /** The middles of the buttons in the bottom bar, px from the area's left: where a screen that closes goes. */
  let ups: Partial<Record<SheetId, number>> = {};
  const pictures = () => {
    const x0 = area?.getBoundingClientRect().left ?? 0, z = pageZoom(), at: Partial<Record<SheetId, number>> = {};
    for (const id of SHEETS) { const r = document.querySelector(`.scrbtn[data-sheet="${id}"]`)?.getBoundingClientRect(); if (r?.width) at[id] = (r.left + r.width / 2 - x0) / z; }
    // hidden in full screen: where they were
    return (ups = { ...ups, ...at });
  };
  const place = createMemo(() => {
    const at = placeSheets(live().w, live().h, U.sheets, U.sheetShare, pictures()), still = placeSheets(calm().w, calm().h, U.sheets, U.sheetShare);
    for (const id of SHEETS) if (!U.sheets.includes(id)) at[id] = { ...at[id], w: still[id].w, h: still[id].h };
    return at;
  });
  const isOpen = (id: SheetId) => U.sheets.includes(id);

  // the sheets on their way: over the others until they lie still
  const [moving, setMoving] = createSignal<SheetId[]>([]);
  let moveTimer = 0;
  watch(() => U.sheets.join(), (now, was) => {
    const ids = [now, was ?? ''].flatMap(k => (k ? (k.split(',') as SheetId[]) : []));
    setMoving(ids); clearTimeout(moveTimer);
    moveTimer = window.setTimeout(() => setMoving([]), SLIDE_MS);
  }, { defer: true });
  onCleanup(() => clearTimeout(moveTimer));

  // the open screens are built at once, the others one by one right after, so the window is up sooner
  const [built, setBuilt] = createSignal<SheetId[]>([...U.sheets]);
  onMount(() => {
    let timer = 0;
    const next = () => { const id = [...SHEETS].reverse().find(x => !built().includes(x)); if (!id) return; setBuilt(l => [...l, id]); timer = window.setTimeout(next, 90); };
    timer = window.setTimeout(next, 30);
    onCleanup(() => clearTimeout(timer));
  });
  watch(() => U.sheets.join(), () => setBuilt(l => [...l, ...U.sheets.filter(id => !l.includes(id))]), { defer: true });

  // a sound dragged from the Sound Vault (or from another window) and held over a sheet opens it; a drag
  // that began on the open sheet itself (an effect, a strip) leaves that sheet where it is
  let fromSheet = false;
  onMount(() => {
    const down = (e: PointerEvent) => { fromSheet = !!(e.target as Element | null)?.closest?.('.sheet.open'); };
    const up = () => { fromSheet = false; dragOverSheets(null); };
    window.addEventListener('pointerdown', down, true); window.addEventListener('pointerup', up, true); window.addEventListener('pointercancel', up, true);
    onCleanup(() => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('pointerup', up, true); window.removeEventListener('pointercancel', up, true); dragOverSheets(null); });
  });
  watch(() => (U.ghost ? [U.ghost.x - 12, U.ghost.y - 8] : null), p => { if (!fromSheet) dragOverSheets(p ? p[0] : null, p ? p[1] : 0); }, { defer: true });

  const ready = createMemo(() => !moving().length && built().length === SHEETS.length);

  // closed beside an open one it is out of sight, and its panel rests (state/sheetRest.ts). In the whole stack, and while they slide, the sheets are the panels themselves.
  // Each panel is laid out once before it rests, so it is ready when it is opened.
  const [warm, setWarm] = createSignal(false);
  watch(() => built().length === SHEETS.length, all => {
    if (!all) return;
    const timer = window.setTimeout(() => setWarm(true), 500);
    onCleanup(() => clearTimeout(timer));
  });
  const away = (id: SheetId) => U.layers && !lifted(id) && warm() && U.sheets.length > 0 && !isOpen(id) && !moving().includes(id);
  effect(() => setResting(SHEETS.filter(away)));
  onCleanup(() => setResting([]));

  const z = (id: SheetId, i: number) => (moving().includes(id) ? (isOpen(id) ? 7 : 6) : isOpen(id) ? undefined : SHEETS.length - i);
  const pick = (e: MouseEvent | KeyboardEvent, id: SheetId) => { if (e.shiftKey) openBeside(id); else openSheet(id); };
  const tip = (id: SheetId) => `${sheetName(id)} (${SHEET_KEY[id]}): click to open${U.sheets.length ? ' · Shift+click: open it under ' + sheetName(U.sheets[0]) : ''} · right-click: more`;

  const split = (e: PointerEvent) => {
    if (e.button !== 0) return; e.preventDefault(); e.stopPropagation();
    const y0 = e.clientY, h = live().h, a0 = splitHeights(h, U.sheetShare)[0];
    track(ev => setShare((a0 + ev.clientY - y0) / Math.max(1, h - SHEET_SPLIT)), null, 'row-resize');
  };
  const splitKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault(); e.stopPropagation();
    setShare(U.sheetShare + (e.key === 'ArrowUp' ? -1 : 1) * (e.shiftKey ? 0.1 : 0.03));
  };

  return (
    // the Mix view (F9's maximize) covers this; it stays laid out but is not painted or reachable, as in `Workspace`
    <div ref={captureOn('pointerdown', tuckOnClick)} class={['workcol', 'layers', { away: U.mixView }]} inert={U.mixView} aria-hidden={U.mixView ? 'true' : undefined}>
      <div class="workrow">
        <Show when={U.pickOpen}><Browser /></Show>
        <div ref={area} class={['layarea', { all: !U.sheets.length }]}>
          <SheetLines place={place()} w={live().w} h={live().h} ready={ready()} />
          <For each={SHEETS}>{(id, i) => (
            <div data-sheet={id} class={['sheet', { open: isOpen(id), moving: moving().includes(id), over: U.sheetOver === id }]}
              style={{ display: lifted(id) ? 'none' : undefined, left: place()[id].x + 'px', top: place()[id].y + 'px', width: place()[id].w + 'px', height: place()[id].h + 'px', transform: place()[id].m ? `matrix(${place()[id].m!.join()})` : 'none', 'z-index': z(id, i()) }}
              role={isOpen(id) ? 'region' : 'button'} tabindex={isOpen(id) || U.sheets.length ? undefined : 0} aria-hidden={U.sheets.length && !isOpen(id) ? 'true' : undefined} aria-label={sheetName(id)} title={isOpen(id) ? undefined : tip(id)}
              // the panel's own clicks bubble through here (its × closes the sheet): only a press on the sheet itself opens it
              onClick={e => { if (e.target === e.currentTarget && !isOpen(id)) pick(e, id); }}
              // Enter only: Space plays and stops the song wherever the keyboard is
              onKeyDown={e => { if (e.target === e.currentTarget && !isOpen(id) && e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); pick(e, id); } }}
              onContextMenu={e => { if (e.target === e.currentTarget && !isOpen(id)) { e.preventDefault(); e.stopPropagation(); openSheetMenu(e.clientX, e.clientY, id); } }}>
              <div class={['sheetbody', { rest: resting(id) }]} inert={!isOpen(id)}>
                <Show when={built().includes(id) && !lifted(id)}><SheetBody id={id} /></Show>
              </div>
            </div>
          )}</For>
          <Show when={!U.sheets.length}>
            <For each={SHEETS.filter(id => !lifted(id))}>{id => (
              <button type="button" class={['sheetname', { over: U.sheetOver === id }]} tabindex={-1}
                style={{ left: '18px', width: Math.max(60, place()[id].label.x - 18) + 'px', top: place()[id].label.y - 13 + 'px' }} title={tip(id)}
                onClick={e => pick(e, id)} onContextMenu={e => { e.preventDefault(); e.stopPropagation(); openSheetMenu(e.clientX, e.clientY, id); }}>
                <span>{sheetName(id)}</span><i aria-hidden="true" />
              </button>
            )}</For>
          </Show>
          {/* the Playlist has no title bar to leave full screen from: its corner over the track names is free */}
          <Show when={U.sheetFull && isOpen('playlist')}>
            <button type="button" class="plfull" style={{ top: place().playlist.y + 'px' }} title="Leave full screen (Esc)" onClick={toggleSheetFull}><Icon d={WIN_ICON.back} size={15} sw={1.6} /><span>Esc to leave</span></button>
          </Show>
          <Show when={U.sheets.length > 1}>
            <div class="docksplit sheetsplit" role="separator" aria-orientation="horizontal" tabindex={0} aria-label={t('b.dk.resizeStrip')} title={t('b.dk.resizeStrip')}
              style={{ left: place()[U.sheets[0]].x + 'px', width: place()[U.sheets[0]].w + 'px', top: splitHeights(live().h, U.sheetShare)[0] + 'px', height: SHEET_SPLIT + 'px' }}
              onPointerDown={split} onKeyDown={splitKey} onDblClick={() => setU('sheetShare', 0.5)} />
          </Show>
        </div>
      </div>
    </div>
  );
}

/** The most sounds followed through the stack at once: more is a tangle. */
const MAX_LINES = 16;
interface Line { d: string; color: string; ends: { x: number; y: number }[] }

/**
 * Between the sheets of the stack: each sound's own line, from its row in the Channel Rack through its track in the Playlist to its strip
 * in the Mixer (an audio track's from the Playlist up).
 */
function SheetLines(props: { place: Record<SheetId, SheetPlace>; w: number; h: number; ready: boolean }) {
  let svg!: SVGSVGElement;
  const [lines, setLines] = createSignal<Line[]>([]);
  let raf = 0;
  onCleanup(() => cancelAnimationFrame(raf));
  effect(() => {
    const on = props.ready && !U.sheets.length, p = props.place;
    void arrVersion(); void S.project.channels?.length; void S.project.tracks.length;
    cancelAnimationFrame(raf);
    if (!on) { if (untrack(lines).length) setLines([]); return; }
    // the panels lay out and draw their rows first
    raf = requestAnimationFrame(() => { raf = requestAnimationFrame(() => setLines(readLines(svg.parentElement!, p))); });
  });
  return (
    <svg ref={svg} class="sheetlines" width={props.w} height={props.h} aria-hidden="true">
      <For each={lines()}>{l => <g style={{ color: l.color }}>
        <path d={l.d} />
        <For each={l.ends}>{q => <circle cx={q.x} cy={q.y} r={2.4} />}</For>
      </g>}</For>
    </svg>
  );
}
/** A point of `el` (`fx`, `fy` of its size) in its sheet's own px: the sheet is tilted, so the screen's rectangles do not tell. Null when it is scrolled out of the sheet. */
function pointIn(sheet: HTMLElement, el: HTMLElement, fx: number, fy: number): { x: number; y: number } | null {
  let x = el.offsetWidth * fx, y = el.offsetHeight * fy;
  for (let n: HTMLElement | null = el; n && n !== sheet; n = n.offsetParent as HTMLElement | null) {
    x += n.offsetLeft; y += n.offsetTop;
    for (let q = n.parentElement; q && q !== n.offsetParent && q !== sheet; q = q.parentElement) { x -= q.scrollLeft; y -= q.scrollTop; }
    const o = n.offsetParent as HTMLElement | null;
    if (o && o !== sheet) { x += o.clientLeft - o.scrollLeft; y += o.clientTop - o.scrollTop; }
  }
  return x < 0 || y < 0 || x > sheet.clientWidth || y > sheet.clientHeight ? null : { x, y };
}
function readLines(area: HTMLElement, place: Record<SheetId, SheetPlace>): Line[] {
  const sheet = (id: SheetId) => area.querySelector<HTMLElement>(`:scope > [data-sheet="${id}"]`);
  const rack = sheet('rack'), list = sheet('playlist'), mix = sheet('mix');
  if (!rack || !list || !mix) return [];
  const at = (id: SheetId, root: HTMLElement, el: HTMLElement | null | undefined, fx: number, fy: number) => {
    const p = el ? pointIn(root, el, fx, fy) : null;
    return p && onSheet(place[id], p.x, p.y);
  };
  const heads = list.querySelectorAll<HTMLElement>('.lanesCol > .trackBlock');
  const strip = (ins: number) => at('mix', mix, mix.querySelector<HTMLElement>(`.strip[data-ins="${ins}"]`), 0.5, 1);
  const out: Line[] = [];
  const add = (color: string, pts: ({ x: number; y: number } | null)[]) => {
    const ends = pts.filter((q): q is { x: number; y: number } => !!q);
    if (ends.length < 2 || out.length >= MAX_LINES) return;
    let d = `M${ends[0].x.toFixed(1)} ${ends[0].y.toFixed(1)}`;
    for (let i = 1; i < ends.length; i++) { const a = ends[i - 1], b = ends[i], my = (a.y + b.y) / 2; d += ` C${a.x.toFixed(1)} ${my.toFixed(1)} ${b.x.toFixed(1)} ${my.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`; }
    out.push({ d, color, ends });
  };
  const p = S.project, trackOf = new Map<number, number>();
  for (const c of p.clips) {
    if (c.kind !== 'pat') continue;
    const pt = p.patterns.find(x => x.id === c.ref);
    if (pt) for (const n of rawOf(pt).notes) if (!trackOf.has(n.ch) || trackOf.get(n.ch)! > c.track) trackOf.set(n.ch, c.track);
  }
  for (const ch of p.channels ?? []) {
    const i = trackOf.get(ch.id), head = i == null ? null : heads[i];
    add(ch.color, [
      at('rack', rack, rack.querySelector<HTMLElement>(`[data-ch="${ch.id}"]`), 0.6, 0.5),
      at('playlist', list, head, 0.9, 0.5), strip(ch.insert ?? (i == null ? 0 : p.tracks[i]?.insert ?? 0)),
    ]);
  }
  p.tracks.forEach((tr, i) => {
    const c = p.clips.find(x => x.track === i && x.kind === 'audio');
    if (c) add(tr.color, [at('playlist', list, heads[i], 0.9, 0.5), strip(c.insert ?? tr.insert)]);
  });
  return out;
}

function SheetBody(props: { id: SheetId }): JSX.Element {
  if (props.id === 'playlist') return <PanelBoundary name={t('d.ui.pn.playlist')}><Playlist /></PanelBoundary>;
  return <PaneBody id={props.id} />;
}
