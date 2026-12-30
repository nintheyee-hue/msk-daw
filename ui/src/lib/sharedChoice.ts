// What is picked (pattern, channel, mixer insert) is the same in every window of the app. Each window
// tells the others what the user picked in it. Two picks can cross on the way, so each carries the time
// it was made: the newest one wins everywhere, and what a window heard it never sends back. (Without
// that, two windows that crossed once answered each other for ever and froze.)

type Ref = number | string | null;
export interface Choice { pat: Ref; selCh: Ref; ins?: Ref }
export type ChoiceMsg = Choice & { t: 'sel'; at: number; by: number };

export interface ChoiceWindow {
  read(): Choice;
  /** Picks what of `c` exists in this window (null: leave it) and returns what is picked after that. */
  write(c: Choice): Choice;
  post(m: ChoiceMsg): void;
  /** A window that opened beside others: it takes their choice before it tells its own. */
  guest?: boolean;
  now?: () => number;
}

/** A change this soon after one was heard is this window settling on it, not the user (ms). */
const SETTLE = 40;
const key = (c: Choice) => `${c.pat}/${c.selCh}/${c.ins}`;

export class SharedChoice {
  /** When the choice this window holds was made, and which window made it. */
  private at = 0;
  private by = 0;
  private heard = -Infinity;
  /** The choice as the others know it from or through this window. */
  private known = '';
  /** The pattern or channel that was heard of before it had reached this window. */
  private late: Choice | null = null;
  private readonly me = Math.random();
  private readonly now: () => number;

  constructor(private readonly win: ChoiceWindow) { this.now = win.now ?? Date.now; }

  /** The choice held here, to every other window. */
  tell(asked = false) {
    const c = this.win.read();
    // answering a window that asks is no new pick: it keeps its time
    if (!asked || !this.at) { this.at = Math.max(this.now(), this.at + 1); this.by = this.me; }
    this.known = key(c); this.late = null;
    this.win.post({ t: 'sel', ...c, at: this.at, by: this.by });
  }

  /** Something was picked here (by the user, or by this window taking over what it heard). */
  changed() {
    if (this.settle()) return;
    if (key(this.win.read()) === this.known || (this.win.guest && !this.at)) return;
    if (this.now() - this.heard < SETTLE) { this.known = key(this.win.read()); return; }
    this.tell();
  }

  hear(m: ChoiceMsg) {
    if (m.at < this.at || (m.at === this.at && m.by <= this.by)) return;
    this.at = m.at; this.by = m.by; this.heard = this.now();
    this.take(m);
  }

  /** The project changed: what was heard of too early may be here now. True when it was taken over. */
  settle(): boolean {
    const c = this.late, heard = this.heard;
    if (!c) return false;
    this.late = null; this.heard = this.now();
    const was = this.win.read(), got = this.win.write(c);
    const came = (a: Ref, b: Ref, want: Ref) => want != null && a !== want && b === want;
    if (!came(was.pat, got.pat, c.pat) && !came(was.selCh, got.selCh, c.selCh)) { this.late = c; this.heard = heard; return false; }
    this.known = key(got); this.late = missing(c, got);
    return true;
  }

  private take(c: Choice) {
    this.late = null;
    const got = this.win.write(c);
    this.known = key(got); this.late = missing(c, got);
  }
}

function missing(want: Choice, got: Choice): Choice | null {
  const no = (a: Ref, b: Ref) => (a != null && a !== b ? a : null);
  const pat = no(want.pat, got.pat), selCh = no(want.selCh, got.selCh);
  return pat == null && selCh == null ? null : { pat, selCh };
}
