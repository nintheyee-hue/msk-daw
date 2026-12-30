//! Makes the library's own drums, percussion and basses from nothing: every sound here is worked
//! out by the formulas below, no recording goes in. The same file comes out every time.
//!   cargo run --release -p wave-engine --example own_kit -- <out folder> [listen.mp3]
//! Writes one FLAC a sound (44.1 kHz, peak -1 dBFS, no padding) and `table.json`, which
//! `scripts/own-kit-table.mjs` puts in the library's table (`crates/engine/src/factory_files.rs`).

use std::f32::consts::TAU;
use std::path::Path;

use wave_engine::sources::{write_flac, write_mp3};

const SR: f32 = 44_100.0;
type Mono = Vec<f32>;
/// Left and right.
type Pair = [Mono; 2];

struct Rng(u64);
impl Rng {
    fn new(seed: u64) -> Self {
        Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1)
    }
    /// 0..1
    fn uni(&mut self) -> f32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 40) as f32 / (1u64 << 24) as f32
    }
    fn bi(&mut self) -> f32 {
        self.uni() * 2.0 - 1.0
    }
}

fn n(sec: f32) -> usize {
    (sec * SR) as usize
}
fn make(sec: f32, mut f: impl FnMut(f32) -> f32) -> Mono {
    (0..n(sec)).map(|i| f(i as f32 / SR)).collect()
}
fn noise(sec: f32, seed: u64) -> Mono {
    let mut r = Rng::new(seed);
    make(sec, |_| r.bi())
}
/// Falls to 1/e in `tau` seconds after a rise of `a` seconds.
fn env(t: f32, a: f32, tau: f32) -> f32 {
    if t < a {
        t / a
    } else {
        (-(t - a) / tau).exp()
    }
}
fn add(to: &mut Mono, x: &[f32], g: f32) {
    if to.len() < x.len() {
        to.resize(x.len(), 0.0);
    }
    for (a, b) in to.iter_mut().zip(x) {
        *a += b * g;
    }
}
fn add_at(to: &mut Mono, x: &[f32], at: f32, g: f32) {
    let o = n(at);
    if to.len() < o + x.len() {
        to.resize(o + x.len(), 0.0);
    }
    for (a, b) in to[o..].iter_mut().zip(x) {
        *a += b * g;
    }
}
fn shape(mut x: Mono, f: impl Fn(f32) -> f32) -> Mono {
    for (i, v) in x.iter_mut().enumerate() {
        *v *= f(i as f32 / SR);
    }
    x
}
/// Soft saturation, a little uneven so that it adds even partials too.
fn drive(mut x: Mono, d: f32) -> Mono {
    let bias = 0.12;
    let c = (bias * d).tanh();
    for v in x.iter_mut() {
        *v = (((*v + bias) * d).tanh() - c) / d.tanh();
    }
    x
}

#[derive(Clone, Copy)]
enum F {
    Lp,
    Hp,
    Bp,
}
fn filt(mut x: Mono, kind: F, f: f32, q: f32) -> Mono {
    let w = TAU * (f / SR).min(0.49);
    let (s, c) = w.sin_cos();
    let al = s / (2.0 * q);
    let (b, a) = match kind {
        F::Lp => ([(1.0 - c) / 2.0, 1.0 - c, (1.0 - c) / 2.0], [1.0 + al, -2.0 * c, 1.0 - al]),
        F::Hp => ([(1.0 + c) / 2.0, -1.0 - c, (1.0 + c) / 2.0], [1.0 + al, -2.0 * c, 1.0 - al]),
        F::Bp => ([al, 0.0, -al], [1.0 + al, -2.0 * c, 1.0 - al]),
    };
    let (mut z1, mut z2) = (0.0, 0.0);
    for v in x.iter_mut() {
        let i = *v;
        let o = (b[0] * i + z1) / a[0];
        z1 = b[1] * i - a[1] * o + z2;
        z2 = b[2] * i - a[2] * o;
        *v = o;
    }
    x
}
/// Ringing partials: (Hz, level, seconds to 1/e).
fn modes(sec: f32, m: &[(f32, f32, f32)], seed: u64) -> Mono {
    let mut r = Rng::new(seed);
    let mut out = vec![0.0; n(sec)];
    for &(f, g, tau) in m {
        if f > SR * 0.45 {
            continue;
        }
        let ph = r.uni() * TAU;
        for (i, o) in out.iter_mut().enumerate() {
            let t = i as f32 / SR;
            *o += (TAU * f * t + ph).sin() * g * (-t / tau).exp();
        }
    }
    shape(out, |t| (t / 0.0006).min(1.0))
}
/// A small room: a handful of soft echoes that get darker, different left and right.
fn room(x: Mono, size: f32, amount: f32, seed: u64) -> Pair {
    let mut r = Rng::new(seed);
    let mut side = |x: &Mono| {
        let mut wet: Mono = vec![0.0; x.len() + n(size * 1.6)];
        for k in 0..26 {
            let at = size * (0.04 + 0.96 * (k as f32 + r.uni()) / 26.0);
            let g = (1.0 - at / (size * 1.15)).powi(2) * if r.uni() < 0.5 { -1.0 } else { 1.0 };
            add_at(&mut wet, x, at, g);
        }
        let wet = filt(filt(wet, F::Lp, 5200.0, 0.6), F::Hp, 240.0, 0.7);
        let mut o = x.clone();
        add(&mut o, &wet, amount);
        o
    };
    [side(&x), side(&x)]
}
fn mono(x: Mono) -> Pair {
    [x.clone(), x]
}

// ---------------------------------------------------------------- the instruments

struct Kick {
    sec: f32,
    /// Where the pitch starts, a quick knock on top of it, and where it settles, Hz.
    from: f32,
    snap: f32,
    to: f32,
    fall: f32,
    /// Seconds the body holds, then its decay.
    hold: f32,
    tail: f32,
    /// The beater: level, Hz.
    beat: (f32, f32),
    drive: f32,
    /// The octave above the body: weight on small speakers.
    over: f32,
    /// Dust: noise that dies with the knock.
    dust: f32,
    top: f32,
}
fn kick(k: Kick, seed: u64) -> Pair {
    let mut ph = 0.0f32;
    let body = make(k.sec, |t| {
        let f = k.to + (k.from - k.to) * (-t / k.fall).exp() + k.snap * (-t / 0.0045).exp();
        ph += TAU * f / SR;
        let e = if t < k.hold { 1.0 } else { (-(t - k.hold) / k.tail).exp() };
        (ph.sin() + k.over * (2.0 * ph + 0.4).sin() * (-t / (k.tail * 0.45)).exp()) * e * (t / 0.0008).min(1.0)
    });
    let mut x = drive(body, k.drive);
    let tick = filt(shape(noise(0.03, seed), |t| (-t / 0.0028).exp()), F::Bp, k.beat.1, 0.9);
    add(&mut x, &tick, k.beat.0 * 2.2);
    let dust = filt(shape(noise(0.12, seed + 1), |t| (-t / 0.022).exp()), F::Hp, 900.0, 0.7);
    add(&mut x, &dust, k.dust);
    mono(filt(x, F::Lp, k.top, 0.7))
}

struct Snare {
    sec: f32,
    /// The shell's two notes, Hz, and how long they ring.
    shell: (f32, f32, f32),
    /// The wires: level, decay, band (low, high).
    wires: (f32, f32, f32, f32),
    crack: f32,
    drive: f32,
    room: (f32, f32),
}
fn snare(s: Snare, seed: u64) -> Pair {
    let (mut p1, mut p2) = (0.0f32, 0.0f32);
    let shell = make(s.sec, |t| {
        let bend = 1.0 + 0.55 * (-t / 0.009).exp();
        p1 += TAU * s.shell.0 * bend / SR;
        p2 += TAU * s.shell.1 * bend / SR;
        (0.8 * p1.sin() + 0.5 * p2.sin()) * env(t, 0.0006, s.shell.2)
    });
    // the wires rattle against the head: the noise is stirred by the shell's own note
    let mut k = 0.0f32;
    let mut w = noise(s.sec, seed);
    for v in w.iter_mut() {
        k += TAU * s.shell.0 * 1.5 / SR;
        *v *= 0.72 + 0.28 * k.sin();
    }
    let wires = filt(filt(shape(w, |t| env(t, 0.001, s.wires.1)), F::Hp, s.wires.2, 0.7), F::Lp, s.wires.3, 0.7);
    let crack = filt(shape(noise(0.03, seed + 7), |t| (-t / 0.0035).exp()), F::Bp, 3100.0, 0.7);
    let mut x = shell;
    add(&mut x, &wires, s.wires.0 * 2.1);
    add(&mut x, &crack, s.crack * 2.0);
    room(drive(x, s.drive), s.room.0, s.room.1, seed + 3)
}

fn clap(sec: f32, hands: usize, spread: f32, tail: f32, band: (f32, f32), wet: f32, seed: u64) -> Pair {
    let mut r = Rng::new(seed);
    let mut one = |s: u64| {
        let mut x = vec![0.0; n(sec)];
        for h in 0..hands {
            let last = h + 1 == hands;
            let at = spread * (h as f32 + 0.45 * r.uni());
            let d = if last { tail } else { 0.0045 + 0.003 * r.uni() };
            let hit = shape(noise((sec - at).max(0.02), s + h as u64 * 31), |t| env(t, 0.0004, d));
            // every pair of hands is another size
            let f = band.0 * (0.86 + 0.3 * r.uni());
            add_at(&mut x, &filt(hit, F::Bp, f, band.1), at, if last { 1.0 } else { 0.75 + 0.3 * r.uni() });
        }
        x.truncate(n(sec));
        filt(x, F::Hp, 420.0, 0.7)
    };
    let mid = one(seed + 11);
    let (l, rr) = (one(seed + 211), one(seed + 411));
    let mix = |s: &Mono| {
        let mut m = mid.clone();
        add(&mut m, s, 0.5);
        drive(m, 1.6)
    };
    let (l, rr) = (mix(&l), mix(&rr));
    let ([l, _], [_, rr]) = (room(l, 0.05, wet, seed), room(rr, 0.05, wet, seed + 1));
    [l, rr]
}

/// Metal: pairs of partials that bend each other, at spacings of its own (not a drum machine's six squares).
fn metal(sec: f32, base: f32, seed: u64, tau: impl Fn(f32) -> f32) -> Mono {
    const STEPS: [f32; 9] = [1.0, 1.342, 1.717, 2.093, 2.561, 3.089, 3.671, 4.417, 5.183];
    let mut r = Rng::new(seed);
    let mut out = vec![0.0; n(sec)];
    for (k, s) in STEPS.iter().enumerate() {
        let f = base * s * (1.0 + 0.006 * r.bi());
        let m = f * (1.483 + 0.07 * r.bi());
        let (mut a, mut b) = (r.uni() * TAU, r.uni() * TAU);
        let t0 = tau(k as f32 / 8.0);
        for (i, o) in out.iter_mut().enumerate() {
            b += TAU * m / SR;
            a += TAU * (f + 1.9 * f * b.sin()) / SR;
            *o += a.sin() * (-(i as f32 / SR) / t0).exp() / 9.0;
        }
    }
    out
}
struct Hat {
    sec: f32,
    base: f32,
    tail: f32,
    air: f32,
    hp: f32,
    tick: f32,
    drive: f32,
    wide: f32,
}
fn hat(h: Hat, seed: u64) -> Pair {
    let side = |s: u64| {
        let mut x = shape(metal(h.sec, h.base, seed + s, |_| 9.0), |t| env(t, 0.0005, h.tail));
        add(&mut x, &shape(noise(h.sec, seed + 50 + s), |t| env(t, 0.0005, h.tail * 0.8)), h.air);
        add(&mut x, &shape(noise(0.02, seed + 90), |t| (-t / 0.0012).exp()), h.tick);
        filt(filt(filt(drive(x, h.drive), F::Hp, h.hp, 0.8), F::Hp, h.hp * 0.8, 0.7), F::Lp, 17500.0, 0.7)
    };
    let (m, l, r) = (side(0), side(1), side(2));
    let mix = |s: &Mono| {
        let mut o = m.clone();
        add(&mut o, s, h.wide);
        o
    };
    [mix(&l), mix(&r)]
}

/// A plate: a crowd of partials, dense at the top; `bell` lifts the few that ring.
#[allow(clippy::too_many_arguments)] // one call per sound reads as a row of its settings
fn plate(sec: f32, lo: f32, hi: f32, count: usize, tail: (f32, f32), bell: &[(f32, f32, f32)], wash: f32, rise: f32, seed: u64) -> Pair {
    let side = |s: u64| {
        let mut r = Rng::new(seed + s);
        let m: Vec<(f32, f32, f32)> = (0..count)
            .map(|k| {
                let u = ((k as f32 + r.uni()) / count as f32).powf(0.72);
                let f = lo * (hi / lo).powf(u);
                (f, (0.4 + 0.6 * r.uni()) / (count as f32).sqrt(), tail.0 + (tail.1 - tail.0) * u * (0.7 + 0.6 * r.uni()))
            })
            .collect();
        let mut x = modes(sec, &m, seed + s + 5);
        // it opens after the hit: the top arrives a moment later, as on a real plate
        let w = filt(shape(noise(sec, seed + s + 9), |t| (1.0 - (-t / rise).exp()) * (-t / (tail.1 * 1.3)).exp()), F::Hp, 5200.0, 0.7);
        add(&mut x, &w, wash);
        add(&mut x, &modes(sec, bell, seed + 77), 1.0);
        add(&mut x, &filt(shape(noise(0.02, seed), |t| (-t / 0.002).exp()), F::Bp, 4200.0, 0.8), 0.5);
        filt(x, F::Hp, lo * 0.7, 0.7)
    };
    [side(0), side(1000)]
}

/// A skin: its notes (the ratios of a struck membrane, loosened), a bend and the hand on it.
fn skin(sec: f32, f: f32, tail: f32, bend: f32, slap: f32, dark: f32, seed: u64) -> Pair {
    const R: [(f32, f32, f32); 6] =
        [(1.0, 1.0, 1.0), (1.51, 0.62, 0.5), (1.97, 0.46, 0.38), (2.46, 0.34, 0.28), (2.93, 0.24, 0.22), (3.6, 0.17, 0.17)];
    let mut ph = [0.0f32; 6];
    let mut x = make(sec, |t| {
        let b = 1.0 + bend * (-t / 0.018).exp();
        let mut o = 0.0;
        for (p, (k, g, d)) in ph.iter_mut().zip(R) {
            *p += TAU * f * k * b / SR;
            o += p.sin() * g * env(t, 0.0008, tail * d);
        }
        o
    });
    let hand = filt(shape(noise(0.05, seed), |t| (-t / 0.006).exp()), F::Bp, 1500.0 + 6.0 * f, 0.6);
    add(&mut x, &hand, slap * 2.6);
    room(filt(drive(x, 1.25), F::Lp, dark, 0.7), 0.035, 0.16, seed + 2)
}

/// Grains: seeds in a gourd, jingles, a chain. `f`: how the crowd moves over time.
fn grains(sec: f32, count: usize, band: (f32, f32), one: f32, f: impl Fn(f32) -> f32, seed: u64) -> Pair {
    let side = |s: u64| {
        let mut r = Rng::new(seed + s);
        let mut x = vec![0.0; n(sec)];
        for _ in 0..count {
            let at = r.uni() * sec;
            let g = f(at) * (0.4 + 0.6 * r.uni());
            if g > 0.004 {
                let seed = r.0;
                let d = one * (0.6 + 0.8 * r.uni());
                add_at(&mut x, &shape(noise(one * 5.0, seed), |t| (-t / d).exp()), at, g);
            }
        }
        x.truncate(n(sec));
        filt(filt(x, F::Bp, band.0, band.1), F::Hp, band.0 * 0.5, 0.7)
    };
    let (m, l, r) = (side(0), side(300), side(600));
    let mix = |s: &Mono| {
        let mut o = m.clone();
        add(&mut o, s, 0.45);
        o
    };
    [mix(&l), mix(&r)]
}

struct Bass {
    sec: f32,
    /// The start of the note bends down from this many semitones above.
    bend: f32,
    fall: f32,
    tail: f32,
    drive: f32,
    /// The octave and the twelfth above it.
    over: (f32, f32),
    click: f32,
    top: f32,
    /// A slow wobble of the pitch, cents.
    sway: f32,
}
/// A bass on C1 (32.703 Hz): play it anywhere.
fn bass(b: Bass, seed: u64) -> Pair {
    let mut ph = 0.0f64;
    let x = make(b.sec, |t| {
        let st = b.bend * (-t / b.fall).exp() + b.sway / 100.0 * (TAU * 4.6 * t).sin() * (t / 0.5).min(1.0);
        ph += std::f64::consts::TAU * 32.703_195 * 2f64.powf(st as f64 / 12.0) / SR as f64;
        let p = |k: f64| (ph * k).sin() as f32;
        let up = (-t / (b.tail * 0.6)).exp();
        (p(1.0) + (b.over.0 * p(2.0) + b.over.1 * p(3.0)) * up) * env(t, 0.0015, b.tail)
    });
    let mut x = drive(x, b.drive);
    add(&mut x, &filt(shape(noise(0.02, seed), |t| (-t / 0.002).exp()), F::Bp, 2400.0, 0.8), b.click);
    mono(filt(x, F::Lp, b.top, 0.6))
}

fn rising(sec: f32, seed: u64) -> Pair {
    let side = |s: u64| {
        let src = noise(sec, seed + s);
        let mut lp = 0.0f32;
        let mut hp = 0.0f32;
        let mut ph = 0.0f32;
        src.iter()
            .enumerate()
            .map(|(i, v)| {
                let u = i as f32 / src.len() as f32;
                let c = (TAU * 180.0 * 60f32.powf(u) / SR).min(0.9);
                lp += c * (v - lp);
                hp += c * 0.35 * (lp - hp);
                ph += TAU * 90.0 * 14f32.powf(u) * (1.0 + 0.004 * s as f32) / SR;
                ((lp - hp) * 1.5 + 0.22 * ph.sin() * (0.6 + 0.4 * (TAU * 9.0 * u * u * sec).sin())) * u.powf(1.7)
            })
            .collect::<Mono>()
    };
    [side(0), side(1)]
}

struct Sound {
    file: &'static str,
    name: &'static str,
    group: &'static str,
    /// The key it is tuned to; `None` for a drum.
    root: Option<u8>,
    audio: Pair,
}
fn all() -> Vec<Sound> {
    let mut v: Vec<Sound> = vec![];
    let mut put = |file, name, group, audio| v.push(Sound { file, name, group, root: None, audio });
    // ---- kicks
    let k = |sec, from, snap, to, fall, hold, tail, beat, drive, over, dust, top| Kick {
        sec,
        from,
        snap,
        to,
        fall,
        hold,
        tail,
        beat,
        drive,
        over,
        dust,
        top,
    };
    put(
        "own-kick-round",
        "Round Kick",
        "Kicks",
        kick(k(0.46, 148.0, 260.0, 47.0, 0.030, 0.045, 0.105, (0.10, 2600.0), 1.5, 0.10, 0.02, 9000.0), 1),
    );
    put(
        "own-kick-knock",
        "Knock Kick",
        "Kicks",
        kick(k(0.42, 205.0, 620.0, 52.0, 0.021, 0.035, 0.085, (0.30, 3400.0), 2.6, 0.22, 0.05, 14000.0), 2),
    );
    put(
        "own-kick-tight",
        "Tight Kick",
        "Kicks",
        kick(k(0.26, 190.0, 480.0, 58.0, 0.017, 0.022, 0.048, (0.26, 4200.0), 2.2, 0.16, 0.04, 14000.0), 3),
    );
    put(
        "own-kick-heavy",
        "Heavy Kick",
        "Kicks",
        kick(k(0.70, 172.0, 700.0, 43.0, 0.034, 0.070, 0.155, (0.24, 2900.0), 4.2, 0.30, 0.06, 13000.0), 4),
    );
    put(
        "own-kick-dusty",
        "Dusty Kick",
        "Kicks",
        kick(k(0.34, 124.0, 180.0, 61.0, 0.026, 0.030, 0.070, (0.34, 1500.0), 1.9, 0.26, 0.30, 5200.0), 5),
    );
    put(
        "own-kick-soft",
        "Soft Kick",
        "Kicks",
        kick(k(0.36, 104.0, 60.0, 50.0, 0.030, 0.030, 0.080, (0.08, 900.0), 1.1, 0.06, 0.07, 3600.0), 6),
    );
    put(
        "own-kick-floor",
        "Floor Kick",
        "Kicks",
        kick(k(0.40, 235.0, 540.0, 49.0, 0.026, 0.060, 0.074, (0.38, 5200.0), 2.0, 0.12, 0.03, 16000.0), 7),
    );
    // ---- snares, rims
    let s = |sec, shell, wires, crack, drive, room| Snare { sec, shell, wires, crack, drive, room };
    put(
        "own-snare-crack",
        "Crack Snare",
        "Snares",
        snare(s(0.34, (196.0, 331.0, 0.050), (0.62, 0.070, 1500.0, 15000.0), 0.75, 1.9, (0.060, 0.14)), 21),
    );
    put(
        "own-snare-wood",
        "Wood Snare",
        "Snares",
        snare(s(0.42, (178.0, 287.0, 0.085), (0.50, 0.092, 1100.0, 11000.0), 0.45, 1.4, (0.085, 0.24)), 22),
    );
    put(
        "own-snare-dusty",
        "Dusty Snare",
        "Snares",
        snare(s(0.36, (214.0, 338.0, 0.060), (0.66, 0.075, 800.0, 6200.0), 0.35, 2.6, (0.070, 0.20)), 23),
    );
    put(
        "own-snare-tight",
        "Tight Snare",
        "Snares",
        snare(s(0.20, (243.0, 402.0, 0.030), (0.70, 0.036, 2100.0, 16000.0), 0.90, 2.1, (0.030, 0.08)), 24),
    );
    put(
        "own-snare-snap",
        "Snap Snare",
        "Snares",
        snare(s(0.28, (221.0, 466.0, 0.026), (0.82, 0.058, 2800.0, 17000.0), 1.20, 1.6, (0.045, 0.12)), 25),
    );
    let stick = |f: f32, tail: f32, seed| {
        let mut x =
            modes(0.16, &[(f, 1.0, tail), (f * 1.62, 0.7, tail * 0.7), (f * 2.71, 0.5, tail * 0.5), (f * 4.13, 0.3, tail * 0.3)], seed);
        add(&mut x, &filt(shape(noise(0.012, seed), |t| (-t / 0.0011).exp()), F::Hp, 2200.0, 0.7), 0.9);
        room(drive(x, 1.8), 0.03, 0.14, seed)
    };
    put("own-rim-tick", "Tick Rim", "Snares", stick(842.0, 0.012, 26));
    put("own-rim-side", "Side Rim", "Snares", stick(468.0, 0.020, 27));
    // ---- claps
    put("own-clap-crowd", "Crowd Clap", "Claps", clap(0.46, 6, 0.0085, 0.085, (1250.0, 0.9), 0.30, 41));
    put("own-clap-tight", "Tight Clap", "Claps", clap(0.24, 4, 0.0062, 0.038, (1650.0, 1.1), 0.12, 42));
    put("own-clap-soft", "Soft Clap", "Claps", clap(0.32, 3, 0.0120, 0.050, (930.0, 0.8), 0.26, 43));
    let snap = {
        let mut x = modes(0.14, &[(2480.0, 1.0, 0.007), (3390.0, 0.5, 0.005), (1710.0, 0.4, 0.008)], 44);
        add(&mut x, &filt(shape(noise(0.06, 45), |t| env(t, 0.0015, 0.009)), F::Bp, 2700.0, 1.4), 1.5);
        room(x, 0.06, 0.24, 46)
    };
    put("own-snap", "Finger Snap Dry", "Claps", snap);
    // ---- hats
    let h = |sec, base, tail, air, hp, tick, drive, wide| Hat { sec, base, tail, air, hp, tick, drive, wide };
    put("own-hat-tick", "Tick Hat", "Hats", hat(h(0.09, 3150.0, 0.0125, 0.32, 7800.0, 0.55, 1.4, 0.25), 61));
    put("own-hat-air", "Air Hat", "Hats", hat(h(0.13, 3620.0, 0.0210, 0.60, 8600.0, 0.30, 1.1, 0.45), 62));
    put("own-hat-steel", "Steel Hat", "Hats", hat(h(0.11, 2380.0, 0.0170, 0.12, 6100.0, 0.45, 2.2, 0.20), 63));
    put("own-hat-dusty", "Dusty Hat", "Hats", hat(h(0.12, 1980.0, 0.0190, 0.75, 4300.0, 0.25, 1.8, 0.15), 64));
    put("own-hat-pedal", "Foot Hat", "Hats", hat(h(0.10, 2140.0, 0.0140, 0.50, 5200.0, 0.10, 1.2, 0.30), 65));
    put("own-open-air", "Air Open", "Open Hats", hat(h(0.62, 3480.0, 0.150, 0.50, 7600.0, 0.25, 1.2, 0.55), 66));
    put("own-open-steel", "Steel Open", "Open Hats", hat(h(0.46, 2510.0, 0.105, 0.16, 6200.0, 0.40, 2.0, 0.35), 67));
    put("own-open-short", "Short Open", "Open Hats", hat(h(0.26, 3240.0, 0.055, 0.40, 7600.0, 0.35, 1.5, 0.40), 68));
    put("own-open-dusty", "Dusty Open", "Open Hats", hat(h(0.42, 2060.0, 0.095, 0.70, 4600.0, 0.20, 1.6, 0.25), 69));
    // ---- cymbals
    put("own-crash-gold", "Gold Crash", "Cymbals", plate(3.2, 310.0, 16500.0, 150, (0.85, 0.42), &[], 0.42, 0.012, 81));
    put("own-crash-short", "Splash", "Cymbals", plate(0.95, 620.0, 17000.0, 110, (0.22, 0.14), &[], 0.40, 0.006, 82));
    put(
        "own-china",
        "China",
        "Cymbals",
        plate(1.7, 240.0, 12500.0, 130, (0.34, 0.24), &[(437.0, 0.16, 0.3), (613.0, 0.13, 0.26)], 0.62, 0.004, 83),
    );
    put(
        "own-ride",
        "Dark Ride",
        "Cymbals",
        plate(2.4, 420.0, 15000.0, 90, (0.95, 0.36), &[(1184.0, 0.20, 0.7), (2917.0, 0.26, 0.4), (4133.0, 0.20, 0.3)], 0.10, 0.020, 84),
    );
    put(
        "own-ride-bell",
        "Ride Bell Gold",
        "Cymbals",
        plate(
            2.0,
            520.0,
            13000.0,
            50,
            (0.60, 0.25),
            &[(811.0, 0.55, 0.75), (1289.0, 0.45, 0.6), (2087.0, 0.40, 0.5), (3371.0, 0.28, 0.35)],
            0.04,
            0.020,
            85,
        ),
    );
    // ---- toms and hands
    put("own-tom-floor", "Floor Tom", "Toms", skin(0.95, 73.0, 0.26, 0.42, 0.30, 5200.0, 101));
    put("own-tom-round", "Round Tom", "Toms", skin(0.88, 85.0, 0.23, 0.41, 0.31, 5400.0, 105));
    put("own-tom-low", "Low Tom", "Toms", skin(0.80, 98.0, 0.21, 0.40, 0.32, 5600.0, 102));
    put("own-tom-mid", "Mid Tom", "Toms", skin(0.68, 131.0, 0.17, 0.38, 0.34, 6200.0, 103));
    put("own-tom-tight", "Tight Tom", "Toms", skin(0.62, 152.0, 0.15, 0.37, 0.35, 6500.0, 106));
    put("own-tom-high", "High Tom", "Toms", skin(0.56, 175.0, 0.14, 0.36, 0.36, 6800.0, 104));
    put("own-conga-low", "Conga Low", "Percussion", skin(0.50, 164.0, 0.115, 0.10, 0.34, 6200.0, 105));
    put("own-conga-mid", "Conga Mid", "Percussion", skin(0.42, 219.0, 0.090, 0.10, 0.44, 7200.0, 106));
    put("own-conga-high", "Conga High", "Percussion", skin(0.20, 293.0, 0.030, 0.08, 0.80, 8400.0, 107));
    put("own-bongo-low", "Bongo Low Dry", "Percussion", skin(0.28, 318.0, 0.052, 0.07, 0.50, 9000.0, 108));
    put("own-bongo-high", "Bongo High Dry", "Percussion", skin(0.22, 431.0, 0.038, 0.06, 0.60, 10000.0, 109));
    // ---- wood and metal
    let bar = |sec, m: &[(f32, f32, f32)], tick: f32, d, seed| {
        let mut x = modes(sec, m, seed);
        add(&mut x, &filt(shape(noise(0.01, seed), |t| (-t / 0.0010).exp()), F::Hp, 1800.0, 0.7), tick);
        room(drive(x, d), 0.03, 0.10, seed + 1)
    };
    put(
        "own-cowbell",
        "Bell Block",
        "Percussion",
        bar(0.34, &[(612.0, 1.0, 0.060), (921.0, 0.85, 0.052), (1843.0, 0.30, 0.030), (2570.0, 0.18, 0.02)], 0.35, 2.4, 121),
    );
    put("own-clave", "Clave Dry", "Percussion", bar(0.16, &[(2217.0, 1.0, 0.016), (4630.0, 0.22, 0.007)], 0.30, 1.2, 122));
    put(
        "own-woodblock",
        "Hollow Block",
        "Percussion",
        bar(0.18, &[(903.0, 1.0, 0.017), (1391.0, 0.50, 0.012), (2760.0, 0.24, 0.007)], 0.35, 1.5, 123),
    );
    put(
        "own-triangle",
        "Silver Triangle",
        "Percussion",
        bar(
            1.8,
            &[(4186.0, 0.5, 0.62), (5531.0, 0.7, 0.50), (7349.0, 0.5, 0.40), (9437.0, 0.35, 0.30), (12011.0, 0.2, 0.2)],
            0.10,
            1.05,
            124,
        ),
    );
    // ---- shakers
    put(
        "own-shaker",
        "Sand Shaker",
        "Percussion",
        grains(0.20, 420, (6900.0, 0.8), 0.0016, |t| (-(t - 0.055f32).powi(2) / 0.0011).exp(), 141),
    );
    put("own-maraca", "Seed Shaker", "Percussion", grains(0.09, 150, (5300.0, 1.0), 0.0020, |t| env(t, 0.004, 0.014), 142));
    put("own-cabasa", "Chain Shaker", "Percussion", grains(0.17, 300, (8200.0, 1.3), 0.0012, |t| env(t, 0.012, 0.034), 143));
    let tamb = {
        let mut l = grains(0.42, 90, (7600.0, 1.0), 0.0045, |t| env(t, 0.002, 0.075), 144);
        let ring: Vec<(f32, f32, f32)> = [4271.0, 5683.0, 6917.0, 8069.0, 9743.0, 11287.0].iter().map(|&f| (f, 0.05, 0.085)).collect();
        for (i, c) in l.iter_mut().enumerate() {
            let g = c.iter().fold(0.0f32, |a, v| a.max(v.abs()));
            c.iter_mut().for_each(|v| *v /= g.max(1e-6));
            add(c, &modes(0.42, &ring, 145 + i as u64), 1.4);
        }
        l
    };
    put("own-tambourine", "Jingle Tambourine", "Percussion", tamb);
    // ---- rises and hits
    put("own-riser", "Slow Riser", "FX", rising(3.6, 161));
    let boom = {
        let mut x = kick(k(2.4, 96.0, 420.0, 31.0, 0.090, 0.10, 0.62, (0.30, 1800.0), 2.2, 0.20, 0.20, 9000.0), 162)[0].clone();
        add(&mut x, &filt(shape(noise(2.4, 163), |t| env(t, 0.003, 0.32)), F::Lp, 1400.0, 0.7), 0.8);
        room(x, 0.42, 0.34, 164)
    };
    put("own-impact", "Deep Impact", "FX", boom);
    // ---- basses, all on C1
    let b = |sec, bend, fall, tail, drive, over, click, top, sway| Bass { sec, bend, fall, tail, drive, over, click, top, sway };
    let mut low = |file, name, audio| v.push(Sound { file, name, group: "808", root: Some(24), audio });
    low("own-808-long", "Long 808", bass(b(2.2, 17.0, 0.018, 0.78, 2.4, (0.14, 0.05), 0.28, 3600.0, 0.0), 181));
    low("own-808-short", "Short 808", bass(b(0.62, 15.0, 0.014, 0.17, 2.3, (0.15, 0.06), 0.32, 4000.0, 0.0), 182));
    low("own-808-clean", "Clean 808", bass(b(1.9, 7.0, 0.012, 0.70, 0.6, (0.00, 0.00), 0.06, 1600.0, 0.0), 183));
    low("own-808-drive", "Driven 808", bass(b(1.8, 21.0, 0.020, 0.66, 5.5, (0.16, 0.07), 0.35, 5200.0, 0.0), 184));
    low("own-808-slide", "Drill 808", bass(b(1.4, 24.0, 0.028, 0.50, 3.2, (0.12, 0.05), 0.40, 4200.0, 0.0), 185));
    low("own-808-sad", "Sad 808", bass(b(2.4, 10.0, 0.030, 0.92, 2.0, (0.09, 0.03), 0.10, 2200.0, 14.0), 186));
    low("own-808-rage", "Rage 808", bass(b(1.6, 26.0, 0.016, 0.62, 11.0, (0.30, 0.16), 0.50, 8200.0, 0.0), 187));
    v
}

/// Ends in silence, peak at -1 dBFS; left and right interleaved.
fn finish(mut p: Pair) -> (Vec<f32>, usize) {
    let len = p[0].len().max(p[1].len());
    p.iter_mut().for_each(|c| c.resize(len, 0.0));
    // a filter's leftover offset would sit under every hit
    for c in p.iter_mut() {
        *c = filt(std::mem::take(c), F::Hp, 18.0, 0.7);
    }
    let peak_of = |p: &Pair| p.iter().flatten().fold(0.0f32, |a, v| a.max(v.abs())).max(1e-9);
    let peak = peak_of(&p);
    // the last part nobody can hear (-66 dB) goes, the rest fades out over its end
    let quiet = peak * 0.0005;
    let end = (0..len).rev().find(|&i| p[0][i].abs().max(p[1][i].abs()) > quiet).map_or(len, |i| (i + n(0.004)).min(len));
    let fade = (end / 5).min(n(0.12)).max(1);
    for c in p.iter_mut() {
        c.truncate(end);
        for (i, v) in c.iter_mut().enumerate() {
            let left = (end - 1 - i) as f32 / fade as f32;
            *v *= if left < 1.0 { left * left * (3.0 - 2.0 * left) } else { 1.0 };
        }
    }
    // after the fade: a riser is loudest where it ends
    let g = 10f32.powf(-1.0 / 20.0) / peak_of(&p);
    p.iter_mut().flatten().for_each(|v| *v *= g);
    (p[0].iter().zip(&p[1]).flat_map(|(a, b)| [*a, *b]).collect(), end)
}

/// Singers (or a pad) holding `notes` for `beats` at `bpm`, made of whole cycles so it loops without a
/// seam. Each note: its key, and its level in each quarter of the loop.
struct Held {
    file: &'static str,
    name: &'static str,
    bpm: f64,
    notes: &'static [(f64, [f32; 4])],
    /// Resonances the harmonics pass through: Hz, width, level.
    formants: &'static [(f64, f64, f64)],
    /// How fast the harmonics fall, and how the brightness breathes over the loop.
    slope: f64,
    breath: f64,
    vibrato: (f64, f64),
}

const HELD: [Held; 2] = [
    Held {
        file: "own-loop-voices-120-dmin",
        name: "Hollow Voices 120 Dm",
        bpm: 120.0,
        notes: &[
            (50.0, [1.0, 1.0, 0.9, 1.0]),
            (57.0, [0.8, 0.8, 0.9, 0.8]),
            (62.0, [0.9, 0.5, 0.9, 0.7]),
            (65.0, [0.0, 0.9, 0.3, 0.9]),
            (69.0, [0.0, 0.0, 0.7, 0.2]),
            (60.0, [0.0, 0.3, 0.0, 0.5]),
        ],
        formants: &[(430.0, 110.0, 1.0), (880.0, 150.0, 0.6), (2600.0, 320.0, 0.22), (3300.0, 400.0, 0.12)],
        slope: 0.7,
        breath: 0.25,
        vibrato: (5.0, 0.0045),
    },
    Held {
        file: "own-loop-pad-110-ebmin",
        name: "Far Shore 110 Ebm",
        bpm: 110.0,
        notes: &[
            (39.0, [1.0, 1.0, 1.0, 1.0]),
            (51.0, [0.8, 0.7, 0.9, 0.7]),
            (58.0, [0.7, 0.8, 0.6, 0.8]),
            (63.0, [0.6, 0.3, 0.7, 0.3]),
            (66.0, [0.0, 0.7, 0.3, 0.6]),
            (70.0, [0.2, 0.0, 0.5, 0.2]),
        ],
        formants: &[(300.0, 700.0, 1.0), (1500.0, 900.0, 0.3)],
        slope: 1.15,
        breath: 0.8,
        vibrato: (0.6, 0.0012),
    },
];

fn held(h: &Held) -> Vec<f32> {
    let secs = 16.0 * 60.0 / h.bpm;
    let frames = (secs * SR as f64).round() as usize;
    let tau = std::f64::consts::TAU;
    let mut out = vec![0f64; frames * 2];
    let mut r = Rng::new(97);
    for &(key, quarters) in h.notes {
        for singer in 0..4 {
            // whole cycles over the loop, each singer a little off
            let hz = 440.0 * 2f64.powf((key - 69.0) / 12.0) * (1.0 + 0.0022 * (singer as f64 - 1.5) + 0.0006 * r.bi() as f64);
            let cycles = (hz * secs).round();
            let (vib, vib_ph) = ((h.vibrato.0 * (0.92 + 0.05 * singer as f64) * secs).round(), r.uni() as f64);
            let (pan, ph0) = (0.5 + 0.42 * (singer as f64 - 1.5) / 1.5, r.uni() as f64);
            let (gl, gr) = ((1.0 - pan).sqrt(), pan.sqrt());
            let harm: Vec<(f64, f64, f64)> = (1..=28)
                .map(|k| (k as f64, k as f64 * hz))
                .take_while(|(_, f)| *f < 6500.0)
                .map(|(k, f)| {
                    let form: f64 = h.formants.iter().map(|&(c, w, g)| g / (1.0 + ((f - c) / w).powi(2))).sum::<f64>() + 0.03;
                    (k, form / k.powf(h.slope), r.uni() as f64)
                })
                .collect();
            for i in 0..frames {
                let t = i as f64 / frames as f64;
                // the level of a note glides from one quarter to the next
                let q = t * 4.0;
                let (a, b) = (quarters[q as usize % 4] as f64, quarters[(q as usize + 1) % 4] as f64);
                let x = ((q.fract() - 0.55) / 0.45).clamp(0.0, 1.0);
                let amp = a + (b - a) * (x * x * (3.0 - 2.0 * x));
                if amp <= 0.0 {
                    continue;
                }
                let ph = cycles * t + ph0 + h.vibrato.1 * cycles / vib.max(1.0) / tau * (tau * (vib * t + vib_ph)).sin();
                let bright = 0.5 - 0.5 * (tau * (t + 0.1 * singer as f64)).cos();
                let mut s = 0.0;
                for &(k, g, p) in &harm {
                    s += g * (1.0 - h.breath * (1.0 - bright) * (k / 8.0).min(1.0)) * (tau * (ph * k + p)).sin();
                }
                out[i * 2] += s * amp * gl;
                out[i * 2 + 1] += s * amp * gr;
            }
        }
    }
    let peak = out.iter().fold(0f64, |a, v| a.max(v.abs()));
    let g = 10f64.powf(-1.0 / 20.0) / peak;
    out.iter().map(|v| (v * g) as f32).collect()
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let dir = Path::new(args.first().expect("the folder to write to"));
    std::fs::create_dir_all(dir).unwrap();
    let (mut rows, mut listen) = (vec![], Vec::<f32>::new());
    for s in all() {
        let (pcm, frames) = finish(s.audio);
        write_flac(&dir.join(format!("{}.flac", s.file)), &pcm, SR as u32, 16, false).unwrap();
        rows.push(serde_json::json!({
            "file": format!("{}.flac", s.file), "name": s.name, "group": s.group, "root": s.root.unwrap_or(60),
            "pitched": s.root.is_some(), "dur": (frames as f64 / SR as f64 * 10_000.0).round() / 10_000.0, "ch": 2,
        }));
        listen.extend(&pcm);
        listen.extend(std::iter::repeat_n(0.0, n(0.16) * 2));
    }
    for h in &HELD {
        let pcm = held(h);
        write_flac(&dir.join(format!("{}.flac", h.file)), &pcm, SR as u32, 16, false).unwrap();
        rows.push(serde_json::json!({
            "file": format!("{}.flac", h.file), "name": h.name, "group": "Loops", "root": 60,
            "pitched": false, "dur": (pcm.len() as f64 / 2.0 / SR as f64 * 10_000.0).round() / 10_000.0, "ch": 2,
        }));
        listen.extend(&pcm);
    }
    std::fs::write(dir.join("table.json"), serde_json::to_string_pretty(&rows).unwrap()).unwrap();
    if let Some(mp3) = args.get(1) {
        write_mp3(Path::new(mp3), &listen, SR as u32, 192, Some("The new drums")).unwrap();
    }
    println!("{} sounds", rows.len());
}
