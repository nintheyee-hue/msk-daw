// Infinite Audios activation: a signed-in account reaches the studio only with an active licence on
// this device. The owner sells licence keys; the user redeems a key once, which binds it to their
// account and activates this device (up to the key's device limit, 2 by default). After that the app
// checks the licence at start and every few hours.
//
// The licence decision is made on the server (the activate / entitlement Edge Functions, which hold
// the service key): the app cannot grant itself a licence, and a shared login stops working past the
// device limit. Within LICENSE_OFFLINE_DAYS of a good online check the studio still opens offline, so
// work never waits for the internet. (On an open-source build a determined dev can strip this check;
// what it stops is shared cracked copies and shared logins, which is the piracy that actually
// happens. The durable protection is value that lives on the server.)
import { createSignal } from '../lib/reactive';
import { authAccessToken, authConfigured } from './auth';
import { SUPABASE_ANON_KEY } from '../auth.config';
import { FUNCTIONS_URL, LICENSE_OFFLINE_DAYS, LICENSE_RECHECK_MS } from '../license.config';

/** One device this licence is active on (shown so the user can free a seat). */
export interface Device { deviceId: string; deviceName: string; lastSeen: number; thisDevice: boolean }
/** What the server says about the account's licence on this device. */
export interface Entitlement { plan: string; expires: number | null; maxDevices: number; devices: Device[] }
interface Stored { ent: Entitlement; ok: number }

const SKEY = 'msk.license';
const DKEY = 'msk.device';

/** 'checking' at start; 'none' = signed in but no active licence here (show the activation screen);
 *  'active' = a licence is active on this device (open the studio). */
export type LicenseState = 'checking' | 'none' | 'active';
/** Licensing is enforced in the desktop app when accounts are connected; the browser preview and the
 *  tests skip it (the studio opens straight away), exactly as the login does. */
export const licenseConfigured = () => authConfigured() && !!FUNCTIONS_URL;

const [state, setState] = createSignal<LicenseState>(licenseConfigured() ? 'checking' : 'active');
const [ent, setEnt] = createSignal<Entitlement | null>(null);
export const licenseState = state;
export const entitlement = ent;

/** The owner's way past activation (same hotkey as the login bypass): this run only. */
let bypassed = false;
export function bypassLicense() { bypassed = true; setState('active'); }

/** A stable id for this install, made once and kept. Binding activations to it is what lets a licence
 *  be limited to a set number of devices. */
export function deviceId(): string {
  try {
    let v = localStorage.getItem(DKEY);
    if (!v) { v = (crypto.randomUUID?.() ?? String(Date.now()) + Math.random().toString(36).slice(2)); localStorage.setItem(DKEY, v); }
    return v;
  } catch { return 'unknown-device'; }
}

/** A readable name for this device, for the "active on these devices" list. */
export function deviceName(): string {
  if (typeof navigator === 'undefined') return 'This computer';
  const ua = navigator.userAgent;
  const os = /Windows/.test(ua) ? 'Windows PC' : /Mac/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux PC' : 'This computer';
  return os;
}

const readStored = (): Stored | null => {
  try { const v = localStorage.getItem(SKEY); return v ? (JSON.parse(v) as Stored) : null; } catch { return null; }
};
const writeStored = (s: Stored | null) => {
  try { if (s) localStorage.setItem(SKEY, JSON.stringify(s)); else localStorage.removeItem(SKEY); } catch { /* unavailable */ }
};

class LicenseError extends Error {
  constructor(msg: string, readonly offline = false, readonly data: Record<string, unknown> = {}) { super(msg); }
}

/** The devices a refused activation reported (so the activation screen can offer to free one), or []. */
export function errorDevices(e: unknown): Device[] {
  return e instanceof LicenseError && Array.isArray(e.data.devices) ? toEnt(e.data).devices : [];
}

/** Calls one of our Edge Functions with the account's token. Throws LicenseError (offline = the
 *  network failed, as opposed to the server refusing). */
async function callFn(name: string, body: unknown): Promise<Record<string, unknown>> {
  const token = authAccessToken();
  if (!token) throw new LicenseError('Sign in first.');
  let r: Response;
  try {
    r = await fetch(FUNCTIONS_URL + '/' + name, {
      method: 'POST',
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
  } catch {
    throw new LicenseError('offline', true);
  }
  const text = await r.text();
  let j: Record<string, unknown> = {};
  try { j = text ? JSON.parse(text) : {}; } catch { /* not JSON */ }
  if (!r.ok) throw new LicenseError(String(j.error ?? j.message ?? 'HTTP ' + r.status), false, j);
  return j;
}

/** Turns the server's reply into an Entitlement, marking which device in the list is this one. */
function toEnt(j: Record<string, unknown>): Entitlement {
  const me = deviceId();
  const devices = Array.isArray(j.devices) ? (j.devices as Record<string, unknown>[]).map(d => ({
    deviceId: String(d.deviceId ?? d.device_id ?? ''),
    deviceName: String(d.deviceName ?? d.device_name ?? 'Device'),
    lastSeen: Number(d.lastSeen ?? d.last_seen ?? 0),
    thisDevice: String(d.deviceId ?? d.device_id ?? '') === me,
  })) : [];
  return {
    plan: String(j.plan ?? 'pro'),
    expires: j.expires == null && j.expires_at == null ? null : Number(j.expires ?? Date.parse(String(j.expires_at))),
    maxDevices: Number(j.maxDevices ?? j.max_devices ?? 2),
    devices,
  };
}

const accept = (e: Entitlement) => { setEnt(e); setState('active'); writeStored({ ent: e, ok: Date.now() }); schedule(); };

let timer: ReturnType<typeof setTimeout> | undefined;
function schedule() { clearTimeout(timer); timer = setTimeout(() => void check(false), LICENSE_RECHECK_MS); }

/** Friendly words for what the server answers. */
export function licenseMessage(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (e instanceof LicenseError && e.offline) return 'No internet connection. Connect and try again.';
  if (/not found|invalid key|unknown key/i.test(m)) return 'That key isn’t recognised. Check for typos.';
  if (/revoked|disabled/i.test(m)) return 'This key has been turned off. Contact support.';
  if (/expired/i.test(m)) return 'This key has expired.';
  if (/another account|already claimed/i.test(m)) return 'This key is already tied to a different account.';
  if (/device limit|too many devices|max.*device/i.test(m)) return 'This key is already active on its 2 devices. Free one below, then try again.';
  return m;
}

/** Checks whether this device has an active licence (at start and on the timer). Offline, a licence
 *  that checked out good within the grace window keeps the studio open. */
export async function check(atStart: boolean): Promise<void> {
  if (!licenseConfigured()) { setState('active'); return; }
  if (!authAccessToken()) { if (!bypassed) setState('none'); return; }
  // at start (or when the gate is already up) show "checking" rather than flashing the form; a
  // background re-check leaves the studio open until the server answers
  if (atStart && !bypassed && state() !== 'active') setState('checking');
  try {
    const j = await callFn('entitlement', { deviceId: deviceId() });
    if (j.active === false) { setEnt(null); writeStored(null); if (!bypassed) setState('none'); return; }
    accept(toEnt(j));
  } catch (e) {
    const s = readStored();
    if (e instanceof LicenseError && e.offline && s && Date.now() - s.ok < LICENSE_OFFLINE_DAYS * 86_400_000) {
      setEnt(s.ent); setState('active'); return; // offline within grace: the studio still opens
    }
    if (atStart && e instanceof LicenseError && e.offline && s && Date.now() - s.ok < LICENSE_OFFLINE_DAYS * 86_400_000) {
      setEnt(s.ent); setState('active'); return;
    }
    if (!(e instanceof LicenseError && e.offline)) { setEnt(null); writeStored(null); if (!bypassed) setState('none'); }
    else if (!bypassed) setState('none');
  }
}

/** Redeems a key: binds it to this account (if free) and activates this device. Throws on refusal. */
export async function redeemKey(key: string): Promise<void> {
  const j = await callFn('activate', { key: key.trim().toUpperCase(), deviceId: deviceId(), deviceName: deviceName() });
  accept(toEnt(j));
}

/** Frees a device seat (this one or another), so the key can be activated elsewhere. */
export async function deactivateDevice(id: string): Promise<void> {
  const j = await callFn('deactivate', { deviceId: id });
  if (id === deviceId()) { setEnt(null); writeStored(null); setState('none'); return; }
  accept(toEnt(j));
}

/** Called when the account signs out: forget the licence state for this session. */
export function clearLicense() { clearTimeout(timer); setEnt(null); writeStored(null); if (licenseConfigured()) setState('none'); }
