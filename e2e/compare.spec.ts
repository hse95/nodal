import { expect, test } from '@playwright/test';
/** Compare Designs: the panel over the canvas, a small run, and a design that becomes the model. */
test('compares designs, puts one in the model and takes it back', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('/?example=compare-frames');
  const panel = page.getByRole('region', { name: 'Compare designs' }); await expect(panel).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByRole('button', { name: 'Run (300 designs)' })).toBeEnabled({ timeout: 60_000 });
  for (const [name, values] of [['Bay width', '6, 12'], ['Column shape', 'W10x33, W12x79'], ['Beam shape', 'W12x26, W21x68']]) { const f = panel.getByRole('textbox', { name: `Values of ${name}` }); await f.fill(values); await f.blur(); }
  // A value that is not in the list is explained and stops the run.
  const beam = panel.getByRole('textbox', { name: 'Values of Beam shape' }); await beam.fill('W99'); await beam.blur();
  await expect(panel.getByText('"W99" is not in the list')).toBeVisible(); await expect(panel.locator('.cmp-hd .primary')).toBeDisabled(); await beam.fill('W12x26, W21x68'); await beam.blur();
  await panel.getByRole('button', { name: 'Run (24 designs)' }).click();
  await expect(panel.getByText(/24 designs, \d+ meet every limit/)).toBeVisible({ timeout: 90_000 });
  await expect(panel.getByText('Best: Chevron-braced, 6 m, W10x33, W12x26')).toBeVisible();
  await expect(panel.locator('circle.d')).toHaveCount(24);
  // Hide a system; the table and the plot follow.
  await panel.getByRole('button', { name: 'X-braced', exact: true }).click(); await expect(panel.locator('circle.d')).toHaveCount(16); await panel.getByRole('button', { name: 'X-braced', exact: true }).click();
  await panel.getByRole('button', { name: 'Use this design' }).click(); await expect(panel.getByRole('button', { name: 'In the model' })).toBeVisible();
  await expect(page.getByText('Chevron-braced: view').first()).toBeAttached();
  await expect(panel.getByText('The model changed after this comparison')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Close and show the canvas' }).click(); await expect(panel).toHaveCount(0);
  const slider = page.locator('.node', { hasText: 'Bay width' }).locator('input[type=range]').first(); await expect(slider).toHaveValue('6');
  await page.keyboard.press('Control+z'); await expect(slider).toHaveValue('8');
  // A change of the model marks the comparison as out of date.
  await page.locator('.node', { hasText: 'Wind on columns' }).locator('input[type=range]').first().fill('9'); await page.waitForTimeout(500);
  await page.locator('.cmp-node button').dispatchEvent('click'); await expect(panel.getByText('The model changed after this comparison')).toBeVisible({ timeout: 30_000 });
  // The CSV has a line for every design.
  const [file] = await Promise.all([page.waitForEvent('download'), panel.getByRole('button', { name: 'Save as CSV' }).click()]);
  const text = await (await import('node:fs/promises')).readFile((await file.path())!, 'utf8'); expect(text.trim().split('\n').length).toBe(25);
  expect(errors).toEqual([]);
});
