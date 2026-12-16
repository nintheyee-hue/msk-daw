// After a recording: select what landed (audio takes show no pop-up, the take lanes show them);
// notes recorded into a pattern get a notice with Delete (#109/#110). The engine lands a take a moment after Stop, so the project is compared with what
// it held when the recording began, on each change, until something new shows up.
import { createRoot } from 'solid-js';
import { watch } from '../lib/reactive';
import { t } from '../lib/i18n';
import { recLanded, recSnapshot, type RecLanded, type RecSnapshot } from '../lib/recLanded';
import { commit } from './edit';
import { notify } from './notice';
import { plain, S } from './store';
import { setU, U } from './ui';

/** How long after a recording ends its result may still arrive from the engine. */
const LAND_MS = 4000;

createRoot(() => {
  let before: RecSnapshot | null = null, waiting: { snap: RecSnapshot; until: number } | null = null;
  const recording = () => S.transport.rec && (U.playing || U.patPlaying);
  watch(recording, r => {
    if (r) { before = recSnapshot(S.project); waiting = null; return; }
    if (before) { waiting = { snap: before, until: performance.now() + LAND_MS }; before = null; check(); }
  }, { defer: true });
  watch(() => S.revision, () => check(), { defer: true });
  function check() {
    if (!waiting) return;
    if (performance.now() > waiting.until) { waiting = null; return; }
    const got = recLanded(waiting.snap, S.project);
    if (!got) return;
    waiting = null;
    announce(got);
  }
});

function announce(got: RecLanded) {
  const p = S.project;
  // a recorded take is selected, and nothing pops up: the clip and its take lanes show it
  if (got.kind === 'clips') { setU('sel', got.ids); return; }
  if (got.kind === 'takes') return;
  {
    const pt = p.patterns.find(x => x.id === got.pattern); if (!pt) return;
    notify(t('d.rec.notes', { n: got.count, name: pt.name }), [
      { label: t('d.rec.delete'), danger: true, act: () => {
        const cur = S.project.patterns.find(x => x.id === got.pattern);
        // only while the recorded notes are still the last ones (nothing edited since)
        if (!cur || cur.notes.length !== got.from + got.count) return;
        commit([{ op: 'putPattern', pattern: { ...plain(cur), notes: plain(cur.notes.slice(0, got.from)) } }], t('d.rec.deleteOp'));
      } },
    ]);
  }
}
