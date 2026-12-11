// "Feels like FL, not like a web page": the browser habits WebView2 keeps by default are switched
// off for the whole app (main window and detached windows alike). Only the browser's own default
// action is stopped — the app's handlers still see every key, wheel and click.
//   · no page zoom (Ctrl + wheel, Ctrl + / −), no reload (F5), print, find, caret browsing (F7),
//     view source, back / forward (Alt+←/→, mouse buttons 4 and 5 — they would reload the app)
//   · no middle-click autoscroll circle, no text selection or dragged image ghosts outside text boxes
//   · no browser right-click menu outside text boxes (the app opens its own)
const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
};

let on = false;
export function installNativeFeel() {
  if (on || typeof window === 'undefined') return;
  on = true;
  // page zoom with Ctrl + wheel (the app's own Ctrl + wheel handlers still run)
  window.addEventListener('wheel', e => { if (e.ctrlKey) e.preventDefault(); }, { passive: false, capture: true });
  window.addEventListener('keydown', e => {
    const k = e.key.toLowerCase(), m = e.ctrlKey || e.metaKey;
    const browserKey =
      e.key === 'F5' || e.key === 'F7' || e.key === 'F3' || e.key === 'BrowserBack' || e.key === 'BrowserForward' ||
      (m && ['p', 'f', 'g', 'u', 'j', '=', '+', '-', '0'].includes(k) && !typing(e.target)) ||
      (m && e.shiftKey && ['i', 'j', 'c'].includes(k)) ||
      (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !typing(e.target));
    if (browserKey) e.preventDefault();
  }, { capture: true });
  // mouse back / forward buttons navigate the webview (= reload the app); middle click autoscrolls
  const mouse = (e: MouseEvent) => {
    if (e.button === 3 || e.button === 4) e.preventDefault();
    if (e.button === 1 && !typing(e.target)) e.preventDefault();
  };
  window.addEventListener('mousedown', mouse, { capture: true });
  window.addEventListener('mouseup', mouse, { capture: true });
  window.addEventListener('auxclick', e => { if (e.button !== 0) e.preventDefault(); }, { capture: true });
  // no text selection or image / link dragging outside text boxes
  document.addEventListener('selectstart', e => { if (!typing(e.target) && !(e.target as HTMLElement | null)?.closest?.('[data-selectable], .notes, .panelerr')) e.preventDefault(); });
  document.addEventListener('dragstart', e => { const t = e.target as HTMLElement | null; if (t && (t.tagName === 'IMG' || t.tagName === 'A')) e.preventDefault(); });
  // the browser's own menu never shows; the app's menus open from their own handlers
  document.addEventListener('contextmenu', e => { if (!typing(e.target)) e.preventDefault(); });
  document.documentElement.classList.add('native-feel');
}
