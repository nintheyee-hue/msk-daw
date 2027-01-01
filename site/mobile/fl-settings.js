// Written by scripts/build-mobile-fl.mjs from ui/src/lib/flSettings.ts. Do not edit.
const db = (lin) => (lin > 0 ? 20 * Math.log10(lin) : -60);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const PEQ2_TYPE = { 1: 'highcut', 2: 'bandpass', 3: 'lowcut', 4: 'notch', 5: 'lowshelf', 6: 'peak', 7: 'highshelf' };
export function peq2Q(width, type) {
    const n = clamp(width / 65536, 0, 1);
    if (type === 'lowcut' || type === 'highcut')
        return clamp(0.71 * Math.pow(10, (40124 / 65536 - n) * 1.2), 0.5, 4);
    if (type === 'lowshelf' || type === 'highshelf')
        return clamp(0.71 * Math.pow(10, (40124 / 65536 - n) * 1.2), 0.3, 2);
    return clamp(0.9 * Math.pow(10, (25412 / 65536 - n) * 2.4), 0.2, 8);
}
export function peq2Bands(ints) {
    if (ints.length < 37 || ints[0] < 2 || ints[0] > 8)
        return null;
    const at = (k, i) => ints[1 + k * 7 + i];
    const bands = [];
    for (let i = 0; i < 7; i++) {
        const type = PEQ2_TYPE[at(3, i)] ?? 'peak';
        const order = Math.abs(at(4, i));
        bands.push({
            on: true,
            type,
            f: Math.round(clamp(20 * Math.pow(1000, at(1, i) / 65536), 20, 20000)),
            g: Math.round(clamp(at(0, i) / 100, -18, 18) * 10) / 10,
            q: Math.round(peq2Q(at(2, i), type) * 100) / 100,
            slope: type === 'lowcut' || type === 'highcut' ? (order >= 3 ? 48 : order === 2 ? 36 : order === 1 ? 24 : 12) : 12,
        });
    }
    return { bands, out: Math.round(clamp(ints[36] / 100, -18, 18) * 10) / 10 };
}
const FMBC_HZ = [
    [0, 18], [20, 20], [1764, 38], [2430, 50], [3556, 83], [5758, 221], [6014, 246], [6299, 277], [6500, 300],
    [7389, 428], [8318, 610], [11437, 1801], [14577, 4706], [14720, 4904], [17000, 9237], [17288, 9975],
];
const FMBC_DB = [
    [0, -17.3], [12343, -6.4], [13326, -5.6], [20821, -0.6], [21845, 0], [26709, 2.5], [27392, 2.8],
    [34625, 6.0], [50944, 12.1], [65536, 16.9],
];
function lerpTable(t, v, log) {
    const f = (y) => (log ? Math.log(y) : y);
    const g = (y) => (log ? Math.exp(y) : y);
    let i = 1;
    while (i < t.length - 1 && v > t[i][0])
        i++;
    const [x0, y0] = t[i - 1], [x1, y1] = t[i];
    return g(f(y0) + ((v - x0) / (x1 - x0)) * (f(y1) - f(y0)));
}
export function fmbcParams(w) {
    if (w.length < 29)
        return null;
    const x = (v) => clamp(v, 0, 65536) / 65536;
    const r1 = (v) => Math.round(v * 10) / 10;
    const hz = (v) => Math.round(clamp(lerpTable(FMBC_HZ, clamp(v, 0, 65536), true), 20, 20000));
    const gain = (v) => r1(clamp(lerpTable(FMBC_DB, clamp(v, 0, 65536), false), -60, 17));
    const thr = (v) => r1(-60 * (1 - x(v)));
    const ratio = (v) => r1(clamp(1 / Math.max(1e-3, 1 - x(v)), 1, 100));
    const knee = (v) => Math.round(x(v) * 100);
    const att = (v) => clamp(v / 10, 0.1, 100);
    const rel = (v) => clamp(v / 10, 10, 1000);
    const mode = (v) => clamp(Math.round(v), 0, 2);
    const g = x(w[1]);
    return {
        gain: r1(clamp(db((8 * g * g + 1) / 3), -24, 24)),
        limit: w[2] ? 1 : 0,
        hstate: mode(w[4]), xhl: hz(w[5]), hgain: gain(w[6]), hthr: thr(w[7]), hratio: ratio(w[8]), hatt: att(w[9]), hrel: rel(w[10]), hknee: knee(w[11]),
        mstate: mode(w[12]), xmh: hz(w[13]), xml: hz(w[14]), mgain: gain(w[15]), mthr: thr(w[16]), mratio: ratio(w[17]), matt: att(w[18]), mrel: rel(w[19]), mknee: knee(w[20]),
        lstate: mode(w[21]), xlh: hz(w[22]), lgain: gain(w[23]), lthr: thr(w[24]), lratio: ratio(w[25]), latt: att(w[26]), lrel: rel(w[27]), lknee: knee(w[28]),
    };
}
export function fpeakParams(w) {
    if (w.length < 9)
        return null;
    const r1 = (v) => Math.round(v * 10) / 10;
    const pct = (v) => r1(clamp(v / 655.36, 0, 100));
    const vol = Math.sign(w[1]) * 100 * (w[1] / 179) ** 2;
    return {
        base: pct(w[0]),
        vol: r1(clamp(vol, -200, 200)),
        tension: r1(clamp(w[2] / 1.28, -100, 100)),
        decay: Math.round(clamp(2000 * Math.pow(0.0115, clamp(w[3], 0, 128) / 128), 1, 2000)),
        lbase: pct(w[4]),
        lvol: r1(clamp(w[5] / 2.56, -100, 100)),
        ltension: r1(clamp(w[6] / 1.28, -100, 100)),
        lsync: 1,
        lbeats: Math.round(clamp(Math.pow(2, (w[7] - 10272) / 5669.5), 0.25, 32) * 100) / 100,
        shape: clamp(Math.round(w[8]), 0, 4),
        ramp: w.length > 9 && w[9] & 1 ? 1 : 0,
        mute: w.length > 9 && w[9] & 2 ? 1 : 0,
    };
}
const peq1Q = (width, type) => {
    const n = clamp(width / 65536, 0, 1);
    return type === 'peak' || type === 'bandpass' || type === 'notch'
        ? clamp(0.9 * Math.pow(10, (n - 17500 / 65536) * 1.4), 0.3, 10) : clamp(0.71 * Math.pow(10, (n - 24000 / 65536) * 0.8), 0.4, 2);
};
export function peq1Bands(w) {
    if (w.length < 28)
        return null;
    const bands = [];
    for (let i = 0; i < 7; i++) {
        const on = w[21 + i] >= 1 && w[21 + i] <= 7, type = PEQ2_TYPE[w[21 + i]] ?? 'peak';
        bands.push({
            on, type, f: Math.round(clamp(flEqFreq(w[7 + i]), 20, 20000)), g: Math.round(clamp(w[i] / 100, -18, 18) * 10) / 10,
            q: Math.round(peq1Q(w[14 + i], type) * 100) / 100, slope: 12,
        });
    }
    return { bands, out: w.length > 28 ? Math.round(clamp(db(w[28] / 128), -18, 18) * 10) / 10 : 0 };
}
export function dbankParams(w) {
    if (w.length < 198)
        return null;
    const pc = (v) => Math.round(clamp(v / 1.28, 0, 100) * 10) / 10, bi = (v) => Math.round(clamp(v / 1.28, -100, 100) * 10) / 10;
    const out = { dry: pc(w[1]), wet: pc(w[2]), in: pc(w[3]), fb: pc(w[4]) };
    for (let k = 0; k < 8; k++) {
        const v = (i) => w[5 + 16 * k + i], e = (i) => (w[134 + 8 * k + (i >> 2)] >>> (8 * (i & 3))) & 255, b = 'b' + (k + 1);
        Object.assign(out, {
            [b + 'on']: e(29) ? 1 : 0, [b + 'pan']: bi(v(0)), [b + 'in']: pc(v(1)), [b + 'fb']: pc(v(6)),
            [b + 'time']: Math.round(clamp(v(8) / 480, 0.02, 16) * 1000) / 1000, [b + 'mode']: [0, 2, 1, 3][e(17)] ?? 2,
            [b + 'cut']: e(8) === 1 ? Math.round(clamp(flEqFreq(v(10)), 200, 22000)) : 22000,
            [b + 'opan']: bi(v(13)), [b + 'out']: bi(v(14)), [b + 'next']: bi(v(15)),
        });
    }
    return out;
}
export function applyFlSettings(fx, internal, ints) {
    if (!ints?.length)
        return;
    const name = internal.trim().toLowerCase();
    if (name === 'fruity parametric eq 2' && fx.type === 'eq') {
        const r = peq2Bands(ints);
        if (r) {
            fx.bands = r.bands;
            fx.params = { ...fx.params, out: r.out };
            fx.preset = null;
        }
    }
    else if (name === 'fruity parametric eq' && fx.type === 'eq') {
        const r = peq1Bands(ints);
        if (r) {
            fx.bands = r.bands;
            fx.params = { ...fx.params, out: r.out };
            fx.preset = null;
        }
    }
    else if (name === 'fruity delay bank' && fx.type === 'idbank') {
        const r = dbankParams(ints);
        if (r) {
            fx.params = { ...fx.params, ...r };
            fx.preset = null;
        }
    }
    else if (name === 'fruity flanger' && fx.type === 'iflanger' && ints.length >= 13 && ints[0] === 1) {
        const lvl = (v) => Math.round(clamp(db(v / 5000), -60, 0) * 10) / 10;
        fx.params = {
            ...fx.params,
            delay: clamp(ints[1] / 51.2, 0, 20), depth: clamp(ints[2] / 1000, 0, 10), rate: clamp(ints[3] / 1000, 0, 5),
            phase: clamp(ints[4], 0, 360), damp: clamp(ints[5] / 50, 0, 100), shape: clamp(ints[6] / 10.24, 0, 100), feed: clamp(ints[7], 0, 100),
            invfb: ints[8] >= 512 ? 1 : 0, invwet: ints[9] >= 512 ? 1 : 0, dry: lvl(ints[10]), wet: lvl(ints[11]), cross: lvl(ints[12]),
        };
        fx.preset = null;
    }
    else if (name === 'fruity phaser' && fx.type === 'iphaser' && ints.length >= 10) {
        const hz = (v) => Math.round(20 * Math.pow(1000, clamp(v / 1000, 0, 1)));
        fx.params = {
            ...fx.params,
            sweep: clamp(ints[1] / 50, 0, 100), dmin: hz(ints[2]), dmax: hz(ints[3]), range: ints[4] >= 512 ? 1 : 0,
            stereo: Math.round(clamp(ints[5] / 1024 * 360, 0, 360)), stages: clamp(ints[6], 1, 23), fb: clamp(ints[7] / 10, 0, 95),
            mix: Math.round(clamp(100 - ints[8] / 10.24, 0, 100)), gain: Math.round(clamp(db(ints[9] / 2500), -12, 24) * 10) / 10,
        };
        fx.preset = null;
    }
    else if (name === 'fruity delay' && fx.type === 'idly1' && ints.length >= 7) {
        fx.params = {
            ...fx.params,
            input: clamp(ints[1] / 10.24, 0, 100), fb: clamp(ints[2] / 10.24, 0, 100), cut: Math.round(500 * Math.pow(44, clamp(ints[3] / 1024, 0, 1))),
            tempo: Math.round(clamp(ints[4] / 1024 * 300, 0, 300)), steps: clamp(ints[5], 0.25, 16), mode: clamp(Math.floor(ints[6] / 341.4), 0, 2),
        };
        fx.preset = null;
    }
    else if (name === 'fruity reeverb' && fx.type === 'irevc' && ints.length >= 11 && ints[0] === 1) {
        const x = (v) => clamp(v / 65536, 0, 1);
        fx.params = {
            ...fx.params,
            lcut: Math.round(clamp(x(ints[1]) * 3000, 20, 1000)), hcut: Math.round(clamp(x(ints[2]) * 20000, 1000, 20000)), pre: clamp(ints[3], 0, 200),
            size: x(ints[4]) * 100, diff: x(ints[5]) * 100, color: clamp(Math.round(ints[6] / 10), 0, 4), dec: Math.round(clamp(x(ints[7]) * 20, 0.1, 20) * 100) / 100,
            hdamp: Math.round(clamp(x(ints[8]) * 20000, 1000, 20000)), dry: x(ints[9]) * 100, rev: x(ints[10]) * 100,
        };
        fx.preset = null;
    }
    else if (name === 'fruity multiband compressor' && fx.type === 'imb') {
        const r = fmbcParams(ints);
        if (r) {
            fx.params = { ...fx.params, ...r };
            fx.preset = null;
        }
    }
    else if (name === 'fruity peak controller' && fx.type === 'ipeak') {
        const r = fpeakParams(ints);
        if (r) {
            fx.params = { ...fx.params, ...r };
            fx.preset = null;
        }
    }
    else if (name === 'soundgoodizer' && fx.type === 'imax' && ints.length >= 3) {
        fx.params = { ...fx.params, mode: clamp(ints[1], 0, 3), amount: clamp(ints[2] / 10, 0, 100) };
        fx.preset = null;
    }
    else if (name === 'fruity compressor' && fx.type === 'comp' && ints.length >= 7 && ints[0] >= 1 && ints[0] <= 3) {
        fx.params = {
            ...fx.params,
            thr: clamp(ints[1] / 10, -60, 0),
            ratio: clamp(ints[2] / 10, 0.4, 30),
            gain: clamp(ints[3] / 10, -30, 30),
            att: clamp(ints[4] / 10, 0.1, 400),
            rel: clamp(ints[5], 1, 4000),
            knee: clamp(ints[6], 0, 7) % 4, tcr: ints[6] >= 4 ? 1 : 0,
        };
        fx.preset = null;
    }
    else if (name === 'fruity soft clipper' && fx.type === 'iclip' && ints.length >= 2) {
        fx.params = {
            ...fx.params,
            thres: Math.round(clamp(db(clamp(ints[0], 1, 127) / 127), -24, 0) * 10) / 10,
            post: Math.round(clamp(db(clamp(ints[1], 0, 160) / 128), -24, 12) * 10) / 10,
        };
        fx.preset = null;
    }
    else if (name === 'fruity fast dist' && fx.type === 'ifdist' && ints.length >= 5) {
        const third = ints[2] === 0 || ints[2] === 1;
        const [mix, post, kind] = third ? [ints[3], ints[4], ints[2]] : [ints[2], ints[3], ints[4]];
        fx.params = { ...fx.params, pre: clamp(ints[0] / 128 * 100, 50, 150), thres: clamp(ints[1], 1, 10), kind: kind ? 1 : 0, mix: clamp(mix / 128 * 100, 0, 100), post: clamp(post / 128 * 100, 0, 100) };
        fx.preset = null;
    }
    else if (name === 'fruity blood overdrive' && fx.type === 'iblood' && ints.length >= 6) {
        const o = ints.length >= 9 ? 1 : 0;
        const pct = (v) => clamp(v / 100, 0, 100);
        fx.params = { ...fx.params, preband: pct(ints[o]), color: pct(ints[o + 1]), preamp: pct(ints[o + 2]), x100: ints[o + 3] ? 1 : 0, postfilter: pct(ints[o + 4]), postgain: pct(ints[o + 5]) };
        fx.preset = null;
    }
    else if (name === 'fruity flangus' && fx.type === 'iflang' && ints.length >= 8) {
        fx.params = { ...fx.params, ord: clamp(ints[0], 1, 16), depth: clamp(ints[1] / 10.24, 0, 100), sprd: clamp(ints[4] / 1.28, 0, 100), cross: clamp(ints[5] / 128 * 100, -100, 100), dry: clamp(ints[6] / 128 * 100, -100, 100), wet: clamp(ints[7] / 128 * 100, -100, 100) };
        fx.preset = null;
    }
    else if (name === 'fruity limiter' && fx.type === 'ilimit' && ints.length >= 4 && ints[0] >= 5) {
        fx.params = {
            ...fx.params,
            gain: Math.round(clamp(db(ints[1] / 1000), -12, 24) * 10) / 10,
            sat: Math.round(clamp(db(ints[2] / 1000), -12, 0) * 10) / 10,
            ceil: Math.round(clamp(db(ints[3] / 1000), -24, 12) * 10) / 10,
            ...(ints.length >= 19 ? {
                lacurve: clamp(ints[5], 1, 8), lrcurve: clamp(ints[7], 1, 8),
                thr: Math.round(clamp(db(ints[9] / 1000), -60, 0) * 10) / 10,
                knee: clamp(ints[10] / 10, 0, 100),
                ratio: Math.round(clamp(1 / Math.max(0.033, 1 - ints[11] / 1000), 0.5, 30) * 100) / 100,
                ccurve: clamp(ints[14], 1, 8),
                ggain: clamp(ints[16] / 10, 0, 100),
                gthr: ints[17] <= 0 ? -80 : Math.round(clamp(db(ints[17] / 1000), -80, 0) * 10) / 10,
            } : {}),
            ...(ints.length >= 39 ? { tab: ints[38] ? 1 : 0 } : {}),
        };
        fx.preset = null;
    }
    else if (name === 'fruity delay 3' && fx.type === 'idly3' && ints.length >= 27) {
        const pc = (v) => clamp(v / 60, 0, 100), bi = (v) => clamp((v - 3000) / 30, -100, 100);
        fx.params = {
            ...fx.params,
            inwet: clamp(ints[1] / 60, 0, 100), model: clamp(ints[2], 0, 3), sync: ints[3] ? 1 : 0, keep: ints[4] ? 1 : 0,
            tsteps: clamp(ints[5] / 64, 0.02, 16), offset: bi(ints[6]), smooth: pc(ints[7]), stereo: pc(ints[8]),
            mrate: clamp(ints[9] / 300, 0, 20), mtime: pc(ints[10]), mcut: pc(ints[11]), dlevel: pc(ints[12]), dspread: pc(ints[13]),
            dtype: ints[14] ? 1 : 0, fb: clamp(ints[15] / 60, 0, 120),
            cut: Math.round(20 * Math.pow(1000, clamp(ints[17] / 6000, 0, 1))), res: pc(ints[18]),
            xlevel: pc(ints[19]), knee: pc(ints[20]), sym: pc(ints[21]),
            srate: Math.round(1000 * Math.pow(48, clamp(ints[22] / 60000, 0, 1))), bits: Math.round(2 + 22 * clamp(ints[23] / 6000, 0, 1)),
            wet: pc(ints[24]), tone: clamp(ints[25] / 30, -100, 100), dry: pc(ints[26]),
        };
        fx.preset = null;
    }
    else if (name === 'fruity delay 2' && fx.type === 'idly2' && ints.length >= 8) {
        fx.params = {
            ...fx.params,
            inpan: clamp(ints[0] / 1.28, -100, 100), invol: clamp(ints[1] / 1.28, 0, 100), dry: clamp(ints[2] / 1.28, 0, 100),
            fbvol: clamp(ints[3] / 1.28, 0, 100), time: clamp(ints[4] / 64, 0.02, 16), ofs: clamp(ints[5] / 1.28, -100, 100),
            fbmode: clamp(ints[6], 0, 2), fbcut: Math.round(200 * Math.pow(110, clamp(ints[7] / 128, 0, 1))),
        };
        fx.preset = null;
    }
    else if (name === 'fruity reeverb 2' && fx.type === 'ireverb' && ints.length >= 14) {
        fx.params = {
            ...fx.params,
            lcut: clamp(ints[1], 20, 2000), hcut: clamp(ints[2] * 100, 1000, 20000), delay: clamp(ints[3], 0, 300),
            size: clamp(ints[4], 0, 100), diff: clamp(ints[5], 0, 100), dec: clamp(ints[6] / 10, 0.1, 20),
            damp: clamp(ints[7] * 100, 1000, 20000), bass: clamp(ints[8] / 100, 0.2, 3), cross: clamp(ints[9], 50, 1000),
            sep: clamp(100 + ints[10] / 64 * 100, 0, 100),
            dry: clamp(ints[11] / 1.28, 0, 100), er: clamp(ints[12] / 1.28, 0, 100), wet: clamp(ints[13] / 1.28, 0, 100),
            mod: ints.length >= 16 ? clamp(ints[15] / 10, 0, 100) : 0,
        };
        fx.preset = null;
    }
    else if ((name === 'fruity balance' || name === 'fruity stereo enhancer') && fx.type === 'stereo' && ints.length >= 2) {
        fx.params = {
            ...fx.params,
            pan: Math.round(clamp(ints[0] / 128 * 100, -100, 100)),
            gain: Math.round(clamp(db(clamp(ints[1], 0, 320) / 256), -60, 24) * 10) / 10,
            ...(name === 'fruity stereo enhancer' && ints.length >= 3 ? { width: Math.round(clamp(100 - ints[2] / 96 * 100, 0, 200)) } : {}),
            ...(name === 'fruity stereo enhancer' && ints.length >= 6 ? { invl: ints[5] === 1 ? 1 : 0, invr: ints[5] === 2 ? 1 : 0 } : {}),
        };
        fx.preset = null;
    }
    else if (name === 'maximus' && fx.type === 'imaximus' && ints.length >= 61 && [16, 18, 29, 31].every(i => ints[i] >= 1 && ints[i] <= 8)) {
        const db = (w, lo, hi) => Math.round(clamp((w - 1000) / 50, lo, hi) * 10) / 10;
        const next = { ...fx.params };
        ['lo', 'mid', 'hi', 'm'].forEach((b, k) => {
            const at = 9 + 13 * k;
            next[b + '_pre'] = db(ints[at], -24, 24);
            next[b + '_post'] = db(ints[at + 1], -24, 24);
            next[b + '_ceil'] = db(ints[at + 4], -24, 0);
            next[b + '_mode'] = clamp(b === 'm' ? ints[8] : ints[at + 12], 0, 3);
        });
        const hz = (w, lo, hi) => Math.round(clamp(20 * Math.pow(1000, clamp(w, 0, 65536) / 65536), lo, hi));
        next.lowf = hz(ints[1], 20, 2000);
        next.highf = hz(ints[3], 500, 16000);
        next.lmhmix = clamp(ints[6] / 10, 0, 100);
        fx.params = next;
        fx.preset = null;
    }
    else if (name === 'fruity stereo shaper' && fx.type === 'ishaper' && ints.length >= 5) {
        const pc = (v) => Math.round(clamp(Math.sign(v) * Math.pow(Math.abs(v) / 12800, 1.505) * 100, -200, 200));
        fx.params = { ...fx.params, rl: pc(ints[1]), ll: pc(ints[2]), rr: pc(ints[3]), lr: pc(ints[4]), pre: ints.length < 9 || ints[8] ? 1 : 0 };
        fx.preset = null;
    }
    else if (name === 'pitcher' && fx.type === 'tune' && ints.length >= 39) {
        const notes = [];
        for (let w = 36; w < 39; w++)
            for (let k = 0; k < 4; k++)
                notes.push(((ints[w] >>> (8 * k)) & 0xff) !== 0);
        const on = notes.map((x, i) => (x ? i : -1)).filter(i => i >= 0);
        const SHAPES = [[1, [0, 2, 4, 5, 7, 9, 11]], [3, [0, 2, 4, 7, 9]], [5, [0, 2, 3, 5, 7, 8, 11]]];
        let found = on.length === 12 ? { key: 0, scale: 0 } : null;
        for (const [scale, iv] of SHAPES)
            for (let k = 0; k < 12 && !found; k++) {
                const set = iv.map(x => (x + k) % 12).sort((a, b) => a - b);
                if (set.length === on.length && set.every((x, i) => x === on[i]))
                    found = { key: k, scale };
            }
        if (found) {
            fx.params = { ...fx.params, key: found.key, scale: found.scale };
            fx.preset = null;
        }
    }
    else if (name === 'fruity chorus' && fx.type === 'ichorus' && ints.length >= 13) {
        const n = (v, d) => clamp(v / d, 0, 1), rate = (v) => Math.round(0.187 * Math.pow(12.5, n(v, 5000)) * 100) / 100;
        fx.params = {
            ...fx.params,
            delay: n(ints[1], 1024) * 30, depth: clamp(n(ints[2], 5000) * 11.1, 0, 20), stereo: n(ints[3], 1024) * 270,
            f1: rate(ints[4]), f2: rate(ints[5]), f3: rate(ints[6]),
            ...(ints[7] <= 2 ? { w1: ints[7] } : {}), ...(ints[8] <= 2 ? { w2: ints[8] } : {}), ...(ints[9] <= 2 ? { w3: ints[9] } : {}),
            ctype: ints[10] ? 1 : 0, ccut: Math.round(20 * Math.pow(1000, n(ints[11], 5000))), wetonly: ints[12] ? 1 : 0,
        };
        fx.preset = null;
    }
}
const FL_EQ_F = [[0, 10], [5777, 90], [33145, 1500], [55825, 8000], [65536, 16000]];
export function flEqFreq(v) {
    const x = clamp(v, 0, 65536);
    for (let i = 1; i < FL_EQ_F.length; i++) {
        const [x0, f0] = FL_EQ_F[i - 1], [x1, f1] = FL_EQ_F[i];
        if (x <= x1)
            return f0 * Math.pow(f1 / f0, (x - x0) / (x1 - x0));
    }
    return 16000;
}
export function flStripEq(e) {
    if (e.length < 6)
        return null;
    const g = (v) => Math.round(clamp(v / 100, -18, 18) * 10) / 10;
    const f = (v, a, b) => Math.round(clamp(flEqFreq(v), a, b));
    return { on: true, lo: g(e[0]), mid: g(e[1]), hi: g(e[2]), loF: f(e[3], 20, 1000), midF: f(e[4], 100, 10000), hiF: f(e[5], 1000, 20000) };
}
export function applyFlConvolver(fx, c) {
    const pct = (v, lo = 0) => clamp(v / 10, lo, 100);
    fx.params = {
        ...fx.params,
        dry: pct(c.dry), wet: pct(c.wet), insep: pct(c.inSep, -100), wetsep: pct(c.wetSep, -100), pre: clamp(c.delay, 0, 1000),
        len: clamp(100 * 2 ** (c.stretch / 1000), 50, 200), self: pct(c.selfConv), eqamt: pct(c.eqAmount), norm: c.normalize ? 1 : 0,
    };
    const slot = (name, pts) => ({ name, points: pts.length > 1 ? pts.map(([t, v, tension]) => ({ t, v, ...(tension ? { tension } : {}) })) : [{ t: 0, v: 0.5 }, { t: 1, v: 0.5 }] });
    if (c.volume.length || c.eq.length)
        fx.maps = { time: [], vol: [slot('Volume', c.volume), slot('EQ', c.eq)] };
    fx.preset = null;
}
