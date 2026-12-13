// Infinite Audios popups (design B): the blocks the typing keyboard, Record and knob/fader menus show
// instead of plain rows. Each is a menu `el` item (ui/Menu.tsx renders it); they read the live state,
// so a click updates them in place, and the ones that start something close the menu first.
import { createSignal, For, Show } from 'solid-js';
import { closeMenu, type MenuItem } from '../state/ui';
import type { DeviceRef } from '../ui/deviceIcons';
import { SWATCHES } from '../lib/color';

/** Ctrl+T style key caps. */
function Keys(props: { k: string }) {
  return <span class="pcard-keys"><For each={props.k.split('+')}>{x => <kbd>{x}</kbd>}</For></span>;
}

/** An on/off row: label, its shortcut, a switch. The menu stays open. */
export function SwitchRow(props: { label: string; kbd?: string; on: () => boolean; set: (v: boolean) => void; title?: string }) {
  return (
    <button type="button" class="pcard-switchrow" title={props.title} aria-pressed={props.on() ? 'true' : 'false'} onClick={() => props.set(!props.on())}>
      <span class="pcard-grow">{props.label}</span>
      <Show when={props.kbd}>{k => <Keys k={k()} />}</Show>
      <span class={['pcard-sw', { on: props.on() }]} aria-hidden="true" />
    </button>
  );
}

/** The typing keyboard's two layouts as picture cards: a piano, or only the song's scale. */
export function TypingCards(props: { layout: () => 'piano' | 'scale'; pick: (l: 'piano' | 'scale') => void; piano: string; pianoSub: string; scale: string; scaleSub: string }) {
  const keys = (scale: boolean) => [0, 1, 0, 1, 0, 0, 1, 0].map((black, i) => <i class={black ? 'b' : scale && i % 2 === 0 ? 's' : ''} />);
  const card = (l: 'piano' | 'scale', name: string, sub: string) => (
    <button type="button" class={['pcard-card', { on: props.layout() === l }]} aria-pressed={props.layout() === l ? 'true' : 'false'} onClick={() => props.pick(l)}>
      <span class="pcard-mini">{keys(l === 'scale')}</span>
      <b>{name}</b><small>{sub}</small>
    </button>
  );
  return <div class="pcard-cards">{card('piano', props.piano, props.pianoSub)}{card('scale', props.scale, props.scaleSub)}</div>;
}

export interface Chip { label: string; title?: string; on: () => boolean; set: (v: boolean) => void; disabled?: () => boolean }
/** A 2×2 grid of on/off chips (what Record captures). The menu stays open. */
export function ChipGrid(props: { chips: Chip[] }) {
  return (
    <div class="pcard-chips">
      <For each={props.chips}>{c => (
        <button type="button" class={['pcard-chip', { on: c.on() }]} disabled={c.disabled?.()} title={c.title} aria-pressed={c.on() ? 'true' : 'false'} onClick={() => c.set(!c.on())}>
          <span class="pcard-dot" />{c.label}
        </button>
      )}</For>
    </div>
  );
}

export interface ValueAction { label: string; act: () => void; disabled?: boolean; title?: string; primary?: boolean }
/** A knob's or fader's menu: its value big (a click types a new one), a bar, then the actions as buttons. */
export function ValueCard(props: { value: string; frac: number | null; typeTip: string; typeIn: (() => void) | null; actions: ValueAction[] }) {
  return (
    <div class="pcard-value">
      <button type="button" class="pcard-val" disabled={!props.typeIn} title={props.typeTip} onClick={() => { const f = props.typeIn; if (f) f(); }}>
        <span class="pcard-big">{props.value}</span>
        <Show when={props.typeIn}><small>{props.typeTip}</small></Show>
        <Show when={props.frac != null}><span class="pcard-bar"><i style={{ width: Math.round(Math.max(0, Math.min(1, props.frac!)) * 100) + '%' }} /></span></Show>
      </button>
      <div class="pcard-btns">
        <For each={props.actions}>{a => (
          <button type="button" class={['pcard-btn', { primary: !!a.primary }]} disabled={a.disabled} title={a.title} onClick={() => { closeMenu(); a.act(); }}>{a.label}</button>
        )}</For>
      </div>
    </div>
  );
}

export interface AddTile { name: string; sub: string; color: string; device: DeviceRef; act: () => void }
/** The add-instrument menu's head: the four Infinite instruments as tiles (mockup board 3: a
 *  letter badge, the name, one line of what it is). A click adds one and closes the menu. */
export function AddTiles(props: { tiles: AddTile[] }) {
  const letter = (name: string) => (name.trim().split(/\s+/).pop() ?? '?').charAt(0).toUpperCase();
  return (
    <div class="inf-tiles">
      <For each={props.tiles}>{tl => (
        <button type="button" class="inf-tile" style={{ '--tc': tl.color }} title={tl.name + ' · ' + tl.sub} onClick={() => { closeMenu(); tl.act(); }}>
          <span class="inf-tile-badge">{letter(tl.name)}</span>
          <span class="inf-tile-text"><b>{tl.name}</b><small>{tl.sub}</small></span>
        </button>
      )}</For>
    </div>
  );
}

export interface PatCardProps {
  name: string; color: string; info: string; len: string;
  labels: { open: string; rename: string; clone: string; split: string; midi: string; length: string; del: string };
  open: () => void; rename: () => void; clone: () => void;
  split: (() => void) | null; midi: (() => void) | null; splitTip?: string;
  more: () => void; less: () => void; recolor: (c: string) => void;
  del: (() => void) | null; delTip?: string; keys?: { rename?: string; clone?: string };
  /** The notes for the preview strip (step and len in steps of the pattern, `span` steps wide). */
  notes?: { step: number; len: number; p?: number }[]; span?: number;
}
/** A pattern's card (template 22 · 2A): its name and size, a preview of its notes, Piano roll /
 *  Clone / Split / MIDI as tiles, its length, its colour, Rename, and Delete. Length and colour keep
 *  the card open. Shown on a click in the Sound Vault and on right-click. */
export function PatCard(props: PatCardProps) {
  const go = (f: () => void) => () => { closeMenu(); f(); };
  const ic = (d: string) => <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={d} /></svg>;
  const strip = () => {
    const ns = (props.notes ?? []).slice(0, 400);
    if (!ns.length) return null;
    const ps = ns.map(n => n.p ?? 60), lo = Math.min(...ps), hi = Math.max(...ps), span = Math.max(1, props.span ?? Math.max(...ns.map(n => n.step + n.len)));
    const W = 268, H = 46, row = (H - 10) / Math.max(1, hi - lo + 1);
    return <svg class="pcstrip" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <For each={ns}>{n => <rect x={4 + (n.step / span) * (W - 8)} y={5 + (hi - (n.p ?? 60)) * row} width={Math.max(2, (n.len / span) * (W - 8))} height={Math.max(2, Math.min(5, row - 1))} rx="1.5" fill="var(--pc)" />}</For>
    </svg>;
  };
  const tile = (label: string, d: string, col: string, f: (() => void) | null, tip?: string) => (
    <button type="button" class="pctile" style={{ '--tc': col }} disabled={!f} title={tip ?? label} onClick={() => { if (f) go(f)(); }}>
      <span class="pctico">{ic(d)}</span><span>{label}</span>
    </button>
  );
  return (
    <div class="patcard v2" style={{ '--pc': props.color }}>
      <div class="pchd"><span class="pcsw">{ic('M9 18V5l11-2v13 M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0z M20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z')}</span><span><b>{props.name}</b><small>{props.info}</small></span><Show when={props.keys?.rename}>{k => <em>{k()}</em>}</Show></div>
      <Show when={strip()}>{st => st()}</Show>
      <div class="pctiles">
        {tile(props.labels.open, 'M4 4h16v16H4z M4 9h16 M4 14h16 M9 4v5 M15 14v6', props.color, props.open)}
        {tile(props.labels.clone, 'M8 8h12v12H8z M4 16V4h12', '#b48cff', props.clone)}
        {tile(props.labels.split, 'M8 4v16 M16 4v16', '#2fd6b5', props.split, props.splitTip)}
        {tile(props.labels.midi, 'M12 4v12 M7 11l5 5 5-5 M5 20h14', '#4aa3ff', props.midi)}
      </div>
      <div class="pclen"><span>{props.labels.length}</span>
        <span class="pcstep"><button type="button" aria-label="−" onClick={() => props.less()}>−</button><b>{props.len}</b><button type="button" aria-label="+" onClick={() => props.more()}>+</button></span>
      </div>
      <div class="pccols"><For each={SWATCHES}>{c => <button type="button" class={{ on: c.toLowerCase() === props.color.toLowerCase() }} style={{ '--c': c }} aria-label={c} onClick={() => props.recolor(c)} />}</For></div>
      <button type="button" class="pcrow" onClick={go(props.rename)}>{ic('M4 20l4.5-1L19 8.5 15.5 5 5 15.5z')}<span>{props.labels.rename}</span><Show when={props.keys?.rename}>{k => <small>{k()}</small>}</Show></button>
      <button type="button" class="pcdel" disabled={!props.del} title={props.delTip} onClick={() => { const f = props.del; if (f) go(f)(); }}>{ic('M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13')}<span>{props.labels.del}</span></button>
    </div>
  );
}

/** The metronome's sounds as picture cards (update 30): a little waveform of each click. */
export function MetroCards(props: { sounds: { id: string; label: string }[]; cur: () => string; pick: (id: string) => void }) {
  const wave: Record<string, string> = { classic: 'M0 11h12l3-9 3 18 3-9h35', wood: 'M0 11h14l2-6 2 12 2-6h36', softPulse: 'M0 11 Q14 0 28 11 T56 11' };
  return (
    <div class="pcard-metro">
      <For each={props.sounds}>{s => (
        <button type="button" class={{ on: props.cur() === s.id }} aria-pressed={props.cur() === s.id ? 'true' : 'false'} onClick={() => props.pick(s.id)}>
          <svg width="56" height="22" viewBox="0 0 56 22" aria-hidden="true"><path d={wave[s.id] ?? wave.classic} stroke="currentColor" fill="none" stroke-width="2" /></svg>
          {s.label}
        </button>
      )}</For>
    </div>
  );
}

type ItemRow = Extract<MenuItem, { t: 'item' }>;
/** A group of a menu's plain rows as buttons, two to a row (update 30). Each does exactly what its row did. */
function BtnGrid(props: { items: ItemRow[]; danger?: boolean }) {
  return (
    <div class={['pcard-grid', { 'pcard-danger': !!props.danger, one: props.items.length === 1 }]}>
      <For each={props.items}>{it => (
        <button type="button" class={['pcard-gbtn', { on: !!it.checked, danger: !!it.danger }]} disabled={it.disabled} title={it.title ?? it.label}
          aria-pressed={it.checked == null ? undefined : it.checked ? 'true' : 'false'}
          onClick={() => { if (it.disabled) return; closeMenu(); it.act(); }}>
          <span class="pcard-gl">{it.label}</span><Show when={it.kbd}>{k => <small>{k()}</small>}</Show>
        </button>
      )}</For>
    </div>
  );
}
/**
 * A menu as a card (update 30: the clip, insert and ruler menus): the same items, but each run of
 * plain rows becomes a grid of buttons, the first row (when `primary`) one big button, and the
 * danger rows (Delete, Remove) go together at the bottom. Titles, colours, submenus (›), chips and
 * sections stay as they were, so every function still works the same way.
 */
export function cardMenu(items: MenuItem[], opts: { primary?: boolean } = {}): MenuItem[] {
  const out: MenuItem[] = [], danger: ItemRow[] = [];
  let run: ItemRow[] = [], first = !!opts.primary;
  const flush = () => { if (run.length) { const r = run; run = []; out.push({ t: 'el', el: () => <BtnGrid items={r} /> }); } };
  for (const it of items) {
    if (it.t === 'item') {
      if (it.danger) { danger.push(it); continue; }
      if (first) {
        first = false; flush();
        out.push({ t: 'el', el: () => (
          <button type="button" class="pcard-primary" disabled={it.disabled} title={it.title} onClick={() => { if (it.disabled) return; closeMenu(); it.act(); }}>
            {it.label}<Show when={it.kbd}>{k => <small>{k()}</small>}</Show>
          </button>
        ) });
        continue;
      }
      run.push(it);
      continue;
    }
    flush();
    if (it.t === 'sep') continue;
    out.push(it);
  }
  flush();
  if (danger.length) out.push({ t: 'el', el: () => <BtnGrid items={danger} danger /> });
  return out;
}

/** The add menu's search (update 30): every instrument, sound and plugin by name; a click adds it. */
export function AddSearch(props: { placeholder: string; none: string; entries: () => { label: string; sub: string; act: () => void }[] }) {
  const [q, setQ] = createSignal('');
  const hits = () => {
    const s = q().trim().toLowerCase();
    if (!s) return [];
    return props.entries().filter(e => (e.label + ' ' + e.sub).toLowerCase().includes(s)).slice(0, 12);
  };
  return (
    <div class="pcard-search">
      <label class="pcard-sbox">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M16 16l5 5 M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0z" /></svg>
        <input placeholder={props.placeholder} aria-label={props.placeholder} value={q()} onInput={e => setQ(e.currentTarget.value)}
          onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') { const h = hits()[0]; if (h) { closeMenu(); h.act(); } } }} />
      </label>
      <Show when={q().trim()}>
        <div class="pcard-hits">
          <For each={hits()} fallback={<span class="pcard-none">{props.none}</span>}>{h => (
            <button type="button" class="pcard-hit" onClick={() => { closeMenu(); h.act(); }}><span>{h.label}</span><small>{h.sub}</small></button>
          )}</For>
        </div>
      </Show>
    </div>
  );
}

export interface CardTile { icon: string; label: string; color: string; act: () => void; on?: boolean; disabled?: boolean; title?: string }
/** The head of a mixer insert's right-click card (template 22 · 1A): its number in its colour, its
 *  name and what is on it, then four quick buttons. A button closes the menu. */
export function InsertCardHead(props: { num: string; name: string; sub: string; color: string; tiles: CardTile[] }) {
  return (
    <div class="inscard" style={{ '--ic': props.color }}>
      <div class="inscard-hd"><span class="inscard-num">{props.num}</span><span class="inscard-tx"><b>{props.name}</b><small>{props.sub}</small></span></div>
      <div class="inscard-tiles">
        <For each={props.tiles}>{tl => (
          <button type="button" class={['inscard-tile', { on: !!tl.on }]} style={{ '--tc': tl.color }} disabled={tl.disabled} title={tl.title ?? tl.label} onClick={() => { closeMenu(); tl.act(); }}>
            <span class="inscard-ico"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={tl.icon} /></svg></span>
            <span>{tl.label}</span>
          </button>
        )}</For>
      </div>
    </div>
  );
}

/** A row of joined buttons inside a card menu (template "Insert A": Reset · Phase · Swap L/R). */
export function CardSegs(props: { items: { label: string; on?: boolean; title?: string; act: () => void }[] }) {
  return (
    <div class="cardsegs">
      <For each={props.items}>{it => (
        <button type="button" class={{ on: !!it.on }} title={it.title ?? it.label} onClick={() => { closeMenu(); it.act(); }}>{it.label}</button>
      )}</For>
    </div>
  );
}
