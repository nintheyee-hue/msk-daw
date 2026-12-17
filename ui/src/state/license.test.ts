// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Pretend accounts are connected (desktop app) and a user is signed in, so the real licensing logic
// runs instead of the preview's "open straight away".
vi.mock('../auth.config', () => ({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon' }));
vi.mock('../license.config', () => ({ FUNCTIONS_URL: 'https://x.supabase.co/functions/v1', LICENSE_OFFLINE_DAYS: 30, LICENSE_RECHECK_MS: 1e12 }));
vi.mock('../state/auth', () => ({ authConfigured: () => true, authAccessToken: () => 'tok' }));

import { check, deactivateDevice, entitlement, errorDevices, licenseMessage, licenseState, redeemKey } from './license';

const resp = (status: number, body: unknown) => Promise.resolve({ ok: status < 400, status, text: () => Promise.resolve(JSON.stringify(body)) } as Response);

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('msk.device', 'dev-here');
  vi.restoreAllMocks();
});

describe('activation', () => {
  it('redeeming a key opens the studio and lists this device', async () => {
    vi.stubGlobal('fetch', vi.fn(() => resp(200, {
      plan: 'pro', expires: null, maxDevices: 2,
      devices: [{ deviceId: 'dev-here', deviceName: 'Windows PC', lastSeen: Date.now() }],
    })));
    await redeemKey('inf-aaaa-bbbb-cccc-dddd');
    expect(licenseState()).toBe('active');
    const e = entitlement()!;
    expect(e.plan).toBe('pro');
    expect(e.devices.find(d => d.thisDevice)?.deviceName).toBe('Windows PC');
  });

  it('sends the key upper-cased to the activate function', async () => {
    const f = vi.fn((_url: string, init: RequestInit) => { void init; return resp(200, { plan: 'pro', expires: null, maxDevices: 2, devices: [] }); });
    vi.stubGlobal('fetch', f);
    await redeemKey('inf-aaaa-bbbb-cccc-dddd');
    const body = JSON.parse(f.mock.calls[0][1].body as string);
    expect(body.key).toBe('INF-AAAA-BBBB-CCCC-DDDD');
    expect(body.deviceId).toBe('dev-here');
  });

  it('a key on its device limit is refused and hands back the devices to free', async () => {
    vi.stubGlobal('fetch', vi.fn(() => resp(403, {
      error: 'device limit', maxDevices: 2,
      devices: [{ deviceId: 'a', deviceName: 'Studio PC', lastSeen: 0 }, { deviceId: 'b', deviceName: 'Laptop', lastSeen: 0 }],
    })));
    const err = await redeemKey('INF-FULL').catch(e => e);
    expect(licenseMessage(err)).toMatch(/2 devices/);
    expect(errorDevices(err).map(d => d.deviceName)).toEqual(['Studio PC', 'Laptop']);
  });

  it('a key tied to another account is refused with a clear message', async () => {
    vi.stubGlobal('fetch', vi.fn(() => resp(403, { error: 'another account' })));
    const err = await redeemKey('INF-TAKEN').catch(e => e);
    expect(licenseMessage(err)).toMatch(/different account/i);
  });

  it('check() with no activation here shows the activation screen', async () => {
    vi.stubGlobal('fetch', vi.fn(() => resp(200, { active: false })));
    await check(true);
    expect(licenseState()).toBe('none');
  });

  it('keeps the studio open offline when the last check was recent', async () => {
    vi.stubGlobal('fetch', vi.fn(() => resp(200, { plan: 'pro', expires: null, maxDevices: 2, devices: [] })));
    await check(true);                 // good check: stores it
    expect(licenseState()).toBe('active');
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
    await check(false);                // network gone, within grace
    expect(licenseState()).toBe('active');
  });

  it('freeing this device drops back to the activation screen', async () => {
    vi.stubGlobal('fetch', vi.fn(() => resp(200, { ok: true, plan: 'pro', expires: null, maxDevices: 2, devices: [] })));
    await deactivateDevice('dev-here');
    expect(licenseState()).toBe('none');
  });
});
