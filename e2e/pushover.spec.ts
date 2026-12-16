import { test, expect, Page } from '@playwright/test';

const ready = async (page: Page) => { await expect(page.locator('.status .ok, .status .warn')).toBeVisible({ timeout: 60_000 }); };
const watch = (page: Page) => { const errors: string[] = []; page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); }); return errors; };

test('pushover example: capacity curve on the component, hinges numbered in order, step slider and animation', async ({ page }) => {
  const errors = watch(page);
  await page.addInitScript(() => { localStorage.setItem('nodal.tourDone', '1'); localStorage.setItem('nodal.noUnloadPrompt', '1'); });
  await page.goto('/?example=pushover-frame'); await ready(page);
  // The curve is drawn on the Capacity Curve component.
  const chart = page.locator('.node', { hasText: 'Capacity Curve' }).locator('svg.chart path.curve');
  await expect(chart).toHaveCount(1, { timeout: 30_000 });
  expect((await chart.getAttribute('d'))!.split('L').length).toBe(9);
  // The view opens at the last step with all six hinges numbered.
  const slider = page.locator('input[aria-label="Pushover step"]');
  await expect(slider).toHaveValue('8');
  await expect(page.locator('.v-label.hinge:visible')).toHaveCount(6);
  await expect(page.locator('.v-info')).toContainText('Step 8 of 8');
  await expect(page.locator('.v-info')).toContainText('Reached the target displacement');
  // Back to step 3: two hinges so far.
  await slider.fill('3');
  await expect(page.locator('.v-label.hinge:visible')).toHaveCount(2);
  await expect(page.locator('.v-info')).toContainText('Step 3 of 8');
  await expect(page.locator('.v-info')).toContainText('base shear 377.8 kN');
  await page.locator('.v-toolbar button', { hasText: 'Animate' }).click();
  await page.waitForTimeout(1500);
  // The table of steps in the inspector of the analysis.
  await page.locator('.node', { hasText: 'Pushover Analysis' }).first().locator('.hd').click();
  await page.locator('.ins-head', { hasText: 'Result tables' }).locator('button').click();
  await page.getByLabel('Table', { exact: true }).selectOption('6');
  await expect(page.locator('.table-wrap table tbody tr')).toHaveCount(6);
  expect(errors).toEqual([]);
});
