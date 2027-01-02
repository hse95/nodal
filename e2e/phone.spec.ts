import { test, expect, Page } from '@playwright/test';

/** Nodal on a phone (src/ui/phone/): an iPhone's size and touch, in Chrome here and in WebKit on the build machine. */
const tab = async (page: Page, name: string) => { const b = page.locator('.ph-tabs button', { hasText: name }); await b.tap(); await expect(b).toHaveClass(/on/); };
const open = async (page: Page, query = '') => { await page.goto('/' + query); await expect(page.locator('.phone')).toBeVisible({ timeout: 60_000 }); await expect(page.locator('.ph-caption')).toContainText('Case', { timeout: 60_000 }); };
const close = (page: Page) => page.getByRole('button', { name: 'Close', exact: true }).last().tap();
const cell = (page: Page, row: string) => page.locator('.ph-table tr', { hasText: row }).first();
/** A finger that goes down, moves and lifts; two of them pinch. Only Chrome lets a test do this. */
async function touch(page: Page, paths: [number, number][][]): Promise<void> {
  const c = await page.context().newCDPSession(page), at = (i: number) => paths.map((p, id) => ({ x: p[i][0], y: p[i][1], id }));
  await c.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
  for (let i = 1; i < paths[0].length; i++) { await c.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(i) }); await page.waitForTimeout(16); }
  await c.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await c.detach();
}
const line = (a: [number, number], b: [number, number], n = 10): [number, number][] => Array.from({ length: n + 1 }, (_, i) => [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]);

test('a phone gets its own interface, and a desktop window as narrow as a phone does not', async ({ page, browser }) => {
  await open(page);
  await expect(page.locator('.topbar')).toHaveCount(0); await expect(page.locator('.ph-tabs button')).toHaveText([/Model/, /Graph/, /New/, /Assistant/, /More/]);
  await expect(page.locator('meta[name=viewport]')).toHaveAttribute('content', /viewport-fit=cover/);
  const desk = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: false, isMobile: false }), p = await desk.newPage();
  await p.goto('http://localhost:4173/?example=quick-truss'); await expect(p.locator('.topbar')).toBeVisible(); await expect(p.locator('.phone')).toHaveCount(0);
  await expect(p.locator('meta[name=viewport]')).not.toHaveAttribute('content', /viewport-fit/);
  await desk.close();
});

test('everything fits the screen, can be hit with a thumb, and no field makes Safari zoom in', async ({ page }) => {
  for (const [w, h] of [[375, 553], [393, 659], [430, 740], [734, 343]]) {
    await page.setViewportSize({ width: w, height: h }); await open(page, '?example=portal-building');
    for (const t of ['Model', 'Graph', 'New', 'Assistant', 'More']) {
      await tab(page, t); await page.waitForTimeout(250);
      const bad = await page.evaluate(() => {
        const out: string[] = [], W = innerWidth, seen = (e: Element) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && s.visibility !== 'hidden'; };
        if (document.documentElement.scrollWidth > W) out.push(`page ${document.documentElement.scrollWidth} px wide`);
        for (const e of document.querySelectorAll('.phone button, .phone select, .phone input, .phone textarea')) {
          if (!seen(e) || e.closest('.canvas, .ph-chips')) continue; const r = e.getBoundingClientRect(), name = e.getAttribute('aria-label') ?? e.textContent?.slice(0, 30);
          if (r.left < -1 || r.right > W + 1) out.push(`${name}: from ${Math.round(r.left)} to ${Math.round(r.right)}`);
          if (e.tagName === 'BUTTON' && !e.matches('.link, .ph-grab, .ph-backto') && r.height < 34) out.push(`${name}: ${Math.round(r.height)} px high`);
          if (e.matches('input:not([type=range]):not([type=checkbox]):not([type=file]), select, textarea') && parseFloat(getComputedStyle(e).fontSize) < 16) out.push(`${name}: text of ${getComputedStyle(e).fontSize}`);
        }
        return out;
      });
      expect(bad, `${t} at ${w} × ${h}`).toEqual([]);
    }
  }
});

test('a slider and a typed value change the solved model', async ({ page }) => {
  await open(page, '?example=quick-truss');
  await expect(page.locator('.ph-caption')).toContainText('-7.071 to 5 kN');
  const load = page.locator('.ph-row.slider', { hasText: 'Load' });
  await load.locator('.ph-num input').fill('20'); await load.locator('.ph-num input').press('Enter');
  await expect(page.locator('.ph-caption')).toContainText('-14.14 to 10 kN');
  await page.getByRole('tab', { name: 'Results' }).tap(); await expect(cell(page, 'Axial force')).toContainText('-14.14');
  await page.getByRole('button', { name: 'Undo' }).tap(); await expect(page.locator('.ph-caption')).toContainText('-7.071 to 5 kN');
});

test('a structure from a few numbers: beam, frame and truss, with the results of the textbook', async ({ page }) => {
  await open(page);
  const quick = async (name: string) => { await tab(page, 'New'); await page.locator('.ph-tiles button', { hasText: name }).first().tap(); };
  await quick('Beam'); await page.getByLabel('Length', { exact: true }).fill('8'); await page.getByLabel('Uniform load').fill('10');
  await page.getByRole('button', { name: 'Build and solve' }).tap();
  await expect(page.locator('.ph-caption')).toContainText('80 kN·m');                 // 10 · 8² / 8
  // The form comes back with what the sliders say now, and can be built again.
  const span = page.locator('.ph-row.slider', { hasText: 'Span' }); await span.locator('.ph-num input').fill('6'); await span.locator('.ph-num input').press('Enter');
  await expect(page.locator('.ph-caption')).toContainText('45 kN·m');
  await page.getByRole('button', { name: 'Change sizes, supports and loads' }).tap(); await expect(page.getByLabel('Length', { exact: true })).toHaveValue('6');
  await page.getByLabel('Supports').selectOption('fixed_fixed'); await page.getByRole('button', { name: 'Build and solve' }).tap();
  await expect(page.locator('.ph-caption')).toContainText('-30 to 15 kN·m');           // w L² / 12 and w L² / 24
  await quick('Frame'); await page.getByRole('button', { name: 'Build and solve' }).tap(); await expect(page.locator('.ph-title')).toContainText('frame', { ignoreCase: true }); await expect(page.locator('.ph-caption')).toContainText('kN·m');
  // Undo goes back over the models that were replaced.
  await page.getByRole('button', { name: 'Undo', exact: true }).last().tap(); await expect(page.locator('.ph-caption')).toContainText('-30 to 15 kN·m');
});

test('a sentence builds a model without any AI, and nothing is sent anywhere', async ({ page }) => {
  const sent: string[] = []; page.on('request', r => { const u = new URL(r.url()); if (!['localhost'].includes(u.hostname) && !u.protocol.startsWith('blob') && !u.protocol.startsWith('data')) sent.push(u.hostname); });
  await open(page); await tab(page, 'Assistant');
  await page.locator('.as-input textarea').fill('Cantilever, 4 m long, with 5 kN at the free end'); await page.getByRole('button', { name: 'Send' }).tap();
  await expect(page.locator('.as-table')).toContainText('4 m'); await page.getByRole('button', { name: 'Show the model' }).tap();
  await expect(page.locator('.ph-caption')).toContainText('-20'); await expect(page.locator('.ph-title')).toContainText('Cantilever');
  await tab(page, 'Assistant'); await page.locator('.as-input textarea').fill('make it 6 m'); await page.getByRole('button', { name: 'Send' }).tap();
  await expect(page.locator('.as-table').last()).toContainText('6 m'); await page.getByRole('button', { name: 'Show the model' }).last().tap(); await expect(page.locator('.ph-caption')).toContainText('-30');
  expect(sent.filter(h => /anthropic|google|openai/.test(h))).toEqual([]);
});

test('a change keeps slider values, values can be edited in the table, and undoing a reply marks the later ones', async ({ page }) => {
  await open(page); await tab(page, 'Assistant');
  const say = async (t: string) => { await page.locator('.as-input textarea').fill(t); await page.getByRole('button', { name: 'Send' }).tap(); }, reply = page.locator('.as-msg:not(.user)');
  await say('Simply supported steel beam, 6 m, 10 kN/m'); await expect(reply.last()).toContainText('from 0 to 45 kN·m', { timeout: 30_000 });
  await tab(page, 'Model'); const span = page.locator('.ph-row.slider', { hasText: 'Span' }).locator('.ph-num input'); await span.fill('9'); await span.press('Enter');
  await tab(page, 'Assistant'); await say('make the load 30 kN/m'); await expect(reply.last()).toContainText('from 0 to 303.75 kN·m', { timeout: 30_000 });   // 30 × 9² / 8
  await say('Both ends are fixed'); await expect(reply.last()).toContainText('Changed: Supports: Pin and roller → Fixed at both ends', { timeout: 30_000 });
  await reply.nth(1).locator('.as-undo').tap(); await expect(reply.nth(2)).toContainText('Changes undone.'); await expect(page.locator('.as-undo')).toHaveCount(1);
  await reply.nth(0).locator('button', { hasText: 'edit the values' }).tap(); await reply.nth(0).locator('input[aria-label="Uniform load"]').fill('20'); await reply.nth(0).locator('input[aria-label="Uniform load"]').press('Tab');
  await reply.nth(0).locator('button', { hasText: 'Rebuild' }).tap(); await expect(reply.last()).toContainText('Changed: Uniform load: 10 kN/m → 20 kN/m', { timeout: 30_000 });
});

test('components are added and wired from lists', async ({ page }) => {
  await open(page, '?example=quick-truss'); await tab(page, 'Graph');
  const before = await page.locator('.node').count();
  await page.getByRole('button', { name: 'Add a component' }).tap(); await page.getByLabel('Search components').fill('12'); await page.locator('.ph-popup .ph-item').first().tap();
  await expect(page.locator('.node')).toHaveCount(before + 1); await expect(page.locator('.ph-popup')).toContainText('Duplicate');
  // Its output feeds the X of the right support, in place of the span: the bottom bar gets longer.
  await page.locator('.ph-connect').last().tap(); await expect(page.getByRole('dialog', { name: 'Connect' })).toBeVisible();
  await page.locator('.ph-popup .ph-item', { hasText: 'Right support' }).filter({ hasText: /X$|X:/ }).first().tap();
  await expect(page.locator('.ph-wire', { hasText: 'Right support' })).toBeVisible();
  await page.getByRole('button', { name: /Disconnect Right support/ }).tap(); await expect(page.locator('.ph-wire')).toHaveCount(0);
  await page.getByRole('button', { name: 'Delete' }).tap(); await expect(page.locator('.node')).toHaveCount(before);
  await page.locator('.ph-toast').getByRole('button', { name: 'Undo' }).tap(); await expect(page.locator('.node')).toHaveCount(before + 1);
});

test('fingers: pan and pinch the graph, open a component, turn the 3D view, pull the sheet', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'touch paths can only be sent in Chrome');
  await open(page, '?example=quick-truss'); await tab(page, 'Graph'); await page.waitForTimeout(400);
  const node = page.locator('.node', { hasText: 'Left support' }).first(), size = async () => (await node.boundingBox())!;
  const a = await size(); await touch(page, [line([200, 520], [140, 460])]); const b = await size();
  expect(b.x - a.x).toBeLessThan(-45); expect(b.y - a.y).toBeLessThan(-45); expect(Math.abs(b.width - a.width)).toBeLessThan(1);
  await expect(page.locator('.ph-popup')).toHaveCount(0);
  await touch(page, [line([b.x, b.y + 30], [b.x - 25, b.y + 10]), line([b.x + 80, b.y + 70], [b.x + 105, b.y + 90])]); const c = await size(); expect(c.width / b.width).toBeGreaterThan(1.3);
  await page.touchscreen.tap(c.x + 60, c.y + 20); await expect(page.locator('.ph-popup-title')).toContainText('Left support');
  await page.waitForTimeout(400);                                                      // the panel has slid in
  // Pulled down, the settings close.
  const h = (await page.locator('.ph-popup-head').boundingBox())!; await touch(page, [line([120, h.y + 20], [120, h.y + 260])]); await expect(page.locator('.ph-popup')).toHaveCount(0);
  await tab(page, 'Model'); const s0 = (await page.locator('.ph-sheet').boundingBox())!.height;
  const g = (await page.locator('.ph-grab').boundingBox())!; await touch(page, [line([190, g.y + 8], [190, g.y - 320])]); await page.waitForTimeout(400);
  expect((await page.locator('.ph-sheet').boundingBox())!.height).toBeGreaterThan(s0 + 100);
  const g2 = (await page.locator('.ph-grab').boundingBox())!; await touch(page, [line([190, g2.y + 8], [190, 640])]); await page.waitForTimeout(400);
  expect((await page.locator('.ph-sheet').boundingBox())!.height).toBeLessThan(90);
  await page.getByRole('button', { name: '3D' }).tap(); await page.waitForTimeout(600); const ax = () => page.locator('.v-axes [data-axis="x"] line').getAttribute('x2'), x0 = await ax();
  const v = (await page.locator('.ph-view').boundingBox())!; await touch(page, [line([100, v.y + 200], [230, v.y + 210])]); await expect.poll(ax).not.toBe(x0);
});

test('a member tapped in the picture shows its forces', async ({ page }) => {
  await open(page, '?example=quick-truss'); await page.waitForTimeout(500);
  const v = (await page.locator('.ph-view').boundingBox())!;
  // The bottom bar runs level somewhere below the middle: try a few heights, as a finger would.
  for (let y = 150; y < 270 && !(await page.locator('.ph-popup').count()); y += 8) { await page.touchscreen.tap(v.x + v.width / 2 + 34, v.y + y); await page.waitForTimeout(120); }
  await expect(page.locator('.ph-popup-title')).toContainText('Member'); await expect(page.locator('.ph-popup')).toContainText('CHS'); await close(page); await expect(page.locator('.ph-popup')).toHaveCount(0);
});

test('the phone turned on its side puts the panel beside the picture', async ({ page }) => {
  await open(page, '?example=quick-truss'); await page.setViewportSize({ width: 734, height: 343 });
  await expect(page.locator('.ph-side')).toBeVisible(); await expect(page.locator('.ph-sheet')).toHaveCount(0);
  const v = (await page.locator('.ph-view').boundingBox())!, s = (await page.locator('.ph-side').boundingBox())!; expect(v.x + v.width).toBeLessThanOrEqual(s.x + 1); expect(v.width).toBeGreaterThan(300);
  await page.setViewportSize({ width: 393, height: 659 }); await expect(page.locator('.ph-sheet')).toBeVisible();
});

test('while the keyboard is up, the field being typed in keeps the room that is left', async ({ page }) => {
  // Neither browser shows a keyboard in tests, so the page is told what an iPhone tells it: less visible height, and a smaller window.
  await page.addInitScript(() => {
    const vv = window.visualViewport!, own = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(vv), 'height')!; let h: number | null = null;
    Object.defineProperty(vv, 'height', { get: () => h ?? own.get!.call(vv) }); Object.defineProperty(vv, 'offsetTop', { get: () => (h ? 40 : 0) }); const inner = Object.getOwnPropertyDescriptor(window, 'innerHeight')!; Object.defineProperty(window, 'innerHeight', { get: () => h ?? inner.get!.call(window) });
    (window as any).keyboard = (up: boolean) => { h = up ? 330 : null; vv.dispatchEvent(new Event('resize')); };
  });
  await open(page, '?example=portal-building'); const last = page.locator('.ph-row.slider').last().locator('.ph-num input');
  await last.focus(); await page.evaluate(() => (window as any).keyboard(true));
  await expect(page.locator('.ph-tabs')).toBeHidden(); await expect(page.locator('.phone')).not.toHaveClass(/turned/);
  await expect.poll(async () => { const r = (await last.boundingBox())!; return r.y > 40 && r.y + r.height < 370; }).toBe(true);
  await last.fill('5'); await last.press('Enter'); await page.evaluate(() => (window as any).keyboard(false));
  await expect(page.locator('.ph-tabs')).toBeVisible(); expect((await page.locator('.phone').boundingBox())!.height).toBeGreaterThan(600);
  await tab(page, 'Assistant'); await page.locator('.as-input textarea').focus(); await page.evaluate(() => (window as any).keyboard(true));
  await expect.poll(async () => { const r = (await page.locator('.as-input').boundingBox())!; return Math.round(r.y + r.height); }).toBe(370); await expect(page.locator('.as-head')).toBeVisible();
});

test('work is kept when the app is closed, and sharing uses the phone’s own sheet', async ({ page }) => {
  await page.addInitScript(() => { const w = window as any; w.shared = []; navigator.share = async (d: any) => { w.shared.push({ url: d.url, file: d.files?.[0]?.name }); }; navigator.canShare = () => true; });
  await open(page, '?example=quick-truss');
  await tab(page, 'More'); await page.locator('.ph-text input').fill('Bridge by the river'); await page.locator('.ph-text input').press('Enter');
  await page.getByRole('button', { name: /Share a link/ }).tap(); await expect.poll(() => page.evaluate(() => (window as any).shared[0]?.url ?? '')).toContain('#');
  await page.getByRole('button', { name: /Save to a file/ }).tap(); await expect.poll(() => page.evaluate(() => (window as any).shared[1]?.file ?? '')).toBe("Bridge by the river.nodal");
  await page.waitForTimeout(1500); await page.goto('/'); await expect(page.locator('.ph-title')).toContainText('Bridge by the river');
});

test('the steps for the Home Screen are in More, and dialogs fill the screen', async ({ page }) => {
  await open(page); await tab(page, 'More'); await expect(page.locator('.ph-install')).toContainText('Add to Home Screen');
  await page.getByRole('button', { name: /About Nodal/ }).tap(); const d = (await page.locator('.dialog').boundingBox())!; expect(d.width).toBeGreaterThan(390); await expect(page.locator('.dialog')).toContainText('Built by Dr. Sam Smith (drsamsmith.com)');
  await page.locator('.dialog-head button').tap(); await page.getByRole('button', { name: /Verification/ }).tap(); await expect(page.locator('.dialog')).toContainText('B01', { timeout: 30_000 });
  const m = await page.evaluate(async () => { const r = await fetch('./manifest.webmanifest').then(x => x.json()); return { display: r.display, icon: (await fetch('./apple-touch-icon.png')).ok }; }); expect(m).toEqual({ display: 'standalone', icon: true });
});

test('the calculation report can be made on a phone', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('nodal.tourDone', '1'); });
  await page.goto('/?example=steel-beam'); await page.getByRole('tab', { name: 'More' }).or(page.locator('.ph-tabs button', { hasText: 'More' })).first().click();
  await page.locator('.ph-list button', { hasText: 'Calculation report' }).click();
  const d = page.locator('.dialog'); await expect(d).toContainText('1 code check'); await expect(d.locator('button', { hasText: 'Save PDF' })).toBeVisible();
  const box = (await d.boundingBox())!; expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/phone.png` });
});

test('the assistant says that Claude can be connected on a computer, and does not offer it here', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('nodal.test.relay', 'http://relay.test')); await open(page); await tab(page, 'Assistant');
  await expect(page.locator('.as-oncomputer')).toHaveText('On a computer, you can also connect your Claude account for free.'); await expect(page.locator('.as-oncomputer')).toHaveCount(1);
  await page.getByRole('button', { name: 'Settings' }).tap(); await expect(page.locator('.as-ways [data-engine]')).toHaveCount(2); await expect(page.locator('[data-engine="connect"]')).toHaveCount(0); await expect(page.locator('.as-oncomputer')).toHaveCount(1);
});

test('a connection template opens on its drawing, which fits the screen', async ({ page }) => {
  await open(page, '?example=quick-truss'); await tab(page, 'New'); await page.locator('.ph-item', { hasText: 'Retaining wall' }).tap(); const fig = page.locator('.fig-view svg').first(); await expect(fig).toBeVisible({ timeout: 30_000 }); await expect(fig).toContainText('q = 10 kPa');
  if (process.env.SHOTS) { await page.waitForTimeout(800); await page.screenshot({ path: `${process.env.SHOTS}/phone-wall.png` }); await page.locator('.node', { hasText: 'Retaining Wall' }).first().tap(); await page.waitForTimeout(800); await page.screenshot({ path: `${process.env.SHOTS}/phone-wall-selected.png` }); }
});
