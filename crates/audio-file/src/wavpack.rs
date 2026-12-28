//! WavPack (`.wv`): the packed format FL Studio ships its drum kits, instrument samples and
//! reverb impulses in.
//!
//! The block layout, the entropy coder and the decorrelation passes follow WavPack 4/5 as its author
//! David Bryant published them (BSD licence, see `THIRD_PARTY_NOTICES.md`). Decoded here: PCM of 8 to
//! 32 bits and 32-bit float, lossless and hybrid, mono and stereo; of a multichannel file the front
//! pair. DSD is refused. Every block carries a checksum of what it decodes to, and a block that does
//! not match is an error, not noise.
//!
//! A `.wv` made in hybrid mode with a separate `.wvc` correction file plays its (lossy) main part.

use std::io::Read;

const MONO: u32 = 4;
const HYBRID: u32 = 8;
const JOINT_STEREO: u32 = 0x10;
const FLOAT_DATA: u32 = 0x80;
const INT32_DATA: u32 = 0x100;
const HYBRID_BITRATE: u32 = 0x200;
const HYBRID_BALANCE: u32 = 0x400;
const INITIAL_BLOCK: u32 = 0x800;
const FALSE_STEREO: u32 = 0x4000_0000;
const DSD: u32 = 0x8000_0000;
const RATES: [u32; 15] = [6000, 8000, 9600, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000, 64000, 88200, 96000, 192_000];

/// More than any encoder writes in one block (it stops at a quarter of a second or 131 072 samples),
/// and small enough that a damaged header cannot ask for gigabytes.
const MAX_BLOCK_BYTES: usize = 32 << 20;
const MAX_BLOCK_FRAMES: usize = 1 << 21;
/// How far into the file the first block may be (a tag in front of it).
const MAX_LEAD: usize = 1 << 20;

/// One decoded block: interleaved stereo.
pub(crate) struct Block {
    pub rate: u32,
    pub total_frames: Option<u64>,
    pub data: Vec<f32>,
}

/// Whether `head` (a file's first bytes) starts a WavPack file.
pub(crate) fn is_wavpack(head: &[u8]) -> bool {
    head.starts_with(b"wvpk")
}

pub(crate) struct Reader<R> {
    src: R,
    started: bool,
}

impl<R: Read> Reader<R> {
    pub fn new(src: R) -> Self {
        Self { src, started: false }
    }

    /// The next block that has audio, `None` at the end (or at a tag behind the audio).
    pub fn next_block(&mut self) -> Result<Option<Block>, String> {
        loop {
            let mut head = [0_u8; 32];
            if !self.fill(&mut head)? {
                return Ok(None);
            }
            if !is_wavpack(&head) && !self.resync(&mut head)? {
                return if self.started { Ok(None) } else { Err("no WavPack block".into()) };
            }
            let word = |at: usize| u32::from_le_bytes([head[at], head[at + 1], head[at + 2], head[at + 3]]);
            let size = word(4) as usize;
            if !(24..=MAX_BLOCK_BYTES).contains(&size) {
                return Err("a damaged WavPack block".into());
            }
            let mut body = vec![0_u8; size - 24];
            if !self.fill(&mut body)? {
                return Err("the file ends in the middle of a block".into());
            }
            let version = u16::from_le_bytes([head[8], head[9]]);
            if !(0x402..=0x410).contains(&version) {
                return Err(format!("WavPack version {version:#x} is not supported"));
            }
            self.started = true;
            let (frames, flags) = (word(20) as usize, word(24));
            // no audio (a header kept in a block of its own), or a further channel pair of a surround file
            if frames == 0 || flags & INITIAL_BLOCK == 0 {
                continue;
            }
            if frames > MAX_BLOCK_FRAMES {
                return Err("a damaged WavPack block".into());
            }
            if flags & DSD != 0 {
                return Err("DSD audio is not supported".into());
            }
            let total = (word(12) != u32::MAX).then(|| u64::from(word(12)) + (u64::from(head[11]) << 32));
            return Unpack::new(version, flags, &body)?
                .run(frames, word(28))
                .map(|(rate, data)| Some(Block { rate, total_frames: total, data }));
        }
    }

    /// Fills `buf`; false when the file ends first.
    fn fill(&mut self, buf: &mut [u8]) -> Result<bool, String> {
        match self.src.read_exact(buf) {
            Ok(()) => Ok(true),
            Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => Ok(false),
            Err(e) => Err(e.to_string()),
        }
    }

    /// Before the first block: past whatever a tagger put in front of it.
    fn resync(&mut self, head: &mut [u8; 32]) -> Result<bool, String> {
        if self.started {
            return Ok(false);
        }
        for _ in 0..MAX_LEAD {
            head.copy_within(1.., 0);
            if !self.fill(&mut head[31..])? {
                return Ok(false);
            }
            if is_wavpack(head) {
                return Ok(true);
            }
        }
        Ok(false)
    }
}

/// A bit stream, least significant bit first.
#[derive(Clone, Copy)]
struct Bits<'a> {
    data: &'a [u8],
    at: usize,
}

impl<'a> Bits<'a> {
    fn new(data: &'a [u8]) -> Self {
        Self { data, at: 0 }
    }
    /// The next bit; past the end it is 1, which the coder reads as the end of the data.
    #[inline]
    fn bit(&mut self) -> bool {
        let b = self.data.get(self.at >> 3).is_none_or(|b| b >> (self.at & 7) & 1 != 0);
        self.at += 1;
        b
    }
    fn take(&mut self, n: u32) -> u32 {
        (0..n).fold(0, |v, i| v | u32::from(self.bit()) << i)
    }
    /// The length of a run of ones, at most `max`, with the zero that ends it.
    #[inline]
    fn ones(&mut self, max: u32) -> u32 {
        let mut n = 0;
        while n < max && self.bit() {
            n += 1;
        }
        n
    }
    /// A number written as its bit length in ones and then its bits.
    fn long_count(&mut self) -> Option<u32> {
        let n = self.ones(33);
        match n {
            33 => None,
            0 | 1 => Some(n),
            _ => Some(self.take(n - 1) | 1_u32.checked_shl(n - 1).unwrap_or(0)),
        }
    }
    /// A value in `0..=max`, in as few bits as its range allows.
    fn code(&mut self, max: u32) -> u32 {
        if max < 2 {
            return if max == 1 { u32::from(self.bit()) } else { 0 };
        }
        let bits = 32 - max.leading_zeros();
        let extras = (1_u64 << bits) as u32 - 1 - max;
        let code = self.take(bits - 1);
        if code >= extras {
            (code << 1).wrapping_sub(extras) + u32::from(self.bit())
        } else {
            code
        }
    }
}

/// 2^(i/256) and log2(1 + i/256), as 8-bit fractions.
struct Tables {
    exp: [u8; 256],
    log: [u8; 256],
}

fn tables() -> &'static Tables {
    static T: std::sync::OnceLock<Tables> = std::sync::OnceLock::new();
    T.get_or_init(|| Tables {
        exp: std::array::from_fn(|i| (((i as f64 / 256.0).exp2() - 1.0) * 256.0).round().min(255.0) as u8),
        log: std::array::from_fn(|i| ((1.0 + i as f64 / 256.0).log2() * 256.0).round().min(255.0) as u8),
    })
}

/// A signed 8.8 fixed-point log back to its value.
fn exp2s(log: i32) -> i32 {
    if log < 0 {
        return exp2s(-log).wrapping_neg();
    }
    let v = i32::from(tables().exp[(log & 0xff) as usize]) | 0x100;
    let e = log >> 8;
    if e <= 9 {
        v >> (9 - e)
    } else {
        v.wrapping_shl((e - 9) as u32 & 31)
    }
}

fn log2(v: u32) -> i32 {
    let v = v.wrapping_add(v >> 9);
    let bits = 32 - v.leading_zeros();
    let frac = if bits <= 9 { v << (9 - bits) } else { v >> (bits - 9) };
    ((bits << 8) + u32::from(tables().log[(frac & 0xff) as usize])) as i32
}

fn weight(w: i32, v: i32) -> i32 {
    ((i64::from(w) * i64::from(v) + 512) >> 10) as i32
}
fn adapt(w: &mut i32, delta: i32, src: i32, res: i32) {
    if src != 0 && res != 0 {
        *w += if (src ^ res) < 0 { -delta } else { delta };
    }
}
fn adapt_clip(w: &mut i32, delta: i32, src: i32, res: i32) {
    adapt(w, delta, src, res);
    *w = (*w).clamp(-1024, 1024);
}

#[derive(Clone, Copy, Default)]
struct Pass {
    term: i32,
    delta: i32,
    w: [i32; 2],
    s: [[i32; 8]; 2],
}

#[derive(Clone, Copy, Default)]
struct Chan {
    median: [u32; 3],
    slow: i32,
    limit: u32,
}

#[derive(Default)]
struct Words {
    ch: [Chan; 2],
    acc: [i32; 2],
    delta: [i32; 2],
    zeros: u32,
    hold_zero: bool,
    hold_one: bool,
}

#[derive(Clone, Copy, Default)]
struct Float {
    flags: u8,
    shift: u8,
    max_exp: u8,
    norm_exp: u8,
}

struct Unpack<'a> {
    flags: u32,
    rate: u32,
    passes: Vec<Pass>,
    words: Words,
    bits: Bits<'a>,
    /// The bits that do not fit the integer coder (long integers, exact floats).
    extra: Option<Bits<'a>>,
    float: Float,
    int32: [u8; 4],
}

impl<'a> Unpack<'a> {
    fn new(version: u16, flags: u32, body: &'a [u8]) -> Result<Self, String> {
        let bad = || "a damaged WavPack block".to_string();
        let mono = flags & (MONO | FALSE_STEREO) != 0;
        let mut u = Self {
            flags,
            rate: RATES.get((flags >> 23 & 15) as usize).copied().unwrap_or(44_100),
            passes: Vec::new(),
            words: Words::default(),
            bits: Bits::new(&[]),
            extra: None,
            float: Float::default(),
            int32: [0; 4],
        };
        let mut at = 0;
        while at + 2 <= body.len() {
            let id = body[at];
            let mut size = usize::from(body[at + 1]) * 2;
            at += 2;
            if id & 0x80 != 0 {
                let more = body.get(at..at + 2).ok_or_else(bad)?;
                size += usize::from(more[0]) << 9 | usize::from(more[1]) << 17;
                at += 2;
            }
            let mut d = body.get(at..at + size).ok_or_else(bad)?;
            at += size;
            if id & 0x40 != 0 {
                d = &d[..size.saturating_sub(1)];
            }
            let mut logs = d.as_chunks().0.iter().map(|b| exp2s(i32::from(i16::from_le_bytes(*b))));
            match id & 0x3f {
                2 => {
                    if d.len() > 16 {
                        return Err(bad());
                    }
                    u.passes = d
                        .iter()
                        .rev()
                        .map(|b| Pass { term: i32::from(b & 31) - 5, delta: i32::from(b >> 5 & 7), ..Pass::default() })
                        .collect();
                    if u.passes.iter().any(|p| !matches!(p.term, -3..=-1 | 1..=8 | 17 | 18) || mono && p.term < 0) {
                        return Err(bad());
                    }
                }
                3 => {
                    let n = if mono { 1 } else { 2 };
                    for (p, w) in u.passes.iter_mut().rev().zip(d.chunks_exact(n)) {
                        for (to, b) in p.w.iter_mut().zip(w) {
                            let v = i32::from(*b as i8) << 3;
                            *to = if v > 0 { v + ((v + 64) >> 7) } else { v };
                        }
                    }
                }
                4 => {
                    if version == 0x402 && flags & HYBRID != 0 {
                        logs.by_ref().take(if mono { 1 } else { 2 }).for_each(drop);
                    }
                    'fill: for p in u.passes.iter_mut().rev() {
                        let slots: &[(usize, usize)] = match (p.term, mono) {
                            (17.., true) => &[(0, 0), (0, 1)],
                            (17.., false) => &[(0, 0), (0, 1), (1, 0), (1, 1)],
                            (..=-1, _) => &[(0, 0), (1, 0)],
                            _ => &[],
                        };
                        let step = if mono { 1 } else { 2 };
                        let many = if slots.is_empty() { p.term as usize * step } else { slots.len() };
                        for i in 0..many {
                            let (c, k) = slots.get(i).copied().unwrap_or((i % step, i / step));
                            let Some(v) = logs.next() else { break 'fill };
                            p.s[c][k] = v;
                        }
                    }
                }
                5 => {
                    for c in u.words.ch.iter_mut().take(if mono { 1 } else { 2 }) {
                        for m in &mut c.median {
                            *m = logs.next().ok_or_else(bad)? as u32;
                        }
                    }
                }
                6 => {
                    let n = if mono { 1 } else { 2 };
                    let mut raw = d.as_chunks().0.iter().map(|b| i32::from(i16::from_le_bytes(*b)));
                    if flags & HYBRID_BITRATE != 0 {
                        for c in u.words.ch.iter_mut().take(n) {
                            c.slow = exp2s(raw.next().ok_or_else(bad)?);
                        }
                    }
                    for a in u.words.acc.iter_mut().take(n) {
                        *a = raw.next().ok_or_else(bad)?.wrapping_shl(16);
                    }
                    for d in u.words.delta.iter_mut().take(n) {
                        *d = raw.next().map_or(0, exp2s);
                    }
                }
                8 if d.len() >= 4 => u.float = Float { flags: d[0], shift: d[1], max_exp: d[2], norm_exp: d[3] },
                9 if d.len() >= 4 => u.int32.copy_from_slice(&d[..4]),
                0xa => u.bits = Bits::new(d),
                // the first four bytes are the extra data's own checksum
                0xc if d.len() > 4 => u.extra = Some(Bits::new(&d[4..])),
                0x27 if d.len() >= 3 => u.rate = u32::from(d[0]) | u32::from(d[1]) << 8 | u32::from(d[2]) << 16,
                _ => {}
            }
        }
        Ok(u)
    }

    fn run(mut self, frames: usize, crc: u32) -> Result<(u32, Vec<f32>), String> {
        let mono = self.flags & (MONO | FALSE_STEREO) != 0;
        let n = if mono { 1 } else { 2 };
        let mut buf = vec![0_i32; frames * n];
        for f in buf.chunks_exact_mut(n) {
            for (c, v) in f.iter_mut().enumerate() {
                *v = self.word(c).ok_or("the packed data ends too soon")?;
            }
        }
        for p in &mut self.passes {
            if mono {
                p.mono(&mut buf)
            } else {
                p.stereo(&mut buf)
            }
        }
        let mut sum = u32::MAX;
        for f in buf.chunks_exact_mut(n) {
            if let [l, r] = f {
                if self.flags & JOINT_STEREO != 0 {
                    *r = r.wrapping_sub(*l >> 1);
                    *l = l.wrapping_add(*r);
                }
                sum = sum.wrapping_mul(9).wrapping_add((*l as u32).wrapping_mul(3)).wrapping_add(*r as u32);
            } else {
                sum = sum.wrapping_mul(3).wrapping_add(f[0] as u32);
            }
        }
        if sum != crc {
            return Err("the packed data is damaged (its checksum does not match)".into());
        }
        let out = if self.flags & FLOAT_DATA != 0 { self.floats(&buf) } else { self.ints(&buf) };
        let data = if mono { out.iter().flat_map(|&v| [v, v]).collect() } else { out };
        Ok((self.rate, data))
    }

    /// One sample's residue from the entropy coder.
    fn word(&mut self, chan: usize) -> Option<i32> {
        let (w, bits) = (&mut self.words, &mut self.bits);
        if w.ch[0].median[0] < 2 && w.ch[1].median[0] < 2 && !w.hold_zero && !w.hold_one {
            // a run of silence is written as its length
            if w.zeros > 0 {
                w.zeros -= 1;
            } else {
                w.zeros = bits.long_count()?;
                if w.zeros > 0 {
                    w.ch[0].median = [0; 3];
                    w.ch[1].median = [0; 3];
                }
            }
            if w.zeros > 0 {
                let c = &mut w.ch[chan];
                c.slow -= (c.slow + 128) >> 8;
                return Some(0);
            }
        }
        let ones = if w.hold_zero {
            w.hold_zero = false;
            0
        } else {
            let mut ones = bits.ones(17);
            if ones == 17 {
                return None;
            }
            if ones == 16 {
                ones = bits.long_count()?.wrapping_add(16);
            }
            let one = ones & 1 != 0;
            let n = (ones >> 1) + u32::from(w.hold_one);
            w.hold_one = one;
            w.hold_zero = !one;
            n
        };
        if self.flags & HYBRID != 0 && chan == 0 {
            w.limits(self.flags);
        }
        let c = &mut w.ch[chan];
        let med = |c: &Chan, i: usize| (c.median[i] >> 4) + 1;
        let up = |c: &mut Chan, i: usize| {
            let d = 128 >> i;
            c.median[i] = c.median[i].wrapping_add((c.median[i].wrapping_add(d) / d).wrapping_mul(5));
        };
        let down = |c: &mut Chan, i: usize| {
            let d = 128 >> i;
            c.median[i] = c.median[i].wrapping_sub((c.median[i].wrapping_add(d - 2) / d).wrapping_mul(2));
        };
        let (mut low, mut high);
        if ones == 0 {
            low = 0;
            high = med(c, 0) - 1;
            down(c, 0);
        } else {
            low = med(c, 0);
            up(c, 0);
            if ones == 1 {
                high = low.wrapping_add(med(c, 1) - 1);
                down(c, 1);
            } else {
                low = low.wrapping_add(med(c, 1));
                up(c, 1);
                if ones == 2 {
                    high = low.wrapping_add(med(c, 2) - 1);
                    down(c, 2);
                } else {
                    low = low.wrapping_add((ones - 2).wrapping_mul(med(c, 2)));
                    high = low.wrapping_add(med(c, 2) - 1);
                    up(c, 2);
                }
            }
        }
        low &= 0x7fff_ffff;
        high = (high & 0x7fff_ffff).max(low);
        let mut mid = (high + low + 1) >> 1;
        if c.limit == 0 {
            mid = bits.code(high - low).wrapping_add(low);
        } else {
            while high - low > c.limit {
                if bits.bit() {
                    low = mid
                } else {
                    high = mid - 1
                }
                mid = (high + low + 1) >> 1;
            }
        }
        let sign = bits.bit();
        if bits.at > bits.data.len() * 8 + 64 {
            return None;
        }
        if self.flags & HYBRID_BITRATE != 0 {
            c.slow -= (c.slow + 128) >> 8;
            c.slow += log2(mid);
        }
        Some(if sign { !mid as i32 } else { mid as i32 })
    }

    fn ints(&mut self, buf: &[i32]) -> Vec<f32> {
        let bytes = (self.flags & 3) + 1;
        let shift = self.flags >> 13 & 31;
        let [sent, zeros, ones, dups] = self.int32.map(|b| u32::from(b) & 31);
        let long = self.flags & INT32_DATA != 0;
        let lossy = self.flags & HYBRID != 0;
        let top = (1_i64 << (bytes * 8 - 1)) as f64;
        let mut extra = self.extra;
        buf.iter()
            .map(|&v| {
                let mut v = i64::from(v);
                if long {
                    if sent > 0 {
                        // without them (a hybrid file on its own) the sample keeps its size
                        v = v << sent | extra.as_mut().map_or(0, |x| i64::from(x.take(sent)));
                    }
                    if zeros > 0 {
                        v <<= zeros;
                    } else if ones > 0 {
                        v = ((v + 1) << ones) - 1;
                    } else if dups > 0 {
                        v = ((v + (v & 1)) << dups) - (v & 1);
                    }
                }
                let v = (v << shift) as f64 / top;
                (if lossy { v.clamp(-1.0, (top - 1.0) / top) } else { v }) as f32
            })
            .collect()
    }

    fn floats(&mut self, buf: &[i32]) -> Vec<f32> {
        let Float { flags, shift, max_exp, norm_exp } = self.float;
        let gain = 2_f64.powi(127 - i32::from(norm_exp));
        let mut extra = self.extra;
        buf.iter()
            .map(|&v| {
                let (mut exp, mut neg, mut man) = (i32::from(max_exp), false, 0_u32);
                if v == 0 {
                    exp = 0;
                    if let Some(x) = extra.as_mut() {
                        if flags & 8 != 0 && x.bit() {
                            man = x.take(23);
                            exp = if max_exp >= 25 { x.take(8) as i32 } else { 0 };
                            neg = x.bit();
                        } else if flags & 0x10 != 0 {
                            neg = x.bit();
                        }
                    }
                } else {
                    neg = v < 0;
                    let mut m = v.unsigned_abs().wrapping_shl(u32::from(shift));
                    if m == 0x100_0000 && extra.is_some() {
                        // past the largest number: infinity or not-a-number
                        exp = 255;
                        if let Some(x) = extra.as_mut() {
                            if x.bit() {
                                m = x.take(23)
                            }
                        }
                    } else {
                        while m & 0xff00_0000 != 0 {
                            m >>= 1;
                            exp += 1;
                        }
                        let mut moved = 0;
                        if exp > 0 {
                            while m & 0x80_0000 == 0 && {
                                exp -= 1;
                                exp > 0
                            } {
                                moved += 1;
                                m <<= 1;
                            }
                        }
                        if moved > 0 {
                            let low = (1_u32 << moved) - 1;
                            if flags & 1 != 0 || flags & 2 != 0 && extra.as_mut().is_some_and(Bits::bit) {
                                m |= low;
                            } else if flags & 4 != 0 {
                                m |= extra.as_mut().map_or(0, |x| x.take(moved)) & low;
                            }
                        }
                    }
                    man = m & 0x7f_ffff;
                }
                let v = f32::from_bits(u32::from(neg) << 31 | (exp.clamp(0, 255) as u32) << 23 | man);
                let v = (f64::from(v) * gain) as f32;
                if v.is_finite() {
                    v
                } else {
                    0.0
                }
            })
            .collect()
    }
}

impl Words {
    /// Hybrid: how far off each channel's next sample may be, from the bit rate and its level.
    fn limits(&mut self, flags: u32) {
        let mono = flags & (MONO | FALSE_STEREO) != 0;
        for (a, d) in self.acc.iter_mut().zip(self.delta) {
            *a = a.wrapping_add(d);
        }
        let mut rate = self.acc.map(|a| a >> 16);
        if flags & HYBRID_BITRATE == 0 {
            for (c, r) in self.ch.iter_mut().zip(rate) {
                c.limit = exp2s(r) as u32;
            }
            return;
        }
        let level = self.ch.map(|c| (c.slow + 128) >> 8);
        if !mono && flags & HYBRID_BALANCE != 0 {
            let bal = (level[1] - level[0] + rate[1] + 1) >> 1;
            rate = if bal > rate[0] {
                [0, rate[0] * 2]
            } else if -bal > rate[0] {
                [rate[0] * 2, 0]
            } else {
                [rate[0] - bal, rate[0] + bal]
            };
        }
        for ((c, l), r) in self.ch.iter_mut().zip(level).zip(rate) {
            c.limit = if l - r > -0x100 { exp2s(l - r + 0x100) as u32 } else { 0 };
        }
    }
}

impl Pass {
    fn one(&mut self, c: usize, v: i32, m: usize, k: usize) -> i32 {
        let s = &mut self.s[c];
        let guess = match self.term {
            17 => s[0].wrapping_mul(2).wrapping_sub(s[1]),
            18 => s[0].wrapping_mul(3).wrapping_sub(s[1]) >> 1,
            _ => s[m],
        };
        let out = weight(self.w[c], guess).wrapping_add(v);
        if self.term > 8 {
            s[1] = s[0];
            s[0] = out;
        } else {
            s[k] = out;
        }
        adapt(&mut self.w[c], self.delta, guess, v);
        out
    }

    fn mono(&mut self, buf: &mut [i32]) {
        for (i, v) in buf.iter_mut().enumerate() {
            *v = self.one(0, *v, i & 7, (i + self.term as usize) & 7);
        }
    }

    fn stereo(&mut self, buf: &mut [i32]) {
        if self.term > 0 {
            for (i, f) in buf.as_chunks_mut::<2>().0.iter_mut().enumerate() {
                let (m, k) = (i & 7, (i + self.term as usize) & 7);
                f[0] = self.one(0, f[0], m, k);
                f[1] = self.one(1, f[1], m, k);
            }
            return;
        }
        // one channel guessed from the other
        let d = self.delta;
        for f in buf.as_chunks_mut::<2>().0 {
            let (a, b) = (f[0], f[1]);
            let (sa, sb) = (self.s[0][0], self.s[1][0]);
            match self.term {
                -1 => {
                    f[0] = a.wrapping_add(weight(self.w[0], sa));
                    adapt_clip(&mut self.w[0], d, sa, a);
                    f[1] = b.wrapping_add(weight(self.w[1], f[0]));
                    adapt_clip(&mut self.w[1], d, f[0], b);
                    self.s[0][0] = f[1];
                }
                -2 => {
                    f[1] = b.wrapping_add(weight(self.w[1], sb));
                    adapt_clip(&mut self.w[1], d, sb, b);
                    f[0] = a.wrapping_add(weight(self.w[0], f[1]));
                    adapt_clip(&mut self.w[0], d, f[1], a);
                    self.s[1][0] = f[0];
                }
                _ => {
                    f[0] = a.wrapping_add(weight(self.w[0], sa));
                    adapt_clip(&mut self.w[0], d, sa, a);
                    f[1] = b.wrapping_add(weight(self.w[1], sb));
                    adapt_clip(&mut self.w[1], d, sb, b);
                    self.s[1][0] = f[0];
                    self.s[0][0] = f[1];
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Just enough of an encoder to make files with: what `word` reads, written.
    #[derive(Default)]
    struct Out {
        bytes: Vec<u8>,
        at: usize,
    }
    impl Out {
        fn bit(&mut self, b: bool) {
            if self.at & 7 == 0 {
                self.bytes.push(0);
            }
            *self.bytes.last_mut().unwrap() |= u8::from(b) << (self.at & 7);
            self.at += 1;
        }
        fn put(&mut self, v: u32, n: u32) {
            (0..n).for_each(|i| self.bit(v >> i & 1 != 0));
        }
        fn unary(&mut self, n: u32) {
            (0..n).for_each(|_| self.bit(true));
            self.bit(false);
        }
        fn long_count(&mut self, v: u32) {
            let n = 32 - v.leading_zeros();
            self.unary(n);
            self.put(v, n.saturating_sub(1));
        }
        fn code(&mut self, v: u32, max: u32) {
            if max == 0 {
                return;
            }
            let bits = 32 - max.leading_zeros();
            let extras = (1_u64 << bits) as u32 - 1 - max;
            if v < extras {
                self.put(v, bits - 1);
            } else {
                self.put((v + extras) >> 1, bits - 1);
                self.bit((v + extras) & 1 != 0);
            }
        }
    }

    const MEDIANS: i16 = 0x0b00;

    /// The entropy coder over `res` (interleaved residues, never quiet enough for a run of silence).
    fn encode_words(res: &[i32], n: usize) -> Vec<u8> {
        let mut med = [[exp2s(i32::from(MEDIANS)) as u32; 3]; 2];
        let words: Vec<(u32, u32, u32, bool)> = res
            .iter()
            .enumerate()
            .map(|(i, &v)| {
                let m = &mut med[i % n];
                let mag = if v < 0 { !v } else { v } as u32;
                let get = |m: &[u32; 3], i: usize| (m[i] >> 4) + 1;
                let up = |m: &mut [u32; 3], i: usize| {
                    let d = 128 >> i;
                    m[i] += (m[i] + d) / d * 5
                };
                let down = |m: &mut [u32; 3], i: usize| {
                    let d = 128 >> i;
                    m[i] -= (m[i] + d - 2) / d * 2
                };
                let (mut low, mut k) = (0, 0);
                while k < 2 && mag >= low + get(m, k) {
                    low += get(m, k);
                    up(m, k);
                    k += 1;
                }
                let (ones, high) = if k < 2 {
                    (k as u32, {
                        let h = low + get(m, k) - 1;
                        down(m, k);
                        h
                    })
                } else {
                    let g = get(m, 2);
                    let more = (mag - low) / g;
                    low += more * g;
                    if more == 0 {
                        down(m, 2)
                    } else {
                        up(m, 2)
                    }
                    (2 + more, low + g - 1)
                };
                (ones, mag - low, high - low, v < 0)
            })
            .collect();
        let mut out = Out::default();
        let (mut hold_one, mut hold_zero) = (false, false);
        for (i, &(ones, v, max, neg)) in words.iter().enumerate() {
            if hold_zero {
                hold_zero = false;
            } else {
                let more = words.get(i + 1).is_some_and(|w| w.0 > 0);
                let n = (ones - u32::from(hold_one)) * 2 + u32::from(more);
                if n < 16 {
                    out.unary(n)
                } else {
                    out.unary(16);
                    out.long_count(n - 16)
                }
                (hold_one, hold_zero) = (more, !more);
            }
            out.code(v, max);
            out.bit(neg);
        }
        out.bytes
    }

    /// `term`'s prediction taken out of `buf`: the decoder's pass run backwards.
    fn decorrelate(term: i32, buf: &mut [i32], n: usize) {
        // the decoder rebuilds a sample from its residue and what came before, so the residue that
        // rebuilds the wanted sample is found by trying 0 first and taking the difference
        let mut p = Pass { term, delta: 2, ..Pass::default() };
        for i in 0..buf.len() / n {
            let want: Vec<i32> = buf[i * n..(i + 1) * n].to_vec();
            let mut res = vec![0; n];
            for c in if term == -2 { vec![1, 0] } else { (0..n).collect() } {
                let mut trial = p;
                let mut f = res.clone();
                let (m, k) = (i & 7, (i as i32 + term) as usize & 7);
                if n == 1 {
                    f[0] = trial.one(0, 0, m, k)
                } else if term > 0 {
                    f[c] = trial.one(c, 0, m, k)
                } else {
                    trial.stereo(&mut f)
                }
                res[c] = want[c] - f[c];
            }
            let (m, k) = (i & 7, (i as i32 + term) as usize & 7);
            let mut f = res.clone();
            if term < 0 {
                p.stereo(&mut f)
            } else {
                for (c, v) in f.iter_mut().enumerate() {
                    *v = p.one(c, *v, m, k)
                }
            }
            assert_eq!(f, want);
            buf[i * n..(i + 1) * n].copy_from_slice(&res);
        }
    }

    fn block(flags: u32, frames: usize, crc: u32, chunks: &[(u8, Vec<u8>)]) -> Vec<u8> {
        let mut body = Vec::new();
        for (id, d) in chunks {
            let words = d.len().div_ceil(2);
            body.extend([id | 0x80 | if d.len() & 1 == 1 { 0x40 } else { 0 }, words as u8, (words >> 8) as u8, (words >> 16) as u8]);
            body.extend(d);
            body.resize(body.len() + (d.len() & 1), 0);
        }
        let mut out = b"wvpk".to_vec();
        out.extend((body.len() as u32 + 24).to_le_bytes());
        out.extend(0x407_u32.to_le_bytes());
        out.extend((frames as u32).to_le_bytes());
        out.extend(0_u32.to_le_bytes());
        out.extend((frames as u32).to_le_bytes());
        out.extend((flags | INITIAL_BLOCK | 0x1000 | 9 << 23).to_le_bytes());
        out.extend(crc.to_le_bytes());
        out.extend(body);
        out
    }

    fn encode(samples: &[i32], n: usize, terms: &[i32], flags: u32, more: &[(u8, Vec<u8>)]) -> Vec<u8> {
        let mut buf = samples.to_vec();
        let mut crc = u32::MAX;
        for f in buf.chunks_exact_mut(n) {
            for v in f.iter() {
                crc = crc.wrapping_mul(3).wrapping_add(*v as u32);
            }
            if let [l, r] = f {
                if flags & JOINT_STEREO != 0 {
                    *l -= *r;
                    *r += *l >> 1;
                }
            }
        }
        for t in terms.iter().rev() {
            decorrelate(*t, &mut buf, n);
        }
        let mut chunks = more.to_vec();
        chunks.push((2, terms.iter().rev().map(|t| (t + 5) as u8 | 2 << 5).collect()));
        chunks.push((5, MEDIANS.to_le_bytes().repeat(3 * n)));
        chunks.push((0xa, encode_words(&buf, n)));
        block(flags | if n == 1 { MONO } else { 0 }, samples.len() / n, crc, &chunks)
    }

    /// Loud and never still.
    fn signal(len: usize, top: f64) -> Vec<i32> {
        let mut r = 12345_u32;
        (0..len)
            .map(|i| {
                r = r.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                let noise = f64::from(r >> 16) / 65536.0 - 0.5;
                (((i as f64 * 0.05).sin() * 0.6 + noise * 0.5) * top) as i32
            })
            .collect()
    }
    fn decode(file: &[u8]) -> Result<Vec<Block>, String> {
        let mut r = Reader::new(file);
        let mut out = Vec::new();
        while let Some(b) = r.next_block()? {
            out.push(b);
        }
        Ok(out)
    }

    #[test]
    fn a_mono_file_comes_back_sample_for_sample_in_both_channels() {
        let x = signal(3000, 30_000.0);
        let b = &decode(&encode(&x, 1, &[18, 17, 2, 7, 1], 1, &[])).unwrap()[0];
        assert_eq!((b.rate, b.total_frames, b.data.len()), (44_100, Some(3000), 6000));
        for (f, v) in b.data.as_chunks().0.iter().zip(&x) {
            assert_eq!(*f, [*v as f32 / 32768.0; 2]);
        }
    }

    #[test]
    fn stereo_with_every_way_of_guessing_one_channel_from_the_other() {
        let x = signal(4000, 30_000.0);
        for flags in [1, 1 | JOINT_STEREO] {
            let b = &decode(&encode(&x, 2, &[18, -1, -2, -3, 3, 17, 8], flags, &[])).unwrap()[0];
            assert!(b.data.iter().zip(&x).all(|(a, v)| *a == *v as f32 / 32768.0));
        }
    }

    #[test]
    fn floats_and_padded_integers_keep_their_level() {
        let x = signal(2000, f64::from(1 << 22));
        let b = &decode(&encode(&x, 2, &[2], 3 | FLOAT_DATA, &[(8, vec![0, 0, 127, 127])])).unwrap()[0];
        assert!(b.data.iter().zip(&x).all(|(a, v)| *a == *v as f32 / (1 << 23) as f32));
        // 24-bit samples kept in 16 bits with eight zeros under them
        let y = signal(2000, 30_000.0);
        let b = &decode(&encode(&y, 2, &[2], 2 | INT32_DATA, &[(9, vec![0, 8, 0, 0])])).unwrap()[0];
        assert!(b.data.iter().zip(&y).all(|(a, v)| *a == *v as f32 / 32768.0));
    }

    #[test]
    fn silence_is_a_length() {
        let mut bits = Out::default();
        bits.long_count(5000);
        let crc = (0..5000).fold(u32::MAX, |c, _| c.wrapping_mul(9));
        let b = &decode(&block(1, 2500, (0..2500).fold(u32::MAX, |c, _| c.wrapping_mul(9)), &[(5, vec![0; 12]), (0xa, bits.bytes)]))
            .unwrap()[0];
        assert_ne!(crc, 0);
        assert_eq!(b.data, vec![0.0; 5000]);
    }

    #[test]
    fn blocks_follow_each_other_past_a_tag_in_front_and_one_behind() {
        let x = signal(1000, 30_000.0);
        let one = encode(&x, 2, &[2], 1, &[]);
        let file = [&b"ID3 some tag"[..], &one, &one, b"APETAGEX and more than thirty-two bytes of it"].concat();
        assert_eq!(decode(&file).unwrap().len(), 2);
    }

    #[test]
    fn damage_is_an_error_and_never_a_panic() {
        let good = encode(&signal(1000, 30_000.0), 2, &[18, -3, 3], 1 | JOINT_STEREO, &[]);
        assert!(decode(&good).is_ok());
        let mut bad = good.clone();
        *bad.last_mut().unwrap() ^= 0x55;
        bad[good.len() / 2] ^= 0x10;
        assert!(decode(&bad).is_err_and(|e| e.contains("damaged") || e.contains("too soon")));
        assert!(decode(&good[..good.len() / 2]).is_err());
        assert!(decode(b"RIFF not this at all, but long enough to be read").is_err());
        // every byte turned over, one at a time: whatever comes out, it comes back
        for i in 0..good.len() {
            let mut f = good.clone();
            f[i] ^= 0xff;
            let _ = decode(&f);
        }
    }

    /// `WAVE_WV_DIR=<folder> cargo test -p wave-audio-file -- --ignored real_files`: every `.wv` under a
    /// folder (FL Studio's own library: 1954 files), each checked against its own checksums.
    #[test]
    #[ignore = "needs a folder of .wv files"]
    fn real_files() {
        let mut dirs = vec![std::path::PathBuf::from(std::env::var("WAVE_WV_DIR").expect("WAVE_WV_DIR"))];
        let (mut n, mut bad) = (0, Vec::new());
        while let Some(d) = dirs.pop() {
            for e in std::fs::read_dir(d).unwrap().flatten() {
                let p = e.path();
                if p.is_dir() {
                    dirs.push(p);
                } else if p.extension().is_some_and(|x| x.eq_ignore_ascii_case("wv")) {
                    n += 1;
                    if let Err(e) = crate::decode_stereo(&p, |_| None) {
                        bad.push(e.to_string());
                    }
                }
            }
        }
        assert!(n > 0 && bad.is_empty(), "{n} files, {} unreadable: {bad:#?}", bad.len());
    }
}
