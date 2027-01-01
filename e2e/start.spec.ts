import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem('nodal.noUnloadPrompt', '1')); });
const now = '.now .ph-table';

test('the first visit: a beam with moment, shear, deflection and reactions in three clicks, then the same as a saved model', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message)); await page.goto('/'); const st = page.locator('.st');
  await expect(st).toContainText('What do you want to work out?'); await expect(page.locator('.tour')).toHaveCount(0);
  await st.getByText('Beam', { exact: true }).click(); await expect(st.locator('input[aria-label="Length"]')).toHaveValue('6'); await st.getByText('Show the results').click(); await expect(st).toHaveCount(0);
  // wL²/8 = 90, wL/2 = 60
  await expect(page.locator(now).first()).toContainText('90 kN·m', { timeout: 20_000 }); await expect(page.locator(now).first()).toContainText('60 kN'); await expect(page.locator(now).last()).toContainText('60 kN');
  await page.locator('.now').getByText('Shear', { exact: true }).click(); await expect(page.locator('.v-info')).toContainText('Shear'); await page.locator('.now').getByText('Deflection').click(); await expect(page.locator('.v-info')).toContainText('deformation');
  await page.waitForTimeout(1500); await page.reload(); await expect(page.locator('.node').first()).toBeVisible(); await expect(st).toHaveCount(0); expect(errors).toEqual([]);
});

test('US units: round numbers, kept for the next project; the form builds in feet and kips', async ({ page }) => {
  await page.goto('/'); const st = page.locator('.st'); await st.getByText('US units').click(); await st.getByText('Beam', { exact: true }).click();
  await expect(st.locator('input[aria-label="Length"]')).toHaveValue('20'); await expect(st).toContainText('kip/ft'); await st.getByText('Show the results').click();
  await expect(page.locator(now).first()).toContainText('75 kip·ft', { timeout: 20_000 }); await expect(page.locator('.node', { hasText: 'Span [ft]' })).toBeVisible();
  await page.getByRole('button', { name: 'File' }).click(); await page.getByText('New project').click(); await expect(page.locator('.node')).toHaveCount(0); await expect(page.getByRole('button', { name: 'Units: US' })).toBeVisible();
  await page.locator('.toast button', { hasText: 'Undo' }).click(); await expect(page.locator('.node', { hasText: 'Span [ft]' })).toBeVisible();
  // A template dropped into a US project is a US template.
  await page.goto('/?new=1'); await expect(page.getByRole('button', { name: 'Units: US' })).toBeVisible(); await page.getByText('Insert a simply supported beam').click(); await expect(page.locator('.node', { hasText: 'Span [ft]' })).toBeVisible(); await expect(page.locator('.node', { hasText: 'I Section' })).toContainText('12 in');
  // So is a component added by hand.
  await page.goto('/?new=1'); await page.keyboard.press('Control+k'); await page.locator('.popup.search input').fill('I Section'); await page.keyboard.press('Enter'); await expect(page.locator('.node')).toHaveCount(1); await expect(page.locator('.node')).toContainText('12 in');
});

test('a concrete section opens with room for its steps, and can be printed', async ({ page }) => {
  await page.goto('/'); await page.locator('.st').getByText('Concrete section').click(); await expect(page.locator('.node', { hasText: 'Strength, step by step' })).toContainText('400.2', { timeout: 20_000 }); await expect(page.locator('.sheet').first()).toBeVisible();
  await page.getByRole('button', { name: 'File' }).click(); await page.getByText('Calculation report').click(); const [file] = await Promise.all([page.waitForEvent('download'), page.getByText('Save PDF').click()]); expect(file.suggestedFilename()).toContain('calculation report.pdf');
});

test('a link to the bridge rating shows only that; Escape closes the start screen; the logo opens it', async ({ page }) => {
  await page.goto('/?bridge'); await expect(page.locator('.st')).toHaveCount(0); await expect(page.locator('.tour')).toHaveCount(0);
  await page.goto('/'); await expect(page.locator('.st')).toBeVisible(); await page.keyboard.press('Escape'); await expect(page.locator('.st')).toHaveCount(0); await page.getByRole('button', { name: 'Start screen' }).click(); await expect(page.locator('.st')).toBeVisible();
});

test('an embedded model has its sliders under the view, and they change the result', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 520 }); await page.goto('/?embed=1&layout=view&example=quick-truss'); const box = page.locator('.embed-inputs'); await expect(box.locator('input[type="range"]').first()).toBeVisible();
  const view = page.locator('.v-info'), before = await view.textContent(); await expect(view).not.toHaveText('', { timeout: 20_000 }); const first = box.locator('.ph-num input').first(), v = Number(await first.inputValue()); await first.fill(String(v * 1.5)); await first.press('Enter'); await expect(view).not.toHaveText(before!, { timeout: 20_000 });
});

test('the search knows the words of the trade', async ({ page }) => {
  await page.goto('/?new=1'); await page.keyboard.press('Control+k'); const s = page.locator('.popup.search'); await s.locator('input').fill('distributed load'); await expect(s.locator('.result').first()).toContainText('Line Load'); await s.locator('input').fill('moment diagram'); await expect(s.locator('.result').first()).toContainText('Result View');
});

test('a worked problem opens by its link, with the values of the hand solution', async ({ page }) => {
  await page.goto('/?problem=propped-cantilever'); await expect(page.locator('.st')).toHaveCount(0); await expect(page.locator(now).first()).toContainText('-90', { timeout: 20_000 }); await expect(page.locator(now).last()).toContainText('45 kN');
  await page.goto('/?problem=no-such-problem'); await expect(page.locator('.st')).toBeVisible();
});
