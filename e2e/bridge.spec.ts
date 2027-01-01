import { expect, test } from '@playwright/test';
/** One bridge as the public service answers it. */
const answer = { features: [{ attributes: { STATE_CODE_001: '20', COUNTY_CODE_003: '161', STRUCTURE_NUMBER_008: '000000000810420', FACILITY_CARRIED_007: 'RS 1925', FEATURES_DESC_006A: 'SILVER CREEK', LATDD: 39.229628, LONGDD: -96.726067, YEAR_BUILT_027: 2008, YEAR_RECONSTRUCTED_106: 0, DESIGN_LOAD_031: '5', STRUCTURE_KIND_043A: '2', STRUCTURE_TYPE_043B: '01', MAIN_UNIT_SPANS_045: 3, APPR_SPANS_046: 0, MAX_SPAN_LEN_MT_048: 13.4, STRUCTURE_LEN_MT_049: 34.3, ROADWAY_WIDTH_MT_051: 11, DECK_WIDTH_MT_052: 11.6, DEGREES_SKEW_034: 15, SURFACE_TYPE_108A: '0', SUPERSTRUCTURE_COND_059: '8', OPR_RATING_METH_063: '1', OPERATING_RATING_064: 77, INV_RATING_METH_065: '1', INVENTORY_RATING_066: 46.1 } }] };
test('Bridge Rating: a sample, a bridge from the public record, a truck, a value from plans, and the same rating every time', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => { localStorage.setItem('nodal.tourDone', '1'); localStorage.setItem('nodal.noUnloadPrompt', '1'); });
  await page.route('**/NTAD_National_Bridge_Inventory/**', r => r.fulfill({ json: answer, headers: { 'access-control-allow-origin': '*' } }));
  await page.goto('/'); await page.getByRole('button', { name: 'Bridge Rating' }).click();
  const id = page.locator('.br-finger b'), big = page.locator('.br-big b').first(); await expect(page.locator('.br h2')).toHaveText('McDowell Creek bridge'); await expect(big).toHaveText('26.8', { timeout: 30_000 }); const first = await id.textContent();
  await page.getByLabel('Find a bridge').fill('810420'); await page.getByRole('button', { name: 'Find', exact: true }).click(); await expect(page.locator('.br h2')).toHaveText('Silver Creek bridge'); await expect(big).toHaveText('36.0', { timeout: 30_000 }); await expect(page.locator('.br-b.off b').first()).toHaveText('50.8');
  await page.getByLabel('Bottom bars of the spans').fill('1.9'); await page.getByLabel('Bottom bars of the spans').press('Enter'); await expect(page.getByText('Given by you', { exact: true })).toBeVisible(); await expect(id).not.toHaveText(first!);
  await page.getByRole('button', { name: /McDowell Creek/ }).click(); await expect(big).toHaveText('26.8', { timeout: 30_000 }); await expect(id).toHaveText(first!);
  await page.getByLabel('Weight of the truck').fill('3'); await page.getByRole('button', { name: 'Drive a truck across' }).click(); await expect.poll(async () => Number((await page.locator('.br-live b').textContent())!.match(/\d+/)?.[0]), { timeout: 60_000 }).toBeGreaterThan(44);
  const [tab] = await Promise.all([page.context().waitForEvent('page'), page.getByRole('button', { name: 'Report', exact: true }).click()]); await expect(tab.locator('h1')).toContainText('810270'); await expect(tab.locator('body')).toContainText(first!);
  await page.keyboard.press('Escape'); await expect(page.locator('.br')).toHaveCount(0); expect(errors).toEqual([]);
});
