import { describe, it, expect, beforeEach } from 'vitest';
import { createHash } from 'node:crypto';
import { base64url, challengeOf, sha256Hex, authUrl, exchange, exchangeError, takeReturn } from '../src/ai/orauth';
import { isAllowedId, buildCatalog, checkCustomModel, DEFAULT_MODELS, toOpenAiMessages, toOpenAiTools, toJsonModeMessages, parseJsonCalls, openRouterTransport, CREDIT_TEXT, LIMIT_TEXT, DOWN_TEXT, EXPIRED_TEXT, MINUTE_TEXT, UPSTREAM_TEXT, limitText, isDown, checkDown, downModels, downText, endpointsUrl, resetCatalog } from '../src/ai/openrouter';
import { TOOL_DEFS } from '../src/ai/tools';
import type { Message } from '../src/ai/client';
import { redactKeys } from '../src/ai/redact';

describe('OpenRouter sign-in (PKCE)', () => {
  it('makes the S256 challenge as base64url(SHA-256(verifier)), without padding', async () => {
    const v = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    expect(await challengeOf(v)).toBe(createHash('sha256').update(v).digest('base64url'));
    expect(base64url(new Uint8Array([251, 255, 254]))).toBe('-__-');
    expect(await sha256Hex('sk-or-v1-abc')).toBe(createHash('sha256').update('sk-or-v1-abc').digest('hex'));
  });
  it('builds the documented authorization URL with a 30-day expiry and no credit limit', () => {
    const u = new URL(authUrl('CH', 'ST', 'https://hse95.github.io/nodal/'));
    expect(u.origin + u.pathname).toBe('https://openrouter.ai/auth');
    expect(Object.fromEntries(u.searchParams)).toEqual({ callback_url: 'https://hse95.github.io/nodal/', code_challenge: 'CH', code_challenge_method: 'S256', state: 'ST', key_label: 'Nodal', expiration: '30-days' });
  });
  it('exchanges the code and explains the documented errors', async () => {
    const ok = (async () => new Response(JSON.stringify({ key: 'sk-or-v1-k' }), { status: 200 })) as unknown as typeof fetch;
    expect(await exchange('c', 'v', ok)).toEqual({ key: 'sk-or-v1-k' });
    for (const status of [400, 403, 405]) {
      const f = (async () => new Response('{}', { status })) as unknown as typeof fetch;
      expect(await exchange('c', 'v', f)).toEqual({ error: exchangeError(status) });
    }
    expect(exchangeError(403)).toContain('expired');
    const down = (async () => { throw new TypeError('network'); }) as unknown as typeof fetch;
    expect((await exchange('c', 'v', down) as { error: string }).error).toContain('could not be reached');
  });
  describe('the return from OpenRouter', () => {
    let url = '';
    const store = new Map<string, string>();
    beforeEach(() => {
      store.clear();
      (globalThis as any).sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) };
      (globalThis as any).history = { state: null, replaceState: (_s: unknown, _t: string, u: string) => { url = u; } };
    });
    const at = (search: string) => { (globalThis as any).location = { search, pathname: '/nodal/', hash: '', origin: 'https://hse95.github.io' }; url = ''; };
    it('accepts a code whose state matches, and cleans the address at once', () => {
      store.set('nodal.ai.pkce', JSON.stringify({ verifier: 'V', state: 'S', t: Date.now() }));
      at('?code=C&state=S');
      expect(takeReturn()).toEqual({ kind: 'code', code: 'C', verifier: 'V' });
      expect(url).toBe('/nodal/'); expect(store.has('nodal.ai.pkce')).toBe(false);
    });
    it('throws away a code with the wrong state, or with no sign-in started here', () => {
      store.set('nodal.ai.pkce', JSON.stringify({ verifier: 'V', state: 'S', t: Date.now() }));
      at('?code=C&state=X&example=quick-truss'); expect(takeReturn()).toEqual({ kind: 'bad-state' }); expect(url).toBe('/nodal/?example=quick-truss');
      at('?code=C&state=S'); expect(takeReturn()).toEqual({ kind: 'bad-state' });
    });
    it('reads a return without a code as canceled, and an ordinary visit as nothing', () => {
      store.set('nodal.ai.pkce', JSON.stringify({ verifier: 'V', state: 'S', t: Date.now() }));
      at(''); expect(takeReturn()).toEqual({ kind: 'canceled' });
      at(''); expect(takeReturn()).toEqual({ kind: 'none' });
      store.set('nodal.ai.pkce', JSON.stringify({ verifier: 'V', state: 'S', t: Date.now() - 2 * 3600e3 }));
      at(''); expect(takeReturn()).toEqual({ kind: 'none' });
    });
  });
});

describe('model policy: American labs only, image input only', () => {
  it('allows only the listed author prefixes, and never an auto-router', () => {
    for (const id of DEFAULT_MODELS.map(m => m.id)) expect(isAllowedId(id)).toBe(true);
    for (const id of ['meta-llama/llama-4-maverick', 'openai/gpt-x', 'x-ai/grok-4.7']) expect(isAllowedId(id)).toBe(true);
    for (const id of ['openrouter/free', 'openrouter/auto', 'deepseek/deepseek-chat', 'z-ai/glm-4.5v', 'qwen/qwen3-vl', 'mistralai/pixtral', 'moonshotai/kimi', '~moonshotai/kimi-pro-latest', 'anthropic/', 'nvidia', ' google/x y', 'xanthropic/claude'])
      expect(isAllowedId(id), id).toBe(false);
  });
  const live = [
    { id: 'nvidia/nemotron-3.5-super-vl:free', architecture: { input_modalities: ['text', 'image'] }, supported_parameters: ['tools'], pricing: { prompt: '0', completion: '0' } },
    { id: 'anthropic/claude-sonnet-5.5', architecture: { input_modalities: ['text', 'image'] }, supported_parameters: ['tools'], pricing: { prompt: '0.000003', completion: '0.000015' } },
    { id: 'google/gemma-4-31b-it:free', architecture: { input_modalities: ['text'] }, supported_parameters: ['tools'] },
    { id: '~openai/gpt-sol-latest', architecture: { input_modalities: ['image', 'text'] } },
    { id: 'deepseek/deepseek-vl', architecture: { input_modalities: ['image', 'text'] }, supported_parameters: ['tools'] },
    { id: 'meta-llama/llama-vision', architecture: { input_modalities: ['image', 'text'] }, supported_parameters: [] },
  ];
  it('keeps default models that still exist and read images, with prices per million tokens', () => {
    const cat = buildCatalog(live);
    expect(cat.models.map(m => m.id)).toEqual(['nvidia/nemotron-3.5-super-vl:free', 'anthropic/claude-sonnet-5.5', '~openai/gpt-sol-latest']);
    expect(cat.models[1].price!.in).toBeCloseTo(3); expect(cat.models[1].price!.out).toBeCloseTo(15);
    expect(cat.models[0].price).toBeUndefined();
    expect(cat.models[2].tools).toBe(false);                     // no parameter list: asked for JSON instead
  });
  it('falls back to the default list when the live list cannot be loaded', () => {
    expect(buildCatalog(null).models.map(m => m.id)).toEqual(DEFAULT_MODELS.map(m => m.id));
  });
  it('checks an "other model ID" against the allowlist, the live list and image input', () => {
    const cat = buildCatalog(live);
    expect((checkCustomModel('deepseek/deepseek-vl', cat) as any).error).toContain('Only models from');
    expect((checkCustomModel('google/gemma-4-31b-it:free', cat) as any).error).toContain('does not accept images');
    expect((checkCustomModel('nvidia/none', cat) as any).error).toContain('no model with this ID');
    expect(checkCustomModel('meta-llama/llama-vision', cat)).toMatchObject({ id: 'meta-llama/llama-vision', image: true, tools: false });
    expect((checkCustomModel('meta-llama/llama-vision', buildCatalog(null)) as any).error).toContain('could not be loaded');
  });
});

describe('the OpenRouter transport', () => {
  const conv: Message[] = [
    { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }, { type: 'text', text: 'Build this beam' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'Adding.' }, { type: 'tool_use', id: 't1', name: 'add_component', input: { type: 'param.slider' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '{"id":"n1"}' }] },
  ];
  it('turns the conversation into OpenAI-style messages: text before images, tool calls and tool results', () => {
    const m = toOpenAiMessages('SYS', conv) as any[];
    expect(m[0]).toEqual({ role: 'system', content: 'SYS' });
    expect(m[1].content).toEqual([{ type: 'text', text: 'Build this beam' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }]);
    expect(m[2]).toEqual({ role: 'assistant', content: 'Adding.', tool_calls: [{ id: 't1', type: 'function', function: { name: 'add_component', arguments: '{"type":"param.slider"}' } }] });
    expect(m[3]).toEqual({ role: 'tool', tool_call_id: 't1', content: '{"id":"n1"}' });
    const t = toOpenAiTools(TOOL_DEFS);
    expect(t).toHaveLength(TOOL_DEFS.length);
    expect(t[0]).toEqual({ type: 'function', function: { name: TOOL_DEFS[0].name, description: TOOL_DEFS[0].description, parameters: TOOL_DEFS[0].input_schema } });
  });
  it('describes the tools in the prompt for models without tool calling, and reads their JSON back', () => {
    const m = toJsonModeMessages('SYS', conv, TOOL_DEFS) as any[];
    expect(m[0].content).toContain('How to call tools in this conversation'); expect(m[0].content).toContain('add_component');
    expect(m[2].content).toContain('```json'); expect(m[3].content[0].text).toContain('Tool results');
    const r = parseJsonCalls('Here.\n```json\n{"calls":[{"name":"get_graph","input":{}}]}\n```', 3);
    expect(r.text).toBe('Here.'); expect(r.calls).toEqual([{ type: 'tool_use', id: 'json_3_0', name: 'get_graph', input: {} }]);
    expect(parseJsonCalls('No calls here.', 0)).toEqual({ text: 'No calls here.', calls: [] });
    expect(() => parseJsonCalls('```json\n{oops}\n```', 0)).toThrow('could not be read');
    expect(() => parseJsonCalls('```json\n{"calls":[{"input":{}}]}\n```', 0)).toThrow('unexpected form');
  });
  it('sends the documented headers and maps errors to plain messages', async () => {
    const model = buildCatalog(null).models[0];
    let seen: any = null;
    const reply = (status: number, body: unknown) => (async (url: string, init: any) => { seen = { url, init }; return new Response(JSON.stringify(body), { status }); }) as unknown as typeof fetch;
    const req = { key: 'sk-or-v1-secret-0123456789', model: model.id, system: 'S', messages: conv.slice(0, 1), tools: TOOL_DEFS };
    const out = await openRouterTransport({ model, referer: 'https://hse95.github.io/nodal/', fetcher: reply(200, { choices: [{ message: { content: 'Hi', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_graph', arguments: '{}' } }] }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 10, completion_tokens: 2 } }) })(req);
    expect(seen.url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(seen.init.headers).toEqual({ Authorization: 'Bearer sk-or-v1-secret-0123456789', 'Content-Type': 'application/json', 'HTTP-Referer': 'https://hse95.github.io/nodal/', 'X-Title': 'Nodal' });
    expect(out).toEqual({ content: [{ type: 'text', text: 'Hi' }, { type: 'tool_use', id: 'c1', name: 'get_graph', input: {} }], stop: 'tool_use', usage: { input: 10, output: 2, cacheRead: 0, cacheWrite: 0 } });
    const fail = async (status: number) => { try { await openRouterTransport({ model, fetcher: reply(status, { error: { message: 'x sk-or-v1-secret-0123456789' } }) })(req); return ''; } catch (e) { return [(e as Error).message, (e as any).kind].join('|'); } };
    (globalThis as any).location ??= { origin: 'http://localhost', pathname: '/' };
    expect(await fail(401)).toBe(EXPIRED_TEXT + '|key');
    expect(await fail(402)).toBe(CREDIT_TEXT + '|credit');
    expect(await fail(429)).toBe(LIMIT_TEXT + ' (OpenRouter: 429, x sk-or-…)|busy');
    expect(await fail(502)).toBe(DOWN_TEXT + ' (OpenRouter: 502, x sk-or-…)|server');
    // A provider failure with OpenRouter's own words and the provider's name, and one that arrives with status 200.
    const provider = { error: { code: 502, message: 'Provider returned error', metadata: { provider_name: 'Nvidia', raw: 'upstream timeout' } } };
    await expect(openRouterTransport({ model, fetcher: reply(502, provider) })(req)).rejects.toThrow(DOWN_TEXT + ' (OpenRouter: 502, Provider returned error: upstream timeout (provider: Nvidia))');
    await expect(openRouterTransport({ model, fetcher: reply(200, provider) })(req)).rejects.toThrow(DOWN_TEXT + ' (OpenRouter: 502, Provider returned error: upstream timeout (provider: Nvidia))');
    await expect(openRouterTransport({ model, fetcher: reply(503, 'not json') })(req)).rejects.toThrow(DOWN_TEXT + ' (OpenRouter: 503)');
    expect(await fail(400)).toBe('OpenRouter rejected the request (400): x sk-or-…|request');
  });
  it("tells the account's daily and per-minute limits from a busy provider of a free model", async () => {
    const day = { error: { code: 429, message: 'Rate limit exceeded: free-models-per-day. Add 10 credits to unlock 1000 free model requests per day', metadata: { headers: { 'X-RateLimit-Limit': '50', 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': String(Date.UTC(2026, 11, 21, 0, 0)) } } } };
    expect(limitText(day).startsWith(LIMIT_TEXT + ' Your free requests start again at ')).toBe(true);
    expect(limitText({ error: { code: 429, message: 'Rate limit exceeded', metadata: { limit_source: 'openrouter_free_tier_per_day' } } })).toBe(LIMIT_TEXT);
    expect(limitText({ error: { code: 429, message: 'Rate limit exceeded: free-models-per-min. ', metadata: { limit_source: 'openrouter_free_tier_per_minute' } } })).toBe(MINUTE_TEXT);
    const upstream = { error: { code: 429, message: 'Provider returned error', metadata: { provider_name: 'Google AI Studio', raw: 'google/gemma-4-26b-a4b-it:free is temporarily rate-limited upstream. Please retry shortly, or add your own key to accumulate your rate limits: https://openrouter.ai/settings/integrations' } } };
    expect(limitText(upstream)).toBe(UPSTREAM_TEXT);
    expect(limitText({ error: { code: 429, message: 'Rate limit', metadata: { limit_source: 'upstream_provider_shared_pool' } } })).toBe(UPSTREAM_TEXT);
    expect(limitText(null)).toBe(LIMIT_TEXT);
    expect(limitText({ error: { code: 429, message: 'Slow down' } })).toBe(LIMIT_TEXT + ' (OpenRouter: 429, Slow down)');
    // Through the transport: as an HTTP 429, and as an error object in a 200 reply.
    const model = buildCatalog(null).models[3];
    const reply = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    const req = { key: 'k', model: model.id, system: 'S', messages: conv.slice(0, 1), tools: TOOL_DEFS };
    (globalThis as any).location ??= { origin: 'http://localhost', pathname: '/' };
    await expect(openRouterTransport({ model, fetcher: reply(429, upstream) })(req)).rejects.toMatchObject({ message: UPSTREAM_TEXT, kind: 'busy' });
    await expect(openRouterTransport({ model, fetcher: reply(200, upstream) })(req)).rejects.toMatchObject({ message: UPSTREAM_TEXT, kind: 'busy' });
  });
  it('tells a model that is not answering from one that is, using the public provider figures', async () => {
    const eps = (...ups: unknown[]) => ({ data: { endpoints: ups.map(u => ({ provider_name: 'P', uptime_last_30m: u })) } });
    expect(isDown(eps(0))).toBe(true);
    expect(isDown(eps(0, 3.5))).toBe(true);
    expect(isDown(eps(0, 100))).toBe(false);
    expect(isDown(eps(100))).toBe(false);
    expect(isDown({ data: { endpoints: [] } })).toBe(true);
    expect(isDown(eps(null))).toBeNull();
    expect(isDown({})).toBeNull();
    expect(endpointsUrl('nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free')).toBe('https://openrouter.ai/api/v1/models/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free/endpoints');
    resetCatalog();
    const asked: string[] = [];
    const fetcher = (async (url: string, init?: any) => { asked.push(url); expect(init?.headers).toBeUndefined(); return new Response(JSON.stringify(url.includes('nano') ? eps(0) : eps(99)), { status: 200 }); }) as unknown as typeof fetch;
    const ids = DEFAULT_MODELS.slice(0, 3).map(m => m.id);
    expect([...await downModels(ids, fetcher)]).toEqual(['nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free']);
    await downModels(ids, fetcher);
    expect(asked.length).toBe(3);                                     // asked once per model in five minutes
    expect(await checkDown(ids[1], fetcher, true)).toBe(true);        // a fresh check after a failed request
    expect(asked.length).toBe(4);
    expect(await checkDown('nvidia/x', (async () => { throw new TypeError('offline'); }) as unknown as typeof fetch)).toBeNull();
    expect(downText(DEFAULT_MODELS[1])).toBe('NVIDIA Nemotron 3 Nano Omni (free) is not answering on OpenRouter right now. Pick another model.');
    resetCatalog();
  });
  it('refuses a model outside the allowlist even if one reaches the transport', async () => {
    const t = openRouterTransport({ model: { id: 'deepseek/x', name: 'x', free: false, tools: true, image: true }, fetcher: (async () => { throw new Error('must not be called'); }) as unknown as typeof fetch });
    await expect(t({ key: 'k', model: 'deepseek/x', system: '', messages: [], tools: [] })).rejects.toThrow('not allowed');
  });
  it('removes keys from text before it is stored or shown', () => {
    expect(redactKeys('a sk-or-v1-0123456789abcdef b sk-ant-api03-ABCDEFGHIJ c')).toBe('a sk-or-… b sk-ant-… c');
  });
});
