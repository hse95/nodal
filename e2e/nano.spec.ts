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
        return JSON.stringify(/frame|reinforcement/i.test(text) ? frame : beam);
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
  await expect(page.locator('.as-running')).toContainText('On this computer · Gemini Nano (basic mode)');
  await page.reload(); await ready(page);
  if (!(await page.locator('.assistant').isVisible())) await page.locator('.rb-ai').click();
  await expect(page.locator('.as-running')).toContainText('Gemini Nano');
  expect(errors).toEqual([]);
});

test('a browser without Gemini Nano is told why and what it needs; Claude stays the default', async ({ page }) => {
  await fakeNano(page, null);
  await page.goto('/?new=1'); await ready(page);
  await page.locator('.rb-ai').click();
  await expect(page.locator('.as-running')).toContainText('Anthropic');
  await expect(page.locator('.as-settings')).toBeVisible();
  await page.locator('select[aria-label="AI model"]').selectOption('nano');
  await expect(page.locator('.as-settings .as-nano .as-warn')).toContainText('Gemini Nano is not available in this browser. It needs desktop Chrome 148 or later');
});

test('basic mode: Nano fills a form, the user corrects it, Nodal builds and solves it (wL²/8), and one undo removes it', async ({ page }) => {
  const errors = watch(page);
  await fakeNano(page, 'available');
  const anthropic: string[] = []; page.on('request', r => { if (r.url().includes('anthropic.com')) anthropic.push(r.url()); });
  await openNano(page);
  await page.locator('.as-head button', { hasText: 'Settings' }).click();
  await say(page, 'Make a 20 ft simply supported steel beam with 2 kip/ft');
  const form = page.locator('.as-form');
  await expect(form).toBeVisible({ timeout: 10_000 });
  // Units were converted by code before the model saw the request; the model was held to the form.
  expect(await page.evaluate(() => (window as any).__nano.asked[0])).toBe('Make a 6.096 m simply supported steel beam with 29.188 kN/m');
  expect(await page.evaluate(() => (window as any).__nano.schema)).toBe(true);
  await expect(form.locator('select[aria-label="Structure"]')).toHaveValue('simple_beam');
  await expect(form.locator('input[aria-label="Length"]')).toHaveValue('6');
  await expect(form.locator('input[aria-label="Uniform load"]')).toHaveValue('10');
  expect(await page.locator('.world .node').count()).toBe(0);                          // nothing built before the user says so
  await form.locator('input[aria-label="Uniform load"]').fill('20'); await form.locator('input[aria-label="Uniform load"]').press('Tab');
  await form.locator('button', { hasText: 'Build this model' }).click();
  await expect(page.locator('.as-msg').last()).toContainText("Built and solved. Nodal's solver: bending moments from 0 to 90 kN·m", { timeout: 30_000 });
  expect(await page.locator('.world .node').count()).toBeGreaterThan(8);
  await expect(form.locator('button', { hasText: 'Build this model' })).toHaveCount(0);
  await expect(form.locator('input[aria-label="Length"]')).toBeDisabled();
  await page.locator('.as-undo').click();
  await expect(page.locator('.world .node')).toHaveCount(0);
  expect(anthropic).toEqual([]);
  expect(errors).toEqual([]);
});

test('basic mode builds a frame with several bays and stories; an out-of-scope request is refused without a Build button', async ({ page }) => {
  await fakeNano(page, 'available');
  await openNano(page);
  await page.locator('.as-head button', { hasText: 'Settings' }).click();
  await say(page, 'Two-bay, two-story frame, 6 m bays, 3.5 m stories, 20 kN/m on the beams');
  const form = page.locator('.as-form').last();
  await expect(form.locator('input[aria-label="Bays"]')).toHaveValue('2', { timeout: 10_000 });
  await expect(form.locator('select[aria-label="Bases"]')).toHaveValue('fixed_bases');
  // Add a sideways load at the top, then build.
  await form.locator('button', { hasText: '+ sideways load' }).click();
  await expect(form.locator('input[aria-label="at height"]')).toHaveValue('7');
  await form.locator('button', { hasText: 'Build this model' }).click();
  await expect(page.locator('.as-msg').last()).toContainText('Built and solved.', { timeout: 30_000 });
  await expect(page.locator('.world .node', { hasText: 'Beam: columns' })).toHaveCount(1);
  await say(page, 'Design the reinforcement of a concrete core wall');
  await expect(page.locator('.as-msg').last()).toContainText('This is outside what the basic mode can build', { timeout: 10_000 });
  await expect(page.locator('.as-form').last().locator('button', { hasText: 'Build this model' })).toHaveCount(0);
});
