import { expect, test } from './fixtures';

// MSK has no Ask ChatGPT: no toolbar button, and F1 opens the keyboard shortcuts instead
test('there is no Ask ChatGPT button, and F1 opens the keyboard shortcuts', async ({ app }) => {
  await expect(app.getByRole('button', { name: 'Ask ChatGPT', exact: true })).toHaveCount(0);
  await app.keyboard.press('F1');
  await expect(app.getByText('Keyboard shortcuts').first()).toBeVisible();
});
