import { test, expect, Page } from '@playwright/test';

const ready = async (page: Page) => { await expect(page.locator('.status .ok, .status .warn')).toBeVisible({ timeout: 60_000 }); };
const watch = (page: Page) => { const errors: string[] = []; page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); }); return errors; };

test('seismic example: participation table, time history plot, frame slider and animation', async ({ page }) => {
  const errors = watch(page);
  await page.addInitScript(() => { localStorage.setItem('nodal.tourDone', '1'); localStorage.setItem('nodal.noUnloadPrompt', '1'); });
  await page.goto('/?example=seismic-frame'); await ready(page);
  await expect(page.locator('.node', { hasText: 'Modal participation' }).locator('table')).toContainText('0.916754', { timeout: 30_000 });
  // The Plot draws the roof displacement at every time step (6 s at 0.005 s: 1201 points).
  const curve = page.locator('.node', { hasText: 'Roof displacement' }).locator('svg.chart path.curve');
  await expect(curve).toHaveCount(1);
  expect((await curve.getAttribute('d'))!.split('L').length).toBe(1201);
  // The view opens at the peak; the slider moves through the stored frames.
  const slider = page.locator('input[aria-label="Time history frame"]');
  await expect(page.locator('.v-step b')).toContainText('Peak: t = 1.920 s');
  await slider.fill('51');
  await expect(page.locator('.v-step b')).toContainText('t = 3.000 s');
  await expect(page.locator('.v-info')).toContainText('Case t = 3.000 s');
  await page.locator('.v-toolbar button', { hasText: 'Animate' }).click();
  const canvas = page.locator('.viewport canvas').first();
  await page.waitForTimeout(500);
  const a = await canvas.screenshot(); await page.waitForTimeout(400); const b = await canvas.screenshot();
  expect(Buffer.compare(a, b)).not.toBe(0);
  expect(errors).toEqual([]);
});
