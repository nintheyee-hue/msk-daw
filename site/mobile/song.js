// The song itself: what a phone song is made of, how it turns into notes, and how it becomes a
// desktop project. No browser APIs here, so all of it is tested in ui/src/mobile/.
import { CHOICES, SOUNDS } from './sounds.js';
import { desktopFx, repairFx } from './effects.js';

export const LANES = [
  { id: 'kick', name: 'Kick', color: '#e5675f', db: -3 },
  { id: 'snare', name: 'Snare', color: '#7aa7ff', db: -6 },
  { id: 'clap', name: 'Clap', color: '#58b5c9', db: -9 },
  { id: 'hat', name: 'Hat', color: '#6fc7a4', db: -14, cut: 1 },
  { id: 'open', name: 'Open hat', color: '#a9c566', db: -16, cut: 1 },
  { id: 'bass', name: '808', color: '#e7b45a', db: -5, cut: 2, base: 36, mono: true },
  { id: 'keys', name: 'Keys', color: '#c38bff', db: -13, base: 60 },
  { id: 'lead', name: 'Lead', color: '#f08fb0', db: -13, base: 72, mono: true },
];
/** The tracks a beat is made of. The drums are one track with five sounds. */
export const GROUPS = [
  { id: 'drums', name: 'Drums', color: '#e5675f', lanes: [0, 1, 2, 3, 4] },
  { id: 'bass', name: '808', color: '#e7b45a', lanes: [5] },
  { id: 'keys', name: 'Keys', color: '#c38bff', lanes: [6] },
  { id: 'lead', name: 'Lead', color: '#f08fb0', lanes: [7] },
];
export const groupOf = (lane) => GROUPS.findIndex((g) => g.lanes.includes(lane));
export const VOICE_COLOR = '#7eaedc';
export const AUDIO_COLOR = '#8cc9a6';
export const MAX_VOICES = 16;
export const STEPS = 32; // a beat is two bars of sixteenths
export const BEATS = ['A', 'B', 'C', 'D'];
export const BAR_CHOICES = [1, 2, 4, 8, 12, 16];
export const PART_NAMES = ['Intro', 'Verse', 'Hook', 'Bridge', 'Break', 'Outro'];
export const MAX_PARTS = 24;
export const DB_MIN = -48;
export const DB_MAX = 6;
export const KEY_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/** The black keys go by two names. A list to choose from shows both. */
export const KEY_CHOICES = ['C', 'C# / Db', 'D', 'D# / Eb', 'E', 'F', 'F# / Gb', 'G', 'G# / Ab', 'A', 'A# / Bb', 'B'];
/** A key as musicians write it: Eb major, C# minor. */
export const keyText = (key, scale) => (scale === 'every' ? 'every note' : `${({ major: { 1: 'Db', 3: 'Eb', 8: 'Ab', 10: 'Bb' }, minor: { 3: 'Eb', 10: 'Bb' } })[scale]?.[key] ?? KEY_NAMES[key]} ${scale}`);
const SCALES = { minor: [0, 2, 3, 5, 7, 8, 10], major: [0, 2, 4, 5, 7, 9, 11] };
/** How long a held note rings after its end, in seconds. */
export const RELEASE = 0.12;

export const VOICES = {
  dry: { name: 'Plain', about: 'Just your mic' },
  clean: { name: 'Clean', about: 'Clear and even', cut: 90, bands: [['peak', 300, -2.5, 1], ['highshelf', 7000, 3, 0.7]], comp: [-22, 3.5], verb: 8, size: 0.8 },
  warm: { name: 'Warm', about: 'Close and full', cut: 70, bands: [['lowshelf', 180, 2.5, 0.7], ['highshelf', 9000, -2, 0.7]], comp: [-24, 3], verb: 6, size: 0.7 },
  phone: { name: 'Phone', about: 'Thin, like a call', cut: 450, high: 3300, bands: [['peak', 1500, 6, 1]], comp: [-26, 6], verb: 0, size: 0.5 },
  hall: { name: 'Big room', about: 'Far away and wide', cut: 120, bands: [['highshelf', 6000, 2, 0.7]], comp: [-22, 3], verb: 34, size: 3 },
};

const steps = (text) => [...text.replaceAll(' ', '')].flatMap((c, s) => (c === '.' ? [] : [{ s, l: 1, d: 0 }]));
/** `step.length.degree` triples: "0.4.0 8.2.3". */
const tune = (text) => text.split(' ').filter(Boolean).map((n) => { const [s, l, d] = n.split('.').map(Number); return { s, l, d }; });
const chords = (text) => tune(text).map((n) => ({ ...n, c: 1 }));

export const KITS = [
  { id: 'trap', name: 'Trap', bpm: 140, key: 5, scale: 'minor', swing: 0,
    use: ['own-kick-heavy', 'own-snare-snap', 'own-clap-tight', 'own-hat-tick', 'own-open-short', 'own-808-long', 'fm-piano', 'kalimba'],
    beat: [steps('x.....x...x..... x..x......x.....'), steps('........x....... ........x.......'), steps('........x....... ........x.....x.'), steps('x.x.x.xxx.x.x.x. x.xxx.x.x.x.xxxx'), steps('..............x. ................'),
      tune('0.6.0 10.6.0 16.3.5 19.7.5 26.6.4'), chords('0.12.0 16.12.5'), tune('0.2.0 6.2.4 12.2.2 16.2.4 22.2.2 28.2.1')] },
  { id: 'drill', name: 'Drill', bpm: 142, key: 2, scale: 'minor', swing: 0,
    use: ['own-kick-knock', 'own-snare-tight', 'own-snap', 'own-hat-steel', 'own-open-dusty', 'own-808-drive', 'upright-piano', 'choir-shot'],
    beat: [steps('x.....x......... x.....x..x......'), steps('......x.......x. ......x.....x...'), steps('................ ................'), steps('x..x..x..x..x.x. x..x..x..x..xxxx'), steps('..........x..... ..........x.....'),
      tune('0.6.0 6.4.0 13.3.2 16.6.5 22.3.4 25.7.4'), chords('0.4.0 6.4.0 16.4.5 22.4.4'), tune('3.2.4 12.2.2 19.2.4 28.2.6')] },
  { id: 'boombap', name: 'Boom bap', bpm: 90, key: 9, scale: 'minor', swing: 0.35,
    use: ['own-kick-dusty', 'own-snare-dusty', 'own-clap-soft', 'own-hat-dusty', 'own-open-dusty', 'own-808-short', 'vibraphone', 'pizzicato'],
    beat: [steps('x......x..x..... x.x....x..x.....'), steps('....x.......x... ....x.......x..x'), steps('................ ................'), steps('x.x.x.x.x.x.x.x. x.x.x.x.x.x.x.x.'), steps('..............x. ................'),
      tune('0.3.0 7.2.0 10.3.2 16.3.3 23.2.3 26.4.4'), chords('0.6.0 10.6.3 16.6.3 26.6.4'), tune('4.2.4 14.2.6 20.2.4 28.2.2')] },
  { id: 'bounce', name: 'Bounce', bpm: 100, key: 7, scale: 'minor', swing: 0.15,
    use: ['kick-808-punch', 'snare-808-snappy', 'clap-808', 'hat-808-closed', 'hat-808-open', 'bass-808-sub', 'strings-stab', 'steel-drum'],
    beat: [steps('x...x.....x..... x...x.....x.x...'), steps('................ ............x.x.'), steps('....x.......x... ....x.......x...'), steps('x.xxx.x.x.xxx.x. x.xxx.x.x.xxx.x.'), steps('......x......... ......x.........'),
      tune('0.4.0 10.4.0 16.4.3 26.5.4'), chords('0.2.0 6.2.0 16.2.3 22.2.4'), tune('0.2.0 3.2.2 6.2.4 10.2.2 16.2.3 19.2.4 22.2.6')] },
  { id: 'club', name: 'Club', bpm: 124, key: 0, scale: 'minor', swing: 0.1,
    use: ['own-kick-floor', 'own-rim-side', 'own-clap-crowd', 'own-shaker', 'own-open-air', 'own-808-short', 'harp', 'marimba'],
    beat: [steps('x...x...x...x... x...x...x...x...'), steps('...x......x..... ...x......x..x..'), steps('....x.......x... ....x.......x...'), steps('x.xxx.xxx.xxx.xx x.xxx.xxx.xxx.xx'), steps('..x...x...x...x. ..x...x...x...x.'),
      tune('2.2.0 6.2.0 10.2.0 14.2.2 18.2.5 22.2.5 26.2.4 30.2.4'), chords('0.3.0 6.3.0 16.3.5 22.3.4'), tune('0.1.0 3.1.2 6.1.4 11.1.2 14.1.4 19.1.4 22.1.6 27.1.4')] },
];

let counter = 0;
export const newId = () => `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (v, a, b, d) => (Number.isFinite(v) ? clamp(v, a, b) : d);
const emptyBeat = () => LANES.map(() => []);
/** The colours the desktop gives a song's parts, one after the other. */
export const PART_COLORS = ['#e9b872', '#8cc9a6', '#7eaedc', '#a99ae0', '#e9876b', '#e58fb3'];
const part = (name, bars, beat, on) => ({ id: newId(), name, bars, beat, on: LANES.map((_, i) => (on.includes(i) ? 1 : 0)) });

export const newVoice = (name, kind = 'voice') => ({ id: newId(), name, kind, style: kind === 'voice' ? 'clean' : 'dry', tune: newTune(), db: 0, mute: 0 });
/** Auto-tune, with the desktop's Pitch Correct settings. `key` null follows the song. `speed` is how many
 * ms a note takes to land, `shift` whole notes up or down (semitones), `fine` the detune in cents. */
export const newTune = () => ({ on: 0, key: null, scale: 'minor', speed: 20, amount: 100, shift: 0, fine: 0 });
export const TUNE_KNOBS = {
  speed: { low: 0, high: 400, unit: 'ms', step: 1 },
  amount: { low: 0, high: 100, unit: '%', step: 1 },
  shift: { low: -12, high: 12, unit: 'st', step: 1 },
  fine: { low: -100, high: 100, unit: 'ct', step: 1 },
};
export const TUNE_FEELS = [{ name: 'Natural', speed: 40 }, { name: 'Tight', speed: 10 }, { name: 'Robot', speed: 0 }];
/** The key a voice is tuned to. */
export const tuneKey = (song, { tune: t }) => (t.key == null ? { key: song.key, scale: song.scale } : { key: t.key, scale: t.scale });
/** What the tuning needs to know about a voice. */
export const tuneOf = (song, voice) => ({ ...tuneKey(song, voice), glide: voice.tune.speed / 1000, amount: voice.tune.amount / 100, shift: voice.tune.shift + voice.tune.fine / 100 });
function repairTune(t) {
  const d = newTune();
  if (typeof t === 'number') return t ? { ...d, on: 1, speed: t === 1 ? 90 : 0 } : d; // songs from before the knobs
  const out = { ...d, on: t?.on ? 1 : 0, key: Number.isInteger(t?.key) && t.key >= 0 && t.key < 12 ? t.key : null, scale: ['major', 'minor', 'every'].includes(t?.scale) ? t.scale : d.scale };
  for (const [id, k] of Object.entries(TUNE_KNOBS)) out[id] = Math.round(num(t?.[id], k.low, k.high, d[id]));
  return out;
}
/** The tracks of your own in the order of the Playlist and the Mixer: sound files, then voices. They come
 * before the beat, so what you put in is on Mixer track 1. */
export const tracksOf = (song) => [...song.voices.filter((v) => v.kind === 'audio'), ...song.voices.filter((v) => v.kind !== 'audio')];
/** A ready-made voice sound as a list of effects, to go on from with the knobs. */
export function effectsOf(voice) {
  if (voice.style === 'own') return structuredClone(voice.fx);
  const v = VOICES[voice.style];
  if (!v.comp) return [];
  const band = (type, f, g = 0, q = 0.71) => ({ on: true, type, f, g, q, slope: 12 });
  return repairFx([
    { t: 'eq', on: 1, amt: 100, bands: [band('lowcut', v.cut), ...v.bands.map((b) => band(...b)), ...(v.high ? [band('highcut', v.high)] : [])] },
    { t: 'comp', on: 1, thr: v.comp[0], ratio: v.comp[1], att: 5, rel: 120, gain: 0.6 * -v.comp[0] * (1 - 1 / v.comp[1]) },
    ...(v.verb ? [{ t: 'verb', on: 1, size: v.size, pre: 20, lo: 250, hi: 20000, wet: v.verb, dry: 100 }] : []),
  ]);
}
/** What a tuned recording is kept under: the same one sung in another key is another sound. */
export const tunedId = (song, voice, src) => (voice.tune.on ? `${src}|${Object.values(tuneOf(song, voice)).join(' ')}` : src);
/** What is known about the sound of a lane: one of ours, or one the musician brought. */
export const soundOf = (x) => x.own ?? SOUNDS[x.s];
/** Puts a sound on a lane: the name of one of ours, or one from "My sounds". */
export function putSound(song, lane, sound) {
  const { own, ...rest } = song.sounds[lane];
  song.sounds[lane] = typeof sound === 'string' ? { ...rest, s: sound } : { ...rest, s: sound.id, own: { name: sound.name, root: sound.root, dur: sound.dur, sr: sound.sr, ch: sound.ch } };
}

export function newSong(kitId, { empty = false, name = 'New song' } = {}) {
  const kit = KITS.find((k) => k.id === kitId) ?? KITS[0];
  const all = LANES.map((_, i) => i);
  return {
    v: 2, id: newId(), name, bpm: kit.bpm, key: kit.key, scale: kit.scale, swing: kit.swing, kit: kit.id,
    sounds: LANES.map((_, i) => ({ s: kit.use[i], db: 0, mute: 0 })),
    beats: { A: empty ? emptyBeat() : structuredClone(kit.beat), B: emptyBeat(), C: emptyBeat(), D: emptyBeat() },
    parts: empty
      ? [part('Verse', 8, 'A', all)]
      : [part('Intro', 4, 'A', [6, 7]), part('Verse', 8, 'A', [0, 1, 2, 3, 5, 6]), part('Hook', 8, 'A', all), part('Outro', 4, 'A', [5, 6, 7])],
    groups: GROUPS.map(() => ({ on: empty ? 0 : 1, db: 0, mute: 0 })),
    voices: [newVoice('Voice')], takes: [], lyrics: '', made: Date.now(), saved: Date.now(),
  };
}

/** Puts a beat into a song that may already have recordings: they stay at the same time. */
export function applyBeat(song, beat) {
  const had = hasBeat(song);
  const ratio = beat.bpm / song.bpm;
  for (const t of song.takes) t.at *= ratio;
  for (const k of ['bpm', 'key', 'scale', 'swing', 'kit']) song[k] = beat[k];
  song.sounds = structuredClone(beat.sounds);
  song.beats = structuredClone(beat.beats);
  song.groups = song.groups.map((g) => ({ ...g, on: 1, mute: 0 }));
  if (had) for (const p of song.parts) p.beat = 'A';
  else song.parts = structuredClone(beat.parts);
}
export const hasBeat = (song) => song.groups.some((g) => g.on);

/** Swaps every sound for the kit's, keeping the notes. The tempo and key stay. */
export function useKit(song, kitId) {
  const kit = KITS.find((k) => k.id === kitId);
  if (!kit) return;
  song.kit = kit.id;
  kit.use.forEach((s, i) => putSound(song, i, s));
}

/** The ready-made patterns of a sound, one from each kit that has one. */
export const patternsOf = (lane) => KITS.filter((k) => k.beat[lane].length).map((k) => ({ id: k.id, name: k.name, notes: k.beat[lane] }));
export function usePattern(song, beat, lane, kitId) {
  const kit = KITS.find((k) => k.id === kitId);
  if (kit) song.beats[beat][lane] = structuredClone(kit.beat[lane]);
}
/** A different beat: drums, hats and tune each from a kit. The tune's three sounds stay together, so they always fit. */
export function surprise(song, beat, random = Math.random, sets = [[0, 1, 2], [3, 4], [5, 6, 7]]) {
  const pick = (lanes) => {
    const now = JSON.stringify(lanes.map((l) => song.beats[beat][l]));
    const others = KITS.filter((k) => JSON.stringify(lanes.map((l) => k.beat[l])) !== now);
    const kit = others[Math.floor(random() * others.length)];
    for (const l of lanes) usePattern(song, beat, l, kit.id);
  };
  sets.forEach(pick);
}
/** How many beats there are to swipe through before they start again. */
export const FEED = KITS.length * 5;
/** Beat number `i` of the feed. The first few are the styles as they are; the rest give each style's sounds
 * patterns from the others. The same number is always the same beat. */
export function feedBeat(i) {
  const n = ((i % FEED) + FEED) % FEED;
  const kit = KITS[n % KITS.length];
  const round = Math.floor(n / KITS.length);
  const song = newSong(kit.id, { name: round ? `${kit.name} ${round + 1}` : kit.name });
  if (round) {
    const at = n % KITS.length;
    // drums, hats and tune each move on by a different amount, so no two rounds meet
    const from = (by) => KITS[(at + by) % KITS.length].id;
    for (const l of [0, 1, 2]) usePattern(song, 'A', l, from([0, 1, 0, 2, 4][round]));
    for (const l of [3, 4]) usePattern(song, 'A', l, from([0, 2, 3, 0, 1][round]));
    for (const l of [5, 6, 7]) usePattern(song, 'A', l, from([0, 3, 1, 4, 2][round]));
  }
  return song;
}

export const isEmptyBeat = (song, b) => song.beats[b].every((l) => l.length === 0);
export const barsBefore = (song, i) => song.parts.slice(0, i).reduce((n, p) => n + p.bars, 0);
export const totalBars = (song) => barsBefore(song, song.parts.length);

/** The part under a song step, with the step inside it. */
export function partAt(song, step) {
  let from = 0;
  for (let i = 0; i < song.parts.length; i++) {
    const len = song.parts[i].bars * 16;
    if (step < from + len) return { i, part: song.parts[i], from, step: step - from };
    from += len;
  }
  const i = song.parts.length - 1;
  const len = song.parts[i].bars * 16;
  return { i, part: song.parts[i], from: from - len, step: len };
}

/** The MIDI key of a scale degree (0 = the song's key, 7 = an octave up). */
export function midiOf(song, lane, degree) {
  const { base } = LANES[lane];
  if (base == null) return 60;
  const scale = SCALES[song.scale];
  const oct = Math.floor(degree / 7);
  const root = song.key > 5 ? song.key - 12 : song.key;
  return base + root + oct * 12 + scale[degree - oct * 7];
}
export const noteName = (midi) => KEY_NAMES[((midi % 12) + 12) % 12];

/** The scale degree of a MIDI key, and whether the key is the one between it and the next (`x`). */
export function degreeOf(song, lane, midi) {
  let d = Math.floor(((midi - midiOf(song, lane, 0)) / 12) * 7) - 2;
  while (midiOf(song, lane, d + 1) <= midi) d++;
  return { d, x: midi - midiOf(song, lane, d) };
}
/** The keys one stored note plays: itself, or the chord built on it. A note off the scale is moved up by `x`. */
export const keysOf = (song, lane, n) => (n.c ? [0, 2, 4] : [0]).map((up) => midiOf(song, lane, n.d + up) + (n.x ?? 0));

/** Everything that starts in [from, to) steps. `mode` is `{ beat }` (looping) or `{}` (the song). */
export function events(song, mode, from, to) {
  const out = [];
  const swing = (s) => (Number.isInteger(s) && s % 2 === 1 ? song.swing / 2 : 0);
  const add = (beat, lane, n, at, end) => {
    if (!song.groups[groupOf(lane)].on) return;
    if (at + swing(n.s) >= end) return;
    const len = Math.max(0.05, Math.min(n.l, end - at) - swing(n.s));
    for (const midi of keysOf(song, lane, n)) out.push({ at: at + swing(n.s), lane, len, midi, v: n.v ?? 1 });
  };
  if (mode.beat) {
    for (let base = Math.floor(from / STEPS) * STEPS; base < to; base += STEPS) {
      song.beats[mode.beat].forEach((notes, lane) => notes.forEach((n) => {
        if (base + n.s >= from && base + n.s < to) add(mode.beat, lane, n, base + n.s, Infinity);
      }));
    }
  } else {
    let start = 0;
    for (const p of song.parts) {
      const end = start + p.bars * 16;
      if (end > from && start < to) {
        for (let base = start + Math.max(0, Math.floor((from - start) / STEPS)) * STEPS; base < Math.min(end, to); base += STEPS) {
          song.beats[p.beat].forEach((notes, lane) => {
            if (p.on[lane]) notes.forEach((n) => { const at = base + n.s; if (at >= from && at < to && at < end) add(p.beat, lane, n, at, end); });
          });
        }
      }
      start = end;
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

// ── editing ────────────────────────────────────────────────────────────────
export const noteAt = (song, beat, lane, step, degree, x = 0) =>
  song.beats[beat][lane].find((n) => (degree == null ? n.s === step : n.d === degree && (n.x ?? 0) === x && step >= n.s && step < n.s + n.l));

export function putNote(song, beat, lane, { s, l = 1, d = 0, c = 0, x = 0, v = 1 }) {
  const at = clamp(s, 0, STEPS - 1);
  const note = { s: at, l: clamp(l, 1, STEPS - at), d };
  if (c) note.c = 1;
  if (x) note.x = 1;
  if (v !== 1) note.v = v;
  const kind = LANES[lane];
  let notes = song.beats[beat][lane].filter((n) => !(n.s === at && (kind.base == null || kind.mono || (n.d === d && (n.x ?? 0) === x))));
  if (kind.mono) for (const n of notes) if (n.s < at && n.s + n.l > at) n.l = at - n.s;
  notes.push(note);
  song.beats[beat][lane] = notes.sort((a, b) => a.s - b.s || a.d - b.d);
  return note;
}
export function dropNote(song, beat, lane, note) {
  song.beats[beat][lane] = song.beats[beat][lane].filter((n) => n !== note);
}
/** The longest a note may grow before it meets the next one on its row (or on its lane, if the sound plays one note at a time). */
export function roomFor(song, beat, lane, note) {
  const next = song.beats[beat][lane].filter((n) => n !== note && n.s > note.s && (LANES[lane].mono || (n.d === note.d && (n.x ?? 0) === (note.x ?? 0)))).map((n) => n.s);
  return Math.min(STEPS, ...next) - note.s;
}

/** Two parts called Verse read as "Verse" and "Verse 2". */
export function partLabel(song, i) {
  const { name } = song.parts[i];
  const n = song.parts.slice(0, i + 1).filter((p) => p.name === name).length;
  return n > 1 ? `${name} ${n}` : name;
}

// ── parts ──────────────────────────────────────────────────────────────────
/** Changes the parts and keeps every voice over the part it was sung for. Audio from the phone stays put. */
function withParts(song, change) {
  const end = totalBars(song) * 16;
  const was = song.takes.map((t) => {
    if (song.voices.find((v) => v.id === t.track)?.kind !== 'voice') return null;
    if (t.at >= end) return { id: null, by: t.at - end };
    const p = partAt(song, t.at);
    return { id: p.part.id, by: t.at - p.from, from: p.from };
  });
  const out = change();
  song.takes.forEach((t, i) => {
    const w = was[i];
    if (!w) return;
    const now = totalBars(song) * 16;
    const k = song.parts.findIndex((p) => p.id === w.id);
    t.at = w.id == null ? now + w.by : k < 0 ? Math.min(w.from, now) : barsBefore(song, k) * 16 + w.by;
  });
  return out;
}
export function addPart(song) {
  if (song.parts.length >= MAX_PARTS) return -1;
  const src = song.parts.at(-1);
  const name = src.name.startsWith('Hook') ? 'Verse' : src.name.startsWith('Verse') || !song.parts.some((p) => p.name.startsWith('Hook')) ? 'Hook' : 'Verse';
  return withParts(song, () => song.parts.push({ ...structuredClone(src), id: newId(), name }) - 1);
}
export function copyPart(song, i) {
  if (song.parts.length >= MAX_PARTS) return -1;
  return withParts(song, () => { song.parts.splice(i + 1, 0, { ...structuredClone(song.parts[i]), id: newId() }); return i + 1; });
}
export function movePart(song, i, by) {
  const j = i + by;
  if (j < 0 || j >= song.parts.length) return i;
  return withParts(song, () => { song.parts.splice(j, 0, song.parts.splice(i, 1)[0]); return j; });
}
export function removePart(song, i) {
  if (song.parts.length < 2) return i;
  return withParts(song, () => { song.parts.splice(i, 1); return Math.min(i, song.parts.length - 1); });
}
export const setBars = (song, i, bars) => withParts(song, () => { song.parts[i].bars = bars; });
export const groupIn = (part, g) => GROUPS[g].lanes.some((l) => part.on[l]);
export function putGroup(part, g, on) { for (const l of GROUPS[g].lanes) part.on[l] = on ? 1 : 0; }
const soloed = (song) => song.sounds.some((x) => x.solo) || song.voices.some((v) => v.solo);
/** Whether a sound of the beat can be heard at all. */
export const heard = (song, lane) => { const g = song.groups[groupOf(lane)]; const x = song.sounds[lane]; return !!g.on && !g.mute && !x.mute && (!!x.solo || !soloed(song)); };
export const voiceHeard = (song, v) => !v.mute && (!!v.solo || !soloed(song));
/** Mutes one sound, or brings it back. Out of a muted track it comes back alone. */
export function muteLane(song, lane, mute) {
  const g = song.groups[groupOf(lane)];
  if (!mute && g.mute) { g.mute = 0; for (const l of GROUPS[groupOf(lane)].lanes) song.sounds[l].mute = 1; }
  song.sounds[lane].mute = mute ? 1 : 0;
}
/** The beats a song has: the ones with notes, and the ones a part plays. */
export const beatsOf = (song) => BEATS.filter((b) => b === 'A' || song.parts.some((p) => p.beat === b) || song.beats[b].some((l) => l.length));

// ── recordings ─────────────────────────────────────────────────────────────
// A recording (a take) uses its sound file `src` from `trim` to `end` seconds. What is heard at
// `trim + nudge` seconds belongs at step `at` of the song.
const secs = (song, steps) => (steps * 15) / song.bpm;
export const takeFrom = (t) => Math.max(0, t.trim + t.nudge);
export const takeSpan = (song, t) => [t.at, t.at + (Math.max(0, t.end - takeFrom(t)) * song.bpm) / 15];
/** What each track plays: where recordings on one track overlap, the newest is heard. */
export function segments(song) {
  const out = [];
  for (const v of song.voices) {
    let taken = [];
    for (const take of song.takes.filter((t) => t.track === v.id).reverse()) {
      const [from, to] = takeSpan(song, take);
      let free = to > from ? [[from, to]] : [];
      for (const [a, b] of taken) free = free.flatMap(([c, d]) => (b <= c || a >= d ? [[c, d]] : [[c, a], [b, d]].filter(([x, y]) => y - x > 0.05)));
      for (const [a, b] of free) out.push({ take, voice: v, from: a, to: b });
      taken = [...taken, [from, to]];
    }
  }
  return out.sort((a, b) => a.from - b.from);
}
/** Seconds into the sound file at a step of the song. */
export const fileTime = (song, t, step) => takeFrom(t) + secs(song, step - t.at);
/** Where the song ends, in steps. */
export const songEnd = (song) => Math.max(hasBeat(song) ? totalBars(song) * 16 : 0, ...song.takes.map((t) => takeSpan(song, t)[1]), 16);
/** Cuts a recording in two at a step. Returns the second piece, or null when there is nothing to cut. */
export function splitTake(song, t, step) {
  const [a, b] = takeSpan(song, t);
  if (step - a < 0.5 || b - step < 0.5) return null;
  const at = fileTime(song, t, step);
  const rest = { ...t, id: newId(), at: step, trim: at - t.nudge };
  t.end = at;
  song.takes.splice(song.takes.indexOf(t) + 1, 0, rest);
  return rest;
}
/** The peaks of a recording between two places in its file, for drawing. */
export function peaks(t, from, to) {
  const n = t.shape.length;
  return t.shape.slice(Math.floor((from / t.dur) * n), Math.ceil((to / t.dur) * n)).map((v) => Math.min(1, v / Math.max(0.05, t.peak)));
}

/** Makes a stored song safe to play: every field present, in range and of the right kind. */
export function repair(raw) {
  if (!raw || typeof raw !== 'object' || !raw.id || !Array.isArray(raw.parts)) return null;
  const base = newSong(raw.kit, { empty: true });
  const song = { ...base, id: String(raw.id), name: String(raw.name ?? 'New song').slice(0, 60) || 'New song' };
  song.bpm = Math.round(num(raw.bpm, 50, 200, base.bpm));
  song.key = Math.round(num(raw.key, 0, 11, base.key));
  song.scale = raw.scale === 'major' ? 'major' : 'minor';
  song.swing = num(raw.swing, 0, 1, 0);
  const mixed = (x) => ({ ...(num(x.pan, -1, 1, 0) ? { pan: num(x.pan, -1, 1, 0) } : {}), ...(x.solo ? { solo: 1 } : {}) });
  if (num(raw.master, DB_MIN, DB_MAX, 0)) song.master = num(raw.master, DB_MIN, DB_MAX, 0);
  song.sounds = LANES.map((l, i) => {
    const x = raw.sounds?.[i] ?? {};
    const own = typeof x.s === 'string' && x.s.startsWith('lib-') && x.own?.dur > 0
      && { name: String(x.own.name ?? 'My sound').slice(0, 40), root: Math.round(num(x.own.root, 0, 127, 60)), dur: x.own.dur, sr: num(x.own.sr, 8000, 192000, 48000), ch: x.own.ch === 2 ? 2 : 1 };
    return { s: own || CHOICES[l.id].includes(x.s) ? x.s : base.sounds[i].s, db: num(x.db, DB_MIN, DB_MAX, 0), mute: x.mute ? 1 : 0, ...mixed(x), ...(Array.isArray(x.fx) && x.fx.length ? { fx: repairFx(x.fx) } : {}), ...(own ? { own } : {}) };
  });
  for (const b of BEATS) {
    song.beats[b] = LANES.map((_, i) => (Array.isArray(raw.beats?.[b]?.[i]) ? raw.beats[b][i] : [])
      .filter((n) => Number.isInteger(n?.s) && n.s >= 0 && n.s < STEPS)
      .map((n) => ({ s: n.s, l: num(n.l, 1, STEPS - n.s, 1), d: Math.round(num(n.d, -14, 21, 0)), ...(n.c ? { c: 1 } : {}), ...(n.x ? { x: 1 } : {}), ...(num(n.v, 0.05, 1, 1) < 1 ? { v: num(n.v, 0.05, 1, 1) } : {}) })));
  }
  const old = raw.v !== 2;
  song.groups = GROUPS.map((_, i) => { const g = raw.groups?.[i] ?? { on: 1 }; return { on: g.on ? 1 : 0, db: num(g.db, DB_MIN, DB_MAX, 0), mute: g.mute ? 1 : 0 }; });
  // the volume of a whole beat track is in its sounds' faders now
  song.groups.forEach((g, i) => { for (const l of GROUPS[i].lanes) song.sounds[l].db = clamp(song.sounds[l].db + g.db, DB_MIN, DB_MAX); g.db = 0; });
  const parts = raw.parts.filter((p) => p?.id).slice(0, MAX_PARTS).map((p) => ({
    id: String(p.id), name: String(p.name ?? 'Part').slice(0, 24) || 'Part', bars: Math.round(num(p.bars, 1, 16, 8)),
    beat: BEATS.includes(p.beat) ? p.beat : 'A', on: LANES.map((_, i) => (p.on?.[i] ? 1 : 0)),
  }));
  if (parts.length) song.parts = parts;
  const list = Array.isArray(raw.takes) ? raw.takes.filter((t) => t?.id && t.dur > 0) : [];
  const voice = (v) => ({ id: String(v.id), name: String(v.name ?? 'Voice').slice(0, 24) || 'Voice', kind: v.kind === 'audio' ? 'audio' : 'voice', style: v.style === 'own' || Object.hasOwn(VOICES, v.style) ? v.style : v.kind === 'audio' ? 'dry' : 'clean', ...(v.style === 'own' ? { fx: repairFx(v.fx), preset: String(v.preset ?? 'My sound').slice(0, 40) } : {}), tune: repairTune(v.tune), db: num(v.db, DB_MIN, DB_MAX, 0), mute: v.mute ? 1 : 0, ...mixed(v) });
  let takes = list;
  if (old) {
    // songs from before tracks: one voice, takes that belong to a part, and older takes switched off
    const start = (t) => { const k = song.parts.findIndex((p) => p.id === t.part); return k < 0 ? null : barsBefore(song, k) * 16; };
    takes = list.filter((t) => start(t) != null).map((t) => ({ ...t, src: t.id, at: start(t), end: t.dur, track: t.mute ? 'old' : 'voice' }));
    song.voices = [voice({ ...raw.voice, id: 'voice', name: 'Voice' })];
    if (takes.some((t) => t.mute)) song.voices.push(voice({ ...raw.voice, id: 'old', name: 'Old takes', mute: 1 }));
  } else song.voices = (Array.isArray(raw.voices) ? raw.voices : []).filter((v) => v?.id).slice(0, MAX_VOICES).map(voice);
  const ids = new Set(song.voices.map((v) => v.id));
  song.takes = takes.filter((t) => ids.has(t.track)).map((t) => {
    const trim = num(t.trim, 0, t.dur, 0);
    return { id: String(t.id), src: String(t.src ?? t.id), track: t.track, at: num(t.at, 0, 1e6, 0), name: String(t.name ?? 'Take'), dur: t.dur, trim, end: num(t.end, trim, t.dur, t.dur),
      nudge: num(t.nudge, -0.4, 0.4, 0), sr: num(t.sr, 8000, 192000, 48000), ch: t.ch === 2 ? 2 : 1, peak: num(t.peak, 0, 1, 0), shape: Array.isArray(t.shape) ? t.shape : [] };
  });
  song.lyrics = typeof raw.lyrics === 'string' ? raw.lyrics : song.parts.map((p) => raw.lyrics?.[p.id]).filter((t) => typeof t === 'string' && t.trim()).join('\n\n');
  song.made = num(raw.made, 0, 8.64e15, Date.now());
  song.saved = num(raw.saved, 0, 8.64e15, Date.now());
  return song;
}

// ── the desktop project ────────────────────────────────────────────────────
export const gainOf = (db) => 10 ** (db / 20);
/** The desktop's fader curve: gain = 2·t³. */
const fader = (db) => Math.min(1, Math.cbrt(gainOf(db) / 2));
const UNITY = 0.7937;
export const laneDb = (song, i) => LANES[i].db + song.sounds[i].db + song.groups[groupOf(i)].db;

const tuneFx = (song, v, id) => (v.tune.on ? [{ id: id(), type: 'tune', bypass: false, mix: 1, preset: null, params: { key: tuneKey(song, v).key, scale: ['every', 'major', 'minor'].indexOf(tuneKey(song, v).scale), retune: v.tune.speed, amount: v.tune.amount, transpose: v.tune.shift + v.tune.fine / 100 } }] : []);
/** The voice sound as desktop effects, from the same numbers the phone plays. */
function voiceFx(style, id) {
  const v = VOICES[style];
  if (!v.comp) return [];
  const band = (type, f, g = 0, q = 0.71, slope = 12) => ({ on: true, type, f, g, q, slope });
  const bands = [band('lowcut', v.cut), ...v.bands.map(([t, f, g, q]) => band(t, f, g, q))];
  if (v.high) bands.push(band('highcut', v.high));
  const fx = (type, params, more = {}) => ({ id: id(), type, bypass: false, mix: 1, preset: null, params, ...more });
  const out = [
    fx('eq', { out: 0 }, { bands }),
    fx('comp', { thr: v.comp[0], ratio: v.comp[1], att: 5, rel: 120, gain: 4, det: 0, knee: 1, tcr: 0 }),
  ];
  if (v.verb) out.push(fx('reverb', { size: v.size, pre: 20, lo: 250, hi: 8000, width: 100, mix: v.verb, tone: 0, space: 0, duck: 0, early: 50, bass: 1, mod: 50 }));
  return out;
}

/** The `.msk` document. `audioPath(take)` is where that take's WAV sits next to the project, and `ownPath(id)`
 * where one of the musician's own sounds does. */
export function toProject(song, audioPath, ownPath = () => null) {
  let next = 1;
  const id = () => next++;
  const inserts = [{ id: 0, name: 'Master', color: '#d5dae2', vol: fader(song.master ?? 0), pan: 0, muted: false, solo: false, fx: [{ id: id(), type: 'limit', bypass: false, mix: 1, preset: null, params: { gain: 0, ceil: -1, rel: 80, auto: 1, look: 3, link: 100, out: 0, gate: -80 } }] }];
  const insert = (name, color, fx = [], vol = UNITY, muted = false, pan = 0) => { const i = { id: id(), name, color, vol, pan, muted, solo: false, fx }; inserts.push(i); return i.id; };
  const tracks = [];
  const track = (name, color, ins) => { tracks.push({ id: id(), name, color, muted: false, solo: false, arm: false, vol: UNITY, h: 56, insert: ins }); return tracks.length - 1; };

  const sources = [];
  const channels = LANES.map((l, i) => {
    const mine = song.sounds[i].own && ownPath(song.sounds[i].s);
    const file = mine || !song.sounds[i].own ? song.sounds[i].s : KITS[0].use[i]; // one that went missing: ours
    const snd = mine ? song.sounds[i].own : SOUNDS[file];
    const src = { id: id(), name: snd.name, color: l.color, path: mine || `lib:Standard/${file}.flac`, dur: snd.dur, sr: snd.sr ?? 44100, ch: snd.ch, peakDb: -1 };
    sources.push(src);
    const held = l.base != null;
    return {
      id: id(), name: l.name, color: l.color, kind: 'sample', source: src.id, vol: fader(laneDb(song, i)), pan: 0, mute: !heard(song, i), solo: false,
      insert: insert(l.name, l.color, desktopFx(song.sounds[i].fx ?? [], id), UNITY, false, song.sounds[i].pan ?? 0), root: snd.root,
      sampler: { start: 0, end: 1, reverse: false, norm: false, semi: 0, fine: 0, env: held, delay: 0, attack: 0, hold: 0, decay: 0, sustain: 1, release: held ? RELEASE * 1000 : 20, attackTension: 0, decayTension: 0, releaseTension: 0, cut: l.cut ?? 0 },
    };
  });

  // One pattern for each beat and set of sounds a part uses: a part that plays all of beat A and
  // one that plays only its drums are two patterns, as they would be on the desktop.
  const patterns = [];
  const made = new Map();
  const patternFor = (p) => {
    const key = p.beat + p.on.join('');
    if (made.has(key)) return made.get(key);
    const notes = [];
    song.beats[p.beat].forEach((lane, i) => {
      if (!p.on[i] || !song.groups[groupOf(i)].on) return;
      for (const n of lane) {
        const held = LANES[i].base != null;
        for (const midi of keysOf(song, i, n)) notes.push({ ch: channels[i].id, step: n.s, len: n.l, p: held ? midi : channels[i].root, v: n.v ?? 1, trig: !held });
      }
    });
    const same = [...made.keys()].filter((k) => k[0] === p.beat).length;
    const pat = { id: id(), name: `Beat ${p.beat}${same ? ` ${same + 1}` : ''}`, color: '#e7b45a', len: 8, minLen: 8, swing: song.swing, notes };
    if (!notes.length) { made.set(key, null); return null; }
    patterns.push(pat);
    made.set(key, pat);
    return pat;
  };

  const clips = [];
  const clip = (o) => clips.push({ id: id(), offset: 0, muted: false, gain: 0, fadeIn: 0, fadeOut: 0, pan: 0, norm: false, rev: false, ...o });
  const segs = segments(song);
  const own = tracksOf(song).filter((v) => segs.some((x) => x.voice === v));
  const beatTrack = own.length; // the beat plays under the tracks of your own
  const markers = [];
  if (hasBeat(song)) song.parts.forEach((p, i) => {
    const at = barsBefore(song, i) * 4;
    markers.push({ id: id(), at, name: partLabel(song, i) });
    const pat = patternFor(p);
    if (pat) for (let b = 0; b < p.bars * 4; b += 8) clip({ track: beatTrack, start: at + b, len: Math.min(8, p.bars * 4 - b), kind: 'pat', ref: pat.id });
  });

  const files = new Map();
  for (const v of own) {
    const mine = segs.filter((x) => x.voice === v);
    const color = v.kind === 'audio' ? AUDIO_COLOR : VOICE_COLOR;
    const lane = track(v.name, color, insert(v.name, color, [...tuneFx(song, v, id), ...(v.style === 'own' ? desktopFx(v.fx, id) : voiceFx(v.style, id))], fader(v.db), !voiceHeard(song, v), v.pan ?? 0));
    for (const { take: t, from, to } of mine) {
      if (!files.has(t.src)) {
        const src = { id: id(), name: t.name, color, path: audioPath(t), dur: t.dur, sr: t.sr, ch: t.ch, peakDb: t.peak > 0 ? Math.max(-100, 20 * Math.log10(t.peak)) : -100 };
        sources.push(src);
        files.set(t.src, src.id);
      }
      clip({ track: lane, start: from / 4, len: (to - from) / 4, offset: (fileTime(song, t, from) * song.bpm) / 60, kind: 'audio', ref: files.get(t.src) });
    }
  }

  track('Beat', '#e7b45a', 0);
  inserts.splice(1, 0, ...inserts.splice(1 + LANES.length)); // your own tracks first, as in the phone's Mixer

  const pages = song.lyrics.trim() ? [{ id: id(), name: 'Words', startBar: 1, text: song.lyrics }] : [];
  return {
    format: 'wave-project', version: 2,
    project: {
      version: 8, bpm: song.bpm, tracks, inserts, patterns, sources, clips, loop: null, automations: [], comps: [], channels,
      notebook: { pages }, markers, key: song.key, scale: song.scale === 'major' ? 1 : 2, nextId: next,
    },
  };
}

/** A file name every system takes. */
export function fileName(name) {
  // eslint-disable-next-line no-control-regex
  const clean = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().replace(/[. ]+$/, '').slice(0, 60);
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(clean) || !clean ? `_${clean}` : clean;
}
