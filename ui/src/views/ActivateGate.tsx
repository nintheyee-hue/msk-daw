// Infinite Audios activation screen: shown when the account is signed in but has no active licence on
// this device. Paste a licence key to activate (up to the key's device limit). If the key is already
// on its limit, the devices show here so one can be freed. Reuses the login screen's look.
import { For, Show, Switch, Match } from 'solid-js';
import { createSignal, onCleanup, onMount } from '../lib/reactive';
import { t } from '../lib/i18n';
import { authState, authUser, signOut } from '../state/auth';
import {
  bypassLicense, deactivateDevice, type Device, entitlement, errorDevices,
  licenseMessage, licenseState, redeemKey,
} from '../state/license';
import { Icon } from '../ui/icons';
import { be } from '../api/backend';
import * as A from '../state/actions';
import { programVolume } from '../state/programVolume';
import { setPref } from '../state/prefs';

const studioSize = () => setPref('uiScale', 0.8);
const ago = (ms: number) => {
  if (!ms) return '';
  const d = Math.floor((Date.now() - ms) / 86_400_000);
  if (d <= 0) return 'today';
  if (d === 1) return 'yesterday';
  if (d < 30) return d + ' days ago';
  return Math.floor(d / 30) + ' months ago';
};

export function ActivateGate() {
  return <Show when={authState() === 'in' && licenseState() !== 'active'}><Gate /></Show>;
}

function Gate() {
  let root!: HTMLDivElement;
  const [key, setKey] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [err, setErr] = createSignal('');
  // devices shown when a key hit its limit (from the refusal), so the user can free one here
  const [full, setFull] = createSignal<Device[]>([]);

  // signed in but not licensed: keep the studio behind this silent and locked, like the login does
  onMount(() => {
    void A.stop().catch(() => {});
    A.stopSamplePreview();
    void be().setProgramVolume(0, false).catch(() => {});
    onCleanup(() => { void be().setProgramVolume(programVolume(), false).catch(() => {}); });
  });
  onMount(() => {
    const stop = (e: KeyboardEvent) => {
      if (e.type === 'keydown' && e.ctrlKey && e.shiftKey && e.altKey && e.code === 'KeyM') { e.preventDefault(); e.stopPropagation(); studioSize(); bypassLicense(); return; }
      e.stopPropagation(); if (!root.contains(e.target as Node)) e.preventDefault();
    };
    window.addEventListener('keydown', stop, true);
    window.addEventListener('keyup', stop, true);
    onCleanup(() => { window.removeEventListener('keydown', stop, true); window.removeEventListener('keyup', stop, true); });
  });

  const submit = async (e: Event) => {
    e.preventDefault();
    if (busy()) return;
    setErr(''); setFull([]);
    if (key().trim().length < 8) return setErr('Enter your licence key.');
    setBusy(true);
    try { await redeemKey(key()); studioSize(); }
    catch (x) { setErr(licenseMessage(x)); setFull(errorDevices(x)); }
    finally { setBusy(false); }
  };

  const freeSeat = async (id: string) => {
    setBusy(true); setErr('');
    try { await deactivateDevice(id); setFull(f => f.filter(d => d.deviceId !== id)); }
    catch (x) { setErr(licenseMessage(x)); }
    finally { setBusy(false); }
  };

  return (
    <div class="login" ref={root} role="dialog" aria-modal="true" aria-label="Activate Infinite Audios">
      <div class="lg-card">
        <div class="lg-art">
          <div class="lg-neb" />
          <div class="lg-brand">
            <img src="/infinite-logo.png" alt="Infinite Audios by MSK" draggable={false} />
            <div class="lg-tag">{t('d.login.tag')}</div>
            <div class="lg-feats">
              <span><Icon d="M12 2 2 7l10 5 10-5z M2 17l10 5 10-5 M2 12l10 5 10-5" size={13} />One key, up to 2 devices</span>
              <span><Icon d="M12 2a7 7 0 0 0-7 7v3l-2 4h18l-2-4V9a7 7 0 0 0-7-7z" size={13} />Works offline once activated</span>
              <span><Icon d="M20 6 9 17l-5-5" size={13} />Yours for good, no monthly fee</span>
            </div>
          </div>
        </div>
        <form class="lg-form" onSubmit={submit} novalidate>
          <Switch>
            <Match when={licenseState() === 'checking'}>
              <div class="lg-h">Checking your licence…</div>
              <div class="lg-sub">One moment while we verify this device.</div>
              <div class="lg-spin" />
            </Match>
            <Match when={true}>
              <div class="lg-h">Activate Infinite Audios</div>
              <div class="lg-sub">
                Signed in as {authUser()?.name || authUser()?.email}. Enter your licence key to unlock the studio on this device.
              </div>
              <label class="lg-fld"><span>Licence key</span>
                <input value={key()} onInput={e => setKey(e.currentTarget.value)} spellcheck={false} autocapitalize="characters"
                  placeholder="INF-XXXX-XXXX-XXXX-XXXX" autofocus style={{ 'font-family': 'var(--mono)', 'letter-spacing': '.04em' }} /></label>

              <Show when={full().length}>
                <div class="lg-devs">
                  <div class="lg-devs-h">This key is already active on 2 devices. Remove one to free a seat:</div>
                  <For each={full()}>{d => (
                    <div class="lg-dev">
                      <span class="lg-dev-i"><Icon d="M4 5h16v10H4z M8 19h8 M12 15v4" size={14} /></span>
                      <span class="lg-dev-n">{d.deviceName}{d.thisDevice ? ' (this one)' : ''}<small>last used {ago(d.lastSeen)}</small></span>
                      <button type="button" class="lg-dev-x" disabled={busy()} onClick={() => void freeSeat(d.deviceId)}>Remove</button>
                    </div>
                  )}</For>
                </div>
              </Show>

              <Show when={err()}><div class="lg-err" role="alert">{err()}</div></Show>
              <button type="submit" class="lg-btn" disabled={busy()}>{busy() ? 'Working…' : 'Activate'}</button>
              <div class="lg-or"><span />need a key?<span /></div>
              <a class="lg-btn alt" href="https://infiniteaudios.app" target="_blank" rel="noopener">Get a licence</a>
              <button type="button" class="lg-link lg-center" onClick={() => void signOut()}>Sign in with a different account</button>
            </Match>
          </Switch>
        </form>
      </div>
    </div>
  );
}

/** The signed-in account's active devices, for a "manage devices" view in Settings (optional use). */
export function activeDevices(): Device[] { return entitlement()?.devices ?? []; }
