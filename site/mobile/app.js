// The screens. Everything that changes the song goes through `edit`, so undo and saving are in one place.
import * as S from './song.js';
import { CHOICES, SOUNDS } from './sounds.js';
import { Player, render } from './audio.js';
import { wav, zip } from './files.js';
import * as store from './store.js';
import { UNITS, newUnit } from './effects.js';
import { fromFl } from './fl.js';
import { isAudio, isPreset, laneOf, nameOf, rootOf, unzip } from './kits.js';

const { GROUPS, LANES } = S;
const app = document.getElementById('app');
const player = new Player();
const pref = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(`infinite.${k}`)) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(`infinite.${k}`, JSON.stringify(v)); } catch { /* private window */ } },
};

const PX = 3; // width of a step on the timeline
const LONGEST = 600; // seconds a recording can last

/** What is on the screen (never saved with the song). `sel` is the track, `block` what is picked on it,
 * `lane` the sound of the Channel rack and `strip` the one of the Mixer. */
const ui = { view: 'home', mode: 'song', at: pref.get('beat', 0), beat: 'A', lane: 0, oct: 0, zoom: 1, inKey: false, chord: false, cursor: 0, loading: false, songs: [], mine: [], pads: 0, rec: false, roll: false, sel: null, strip: 0, block: null, follow: true };
let song = null;
let pick = null; // the beat on the swiping screen
let kept = false; // whether the song is saved: it is from the first change on
let undo = [];
let redo = [];
let files = new Map(); // sound file id -> { pcm, right?, sr }
let live = null; // the recording going on
let sheet = null;

// ── small DOM helpers ──────────────────────────────────────────────────────
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') for (const [n, x] of Object.entries(v)) el.style.setProperty(n, x);
    else if (k === 'value' || (k in el && typeof v !== 'string')) el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat(9).filter((x) => x != null && x !== false));
  return el;
}
const btn = (label, onclick, props = {}) => h('button', { type: 'button', onclick, ...props }, label);
const svg = (body, box = '0 0 24 24', size = 24, cls = '') => {
  const t = document.createElement('template');
  t.innerHTML = `<svg viewBox="${box}" ${size ? `width="${size}" height="${size}"` : 'preserveAspectRatio="none"'} class="${cls}" aria-hidden="true">${body}</svg>`;
  return t.content.firstChild;
};
const ICON = {
  back: '<path d="M15 5l-7 7 7 7"/>', undo: '<path d="M8 5L4 9l4 4M4 9h10a5 5 0 0 1 0 10H9"/>', plus: '<path d="M12 5v14M5 12h14"/>',
  play: '<path d="M6 3l15 9-15 9z"/>', stop: '<path d="M5 5h14v14H5z"/>', start: '<path d="M5 4h3v16H5zM20 4v16L9 12z"/>', more: '<path d="M12 5v.01M12 12v.01M12 19v.01" stroke-width="3.4"/>',
  mark: '<path d="M12 12c-1.900-2.700-3.700-4.200-6-4.200a4.200 4.200 0 0 0 0 8.400c2.300 0 4.100-1.500 6-4.200s3.700-4.200 6-4.200a4.200 4.200 0 0 1 0 8.400c-2.300 0-4.100-1.500-6-4.200z" stroke-width="1.500"/>', down: '<path d="M5 9l7 7 7-7"/>', zoom: '<path d="M10 4a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM15 15l5 5M10 7.500v5M7.500 10h5"/>',
};
const icon = (n, size) => svg(ICON[n], undefined, size, ['play', 'stop', 'start'].includes(n) ? 'fill' : '');
const pressed = (v) => ({ 'aria-pressed': String(!!v) });

let sayTimer;
function say(text, action) {
  clearTimeout(sayTimer);
  const box = document.getElementById('say');
  box.replaceChildren(h('div', {}, h('span', {}, text), action && btn(action[0], () => { box.replaceChildren(); action[1](); })));
  sayTimer = setTimeout(() => box.replaceChildren(), action ? 7000 : 4500);
}
const fail = (e) => say(e?.message || 'That did not work. Try again.');

// ── changing and saving ────────────────────────────────────────────────────
let saveTimer;
let saving = Promise.resolve();
function save(now) {
  clearTimeout(saveTimer);
  if (!song || !kept) return saving;
  if (!now) { saveTimer = setTimeout(() => save(true), 400); return saving; }
  const copy = structuredClone({ ...song, saved: Date.now() });
  saving = saving.then(() => store.saveSong(copy)).catch(() => say('Your song could not be saved. Free up some space on your phone.'));
  return saving;
}
function keepIt() {
  if (kept) return;
  kept = true;
  store.keep();
  song.name = freeName(song.name);
}
let gesture = null;
/** One undo step. Changes made between `begin` and `end` (a drag) count as one. */
function edit(fn, draw = true) {
  const before = gesture ?? JSON.stringify(song);
  fn();
  if (!gesture) commit(before);
  player.changed(song);
  if (draw) paint();
}
function commit(before) {
  if (JSON.stringify(song) === before) return;
  undo.push(before);
  if (undo.length > 80) undo.shift();
  redo = [];
  keepIt();
  save();
}
const begin = () => { gesture = JSON.stringify(song); };
function end() { const b = gesture; gesture = null; if (b) { commit(b); paint(); } }
function step(from, to, word) {
  if (!from.length) { say(`Nothing to ${word}`); return; }
  const { name } = song; // the name it was saved under stays
  to.push(JSON.stringify(song));
  song = { ...JSON.parse(from.pop()), ...(word === 'undo' && undo.length === 0 ? { name } : {}) };
  ui.block = null;
  player.changed(song);
  again();
  save();
  paint();
  if (word === 'undo') say('Undone', ['Redo', () => step(redo, undo, 'redo')]);
}

// ── playing ────────────────────────────────────────────────────────────────
/** As in FL: Pattern goes round the two bars being made, Song plays the Playlist. */
const looping = () => ui.view !== 'beats' && ui.mode === 'pat';
async function start(from = ui.cursor, countIn = 0) {
  const swiping = ui.view === 'beats';
  const what = swiping ? pick : song;
  const mine = () => (ui.view === 'beats') === swiping && (swiping ? pick : song) === what;
  ui.loading = true;
  ui.follow = true;
  paintPlay();
  try {
    if (looping()) await player.play(what, { beat: ui.beat }, 0, { countIn, click: ui.rec });
    else {
      ui.cursor = from >= S.songEnd(what) - 0.5 ? 0 : from;
      if (!swiping) { await tuned(); if (!mine() || !ui.loading) return; }
      await player.play(what, {}, ui.cursor, { audio: files });
    }
  } catch (e) { if (mine()) fail(navigator.onLine === false ? new Error('This beat needs internet the first time you hear it.') : e); }
  if (mine()) { ui.loading = false; paintPlay(); }
}
const playing = () => player.playing || ui.loading;
function halt() { player.stop(); ui.loading = false; ui.rec = false; player.rolls.clear(); paintPlay(); }
const togglePlay = () => { if (playing()) halt(); else start(); };
function setMode(mode) {
  if (ui.mode === mode || live) return;
  const was = playing();
  halt();
  ui.mode = mode;
  paint();
  if (was) start();
}
/** Makes every auto-tuned recording the song needs and does not have yet. */
let tuner;
const tuning = new Map();
function tuned() {
  const into = files;
  const want = new Map();
  for (const { take, voice } of S.segments(song)) if (voice.tune.on && into.has(take.src)) want.set(S.tunedId(song, voice, take.src), [take.src, S.tuneOf(song, voice)]);
  for (const id of into.keys()) if (id.includes('|') && !want.has(id)) into.delete(id);
  const jobs = [...want].filter(([id]) => !into.has(id)).map(([id, [src, how]]) => {
    if (!tuner) {
      tuner = new Worker('tune-worker.js', { type: 'module' });
      tuner.onmessage = ({ data }) => { tuning.get(data.id)?.done(data); tuning.delete(data.id); };
      tuner.onerror = () => { for (const [k, t] of tuning) t.done({ id: k, error: 'stopped' }); tuning.clear(); tuner = null; };
    }
    if (!tuning.has(id)) {
      let done;
      const job = new Promise((ok) => { done = ok; });
      tuning.set(id, { job, done });
      tuner.postMessage({ id, src, audio: into.get(src), how });
    }
    return tuning.get(id).job.then((r) => { if (r.audio) into.set(id, r.audio); else say('Auto-tune did not work on this phone, so you hear your voice without it.'); });
  });
  if (jobs.length) say('Tuning your voice');
  return Promise.all(jobs).then(() => { if (jobs.length && document.getElementById('say').textContent === 'Tuning your voice') document.getElementById('say').replaceChildren(); });
}
/** Recordings are laid out when playing starts: after moving one, start again from the same place. */
function again() { if (player.playing && !player.mode.beat) start(Math.max(0, player.position)); }
player.onstop = (byItself) => {
  if (live) { finishTake(); return; }
  if (byItself) { ui.cursor = 0; if (ui.view === 'beats' && !document.hidden) { start(0); return; } }
  paintPlay();
};
function seek(at) {
  ui.cursor = Math.max(0, Math.min(S.songEnd(song), at));
  if (player.playing) start(ui.cursor);
}

// ── the frame ──────────────────────────────────────────────────────────────
const VIEWS = { home, beats, list, roll: rollView, rack, pads: padsView, mix: mixer };
const SCREENS = [
  ['list', 'Playlist', '<path d="M3 5.500h8 M9 10h10 M3 14.500h6 M12 14.500h5" stroke-width="2.600"/>'],
  ['roll', 'Piano roll', '<path d="M3.500 3v14" stroke-width="1.500"/><path d="M7 5.500h5 M11 10h7 M7 14.500h4" stroke-width="2.600"/>'],
  ['rack', 'Channel rack', '<g fill="currentColor" stroke="none"><circle cx="4.500" cy="6.500" r="2"/><circle cx="17" cy="6.500" r="2"/><circle cx="10.750" cy="13.500" r="2"/><circle cx="17" cy="13.500" r="2"/><g opacity=".4"><circle cx="10.750" cy="6.500" r="2"/><circle cx="4.500" cy="13.500" r="2"/></g></g>'],
  ['mix', 'Mixer', '<path d="M4.500 3v14 M11 3v14 M17.500 3v14" stroke-width="1.300"/><path d="M2.300 12h4.400 M8.800 6h4.400 M15.300 9.500h4.400" stroke-width="3"/>'],
];
const screenOf = (view) => (view === 'pads' ? 'rack' : view);
/** Goes to another screen. The song keeps playing, as on the computer. */
function go(view) {
  if (ui.view === view || live) return;
  if (view === 'beats' || ui.view === 'beats' || ui.view === 'home') halt();
  if (ui.rec && view !== 'pads') { ui.rec = false; player.clicking = false; }
  player.rolls.clear();
  document.getElementById('say').replaceChildren(); // it was about the screen before
  ui.view = view;
  if (!playing()) { if (view === 'list') ui.mode = 'song'; else if (['rack', 'roll', 'pads'].includes(view)) ui.mode = 'pat'; }
  paint();
}
/** Where every screen was scrolled to, so it is the same when you come back. */
let scrolls = {};
let place = '';
function paint() {
  const was = app.querySelector('.scroll');
  if (was) scrolls[place] = [was.scrollLeft, was.scrollTop];
  place = ui.view === 'roll' ? `roll${S.groupOf(ui.lane)}` : ui.view;
  const focus = document.activeElement?.dataset?.f;
  app.dataset.view = ui.view;
  app.replaceChildren(VIEWS[ui.view](), sheet?.el ?? '');
  const box = app.querySelector('.scroll');
  if (box && scrolls[place]) [box.scrollLeft, box.scrollTop] = scrolls[place];
  else if (box && ui.view === 'roll') centreRoll(box);
  if (focus) app.querySelector(`[data-f="${focus}"]`)?.focus({ preventScroll: true });
  drawn = '';
  paintPlay();
  lights();
}
/** Every play button says what a tap does now. */
function paintPlay() {
  for (const b of app.querySelectorAll('.play')) {
    b.setAttribute('aria-label', playing() ? 'Stop' : 'Play');
    b.classList.toggle('on', playing());
    b.replaceChildren(icon(playing() ? 'stop' : 'play', 28));
  }
  const rec = app.querySelector('.rec');
  if (rec && !live) { rec.classList.toggle('on', ui.rec); rec.setAttribute('aria-label', ui.rec ? 'Stop recording the pads' : ui.view === 'pads' ? 'Record the pads' : 'Record'); }
  const said = app.querySelector('.pads .hint');
  if (said) said.textContent = padHint();
  const hint = app.querySelector('.stage .hint');
  if (hint) hint.textContent = ui.loading ? 'Loading the beat' : 'Swipe up for the next beat';
}
const undoButton = () => btn(icon('undo', 22), () => step(undo, redo, 'undo'), { 'aria-label': 'Undo', class: 'undo', 'aria-disabled': String(!undo.length) });
const showUndo = () => app.querySelector('.undo')?.setAttribute('aria-disabled', String(!undo.length));

/** The bar along the top: the menu, the song, and how loud it is. */
const topBar = () => h('header', { class: 'bar' },
  btn(icon('mark', 32), menuSheet, { class: 'mark', 'aria-label': 'Menu', 'data-f': 'menu' }),
  btn([h('b', {}, song.name), h('small', {}, `${song.bpm} bpm · ${keyName()}`)], tempoSheet, { class: 'song', 'aria-label': `${song.name}, ${song.bpm} BPM, ${keyName()}. Change the speed and key` }),
  undoButton(),
  h('span', { class: 'loud', 'aria-hidden': 'true' }, svg('<circle cx="11" cy="11" r="9" pathLength="100"/><circle cx="11" cy="11" r="9" pathLength="100"/>', '0 0 22 22', 22), h('i', {}, '-∞ dB')),
  btn('Share', shareSheet, { 'data-f': 'share' }));
/** The bars along the bottom: the whole song, playing and recording, and the four screens. */
function bottomBar() {
  const strip = h('div', { class: 'strip', role: 'slider', tabindex: '0', 'aria-label': 'Place in the song', 'aria-valuemin': '1', 'aria-valuemax': String(Math.ceil(S.songEnd(song) / 16)), 'aria-valuenow': '1' }, songLines(), h('b', { class: 'spot' }), h('span', { class: 'at' }));
  const to = (e) => { const r = strip.getBoundingClientRect(); seek(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * S.songEnd(song)); };
  let was = null;
  strip.onpointerdown = (e) => { if (e.button || live) return; was = playing(); halt(); ui.mode = 'song'; strip.setPointerCapture(e.pointerId); to(e); };
  strip.onpointermove = (e) => { if (was != null) to(e); };
  strip.onpointerup = strip.onpointercancel = () => { if (was == null) return; const w = was; was = null; paint(); if (w) start(); };
  strip.onkeydown = (e) => { const by = { ArrowLeft: -16, ArrowRight: 16 }[e.key]; if (by) { e.preventDefault(); seek(ui.cursor + by); } };
  return h('footer', { class: 'bot' }, strip,
    h('div', { class: 'run' },
      btn(icon('start', 20), () => { if (live) return; seek(0); const box = app.querySelector('.list .scroll'); if (box) box.scrollLeft = 0; }, { 'aria-label': 'Back to the start', class: 'first' }),
      btn('', () => { if (live) player.stop(); else togglePlay(); }, { class: 'play', 'data-f': 'play' }),
      btn(h('i'), pressRecord, { class: 'rec', 'aria-label': live ? 'Finish recording' : 'Record', 'data-f': 'rec' }),
      btn([h('b', {}, String(song.bpm)), h('small', {}, 'BPM')], tempoSheet, { class: 'bpm', 'data-f': 'speed', 'aria-label': `Speed, ${song.bpm} BPM` }),
      h('div', { class: 'modes', role: 'group', 'aria-label': 'What plays' }, btn('Pattern', () => setMode('pat'), { ...pressed(ui.mode === 'pat'), 'data-f': 'pat' }), btn('Song', () => setMode('song'), { ...pressed(ui.mode === 'song'), 'data-f': 'song' }))),
    h('nav', { class: 'screens', 'aria-label': 'Screens' }, SCREENS.map(([id, name, pic]) => btn([svg(pic, '0 0 22 20', 26, 'flat'), h('span', {}, name)], () => go(id), { ...pressed(screenOf(ui.view) === id), 'data-f': `s${id}` }))));
}
/** The red dot: your voice on the Playlist and in the Mixer, the pads where the beat is made. */
function pressRecord() {
  if (live) { player.stop(); return; }
  if (ui.view === 'pads') { recordPads(); return; }
  if (ui.view === 'rack' || ui.view === 'roll') { ui.pads = S.groupOf(ui.lane); halt(); go('pads'); recordPads(); return; }
  askThenRecord();
}
const shell = (name, ...kids) => h('main', { class: `daw ${name}` }, topBar(), kids, bottomBar());
/** The name of the screen, and what is on it. */
const titleBar = (name, ...kids) => h('div', { class: 'hd' }, h('h1', {}, name), kids);
/** Each track of the song as a line, where it plays. */
function songLines() {
  const all = S.songEnd(song);
  const rows = [
    ...S.tracksOf(song).map((v) => [colorOf(v), S.segments(song).filter((q) => q.voice === v).map((q) => [q.from, q.to])]).filter((r) => r[1].length),
    ...GROUPS.flatMap((g, i) => { let x = 0; return song.groups[i].on ? [[g.color, song.parts.flatMap((p) => { const at = x; x += p.bars * 16; return S.groupIn(p, i) && g.lanes.some((l) => song.beats[p.beat][l].length) ? [[at, x]] : []; })]] : []; }),
  ];
  const tall = 24 / Math.max(5, rows.length);
  return svg(rows.map(([c, bits], y) => bits.map(([a, b]) => `<rect x="${((a / all) * 1000).toFixed(1)}" y="${(y * tall + 1).toFixed(1)}" width="${Math.max(2, ((b - a) / all) * 1000 - 2).toFixed(1)}" height="${Math.min(3, tall - 1).toFixed(1)}" fill="${c}"/>`).join('')).join(''), '0 0 1000 26', 0, 'lines');
}
function menuSheet() {
  if (live) return;
  openSheet('Infinite Audios',
    btn('My songs', () => { closeSheet(); goHome(); }, { class: 'item', 'data-f': 'songs' }),
    btn(['Song name', h('small', {}, song.name)], renameSheet, { class: 'item' }),
    btn(['Words', h('small', {}, song.lyrics.trim() ? 'Written' : 'They show while you record')], wordsSheet, { class: 'item' }),
    btn(['Bring in your own', h('small', {}, 'Beats, drum kits, presets')], () => bringSheet(true), { class: 'item' }),
    btn([S.hasBeat(song) ? 'Swap the beat' : 'Pick a beat', h('small', {}, 'Swipe through ready ones')], () => { closeSheet(); openBeats(); }, { class: 'item' }),
    btn('Share', shareSheet, { class: 'item' }),
    btn('Redo', () => { closeSheet(); step(redo, undo, 'redo'); }, { class: 'item', 'aria-disabled': String(!redo.length) }));
}

// ── what is picked ─────────────────────────────────────────────────────────
// A track of the Playlist (`sel`), a sound of the Channel rack (`lane`) and a strip of the Mixer
// (`strip`) follow each other: pick the 808 on one screen and it is picked on all of them.
function pickRow(id) {
  ui.sel = id;
  ui.block = null;
  if (typeof id === 'number') { if (S.groupOf(ui.lane) !== id) [ui.lane] = GROUPS[id].lanes; ui.strip = ui.lane; } else if (id) ui.strip = id;
}
function pickLane(lane) { ui.lane = lane; ui.strip = lane; ui.sel = S.groupOf(lane); ui.block = null; }
function pickStrip(id) { if (typeof id === 'number') pickLane(id); else if (id === 'master') ui.strip = id; else pickRow(id); }

// ── home ───────────────────────────────────────────────────────────────────
const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`; if (m < 1440) return `${Math.round(m / 60)} h ago`; return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }); };
let installer = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installer = e; if (ui.view === 'home') paint(); });
async function readSongs() {
  try { ui.mine = await store.allMine(); } catch { ui.mine = []; }
  try { ui.songs = (await store.allSongs()).map(S.repair).filter(Boolean).sort((a, b) => b.saved - a.saved); ui.noStore = false; } catch { ui.songs = []; ui.noStore = true; }
}
/** The colours of the ways to start, as on the computer. */
const WAY = { beat: '#e9876b', vox: '#e58fb3', find: '#7eaedc', own: '#8cc9a6' };
/** The soft waveform over a choice, the one the computer's first page draws. */
function softWave(seed) {
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const n = 110;
  let e = 0;
  const pts = Array.from({ length: n }, (_, i) => {
    const goal = Math.max(0, Math.sin((i / n) * Math.PI * 7 + seed % 3)) ** 2 * (0.55 + rnd() * 0.45) + rnd() * 0.12;
    e = goal > e ? e * 0.4 + goal * 0.6 : e * 0.85 + goal * 0.15;
    return Math.min(1, 0.06 + e);
  });
  const x = (i) => ((i / (n - 1)) * 300).toFixed(1);
  return svg(`<polygon points="${pts.map((v, i) => `${x(i)},${(35 - v * 32).toFixed(1)}`).join(' ')} ${pts.map((_, i) => `${x(n - 1 - i)},${(35 + pts[n - 1 - i] * 32).toFixed(1)}`).join(' ')}"/>`, '0 0 300 70', 0, 'soft');
}
const TEMPOS = [80, 90, 100, 120, 128, 140, 160];
/** What a new song starts with. */
const dna = { bpm: 140, key: 5, scale: 'minor', ...pref.get('dna', {}) };
const setDna = (x) => { Object.assign(dna, x); pref.set('dna', dna); const at = app.querySelector('.home').scrollTop; paint(); app.querySelector('.home').scrollTop = at; };
function home() {
  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const way = (name, about, color, seed, act) => btn([softWave(seed), h('b', {}, name), h('small', {}, about)], act, { class: 'way', style: { '--c': color, '--n': String(seed - 7) } });
  const keys = h('select', { 'aria-label': 'Key', onchange: () => setDna({ key: Number(keys.value) }) }, S.KEY_CHOICES.map((n, k) => h('option', { value: String(k) }, n)));
  keys.value = String(dna.key);
  return h('main', { class: 'home scroll' },
    icon('mark', 64),
    h('h1', {}, 'What are we making tonight?'),
    h('div', { class: 'ways' },
      way('Make a beat', 'Channel rack, pads, 808s', WAY.beat, 7, () => makeBeat('trap')),
      way('Record vocals', 'Just you and the mic', WAY.vox, 8, voiceSong),
      way('Pick a beat', 'Swipe through ready ones', WAY.find, 9, openBeats),
      way('Bring in your own', 'Beats, drum kits, FL presets', WAY.own, 10, () => bringSheet())),
    h('section', {}, h('h2', {}, 'Session DNA'),
      h('div', { class: 'chips' }, TEMPOS.map((b) => btn(String(b), () => setDna({ bpm: b }), { ...pressed(dna.bpm === b), 'aria-label': `${b} BPM` }))),
      h('div', { class: 'chips key' }, h('label', {}, 'Key', keys), ['minor', 'major'].map((x) => btn(x, () => setDna({ scale: x }), pressed(dna.scale === x))))),
    ui.noStore && h('p', {}, 'This browser does not let the page save songs. A private window can cause that.'),
    ui.songs.length > 0 && h('section', {}, h('h2', {}, 'Recent'),
      ui.songs.map((s) => h('div', { class: 'songrow' },
        btn([songBars(s), h('span', {}, s.name), h('small', {}, `${s.bpm} bpm · ${clock(S.songEnd(s), s)} · ${ago(s.saved)}`)], () => openSong(s), { class: 'open' }),
        btn(icon('more'), () => songSheet(s), { class: 'more', 'aria-label': `More for ${s.name}` })))),
    !installed && h('p', { class: 'tip' }, installer ? btn('Add to your home screen', async () => { installer.prompt(); await installer.userChoice; installer = null; paint(); })
      : ios ? 'To keep it like an app, tap Share in Safari, then Add to Home Screen. It also keeps your songs safe.' : 'Your songs stay on this phone. Clearing your browser data deletes them.'));
}
/** A song as its parts, in their colours, or as its recordings. */
function songBars(s) {
  const all = S.songEnd(s);
  let x = 0;
  const bits = S.hasBeat(s) ? s.parts.map((p, i) => { const at = x; x += p.bars * 16; return [at, x, S.PART_COLORS[i % 6]]; }) : S.segments(s).map((q) => [q.from, q.to, colorOf(q.voice)]);
  return svg(bits.map(([a, b, c]) => `<rect x="${((a / all) * 300).toFixed(1)}" y="0" width="${Math.max(2, ((b - a) / all) * 300 - 2).toFixed(1)}" height="4" fill="${c}"/>`).join('') || '<rect width="300" height="4" fill="#2a2c31"/>', '0 0 300 4', 0, 'bits');
}
const calm = matchMedia('(prefers-reduced-motion: reduce)');
/** A pad lights up when it is hit, by a finger or by the beat. */
function flash(el) {
  if (!el) return;
  const c = getComputedStyle(el).getPropertyValue('--c') || '#fff';
  el.animate([{ background: c, color: '#0b0c0e', transform: calm.matches ? 'none' : 'scale(.97)' }, { transform: 'none' }], { duration: 280, easing: 'ease-out' });
}
/** `down` runs the moment a finger lands, and may return what to do when it leaves. */
function padButton(name, color, key, down, props = {}) {
  let up = null;
  const off = () => { const f = up; up = null; f?.(); };
  const el = btn(h('span', {}, name), (e) => { if (e.detail === 0) down(el)?.(); }, { class: 'pad', style: { '--c': color }, 'data-pad': String(key), ...props });
  el.addEventListener('pointerdown', (e) => { if (e.button) return; off(); up = down(el) ?? null; if (up) { try { el.setPointerCapture(e.pointerId); } catch { /* it has left already */ } } });
  el.addEventListener('pointerup', off);
  el.addEventListener('pointercancel', off);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  return el;
}
function fresh(kit, name) {
  const s = S.newSong(kit, { empty: true, name });
  return Object.assign(s, { bpm: dna.bpm, key: dna.key, scale: dna.scale });
}
function makeBeat(kit) {
  const s = fresh(kit, 'New beat');
  for (const g of s.groups) g.on = 1;
  openSong(s, false);
  pickLane(0);
  ui.pads = 0;
  go('rack');
  player.load(song).catch(fail);
}
const voiceSong = () => openSong(fresh('trap', 'New song'), false);
function bringSheet(here = false) {
  openSheet('Bring in your own',
    btn(['A beat or a song', h('small', {}, 'MP3, WAV, M4A')], () => { closeSheet(); pickFile(here); }, { class: 'item' }),
    btn(['Drum kit or sounds', h('small', {}, 'ZIP or sound files')], () => { closeSheet(); bringSounds(); }, { class: 'item' }),
    btn(['FL Studio vocal preset', h('small', {}, '.fst')], () => { closeSheet(); bringPresets(); }, { class: 'item' }),
    btn(['BandLab preset', h('small', {}, 'Build it here')], bandlabSheet, { class: 'item' }));
}
function bandlabSheet() {
  openSheet('BandLab preset',
    h('p', {}, 'BandLab keeps its presets inside its own app and has no way to save one as a file. So no other app can open them.'),
    h('p', {}, 'You can build yours here. Look at the effects your preset uses in BandLab, add the same ones, and turn the knobs until it sounds right. Then save it as your own preset.'),
    btn('Build it', () => { closeSheet(); if (!song) voiceSong(); const v = aVoice(); if (v) { pickRow(v.id); paint(); knobsSheet(); } else say('Add a voice track first'); }, { class: 'go' }),
    btn(['Bring in a finished vocal', h('small', {}, 'With the preset on it')], () => { closeSheet(); pickFile(!!song); }, { class: 'item' }));
}
/** The voice track an effect or preset goes on: the picked one, or else the first. */
const aVoice = () => voiceOf(ui.strip) ?? voiceOf(ui.sel) ?? song.voices.find((v) => v.kind === 'voice') ?? song.voices[0];

// ── the musician's own sounds and presets ──────────────────────────────────
/** Any files from the phone. Phones hide file types they do not know, so nothing is filtered here. */
const pickFiles = (then) => { const input = h('input', { type: 'file', multiple: true }); input.onchange = () => { if (input.files.length) then([...input.files]); }; input.click(); };
const nameOnly = (n) => n.replace(/\.[^.]*$/, '').replace(/_+/g, ' ').trim().slice(0, 40) || 'My preset';
const mineOf = (kind) => ui.mine.filter((x) => x.kind === kind);
const PER_PAD = 10; // sounds taken from a kit for each pad

/** Reads presets into My presets. Gives the new ones and what went wrong. */
async function readPresets(list) {
  const made = [];
  const bad = [];
  for (const f of list) {
    try {
      const got = fromFl(new Uint8Array(await (await f.open()).arrayBuffer()));
      const item = { id: `pre-${S.newId()}`, kind: 'preset', name: nameOnly(f.name.split('/').at(-1)), ...got };
      await store.saveMine(item);
      ui.mine.push(item);
      made.push(item);
    } catch (e) { bad.push(`${f.name.split('/').at(-1)}: ${e.message}`); }
  }
  return { made, bad };
}
const asEntry = (f) => ({ name: f.name, size: f.size, open: async () => f });
/** `lane`: for the sound of the beat that is picked, not for a voice. */
function bringPresets(lane = false) {
  pickFiles(async (list) => {
    const wanted = list.filter((f) => isPreset(f.name));
    if (!wanted.length) { say('Pick an FL Studio preset. Its name ends in .fst'); return; }
    const into = song;
    const { made, bad } = await readPresets(wanted.map(asEntry));
    if (song !== into) return;
    if (!made.length) { openSheet('That did not open', bad.map((b) => h('p', {}, b)), btn('Pick another', () => { closeSheet(); bringPresets(); }, { class: 'go' })); return; }
    if (!song) voiceSong();
    if (typeof ui.strip === 'number' && !lane) ui.strip = aVoice()?.id ?? ui.strip;
    const on = onStrip();
    if (on) usePreset(on, made[0]);
    presetReport(made, bad);
  });
}
function usePreset(on, item) {
  edit(() => { on.put(structuredClone(item.fx), item.name); if (on.voice) { if (item.tune) Object.assign(on.voice.tune, item.tune === 'hard' ? { speed: 0 } : item.tune, { on: 1 }); on.voice.db = item.db; } });
  again();
}
/** What came over from FL, and what a phone cannot run. */
function presetReport(made, bad) {
  const [p] = made;
  const has = [...new Set([...(p.tune ? ['Auto-tune'] : []), ...p.fx.map((u) => UNITS[u.t].name)])];
  openSheet(p.name,
    h('p', {}, `Loaded: ${has.join(', ')}.`),
    p.skipped.length > 0 && h('p', { style: { color: 'var(--gold)' } }, `Left out, because it only runs on a computer: ${p.skipped.join(', ')}.`),
    h('p', {}, 'It will sound close to FL, not exactly the same.'),
    made.length > 1 && h('p', {}, `${made.length - 1} more ${made.length === 2 ? 'is' : 'are'} in Effects, under My presets.`),
    bad.map((b) => h('p', {}, b)),
    btn('Got it', () => { closeSheet(); if (!S.segments(song).length) say('Tap the red dot and sing. You will hear it when you play it back.'); }, { class: 'go' }),
    btn('Turn the knobs', knobsSheet, { class: 'item mid' }));
}

/** Puts a sound from each pad's list on the song. `pick` chooses one from a list. */
function useSounds(list, pick = (l) => l[0]) {
  LANES.forEach((_, i) => { const mine = list.filter((x) => x.lane === i); if (mine.length) S.putSound(song, i, pick(mine)); });
}
/** Drum kits (ZIP) and loose sounds. `lane` is the pad they are for, when that is known. */
const bringSounds = (lane = null) => pickFiles((list) => readSounds(list, lane));
async function readSounds(list, lane) {
  const into = song;
  const kit = nameOf(`${nameOnly(list[0].name)}.x`);
  const zipped = list.some((f) => /\.zip$/i.test(f.name));
  if (list.every((f) => /\.(rar|7z)$/i.test(f.name))) { say('Phones cannot open RAR files. Unpack it on your computer, then bring in a ZIP or the sounds.'); return; }
  say('Opening your sounds');
  let entries = [];
  try { for (const f of list) entries.push(...(/\.zip$/i.test(f.name) ? await unzip(f) : [asEntry(f)])); } catch (e) { fail(e); return; }
  const presets = entries.filter((e) => isPreset(e.name)).slice(0, 30);
  const sounds = entries.filter((e) => isAudio(e.name) && e.size < 12e6).map((e) => ({ ...e, lane: lane ?? laneOf(e.name) }));
  if (!zipped && lane == null && sounds.length && sounds.every((x) => x.lane < 0)) {
    openSheet('Which pad is it for?', LANES.map((l, i) => btn(l.name, () => { closeSheet(); readSounds(list, i); }, { class: 'item' })));
    return;
  }
  const count = LANES.map(() => 0);
  const chosen = sounds.filter((x) => x.lane >= 0 && count[x.lane]++ < (lane == null ? PER_PAD : 40));
  const made = [];
  let broken = 0;
  for (const [n, x] of chosen.entries()) {
    if (n % 3 === 0) say(`Getting your sounds ready, ${n} of ${chosen.length}`);
    try {
      const { audio, ...info } = await player.oneShot(await x.open());
      const item = { id: `lib-${S.newId()}`, kind: 'sound', lane: x.lane, kit: zipped ? kit : 'My sounds', name: nameOf(x.name), root: LANES[x.lane].base == null ? 60 : rootOf(x.name, audio.pcm, audio.sr, x.lane), ...info };
      await store.saveAudio(item.id, audio);
      await store.saveMine(item);
      ui.mine.push(item);
      made.push(item);
    } catch (e) { if (e?.name === 'QuotaExceededError') { say('Your phone is out of space. The sounds before this one were kept.'); break; } broken++; }
  }
  const { made: more } = await readPresets(presets);
  store.keep();
  if (song !== into) return;
  if (!made.length) { say(more.length ? `No drum sounds in there, but ${more.length} presets are now in Effects` : broken ? 'Those sounds could not be opened. Try WAV or MP3.' : 'No drum sounds were found in there'); return; }
  if (!song) makeBeat('trap');
  edit(() => useSounds(lane == null ? made : made.slice(0, 1)));
  player.load(song).catch(fail);
  if (sheet) closeSheet();
  const left = sounds.filter((x) => x.lane >= 0).length - chosen.length;
  say([`${made.length} sound${made.length === 1 ? '' : 's'} ready to play`, left > 0 && `first ${PER_PAD} for each pad`, broken > 0 && `${broken} would not open`, more.length > 0 && `${more.length} voice presets`].filter(Boolean).join(', '));
}
/** Takes sounds off the phone, but never one a song still plays. */
async function dropSounds(list) {
  await saving;
  const used = new Set([...(await store.allSongs().catch(() => [])), song].filter(Boolean).flatMap((s) => s.sounds.map((x) => x.s)));
  const gone = list.filter((x) => !used.has(x.id));
  try { for (const x of gone) { await store.deleteMine(x.id); await store.deleteAudio([x.id]); } } catch (e) { fail(e); return; }
  ui.mine = ui.mine.filter((x) => !gone.includes(x));
  say(gone.length === list.length ? 'Removed' : `Removed. ${list.length - gone.length} that your songs use stayed.`);
}
const mineRow = (name, about, use, drop, props = {}) => h('div', { class: 'mine' }, btn([name, about && h('small', {}, about)], use, { class: 'item', ...props }), btn('Remove', drop, { 'aria-label': `Remove ${name}` }));

function freeName(base) {
  const used = new Set(ui.songs.map((s) => s.name));
  for (let n = 1; ; n++) { const name = n === 1 ? base : `${base} (${n})`; if (!used.has(name)) return name; }
}
async function openSong(s, saved = true) {
  leave();
  song = s;
  kept = saved;
  Object.assign(ui, { view: 'list', mode: 'song', beat: 'A', cursor: 0, lane: 0 });
  scrolls = {};
  pickRow(s.voices[0]?.id ?? S.GROUPS.findIndex((_, i) => s.groups[i].on));
  paint();
  const lost = new Set();
  for (const src of new Set(s.takes.map((t) => t.src))) {
    if (files.has(src)) continue;
    let a = null;
    try { a = await store.loadAudio(src); } catch { /* counted as missing */ }
    if (song?.id !== s.id) return;
    if (a?.pcm) files.set(src, a); else lost.add(src);
  }
  if (lost.size) say(`${lost.size === 1 ? 'A recording is' : `${lost.size} recordings are`} missing from this phone`);
}
/** Puts the open song away: saved, and without the recordings undo can no longer bring back. */
function leave() {
  halt();
  player.hear(null);
  closeSheet();
  if (gesture) { const b = gesture; gesture = null; commit(b); }
  if (song && kept) {
    const closed = song;
    save(true);
    const used = new Set(closed.takes.map((t) => t.src));
    store.audioIds().then((ids) => store.deleteAudio(ids.filter((id) => id.startsWith(`${closed.id}-`) && !used.has(id)))).catch(() => {});
  }
  song = null;
  kept = false;
  undo = []; redo = [];
  files = new Map();
}
async function goHome() {
  leave();
  await saving;
  await readSongs();
  if (song) return;
  ui.view = 'home';
  paint();
}
function songSheet(s) {
  openSheet(s.name,
    btn('Open', () => { closeSheet(); openSong(s); }, { class: 'item' }),
    btn('Share', async () => { closeSheet(); await openSong(s); if (song?.id === s.id) shareSheet(); }, { class: 'item' }),
    btn('Make a copy', async () => {
      closeSheet();
      try {
        const copy = structuredClone(s);
        copy.id = S.newId(); copy.name = freeName(`${s.name} copy`.slice(0, 56)); copy.saved = Date.now();
        const moved = new Map();
        for (const src of new Set(copy.takes.map((t) => t.src))) { const a = await store.loadAudio(src); moved.set(src, `${copy.id}-${S.newId()}`); if (a) await store.saveAudio(moved.get(src), a); }
        for (const t of copy.takes) t.src = moved.get(t.src);
        await store.saveSong(copy);
      } catch { say('The copy could not be saved. Free up some space on your phone.'); }
      await readSongs(); paint();
    }, { class: 'item' }),
    btn('Delete', () => openSheet(`Delete ${s.name}?`, h('p', {}, 'The song and its recordings leave this phone for good. This cannot be undone.'),
      btn('Delete it', async () => { closeSheet(); try { await saving; await store.deleteSong(s.id); await store.deleteAudio((await store.audioIds()).filter((id) => id.startsWith(`${s.id}-`))); } catch (e) { fail(e); } await readSongs(); paint(); }, { class: 'item bad' }),
      btn('Keep it', () => closeSheet(), { class: 'item' })), { class: 'item bad' }));
}

// ── picking a beat ─────────────────────────────────────────────────────────
let slide = 0; // how far the picture is from its place, in pixels
function openBeats() { showBeat(ui.at); go('beats'); start(); }
function showBeat(at) {
  ui.at = ((at % S.FEED) + S.FEED) % S.FEED;
  pref.set('beat', ui.at);
  halt();
  pick = S.feedBeat(ui.at);
  ui.cursor = S.barsBefore(pick, 1) * 16; // the first bars are only the tune: start where the drums do
}
function nextBeat(by) {
  showBeat(ui.at + by);
  slide = by * app.clientHeight * 0.5;
  paint();
  start();
}
function useBeat() {
  halt();
  if (song) {
    ui.view = 'list';
    ui.mode = 'song';
    ui.cursor = 0;
    edit(() => S.applyBeat(song, pick));
    return;
  }
  openSong(pick, false);
  keepIt();
  save();
  paint();
}
function beats() {
  const pic = h('canvas', { 'aria-hidden': 'true' });
  const el = h('main', { class: 'stage', 'aria-label': 'Beats. Arrow up and down change the beat.' }, pic,
    h('div', { class: 'top' }, btn(icon('back'), () => { if (song) go('list'); else goHome(); }, { 'aria-label': 'Back' })),
    h('h1', {}, h('span', { class: 'name' }, pick.name), h('small', {}, `${pick.bpm} bpm · ${S.keyText(pick.key, pick.scale)}`)),
    h('p', { class: 'hint', 'aria-live': 'polite' }),
    h('div', { class: 'foot' }, btn('', togglePlay, { class: 'side play', 'data-f': 'play' }), btn('Use this beat', useBeat, { class: 'use', 'data-f': 'use' }), btn('Next', () => nextBeat(1), { class: 'side', 'data-f': 'next' })));
  let from = null;
  pic.onpointerdown = (e) => { if (e.button) return; from = { y: e.clientY, x: e.clientX }; pic.setPointerCapture(e.pointerId); };
  pic.onpointermove = (e) => { if (from) slide = (e.clientY - from.y) * 0.8; };
  pic.onpointercancel = () => { from = null; };
  pic.onpointerup = (e) => {
    if (!from) return;
    const by = e.clientY - from.y;
    const tap = Math.hypot(by, e.clientX - from.x) < 10;
    from = null;
    if (tap) { slide = 0; togglePlay(); } else if (Math.abs(by) > 55) nextBeat(by < 0 ? 1 : -1);
  };
  pic.held = () => !!from;
  let turned = 0;
  el.onwheel = (e) => { if (Math.abs(e.deltaY) < 8 || e.timeStamp - turned < 450) return; turned = e.timeStamp; nextBeat(Math.sign(e.deltaY)); };
  return el;
}

// ── the Playlist ───────────────────────────────────────────────────────────
const clock = (steps, s = song) => { const t = Math.max(0, Math.floor((steps * 15) / s.bpm)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
const bars = (n) => `${n} bar${n === 1 ? '' : 's'}`;
const voiceOf = (id) => song.voices.find((v) => v.id === id);
const colorOf = (v) => (v.kind === 'audio' ? S.AUDIO_COLOR : S.VOICE_COLOR);
const px = (n) => `${n.toFixed(1)}px`;
const patName = (b) => `Pattern ${S.BEATS.indexOf(b) + 1}`;
/** Two bars of a beat track, as a picture that repeats across its clips. */
function tile(g, beat) {
  const { lanes, color } = GROUPS[g];
  const all = lanes.flatMap((l) => song.beats[beat][l].map((n) => ({ ...n, l, len: n.l })));
  const tune = lanes.length === 1;
  const ds = all.flatMap((n) => (n.c ? [n.d, n.d + 4] : [n.d]));
  const low = Math.min(...ds), high = Math.max(...ds, low + 4);
  const rects = all.flatMap((n) => (n.c ? [0, 2, 4] : [0]).map((up) => {
    const y = tune ? 4 + ((high - n.d - up) / (high - low)) * 32 : 4 + lanes.indexOf(n.l) * 7.4;
    return `<rect x="${n.s + 0.1}" y="${y.toFixed(1)}" width="${tune ? Math.max(0.8, n.len - 0.3) : 0.75}" height="${tune ? 3.6 : 5}"${song.sounds[n.l].mute ? ' opacity=".25"' : ''}/>`;
  })).join('');
  return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 44" preserveAspectRatio="none" fill="${color}">${rects}</svg>`)}")`;
}
const barsPath = (list) => list.map((v, i) => `M${i + 0.5} ${(20 - Math.max(0.6, v * 18)).toFixed(1)}V${(20 + Math.max(0.6, v * 18)).toFixed(1)}`).join('');
const wave = (list) => svg(`<path d="${barsPath(list)}" vector-effect="non-scaling-stroke"/>`, `0 0 ${Math.max(1, list.length)} 40`, 0, 'wave');
const small = (letter, label, on, act, f) => btn(letter, act, { class: `ms ${letter}`, 'aria-label': label, ...pressed(on), 'data-f': f });

function list() {
  const width = Math.max(S.songEnd(song), ui.cursor) + 192;
  const tapped = (e) => (e.clientX - ticks.getBoundingClientRect().left) / PX;
  const ticks = h('div', { class: 'ticks', 'aria-hidden': 'true' }, Array.from({ length: Math.ceil(width / 16) }, (_, i) => h('i', { class: i % 4 ? '' : 'four', style: { left: px(i * 16 * PX) } }, String(i + 1))));
  let held = false;
  let was = false;
  ticks.onpointerdown = (e) => { if (e.button || live) return; held = true; ticks.setPointerCapture(e.pointerId); was = player.playing; halt(); ui.mode = 'song'; seek(tapped(e)); };
  ticks.onpointermove = (e) => { if (held) seek(tapped(e)); };
  ticks.onpointerup = ticks.onpointercancel = () => { if (!held) return; held = false; paint(); if (was) start(); };
  const names = S.hasBeat(song) && h('div', { class: 'parts' }, song.parts.map((p, i) => btn([h('span', {}, S.partLabel(song, i)), h('small', {}, bars(p.bars))], () => partSheet(i), { style: { width: px(p.bars * 16 * PX), '--c': S.PART_COLORS[i % 6] }, 'aria-label': `${S.partLabel(song, i)}, ${bars(p.bars)}. Change` })),
    btn(icon('plus', 20), () => edit(() => { if (S.addPart(song) < 0) say(`A song can have ${S.MAX_PARTS} parts`); }), { class: 'addpart', 'aria-label': 'Add a part' }));
  const segs = S.segments(song);
  const recordsOn = song.voices.length && recordTrack(false)?.id;
  const row = (id, name, color, x, quiet, blocks) => h('div', { class: `track${quiet ? ' quiet' : ''}`, style: { '--c': color } },
    h('div', { class: 'name', ...(ui.sel === id ? { 'data-on': '1' } : {}) },
      btn([name, id === recordsOn && h('i', { class: 'arm', title: 'The red dot records here' })], () => choose(id), { ...pressed(ui.sel === id), 'data-f': `t${id}` }),
      small('M', `Mute ${name}`, x.mute, () => { if (!live) edit(() => { x.mute = x.mute ? 0 : 1; }); }, `m${id}`),
      small('S', `Hear only ${name}`, x.solo, () => { if (!live) edit(x.toggleSolo); }, `o${id}`)),
    h('div', { class: 'bed', onclick: (e) => { if (e.target === e.currentTarget && !live) { pickRow(id); seek(tapped(e)); paint(); } } }, blocks));
  const beatRows = GROUPS.map((g, i) => {
    if (!song.groups[i].on) return null;
    const solo = g.lanes.every((l) => song.sounds[l].solo);
    const group = song.groups[i];
    const x = { get mute() { return group.mute; }, set mute(v) { group.mute = v; }, solo, toggleSolo: () => { for (const l of g.lanes) { if (solo) delete song.sounds[l].solo; else song.sounds[l].solo = 1; } } };
    let at = 0;
    return row(i, g.name, g.color, x, !g.lanes.some((l) => S.heard(song, l)), song.parts.map((p, k) => {
      const left = at;
      const wide = p.bars * 16 * PX;
      at += p.bars * 16;
      const on = S.groupIn(p, i);
      const picked = ui.block?.part === p.id && ui.block.g === i;
      return btn(on ? Array.from({ length: Math.ceil(p.bars / 2) }, (_, n) => h('span', { style: { left: px(n * 32 * PX) } }, g.name)) : '', () => { if (live) return; pickRow(i); ui.block = picked ? null : { g: i, part: p.id }; paint(); },
        { class: `block beat${on ? '' : ' out'}`, style: { left: px(left * PX), width: px(wide), ...(on ? { '--pic': tile(i, p.beat), '--two': px(32 * PX) } : {}) }, ...pressed(picked), 'aria-label': `${g.name} in ${S.partLabel(song, k)}${on ? '' : ', not playing'}`, 'data-f': `b${i}${p.id}` });
    }));
  });
  const voiceRows = S.tracksOf(song).map((v) => row(v.id, v.name, colorOf(v), { get mute() { return v.mute; }, set mute(n) { v.mute = n; }, solo: v.solo, toggleSolo: () => { if (v.solo) delete v.solo; else v.solo = 1; } }, !S.voiceHeard(song, v), [
    segs.filter((q) => q.voice === v).map((q) => clip(q)),
    live?.track === v.id ? live.el : !song.takes.some((t) => t.track === v.id) && h('p', { class: 'empty' }, v.kind === 'voice' ? 'Tap the red dot and sing' : 'Empty'),
  ]));
  const box = h('div', { class: 'scroll tl', onpointerdown: () => { ui.follow = false; }, onwheel: () => { ui.follow = false; } },
    h('div', { class: 'inner', style: { width: `calc(${px(width * PX)} + var(--head))`, '--bar': px(16 * PX), ...(beatRows.filter(Boolean).length + voiceRows.length < 4 ? { '--tall': '106px' } : {}) } },
      h('div', { class: 'ruler' }, h('div', { class: 'corner' }), h('div', {}, names, ticks)),
      voiceRows, beatRows,
      btn([icon('plus', 16), 'Add track'], addSheet, { class: 'addtrack', 'data-f': 'add' }),
      h('b', { class: 'head' })));
  if (live) {
    // the same screen, with the time where the track's buttons were; what cannot be used now is dimmed
    const all = shell('list live', box, h('div', { class: 'words' }, song.lyrics), h('div', { class: 'panel now' }, h('b', { class: 'left' }, 'Get ready'), h('span', { class: 'count' }), h('div', { class: 'acts' }, hearButton())));
    for (const el of all.querySelectorAll('.bar, .strip, .run > :not(.rec, .play), .screens')) el.inert = true;
    return all;
  }
  return shell('list', box, panel());
}
/** A piece of a recording. Tap to pick it, then drag to move it. */
function clip({ take: t, voice, from, to }) {
  const picked = ui.block?.take === t.id;
  const el = btn([h('span', {}, t.name), wave(S.peaks(t, S.fileTime(song, t, from), S.fileTime(song, t, to)))], null, { class: 'block clip', style: { left: px(from * PX), width: px(Math.max(6, (to - from) * PX)) }, ...pressed(picked), 'aria-label': `${t.name}, ${voice.name}, at ${clock(from)}`, 'data-f': `c${t.id}${from.toFixed(0)}` });
  const to_ = (at) => Math.max(0, at);
  if (!picked) { el.onclick = () => { if (live) return; pickRow(voice.id); ui.block = { take: t.id }; paint(); }; return el; }
  let drag = null;
  el.onpointerdown = (e) => { if (e.button || live) return; drag = { x: e.clientX, at: t.at, moved: 0 }; begin(); el.setPointerCapture(e.pointerId); };
  el.onpointermove = (e) => {
    if (!drag) return;
    const by = Math.round((e.clientX - drag.x) / PX / 2) * 2; // eighths
    if (by === drag.moved) return;
    drag.moved = by;
    t.at = to_(drag.at + by);
    for (const c of app.querySelectorAll('.clip[aria-pressed=true]')) c.style.transform = `translateX(${px((t.at - drag.at) * PX)})`;
  };
  el.onpointerup = el.onpointercancel = () => { if (!drag) return; const { moved } = drag; drag = null; end(); if (moved) again(); };
  el.onkeydown = (e) => { const by = { ArrowLeft: -2, ArrowRight: 2 }[e.key]; if (by) { e.preventDefault(); e.stopPropagation(); edit(() => { t.at = to_(t.at + by); }); again(); } };
  return el;
}
function choose(id) {
  if (live) return;
  pickRow(id);
  paint();
}
/** What you can do with the track or the clip you picked. */
function panel() {
  const act = (name, does, props) => btn(name, does, { 'data-f': `a${name}`, ...props });
  const row = (color, name, ...acts) => h('div', { class: 'panel', style: { '--c': color } }, h('b', {}, name), h('div', { class: 'acts' }, acts));
  const t = song.takes.find((x) => x.id === ui.block?.take);
  if (t) {
    return row(colorOf(voiceOf(t.track)), `${t.name}: drag it to move it`,
      act('Cut here', () => { let made; edit(() => { made = S.splitTake(song, t, ui.cursor); }); if (!made) say('Move the white line onto the recording, then cut'); else again(); }),
      act('Delete', () => { edit(() => { song.takes = song.takes.filter((x) => x !== t); ui.block = null; }); again(); say(`${t.name} deleted`, ['Undo', () => step(undo, redo, 'undo')]); }),
      act('More', () => takeSheet(t.id)));
  }
  const v = voiceOf(ui.sel);
  if (v) return row(colorOf(v), v.name, v.kind === 'voice' && hearButton(), v.kind === 'voice' && act('Auto-tune', tuneSheet, pressed(v.tune.on)), act('Effects', effectsSheet), act('More', trackSheet));
  const g = song.groups[ui.sel];
  if (!g?.on) return h('div', { class: 'panel' }, h('b', {}, 'Tap a track to change it'));
  const { name, color } = GROUPS[ui.sel];
  const part = song.parts.find((p) => p.id === ui.block?.part);
  if (part) {
    const where = S.partLabel(song, song.parts.indexOf(part));
    return row(color, `${name} in ${where}`,
      act(S.groupIn(part, ui.sel) ? 'Take out' : 'Put back', () => edit(() => S.putGroup(part, ui.sel, !S.groupIn(part, ui.sel))), { 'data-f': 'inout' }),
      act('Edit notes', () => { ui.beat = part.beat; go(ui.sel ? 'roll' : 'rack'); }),
      act(patName(part.beat), () => partSheet(song.parts.indexOf(part))));
  }
  return row(color, name, act('Edit', () => { go(ui.sel ? 'roll' : 'rack'); player.load(song).catch(fail); }), act('Pads', () => { ui.pads = ui.sel; go('pads'); player.load(song).catch(fail); }), act('Volume', () => go('mix')),
    act('Remove', () => { edit(() => { g.on = 0; pickRow(song.voices[0]?.id ?? null); }); say(`${name} removed`, ['Undo', () => step(undo, redo, 'undo')]); }));
}
function addSheet() {
  if (live) return;
  const full = song.voices.length >= S.MAX_VOICES;
  const missing = GROUPS.map((g, i) => [g, i]).filter(([, i]) => !song.groups[i].on);
  openSheet('Add a track',
    btn(['Voice', h('small', {}, 'Another layer, like ad-libs')], () => { closeSheet(); if (full) say(`A song can have ${S.MAX_VOICES} voice and audio tracks`); else edit(() => pickRow(addVoice().id)); }, { class: 'item' }),
    btn(['Audio from your phone', h('small', {}, 'A beat or any sound')], () => { closeSheet(); pickFile(true); }, { class: 'item' }),
    btn([S.hasBeat(song) ? 'Swap the beat' : 'A ready beat', h('small', {}, 'Swipe to find one')], () => { closeSheet(); openBeats(); }, { class: 'item' }),
    S.hasBeat(song) && missing.map(([g, i]) => btn(g.name, () => { closeSheet(); edit(() => { song.groups[i].on = 1; pickRow(i); }); }, { class: 'item' })));
}
function addVoice(kind = 'voice', name = 'Voice') {
  const used = new Set(song.voices.map((v) => v.name));
  let free = name;
  for (let n = 2; used.has(free); n++) free = `${name} ${n}`;
  const v = S.newVoice(free, kind);
  song.voices.push(v);
  return v;
}
/** Audio from the phone, on a track of its own: in this song, or in a new one. */
function pickFile(here) {
  const input = h('input', { type: 'file', accept: 'audio/*,.mp3,.wav,.m4a,.aac,.flac,.ogg' });
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    if (here && song.voices.length >= S.MAX_VOICES) { say(`A song can have ${S.MAX_VOICES} voice and audio tracks`); return; }
    const into = song;
    say('Opening the file');
    let made;
    try { made = await player.decode(file); } catch (e) { say(/longer/.test(e.message) ? e.message : 'That file could not be opened. Try an MP3, M4A or WAV.'); return; }
    if (song !== into) return; // another song was opened meanwhile
    const name = file.name.replace(/\.[^.]+$/, '').slice(0, 24) || 'Audio';
    if (!here) openSong(S.newSong('trap', { empty: true, name: name.slice(0, 40) }), false);
    const { audio, ...info } = made;
    const src = `${song.id}-${S.newId()}`;
    files.set(src, audio);
    document.getElementById('say').replaceChildren();
    edit(() => {
      const v = addVoice('audio', name);
      song.takes.push({ id: S.newId(), src, track: v.id, at: 0, name, trim: 0, end: info.dur, nudge: 0, ...info });
      pickRow(v.id);
    });
    again();
    store.saveAudio(src, audio).catch(() => say('This file could not be saved. Free up some space on your phone.'));
  };
  input.click();
}
function partSheet(i) {
  if (live) return;
  const p = song.parts[i];
  const reopen = (k) => { again(); if (k < 0) say(`A song can have ${S.MAX_PARTS} parts`); else partSheet(k); };
  const change = (does) => { let k; edit(() => { k = does(); }); reopen(k ?? i); };
  const field = h('input', { class: 'field', value: p.name, maxlength: '24', 'aria-label': 'Name', onchange: () => { const n = field.value.trim(); if (n) edit(() => { p.name = n; }); } });
  openSheet(S.partLabel(song, i),
    h('h2', {}, 'How long'), h('div', { class: 'keysel' }, S.BAR_CHOICES.map((n) => btn(String(n), () => change(() => { S.setBars(song, i, n); }), { ...pressed(p.bars === n), 'aria-label': bars(n) }))),
    S.beatsOf(song).length > 1 && [h('h2', {}, 'What it plays'), h('div', { class: 'keysel names' }, S.beatsOf(song).map((b) => btn(patName(b), () => change(() => { p.beat = b; }), pressed(p.beat === b))))],
    h('h2', {}, 'Name'), h('div', { class: 'keysel names' }, S.PART_NAMES.map((n) => btn(n, () => change(() => { p.name = n; }), pressed(p.name === n)))), field,
    h('div', { class: 'two' }, btn('Move earlier', () => change(() => S.movePart(song, i, -1)), { disabled: i === 0 }), btn('Move later', () => change(() => S.movePart(song, i, 1)), { disabled: i === song.parts.length - 1 })),
    btn('Play from here', () => { closeSheet(); if (playing()) halt(); ui.mode = 'song'; paint(); start(S.barsBefore(song, i) * 16); }, { class: 'item' }),
    btn('Copy it', () => change(() => S.copyPart(song, i)), { class: 'item' }),
    song.parts.length > 1 && btn('Remove it', () => { const name = S.partLabel(song, i); closeSheet(); edit(() => { S.removePart(song, i); ui.block = null; }); again(); say(`${name} removed`, ['Undo', () => step(undo, redo, 'undo')]); }, { class: 'item bad' }));
}
function wordsSheet() {
  const box = h('textarea', { class: 'lyrics', placeholder: 'Write your words here. They show while you record.', 'aria-label': 'Words', maxlength: '8000', value: song.lyrics, oninput: () => { song.lyrics = box.value; save(); } });
  begin();
  openSheet('Words', box);
  sheet.onclose = end;
}
/** The name of the key as a musician says it. */
const keyName = () => S.keyText(song.key, song.scale);
/** The strip that effects and knobs change: a voice track, or a sound of the beat. */
function onStrip() {
  if (typeof ui.strip === 'number') {
    const x = song.sounds[ui.strip];
    return { name: LANES[ui.strip].name, preset: null, fx: () => structuredClone(x.fx ?? []), put: (fx) => { if (fx.length) x.fx = fx; else delete x.fx; }, hear: () => start() };
  }
  const v = aVoice();
  if (!v) return null;
  return { name: v.name, voice: v, preset: v.preset, fx: () => S.effectsOf(v), put: (fx, name) => { v.fx = fx; v.preset = name ?? (v.style === 'own' ? v.preset : 'My sound'); v.style = 'own'; },
    hear: () => { const first = S.segments(song).find((q) => q.voice === v); if (!first) { say('Record something first, then hear it with the effects on'); return null; } ui.mode = 'song'; return start(first.from); } };
}
function effectsSheet() {
  const on = onStrip();
  if (!on) { say('Add a voice track first'); return; }
  const v = on.voice;
  const change = (fn) => { edit(fn); again(); effectsSheet(); };
  openSheet(`${on.name} effects`,
    v && [btn(['Auto-tune', h('small', {}, v.tune.on ? tuneText(v) : 'Off')], tuneSheet, { class: 'item', ...pressed(v.tune.on), 'data-f': 'tune' }),
      h('h2', {}, 'Sound'), h('div', { class: 'keysel names' }, Object.entries(S.VOICES).map(([id, x]) => btn(x.name, () => change(() => { v.style = id; delete v.fx; delete v.preset; }), pressed(v.style === id)))),
      v.style === 'own' && !mineOf('preset').some((p) => p.name === v.preset) && btn(v.preset, knobsSheet, { class: 'item', ...pressed(true) })],
    mineOf('preset').length > 0 && h('h2', {}, 'My presets'),
    mineOf('preset').map((p) => mineRow(p.name, null, () => { usePreset(on, p); effectsSheet(); }, async () => { try { await store.deleteMine(p.id); ui.mine = ui.mine.filter((x) => x !== p); effectsSheet(); } catch (e) { fail(e); } }, pressed(v?.style === 'own' && v.preset === p.name))),
    h('h2', {}, 'Your own'),
    btn(['Turn the knobs', h('small', {}, on.fx().map((u) => UNITS[u.t].name).join(', ') || 'No effects yet')], knobsSheet, { class: 'item' }),
    btn(['Open an FL Studio preset', h('small', {}, '.fst')], () => { closeSheet(); bringPresets(!v); }, { class: 'item' }),
    btn(['BandLab preset', h('small', {}, 'Build it here')], bandlabSheet, { class: 'item' }),
    btn('Hear it', () => { closeSheet(); on.hear(); }, { class: 'go' }));
}
const tuneText = (v) => { const { key, scale } = S.tuneKey(song, v); return S.keyText(key, scale).replace(/^e/, 'E'); };
/** Auto-tune: the key, how fast it grabs a note, and moving the voice up or down. */
function tuneSheet() {
  const v = onStrip()?.voice;
  if (!v) return;
  const t = v.tune;
  const change = (fn) => { edit(fn); again(); tuneSheet(); };
  const set = (x) => () => change(() => { Object.assign(t, x, { on: 1 }); });
  const now = S.tuneKey(song, v);
  const turn = (name, id) => knob(name, FX_COLORS.tune, { ...travel(S.TUNE_KNOBS[id]), rest: S.newTune()[id], mid: S.TUNE_KNOBS[id].low < 0 }, () => t[id], (x) => { t[id] = Math.round(x); t.on = 1; retune(); });
  openSheet(`${v.name} auto-tune`,
    h('div', { class: 'two' }, btn('Off', () => change(() => { t.on = 0; }), pressed(!t.on)), btn('On', set({}), { ...pressed(t.on), 'data-f': 'tuneon' })),
    h('h2', {}, 'Key'),
    btn([`Same as the song`, h('small', {}, keyName())], set({ key: null }), { class: 'item', ...pressed(t.key == null) }),
    h('div', { class: 'keysel' }, S.KEY_CHOICES.map((n, k) => btn(n, set({ key: k, scale: now.scale }), pressed(now.scale !== 'every' && now.key === k)))),
    h('div', { class: 'two' }, [['major', 'Major'], ['minor', 'Minor'], ['every', 'Every note']].map(([id, n]) => btn(n, set({ key: now.key, scale: id }), pressed(now.scale === id)))),
    h('h2', {}, 'Speed. 0 is the robot sound.'),
    h('div', { class: 'two' }, S.TUNE_FEELS.map((x) => btn(x.name, set({ speed: x.speed }), pressed(t.speed === x.speed)))),
    h('div', { class: 'knobs' }, turn('Speed', 'speed'), turn('Amount', 'amount'), turn('Pitch', 'shift'), turn('Detune', 'fine')),
    btn(playing() ? 'Stop' : 'Hear it', () => { if (playing()) { halt(); tuneSheet(); } else onStrip().hear()?.then(() => { if (sheet?.title.endsWith(' auto-tune')) tuneSheet(); }); }, { class: 'go' }));
}
/** A knob of the auto-tune stopped moving: hear it from the same place. */
let retuning;
function retune() { clearTimeout(retuning); retuning = setTimeout(() => { if (song) again(); }, 350); }
/** Every effect on the strip with its knobs. */
function knobsSheet() {
  const on = onStrip();
  if (!on) return;
  const change = (fn, draw) => { edit(() => { const fx = on.fx(); fn(fx); on.put(fx); }, false); if (draw) { paint(); knobsSheet(); } };
  const now = on.fx();
  openSheet(`${on.name} knobs`,
    btn(playing() ? 'Stop' : 'Hear it while you turn them', () => { if (playing()) { halt(); knobsSheet(); } else on.hear()?.then(() => { if (sheet?.title.endsWith(' knobs')) knobsSheet(); }); }, { class: 'item' }),
    !now.length && h('p', {}, 'No effects yet. Add one below.'),
    now.map((u, i) => h('div', { class: `unit${u.on ? '' : ' off'}`, style: { '--c': FX_COLORS[u.t] ?? 'var(--gold)' } },
      h('div', { class: 'unithd' }, h('b', {}, UNITS[u.t].name), btn(u.on ? 'On' : 'Off', () => change((fx) => { fx[i].on = u.on ? 0 : 1; }, true), { ...pressed(u.on), 'aria-label': `${UNITS[u.t].name} on` }), btn('Remove', () => change((fx) => { fx.splice(i, 1); }, true), { 'aria-label': `Remove ${UNITS[u.t].name}` })),
      h('div', { class: 'knobs' }, UNITS[u.t].knobs.map((n) => knob(n.name, FX_COLORS[u.t] ?? '#e9b872', n, () => on.fx()[i]?.[n.id] ?? 100, (x) => change((fx) => { fx[i][n.id] = x; })))))),
    h('h2', {}, 'Add an effect'),
    Object.entries(UNITS).filter(([, x]) => x.make).map(([t, x]) => btn([x.name, h('small', {}, x.about)], () => { if (now.length >= 20) say('That is as many effects as one track can have'); else change((fx) => { fx.push(newUnit(t)); }, true); }, { class: 'item' })),
    now.length > 0 && btn('Save as my preset', () => {
      const field = h('input', { class: 'field', value: on.preset ?? 'My sound', maxlength: '40', 'aria-label': 'Preset name' });
      openSheet('Save this sound', field, btn('Save', async () => {
        const item = { id: `pre-${S.newId()}`, kind: 'preset', name: field.value.trim() || 'My sound', fx: on.fx(), tune: on.voice?.tune.on ? (({ speed, amount, shift, fine }) => ({ speed, amount, shift, fine }))(on.voice.tune) : null, db: on.voice?.db ?? 0, skipped: [] };
        try { await store.saveMine(item); } catch { say('It could not be saved. Free up some space on your phone.'); return; }
        ui.mine.push(item);
        edit(() => on.put(structuredClone(item.fx), item.name));
        effectsSheet();
      }, { class: 'go' }));
      field.select();
    }, { class: 'go' }));
}
/** The ring in front of an effect's name, one colour for each kind, as in the desktop's Mixer. */
const FX_COLORS = { tune: '#e9b872', eq: '#5fa3f3', tone: '#5fa3f3', comp: '#e7a94a', multi: '#e7a94a', loud: '#e9876b', drive: '#d9699f', chorus: '#7fb2ff', echo: '#a98bf5', verb: '#45b8a0', limit: '#e5506a', level: '#8b8e95' };

// ── knobs and faders ───────────────────────────────────────────────────────
/** Where a volume sits on a fader or knob, and back: the desktop's curve. */
const LOWEST = Math.cbrt(S.gainOf(S.DB_MIN) / 2);
const dbAt = (db) => (Math.cbrt(S.gainOf(db) / 2) - LOWEST) / (1 - LOWEST);
const dbOf = (f) => Math.max(S.DB_MIN, Math.min(S.DB_MAX, Math.round(200 * Math.log10(2 * (LOWEST + f * (1 - LOWEST)) ** 3)) / 10));
const dbText = (db) => `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`;
const VOLUME = { at: dbAt, value: dbOf, show: dbText, rest: 0 };
const PAN = { at: (v) => (v + 1) / 2, value: (f) => (Math.abs(f - 0.5) < 0.03 ? 0 : Math.round((f * 2 - 1) * 100) / 100), show: (v) => (v ? `${Math.round(Math.abs(v) * 100)}${v < 0 ? 'L' : 'R'}` : 'C'), rest: 0, mid: true };
/** The travel of an effect's knob: `log` gives the low end more room. */
function travel({ low, high, unit = null, log = false, step = 0 }) {
  return {
    at: (v) => (log ? Math.log(Math.max(low, v) / low) / Math.log(high / low) : (v - low) / (high - low)),
    value: (f) => { const v = log ? low * (high / low) ** f : low + f * (high - low); const grain = step || (high - low >= 60 && !log ? 1 : v >= 100 ? 1 : v >= 10 || !log ? 0.1 : 0.01); return Math.round(v / grain) * grain; },
    show: (v) => `${Number(v.toFixed(v >= 100 || v <= -10 ? 0 : 1))}${unit == null ? '' : unit.startsWith(':') || unit === '%' ? unit : ` ${unit}`}`,
  };
}
/** Makes something draggable up and down (or by the arrow keys). One drag is one undo. */
function turnable(el, name, way, get, set, draw, tall) {
  const put = (f) => { edit(() => set(way.value(Math.max(0, Math.min(1, f)))), false); show(); };
  const show = () => { const v = get(); draw(way.at(v), way.show(v)); el.setAttribute('aria-valuenow', (way.at(v) * 100).toFixed(0)); el.setAttribute('aria-valuetext', way.show(v)); };
  for (const [k, v] of Object.entries({ role: 'slider', tabindex: '0', 'aria-label': name, 'aria-valuemin': '0', 'aria-valuemax': '100' })) el.setAttribute(k, v);
  let drag = null;
  let last = 0;
  const done = () => { const b = gesture; gesture = null; if (b) commit(b); showUndo(); };
  el.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    e.preventDefault();
    el.focus({ preventScroll: true });
    if (way.rest != null && e.timeStamp - last < 320) { last = 0; edit(() => set(way.rest), false); show(); showUndo(); return; } // twice: back to the middle
    last = e.timeStamp;
    drag = { y: e.clientY, f: way.at(get()) };
    begin();
    el.setPointerCapture(e.pointerId);
    el.classList.add('held');
  });
  el.addEventListener('pointermove', (e) => { if (drag) put(drag.f + (drag.y - e.clientY) / tall()); });
  for (const t of ['pointerup', 'pointercancel']) el.addEventListener(t, () => { if (!drag) return; drag = null; el.classList.remove('held'); done(); });
  el.addEventListener('keydown', (e) => { const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (by) { e.preventDefault(); put(way.at(get()) + by / 50); showUndo(); } });
  show();
  return el;
}
const ARC = 'M8.5 32.5A17 17 0 1 1 31.500 32.500'; // three quarters of a circle
function knob(name, color, range, get, set) {
  const way = range.at ? range : travel(range);
  const pic = svg(`<path d="${ARC}" pathLength="100"/><path d="${ARC}" pathLength="100" stroke="${color}"/><circle cx="20" cy="20" r="11.500"/><path d="M20 10.500V15.500"/>`, '0 0 40 40', 44, 'dial');
  const [, lit, , mark] = pic.children;
  const out = h('small');
  return turnable(h('div', { class: 'knob' }, h('span', {}, name), pic, out), name, way, get, set, (f, text) => {
    const [a, b] = way.mid ? [Math.min(f, 0.5), Math.max(f, 0.5)] : [0, f];
    lit.setAttribute('stroke-dasharray', `0 ${(a * 100).toFixed(1)} ${((b - a) * 100).toFixed(1)} 200`);
    mark.setAttribute('transform', `rotate(${(-137 + f * 274).toFixed(1)} 20 20)`);
    out.textContent = text;
  }, () => 170);
}
function trackSheet() {
  const v = voiceOf(ui.sel);
  const phones = pref.get('headphones', true);
  const listen = (x) => { pref.set('headphones', x); if (!x && player.hearing != null) hearMe(false); trackSheet(); };
  const field = h('input', { class: 'field', value: v.name, maxlength: '24', 'aria-label': 'Track name', onchange: () => { const n = field.value.trim(); if (n) edit(() => { v.name = n; }); } });
  openSheet('Track', field,
    v.kind === 'voice' && [h('h2', {}, 'I am listening on'), h('div', { class: 'two' }, btn('Headphones', () => listen(true), pressed(phones)), btn('Phone speaker', () => listen(false), pressed(!phones))),
      btn(['Words', h('small', {}, song.lyrics.trim() ? 'Written' : 'They show while you record')], wordsSheet, { class: 'item', 'data-f': 'words' }),
      btn(['My voice is off the beat', h('small', {}, pref.get('delay') == null ? 'Fix it' : 'Fixed')], timingSheet, { class: 'item' })],
    btn('Remove this track', () => { closeSheet(); edit(() => { song.takes = song.takes.filter((t) => t.track !== v.id); song.voices = song.voices.filter((x) => x !== v); pickRow(song.voices[0]?.id ?? null); }); again(); say(`${v.name} removed`, ['Undo', () => step(undo, redo, 'undo')]); }, { class: 'item bad' }));
}
function takeSheet(id) {
  const t = song.takes.find((x) => x.id === id);
  const others = song.voices.filter((v) => v.id !== t.track && v.kind === voiceOf(t.track).kind);
  const nudge = (by) => { edit(() => { t.nudge = Math.max(-0.4, -t.trim, Math.min(0.4, Math.round((t.nudge + by) * 100) / 100)); }, false); out.textContent = label(); again(); };
  const label = () => (Math.abs(t.nudge) < 0.005 ? 'On time' : `${Math.abs(Math.round(t.nudge * 1000))} ms ${t.nudge > 0 ? 'earlier' : 'later'}`);
  const out = h('output', { style: { 'font-size': '24px' } }, label());
  openSheet(t.name,
    h('h2', {}, 'If it is a little off the beat, move it'),
    h('div', { class: 'dial' }, btn('‹', () => nudge(0.01), { 'aria-label': 'Earlier' }), out, btn('›', () => nudge(-0.01), { 'aria-label': 'Later' })),
    others.length > 0 && h('h2', {}, 'Move it to'),
    others.map((v) => btn(v.name, () => { closeSheet(); edit(() => { t.track = v.id; pickRow(v.id); }); again(); }, { class: 'item' })),
    btn(['Save this sound', h('small', {}, 'WAV, without effects')], () => { const a = files.get(t.src); if (a) give(new Blob([wav([a.pcm, a.right].filter(Boolean), a.sr)], { type: 'audio/wav' }), `${S.fileName(`${song.name} ${t.name}`)}.wav`); else say('This recording is missing from your phone'); }, { class: 'item' }));
}

// ── the Channel rack ───────────────────────────────────────────────────────
const held = (lane = ui.lane) => LANES[lane].base != null;
const mini = (notes, color) => svg(notes.map((n) => `<rect x="${n.s + 0.1}" y="0" width="${Math.max(0.7, n.l - 0.3)}" height="10"${color ? ` fill="${color}"` : ''}/>`).join(''), '0 0 32 10', 0, 'mini');
/** The patterns of the song: the one on the screen by name, the others by number. */
function patterns() {
  const all = S.beatsOf(song);
  return h('div', { class: 'pats', role: 'group', 'aria-label': 'Patterns' },
    all.map((b) => btn(ui.beat === b ? patName(b) : String(S.BEATS.indexOf(b) + 1), () => showBeatOf(b), { ...pressed(ui.beat === b), 'aria-label': patName(b) })),
    all.length < S.BEATS.length && btn('+', newPattern, { 'aria-label': 'New pattern', 'data-f': 'newpat' }));
}
function showBeatOf(b) { ui.beat = b; if (player.playing && player.mode.beat) player.mode = { beat: b }; paint(); }
function newPattern() {
  const next = S.BEATS.find((b) => !S.beatsOf(song).includes(b));
  const make = (copy) => {
    closeSheet();
    const was = ui.beat;
    if (copy) edit(() => { song.beats[next] = structuredClone(song.beats[was]); }, false);
    ui.beat = next;
    showBeatOf(next);
    say(`To hear ${patName(next)} in the song, tap a part's name in the Playlist and pick it`);
  };
  openSheet('New pattern', btn(['Copy this one', h('small', {}, `Then change ${patName(ui.beat)} a little`)], () => make(true), { class: 'item' }), btn(['Start empty', h('small', {}, 'A new beat')], () => make(false), { class: 'item' }));
}
function rack() {
  const lanes = song.beats[ui.beat];
  const empty = lanes.every((l) => !l.length);
  const row = (l, i) => {
    const on = S.heard(song, i);
    const notes = lanes[i];
    const name = h('div', { class: 'ch', ...(ui.lane === i ? { 'data-on': '1' } : {}) },
      btn(h('i'), () => edit(() => S.muteLane(song, i, !(song.sounds[i].mute || song.groups[S.groupOf(i)].mute))), { class: 'led', 'data-led': String(i), ...pressed(on), 'aria-label': `${l.name} on` }),
      btn(l.name, () => { pickLane(i); paint(); player.tap(song, i); }, { ...pressed(ui.lane === i), 'data-f': `ch${i}` }));
    if (held(i)) return h('div', { class: `chrow tune${on ? '' : ' quiet'}`, style: { '--c': l.color } }, name, btn('', () => { pickLane(i); go('roll'); }, { class: 'pic', style: { 'background-image': tile(S.groupOf(i), ui.beat) }, 'aria-label': `${l.name} notes: open the Piano roll` }));
    const dots = h('div', { class: 'dots', role: 'group', 'aria-label': `${l.name} steps` }, Array.from({ length: S.STEPS }, (_, s) => {
      const n = notes.find((x) => x.s === s);
      return h('button', { type: 'button', ...pressed(n), 'aria-label': `Step ${s + 1}`, style: n?.v < 1 ? { '--v': String(0.35 + 0.65 * n.v) } : {}, 'data-s': String(s) });
    }));
    dots.onclick = (e) => {
      const s = Number(e.target.dataset?.s ?? -1);
      if (s < 0) return;
      const n = S.noteAt(song, ui.beat, i, s);
      const first = lanes.every((x) => !x.length);
      edit(() => { if (!song.groups[0].on) song.groups[0].on = 1; if (n) S.dropNote(song, ui.beat, i, n); else S.putNote(song, ui.beat, i, { s }); }, false);
      if (!n && !player.playing) player.tap(song, i);
      if (first || ui.lane !== i) { pickLane(i); paint(); return; }
      e.target.setAttribute('aria-pressed', String(!n));
      e.target.style.removeProperty('--v');
      showUndo();
    };
    return h('div', { class: `chrow${on ? '' : ' quiet'}`, style: { '--c': l.color } }, name, dots);
  };
  const i = ui.lane;
  const x = song.sounds[i];
  return shell('rack',
    titleBar('Channel rack', patterns(), btn('Pads', () => { ui.pads = S.groupOf(i); go('pads'); }, { class: 'end', 'data-f': 'pads' })),
    h('div', { class: 'scroll rk' }, h('div', { class: 'inner' },
      h('div', { class: 'rkruler' }, h('div', { class: 'corner' }), Array.from({ length: 8 }, (_, k) => h('i', {}, k % 4 ? `${1 + (k >> 2)}:${(k % 4) + 1}` : String(1 + (k >> 2))))),
      LANES.map(row),
      h('b', { class: 'head' })),
    h('div', { class: 'tools' }, btn('Surprise me', () => { edit(() => S.surprise(song, ui.beat, Math.random, song.groups.slice(1).every((g) => g.on) ? undefined : [[0, 1, 2], [3, 4]])); if (!playing()) start(0); }, { 'data-f': 'surprise', class: 'gold' }),
      btn(['Kit', h('small', {}, kitName())], kitSheet, { 'data-f': 'kit' }),
      btn('Clear', () => { if (empty) return; edit(() => { song.beats[ui.beat] = LANES.map(() => []); }); say(`${patName(ui.beat)} cleared`, ['Undo', () => step(undo, redo, 'undo')]); }, { 'aria-disabled': String(empty) })),
    empty && h('p', { class: 'hint' }, 'Tap the dots to place a sound, or open Pads and play it.')),
    h('div', { class: 'panel chan', style: { '--c': LANES[i].color } },
      knob('Vol', LANES[i].color, VOLUME, () => song.sounds[i].db, (v) => { song.sounds[i].db = v; }),
      knob('Pan', LANES[i].color, PAN, () => song.sounds[i].pan ?? 0, (v) => { if (v) song.sounds[i].pan = v; else delete song.sounds[i].pan; }),
      h('div', { class: 'acts' },
        btn(['Sound', h('small', {}, S.soundOf(x).name)], soundSheet, { 'data-f': 'sound' }),
        btn(['Patterns', h('small', {}, 'Ready ones')], laneSheet, { 'data-f': 'patterns' }),
        btn(['Notes', h('small', {}, 'Piano roll')], () => go('roll'), { 'data-f': 'notes' }))));
}
/** Ready patterns for one sound. */
function laneSheet() {
  const i = ui.lane;
  const lane = LANES[i];
  const now = JSON.stringify(song.beats[ui.beat][i]);
  openSheet(`${lane.name} patterns`,
    S.patternsOf(i).map((p) => btn([p.name, mini(p.notes, lane.color)], () => {
      edit(() => { S.usePattern(song, ui.beat, i, p.id); song.groups[S.groupOf(i)].on = 1; if (song.sounds[i].mute) S.muteLane(song, i, false); });
      if (!playing()) start(0);
      laneSheet();
    }, { class: 'item pat', ...pressed(JSON.stringify(p.notes) === now) })),
    btn('No notes', () => { edit(() => { song.beats[ui.beat][i] = []; }); laneSheet(); }, { class: 'item', ...pressed(now === '[]') }));
}

// ── the Piano roll ─────────────────────────────────────────────────────────
const ZOOM = [21, 28, 44]; // the width of a step
const TALL = 28; // the height of a key
/** The rows from high to low: every key, only the song's key, or the five drums. */
function rollRows() {
  if (!held()) return GROUPS[0].lanes.map((l) => ({ lane: l, name: LANES[l].name }));
  const low = S.midiOf(song, ui.lane, -14);
  const high = S.midiOf(song, ui.lane, 21);
  const rows = [];
  for (let midi = high; midi >= low; midi--) {
    const { d, x } = S.degreeOf(song, ui.lane, midi);
    if (x && ui.inKey) continue;
    rows.push({ midi, d, x, name: S.noteName(midi), black: S.noteName(midi).length > 1, home: !x && ((d % 7) + 7) % 7 === 0 });
  }
  return rows;
}
let last = 1; // a new note is as long as the last one, as in FL
function rollView() {
  const drums = !held();
  const lane = LANES[ui.lane];
  const rows = rollRows();
  const wide = ZOOM[ui.zoom];
  const tall = drums ? 52 : TALL;
  const rowOf = (n, l) => (drums ? GROUPS[0].lanes.indexOf(l) : rows.findIndex((r) => r.midi === n));
  const lanes = drums ? GROUPS[0].lanes : [ui.lane];
  const chord = lane.id === 'keys' && ui.chord;
  const sheetOf = h('div', { class: 'sheetof', role: 'application', tabindex: '0', 'aria-label': `${drums ? 'Drum' : lane.name} notes. Tap to add a note, tap a note to remove it, drag it to move it.`, style: { width: px(S.STEPS * wide), height: px(rows.length * tall), '--w': px(wide), '--t': px(tall) } },
    rows.map((r) => h('i', { class: `${r.black ? 'black' : ''}${r.home ? ' root' : ''}${r.x ? ' off' : ''}` })));
  const vel = h('div', { class: 'velbed', style: { width: px(S.STEPS * wide), '--w': px(wide) } });
  const put = (what) => { edit(what, false); fill(); showUndo(); };
  const fill = () => {
    sheetOf.querySelectorAll('u').forEach((e) => e.remove());
    for (const l of lanes) {
      for (const n of song.beats[ui.beat][l]) {
        S.keysOf(song, l, n).forEach((midi, k) => {
          const y = rowOf(midi, l);
          if (y < 0) return;
          const el = h('u', { class: k ? 'chord' : '', style: { left: px(n.s * wide), width: px((drums ? 1 : n.l) * wide - 1), top: px(y * tall), '--v': String(0.45 + 0.55 * (n.v ?? 1)), ...(drums ? { '--n': LANES[l].color } : {}) } }, !drums && !k && n.l * wide > 40 ? S.noteName(midi) : '');
          if (!k) movable(el, l, n);
          sheetOf.append(el);
        });
      }
    }
    vel.replaceChildren(...song.beats[ui.beat][ui.lane].map((n) => {
      const stem = h('div', { class: 'stem', style: { left: px(n.s * wide), width: px(Math.max(18, Math.min(wide, 30))) } }, h('i'));
      const way = { at: (v) => v, value: (f) => Math.round(Math.max(0.05, f) * 100) / 100, show: (v) => `${Math.round(v * 100)}%` };
      return turnable(stem, `Loudness of step ${n.s + 1}`, way, () => n.v ?? 1, (v) => { if (v < 1) n.v = v; else delete n.v; }, (f) => stem.style.setProperty('--v', String(f)), () => 52);
    }));
  };
  /** Tap a note to take it away, drag it to move it, drag its end to make it longer. */
  function movable(el, l, n) {
    let drag = null;
    el.onpointerdown = (e) => {
      if (e.button) return;
      e.stopPropagation();
      const r = el.getBoundingClientRect();
      const grab = Math.min(16, r.width * 0.4);
      drag = { x: e.clientX, y: e.clientY, end: !drums && r.right - e.clientX < grab, s: 0, up: 0, far: false };
      el.setPointerCapture(e.pointerId);
      el.classList.add('held');
    };
    el.onpointermove = (e) => {
      if (!drag) return;
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 6) drag.far = true;
      if (!drag.far) return;
      const s = Math.round((e.clientX - drag.x) / wide);
      if (drag.end) { drag.s = Math.max(1 - n.l, Math.min(S.roomFor(song, ui.beat, l, n) - n.l, s)); el.style.width = px((n.l + drag.s) * wide - 1); return; }
      drag.s = Math.max(-n.s, Math.min(S.STEPS - 1 - n.s, s));
      const from = rowOf(S.keysOf(song, l, n)[0], l);
      const up = Math.max(-from, Math.min(rows.length - 1 - from, Math.round((e.clientY - drag.y) / tall)));
      if (up !== drag.up) { drag.up = up; const r = rows[from + up]; if (!player.playing) player.tap(song, r.lane ?? l, r.d ?? 0, false, r.x ?? 0); }
      el.style.transform = `translate(${px(drag.s * wide)}, ${px(drag.up * tall)})`;
    };
    el.onpointerup = (e) => {
      e.stopPropagation();
      if (!drag) return;
      const { s, up, end: longer, far } = drag;
      drag = null;
      if (!far) { put(() => S.dropNote(song, ui.beat, l, n)); return; }
      if (longer) { put(() => { n.l += s; }); last = n.l; return; }
      if (!s && !up) { fill(); return; }
      const to = rows[rowOf(S.keysOf(song, l, n)[0], l) + up];
      put(() => { S.dropNote(song, ui.beat, l, n); S.putNote(song, ui.beat, to.lane ?? l, { ...n, x: to.x ?? 0, d: to.d ?? 0, s: n.s + s }); });
    };
    el.onpointercancel = () => { drag = null; fill(); };
    el.onclick = (e) => e.stopPropagation();
  }
  const add = (s, r) => {
    const l = r.lane ?? ui.lane;
    let n;
    put(() => {
      song.groups[S.groupOf(l)].on = 1;
      n = S.putNote(song, ui.beat, l, { s, l: 1, d: r.d ?? 0, x: r.x ?? 0, c: chord ? 1 : 0 });
      if (!drums) n.l = Math.min(last, S.roomFor(song, ui.beat, l, n));
    });
    if (drums && ui.lane !== l) { pickLane(l); paint(); }
    if (!player.playing) player.tap(song, l, r.d ?? 0, chord, r.x ?? 0);
  };
  const where = (e) => { const r = sheetOf.getBoundingClientRect(); return [Math.max(0, Math.min(S.STEPS - 1, Math.floor((e.clientX - r.left) / wide))), rows[Math.max(0, Math.min(rows.length - 1, Math.floor((e.clientY - r.top) / tall)))]]; };
  sheetOf.onclick = (e) => { if (e.detail !== 0) add(...where(e)); };
  // the keyboard way: arrows move a cell, Enter puts a note there or takes it away
  const cell = { s: 0, y: drums ? 0 : rows.findIndex((r) => r.home && r.d === 0) };
  sheetOf.onkeydown = (e) => {
    const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (move) { cell.s = Math.max(0, Math.min(S.STEPS - 1, cell.s + move[0])); cell.y = Math.max(0, Math.min(rows.length - 1, cell.y + move[1])); sheetOf.setAttribute('aria-label', `${rows[cell.y].name}, step ${cell.s + 1}`); e.preventDefault(); }
    if (e.key === 'Enter') { const r = rows[cell.y]; const l = r.lane ?? ui.lane; const n = S.noteAt(song, ui.beat, l, cell.s, r.d, r.x); if (n) put(() => S.dropNote(song, ui.beat, l, n)); else add(cell.s, r); e.preventDefault(); }
  };
  fill();
  const keys = h('div', { class: `keys${drums ? ' names' : ''}`, style: { '--t': px(tall) } }, rows.map((r) => btn(r.name, () => { if (drums && ui.lane !== r.lane) { pickLane(r.lane); paint(); } player.tap(song, r.lane ?? ui.lane, r.d ?? 0, chord, r.x ?? 0); }, { class: `${r.black ? 'black' : ''}${r.home ? ' root' : ''}`, 'aria-label': `Play ${r.name}`, tabindex: '-1', ...(drums ? { ...pressed(ui.lane === r.lane), style: { '--c': LANES[r.lane].color } } : {}) })));
  return shell('roll',
    titleBar('Piano roll', btn([drums ? 'Drums' : lane.name, icon('down', 14)], channelSheet, { class: 'of', style: { '--c': drums ? GROUPS[0].color : lane.color }, 'data-f': 'of' }), patterns()),
    h('div', { class: 'tools' },
      !drums && btn(ui.inKey ? 'Every key' : `Only ${keyName()}`, () => { ui.inKey = !ui.inKey; delete scrolls[place]; app.querySelector('.scroll').remove(); paint(); }, { 'data-f': 'inkey' }),
      lane.id === 'keys' && btn('Chords', () => { ui.chord = !ui.chord; paint(); }, { ...pressed(ui.chord), 'data-f': 'chord' }),
      btn('Patterns', laneSheet, { 'data-f': 'patterns' }),
      btn('Clear', () => { edit(() => { song.beats[ui.beat][ui.lane] = []; }); }, { 'aria-disabled': String(!song.beats[ui.beat][ui.lane].length) }),
      btn(icon('zoom', 20), () => { ui.zoom = (ui.zoom + 1) % ZOOM.length; paint(); }, { class: 'end', 'aria-label': 'Zoom', 'data-f': 'zoom' })),
    h('div', { class: 'scroll pr', style: { '--w': px(wide) } }, h('div', { class: 'inner' },
      h('div', { class: 'prruler' }, h('div', { class: 'corner' }), Array.from({ length: 8 }, (_, k) => h('i', {}, k % 4 ? `${1 + (k >> 2)}:${(k % 4) + 1}` : String(1 + (k >> 2))))),
      h('div', { class: 'prbody' }, keys, sheetOf),
      h('div', { class: 'vel' }, h('div', { class: 'corner' }, 'Loud'), vel),
      h('b', { class: 'head' }))));
}
/** Shows the notes when the Piano roll opens. */
function centreRoll(box) {
  if (!held()) return;
  const ys = [...box.querySelectorAll('.sheetof u')].map((u) => parseFloat(u.style.top));
  const home = box.querySelectorAll('.sheetof i.root');
  const y = ys.length ? (Math.min(...ys) + Math.max(...ys)) / 2 : [...home].at(-3)?.offsetTop ?? 0;
  box.scrollTop = y - (box.clientHeight - 110) / 2 + TALL;
}
function channelSheet() {
  openSheet('Channel', [0, 5, 6, 7].map((l) => btn([S.groupOf(l) ? LANES[l].name : 'Drums', mini(S.groupOf(l) ? song.beats[ui.beat][l] : GROUPS[0].lanes.flatMap((k) => song.beats[ui.beat][k]), LANES[l].color)], () => { closeSheet(); pickLane(l); paint(); player.load(song).catch(fail); }, { class: 'item pat', ...pressed(S.groupOf(ui.lane) === S.groupOf(l)) })));
}

// ── the Mixer ──────────────────────────────────────────────────────────────
function mixer() {
  const strip = (id, no, name, color, x, fx, heard) => {
    const cap = h('div', { class: 'cap' });
    const lane = h('div', { class: 'run-of' }, cap);
    const out = h('output');
    turnable(cap, `${name} volume`, VOLUME, x.db, x.setDb, (f, text) => { lane.style.setProperty('--f', f.toFixed(4)); out.textContent = text; }, () => Math.max(60, lane.clientHeight - 34));
    return h('div', { class: `strip-of${id === 'master' ? ' master' : ''}${heard ? '' : ' quiet'}`, style: { '--c': color }, ...(ui.strip === id ? { 'data-on': '1' } : {}) },
      btn([h('span', {}, no), fx.length > 0 && h('i', {}, String(fx.length))], () => { pickStrip(id); paint(); }, { class: 'no', 'aria-label': `${name}. Pick this strip`, ...pressed(ui.strip === id), 'data-f': `x${id}` }),
      btn([fx.slice(0, 3).map(([t, n, on]) => h('span', { class: on ? '' : 'off', style: { '--r': FX_COLORS[t] ?? 'var(--gold)' } }, n)), fx.length > 3 ? h('small', {}, `+${fx.length - 3}`) : fx.length < 3 && id !== 'master' && h('small', {}, '+')], () => { if (id === 'master') { say('The limiter is always on, so a loud song never crackles'); return; } pickStrip(id); paint(); effectsSheet(); }, { class: 'slots', 'aria-label': `${name} effects` }),
      x.pan ? knob('Pan', color, PAN, x.pan, x.setPan) : h('div', { class: 'knob gap' }),
      h('div', { class: 'msrow' }, h('i', { class: 'lamp' }), id !== 'master' && [small('M', `Mute ${name}`, x.mute, () => edit(x.toggleMute), `mm${id}`), small('S', `Hear only ${name}`, x.solo, () => edit(x.toggleSolo), `ms${id}`)]),
      h('div', { class: 'fade' }, h('div', { class: 'meter', 'data-ear': String(id) }, h('i')), lane, h('em', {}, name)),
      out);
  };
  const turnOf = (o) => ({ db: () => o.db, setDb: (v) => { o.db = v; }, pan: () => o.pan ?? 0, setPan: (v) => { if (v) o.pan = v; else delete o.pan; }, solo: o.solo, toggleSolo: () => { if (o.solo) delete o.solo; else o.solo = 1; } });
  const fxOf = (list) => list.map((u) => [u.t, UNITS[u.t].name, u.on]);
  // your own tracks first, so what you put in is on 1; then the sounds of the beat, if there is one
  const own = S.tracksOf(song);
  const beat = LANES.map((_, i) => i).filter((i) => song.groups[S.groupOf(i)].on);
  return shell('mix', titleBar('Mixer', h('span', { class: 'of', style: { '--c': ui.strip === 'master' ? '#e9e7e3' : typeof ui.strip === 'number' ? LANES[ui.strip].color : aVoice() ? colorOf(aVoice()) : 'inherit' } }, ui.strip === 'master' ? 'Master' : typeof ui.strip === 'number' ? LANES[ui.strip].name : aVoice()?.name ?? ''),
    ui.strip !== 'master' && btn('Effects', effectsSheet, { class: 'end', 'data-f': 'effects' })),
  h('div', { class: 'scroll strips' }, h('div', { class: 'inner' },
    strip('master', 'M', 'Master', '#d5dae2', { db: () => song.master ?? 0, setDb: (v) => { if (v) song.master = v; else delete song.master; } }, [['limit', 'Limiter', 1]], true),
    own.map((v, k) => strip(v.id, String(k + 1), v.name, colorOf(v), { ...turnOf(v), mute: v.mute, toggleMute: () => { v.mute = v.mute ? 0 : 1; } }, [...(v.tune.on ? [['tune', 'Auto-tune', 1]] : []), ...fxOf(S.effectsOf(v))], S.voiceHeard(song, v))),
    beat.map((i, k) => [LANES[i], i, k]).map(([l, i, k]) => strip(i, String(own.length + k + 1), l.name, l.color, { ...turnOf(song.sounds[i]), mute: song.sounds[i].mute || song.groups[S.groupOf(i)].mute, toggleMute: () => S.muteLane(song, i, !(song.sounds[i].mute || song.groups[S.groupOf(i)].mute)) }, fxOf(song.sounds[i].fx ?? []), S.heard(song, i))))));
}

// ── the pads ───────────────────────────────────────────────────────────────
const padHint = () => (ui.rec ? 'Play the pads. It goes round, so keep adding.' : song.beats[ui.beat].some((l) => l.length) ? 'Tap the red dot to add more' : 'Tap the red dot, then play the pads');
/** Puts what was just played into the beat, on the nearest step. */
function keepHit(lane, at, d = 0, c = 0) {
  let note;
  edit(() => { song.sounds[lane].mute = 0; note = S.putNote(song, ui.beat, lane, { s: at % S.STEPS, d, c }); }, false);
  drawLoop();
  return note;
}
function drawLoop() {
  const strip = app.querySelector('.loop');
  if (strip) strip.style.backgroundImage = tile(ui.pads, ui.beat);
  showUndo();
}
player.onroll = (lane, at) => { if (ui.view !== 'pads') return; flash(app.querySelector(`[data-pad="${lane}"]`)); if (ui.rec && !S.noteAt(song, ui.beat, lane, at)) keepHit(lane, at); };
function padDown(el, lane, d = 0) {
  if (ui.roll && ui.pads === 0) {
    player.rolls.set(lane, true);
    if (!playing()) start(0);
    return () => player.rolls.delete(lane);
  }
  const chord = LANES[lane].id === 'keys' && ui.chord;
  flash(el);
  const off = player.press(song, lane, d, chord);
  let note = null;
  let at = 0;
  if (ui.rec && player.playing && player.beatAt > -0.6) { at = Math.max(0, Math.round(player.beatAt)); note = keepHit(lane, at, d, chord ? 1 : 0); }
  return () => {
    off();
    if (!note || LANES[lane].base == null || !player.playing || !song?.beats[ui.beat][lane].includes(note)) return;
    const l = Math.max(1, Math.min(Math.round(player.beatAt - at), S.roomFor(song, ui.beat, lane, note)));
    if (l !== note.l) { edit(() => { note.l = l; }, false); drawLoop(); }
  };
}
function recordPads() {
  if (ui.rec) { ui.rec = false; player.clicking = false; paintPlay(); return; }
  if (ui.mode !== 'pat') { halt(); ui.mode = 'pat'; paint(); }
  ui.rec = true;
  if (player.playing) { player.clicking = true; paintPlay(); } else start(0, 4);
}
function padsView() {
  const g = GROUPS[ui.pads];
  const drums = ui.pads === 0;
  const lane = g.lanes[0];
  const low = ui.oct * 7;
  const pads = drums
    ? g.lanes.map((i) => padButton(LANES[i].name, LANES[i].color, i, (el) => padDown(el, i)))
    : [6, 7, 4, 5, 2, 3, 0, 1].map((k) => { const d = low + k; const name = S.noteName(S.midiOf(song, lane, d)); return padButton(name, LANES[lane].color, d, (el) => padDown(el, lane, d), { 'aria-label': `${g.name} ${name}`, ...(k % 7 ? {} : { 'data-home': '1' }) }); });
  if (drums) pads.push(btn(h('span', {}, 'Roll', h('small', {}, ui.roll ? 'On: hold a pad' : 'Off')), () => { ui.roll = !ui.roll; player.rolls.clear(); paint(); }, { class: 'pad roller', ...pressed(ui.roll), 'data-f': 'roll' }));
  return shell('pads',
    titleBar('Pads', h('div', { class: 'groups' }, GROUPS.map((x, i) => btn(x.name, () => { ui.pads = i; ui.oct = 0; pickLane(x.lanes[0]); player.rolls.clear(); if (!song.groups[i].on) edit(() => { song.groups[i].on = 1; }); else paint(); }, { ...pressed(ui.pads === i), style: { '--c': x.color }, 'data-f': `g${i}` }))),
      btn('Steps', () => go('rack'), { class: 'end', 'data-f': 'steps' })),
    btn(h('b', { class: 'head' }), () => { pickLane(lane); go('roll'); }, { class: 'loop', style: { '--c': g.color, 'background-image': tile(ui.pads, ui.beat) }, 'aria-label': `${g.name} notes: open the Piano roll` }),
    h('div', { class: `grid ${drums ? 'drums' : 'tune'}` }, pads),
    h('div', { class: 'tools' }, h('p', { class: 'hint', 'aria-live': 'polite' }, padHint()),
      LANES[lane].id === 'keys' && btn('Chords', () => { ui.chord = !ui.chord; paint(); }, { ...pressed(ui.chord), 'data-f': 'chord' }),
      !drums && btn(['Octave', h('small', {}, ['Low', 'Middle', 'High'][ui.oct + 1])], () => { ui.oct = ui.oct === 1 ? -1 : ui.oct + 1; paint(); }, { 'data-f': 'oct' }),
      btn([drums ? 'Kit' : 'Sound', h('small', {}, drums ? kitName() : S.soundOf(song.sounds[lane]).name)], () => { pickLane(lane); if (drums) kitSheet(); else soundSheet(); }, { 'data-f': 'kit' })));
}

// ── recording ──────────────────────────────────────────────────────────────
function askThenRecord() {
  if (pref.get('headphones') != null) { startTake(); return; }
  const answer = (v, hear = false) => async () => { pref.set('headphones', v); closeSheet(); if (hear) { try { await player.hear(recordTrack().id, song); } catch (e) { await player.hear(null); fail(e); return; } } startTake(); };
  openSheet('Are you wearing headphones?', h('p', {}, 'Your voice sounds best with them. Without them, the beat can get into your recording.'),
    btn('Yes, and let me hear myself', answer(true, true), { class: 'go' }), btn('Yes, just the beat', answer(true), { class: 'item mid' }), btn('No, use the phone speaker', answer(false), { class: 'item mid' }));
}
/** Hearing yourself through the voice track. It needs headphones: from a speaker it would howl. */
function hearMe(on = player.hearing == null) {
  const set = async () => {
    const v = recordTrack(false);
    if (on && !v) { say('Add a voice track first'); return; }
    try { await player.hear(on ? v.id : null, song); } catch (e) { await player.hear(null); fail(e); }
    if (!song) { player.hear(null); return; }
    paintHear();
    if (on && player.hearing != null && player.lag > 0.06) say(`You hear yourself ${Math.round(player.lag * 1000)} ms late on this phone. Wired headphones are the fastest.`);
  };
  if (on && !pref.get('headphones', false)) {
    openSheet('Put on headphones first', h('p', {}, 'You hear the microphone while you sing. Out of a speaker, it would howl.'),
      btn('They are on', () => { pref.set('headphones', true); closeSheet(); set(); }, { class: 'go' }), btn('Not now', () => closeSheet(), { class: 'item mid' }));
    return;
  }
  set();
}
const hearButton = () => btn(['Hear me', h('small', {}, player.hearing != null ? 'On' : 'Off')], () => hearMe(), { class: 'hear', ...pressed(player.hearing != null), 'data-f': 'hear' });
function paintHear() { for (const b of app.querySelectorAll('.hear')) { b.setAttribute('aria-pressed', String(player.hearing != null)); b.lastChild.textContent = player.hearing != null ? 'On' : 'Off'; } }
player.onhear = paintHear;
let lock = null;
/** The track the red dot records on: the chosen voice, or else the last one, or a new one. */
function recordTrack(make = true) {
  const v = voiceOf(ui.sel);
  return v?.kind === 'voice' ? v : song.voices.findLast((x) => x.kind === 'voice') ?? (make ? addVoice() : null);
}
async function startTake() {
  if (live) return;
  document.activeElement?.blur?.();
  halt();
  begin();
  const v = recordTrack();
  const at = ui.cursor >= S.songEnd(song) - 1 ? 0 : ui.cursor;
  const path = svg('<path vector-effect="non-scaling-stroke"/>', '0 0 1 40', 0, 'wave');
  const mine = live = { track: v.id, at, count: null, peaks: [], path, el: h('div', { class: 'block clip taking', style: { left: px(at * PX), width: '0px' } }, path) };
  pickRow(v.id);
  Object.assign(ui, { view: 'list', mode: 'song', cursor: at, follow: true });
  paint();
  app.querySelector('.count').textContent = '';
  app.querySelector('.left').textContent = 'Opening the mic';
  app.querySelector('.taking')?.scrollIntoView({ block: 'center', inline: 'nearest' });
  try {
    await tuned();
    const ok = await player.record(song, { at, track: v.id, audio: files, headphones: pref.get('headphones', true), delay: pref.get('delay'), onend: (why) => { player.stop(); say(why); } });
    if (!ok) throw new Error('Recording was stopped');
    paintPlay();
    lock = await navigator.wakeLock?.request('screen').catch(() => null);
    if (live !== mine) lock?.release();
  } catch (e) {
    player.finish();
    dropTake();
    fail(e);
  }
}
/** Back to how it was before the red dot. */
function dropTake() {
  live = null;
  song = JSON.parse(gesture);
  gesture = null;
  player.changed(song);
  paint();
}
async function finishTake() {
  const { track, at } = live;
  lock?.release?.();
  lock = null;
  ui.cursor = at; // so Play plays what was just sung
  const made = player.finish();
  if (!made) { dropTake(); say('Nothing recorded'); return; }
  live = null;
  const src = `${song.id}-${S.newId()}`;
  const { audio, ...info } = made;
  files.set(src, audio);
  const n = Math.max(0, ...song.takes.map((t) => Number(/^Take (\d+)$/.exec(t.name)?.[1] ?? 0))) + 1;
  song.takes.push({ id: S.newId(), src, track, at, name: `Take ${n}`, end: info.dur, nudge: 0, ...info });
  end();
  save(true);
  try { await store.saveAudio(src, audio); } catch { say('This recording could not be saved. Free up some space on your phone.'); return; }
  if (info.peak < 0.02) say('That was very quiet. Move closer to the mic.');
  else if (info.peak > 0.99) say('That was too loud and may crackle. Move back a little.');
}
function timingSheet() {
  const saved = pref.get('delay');
  const note = h('p', { 'aria-live': 'polite' }, saved == null
    ? 'Phones hear and record a little late. This measures how late yours is, so your voice lands on the beat.'
    : `Your phone is ${Math.round(saved * 1000)} ms late, and new takes are moved back by that much. Check again if you change headphones.`);
  const start = btn('Play the clicks', async () => {
    if (start.disabled) return;
    start.disabled = true;
    note.textContent = 'Listening. Stay quiet for 4 seconds.';
    try {
      const d = await player.measure();
      if (d == null) note.textContent = 'The clicks were not heard. Turn the volume up, hold the mic close to the sound, and try again.';
      else {
        pref.set('delay', d);
        note.textContent = `Done. Your phone is ${Math.round(d * 1000)} ms late, and new takes are fixed for you.${d > 0.12 ? ' That is a lot: with Bluetooth headphones, use wired ones to record.' : ''}`;
      }
    } catch (e) { note.textContent = e.message; }
    start.disabled = false;
  }, { class: 'go' });
  openSheet('Fix my timing', note, h('p', {}, 'Turn the volume up. On headphones, hold one side against the phone\'s microphone.'), start,
    saved != null && btn('Forget this check', () => { pref.set('delay', null); closeSheet(); }, { class: 'item' }));
}

// ── sheets ─────────────────────────────────────────────────────────────────
function openSheet(title, ...kids) {
  const back = sheet ? sheet.back : document.activeElement;
  const at = sheet?.title === title ? sheet.el.firstChild.scrollTop : 0; // the same sheet again: stay where the finger is
  sheet?.el.remove();
  document.getElementById('say').replaceChildren();
  const box = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('div', { class: 'title' }, h('h1', {}, title), btn('Done', () => closeSheet())), kids);
  const el = h('div', { class: 'shade', onclick: (e) => { if (e.target === el) closeSheet(); } }, box);
  sheet = { el, back, title };
  app.append(el);
  box.scrollTop = at;
  box.querySelector('.title button').focus({ preventScroll: true });
}
function closeSheet() {
  if (!sheet) return;
  const { el, back, onclose } = sheet;
  sheet = null;
  el.remove();
  onclose?.();
  if (back?.isConnected) back.focus({ preventScroll: true });
}

function renameSheet() {
  const field = h('input', { class: 'field', value: song.name, maxlength: '60', 'aria-label': 'Song name', onkeydown: (e) => { if (e.key === 'Enter') done(); } });
  const done = () => { const n = field.value.trim(); closeSheet(); if (n) edit(() => { song.name = n; }); };
  openSheet('Song name', field, btn('Save', done, { class: 'go' }));
  field.select();
}
/** The kit the drums come from: ours, or the musician's own. */
const kitName = () => { const own = song.sounds.find((x, i) => i < 5 && x.own); return own ? mineOf('sound').find((x) => x.id === own.s)?.kit ?? 'My sounds' : S.KITS.find((k) => k.id === song.kit).name; };
function kitSheet() {
  const kits = [...new Set(mineOf('sound').map((x) => x.kit))];
  const now = kitName();
  const load = () => { player.load(song).then(() => { if (!player.playing) player.tap(song, 0); }).catch(fail); kitSheet(); };
  const any = (l) => l[Math.floor(Math.random() * l.length)];
  openSheet('Sounds',
    btn(['Bring in a drum kit', h('small', {}, 'ZIP or sound files')], () => bringSounds(), { class: 'go' }),
    kits.length > 0 && h('h2', {}, 'My kits. Tap again for other sounds from it.'),
    kits.map((k) => { const list = mineOf('sound').filter((x) => x.kit === k); return mineRow(k, `${list.length} sounds`, () => { edit(() => useSounds(list, any)); load(); }, async () => { await dropSounds(list); kitSheet(); }, pressed(now === k)); }),
    h('h2', {}, 'Ready kits. Your patterns stay.'),
    S.KITS.map((k) => btn(k.name, () => { edit(() => S.useKit(song, k.id)); load(); }, { class: 'item', ...pressed(now === k.name && song.kit === k.id) })));
}
function soundSheet() {
  const i = ui.lane;
  const lane = LANES[i];
  const x = song.sounds[i];
  const hear = () => { player.preview(song, i, song.sounds[i]).catch(fail); soundSheet(); };
  const mine = mineOf('sound').filter((m) => m.lane === i);
  openSheet(`${lane.name} sound`,
    btn(['Bring in your own', h('small', {}, 'WAV, MP3 or a ZIP')], () => bringSounds(i), { class: 'go' }),
    x.own && lane.base != null && [h('h2', {}, 'The note this sound plays. Change it if it is out of key.'), h('div', { class: 'keysel' }, S.KEY_CHOICES.map((n, k) => btn(n, () => {
      const root = k - (((x.own.root % 12) + 12) % 12);
      edit(() => { x.own.root += root > 6 ? root - 12 : root < -6 ? root + 12 : root; });
      const saved = mine.find((m) => m.id === x.s);
      if (saved) { saved.root = song.sounds[i].own.root; store.saveMine(saved).catch(() => {}); }
      hear();
    }, pressed(((x.own.root % 12) + 12) % 12 === k))))],
    mine.length > 0 && h('h2', {}, 'My sounds'),
    mine.map((m) => mineRow(m.name, null, () => { edit(() => S.putSound(song, i, m)); hear(); }, async () => { await dropSounds([m]); soundSheet(); }, pressed(x.s === m.id))),
    h('h2', {}, 'Ready sounds'),
    CHOICES[lane.id].map((s) => btn(SOUNDS[s].name, () => { edit(() => S.putSound(song, i, s)); hear(); }, { class: 'item', ...pressed(x.s === s) })));
}
function tempoSheet() {
  const out = h('output', {}, String(song.bpm));
  const set = (by) => {
    const bpm = Math.max(50, Math.min(200, song.bpm + by));
    if (song.takes.length && player.playing && !player.mode.beat) player.stop();
    edit(() => { song.bpm = bpm; }, false);
    out.textContent = String(bpm);
  };
  const hold = (by) => {
    let t;
    const stop = () => { clearTimeout(t); if (gesture) end(); };
    const again = (wait) => { t = setTimeout(() => { set(by); again(60); }, wait); };
    return { onpointerdown: (e) => { if (e.button) return; begin(); set(by); again(400); }, onpointerup: stop, onpointerleave: stop, onpointercancel: stop, onclick: (e) => { if (e.detail === 0) set(by); } };
  };
  const warn = h('p', { hidden: !song.takes.length, style: { color: 'var(--gold)' } }, 'Recordings keep their own speed, so a new tempo can move them off the beat.');
  const keys = h('div', { class: 'keysel' });
  const scale = h('div', { class: 'two' });
  const swing = h('div', { class: 'two' });
  const fill = () => {
    keys.replaceChildren(...S.KEY_CHOICES.map((n, k) => btn(n, () => { edit(() => { song.key = k; }, false); fill(); }, pressed(song.key === k))));
    scale.replaceChildren(...[['minor', 'Minor (darker)'], ['major', 'Major (brighter)']].map(([id, n]) => btn(n, () => { edit(() => { song.scale = id; }, false); fill(); }, pressed(song.scale === id))));
    swing.replaceChildren(...[[0, 'Straight'], [0.2, 'A little'], [0.45, 'A lot']].map(([v, n]) => btn(n, () => { edit(() => { song.swing = v; }, false); fill(); }, pressed(Math.abs(song.swing - v) < 0.125))));
  };
  fill();
  openSheet('Speed and key', h('div', { class: 'dial' }, h('button', { type: 'button', 'aria-label': 'Slower', ...hold(-1) }, '−'), out, h('button', { type: 'button', 'aria-label': 'Faster', ...hold(1) }, '+')), warn,
    h('h2', {}, 'Key'), keys, scale, h('h2', {}, 'Swing'), swing);
  sheet.onclose = paint;
}
// ── sharing ────────────────────────────────────────────────────────────────
/** Hands over a file: the phone's share menu when it takes files, a download otherwise. */
function give(blob, name) {
  const url = URL.createObjectURL(blob);
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
function shareSheet() {
  const missing = song.takes.some((t) => !files.has(t.src));
  const make = (title, about, name, type, build) => {
    openSheet(title, h('p', { 'aria-live': 'polite' }, 'Making the file. Keep the page open.'));
    const mine = sheet;
    player.stop();
    setTimeout(async () => {
      try {
        const blob = await build();
        if (sheet !== mine) return;
        const file = new File([blob], name, { type });
        const can = navigator.canShare?.({ files: [file] });
        openSheet(title, h('p', {}, about), h('p', {}, `${name}, ${(blob.size / 1e6).toFixed(1)} MB`),
          can && btn('Send it', () => navigator.share({ files: [file], title: song.name }).catch((e) => { if (e.name !== 'AbortError') give(blob, name); }), { class: 'go' }),
          btn(can ? 'Save to this phone' : 'Save the file', () => give(blob, name), { class: can ? 'item' : 'go' }));
      } catch (e) {
        if (sheet === mine) openSheet(title, h('p', {}, `The file could not be made. ${e.message ?? ''}`), btn('Try again', shareSheet, { class: 'go' }));
      }
    }, 60);
  };
  openSheet('Share',
    missing && h('p', { style: { color: 'var(--gold)' } }, 'A recording is missing from this phone, so it will be left out.'),
    btn(['The song', h('small', {}, 'WAV, to post or send')], () => make('Your song', 'The finished song, ready to post or send.', `${S.fileName(song.name)}.wav`, 'audio/wav', async () => {
      await tuned();
      const b = await render(song, files);
      return new Blob([wav([b.getChannelData(0), b.getChannelData(1)], b.sampleRate)], { type: 'audio/wav' });
    }), { class: 'item' }),
    btn(['Finish it on your computer', h('small', {}, 'Opens in Infinite Audios')], () => make('For your computer', 'Send it to your computer, unzip it, and open the .msk file in Infinite Audios. Every track, word and volume is there to edit.', `${S.fileName(song.name)}.zip`, 'application/zip', async () => {
      const whole = { ...song, takes: song.takes.filter((t) => files.has(t.src)) };
      const used = [...new Map(whole.takes.map((t) => [t.src, t])).values()];
      const path = new Map(used.map((t, i) => [t.src, `Audio/${i + 1}-${S.fileName(t.name)}.wav`]));
      const own = new Map(); // the musician's sounds go along
      for (const [i, x] of song.sounds.entries()) if (x.own && !own.has(x.s)) { const a = await store.loadAudio(x.s).catch(() => null); if (a?.pcm) own.set(x.s, { path: `Audio/pad-${i + 1}-${S.fileName(x.own.name)}.wav`, a }); }
      const doc = S.toProject(whole, (t) => path.get(t.src), (id) => own.get(id)?.path);
      return new Blob(zip([
        ...used.map((t) => { const a = files.get(t.src); return { name: path.get(t.src), bytes: wav([a.pcm, a.right].filter(Boolean), a.sr) }; }),
        ...[...own.values()].map(({ path: name, a }) => ({ name, bytes: wav([a.pcm, a.right].filter(Boolean), a.sr) })),
        { name: `${S.fileName(song.name)}.msk`, bytes: new TextEncoder().encode(JSON.stringify(doc, null, 1)) },
      ]), { type: 'application/zip' });
    }), { class: 'item' }));
}

// ── what moves ─────────────────────────────────────────────────────────────
let drawn = '';
let shaped = { of: null, rows: null };
/** The picked beat as rows, each note with its place in the row (0 to 1). Worked out once for each beat. */
function shape() {
  if (shaped.of === pick) return shaped.rows;
  const rows = LANES.map((_, i) => {
    const group = S.groupOf(i);
    const tune = GROUPS[group].lanes.length === 1;
    const all = Object.entries(pick.beats).flatMap(([beat, lanes]) => lanes[i].flatMap((n) => (n.c ? [0, 2, 4] : [0]).map((up) => ({ beat, s: n.s, l: tune ? n.l : Math.min(1, n.l), d: n.d + up }))));
    const ds = all.map((n) => n.d);
    const low = Math.min(...ds);
    const span = Math.max(4, Math.max(...ds) - low);
    return { lane: i, group, size: tune ? 2 : 1, notes: all.map((n) => ({ ...n, h: tune ? 0.13 : 1, y: tune ? (1 - (n.d - low) / span) * 0.87 : 0 })) };
  }).filter((r) => r.notes.length && !pick.sounds[r.lane].mute).reverse(); // the drums at the bottom, by your thumb
  shaped = { of: pick, rows };
  return rows;
}
function partAt(step) {
  let at = 0;
  for (const p of pick.parts) { if (step >= at && step < at + p.bars * 16) return p; at += p.bars * 16; }
  return null;
}
function canvas(c) {
  const r = Math.min(2, devicePixelRatio || 1);
  const w = c.clientWidth, t = c.clientHeight;
  if (c.width !== Math.round(w * r) || c.height !== Math.round(t * r)) { c.width = Math.round(w * r); c.height = Math.round(t * r); }
  const g = c.getContext('2d');
  g.setTransform(r, 0, 0, r, 0, 0);
  g.clearRect(0, 0, w, t);
  return [g, w, t];
}
const AHEAD = 14; // steps of the beat on the screen
/** The beat itself, running past: a row for each sound, and what you hear now lights up. */
function notes(c, pos) {
  const [g, w, t] = canvas(c);
  const top = app.querySelector('.stage h1').offsetTop + app.querySelector('.stage h1').offsetHeight + 22;
  const bottom = app.querySelector('.stage .hint').offsetTop - 14;
  const unit = w / AHEAD;
  const line = w * 0.2;
  const first = pos - line / unit;
  const rows = shape();
  const tall = (bottom - top) / rows.reduce((n, r) => n + r.size, 0);
  let y = top + slide;
  g.fillStyle = '#1b1d22';
  for (let s = Math.ceil(first / 4) * 4; s < first + AHEAD; s += 4) g.fillRect(line + (s - pos) * unit, top, s % 16 ? 1 : 2, bottom - top);
  g.fillStyle = '#e9b872';
  g.fillRect(line - 1, top, 1, bottom - top);
  for (const row of rows) {
    const high = tall * row.size;
    for (let bar = Math.floor(first / S.STEPS) * S.STEPS; bar < first + AHEAD; bar += S.STEPS) {
      for (const n of row.notes) {
        const s = bar + n.s;
        if (s + n.l < first || s > first + AHEAD) continue;
        const part = partAt(s);
        if (!part || part.beat !== n.beat || !part.on[row.lane]) continue;
        const now = player.playing && pos >= s && pos < s + Math.max(1, n.l);
        const grow = now && row.group === 0 ? 3 * (1 - (pos - s)) : 0;
        g.fillStyle = now && row.group === 0 ? '#fff' : LANES[row.lane].color;
        g.fillRect(line + (s - pos) * unit - grow, y + n.y * (high - 5) - grow, Math.max(4, n.l * unit - 4) + grow * 2, n.h * (high - 5) + grow * 2);
        if (now && row.group) { g.fillStyle = 'rgb(255 255 255 / .55)'; g.fillRect(line + (s - pos) * unit, y + n.y * (high - 5), Math.max(4, n.l * unit - 4), n.h * (high - 5)); }
      }
    }
    y += high;
  }
}
let lastStep = -1;
/** Runs once for each step that goes by. */
function beatStep(at, then) { if (at !== lastStep && at >= 0) then(at); lastStep = at; }
const loudest = new Map(); // the meters fall back slowly
const meterOf = (name, on) => { const v = Math.max(on || player.hearing != null ? player.loud(name) : 0, (loudest.get(name) ?? 0) * 0.9); loudest.set(name, v < 0.0005 ? 0 : v); return v; };
const meterAt = (v) => Math.max(0, Math.min(1, (20 * Math.log10(Math.max(v, 1e-5)) + 48) / 54)); // -48 to +6 dB
/** Which sounds of the beat play at this step of the song, or of the pattern. */
function hitsAt(at) {
  const { part, step } = player.mode.beat ? { step: at } : S.partAt(song, at);
  const b = player.mode.beat ?? part.beat;
  return song.beats[b].flatMap((l, i) => (S.heard(song, i) && (!part || part.on[i]) ? l.filter((n) => n.s === step % S.STEPS).map((n) => [i, n]) : []));
}
/** Pictures, playheads, meters and the recording. */
function lights() {
  const on = player.playing;
  const pos = player.position;
  if (ui.view === 'home' || (!song && ui.view !== 'beats')) return; // a song being put away
  if (ui.view === 'beats') {
    if (on && pos >= 0) ui.cursor = pos;
    const c = app.querySelector('.stage canvas');
    if (slide && !c.held()) slide = Math.abs(slide) < 1 ? 0 : slide * 0.8;
    const now = `${ui.cursor.toFixed(2)} ${slide.toFixed(1)} ${on} ${c.clientWidth}x${c.clientHeight}`;
    if (now === drawn) return;
    drawn = now;
    const name = app.querySelector('.stage h1');
    name.style.transform = `translateY(${slide.toFixed(1)}px)`;
    name.style.opacity = String(Math.max(0, 1 - Math.abs(slide) / 260));
    notes(c, ui.cursor);
    return;
  }
  const loop = !!player.mode.beat;
  if (on && !loop && pos >= 0) ui.cursor = pos;
  if (live) sing(on, pos);
  // how loud it is: the ring at the top, and every meter of the Mixer
  const v = meterOf('master', on);
  const f = meterAt(v);
  const now = `${on} ${loop} ${pos.toFixed(2)} ${ui.cursor.toFixed(2)} ${f.toFixed(3)}`;
  if (now === drawn) return;
  drawn = now;
  const ring = app.querySelector('.loud');
  if (ring) { ring.style.setProperty('--f', (f * 100).toFixed(1)); if (performance.now() - (lights.said ?? 0) > 120) { lights.said = performance.now(); ring.lastChild.textContent = `${v < 0.004 ? '-∞' : (20 * Math.log10(v)).toFixed(1)} dB`; } }
  if (ui.view === 'mix') for (const m of app.querySelectorAll('.meter')) { const id = m.dataset.ear; m.firstChild.style.transform = `scaleY(${(1 - meterAt(id === 'master' ? v : meterOf(voiceOf(id) ? id : Number(id), on))).toFixed(3)})`; }
  const strip = app.querySelector('.strip');
  const at = loop && on ? Math.max(0, pos) : ui.cursor;
  strip.querySelector('.spot').style.left = `${((ui.cursor / S.songEnd(song)) * 100).toFixed(2)}%`;
  const place_ = `${Math.floor(at / 16) + 1}:${(Math.floor(at / 4) % 4) + 1}  ${clock(at)}`;
  if (strip.lastChild.textContent !== place_) { strip.lastChild.textContent = place_; strip.setAttribute('aria-valuenow', String(Math.floor(ui.cursor / 16) + 1)); }
  if (ui.view === 'list') {
    const x = ui.cursor * PX;
    app.querySelector('.list .head').style.transform = `translateX(${x.toFixed(1)}px)`;
    const box = app.querySelector('.scroll');
    const view = box.clientWidth - box.querySelector('.corner').clientWidth;
    if (on && !loop && ui.follow && (x > box.scrollLeft + view * 0.5 || x < box.scrollLeft)) box.scrollLeft = x - view * 0.5;
    return;
  }
  if (ui.view === 'mix') return;
  // the screens of the beat: the pattern on them may be the one the song plays right now
  const part = on && !loop && pos >= 0 ? S.partAt(song, pos) : null;
  const beatAt = !on || pos < 0 ? null : loop ? pos : part.part.beat === ui.beat ? part.step % S.STEPS : null;
  if (ui.view === 'pads') {
    if (on && pos < 0) app.querySelector('.pads .hint').textContent = `Get ready: ${Math.min(4, Math.ceil(-pos / 4))}`;
    else if (on && Math.floor(pos) === 0) app.querySelector('.pads .hint').textContent = padHint();
  }
  if (on && pos >= 0) beatStep(Math.floor(pos), (s) => {
    for (const [i, n] of hitsAt(s)) {
      app.querySelector(`[data-led="${i}"] i`)?.animate([{ transform: 'scale(1.7)', filter: 'brightness(1.6)' }, { transform: 'none', filter: 'none' }], 220);
      if (ui.view === 'pads' && S.groupOf(i) === ui.pads) flash(app.querySelector(`[data-pad="${ui.pads ? n.d : i}"]`));
    }
  });
  const head = app.querySelector('.rk .head, .pr .head, .loop .head');
  if (!head) return;
  head.style.opacity = beatAt == null ? '0' : '1';
  if (beatAt == null) return;
  head.style.setProperty('--at', (beatAt / S.STEPS).toFixed(4));
  const box = head.closest('.scroll');
  if (box && ui.follow) { const left = box.querySelector('.corner').clientWidth; const full = box.scrollWidth - left - 8; const x = (beatAt / S.STEPS) * full; const wide = box.clientWidth - left; if (full > wide && (x < box.scrollLeft - 4 || x > box.scrollLeft + wide - 24)) box.scrollLeft = Math.max(0, x - 12); }
}
/** While recording: the count-in, the time, and your voice growing on its track. */
function sing(on, pos) {
  if (!player.recording || !on) return;
  const at = pos - live.at;
  if (at >= 0) {
    const k = Math.floor(at);
    live.peaks[k] = Math.max(live.peaks[k] ?? 0, Math.min(1, player.level));
    if (k !== live.drawn) {
      live.drawn = k;
      const list = Array.from(live.peaks, (v) => v ?? 0);
      live.path.setAttribute('viewBox', `0 0 ${list.length} 40`);
      live.path.firstChild.setAttribute('d', barsPath(list));
      const inner = app.querySelector('.inner');
      const need = (pos + 96) * PX + 112;
      if (inner.clientWidth < need) inner.style.width = px(need + 600);
    }
    live.el.style.width = px(Math.max(2, at * PX));
  }
  const count = at < 0 ? String(Math.min(4, Math.ceil(-at / 4))) : clock(at);
  if (count === live.count) return;
  live.count = count;
  app.querySelector('.count').textContent = count;
  app.querySelector('.left').textContent = at < 0 ? 'Get ready' : 'Recording';
  if ((at * 15) / song.bpm >= LONGEST) { player.stop(); say('A recording can be 10 minutes long'); }
}
(function frame() { requestAnimationFrame(frame); lights(); })();

// ── the phone around it ────────────────────────────────────────────────────
addEventListener('pagehide', () => { save(true); });
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  save(true);
  if (player.hearing != null) hearMe(false);
  if (live) player.stop(); // the phone cuts the mic of a hidden page: keep what was sung
});
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && sheet) { closeSheet(); return; }
  const digit = Number(e.key) - 1;
  if (ui.view === 'pads' && !sheet && !e.repeat && digit >= 0 && digit < 9) { app.querySelectorAll('.grid .pad')[digit]?.click(); return; }
  if (sheet || ui.view === 'home' || e.target.getAttribute?.('role') === 'slider' || /INPUT|TEXTAREA/.test(e.target.tagName)) return;
  if (e.key === ' ' && e.target.tagName !== 'BUTTON') { e.preventDefault(); if (live) player.stop(); else togglePlay(); }
  if (ui.view === 'beats') { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); nextBeat(e.key === 'ArrowDown' ? 1 : -1); } return; }
  if ((e.key === 'Delete' || e.key === 'Backspace') && ui.block?.take && !live) { e.preventDefault(); app.querySelector('[data-f=aDelete]')?.click(); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !live) { e.preventDefault(); if (e.shiftKey) step(redo, undo, 'redo'); else step(undo, redo, 'undo'); }
});
if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
if (!Number.isInteger(ui.at)) ui.at = 0;
paint();
Promise.all([readSongs(), document.fonts.ready]).then(() => { if (ui.view === 'home') paint(); }).finally(() => globalThis.opened?.());
