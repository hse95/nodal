import { test, expect, Page } from '@playwright/test';

/** The interface itself: nothing runs off the window, every icon explains itself, and small screens start usable. */
const ready = (page: Page) => expect(page.locator('.status .ok, .status .warn')).toBeVisible({ timeout: 60_000 });
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('nodal.tourDone', '1'); localStorage.setItem('nodal.noUnloadPrompt', '1'); });
});

/** Visible controls of the top bar, the ribbon and the 3D toolbar that stick out of the window or of their bar. */
const outside = (page: Page) => page.evaluate(() => {
  const out: string[] = [], W = innerWidth;
  for (const el of document.querySelectorAll<HTMLElement>('.topbar button, .rb-ai, .rb-find, .rb-toggle, .v-toolbar button, .v-toolbar select')) {
    const r = el.getBoundingClientRect(); if (!r.width) continue;
    const box = el.closest('.v-toolbar')?.getBoundingClientRect();
    if (r.left < -0.5 || r.right > W + 0.5 || (box && (r.left < box.left - 0.5 || r.right > box.right + 0.5))) out.push(`${el.getAttribute('aria-label') ?? el.textContent}: ${Math.round(r.left)} to ${Math.round(r.right)} of ${W}`);
  }
  return out;
});

test('nothing runs off the window from a large screen down to a phone', async ({ page }) => {
  for (const [w, h] of [[1920, 1080], [1440, 860], [1280, 720], [1100, 700], [900, 700], [768, 1024], [390, 780]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto('/?example=portal-building'); await ready(page);
    expect(await outside(page), `${w} px wide`).toEqual([]);
    // The bars over the 3D view leave most of the view to the model.
    const v = (await page.locator('.viewport').boundingBox())!, bars = await page.locator('.v-toolbar').evaluateAll(els => Math.max(...els.map(e => e.getBoundingClientRect().bottom)));
    expect((bars - v.y) / v.height, `share of the 3D view covered at ${w} px`).toBeLessThan(w < 1000 ? 0.4 : 0.25);
  }
});

test('the ribbon shows names where they fit, without cutting one off, and never has to scroll at a usual width', async ({ page }) => {
  await page.goto('/?example=quick-truss'); await ready(page);
  const tabs = page.locator('.rb-tabs button[role="tab"]');
  for (const w of [1440, 1280]) {
    await page.setViewportSize({ width: w, height: 800 });
    for (const t of ['Params', 'Math', 'Data', 'Vector', 'Curve', 'Surface', 'Mesh', 'Transform', 'Display', 'Structure', 'Loads', 'Analysis', 'Results', 'Design', 'Tools']) {
      await tabs.filter({ hasText: new RegExp('^' + t + '$') }).click(); await page.waitForTimeout(80);
      const r = await page.evaluate(() => { const b = document.querySelector<HTMLElement>('.rb-body')!; return { over: b.scrollWidth - b.clientWidth, named: b.querySelectorAll('.rb-btn.named').length, cut: [...b.querySelectorAll<HTMLElement>('.rb-btn.named')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent), rows: new Set([...b.querySelectorAll('.rb-btn')].map(e => Math.round(e.getBoundingClientRect().top))).size }; });
      expect(r.over, `${t} at ${w} px`).toBeLessThanOrEqual(1); expect(r.cut, t).toEqual([]); expect(r.rows, t).toBeLessThanOrEqual(3);
      if (w === 1440) expect(r.named, `${t}: names shown`).toBeGreaterThan(5);
    }
  }
});

test('resting on a ribbon group shows its full names in a panel below, and nothing in the ribbon moves', async ({ page }) => {
  for (const w of [1100, 1280, 1536]) {
    await page.setViewportSize({ width: w, height: 760 });
    await page.goto('/?example=quick-truss'); await ready(page);
    await page.locator('.rb-tabs button[role="tab"]', { hasText: /^Structure$/ }).click(); await page.waitForTimeout(150);
    const places = () => page.locator('.rb-body .rb-btn').evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width].map(Math.round).join(); })), before = await places();
    const panel = page.locator('.rb-panel'), body = (await page.locator('.rb-body').boundingBox())!;
    for (const [id, group, text] of [['fe.sec.rect', 'Materials and sections', 'Hollow Rectangular Section'], ['fe.beam', 'Elements', 'Rigid Offsets']]) {
      await page.locator(`.rb-body .rb-btn[data-id="${id}"]`).hover();
      if (await page.evaluate(g => [...document.querySelectorAll(`.rb-body .rb-group[data-group="${g}"] .rb-btn`)].every(b => b.classList.contains('named')), group)) continue;   // all names are in the ribbon already
      await expect(panel).toBeVisible(); await expect(panel).toContainText(text); await expect(panel.locator('.rb-btn.at')).toHaveAttribute('data-id', id);
      expect(await places(), `${w} px, ${group}`).toEqual(before);
      const b = (await panel.boundingBox())!; expect(b.x).toBeGreaterThanOrEqual(0); expect(b.x + b.width).toBeLessThanOrEqual(w); expect(Math.abs(b.y - body.y - body.height)).toBeLessThan(2);
      expect(await panel.locator('.rb-btn').evaluateAll(els => els.filter(e => e.scrollWidth > e.clientWidth + 1).length)).toBe(0);
    }
  }
  // The pointer can go into the panel, and a click there adds the component and closes the panel.
  await page.locator('.rb-body .rb-btn[data-id="fe.sec.tube"]').hover(); const item = page.locator('.rb-panel .rb-btn[data-id="fe.sec.pipe"], .rb-panel .rb-btn[data-id="fe.sec.rect"]').first();
  await item.hover(); await page.waitForTimeout(500); await expect(item).toBeVisible();
  const n = await page.locator('.canvas .node').count(); await item.click(); await expect(page.locator('.canvas .node')).toHaveCount(n + 1);
  await expect(page.locator('.rb-panel')).toHaveCount(0);
  // Leaving the ribbon closes the panel.
  await page.mouse.move(500, 600); await page.locator('.rb-body .rb-btn[data-id="fe.sec.tube"]').hover(); await expect(page.locator('.rb-panel')).toBeVisible();
  await page.mouse.move(500, 600); await expect(page.locator('.rb-panel')).toHaveCount(0);
});

test('a tooltip names every icon: under the ribbon, next to the 3D toolbar, and for the keyboard', async ({ page }) => {
  await page.goto('/?example=quick-truss'); await ready(page);
  const body = (await page.locator('.rb-body').boundingBox())!;
  await page.locator('.rb-tabs button[role="tab"]', { hasText: 'Analysis' }).click();
  await page.locator('.rb-btn[aria-label="Second-Order Analysis"]').hover();
  const tip = page.locator('.rb-tip');
  const about = page.locator('.rb-tip, .rb-about');                  // the tooltip, or the panel where not all names fit
  await expect(about).toContainText('Second-Order Analysis');
  expect((await about.boundingBox())!.y).toBeGreaterThanOrEqual(body.y + body.height);
  const loads = page.locator('.v-results button', { hasText: 'Loads' });
  await loads.hover(); await expect(tip).toContainText('Loads');
  await page.mouse.move(700, 600); await expect(tip).toHaveCount(0);
  // Every icon button without visible text has a name for screen readers.
  expect(await page.evaluate(() => [...document.querySelectorAll('.topbar button, .ribbon button, .v-toolbar button, .side-tabs button')].filter(b => !(b.getAttribute('aria-label') || b.textContent?.trim())).length)).toBe(0);
});

test('a new user gets a side panel of the intended width; a width set by dragging is kept', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.goto('/?example=quick-truss'); await ready(page);
  expect((await page.locator('.side').boundingBox())!.width).toBeGreaterThan(280);
  await page.locator('.rb-ai').click();
  expect((await page.locator('.side').boundingBox())!.width).toBeGreaterThan(350);
  await page.evaluate(() => localStorage.setItem('nodal.sideWidth', '300')); await page.reload(); await ready(page);
  expect((await page.locator('.side').boundingBox())!.width).toBe(300);
});

test('a phone starts with the model in view and a start screen that fits', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto('/?new=1'); await ready(page);
  await expect(page.locator('.side')).toHaveCount(0); await expect(page.locator('.rb-body')).toHaveCount(0);
  const c = (await page.locator('.canvas').boundingBox())!, s = (await page.locator('.empty-state.start').boundingBox())!;
  expect(s.y).toBeGreaterThanOrEqual(c.y); expect(s.y + s.height).toBeLessThanOrEqual(c.y + c.height + 1); expect(s.x).toBeGreaterThanOrEqual(0); expect(s.x + s.width).toBeLessThanOrEqual(c.x + c.width);
  await page.locator('.empty-state button', { hasText: 'Insert a simply supported beam' }).click();
  await expect(page.locator('.viewport .v-results')).toBeVisible({ timeout: 30_000 });
});

test('the start screen leads to templates, examples and the assistant', async ({ page }) => {
  await page.goto('/?new=1'); await ready(page);
  await page.locator('.empty-state button', { hasText: 'Templates' }).click();
  await expect(page.locator('.rb-card', { hasText: 'Cantilever beam' })).toBeVisible();
  await page.locator('.empty-state button', { hasText: 'Describe it' }).click();
  await expect(page.locator('.assistant')).toBeVisible();
  await page.locator('.empty-state button', { hasText: 'Examples' }).click();
  await expect(page.locator('.rb-card, .dialog').filter({ hasText: 'truss bridge' }).first()).toBeVisible();
});

test('loads on the bottom chord of a truss are drawn below it, not hidden inside the verticals', async ({ page }) => {
  await page.goto('/?example=truss-bridge'); await ready(page);
  await page.locator('.v-results button', { hasText: 'Values' }).click();
  // The largest tension is in the bottom chord at midspan; the load value must stand below it.
  const load = page.locator('.v-label.load', { hasText: '50 kN each' }), chord = page.locator('.v-label', { hasText: /^400$/ });
  await expect(load.first()).toBeVisible(); await expect(chord.first()).toBeVisible();
  expect((await load.first().boundingBox())!.y).toBeGreaterThan((await chord.first().boundingBox())!.y);
});

test('the guide for Grasshopper users can be read in full: no text cut off at the side', async ({ page }) => {
  await page.goto('/?example=quick-truss'); await ready(page);
  await page.locator('.menubar .menu-btn', { hasText: /^Help$/ }).click();
  await page.locator('[role="menuitem"]', { hasText: 'Grasshopper' }).click();
  expect(await page.locator('.dialog-body').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test('after a fit, no value or load label is hidden behind the bars at the top of the 3D view or its notes', async ({ page }) => {
  for (const [ex, w] of [['quick-truss', 1440], ['bench-b13', 1280], ['bench-b13', 1024], ['pushover-frame', 1280]] as const) {
    await page.setViewportSize({ width: w, height: 760 });
    await page.goto('/?example=' + ex); await ready(page);
    const values = page.locator('.v-results button', { hasText: 'Values' }); if (await values.count() && (await values.getAttribute('aria-pressed')) === 'false') await values.click();
    await page.locator('.v-toolbar button.fit').click(); await page.waitForTimeout(700);
    const hidden = await page.evaluate(() => {
      const cover = [...document.querySelectorAll('.v-toolbar, .v-info')].map(e => e.getBoundingClientRect());
      return [...document.querySelectorAll<HTMLElement>('.v-label')].filter(e => e.offsetWidth && getComputedStyle(e).visibility !== 'hidden').filter(e => { const r = e.getBoundingClientRect(); return cover.some(c => r.left < c.right && c.left < r.right && r.top + 2 < c.bottom && c.top < r.bottom - 2); }).map(e => e.textContent);
    });
    expect(hidden, `${ex} at ${w} px`).toEqual([]);
  }
});

test('value labels never show before they have their place', async ({ page }) => {
  await page.goto('/?example=truss-bridge'); await ready(page);
  // Read every visible label in each of the first frames after the values are switched on.
  const corner = await page.evaluate(async () => {
    const top = document.querySelector('.viewport')!.getBoundingClientRect(), bad: string[] = [];
    [...document.querySelectorAll<HTMLElement>('.v-results button')].find(b => b.textContent!.includes('Values'))!.click();
    let seen = 0;
    for (let i = 0; i < 30; i++) {
      await new Promise(f => requestAnimationFrame(f));
      const shown = [...document.querySelectorAll<HTMLElement>('.v-label')].filter(e => e.offsetWidth && getComputedStyle(e).visibility !== 'hidden'); seen = Math.max(seen, shown.length);
      for (const e of shown) { const r = e.getBoundingClientRect(); if (r.left - top.left < 1 && r.top - top.top < 1) bad.push(`${e.textContent} in frame ${i + 1}`); }
    }
    return { seen, bad };
  });
  expect(corner.seen).toBeGreaterThan(5); expect(corner.bad).toEqual([]);
});
