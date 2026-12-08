// MSK's login screen (design B, split): the MSK art on the left, the form on the right. While it
// shows, nothing reaches the studio behind it (a full-window layer, and keys stop here). Sign in,
// create a free account, or get a password reset email; "Keep me signed in" skips it next time.
import { Match, Show, Switch } from 'solid-js';
import { createSignal, onCleanup, onMount } from '../lib/reactive';
import { t } from '../lib/i18n';
import { authMessage, authState, bypassLogin, sendReset, signIn, signUp } from '../state/auth';
import { Icon } from '../ui/icons';
import { be } from '../api/backend';
import * as A from '../state/actions';
import { programVolume } from '../state/programVolume';
import { setPref } from '../state/prefs';

/** Infinite Audios: past the login screen the studio opens at 80 % interface size. */
const studioSize = () => setPref('uiScale', 0.8);

type Mode = 'in' | 'up' | 'reset';

export function LoginGate() {
  return <Show when={authState() !== 'in'}><Gate /></Show>;
}

function Gate() {
  let root!: HTMLDivElement;
  const [mode, setMode] = createSignal<Mode>('in');
  const [name, setName] = createSignal('');
  const [email, setEmail] = createSignal('');
  const [pw, setPw] = createSignal('');
  const [show, setShow] = createSignal(false);
  const [keep, setKeep] = createSignal(true);
  const [busy, setBusy] = createSignal(false);
  const [err, setErr] = createSignal('');
  const [note, setNote] = createSignal('');
  // signed out = silent: the song stops, previews stop, and the output (input monitoring too) is
  // muted until someone signs in; the main volume comes back as it was (nothing is saved)
  onMount(() => {
    void A.stop().catch(() => {});
    A.stopSamplePreview();
    void be().setProgramVolume(0, false).catch(() => {});
    onCleanup(() => { void be().setProgramVolume(programVolume(), false).catch(() => {}); });
  });
  // keys stop here: typing in the form works, the studio's shortcuts behind it never fire
  onMount(() => {
    const stop = (e: KeyboardEvent) => {
      // the owner's bypass: Ctrl+Shift+Alt+M
      if (e.type === 'keydown' && e.ctrlKey && e.shiftKey && e.altKey && e.code === 'KeyM') { e.preventDefault(); e.stopPropagation(); studioSize(); bypassLogin(); return; }
      e.stopPropagation(); if (!root.contains(e.target as Node)) e.preventDefault(); };
    window.addEventListener('keydown', stop, true);
    window.addEventListener('keyup', stop, true);
    onCleanup(() => { window.removeEventListener('keydown', stop, true); window.removeEventListener('keyup', stop, true); });
  });
  const go = (m: Mode) => { setMode(m); setErr(''); setNote(''); };
  const submit = async (e: Event) => {
    e.preventDefault();
    if (busy()) return;
    setErr(''); setNote('');
    if (!/^\S+@\S+\.\S+$/.test(email().trim())) return setErr(t('d.login.badEmail'));
    if (mode() !== 'reset' && pw().length < (mode() === 'up' ? 8 : 1)) return setErr(t(mode() === 'up' ? 'd.login.shortPw' : 'd.login.noPw'));
    if (mode() === 'up' && !name().trim()) return setErr(t('d.login.noName'));
    setBusy(true);
    try {
      if (mode() === 'in') { await signIn(email(), pw(), keep()); studioSize(); }
      else if (mode() === 'up') { const r = await signUp(name(), email(), pw(), keep()); if (r === 'in') studioSize(); if (r === 'confirm') { setNote(t('d.login.confirmSent', { email: email().trim() })); setMode('in'); } }
      else { await sendReset(email()); setNote(t('d.login.resetSent', { email: email().trim() })); setMode('in'); }
    } catch (x) { setErr(authMessage(x)); } finally { setBusy(false); }
  };
  return (
    <div class="login" ref={root} role="dialog" aria-modal="true" aria-label={t('d.login.title')}>
      <div class="lg-card">
        <div class="lg-art">
          <div class="lg-neb" />
          <div class="lg-brand">
            <img src="/infinite-logo.png" alt="Infinite Audios by MSK" draggable={false} />
            <div class="lg-tag">{t('d.login.tag')}</div>
            <div class="lg-feats">
              <span><Icon d="M4 8c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3z M4 8v8c0 1.7 3.6 3 8 3s8-1.3 8-3V8" size={13} />{t('d.login.f1')}</span>
              <span><Icon d="M13 3 5 14h6l-1 7 8-11h-6z" size={13} />{t('d.login.f2')}</span>
              <span><Icon d="M4 6h10 M18 6h2 M4 12h4 M12 12h8 M4 18h12 M16 4v4 M10 10v4 M18 16v4" size={13} />{t('d.login.f3')}</span>
            </div>
          </div>
        </div>
        <form class="lg-form" onSubmit={submit} novalidate>
          <Switch>
            <Match when={authState() === 'checking'}>
              <div class="lg-h">{t('d.login.checking')}</div>
              <div class="lg-sub">{t('d.login.checkingSub')}</div>
              <div class="lg-spin" />
            </Match>
            <Match when={true}>
              <div class="lg-h">{t(mode() === 'up' ? 'd.login.upTitle' : mode() === 'reset' ? 'd.login.resetTitle' : 'd.login.inTitle')}</div>
              <div class="lg-sub">{t(mode() === 'up' ? 'd.login.upSub' : mode() === 'reset' ? 'd.login.resetSub' : 'd.login.inSub')}</div>
              <Show when={mode() === 'up'}>
                <label class="lg-fld"><span>{t('d.login.name')}</span>
                  <input value={name()} onInput={e => setName(e.currentTarget.value)} autocomplete="nickname" maxlength={40} placeholder="flexx" /></label>
              </Show>
              <label class="lg-fld"><span>{t('d.login.email')}</span>
                <input type="email" value={email()} onInput={e => setEmail(e.currentTarget.value)} autocomplete="email" placeholder="you@email.com" autofocus /></label>
              <Show when={mode() !== 'reset'}>
                <label class="lg-fld"><span>{t('d.login.password')}</span>
                  <span class="lg-pw">
                    <input type={show() ? 'text' : 'password'} value={pw()} onInput={e => setPw(e.currentTarget.value)} autocomplete={mode() === 'up' ? 'new-password' : 'current-password'} placeholder={t('d.login.password')} />
                    <button type="button" class="lg-eye" aria-label={t(show() ? 'd.login.hidePw' : 'd.login.showPw')} title={t(show() ? 'd.login.hidePw' : 'd.login.showPw')} onClick={() => setShow(v => !v)}>
                      <Icon d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z" size={15} />
                    </button>
                  </span></label>
                <Show when={mode() === 'up'}><div class={['lg-hint', { ok: pw().length >= 8 }]}>{pw().length >= 8 ? '✓ ' : ''}{t('d.login.pwRule')}</div></Show>
                <div class="lg-row">
                  <label class="lg-keep"><input type="checkbox" checked={keep()} onChange={e => setKeep(e.currentTarget.checked)} />{t('d.login.keep')}</label>
                  <Show when={mode() === 'in'}><button type="button" class="lg-link" onClick={() => go('reset')}>{t('d.login.forgot')}</button></Show>
                </div>
              </Show>
              <Show when={err()}><div class="lg-err" role="alert">{err()}</div></Show>
              <Show when={note()}><div class="lg-note" role="status">{note()}</div></Show>
              <button type="submit" class="lg-btn" disabled={busy()}>
                {busy() ? t('d.login.wait') : t(mode() === 'up' ? 'd.login.upBtn' : mode() === 'reset' ? 'd.login.resetBtn' : 'd.login.inBtn')}
              </button>
              <div class="lg-or"><span />{t('d.login.or')}<span /></div>
              <button type="button" class="lg-btn alt" onClick={() => go(mode() === 'in' ? 'up' : 'in')}>
                {t(mode() === 'in' ? 'd.login.toUp' : 'd.login.toIn')}
              </button>
            </Match>
          </Switch>
        </form>
      </div>
    </div>
  );
}
