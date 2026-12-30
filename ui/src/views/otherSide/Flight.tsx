// The other side · Song Flight: drive through the song. The arrangement is a road at night seen from
// the playhead: every track with clips is a lane, its clips glow on it as they come at you, bars are
// street lights, sections paint the ground and stand as signs. Play drives; stopped, the wheel rolls
// you along. At the wheel: ← cuts the bar you are in, → repeats it, ↓ drops the beat in it (all but
// the vocals go quiet for that bar). Each move is one undo step on the real arrangement.
import { createMemo, Show } from 'solid-js';
import { createSignal, onCleanup, onMount } from '../../lib/reactive';
import type { Clip } from '../../api/types';
import { cutBarOps, dropBeatOps, energyAt, repeatBarOps } from '../../lib/flight';
import { barAt, beatAtBar, compiledSig } from '../../lib/signatures';
import * as A from '../../state/actions';
import { commit } from '../../state/edit';
import { allocId, S } from '../../state/store';
import { curBeat } from '../../state/telemetry';
import { say, U } from '../../state/ui';
import { addFrameTask } from '../../ui/frameLoop';
import { useSize } from '../patternShared';
import { SECTION_COLORS } from '../playlistDraw';
import { songSections } from '../SongMap';

/** How many beats ahead the road shows, and the camera's depth (bigger = flatter). */
const AHEAD = 40, DEPTH = 5;

export function Flight() {
  let box: HTMLDivElement | undefined, cv: HTMLCanvasElement | undefined;
  const size = useSize(() => box);
  const [hud, setHud] = createSignal({ bar: 1, section: '', energy: 0 });
  const sig = createMemo(() => compiledSig(S.project.sigPoints));
  const lanes = createMemo(() => [...new Set(S.project.clips.map(c => c.track))].filter(t => S.project.tracks[t]).sort((a, b) => a - b).slice(0, 12));
  const sections = createMemo(() => songSections(S.project));
  const takeTracks = createMemo(() => new Set(S.project.clips.filter(c => c.kind === 'comp').map(c => c.track)));

  /** The bar the car is in: [a, b) and its 1-based number. */
  const barHere = () => { const s = sig(), k = barAt(s, Math.max(0, curBeat())); return { a: beatAtBar(s, k), b: beatAtBar(s, k + 1), n: k + 1 }; };

  const cut = () => {
    const { a, b, n } = barHere();
    if (!S.project.clips.some(c => c.start < b && c.start + c.len > a) && !S.project.clips.some(c => c.start >= b)) return say(`Bar ${n} is past the end of the song`);
    commit(cutBarOps(S.project, a, b, allocId), 'Cut a bar');
    say(`Bar ${n} cut: the song closes up behind it`);
  };
  const repeat = () => {
    const { a, b, n } = barHere();
    if (!S.project.clips.some(c => c.start < b && c.start + c.len > a)) return say(`Bar ${n} is empty: nothing to repeat`);
    commit(repeatBarOps(S.project, a, b, allocId), 'Repeat a bar');
    say(`Bar ${n} repeated: the rest of the song moved on a bar`);
  };
  const drop = () => {
    const { a, b, n } = barHere();
    const { ops, quiet } = dropBeatOps(S.project, a, b, allocId, takeTracks());
    if (!ops.length) return say(`Nothing but vocals plays in bar ${n}: no beat to drop`);
    commit(ops, 'Drop the beat');
    say(`Beat dropped in bar ${n}: ${quiet.join(', ')} ${quiet.length === 1 ? 'is' : 'are'} quiet there, the vocals carry on`);
  };
  const roll = (bars: number) => {
    const s = sig(), k = Math.max(0, barAt(s, Math.max(0, curBeat())) + bars);
    A.seekSong(beatAtBar(s, k));
  };

  onMount(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement)?.closest?.('input, textarea, [contenteditable]')) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); cut(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); repeat(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); drop(); }
      else if (e.key === 'PageDown') { e.preventDefault(); roll(1); }
      else if (e.key === 'PageUp') { e.preventDefault(); roll(-1); }
    };
    window.addEventListener('keydown', key);
    const stop = addFrameTask(draw);
    onCleanup(() => { window.removeEventListener('keydown', key); stop(); });
  });

  let lastHud = '';
  function draw() {
    const c = cv; if (!c) return;
    const { w, h } = size(), d = devicePixelRatio || 1;
    if (!w || !h) return;
    if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); }
    const x = c.getContext('2d'); if (!x) return;
    x.setTransform(d, 0, 0, d, 0, 0);
    const now = curBeat(), horizon = h * 0.12, cx = w / 2, laneW = Math.min(120, (w * 0.8) / Math.max(4, lanes().length + 2));
    // z beats ahead → how near (1 at the car, → 0 at the horizon)
    const near = (z: number) => DEPTH / (Math.max(z, -DEPTH * 0.6) + DEPTH);
    const Y = (z: number) => horizon + (h - horizon) * near(z);
    const X = (lane: number, z: number) => cx + (lane - (lanes().length - 1) / 2) * laneW * near(z);
    // sky down to where the road ends
    const far = Y(AHEAD);
    const sky = x.createLinearGradient(0, 0, 0, far);
    sky.addColorStop(0, '#060608'); sky.addColorStop(1, '#1b1409');
    x.fillStyle = sky; x.fillRect(0, 0, w, far);
    x.fillStyle = '#070606'; x.fillRect(0, far, w, h - far);
    // ground: each section its own colour, faint
    const secs = sections();
    secs.forEach((s, i) => {
      const z1 = s.a - now, z2 = s.b - now;
      if (z2 < -2 || z1 > AHEAD) return;
      const y1 = Y(Math.max(z1, -2)), y2 = Y(Math.min(z2, AHEAD));
      x.fillStyle = SECTION_COLORS[i % SECTION_COLORS.length]; x.globalAlpha = 0.07;
      x.fillRect(0, y2, w, y1 - y2); x.globalAlpha = 1;
    });
    // the road under the lanes
    const half = (z: number) => ((lanes().length + 1) / 2) * laneW * near(z);
    x.fillStyle = '#0e0d0c';
    x.beginPath(); x.moveTo(cx - half(-2), Y(-2)); x.lineTo(cx + half(-2), Y(-2)); x.lineTo(cx + half(AHEAD), Y(AHEAD)); x.lineTo(cx - half(AHEAD), Y(AHEAD)); x.fill();
    // bars: street lights on both sides, a sign where a section starts
    const s = sig();
    const firstBar = barAt(s, Math.max(0, now - 2));
    for (let k = firstBar; ; k++) {
      const at = beatAtBar(s, k), z = at - now;
      if (z > AHEAD) break;
      if (z < -2) continue;
      const y = Y(z), n = near(z), sec = secs.find(q => Math.abs(q.a - at) < 1e-6);
      for (const side of [-1, 1]) {
        const lx = cx + side * (half(z) + 14 * n);
        x.fillStyle = '#2a2620'; x.fillRect(lx - n, y - 60 * n, 2 * n, 60 * n);
        x.fillStyle = sec ? '#e9b872' : 'rgba(233,184,114,.55)';
        x.shadowColor = '#e9b872'; x.shadowBlur = 14 * n;
        x.beginPath(); x.arc(lx, y - 60 * n, Math.max(1.2, 4 * n), 0, 6.283); x.fill(); x.shadowBlur = 0;
      }
      x.strokeStyle = 'rgba(233,184,114,.08)'; x.lineWidth = 1;
      x.beginPath(); x.moveTo(cx - half(z), y); x.lineTo(cx + half(z), y); x.stroke();
      if (sec && z > 0.5) {
        const fs = Math.max(9, 30 * n);
        x.font = `300 ${fs}px "Infinite Text", "Fira Sans", sans-serif`; x.fillStyle = SECTION_COLORS[secs.indexOf(sec) % SECTION_COLORS.length];
        x.globalAlpha = Math.min(1, n * 2.2); x.fillText(sec.name, cx + half(z) + 22 * n, y - 70 * n); x.globalAlpha = 1;
      }
    }
    // clips: glowing tiles on their lanes
    const ls = lanes();
    for (const cl of S.project.clips as Clip[]) {
      const li = ls.indexOf(cl.track); if (li < 0) continue;
      const z1 = cl.start - now, z2 = cl.start + cl.len - now;
      if (z2 < -2 || z1 > AHEAD) continue;
      const a = Math.max(z1, -2), b = Math.min(z2, AHEAD), wa = laneW * near(a) * 0.36, wb = laneW * near(b) * 0.36;
      const col = S.project.tracks[cl.track]?.color ?? '#888';
      const live = z1 <= 0 && z2 > 0;
      x.fillStyle = col; x.globalAlpha = cl.muted ? 0.06 : live ? 0.3 : 0.18;
      x.beginPath(); x.moveTo(X(li, a) - wa, Y(a)); x.lineTo(X(li, a) + wa, Y(a)); x.lineTo(X(li, b) + wb, Y(b)); x.lineTo(X(li, b) - wb, Y(b)); x.fill();
      // its front edge, so one clip ends where the next begins
      x.globalAlpha = cl.muted ? 0.15 : 0.7; x.strokeStyle = col; x.lineWidth = 1;
      if (z1 >= -2) { x.beginPath(); x.moveTo(X(li, z1) - laneW * near(z1) * 0.4, Y(z1)); x.lineTo(X(li, z1) + laneW * near(z1) * 0.4, Y(z1)); x.stroke(); }
      // a pattern's notes: rungs that light up as they come at you (you see the kicks coming)
      if (cl.kind === 'pat' && !cl.muted) {
        const pt = S.project.patterns.find(q => q.id === cl.ref);
        if (pt && pt.len > 0) {
          const from = Math.max(a, z1), to = b;
          for (let rep = Math.floor((from - z1 + cl.offset) / pt.len) * pt.len; rep < to - z1 + cl.offset; rep += pt.len) {
            for (const n of pt.notes) {
              if (n.muted || n.step / 4 >= pt.len) continue;
              const z = z1 + rep + n.step / 4 - cl.offset;
              if (z < from || z >= to) continue;
              const nn = near(z), hw = laneW * nn * 0.34 * (0.6 + 0.4 * (n.v ?? 0.8));
              x.globalAlpha = z < 0 ? 0.25 : Math.min(1, 0.35 + nn * 1.4);
              x.fillStyle = col; x.fillRect(X(li, z) - hw, Y(z) - Math.max(1, 3 * nn), hw * 2, Math.max(1, 3 * nn));
            }
          }
        }
      }
    }
    x.globalAlpha = 1;
    // lane names at the car
    x.font = '13px "Infinite Text", "Fira Sans", sans-serif'; x.textAlign = 'center';
    ls.forEach((t, i) => { x.fillStyle = S.project.tracks[t]?.color ?? '#888'; x.globalAlpha = 0.8; x.fillText(S.project.tracks[t]?.name ?? '', X(i, -1.4), h - 6); });
    x.globalAlpha = 1; x.textAlign = 'start';
    // the bar you are in: a band across the road
    const bh = barHere(), za = Math.max(bh.a - now, -2), zb = bh.b - now, ya = Y(za), yb = Y(zb);
    x.fillStyle = 'rgba(233,184,114,.06)';
    x.beginPath(); x.moveTo(cx - half(za), ya); x.lineTo(cx + half(za), ya); x.lineTo(cx + half(zb), yb); x.lineTo(cx - half(zb), yb); x.fill();
    x.strokeStyle = 'rgba(233,184,114,.35)'; x.lineWidth = 1; x.beginPath(); x.moveTo(cx - half(zb), yb); x.lineTo(cx + half(zb), yb); x.stroke();
    // HUD (only when it changes)
    const sec = secs.find(q => q.a <= now + 1e-6 && q.b > now) ?? secs[0];
    const hd = { bar: bh.n, section: sec?.name ?? '', energy: energyAt(S.project, now) };
    const key = hd.bar + '|' + hd.section + '|' + hd.energy.toFixed(2);
    if (key !== lastHud) { lastHud = key; setHud(hd); }
  }

  return (
    <div class="os-flight" ref={box}>
      <canvas ref={cv} class="os-canvas" style={{ width: size().w + 'px', height: size().h + 'px', cursor: 'default' }}
        onWheel={e => { e.preventDefault(); if (!U.playing) roll(e.deltaY > 0 ? 1 : -1); }}
        aria-label="Song Flight: the song as a road; each lane is a track" />
      <div class="os-hud">
        <div class="os-hud-sec">{hud().section}</div>
        <div class="os-hud-bar">bar {hud().bar}</div>
        <div class="os-energy" title={`How busy the song is here: ${Math.round(hud().energy * 100)}% of the tracks play`}>
          {Array.from({ length: 20 }, (_, i) => <i class={{ on: i / 20 < hud().energy }} />)}
        </div>
      </div>
      <Show when={!lanes().length}>
        <div class="os-hint">The road is empty: put some clips on the Playlist and drive through them here.</div>
      </Show>
      <div class="os-wheel">
        <button type="button" class="os-txt" onClick={cut} title="Cut the bar you are in (←): the song closes up">← cut bar {hud().bar}</button>
        <button type="button" class="os-txt" onClick={drop} title="Drop the beat in this bar (↓): all but the vocals go quiet for a bar">↓ drop the beat</button>
        <button type="button" class={['os-txt', 'os-run', { on: U.playing }]} onClick={() => A.togglePlay()} title="Drive: play the song from here (Space)">{U.playing ? '■ stop' : '▶ drive'}</button>
        <button type="button" class="os-txt" onClick={repeat} title="Repeat the bar you are in (→): a copy follows it">repeat bar {hud().bar} →</button>
        <span class="os-dim">stopped: wheel or PgUp / PgDn rolls a bar</span>
      </div>
    </div>
  );
}
