// Auto-tune: finds the note being sung and moves it onto the song's key, keeping the voice's own
// character (each cycle of the voice is moved, not stretched). Runs in tune-worker.js.
const SCALES = { minor: [0, 2, 3, 5, 7, 8, 10], major: [0, 2, 4, 5, 7, 9, 11], every: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] };
const HOP = 0.01; // seconds between two looks at the pitch

/** The pitch (Hz, 0 = none) every HOP seconds: the YIN method on a slowed-down copy. */
export function pitches(x, sr) {
  const by = Math.max(1, Math.floor(sr / 11025));
  const rate = sr / by;
  const n = Math.floor(x.length / by);
  const s = new Float32Array(n);
  for (let i = 0; i < n; i++) { let v = 0; for (let k = 0; k < by; k++) v += x[i * by + k]; s[i] = v / by; }
  const longest = Math.ceil(rate / 70);
  const shortest = Math.floor(rate / 900);
  const size = Math.round(rate * 0.028);
  const out = new Float32Array(Math.ceil(x.length / sr / HOP));
  const d = new Float32Array(longest + 2);
  for (let f = 0; f < out.length; f++) {
    const at = Math.round(f * HOP * rate - (size + longest) / 2);
    if (at < 0 || at + size + longest + 2 >= n) continue;
    let power = 0;
    for (let i = 0; i < size; i++) power += s[at + i] * s[at + i];
    if (power / size < 1e-5) continue;
    let sum = 0;
    let found = 0;
    for (let lag = 1; lag <= longest + 1; lag++) {
      let v = 0;
      for (let i = 0; i < size; i++) { const e = s[at + i] - s[at + i + lag]; v += e * e; }
      sum += v;
      d[lag] = sum > 0 ? (v * lag) / sum : 1;
      // the first dip that is deep enough, at its lowest point
      if (!found && lag > shortest + 1 && d[lag - 1] < 0.16 && d[lag] >= d[lag - 1]) { found = lag - 1; break; }
    }
    if (!found) continue;
    const a = d[found - 1], b = d[found], c = d[found + 1];
    const bend = a - 2 * b + c;
    out[f] = rate / (found + (bend > 0 ? (a - c) / (2 * bend) : 0));
  }
  // one odd value between two that agree is a slip
  for (let f = 1; f < out.length - 1; f++) if (Math.abs(out[f - 1] - out[f + 1]) < out[f - 1] * 0.06 && Math.abs(out[f] - out[f - 1]) > out[f - 1] * 0.2) out[f] = (out[f - 1] + out[f + 1]) / 2;
  return out;
}

/** How far (in semitones) each look has to move. `glide` is how long a note takes to land, in seconds. */
export function moves(hz, key, scale, glide) {
  const fits = new Set(SCALES[scale].map((s) => (s + key) % 12));
  const nearest = (m) => { for (let by = 0; ; by++) { const a = Math.round(m) + (m > Math.round(m) ? by : -by); const b = Math.round(m) - (m > Math.round(m) ? by : -by); if (fits.has(((a % 12) + 12) % 12)) return Math.abs(a - m) <= Math.abs(b - m) || !fits.has(((b % 12) + 12) % 12) ? a : b; if (fits.has(((b % 12) + 12) % 12)) return b; } };
  const out = new Float32Array(hz.length);
  const slow = glide > 0 ? Math.exp(-HOP / glide) : 0;
  let note = null;
  let by = 0;
  for (let f = 0; f < hz.length; f++) {
    if (!hz[f]) { if (!hz[f + 1]) note = null; out[f] = by *= 0.5; continue; }
    const m = 69 + 12 * Math.log2(hz[f] / 440);
    const near = nearest(m);
    const fresh = note == null;
    // a wobble around the middle of two notes stays on the one it started on
    if (fresh || (near !== note && Math.abs(near - m) < Math.abs(note - m) - 0.3)) note = near;
    const want = note - m;
    by = fresh && glide === 0 ? want : want + (by - want) * slow;
    out[f] = by;
  }
  return out;
}

/** `channels` (Float32Arrays) sung in key. `amount` (0 to 1) is how much of the way each note goes, and
 * `shift` moves all of it, in semitones. `hz` is what `pitches` found, when that is known already. */
export function tune(channels, sr, { key, scale, glide, amount = 1, shift = 0 }, hz = pitches(channels[0], sr)) {
  const x = channels[0];
  const by = moves(hz, key, scale, glide).map((v) => v * amount + shift);
  const look = (list, at) => list[Math.min(list.length - 1, Math.max(0, Math.round(at / sr / HOP)))] ?? 0;
  const plain = Math.round(sr * 0.005);
  // the places where the voice's cycles are: at its peaks where there is a note, evenly elsewhere
  const marks = [];
  const wide = [];
  for (let at = 0; at < x.length;) {
    const f = look(hz, at);
    const period = f ? sr / f : plain;
    if (f && marks.length) {
      const reach = Math.floor(period * 0.2);
      let best = at;
      for (let i = Math.max(0, at - reach); i <= Math.min(x.length - 1, at + reach); i++) if (x[i] > x[best]) best = i;
      at = Math.max(marks.at(-1) + Math.floor(period * 0.5), best);
    }
    marks.push(at); wide.push(period);
    at += Math.max(16, Math.round(period));
  }
  const out = channels.map(() => new Float32Array(x.length));
  const weight = new Float32Array(x.length);
  let k = 0;
  for (let at = 0; at < x.length;) {
    while (k + 1 < marks.length && Math.abs(marks[k + 1] - at) <= Math.abs(marks[k] - at)) k++;
    const half = Math.max(16, Math.round(wide[k]));
    const to = Math.round(at);
    for (let i = -half; i < half; i++) {
      const a = marks[k] + i, b = to + i;
      if (a < 0 || b < 0 || a >= x.length || b >= x.length) continue;
      const w = 0.5 + 0.5 * Math.cos((Math.PI * i) / half);
      weight[b] += w;
      for (let c = 0; c < out.length; c++) out[c][b] += channels[c][a] * w;
    }
    at += look(hz, at) ? wide[k] * 2 ** (-look(by, at) / 12) : wide[k];
  }
  for (let i = 0; i < x.length; i++) if (weight[i] > 0.05) for (const o of out) o[i] /= Math.max(0.5, weight[i]);
  return out;
}
