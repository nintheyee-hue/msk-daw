use super::*;
use crate::model::{AutoPoint, WarpSlot};

const SR: f32 = 48_000.0;

fn noise(n: usize, mut s: u32) -> Vec<f32> {
    (0..n)
        .map(|_| {
            s ^= s << 13;
            s ^= s >> 17;
            s ^= s << 5;
            s as f32 / u32::MAX as f32 * 2.0 - 1.0
        })
        .collect()
}

/// An impulse of `n` samples that dies away, another one on each side.
fn impulse(n: usize, seed: u32) -> [Vec<f32>; 2] {
    let one = |s| noise(n, s).iter().enumerate().map(|(i, x)| x * (-4.0 * i as f32 / n as f32).exp() * 0.2).collect();
    [one(seed), one(seed + 77)]
}

fn direct(x: &[f32], h: &[f32]) -> Vec<f32> {
    let n = (x.len() + h.len()).next_power_of_two();
    let mut p = RealFftPlanner::<f64>::new();
    let (f, b) = (p.plan_fft_forward(n), p.plan_fft_inverse(n));
    let go = |x: &[f32]| {
        let mut t = vec![0f64; n];
        t.iter_mut().zip(x).for_each(|(t, x)| *t = f64::from(*x));
        let mut s = f.make_output_vec();
        f.process(&mut t, &mut s).unwrap();
        s
    };
    let (a, c) = (go(x), go(h));
    let mut s: Vec<_> = a.iter().zip(&c).map(|(a, b)| a * b / n as f64).collect();
    let mut t = b.make_output_vec();
    b.process(&mut s, &mut t).unwrap();
    t[..x.len()].iter().map(|x| *x as f32).collect()
}

fn wet_only() -> Convolver {
    let mut c = Convolver::default();
    c.prepare(SR, 1024);
    let mut p = ParamBlock::default();
    p.values[idx::WET] = 100.0;
    c.set_params(&p);
    c
}

fn run(c: &mut Convolver, l: &[f32], r: &[f32], block: usize) -> [Vec<f32>; 2] {
    let (mut l, mut r) = (l.to_vec(), r.to_vec());
    for (l, r) in l.chunks_mut(block).zip(r.chunks_mut(block)) {
        c.process(l, r, &ProcessCtx::default());
    }
    [l, r]
}

fn worst(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b).fold(0f32, |m, (a, b)| m.max((a - b).abs()))
}

#[test]
fn it_is_the_convolution_from_the_first_sample_on() {
    let x = [noise(40_000, 5), noise(40_000, 6)];
    for n in [1, 100, 128, 129, 300, 2047, 2048, 2049, 3000, 5121, 30_000] {
        let h = impulse(n, 9);
        let want = [direct(&x[0], &h[0]), direct(&x[1], &h[1])];
        for block in [32, 37, 128, 512] {
            let mut c = wet_only();
            assert!(c.swap_data(Loaded::new(&h)).is_none());
            let got = run(&mut c, &x[0], &x[1], block);
            for ch in 0..2 {
                let e = worst(&got[ch], &want[ch]);
                assert!(e < 2e-4, "{n} samples in blocks of {block}: off by {e}");
            }
        }
    }
}

#[test]
fn the_same_impulse_again_cannot_be_heard_and_nothing_is_kept() {
    let (x, h) = (noise(90_000, 5), impulse(20_000, 9));
    let mut plain = wet_only();
    plain.swap_data(Loaded::new(&h));
    let want = run(&mut plain, &x, &x, 64);
    let mut c = wet_only();
    let (mut sent, mut back) = (1, 0);
    c.swap_data(Loaded::new(&h));
    let mut got = vec![];
    for (i, x) in x.chunks(64).enumerate() {
        // a curve dragged: far more of them than can fade in
        if i > 300 && i % 7 == 0 && i < 1000 {
            sent += 1;
            back += usize::from(c.swap_data(Loaded::new(&h)).is_some());
        }
        got.extend_from_slice(&run(&mut c, x, x, 64)[0]);
    }
    let e = worst(&got, &want[0]);
    assert!(e < 3e-4, "off by {e}");
    // each one that comes in takes one out; what is left: the one that plays and two waiting
    assert!(sent - back <= 3, "{sent} in, {back} back");
}

#[test]
fn another_impulse_fades_in_without_a_click() {
    // a steady low tone: a step stands out
    let x: Vec<f32> = (0..96_000).map(|i| (i as f32 * 2.0 * std::f32::consts::PI * 80.0 / SR).sin() * 0.5).collect();
    let smooth = |n: usize, g: f32| {
        let h: Vec<f32> = (0..n).map(|i| g * (-5.0 * i as f32 / n as f32).exp() / n as f32 * 5.0).collect();
        [h.clone(), h]
    };
    let step = |v: &[f32]| v.windows(2).fold(0f32, |m, w| m.max((w[1] - w[0]).abs()));
    for (a, b) in [(3000, 40_000), (40_000, 3000), (500, 9000), (20_000, 20_000)] {
        let mut c = wet_only();
        c.swap_data(Loaded::new(&smooth(a, 1.0)));
        let one = run(&mut c, &x[..48_000], &x[..48_000], 128);
        c.swap_data(Loaded::new(&smooth(b, 3.0)));
        let two = run(&mut c, &x[48_000..], &x[48_000..], 128);
        // the tone itself moves this much per sample at the louder impulse's level
        let most = 3.0 * 0.5 * 2.0 * std::f32::consts::PI * 80.0 / SR + 3.0 * 0.5 / LARGE as f32;
        let mut all = one[0].clone();
        all.extend_from_slice(&two[0]);
        assert!(step(&all[2000..]) < most * 1.05, "{a} → {b}: {} of {most}", step(&all[2000..]));
        // and the new one plays in the end
        let want = direct(&x, &smooth(b, 3.0)[0]);
        assert!(worst(&two[0][46_000..], &want[94_000..]) < 1e-3, "{a} → {b}");
    }
}

#[test]
fn a_reset_forgets_the_sound() {
    let h = impulse(20_000, 9);
    let mut c = wet_only();
    c.swap_data(Loaded::new(&h));
    let x = noise(50_000, 5);
    run(&mut c, &x, &x, 128);
    c.swap_data(Loaded::new(&impulse(30_000, 3)));
    c.reset();
    let quiet = run(&mut c, &vec![0.0; 40_000], &vec![0.0; 40_000], 128);
    assert!(quiet.iter().flatten().all(|x| *x == 0.0));
    // and plays the new impulse from there, exactly
    c.reset();
    let got = run(&mut c, &x, &x, 128);
    assert!(worst(&got[0], &direct(&x, &impulse(30_000, 3)[0])) < 2e-4);
}

#[test]
fn delay_dry_and_stereo_knobs() {
    let one = [vec![1.0], vec![1.0]];
    let mut c = Convolver::default();
    c.prepare(SR, 512);
    c.swap_data(Loaded::new(&one));
    let mut p = ParamBlock::default();
    let set = |c: &mut Convolver, v: [f32; 5]| {
        p.values[..5].copy_from_slice(&v);
        c.set_params(&p);
        c.reset();
    };
    let mut l = vec![0.0; 2000];
    l[0] = 1.0;
    let r = vec![0.0; 2000];
    let mut set = set;
    set(&mut c, [100.0, 50.0, 0.0, 0.0, 10.0]);
    let o = run(&mut c, &l, &r, 32);
    assert_eq!((o[0][0], o[0][480], o[1][480]), (1.0, 0.5, 0.0));
    // −100 is twice the side signal, 100 is mono: left alone becomes 1.5 / −0.5, or a half on each side
    for k in [idx::IN_SEP, idx::WET_SEP] {
        let mut v = [0.0, 100.0, 0.0, 0.0, 0.0];
        v[k] = 100.0;
        set(&mut c, v);
        let o = run(&mut c, &l, &r, 32);
        assert!((o[0][0] - 0.5).abs() < 1e-6 && (o[1][0] - 0.5).abs() < 1e-6, "{} {}", o[0][0], o[1][0]);
        v[k] = -100.0;
        set(&mut c, v);
        let o = run(&mut c, &l, &r, 32);
        assert!((o[0][0] - 1.5).abs() < 1e-6 && (o[1][0] + 0.5).abs() < 1e-6);
    }
}

// ---------------------------------------------------------------- the impulse

fn slot(points: &[(f64, f32)]) -> WarpSlot {
    WarpSlot { name: String::new(), points: points.iter().map(|p| AutoPoint::at(p.0, p.1)).collect() }
}

fn a_job(h: Option<&[Vec<f32>; 2]>, sr: u32, set: impl FnOnce(&mut Key)) -> Job {
    let audio = h.map(|h| Arc::new(Audio::from_stereo(h[0].iter().zip(&h[1]).flat_map(|(a, b)| [*a, *b]).collect(), sr, 2)));
    let mut key =
        Key { audio: audio.as_ref().map(Arc::downgrade), space: 2, len: 100.0, twice: 0.0, eq: 1.0, norm: false, curves: None, sr: 48_000 };
    set(&mut key);
    Job { fx: 1, key, audio }
}

fn power(h: &[f32], hz: f32) -> f32 {
    let w = 2.0 * std::f32::consts::PI * hz / SR;
    let (a, b) = h.iter().enumerate().fold((0f32, 0f32), |(a, b), (i, x)| (a + x * (w * i as f32).cos(), b + x * (w * i as f32).sin()));
    a.hypot(b)
}

#[test]
fn an_untouched_impulse_stays_as_it_is() {
    let h = impulse(9000, 4);
    let (got, view) = shape(&a_job(Some(&h), 48_000, |_| {}));
    assert!(worst(&got[0], &h[0]) < 1e-5 && worst(&got[1], &h[1]) < 1e-5);
    assert!((view.seconds - 9000.0 / 48_000.0).abs() < 1e-9 && view.peaks.len() == VIEW_COLS && view.spectrum.len() == VIEW_BINS);
}

#[test]
fn it_keeps_its_length_and_pitch_at_another_sample_rate() {
    // a decaying 1 kHz tone at 44.1 kHz is the same tone at 48 kHz
    let h: Vec<f32> =
        (0..22_050).map(|i| (i as f32 * 2.0 * std::f32::consts::PI * 1000.0 / 44_100.0).sin() * (-(i as f32) / 4000.0).exp()).collect();
    let h = [h.clone(), h];
    let (got, _) = shape(&a_job(Some(&h), 44_100, |_| {}));
    let want: Vec<f32> =
        (0..24_000).map(|i| (i as f32 * 2.0 * std::f32::consts::PI * 1000.0 / SR).sin() * (-(i as f32) / 4353.74).exp()).collect();
    assert!(worst(&got[0][60..20_000], &want[60..20_000]) < 2e-3);
    // stretched to twice the length: an octave down
    let (long, view) = shape(&a_job(Some(&h), 44_100, |k| k.len = 200.0));
    assert!((view.seconds - 1.0).abs() < 1e-3);
    assert!(power(&long[0], 500.0) > 20.0 * power(&long[0], 1000.0));
}

#[test]
fn normalize_evens_out_the_loudness() {
    for (n, g) in [(300, 4.0), (40_000, 0.01)] {
        let h = impulse(n, 4).map(|h| h.iter().map(|x| x * g).collect::<Vec<_>>());
        let (got, _) = shape(&a_job(Some(&h), 48_000, |k| k.norm = true));
        // pink-ish noise through it comes out as loud as it went in
        let mut s = [0f32; 3];
        let x: Vec<f32> = noise(200_000, 5)
            .iter()
            .map(|w| {
                s[0] = 0.99765 * s[0] + w * 0.0990460;
                s[1] = 0.96300 * s[1] + w * 0.2965164;
                s[2] = 0.57000 * s[2] + w * 1.0526913;
                (s[0] + s[1] + s[2] + w * 0.1848) * 0.1
            })
            .collect();
        let rms = |v: &[f32]| (v.iter().map(|x| x * x).sum::<f32>() / v.len() as f32).sqrt();
        let y = direct(&x, &got[0]);
        let db = 20.0 * (rms(&y[50_000..]) / rms(&x[50_000..])).log10();
        assert!(db.abs() < 2.0, "{n} samples: {db} dB");
    }
}

#[test]
fn the_curves_shape_volume_and_tone() {
    let h = impulse(24_000, 4);
    let curves = |v: &[(f64, f32)], e: &[(f64, f32)]| Some(WarpMaps { time: vec![], vol: vec![slot(v), slot(e)] });
    let (got, _) = shape(&a_job(Some(&h), 48_000, |k| k.curves = curves(&[(0.0, 0.5), (0.5, 0.0), (1.0, 0.0)], &[])));
    // unchanged at the start, a quarter (−12 dB) halfway down, gone after the middle
    assert!((got[0][3] - h[0][3]).abs() < 1e-3);
    assert!((got[0][6000] - h[0][6000] * 0.25).abs() < 1e-3);
    assert!(got[0].len() <= 12_001);
    // the EQ: +12 dB on top, unchanged in the middle, nothing below 100 Hz
    let click = [vec![1.0], vec![1.0]];
    let eq = curves(&[], &[(0.0, 0.0), (0.2, 0.0), (0.35, 0.5), (0.7, 0.5), (0.8, 1.0), (1.0, 1.0)]);
    let (got, view) = shape(&a_job(Some(&click), 48_000, |k| k.curves = eq.clone()));
    let db = |hz| 20.0 * power(&got[0], hz).log10();
    assert!(db(40.0) < -50.0 && db(700.0).abs() < 0.3 && (db(12_000.0) - 12.04).abs() < 0.3, "{} {} {}", db(40.0), db(700.0), db(12_000.0));
    assert!(view.spectrum[0] < -60.0 && view.spectrum[VIEW_BINS - 8] > -1.0);
    // minimum phase: it starts at once
    let top = got[0].iter().fold(0f32, |m, x| m.max(x.abs()));
    assert!(got[0][..8].iter().any(|x| x.abs() == top));
    // the knob is how much of it
    let (half, _) = shape(&a_job(Some(&click), 48_000, |k| (k.curves, k.eq) = (eq, 0.0)));
    assert!((half[0][0] - 1.0).abs() < 1e-5 && half[0].len() == 1);
}

#[test]
fn self_convolution_is_the_impulse_through_itself() {
    let h = impulse(4000, 4);
    let (got, _) = shape(&a_job(Some(&h), 48_000, |k| k.twice = 1.0));
    let mut long = h[0].clone();
    long.resize(8000, 0.0);
    let want = direct(&long, &h[0]);
    let g = want.iter().zip(&got[0]).map(|(a, b)| a * b).sum::<f32>() / want.iter().map(|a| a * a).sum::<f32>();
    let scaled: Vec<f32> = want.iter().map(|x| x * g).collect();
    let top = scaled.iter().fold(0f32, |m, x| m.max(x.abs()));
    assert!(worst(&got[0], &scaled) < top * 1e-3 && got[0].len() > 7000);
}

#[test]
fn the_built_in_spaces_die_away_at_their_own_pace() {
    let mut last = 0.0;
    for (k, name) in SPACES.iter().enumerate() {
        let (h, view) = shape(&a_job(None, 48_000, |key| (key.space, key.norm) = (k, true)));
        let e = |a: usize, b: usize| h[0][a..b].iter().map(|x| x * x).sum::<f32>() / (b - a) as f32;
        let n = h[0].len();
        assert!(h.iter().flatten().all(|x| x.is_finite()));
        assert!(10.0 * (e(n * 8 / 10, n * 9 / 10) / e(n / 20, n / 10)).log10() < -35.0, "{name} does not die away");
        assert!(worst(&h[0], &h[1]) > 0.0, "{name} is mono");
        assert!(k == 1 || view.seconds > last, "{name}");
        last = view.seconds;
    }
}

#[test]
fn a_new_impulse_is_made_only_when_something_changed() {
    let mut f = crate::catalog::new_fx(1, FxKind::Iconv, 120.0);
    let a = Arc::new(Audio::from_stereo(vec![1.0; 64], 48_000, 2));
    let key = |f: &Fx, a: &Arc<Audio>, sr| job(f, sr, |_| Some(a.clone())).unwrap().key;
    let was = key(&f, &a, SR);
    f.params.insert("wet".into(), 12.0);
    f.params.insert("pre".into(), 12.0);
    assert!(was == key(&f, &a, SR), "the knobs of the running effect need no new impulse");
    assert!(was != key(&f, &a, 44_100.0));
    for (id, v) in [("len", 120.0), ("self", 10.0), ("eqamt", 50.0), ("norm", 0.0), ("space", 0.0)] {
        let mut g = f.clone();
        g.params.insert(id.into(), v);
        assert!(was != key(&g, &a, SR), "{id}");
    }
    f.impulse = Some(7);
    let own = key(&f, &a, SR);
    assert!(was != own && own == key(&f, &a, SR));
    let same_sound_loaded_again = Arc::new(Audio::from_stereo(vec![1.0; 64], 48_000, 2));
    assert!(own != key(&f, &same_sound_loaded_again, SR));
    // a sound that is not there: nothing to make
    assert!(job(&f, SR, |_| None).is_none());
}

/// `cargo test -p wave-engine --lib convolver::tests::cost -- --ignored --nocapture`
#[test]
#[ignore]
fn cost() {
    for secs in [2.3, 6.0, 19.0] {
        let n = (secs * SR) as usize;
        let h = impulse(n, 4);
        let j = a_job(Some(&h), 44_100, |k| (k.norm, k.twice) = (true, 0.5));
        let t = std::time::Instant::now();
        let _ = build(&j);
        let made = t.elapsed();
        let l = Loaded::new(&h);
        for block in [32usize, 128, 512] {
            let mut c = wet_only();
            c.swap_data(Loaded::new(&h));
            let x = noise(block, 3);
            let (mut worst, mut all) = (0f64, 0f64);
            let rounds = (20.0 * SR) as usize / block;
            for i in 0..rounds {
                let (mut a, mut b) = (x.clone(), x.clone());
                let t = std::time::Instant::now();
                c.process(&mut a, &mut b, &ProcessCtx::default());
                let s = t.elapsed().as_secs_f64();
                if i > rounds / 2 {
                    worst = worst.max(s);
                }
                all += s;
            }
            println!(
                "{secs} s impulse, blocks of {block}: {:.2} % of one core, worst block {:.0} % of its time; made in {made:?}",
                all / 20.0 * 100.0,
                worst / (block as f64 / f64::from(SR)) * 100.0
            );
        }
        drop(l);
    }
}
