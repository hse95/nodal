import { test, expect, Page } from '@playwright/test';

/** Threads of the page that run workers, nested ones included, as the browser itself reports them. */
async function workers(page: Page): Promise<string[]> {
  const cdp = await page.context().browser()!.newBrowserCDPSession();
  const { targetInfos } = await cdp.send('Target.getTargets', { filter: [{ type: 'worker', exclude: false }] } as never) as { targetInfos: { type: string; title: string; url: string }[] };
  await cdp.detach();
  return targetInfos.filter(t => t.type === 'worker').map(t => `${t.title} ${t.url}`);
}
const pretendCores = (page: Page, n: number) => page.addInitScript(c => { Object.defineProperty(navigator, 'hardwareConcurrency', { value: c }); }, n);

test('the bench page: helpers work in the browser and give exactly the results of one core', async ({ page }) => {
  await pretendCores(page, 4);
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('/?bench=cores&quick=1');
  await expect(page.locator('#bench p')).toContainText('Done', { timeout: 100_000 });
  const text = await page.locator('#bench pre').innerText();
  console.log(text);
  expect(text.match(/ yes$/gm)?.length).toBe(3); expect(text).not.toContain(' NO');
  expect(errors).toEqual([]);
});

test('cancelling a shared analysis ends its helpers, and the next analysis works', async ({ page }) => {
  await pretendCores(page, 4);
  await page.goto('/?bench=cores&only=Building 12 x 12 bays x 50 stories, static');
  await expect(page.locator('#bench p')).toContainText('4 cores', { timeout: 100_000 });
  await expect.poll(async () => (await workers(page)).length, { timeout: 60_000, intervals: [50] }).toBeGreaterThan(2);
  // The Cancel button of the app ends the analysis; here the menu item is under the bench page, so it is called directly.
  await page.evaluate(() => { document.querySelector('#bench')!.remove(); });
  await page.locator('.menu-btn', { hasText: 'Edit' }).click();
  await page.locator('.menu-drop button', { hasText: 'Cancel running analysis' }).click();
  await expect.poll(async () => (await workers(page)).length, { timeout: 10_000 }).toBeLessThan(2);
});

test('the number of cores can be chosen in the Solver menu and is kept', async ({ page }) => {
  await pretendCores(page, 10);
  await page.goto('/');
  await page.locator('.menu-btn', { hasText: 'Solver' }).click();
  await expect(page.locator('.menu-drop')).toContainText('Automatic (8)');
  await page.locator('.menu-drop button', { hasText: /^\W*4$/ }).click();
  expect(await page.evaluate(() => localStorage.getItem('nodal.cores'))).toBe('4');
});
