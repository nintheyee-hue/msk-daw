// An update (a start that is not the first one, so the automatic check runs; the mock always finds a
// newer version): the pop-up offers it with its notes, Later leaves a button for it in the top bar that
// fits every window size and opens the offer again, and Update now restarts into the new version.
// Not `fixtures.ts`' app, whose start skips the check.
import { expect, test, type Page } from '@playwright/test';
import { booted, openDemo } from './fixtures';

async function boot(page: Page, size: { width: number; height: number }) {
  await page.setViewportSize(size);
  await page.addInitScript(() => { if (!sessionStorage.getItem('booted')) { localStorage.setItem('wave.mock.seen', '0.9.2'); sessionStorage.setItem('booted', '1'); } });
  await page.goto('/');
}
const offer = (page: Page) => page.getByRole('dialog', { name: 'Update available' });

for (const size of [{ width: 1920, height: 1080 }, { width: 1366, height: 768 }, { width: 1100, height: 700 }, { width: 760, height: 600 }]) {
  test(`Later leaves the update in the top bar, whole and on screen, at ${size.width} px`, async ({ page }) => {
    await boot(page, size);
    await expect(offer(page)).toBeVisible({ timeout: 30_000 });
    await expect(offer(page).getByRole('button', { name: 'Update now' })).toBeFocused();
    await expect(offer(page).locator('.notes li').first()).toBeVisible();
    await offer(page).getByRole('button', { name: 'Later' }).click();
    await expect(offer(page)).toBeHidden();
    const update = page.locator('.topbar').getByRole('button', { name: /^Update \d/ });
    await expect(update).toBeVisible();
    // the status line keeps its room for what the last action did
    await expect(page.locator('.bbstatus').getByRole('button', { name: /^Update/ })).toHaveCount(0);
    const b = (await update.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(size.width);
    expect(b.height).toBeGreaterThanOrEqual(20);
    // nothing of the bar lies over it, and the bar did not grow past the window
    expect(await update.evaluate(e => { const r = e.getBoundingClientRect(), top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!top && e.contains(top); })).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await update.click();
    await expect(offer(page)).toBeVisible();
  });
}

test('Update now restarts into the new version, straight into the app', async ({ page }) => {
  await boot(page, { width: 1366, height: 768 });
  await offer(page).getByRole('button', { name: 'Update now' }).click({ timeout: 30_000 });
  // the restarted app knows itself as the new version: nothing to offer, and no window of notes in the way
  await expect.poll(() => page.evaluate(() => localStorage.getItem('wave.mock.seen')).catch(() => null), { timeout: 30_000 }).toBe('0.9.3');
  await booted(page);
  await expect(offer(page)).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: /What.s new/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Update/ })).toHaveCount(0);
});

test('a long readout (the demo project) has the status line to itself', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.addInitScript(() => { localStorage.setItem('wave.mock.seen', '999.0.0'); localStorage.setItem('wave.mock.noauto', '1'); });
  await page.goto('/');
  await booted(page);
  await openDemo(page);
  const readout = page.locator('.bbstatus .readout');
  await expect(readout).toHaveText(/^Demo project/);
  await expect(readout).toHaveAttribute('title', /^Demo project/); // the full readout on hover
  const line = (await page.locator('.bbstatus').boundingBox())!, r = (await readout.boundingBox())!;
  expect(r.x).toBeGreaterThanOrEqual(line.x - 1);
  expect(r.x + r.width).toBeLessThanOrEqual(line.x + line.width + 1);
});
