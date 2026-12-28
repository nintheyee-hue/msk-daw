import { engine, expect, MOD, openDemo, openSettings, pollEngine, test } from './fixtures';

test('Settings tabs start at the top after a pointer or keyboard switch', async ({ app }) => {
  await app.setViewportSize({ width: 960, height: 600 });
  await openSettings(app);
  const settings = app.getByRole('dialog', { name: 'Settings' });
  const panel = settings.getByRole('tabpanel');
  const audio = settings.getByRole('tab', { name: 'Audio' });
  const look = settings.getByRole('tab', { name: 'Appearance' });
  const scrollTop = () => panel.evaluate(el => el.scrollTop);
  await expect(settings.getByRole('button', { name: 'Open demo project' })).toHaveCount(0);
  await audio.click();
  await panel.focus();
  await panel.press('End');
  await expect.poll(scrollTop).toBeGreaterThan(0);
  await look.click();
  await expect(panel).toHaveAccessibleName('Appearance');
  await expect.poll(scrollTop).toBe(0);

  await panel.focus();
  await panel.press('End');
  await expect.poll(scrollTop).toBeGreaterThan(0);
  await look.press('ArrowUp');
  await expect(settings.getByRole('tab', { name: 'Editing' })).toBeFocused();
  await expect(panel).toHaveAccessibleName('Editing');
  await expect.poll(scrollTop).toBe(0);
});

test('the demo song opens only after confirming unsaved changes', async ({ app }) => {
  const original = (await engine(app)).project;
  await app.keyboard.press(`${MOD}+k`);
  const palette = app.getByRole('dialog', { name: 'Find a command' });
  await palette.getByRole('searchbox').fill('add marker');
  await palette.getByRole('searchbox').press('Enter');
  await app.locator('.menu input').press('Enter'); // the new marker's name, as offered
  await pollEngine(app, s => s.project.markers?.length ?? 0).toBe((original.markers?.length ?? 0) + 1);
  const askDemo = async () => {
    await openDemo(app);
    await expect(app.getByText(/Save before opening the demo project/)).toBeVisible();
  };
  await askDemo();
  await app.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(app.getByText('Unsaved changes', { exact: true })).toBeHidden();
  expect((await engine(app)).project.markers).toHaveLength((original.markers?.length ?? 0) + 1);

  await askDemo();
  await app.getByRole('button', { name: "Don't save", exact: true }).click();
  await pollEngine(app, s => s.project.clips.length).toBeGreaterThan(original.clips.length);
});

test('Plugin settings remember an extra search folder across tab switches and remove it', async ({ app }) => {
  await openSettings(app);
  const dialog = app.getByRole('dialog', { name: 'Settings' });
  const plugins = dialog.getByRole('tab', { name: 'Plugins', exact: true });
  await plugins.click();
  const find = dialog.getByRole('button', { name: 'Find installed plugins' });
  const search = dialog.getByRole('searchbox', { name: 'Search plugins or vendors…' });
  await search.fill('Xfer');
  await expect(dialog.getByText('Serum', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Pro-Q 3', { exact: true })).toHaveCount(0);
  await search.fill('not-a-plugin-name');
  await expect(dialog.getByRole('status')).toHaveText('No matching plugins.');
  await search.fill('');
  await expect(dialog.getByText('Pro-Q 3', { exact: true })).toBeVisible();
  await find.click();
  await expect(find).toBeEnabled();
  await dialog.getByText('Plugin folders', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Add folder…' }).click();
  await expect(dialog.getByRole('button', { name: /^Remove folder/ })).toHaveCount(1);
  await dialog.getByRole('tab', { name: 'Editing' }).click();
  await plugins.click();
  await dialog.getByText('Plugin folders', { exact: true }).click();
  await dialog.getByRole('button', { name: /^Remove folder/ }).click();
  await expect(dialog.getByRole('button', { name: /^Remove folder/ })).toHaveCount(0);
  await expect(find).toBeEnabled();
});
