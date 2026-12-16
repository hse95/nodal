import { test, expect, BrowserContext, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

/**
 * The visit counter. The production build is served here under the live address (https://hse95.github.io/nodal/)
 * so the real counting path runs; GoatCounter is never contacted: its script is answered with the identical
 * pinned file (e2e/fixtures, same integrity hash) and the count endpoint is answered and recorded here.
 */
const LIVE = 'https://hse95.github.io/nodal/', LOCAL = 'http://localhost:4173/';
const SCRIPT = readFileSync(new URL('./fixtures/goatcounter-count.v5.js', import.meta.url), 'utf8');

async function liveSite(context: BrowserContext, o: { webdriver?: boolean; dnt?: boolean; gpc?: boolean } = {}) {
  const counts: string[] = [], scripts: string[] = [];
  await context.addInitScript(({ webdriver, dnt, gpc }) => {
    localStorage.setItem('nodal.tourDone', '1'); localStorage.setItem('nodal.noUnloadPrompt', '1');
    Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => webdriver, configurable: true });
    if (dnt) Object.defineProperty(Navigator.prototype, 'doNotTrack', { get: () => '1', configurable: true });
    if (gpc) Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true, configurable: true });
  }, { webdriver: o.webdriver ?? false, dnt: !!o.dnt, gpc: !!o.gpc });
  await context.route(LIVE + '**', async route => {
    const u = new URL(route.request().url());
    const res = await route.fetch({ url: LOCAL + u.pathname.replace(/^\/nodal\//, '') + u.search });
    await route.fulfill({ response: res });
  });
  await context.route('https://gc.zgo.at/**', route => { scripts.push(route.request().url()); return route.fulfill({ status: 200, contentType: 'application/javascript', headers: { 'access-control-allow-origin': '*' }, body: SCRIPT }); });
  await context.route('https://hse95-nodal.goatcounter.com/**', route => { counts.push(route.request().url()); return route.fulfill({ status: 200, contentType: 'image/gif', body: Buffer.from('R0lGODlhAQABAAAAACw=', 'base64') }); });
  return { counts, scripts };
}
const ready = async (page: Page) => { await expect(page.locator('.status .ok, .status .warn')).toBeVisible({ timeout: 60_000 }); };
const watch = (page: Page) => { const errors: string[] = []; page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); }); return errors; };

test.use({ serviceWorkers: 'block' });

test('a page view is counted once, with the fixed path only: never the query string or the part after #', async ({ context, page }) => {
  const errors = watch(page), log = await liveSite(context);
  await page.goto(LIVE + '?example=quick-truss&utm_source=secret-query#secret-hash'); await ready(page);
  await expect.poll(() => log.counts.length, { timeout: 15_000 }).toBe(1);
  await page.waitForTimeout(1500);
  expect(log.counts.length).toBe(1);                                            // once per page load
  expect(log.scripts).toEqual(['https://gc.zgo.at/count.v5.js']);
  const u = new URL(log.counts[0]), q = Object.fromEntries(u.searchParams);
  expect(u.origin + u.pathname).toBe('https://hse95-nodal.goatcounter.com/count');
  expect(q.p).toBe('/'); expect(q.t).toBe('Nodal');
  expect(Object.keys(q).sort()).toEqual(['b', 'p', 'rnd', 's', 't']);         // no query (q), no referrer here, no event
  expect(q.b).toBe('0');                                                        // GoatCounter's "not a bot" flag
  expect(log.counts[0]).not.toMatch(/secret|example|utm|quick-truss|%23|#/);
  expect(errors).toEqual([]);
});

test('an embedded model is counted as /embed, and its address is not sent either', async ({ context, page }) => {
  const log = await liveSite(context);
  await page.goto(LIVE + '?embed=1&layout=view&example=quick-truss');
  await expect.poll(() => log.counts.length, { timeout: 30_000 }).toBe(1);
  const q = Object.fromEntries(new URL(log.counts[0]).searchParams);
  expect(q.p).toBe('/embed'); expect(q.t).toBe('Nodal'); expect(q.q).toBeUndefined();
  expect(log.counts[0]).not.toMatch(/layout|example|quick-truss/);
});

test('nothing is sent, and the script is not even loaded, under navigator.webdriver, Do Not Track, Global Privacy Control, or off the live site', async ({ browser }) => {
  for (const o of [{ webdriver: true }, { dnt: true }, { gpc: true }]) {
    const context = await browser.newContext({ serviceWorkers: 'block' }), page = await context.newPage();
    const log = await liveSite(context, o);
    await page.goto(LIVE + '?example=quick-truss'); await ready(page);
    await page.waitForTimeout(6000);                                             // longer than the idle wait before counting
    expect(log.counts, JSON.stringify(o)).toEqual([]); expect(log.scripts, JSON.stringify(o)).toEqual([]);
    await context.close();
  }
  // The ordinary test setup: the local preview build, in a browser driven by automation.
  const context = await browser.newContext(), page = await context.newPage(), seen: string[] = [];
  context.on('request', r => { if (/goatcounter|zgo\.at/.test(r.url())) seen.push(r.url()); });
  await page.goto(LOCAL + '?example=quick-truss'); await ready(page);
  await page.waitForTimeout(6000);
  expect(seen).toEqual([]);
  await context.close();
});
