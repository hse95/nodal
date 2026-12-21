import { test, expect, Page, Route } from '@playwright/test';

/**
 * How the assistant's replies are drawn: tables, formulas, and model text that tries to inject markup.
 * Anthropic is never called: the API is answered here with a streamed (server-sent events) reply.
 */
const API = 'https://api.anthropic.com/v1/messages';
function sseBody(text: string): string {
  const ev: any[] = [{ type: 'message_start', message: { usage: { input_tokens: 1200, output_tokens: 0 } } }, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }];
  for (let k = 0; k < text.length; k += 12) ev.push({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: text.slice(k, k + 12) } });
  ev.push({ type: 'content_block_stop', index: 0 }, { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 80 } }, { type: 'message_stop' });
  return ev.map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
}
async function mockClaude(page: Page, reply: string) {
  await page.route(API, (route: Route) => route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'text/event-stream', body: sseBody(reply) }));
}
const watch = (page: Page) => { const errors: string[] = []; page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); }); return errors; };

const REPLY = [
  'Built a **simply supported beam**: 6 m span, 20 kN/m, default I section (*assumed*). From Nodal\'s solver:',
  '',
  '| Quantity | Value | Hand check |',
  '|:--|--:|:-:|',
  '| Largest moment | 90.0 kN·m | $\\frac{wL^2}{8} = 90$ |',
  '| Largest deflection | 14.2 mm | $\\frac{5wL^4}{384EI}$ |',
  '| Note | <img src=x onerror="window.__pwned=1"> | <script>window.__pwned=2</script> |',
  '',
  'The moment at midspan is $M = \\frac{wL^2}{8}$, with $w$ the load per metre. Prices like $5 and $10 stay text.',
  '',
  '$$\\delta_{\\max} = \\frac{5\\,w L^4}{384\\,E I}$$',
  '',
  'All members:',
  '| Member | Start | End | Length [m] | Axial [kN] | Shear [kN] | Moment [kN·m] | Utilization |',
  '|---|---|---|--:|--:|--:|--:|--:|',
  '| B1 | N1 | N2 | 6.000 | 0.00 | 60.00 | 90.00 | 0.42 |',
  '| B2 | N2 | N3 | 6.000 | 0.00 | 60.00 | 90.00 | 0.42 |',
  '',
  '<img src=x onerror="window.__pwned=1"> <script>window.__pwned=2</script> $\\href{javascript:alert(1)}{x}$ [link](javascript:alert(1))',
].join('\n');

test('replies show tables and typeset formulas, and model markup stays text', async ({ page }) => {
  const errors = watch(page);
  await mockClaude(page, REPLY);
  await page.addInitScript(() => { localStorage.setItem('nodal.tourDone', '1'); localStorage.setItem('nodal.theme', 'light'); });
  await page.goto('/?new=1');
  await expect(page.locator('.status .ok, .status .warn')).toBeVisible({ timeout: 60_000 });
  await page.locator('.rb-ai').click();
  await page.locator('.as-settings input[type="password"]').fill('sk-ant-test-key-0123456789');
  await page.locator('.as-head button', { hasText: 'Settings' }).click();
  await page.locator('.as-input textarea').fill('Simply supported beam, 6 m, 20 kN/m. Show the results as a table.');
  await page.locator('.as-input textarea').press('Enter');
  await expect(page.locator('.as-input .primary')).toBeVisible({ timeout: 60_000 });

  const md = page.locator('.as-msg .md').last();
  // The table: header, alignment and cells, with formatting inside cells.
  const t = md.locator('table').first();
  await expect(md.locator('table')).toHaveCount(2);
  await expect(t.locator('th')).toHaveText(['Quantity', 'Value', 'Hand check']);
  await expect(t.locator('tbody tr')).toHaveCount(3);
  await expect(t.locator('tbody tr').nth(0).locator('td').nth(0)).toHaveText('Largest moment');
  await expect(t.locator('tbody tr').nth(1).locator('td').nth(1)).toHaveText('14.2 mm');
  await expect(t.locator('tbody tr').nth(1).locator('td').nth(1)).toHaveClass(/a-right/);
  await expect(t.locator('tbody tr').nth(0).locator('td').nth(2).locator('.katex')).toHaveCount(1);
  await expect(t.locator('tbody tr').nth(2).locator('td').nth(1)).toHaveText('<img src=x onerror="window.__pwned=1">');
  await expect(t.locator('tbody tr').nth(2).locator('td').nth(2)).toHaveText('<script>window.__pwned=2</script>');
  // Formulas: two in the table, two inline, one on its own line, and the \href one drawn without a link.
  await expect(md.locator('.md-math .katex')).toHaveCount(6);
  await expect(md.locator('.md-display .katex-display')).toHaveCount(1);
  await expect(md.locator('.md-math.plain')).toHaveCount(0);
  await expect(md).toContainText('Prices like $5 and $10 stay text.');
  await expect(md.locator('em')).toHaveText('assumed');
  // A wide table scrolls inside the reply; the chat itself does not scroll sideways.
  const wide = md.locator('.md-table').nth(1);
  expect(await wide.evaluate(e => e.scrollWidth > e.clientWidth + 4)).toBe(true);
  expect(await page.locator('.as-list').evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  // Nothing the model wrote became markup.
  await expect(md).toContainText('<img src=x onerror="window.__pwned=1"> <script>window.__pwned=2</script>');
  await expect(md).toContainText('[link](javascript:alert(1))');
  await expect(page.locator('.as-list img, .as-list script, .as-list iframe')).toHaveCount(0);
  await expect(page.locator('a[href^="javascript"], [href^="javascript"]')).toHaveCount(0);
  await expect(md.locator('a')).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as any).__pwned)).toBeUndefined();

  if (process.env.SHOTS) { await md.scrollIntoViewIfNeeded(); await page.locator('.assistant').screenshot({ path: process.env.SHOTS + '/chat-format-light.png' }); }
  await page.locator('button[aria-label="Toggle theme"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(md.locator('table')).toHaveCount(2);
  await expect(md.locator('.md-math .katex')).toHaveCount(6);
  if (process.env.SHOTS) { await page.waitForTimeout(200); await page.locator('.assistant').screenshot({ path: process.env.SHOTS + '/chat-format-dark.png' }); }
  expect(await page.evaluate(() => (window as any).__pwned)).toBeUndefined();
  expect(errors).toEqual([]);
});
