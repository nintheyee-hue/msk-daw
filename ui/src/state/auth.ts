// MSK accounts: sign in, sign up, password reset and sign out against the Supabase project in
// auth.config.ts (its Auth REST API; no SDK). The session is kept on this computer when "Keep me
// signed in" is on (else only until MSK closes) and refreshed at start. Offline, a session that
// was good within OFFLINE_DAYS still opens the studio, so a beat never waits for the internet.
import { createSignal } from '../lib/reactive';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '../auth.config';

export interface MskUser { id: string; email: string; name: string }
interface Stored { access: string; refresh: string; expires: number; user: MskUser; ok: number }

const KEY = 'msk.session';
const OFFLINE_DAYS = 30;
/** Accounts are on in the desktop app when the project is set; the in-browser preview and the tests skip the login. */
export const authConfigured = () => !!SUPABASE_URL && !!SUPABASE_ANON_KEY && typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** 'checking' while a saved session is tried at start; 'out' shows the login screen; 'in' opens the studio. */
export type AuthState = 'checking' | 'out' | 'in';
const [state, setState] = createSignal<AuthState>(authConfigured() ? 'checking' : 'in');
const [user, setUser] = createSignal<MskUser | null>(null);
export const authState = state;
export const authUser = user;
/** The owner's way past the login (Ctrl+Shift+Alt+M on the login screen): this run only, no account. */
let bypassed = false;
export function bypassLogin() { bypassed = true; setState('in'); }

// The studio is free: it opens without an account or a licence. The sign-in and cloud-unlock screens
// are no longer forced at startup — they open on demand, from Settings or when a cloud feature (cloud
// stem separation) needs an account. `null` = the studio is in front and neither screen shows.
const [gate, setGate] = createSignal<'login' | 'activate' | null>(null);
/** Which optional account screen is open now, or `null`. */
export const authGateMode = gate;
// set when sign-in was opened on the way to cloud separation, so after signing in we continue to the
// cloud-key screen rather than dropping the user back into the studio half-way through buying access
let forCloud = false;
/** Whether the open sign-in screen is on the path to cloud separation. */
export const cloudIntent = () => forCloud;
/** Open the sign-in screen on its own (Settings → Account). */
export function openSignIn() { forCloud = false; setGate('login'); }
/** Ask for cloud access: sign in first when signed out, else go straight to the cloud-key screen. */
export function openCloudKey() { forCloud = true; setGate(state() === 'in' ? 'activate' : 'login'); }
/** The sign-in screen calls this once signed in, to continue to the cloud-key screen. */
export function showActivateGate() { setGate('activate'); }
/** Close whichever account screen is open and return to the studio. */
export function closeAuthGate() { forCloud = false; setGate(null); }

const read = (): Stored | null => {
  for (const s of [localStorage, sessionStorage]) {
    try { const v = s.getItem(KEY); if (v) return JSON.parse(v) as Stored; } catch { /* unavailable */ }
  }
  return null;
};
let keep = true;
const write = (v: Stored | null) => {
  try { localStorage.removeItem(KEY); sessionStorage.removeItem(KEY); } catch { /* unavailable */ }
  if (!v) return;
  try { (keep ? localStorage : sessionStorage).setItem(KEY, JSON.stringify(v)); } catch { /* unavailable */ }
};

class AuthError extends Error { constructor(msg: string, readonly offline = false) { super(msg); } }

async function call(path: string, body: unknown, token?: string): Promise<Record<string, unknown>> {
  let r: Response;
  try {
    r = await fetch(SUPABASE_URL.replace(/\/$/, '') + '/auth/v1/' + path, {
      method: 'POST',
      headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify(body ?? {}),
    });
  } catch {
    throw new AuthError('offline', true);
  }
  const text = await r.text();
  let j: Record<string, unknown> = {};
  try { j = text ? JSON.parse(text) : {}; } catch { /* not JSON */ }
  if (!r.ok) throw new AuthError(String(j.error_description ?? j.msg ?? j.message ?? j.error ?? 'HTTP ' + r.status));
  return j;
}

const toUser = (u: Record<string, unknown> | undefined): MskUser => {
  const meta = (u?.user_metadata ?? {}) as Record<string, unknown>;
  const email = String(u?.email ?? '');
  return { id: String(u?.id ?? ''), email, name: String(meta.producer_name ?? '') || email.split('@')[0] };
};
const accept = (j: Record<string, unknown>) => {
  const u = toUser(j.user as Record<string, unknown>);
  write({ access: String(j.access_token), refresh: String(j.refresh_token), expires: Date.now() + Number(j.expires_in ?? 3600) * 1000, user: u, ok: Date.now() });
  setUser(u); setState('in');
  schedule();
};

let timer: ReturnType<typeof setTimeout> | undefined;
/** Keeps the token fresh while MSK runs (a refresh a few minutes before it runs out). */
function schedule() {
  clearTimeout(timer);
  const s = read(); if (!s) return;
  timer = setTimeout(() => void refresh(false), Math.max(60_000, s.expires - Date.now() - 300_000));
}
async function refresh(atStart: boolean) {
  const s = read(); if (!s) { if (!bypassed) setState('out'); return; }
  keep = (() => { try { return !!localStorage.getItem(KEY); } catch { return true; } })();
  try {
    accept(await call('token?grant_type=refresh_token', { refresh_token: s.refresh }));
  } catch (e) {
    if (e instanceof AuthError && e.offline && Date.now() - s.ok < OFFLINE_DAYS * 86_400_000) {
      setUser(s.user); setState('in'); return; // offline: the studio still opens
    }
    if (atStart || !(e instanceof AuthError && e.offline)) { write(null); setUser(null); if (!bypassed) setState('out'); }
  }
}

/** At start: tries the saved session (nothing to do when accounts are not connected). */
export function restoreSession() { if (authConfigured()) void refresh(true); }

/** The current account's access token (a Supabase JWT), for authorizing calls to our own Edge
 *  Functions (licensing). Null when signed out. Not a secret to the account's owner, but it proves
 *  who they are to the server, so it is sent only to our own Supabase project over HTTPS. */
export function authAccessToken(): string | null {
  const s = read();
  return s && s.expires > Date.now() - 60_000 ? s.access : s?.access ?? null;
}

/** Friendly words for what Supabase answers. */
export function authMessage(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (e instanceof AuthError && e.offline) return 'No internet connection. Connect and try again.';
  if (/invalid login/i.test(m)) return 'That email and password don’t match an account.';
  if (/not confirmed/i.test(m)) return 'Confirm your email first: open the link we sent you.';
  if (/already registered|already exists/i.test(m)) return 'There is already an account with that email. Sign in instead.';
  if (/password should be|weak/i.test(m)) return 'Pick a stronger password (at least 8 characters).';
  if (/rate limit|too many/i.test(m)) return 'Too many tries. Wait a minute and try again.';
  if (/valid email|invalid email|email address/i.test(m)) return 'That email address doesn’t look right.';
  return m;
}

export async function signIn(email: string, password: string, keepSignedIn: boolean) {
  keep = keepSignedIn;
  accept(await call('token?grant_type=password', { email: email.trim(), password }));
}
/** Creates the account. Returns 'in' when it opens the studio at once, 'confirm' when the email must be confirmed first. */
export async function signUp(name: string, email: string, password: string, keepSignedIn: boolean): Promise<'in' | 'confirm'> {
  keep = keepSignedIn;
  const j = await call('signup', { email: email.trim(), password, data: { producer_name: name.trim() } });
  if (j.access_token) { accept(j); return 'in'; }
  return 'confirm';
}
export async function sendReset(email: string) { await call('recover', { email: email.trim() }); }
export async function signOut() {
  const s = read();
  clearTimeout(timer);
  write(null); setUser(null); setState('out');
  if (s) { try { await call('logout', {}, s.access); } catch { /* signed out here anyway */ } }
}
