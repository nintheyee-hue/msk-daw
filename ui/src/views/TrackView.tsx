// Infinite Canvas look: inside a track (picture 4). Opened from a track's ↗ in the Playlist: its
// takes and comp on the left (pick a whole take, delete one, flatten), its effect chain on the
// right as rings on a line flowing into its insert and the Master (click a name to open the
// effect, a ring to switch it on or off). A breadcrumb leads back to the song.
import { openVocalSuite } from './VocalSuite';
import { createMemo, For, Show } from 'solid-js';
import { createSignal } from '../lib/reactive';
import { S } from '../state/store';
import { say } from '../state/ui';
import * as A from '../state/actions';
import * as CA from '../state/comp';
import { accentHex, isCanvasLook } from '../ui/theme';
import { toggleSongMap } from './SongMap';
import type { Comp, Fx, Id, Take } from '../api/types';
import { getPeaks, overviewRange, peaksVersion } from '../state/peaks';

const [openTrack, setOpenTrack] = createSignal<number | null>(null);
/** The track whose inside is showing (Infinite Canvas look only). */
export const trackViewOf = () => (isCanvasLook() ? openTrack() : null);
export const openTrackView = (i: number) => setOpenTrack(i);
export const closeTrackView = () => setOpenTrack(null);

const RING = 2 * Math.PI * 17;

export function TrackView() {
  const i = () => trackViewOf();
  const tr = () => { const k = i(); return k == null ? undefined : S.project.tracks[k]; };
  const ins = () => { const t = tr(); return t ? S.project.inserts.find(m => m.id === t.insert) : undefined; };
  const insNo = () => { const t = tr(); return t ? S.project.inserts.findIndex(m => m.id === t.insert) : -1; };
  const row = createMemo(() => { const k = i(); return k == null ? null : CA.activeComp(k); });
  const clips = () => { const k = i(); return k == null ? [] : S.project.clips.filter(c => c.track === k); };
  const used = (id: number) => !!row()?.comp.regions.some(r => r.take === id);
  const fx = (): Fx[] => ins()?.fx ?? [];
  const where = () => { const m = ins(); if (!m) return 'Master'; return m.master === false ? 'its sends' : 'Master'; };

  return (
    <Show when={tr()}>{t => (
      <div class="tv-view" role="region" aria-label={'Inside ' + t().name}>
        <div class="tv-head">
          <span class="tv-crumb"><button type="button" onClick={() => { closeTrackView(); toggleSongMap(); }}>Song</button><i>/</i><b>{t().name}</b></span>
          <button type="button" class="tv-close" onClick={closeTrackView}>Back to the tracks ✕</button>
        </div>
        <div class="tv-title"><span class="tv-dot" style={{ background: t().color }} /><h2>{t().name}</h2>
          <span>{insNo() > 0 ? 'Insert ' + insNo() : 'Master'} · {clips().length} clip{clips().length === 1 ? '' : 's'}{row() ? ' · ' + row()!.comp.takes.length + ' takes' : ''}{t().arm ? ' · armed' : ''}</span>
        </div>
        <div class="tv-body">
          <section class="tv-takes">
            <div class="tv-lab">Takes</div>
            <Show when={row()} fallback={
              <div class="tv-empty">
                <p>No takes on this track yet. Turn on loop and record over a section: every pass becomes a take you can comp here.</p>
                <button type="button" class="tv-btn" onClick={() => { const k = i(); if (k != null && !S.project.tracks[k].arm) A.armTrack(k); say(t().name + ' is ready to record'); }}>{t().arm ? 'Armed ✓' : 'Arm this track to record'}</button>
              </div>
            }>{r => (
              <>
                {/* drawing 4: what plays, drawn large, with the colour of the take each part comes from under it */}
                <div class="tv-lab">What plays</div>
                <svg class="tv-what" viewBox={`0 0 1000 ${WHAT_H}`} preserveAspectRatio="none" aria-hidden="true">
                  <For each={r().comp.regions}>{rg => {
                    const tk = () => r().comp.takes.find(x => x.id === rg.take);
                    return <Show when={tk()}>{x => <path d={wavePath(x(), rg.from, rg.to, ext(r().comp), WHAT_H)} fill={t().color} />}</Show>;
                  }}</For>
                </svg>
                <div class="tv-comp" title="What plays: the colour of each part is the take it comes from">
                  <For each={r().comp.regions}>{rg => {
                    const k = () => r().comp.takes.findIndex(x => x.id === rg.take);
                    return <i style={{ flex: `${Math.max(0.01, rg.to - rg.from)} 1 0`, background: TAKE_COLORS[Math.max(0, k()) % TAKE_COLORS.length] }} />;
                  }}</For>
                </div>
                {/* every take as its waveform: the parts in the comp lit in the take's colour; swipe over a part to use it */}
                <For each={r().comp.takes}>{(tk, n) => {
                  const col = () => TAKE_COLORS[n() % TAKE_COLORS.length];
                  const share = () => { const [lo, hi] = ext(r().comp); return hi > lo ? CA_used(r().comp, tk.id) / (hi - lo) : 0; };
                  let svg!: SVGSVGElement;
                  const [drag, setDrag] = createSignal<[number, number] | null>(null);
                  const beatAt = (e: PointerEvent) => { const b = svg.getBoundingClientRect(), [lo, hi] = ext(r().comp); return lo + Math.min(1, Math.max(0, (e.clientX - b.left) / Math.max(1, b.width))) * (hi - lo); };
                  return (
                    <div class={['tv-take', { used: used(tk.id) }]}>
                      <span class="tv-tname">{tk.name}</span>
                      <svg ref={svg} class="tv-twave" viewBox={`0 0 1000 ${TAKE_H}`} preserveAspectRatio="none" role="button" aria-label={'Swipe over ' + tk.name + ' to use that part'}
                        onPointerDown={e => { e.preventDefault(); (e.currentTarget as Element).setPointerCapture(e.pointerId); const b = beatAt(e); setDrag([b, b]); }}
                        onPointerMove={e => { const d = drag(); if (d) setDrag([d[0], beatAt(e)]); }}
                        onPointerUp={() => { const d = drag(); setDrag(null); if (d) CA.swipeTake(r().comp, tk.id, d[0], d[1]); }}>
                        <defs><clipPath id={'tvc' + tk.id}>
                          <For each={r().comp.regions.filter(rg => rg.take === tk.id)}>{rg => <rect x={X(rg.from, ext(r().comp))} y="0" width={Math.max(0, X(rg.to, ext(r().comp)) - X(rg.from, ext(r().comp)))} height={TAKE_H} />}</For>
                        </clipPath></defs>
                        <path d={wavePath(tk, tk.start, tk.start + tk.len, ext(r().comp), TAKE_H)} fill={col()} opacity="0.22" />
                        <path d={wavePath(tk, tk.start, tk.start + tk.len, ext(r().comp), TAKE_H)} fill={col()} clip-path={`url(#tvc${tk.id})`} />
                        <Show when={drag()}>{d => <rect class="tv-swipe" x={X(Math.min(...d()), ext(r().comp))} y="0" width={Math.abs(X(d()[1], ext(r().comp)) - X(d()[0], ext(r().comp)))} height={TAKE_H} />}</Show>
                      </svg>
                      <span class="tv-share" title={Math.round(share() * 100) + '% of what plays'}>
                        <For each={[0, 1, 2, 3, 4]}>{k => <i class={{ on: share() > k / 5 + 0.001 }} />}</For>
                      </span>
                      <button type="button" class="tv-mini" title="Play this whole take in the comp" onClick={() => CA.useWholeTake(r(), tk)}>Use all</button>
                      <button type="button" class="tv-mini" title="Delete this take" onClick={() => CA.deleteTake(r().comp, tk.id)}>✕</button>
                    </div>
                  );
                }}</For>
                <p class="tv-hint">Swipe over the best part of any take and it moves into what plays.</p>
                <div class="tv-row">
                  <button type="button" class="tv-btn ac" onClick={() => { const k = i(); if (k != null) { CA.toggleTakes(k, true); closeTrackView(); } }}>Edit takes in the Playlist</button>
                  <button type="button" class="tv-btn" title="Keep only the takes the comp uses" onClick={() => CA.removeUnused(r().comp)}>Remove unused</button>
                  <button type="button" class="tv-btn" title="Turn the comp into one audio clip" onClick={() => CA.flatten(r().clip.id)}>Flatten to one clip</button>
                </div>
              </>
            )}</Show>
          </section>
          <section class="tv-chain">
            <div class="tv-lab">Effects · {ins()?.name ?? 'Master'}
              <Show when={ins() && ins()!.id !== 0}><button type="button" class="tv-btn ac tv-vs" onClick={() => openVocalSuite(ins()!.id)}>Vocal Suite</button></Show>
            </div>
            <Show when={fx().length} fallback={<p class="tv-emptyfx">No effects on this track's insert yet. Open the Vocal Suite above, or add them in the Mixer (Insert {insNo()}).</p>}>
              <div class="tv-flow">
                {/* drawing 4: one curved line runs through the rings, down to the insert and the Master */}
                <svg class="tv-line" width="100%" height={(fx().length + 1) * NODE_PITCH} aria-hidden="true"><path d={chainPath(fx().length)} stroke={t().color} /></svg>
                <For each={fx()}>{(f, n) => (
                  <div class={['tv-node', { off: f.bypass }]} style={{ '--off': n() % 2 ? '1' : '0' }}>
                    <svg class="tv-ring" viewBox="0 0 44 44" role="button" aria-label={(f.bypass ? 'Turn on ' : 'Turn off ') + A.fxName(f)} onClick={() => A.toggleBypass(f.id)}>
                      <circle cx="22" cy="22" r="17" fill="none" stroke="#26282d" stroke-width="3" />
                      <circle cx="22" cy="22" r="17" fill="none" stroke={f.bypass ? '#3a3c42' : accentHex()} stroke-width="3" stroke-linecap="round"
                        stroke-dasharray={`${RING * (f.bypass ? 0.05 : Math.max(0.05, f.mix ?? 1) * 0.75)} ${RING}`} transform="rotate(135 22 22)" />
                    </svg>
                    <button type="button" class="tv-fxname" onClick={() => A.openPlug(f.id)} title="Open this effect">{A.fxName(f)}<small>{f.bypass ? 'off' : (f.mix ?? 1) < 1 ? Math.round((f.mix ?? 1) * 100) + '% wet' : 'on'}</small></button>
                  </div>
                )}</For>
                <div class="tv-node tv-out"><span class="tv-outdot" /><b>{ins()?.name ?? 'Insert'}</b><span class="tv-arrow">→</span><b>{where()}</b></div>
              </div>
            </Show>
          </section>
        </div>
      </div>
    )}</Show>
  );
}

const TAKE_COLORS = ['#e9876b', '#e9b872', '#8cc9a6', '#7eaedc', '#a99ae0', '#e58fb3'];
const WHAT_H = 90, TAKE_H = 34;
/** The chain's rows: each ring 44 px, a row every NODE_PITCH px, every other one NODE_SHIFT px to the right. */
const NODE_PITCH = 70, NODE_SHIFT = 110, NODE_PAD = 12;
/** The curve through the centres of `n` rings (zig-zag) and on to the output row. */
function chainPath(n: number): string {
  // a ring's centre is 22 px in and 28 px down its row; the output row's dot (10 px) 5 px in and 11 px down
  const at = (k: number): [number, number] => (k < n ? [NODE_PAD + (k % 2) * NODE_SHIFT + 22, k * NODE_PITCH + 28] : [NODE_PAD + 5, k * NODE_PITCH + 11]);
  let d = '';
  for (let k = 0; k <= n; k++) {
    const [x, y] = at(k);
    if (!k) { d = 'M' + x + ' ' + y; continue; }
    const [px, py] = at(k - 1);
    d += ` C${px} ${py + NODE_PITCH / 2} ${x} ${y - NODE_PITCH / 2} ${x} ${y}`;
  }
  return d;
}
/** The comp's span in beats (at least one beat wide). */
const ext = (comp: Comp): [number, number] => {
  if (!comp.takes.length) return [0, 1];
  const lo = Math.min(...comp.takes.map(t => t.start)), hi = Math.max(...comp.takes.map(t => t.start + t.len));
  return [lo, Math.max(lo + 1, hi)];
};
/** Beat `b` across the 1000-wide drawing of the comp's span. */
const X = (b: number, [lo, hi]: [number, number]) => ((b - lo) / (hi - lo)) * 1000;
/** Beats of the comp that `take` plays. */
const CA_used = (comp: Comp, id: Id) => comp.regions.filter(r => r.take === id).reduce((s, r) => s + r.to - r.from, 0);
/**
 * The outline of `take` between comp beats `from` and `to`, mirrored round the middle of an `h`-high
 * drawing: the source's overview peaks (100 a second) read at the song tempo. Empty until the peaks load.
 */
function wavePath(take: Take, from: number, to: number, span: [number, number], h: number): string {
  peaksVersion();
  const pk = getPeaks(take.ref);
  const x0 = X(from, span), x1 = X(to, span);
  if (!pk || x1 - x0 < 0.5) return '';
  const spb = 60 / Math.max(1, S.project.bpm), wave = overviewRange(pk), n = pk.length / 2;
  const cols = Math.max(2, Math.round((x1 - x0) / 3)), mid = h / 2, half = h / 2 - 1;
  let top = '', bot = '';
  for (let c = 0; c <= cols; c++) {
    const b0 = from + ((to - from) * c) / (cols + 1), b1 = from + ((to - from) * (c + 1)) / (cols + 1);
    const s0 = (take.offset + b0 - take.start) * spb * 100, s1 = (take.offset + b1 - take.start) * spb * 100;
    let a = 0;
    if (s1 > 0 && s0 < n) { const [mn, mx] = wave(Math.max(0, s0), Math.max(s0 + 1, s1)); a = Math.min(1, Math.max(mx, -mn)); }
    const x = (x0 + ((x1 - x0) * c) / cols).toFixed(1), y = Math.max(0.4, a * half);
    top += (c ? 'L' : 'M') + x + ' ' + (mid - y).toFixed(1) + ' ';
    bot = 'L' + x + ' ' + (mid + y).toFixed(1) + ' ' + bot;
  }
  return top + bot + 'Z';
}
