/**
 * FL's *Detached* windows: a panel in its own OS window runs this same UI with `?detached=<kind>`
 * in its address (or a window label `detached-<kind>`). `null` in the main window.
 */
export type DetachedKind = 'mixer';

function read(): DetachedKind | null {
  if (typeof window === 'undefined') return null;
  const q = new URLSearchParams(window.location.search).get('detached')
    ?? new URLSearchParams(window.location.hash.replace(/^#/, '')).get('detached');
  const label = (window as unknown as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } })
    .__TAURI_INTERNALS__?.metadata?.currentWindow?.label ?? '';
  const k = q ?? (label.startsWith('detached-') ? label.slice('detached-'.length) : null);
  return k === 'mixer' ? k : null;
}

export const DETACHED: DetachedKind | null = read();
