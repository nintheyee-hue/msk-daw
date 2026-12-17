import { beforeEach, describe, expect, it, vi } from 'vitest';

// The interface scale is a saved choice: one the user picked is kept as it is, and a value the
// app no longer offers (a hand-edited or older profile) falls back to the default.
const zooms: number[] = [];
// the backend is not up when initPrefs runs at startup: it resolves later
let up: () => void = () => {};
vi.mock('../api/backend', () => ({ getBackend: () => new Promise(res => { up = () => res({ win: { setZoom: async (z: number) => { zooms.push(z); return true; } } }); }) }));
vi.mock('./actions', () => ({ recoveryTick: async () => {} }));
vi.mock('./ui', () => ({ U: {} }));
vi.mock('./fullscreen', () => ({ setFullscreen: async () => {} }));

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});

async function boot(saved: object) {
  store.clear();
  store.set('wave.prefs', JSON.stringify(saved));
  vi.resetModules();
  const m = await import('./prefs');
  m.initPrefs();
  return m;
}

describe('interface scale preference', () => {
  beforeEach(() => store.clear());

  it('defaults to 90% (zoomed out) and offers it among the scales', async () => {
    const m = await boot({});
    expect(m.prefs().uiScale).toBe(0.9);
    expect(m.UI_SCALES).toContain(0.9);
  });

  it('moves a saved 100% to 90% once, then keeps what the user picks', async () => {
    let m = await boot({ uiScale: 1 });
    expect(m.prefs().uiScale).toBe(0.9);
    // the next launch: the migration flag is kept, the user picked 100% again
    store.set('wave.prefs', JSON.stringify({ uiScale: 1 }));
    vi.resetModules();
    m = await import('./prefs');
    m.initPrefs();
    expect(m.prefs().uiScale).toBe(1);
  });

  it('keeps a scale the user chose', async () => {
    const m = await boot({ uiScale: 1.25 });
    expect(m.prefs().uiScale).toBe(1.25);
  });

  it('applies the saved scale once the backend is up (not 100% on every launch)', async () => {
    zooms.length = 0;
    await boot({ uiScale: 1.25 });
    expect(zooms).toEqual([]);
    up();
    await new Promise(r => setTimeout(r, 0));
    expect(zooms).toEqual([1.25]);
  });

  it('falls back to the default for a scale that is not offered', async () => {
    for (const bad of [1.05, 0, -1, 'big', null]) {
      const m = await boot({ uiScale: bad });
      expect(m.prefs().uiScale).toBe(0.9);
    }
  });

  it('saves a change for the next start', async () => {
    const m = await boot({});
    m.setPref('uiScale', 1.1);
    expect(JSON.parse(store.get('wave.prefs')!).uiScale).toBe(1.1);
  });
});

describe('plugin icons preference', () => {
  it('always draws plugins by their kind (Infinite Audios has no initials option)', async () => {
    expect((await boot({})).prefs().pluginIcons).toBe('glyph');
    expect((await boot({ pluginIcons: 'letters' })).prefs().pluginIcons).toBe('glyph');
  });

  it('falls back to the kind of plugin for a value it does not know', async () => {
    expect((await boot({ pluginIcons: 'logos' })).prefs().pluginIcons).toBe('glyph');
  });
});

describe('channel rack icons preference', () => {
  it('icons show unless the user turned them off, and an off stays for the next start', async () => {
    expect((await boot({})).prefs().rackIcons).toBe(true);
    expect((await boot({ rackIcons: false })).prefs().rackIcons).toBe(false);
  });

  it('saves a change for the next start', async () => {
    const m = await boot({});
    m.setPref('rackIcons', false);
    expect(JSON.parse(store.get('wave.prefs')!).rackIcons).toBe(false);
  });
});

describe('the automatic interface size', () => {
  it('shows a full HD screen a step larger than 100 %, so the small labels are readable', async () => {
    const m = await boot({});
    expect(m.autoScale({ w: 1700, h: 960 })).toBe(1.1); // 1920 × 1080 at 100 %, frame and taskbar off
    expect(m.autoScale({ w: 1550, h: 870 })).toBe(1);
  });
  it('still shrinks a laptop window to fit, and stays within its limits', async () => {
    const m = await boot({});
    expect(m.autoScale({ w: 1366, h: 700 })).toBe(0.8);
    expect(m.autoScale({ w: 800, h: 400 })).toBe(0.65); // the 67 % floor, in 5 % steps
    expect(m.autoScale({ w: 3800, h: 2000 })).toBe(1.25);
  });
});
