import { VOL_UNITY } from '../src/api/types';
import { booted, boxStays, centre, clockText, drag, engine, expect, MOD, pollEngine, test, toolbarSettled } from './fixtures';

test.describe('Transport', () => {
  test('Main volume (the ring in the top bar): up is louder, down is quieter; a double click or Alt+click resets it', async ({ app }) => {
    const vol = app.getByRole('slider', { name: 'Main volume' });
    await expect(vol).toBeVisible();
    const current = () => app.evaluate(() => {
      const mock = (window as unknown as { __waveMock: { programVolume(): Promise<number> } }).__waveMock;
      return mock.programVolume();
    });
    await expect.poll(current).toBe(VOL_UNITY);
    const at = await centre(vol);
    await drag(app, at, { x: at.x, y: at.y + 40 }, { steps: 6 });
    await expect.poll(current).toBeLessThan(VOL_UNITY - 0.05);
    await expect(vol).toHaveAttribute('aria-valuetext', /^[-−]\d/);
    const low = await current();
    await drag(app, at, { x: at.x, y: at.y - 20 }, { steps: 6 });
    await expect.poll(current).toBeGreaterThan(low);
    await vol.dblclick();
    await expect.poll(current).toBe(VOL_UNITY);
    await drag(app, at, { x: at.x, y: at.y + 40 }, { steps: 6 });
    await expect.poll(current).toBeLessThan(VOL_UNITY);
    await vol.click({ modifiers: ['Alt'] });
    await expect.poll(current).toBe(VOL_UNITY);
  });

  test('manual BPM accepts decimals and TAP stays under the cursor across digit counts', async ({ app }) => {
    // Keep the toolbar at its full layout. Responsive breakpoints have their own tests.
    await app.setViewportSize({ width: 1920, height: 900 });
    await app.evaluate(() => document.fonts.ready.then(() => undefined));
    const bpm = app.locator('.botbar .bpm[role="button"]');
    const input = app.getByRole('textbox', { name: 'BPM' });
    const tap = app.locator('[data-tap]');

    await bpm.dblclick();
    await expect(input).toBeFocused();
    await input.fill('90');
    await input.press('Enter');
    await pollEngine(app, s => s.project.bpm).toBe(90);
    // the edit made the project dirty: its dot may refit the toolbar (not what this test is about)
    await expect(app.locator('.topbar .dirty')).toBeVisible();
    await toolbarSettled(app);
    const tapBox = await tap.boundingBox();
    await bpm.dblclick();
    await expect(input).toBeFocused();
    await toolbarSettled(app); // the input's opening may itself refit: let it land before measuring
    await boxStays(tap, tapBox!);
    const openBox = await input.boundingBox();
    await input.fill('100,25');
    await boxStays(input, openBox!); // more digits, same box: the input never grows with its text
    await input.press('Enter');
    await pollEngine(app, s => s.project.bpm).toBe(100.25);
    await expect(bpm).toHaveText('100.25');
    await toolbarSettled(app);
    await boxStays(tap, tapBox!);
    await tap.click();
    await expect(tap).toHaveClass(/\bon\b/);

    await bpm.dblclick();
    await input.fill('1000');
    await input.press('Enter');
    await expect(input).toBeFocused();
    await input.press('Escape');
    await expect(input).toBeHidden();
    await pollEngine(app, s => s.project.bpm).toBe(100.25);

    await app.keyboard.press(`${MOD}+z`);
    await pollEngine(app, s => s.project.bpm).toBe(90);
  });

  test('right-click changes the metronome sound and remembers it across reloads', async ({ app }) => {
    const metro = app.locator('.metrobtn');
    const classic = app.locator('.menu').getByRole('button', { name: 'Classic' });
    const wood = app.locator('.menu').getByRole('button', { name: 'Wood' });
    await metro.click({ button: 'right' });
    await expect(classic).toHaveAttribute('aria-pressed', 'true');
    await wood.click();
    await expect(wood).toHaveAttribute('aria-pressed', 'true');
    await expect(classic).toHaveAttribute('aria-pressed', 'false');
    await app.keyboard.press('Escape');
    await expect(metro).toHaveAttribute('aria-pressed', 'false');

    await app.reload();
    await booted(app);
    await metro.click({ button: 'right' });
    await expect(wood).toHaveAttribute('aria-pressed', 'true');
    await app.keyboard.press('Escape');
    await metro.click();
    await expect(metro).toHaveAttribute('aria-pressed', 'true');
  });

  test('in SONG mode play runs the song clock, stop returns it to the start', async ({ app }) => {
    const play = app.locator('[data-act="play"]');
    await expect.poll(() => clockText(app)).toBe('1:1:1');
    await app.locator('.patsong .song').click();
    await expect(play).toHaveAttribute('title', 'Play / Stop (Space)');
    await play.click();
    await expect(play).toHaveClass(/\bplay\b/);
    await expect.poll(() => clockText(app)).not.toBe('1:1:1'); // the position moved on
    await app.getByRole('button', { name: 'Stop', exact: true }).click();
    await expect(play).not.toHaveClass(/\bplay\b/);
    await expect.poll(() => clockText(app)).toBe('1:1:1');
    await pollEngine(app, s => s.transport.playing).toBe(false);
  });

  test('Space loops the pattern in PAT mode and plays the song in SONG mode', async ({ app }) => {
    const play = app.locator('[data-act="play"]');
    await expect(play).toHaveAttribute('title', /PAT mode/);
    await app.keyboard.press('Space');
    await expect(play).toHaveClass(/\bplay\b/);
    await expect(app.getByText(/Beat looping/)).toBeVisible();
    await app.keyboard.press('Space');
    await expect(play).not.toHaveClass(/\bplay\b/);
    await app.locator('.patsong .song').click();
    await expect(play).toHaveAttribute('title', 'Play / Stop (Space)');
    await app.keyboard.press('Space');
    await expect(play).toHaveClass(/\bplay\b/);
    await pollEngine(app, s => s.transport.playing).toBe(true);
    await app.keyboard.press('Space');
    await pollEngine(app, s => s.transport.playing).toBe(false);
  });
});

test('keyboard: tool keys, the command palette and undo from the keyboard', async ({ app }) => {
  const tools = app.getByRole('radiogroup', { name: 'Playlist tools' });
  await app.keyboard.press('d');
  await expect(tools.getByRole('radio', { name: /^Delete \(D\)/ })).toBeChecked();
  await app.keyboard.press('p');
  await expect(tools.getByRole('radio', { name: /^Draw \(P\)/ })).toBeChecked();

  // Ctrl+K: find a command by typing part of its name, run it with Enter
  await app.keyboard.press(`${MOD}+k`);
  const palette = app.getByRole('dialog', { name: 'Find a command' });
  await expect(palette).toBeVisible();
  await expect(palette.getByRole('searchbox')).toBeFocused();
  await app.keyboard.type('add mark');
  const first = palette.getByRole('option').first();
  await expect(first).toHaveAttribute('aria-selected', 'true');
  await expect(first).toContainText('Add marker');
  await app.keyboard.press('Enter');
  await expect(palette).toBeHidden();
  const markers = () => engine(app).then(s => s.project.markers?.length ?? 0);
  await expect.poll(markers).toBe(1);
  await app.locator('.menu input').press('Enter'); // the new marker's name, as offered

  // the Edit menu's shortcut takes it back
  await app.keyboard.press(`${MOD}+z`);
  await expect.poll(markers).toBe(0);
});
