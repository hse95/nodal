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
  await page.goto('/?new=1');
  await page.locator('.menu-btn', { hasText: 'Solver' }).click();
  await expect(page.locator('.menu-drop')).toContainText('Automatic (8)');
  await page.locator('.menu-drop button', { hasText: /^\W*4$/ }).click();
  expect(await page.evaluate(() => localStorage.getItem('nodal.cores'))).toBe('4');
});

test('a helper that crashes: the analysis still finishes with the right result and says so', async ({ page }) => {
  await pretendCores(page, 4);
  // The solver worker gets a Worker of its own that starts helpers which throw as soon as they get a message.
  await page.addInitScript(() => {
    const W = window.Worker;
    window.Worker = class extends W {
      constructor(url: string | URL, o?: WorkerOptions) {
        const real = new URL(url, location.href).href;
        super(real.includes('/worker-') ? URL.createObjectURL(new Blob([`
          const W = self.Worker, early = [], keep = e => early.push(e.data);
          self.Worker = class { constructor() { return new W(URL.createObjectURL(new Blob(["onmessage = () => { throw new Error('broken on purpose'); }"]))); } };
          addEventListener('message', keep);
          await import(${JSON.stringify(real)});
          removeEventListener('message', keep); for (const data of early) self.onmessage({ data });`], { type: 'text/javascript' })) : real, { ...o, type: 'module' });
      }
    };
  });
  await page.goto('/?bench=cores&quick=1&only=Plate');
  await expect(page.locator('#bench p')).toContainText('Done', { timeout: 60_000 });
  const text = await page.locator('#bench pre').innerText();
  expect(text).toMatch(/ yes$/m); expect(text).toContain('done on one core: ');
  await expect.poll(async () => (await workers(page)).length, { timeout: 5_000 }).toBe(1);
});

test('the optimizer finds exactly the same design with one core and with four', async ({ page }) => {
  test.setTimeout(300_000); // two whole optimizations; a slow CI machine needs about two minutes for them
  await pretendCores(page, 4);
  const best: string[] = [];
  for (const cores of ['1', '4']) {
    await page.addInitScript(c => { localStorage.setItem('nodal.tourDone', '1'); localStorage.setItem('nodal.noUnloadPrompt', '1'); localStorage.setItem('nodal.cores', c); }, cores);
    await page.goto('/?example=evolve-beam');
    await expect(page.locator('.status .ok, .status .warn')).toBeVisible({ timeout: 60_000 });
    await page.locator('.node', { hasText: 'Evolutionary Optimizer' }).locator('.hd').click();
    const field = (label: string) => page.locator('.inspector label.field', { hasText: label }).locator('input');
    await field('Population').fill('8'); await field('Population').blur();
    await field('Generations').fill('4'); await field('Generations').blur();
    const t = Date.now();
    await page.locator('.inspector button', { hasText: 'Run optimization' }).click();
    await expect(page.locator('.inspector')).toContainText(/Finished: best/, { timeout: 140_000 });
    console.log(`${cores} core(s): ${((Date.now() - t) / 1000).toFixed(1)} s`);
    best.push((await page.locator('.inspector').innerText()).match(/Finished: best .*? designs/)![0] + (await page.locator('.inspector table.grid').innerText()));
  }
  expect(best[1]).toBe(best[0]);
});
