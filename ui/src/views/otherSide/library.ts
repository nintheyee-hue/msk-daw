// The sound library for the other side: every installed kit and added folder, listed once per app
// run, and its files queued for the engine's analysis (cached on disk, so a second run is quick).
// The entrance starts this while it plays, so the sky is ready when you get to Constellation.
import { createSignal } from '../../lib/reactive';
import { be } from '../../api/backend';
import type { LibFile } from '../../api/types';
import { requestInfo } from '../../state/sampleInfo';

/** Most files shown as stars: past this the sky is noise, and the analysis queue too long. */
export const MAX_STARS = 6000;
const CHUNK = 400;

export type LibState = 'idle' | 'loading' | 'ready' | 'error';
const [files, setFiles] = createSignal<LibFile[]>([]);
const [state, setState] = createSignal<LibState>('idle');
const [cut, setCut] = createSignal(false);
export const libFiles = files;
export const libState = state;
/** Whether the library had more files than MAX_STARS (or a folder was cut off at the walk's cap). */
export const libCut = cut;

let loading: Promise<void> | null = null;
/** Lists the library and asks for its analysis; once per run (`again` lists it afresh). */
export function loadLibrary(again = false): Promise<void> {
  if (loading && !again) return loading;
  setState('loading');
  loading = (async () => {
    try {
      const list = await be().libraryList();
      const qs = [...list.kits.filter(k => k.installed).map(k => ({ kit: k.id })), ...list.folders.map(folder => ({ folder }))];
      const seen = new Set<string>(), all: LibFile[] = [];
      let truncated = false;
      for (const q of qs) {
        const r = await be().libraryFiles(q).catch(() => null);
        if (!r) continue;
        truncated ||= r.truncated;
        for (const f of r.files) if (!seen.has(f.path)) { seen.add(f.path); all.push(f); }
      }
      const shown = all.slice(0, MAX_STARS);
      setCut(truncated || all.length > MAX_STARS);
      setFiles(shown);
      setState('ready');
      for (let i = 0; i < shown.length; i += CHUNK) void requestInfo(shown.slice(i, i + CHUNK).map(f => f.path));
    } catch {
      setState('error');
      loading = null;
    }
  })();
  return loading;
}
