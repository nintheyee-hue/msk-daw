/**
 * FL's *Detached* windows: a panel in its own OS window runs this same UI with `?detached=<kind>`
 * in its address (or a window label `detached-<kind>`). `null` in the main window.
 */
export type DetachedKind = 'mixer' | 'roll' | 'rack';
const KINDS: readonly DetachedKind[] = ['mixer', 'roll', 'rack'];

function read(): DetachedKind | null {
  if (typeof window === 'undefined') return null;
  const q = new URLSearchParams(window.location.search).get('detached')
    ?? new URLSearchParams(window.location.hash.replace(/^#/, '')).get('detached');
  const label = (window as unknown as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } })
    .__TAURI_INTERNALS__?.metadata?.currentWindow?.label ?? '';
  const k = q ?? (label.startsWith('detached-') ? label.slice('detached-'.length) : null);
  return KINDS.includes(k as DetachedKind) ? (k as DetachedKind) : null;
}

export const DETACHED: DetachedKind | null = read();

export const DETACHED_TITLE: Record<DetachedKind, string> = {
  mixer: 'Infinite Audios — Mixer', roll: 'Infinite Audios — Piano roll', rack: 'Infinite Audios — Channel rack',
};

/** Messages between the main window and its detached windows (same origin: one BroadcastChannel). */
export type WinMsg =
  | { t: 'sel'; pat: number | string | null; selCh: number | string | null }
  | { t: 'back'; kind: DetachedKind }
  | { t: 'hello' };

let bus: BroadcastChannel | null = null;
try { bus = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('infinite-windows') : null; } catch { bus = null; }

export function postWin(m: WinMsg) { try { bus?.postMessage(m); } catch { /* the other windows are gone */ } }
export function onWin(fn: (m: WinMsg) => void) { bus?.addEventListener('message', e => { try { fn(e.data as WinMsg); } catch (err) { console.error('[wave] window message', err); } }); }

/** Close this (detached) OS window. */
export async function closeThisWindow() {
  try { const m = await import('@tauri-apps/api/window'); await m.getCurrentWindow().destroy(); }
  catch { window.close(); }
}
