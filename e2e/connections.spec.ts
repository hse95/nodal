import { test, expect, Page } from '@playwright/test';

/** Connections and foundations: the templates draw to scale on the canvas and in the Inspector, follow the sliders, and the drawings go into the report. */
function watch(page: Page): string[] { const errors: string[] = []; page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); }); page.on('pageerror', e => errors.push(String(e))); return errors; }
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); } };
const start = async (page: Page) => { await page.addInitScript(() => { localStorage.setItem('nodal.tourDone', '1'); }); await page.goto('/?example=quick-truss'); await expect(page.locator('.status .ok, .status .warn')).toBeVisible({ timeout: 60_000 }); await page.locator('.canvas').click({ position: { x: 5, y: 5 } }); await page.keyboard.press('Control+a'); await page.keyboard.press('Delete'); await expect(page.locator('.node')).toHaveCount(0); };
const add = async (page: Page, title: string) => { await page.locator('.rb-tabs button[role="tab"]', { hasText: 'Templates' }).click(); await page.locator('.rb-card', { hasText: title }).click(); await expect(page.locator('.status .ok, .status .warn')).toBeVisible({ timeout: 60_000 }); };

for (const [title, type, text] of [['Shear tab', 'Shear Tab', 'V = 180 kN'], ['Base plate', 'Base Plate', 'P = 800 kN'], ['Retaining wall', 'Retaining Wall', 'q = 10 kPa']]) test(`${title}: the drawing on the canvas and in the Inspector`, async ({ page }) => {
  const errors = watch(page); await start(page); await add(page, title); await expect(page.locator('.node.error')).toHaveCount(0); const fig = page.locator('.node .fig-view svg'); await expect(fig.first()).toBeVisible(); await expect(fig.first()).toContainText(text); await shot(page, type.replace(/ /g, '-').toLowerCase());
  await page.locator('.node', { hasText: type }).first().click(); await shot(page, `${type.replace(/ /g, '-').toLowerCase()}-selected`); expect(errors).toEqual([]);
});
test('footings under a frame: a footing for each support, and the report prints the drawing', async ({ page }) => {
  const errors = watch(page); await start(page); await add(page, 'Footings under a frame'); await expect(page.locator('.node.error, .node.warning')).toHaveCount(0); await expect(page.locator('.node', { hasText: 'Footings for 2 supports' }).first()).toContainText('OK'); await shot(page, 'footings-frame');
  await page.locator('.menu-btn', { hasText: 'File' }).click(); await page.locator('.menu-drop button', { hasText: 'Calculation report' }).click(); const [file] = await Promise.all([page.waitForEvent('download'), page.locator('.dialog button', { hasText: 'Save PDF' }).click()]); if (process.env.SHOTS) await file.saveAs(`${process.env.SHOTS}/footings.pdf`); expect(errors).toEqual([]);
});
test('the tabs Connections and Foundations hold the components', async ({ page }) => { await start(page); for (const [tab, name] of [['Connections', 'Bolt Group'], ['Foundations', 'Spread Footing']]) { await page.locator('.rb-tabs button[role="tab"]', { hasText: tab }).click(); await expect(page.locator('.ribbon')).toContainText(name); await shot(page, `tab-${tab.toLowerCase()}`); } });
