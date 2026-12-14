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

/** How the picture sits behind the Playlist (board 1's panel): fade, blur, fill or fit, and whether it stays while recording. */
export type PlBgLook = { fade: number; blur: number; fit: 'fill' | 'fit'; keepRec: boolean };
// v2: brighter defaults (the picture was too faded to stand out); older saved looks start fresh
const LOOK_KEY = 'inf.plBgLook2';
const LOOK_DEFAULT: PlBgLook = { fade: 0.1, blur: 0, fit: 'fill', keepRec: true };
/** Blur steps: Off, Low, Medium, High (px). */
export const PLBG_BLUR = [0, 2, 6, 12] as const;

function loadLook(): PlBgLook {
  try {
    const v = JSON.parse(localStorage.getItem(LOOK_KEY) ?? 'null') as Partial<PlBgLook> | null;
    const fade = typeof v?.fade === 'number' && Number.isFinite(v.fade) ? Math.min(0.9, Math.max(0, v.fade)) : LOOK_DEFAULT.fade;
    const blur = typeof v?.blur === 'number' ? Math.min(PLBG_BLUR.length - 1, Math.max(0, Math.round(v.blur))) : LOOK_DEFAULT.blur;
    return { fade, blur, fit: v?.fit === 'fit' ? 'fit' : 'fill', keepRec: v?.keepRec !== false };
  } catch { return { ...LOOK_DEFAULT }; }
}
const [plBgLook, setLook] = createSignal<PlBgLook>(loadLook());
export { plBgLook };

export function setPlBgLook(patch: Partial<PlBgLook>) {
  const next = { ...plBgLook(), ...patch };
  try { localStorage.setItem(LOOK_KEY, JSON.stringify(next)); } catch { /* private window */ }
  setLook(next);
}

// While a take records with "Keep while recording" off, the picture steps aside (the Playlist sets this).
const [recording, setRecording] = createSignal(false);
export function setPlBgRecording(on: boolean) {
  if (on === recording()) return;
  setRecording(on);
  theme.epoch++; // the lanes repaint solid (or see-through again)
}
/** Is the picture on screen now? */
export const plBgShown = () => !!plBg() && (plBgLook().keepRec || !recording());
