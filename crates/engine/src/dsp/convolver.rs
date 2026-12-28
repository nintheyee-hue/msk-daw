//! Infinite Convolver: plays the input through a recorded space (an impulse response), with Fruity
//! Convolver's controls. Any sound of the project can be the impulse ([`crate::model::Fx::impulse`]);
//! without one a built-in space plays ([`SPACES`]).
//!
//! Two halves. [`build`] runs **off** the audio thread: it stretches, shapes and equalizes the
//! impulse and turns it into spectra ([`Loaded`]). [`Convolver`] is the audio-thread half: a
//! partitioned convolution without delay (Gardner's layout) that costs the same in every block:
//!
//! - the first [`SMALL`] samples of the impulse are a plain FIR, so the sound comes out at once;
//! - up to 2 × [`LARGE`] samples come from blocks of [`SMALL`];
//! - the rest comes from blocks of [`LARGE`], whose sums are spread over the [`STEPS`] small blocks
//!   of the time they are not needed yet, so no callback carries a spike.
//!
//! The spectra of the input belong to the effect, not to the impulse: a new impulse (a curve
//! dragged in the window) starts with the tail already there, and the two cross-fade over one
//! large block.

use std::sync::{Arc, Weak};

use realfft::num_complex::Complex32;
use realfft::{ComplexToReal, RealFftPlanner, RealToComplex};
use serde::Serialize;

use crate::model::{Fx, FxKind, Id, WarpMaps};
use crate::processor::{FxData, ParamBlock, ProcessCtx, Processor};
use crate::sources::Audio;

/// The small partition, also the length of the direct part.
const SMALL: usize = 128;
/// The large partition.
const LARGE: usize = 1024;
/// Small blocks in a large one.
const STEPS: usize = LARGE / SMALL;
/// Small partitions: the impulse from [`SMALL`] to 2 × [`LARGE`].
const SMALL_PARTS: usize = (2 * LARGE - SMALL) / SMALL;
/// The longest impulse played, seconds.
pub const MAX_SECONDS: f64 = 20.0;
/// The longest predelay, ms (`pre` in the catalog).
pub const MAX_DELAY_MS: f32 = 1000.0;
/// The built-in spaces, in the order of the `space` parameter.
pub const SPACES: &[&str] = &["Room", "Plate", "Hall", "Church"];

/// `Fx::maps.vol[0]`: the impulse's volume over its length. `t` runs over 0..1, 0.5 is unchanged,
/// 0 silent, 1 +12 dB.
pub const CURVE_VOL: usize = 0;
/// `Fx::maps.vol[1]`: the impulse's EQ over 20 Hz..20 kHz (logarithmic), the same scale.
pub const CURVE_EQ: usize = 1;

/// Parameter positions in the catalog.
pub mod idx {
    pub const DRY: usize = 0;
    pub const WET: usize = 1;
    pub const IN_SEP: usize = 2;
    pub const WET_SEP: usize = 3;
    pub const PRE: usize = 4;
}

// ------------------------------------------------------------------ spectra

/// Spectra of `parts` partitions, real and imaginary parts apart (the sums vectorize).
struct Bank {
    bins: usize,
    parts: usize,
    re: Vec<f32>,
    im: Vec<f32>,
}

impl Bank {
    fn new(size: usize, parts: usize) -> Self {
        let bins = size + 1;
        Bank { bins, parts, re: vec![0.0; bins * parts], im: vec![0.0; bins * parts] }
    }
    fn at(&self, k: usize) -> (&[f32], &[f32]) {
        let a = k * self.bins;
        (&self.re[a..a + self.bins], &self.im[a..a + self.bins])
    }
    fn put(&mut self, k: usize, x: &[Complex32]) {
        let a = k * self.bins;
        for ((r, i), x) in self.re[a..a + self.bins].iter_mut().zip(&mut self.im[a..a + self.bins]).zip(x) {
            *r = x.re;
            *i = x.im;
        }
    }
}

/// `acc += x · h`, bin by bin.
#[inline]
fn mac(ar: &mut [f32], ai: &mut [f32], x: (&[f32], &[f32]), h: (&[f32], &[f32])) {
    let n = ar.len();
    let (ai, xr, xi, hr, hi) = (&mut ai[..n], &x.0[..n], &x.1[..n], &h.0[..n], &h.1[..n]);
    for i in 0..n {
        ar[i] += xr[i] * hr[i] - xi[i] * hi[i];
        ai[i] += xr[i] * hi[i] + xi[i] * hr[i];
    }
}

/// The input's spectra, newest at `at`. Only the `have` newest are real: forgetting the past is
/// setting that to 0, whatever the length.
struct Past {
    bank: [Bank; 2],
    parts: usize,
    at: usize,
    have: usize,
}

impl Past {
    fn new(size: usize, parts: usize) -> Self {
        Past { bank: [Bank::new(size, parts), Bank::new(size, parts)], parts, at: 0, have: 0 }
    }
    /// The next slot becomes the newest; the caller writes both channels into it.
    fn turn(&mut self) {
        self.at = (self.at + 1) % self.parts.max(1);
        self.have = (self.have + 1).min(self.parts);
    }
    /// The spectrum `k` blocks before the newest.
    fn back(&self, c: usize, k: usize) -> (&[f32], &[f32]) {
        self.bank[c].at((self.at + self.parts - k) % self.parts)
    }
}

/// One impulse ready to play, with the room its sums need: everything the audio thread touches
/// for it, allocated here.
pub struct Loaded {
    /// The first [`SMALL`] samples, last one first.
    head: [[f32; SMALL]; 2],
    small: [Bank; 2],
    small_used: usize,
    large: [Bank; 2],
    acc: [[Vec<f32>; 2]; 2],
    out_small: [[f32; SMALL]; 2],
    out_large: [Vec<f32>; 2],
    next_large: [Vec<f32>; 2],
    /// Room for the input's spectra, for when the effect's own is too short for this impulse. It
    /// is empty while the impulse plays, and takes away what the next one replaced.
    spare: Option<Past>,
    /// The first impulse keeps what it did not need.
    unused: Option<Past>,
    frames: usize,
}

impl Loaded {
    fn parts(&self) -> usize {
        self.large[0].parts
    }

    /// Splits `h` into its partitions. Off the audio thread.
    fn new(h: &[Vec<f32>; 2]) -> Box<Self> {
        let frames = h[0].len().max(h[1].len());
        let mut plan = RealFftPlanner::<f32>::new();
        let bank = |plan: &mut RealFftPlanner<f32>, size: usize, from: usize, parts: usize, h: &[f32]| {
            let fft = plan.plan_fft_forward(2 * size);
            let (mut t, mut f) = (fft.make_input_vec(), fft.make_output_vec());
            let mut b = Bank::new(size, parts);
            // the inverse transform is not normalized: the scale goes in here, once
            let g = 1.0 / (2 * size) as f32;
            for k in 0..parts {
                t.fill(0.0);
                if let Some(part) = h.get(from + k * size..) {
                    for (t, h) in t[..size].iter_mut().zip(part) {
                        *t = h * g;
                    }
                }
                if fft.process(&mut t, &mut f).is_ok() {
                    b.put(k, &f);
                }
            }
            b
        };
        let mut head = [[0.0; SMALL]; 2];
        for (head, h) in head.iter_mut().zip(h) {
            for (k, x) in h.iter().take(SMALL).enumerate() {
                head[SMALL - 1 - k] = *x;
            }
        }
        let parts = frames.saturating_sub(2 * LARGE).div_ceil(LARGE);
        let zeros = || [vec![0.0; LARGE], vec![0.0; LARGE]];
        Box::new(Loaded {
            head,
            small: [bank(&mut plan, SMALL, SMALL, SMALL_PARTS, &h[0]), bank(&mut plan, SMALL, SMALL, SMALL_PARTS, &h[1])],
            small_used: frames.saturating_sub(SMALL).div_ceil(SMALL).min(SMALL_PARTS),
            large: [bank(&mut plan, LARGE, 2 * LARGE, parts, &h[0]), bank(&mut plan, LARGE, 2 * LARGE, parts, &h[1])],
            acc: std::array::from_fn(|_| std::array::from_fn(|_| vec![0.0; LARGE + 1])),
            out_small: [[0.0; SMALL]; 2],
            out_large: zeros(),
            next_large: zeros(),
            spare: Some(Past::new(LARGE, parts)),
            unused: None,
            frames,
        })
    }

    /// The sums of small step `step`: the small blocks, and this step's share of the large ones.
    fn sums(&mut self, fft: &mut Ffts, near: &Past, far: &Past, step: usize) {
        for c in 0..2 {
            let used = self.small_used.min(near.have);
            if used == 0 {
                self.out_small[c].fill(0.0);
                continue;
            }
            let (mut re, mut im) = ([0f32; SMALL + 1], [0f32; SMALL + 1]);
            for k in 0..used {
                mac(&mut re, &mut im, near.back(c, k), self.small[c].at(k));
            }
            fft.backward(&re, &im, &mut self.out_small[c]);
        }
        let parts = self.parts();
        if parts == 0 {
            return;
        }
        for c in 0..2 {
            let [re, im] = &mut self.acc[c];
            if step == 0 {
                re.fill(0.0);
                im.fill(0.0);
            }
            for k in parts * step / STEPS..(parts * (step + 1) / STEPS).min(far.have) {
                mac(re, im, far.back(c, k), self.large[c].at(k));
            }
            if step == STEPS - 1 {
                fft.backward(re, im, &mut self.next_large[c]);
            }
        }
    }

    fn silence(&mut self) {
        for c in 0..2 {
            self.out_small[c].fill(0.0);
            self.out_large[c].fill(0.0);
            self.next_large[c].fill(0.0);
        }
    }
}

// ------------------------------------------------------------------ the effect

struct Ffts {
    small: Arc<dyn RealToComplex<f32>>,
    small_back: Arc<dyn ComplexToReal<f32>>,
    large: Arc<dyn RealToComplex<f32>>,
    large_back: Arc<dyn ComplexToReal<f32>>,
    time: Vec<f32>,
    freq: Vec<Complex32>,
    scratch: Vec<Complex32>,
}

impl Ffts {
    fn new() -> Self {
        let mut p = RealFftPlanner::<f32>::new();
        let (small, small_back) = (p.plan_fft_forward(2 * SMALL), p.plan_fft_inverse(2 * SMALL));
        let (large, large_back) = (p.plan_fft_forward(2 * LARGE), p.plan_fft_inverse(2 * LARGE));
        let room = [small.get_scratch_len(), small_back.get_scratch_len(), large.get_scratch_len(), large_back.get_scratch_len()];
        Ffts {
            small,
            small_back,
            large,
            large_back,
            time: vec![0.0; 2 * LARGE],
            freq: vec![Complex32::default(); LARGE + 1],
            scratch: vec![Complex32::default(); room.into_iter().max().unwrap_or(0)],
        }
    }

    /// The spectrum of `x` (two partitions long), left in `self.freq`; its length.
    fn forward(&mut self, x: &[f32]) -> usize {
        let n = x.len();
        let fft = if n == 2 * SMALL { &self.small } else { &self.large };
        self.time[..n].copy_from_slice(x);
        let s = fft.get_scratch_len();
        let bins = n / 2 + 1;
        // the lengths are fixed by `new`: this cannot fail
        let _ = fft.process_with_scratch(&mut self.time[..n], &mut self.freq[..bins], &mut self.scratch[..s]);
        bins
    }

    /// The last half of the inverse of a sum (what overlap-save keeps) into `out`.
    fn backward(&mut self, re: &[f32], im: &[f32], out: &mut [f32]) {
        let n = out.len();
        let fft = if n == SMALL { &self.small_back } else { &self.large_back };
        let f = &mut self.freq[..n + 1];
        for ((f, r), i) in f.iter_mut().zip(re).zip(im) {
            *f = Complex32::new(*r, *i);
        }
        // a real signal's first and last bins have no imaginary part; rounding left a trace
        f[0].im = 0.0;
        f[n].im = 0.0;
        let s = fft.get_scratch_len();
        if fft.process_with_scratch(f, &mut self.time[..2 * n], &mut self.scratch[..s]).is_ok() {
            out.copy_from_slice(&self.time[n..2 * n]);
        }
    }
}

/// Where a new impulse is on its way in, counted in large blocks.
#[derive(Clone, Copy, PartialEq)]
enum Turn {
    /// Waiting for a large block to begin.
    Wait,
    /// Its large sums are being made for the first time.
    Warm,
    /// Both play; the new one fades in over this large block.
    Fade,
}

/// Samples over which the predelay moves to a new time.
const DELAY_FADE: usize = 512;

pub struct Convolver {
    sr: f32,
    p: [f32; 5],
    /// Dry, wet, input side, wet side: where the smoothed gains are.
    g: Option<[f32; 4]>,
    fft: Option<Ffts>,
    /// The input: the small block before and the one being filled.
    x: [[f32; 2 * SMALL]; 2],
    big: [Vec<f32>; 2],
    pos: usize,
    step: usize,
    near: Past,
    far: Past,
    /// The longer past a new impulse needs, while it fades in.
    far_next: Option<Past>,
    cur: Option<Box<Loaded>>,
    next: Option<(Box<Loaded>, Turn)>,
    pending: Option<Box<Loaded>>,
    /// Impulses that finished: they go back with the next data that comes in. Two are enough:
    /// each impulse that comes in takes one out.
    spent: [Option<Box<Loaded>>; 2],
    /// Nothing has played since the last reset: a new impulse needs no fade.
    fresh: bool,
    /// Predelay: the wet input, `delay` samples ago (`delay_from` fades out when it moves).
    line: [Vec<f32>; 2],
    line_at: usize,
    line_have: usize,
    delay: usize,
    delay_from: usize,
    delay_fade: usize,
}

impl Default for Convolver {
    fn default() -> Self {
        Convolver {
            sr: 0.0,
            p: [100.0, 50.0, 0.0, 0.0, 0.0],
            g: None,
            fft: None,
            x: [[0.0; 2 * SMALL]; 2],
            big: [Vec::new(), Vec::new()],
            pos: 0,
            step: 0,
            near: Past::new(SMALL, 0),
            far: Past::new(LARGE, 0),
            far_next: None,
            cur: None,
            next: None,
            pending: None,
            spent: [None, None],
            fresh: true,
            line: [Vec::new(), Vec::new()],
            line_at: 0,
            line_have: 0,
            delay: 0,
            delay_from: 0,
            delay_fade: 0,
        }
    }
}

impl Convolver {
    fn gains(&self) -> [f32; 4] {
        // like FL's knobs: −100 (left) is twice the side signal, 100 (right) is mono
        let side = |v: f32| (1.0 - v / 100.0).clamp(0.0, 2.0);
        [
            (self.p[idx::DRY] / 100.0).clamp(0.0, 1.0),
            (self.p[idx::WET] / 100.0).clamp(0.0, 1.0),
            side(self.p[idx::IN_SEP]),
            side(self.p[idx::WET_SEP]),
        ]
    }

    fn delay_wanted(&self) -> usize {
        ((self.p[idx::PRE] / 1000.0 * self.sr).round().max(0.0) as usize).min(self.line[0].len().saturating_sub(1))
    }

    /// `new` becomes the impulse that plays; the old one waits in `spent`.
    fn adopt(&mut self, mut new: Box<Loaded>) {
        // the past that is not needed any more leaves with the old impulse (the first one keeps
        // it): nothing is freed here
        let out = match self.far_next.take() {
            Some(p) => Some(std::mem::replace(&mut self.far, p)),
            None if new.parts() > self.far.parts => new.spare.take().map(|p| std::mem::replace(&mut self.far, p)),
            None => new.spare.take(),
        };
        let mut old = self.cur.replace(new);
        match (old.as_mut(), self.cur.as_mut()) {
            (Some(o), _) => o.spare = out,
            (None, Some(c)) => c.unused = out,
            _ => {}
        }
        if old.is_some() {
            if let Some(slot) = self.spent.iter_mut().find(|s| s.is_none()) {
                *slot = old;
            } else {
                debug_assert!(false, "an impulse left without a slot");
                std::mem::forget(old);
            }
        }
    }

    /// A small block of input is complete: its spectra, and the sums the next one needs.
    fn block(&mut self) {
        let Some(fft) = self.fft.as_mut() else { return };
        self.near.turn();
        for c in 0..2 {
            let n = fft.forward(&self.x[c]);
            let at = self.near.at;
            self.near.bank[c].put(at, &fft.freq[..n]);
            let (a, b) = self.x[c].split_at_mut(SMALL);
            self.big[c][LARGE + self.step * SMALL..][..SMALL].copy_from_slice(b);
            a.copy_from_slice(b);
        }
        self.step += 1;
        if self.step == STEPS {
            self.step = 0;
            match self.next.take() {
                Some((mut n, Turn::Wait)) => {
                    if n.parts() > self.far.parts {
                        self.far_next = n.spare.take();
                    }
                    self.next = Some((n, Turn::Warm));
                }
                Some((n, Turn::Warm)) => self.next = Some((n, Turn::Fade)),
                Some((n, Turn::Fade)) => {
                    self.adopt(n);
                    self.next = self.pending.take().map(|p| (p, Turn::Wait));
                }
                None => {}
            }
            let Some(fft) = self.fft.as_mut() else { return };
            let mut pasts = [Some(&mut self.far), self.far_next.as_mut()];
            for p in pasts.iter_mut().flatten() {
                p.turn();
            }
            for c in 0..2 {
                if pasts.iter().flatten().any(|p| p.parts > 0) {
                    let n = fft.forward(&self.big[c]);
                    for p in pasts.iter_mut().flatten().filter(|p| p.parts > 0) {
                        let at = p.at;
                        p.bank[c].put(at, &fft.freq[..n]);
                    }
                }
                self.big[c].copy_within(LARGE.., 0);
            }
            for v in [self.cur.as_mut(), self.next.as_mut().map(|n| &mut n.0)].into_iter().flatten() {
                std::mem::swap(&mut v.out_large, &mut v.next_large);
            }
        }
        let Some(fft) = self.fft.as_mut() else { return };
        if let Some(v) = self.cur.as_mut() {
            v.sums(fft, &self.near, &self.far, self.step);
        }
        if let Some((v, _)) = self.next.as_mut().filter(|n| n.1 != Turn::Wait) {
            v.sums(fft, &self.near, self.far_next.as_ref().unwrap_or(&self.far), self.step);
        }
    }

    /// The wet sound of sample `i` of the small block (`self.x` holds it already).
    #[inline]
    fn wet(&self, i: usize) -> [f32; 2] {
        let voice = |v: &Loaded| -> [f32; 2] {
            std::array::from_fn(|c| {
                let x = &self.x[c][i + 1..i + 1 + SMALL];
                let mut s = [0f32; 8];
                for (x, h) in x.as_chunks::<8>().0.iter().zip(v.head[c].as_chunks::<8>().0) {
                    for k in 0..8 {
                        s[k] += x[k] * h[k];
                    }
                }
                s.iter().sum::<f32>() + v.out_small[c][i] + v.out_large[c][self.step * SMALL + i]
            })
        };
        let a = self.cur.as_deref().map_or([0.0; 2], voice);
        match &self.next {
            Some((n, Turn::Fade)) => {
                let b = voice(n);
                let g = (self.step * SMALL + i + 1) as f32 / LARGE as f32;
                [a[0] + (b[0] - a[0]) * g, a[1] + (b[1] - a[1]) * g]
            }
            _ => a,
        }
    }

    /// The wet input `v`, delayed by the predelay.
    #[inline]
    fn delayed(&mut self, v: [f32; 2]) -> [f32; 2] {
        let n = self.line[0].len();
        self.line_at = (self.line_at + 1) % n;
        self.line_have = (self.line_have + 1).min(n);
        for c in 0..2 {
            self.line[c][self.line_at] = v[c];
        }
        let (at, have, line) = (self.line_at, self.line_have, &self.line);
        let read = |d: usize| if d < have { [line[0][(at + n - d) % n], line[1][(at + n - d) % n]] } else { [0.0; 2] };
        let new = read(self.delay);
        if self.delay_fade == 0 {
            return new;
        }
        let old = read(self.delay_from);
        let g = self.delay_fade as f32 / DELAY_FADE as f32;
        self.delay_fade -= 1;
        [new[0] + (old[0] - new[0]) * g, new[1] + (old[1] - new[1]) * g]
    }
}

impl Processor for Convolver {
    fn prepare(&mut self, sr: f32, _max: usize) {
        self.sr = sr;
        self.fft = Some(Ffts::new());
        self.big = [vec![0.0; 2 * LARGE], vec![0.0; 2 * LARGE]];
        self.near = Past::new(SMALL, SMALL_PARTS);
        let n = (MAX_DELAY_MS / 1000.0 * sr).ceil() as usize + 1;
        self.line = [vec![0.0; n], vec![0.0; n]];
        self.reset();
    }

    fn set_params(&mut self, p: &ParamBlock) {
        self.p = std::array::from_fn(|i| p.values[i]);
    }

    fn swap_data(&mut self, data: FxData) -> Option<FxData> {
        let new = match data.downcast::<Loaded>() {
            Ok(n) => n,
            Err(d) => return Some(d),
        };
        if self.fresh && self.next.is_none() {
            self.adopt(new);
        } else if self.next.is_none() {
            self.next = Some((new, Turn::Wait));
        } else if let Some(old) = self.pending.replace(new) {
            return Some(old);
        }
        self.spent.iter_mut().find_map(Option::take).map(|b| b as FxData)
    }

    fn process(&mut self, l: &mut [f32], r: &mut [f32], _ctx: &ProcessCtx) {
        if self.sr <= 0.0 || self.fft.is_none() {
            return;
        }
        let to = self.gains();
        let mut g = self.g.unwrap_or(to);
        let k = 1.0 - (-1.0 / (0.005 * self.sr)).exp();
        let want = self.delay_wanted();
        if self.fresh {
            self.delay = want;
            self.delay_fade = 0;
        }
        self.fresh = false;
        for (l, r) in l.iter_mut().zip(r.iter_mut()) {
            for (g, to) in g.iter_mut().zip(to) {
                *g += (to - *g) * k;
            }
            if self.delay_fade == 0 && self.delay != want {
                self.delay_from = self.delay;
                self.delay = want;
                self.delay_fade = DELAY_FADE;
            }
            let (m, s) = ((*l + *r) * 0.5, (*l - *r) * 0.5 * g[2]);
            let x = self.delayed([m + s, m - s]);
            let i = self.pos;
            self.x[0][SMALL + i] = x[0];
            self.x[1][SMALL + i] = x[1];
            let w = self.wet(i);
            let (m, s) = ((w[0] + w[1]) * 0.5, (w[0] - w[1]) * 0.5 * g[3]);
            *l = *l * g[0] + (m + s) * g[1];
            *r = *r * g[0] + (m - s) * g[1];
            self.pos += 1;
            if self.pos == SMALL {
                self.pos = 0;
                self.block();
            }
        }
        self.g = Some(g);
    }

    fn reset(&mut self) {
        if let Some((n, _)) = self.next.take() {
            self.adopt(n);
        }
        if let Some(n) = self.pending.take() {
            self.adopt(n);
        }
        if let Some(c) = self.cur.as_mut() {
            c.silence();
        }
        self.near.have = 0;
        self.far.have = 0;
        self.x = [[0.0; 2 * SMALL]; 2];
        for b in &mut self.big {
            b.fill(0.0);
        }
        self.pos = 0;
        self.step = 0;
        self.g = None;
        self.fresh = true;
        self.line_have = 0;
        self.delay_fade = 0;
    }

    fn tail_samples(&self) -> Option<usize> {
        let long = |v: Option<&Loaded>| v.map_or(0, |v| v.frames);
        let frames = long(self.cur.as_deref()).max(long(self.next.as_ref().map(|n| &*n.0))).max(long(self.pending.as_deref()));
        Some(frames + self.delay_wanted() + 2 * LARGE)
    }
}

// ------------------------------------------------------------------ making the impulse

/// Everything the impulse is made from; a new one is built when this changes.
#[derive(Clone)]
pub struct Key {
    /// The sound (its identity, not its content: a relinked file is another one).
    audio: Option<Weak<Audio>>,
    /// The built-in space, without a sound.
    space: usize,
    /// Length, percent.
    len: f32,
    /// Self-convolution and EQ amount, 0..1.
    twice: f32,
    eq: f32,
    norm: bool,
    curves: Option<WarpMaps>,
    sr: u32,
}

impl Key {
    /// Whether this impulse was made for that sample rate.
    pub fn is_for(&self, sr: f32) -> bool {
        self.sr == sr as u32
    }
}

impl PartialEq for Key {
    fn eq(&self, o: &Self) -> bool {
        let same = match (&self.audio, &o.audio) {
            (Some(a), Some(b)) => a.ptr_eq(b),
            (None, None) => self.space == o.space,
            _ => false,
        };
        same && (self.len, self.twice, self.eq, self.norm, self.sr) == (o.len, o.twice, o.eq, o.norm, o.sr) && self.curves == o.curves
    }
}

/// One impulse to make ([`build`]).
pub struct Job {
    pub fx: Id,
    pub key: Key,
    audio: Option<Arc<Audio>>,
}

/// What `f` (an Infinite Convolver) should play, or nothing while its sound is not loaded.
/// `audio`: the loaded sound of a source id.
pub fn job(f: &Fx, sr: f32, audio: impl Fn(Id) -> Option<Arc<Audio>>) -> Option<Job> {
    if f.kind != FxKind::Iconv {
        return None;
    }
    let audio = match f.impulse {
        Some(id) => Some(audio(id)?),
        None => None,
    };
    let v = |id: &str| {
        let def = crate::catalog::params(f.kind).iter().find(|d| d.id == id).map_or(0.0, |d| d.def);
        f.params.get(id).copied().unwrap_or(def) as f32
    };
    let key = Key {
        audio: audio.as_ref().map(Arc::downgrade),
        space: (v("space").round().max(0.0) as usize).min(SPACES.len() - 1),
        len: v("len"),
        twice: (v("self") / 100.0).clamp(0.0, 1.0),
        eq: (v("eqamt") / 100.0).clamp(0.0, 1.0),
        norm: v("norm") >= 0.5,
        curves: f.maps.clone(),
        sr: sr as u32,
    };
    Some(Job { fx: f.id, key, audio })
}

/// The impulse as it plays, for the effect's window.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImpulseView {
    pub seconds: f64,
    /// The sound before the volume curve: the peak of each of [`VIEW_COLS`] equal parts, 0..1 (1 = the loudest).
    pub peaks: Vec<f32>,
    /// The spectrum as it plays, dB, at [`VIEW_BINS`] frequencies from 20 Hz to 20 kHz (0 = the loudest).
    pub spectrum: Vec<f32>,
}
const VIEW_COLS: usize = 480;
const VIEW_BINS: usize = 160;

/// A curve's gain at `u` (0..1): (2v)², so the middle changes nothing, the top is +12 dB and the
/// bottom silence, FL's scale.
fn curve_gain(curves: &Option<WarpMaps>, slot: usize, u: f64) -> f32 {
    let v = curves.as_ref().and_then(|m| m.vol.get(slot)).filter(|s| !s.points.is_empty()).map_or(0.5, |s| s.value_at(u, 0.0));
    (2.0 * v.clamp(0.0, 1.0)).powi(2)
}

fn is_flat(curves: &Option<WarpMaps>, slot: usize) -> bool {
    curves.as_ref().and_then(|m| m.vol.get(slot)).is_none_or(|s| s.points.iter().all(|p| (p.v - 0.5).abs() < 1e-6))
}

/// Makes the impulse of `j` ready to play. Off the audio thread; tens of milliseconds for a few
/// seconds of sound.
pub fn build(j: &Job) -> (Box<Loaded>, ImpulseView) {
    let (h, view) = shape(j);
    (Loaded::new(&h), view)
}

/// The impulse itself, both channels.
fn shape(j: &Job) -> ([Vec<f32>; 2], ImpulseView) {
    let k = &j.key;
    let sr = f64::from(k.sr.max(1));
    let room = (MAX_SECONDS * sr) as usize;
    let len = f64::from(k.len.clamp(25.0, 400.0)) / 100.0;
    let mut h: [Vec<f32>; 2] = match &j.audio {
        Some(a) => {
            let step = f64::from(a.sr) / sr / len;
            let c = a.content();
            std::array::from_fn(|ch| {
                let x: Vec<f32> = c.as_chunks::<2>().0.iter().map(|f| if f[ch].is_finite() { f[ch] } else { 0.0 }).collect();
                resample(&x, step, room)
            })
        }
        None => {
            let s = space(k.space, sr);
            if (len - 1.0).abs() < 1e-6 {
                s
            } else {
                s.map(|x| resample(&x, 1.0 / len, room))
            }
        }
    };
    let n = h[0].len();
    let mut view = ImpulseView { seconds: n as f64 / sr, ..Default::default() };
    if n == 0 {
        return (h, view);
    }
    view.peaks = (0..VIEW_COLS)
        .map(|c| {
            let (a, b) = (c * n / VIEW_COLS, ((c + 1) * n / VIEW_COLS).max(c * n / VIEW_COLS + 1).min(n));
            h.iter().flat_map(|h| &h[a.min(b)..b]).fold(0f32, |m, x| m.max(x.abs()))
        })
        .collect();
    let top = view.peaks.iter().copied().fold(0f32, f32::max);
    if top > 0.0 {
        view.peaks.iter_mut().for_each(|p| *p /= top);
    }
    if !is_flat(&k.curves, CURVE_VOL) {
        for h in &mut h {
            for (block, x) in h.chunks_mut(16).enumerate() {
                let at = |i: usize| curve_gain(&k.curves, CURVE_VOL, i as f64 / n as f64);
                let (a, b) = (at(block * 16), at((block + 1) * 16));
                for (i, x) in x.iter_mut().enumerate() {
                    *x *= a + (b - a) * i as f32 / 16.0;
                }
            }
        }
    }
    // the rest happens on the spectrum
    let eq = (k.eq > 0.0 && !is_flat(&k.curves, CURVE_EQ)).then(|| eq_kernel(&k.curves, k.eq, sr));
    let long = if k.twice > 0.0 { 2 * n } else { n };
    let out = (long + eq.as_ref().map_or(0, Vec::len)).min(room);
    let size = (long + eq.as_ref().map_or(0, Vec::len)).next_power_of_two().max(4096);
    let mut plan = RealFftPlanner::<f32>::new();
    let (fft, back) = (plan.plan_fft_forward(size), plan.plan_fft_inverse(size));
    let spectrum = |x: &[f32]| {
        let mut t = vec![0f32; size];
        t[..x.len()].copy_from_slice(x);
        let mut f = fft.make_output_vec();
        let _ = fft.process(&mut t, &mut f);
        f
    };
    let mut s = [spectrum(&h[0]), spectrum(&h[1])];
    drop(h);
    let level = |s: &[Vec<Complex32>; 2]| loudness(s, size, sr);
    if k.twice > 0.0 {
        let once = level(&s);
        let mut t: [Vec<Complex32>; 2] = std::array::from_fn(|c| s[c].iter().map(|x| x * x).collect());
        let g = once / level(&t).max(1e-20);
        for c in 0..2 {
            for (s, t) in s[c].iter_mut().zip(&mut t[c]) {
                *s = *s * (1.0 - k.twice) + *t * (g * k.twice);
            }
        }
    }
    let mut g = 1.0 / size as f32;
    if k.norm {
        let now = level(&s);
        if now > 1e-12 {
            g /= now;
        }
    }
    let kernel = eq.map(|e| spectrum(&e));
    for s in &mut s {
        for (i, x) in s.iter_mut().enumerate() {
            *x *= g;
            if let Some(k) = &kernel {
                *x *= k[i];
            }
        }
    }
    view.spectrum = picture(&s, size, sr);
    let mut h: [Vec<f32>; 2] = s.map(|mut s| {
        let mut t = back.make_output_vec();
        let last = s.len() - 1;
        s[0].im = 0.0;
        s[last].im = 0.0;
        let _ = back.process(&mut s, &mut t);
        t.truncate(out);
        t
    });
    // what nobody hears costs nothing: the end below −110 dB of the peak
    let peak = h.iter().flatten().fold(0f32, |m, x| m.max(x.abs()));
    let end = h.iter().map(|h| h.iter().rposition(|x| x.abs() > peak * 3e-6).map_or(0, |i| i + 1)).max().unwrap_or(0).max(1);
    for h in &mut h {
        h.truncate(end);
    }
    (h, view)
}

/// How loud music gets through this spectrum: its mean power over the octaves from 40 Hz to
/// 12 kHz (pink noise is as loud in every octave), as a gain.
fn loudness(s: &[Vec<Complex32>; 2], size: usize, sr: f64) -> f32 {
    let hz = sr / size as f64;
    let (a, b) = ((40.0 / hz).ceil().max(1.0) as usize, ((12_000.0 / hz) as usize).min(s[0].len() - 1));
    let (mut sum, mut w) = (0f64, 0f64);
    for i in a..=b.max(a) {
        let g = 1.0 / i as f64;
        w += g;
        sum += g * s.iter().map(|s| s.get(i).map_or(0.0, |x| f64::from(x.norm_sqr()))).sum::<f64>() / 2.0;
    }
    (sum / w.max(1e-30)).sqrt() as f32
}

fn picture(s: &[Vec<Complex32>; 2], size: usize, sr: f64) -> Vec<f32> {
    let hz = sr / size as f64;
    let edge = |i: f64| 20.0 * 1000f64.powf(i / VIEW_BINS as f64) / hz;
    let mut v: Vec<f32> = (0..VIEW_BINS)
        .map(|i| {
            let (a, b) = (edge(i as f64) as usize, edge(i as f64 + 1.0) as usize);
            let (a, b) = (a.min(s[0].len() - 1), b.max(a + 1).min(s[0].len()));
            let p: f32 = s.iter().flat_map(|s| &s[a..b.max(a + 1).min(s.len())]).map(|x| x.norm_sqr()).sum();
            10.0 * (p / (2 * (b - a).max(1)) as f32).max(1e-20).log10()
        })
        .collect();
    let top = v.iter().copied().fold(f32::MIN, f32::max);
    v.iter_mut().for_each(|x| *x = (*x - top).max(-90.0));
    v
}

/// The EQ curve as a short minimum-phase filter: it colours the impulse without smearing
/// anything in front of it.
fn eq_kernel(curves: &Option<WarpMaps>, amount: f32, sr: f64) -> Vec<f32> {
    const N: usize = 16_384;
    let mut plan = RealFftPlanner::<f32>::new();
    let (fft, back) = (plan.plan_fft_forward(N), plan.plan_fft_inverse(N));
    // log magnitude → cepstrum → folded onto positive time → back: the minimum-phase spectrum
    let mut f: Vec<Complex32> = (0..=N / 2)
        .map(|i| {
            let hz = (i as f64 * sr / N as f64).clamp(20.0, 20_000.0);
            let g = curve_gain(curves, CURVE_EQ, (hz / 20.0).ln() / 1000f64.ln());
            Complex32::new((1.0 + amount * (g - 1.0)).max(1e-4).ln(), 0.0)
        })
        .collect();
    let mut t = back.make_output_vec();
    let _ = back.process(&mut f, &mut t);
    for (i, x) in t.iter_mut().enumerate() {
        *x *= match i {
            0 => 1.0,
            i if i == N / 2 => 1.0,
            i if i < N / 2 => 2.0,
            _ => 0.0,
        } / N as f32;
    }
    let _ = fft.process(&mut t, &mut f);
    for x in &mut f {
        *x = Complex32::from_polar(x.re.exp() / N as f32, x.im);
    }
    f[0].im = 0.0;
    f[N / 2].im = 0.0;
    let _ = back.process(&mut f, &mut t);
    t.truncate(N / 2);
    let fade = N / 8;
    for (i, x) in t[N / 2 - fade..].iter_mut().enumerate() {
        *x *= 1.0 - i as f32 / fade as f32;
    }
    t
}

/// `x` read every `step` samples through a windowed sinc that also keeps out what the new rate
/// cannot hold; at most `room` samples.
fn resample(x: &[f32], step: f64, room: usize) -> Vec<f32> {
    if (step - 1.0).abs() < 1e-9 {
        return x[..x.len().min(room)].to_vec();
    }
    const SIDE: f64 = 24.0;
    const FINE: usize = 256;
    let cut = (1.0 / step).min(1.0) * 0.97;
    let half = SIDE / cut;
    let table: Vec<f32> = (0..=(SIDE as usize + 1) * FINE)
        .map(|i| {
            let u = i as f64 / FINE as f64;
            let sinc = if i == 0 { 1.0 } else { (std::f64::consts::PI * u).sin() / (std::f64::consts::PI * u) };
            let w = std::f64::consts::PI * (u / SIDE).min(1.0);
            (sinc * (0.42 + 0.5 * w.cos() + 0.08 * (2.0 * w).cos()) * cut) as f32
        })
        .collect();
    let n = ((x.len() as f64 / step).ceil() as usize).min(room);
    (0..n)
        .map(|i| {
            let at = i as f64 * step;
            let (a, b) = ((at - half).ceil().max(0.0) as usize, ((at + half).floor().max(0.0) as usize + 1).min(x.len()));
            let mut s = 0f32;
            for (j, x) in x.iter().enumerate().take(b).skip(a) {
                let u = (j as f64 - at).abs() * cut * FINE as f64;
                let k = u as usize;
                let f = (u - k as f64) as f32;
                s += x * (table[k] + (table[k + 1] - table[k]) * f);
            }
            s
        })
        .collect()
}

/// A built-in space: early reflections, then noise that gets darker as it dies away. The same
/// every time.
fn space(k: usize, sr: f64) -> [Vec<f32>; 2] {
    /// Decay to −60 dB (s), build-up (s), brightness at the start and the end (Hz), low cut (Hz),
    /// first reflections: how many, over which time (s) and how loud.
    struct S {
        rt: f64,
        rise: f64,
        bright: (f64, f64),
        low: f64,
        early: (usize, f64, f64),
    }
    let s = match k {
        0 => S { rt: 0.45, rise: 0.004, bright: (9_000.0, 3_500.0), low: 140.0, early: (14, 0.030, 1.0) },
        1 => S { rt: 1.7, rise: 0.001, bright: (14_000.0, 5_500.0), low: 180.0, early: (0, 0.0, 0.0) },
        2 => S { rt: 2.4, rise: 0.030, bright: (9_500.0, 2_600.0), low: 110.0, early: (18, 0.080, 0.8) },
        _ => S { rt: 5.0, rise: 0.070, bright: (7_500.0, 1_700.0), low: 100.0, early: (16, 0.130, 0.6) },
    };
    let n = (s.rt * 1.15 * sr) as usize;
    let mut seed = 0x9e37_79b9_7f4a_7c15u64 ^ ((k as u64 + 1) * 0x1234_5678_9abc);
    let mut rnd = move || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        (seed >> 11) as f64 / (1u64 << 53) as f64 * 2.0 - 1.0
    };
    let fall = 1000f64.ln() / s.rt;
    std::array::from_fn(|_| {
        let mut h = vec![0f32; n];
        for e in 0..s.early.0 {
            let u = (e as f64 + 0.5 + 0.45 * rnd()) / s.early.0 as f64;
            let at = ((0.0012 + u * s.early.1) * sr) as usize;
            if let Some(x) = h.get_mut(at) {
                *x += ((if rnd() < 0.0 { -1.0 } else { 1.0 }) * s.early.2 * (1.0 - 0.75 * u)) as f32 * (sr / 48_000.0).sqrt() as f32;
            }
        }
        let (mut a, mut b, mut c) = (0f64, 0f64, 0f64);
        let hp = 1.0 - (-2.0 * std::f64::consts::PI * s.low / sr).exp();
        for (i, h) in h.iter_mut().enumerate() {
            let t = i as f64 / sr;
            let env = (-fall * t).exp() * (1.0 - (-t / s.rise).exp());
            let hz = s.bright.1 + (s.bright.0 - s.bright.1) * (-3.0 * t / s.rt).exp();
            let lp = 1.0 - (-2.0 * std::f64::consts::PI * hz / sr).exp();
            a += (rnd() * env * 0.35 + f64::from(*h) - a) * lp;
            b += (a - b) * lp;
            c += (b - c) * hp;
            *h = (b - c) as f32;
        }
        let fade = n / 10;
        for (i, x) in h[n - fade..].iter_mut().enumerate() {
            *x *= 1.0 - i as f32 / fade as f32;
        }
        h
    })
}

#[cfg(test)]
#[path = "convolver_tests.rs"]
mod tests;
