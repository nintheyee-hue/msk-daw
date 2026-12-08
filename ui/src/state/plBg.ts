// The Playlist's custom background picture (MSK, View → Playlist background): a per-user setting kept
// in this computer's browser storage, scaled down before it is saved so it stays small.
import { createSignal } from '../lib/reactive';
import { theme } from '../ui/theme';

const KEY = 'msk.plBg';
const MAX_W = 2560;

function load(): string | null {
  try { return localStorage.getItem(KEY); } catch { return null; }
}

const [plBg, setBg] = createSignal<string | null>(load());
export { plBg };

function apply(url: string | null) {
  try { if (url) localStorage.setItem(KEY, url); else localStorage.removeItem(KEY); } catch { /* storage full or blocked: kept for this session only */ }
  setBg(url);
  theme.epoch++; // the lanes repaint see-through (or solid again)
}

/** Opens a picture and makes it the Playlist's background. Resolves to false when nothing was picked or it could not be read. */
export function choosePlBg(): Promise<boolean> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp,image/gif';
    input.onchange = () => {
      const f = input.files?.[0];
      if (!f) return resolve(false);
      const img = new Image();
      const src = URL.createObjectURL(f);
      img.onload = () => {
        const k = Math.min(1, MAX_W / img.naturalWidth);
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.naturalWidth * k));
        c.height = Math.max(1, Math.round(img.naturalHeight * k));
        c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(src);
        apply(c.toDataURL('image/jpeg', 0.86));
        resolve(true);
      };
      img.onerror = () => { URL.revokeObjectURL(src); resolve(false); };
      img.src = src;
    };
    input.click();
  });
}

/** Back to the plain grid. */
export function clearPlBg() { apply(null); }
