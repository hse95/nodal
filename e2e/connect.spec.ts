import { expect, test, type Page, type WebSocketRoute } from '@playwright/test';

/** Nodal Connect with a relay played by the test: the panel, the Allow page, and the tool calls in the open tab. */
const RELAY = 'http://relay.test', SECRET = 'A'.repeat(43);
const slider = (label: string, value: number) => ({ type: 'param.slider', label, settings: { value, min: 0, max: 20 } });

async function open(page: Page, linked: boolean, path = '/?new=1') {
  let line: WebSocketRoute | null = null, n = 0; const waiting = new Map<string, (r: any) => void>(), sent: any[] = [];
  await page.addInitScript(([r, s, on]) => { localStorage.setItem('nodal.test.relay', r as string); localStorage.setItem('nodal.tourDone', '1'); localStorage.setItem('nodal.noUnloadPrompt', '1'); if (on && !sessionStorage.getItem('linked')) { sessionStorage.setItem('linked', '1'); localStorage.setItem('nodal.connect', JSON.stringify({ secret: s, on: true })); } }, [RELAY, SECRET, linked]);
  await page.routeWebSocket(RELAY.replace('http', 'ws') + '/tab', ws => {
    line = ws; ws.send(JSON.stringify({ t: 'apps', apps: [{ name: 'Claude', since: Date.now() }] }));
    ws.onMessage(m => { if (m === 'ping') { ws.send('pong'); return; } const x = JSON.parse(String(m)); sent.push(x); if (x.t === 'result') { waiting.get(x.id)?.(x.result); waiting.delete(x.id); } if (x.t === 'forget') ws.send('{"t":"apps","apps":[]}'); });
  });
  await page.goto(path); await expect(page.locator('.status .ok, .status .warn')).toBeVisible({ timeout: 60_000 });
  const call = async (name: string, args: unknown = {}) => { await expect.poll(() => !!line).toBe(true); const id = 'c' + ++n; return new Promise<any>(done => { waiting.set(id, done); line!.send(JSON.stringify({ t: 'call', id, name, args, app: 'Claude' })); }); };
  return { call, sent, isOpen: () => !!line };
}
const panel = (page: Page) => page.getByRole('button', { name: 'AI Assistant' }).first().click();

test('two ways to use an AI are offered, and Connect to Claude opens Claude with everything filled in', async ({ page }) => {
  const r = await open(page, false); await panel(page);
  await expect(page.locator('.as-ways button b')).toHaveText(['Connect to Claude', 'Claude with an API key']);
  await expect(page.locator('.as-ways [data-engine="connect"]')).toHaveAttribute('aria-checked', 'true');
  const u = new URL((await page.locator('a.as-go').first().getAttribute('href'))!);
  expect(u.origin + u.pathname).toBe('https://claude.ai/customize/connectors'); expect(u.searchParams.get('connectorName')).toBe('Nodal'); expect(u.searchParams.get('connectorUrl')).toBe(RELAY + '/mcp');
  expect(r.isOpen()).toBe(false);                                  // nothing is contacted before Allow
  await page.locator('.as-ways [data-engine="claude"]').click(); await expect(page.locator('.as-settings input[type="password"]')).toBeVisible();
  await expect(page.locator('.as-input')).toBeVisible();
});

test('a browser that remembers the removed Gemini Nano option gets Connect to Claude', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('nodal.ai.engine', 'nano')); await open(page, false); await panel(page);
  await expect(page.locator('.as-ways [data-engine="connect"]')).toHaveAttribute('aria-checked', 'true'); await expect(page.locator('.assistant')).not.toContainText('Gemini');
});

test('Claude builds, solves, changes and reads a model in the open tab; one click undoes it', async ({ page }) => {
  const { call } = await open(page, true), w = (from: string, output?: string) => ({ from, output });
  expect((await call('modeling_guide')).text).toContain('# Nodal modeling guide');
  const r = await call('add_components', { components: [slider('Span', 8), slider('Load', 10),
    { type: 'vec.point', label: 'End', inputs: { X: w('Span'), Y: 0, Z: 0 } }, { type: 'crv.line', label: 'Axis', inputs: { A: '0, 0, 0', B: w('End') } },
    { type: 'fe.material', label: 'Steel' }, { type: 'fe.sec.i', label: 'Shape' }, { type: 'fe.beam', label: 'Beam', inputs: { Curve: w('Axis'), Section: w('Shape'), Material: w('Steel'), ID: 'beam', Size: 0.4 } },
    { type: 'fe.support', label: 'Pin', inputs: { Point: '0, 0, 0', Conditions: 'ux uy uz rx' } }, { type: 'fe.support', label: 'Roller', inputs: { Point: w('End'), Conditions: 'uy uz' } },
    { type: 'math.negative', label: 'Down', inputs: [] }, { type: 'expr', label: 'Wrong' }] });
  // Bad items are reported one by one and do not stop the others.
  expect(r.added).toBe(9); expect(r.rejected).toBe(2); expect(JSON.stringify(r)).not.toContain('also used by');
  const r2 = await call('add_components', { components: [{ type: 'fe.load.line', label: 'Uniform', inputs: { Load: '0, 0, -10' } }, { type: 'fe.assemble', label: 'Model', inputs: { Elements: w('Beam'), Supports: [w('Pin'), w('Roller')], Loads: w('Uniform') } }, { type: 'fe.static', label: 'Static', inputs: { Model: w('Model') } }] });
  expect(r2.rejected).toBeUndefined();
  expect((await call('run_analysis')).errors).toBe(0);
  const peak = async () => { const f = (await call('get_results', { id: 'Static' })).outputs.Result.cases[0].member_forces.My; return Math.max(Math.abs(f.min), Math.abs(f.max)); };
  expect(await peak()).toBeCloseTo(10 * 8 ** 2 / 8, 1);
  await call('set_parameter', { id: 'Span', name: 'value', value: 6 });
  expect(await peak()).toBeCloseTo(10 * 6 ** 2 / 8, 1);
  await panel(page); await expect(page.locator('.as-state')).toContainText('Claude is connected.');
  await expect(page.locator('.as-work')).toHaveCount(1); await expect(page.locator('.as-work summary')).toContainText('2 rejected');
  await page.getByRole('button', { name: 'Undo these changes' }).click();
  await expect(page.locator('[data-node]')).toHaveCount(0); await expect(page.locator('.as-work')).toContainText('Changes undone.');
});

test('pause refuses, disconnect forgets the link', async ({ page }) => {
  const { call, sent } = await open(page, true); await panel(page);
  await page.getByRole('button', { name: 'Pause' }).click(); expect((await call('add_components', { components: [slider('A', 1)] })).error).toContain('paused');
  await page.getByRole('button', { name: 'Resume' }).click(); expect((await call('add_components', { components: [slider('A', 1)] })).added).toBe(1);
  expect((await call('eval')).error).toContain('no tool');
  await page.getByRole('button', { name: 'Disconnect' }).click(); await expect(page.locator('a.as-go').first()).toBeVisible();
  expect(sent.some(m => m.t === 'forget')).toBe(true); expect(await page.evaluate(() => localStorage.getItem('nodal.connect'))).toBeNull();
});

test('the tab works while it is hidden', async ({ page }) => {
  const { call } = await open(page, true);
  await call('get_graph');
  // As in a real background tab: no frames are drawn.
  await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { get: () => 'hidden' }); Object.defineProperty(document, 'hidden', { get: () => true }); window.requestAnimationFrame = () => 0; });
  expect((await call('add_components', { components: [slider('A', 3)] })).added).toBe(1);
  expect((await call('run_analysis')).status).toBe('ok'); expect(JSON.stringify(await call('get_results', { id: 'A' }))).toContain('3');
});

test('the tour recommends Connect to Claude, notices each step by itself, and places Claude beside Nodal', async ({ page }) => {
  const { call } = await open(page, false); await page.getByRole('button', { name: 'Help' }).click(); await page.getByText('Take the tour').click();
  const tour = page.locator('.tour'), next = tour.locator('.row button').last(); for (let i = 0; i < 6; i++) await next.click();
  await expect(tour.locator('[data-way]')).toHaveCount(2); await expect(tour.locator('[data-way="connect"]')).toHaveAttribute('aria-checked', 'true'); await expect(tour.locator('[data-way="connect"]')).toContainText('Recommended');
  await next.click(); await expect(tour).toContainText('Connect Claude in three clicks'); await expect(next).toHaveText('Skip this step'); await expect(tour.locator('.tour-do li.done')).toHaveCount(0);
  // The Allow page, in another tab, writes the link; this tab hears of it.
  const other = await page.context().newPage(); await other.addInitScript(() => localStorage.setItem('nodal.tourDone', '1')); await other.goto('/connect.html');
  await other.evaluate(s => localStorage.setItem('nodal.connect', JSON.stringify({ secret: s, on: true })), SECRET); await other.close();
  await expect(tour).toContainText('Claude is connected.'); await expect(tour.locator('.tour-do li.done')).toHaveCount(3); await expect(next).toHaveText('Next');
  await next.click(); await expect(tour).toContainText('Open link in split view'); await tour.locator('[data-layout="panel"]').click(); await expect(tour).toContainText('Claude for Chrome'); await tour.locator('[data-layout="windows"]').click(); await expect(tour).toContainText('each half of the screen');
  await next.click(); await expect(tour).toContainText('In Nodal, build a two-bay'); await expect(tour).toContainText('Waiting for Claude');
  await call('add_components', { components: [slider('A', 1)] }); await expect(tour).toContainText('Claude is building.');
});

const ask = (redirect: string) => '/connect.html#' + new URLSearchParams({ response_type: 'code', client_id: 'x', redirect_uri: redirect, code_challenge: 'B'.repeat(43), code_challenge_method: 'S256', state: 's' });
test('the Allow page names who asks, links this browser only on Allow, and refuses strangers', async ({ page }) => {
  const seen: any[] = [];
  await page.addInitScript(r => localStorage.setItem('nodal.test.relay', r), RELAY);
  await page.route(RELAY + '/approve', async r => { const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' }; if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors }); seen.push(r.request().postDataJSON()); return r.fulfill({ headers: cors, json: { go: 'https://claude.ai/api/mcp/auth_callback?code=1' } }); });
  await page.route('https://claude.ai/**', r => r.fulfill({ body: 'back in Claude' }));
  await page.goto(ask('https://evil.example/cb')); await expect(page.locator('h1')).toHaveText('Nothing to allow here'); await expect(page.locator('button')).toHaveCount(0);
  await page.goto('about:blank'); await page.goto(ask('https://claude.ai/api/mcp/auth_callback')); await expect(page.locator('h1')).toHaveText('Let Claude work in Nodal?'); await expect(page.locator('.muted a')).toHaveText(['How it works', 'Privacy', 'Open Nodal']); await expect(page.locator('.warn')).toHaveCount(0);
  await page.getByRole('button', { name: 'Cancel' }).click(); await page.waitForURL('https://claude.ai/**'); expect(seen[0].allow).toBe(false); expect(seen[0].secret).toBeUndefined();
  await page.goto(ask('https://claude.ai/api/mcp/auth_callback')); expect(await page.evaluate(() => localStorage.getItem('nodal.connect'))).toBeNull();
  await page.getByRole('button', { name: 'Allow' }).click(); await page.waitForURL('https://claude.ai/**'); expect(seen[1].allow).toBe(true); expect(seen[1].secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
  await page.goto('/connect.html'); expect(JSON.parse((await page.evaluate(() => localStorage.getItem('nodal.connect')))!)).toEqual({ secret: seen[1].secret, on: true });
});

test('the Allow page tells a person on a phone to use a computer', async ({ browser }) => {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }), page = await c.newPage(); await page.addInitScript(r => localStorage.setItem('nodal.test.relay', r), RELAY);
  await page.goto(new URL(ask('https://claude.ai/api/mcp/auth_callback'), test.info().project.use.baseURL).href); await expect(page.locator('.warn')).toContainText('browser of a computer'); await c.close();
});
test('the setup and privacy pages open, link to each other, and fit a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [path, title] of [['/connector.html', 'Nodal for Claude'], ['/privacy.html', 'Privacy']]) { await page.goto(path); await expect(page.locator('h1')).toHaveText(title); await expect(page.locator('footer a')).toHaveCount(5); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); }
});
