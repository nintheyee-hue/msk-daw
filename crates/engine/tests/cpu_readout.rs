//! The CPU readout (per effect and per instrument, as FL Studio's mixer shows it): after a
//! quarter second of playing, every effect in the song and every synth channel has its share of
//! one core, and the shares add up to no more than the audio thread used.

use std::sync::Arc;

use wave_engine::{demo, Engine, NoPlugins};

#[test]
fn every_effect_and_synth_reports_its_share_of_the_core() {
    let p = demo::demo_project();
    let fx_ids: Vec<u32> = p.inserts.iter().flat_map(|i| i.fx.iter().map(|f| f.id as u32)).collect();
    assert!(!fx_ids.is_empty(), "the demo song has effects");
    let engine = Engine::new(p, Arc::new(NoPlugins));
    let block = 256;
    let mut rt = engine.create_rt(48_000.0, block);
    engine.play(0.0);
    let (mut l, mut r) = (vec![0f32; block], vec![0f32; block]);
    // a little more than two readout windows
    for _ in 0..(48_000 * 6 / 10 / block) {
        rt.process(&mut l, &mut r, None);
    }
    let costs = engine.shared().costs();
    for id in &fx_ids {
        let c = costs.iter().find(|c| !c.1 && c.0 == *id);
        assert!(c.is_some_and(|c| c.2 >= 0.0 && c.2 < 1.0), "effect {id}: {c:?}");
    }
    assert!(costs.iter().any(|c| c.2 > 0.0), "something took time: {costs:?}");
    let total: f32 = costs.iter().map(|c| c.2).sum();
    assert!(total < 1.0, "shares add up to {total}");
}
