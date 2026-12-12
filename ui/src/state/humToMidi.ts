import { openAudioMidi } from './audioMidi';
import { S } from './store';
import { say, U } from './ui';

/** Infinite: Hum to MIDI — hum or sing a melody (record it), then this turns the selected audio clip, or
 *  the newest recording, into notes in a pattern (the Convert to MIDI dialog, which shows the notes first).
 *  Its button sits with the Piano roll's tools (template 22 · 4A). */
export function humToMidi() {
  const audio = S.project.clips.filter(c => c.kind === 'audio' && !(c.ref in S.missing));
  const pick = audio.find(c => U.sel.includes(c.id)) ?? audio.reduce<typeof audio[number] | undefined>((a, c) => (!a || c.id > a.id ? c : a), undefined);
  if (!pick) { say('Hum to MIDI: press record, hum or sing your melody, stop — then press this again'); return; }
  openAudioMidi(pick.id);
}
