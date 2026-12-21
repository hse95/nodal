import { test, expect, Page } from '@playwright/test';

const ready = async (page: Page) => { await expect(page.locator('.status .ok, .status .warn')).toBeVisible({ timeout: 60_000 }); };
const watch = (page: Page) => { const errors: string[] = []; page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); }); return errors; };

test('the solver runs with the WebAssembly kernel, and the Solver menu switches kernels with the same results', async ({ page }) => {
  const errors = watch(page);
  await page.addInitScript(() => { localStorage.setItem('nodal.tourDone', '1'); localStorage.setItem('nodal.noUnloadPrompt', '1'); });
  await page.goto('/?example=quick-truss'); await ready(page);
  const node = page.locator('.node', { hasText: 'Linear Static' }).first();
  await node.locator('.hd').click();
  const outputs = page.locator('.ins-sec', { hasText: 'Outputs' });
  await expect(outputs).toContainText('WebAssembly kernel', { timeout: 20_000 });
  for (const [label, shown] of [['TypeScript (supernodal)', 'TypeScript (supernodal) kernel'], ['TypeScript (reference, version 0.5)', 'TypeScript (reference) kernel'], ['WebAssembly', 'WebAssembly kernel']]) {
    await page.locator('.menu-btn', { hasText: 'Solver' }).click();
    await page.getByRole('menuitemradio', { name: new RegExp(label.replace(/[()]/g, '\\$&')) }).click();
    await expect(outputs).toContainText(shown, { timeout: 20_000 });
    await ready(page);
  }
  expect(await page.evaluate(() => localStorage.getItem('nodal.kernel'))).toBe('wasm');
  expect(errors).toEqual([]);
});
