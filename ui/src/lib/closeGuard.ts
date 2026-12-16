/**
 * The window's X (and Alt+F4, File → Exit). Closing first asks about unsaved changes and keeps
 * a draft of a never-saved song, but a close the app cannot finish must never lock the user
 * in: a project still opening, a draft that cannot be written (a full disk), or an engine
 * call that never answers left the window open, and every later X was ignored.
 *
 * - A second X while a close is still working, with no question on screen, closes.
 * - A second X soon after a close the app could not finish closes.
 * - A question the user is answering (Save / Discard / Cancel) is never overridden.
 */
export type GuardResult = boolean | 'stuck';

export interface CloseGuardOpts {
  /** true: close; false: the user chose to stay; 'stuck': the app could not finish. */
  guard: () => Promise<GuardResult>;
  /** A question about unsaved changes is on screen. */
  asking: () => boolean;
  /** Tells the user the next X closes anyway. */
  stuck: () => void;
  now?: () => number;
}

/** A second X this soon after a pending close (with no question shown) closes anyway. */
export const PENDING_MS = 1500;
/** A second X within this long of a close that could not finish closes anyway. */
export const STUCK_MS = 20_000;

export function closeGuard(o: CloseGuardOpts) {
  const now = o.now ?? (() => Date.now());
  let pending: number | null = null;
  let stuckAt = -Infinity;
  return async (destroy: () => Promise<void>) => {
    const t = now();
    if (pending != null) {
      if (!o.asking() && t - pending >= PENDING_MS) await destroy();
      return;
    }
    if (t - stuckAt < STUCK_MS) { await destroy(); return; }
    pending = t;
    let r: GuardResult;
    try { r = await o.guard(); } catch { r = 'stuck'; } finally { pending = null; }
    if (r === true) await destroy();
    else if (r === 'stuck') { stuckAt = now(); o.stuck(); }
  };
}

/** `p`, or 'timeout' when it has not settled within `ms`. */
export function within<T>(p: Promise<T>, ms: number): Promise<T | 'timeout'> {
  let id: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<'timeout'>(res => { id = setTimeout(() => res('timeout'), ms); })]).finally(() => clearTimeout(id));
}
