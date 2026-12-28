// The little live pictures in the title bars: every insert's level in the Mixer's bar, the pattern's
// notes in the Piano roll's. They show what the window is about to someone looking past it, and a
// press on one goes there (an insert, a place in the pattern).
import type { Id, Pattern } from '../api/types';
import { clamp, fmtPos } from '../lib/format';
import { barLenMap, barOf, keyOf } from '../lib/pattern';
import { selectInsert } from '../state/actions';
import { patPlayhead, patStartOf, setPatStart } from '../state/pattern';
import { resting } from '../state/sheetRest';
import { insName, projVersion, rawOf, S } from '../state/store';
import { tele } from '../state/telemetry';
import { say, U } from '../state/ui';
import { track } from '../ui/drag';
import { LivePic } from '../ui/LivePic';
import { rgba, themeVersion } from '../ui/theme';

const SLOT = '#1a1c21', WHITE = '#f1efeb', GOLD = '#e9b872', GREY = '#4a4d55', LINE = '#22242a';
/** An insert's bar is this wide at most, and never thinner than `MIN_W`. */
const BAR_W = 15, MIN_W = 3;

/** px per insert in a picture `w` px wide. */
const pitchOf = (w: number, n: number) => clamp(w / Math.max(1, n), MIN_W, BAR_W);
/** A level (0..1 amplitude) as the part of the bar it fills: 0 at -48 dB, all of it at +6. */
export const levelPart = (v: number) => (v > 1e-5 ? clamp((20 * Math.log10(v) + 48) / 54, 0, 1) : 0);

/** The Mixer's bar: one small level bar per insert in its colour, its fader behind it, a line under the selected one. */
export function MixPic() {
  let box!: HTMLDivElement;
  const ins = () => rawOf(S.project).inserts;
  const at = (e: { clientX: number }) => {
    const r = box.getBoundingClientRect(), k = r.width / Math.max(1, box.clientWidth), list = ins();
    return list[Math.floor((e.clientX - r.left) / k / pitchOf(box.clientWidth, list.length))];
  };
  const seen = new Map<Id, number>();
  let tick = 0;
  return (
    <div ref={box} class="winpic mix" onPointerMove={e => { const m = at(e); box.title = m ? insName(m) + ' (click: select it)' : ''; }}
      onPointerDown={e => { const m = at(e); if (e.button !== 0 || !m) return; e.stopPropagation(); selectInsert(m.id); say(insName(m)); }}
      onDblClick={e => { if (at(e)) e.stopPropagation(); }}>
      <LivePic of={() => [projVersion(), themeVersion(), U.mixSel]} off={() => resting('mix') && !U.mixView}
        pulse={() => {
          // redrawn when a bar moved by a part it can show
          for (const m of ins()) {
            const f = tele.frame.ins.get(m.id), v = Math.round(levelPart(Math.max(f?.rl ?? 0, f?.rr ?? 0)) * 36);
            if (seen.get(m.id) !== v) { seen.set(m.id, v); tick++; }
          }
          return tick;
        }}
        still={(g, w, h) => {
          const list = ins(), p = pitchOf(w, list.length), H = Math.min(18, h - 8), y = Math.round((h - H) / 2), bw = p > 5 ? p - 1 : p - 0.5;
          list.forEach((m, i) => {
            const x = i * p, f = clamp(m.vol, 0, 1) * H;
            g.fillStyle = SLOT; g.fillRect(x, y, bw, H);
            g.fillStyle = m.muted ? GREY : rgba(m.color, 0.42); g.fillRect(x, y + H - f, bw, f);
            if (m.id === U.mixSel) { g.fillStyle = WHITE; g.fillRect(x, y + H + 2, bw, 1.5); }
          });
        }}
        over={(g, w, h) => {
          const list = ins(), p = pitchOf(w, list.length), H = Math.min(18, h - 8), y = Math.round((h - H) / 2), bw = p > 5 ? p - 1 : p - 0.5;
          list.forEach((m, i) => { const f = ((seen.get(m.id) ?? 0) / 36) * H; if (f > 0) { g.fillStyle = m.color; g.fillRect(i * p, y + H - f, bw, f); } });
        }} />
    </div>
  );
}

/** The Piano roll's bar: every note of the pattern as a thin line, the open channel's in gold, and where it plays. A press moves the start there. */
export function RollPic(props: { pat: Pattern; ch: Id }) {
  let box!: HTMLDivElement;
  const len = () => Math.max(1, props.pat.len);
  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const id = props.pat.id, r = box.getBoundingClientRect(), n = len();
    let to = -1;
    const go = (ev: PointerEvent) => {
      const b = clamp(Math.round((ev.clientX - r.left) / Math.max(1, r.width) * n), 0, Math.max(0, n - 1));
      if (b === to) return;
      to = b;
      say('Pattern starts at ' + fmtPos(b, barLenMap(barOf(props.pat))));
      // while it plays the jump waits for the release: it would start over on every step of the drag
      if (!U.patPlaying) setPatStart(id, b);
    };
    go(e);
    track(go, () => { if (U.patPlaying && to >= 0) setPatStart(id, to); }, 'ew-resize');
  };
  const head = () => { const b = patPlayhead(props.pat); return b < 0 ? patStartOf(props.pat.id) : b; };
  return (
    <div ref={box} class="winpic roll" title="The whole pattern (click: play from there)" onPointerDown={down} onDblClick={e => e.stopPropagation()}>
      <LivePic of={() => [projVersion(), themeVersion(), props.pat.id, props.pat.len, props.ch]} off={() => resting('roll') || U.mixView}
        pulse={() => Math.round(head() / len() * box.clientWidth * 2)}
        still={(g, w, h) => {
          const p = rawOf(S.project).patterns.find(x => x.id === props.pat.id); if (!p) return;
          const chans = new Map((rawOf(S.project).channels ?? []).map(c => [c.id, c])), bar = barOf(p), px = w / len();
          g.fillStyle = LINE;
          for (let b = 0; b <= len(); b += bar) g.fillRect(Math.min(w - 1, Math.round(b * px)), 6, 1, h - 12);
          let lo = Infinity, hi = -Infinity;
          for (const n of p.notes) { const c = chans.get(n.ch); if (!c) continue; const k = keyOf(n, c); if (k < lo) lo = k; if (k > hi) hi = k; }
          if (hi < lo) return;
          const rows = Math.max(12, hi - lo), mid = (lo + hi) / 2, H = h - 16;
          for (const own of [false, true]) {
            g.fillStyle = own ? GOLD : GREY;
            for (const n of p.notes) {
              const c = chans.get(n.ch);
              if (!c || (n.ch === props.ch) !== own) continue;
              g.fillRect((n.step / 4) * px, 8 + H * (0.5 - (keyOf(n, c) - mid) / rows) - 1, Math.max(2, (n.len / 4) * px - 1), 2);
            }
          }
        }}
        over={(g, w, h) => { g.fillStyle = WHITE; g.fillRect(Math.min(w - 1.5, head() / len() * w), 4, 1.5, h - 8); }} />
    </div>
  );
}
