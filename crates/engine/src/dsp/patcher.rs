//! Infinite Patcher: parallel rows of built-in effects inside one insert slot. The input is
//! split to every row, each row runs its own chain, and the rows are summed with their own
//! gain and mute. Saved as one effect (`Fx::rack`).
//!
//! The rows are built off the audio thread (`engine::graph::build_patch`) and handed over
//! through [`Processor::swap_data`] as a [`PatchRows`]; a change that keeps the same rows and
//! effects only sends [`PatchParams`], so knob moves inside a row do not cut tails.
//!
//! Rows are lined up in time: a row with less latency than the slowest one is delayed by the
//! difference, so parallel paths sum without combing. The Patcher reports the slowest row's
//! latency (`catalog::latency`).

use crate::processor::{FxData, ParamBlock, ProcessCtx, Processor};

/// Most rows in one Patcher.
pub const MAX_ROWS: usize = 8;
/// Most effects in one row.
pub const MAX_ROW_FX: usize = 16;

/// One effect inside a row, built and prepared off the audio thread.
pub struct InnerFx {
    pub proc: Box<dyn Processor>,
    pub bypass: bool,
    /// Dry/wet 0..1 (the dry part is not delayed by the effect's latency).
    pub mix: f32,
}

pub struct RowRt {
    pub gain: f32,
    pub mute: bool,
    g_cur: f32,
    pub fx: Vec<InnerFx>,
    /// Delay that lines this row up with the slowest one.
    dly_l: Vec<f32>,
    dly_r: Vec<f32>,
    dly_w: usize,
}

impl RowRt {
    /// `align`: samples this row is delayed by (slowest row's latency minus this row's).
    /// Allocates; call off the audio thread.
    pub fn new(gain: f32, mute: bool, fx: Vec<InnerFx>, align: usize) -> Self {
        let on = if mute { 0.0 } else { gain };
        Self { gain, mute, g_cur: on, fx, dly_l: vec![0.0; align], dly_r: vec![0.0; align], dly_w: 0 }
    }

    fn delay(&mut self, l: &mut [f32], r: &mut [f32]) {
        let n = self.dly_l.len();
        if n == 0 {
            return;
        }
        for (x, y) in l.iter_mut().zip(r.iter_mut()) {
            let w = self.dly_w;
            *x = std::mem::replace(&mut self.dly_l[w], *x);
            *y = std::mem::replace(&mut self.dly_r[w], *y);
            self.dly_w = if w + 1 == n { 0 } else { w + 1 };
        }
    }
}

/// Every row with its processors and the scratch buffers (sized for `max_block`).
pub struct PatchRows {
    pub rows: Vec<RowRt>,
    in_l: Vec<f32>,
    in_r: Vec<f32>,
    row_l: Vec<f32>,
    row_r: Vec<f32>,
    dry_l: Vec<f32>,
    dry_r: Vec<f32>,
    acc_l: Vec<f32>,
    acc_r: Vec<f32>,
}

impl PatchRows {
    /// Allocates; call off the audio thread.
    pub fn new(rows: Vec<RowRt>, max_block: usize) -> Self {
        let z = || vec![0.0f32; max_block];
        Self { rows, in_l: z(), in_r: z(), row_l: z(), row_r: z(), dry_l: z(), dry_r: z(), acc_l: z(), acc_r: z() }
    }
}

/// New settings for the same rows and effects: per row (gain, mute) and per effect
/// (parameters, bypass, mix). Built off the audio thread; applied without allocating.
pub struct PatchParams {
    pub rows: Vec<RowSettings>,
}

/// One effect's settings inside a row: parameters, bypass, mix.
pub type FxSettings = (ParamBlock, bool, f32);
/// One row's settings: gain, mute, its effects'.
pub type RowSettings = (f32, bool, Vec<FxSettings>);

#[derive(Default)]
pub struct Patcher {
    rows: Option<Box<PatchRows>>,
}

impl Patcher {
    /// A Patcher that already holds its rows (built by `engine::graph::build_patch`).
    pub fn with_rows(rows: PatchRows) -> Self {
        Self { rows: Some(Box::new(rows)) }
    }
}

impl Processor for Patcher {
    fn prepare(&mut self, _sample_rate: f32, _max_block: usize) {}

    fn process(&mut self, l: &mut [f32], r: &mut [f32], ctx: &ProcessCtx) {
        let Some(p) = self.rows.as_deref_mut() else { return };
        let n = l.len().min(r.len()).min(p.in_l.len());
        if n == 0 {
            return;
        }
        let PatchRows { rows, in_l, in_r, row_l, row_r, dry_l, dry_r, acc_l, acc_r } = p;
        in_l[..n].copy_from_slice(&l[..n]);
        in_r[..n].copy_from_slice(&r[..n]);
        acc_l[..n].fill(0.0);
        acc_r[..n].fill(0.0);
        for row in rows.iter_mut() {
            let target = if row.mute { 0.0 } else { row.gain };
            if target == 0.0 && row.g_cur == 0.0 {
                continue;
            }
            let (rl, rr) = (&mut row_l[..n], &mut row_r[..n]);
            rl.copy_from_slice(&in_l[..n]);
            rr.copy_from_slice(&in_r[..n]);
            for f in row.fx.iter_mut() {
                if f.bypass {
                    continue;
                }
                if f.mix >= 1.0 {
                    f.proc.process(rl, rr, ctx);
                } else {
                    dry_l[..n].copy_from_slice(rl);
                    dry_r[..n].copy_from_slice(rr);
                    f.proc.process(rl, rr, ctx);
                    let (w, d) = (f.mix.max(0.0), 1.0 - f.mix.max(0.0));
                    for i in 0..n {
                        rl[i] = rl[i] * w + dry_l[i] * d;
                        rr[i] = rr[i] * w + dry_r[i] * d;
                    }
                }
            }
            row.delay(rl, rr);
            // gain ramps over the block (mute and gain moves don't click)
            let (g0, step) = (row.g_cur, (target - row.g_cur) / n as f32);
            for i in 0..n {
                let g = g0 + step * (i + 1) as f32;
                acc_l[i] += rl[i] * g;
                acc_r[i] += rr[i] * g;
            }
            row.g_cur = target;
        }
        l[..n].copy_from_slice(&acc_l[..n]);
        r[..n].copy_from_slice(&acc_r[..n]);
    }

    fn swap_data(&mut self, data: FxData) -> Option<FxData> {
        let data = match data.downcast::<PatchRows>() {
            Ok(rows) => {
                let old = self.rows.replace(rows);
                return old.map(|b| b as FxData);
            }
            Err(d) => d,
        };
        match data.downcast::<PatchParams>() {
            Ok(pp) => {
                if let Some(p) = self.rows.as_deref_mut() {
                    for (row, (gain, mute, fx)) in p.rows.iter_mut().zip(&pp.rows) {
                        row.gain = *gain;
                        row.mute = *mute;
                        for (f, (pb, bypass, mix)) in row.fx.iter_mut().zip(fx) {
                            f.proc.set_params(pb);
                            if *bypass && !f.bypass {
                                f.proc.reset();
                            }
                            f.bypass = *bypass;
                            f.mix = *mix;
                        }
                    }
                }
                Some(pp as FxData)
            }
            Err(d) => Some(d),
        }
    }

    fn reset(&mut self) {
        if let Some(p) = self.rows.as_deref_mut() {
            for row in &mut p.rows {
                row.dly_l.fill(0.0);
                row.dly_r.fill(0.0);
                for f in &mut row.fx {
                    f.proc.reset();
                }
            }
        }
    }

    fn park(&mut self) {
        if let Some(p) = self.rows.as_deref_mut() {
            for row in &mut p.rows {
                row.dly_l.fill(0.0);
                row.dly_r.fill(0.0);
                for f in &mut row.fx {
                    f.proc.park();
                }
            }
        }
    }

    fn tail_samples(&self) -> Option<usize> {
        let Some(p) = self.rows.as_deref() else { return Some(0) };
        let mut most = 0usize;
        for row in &p.rows {
            let mut t = row.dly_l.len();
            for f in row.fx.iter().filter(|f| !f.bypass) {
                t += f.proc.tail_samples()?;
            }
            most = most.max(t);
        }
        Some(most)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Multiplies by a constant: a stand-in effect.
    struct Mul(f32);
    impl Processor for Mul {
        fn prepare(&mut self, _: f32, _: usize) {}
        fn process(&mut self, l: &mut [f32], r: &mut [f32], _: &ProcessCtx) {
            l.iter_mut().chain(r.iter_mut()).for_each(|x| *x *= self.0);
        }
        fn tail_samples(&self) -> Option<usize> {
            Some(0)
        }
    }

    fn inner(k: f32) -> InnerFx {
        InnerFx { proc: Box::new(Mul(k)), bypass: false, mix: 1.0 }
    }

    #[test]
    fn rows_are_summed_with_their_gain_and_mute() {
        let rows = vec![
            RowRt::new(1.0, false, vec![inner(2.0)], 0),
            RowRt::new(0.5, false, vec![inner(4.0), inner(0.5)], 0),
            RowRt::new(1.0, true, vec![inner(100.0)], 0),
        ];
        let mut p = Patcher::with_rows(PatchRows::new(rows, 64));
        let ctx = ProcessCtx { sample_rate: 48_000.0, ..Default::default() };
        let (mut l, mut r) = (vec![1.0f32; 64], vec![-1.0f32; 64]);
        p.process(&mut l, &mut r, &ctx);
        // 1·2 + 0.5·(4·0.5) = 3, the muted row adds nothing
        assert!((l[63] - 3.0).abs() < 1e-5 && (r[63] + 3.0).abs() < 1e-5, "{} {}", l[63], r[63]);
    }

    #[test]
    fn a_faster_row_is_delayed_to_line_up() {
        let rows = vec![RowRt::new(1.0, false, vec![], 3)];
        let mut p = Patcher::with_rows(PatchRows::new(rows, 8));
        let ctx = ProcessCtx::default();
        let (mut l, mut r) = ([1.0f32, 0.0, 0.0, 0.0, 0.0, 0.0], [0.0f32; 6]);
        p.process(&mut l, &mut r, &ctx);
        assert_eq!(l, [0.0, 0.0, 0.0, 1.0, 0.0, 0.0]);
    }

    #[test]
    fn new_params_keep_the_rows() {
        let rows = vec![RowRt::new(1.0, false, vec![inner(2.0)], 0)];
        let mut p = Patcher::with_rows(PatchRows::new(rows, 16));
        let back = p.swap_data(Box::new(PatchParams { rows: vec![(0.25, false, vec![(ParamBlock::default(), false, 1.0)])] }));
        assert!(back.is_some_and(|b| b.is::<PatchParams>()));
        let (mut l, mut r) = (vec![1.0f32; 16], vec![1.0f32; 16]);
        p.process(&mut l, &mut r, &ProcessCtx::default());
        assert!((l[15] - 0.5).abs() < 1e-5, "{}", l[15]);
    }
}
