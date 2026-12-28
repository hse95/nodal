import { test, expect } from '@playwright/test';

test('the first visit: the tour builds a frame, animates it, lets the assistant build one, and explains the key', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem('nodal.noUnloadPrompt', '1'));
  await page.goto('/');
  const tour = page.locator('.tour'), next = tour.locator('.row button').last(), nodes = page.locator('.node');
  await expect(tour).toContainText('Welcome to Nodal'); await next.click();
  await expect(tour).toContainText('Geometry from sliders'); await expect(nodes).toHaveCount(3); await expect(page.locator('.tour-spot')).toBeVisible();
  await next.click(); await expect(nodes).toHaveCount(7);
  await next.click(); await next.click(); await expect(tour).toContainText('Solve and see the forces');
  await expect(page.locator('.v-info')).toContainText('Bending moment', { timeout: 20_000 });
  await expect(page.locator('.node[data-node="ex_sum"]')).toContainText('2340');
  await next.click(); await expect(page.locator('.v-info')).toContainText('Mode 1'); await expect(page.locator('.v-results button[aria-label="Animate"]')).toHaveAttribute('aria-pressed', 'true');
  // The assistant: this browser has no built-in model, so the tour says so and offers the example without AI.
  await next.click(); await expect(page.locator('.assistant')).toBeVisible(); await expect(nodes).toHaveCount(0);
  await expect(tour).toContainText('Gemini Nano'); await expect(tour).toContainText('not an AI model');
  await tour.locator('button', { hasText: 'Show the example without AI' }).click();
  await expect(tour).toContainText('Your frame is on the canvas', { timeout: 20_000 }); expect(await nodes.count()).toBeGreaterThan(10);
  // Claude: where the key comes from and where it goes. No request is made.
  await next.click(); await expect(tour).toContainText('Create key'); await expect(page.locator('input[aria-label="Anthropic API key"]')).toBeVisible();
  expect(await tour.locator('a').evaluateAll(l => l.map(a => (a as HTMLAnchorElement).href))).toEqual(['https://platform.claude.com/', 'https://platform.claude.com/settings/keys']);
  await next.click(); await tour.locator('button', { hasText: 'Frame with dampers' }).click();
  await expect(tour).toHaveCount(0); await expect(page.locator('.node', { hasText: 'Damper' }).first()).toBeVisible();
  expect(errors).toEqual([]);
  // A second visit opens the work, not the tour; Help brings the tour back.
  await page.reload(); await expect(page.locator('.node').first()).toBeVisible(); await expect(tour).toHaveCount(0);
});

test('Back and Skip work, and the engine the user chose is not changed by the tour', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('nodal.noUnloadPrompt', '1'); });
  await page.goto('/'); const tour = page.locator('.tour'), row = tour.locator('.row button');
  for (let i = 0; i < 6; i++) await row.last().click();
  await expect(tour).toContainText('Let the assistant build one'); await tour.locator('button', { hasText: 'Back' }).click();
  await expect(tour).toContainText('Watch it move'); await expect(page.locator('.node')).toHaveCount(23);
  await tour.locator('button', { hasText: 'Skip the tour' }).click(); await expect(tour).toHaveCount(0);
  expect(await page.evaluate(() => [localStorage.getItem('nodal.ai.engine'), localStorage.getItem('nodal.tourDone')])).toEqual([null, '1']);
});
