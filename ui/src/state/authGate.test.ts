// @vitest-environment jsdom
// The studio is free: the sign-in and cloud-unlock screens are not forced at startup, they open on
// demand. These are the on-demand controls (auth.ts). In jsdom there is no Tauri, so accounts are
// not "configured" and authState reads 'in' (the preview's open-straight-away), which exercises the
// signed-in arm of openCloudKey; the signed-out arm is a one-line fall-through.
import { beforeEach, describe, expect, it } from 'vitest';
import { authGateMode, cloudIntent, closeAuthGate, openCloudKey, openSignIn, showActivateGate } from './auth';

beforeEach(() => closeAuthGate());

describe('on-demand account screens', () => {
  it('open nothing by default — the studio is free', () => {
    expect(authGateMode()).toBe(null);
    expect(cloudIntent()).toBe(false);
  });

  it('openSignIn opens the login screen with no cloud intent', () => {
    openSignIn();
    expect(authGateMode()).toBe('login');
    expect(cloudIntent()).toBe(false);
  });

  it('openCloudKey goes straight to the cloud-key screen when signed in, and marks the intent', () => {
    openCloudKey();
    expect(authGateMode()).toBe('activate');
    expect(cloudIntent()).toBe(true);
  });

  it('showActivateGate continues to the cloud-key screen after signing in', () => {
    showActivateGate();
    expect(authGateMode()).toBe('activate');
  });

  it('closeAuthGate returns to the studio and clears the cloud intent', () => {
    openCloudKey();
    closeAuthGate();
    expect(authGateMode()).toBe(null);
    expect(cloudIntent()).toBe(false);
  });
});
