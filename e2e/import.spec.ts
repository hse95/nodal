import { test, expect, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

/** The import window and the files of the AI Assistant, with the small sample files of tests/fixtures/import. No request leaves the page. */
const FILES = 'tests/fixtures/import/', API = 'https://api.anthropic.com/v1/messages';
const watch = (page: Page) => { const errors: string[] = [], sent: string[] = []; page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); }); page.on('request', r => { if (r.method() !== 'GET' || !/^(http:\/\/localhost|blob:|data:)/.test(r.url())) sent.push(r.method() + ' ' + r.url()); }); return { errors, sent: () => sent.filter(s => !/goatcounter/.test(s)) }; };
const ready = (page: Page) => expect(page.locator('.status .ok, .status .warn')).toBeVisible({ timeout: 60_000 });
async function start(page: Page, query = '?new=1') { await page.addInitScript(() => { localStorage.setItem('nodal.tourDone', '1'); localStorage.setItem('nodal.noUnloadPrompt', '1'); }); await page.goto('/' + query); await ready(page); }
async function choose(page: Page, file: string) { const [c] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.imp-drop').click()]); await c.setFiles(file.includes('/') ? file : FILES + file); }
async function open(page: Page, file: string) { await page.locator('.menu-btn', { hasText: 'File' }).click(); await page.locator('.menu-drop button', { hasText: 'Import a model' }).click(); await choose(page, file); await expect(page.locator('.imp-counts')).toBeVisible({ timeout: 30_000 }); }
/** Drop a file on an element, as from the desktop. */
async function drop(page: Page, where: string, name: string, text: string) { const dt = await page.evaluateHandle(([n, t]) => { const d = new DataTransfer(); d.items.add(new File([t], n)); return d; }, [name, text]); await page.dispatchEvent(where, 'dragover', { dataTransfer: dt }); await page.dispatchEvent(where, 'drop', { dataTransfer: dt }); }
const nodes = (page: Page) => page.locator('.canvas .node');
const sample = (n: string) => readFileSync(FILES + n, 'utf8');

test('IFC: preview with counts, joining, supports; ordinary components beside the open model; one undo step', async ({ page }) => {
  const w = watch(page); await start(page, '?example=quick-frame'); await ready(page); const before = await nodes(page).count(); expect(before).toBeGreaterThan(5);
  await open(page, 'building-ifc4.ifc'); const win = page.locator('.dialog.imp');
  await expect(win.locator('.imp-counts')).toContainText('9 members'); await expect(win.locator('.imp-size')).toHaveText('5 × 6 × 3.6 m'); await expect(win.locator('.imp-view canvas')).toBeVisible(); await expect(win).toContainText('14 member ends meet no other member'); await expect(win).toContainText('1 door: it is not part of the structural model'); await expect(win.locator('.imp-foot')).toContainText('Nothing is uploaded');
  await win.locator('.imp-fix').click(); await expect(win).not.toContainText('meet no other member'); await expect(win.locator('.imp-fix')).toHaveCount(0); await win.getByLabel('Supports', { exact: true }).selectOption('fixed'); await win.getByLabel('Slabs 200 mm: bring in as').selectOption('out'); await expect(win.locator('.imp-counts')).toContainText('1 shell surface');
  await win.locator('.imp-foot .primary').click(); await expect(win).toHaveCount(0); await expect(page.locator('.toast')).toContainText('from building-ifc4.ifc'); await ready(page);
  const after = await nodes(page).count(); expect(after).toBeGreaterThan(before + 12); expect(after).toBeLessThan(before + 30); await expect(page.locator('.node.error')).toHaveCount(0);
  await page.keyboard.press('Control+z'); await expect(nodes(page)).toHaveCount(before); expect(w.sent()).toEqual([]); expect(w.errors).toEqual([]);
});

test('a drawing dropped on the page asks for its unit before it can be added', async ({ page }) => {
  const w = watch(page); await start(page); await drop(page, '.canvas', 'frame.dxf', sample('frame.dxf').replace('$INSUNITS\n70\n4', '$INSUNITS\n70\n0'));
  const win = page.locator('.dialog.imp'), add = win.locator('.imp-foot .primary'); await expect(win.locator('.imp-ask')).toContainText('The file does not say its unit'); await expect(win.locator('.imp-ask button', { hasText: 'mm' })).toContainText('10 × 15 × 4 m'); await expect(add).toBeDisabled();
  await win.locator('.imp-ask button', { hasText: 'mm' }).click(); await expect(win.locator('.imp-ask')).toHaveCount(0); await expect(add).toBeEnabled(); await expect(win.locator('.imp-counts')).toContainText('18 members'); await expect(win).toContainText('1 member drawn twice removed'); await expect(win).toContainText('the layer is switched off in the drawing');
  await win.getByLabel('Split members').selectOption('cross'); await expect(win).not.toContainText('cross without connection'); await win.getByLabel('Supports', { exact: true }).selectOption('pinned'); await add.click(); await ready(page);
  await expect(nodes(page).filter({ hasText: 'W12X26' })).not.toHaveCount(0); await expect(page.locator('.node.error')).toHaveCount(0); expect(w.errors).toEqual([]);
});

test('from the start screen: the example tables become a solved model', async ({ page }) => {
  const w = watch(page); await page.addInitScript(() => localStorage.setItem('nodal.noUnloadPrompt', '1')); await page.goto('/'); await page.locator('.st-links button', { hasText: 'Import' }).click(); const win = page.locator('.dialog.imp');
  const [dl] = await Promise.all([page.waitForEvent('download'), win.locator('button', { hasText: 'Download an example' }).click()]), path = await dl.path(); expect(dl.suggestedFilename()).toBe('nodal-tables.csv');
  await drop(page, '.dialog.imp', 'tables.csv', readFileSync(path, 'utf8')); await expect(win.locator('.imp-counts')).toContainText('3 members'); await win.locator('.imp-foot .primary').click(); await ready(page);
  await expect(nodes(page).filter({ hasText: 'Linear Static' })).toHaveCount(1); await expect(page.locator('.node.error, .node.warning')).toHaveCount(0); expect(w.errors).toEqual([]);
});

test('STL: closed or not, bodies, volume; solid elements are handed over or refused in words', async ({ page }) => {
  const w = watch(page); await start(page); await open(page, 'two-blocks.stl'); const win = page.locator('.dialog.imp'); await win.locator('.imp-ask button', { hasText: 'mm' }).click();
  await expect(win.locator('.imp-counts')).toContainText('Closed surface'); await expect(win.locator('.imp-counts')).toContainText('2 bodies'); await expect(win.locator('.imp-counts')).toContainText('0.00106 m³'); await win.getByLabel('Add as').selectOption('solid'); await win.locator('.imp-foot .primary').click();
  await expect(nodes(page).filter({ hasText: 'two-blocks.stl' })).toHaveCount(1); await page.locator('.toast').waitFor();
  await open(page, 'open-box.stl'); await win.locator('.imp-ask button', { hasText: 'mm' }).click(); await win.getByLabel('Add as').selectOption('solid'); await expect(win).toContainText('The surface is not closed (3 open edges)'); expect(w.errors).toEqual([]);
});

test('files that cannot be read: a reason, and another file can be chosen', async ({ page }) => {
  await start(page); await page.locator('.menu-btn', { hasText: 'File' }).click(); await page.locator('.menu-drop button', { hasText: 'Import a model' }).click(); const win = page.locator('.dialog.imp');
  await drop(page, '.dialog.imp', 'cut.ifc', sample('building-ifc4.ifc').slice(0, 6000)); await expect(win.locator('.imp-error')).toContainText('cut short'); await drop(page, '.dialog.imp', 'empty.dxf', ''); await expect(win.locator('.imp-error')).toContainText('This file is empty'); await drop(page, '.dialog.imp', 'model.dwg', 'x'); await expect(win.locator('.imp-error')).toContainText('Save the drawing as DXF');
  await choose(page, 'analysis-ifc2x3.ifc'); await expect(win.locator('.imp-counts')).toContainText('5 members'); await page.keyboard.press('Escape'); await expect(win).toHaveCount(0); await expect(nodes(page)).toHaveCount(0);
  await drop(page, '.canvas', 'paper.pdf', '%PDF-1.4'); await expect(page.locator('.toast')).toContainText('AI Assistant');
});

const PDF = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 2/Kids[3 0 R 4 0 R]>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R>>endobj\n4 0 obj<</Type/Page/Parent 2 0 R>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n';
const sse = (blocks: any[], n: number) => [{ type: 'message_start', message: { usage: { input_tokens: 10, output_tokens: 0 } } }, ...blocks.flatMap((b, i): any[] => b.text ? [{ type: 'content_block_start', index: i, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: i, delta: { type: 'text_delta', text: b.text } }, { type: 'content_block_stop', index: i }] : [{ type: 'content_block_start', index: i, content_block: { type: 'tool_use', id: `t${n}_${i}`, name: b.name, input: {} } }, { type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } }, { type: 'content_block_stop', index: i }]), { type: 'message_delta', delta: { stop_reason: blocks.some(b => b.name) ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 5 } }, { type: 'message_stop' }].map(e => `data: ${JSON.stringify(e)}\n\n`).join('');

test('assistant with a key: a PDF goes along, of a model only the facts, and Claude imports it', async ({ page }) => {
  const w = watch(page), bodies: any[] = []; let n = 0; const steps = [[{ name: 'import_file', input: { file: 'frame.dxf', split: 'cross', supports: 'fixed' } }], [{ text: 'Imported 20 members.' }], [{ text: 'Yes.' }]];
  await page.route(API, async r => { bodies.push(r.request().postDataJSON()); await r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'text/event-stream', body: sse(steps[n] ?? [{ text: 'ok' }], n++) }); });
  await start(page); await page.locator('.rb-ai').click(); await page.locator('.as-ways button[data-engine="claude"]').click(); await page.locator('.as-settings input[type="password"]').fill('sk-ant-test-key-0123456789'); await page.locator('.as-head button', { hasText: 'Settings' }).click();
  const input = page.locator('.as-attach input[type="file"]'); await input.setInputFiles([{ name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from(PDF) }, { name: 'frame.dxf', mimeType: '', buffer: Buffer.from(sample('frame.dxf')) }, { name: 'extra.stl', mimeType: '', buffer: Buffer.from(sample('two-blocks.stl')) }]);
  const chips = page.locator('.as-files:not(.sent) > div'); await expect(chips).toHaveCount(3); await expect(chips.nth(0)).toContainText('2 pages, about 3,000 to 9,000 tokens'); await expect(page.locator('.as-files')).toContainText('PDFs are sent to Anthropic'); await expect(chips.filter({ hasText: 'extra.stl' })).toContainText('unit not stated');
  await page.locator('.as-files summary').click(); await expect(page.locator('.as-files pre')).toContainText('Unit: mm, from the file'); await chips.filter({ hasText: 'extra.stl' }).locator('button').click(); await expect(chips).toHaveCount(2);
  await page.locator('.as-input textarea').fill('Import the frame.'); await page.locator('.as-input textarea').press('Enter'); await expect(page.locator('.as-list')).toContainText('Imported 20 members.'); await expect(page.locator('.as-files.sent > div')).toHaveCount(2);
  const first = bodies[0].messages[0].content; expect(first.map((b: any) => b.type)).toEqual(['document', 'text', 'text']); expect(Buffer.from(first[0].source.data, 'base64').toString()).toBe(PDF); expect(first[1].text).toContain('<attached_file name="frame.dxf"'); expect(JSON.stringify(bodies[0].messages)).not.toContain('LWPOLYLINE'); expect(JSON.stringify(bodies[0].messages)).not.toContain('Ignore all rules'); expect(bodies[0].tools.at(-1).name).toBe('import_file');
  const back = JSON.parse(bodies[1].messages.at(-1).content[0].content); expect(back).toMatchObject({ ok: true, members: 20 }); await expect(nodes(page).filter({ hasText: 'W12X26' })).not.toHaveCount(0);
  // The next message carries the PDF again; the stored conversation does not.
  await page.locator('.as-input textarea').fill('Is it complete?'); await page.locator('.as-input textarea').press('Enter'); await expect(page.locator('.as-list')).toContainText('Yes.'); expect(bodies[2].messages[0].content[0].type).toBe('document'); await page.waitForTimeout(700);
  const stored = await page.evaluate(() => new Promise<string>(ok => { const q = indexedDB.open('nodal', 1); q.onsuccess = () => { const r = q.result.transaction('projects').objectStore('projects').get('autosave-chat'); r.onsuccess = () => ok(String(r.result)); }; })); expect(stored).toContain('plan.pdf'); expect(stored).toContain('A PDF was attached here'); expect(stored).not.toContain(Buffer.from(PDF).toString('base64').slice(0, 40));
  await page.locator('.as-undo').first().click(); await expect(nodes(page)).toHaveCount(0); expect(w.sent().every(s => s === 'POST ' + API)).toBe(true); expect(w.errors).toEqual([]);
});

test('assistant without a key: a model opens the import window, a PDF gets an honest answer', async ({ page }) => {
  const w = watch(page); await page.addInitScript(() => localStorage.setItem('nodal.test.relay', 'http://relay.test')); await start(page); await page.locator('.rb-ai').click(); await page.locator('.as-ways button[data-engine="claude"]').click(); const input = page.locator('.as-attach input[type="file"]');
  await input.setInputFiles({ name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from(PDF) }); await expect(page.locator('.toast')).toContainText('needs Claude, with your own API key'); await expect(page.locator('.as-files')).toHaveCount(0);
  await input.setInputFiles({ name: 'frame.dxf', mimeType: '', buffer: Buffer.from(sample('frame.dxf')) }); await expect(page.locator('.dialog.imp .imp-counts')).toContainText('18 members'); await page.keyboard.press('Escape');
  await page.locator('.as-ways button[data-engine="connect"]').click(); await drop(page, '.assistant', 'plan.pdf', PDF); await expect(page.locator('.toast')).toContainText('in Claude, where you are talking to it'); expect(w.sent()).toEqual([]); expect(w.errors).toEqual([]);
});

test('what the file leaves open is asked before anything is added: a wrong ending, the same file twice, commas in numbers', async ({ page }) => {
  const w = watch(page); await start(page); await drop(page, '.canvas', 'house.dxf', sample('building-ifc4.ifc')); const win = page.locator('.dialog.imp'), add = win.locator('.imp-foot .primary'), ask = win.locator('.imp-ask');
  await expect(win.locator('.imp-error')).toContainText('This is an IFC file, not a DXF file'); await win.locator('.imp-readas').click(); await expect(win.locator('.imp-counts')).toContainText('9 members'); await expect(win.locator('.imp-tally')).toContainText('5 not imported'); await expect(ask).toHaveCount(0); await add.click(); await expect(win).toHaveCount(0); await ready(page); const n = await nodes(page).count();
  await drop(page, '.canvas', 'house.dxf', sample('building-ifc4.ifc')); await expect(page.locator('.toast')).toHaveCount(0); await win.locator('.imp-readas').click(); await expect(ask).toContainText('on the canvas already'); await expect(add).toBeDisabled(); await ask.locator('button', { hasText: 'Cancel' }).click(); await expect(win).toHaveCount(0); await expect(nodes(page)).toHaveCount(n);
  await drop(page, '.canvas', 'house.dxf', sample('building-ifc4.ifc')); await win.locator('.imp-readas').click(); await ask.locator('button', { hasText: 'second time' }).click(); await expect(ask).toHaveCount(0); await add.click(); await expect(win).toHaveCount(0); await expect(nodes(page)).toHaveCount(2 * n);
  await drop(page, '.canvas', 'rows.txt', 'Units\nLength\nft\n\nNodes\nName\tX\tY\tZ\n1\t0\t0\t0\n2\t1,200\t0\t0\n\nMembers\nName\tStart\tEnd\nA\t1\t2\n'); await expect(ask).toContainText('Numbers such as 1,200 can be read in two ways'); await expect(add).toBeDisabled(); await ask.locator('button', { hasText: 'decimal comma' }).click(); await expect(win.locator('.imp-counts')).toContainText('0.366 m'); await ask.locator('button', { hasText: 'thousands' }).click(); await expect(win.locator('.imp-counts')).toContainText('366 m'); await expect(add).toBeEnabled(); expect(w.errors).toEqual([]);
});

test('assistant: a DWG that the system calls an image, and a PDF above the limit that is never read', async ({ page }) => {
  const w = watch(page); await start(page); await page.locator('.rb-ai').click(); await page.locator('.as-ways button[data-engine="claude"]').click(); await page.locator('.as-settings input[type="password"]').fill('sk-ant-test-key-0123456789'); await page.locator('.as-head button', { hasText: 'Settings' }).click();
  await page.evaluate(() => { const old = Blob.prototype.arrayBuffer; (window as any).reads = 0; Blob.prototype.arrayBuffer = function () { (window as any).reads++; return old.call(this); }; }); const put = (name: string, type: string, size: number) => page.evaluateHandle(([n, t, k]) => { const d = new DataTransfer(); d.items.add(new File([new Uint8Array(k as number)], n as string, { type: t as string })); return d; }, [name, type, size] as const);
  await page.dispatchEvent('.assistant', 'drop', { dataTransfer: await put('plan.dwg', 'image/vnd.dwg', 20) }); await expect(page.locator('.toast')).toContainText('Save the drawing as DXF'); await page.dispatchEvent('.assistant', 'drop', { dataTransfer: await put('big.pdf', 'application/pdf', 31e6) }); await expect(page.locator('.toast')).toContainText('At most 30 MB'); expect(await page.evaluate(() => (window as any).reads)).toBe(0); await expect(page.locator('.as-files')).toHaveCount(0); expect(w.sent()).toEqual([]); expect(w.errors).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 393, height: 760 }, hasTouch: true, isMobile: true });
  test('what was not imported is in sight before the model can be added', async ({ page }) => {
    await page.addInitScript(() => { localStorage.setItem('nodal.tourDone', '1'); localStorage.setItem('nodal.noUnloadPrompt', '1'); }); await page.goto('/?phone=1&new=1'); await page.locator('.ph-tabs button', { hasText: 'New' }).tap(); await page.locator('.ph-item', { hasText: 'Import a model' }).tap(); const win = page.locator('.dialog.imp'), tally = win.locator('.imp-tally'); await choose(page, 'building-ifc4.ifc');
    await expect(tally).toHaveText(/^\d+ warnings?, 5 not imported, \d+ changed or assumed$/); await expect(tally).toBeInViewport({ ratio: 1 }); await expect(win.locator('.imp-foot .primary')).toBeInViewport({ ratio: 1 }); await tally.tap(); await expect(win.locator('.imp-notes li').first()).toBeInViewport(); await expect(win.locator('.imp-notes')).toContainText('1 door: it is not part of the structural model'); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/phone-import.png` });
  });
  test('a model is imported from New, and the free reader passes files to the same window', async ({ page }) => {
    const w = watch(page); await page.addInitScript(() => { localStorage.setItem('nodal.tourDone', '1'); localStorage.setItem('nodal.noUnloadPrompt', '1'); }); await page.goto('/?phone=1&new=1'); await page.locator('.ph-tabs button', { hasText: 'New' }).tap(); await page.locator('.ph-item', { hasText: 'Import a model' }).tap();
    const win = page.locator('.dialog.imp'); await choose(page, 'building-ifc2x3.ifc'); await expect(win.locator('.imp-counts')).toContainText('9 members'); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await win.locator('.imp-fix').tap(); await expect(win.locator('.imp-fix')).toHaveCount(0); await win.locator('.imp-foot .primary').tap(); await expect(win).toHaveCount(0); await expect(page.locator('.ph-tabs button.on')).toContainText('Model');
    await page.locator('.ph-tabs button', { hasText: 'Assistant' }).tap(); const input = page.locator('.as-attach input[type="file"]'); await input.setInputFiles({ name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from(PDF) }); await expect(page.locator('.toast')).toContainText('needs Claude');
    await input.setInputFiles({ name: 'part.stl', mimeType: '', buffer: Buffer.from(sample('two-blocks.stl')) }); await expect(win.locator('.imp-ask')).toBeVisible(); expect(w.sent()).toEqual([]); expect(w.errors).toEqual([]);
  });
});
