// Infinite Canvas look: the song map. The Playlist zoomed all the way out: every section of the
// song (marker to marker; without markers, every 8 bars) is a tile showing which tracks play in it,
// with an energy line under them (how many tracks play, section by section). Click a tile: the
// map closes and the Playlist zooms to that section.
import { createMemo, For, Show } from 'solid-js';
import { createSignal } from '../lib/reactive';
import { allocId, plain, S } from '../state/store';
import { commit } from '../state/edit';
import { TOTAL } from '../lib/clipOps';
import { copySection, swapSections } from '../lib/sectionOps';
import { say } from '../state/ui';
import { accentHex, isCanvasLook } from '../ui/theme';
import { SECTION_COLORS } from './playlistDraw';

const [open, setOpen] = createSignal(false);
/** Whether the song map is showing (it only shows in the Infinite Canvas look). */
export const songMapOpen = () => open() && isCanvasLook();
export const toggleSongMap = () => setOpen(v => !v);
export const closeSongMap = () => setOpen(false);

interface Section { name: string; a: number; b: number; color: string; tracks: { name: string; color: string; cover: number }[] }

/** Beats per bar at the song's start (the map labels sections in bars). */
const BEATS_PER_BAR = 4;

export function SongMap(props: { zoomTo: (a: number, b: number) => void }) {
  const sections = createMemo<Section[]>(() => {
    const p = S.project;
    const end = Math.max(BEATS_PER_BAR * 8, ...p.clips.map(c => c.start + c.len));
    const ms = [...(p.markers ?? [])].sort((x, y) => x.at - y.at);
    const cuts: { name: string; a: number }[] = ms.length
      ? (ms[0].at > 0 ? [{ name: 'Start', a: 0 }] : []).concat(ms.map(m => ({ name: m.name || 'Section', a: m.at })))
      : Array.from({ length: Math.ceil(end / (BEATS_PER_BAR * 8)) }, (_, i) => ({ name: `Bars ${i * 8 + 1}–${i * 8 + 8}`, a: i * BEATS_PER_BAR * 8 }));
    return cuts.map((c, i) => {
      const a = c.a, b = Math.max(a + BEATS_PER_BAR, cuts[i + 1]?.a ?? Math.max(end, a + BEATS_PER_BAR * 4));
      const tracks = p.tracks.map((t, ti) => {
        let cover = 0;
        for (const cl of p.clips) {
          if (cl.track !== ti) continue;
          cover += Math.max(0, Math.min(b, cl.start + cl.len) - Math.max(a, cl.start));
        }
        return { name: t.name, color: t.color, cover: Math.min(1, cover / (b - a)) };
      }).filter(t => t.cover > 0);
      return { name: c.name, a, b, color: SECTION_COLORS[i % SECTION_COLORS.length], tracks };
    });
  });
  const total = () => Math.max(1, ...sections().map(s => s.b)) ;
  const most = () => Math.max(1, ...sections().map(s => s.tracks.length));
  const energy = () => {
    const ss = sections(); if (!ss.length) return '';
    const pts = ss.map(s => [((s.a + s.b) / 2) / total() * 1000, 54 - (s.tracks.length / most()) * 46]);
    let d = `M0 ${pts[0][1]}`;
    for (const [x, y] of pts) d += ` S${x - 40} ${y} ${x} ${y}`;
    return d + ` S1000 ${pts[pts.length - 1][1]} 1000 ${pts[pts.length - 1][1]}`;
  };
  const copy = (s: Section) => {
    const ops = copySection(S.project.clips.map(plain), (S.project.markers ?? []).map(plain), s.a, s.b, TOTAL, allocId);
    if (!ops) { say('No room to copy ' + s.name + ': the song would run past the end'); return; }
    void commit(ops, 'Copy section'); say(s.name + ' copied right after itself');
  };
  const swap = (i: number, dir: -1 | 1) => {
    const ss = sections(), x = ss[dir < 0 ? i - 1 : i], y = ss[dir < 0 ? i : i + 1];
    if (!x || !y) return;
    const ops = swapSections(S.project.clips.map(plain), (S.project.markers ?? []).map(plain), x.a, y.a, y.b, allocId);
    if (!ops) return;
    void commit(ops, 'Move section'); say(ss[i].name + (dir < 0 ? ' moved earlier' : ' moved later'));
  };
  const go = (s: Section) => { closeSongMap(); props.zoomTo(s.a, s.b); say(s.name + ' · bars ' + (Math.round(s.a / BEATS_PER_BAR) + 1) + '–' + Math.round(s.b / BEATS_PER_BAR)); };

  return (
    <Show when={songMapOpen()}>
      <div class="sm-map" role="region" aria-label="Song map">
        <div class="sm-head">
          <b>Song map</b>
          <span>{sections().length} sections · {Math.round(total() / BEATS_PER_BAR)} bars · click a section to zoom into it · ◀ ▶ move it · ⧉ copy it</span>
          <Show when={!(S.project.markers?.length)}><span class="sm-tip">Add markers (right-click the marker row) to name your sections</span></Show>
          <button type="button" class="sm-close" onClick={closeSongMap}>Back to the tracks ✕</button>
        </div>
        <div class="sm-tiles">
          <For each={sections()}>{(s, i) => (
            <div role="button" tabindex={0} class="sm-tile" style={{ '--sc': s.color, flex: `${Math.max(1, s.b - s.a)} 1 0` }} onClick={() => go(s)}
              onKeyDown={e => { if (e.key === 'Enter') go(s); }} title={'Zoom into ' + s.name}>
              <span class="sm-acts" onClick={e => e.stopPropagation()}>
                <button type="button" disabled={i() === 0} title="Move this section earlier (swaps it with the one before)" onClick={() => swap(i(), -1)}>◀</button>
                <button type="button" title="Copy this section right after itself" onClick={() => copy(s)}>⧉ Copy</button>
                <button type="button" disabled={i() === sections().length - 1} title="Move this section later (swaps it with the one after)" onClick={() => swap(i(), 1)}>▶</button>
              </span>
              <span class="sm-name">{s.name}</span>
              <span class="sm-bars">{Math.round((s.b - s.a) / BEATS_PER_BAR)} bars</span>
              <span class="sm-rows">
                <For each={s.tracks}>{t => (
                  <span class="sm-row"><i style={{ background: t.color }} /><span>{t.name}</span><u style={{ width: Math.round(t.cover * 100) + '%', background: t.color }} /></span>
                )}</For>
                <Show when={!s.tracks.length}><span class="sm-emptyrow">nothing plays here yet</span></Show>
              </span>
            </div>
          )}</For>
        </div>
        <svg class="sm-energy" viewBox="0 0 1000 60" preserveAspectRatio="none" aria-hidden="true">
          <path d={energy()} fill="none" stroke={accentHex()} stroke-width="2" vector-effect="non-scaling-stroke" />
        </svg>
        <div class="sm-elab">ENERGY · how many tracks play in each section</div>
      </div>
    </Show>
  );
}
