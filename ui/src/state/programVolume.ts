import { createSignal } from '../lib/reactive';
import { be } from '../api/backend';
import { VOL_UNITY } from '../api/types';

/**
 * FL Studio's main volume (the toolbar knob): how loud the app plays — the song, pattern and sample
 * previews, the metronome — independent of the project's Master fader. A per-user setting, not
 * part of the project, not undone, not automated and not applied to exports.
 */
const [vol, setVol] = createSignal(VOL_UNITY);
export const programVolume = vol;

/** How long after the last change the value is written to the settings file. */
const SAVE_MS = 400;
let loaded = false;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

/** The main volume starts at its default (0 dB) when the app opens, never where a past session
 *  left it: a knob turned down last time would make every new project sound silent. */
export function loadProgramVolume() {
  if (loaded) return; loaded = true;
  resetProgramVolume();
}

/** Back to the default level (0 dB): on app start and whenever a project is opened or a new one made. */
export function resetProgramVolume() {
  try {
    if (vol() === VOL_UNITY) { void be().setProgramVolume(VOL_UNITY, true).catch(() => {}); return; }
    setProgramVolume(VOL_UNITY);
  } catch { setVol(VOL_UNITY); } // no backend yet (tests, very early start): the knob still shows 0 dB
}

/** Sets the main volume at once (a fader position, `VOL_UNITY` = 0 dB); saved shortly after it settles. */
export function setProgramVolume(v: number) {
  const c = Math.min(1, Math.max(0, Number.isFinite(v) ? v : VOL_UNITY));
  setVol(c);
  void be().setProgramVolume(c, false).catch(() => {});
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { void be().setProgramVolume(vol(), true).catch(() => {}); }, SAVE_MS);
}
