// The whole song along the top of the bottom bar: how loud each part of it is, what has been played in
// gold, and the playhead with the time beside it. It is also FL's song position slider: a press or a
// drag moves there. In PAT mode it is the pattern: its notes, and where the loop is.
import { createMemo } from 'solid-js';
import { createSignal, onCleanup, onMount, watch } from '../lib/reactive';
import { t } from '../lib/i18n';
import { clamp, fmtClock, fmtPos, fmtTime } from '../lib/format';
import { exportSeconds, songEnd } from '../lib/export';
import { barLenMap, barOf, keyOf } from '../lib/pattern';
import { barAt, barBeatsAt, beatAtBar, compiledSig, isBarStart } from '../lib/signatures';
import { prefs, setPref } from '../state/prefs';
import { arrVersion, projVersion, rawOf, S } from '../state/store';
import { openMenu, setU, U } from '../state/ui';
import { curBeat, tele } from '../state/telemetry';
import { curPat, patMode, patStartOf, previewPattern, setPatStart } from '../state/pattern';
import { useSongShape } from '../state/songShape';
import { keepThumb } from '../state/songThumbs';
import * as A from '../state/actions';
import * as MK from '../state/markers';
import { LivePic } from '../ui/LivePic';
import { track } from '../ui/drag';
import { accentHex, themeVersion } from '../ui/theme';

const BEATS_PER_BAR = 4;
/** The signature map the time counts bars by: the song's meters, or the current pattern's own bar grid in PAT. */
const sigs = createMemo(() => compiledSig(S.project.sigPoints));
const patOf = (id: number) => S.project.patterns.find(x => x.id === id) ?? { bar: 4 };
const readoutMap = (pat: number | null) => (pat != null ? barLenMap(barOf(patOf(pat))) : sigs());
/** One bar of what the strip follows (the signature at its position; the pattern's own bar in PAT). */
const barStepAt = (at: number, pat: number | null) => (pat != null ? barOf(patOf(pat)) : barBeatsAt(sigs(), at));

/** What the strip follows: the song (SONG) or the current pattern (PAT, FL's Piano roll position). */
function position(): { at: number; pat: number | null } {
  if (patMode()) {
    const pt = curPat();
    if (!pt) return { at: 0, pat: null };
    const playing = U.patPlaying && previewPattern() === pt.id && tele.frame.patBeat >= 0;
    // a pattern recording's count-in reads like the song's: COUNT n, before the pattern starts
    if (playing && tele.frame.patCount > 0) return { at: -tele.frame.patCount, pat: pt.id };
    return { at: playing ? tele.frame.patBeat : patStartOf(pt.id), pat: pt.id };
  }
  return { at: curBeat(), pat: null };
}

/** Moves the start (and the playhead, when it plays) to `beat` of what the strip follows. */
function seekTo(beat: number, pat: number | null) {
  if (pat != null) setPatStart(pat, beat);
  else A.seekSong(beat);
}

/** A bar of the shape and the space after it, px: whole pixels of the screen, or the bars come out uneven. */
const STEP = 3, BAR = 1.6;
const whole = (px: number) => { const d = window.devicePixelRatio || 1; return Math.max(1, Math.round(px * d)) / d; };
const REST = '#3a3c43', WHITE = '#f1efeb', BG = '#0f1013';
/** Room the time needs beside the playhead, px: near the end of the strip it goes to the other side. */
const TIME_W = 86;

export function SongStrip() {
  let el!: HTMLDivElement;
  const [drag, setDrag] = createSignal<number | null>(null);
  const [width, setWidth] = createSignal(0);
  onMount(() => {
    const read = () => setWidth(el.clientWidth);
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read); ro.observe(el);
    onCleanup(() => ro.disconnect());
  });
  const songLen = createMemo(() => { arrVersion(); return songEnd(rawOf(S.project)); });
  const len = createMemo(() => patMode()
    ? Math.max(curPat()?.len ?? BEATS_PER_BAR, 1)
    : Math.max(songLen(), S.project.loop?.b ?? 0, BEATS_PER_BAR));
  const shape = useSongShape(() => Math.max(songLen(), S.project.loop?.b ?? 0, BEATS_PER_BAR), () => Math.floor(width() / whole(STEP)));

  // the picture the logo menu shows of this song: the one it had when it was last saved
  watch(() => [shape(), S.path, S.dirty] as const, ([s, path, dirty]) => { if (path && !dirty && s.whole && s.path === path && s.v.length) keepThumb(path, s.v); });

  // the time as bars:beats:steps, or as minutes:seconds on the song's tempo map
  const tempo = createMemo(() => ({ bpm: S.project.bpm, pts: (S.project.tempoPoints ?? []).map(p => ({ beat: p.beat, bpm: p.bpm, ramp: p.ramp })).sort((a, b) => a.beat - b.beat) }));
  const clock = (at: number, pat: number | null) => {
    if (!prefs().clockTime || at < 0) return fmtClock(at, readoutMap(pat));
    const m = tempo();
    return fmtTime(exportSeconds(0, at, m.bpm, 0, pat != null ? undefined : m.pts));
  };
  let time = '', beat = NaN;
  const at = () => drag() ?? position().at;

  const beatAt = (clientX: number, fine: boolean) => {
    const r = el.getBoundingClientRect(), length = len(), q = fine ? 0.25 : 1;
    return clamp(Math.round(clamp((clientX - r.left) / Math.max(1, r.width), 0, 1) * length / q) * q, 0, Math.max(0, length - (position().pat != null ? q : 0)));
  };
  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault(); el.focus({ preventScroll: true });
    const pat = position().pat, live = !(U.playing || U.patPlaying);
    const go = (ev: PointerEvent) => {
      const b = beatAt(ev.clientX, ev.shiftKey);
      if (b === drag()) return;
      setDrag(b);
      setU('readout', t('a.tb.posAt', { pos: fmtPos(b, readoutMap(position().pat)) }));
      // while it plays the jump waits for the release, so the song is not started again at every pixel
      if (live) seekTo(b, pat);
    };
    go(e);
    track(go, () => { const b = drag(); setDrag(null); if (b != null && !live) seekTo(b, pat); }, 'ew-resize');
  };
  const key = (e: KeyboardEvent) => {
    const s = position(), length = len(), step = e.shiftKey ? 1 : barStepAt(s.at, s.pat);
    let b: number | null = null;
    if (e.key === 'Home') b = 0;
    else if (e.key === 'End') b = s.pat != null ? length - 1 : length;
    else if (e.shiftKey || s.pat != null) {
      // a fixed grid: the beat step, or the pattern's own (constant) bar grid in PAT
      if (e.key === 'ArrowRight') b = Math.floor(s.at / step + 1e-6) * step + step;
      else if (e.key === 'ArrowLeft') b = Math.ceil(s.at / step - 1e-6) * step - step;
    } else {
      // the song's bars: bar lines of the map, however unevenly the meters lay them
      const map = sigs(), bar = barAt(map, s.at);
      if (e.key === 'ArrowRight') b = beatAtBar(map, bar + 1);
      else if (e.key === 'ArrowLeft') b = beatAtBar(map, Math.max(0, isBarStart(map, s.at) ? bar - 1 : bar));
    }
    if (b == null) return;
    e.preventDefault(); e.stopPropagation();
    seekTo(clamp(b, 0, length), s.pat);
  };
  const menu = (e: MouseEvent) => {
    e.preventDefault(); e.stopPropagation();
    const secs = prefs().clockTime;
    openMenu(e.clientX, e.clientY, [
      { t: 'item', label: 'Time in bars and beats', checked: !secs, act: () => setPref('clockTime', false) },
      { t: 'item', label: 'Time in minutes and seconds', checked: secs, act: () => setPref('clockTime', true) },
      { t: 'sep' },
      { t: 'item', label: 'Back to the start', act: () => seekTo(0, position().pat) },
      ...(!patMode() && S.project.loop ? [{ t: 'item' as const, label: t('a.pl.deleteLoop'), act: () => A.setLoop(null, t('a.pl.deleteLoop')) }] : []),
    ], 130);
  };

  const draw = (lit: boolean) => (g: CanvasRenderingContext2D, w: number, h: number) => {
    if (!lit) { g.fillStyle = BG; g.fillRect(0, 0, w, h); }
    g.fillStyle = lit ? accentHex() : REST;
    const pt = patMode() ? curPat() : null, H = h - 9, mid = h / 2;
    if (pt) return notes(g, w, H, mid, pt.id);
    const s = shape().v, step = whole(STEP), bar = whole(BAR);
    for (let k = 0; k < s.length; k++) { const a = Math.max(1.2, s[k] * H); g.fillRect(k * step, mid - a / 2, bar, a); }
    if (lit) return;
    // the loop as a line over its part, the markers as small ticks
    const l = S.project.loop;
    if (l) { g.fillStyle = accentHex(); g.fillRect(l.a / len() * w, 0, Math.max(2, (l.b - l.a) / len() * w), 1.5); }
    g.fillStyle = '#8b8e95';
    for (const m of MK.markers()) if (m.at <= len()) g.fillRect(Math.min(w - 1, m.at / len() * w), h - 5, 1, 5);
  };
  const notes = (g: CanvasRenderingContext2D, w: number, H: number, mid: number, id: number) => {
    const p = rawOf(S.project), pt = p.patterns.find(x => x.id === id), chans = new Map((p.channels ?? []).map(c => [c.id, c]));
    if (!pt?.notes.length) { g.fillRect(0, mid - 0.6, w, 1.2); return; }
    const ks = pt.notes.map(n => keyOf(n, chans.get(n.ch))), lo = ks.reduce((a, b) => Math.min(a, b)), hi = ks.reduce((a, b) => Math.max(a, b));
    const rows = Math.max(8, hi - lo), c = (lo + hi) / 2, px = w / len();
    pt.notes.forEach((n, i) => g.fillRect((n.step / 4) * px, mid - ((ks[i] - c) / rows) * H * 0.9 - 1, Math.max(2, (n.len / 4) * px - 1), 2));
  };

  // the time is what a screen reader hears (while it plays: at each beat); the eye reads it off the canvas
  const [spoken, setSpoken] = createSignal('');
  watch(at, () => setSpoken(clock(at(), position().pat)));
  return (
    <div ref={el} class="songstrip" role="slider" tabindex={0} aria-label={patMode() ? t('a.tb.posPat') : t('a.tb.posSong')} aria-valuemin={0} aria-valuemax={len()}
      aria-valuenow={U.start} aria-valuetext={spoken()} title={(patMode() ? t('a.tb.posPatTip') : t('a.tb.posSongTip')) + ' · right-click: bars or minutes'}
      onPointerDown={down} onKeyDown={key} onContextMenu={menu}>
      <LivePic of={() => [projVersion(), themeVersion(), shape(), len(), patMode(), curPat()?.id]} still={draw(false)} lit={draw(true)}
        litTo={() => at() / len() * width()}
        pulse={() => { time = clock(at(), position().pat); if (Math.floor(at()) !== beat) { beat = Math.floor(at()); setSpoken(time); } return Math.round(at() / len() * width() * 2) + time; }}
        over={(g, w, h) => {
          const x = Math.round(clamp(at() / len(), 0, 1) * (w - 2)), left = x > w - TIME_W;
          g.font = "400 15px 'Fira Sans', 'DM Sans', sans-serif"; g.textBaseline = 'middle';
          const tw = Math.ceil(g.measureText(time).width), tx = left ? x - tw - 8 : x + 9;
          g.fillStyle = BG; g.fillRect(left ? tx - 7 : x + 1.5, 0, tw + 15, h);
          g.fillStyle = WHITE; g.fillRect(x, 0, 1.5, h); g.fillText(time, tx, h / 2 + 1);
        }} />
    </div>
  );
}
