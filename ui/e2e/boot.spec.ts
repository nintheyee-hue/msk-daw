import { booted, clockText, engine, expect, openDemo, test } from './fixtures';

const DEMO = 'Demo';

test('the app opens on its opening screen, over the sketch project with its main views', async ({ app }) => {
  // (the fixture has closed the opening screen)
  await expect(app.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
  for (const w of ['Mixer', 'Playlist', 'Piano roll', 'Channel rack']) await expect(app.getByRole('group', { name: 'Windows' }).getByRole('button', { name: w, exact: true })).toBeVisible();
  await expect(app.getByRole('radiogroup', { name: 'Playlist tools' })).toBeVisible();
  await expect(app.getByText('Ready', { exact: true })).toBeVisible();
  expect(await clockText(app)).toBe('1:1:1');
  // the Playlist lists the project's tracks, the Mixer its inserts, the Sound Vault its patterns
  const s = await engine(app);
  await expect(app.locator('.lane .inf-lane-name')).toHaveText(s.project.tracks.map(t => t.name));
  await expect(app.locator('.strip[data-ins]')).toHaveCount(s.project.inserts.length);
  for (const p of s.project.patterns) await expect(app.locator('.browser').getByText(p.name, { exact: true }).first()).toBeVisible();
});

test('the opening screen: the menu waits behind it, its choices are reached with the keyboard, Escape closes it', async ({ page }) => {
  await page.goto('/');
  await booted(page, true);
  const opening = page.getByRole('dialog', { name: 'What are we making tonight?' });
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  await expect(menu).toBeDisabled();
  // every choice is reached with the keyboard
  await opening.getByRole('button', { name: /^Make a beat/ }).focus();
  await page.keyboard.press('Tab');
  await expect(opening.getByRole('button', { name: /^Record vocals/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(opening).toBeHidden();
  await expect(menu).toBeEnabled();
});

test('opening a song from the opening screen or with Ctrl+O shows the song, not the opening screen over it', async ({ page }) => {
  await page.goto('/');
  await booted(page, true);
  const opening = page.getByRole('dialog', { name: 'What are we making tonight?' });
  await opening.locator('.st-song').filter({ hasText: DEMO }).first().click();
  await expect(opening).toBeHidden();
  await expect.poll(async () => (await engine(page)).path ?? '').toContain(DEMO);
  // a new song starts on it again; Ctrl+O from there opens over it
  await page.keyboard.press('Control+Shift+N');
  await expect(opening).toBeVisible();
  await page.keyboard.press('Control+o');
  await expect(opening).toBeHidden();
  await expect.poll(async () => !!(await engine(page)).path).toBe(true);
});

test('the demo song replaces the sketch, starts its own history and is not covered by the opening screen', async ({ app }) => {
  const sketch = await engine(app);
  await openDemo(app);
  await expect.poll(async () => (await engine(app)).project.clips.length).toBeGreaterThan(sketch.project.clips.length);
  await expect(app.getByRole('dialog', { name: 'What are we making tonight?' })).toBeHidden();
  const { project, canUndo } = await engine(app);
  expect(canUndo).toBe(false);
  await expect(app.locator('.browser').getByText(project.patterns[0].name, { exact: true }).first()).toBeVisible();
});
