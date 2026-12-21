import { test, expect, Page } from '@playwright/test';

/**
 * The AI Assistant with Gemini Nano (Chrome's built-in model), tested with a stand-in for Chrome's Prompt API:
 * nothing is downloaded and no model runs. The stand-in records what it was asked and answers with a form.
 */
const ready = async (page: Page) => { await expect(page.locator('.status .ok, .status .warn')).toBeVisible({ timeout: 60_000 }); };
const watch = (page: Page) => { const errors: string[] = []; page.on('pageerror', e => errors.push(String(e))); return errors; };
const blank = { kind: 'simple_beam', length_m: 0, spans: 0, span_m: 0, bays: 0, stories: 0, bay_width_m: 0, story_height_m: 0, truss_type: 'none', panels: 0, depth_m: 0, supports: 'pin_roller', material: 'unspecified', uniform_load_kN_per_m: 0, point_loads: [] };
const BEAM = { ...blank, length_m: 6, uniform_load_kN_per_m: 10, material: 'steel' };
const FRAME = { ...blank, kind: 'frame', bays: 2, stories: 2, bay_width_m: 6, story_height_m: 3.5, supports: 'fixed_bases', uniform_load_kN_per_m: 20 };

/** Install the stand-in. availability: what Chrome would say, or null for a browser without the API. */
async function fakeNano(page: Page, availability: 'available' | 'downloadable' | 'unavailable' | null) {
  await page.addInitScript(([avail, beam, frame]) => {
    localStorage.setItem('nodal.tourDone', '1'); localStorage.setItem('nodal.noUnloadPrompt', '1');
    const w = window as any;
    w.__nano = { availability: avail, asked: [] as string[], system: '' };
    if (avail === null) return;
    const session = {
      clone: async () => session, destroy() {},
      prompt: async (msgs: any[], opts: any) => {
        const text = msgs[0].content.find((c: any) => c.type === 'text').value as string;
        w.__nano.asked.push(text); w.__nano.schema = !!opts?.responseConstraint;
        await new Promise(r => setTimeout(r, 300));
        w.__nano.images = (w.__nano.images ?? 0) + msgs[0].content.filter((c: any) => c.type === 'image').length;
        const props = opts?.responseConstraint?.properties ?? {};
        // A sketch is read with two short questions: what is drawn, then its numbers as written.
        if (props.structure) return JSON.stringify({ structure: 'beam', walls: 'left end', free_end: 'right end', triangles: 0, base: 'fixed', units: 'ft and kips', material: 'unspecified' });
        if (props.lengths) return JSON.stringify({ total: 10, lengths: [6, 4], uniform_load: 0, point_loads: [5] });
        const cur = text.match(/^This is the form for the current model:\n(.*)$/m);
        if (cur) {                                   // a follow-up: change the current form as a small model might
          const f = JSON.parse(cur[1]), ask = text.match(/The user asks for this change: "([^"]*)"/)![1];
          if (/fixed/i.test(ask)) { f.supports = 'fixed_fixed'; f.uniform_load_kN_per_m = 99; }   // 99: a field it was not asked to change
          if (/roller/i.test(ask)) f.supports = 'pin_roller';
          const w = ask.match(/(\d+(?:\.\d+)?) kN\/m/); if (w) f.uniform_load_kN_per_m = Number(w[1]);
          return JSON.stringify(f);
        }
        return JSON.stringify(/frame|reinforcement/i.test(text) ? frame : /cantilever/i.test(text) ? { ...beam, kind: 'cantilever', length_m: 4, supports: 'fixed_free', uniform_load_kN_per_m: 0, point_loads: [{ value_kN: 10, position_m: 4, direction: 'down' }] } : beam);
      },
    };
    w.LanguageModel = {
      availability: async () => w.__nano.availability,
      create: async (o: any) => {
        w.__nano.system = o.initialPrompts?.[0]?.content ?? '';
        if (w.__nano.availability === 'downloadable') {
          const t = new EventTarget(); o.monitor?.(t);
          for (const loaded of [0.25, 0.6, 1]) { await new Promise(r => setTimeout(r, 150)); t.dispatchEvent(Object.assign(new Event('downloadprogress'), { loaded })); }
          w.__nano.availability = 'available';
        }
        return session;
      },
    };
  }, [availability, BEAM, FRAME] as const);
}
async function openNano(page: Page) {
  await page.goto('/?new=1'); await ready(page);
  await page.locator('.rb-ai').click();
  await expect(page.locator('.as-settings')).toBeVisible();          // open by default while Claude has no key
  await page.locator('select[aria-label="AI model"]').selectOption('nano');
}
const say = async (page: Page, t: string) => { await page.locator('.as-input textarea').fill(t); await page.locator('.as-input textarea').press('Enter'); };

test('Gemini Nano is offered with its download size and speed; the download runs once, from a click, and the choice is remembered', async ({ page }) => {
  const errors = watch(page);
  await fakeNano(page, 'downloadable');
  await openNano(page);
  const card = page.locator('.as-settings .as-nano');
  await expect(card).toContainText('Chrome downloads it once, about 4 GB');
  await expect(card).toContainText('22 GB of free disk space');
  await expect(card).toContainText('Expect it to be slower than Claude');
  await expect(card).toContainText('nothing you type or attach leaves your computer');
  expect(await page.evaluate(() => (window as any).__nano.system)).toBe('');           // nothing started before the click
  await card.locator('button', { hasText: 'Download Gemini Nano (about 4 GB)' }).click();
  await expect(card).toContainText('Ready on this computer.', { timeout: 10_000 });
  expect(await page.evaluate(() => (window as any).__nano.system)).toContain('fill in a form');
  await expect(page.locator('.as-running')).toHaveAttribute('title', 'Answers come from Gemini Nano, on this computer');
  await page.reload(); await ready(page);
  if (!(await page.locator('.assistant').isVisible())) await page.locator('.rb-ai').click();
  await expect(page.locator('.as-running')).toContainText('Gemini Nano');
  expect(errors).toEqual([]);
});

test('a browser without Gemini Nano is told why and what it needs; Claude stays the default', async ({ page }) => {
  await fakeNano(page, null);
  await page.goto('/?new=1'); await ready(page);
  await page.locator('.rb-ai').click();
  await expect(page.locator('.as-running')).toHaveAttribute('title', /from Anthropic$/);
  await expect(page.locator('.as-settings')).toBeVisible();
  await page.locator('select[aria-label="AI model"]').selectOption('nano');
  await expect(page.locator('.as-settings .as-nano')).toContainText(/Gemini Nano is not available in this browser\..*It needs:.*desktop Chrome 148 or later.*22 GB of free disk space/s);
});

const last = (page: Page) => page.locator('.as-msg').last();
const statics = (page: Page) => page.locator('.world .node', { hasText: 'Linear Static' });

test('basic mode: Nano builds at once and shows what it read; a follow-up changes the model in place; undo and the value editor work', async ({ page }) => {
  const errors = watch(page);
  await fakeNano(page, 'available');
  const anthropic: string[] = []; page.on('request', r => { if (r.url().includes('anthropic.com')) anthropic.push(r.url()); });
  await openNano(page);
  await page.locator('.as-head button', { hasText: 'Settings' }).click();
  await say(page, 'Make a 20 ft simply supported steel beam with 2 kip/ft');
  // Units were converted by code before the model saw the request; the model was held to the form; the model is built at once.
  await expect(last(page)).toContainText("Built and solved. Nodal's solver: bending moments from 0 to 45 kN·m", { timeout: 30_000 });
  expect(await page.evaluate(() => (window as any).__nano.asked[0])).toBe('Make a 6.096 m simply supported steel beam with 29.188 kN/m');
  expect(await page.evaluate(() => (window as any).__nano.schema)).toBe(true);
  const table = last(page).locator('table.as-table');
  await expect(table.locator('tr:has(th:text-is("Structure"))')).toContainText('Beam on two supports');
  await expect(table.locator('tr:has(th:text-is("Length"))')).toContainText('6 m');
  await expect(table.locator('tr:has(th:text-is("Supports"))')).toContainText('Pin and roller');
  await expect(table.locator('tr:has(th:text-is("Uniform load"))')).toContainText('10 kN/m');
  await expect(table.locator('tr:has(th:text-is("Section"))')).toContainText('assumed');
  await expect(statics(page)).toHaveCount(1);
  await expect(page.locator('.as-input textarea')).toHaveAttribute('placeholder', /Type a change/);

  // A follow-up: the model gets the current form; the field it changed without being asked is put back by code.
  await say(page, 'Both ends are fixed');
  await expect(last(page)).toContainText('Rebuilt and solved. Nodal\'s solver: bending moments from −30 to 15 kN·m', { timeout: 30_000 });   // −wL²/12, +wL²/24
  await expect(last(page)).toContainText('Changed: Supports: Pin and roller → Fixed at both ends');
  expect(await page.evaluate(() => (window as any).__nano.asked[1])).toContain('"supports":"pin_roller"');
  await expect(last(page).locator('table.as-table tr:has(th:text-is("Uniform load"))')).toContainText('10 kN/m');
  await expect(statics(page)).toHaveCount(1);                                         // replaced, not added

  // Undo the follow-up: the first model is back, and the next change applies to it.
  await last(page).locator('.as-undo').click();
  await expect(statics(page)).toHaveCount(1);
  await expect(page.locator('.world .node', { hasText: 'Span [m]' })).toHaveCount(1);   // the template's slider: the first model
  // Edit the values of the model on the canvas and rebuild.
  const first = page.locator('.as-msg').nth(1);
  await first.locator('button', { hasText: 'edit the values' }).click();
  await first.locator('input[aria-label="Uniform load"]').fill('20'); await first.locator('input[aria-label="Uniform load"]').press('Tab');
  await first.locator('button', { hasText: 'Rebuild' }).click();
  await expect(last(page)).toContainText('Rebuilt and solved. Nodal\'s solver: bending moments from 0 to 90 kN·m', { timeout: 30_000 });
  await expect(last(page)).toContainText('Changed: Uniform load: 10 kN/m → 20 kN/m');
  await expect(statics(page)).toHaveCount(1);
  expect(anthropic).toEqual([]);
  expect(errors).toEqual([]);
});

test('basic mode: a frame builds at once; an out-of-scope change leaves it alone; a new request builds a second model', async ({ page }) => {
  await fakeNano(page, 'available');
  await openNano(page);
  await page.locator('.as-head button', { hasText: 'Settings' }).click();
  await say(page, 'Two-bay, two-story frame, 6 m bays, 3.5 m stories, 20 kN/m on the beams');
  await expect(last(page)).toContainText('Built and solved.', { timeout: 30_000 });
  await expect(last(page).locator('table.as-table tr:has(th:text-is("Bays"))')).toContainText('2 × 6 m');
  await expect(last(page).locator('table.as-table tr:has(th:text-is("Stories"))')).toContainText('2 × 3.5 m');
  await expect(page.locator('.world .node', { hasText: 'Beam: columns' })).toHaveCount(1);
  await say(page, 'Design the reinforcement of a concrete core wall');
  await expect(last(page)).toContainText('That change is outside what the basic mode can build, so the model is unchanged', { timeout: 10_000 });
  await expect(page.locator('.world .node', { hasText: 'Beam: columns' })).toHaveCount(1);
  await say(page, 'Make a 4 m cantilever with 10 kN at the tip');
  await expect(last(page)).toContainText('Built and solved. Nodal\'s solver: bending moments from −40 to 0 kN·m', { timeout: 30_000 });
  await expect(statics(page)).toHaveCount(2);                                          // a new request adds a model
});

test('basic mode: a follow-up keeps slider values changed on the canvas; undoing a reply also marks the later replies as undone', async ({ page }) => {
  const errors = watch(page);
  await fakeNano(page, 'available');
  await openNano(page);
  await page.locator('.as-head button', { hasText: 'Settings' }).click();
  await say(page, 'Simply supported steel beam');
  await expect(last(page)).toContainText('Built and solved.', { timeout: 30_000 });
  // The user changes the span with the template's slider on the canvas, then asks for a different load.
  const span = page.locator('.world .node', { hasText: 'Span [m]' }).locator('input.num');
  await span.fill('9'); await span.press('Enter');
  await say(page, 'make the load 30 kN/m');
  await expect(last(page)).toContainText('bending moments from 0 to 303.75 kN·m', { timeout: 30_000 });   // 30 × 9² / 8: the 9 m span was kept
  await expect(last(page).locator('table.as-table tr:has(th:text-is("Length"))')).toContainText('9 m');
  await say(page, 'Both ends are fixed');
  await expect(last(page)).toContainText('Rebuilt and solved.', { timeout: 30_000 });
  // Undo the load reply: the fixed-ends reply after it is undone too, and loses its Undo button.
  const replies = page.locator('.as-msg:not(.user)');
  await replies.nth(1).locator('.as-undo').click();
  await expect(replies.nth(2)).toContainText('Changes undone.');
  await expect(replies.nth(2).locator('.as-undo')).toHaveCount(0);
  await expect(page.locator('.as-undo')).toHaveCount(1);                               // only the first reply can still be undone
  await expect(statics(page)).toHaveCount(1);
  expect(errors).toEqual([]);
});


test('basic mode: a hand sketch is read with two short questions, and code converts units and places the load', async ({ page }) => {
  const errors = watch(page);
  await fakeNano(page, 'available');
  await openNano(page);
  await page.locator('.as-head button', { hasText: 'Settings' }).click();
  const png = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 800; c.height = 600; const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, 800, 600); g.fillStyle = '#222'; g.fillRect(100, 300, 600, 6); return c.toDataURL('image/png').split(',')[1]; });
  await page.locator('.as-attach input[type="file"]').setInputFiles({ name: 'sketch.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await page.locator('.as-input textarea').press('Enter');
  // A 10 ft cantilever, fixed at the left, 5 kips at the tick mark 6 ft from the wall: 22.241 kN × 1.829 m.
  await expect(last(page)).toContainText("Built and solved. Nodal's solver: bending moments from −40.68 to 0 kN·m", { timeout: 30_000 });
  const asked = await page.evaluate(() => (window as any).__nano.asked as string[]);
  expect(asked[0]).toContain('Look at this hand sketch'); expect(asked[1]).toContain('Read the numbers written on this hand sketch of a beam');
  expect(await page.evaluate(() => (window as any).__nano.images)).toBe(2);
  const table = last(page).locator('table.as-table');
  await expect(table.locator('tr:has(th:text-is("Structure"))')).toContainText('Cantilever');
  await expect(table.locator('tr:has(th:text-is("Length"))')).toContainText('3.048 m');
  await expect(last(page)).toContainText('Read from a sketch: check the supports');
  expect(errors).toEqual([]);
});
