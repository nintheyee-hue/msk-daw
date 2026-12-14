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
import type { Fx } from '../api/types';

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
                <div class="tv-comp" title="What plays: the colour of each part is the take it comes from">
                  <For each={r().comp.regions}>{rg => {
                    const k = () => r().comp.takes.findIndex(x => x.id === rg.take);
                    return <i style={{ flex: `${Math.max(0.01, rg.to - rg.from)} 1 0`, background: TAKE_COLORS[Math.max(0, k()) % TAKE_COLORS.length] }} />;
                  }}</For>
                </div>
                <For each={r().comp.takes}>{(tk, n) => (
                  <div class={['tv-take', { used: used(tk.id) }]}>
                    <span class="tv-tdot" style={{ background: TAKE_COLORS[n() % TAKE_COLORS.length] }} />
                    <b>{tk.name}</b>
                    <span class="tv-tmeta">{used(tk.id) ? 'in the comp' : 'not used'}</span>
                    <button type="button" class="tv-mini" title="Play this whole take in the comp" onClick={() => CA.useWholeTake(r(), tk)}>Use all</button>
                    <button type="button" class="tv-mini" title="Delete this take" onClick={() => CA.deleteTake(r().comp, tk.id)}>✕</button>
                  </div>
                )}</For>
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
