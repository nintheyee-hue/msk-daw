// Playing, recording and rendering, on the browser's own audio engine.
import { LANES, RELEASE, STEPS, VOICES, events, fileTime, gainOf, heard, laneDb, midiOf, segments, songEnd, soundOf, tunedId, voiceHeard } from './song.js';
import { SOUNDS } from './sounds.js';
import { LOOK, connect, filter, lateness, space } from './effects.js';
import { loadAudio } from './store.js';
import { findDelay, int16, shapeOf } from './files.js';

/** Sound kept from before the part starts, so an early first word is there and a take can be nudged. */
const LEAD_IN = 0.5;
const COUNT_IN = 4; // beats
const buffers = new Map();
const loading = new Map();

export function loadSound(ctx, name) {
  if (buffers.has(name)) return Promise.resolve(buffers.get(name));
  if (!loading.has(name)) {
    loading.set(name, name.startsWith('lib-') ? loadAudio(name)
      .then((x) => { if (x?.pcm) buffers.set(name, bufferOf(ctx, x)); return buffers.get(name); }) // gone from the phone: silent
      .finally(() => loading.delete(name)) : fetch(`sounds/${name}.flac`)
      .then((r) => { if (!r.ok) throw new Error(`The sound ${SOUNDS[name].name} did not load`); return r.arrayBuffer(); })
      .then((b) => ctx.decodeAudioData(b))
      .then((b) => { buffers.set(name, b); return b; })
      .finally(() => loading.delete(name)));
  }
  return loading.get(name);
}

const ready = new WeakMap(); // recordings as the browser plays them
function bufferOf(ctx, audio) {
  if (!ready.has(audio)) {
    const channels = [audio.pcm, audio.right].filter(Boolean);
    const buffer = ctx.createBuffer(channels.length, audio.pcm.length, audio.sr);
    channels.forEach((pcm, c) => { const d = buffer.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = pcm[i] / 32768; });
    ready.set(audio, buffer);
  }
  return ready.get(audio);
}

/** The mixer: a fader per sound, and one with effects per voice track, into a limiter. */
export class Mix {
  constructor(ctx) {
    this.ctx = ctx;
    this.out = ctx.createDynamicsCompressor();
    Object.assign(this.out.threshold, { value: -2 }); this.out.knee.value = 0; this.out.ratio.value = 20; this.out.attack.value = 0.002; this.out.release.value = 0.08;
    this.trim = ctx.createGain();
    this.trim.gain.value = 0.9;
    this.out.connect(this.trim).connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.connect(this.out);
    /** What the meters listen to: a strip's name (a lane, a voice's id or `master`) and its sound. */
    this.ears = new Map();
    this.hear('master', this.trim);
    this.lanes = LANES.map((_, i) => this.strip(i));
    this.voices = new Map();
    this.cut = new Map();
  }
  hear(name, node) {
    if (!this.ctx.resume || this.ctx.startRendering) return; // only the live mixer is looked at
    const ear = this.ctx.createAnalyser();
    ear.fftSize = 1024;
    node.connect(ear);
    this.ears.set(name, ear);
  }
  /** One channel strip: in, effects, fader, pan, master. */
  strip(name) {
    const { ctx } = this;
    const s = { input: ctx.createGain(), fader: ctx.createGain(), pan: ctx.createStereoPanner(), chain: [], sources: [], style: null, late: 0 };
    s.pan.channelCount = 2;
    s.pan.channelCountMode = 'explicit'; // a sound in one channel is as loud in the middle as one in two
    s.fader.connect(s.pan).connect(this.master);
    this.hear(name, s.pan);
    return s;
  }
  set(song, now = false) {
    const to = (p, v) => (now ? (p.value = v) : p.setTargetAtTime(v, this.ctx.currentTime, 0.015));
    const step = 15 / song.bpm;
    to(this.master.gain, gainOf(song.master ?? 0));
    this.lanes.forEach((s, i) => { to(s.fader.gain, heard(song, i) ? gainOf(laneDb(song, i)) : 0); to(s.pan.pan, song.sounds[i].pan ?? 0); this.dress(s, 'own', song.sounds[i].fx ?? [], step, now); });
    for (const v of song.voices) {
      let strip = this.voices.get(v.id);
      if (!strip) {
        strip = this.strip(v.id);
        strip.fader.gain.value = voiceHeard(song, v) ? gainOf(v.db) : 0;
        this.voices.set(v.id, strip);
      }
      to(strip.fader.gain, voiceHeard(song, v) ? gainOf(v.db) : 0);
      to(strip.pan.pan, v.pan ?? 0);
      this.dress(strip, v.style, v.fx, step, now);
    }
    for (const [id, strip] of this.voices) if (!song.voices.some((v) => v.id === id)) { clearTimeout(strip.soon); this.clear(strip); strip.gone = true; strip.input.disconnect(); strip.fader.disconnect(); strip.pan.disconnect(); this.voices.delete(id); this.ears.delete(id); }
  }
  /** Gives a strip its effects, when they are not the ones it has. */
  dress(strip, sound, fx, step, now) {
    const style = sound === 'own' ? JSON.stringify(fx) + (fx.some((u) => u.t === 'echo') ? step : '') : sound;
    clearTimeout(strip.soon);
    if (strip.style === style) return;
    const build = () => { if (sound === 'own') this.setFx(strip, fx, step); else this.setStyle(strip, sound); strip.style = style; };
    // a knob being turned makes a new chain a few times a second, not on every move
    if (now || strip.style == null) build(); else strip.soon = setTimeout(() => { if (!strip.gone) build(); }, 90);
  }
  clear(strip) {
    strip.input.disconnect();
    strip.chain.forEach((n) => n.disconnect());
    strip.sources.forEach((n) => n.stop());
    strip.chain = [];
    strip.sources = [];
  }
  setFx(strip, fx, step) {
    this.clear(strip);
    const made = connect(this.ctx, strip.input, strip.fader, fx, step);
    strip.chain = made.nodes;
    strip.sources = made.sources;
    strip.late = lateness(fx);
  }
  setStyle(strip, style) {
    const { ctx } = this;
    const v = VOICES[style];
    this.clear(strip);
    strip.late = v.comp ? LOOK : 0;
    const add = (n) => { strip.chain.push(n); return n; };
    if (!v.comp) { strip.input.connect(strip.fader); return; }
    let at = strip.input;
    const then = (n) => { at.connect(add(n)); at = n; };
    then(filter(ctx, 'highpass', v.cut));
    for (const [type, f, g, q] of v.bands) then(filter(ctx, type === 'peak' ? 'peaking' : type, f, g, q));
    if (v.high) then(filter(ctx, 'lowpass', v.high));
    const c = ctx.createDynamicsCompressor();
    c.threshold.value = v.comp[0]; c.ratio.value = v.comp[1]; c.attack.value = 0.005; c.release.value = 0.12; c.knee.value = 6;
    then(c);
    at.connect(strip.fader);
    if (v.verb) {
      const send = add(ctx.createGain());
      const pre = add(ctx.createDelay(0.1));
      const conv = add(ctx.createConvolver());
      send.gain.value = v.verb / 100; pre.delayTime.value = 0.02; conv.buffer = space(ctx, v.size);
      at.connect(send).connect(pre).connect(add(filter(ctx, 'highpass', 250))).connect(conv).connect(strip.fader);
    }
  }
  /** Starts one note. `secs` is how long it is held (drums ring out). */
  note(song, lane, midi, when, secs, held = false, v = 1) {
    const kind = LANES[lane];
    const name = song.sounds[lane].s;
    const buffer = buffers.get(name);
    if (!buffer) return;
    const { ctx } = this;
    const src = ctx.createBufferSource();
    const g = ctx.createGain();
    src.buffer = buffer;
    g.gain.value = v;
    if (kind.base != null) {
      src.playbackRate.value = 2 ** ((midi - soundOf(song.sounds[lane]).root) / 12);
      g.gain.setValueAtTime(v, when);
      g.gain.setTargetAtTime(0, when + secs, RELEASE / 4);
    }
    if (kind.cut) {
      const last = this.cut.get(kind.cut);
      if (last && last.when <= when) { last.g.gain.cancelScheduledValues(when); last.g.gain.setTargetAtTime(0, when, 0.003); last.src.stop(when + 0.03); }
      this.cut.set(kind.cut, { g, src, when });
    }
    src.connect(g).connect(this.lanes[lane].input);
    src.onended = () => g.disconnect();
    src.start(when);
    if (kind.base != null) src.stop(when + secs + RELEASE * 2);
    if (held && kind.base != null) {
      src.release = () => {
        const t = this.ctx.currentTime;
        g.gain.cancelScheduledValues(t);
        g.gain.setTargetAtTime(0, Math.max(t, when + 0.06), RELEASE / 4);
        src.stop(Math.max(t, when + 0.06) + RELEASE * 2);
      };
    }
    return src;
  }
  /** When to start a sound so that it leaves its effects at `when`. */
  early(lane, when) { return Math.max(this.ctx.currentTime, when - this.lanes[lane].late); }
  /** Plays a piece of a recording: `secs` of it from `offset`, joining part-way when `at` has passed. */
  piece(audio, voice, at, offset, secs, now) {
    const { ctx } = this;
    const strip = this.voices.get(voice);
    at -= strip?.late ?? 0; // through the effects it comes out right on time
    const when = Math.max(now, at);
    const left = secs - (when - at);
    if (!strip || left <= 0.01) return null;
    const src = ctx.createBufferSource();
    src.buffer = bufferOf(ctx, audio);
    const g = ctx.createGain();
    src.connect(g).connect(strip.input);
    src.onended = () => g.disconnect();
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(1, when + 0.006);
    g.gain.setValueAtTime(1, Math.max(when + 0.006, when + left - 0.006));
    g.gain.linearRampToValueAtTime(0, when + left);
    src.start(when, offset + (when - at), left);
    return src;
  }
  /** Every piece of every recording from `now` on. `zero` is when the song's first step is. */
  pieces(song, files, zero, now, skip) {
    const step = 15 / song.bpm;
    return segments(song).filter((x) => files.has(x.take.src) && x.voice.id !== skip)
      .map((x) => this.piece(files.get(tunedId(song, x.voice, x.take.src)) ?? files.get(x.take.src), x.voice.id, zero + x.from * step, fileTime(song, x.take, x.from), (x.to - x.from) * step, now));
  }
  click(when, strong, loud = 0.5) {
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.frequency.value = strong ? 1760 : 1175;
    g.gain.setValueAtTime(loud, when);
    g.gain.exponentialRampToValueAtTime(0.001, when + 0.05);
    o.connect(g).connect(this.out);
    o.start(when);
    o.stop(when + 0.06);
    return o;
  }
}

const session = (type) => { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch { /* not every browser has it */ } };

export class Player {
  playing = false;
  mode = {};
  song = null;
  onstop = () => {};
  #ctx; #mix; #timer; #next; #zero; #live = new Set(); #waiting = 0;

  async wake() {
    if (!this.#ctx) {
      session('playback'); // sound even with the ringer switched off
      this.#ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
      this.#mix = new Mix(this.#ctx);
      this.#ctx.onstatechange = () => { if (this.#ctx.state === 'interrupted' && this.playing) this.stop(true); };
    }
    if (this.#ctx.state !== 'running') await this.#ctx.resume();
    return this.#ctx;
  }
  async load(song) {
    await this.wake();
    this.song = song;
    this.#mix.set(song, !this.playing);
    this.#route();
    await Promise.all(song.sounds.map((x) => loadSound(this.#ctx, x.s)));
  }
  /** Call after any change to the song: faders and the voice sound follow at once. */
  changed(song) { this.song = song; this.#mix?.set(song); this.#route(); }
  /** How loud a strip is at this moment, 0 to 1 and over. */
  loud(name) {
    const ear = this.#mix?.ears.get(name);
    if (!ear) return 0;
    ear.getFloatTimeDomainData(this.#wave);
    let p = 0;
    for (const v of this.#wave) p = Math.max(p, Math.abs(v));
    return p;
  }
  #wave = new Float32Array(1024);
  get step() { return 15 / this.song.bpm; }
  /** Seconds between the sound being made and being heard, as far as the browser knows. */
  get lag() { return this.#ctx ? (this.#ctx.outputLatency || 0) + (this.#ctx.baseLatency || 0) : 0; }

  /** What is heard now, in steps (below zero during a count-in). */
  get position() {
    if (!this.playing) return 0;
    const at = (this.#ctx.currentTime - this.lag - this.#zero) / this.#spb;
    return this.mode.beat && at >= 0 ? at % STEPS : at;
  }
  #spb = 0.1;
  #endless = false;
  clicking = false;
  /** Lanes held down with Roll on: `lane -> { degree, chord }`. They play on every step, and `onroll` says when. */
  rolls = new Map();
  onroll = () => {};

  async play(song, mode, from = 0, { countIn = 0, audio = new Map(), open = false, skip = null, click = false } = {}) {
    const ticket = ++this.#waiting;
    await this.load(song);
    if (ticket !== this.#waiting) return false; // stopped or restarted while the sounds loaded
    this.#halt();
    this.mode = mode;
    this.#spb = this.step;
    const start = this.#ctx.currentTime + 0.06 + countIn * 4 * this.#spb;
    this.#zero = start - from * this.#spb;
    this.#next = from;
    this.#endless = open;
    this.clicking = click;
    this.playing = true;
    for (let i = 0; i < countIn; i++) this.#keep(this.#mix.click(start - (countIn - i) * 4 * this.#spb, i % 4 === 0));
    if (!mode.beat) for (const node of this.#mix.pieces(song, audio, this.#zero, start, skip)) this.#keep(node);
    this.#tick();
    this.#timer = setInterval(() => this.#tick(), 25);
    return start;
  }
  #keep(node) { if (node) { this.#live.add(node); node.addEventListener('ended', () => this.#live.delete(node)); } }
  #tick() {
    const { song } = this;
    if (this.step !== this.#spb) { // the tempo moved: carry on from the same place
      const now = this.#ctx.currentTime;
      const at = (now - this.#zero) / this.#spb;
      this.#spb = this.step;
      this.#zero = now - at * this.#spb;
    }
    const end = this.mode.beat || this.#endless ? Infinity : songEnd(song);
    // a page in the background only wakes once a second
    const ahead = document.hidden ? 1.4 : Math.max(0.12, this.#spb * 0.7);
    const to = Math.min(end, (this.#ctx.currentTime + ahead - this.#zero) / this.#spb);
    if (to > this.#next) {
      for (const e of events(song, this.mode, this.#next, to)) {
        const when = Math.max(this.#ctx.currentTime, this.#zero + e.at * this.#spb);
        this.#keep(this.#mix.note(song, e.lane, e.midi, this.#mix.early(e.lane, when), e.len * this.#spb, false, e.v));
      }
      for (let s = Math.ceil(this.#next); s < to; s++) {
        const when = Math.max(this.#ctx.currentTime, this.#zero + s * this.#spb);
        if (this.clicking && s % 4 === 0) this.#keep(this.#mix.click(when, s % 16 === 0, 0.2));
        for (const lane of this.rolls.keys()) {
          if (!song.beats[this.mode.beat]?.[lane].some((n) => n.s === s % STEPS)) this.#keep(this.#mix.note(song, lane, midiOf(song, lane, 0), when, 0.2));
          this.onroll(lane, s % STEPS);
        }
      }
      this.#next = to;
    }
    if ((this.#ctx.currentTime - this.lag - this.#zero) / this.#spb >= end) this.stop(true);
  }
  #halt() {
    clearInterval(this.#timer);
    this.playing = false;
    for (const n of this.#live) { try { n.stop(); } catch { /* it had ended */ } }
    this.#live.clear();
    this.#mix?.cut.clear();
  }
  stop(byItself = false) {
    this.#waiting++;
    const was = this.playing;
    this.#halt();
    if (was) this.onstop(byItself);
  }
  /** Where a finger that comes down now is in the loop, counted on from its start. */
  get beatAt() { return (this.#ctx.currentTime - this.lag - this.#zero) / this.#spb; }
  /** Plays a pad for as long as it is held. Returns what to call when it is let go. */
  press(song, lane, degree = 0, chord = false) {
    if (!this.#ctx || this.#ctx.state !== 'running' || !buffers.has(song.sounds[lane].s)) { this.tap(song, lane, degree, chord); return () => {}; }
    this.song = song;
    const now = this.#ctx.currentTime;
    const notes = (chord ? [0, 2, 4] : [0]).map((up) => this.#mix.note(song, lane, midiOf(song, lane, degree + up), now, 8, true));
    return () => { for (const n of notes) n?.release?.(); };
  }
  /** Plays a pad now. */
  tap(song, lane, degree = 0, chord = false, x = 0) {
    if (!this.#ctx || this.#ctx.state !== 'running') { this.load(song).then(() => this.tap(song, lane, degree, chord, x)).catch(() => {}); return; }
    this.song = song;
    for (const up of chord ? [0, 2, 4] : [0]) this.#mix.note(song, lane, midiOf(song, lane, degree + up) + x, this.#ctx.currentTime, 0.35);
  }
  /** Plays one sound; `x` is a lane's sound (`{ s, own? }`). */
  async preview(song, lane, x) {
    await this.wake();
    this.#mix.set(song);
    await loadSound(this.#ctx, x.s);
    const sounds = song.sounds.slice();
    sounds[lane] = { ...sounds[lane], own: null, ...x };
    this.#mix.note({ ...song, sounds }, lane, midiOf(song, lane, 0), this.#ctx.currentTime, 0.6);
  }
  /** A short sound file for a pad: without the quiet before it, and as loud as ours. */
  async oneShot(file, most = 8) {
    await this.wake();
    const b = await this.#ctx.decodeAudioData(await file.arrayBuffer());
    const list = Array.from({ length: Math.min(2, b.numberOfChannels) }, (_, c) => b.getChannelData(c));
    const peak = list.reduce((p, x) => x.reduce((q, v) => Math.max(q, Math.abs(v)), p), 0);
    if (!(peak > 0.0005)) throw new Error('That sound is silent.');
    let from = list[0].findIndex((_, i) => list.some((x) => Math.abs(x[i]) > peak * 0.02));
    from = Math.max(0, from - Math.round(b.sampleRate * 0.002));
    const n = Math.min(b.length - from, Math.round(most * b.sampleRate));
    const [pcm, right] = list.map((x) => int16(x.subarray(from, from + n).map((v) => (v * 0.89) / peak)));
    return { audio: { pcm, sr: b.sampleRate, ...(right ? { right } : {}) }, dur: n / b.sampleRate, sr: b.sampleRate, ch: list.length };
  }
  /** A sound file from the phone, as it is stored with a song. */
  async decode(file) {
    await this.wake();
    const b = await this.#ctx.decodeAudioData(await file.arrayBuffer());
    if (b.duration > 600) throw new Error('That file is longer than 10 minutes.');
    const shape = shapeOf(b.getChannelData(0), b.duration);
    return { audio: { pcm: int16(b.getChannelData(0)), sr: b.sampleRate, ...(b.numberOfChannels > 1 ? { right: int16(b.getChannelData(1)) } : {}) }, dur: b.duration, ch: Math.min(2, b.numberOfChannels), sr: b.sampleRate, peak: Math.max(...shape), shape };
  }

  // ── the microphone ──────────────────────────────────────────────────────
  #mic;
  #hearing = null; // the voice track you hear yourself through
  get hearing() { return this.#hearing; }
  /** Lets you hear the microphone through a voice track, with its effects, as an input on the desktop's
   * Mixer does. Null: off. What is recorded stays clean. */
  async hear(track, song) {
    this.#hearing = track;
    if (track && !this.#mic) {
      await this.load(song);
      if (this.#hearing && !this.#mic) { const mic = await this.#open(true); if (!this.#hearing && !this.#rec) this.#close(); else mic.stream.getTracks()[0].onended = () => { if (this.#mic === mic && !this.#rec) { this.#hearing = null; this.#close(); this.onhear(); } }; }
    }
    this.#route();
    if (!this.#hearing && !this.#rec && !this.#opening) this.#close();
  }
  onhear = () => {};
  #opening = false;
  #route() {
    const mic = this.#mic;
    if (!mic) return;
    const to = this.#hearing == null ? null : this.#mix.voices.get(this.#hearing)?.input ?? null;
    if (mic.to === to) return;
    mic.ear.disconnect();
    mic.to = to;
    if (to) mic.ear.connect(to);
  }
  async #open(headphones) {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot record. Open the page in Safari or Chrome.');
    session('play-and-record');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: !headphones, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    } catch (e) {
      session('playback');
      if (e.name === 'NotAllowedError') throw new Error('The microphone is blocked. Allow it for this page in your browser settings, then try again.');
      if (e.name === 'NotFoundError') throw new Error('No microphone was found.');
      throw new Error('The microphone did not open. Close other apps that use it, then try again.');
    }
    try {
      await this.wake();
      if (!this.#ctx.recorderReady) { await this.#ctx.audioWorklet.addModule('recorder.js'); this.#ctx.recorderReady = true; }
      const input = this.#ctx.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(this.#ctx, 'recorder', { numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
      const quiet = this.#ctx.createGain();
      quiet.gain.value = 0;
      input.connect(node).connect(quiet).connect(this.#ctx.destination); // it only runs while connected
      const ear = this.#ctx.createGain();
      input.connect(ear);
      const mic = { stream, input, node, quiet, ear, to: null, headphones, keep: false, chunks: [], level: 0 };
      node.port.onmessage = ({ data }) => { if (mic.keep) mic.chunks.push(data); let p = 0; for (const v of data.data) p = Math.max(p, Math.abs(v)); mic.level = Math.max(p, mic.level * 0.9); };
      this.#mic = mic;
      return mic;
    } catch (e) {
      stream.getTracks().forEach((t) => t.stop());
      session('playback');
      throw e;
    }
  }
  #close() {
    const mic = this.#mic;
    this.#mic = null;
    if (!mic) return null;
    mic.node.port.onmessage = null;
    [mic.input, mic.node, mic.quiet, mic.ear].forEach((n) => n.disconnect());
    mic.stream.getTracks().forEach((t) => t.stop());
    session('playback');
    return mic;
  }
  get level() { return this.#mic?.level ?? 0; }
  /** The recorded sound from `from` seconds (on the audio clock) on. */
  #cut(mic, from) {
    const sr = this.#ctx.sampleRate;
    const first = Math.round(from * sr);
    const used = mic.chunks.filter((c) => c.frame + c.data.length > first);
    if (!used.length) return null;
    const last = used.at(-1);
    const out = new Float32Array(Math.max(0, last.frame + last.data.length - first));
    for (const c of used) { const at = c.frame - first; out.set(at < 0 ? c.data.subarray(-at) : c.data, Math.max(0, at)); }
    return { pcm: int16(out), sr };
  }

  #rec;
  /** Counts in, then records on `track` from step `at` until it is stopped. `finish()` gives the recording. */
  async record(song, { at, track, audio, headphones, delay, onend }) {
    this.stop();
    await this.load(song);
    if (this.#mic && this.#mic.headphones !== headphones) this.#close();
    this.#opening = true;
    let mic;
    try { mic = this.#mic ?? await this.#open(headphones); } finally { this.#opening = false; }
    mic.chunks = [];
    mic.keep = true;
    this.#route();
    const start = await this.play(song, {}, at, { countIn: COUNT_IN, audio, open: true, skip: track });
    if (start === false) { this.#done(); return false; }
    this.#rec = { start, delay: delay ?? this.lag + 0.012 };
    mic.stream.getTracks()[0].onended = () => { if (this.#mic === mic) onend('The microphone was unplugged or taken by another app.'); };
    return true;
  }
  /** The recording is over: the mic closes, unless you still hear yourself. */
  #done() {
    const mic = this.#mic;
    if (mic && this.#hearing != null) { mic.keep = false; return mic; }
    return this.#close();
  }
  get recording() { return !!this.#rec; }
  /** Stops and returns `{ audio, trim, dur, peak, shape }`, or null when nothing was sung yet. */
  finish() {
    const rec = this.#rec;
    this.#rec = null;
    const mic = this.#done();
    this.stop();
    if (!rec || !mic) return null;
    const audio = this.#cut(mic, rec.start + rec.delay - LEAD_IN);
    if (!audio || audio.pcm.length / audio.sr < LEAD_IN + 0.3) return null;
    const shape = shapeOf(audio.pcm, audio.pcm.length / audio.sr);
    return { audio, trim: LEAD_IN, ch: 1, dur: audio.pcm.length / audio.sr, sr: audio.sr, peak: Math.max(...shape), shape };
  }
  /** Plays clicks into the microphone and measures how late they come back. Null: not heard. */
  async measure() {
    this.stop();
    await this.wake();
    this.#hearing = null;
    this.#close();
    const mic = await this.#open(true);
    mic.keep = true;
    const start = this.#ctx.currentTime + 0.6;
    const times = [0, 1, 2, 3, 4].map((i) => 0.4 + i * 0.6);
    times.forEach((t) => this.#mix.click(start + t, true));
    await new Promise((ok) => setTimeout(ok, 4200));
    if (this.#mic !== mic) return null;
    this.#close();
    const heard = this.#cut(mic, start);
    return heard ? findDelay(heard.pcm, heard.sr, times) : null;
  }
}

/** The whole song as stereo audio. */
export async function render(song, audio, rate = 44100) {
  const step = 15 / song.bpm;
  const end = songEnd(song);
  const Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ctx = new Off(2, Math.ceil((end * step + 2) * rate), rate);
  await Promise.all(song.sounds.map((x) => loadSound(ctx, x.s)));
  const mix = new Mix(ctx);
  mix.set(song, true);
  for (const e of events(song, {}, 0, end)) mix.note(song, e.lane, e.midi, mix.early(e.lane, e.at * step), e.len * step, false, e.v);
  mix.pieces(song, audio, 0, 0);
  return ctx.startRendering();
}
