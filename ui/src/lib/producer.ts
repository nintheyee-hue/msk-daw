// Infinite Producer, "Ask it": what you type ("dark trap, 140, F minor, bouncy hats with rolls,
// sliding 808") becomes drums, a bass/808, chords and a melody. Everything here is plain rules
// and a seeded random, so it works offline, instantly, and "Another one" gives a new take of the
// same idea. Steps are 16ths (4 per beat, 16 per bar), like the Channel Rack.

export type Genre = 'trap' | 'drill' | 'boombap' | 'rnb' | 'lofi' | 'house' | 'afro' | 'pop';
export type Mood = 'dark' | 'sad' | 'happy' | 'chill' | 'hard' | null;

export interface Idea {
  genre: Genre; bpm: number; key: number; minor: boolean; mood: Mood;
  rolls: boolean; slides: boolean; bouncy: boolean; bars: number;
  /** the key was typed with a sharp (C♯ minor): names keep sharps */
  sharp: boolean;
  parts: { drums: boolean; bass: boolean; chords: boolean; melody: boolean };
  /** what was read from the text, for the chips (in the order it matters) */
  heard: string[];
}

const NOTE = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const SHARP = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export const keyLabel = (k: number, minor: boolean, sharp = false) => (sharp ? SHARP : NOTE)[((k % 12) + 12) % 12] + (minor ? ' minor' : ' major');

const GENRES: [RegExp, Genre, string][] = [
  [/\b(uk|ny|brooklyn)?\s*drill\b/i, 'drill', 'Drill'],
  [/\bboom\s*-?bap\b|\b90'?s\b|\bold\s*school\b/i, 'boombap', 'Boom bap'],
  [/\br\s*&\s*b\b|\brnb\b|\bsoul\b/i, 'rnb', 'R&B'],
  [/\blo-?fi\b|\bchillhop\b/i, 'lofi', 'Lo-fi'],
  [/\bhouse\b|\bedm\b|\bdance\b|\btechno\b/i, 'house', 'House'],
  [/\bafro(beats?)?\b|\bamapiano\b|\bdancehall\b/i, 'afro', 'Afro'],
  [/\bpop\b/i, 'pop', 'Pop'],
  [/\btrap\b|\brage\b|\bplugg?\b|\bphonk\b/i, 'trap', 'Trap'],
];
const GENRE_BPM: Record<Genre, number> = { trap: 140, drill: 142, boombap: 90, rnb: 75, lofi: 80, house: 124, afro: 105, pop: 100 };
const MOODS: [RegExp, Exclude<Mood, null>, string][] = [
  [/\b(dark|evil|scary|creepy|sinister|grim)\b/i, 'dark', 'Dark'],
  [/\b(sad|emotional|pain|crying|heartbreak|melanchol\w*)\b/i, 'sad', 'Sad'],
  [/\b(happy|bright|uplifting|summer|joy\w*|feel\s*good)\b/i, 'happy', 'Happy'],
  [/\b(chill|smooth|calm|soft|relax\w*|mellow)\b/i, 'chill', 'Chill'],
  [/\b(hard|aggressive|angry|crazy|hype|energetic)\b/i, 'hard', 'Hard'],
];

/** Reads the request. Anything not said falls back to the genre's usual (trap when no genre). */
export function parseIdea(text: string): Idea {
  const s = ' ' + text + ' ', heard: string[] = [];
  const g = GENRES.find(([re]) => re.test(s));
  const genre: Genre = g ? g[1] : 'trap';
  heard.push(g ? g[2] : 'Trap');
  const m = MOODS.find(([re]) => re.test(s));
  const mood: Mood = m ? m[1] : null;
  if (m) heard.push(m[2]);
  let bpm = GENRE_BPM[genre];
  const b = s.match(/\b(\d{2,3})\s*(bpm)?\b/i);
  if (b && +b[1] >= 50 && +b[1] <= 220 && !/^\s*bars?/i.test(s.slice((b.index ?? 0) + b[0].length))) bpm = +b[1];
  heard.push(bpm + ' BPM');
  // a key: an upper-case letter (so "a" the word is not A), or any letter followed by minor/major
  let key = genre === 'house' || genre === 'pop' ? 0 : 5, minor = !(mood === 'happy' || genre === 'pop' || genre === 'house');
  const k = s.match(/\b([A-G])(#|♯|b|♭)?\s*(minor|min|major|maj|m)?(?=[\s,.!]|$)/) ?? s.match(/\b([a-g])(#|♯|b|♭)?\s*(minor|major)\b/i);
  if (k) {
    key = 'C D EF G A B'.indexOf(k[1].toUpperCase()) + (k[2] === '#' || k[2] === '♯' ? 1 : k[2] === 'b' || k[2] === '♭' ? -1 : 0);
    key = ((key % 12) + 12) % 12;
    if (k[3]) minor = /^m(in(or)?)?$/i.test(k[3]) && k[3] !== 'maj';
    if (k[3] && /^maj/i.test(k[3])) minor = false;
  }
  const sharp = !!k && (k[2] === '#' || k[2] === '♯');
  heard.push(keyLabel(key, minor, sharp));
  const rolls = /\broll/i.test(s) || ((genre === 'trap' || genre === 'drill') && !/\bno\s+rolls?\b/i.test(s) && /\bhats?\b|\bbouncy\b/i.test(s));
  const slides = /\bslid|\bglid/i.test(s);
  const bouncy = /\bbounc/i.test(s);
  if (bouncy) heard.push('Bouncy');
  if (rolls) heard.push('Hat rolls');
  if (slides) heard.push('808 slides');
  const bm = s.match(/\b(2|4|8)\s*bars?\b/i);
  const bars = bm ? +bm[1] : 4;
  if (bm) heard.push(bars + ' bars');
  const no = (w: string) => new RegExp(`\\b(no|without)\\s+(the\\s+)?${w}`, 'i').test(s);
  const parts = { drums: !no('drums?'), bass: !no('(808s?|bass)'), chords: !no('chords?'), melody: !no('melod(y|ies)') };
  return { genre, bpm, key, minor, mood, rolls, slides, bouncy, bars, sharp, parts, heard };
}

// ---- seeded random (a new seed = "Another one")
function rng(seed: number) {
  let x = (seed >>> 0) || 1;
  return () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return ((x >>> 0) % 100000) / 100000; };
}
const pick = <T,>(r: () => number, a: readonly T[]) => a[Math.floor(r() * a.length) % a.length];

export interface GenNote { part: string; step: number; len: number; p?: number; v: number; slide?: boolean }
/** One part: its notes, and what plays it (a factory sample file, or a built-in synth preset). */
export interface Part {
  id: 'drums' | 'bass' | 'chords' | 'melody'; name: string; detail: string;
  /** drums: one channel per sound (kick, snare, hats); the others: one channel */
  sounds: { part: string; name: string; sample?: string; synth?: string }[];
  notes: GenNote[];
}

const SCALE = { minor: [0, 2, 3, 5, 7, 8, 10], major: [0, 2, 4, 5, 7, 9, 11] };
const PROG_MINOR = [[0, 5, 2, 6], [0, 5, 3, 4], [0, 3, 5, 4], [0, 6, 5, 6], [5, 3, 0, 4], [0, 0, 5, 6], [0, 3, 0, 4]];
const PROG_MAJOR = [[0, 4, 5, 3], [0, 5, 3, 4], [3, 4, 0, 0], [0, 3, 4, 3], [5, 3, 0, 4]];
const ROMAN_MINOR = ['m', 'dim', '', 'm', 'm', '', ''];
const ROMAN_MAJOR = ['', 'm', 'm', '', '', 'm', 'dim'];

/** The sounds each style starts from (factory library files and synth presets). */
const KITS: Record<Genre, { kick: string; snare: string; hat: string; open: string; bass: { sample?: string; synth?: string }; chords: string; melody: string }> = {
  trap: { kick: 'msk-kicks-cruelty-kik-clean.flac', snare: 'msk-claps-best-clap.flac', hat: 'msk-hats-da-regular.flac', open: 'msk-open-hats-this-one-is-crazy.flac', bass: { sample: 'msk-808-808-kobe.flac' }, chords: 'Blanket Pad', melody: 'Crystal Pluck' },
  drill: { kick: 'msk-kicks-sxprano-kik-clean.flac', snare: 'msk-snares-heated.flac', hat: 'msk-hats-crisp-hat.flac', open: 'msk-open-hats-double.flac', bass: { sample: 'msk-808-808-osiris.flac' }, chords: 'Silk Strings', melody: 'Air Flute' },
  boombap: { kick: 'own-kick-dusty.flac', snare: 'msk-snares-boombap.flac', hat: 'own-hat-dusty.flac', open: 'msk-open-hats-acoustic.flac', bass: { synth: 'Velvet Bass' }, chords: 'Electric Keys', melody: 'Vibes' },
  rnb: { kick: 'msk-kicks-classic-soft-kik.flac', snare: 'msk-claps-basic-clap.flac', hat: 'msk-hats-da-og.flac', open: 'own-open-short.flac', bass: { sample: 'msk-808-overtime.flac' }, chords: 'Electric Keys', melody: 'Ice Keys' },
  lofi: { kick: 'own-kick-soft.flac', snare: 'own-snare-dusty.flac', hat: 'msk-hats-very-very-old.flac', open: 'own-open-dusty.flac', bass: { synth: 'Velvet Bass' }, chords: 'Dusty Keys', melody: 'Vibes' },
  house: { kick: 'own-kick-floor.flac', snare: 'own-clap-crowd.flac', hat: 'own-hat-steel.flac', open: 'msk-open-hats-909oh.flac', bass: { synth: 'Knock Bass' }, chords: 'Club Stab', melody: 'Neon Pluck' },
  afro: { kick: 'own-kick-tight.flac', snare: 'own-rim-tick.flac', hat: 'own-maraca.flac', open: 'own-conga-high.flac', bass: { synth: 'Pure Sub' }, chords: 'Pillow Keys', melody: 'Thumb Kalimba' },
  pop: { kick: 'own-kick-round.flac', snare: 'msk-claps-donda.flac', hat: 'own-hat-air.flac', open: 'msk-open-hats-edge.flac', bass: { synth: 'Sing Bass' }, chords: 'Pillow Keys', melody: 'Cream Lead' },
};
const MOOD_SOUND: Record<Exclude<Mood, null>, { chords?: string; melody?: string; bass?: string }> = {
  dark: { chords: 'Midnight Pad', melody: 'Chime Bell', bass: 'msk-808-808-override.flac' },
  sad: { chords: 'Frost Pad', melody: 'Nylon Pick' },
  happy: { chords: 'Pillow Keys', melody: 'Neon Pluck' },
  chill: { chords: 'Satin Pad', melody: 'Ice Keys' },
  hard: { bass: 'msk-808-mafia2.flac', melody: 'Teeth Lead' },
};

/** Kick and snare steps of one bar (16 steps), by style; `r` varies the kick. */
function drumBar(g: Genre, r: () => number, bar: number, bouncy: boolean): { kick: number[]; snare: number[] } {
  switch (g) {
    case 'trap': {
      const kicks = [[0, 7, 10], [0, 3, 10, 13], [0, 6, 11], [0, 10, 11], [0, 7, 11, 14]];
      return { kick: pick(r, kicks).concat(bouncy && r() < 0.5 ? [15] : []).filter(s => s !== 8), snare: [8] };
    }
    case 'drill': return { kick: pick(r, [[0, 10], [0, 3, 13], [0, 11]]), snare: bar % 2 ? [6, 14] : [8] };
    case 'boombap': return { kick: pick(r, [[0, 10], [0, 7, 10], [0, 3, 10]]), snare: [4, 12] };
    case 'rnb': return { kick: pick(r, [[0, 10], [0, 7, 11], [0, 3, 10]]), snare: [8] };
    case 'lofi': return { kick: pick(r, [[0, 7, 10], [0, 10], [0, 6, 10]]), snare: [4, 12] };
    case 'house': return { kick: [0, 4, 8, 12], snare: [4, 12] };
    case 'afro': return { kick: [0, 7, 8], snare: pick(r, [[3, 6, 10, 12], [3, 7, 10, 14], [3, 6, 11]]) };
    case 'pop': return { kick: pick(r, [[0, 8], [0, 6, 8], [0, 8, 10]]), snare: [4, 12] };
  }
}

/** Builds every part of `idea`. The same seed gives the same result. */
export function buildIdea(idea: Idea, seed: number): Part[] {
  const r = rng(seed), g = idea.genre, kit = KITS[g], ms = idea.mood ? MOOD_SOUND[idea.mood] : {};
  const sc = idea.minor ? SCALE.minor : SCALE.major, bars = idea.bars;
  const progs = idea.minor ? PROG_MINOR : PROG_MAJOR, prog = pick(r, progs);
  const chordAt = (bar: number): number => prog[bar % prog.length];
  const pitch = (deg: number, base: number) => { const o = Math.floor(deg / 7); return base + idea.key + sc[((deg % 7) + 7) % 7] + 12 * o; };
  const parts: Part[] = [];
  const allKicks: number[] = [];

  if (idea.parts.drums) {
    const notes: GenNote[] = [];
    for (let bar = 0; bar < bars; bar++) {
      const o = bar * 16, d = drumBar(g, r, bar, idea.bouncy);
      for (const s of d.kick) { notes.push({ part: 'kick', step: o + s, len: 1, v: s === 0 ? 1 : 0.86 }); allKicks.push(o + s); }
      for (const s of d.snare) notes.push({ part: 'snare', step: o + s, len: 1, v: 1 });
      // hats: 8ths (16ths for drill and afro), the off-beats a touch softer; rolls in the last beat of some bars
      const step = g === 'drill' || g === 'afro' ? 1 : 2;
      const rollAt = idea.rolls && (bar % 2 === 1 || r() < 0.35) ? pick(r, [12, 13, 14, 6, 10]) : -1;
      for (let s = 0; s < 16; s += step) {
        if (g === 'house' && s % 4 === 2) continue; // house: open hats on the off-beats instead
        if (rollAt >= 0 && s >= rollAt && s < rollAt + 2) continue;
        notes.push({ part: 'hat', step: o + s, len: 1, v: s % 4 === 0 ? 0.9 : 0.68 });
      }
      if (rollAt >= 0) {
        // a roll: 1/32 notes or triplets over two steps, rising in level
        const trip = r() < 0.5, n = trip ? 3 : 4, dt = 2 / n;
        for (let k = 0; k < n; k++) notes.push({ part: 'hat', step: o + rollAt + k * dt, len: dt, v: 0.55 + 0.4 * (k / (n - 1)) });
      }
      if (g === 'house') for (const s of [2, 6, 10, 14]) notes.push({ part: 'open', step: o + s, len: 2, v: 0.8 });
      else if (bar % 2 === 1 && r() < 0.7) notes.push({ part: 'open', step: o + pick(r, [14, 11, 7]), len: 2, v: 0.75 });
    }
    const kickName = idea.mood === 'hard' && g === 'trap' ? 'own-kick-heavy.flac' : kit.kick;
    parts.push({
      id: 'drums', name: 'Drums', detail: [idea.bouncy ? 'bouncy' : '', idea.rolls ? 'hat rolls' : '', 'kick · snare · hats'].filter(Boolean).join(', '),
      sounds: [{ part: 'kick', name: 'Kick', sample: kickName }, { part: 'snare', name: 'Snare', sample: kit.snare }, { part: 'hat', name: 'Hat', sample: kit.hat }, { part: 'open', name: 'Open Hat', sample: kit.open }],
      notes,
    });
  }

  if (idea.parts.bass) {
    const notes: GenNote[] = [];
    const sample = kit.bass.sample ? ms.bass ?? kit.bass.sample : undefined;
    // the bass follows the kick (or every half bar without drums), on the chord's root, low
    const hits = allKicks.length ? allKicks : Array.from({ length: bars * 2 }, (_, k) => k * 8);
    const end = bars * 16;
    hits.forEach((s, i) => {
      const next = hits[i + 1] ?? end, bar = Math.floor(s / 16);
      const root = pitch(chordAt(bar), sample ? 24 : 36);
      const len = Math.max(1, Math.min(next - s, g === 'trap' || g === 'drill' ? 8 : 4));
      notes.push({ part: 'bass', step: s, len, p: root, v: 1 });
      // a slide: up an octave (or to the next chord's root) near the end of the note
      if (idea.slides && len >= 3 && r() < 0.45) {
        const to = r() < 0.5 ? root + 12 : pitch(chordAt(bar + 1), sample ? 24 : 36);
        notes.push({ part: 'bass', step: s + len - 2, len: 2, p: to, v: 1, slide: true });
      }
    });
    parts.push({
      id: 'bass', name: sample ? '808' : 'Bass', detail: idea.slides ? 'sliding, follows the kick' : 'follows the kick',
      sounds: [{ part: 'bass', name: sample ? '808' : 'Bass', ...(sample ? { sample } : { synth: kit.bass.synth }) }], notes,
    });
  }

  const names = idea.minor ? ROMAN_MINOR : ROMAN_MAJOR;
  const chordName = (deg: number) => (idea.sharp ? SHARP : NOTE)[(idea.key + sc[deg % 7]) % 12] + names[deg % 7];
  if (idea.parts.chords) {
    const notes: GenNote[] = [];
    const sevenths = g === 'rnb' || g === 'lofi' || idea.mood === 'chill';
    for (let bar = 0; bar < bars; bar++) {
      const root = chordAt(bar);
      const tones = [0, 2, 4, ...(sevenths ? [6] : [])].map(x => pitch(root + x, 48));
      // keep the chords in one range (around middle C)
      const lift = tones[0] < 53 ? 12 : tones[0] > 64 ? -12 : 0;
      if (g === 'house' || g === 'afro') {
        for (const s of g === 'house' ? [2, 6, 10, 14] : [0, 3, 6, 10]) for (const p of tones) notes.push({ part: 'chords', step: bar * 16 + s, len: 2, p: p + lift, v: 0.8 });
      } else for (const p of tones) notes.push({ part: 'chords', step: bar * 16, len: 16, p: p + lift, v: 0.75 });
    }
    parts.push({
      id: 'chords', name: 'Chords', detail: Array.from({ length: Math.min(bars, 4) }, (_, b) => chordName(chordAt(b))).join(' · '),
      sounds: [{ part: 'chords', name: 'Chords', synth: ms.chords ?? kit.chords }], notes,
    });
  }

  if (idea.parts.melody) {
    const notes: GenNote[] = [];
    // a 2-bar motif on chord tones and steps between them, repeated with a new ending
    const rhythms = [[0, 3, 6, 8, 11, 14], [0, 2, 4, 7, 10, 12], [0, 4, 6, 10, 12], [0, 3, 6, 10, 13], [2, 4, 6, 8, 14]];
    const motif: { s: number; deg: number; len: number }[] = [];
    let deg = pick(r, [0, 2, 4]);
    for (let half = 0; half < 2; half++) {
      const rh = pick(r, rhythms);
      rh.forEach((s, i) => {
        const nxt = rh[i + 1] ?? 16;
        deg += pick(r, [-2, -1, -1, 1, 1, 2, 0]);
        deg = Math.max(-2, Math.min(9, deg));
        motif.push({ s: half * 16 + s, deg, len: Math.max(1, Math.min(nxt - s, pick(r, [2, 3, 4]))) });
      });
    }
    for (let bar = 0; bar < bars; bar += 2) {
      const last = bar + 2 >= bars;
      motif.forEach((m, i) => {
        // land each bar on a tone of its chord: the motif bends towards the chord root
        const chord = chordAt(bar + (m.s >= 16 ? 1 : 0));
        let dd = m.deg;
        if (m.s % 16 === 0) dd = chord + pick(r, [0, 2, 4]);
        if (last && i === motif.length - 1) dd = 0; // the phrase ends home
        notes.push({ part: 'melody', step: bar * 16 + m.s, len: m.len, p: pitch(dd, 60), v: m.s % 4 === 0 ? 0.95 : 0.8 });
      });
    }
    parts.push({ id: 'melody', name: 'Melody', detail: 'idea in ' + keyLabel(idea.key, idea.minor, idea.sharp), sounds: [{ part: 'melody', name: 'Melody', synth: ms.melody ?? kit.melody }], notes });
  }
  return parts;
}
