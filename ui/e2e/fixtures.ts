// Shared set-up for the journeys: a booted app past its opening screen, with the screens as panels
// and windows (Layers off; `layers.spec.ts` has them as sheets), the engine's
// state read straight from the MockBackend (the app's single source of truth, which the page
// publishes on `window.__waveMock` for dev tools), and a guard that fails a test on any uncaught
// page error. Canvas views (Playlist, Piano roll, Channel Rack) are asserted through that state,
// never through pixels.
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import type { StateDto } from '../src/api/types';

export { expect };

/** The engine's current state (what undo, save and playback see), not the UI's optimistic copy. */
export const engine = (page: Page): Promise<StateDto> =>
  page.evaluate(() => (window as unknown as { __waveMock: { getState(): Promise<StateDto> } }).__waveMock.getState());

/** Poll the engine until `pick(state)` passes `check` (an edit is answered asynchronously). */
export const pollEngine = <T>(page: Page, pick: (s: StateDto) => T) => expect.poll(async () => pick(await engine(page)));

/** The centre of a locator's box, in page coordinates. */
export async function centre(l: Locator) {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** The locator's box stays within a pixel of `box0`: polled, so a refit that is still landing
 *  resolves instead of racing the read, and tolerant, because sub-pixel text layout varies a
 *  hair between machines (a 1/16 px of width). A real move — a part shown or hidden — is
 *  way past a pixel and still fails this. */
export async function boxStays(l: Locator, box0: { x: number; y: number; width: number; height: number }) {
  await expect.poll(async () => {
    const b = await l.boundingBox();
    return !!b && Math.abs(b.x - box0.x) < 1 && Math.abs(b.y - box0.y) < 1 && Math.abs(b.width - box0.width) < 1 && Math.abs(b.height - box0.height) < 1;
  }).toBe(true);
}

/** A press-move-release drag with intermediate moves (canvas views act on pointermove, not on the jump). */
export async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, opts: { button?: 'left' | 'right'; steps?: number } = {}) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down({ button: opts.button ?? 'left' });
  await page.mouse.move(to.x, to.y, { steps: opts.steps ?? 8 });
  await page.mouse.up({ button: opts.button ?? 'left' });
}

/** Ctrl on Windows/Linux, Meta on macOS: the app accepts either for its shortcuts. */
export const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

/** The app has loaded and its project is open. `start`: leave the opening screen up. */
export async function booted(page: Page, start = false) {
  await page.waitForFunction(() => !!(window as unknown as { __waveMock?: unknown }).__waveMock && !document.querySelector('#msk-splash'));
  const opening = page.getByRole('dialog', { name: 'What are we making tonight?' });
  await expect(opening).toBeVisible();
  await expect(page.locator('.patselbtn')).toHaveText(/\S/); // the project is in: its pattern has a name
  if (start) return;
  await page.keyboard.press('Escape');
  await expect(opening).toBeHidden();
}

/** One row of the ∞ menu's open page, by its whole label (its shortcut aside). */
export const menuRow = (page: Page, label: string | RegExp) => page.locator('.ampage .amrow').filter({ has: page.getByText(label, { exact: true }) });
/** Open the ∞ menu at a section: Project, Studio, Edit or Guide. */
export async function openMenu(page: Page, section: string) {
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.locator('.amword', { has: page.getByText(section, { exact: true }) }).click();
}
/** Run a command of the ∞ menu: its section, the pages on the way, then the row. */
export async function menu(page: Page, section: string, ...rows: (string | RegExp)[]) {
  await openMenu(page, section);
  for (const r of rows) await menuRow(page, r).click();
}
/** The position strip along the bottom: its time (`1:1:1`, or `COUNT 2`) is its `aria-valuetext`. */
export const songStrip = (page: Page) => page.locator('.songstrip');
export const clockText = async (page: Page) => (await songStrip(page).getAttribute('aria-valuetext')) ?? '';
export const openSettings = (page: Page) => menu(page, 'Studio', 'Studio settings…');
export const openDemo = (page: Page) => menu(page, 'Studio', 'Panel layout', /^Open the demo song/);

/**
 * The bars have refit. A change outside its ticking parts (the unsaved-
 * changes dot after an edit, a button shown or hidden) refits it on the next animation frame,
 * and near a fit level's edge that hides or shows a part (the Ctrl+K key cap is 20 px): a box
 * measured before that frame is not where it ends up. Two frames: the refit's, then its layout.
 */
export async function toolbarSettled(page: Page) {
  await page.evaluate(() => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
}

/** Panels and windows, the Mixer docked under the Playlist, the interface at 100%: the first start's own
 *  arrangement (which lands a moment after the app opens) is behind us. Only until the page has its own
 *  settings: a reload keeps what the journey changed. */
export const settled = (page: Page) => page.addInitScript(() => {
  try {
    if (!localStorage.getItem('wave.layers')) localStorage.setItem('wave.layers', '{"on":false}');
    localStorage.setItem('inf.console', '1');
    localStorage.setItem('inf.drawer', '1');
    // (by default the interface is scaled to fit the screen): a px on screen is a px of the layout
    if (!localStorage.getItem('wave.prefs')) localStorage.setItem('wave.prefs', '{"uiAuto":false,"uiScale":1}');
  } catch { /* private mode */ }
});

export const test = base.extend<{ app: Page }>({
  app: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    // Knob drags lock the pointer. Under the lock a headless browser's synthetic mouse moves report
    // unreliable movementY (whole pixels locally, dropped moves on CI's Linux), so the journeys drive
    // the unlocked drag; the locked path is covered by the unit tests (ui/Knob.test.tsx).
    await page.addInitScript(() => { delete (Element.prototype as { requestPointerLock?: unknown }).requestPointerLock; });
    // no "What's new" and no background update download: the journeys start on the sketch the mock opens with
    await page.addInitScript(() => { try { localStorage.setItem('wave.mock.seen', '999.0.0'); localStorage.setItem('wave.mock.noauto', '1'); } catch { /* private mode */ } });
    await settled(page);
    await page.goto('/');
    await booted(page);
    await use(page);
    expect(errors, 'uncaught errors in the page').toEqual([]);
  },
});
