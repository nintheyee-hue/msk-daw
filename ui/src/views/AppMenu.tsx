// The menu behind the ∞: the four menus as big words on the left, what is in the one you are on beside
// it. Project opens on the last songs, each with its picture; the rest of its commands are one word away.
import { createMemo, For, Show } from 'solid-js';
import { createSignal, onCleanup, onMount } from '../lib/reactive';
import { samePath } from '../lib/paths';
import { songAge } from '../lib/songAge';
import { t, type TranslationKey } from '../lib/i18n';
import * as A from '../state/actions';
import { recent, recentLabels, refreshRecent } from '../state/recent';
import { readThumbs, THUMB_BARS, thumbOf } from '../state/songThumbs';
import { S } from '../state/store';
import { closeMenu, U, type MenuItem } from '../state/ui';
import { Icon } from '../ui/icons';

export type AppMenus = [TranslationKey, () => MenuItem[]][];
type Item = Extract<MenuItem, { t: 'item' }>;
type Sub = Extract<MenuItem, { t: 'sub' }>;
type Row = Item | Sub;

/** Under each word, what is behind it. */
const SAYS: Partial<Record<string, string>> = { 'a.mn.file': 'new, open, save, export', 'a.mn.view': 'sound card, plugins, screens', 'a.mn.edit': 'undo, clips, tools', 'a.mn.help': 'help and shortcuts' };
/** The songs shown with their picture. */
const SHOWN = 4;
/** The pointer has to rest on a word this long before its page opens: crossing one on the way does nothing. */
const REST_MS = 90;

/** A list of a menu in groups: what stands under each small heading. */
export function groupsOf(items: MenuItem[]): { head: string; rows: Row[] }[] {
  const out: { head: string; rows: Row[] }[] = [];
  for (const it of items) {
    if (it.t === 'sec') out.push({ head: it.label, rows: [] });
    else if (it.t === 'sep') out.push({ head: '', rows: [] });
    else if (it.t === 'item' || it.t === 'sub') { if (!out.length) out.push({ head: '', rows: [] }); out[out.length - 1].rows.push(it); }
  }
  return out.filter(g => g.rows.length);
}

/** A song's picture: bars of one path, so a list of them is a handful of elements. */
function Thumb(props: { v: Float32Array | null }) {
  const d = () => { const v = props.v; if (!v) return 'M0 20H480'; let s = ''; for (let i = 0; i < v.length; i++) { const h = Math.max(1, v[i] * 19); s += `M${i * 4 + 1.5} ${(20 - h).toFixed(1)}V${(20 + h).toFixed(1)}`; } return s; };
  return <svg class="amthumb" viewBox={`0 0 ${THUMB_BARS * 4} 40`} preserveAspectRatio="none" aria-hidden="true"><path d={d()} fill="none" stroke="currentColor" stroke-width={props.v ? 1.8 : 1} /></svg>;
}

export function AppMenu(props: { menus: AppMenus; allRecent: () => MenuItem[]; developer: () => void }) {
  let el!: HTMLDivElement, rest = 0;
  const [on, setOn] = createSignal(0);
  /** The pages opened inside the one on the right (a submenu, "more"), the last one showing. */
  const [deep, setDeep] = createSignal<{ label: string; items: MenuItem[] }[]>([]);
  const go = (i: number) => { clearTimeout(rest); if (i !== on() || deep().length) { setOn(i); setDeep([]); } };
  onCleanup(() => clearTimeout(rest));
  const menu = createMemo(() => props.menus[on()][1]());
  const songs = createMemo(() => { const all = recent(), names = recentLabels(all); return all.map((r, i) => ({ r, name: names[i] })).filter(x => x.r.exists).slice(0, SHOWN); });
  onMount(() => {
    const had = document.activeElement as HTMLElement | null;
    el.querySelector<HTMLElement>('.amword')?.focus({ preventScroll: true });
    onCleanup(() => { if (had?.isConnected && had !== document.body) had.focus({ preventScroll: true }); });
    void refreshRecent().then(() => readThumbs(recent().filter(r => r.exists).slice(0, SHOWN)));
  });
  const run = (it: Item) => { if (it.disabled) return; closeMenu(); it.act(); };
  /** One of Project's own commands, for the row of words at the top: found by its label, so it is the same command. */
  const quick = (label: TranslationKey) => menu().find((x): x is Item => x.t === 'item' && x.label === t(label));
  const QUICK: [string, TranslationKey][] = [['new', 'a.mn.new'], ['open', 'a.mb.open'], ['save', 'a.mn.save'], ['save as', 'a.mn.saveAs'], ['export', 'a.mb.export']];

  const key = (e: KeyboardEvent) => {
    const at = document.activeElement as HTMLElement | null, left = !!at?.closest('.amwords');
    const list = [...el.querySelectorAll<HTMLElement>(left ? '.amword' : '.ampage button:not([disabled])')];
    const i = list.indexOf(at as HTMLElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const n = list[(i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length];
      n?.focus(); n?.scrollIntoView?.({ block: 'nearest' });
      const w = Number(n?.dataset.menu); if (left && Number.isInteger(w)) go(w);
    } else if (e.key === 'ArrowRight') {
      if (left) el.querySelector<HTMLElement>('.ampage button:not([disabled])')?.focus();
      else if (at?.classList.contains('amsub')) at.click(); else return;
    } else if (e.key === 'ArrowLeft') {
      if (left) return;
      if (deep().length) back(); else el.querySelector<HTMLElement>('.amword.on')?.focus();
    } else return;
    e.preventDefault(); e.stopPropagation();
  };
  const focusPage = () => queueMicrotask(() => el.querySelector<HTMLElement>('.ampage button:not([disabled])')?.focus());
  const back = () => { setDeep(d => d.slice(0, -1)); focusPage(); };
  const enter = (label: string, items: MenuItem[]) => { setDeep(d => [...d, { label, items }]); focusPage(); };

  const rows = (items: MenuItem[]) => (
    <div class={['amlist', { two: groupsOf(items).length > 1 && items.length > 8 }]}>
      <For each={groupsOf(items)}>{g => (
        <section>
          <Show when={g.head}><h5>{g.head}</h5></Show>
          <For each={g.rows}>{it => (
            <Show when={it.t === 'item' && it} fallback={
              <button class="amrow amsub" onClick={() => enter(it.label, (it as Sub).items)}><span>{it.label}</span><Icon d="M9 6l6 6-6 6" size={12} sw={1.8} /></button>
            }>{i => (
              <button class={['amrow', { on: !!i().checked, danger: !!i().danger }]} role={i().checked != null ? 'menuitemcheckbox' : 'menuitem'} aria-checked={i().checked == null ? undefined : i().checked ? 'true' : 'false'}
                disabled={!!i().disabled} title={i().title ?? i().label} onClick={() => run(i())}><span>{i().label}</span><Show when={i().kbd}><kbd>{i().kbd}</kbd></Show></button>
            )}</Show>
          )}</For>
        </section>
      )}</For>
    </div>
  );
  return (
    <div ref={el} class="appmenu2in" onKeyDown={key}>
      <div class="amwords">
        <For each={props.menus}>{([k], i) => (
          <button class={['amword', { on: on() === i() }]} data-menu={i()} aria-haspopup="menu" aria-expanded={on() === i() ? 'true' : 'false'}
            onClick={() => go(i())} onPointerEnter={e => { if (e.pointerType !== 'mouse') return; clearTimeout(rest); rest = window.setTimeout(() => go(i()), REST_MS); }} onPointerLeave={() => clearTimeout(rest)}>
            <b>{t(k)}</b><small>{SAYS[k]}</small>
          </button>
        )}</For>
        <button class="amword amdev" onClick={() => { closeMenu(); props.developer(); }}>developer</button>
      </div>
      <div class="ampage" role="menu">
        <Show when={deep().length} fallback={
          <Show when={on() === 0} fallback={rows(menu())}>
            <div class="amquick">
              <For each={QUICK}>{([word, k]) => (
                <Show when={quick(k)}>{it => <button disabled={!!it().disabled} title={it().title ?? (it().kbd ? it().label + ' · ' + it().kbd : it().label)} onClick={() => run(it())}>{word}</button>}</Show>
              )}</For>
              <button class="ammore" onClick={() => enter(t('a.mn.file'), menu())}>more</button>
            </div>
            <Show when={songs().length} fallback={<p class="amnone">Songs you save show up here.</p>}>
              <h5>pick up where you left off</h5>
              <For each={songs()}>{(x, i) => (
                <button class={['amsong', { on: samePath(x.r.path, S.path) || (!S.path && i() === 0) }]} title={x.r.path} disabled={U.openingProject} onClick={() => { closeMenu(); if (!samePath(x.r.path, S.path)) void A.projectOpen(x.r.path); }}>
                  <span class="amname">{x.name}</span><time>{samePath(x.r.path, S.path) ? 'open now' : songAge(x.r.savedMs ?? 0)}</time>
                  <Thumb v={thumbOf(x.r)} />
                </button>
              )}</For>
            </Show>
            <button class="ammore amall" onClick={() => enter(t('a.mb.recent'), props.allRecent())}>all recent songs</button>
          </Show>
        }>
          <button class="amback" onClick={back}><Icon d="M15 6l-6 6 6 6" size={13} sw={1.8} />{deep()[deep().length - 1].label}</button>
          {rows(deep()[deep().length - 1].items)}
        </Show>
      </div>
    </div>
  );
}
