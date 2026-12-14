// Mix Doctor: press CHECK MY MIX, the song plays for a few seconds, then the problems show in plain
// words ("808 and Kick fight at 44–56 Hz", "Vocal is buried") with one fix each, or all at once.
import { For, Match, onCleanup, Show, Switch } from 'solid-js';
import { applyFix, cancelCheck, finish, fixAll, fixed, LISTEN_S, phase, problems, progress, startCheck } from '../state/mixDoctor';
import { openMenu } from '../state/ui';

function MixDoctorPanel() {
  onCleanup(cancelCheck);
  const open = () => problems().filter(p => p.fix && !fixed()[p.key]).length;
  return (
    <div class="inf-prod inf-doc">
      <div class="inf-prod-top">
        <div><div class="inf-prod-lbl">Mix Doctor</div><div class="inf-prod-sub">Finds what makes your mix sound off, and fixes it in one click</div></div>
      </div>
      <Switch>
        <Match when={phase() === 'idle'}>
          <div class="inf-doc-intro">
            <span>Put the playhead on the loudest part of your song (the hook works best) and press check. The doctor plays {LISTEN_S} seconds and listens to every insert.</span>
            <span>It checks clipping, sounds that are too loud or buried, sounds fighting in the same range, one-sided sounds and a quiet master.</span>
          </div>
          <div class="inf-prod-foot"><span /><button type="button" class="inf-prod-btn gold" onClick={() => void startCheck()}>CHECK MY MIX</button></div>
        </Match>
        <Match when={phase() === 'listening'}>
          <div class="inf-doc-listen">
            <b>Listening…</b>
            <div class="inf-doc-bar"><i style={{ width: `${Math.round(progress() * 100)}%` }} /></div>
          </div>
          <div class="inf-prod-foot"><span /><button type="button" class="inf-prod-btn" onClick={() => void finish()}>Stop and show results</button></div>
        </Match>
        <Match when={phase() === 'done'}>
          <Show when={problems().length} fallback={<div class="inf-doc-ok"><b>✓ Your mix looks healthy.</b><span>No clipping, nothing buried, no sounds fighting.</span></div>}>
            <div class="inf-doc-list">
              <For each={problems()}>{p => (
                <div class={['inf-doc-item', p.level, { done: !!fixed()[p.key] }]}>
                  <span class="inf-doc-dot" />
                  <span class="inf-doc-txt"><b>{p.title}</b><small>{p.detail}</small></span>
                  <Show when={p.fix}>{f => (
                    <button type="button" class="inf-prod-btn" disabled={!!fixed()[p.key]} onClick={() => void applyFix(p)}>{fixed()[p.key] ? '✓ Fixed' : f().label}</button>
                  )}</Show>
                </div>
              )}</For>
            </div>
          </Show>
          <div class="inf-prod-foot">
            <button type="button" class="inf-prod-btn" onClick={() => void startCheck()}>↻ Check again</button>
            <Show when={open() > 1}><button type="button" class="inf-prod-btn gold" onClick={() => void fixAll()}>FIX ALL ({open()})</button></Show>
          </div>
          <div class="inf-prod-note">Every fix is one undo step (Ctrl+Z). Trust your ears: the doctor only measures.</div>
        </Match>
      </Switch>
    </div>
  );
}

/** Opens the Mix Doctor card, centred near the top of the window. */
export function openMixDoctor() {
  openMenu(Math.max(16, innerWidth / 2 - 330), 90, [{ t: 'el', el: () => <MixDoctorPanel /> }], 560, 'inf-prodmenu');
}
