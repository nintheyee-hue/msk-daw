/**
 * FL's *Detached* windows: a panel in its own OS window runs this same UI with `?detached=<kind>`
 * in its address (or a window label `detached-<kind>`). `null` in the main window.
 */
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

/** Messages between the main window and its detached windows (same origin: one BroadcastChannel). */
export type WinMsg =
  | { t: 'sel'; pat: number | string | null; selCh: number | string | null }
  | { t: 'back'; kind: DetachedKind }
  | { t: 'hello' }
  /** A detached window asks the main one to open what it cannot show itself (Piano roll, sample / pitch editor). */
  | { t: 'open'; what: 'roll'; ch?: number | string | null }
  | { t: 'open'; what: 'editor'; target: unknown }
  | { t: 'open'; what: 'pitch'; clip: number | string; melody?: unknown };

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
