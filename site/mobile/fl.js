// Reads the mixer presets FL Studio saves (.fst) and turns their effects into the phone's. The file
// is read the way app/src/fl_preset.rs does on the desktop, and the settings by the same code.
import { applyFlSettings, flEqFreq } from './fl-settings.js';
import { repairFx } from './effects.js';

const text = (b) => {
  const wide = b.length >= 2 && b.length % 2 === 0 && b.filter((v, i) => i % 2 && v === 0).length * 2 >= b.length / 2;
  return new TextDecoder(wide ? 'utf-16le' : 'utf-8').decode(b).replace(/^[\0\s]+|[\0\s]+$/g, '');
};
/** A plugin from another company, by the name its data gives. */
function vstName(d) {
  const v = new DataView(d.buffer, d.byteOffset, d.length);
  let name = '', path = '';
  for (let i = 4; i + 12 <= d.length;) {
    const id = v.getUint32(i, true), size = Number(v.getBigUint64(i + 4, true));
    i += 12;
    if (size > d.length - i) break;
    if (id === 54) name = text(d.subarray(i, i + size));
    if (id === 55) path = text(d.subarray(i, i + size));
    i += size;
  }
  return name || path.split(/[\\/]/).at(-1).replace(/\.[^.]*$/, '');
}
const inside = (d) => { for (let i = 0; i + 4 <= d.length; i++) if (d[i] === 70 && d[i + 1] === 76 && d[i + 2] === 104 && d[i + 3] === 100) return i; return -1; };

/** `{ kind, plugins: [{ name, vst, ints, slot, mix, on }], gain, eq }` */
export function readFl(b, deep = 0) {
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  if (b.length < 22 || inside(b.subarray(0, 4)) !== 0) throw new Error('That is not an FL Studio preset.');
  let i = 8 + v.getUint32(4, true) + 8;
  const kind = { 0x20: 'channel', 0x30: 'plugin', 0x31: 'plugin', 0x40: 'mixer', 0x41: 'mixer' }[v.getUint16(8, true)] ?? 'project';
  let plugins = [];
  let mixer = null;
  while (i < b.length) {
    const id = b[i++];
    let n = id < 64 ? 1 : id < 128 ? 2 : id === 172 ? 3 : 4;
    if (id >= 192) { n = 0; for (let shift = 0; i < b.length; shift += 7) { const x = b[i++]; n += (x & 127) * 2 ** shift; if (x < 128 || shift > 28) break; } }
    if (i + n > b.length) break;
    const d = b.subarray(i, i + n);
    const at = i;
    i += n;
    const last = plugins.at(-1);
    if (id === 201) plugins.push({ name: text(d), vst: false, on: true, mix: 1 });
    else if (id === 225) mixer = [at, n];
    else if (!last) continue;
    else if (id === 212 && n >= 8) last.slot = v.getUint32(at + 4, true);
    else if (id === 203) last.shown = text(d);
    else if (id === 213) {
      const patch = deep < 3 && !last.ints ? inside(d) : -1;
      if (/^fruity wrapper$/i.test(last.name)) { last.vst = true; last.name = vstName(d) || last.shown || ''; }
      else if (patch >= 0) {
        // a Patcher: what is in it, in its place
        try { const inner = readFl(d.subarray(patch), deep + 1).plugins; if (inner.length) { plugins.pop(); plugins.push(...inner.map((p) => ({ ...p, slot: last.slot }))); } } catch { /* kept as a Patcher */ }
      } else last.ints ??= Array.from({ length: Math.min(4096, n >> 2) }, (_, w) => v.getInt32(at + w * 4, true));
    }
  }
  plugins = plugins.filter((p) => p.name);
  const recs = [];
  if (mixer) for (let r = mixer[0]; r + 12 <= mixer[0] + mixer[1]; r += 12) recs.push([v.getUint8(r + 4), v.getUint16(r + 6, true), v.getInt32(r + 8, true)]);
  const bases = (recs.some((r) => r[0] === 192) ? recs.filter((r) => r[0] === 192) : recs.filter((r) => r[0] <= 1)).map((r) => r[1] & ~63);
  const base = Math.min(...bases);
  const of = (id, slot) => recs.find((r) => r[0] === id && r[1] === base + slot)?.[2];
  for (const p of plugins) if (p.slot != null) { p.mix = Math.min(1, Math.max(0, (of(1, p.slot) ?? 12800) / 12800)); p.on = (of(0, p.slot) ?? 1) !== 0; }
  const fader = of(192, 0);
  const eq = [208, 209, 210, 216, 217, 218].map((id) => of(id, 0) ?? 0);
  return { kind, plugins, gain: fader == null ? 1 : (Math.exp((2.4 * Math.max(0, fader)) / 12800) - 1) / (Math.exp(2.4) - 1), eq: eq.slice(0, 3).some(Boolean) ? eq : null };
}

const DB = (v) => 20 * Math.log10(Math.max(1e-3, v));
/** FL's effect as one or two of ours, from the settings the desktop reads. Null: nothing here is like it. */
function units(name, ints) {
  const read = (type) => { const fx = { type, params: {}, bands: null }; applyFlSettings(fx, name, ints); return fx.bands || Object.keys(fx.params).length ? fx : null; };
  const as = {
    'fruity parametric eq 2': ['eq', (_, bands) => ({ t: 'eq', amt: 100, bands })],
    'fruity parametric eq': ['eq', (_, bands) => ({ t: 'eq', amt: 100, bands })],
    'fruity compressor': ['comp', (p) => ({ t: 'comp', thr: p.thr, ratio: Math.max(1, p.ratio), att: p.att, rel: p.rel, gain: p.gain })],
    'fruity limiter': ['ilimit', (p) => [p.thr < 0 && p.ratio > 1 && { t: 'comp', thr: p.thr, ratio: p.ratio, att: 5, rel: 120, gain: 0 }, p.sat < 0 && { t: 'drive', drive: -p.sat, out: p.sat }, { t: 'limit', gain: p.gain, ceil: Math.min(0, p.ceil) }]],
    soundgoodizer: ['imax', (p) => ({ t: 'loud', amt: p.amount, kind: p.mode })],
    'fruity soft clipper': ['iclip', (p) => ({ t: 'drive', drive: -p.thres, out: p.post })],
    'fruity fast dist': ['ifdist', (p) => ({ t: 'drive', drive: Math.max(0, DB(p.pre / 100) + (10 - p.thres) * 2), out: DB(p.post / 100) - 3, mix: p.mix })],
    'fruity blood overdrive': ['iblood', (p) => ({ t: 'drive', drive: p.preamp * (p.x100 ? 0.3 : 0.2), out: DB(p.postgain / 100) })],
    'fruity flangus': ['iflang', (p) => ({ t: 'chorus', rate: 0.3, depth: (p.depth / 100) * 3, delay: 3, wet: Math.abs(p.wet), dry: Math.abs(p.dry) })],
    'fruity flanger': ['iflanger', (p) => ({ t: 'chorus', rate: Math.max(0.05, p.rate), depth: p.depth, delay: p.delay, wet: 100 * 10 ** (p.wet / 20), dry: 100 * 10 ** (p.dry / 20) })],
    'fruity chorus': ['ichorus', (p) => ({ t: 'chorus', rate: p.f1, depth: Math.min(10, p.depth), delay: p.delay, wet: 60, dry: p.wetonly ? 0 : 100 })],
    'fruity delay': ['idly1', (p) => ({ t: 'echo', steps: p.steps, fb: p.fb, cut: p.cut, wet: p.input, dry: 100 })],
    'fruity delay 2': ['idly2', (p) => ({ t: 'echo', steps: p.time, fb: p.fbvol, cut: p.fbcut, wet: p.invol, dry: p.dry })],
    'fruity delay 3': ['idly3', (p) => ({ t: 'echo', steps: p.tsteps, fb: Math.min(90, p.fb), cut: p.cut, wet: (p.wet * p.inwet) / 100, dry: p.dry })],
    'fruity reeverb 2': ['ireverb', (p) => ({ t: 'verb', size: p.dec, pre: p.delay, lo: p.lcut, hi: Math.min(p.hcut, p.damp * 1.5), wet: Math.max(p.wet, p.er * 0.5), dry: p.dry })],
    'fruity reeverb': ['irevc', (p) => ({ t: 'verb', size: p.dec, pre: p.pre, lo: p.lcut, hi: p.hcut, wet: p.rev, dry: p.dry })],
    'fruity multiband compressor': ['imb', (p) => ({ t: 'multi', mix: 100, p })],
    maximus: ['imaximus', (p) => ({ t: 'multi', mix: 100, p: { gain: p.m_mode === 0 ? p.m_pre + p.m_post : 0, xlh: p.lowf, xml: p.lowf, xmh: p.highf, xhl: p.highf, ...Object.fromEntries([['l', 'lo'], ['m', 'mid'], ['h', 'hi']].flatMap(([a, b]) => [[`${a}state`, p[`${b}_mode`] === 2 ? 1 : 0], [`${a}gain`, p[`${b}_mode`] === 3 ? 0 : p[`${b}_pre`] + p[`${b}_post`]], [`${a}thr`, 0], [`${a}ratio`, 1]])) } })],
    'fruity balance': ['stereo', (p) => ({ t: 'level', gain: p.gain })],
  }[name.trim().toLowerCase()];
  if (!as || !ints) return null;
  const fx = read(as[0]);
  if (!fx) return null;
  const list = [as[1](fx.params, fx.bands)].flat().filter(Boolean).map((u) => ({ ...u, on: 1 }));
  return repairFx(list).length === list.length ? list : null;
}

/**
 * A vocal preset for the phone: `{ fx, tune, db, skipped }`. `skipped` names what only a computer can
 * run. Throws, in words, on a file that is something else.
 */
export function fromFl(bytes) {
  const { kind, plugins, gain, eq } = readFl(bytes);
  if (kind === 'project') throw new Error('That is a whole FL project. In FL, save the vocal\'s mixer track as a preset, then open that .fst here.');
  if (kind === 'channel') throw new Error('That preset is for an instrument. Open one saved from a mixer track.');
  const fx = [];
  const skipped = [];
  let tuned = null;
  for (const p of [...plugins].sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0))) {
    if (!p.on || p.mix === 0) continue;
    if (/auto-?\s?tune|waves ?tune|metatune|graillon|newtone/i.test(p.name) || /^pitcher$/i.test(p.name)) { tuned = 'hard'; continue; }
    const list = p.vst ? null : units(p.name, p.ints);
    if (!list) { if (!/meter|wave ?candy|spectroman|recorder|analy[sz]er|span$/i.test(p.name)) skipped.push(/^waveshell/i.test(p.name) ? 'A Waves plugin' : p.name); continue; }
    for (const u of list) fx.push(p.mix < 0.995 ? { ...u, mix: (u.mix ?? 100) * p.mix } : u);
  }
  if (eq) {
    const band = (type, i) => ({ on: true, type, f: Math.min(20000, Math.max(20, flEqFreq(eq[3 + i]))), g: Math.max(-18, Math.min(18, eq[i] / 100)), q: 0.71, slope: 12 });
    fx.push({ t: 'eq', on: 1, amt: 100, bands: [band('lowshelf', 0), band('peak', 1), band('highshelf', 2)] });
  }
  if (!fx.length && !tuned) throw new Error(skipped.length ? `Everything in that preset needs a computer: ${[...new Set(skipped)].join(', ')}.` : 'That preset has no effects in it.');
  return { fx: repairFx(fx), tune: tuned, db: Math.max(-24, Math.min(6, DB(gain))), skipped: [...new Set(skipped)] };
}
