/**
 * The phone app (site/mobile) is plain JavaScript that ships as it is, without a build. Its song
 * model, desktop project and file formats are tested here with the rest of the interface.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript, no types
import * as M from '../../../site/mobile/song.js';
// @ts-expect-error plain JavaScript, no types
import * as F from '../../../site/mobile/files.js';
// @ts-expect-error plain JavaScript, no types
import { CHOICES, SOUNDS } from '../../../site/mobile/sounds.js';
// @ts-expect-error plain JavaScript, no types
import * as E from '../../../site/mobile/effects.js';
// @ts-expect-error plain JavaScript, no types
import * as K from '../../../site/mobile/kits.js';
// @ts-expect-error plain JavaScript, no types
import { fromFl } from '../../../site/mobile/fl.js';
// @ts-expect-error plain JavaScript, no types
import { pitches, tune } from '../../../site/mobile/tune.js';

const lanes = (list: { lane: number }[]) => [...new Set(list.map((e) => e.lane))].sort();
const KICK = 0, BASS = 5, KEYS = 6;

describe('notes on the phone', () => {
  it('every kit names sounds that ship, and starts with a beat', () => {
    for (const kit of M.KITS) {
      kit.use.forEach((s: string, i: number) => expect(CHOICES[M.LANES[i].id], kit.name).toContain(s));
      const song = M.newSong(kit.id);
      expect(M.events(song, { beat: 'A' }, 0, 32).length).toBeGreaterThan(20);
      for (const notes of song.beats.A) for (const n of notes) expect(n.s + n.l).toBeLessThanOrEqual(M.STEPS);
    }
  });

  it('a looping beat repeats, and windows never double or lose a note', () => {
    const song = M.newSong('boombap');
    const whole = M.events(song, { beat: 'A' }, 0, 64);
    const cut = [];
    for (let a = 0; a < 64; a += 1.7) cut.push(...M.events(song, { beat: 'A' }, a, Math.min(64, a + 1.7)));
    expect(cut).toHaveLength(whole.length);
    expect(whole).toHaveLength(M.events(song, { beat: 'A' }, 0, 32).length * 2);
  });

  it('a part plays only its own sounds, and notes stop where the part ends', () => {
    const song = M.newSong('trap');
    expect(lanes(M.events(song, {}, 0, 64))).toEqual([6, 7]);
    song.parts[0].bars = 1;
    song.beats.A[KEYS] = [{ s: 12, l: 12, d: 0 }];
    const last = M.events(song, {}, 0, 16).filter((e: { lane: number }) => e.lane === KEYS);
    expect(last).toEqual([{ at: 12, lane: KEYS, len: 4, midi: 65, v: 1 }]);
  });

  it('swing delays the off sixteenths only', () => {
    const song = M.newSong('trap', { empty: true });
    song.swing = 0.5;
    song.groups[0].on = 1;
    song.beats.A[KICK] = [{ s: 0, l: 1, d: 0 }, { s: 1, l: 1, d: 0 }];
    expect(M.events(song, { beat: 'A' }, 0, 32).map((e: { at: number }) => e.at)).toEqual([0, 1.25]);
  });

  it('a new key moves the tune, and every row stays in the scale', () => {
    const song = M.newSong('trap');
    song.key = 0; song.scale = 'minor';
    expect([0, 1, 2, 7, -1].map((d) => M.midiOf(song, KEYS, d))).toEqual([60, 62, 63, 72, 58]);
    song.scale = 'major'; song.key = 9;
    expect(M.midiOf(song, KEYS, 2)).toBe(61); // C#, in A major
    expect(M.keysOf(song, KEYS, { d: 0, c: 1 })).toEqual([57, 61, 64]);
  });

  it('an 808 plays one note at a time; chords may share a step', () => {
    const song = M.newSong('trap', { empty: true });
    M.putNote(song, 'A', BASS, { s: 0, l: 8, d: 0 });
    M.putNote(song, 'A', BASS, { s: 4, l: 1, d: 3 });
    M.putNote(song, 'A', BASS, { s: 4, l: 1, d: 5 });
    expect(song.beats.A[BASS]).toEqual([{ s: 0, l: 4, d: 0 }, { s: 4, l: 1, d: 5 }]);
    expect(M.roomFor(song, 'A', BASS, song.beats.A[BASS][0])).toBe(4);
    M.putNote(song, 'A', KEYS, { s: 4, d: 0 });
    M.putNote(song, 'A', KEYS, { s: 4, d: 2 });
    expect(song.beats.A[KEYS]).toHaveLength(2);
  });
});

describe('ready-made patterns', () => {
  it('every sound has some to pick from, and picking one changes that sound only', () => {
    for (let lane = 0; lane < 8; lane++) expect(M.patternsOf(lane).length).toBeGreaterThanOrEqual(3);
    const song = M.newSong('trap');
    const before = structuredClone(song.beats.A);
    M.usePattern(song, 'A', KICK, 'club');
    expect(song.beats.A[KICK]).toHaveLength(8);
    expect(song.beats.A.slice(1)).toEqual(before.slice(1));
    song.beats.A[KICK].pop(); // drawing on it must not change the ready-made one
    expect(M.patternsOf(KICK).find((p: { id: string }) => p.id === 'club').notes).toHaveLength(8);
  });

  it('a surprise always changes the drums, hats and tune, and keeps the tune from one style', () => {
    const song = M.newSong('trap');
    for (const r of [0, 0.3, 0.6, 0.99]) {
      const was = structuredClone(song.beats.A);
      M.surprise(song, 'A', () => r);
      for (const group of [[0, 1, 2], [3, 4], [5, 6, 7]]) expect(group.map((l) => song.beats.A[l])).not.toEqual(group.map((l) => was[l]));
      expect(M.KITS.some((k: { beat: unknown[] }) => [5, 6, 7].every((l) => JSON.stringify(k.beat[l]) === JSON.stringify(song.beats.A[l])))).toBe(true);
    }
  });
});

describe('parts', () => {
  it('finds the part under a place in the song', () => {
    const song = M.newSong('trap'); // 4, 8, 8, 4 bars
    expect(M.partAt(song, 63.9).i).toBe(0);
    expect(M.partAt(song, 64)).toMatchObject({ i: 1, step: 0 });
    expect(M.partAt(song, 99999).i).toBe(3);
    song.parts[2].name = 'Verse';
    expect(M.partLabel(song, 2)).toBe('Verse 2');
  });
});

describe('the beats to swipe through', () => {
  const sound = (i: number) => { const s = M.feedBeat(i); return JSON.stringify([s.kit, s.beats.A]); };
  it('are all different, and a number always gives the same beat', () => {
    const all = Array.from({ length: M.FEED }, (_, i) => sound(i));
    expect(new Set(all).size).toBe(M.FEED);
    expect(new Set(Array.from({ length: M.FEED }, (_, i) => M.feedBeat(i).name)).size).toBe(M.FEED);
    expect([sound(M.FEED + 3), sound(-1)]).toEqual([all[3], all[M.FEED - 1]]);
  });
  it('each play a kick, hats and an 808', () => {
    for (let i = 0; i < M.FEED; i++) for (const l of [KICK, 3, BASS]) expect(M.feedBeat(i).beats.A[l].length, `beat ${i}`).toBeGreaterThan(0);
  });
});

type Take = Record<string, unknown> & { id: string; at: number; end: number; track: string };
const take = (id: string, track: string, at: number, dur: number): Take => ({ id, src: id, track, at, name: id, dur: dur + 0.5, trim: 0.5, end: dur + 0.5, nudge: 0, sr: 48000, ch: 1, peak: 0.5, shape: [0, 0.5, 0.25, 0.5] });
/** 150 BPM: ten steps a second. */
const tenASecond = () => { const s = M.newSong('trap'); s.bpm = 150; return s; };

describe('recordings on tracks', () => {
  it('the newest is heard where two on one track overlap, and the older one around it', () => {
    const song = tenASecond();
    const v = song.voices[0].id;
    song.takes = [take('old', v, 0, 10), take('new', v, 30, 2)];
    const heard = () => M.segments(song).map((x: { take: Take; from: number; to: number }) => [x.take.id, x.from, x.to]);
    expect(heard()).toEqual([['old', 0, 30], ['new', 30, 50], ['old', 50, 100]]);
    song.voices.push(M.newVoice('Voice 2'));
    song.takes[1].track = song.voices[1].id;
    expect(heard()).toEqual([['old', 0, 100], ['new', 30, 50]]);
  });
  it('a cut changes nothing you hear, and the pieces move on their own', () => {
    const song = tenASecond();
    song.takes = [take('a', song.voices[0].id, 20, 10)];
    song.takes[0].nudge = 0.1;
    const whole = M.fileTime(song, song.takes[0], 60);
    const rest = M.splitTake(song, song.takes[0], 60);
    expect(M.fileTime(song, rest, 60)).toBeCloseTo(whole, 9);
    expect(M.takeSpan(song, song.takes[0])[1]).toBeCloseTo(60, 9);
    expect(rest.src).toBe('a');
    expect(rest.id).not.toBe('a');
    expect(M.splitTake(song, rest, 60.1)).toBeNull();
  });
  it('the song lasts as long as its longest track', () => {
    const song = tenASecond();
    expect(M.songEnd(song)).toBe(384);
    song.takes = [take('a', song.voices[0].id, 300, 20)];
    expect(M.songEnd(song)).toBe(500);
    song.groups.forEach((g: { on: number }) => { g.on = 0; });
    song.takes = [take('a', song.voices[0].id, 0, 3)];
    expect(M.songEnd(song)).toBe(30);
    expect(M.events(song, {}, 0, 384)).toEqual([]);
  });
});

describe('changing parts', () => {
  it('keeps each voice over the part it was sung for, and leaves audio from the phone alone', () => {
    const song = tenASecond(); // parts start at 0, 64, 192, 320 and end at 384
    const file = M.newVoice('Beat', 'audio');
    song.voices.push(file);
    const v = song.voices[0].id;
    song.takes = [take('verse', v, 70, 2), take('hook', v, 192, 2), take('after', v, 390, 2), take('beat', file.id, 100, 9)];
    const at = () => song.takes.map((t: Take) => t.at);
    M.setBars(song, 0, 8);
    expect(at()).toEqual([134, 256, 454, 100]);
    M.movePart(song, 2, -1); // the hook goes before the verse
    expect(at()).toEqual([262, 128, 454, 100]);
    M.removePart(song, 0);
    expect(at()).toEqual([134, 0, 326, 100]);
    M.removePart(song, 0); // the hook goes: its voice stays, over what comes there now
    expect(at()).toEqual([6, 0, 198, 100]);
    expect(song.takes).toHaveLength(4);
  });
  it('one part always stays, and there is a most', () => {
    const song = M.newSong('trap');
    while (song.parts.length < M.MAX_PARTS) M.addPart(song);
    expect([M.addPart(song), M.copyPart(song, 0)]).toEqual([-1, -1]);
    for (let i = 0; i < 40; i++) M.removePart(song, 0);
    expect(song.parts).toHaveLength(1);
  });
});

describe('beat tracks', () => {
  it('a track can be taken out of one part, muted or removed', () => {
    const song = M.newSong('trap');
    M.putGroup(song.parts[2], 0, false);
    expect(lanes(M.events(song, {}, 192, 320))).toEqual([5, 6, 7]);
    expect(M.groupIn(song.parts[2], 0)).toBe(false);
    song.groups[1].on = 0;
    expect(lanes(M.events(song, {}, 192, 320))).toEqual([6, 7]);
    song.groups[2].mute = 1;
    expect([M.heard(song, 5), M.heard(song, 6), M.heard(song, 7)]).toEqual([false, false, true]);
  });
  it('a beat put under a voice leaves the voice at the same second', () => {
    const song = M.newSong('trap', { empty: true });
    song.takes = [take('a', song.voices[0].id, 40, 3)];
    const before = (40 * 15) / song.bpm;
    M.applyBeat(song, M.feedBeat(2));
    expect((song.takes[0].at * 15) / song.bpm).toBeCloseTo(before, 9);
    expect(song.parts).toHaveLength(4);
    expect(M.hasBeat(song)).toBe(true);
  });
});

describe('opening a stored song', () => {
  it('a saved song comes back the same', () => {
    const song = M.newSong('club');
    song.lyrics = 'words';
    song.takes = [take('a', song.voices[0].id, 12.5, 3)];
    expect(M.repair(JSON.parse(JSON.stringify(song)))).toEqual(song);
  });
  it('a song from before tracks keeps its voice, its older takes and its words', () => {
    const now = M.newSong('trap');
    const { voices: _, groups: __, ...rest } = now;
    const t = { name: 'Take', sr: 48000, dur: 3, trim: 0.5, nudge: 0.02, peak: 0.5, shape: [], part: now.parts[1].id };
    const s = M.repair({ ...rest, v: 1, voice: { style: 'hall', db: -3, mute: 0 }, lyrics: { [now.parts[1].id]: 'one', [now.parts[2].id]: 'two' }, takes: [{ ...t, id: 'a', mute: 1 }, { ...t, id: 'b', mute: 0 }] });
    expect(s.voices).toMatchObject([{ name: 'Voice', style: 'hall', db: -3, mute: 0 }, { name: 'Old takes', mute: 1 }]);
    expect(s.takes).toMatchObject([{ id: 'a', src: 'a', at: 64, end: 3, track: 'old' }, { id: 'b', at: 64, track: 'voice' }]);
    expect(s.lyrics).toBe('one\n\ntwo');
    expect(s.groups.every((g: { on: number }) => g.on)).toBe(true);
    expect(M.repair(structuredClone(s))).toEqual(s);
  });
  it('mends what it can and refuses what is not a song', () => {
    expect(M.repair(null)).toBeNull();
    expect(M.repair({ id: 'x' })).toBeNull();
    const s = M.repair({ id: 'x', parts: [{ id: 'p', bars: 900, beat: 'Z', on: [1] }], bpm: 'fast', sounds: [{ s: '../../evil' }], beats: { A: [[{ s: 99 }, { s: 2 }]] }, takes: [{ id: 't', part: 'gone', dur: 2 }] });
    expect(s.parts[0]).toMatchObject({ bars: 16, beat: 'A' });
    expect(Object.keys(SOUNDS)).toContain(s.sounds[0].s);
    expect(s.beats.A[0]).toEqual([{ s: 2, l: 1, d: 0 }]);
    expect(s.takes).toEqual([]);
    expect(M.events(s, {}, 0, 64).every((e: { at: number }) => Number.isFinite(e.at))).toBe(true);
  });
});

/** One of every effect the phone has. */
const EVERY = E.repairFx([
  ...Object.keys(E.UNITS).filter((t) => E.UNITS[t].make).map(E.newUnit),
  { t: 'eq', on: 1, amt: 50, mix: 60, bands: [{ on: true, type: 'lowcut', f: 120, g: 0, q: 0.7, slope: 24 }, { on: true, type: 'peak', f: 900, g: -6, q: 1, slope: 12 }] },
  { t: 'multi', on: 0, mix: 100, p: { gain: 0, xlh: 200, xml: 200, xmh: 3000, xhl: 3000, lgain: 1, mgain: 2, hgain: 3 } },
  { t: 'level', on: 1, gain: -2 },
]);
/** The song `crates/engine/tests/mobile_song.rs` opens with the real engine. */
function fixture() {
  const song = M.newSong('trap', { name: 'Phone song' });
  song.id = 'fixture';
  song.parts.forEach((p: { id: string }, i: number) => { p.id = `part-${i}`; });
  song.parts[2].beat = 'B';
  song.beats.B = structuredClone(M.KITS[2].beat);
  song.parts[0].bars = 1;
  song.sounds[4].mute = 1;
  Object.assign(song.sounds[1], { pan: -0.4, fx: [E.newUnit('verb'), E.newUnit('comp')] });
  song.beats.A[0][0].v = 0.5;
  M.putNote(song, 'A', KEYS, { s: 12, l: 2, d: 1, x: 1 });
  song.master = -2;
  song.sounds[0].db = 3;
  song.lyrics = 'First line\nSecond line';
  song.voices = [
    { id: 'main', name: 'Voice', kind: 'voice', style: 'clean', tune: M.newTune(), db: 0, mute: 0 },
    { id: 'extra', name: 'Ad-libs', kind: 'voice', style: 'phone', tune: M.newTune(), db: -2, mute: 0 },
    { id: 'mine', name: 'Hook', kind: 'voice', style: 'own', preset: 'Mine', fx: EVERY, tune: { ...M.newTune(), on: 1, key: 3, scale: 'major', speed: 12, shift: 2, fine: -25 }, db: 0, mute: 0 },
  ];
  song.takes = [
    { ...take('a', 'main', 16, 3), nudge: 0.02 },
    { ...take('b', 'main', 24, 1), dur: 3.5 }, // over the middle of the first
    { ...take('b2', 'extra', 40, 1), src: 'b', dur: 3.5 },
    { ...take('b3', 'mine', 64, 1), src: 'b', dur: 3.5 },
  ];
  return song;
}

describe('the desktop project', () => {
  const doc = M.toProject(fixture(), (t: { src: string }) => `Audio/${t.src}.wav`);
  const p = doc.project;

  it('is the file the engine test opens', () => {
    const file = new URL('../../../crates/engine/tests/fixtures/mobile-song.msk', import.meta.url);
    const text = `${JSON.stringify(doc, null, 1)}\n`;
    if (process.env.UPDATE_FIXTURES) writeFileSync(file, text);
    expect(readFileSync(file, 'utf8').replaceAll('\r\n', '\n')).toBe(text);
  });

  it('never uses an id twice, and every link points at something', () => {
    const ids = [...p.tracks, ...p.inserts, ...p.inserts.flatMap((i: { fx: object[] }) => i.fx), ...p.patterns, ...p.sources, ...p.clips, ...p.channels, ...p.markers, ...p.notebook.pages].map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Math.max(...ids)).toBeLessThan(p.nextId);
    const has = (list: { id: number }[], id: number) => list.some((x) => x.id === id);
    for (const c of p.clips) expect(has(c.kind === 'pat' ? p.patterns : p.sources, c.ref)).toBe(true);
    for (const c of p.channels) expect(has(p.sources, c.source) && has(p.inserts, c.insert)).toBe(true);
    for (const t of p.tracks) expect(has(p.inserts, t.insert)).toBe(true);
  });

  it('places recordings where the phone plays them, on a track each voice', () => {
    const clips = p.clips.filter((x: { kind: string }) => x.kind === 'audio');
    expect(clips.map((c: { track: number; start: number }) => [c.track, c.start])).toEqual([[0, 4], [0, 6], [0, 6 + 140 / 60], [1, 10], [2, 16]]);
    expect(clips[0].offset).toBeCloseTo(0.52 * (140 / 60), 9);
    // the first recording goes on after the second at the place it would have reached
    expect(clips[2].offset - clips[0].offset).toBeCloseTo(clips[2].start - clips[0].start, 9);
    expect(p.sources.filter((x: { path: string }) => x.path.startsWith('Audio/'))).toHaveLength(2);
    expect(p.tracks.map((t: { name: string }) => t.name)).toEqual(['Voice', 'Ad-libs', 'Hook', 'Beat']);
  });
});

describe('files', () => {
  it('writes a WAV a player can read', () => {
    const b = F.wav([Float32Array.of(0, 1, -2), Float32Array.of(0.5, 0, 0)], 44100);
    const v = new DataView(b.buffer);
    expect(new TextDecoder().decode(b.slice(0, 4))).toBe('RIFF');
    expect([v.getUint16(22, true), v.getUint32(24, true), v.getUint32(40, true)]).toEqual([2, 44100, 12]);
    expect([0, 1, 2, 3, 4, 5].map((i) => v.getInt16(44 + i * 2, true))).toEqual([0, 16384, 32767, 0, -32767, 0]);
  });
  it('checks its ZIP the standard way', () => {
    expect(F.crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });
  it('names files safely', () => {
    expect(M.fileName('a/b: "c"?')).toBe('a_b_ _c__');
    expect(M.fileName('...')).toBe('_');
    expect(M.fileName('CON')).toBe('_CON');
  });
});

describe('the timing check', () => {
  const sr = 48000;
  const times = [0.4, 1, 1.6, 2.2, 2.8];
  const heard = (delay: number, loud = 0.3, hiss = 0.004) => {
    let seed = 1;
    const noise = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647) * 2 - 1; };
    const f = Float32Array.from({ length: sr * 3.6 }, () => noise() * hiss);
    for (const t of times) for (let i = 0; i < sr * 0.05; i++) f[Math.round((t + delay) * sr) + i] += loud * Math.exp(-i / 600) * Math.sin(i * 0.23);
    return F.int16(f);
  };
  it('measures how late the clicks come back', () => {
    for (const d of [0.008, 0.045, 0.21]) expect(Math.abs(F.findDelay(heard(d), sr, times) - d)).toBeLessThan(0.002);
  });
  it('says nothing rather than guess when it heard no clicks', () => {
    expect(F.findDelay(heard(0.05, 0), sr, times)).toBeNull();
    expect(F.findDelay(new Int16Array(sr * 3), sr, times)).toBeNull();
  });
});

describe('the Mixer and the Piano roll', () => {
  const KEY = 60 + 5; // F, the root of the keys in the first style
  it('a key is found again from its number, on the scale and between', () => {
    const song = M.newSong('trap', {});
    for (const lane of [BASS, KEYS, 7]) {
      for (let midi = M.midiOf(song, lane, -14); midi <= M.midiOf(song, lane, 21); midi++) {
        const { d, x } = M.degreeOf(song, lane, midi);
        expect(M.midiOf(song, lane, d) + x).toBe(midi);
        expect([0, 1]).toContain(x);
      }
    }
    expect(M.degreeOf(song, KEYS, KEY)).toEqual({ d: 0, x: 0 });
  });
  it('a note off the scale and a quiet one play, save and go to the desktop', () => {
    const song = M.newSong('trap', { empty: true });
    song.groups[2].on = 1;
    M.putNote(song, 'A', KEYS, { s: 0, d: 0 });
    M.putNote(song, 'A', KEYS, { s: 0, d: 0, x: 1, v: 0.5 });
    const heard = (s: unknown) => M.events(s, { beat: 'A' }, 0, 32).map((e: { midi: number; v: number }) => [e.midi, e.v]);
    expect(heard(song)).toEqual([[KEY, 1], [KEY + 1, 0.5]]);
    expect(heard(M.repair(JSON.parse(JSON.stringify(song))))).toEqual(heard(song));
    expect(M.toProject(song, () => 'a.wav').project.patterns[0].notes.map((n: { p: number; v: number }) => [n.p, n.v])).toEqual(heard(song));
    expect(M.noteAt(song, 'A', KEYS, 0, 0, 1).v).toBe(0.5);
  });
  it('solo silences the rest, and one sound comes back alone out of a muted track', () => {
    const song = fixture();
    song.sounds[1].solo = 1;
    expect(M.LANES.map((_: unknown, i: number) => M.heard(song, i)).filter(Boolean)).toHaveLength(1);
    expect(M.voiceHeard(song, song.voices[0])).toBe(false);
    song.voices[0].solo = 1;
    expect(M.voiceHeard(song, song.voices[0])).toBe(true);
    const other = M.newSong('trap', {});
    other.groups[0].mute = 1;
    M.muteLane(other, 3, false);
    expect([0, 1, 2, 3, 4].map((i) => M.heard(other, i))).toEqual([false, false, false, true, false]);
  });
  it('pan, effects on a drum and the master volume are kept and go to the desktop', () => {
    const song = M.newSong('trap', {});
    Object.assign(song.sounds[1], { pan: -0.5, fx: [E.newUnit('verb')] });
    Object.assign(song.voices[0], { pan: 0.25 });
    song.master = -6;
    expect(M.repair(JSON.parse(JSON.stringify(song)))).toEqual(song);
    const { inserts } = M.toProject(song, () => 'a.wav').project;
    expect(2 * inserts[0].vol ** 3).toBeCloseTo(10 ** (-6 / 20), 6);
    expect(inserts[2]).toMatchObject({ name: 'Snare', pan: -0.5 });
    expect(inserts[2].fx).toHaveLength(1);
  });
  it('the volume of a whole beat track moves into its faders when an older song opens', () => {
    const song = M.newSong('trap', {});
    song.groups[0].db = -4;
    const was = [0, 1, 2, 3, 4, 5].map((i) => M.laneDb(song, i));
    const now = M.repair(JSON.parse(JSON.stringify(song)));
    expect(now.groups[0].db).toBe(0);
    expect([0, 1, 2, 3, 4, 5].map((i) => M.laneDb(now, i))).toEqual(was);
  });
});

/** An FL file: a header, then events `[id, bytes]`. */
function flFile(kind: number, events: [number, number[]][]) {
  const u32 = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
  const body = events.flatMap(([id, d]) => (id < 192 ? [id, ...d] : [id, (d.length & 127) | 128, d.length >> 7, ...d]));
  return new Uint8Array([...'FLhd'].map((c) => c.charCodeAt(0)).concat(u32(6), [kind, 0, 1, 0, 96, 0], [...'FLdt'].map((c) => c.charCodeAt(0)), u32(body.length), body));
}
const ascii = (s: string) => [...s, '\0'].map((c) => c.charCodeAt(0));
const words = (...v: number[]) => [...new Uint8Array(Int32Array.from(v).buffer)];
const plugin = (name: string, slot: number, data: number[]): [number, number[]][] => [[201, ascii(name)], [212, words(0, slot)], [213, data]];
const rec = (id: number, slot: number, v: number) => [0, 0, 0, 0, id, 0, slot, 0, ...words(v)];

describe('FL Studio presets', () => {
  const COMP = words(3, -200, 40, 30, 50, 120, 0, 0);
  it('load their effects in slot order, with the slot\'s mix, and say what was left out', () => {
    const vst = [...words(0), ...words(54, 9, 0), ...[...'Fresh Air'].map((c) => c.charCodeAt(0))];
    const got = fromFl(flFile(0x40, [
      ...plugin('Soundgoodizer', 2, words(3, 1, 400)), ...plugin('Fruity Compressor', 0, COMP), ...plugin('Fruity Wrapper', 3, vst), ...plugin('Fruity Compressor', 4, COMP),
      [225, [...rec(192, 0, 12800), ...rec(1, 0, 6400), ...rec(0, 4, 0)]],
    ]));
    expect(got.fx.map((u: { t: string }) => u.t)).toEqual(['comp', 'loud']); // the one in slot 4 is off
    expect(got.fx[0]).toMatchObject({ thr: -20, ratio: 4, gain: 3, att: 5, rel: 120, mix: 50 });
    expect(got.fx[1]).toMatchObject({ amt: 40, kind: 1 });
    expect(got.skipped).toEqual(['Fresh Air']);
    expect(got.db).toBeCloseTo(0, 5);
  });
  it('explain a file that is something else', () => {
    expect(() => fromFl(new Uint8Array(40))).toThrow(/not an FL Studio preset/);
    expect(() => fromFl(flFile(0x20, []))).toThrow(/instrument/);
    expect(() => fromFl(flFile(0x40, []))).toThrow(/no effects/);
  });
  it('are read by the same code as on the desktop', () => {
    const src = readFileSync(new URL('../lib/flSettings.ts', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    const made = readFileSync(new URL('../../../site/mobile/fl-settings.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
    const js = ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, removeComments: true, newLine: ts.NewLineKind.LineFeed } }).outputText;
    expect(made.slice(made.indexOf('\n') + 1), 'run node scripts/build-mobile-fl.mjs').toBe(js);
  });
});

describe('voice effects', () => {
  it('a stored list is made safe, and a safe one stays as it is', () => {
    expect(E.repairFx(EVERY)).toEqual(EVERY);
    expect(E.repairFx([{ t: 'nope' }, null, { t: 'eq', bands: [] }, { t: 'echo', on: 1, fb: 900, steps: 'x' }])).toEqual([{ ...E.newUnit('echo'), fb: 90 }]);
  });
  it('a song keeps its own effects, auto-tune and sounds', () => {
    const song = fixture();
    M.putSound(song, 0, { id: 'lib-1', name: 'My kick', root: 60, dur: 0.4, sr: 44100, ch: 2 });
    const back = M.repair(JSON.parse(JSON.stringify(song)));
    expect(back.voices).toEqual(M.repair(back).voices);
    expect(back.voices[2]).toMatchObject({ style: 'own', tune: { on: 1, key: 3, scale: 'major', speed: 12, shift: 2, fine: -25 }, fx: EVERY });
    expect(back.sounds[0]).toEqual(song.sounds[0]);
    M.putSound(song, 0, 'own-kick-tight');
    expect(song.sounds[0].own).toBeUndefined();
  });
  it('own sounds go to the desktop as files, and a lost one becomes ours', () => {
    const song = fixture();
    M.putSound(song, 0, { id: 'lib-1', name: 'My kick', root: 60, dur: 0.4, sr: 44100, ch: 2 });
    const path = (own?: (id: string) => string) => M.toProject(song, () => 'a.wav', own).project.sources[0].path;
    expect(path(() => 'Audio/kick.wav')).toBe('Audio/kick.wav');
    expect(path()).toBe('lib:Standard/own-kick-heavy.flac');
  });
});

describe('auto-tune', () => {
  const sr = 24000;
  const sing = (midi: number) => { let p = 0; return Float32Array.from({ length: sr * 1.5 }, (_, i) => { p += (440 * 2 ** ((midi + 0.2 * Math.sin((i / sr) * 34) - 69) / 12)) / sr; let v = 0; for (let k = 1; k < 9; k++) v += Math.sin(2 * Math.PI * k * p) / k; return v * 0.2; }); };
  const heard = (x: Float32Array) => { const m = [...pitches(x, sr)].slice(20, 130).filter(Boolean).map((f: number) => 69 + 12 * Math.log2(f / 440)).sort((a, b) => a - b); return [m[5], m.at(-6)!]; };
  it('puts a wobbly note between two keys on the nearest one in the song\'s key', () => {
    const [low, high] = heard(tune([sing(60.7)], sr, { key: 9, scale: 'minor', glide: 0 })[0]); // C# is not in A minor
    expect(low).toBeGreaterThan(59.9);
    expect(high).toBeLessThan(60.1);
  });
  it('goes to the key you choose, part of the way, and up or down with the detune', () => {
    const at = (how: object) => { const [low, high] = heard(tune([sing(60.7)], sr, { key: 9, scale: 'minor', glide: 0, ...how })[0]); return (low + high) / 2; };
    expect(at({ scale: 'every' })).toBeCloseTo(61, 0.9);
    expect(Math.abs(at({ key: 3, scale: 'major' }) - 60)).toBeLessThan(0.12); // Eb major has C, not C#
    expect(Math.abs(at({ amount: 0 }) - 60.7)).toBeLessThan(0.15);
    expect(Math.abs(at({ shift: 3 }) - 63)).toBeLessThan(0.12);
    expect(Math.abs(at({ shift: -0.4 }) - 59.6)).toBeLessThan(0.12);
  });
  it('follows the song until a key is chosen, and older songs keep their sound', () => {
    const song = M.newSong('trap', {});
    const [v] = song.voices;
    v.tune.on = 1;
    expect(M.tuneOf(song, v)).toMatchObject({ key: song.key, scale: song.scale });
    const was = M.tunedId(song, v, 'a');
    Object.assign(v.tune, { key: 3, scale: 'major' });
    expect(M.tunedId(song, v, 'a')).not.toBe(was);
    expect(M.keyText(3, 'major')).toBe('Eb major');
    const old = (tune: unknown) => M.repair({ ...JSON.parse(JSON.stringify(song)), voices: [{ ...v, tune }] }).voices[0].tune;
    expect(old(0)).toMatchObject({ on: 0 });
    expect(old(1)).toMatchObject({ on: 1, key: null, speed: 90 });
    expect(old(2)).toMatchObject({ on: 1, key: null, speed: 0 });
    expect(old({ on: 1, key: 40, speed: 9999, fine: 'x' })).toMatchObject({ key: null, speed: 400, fine: 0 });
  });
  it('puts a sound file on Mixer track 1, the voices after it and the beat last', () => {
    const song = fixture();
    song.voices.push({ ...M.newVoice('My beat', 'audio'), id: 'file' });
    song.takes.push(take('f', 'file', 0, 5));
    const q = M.toProject(song, () => 'a.wav').project;
    expect(q.inserts.map((i: { name: string }) => i.name).slice(0, 6)).toEqual(['Master', 'My beat', 'Voice', 'Ad-libs', 'Hook', 'Kick']);
    expect(q.tracks.map((t: { name: string }) => t.name)).toEqual(['My beat', 'Voice', 'Ad-libs', 'Hook', 'Beat']);
    for (const c of q.clips) expect(q.tracks[c.track].name === 'Beat').toBe(c.kind === 'pat');
    expect(q.inserts[4].fx[0].params).toEqual({ key: 3, scale: 1, retune: 12, amount: 100, transpose: 1.75 });
  });
  it('leaves breath and silence alone', () => {
    let seed = 1;
    const x = Float32Array.from({ length: sr }, (_, i) => { seed = (seed * 48271) % 2147483647; return (seed / 2147483647 - 0.5) * 0.1 * (i > sr / 2 ? 1 : 0); });
    const [y] = tune([x], sr, { key: 0, scale: 'minor', glide: 0 });
    for (let i = 300; i < sr - 300; i++) if (Math.abs(y[i] - x[i]) > 1e-4) throw new Error(`changed at ${i}`);
  });
});

describe('drum kits', () => {
  it('sorts sounds onto pads by their names, then their folders', () => {
    const names = ['Kit/Kicks/boom.wav', 'KICK_02 (hard).wav', 'Kit/OpenHats/zip.wav', 'Open Hat 3.wav', 'hihat_closed.wav', 'Snares/808 snare.wav', 'Spinz 808 C.wav', 'clap-1.wav', 'loops/kick loop 140bpm.wav', 'FX/whoosh.wav'];
    expect(names.map(K.laneOf)).toEqual([0, 0, 4, 4, 3, 5, 5, 2, -1, -1]);
    expect(K.nameOf('Kit/01 Boom_kick [@someone].wav')).toBe('01 Boom kick');
    expect(K.rootOf('808 F#.wav', new Int16Array(10), 44100, 5)).toBe(30);
    expect(K.rootOf('808 A.wav', new Int16Array(10), 44100, 5)).toBe(33);
  });
  it('opens a ZIP file by file', async () => {
    const bytes = new TextEncoder().encode('hello');
    const list = await K.unzip(new Blob(F.zip([{ name: 'Kit/kick.wav', bytes }, { name: '__MACOSX/._kick.wav', bytes }])));
    expect(list.map((x: { name: string }) => x.name)).toEqual(['Kit/kick.wav']);
    expect(await (await list[0].open()).text()).toBe('hello');
    await expect(K.unzip(new Blob(['not a zip at all, only some words in a file']))).rejects.toThrow(/could not be read/);
  });
});
