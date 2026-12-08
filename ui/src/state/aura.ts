// The MSK aura (View → MSK aura): the start-up screen's glow kept over the whole studio — a slow
// teal and violet nebula, a glowing edge and a little film grain, drawn by #msk-aura in index.html
// (pointer-events: none, so it never takes a click). Kept on this computer; on by default.
import { createSignal } from '../lib/reactive';

const KEY = 'msk.aura';

function load(): boolean {
  try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; }
}

const [aura, setAuraSig] = createSignal(load());
export { aura };

function apply(on: boolean) { document.documentElement.classList.toggle('noaura', !on); }
apply(aura());

export function setAura(on: boolean) {
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* blocked storage: this session only */ }
  setAuraSig(on);
  apply(on);
}
