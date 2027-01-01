// Auto-tune away from the page, so nothing on the screen waits for it.
import { pitches, tune } from './tune.js';
import { int16 } from './files.js';

const known = new Map(); // the pitches of a recording, so turning a knob is quick

onmessage = ({ data: { id, src, audio, how } }) => {
  try {
    const list = [audio.pcm, audio.right].filter(Boolean).map((pcm) => Float32Array.from(pcm, (v) => v / 32768));
    if (!known.has(src)) known.set(src, pitches(list[0], audio.sr));
    const [pcm, right] = tune(list, audio.sr, how, known.get(src)).map(int16);
    postMessage({ id, audio: { pcm, sr: audio.sr, ...(right ? { right } : {}) } }, [pcm.buffer, right?.buffer].filter(Boolean));
  } catch (e) { postMessage({ id, error: String(e?.message ?? e) }); }
};
