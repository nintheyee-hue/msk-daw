//! What one second of the demo song costs the audio thread at a small and a large buffer. At a
//! 32-sample buffer the engine runs 1500 times a second, so any fixed cost per block weighs 16
//! times what it does at 512: that difference is what makes a small buffer drop out.
//!
//! `cargo test --release -p wave-engine --test block_cost -- --ignored --nocapture`

use std::sync::Arc;
use std::time::Instant;

use wave_engine::{demo, Engine, NoPlugins};

const RATE: f32 = 48_000.0;

/// Seconds of CPU per second of audio, and the slowest block as a share of its time budget.
fn cost(block: usize, seconds: f64) -> (f64, f64) {
    let engine = Engine::new(demo::demo_project(), Arc::new(NoPlugins));
    let mut rt = engine.create_rt(RATE, block);
    engine.play(0.0);
    let (mut l, mut r) = (vec![0f32; block], vec![0f32; block]);
    // settle: commands, sources and caches arrive in the first blocks
    for _ in 0..(RATE as usize / block) {
        rt.process(&mut l, &mut r, None);
    }
    let n = (seconds * RATE as f64) as usize / block;
    let budget = block as f64 / RATE as f64;
    let mut worst = 0f64;
    let t = Instant::now();
    for _ in 0..n {
        let b = Instant::now();
        rt.process(&mut l, &mut r, None);
        worst = worst.max(b.elapsed().as_secs_f64() / budget);
    }
    let total = t.elapsed().as_secs_f64();
    (total / (n as f64 * budget), worst)
}

#[test]
#[ignore]
fn demo_song_cost_by_buffer() {
    for block in [32usize, 64, 128, 512] {
        let (load, worst) = cost(block, 8.0);
        println!("buffer {block:>4}: {:>6.2}% of one core, slowest block {:>6.1}% of its budget", load * 100.0, worst * 100.0);
    }
}

/// When the slow blocks happen at a 32 buffer: their times, how often, and how far apart.
#[test]
#[ignore]
fn where_the_spikes_are() {
    let block = 32usize;
    let engine = Engine::new(demo::demo_project(), Arc::new(NoPlugins));
    let mut rt = engine.create_rt(RATE, block);
    engine.play(0.0);
    let (mut l, mut r) = (vec![0f32; block], vec![0f32; block]);
    for _ in 0..(RATE as usize / block) {
        rt.process(&mut l, &mut r, None);
    }
    let budget = block as f64 / RATE as f64;
    let n = (8.0 * RATE as f64) as usize / block;
    let mut times = Vec::with_capacity(n);
    for _ in 0..n {
        let b = Instant::now();
        rt.process(&mut l, &mut r, None);
        times.push(b.elapsed().as_secs_f64() / budget);
    }
    let mut sorted = times.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let q = |f: f64| sorted[((sorted.len() - 1) as f64 * f) as usize] * 100.0;
    println!("median {:.1}%  p99 {:.1}%  p99.9 {:.1}%  max {:.1}%", q(0.5), q(0.99), q(0.999), q(1.0));
    let slow: Vec<usize> = (0..n).filter(|&i| times[i] > 0.5).collect();
    println!("{} blocks over 50% of budget, {} over 100%", slow.len(), times.iter().filter(|&&t| t > 1.0).count());
    let gaps: Vec<usize> = slow.windows(2).map(|w| w[1] - w[0]).collect();
    println!(
        "first slow blocks (index, % budget): {:?}",
        slow.iter().take(24).map(|&i| (i, (times[i] * 100.0) as u32)).collect::<Vec<_>>()
    );
    println!("gaps between them (blocks): {:?}", gaps.iter().take(40).collect::<Vec<_>>());
}
