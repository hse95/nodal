import { readFileSync } from 'node:fs';
import { test, expect, Page } from '@playwright/test';

/** Version 0.15: the calculation report, the influence line component, and the removed stiffness window. */
function watch(page: Page): string[] { const errors: string[] = []; page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); }); page.on('pageerror', e => errors.push(String(e))); return errors; }
const open = async (page: Page, url: string) => { await page.addInitScript(() => { localStorage.setItem('nodal.tourDone', '1'); }); await page.goto(url); await expect(page.locator('.status .ok, .status .warn')).toBeVisible({ timeout: 60_000 }); };

test('the calculation report of a checked beam is saved as a PDF', async ({ page }) => {
  const errors = watch(page); await open(page, '/?example=steel-beam');
  await page.locator('.menu-btn', { hasText: 'Help' }).click(); await expect(page.locator('.menu-drop')).not.toContainText('Stiffness method'); await page.keyboard.press('Escape');
  await page.locator('.menu-btn', { hasText: 'File' }).click(); await page.locator('.menu-drop button', { hasText: 'Calculation report' }).click();
  const d = page.locator('.dialog'); await expect(d).toContainText('Also included: 1 code check.'); await expect(d.locator('fieldset')).toContainText('Linear Static');
  await d.locator('label', { hasText: 'Prepared by' }).locator('input').fill('A. Engineer');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/dialog.png` });
  const [file] = await Promise.all([page.waitForEvent('download'), d.locator('button', { hasText: 'Save PDF' }).click()]);
  expect(file.suggestedFilename()).toBe('Steel beam from loads to a calculation report - calculation report.pdf');
  const text = readFileSync((await file.path())!).toString('latin1');
  expect(text.startsWith('%PDF-1.4')).toBe(true); expect(text).toContain('prepared by A. Engineer'); expect(text).toContain('Flexure about the strong axis'); expect(text).toContain('passes these checks');
  expect(errors).toEqual([]);
});
test('an influence line is drawn on the component and in the 3D view, and follows the section', async ({ page }) => {
  const errors = watch(page); await open(page, '/?example=influence');
  await expect(page.locator('.node.error')).toHaveCount(0); await expect(page.locator('svg.chart[aria-label="Influence Line"] .curve')).toHaveCount(2);
  const panel = page.locator('.node', { hasText: 'Largest ordinate' }); await expect(panel).toContainText('4.128');
  if (process.env.SHOTS) { await page.waitForTimeout(1200); await page.screenshot({ path: `${process.env.SHOTS}/influence.png` }); }
  const slider = page.locator('.node', { hasText: 'Section, as a share' }).locator('input[type="range"]'); await slider.focus(); await page.keyboard.press('ArrowRight');
  await expect(panel).not.toContainText('4.128'); expect(errors).toEqual([]);
});
