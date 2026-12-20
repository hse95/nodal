import { test, expect, Page, Route } from '@playwright/test';
import { createHash } from 'node:crypto';

/**
 * The AI Assistant through OpenRouter, tested without OpenRouter: the sign-in page, the key exchange, the
 * model list and the chat API are all answered here. Nothing in these tests reaches the network.
 */
const ORIGIN = 'http://localhost:4173';
const KEY = 'sk-or-v1-test-key-not-real-for-mocked-runs';   // not in the real key format, so secret scanning does not flag it
const ready = async (page: Page) => { await expect(page.locator('.status .ok, .status .warn')).toBeVisible({ timeout: 60_000 }); };
const watch = (page: Page) => { const logs: string[] = []; page.on('console', m => logs.push(m.text())); page.on('pageerror', e => logs.push(String(e))); return logs; };
const height = (page: Page) => page.locator('.node', { hasText: 'Height [m]' }).first().locator('input.num');
const live = (extra: object[] = []) => ({ data: [
  { id: 'nvidia/nemotron-3.5-super-vl:free', name: 'NVIDIA: Nemotron 3.5 Super VL (free)', architecture: { input_modalities: ['text', 'image'] }, supported_parameters: ['tools', 'tool_choice'], pricing: { prompt: '0', completion: '0' } },
  { id: 'google/gemma-4-31b-it:free', name: 'Google: Gemma 4 31B (free)', architecture: { input_modalities: ['text', 'image'] }, supported_parameters: ['tools'], pricing: { prompt: '0', completion: '0' } },
  { id: 'anthropic/claude-sonnet-5.5', name: 'Anthropic: Claude Sonnet 5.5', architecture: { input_modalities: ['text', 'image', 'file'] }, supported_parameters: ['tools'], pricing: { prompt: '0.000002', completion: '0.00001' } },
  { id: 'x-ai/grok-4.7', name: 'xAI: Grok 4.7', architecture: { input_modalities: ['text', 'image'] }, supported_parameters: ['tools'], pricing: { prompt: '0.000002', completion: '0.000006' } },
  { id: '~openai/gpt-sol-latest', name: 'OpenAI: GPT Sol Latest', architecture: { input_modalities: ['text', 'image'] } },
  { id: 'meta-llama/llama-text-only', name: 'Meta: text only', architecture: { input_modalities: ['text'] }, supported_parameters: ['tools'] },
  { id: 'deepseek/deepseek-vl', name: 'DeepSeek VL', architecture: { input_modalities: ['text', 'image'] }, supported_parameters: ['tools'] },
  { id: 'z-ai/glm-vision', name: 'Z.ai GLM vision', architecture: { input_modalities: ['text', 'image'] }, supported_parameters: ['tools'] },
  ...extra] });
const cors = { 'access-control-allow-origin': '*' };
/** Which providers answer (OpenRouter's public figures): every model is up unless a test says otherwise. */
const endpoints = (uptime: number) => ({ data: { endpoints: [{ provider_name: 'Test', uptime_last_30m: uptime }] } });
test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\/openrouter\.ai\/api\/v1\/models\/.+\/endpoints$/, r => r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(endpoints(100)) }));
});

/** OpenRouter's side of the sign-in: the auth page sends the browser back with a code (or without, if canceled). */
async function fakeOpenRouter(page: Page, opts: { exchange?: number; mode?: 'ok' | 'cancel' | 'bad-state' } = {}) {
  const seen = { auth: [] as URL[], exchange: [] as any[] };
  await page.route('https://openrouter.ai/api/v1/models', r => r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(live()) }));
  await page.route(/^https:\/\/openrouter\.ai\/api\/v1\/models\/.+\/endpoints$/, r => r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(endpoints(100)) }));
  await page.route(/^https:\/\/openrouter\.ai\/auth\?/, async (route: Route) => {
    const u = new URL(route.request().url()); seen.auth.push(u);
    const back = new URL(u.searchParams.get('callback_url')!);
    if (opts.mode !== 'cancel') { back.searchParams.set('code', 'test-code-123'); back.searchParams.set('state', opts.mode === 'bad-state' ? 'not-the-state' : u.searchParams.get('state')!); }
    await route.fulfill({ status: 302, headers: { location: back.toString() } });
  });
  await page.route('https://openrouter.ai/api/v1/auth/keys', async route => {
    seen.exchange.push(route.request().postDataJSON());
    const status = opts.exchange ?? 200;
    await route.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(status === 200 ? { key: KEY, user_id: 'u1' } : { error: { message: 'Authorization code expired' } }) });
  });
  return seen;
}
type Call = { name: string; input: unknown };
type Step = (results: string[], body: any) => { text?: string; calls?: Call[]; json?: string } | { status: number };
async function fakeChat(page: Page, steps: Step[]) {
  const log = { bodies: [] as any[], headers: [] as Record<string, string>[] };
  let n = 0;
  await page.route('https://openrouter.ai/api/v1/chat/completions', async route => {
    const req = route.request(); if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-headers': '*' } });
    const body = req.postDataJSON(); log.bodies.push(body); log.headers.push(req.headers());
    const results = body.messages.filter((m: any) => m.role === 'tool').map((m: any) => m.content);
    const step = steps[n++], out = step ? step(results, body) : { text: 'Done.' };
    if ('status' in out) return route.fulfill({ status: out.status, headers: cors, contentType: 'application/json', body: JSON.stringify({ error: { code: out.status, message: 'mock error' } }) });
    const message = { role: 'assistant', content: out.json ?? out.text ?? '', ...(out.calls ? { tool_calls: out.calls.map((c, i) => ({ id: `call_${n}_${i}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input) } })) } : {}) };
    await route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ id: 'gen-' + n, model: body.model, choices: [{ index: 0, message, finish_reason: out.calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 900 + n, completion_tokens: 40 } }) });
  });
  return log;
}
async function idbAll(page: Page): Promise<string> {
  return page.evaluate(() => new Promise<string>(res => { const r = indexedDB.open('nodal', 1); r.onsuccess = () => { const out: string[] = []; const c = r.result.transaction('projects').objectStore('projects').openCursor(); c.onsuccess = () => { const cur = c.result; if (cur) { out.push(String(cur.value)); cur.continue(); } else res(out.join('\n')); }; }; }));
}
const signedIn = (page: Page) => page.addInitScript(k => { localStorage.setItem('nodal.ai.orKey', k); }, KEY);

test.beforeEach(async ({ page }) => { await page.addInitScript(() => { localStorage.setItem('nodal.tourDone', '1'); localStorage.setItem('nodal.noUnloadPrompt', '1'); }); });

test('sign-in with OpenRouter: the work is saved first, the code is exchanged with PKCE, the address is cleaned and the work comes back', async ({ page }) => {
  const logs = watch(page), seen = await fakeOpenRouter(page);
  await page.goto('/?example=quick-truss'); await ready(page);
  await height(page).fill('4.5'); await height(page).press('Enter');
  await page.locator('.rb-ai').click();
  await expect(page.locator('.as-signin')).toContainText('Sign in with OpenRouter to use the AI Assistant. You can use your Google account. Usage is billed to your own OpenRouter account. Nodal never sees your password.');
  await expect(page.locator('.as-running')).toHaveText('OpenRouter · NVIDIA Nemotron 3.5 Super VL (free)');
  await page.locator('.as-signin button', { hasText: 'Sign in with OpenRouter' }).click();
  // Back on Nodal, signed in, the assistant open again, the edited model restored exactly.
  await ready(page);
  await expect(page.locator('.as-notice')).toContainText('Signed in to OpenRouter');
  await expect(height(page)).toHaveValue('4.5');
  expect(new URL(page.url()).search).toBe('');
  await expect(page.locator('.toast')).toHaveCount(0);
  // The documented authorization request and exchange.
  const a = seen.auth[0];
  expect(a.searchParams.get('callback_url')).toBe(ORIGIN + '/');
  expect(a.searchParams.get('code_challenge_method')).toBe('S256');
  expect(a.searchParams.get('key_label')).toBe('Nodal'); expect(a.searchParams.get('expiration')).toBe('30-days');
  expect(a.searchParams.get('limit')).toBeNull();
  expect(a.searchParams.get('state')!.length).toBeGreaterThan(15);
  const ex = seen.exchange[0];
  expect(ex.code).toBe('test-code-123'); expect(ex.code_challenge_method).toBe('S256');
  expect(createHash('sha256').update(ex.code_verifier).digest('base64url')).toBe(a.searchParams.get('code_challenge'));
  // The key is kept in memory only: not in storage, not in the address, not in the autosave, not in the logs.
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))).not.toContain('sk-or');
  expect(page.url()).not.toContain('sk-or');
  await height(page).fill('4.6'); await height(page).press('Enter');
  await expect(page.locator('.autosave-state')).toHaveText('Saved', { timeout: 5000 });
  expect(await idbAll(page)).not.toContain('sk-or');
  expect(logs.join('\n')).not.toContain('sk-or');
  // The usage link is OpenRouter's documented link to this key: SHA-256 of the key, in lowercase hex.
  await page.locator('.as-head button', { hasText: 'Settings' }).click();
  await expect(page.locator('.as-signed')).toContainText('Signed in to OpenRouter');
  await expect(page.locator('.as-signed a', { hasText: 'View usage and credits' })).toHaveAttribute('href', 'https://openrouter.ai/keys/' + createHash('sha256').update(KEY).digest('hex'));
  // Sign out forgets it.
  await page.locator('.as-signed button', { hasText: 'Sign out' }).click();
  await expect(page.locator('.as-signin').first()).toBeVisible();
});

test('a canceled sign-in, a wrong state and an expired code are explained, with Try again', async ({ page }) => {
  let seen = await fakeOpenRouter(page, { mode: 'cancel' });
  await page.goto('/?example=quick-truss'); await ready(page);
  await page.locator('.rb-ai').click();
  await page.locator('.as-signin button').click(); await ready(page);
  await expect(page.locator('.as-notice')).toContainText('Sign-in was canceled');
  expect(seen.exchange).toHaveLength(0);

  await page.unrouteAll(); seen = await fakeOpenRouter(page, { mode: 'bad-state' });
  await page.locator('.as-signin button').click(); await ready(page);
  await expect(page.locator('.as-notice')).toContainText('Sign-in failed, please try again.');
  expect(seen.exchange).toHaveLength(0);                               // a code with the wrong state is thrown away
  expect(new URL(page.url()).search).toBe('');

  await page.unrouteAll(); seen = await fakeOpenRouter(page, { exchange: 403 });
  await page.locator('.as-notice button', { hasText: 'Try again' }).click(); await ready(page);
  await expect(page.locator('.as-notice')).toContainText('the sign-in code was not accepted or has expired (codes last 10 minutes)');
  await expect(page.locator('.as-notice button', { hasText: 'Try again' })).toBeVisible();
  await expect(page.locator('.as-signed')).toHaveCount(0);
});

test('only American models that read images can be chosen; other IDs are refused', async ({ page }) => {
  await page.route('https://openrouter.ai/api/v1/models', r => r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(live()) }));
  await page.goto('/?example=quick-truss'); await ready(page);
  await page.locator('.rb-ai').click(); await page.locator('.as-head button', { hasText: 'Settings' }).click();
  const options = await page.locator('select[aria-label="OpenRouter model"] option').allTextContents();
  expect(options).toEqual(['NVIDIA Nemotron 3.5 Super VL (free)', 'Google Gemma 4 31B (free)', 'Claude Sonnet 5.5 ($2.00 in / $10 out per million tokens)', 'OpenAI GPT (latest Sol)', 'xAI Grok 4.7 ($2.00 in / $6.00 out per million tokens)']);
  await page.locator('.as-advanced summary').click();
  const tryId = async (id: string) => { await page.locator('input[aria-label="Other model ID"]').fill(id); await page.locator('.as-advanced button', { hasText: 'Use' }).click(); };
  for (const id of ['deepseek/deepseek-vl', 'z-ai/glm-vision', 'openrouter/free', 'qwen/qwen3-vl']) { await tryId(id); await expect(page.locator('.as-advanced .as-error')).toContainText('Only models from Anthropic, OpenAI, Google, xAI, NVIDIA and Meta'); }
  await tryId('meta-llama/llama-text-only'); await expect(page.locator('.as-advanced .as-error')).toContainText('does not accept images');
  await tryId('nvidia/not-a-model'); await expect(page.locator('.as-advanced .as-error')).toContainText('no model with this ID');
  await tryId('google/gemma-4-31b-it:free'); await expect(page.locator('.as-advanced .as-error')).toHaveCount(0);
  await expect(page.locator('.as-running')).toHaveText('OpenRouter · Google Gemma 4 31B (free)');
  // A model ID stored by hand that is not allowed is never used.
  await page.evaluate(() => localStorage.setItem('nodal.ai.orModel', 'deepseek/deepseek-vl'));
  await page.reload(); await ready(page);
  await expect(page.locator('.as-running')).toHaveText('OpenRouter · NVIDIA Nemotron 3.5 Super VL (free)');
});

test('a sketch and a prompt build a model through OpenRouter tool calls; the conversation survives the Inspector', async ({ page }) => {
  await signedIn(page);
  await page.route('https://openrouter.ai/api/v1/models', r => r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(live()) }));
  const ids: Record<string, string> = {};
  const log = await fakeChat(page, [
    () => ({ text: 'Building a 3 m cantilever. ', calls: [{ name: 'add_component', input: { type: 'param.slider', label: 'Length [m]', settings: { min: 1, max: 10, value: 3 } } }] }),
    r => { ids.L = JSON.parse(r[0]).id; return { calls: [{ name: 'add_component', input: { type: 'vec.point', label: 'Tip', inputs: { X: { from: ids.L } } } }] }; },
    () => ({ text: 'Added the length and the tip point.' }),
  ]);
  await page.goto('/?new=1'); await ready(page);
  await page.locator('.rb-ai').click();
  await expect(page.locator('.as-signin')).toHaveCount(0);
  await page.locator('.as-input input[type="file"]').setInputFiles({ name: 'sketch.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64') });
  await page.locator('.as-input textarea').fill('Cantilever, 3 m.'); await page.locator('.as-input textarea').press('Enter');
  await expect(page.locator('.as-input .primary')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.node')).toHaveCount(2);
  await expect(page.locator('.as-msg').last()).toContainText('Added the length and the tip point.');
  const h = log.headers[0], b = log.bodies[0];
  expect(h['authorization']).toBe('Bearer ' + KEY); expect(h['x-title']).toBe('Nodal'); expect(h['http-referer']).toBe(ORIGIN + '/');
  expect(b.model).toBe('nvidia/nemotron-3.5-super-vl:free');
  expect(b.tools.map((t: any) => t.function.name)).toContain('add_component');
  const user = b.messages.find((m: any) => m.role === 'user');
  expect(user.content.map((p: any) => p.type)).toEqual(['text', 'image_url']);           // the prompt first, then the image
  expect(user.content[1].image_url.url).toMatch(/^data:image\/png;base64,/);
  expect(log.bodies[1].messages.some((m: any) => m.role === 'tool')).toBe(true);
  expect(JSON.stringify(log.bodies)).not.toContain('sk-or');
  // Switching to the Inspector and back keeps the conversation.
  await page.locator('.side-tabs button', { hasText: 'Inspector' }).click();
  await page.locator('.side-tabs button', { hasText: 'AI Assistant' }).click();
  await expect(page.locator('.as-msg').last()).toContainText('Added the length and the tip point.');
  expect(await idbAll(page)).not.toContain('sk-or');
});

test('errors are explained plainly: out of credit, rate limit, service down, and an expired key asks to sign in again', async ({ page }) => {
  await signedIn(page);
  await page.route('https://openrouter.ai/api/v1/models', r => r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(live()) }));
  await fakeChat(page, [() => ({ status: 402 }), () => ({ status: 429 }), () => ({ status: 503 }), () => ({ status: 401 })]);
  await page.goto('/?new=1'); await ready(page);
  await page.locator('.rb-ai').click();
  const say = async (t: string) => { await page.locator('.as-input textarea').fill(t); await page.locator('.as-input textarea').press('Enter'); await expect(page.locator('.as-input .primary')).toBeVisible({ timeout: 30_000 }); };
  await say('one');
  await expect(page.locator('.as-error').last()).toContainText('Your OpenRouter account is out of credit. Add credit on OpenRouter, or switch to a free model.');
  await expect(page.locator('.as-error').last().locator('a')).toHaveAttribute('href', /^https:\/\/openrouter\.ai\/keys\/[0-9a-f]{64}$/);
  await say('two');
  await expect(page.locator('.as-error').last()).toContainText('Rate limit reached. Free models allow 50 requests per day (1,000 per day after a one-time $10 credit purchase on OpenRouter).');
  // The service fails; OpenRouter's figures then show the model's provider is not answering.
  await page.route(/^https:\/\/openrouter\.ai\/api\/v1\/models\/.+\/endpoints$/, r => r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(endpoints(0)) }));
  await say('three');
  await expect(page.locator('.as-error').last()).toContainText('The AI service did not respond. Try again or pick another model. (OpenRouter: 503');
  await expect(page.locator('.as-down')).toContainText('NVIDIA Nemotron 3.5 Super VL (free) is not answering on OpenRouter right now. Pick another model.');
  await page.locator('.as-down button').click();
  await expect(page.locator('select[aria-label="OpenRouter model"] option[value="nvidia/nemotron-3.5-super-vl:free"]')).toHaveText(/\(not answering now\)$/);
  await page.locator('.as-head button', { hasText: 'Settings' }).click();
  await say('four');
  await expect(page.locator('.as-notice:not(.as-down)')).toContainText('Your OpenRouter sign-in has expired or was revoked');
  await expect(page.locator('.as-signin')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('nodal.ai.orKey'))).toBeNull();
});

test('a model without tool calling answers in JSON and the components are still built; unreadable JSON is reported', async ({ page }) => {
  await signedIn(page);
  await page.route('https://openrouter.ai/api/v1/models', r => r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(live()) }));
  await page.addInitScript(() => localStorage.setItem('nodal.ai.orModel', '~openai/gpt-sol-latest'));
  const log = await fakeChat(page, [
    () => ({ json: 'Adding a slider.\n\n```json\n{"calls": [{"name": "add_component", "input": {"type": "param.slider", "label": "Span [m]", "settings": {"min": 1, "max": 10, "value": 4}}}]}\n```' }),
    () => ({ text: 'Done: one slider.' }),
    () => ({ json: '```json\n{"calls": [ not json ]}\n```' }),
  ]);
  await page.goto('/?new=1'); await ready(page);
  await page.locator('.rb-ai').click();
  await page.locator('.as-input textarea').fill('A slider'); await page.locator('.as-input textarea').press('Enter');
  await expect(page.locator('.as-input .primary')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.node')).toHaveCount(1);
  expect(log.bodies[0].tools).toBeUndefined();
  expect(log.bodies[0].messages[0].content).toContain('How to call tools in this conversation');
  expect(log.bodies[1].messages.at(-1).content[0].text).toContain('Tool results');
  await page.locator('.as-input textarea').fill('Again'); await page.locator('.as-input textarea').press('Enter');
  await expect(page.locator('.as-error').last()).toContainText('could not be read (the JSON was not valid)');
});

test('Stay signed in keeps the key in this browser only when ticked; saved files never hold a key', async ({ page }) => {
  const seen = await fakeOpenRouter(page);
  await page.goto('/?example=quick-truss'); await ready(page);
  await page.locator('.rb-ai').click(); await page.locator('.as-signin button').click(); await ready(page);
  await page.locator('.as-head button', { hasText: 'Settings' }).click();
  const stay = page.locator('.as-settings label.check', { hasText: 'Stay signed in on this device' }).locator('input');
  await stay.check();
  expect(await page.evaluate(() => localStorage.getItem('nodal.ai.orKey'))).toBe(KEY);
  await page.reload(); await ready(page);
  await page.locator('.as-head button', { hasText: 'Settings' }).click();
  await expect(page.locator('.as-signed')).toBeVisible();
  await stay.uncheck();
  expect(await page.evaluate(() => localStorage.getItem('nodal.ai.orKey'))).toBeNull();
  const [dl] = await Promise.all([page.waitForEvent('download'), (async () => { await page.locator('.menu-btn', { hasText: 'File' }).click(); await page.locator('.menu-drop button', { hasText: /^Save/ }).first().click(); })()]);
  const text = await (await import('node:fs/promises')).readFile(await dl.path(), 'utf8');
  expect(text).not.toContain('sk-or');
  expect(seen.exchange).toHaveLength(1);
});

test('the model test bench (?dev=1) runs the six tasks on the chosen models, exports CSV, and leaves the autosaved work alone', async ({ page }) => {
  await page.route('https://openrouter.ai/api/v1/models', r => r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(live()) }));
  // Some autosaved work first.
  await page.goto('/?example=quick-truss'); await ready(page);
  await height(page).fill('4.4'); await height(page).press('Enter');
  await expect(page.locator('.autosave-state')).toHaveText('Saved', { timeout: 5000 });
  await signedIn(page);
  const steps: Step[] = [];
  for (let i = 0; i < 12; i++) steps.push(i % 2 === 0 ? () => ({ calls: [{ name: 'add_component', input: { type: 'param.slider', label: 'L', settings: { min: 1, max: 10, value: 3 } } }] }) : () => ({ text: 'Done.' }));
  const log = await fakeChat(page, steps);
  await page.goto('/?dev=1'); await ready(page);
  await expect(page.locator('.bench')).toContainText('paid models use credit');
  await page.locator('.bench-models label', { hasText: 'Google Gemma 4 31B (free)' }).locator('input').check();
  await page.locator('.bench button', { hasText: 'Run all prompts on 1 model' }).click();
  await expect(page.locator('.bench-table').first()).toContainText('google/gemma-4-31b-it:free', { timeout: 60_000 });
  await expect(page.locator('.bench-table').nth(1).locator('tbody tr')).toHaveCount(6, { timeout: 60_000 });
  await expect(page.locator('.bench-table').first().locator('tbody tr td').nth(2)).toHaveText('6');
  // The two sketch tasks sent their image after the prompt.
  const withImage = log.bodies.filter(b => b.messages.some((m: any) => Array.isArray(m.content) && m.content.some((p: any) => p.type === 'image_url')));
  expect(withImage.length).toBeGreaterThanOrEqual(2);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('.bench button', { hasText: 'Export results as CSV' }).click()]);
  const csv = await (await import('node:fs/promises')).readFile(await dl.path(), 'utf8');
  expect(csv.split('\n')[0]).toBe('model,prompt,success,valid_graph,components,errors,time_ms,error');
  expect(csv.split('\n')).toHaveLength(7);
  expect(csv).toContain('google/gemma-4-31b-it:free,sketch-frame,true,true,1,0,');
  // The autosaved work is still there.
  await page.goto('/'); await ready(page);
  await expect(height(page)).toHaveValue('4.4');
});
