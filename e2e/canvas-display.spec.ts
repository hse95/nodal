import { test, expect, Page } from '@playwright/test';

/**
 * How components look on the canvas, measured in the browser with real fonts: in every display mode of
 * View > Components on the canvas, and in every example, no component overlaps another, no component name is
 * cut off, the middle icon sits inside its component clear of every label, and labels on the two sides of a
 * row do not touch. Also: the minimap moves the view by click and by drag, and Edit > Spread out overlapping
 * components separates components that were placed on top of each other.
 */
const ready = (page: Page) => expect(page.locator('.status .ok, .status .warn')).toBeVisible({ timeout: 60_000 });
const EXAMPLES = ['quick-truss', 'truss-bridge', 'portal-building', 'space-truss', 'gridshell', 'cable-net', 'hypar-shell', 'pushover-frame', 'seismic-frame', 'tower', 'sizing', 'evolve-beam'];
const MODES: [string, string][] = [['icon-full', 'Icon and full names'], ['icon-short', 'Icon and short names'], ['full', 'Full names'], ['short', 'Short names (compact)']];

/** Everything that looks wrong on the canvas right now, as readable lines. */
async function problems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    // Names are drawn larger when zoomed out (so they stay readable) and may then be cut short on purpose:
    // check them at 100 % zoom, where every name must fit.
    const world = document.querySelector<HTMLElement>('.world')!, z = world.style.getPropertyValue('--z');
    world.style.setProperty('--z', '1');
    const nodes = [...document.querySelectorAll<HTMLElement>('.world .node')];
    const name = (el: HTMLElement) => el.querySelector('.hd .nm')?.textContent ?? el.dataset.node ?? '?';
    const box = (el: HTMLElement) => ({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight });
    // 1. Components overlapping each other (canvas units).
    const b = nodes.map(box);
    for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) {
      const p = b[i], q = b[j];
      if (p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h) out.push(`overlap: ${name(nodes[i])} / ${name(nodes[j])}`);
    }
    const hit = (r: DOMRect, s: DOMRect, pad = 0) => r.left < s.right + pad && s.left < r.right + pad && r.top < s.bottom + pad && s.top < r.bottom + pad;
    for (const el of nodes) {
      const n = name(el), nb = el.getBoundingClientRect();
      // 2. The component's name cut off in its header.
      const nm = el.querySelector<HTMLElement>('.hd .nm');
      if (nm && nm.scrollWidth > nm.clientWidth + 1) out.push(`name cut off: ${n}`);
      const labels = [...el.querySelectorAll<HTMLElement>('.port label')];
      const ins = [...el.querySelectorAll<HTMLElement>('.port.in label')], outs = [...el.querySelectorAll<HTMLElement>('.port.out label')];
      // 3. Labels cut short only where the layout asked for it (a max-width), never by accident.
      for (const l of labels) if (l.scrollWidth > l.clientWidth + 1 && !l.style.maxWidth) out.push(`label cut without reason: ${n} / ${l.textContent}`);
      // 4. Input and output labels of the same row touching.
      for (const a of ins) for (const c of outs) { const r = a.getBoundingClientRect(), s = c.getBoundingClientRect(); if (Math.abs(r.top - s.top) < 3 && r.right > s.left - 2) out.push(`labels touch: ${n} / ${a.textContent} and ${c.textContent}`); }
      // 5. Every component shows its icon exactly once, in the header or in the middle.
      if (el.querySelectorAll('.ico-img').length !== 1 && !el.classList.contains('w-note')) out.push(`icon shown ${el.querySelectorAll('.ico-img').length} times: ${n}`);
      // 5b. The value of an input stays clear of the output labels and of the icon.
      for (const e of el.querySelectorAll<HTMLElement>('.port em')) { const r = e.getBoundingClientRect(); for (const c of [...outs, ...el.querySelectorAll<HTMLElement>('.node-mid > *')]) if (hit(r, c.getBoundingClientRect())) out.push(`value touches: ${n} / ${e.textContent} and ${c.textContent || 'icon'}`); }
      // 6. The middle icon (and its caption) inside the component and clear of every label.
      const mid = el.querySelector<HTMLElement>('.node-mid');
      if (mid) {
        const parts = [...mid.children] as HTMLElement[];
        for (const p of parts) {
          const r = p.getBoundingClientRect();
          if (r.left < nb.left || r.right > nb.right || r.top < nb.top || r.bottom > nb.bottom) out.push(`icon outside: ${n}`);
          for (const l of labels) if (hit(r, l.getBoundingClientRect(), 1)) out.push(`icon touches a label: ${n} / ${l.textContent}`);
        }
      }
    }
    world.style.setProperty('--z', z);
    return out;
  });
}

async function setMode(page: Page, label: string): Promise<void> {
  await page.locator('.menubar .menu-btn', { hasText: /^View$/ }).click();
  await page.locator('[role="menuitemradio"]', { hasText: new RegExp('^' + label.replace(/[()]/g, '\\$&') + '$') }).click();
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('nodal.tourDone', '1'); localStorage.setItem('nodal.noUnloadPrompt', '1'); });
});

test('every example is drawn cleanly in every display mode: no overlaps, no cut-off names, icons clear of labels', async ({ page }) => {
  test.setTimeout(600_000);
  const all: string[] = [];
  for (const ex of EXAMPLES) {
    await page.goto(`/?example=${ex}`); await ready(page);
    for (const [mode, label] of MODES) {
      await setMode(page, label);
      await expect.poll(() => page.evaluate(() => localStorage.getItem('nodal.compLabels'))).toBe(mode);
      await page.waitForTimeout(150);
      const icons = await page.locator('.world .node-mid').count();
      if (mode.startsWith('icon')) expect(icons, `${ex}: icons shown in ${mode}`).toBeGreaterThan(3); else expect(icons).toBe(0);
      for (const p of await problems(page)) all.push(`${ex} [${mode}] ${p}`);
    }
  }
  expect(all).toEqual([]);
});

test('the display mode is a View menu choice that is remembered; full names and the type of a renamed component are shown', async ({ page }) => {
  await page.goto('/?example=quick-truss'); await ready(page);
  // The default: icon and full names.
  const support = page.locator('.world .node', { hasText: 'Left support' });
  await expect(support.locator('.node-mid small')).toHaveText('Construct Point');
  await expect(page.locator('.world .node', { hasText: 'Truss' }).first().locator('.port.in label').nth(1)).toHaveText('Section');
  await setMode(page, 'Short names (compact)');
  await expect(page.locator('.world .node', { hasText: 'Truss' }).first().locator('.port.in label').nth(1)).toHaveText('S');
  await expect(page.locator('.world .node-mid')).toHaveCount(0);
  await page.reload(); await ready(page);
  await expect(page.locator('.world .node-mid')).toHaveCount(0);
  await page.locator('.menubar .menu-btn', { hasText: /^View$/ }).click();
  await expect(page.locator('[role="menuitemradio"]', { hasText: 'Short names (compact)' })).toHaveAttribute('aria-checked', 'true');
});

test('the minimap moves the view: drag the view rectangle, click elsewhere to jump there, and keep dragging past its edge', async ({ page }) => {
  await page.goto('/?example=portal-building'); await ready(page);
  const mm = page.locator('.minimap'), rect = page.locator('.minimap .mm-view');
  await expect(mm).toBeVisible();
  const centre = async () => { const r = (await rect.boundingBox())!; return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; };
  const world = () => page.locator('.world').evaluate(el => (el as HTMLElement).style.transform);
  // Grab the rectangle off-centre and drag it: it follows the pointer without jumping first.
  const c0 = await centre(), t0 = await world();
  await page.mouse.move(c0.x + 4, c0.y + 3); await page.mouse.down();
  await page.mouse.move(c0.x + 20, c0.y + 13, { steps: 4 });
  let c1 = await centre();
  expect(Math.abs(c1.x - (c0.x + 16))).toBeLessThan(1.5); expect(Math.abs(c1.y - (c0.y + 10))).toBeLessThan(1.5);
  // Keep dragging beyond the minimap's edge: the pointer is captured, so the view keeps following.
  const m = (await mm.boundingBox())!;
  await page.mouse.move(m.x + m.width + 40, c0.y + 13, { steps: 4 });
  c1 = await centre();
  expect(c1.x).toBeGreaterThan(c0.x + 60);
  // No selection box was started on the canvas behind it.
  await expect(page.locator('.band')).toHaveCount(0);
  await page.mouse.up();
  expect(await world()).not.toBe(t0);
  // A click elsewhere centres the view there.
  await page.mouse.click(m.x + 20, m.y + m.height - 15);
  const c2 = await centre();
  expect(Math.abs(c2.x - (m.x + 20))).toBeLessThan(1.5); expect(Math.abs(c2.y - (m.y + m.height - 15))).toBeLessThan(1.5);
});

test('Edit > Spread out overlapping components separates components placed on top of each other, in one undo step', async ({ page }) => {
  await page.goto('/?example=quick-truss'); await ready(page);
  // Drag "Negative" onto "Vector XYZ".
  const neg = page.locator('.world .node', { hasText: 'Negative' }).locator('.hd'), vec = page.locator('.world .node', { hasText: 'Vector XYZ' }).locator('.hd');
  const a = (await neg.boundingBox())!, b = (await vec.boundingBox())!;
  await page.mouse.move(a.x + 20, a.y + 8); await page.mouse.down(); await page.mouse.move(b.x + 30, b.y + 14, { steps: 6 }); await page.mouse.up();
  expect((await problems(page)).some(p => p.startsWith('overlap: Negative / Vector XYZ') || p.startsWith('overlap: Vector XYZ / Negative'))).toBe(true);
  await page.locator('.menubar .menu-btn', { hasText: /^Edit$/ }).click();
  await page.locator('[role="menuitem"]', { hasText: 'Spread out overlapping components' }).click();
  await expect(page.locator('.toast')).toContainText('so that none overlaps another');
  expect((await problems(page)).filter(p => p.startsWith('overlap'))).toEqual([]);
  await page.keyboard.press('Control+z');
  expect((await problems(page)).some(p => p.startsWith('overlap'))).toBe(true);
});
