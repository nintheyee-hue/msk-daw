// The effects a voice can go through: what each one is, its knobs, how it sounds here, and what
// it becomes on the desktop. A sound is a list of these, in order: `{ t, on, mix?, ...settings }`.

const db = (v) => 10 ** (v / 20);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const k = (id, name, low, high, unit = '', log = false) => ({ id, name, low, high, unit, log });
/** `make` is the effect as it is added by hand. The knobs are what a musician turns first. */
export const UNITS = {
  tone: { name: 'Tone', about: 'Bass, middle and air', make: { cut: 90, low: 0, mid: 0, high: 2 }, knobs: [k('cut', 'Cut the rumble', 20, 500, 'Hz', true), k('low', 'Bass', -12, 12, 'dB'), k('mid', 'Middle', -12, 12, 'dB'), k('high', 'Air', -12, 12, 'dB')] },
  eq: { name: 'EQ', knobs: [k('amt', 'Amount', 0, 100, '%')] },
  comp: { name: 'Compressor', about: 'Makes it even', make: { thr: -22, ratio: 3.5, att: 5, rel: 120, gain: 4 }, knobs: [k('thr', 'Starts at', -60, 0, 'dB'), k('ratio', 'How hard', 1, 20, ':1', true), k('gain', 'Louder', -12, 24, 'dB')] },
  multi: { name: 'Multiband', knobs: [k('mix', 'Amount', 0, 100, '%')] },
  loud: { name: 'Loud and bright', about: 'Like Soundgoodizer', make: { amt: 35, kind: 0 }, knobs: [k('amt', 'Amount', 0, 100, '%')] },
  drive: { name: 'Grit', about: 'Distortion', make: { drive: 8, out: -4 }, knobs: [k('drive', 'Grit', 0, 30, 'dB'), k('out', 'Volume', -24, 6, 'dB')] },
  chorus: { name: 'Double', about: 'Like two voices', make: { rate: 0.5, depth: 2, delay: 14, wet: 40, dry: 100 }, knobs: [k('wet', 'Amount', 0, 100, '%'), k('depth', 'Wobble', 0, 10, 'ms'), k('rate', 'Speed', 0.05, 6, 'Hz', true)] },
  echo: { name: 'Echo', about: 'Repeats on the beat', make: { steps: 4, fb: 30, cut: 5000, wet: 22, dry: 100 }, knobs: [k('wet', 'Amount', 0, 100, '%'), k('steps', 'Time', 1, 16, 'steps'), k('fb', 'Repeats', 0, 90, '%')] },
  verb: { name: 'Reverb', about: 'Puts you in a room', make: { size: 1.4, pre: 20, lo: 250, hi: 8000, wet: 18, dry: 100 }, knobs: [k('wet', 'Amount', 0, 100, '%'), k('size', 'Size', 0.2, 6, 's', true)] },
  limit: { name: 'Limiter', about: 'Loud without going over', make: { gain: 3, ceil: -1 }, knobs: [k('gain', 'Louder', -12, 24, 'dB'), k('ceil', 'Never over', -24, 0, 'dB')] },
  level: { name: 'Volume', knobs: [k('gain', 'Volume', -30, 24, 'dB')] },
};
export const newUnit = (t) => ({ t, on: 1, ...structuredClone(UNITS[t].make) });
const BANDS = ['lowcut', 'highcut', 'lowshelf', 'highshelf', 'peak', 'bandpass', 'notch'];
/** The unit's EQ bands, for the two that are one. */
function bandsOf(u) {
  if (u.t === 'eq') return u.bands.map((b) => ({ ...b, g: (b.g * u.amt) / 100 }));
  const band = (type, f, g, q = 0.71) => ({ on: true, type, f, g, q, slope: 12 });
  return [band('lowcut', u.cut, 0), band('lowshelf', 200, u.low), band('peak', 1200, u.mid, 0.8), band('highshelf', 7000, u.high)];
}

const EXTRA = { comp: ['att', 'rel'], chorus: ['delay', 'dry'], echo: ['cut', 'dry'], verb: ['pre', 'lo', 'hi', 'dry'], loud: ['kind'] };
const RANGE = { att: [0.1, 1000], rel: [1, 4000], delay: [0, 40], cut: [20, 22000], dry: [0, 100], pre: [0, 300], lo: [20, 2000], hi: [500, 20000], kind: [0, 3] };
/** A stored list of effects made safe: known kinds, every number there and in range. */
export function repairFx(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 20).flatMap((u) => {
    const kind = Object.hasOwn(UNITS, u?.t) ? UNITS[u.t] : null;
    if (!kind) return [];
    const out = { t: u.t, on: u.on ? 1 : 0 };
    const put = (id, low, high) => { const v = Number.isFinite(u[id]) ? u[id] : kind.make?.[id]; if (v != null) out[id] = clamp(v, low, high); };
    for (const n of kind.knobs) put(n.id, n.low, n.high);
    for (const id of EXTRA[u.t] ?? []) put(id, ...RANGE[id]);
    if (Number.isFinite(u.mix) && u.mix < 100) out.mix = clamp(u.mix, 0, 100);
    if (u.t === 'eq') {
      out.amt ??= 100;
      out.bands = (Array.isArray(u.bands) ? u.bands : []).slice(0, 12).filter((b) => BANDS.includes(b?.type) && [b.f, b.g, b.q].every(Number.isFinite))
        .map((b) => ({ on: !!b.on, type: b.type, f: clamp(b.f, 20, 20000), g: clamp(b.g, -24, 24), q: clamp(b.q, 0.1, 10), slope: [12, 24, 36, 48].includes(b.slope) ? b.slope : 12 }));
      if (!out.bands.length) return [];
    }
    if (u.t === 'multi') {
      out.p = {};
      for (const [id, v] of Object.entries(u.p ?? {})) if (/^\w{1,8}$/.test(id) && Number.isFinite(v)) out.p[id] = clamp(v, -100, 20000);
      if (!['xhl', 'xlh', 'hgain', 'mgain', 'lgain'].every((id) => id in out.p)) return [];
    }
    if (kind.knobs.some((n) => n.id !== 'mix' && out[n.id] == null)) return [];
    return [out];
  });
}

// ── how they sound here ────────────────────────────────────────────────────
/** The browser's compressor hears this far ahead, so everything through it comes out this late. */
export const LOOK = 0.006;
const COMPS = { comp: 1, multi: 1, loud: 1, limit: 1 };
export const lateness = (fx) => fx.reduce((n, u) => n + (u.on && COMPS[u.t] ? LOOK : 0), 0);

export function filter(ctx, type, f, g = 0, q = 0.71) {
  const n = ctx.createBiquadFilter();
  n.type = type; n.frequency.value = Math.min(f, ctx.sampleRate / 2 - 100); n.gain.value = g; n.Q.value = q;
  return n;
}
const rooms = new Map(); // the reverbs' noise
export function space(ctx, size) {
  const key = `${size.toFixed(1)} ${ctx.sampleRate}`;
  if (rooms.has(key)) return rooms.get(key);
  const n = Math.max(1, Math.floor(ctx.sampleRate * size));
  const buffer = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buffer.getChannelData(c);
    let low = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      low += (Math.random() * 2 - 1 - low) * (0.65 - 0.45 * t); // the tail gets darker
      d[i] = low * 10 ** (-3 * t) * Math.min(1, i / 200);
    }
  }
  if (rooms.size > 12) rooms.delete(rooms.keys().next().value);
  rooms.set(key, buffer);
  return buffer;
}
const curves = new Map();
/** Straight up to `from`, then bending over so it never passes 1. The curve covers inputs up to 4. */
function bend(from) {
  if (!curves.has(from)) {
    curves.set(from, Float32Array.from({ length: 4097 }, (_, i) => { const x = (i / 2048 - 1) * 4; const a = Math.abs(x); return Math.sign(x) * (a <= from ? a : from + (1 - from) * Math.tanh((a - from) / (1 - from))); }));
  }
  return curves.get(from);
}

/**
 * Puts the list between two nodes and returns what it made, to be taken down later: `nodes` to
 * disconnect and `sources` to stop. `step` is the length of a step in seconds.
 */
export function connect(ctx, from, to, fx, step) {
  const nodes = [];
  const sources = [];
  const add = (n) => { nodes.push(n); return n; };
  const gain = (v) => { const n = add(ctx.createGain()); n.gain.value = v; return n; };
  const delay = (v, most = 1) => { const n = add(ctx.createDelay(most)); n.delayTime.value = v; return n; };
  const eq = (type, f, g, q) => add(filter(ctx, type, f, g, q));
  /** A compressor without the loudness the browser adds by itself. */
  const comp = (thr, ratio, att, rel, up, knee = 6) => {
    const c = add(ctx.createDynamicsCompressor());
    const r = clamp(ratio, 1, 20);
    c.threshold.value = clamp(thr, -100, 0); c.ratio.value = r; c.knee.value = knee;
    c.attack.value = clamp(att / 1000, 0, 1); c.release.value = clamp(rel / 1000, 0.01, 1);
    const out = gain(db(up + 0.6 * c.threshold.value * (1 - 1 / r)));
    c.connect(out);
    return [c, out];
  };
  const row = (...list) => { list.reduce((a, b) => a.connect(b)); return [list[0], list.at(-1)]; };
  const build = {
    eq: (u) => row(...bandsOf(u).filter((b) => b.on !== false).flatMap((b) => {
      const pass = { lowcut: 'highpass', highcut: 'lowpass', bandpass: 'bandpass', notch: 'notch' }[b.type];
      if (b.type === 'lowcut' || b.type === 'highcut') return Array.from({ length: b.slope / 12 }, () => eq(pass, b.f, 0, b.q));
      return b.g || pass ? [eq(pass ?? (b.type === 'peak' ? 'peaking' : b.type), b.f, b.g, b.q)] : [];
    }), gain(1)),
    comp: (u) => comp(u.thr, u.ratio, u.att, u.rel, u.gain),
    multi: ({ p }) => {
      const a = gain(1), z = gain(db(p.gain ?? 0));
      const split = (at, type, f) => { const one = eq(type, f), two = eq(type, f); at.connect(one).connect(two); return two; };
      const low = split(a, 'lowpass', p.xlh), high = split(a, 'highpass', p.xhl), mid = split(split(a, 'highpass', p.xml ?? p.xlh), 'lowpass', p.xmh ?? p.xhl);
      for (const [b, at] of [['l', low], ['m', mid], ['h', high]]) {
        const state = p[`${b}state`] ?? 0; // on, muted, or passed by
        if (state === 1) continue;
        const [c, out] = state === 2 ? comp(0, 1, 5, 100, 0) : comp(p[`${b}thr`] ?? 0, p[`${b}ratio`] ?? 1, p[`${b}att`] ?? 5, p[`${b}rel`] ?? 120, p[`${b}gain`] ?? 0);
        at.connect(c);
        out.connect(z);
      }
      return [a, z];
    },
    // pushed-up quiet parts next to the voice as it is, with a little more bass and air
    loud: (u) => {
      const n = u.amt / 100;
      const [c, out] = comp(-30, 4, 4, 90, 9 * n);
      const tilt = [[2.5, 3.5], [3.5, 2], [1.5, 4.5], [3, 5]][Math.round(u.kind)] ?? [2.5, 3.5];
      const [, end] = row(out, eq('lowshelf', 160, tilt[0] * n), eq('highshelf', 6500, tilt[1] * n), gain(n));
      const a = gain(1), z = gain(1);
      a.connect(c); end.connect(z);
      a.connect(delay(LOOK)).connect(gain(1 - n)).connect(z);
      return [a, z];
    },
    drive: (u) => {
      const shape = add(ctx.createWaveShaper());
      shape.curve = bend(0.3);
      return row(gain(db(u.drive) / 4), shape, gain(db(u.out)));
    },
    chorus: (u) => {
      const a = gain(1), z = gain(1), join = add(ctx.createChannelMerger(2));
      a.connect(gain(u.dry / 100)).connect(z);
      for (const side of [0, 1]) {
        const d = delay((u.delay + u.depth + 1) / 1000, 0.2);
        const wave = add(ctx.createOscillator()), much = gain(((side ? -1 : 1) * u.depth) / 1000);
        wave.frequency.value = u.rate * (side ? 1.09 : 1);
        wave.connect(much).connect(d.delayTime);
        wave.start();
        sources.push(wave);
        a.connect(d).connect(join, 0, side);
      }
      join.connect(gain(u.wet / 100)).connect(z);
      return [a, z];
    },
    echo: (u) => {
      const a = gain(1), z = gain(1);
      a.connect(gain(u.dry / 100)).connect(z);
      const d = delay(clamp(u.steps * step, 0.001, 5), 5), low = eq('lowpass', u.cut);
      a.connect(d).connect(low).connect(gain(u.wet / 100)).connect(z);
      low.connect(gain(Math.min(0.95, u.fb / 100))).connect(d);
      return [a, z];
    },
    verb: (u) => {
      const a = gain(1), z = gain(1), room = add(ctx.createConvolver());
      a.connect(gain(u.dry / 100)).connect(z);
      room.buffer = space(ctx, clamp(u.size, 0.2, 6)); // longer tails cost a phone too much
      row(a, gain(u.wet / 100), delay(u.pre / 1000), eq('highpass', u.lo), eq('lowpass', u.hi), room, z);
      return [a, z];
    },
    limit: (u) => {
      const [c, out] = comp(u.ceil, 20, 2, 80, 0, 0);
      const a = gain(db(u.gain));
      a.connect(c);
      return [a, out];
    },
    level: (u) => { const g = gain(db(u.gain)); return [g, g]; },
  };
  build.tone = build.eq;
  let at = from;
  for (const u of fx) {
    if (!u.on) continue;
    const [first, last] = build[u.t](u);
    at.connect(first);
    if (u.mix < 100) {
      const z = gain(1);
      last.connect(gain(u.mix / 100)).connect(z);
      const plain = gain(1 - u.mix / 100);
      if (COMPS[u.t]) at.connect(delay(LOOK)).connect(plain); else at.connect(plain);
      plain.connect(z);
      at = z;
    } else at = last;
  }
  at.connect(to);
  return { nodes, sources };
}

// ── what they are on the desktop ───────────────────────────────────────────
export function desktopFx(fx, id) {
  const one = (type, params, u, more = {}) => ({ id: id(), type, bypass: !u.on, mix: (u.mix ?? 100) / 100, preset: null, params, ...more });
  const make = {
    eq: (u) => one('eq', { out: 0 }, u, { bands: bandsOf(u) }),
    comp: (u) => one('comp', { thr: Math.max(-60, u.thr), ratio: u.ratio, att: Math.min(400, u.att), rel: u.rel, gain: u.gain, det: 0, knee: 1, tcr: 0 }, u),
    multi: (u) => one('imb', { ...u.p }, u),
    loud: (u) => one('imax', { mode: Math.round(u.kind), amount: u.amt }, u),
    drive: (u) => one('sat', { style: 0, drive: Math.min(100, u.drive * 3.3), out: u.out }, u),
    chorus: (u) => one('chorus', { mode: 0, sync: 0, rate: u.rate, depth: u.depth * 10, delay: Math.max(2, u.delay), mix: (100 * u.wet) / Math.max(1, u.wet + u.dry) }, u),
    echo: (u) => one('delay', { sync: 0, beats: clamp(u.steps / 4, 1 / 48, 4), fb: u.fb, ftype: 1, cutoff: Math.min(20000, u.cut), mix: u.wet, dry: u.dry }, u),
    verb: (u) => one('reverb', { size: u.size, pre: Math.min(150, u.pre), lo: Math.min(1000, u.lo), hi: clamp(u.hi, 2000, 16000), mix: (100 * u.wet) / Math.max(1, u.wet + u.dry) }, u),
    limit: (u) => (u.gain < 0 ? [one('stereo', { gain: u.gain }, u), one('limit', { gain: 0, ceil: Math.max(-12, u.ceil) }, u)] : one('limit', { gain: u.gain, ceil: Math.max(-12, u.ceil) }, u)),
    level: (u) => one('stereo', { gain: u.gain }, u),
  };
  make.tone = make.eq;
  return fx.flatMap((u) => make[u.t](u));
}
