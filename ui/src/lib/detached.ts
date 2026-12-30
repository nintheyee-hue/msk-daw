/**
 * FL's *Detached* windows: a panel in its own OS window runs this same UI with `?detached=<kind>`
 * in its address (or a window label `detached-<kind>`). `null` in the main window.
 */
import type { ChoiceMsg } from './sharedChoice';

export type DetachedKind = 'mixer' | 'roll' | 'rack' | 'playlist' | 'vault' | 'chan' | 'editor';
const KINDS: readonly DetachedKind[] = ['mixer', 'roll', 'rack', 'playlist', 'vault', 'chan', 'editor'];

function label(): string {
  return (window as unknown as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } })
    .__TAURI_INTERNALS__?.metadata?.currentWindow?.label ?? '';
}
function param(name: string): string | null {
  // a window without an address (a test's stand-in) is the main window
  const at = window.location;
  if (!at) return null;
  return new URLSearchParams(at.search).get(name)
    ?? new URLSearchParams(at.hash.replace(/^#/, '')).get(name);
}
/** The window label `detached-<kind>[-<arg>]`, when the address lost its query. */
function fromLabel(): { kind: string; arg: string | null } | null {
  const l = label();
  if (!l.startsWith('detached-')) return null;
  const rest = l.slice('detached-'.length), i = rest.indexOf('-');
  return i < 0 ? { kind: rest, arg: null } : { kind: rest.slice(0, i), arg: rest.slice(i + 1) };
}

function read(): DetachedKind | null {
  if (typeof window === 'undefined') return null;
  const k = param('detached') ?? fromLabel()?.kind ?? null;
  return KINDS.includes(k as DetachedKind) ? (k as DetachedKind) : null;
}

export const DETACHED: DetachedKind | null = read();
/** What a channel / sample-editor window shows: `"12"` (a channel) or `"clip-12"` / `"channel-12"` (the sample editor). */
export const DETACHED_ARG: string | null = typeof window === 'undefined' || !DETACHED ? null : param('arg') ?? fromLabel()?.arg ?? null;

export const DETACHED_TITLE: Record<DetachedKind, string> = {
  mixer: 'Infinite Audios — Mixer', roll: 'Infinite Audios — Piano roll', rack: 'Infinite Audios — Channel rack',
  playlist: 'Infinite Audios — Playlist', vault: 'Infinite Audios — Sound Vault', chan: 'Infinite Audios — Channel', editor: 'Infinite Audios — Sample editor',
};

/** Where a window of its own goes, in physical screen pixels (its frame's top left, its page's size). */
export interface ScreenPlace { x: number; y: number; w: number; h: number }

/** Messages between the main window and its detached windows (same origin: one BroadcastChannel). */
export type WinMsg =
  | ChoiceMsg
  | { t: 'back'; kind: DetachedKind }
  /** A detached window opened (it asks for the others' choices), or closed. */
  | { t: 'hello'; kind: DetachedKind }
  | { t: 'gone'; kind: DetachedKind }
  /** The main window asks a detached one to close (F9 again), or to say that it is there. */
  | { t: 'close'; kind: DetachedKind }
  | { t: 'who' }
  /** A key pressed in a detached window that belongs to the whole app (the typing keyboard, F6, record). */
  | { t: 'key'; code: string; key: string; down: boolean; shift: boolean; ctrl: boolean; alt: boolean }
  /** The effects whose windows are open in a detached window: the engine analyses them for their pictures. */
  | { t: 'watch'; kind: DetachedKind; ids: number[] }
  /** A detached window asks the main one to open what it cannot show itself (Piano roll, sample / pitch editor). */
  | { t: 'open'; what: 'roll'; ch?: number | string | null }
  | { t: 'open'; what: 'editor'; target: unknown }
  | { t: 'open'; what: 'pitch'; clip: number | string; melody?: unknown }
  /** A Sound Vault drag is outside the window it started in, at physical screen pixel `sx, sy`
   *  (`item`: what is dragged, see Browser.tsx; null = the drag ended or came back). */
  | { t: 'dragover'; sx: number; sy: number; name: string; color: string; item: unknown }
  /** That drag was let go there: the window under the point lands it. */
  | { t: 'drop'; id: string; sx: number; sy: number; alt: boolean; item: unknown }
  /** A detached window lies under drop `id`: the main window (below it) leaves the drop alone. */
  | { t: 'dropTaken'; id: string };

/** Where this window's page sits on screen, in physical pixels, and how many physical pixels one
 *  page pixel is (display scaling and UI zoom together). Read once per drag, not per move. */
export interface PageGeom { x: number; y: number; k: number }
export async function pageGeom(): Promise<PageGeom> {
  try {
    const m = await import('@tauri-apps/api/window'), w = m.getCurrentWindow();
    const [pos, size] = await Promise.all([w.innerPosition(), w.innerSize()]);
    return { x: pos.x, y: pos.y, k: window.innerWidth > 0 ? size.width / window.innerWidth : 1 };
  } catch {
    // a browser tab (the in-browser build): the frame around the page is estimated
    const k = window.devicePixelRatio || 1;
    return { x: (window.screenX + (window.outerWidth - window.innerWidth) / 2) * k, y: (window.screenY + window.outerHeight - window.innerHeight) * k, k };
  }
}
/** Page point `x, y` (it may lie outside the page during a drag) in physical screen pixels. */
export const toScreen = (g: PageGeom, x: number, y: number) => ({ sx: g.x + x * g.k, sy: g.y + y * g.k });
/** Physical screen point `sx, sy` on this page, or null when it is outside it. */
export function toPage(g: PageGeom, sx: number, sy: number): { x: number; y: number } | null {
  const x = (sx - g.x) / g.k, y = (sy - g.y) / g.k;
  return x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight ? { x, y } : null;
}

/** In a detached window that does not show `kind` itself: pass the request on to the main window. */
export function forwardToMain(kind: DetachedKind, m: WinMsg): boolean {
  if (!DETACHED || DETACHED === kind || (kind === 'editor' && DETACHED === 'chan')) return false;
  postWin(m);
  return true;
}

let bus: BroadcastChannel | null = null;
try { bus = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('infinite-windows') : null; } catch { bus = null; }

export function postWin(m: WinMsg) { try { bus?.postMessage(m); } catch { /* the other windows are gone */ } }
export function onWin(fn: (m: WinMsg) => void) { bus?.addEventListener('message', e => { try { fn(e.data as WinMsg); } catch (err) { console.error('[wave] window message', err); } }); }

/** Close this (detached) OS window. */
export async function closeThisWindow() {
  try { const m = await import('@tauri-apps/api/window'); await m.getCurrentWindow().destroy(); }
  catch { window.close(); }
}
