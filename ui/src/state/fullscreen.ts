// Full screen (F11, View menu, Settings → start in full screen). The desktop app asks the
// window (no taskbar, no frame); in a browser the page's own Fullscreen API stands in.
import { createSignal } from '../lib/reactive';
import { be } from '../api/backend';

const [isFullscreen, setIsFullscreen] = createSignal(false);
export { isFullscreen };

const docFull = () => typeof document !== 'undefined' && !!document.fullscreenElement;

async function read(): Promise<boolean> {
  const win = be().win;
  return win ? win.isFullscreen().catch(() => false) : docFull();
}

export async function setFullscreen(on: boolean) {
  const win = be().win;
  try {
    if (win) await win.setFullscreen(on);
    else if (on) await document.documentElement.requestFullscreen?.();
    else if (docFull()) await document.exitFullscreen();
  } catch { /* refused (a browser without a user gesture): the state below stays truthful */ }
  setIsFullscreen(await read());
}

export const toggleFullscreen = () => setFullscreen(!isFullscreen());

let watching = false;
/** Keep `isFullscreen` true to the window: the OS or the browser (its own Esc) can change it too. */
export function watchFullscreen() {
  if (watching) return;
  watching = true;
  const win = be().win;
  const upd = () => void read().then(setIsFullscreen);
  if (win) void win.onResized(upd);
  else if (typeof document !== 'undefined') document.addEventListener('fullscreenchange', upd);
  upd();
  // F11 from anywhere: a text field (it types nothing), an open dialog, a floating window. Its own
  // capturing listener, so no view's key handler can swallow it first.
  window.addEventListener('keydown', e => {
    if (e.key !== 'F11' || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) void toggleFullscreen();
  }, true);
  // Windows key in full screen: the full-screen window sits over the taskbar, so Start could not
  // show. Step out of full screen while the key is down (Start and the taskbar appear), and go
  // back to full screen when the window gets the focus again.
  let backToFull = false;
  window.addEventListener('keydown', e => {
    if (e.key !== 'Meta' && e.key !== 'OS') return;
    if (!isFullscreen() || backToFull) return;
    backToFull = true;
    void setFullscreen(false);
  }, true);
  // the key let go without Start taking the focus (a Win+key shortcut, or Start did not open): back at once
  window.addEventListener('keyup', e => {
    if ((e.key !== 'Meta' && e.key !== 'OS') || !backToFull) return;
    setTimeout(() => { if (backToFull && document.hasFocus()) { backToFull = false; void setFullscreen(true); } }, 500);
  }, true);
  window.addEventListener('focus', () => {
    if (!backToFull) return;
    backToFull = false;
    void setFullscreen(true);
  });
}
