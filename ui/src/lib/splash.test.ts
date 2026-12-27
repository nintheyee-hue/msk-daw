// @vitest-environment jsdom
// The start-up screen is inline in index.html: what main.tsx and the person at the keyboard rely on.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const html = readFileSync('index.html', 'utf8');
const markup = /<div id="msk-splash"[\s\S]*?<div id="root"><\/div>/.exec(html)![0];
const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1];
type Splash = { stage(s: string): void; ready(): void; fail(): void };
const splash = () => (window as unknown as { __mskSplash: Splash }).__mskSplash;
const el = () => document.getElementById('msk-splash');
const press = (key: string) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

// a canvas that takes every call and has nothing on it
const ctx = new Proxy({}, {
  get: (_, k) => k === 'getImageData' ? () => ({ data: new Uint8ClampedArray(1000 * 620 * 4) }) : k === 'measureText' ? () => ({ width: 100 }) : () => undefined,
  set: () => true,
});
const start = () => { document.body.innerHTML = markup; new Function(script)(); };
const app = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
  app.mockClear();
});
afterEach(() => {
  if (el()) splash().fail();
  vi.runOnlyPendingTimers();
  window.removeEventListener('keydown', app, true);
  window.history.replaceState(null, '', '/');
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('start-up screen', () => {
  it('says what is loading, and cannot be skipped before the app is ready', () => {
    start();
    splash().stage('Loading your project');
    expect(el()!.textContent).toContain('Loading your project');
    press('Enter');
    el()!.click();
    expect(el()!.classList.contains('out')).toBe(false);
  });

  it('leaves on a key once the app is ready, and the app behind never sees that key', () => {
    start();
    window.addEventListener('keydown', app, true);
    splash().ready();
    press('Escape');
    expect(el()!.classList.contains('out')).toBe(true);
    expect(app).not.toHaveBeenCalled();
    press('F9'); // the next one is the app's again
    expect(app).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(el()).toBeNull();
  });

  it('goes away by itself, full, when the start fails', () => {
    start();
    splash().fail();
    expect(el()!.getAttribute('aria-valuenow')).toBe('100');
    vi.advanceTimersByTime(1000);
    expect(el()).toBeNull();
  });

  it('is not shown in a detached window', () => {
    window.history.replaceState(null, '', '/?detached=mixer');
    start();
    expect(el()).toBeNull();
    expect(() => { splash().stage('x'); splash().ready(); }).not.toThrow();
  });
});
