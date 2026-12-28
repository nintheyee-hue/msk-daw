// Following the playhead (FL's auto-scroll), one rule for the Playlist and the Piano roll. A scroll or a
// zoom by hand while it plays holds the view where you put it, so the two never pull against each other.
// If the playhead is in the view once it is still, following simply goes on. If you moved away from it,
// following is paused: the follow button says so, and it goes on when the playhead reaches your view, when
// you click follow (or press F), or at the next Play. The Piano roll keeps its place until one of the last
// two: its pattern loops, and the bar you zoomed into to edit must not page away on every round.
import { createSignal } from '../lib/reactive';
import { t } from '../lib/i18n';
import { say, setU, U } from './ui';

/** How long the view has to be still (a wheel's glide and the next notch are over by then). */
export const FOLLOW_SETTLE_MS = 500;

const holds = new Set<FollowHold>();
const [paused, setPaused] = createSignal(false);
/** A view stays away from the playhead although follow is on. */
export const followPaused = () => U.follow && paused();

export class FollowHold {
  /** When the view was last moved by hand; 0 = it follows. */
  private at = 0;
  private away = false;
  constructor(private readonly keep = false) {}
  /** The view was scrolled or zoomed by hand (called for every step of it). */
  moved(now = performance.now()) { if (U.follow && (U.playing || U.patPlaying)) this.at = now; }
  /** Each frame while playing: whether the view may follow now. `inView`: the playhead is in it. */
  follows(now: number, inView: boolean): boolean {
    if (!this.at) return true;
    if (now - this.at < FOLLOW_SETTLE_MS) return false;
    if (inView && !this.keep) { this.release(); return true; }
    if (!this.away) { this.away = true; holds.add(this); setPaused(true); say(t('a.pl.followPaused')); }
    return false;
  }
  release() {
    this.at = 0;
    if (this.away) { this.away = false; holds.delete(this); setPaused(holds.size > 0); }
  }
}

/** The follow button, F and the menu: a paused follow catches up with the playhead, else it goes on or off. */
export function toggleFollow() {
  if (followPaused()) { for (const h of [...holds]) h.release(); say(t('a.app.followOn')); return; }
  setU('follow', !U.follow);
  say(t(U.follow ? 'a.app.followOn' : 'a.app.followOff'));
}
