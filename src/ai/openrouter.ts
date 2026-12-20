/**
 * The OpenRouter side of the AI Assistant: which models may be used, the live model list, and a
 * transport that speaks OpenRouter's chat API (OpenAI format) while the rest of the assistant keeps
 * working with Anthropic-style messages and the same tools (src/ai/agent.ts runs the loop).
 *
 * Policy: models from American labs only, and only models that read images (users send photos and
 * handwriting). The policy is enforced in code: an ID outside the allowlist is refused even if typed by
 * hand, and auto-routers such as openrouter/free (which may pick any model) are never used.
 */
import { ApiError, Block, Message, Reply, Request, TextBlock, ToolUseBlock } from './client';
import type { ToolDef } from './tools';
import { redactKeys } from './redact';

export const CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';
export const MODELS_URL = 'https://openrouter.ai/api/v1/models';
/** OpenRouter author prefixes of the allowed labs: Anthropic, OpenAI, Google, xAI, NVIDIA and Meta. */
export const ALLOWED_PREFIXES = ['anthropic/', 'openai/', '~openai/', 'google/', 'x-ai/', 'nvidia/', 'meta-llama/'] as const;
export const isAllowedId = (id: string): boolean => { const s = id.trim(); return !!s && !/\s/.test(s) && ALLOWED_PREFIXES.some(p => s.startsWith(p) && s.length > p.length); };

export interface OrModel { id: string; name: string; free: boolean; tools: boolean; image: boolean; price?: { in: number; out: number } }
/** The default list. Names are shown as is; prices and availability come from the live list when it loads. */
export const DEFAULT_MODELS: OrModel[] = [
  { id: 'nvidia/nemotron-3.5-super-vl:free', name: 'NVIDIA Nemotron 3.5 Super VL', free: true, tools: true, image: true },
  { id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', name: 'NVIDIA Nemotron 3 Nano Omni', free: true, tools: true, image: true },
  { id: 'google/gemma-4-31b-it:free', name: 'Google Gemma 4 31B', free: true, tools: true, image: true },
  { id: 'google/gemma-4-26b-a4b-it:free', name: 'Google Gemma 4 26B A4B', free: true, tools: true, image: true },
  { id: 'anthropic/claude-sonnet-5.5', name: 'Claude Sonnet 5.5', free: false, tools: true, image: true },
  { id: 'anthropic/claude-haiku-5.5', name: 'Claude Haiku 5.5', free: false, tools: true, image: true },
  { id: 'anthropic/claude-opus-5.5', name: 'Claude Opus 5.5', free: false, tools: true, image: true },
  { id: '~openai/gpt-sol-latest', name: 'OpenAI GPT (latest Sol)', free: false, tools: true, image: true },
  { id: 'google/gemini-3.8-flash', name: 'Google Gemini 3.8 Flash', free: false, tools: true, image: true },
  { id: 'x-ai/grok-4.7', name: 'xAI Grok 4.7', free: false, tools: true, image: true },
];
export const DEFAULT_OR_MODEL = DEFAULT_MODELS[0].id;
export const modelLabel = (m: OrModel): string => m.name + (m.free ? ' (free)' : '');

/** What the live list says about one model (only the fields used here). */
export interface LiveModel { id: string; name?: string; architecture?: { input_modalities?: string[] }; supported_parameters?: string[]; pricing?: { prompt?: string; completion?: string } }
export interface Catalog { models: OrModel[]; live: Map<string, LiveModel> | null }

/** Keep a live entry's facts in a model of the list. */
function fromLive(base: OrModel | undefined, l: LiveModel): OrModel {
  const p = Number(l.pricing?.prompt), c = Number(l.pricing?.completion);
  const free = base?.free ?? l.id.endsWith(':free');
  return {
    id: l.id, name: base?.name ?? (l.name ?? l.id), free,
    image: !!l.architecture?.input_modalities?.includes('image'),
    // An entry that does not list its parameters (some "~" aliases) is asked for JSON instead of tool calls.
    tools: !!l.supported_parameters?.includes('tools'),
    ...(Number.isFinite(p) && Number.isFinite(c) && !free ? { price: { in: p * 1e6, out: c * 1e6 } } : {}),
  };
}
/**
 * Apply the live list to the default list: keep a model only if it still exists, passes the allowlist and
 * reads images. Without a live list (the fetch failed) the default list is used as is.
 */
export function buildCatalog(live: LiveModel[] | null): Catalog {
  if (!live) return { models: DEFAULT_MODELS.map(m => ({ ...m })), live: null };
  const map = new Map(live.filter(m => typeof m?.id === 'string' && isAllowedId(m.id)).map(m => [m.id, m]));
  const models = DEFAULT_MODELS.flatMap(d => { const l = map.get(d.id); if (!l) return []; const m = fromLive(d, l); return m.image ? [m] : []; });
  return { models, live: map };
}
/** Check a model ID typed under "Advanced". Returns the model, or the reason it is refused. */
export function checkCustomModel(id: string, cat: Catalog): OrModel | { error: string } {
  const s = id.trim();
  if (!isAllowedId(s)) return { error: 'Only models from Anthropic, OpenAI, Google, xAI, NVIDIA and Meta can be used (IDs starting with anthropic/, openai/, ~openai/, google/, x-ai/, nvidia/ or meta-llama/).' };
  if (!cat.live) return { error: "OpenRouter's model list could not be loaded, so this ID cannot be checked. Try again later." };
  const l = cat.live.get(s);
  if (!l) return { error: 'OpenRouter has no model with this ID.' };
  const m = fromLive(DEFAULT_MODELS.find(d => d.id === s), l);
  if (!m.image) return { error: 'This model does not accept images, and the AI Assistant needs a model that reads photos and handwriting.' };
  return m;
}
let catalogPromise: Promise<Catalog> | null = null;
/** The model list, fetched once per page load (no key needed). */
export function loadCatalog(fetcher: typeof fetch = fetch): Promise<Catalog> {
  catalogPromise ??= (async () => {
    try {
      const res = await fetcher(MODELS_URL);
      if (!res.ok) return buildCatalog(null);
      const j = await res.json();
      return buildCatalog(Array.isArray(j?.data) ? j.data : null);
    } catch { return buildCatalog(null); }
  })();
  return catalogPromise;
}
export function resetCatalog(): void { catalogPromise = null; avail.clear(); }

// ---- availability ---------------------------------------------------------------------------
/**
 * Whether OpenRouter's providers of a model are answering. OpenRouter publishes, for every model, its
 * providers and the share of requests each answered in the last 30 minutes (public, no key). A model
 * counts as down when it has no provider, or when every provider answered under 10 % of requests.
 * Missing figures mean "not known", never "down".
 */
export const endpointsUrl = (id: string): string => `https://openrouter.ai/api/v1/models/${id}/endpoints`;
export function isDown(j: unknown): boolean | null {
  const eps = (j as { data?: { endpoints?: { uptime_last_30m?: unknown }[] } })?.data?.endpoints;
  if (!Array.isArray(eps)) return null;
  if (!eps.length) return true;
  const ups = eps.map(e => e?.uptime_last_30m);
  if (!ups.every(u => typeof u === 'number' && Number.isFinite(u))) return null;
  return (ups as number[]).every(u => u < 10);
}
const AVAIL_TTL = 5 * 60_000;
const avail = new Map<string, { t: number; p: Promise<boolean | null> }>();
/** Whether a model is down right now (null: not known). Asked at most once per five minutes per model, unless `fresh`. */
export function checkDown(id: string, fetcher: typeof fetch = fetch, fresh = false): Promise<boolean | null> {
  const hit = avail.get(id);
  if (hit && !fresh && Date.now() - hit.t < AVAIL_TTL) return hit.p;
  const p = (async () => {
    try { const res = await fetcher(endpointsUrl(id)); return res.ok ? isDown(await res.json()) : null; } catch { return null; }
  })();
  avail.set(id, { t: Date.now(), p });
  return p;
}
/** The models of a list that are down now (the requests run side by side). */
export async function downModels(ids: string[], fetcher: typeof fetch = fetch): Promise<Set<string>> {
  const r = await Promise.all(ids.map(async id => [id, await checkDown(id, fetcher)] as const));
  return new Set(r.filter(([, d]) => d === true).map(([id]) => id));
}
export const downText = (m: OrModel): string => `${modelLabel(m)} is not answering on OpenRouter right now. Pick another model.`;

// ---- errors ---------------------------------------------------------------------------------
export const CREDIT_TEXT = 'Your OpenRouter account is out of credit. Add credit on OpenRouter, or switch to a free model.';
export const LIMIT_TEXT = 'Rate limit reached. Free models allow 50 requests per day (1,000 per day after a one-time $10 credit purchase on OpenRouter). Try again later or pick another model.';
export const DOWN_TEXT = 'The AI service did not respond. Try again or pick another model.';
export const MINUTE_TEXT = 'Too many requests in one minute: free models allow 20 requests per minute. Wait a minute and try again.';
export const UPSTREAM_TEXT = 'This free model is busy at its provider right now (everyone using it for free shares one quota). This is not your daily limit. Try again in a minute or pick another model.';
export const EXPIRED_TEXT = 'Your OpenRouter sign-in has expired or was revoked. Please sign in again.';
/** OpenRouter's own words about a failure, shortened, with anything that looks like a key removed. */
function detailOf(j: any): string {
  const e = j?.error, m = e?.message, raw = e?.metadata?.raw, who = e?.metadata?.provider_name;
  let t = typeof m === 'string' ? m : '';
  if (typeof raw === 'string' && raw && !t.includes(raw)) t += (t ? ': ' : '') + raw;
  if (typeof who === 'string' && who) t += ` (provider: ${who})`;
  return redactKeys(t.replace(/\s+/g, ' ').trim()).slice(0, 240);
}
/** The "did not respond" text, with the status and OpenRouter's reason when there is one. */
export const downWith = (status: number | string, detail: string): string => `${DOWN_TEXT} (OpenRouter: ${status}${detail ? `, ${detail}` : ''})`;
/**
 * A 429 says only "too many requests". OpenRouter tells whose limit it was: the account's free requests
 * per day or per minute, or the provider of a free model, shared by everyone who uses it for free
 * (error.metadata.limit_source, else the wording of the message). Only the first is the daily limit.
 */
export function limitText(j: any): string {
  const e = j?.error, meta = e?.metadata ?? {};
  const src = String(meta.limit_source ?? '').toLowerCase();
  const words = `${e?.message ?? ''} ${meta.raw ?? ''}`.toLowerCase();
  if (src.includes('day') || words.includes('per-day')) {
    const reset = Number(meta.headers?.['X-RateLimit-Reset'] ?? meta.headers?.['x-ratelimit-reset']);
    return LIMIT_TEXT + (Number.isFinite(reset) && reset > 0 ? ` Your free requests start again at ${new Date(reset).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.` : '');
  }
  if (src.includes('minute') || words.includes('per-min')) return MINUTE_TEXT;
  if (src.includes('upstream') || words.includes('upstream') || typeof meta.provider_name === 'string') return UPSTREAM_TEXT;
  const d = detailOf(j);
  return d ? `${LIMIT_TEXT} (OpenRouter: 429, ${d})` : LIMIT_TEXT;
}
async function readBody(res: Response): Promise<unknown> {
  try { return JSON.parse(await res.text()); } catch { return null; }
}

// ---- message conversion ---------------------------------------------------------------------
type OaPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
type OaMsg =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | OaPart[] }
  | { role: 'assistant'; content: string | null; tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export const toOpenAiTools = (tools: ToolDef[]) => tools.map(t => ({ type: 'function' as const, function: { name: t.name, description: t.description, parameters: t.input_schema } }));

/** The user's text first, then the images (as data URLs). */
function userParts(blocks: Block[]): OaPart[] {
  const text = blocks.filter((b): b is TextBlock => b.type === 'text').map(b => ({ type: 'text' as const, text: b.text }));
  const images = blocks.flatMap(b => (b.type === 'image' ? [{ type: 'image_url' as const, image_url: { url: `data:${b.source.media_type};base64,${b.source.data}` } }] : []));
  return [...text, ...images];
}
/** Anthropic-style conversation to OpenAI-style messages, with native tool calls. */
export function toOpenAiMessages(system: string, messages: Message[]): OaMsg[] {
  const out: OaMsg[] = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (m.role === 'assistant') {
      const text = m.content.filter((b): b is TextBlock => b.type === 'text').map(b => b.text).join('');
      const calls = m.content.filter((b): b is ToolUseBlock => b.type === 'tool_use').map(b => ({ id: b.id, type: 'function' as const, function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } }));
      out.push({ role: 'assistant', content: text || (calls.length ? null : ''), ...(calls.length ? { tool_calls: calls } : {}) });
    } else {
      for (const b of m.content) if (b.type === 'tool_result') out.push({ role: 'tool', tool_call_id: b.tool_use_id, content: b.content });
      const parts = userParts(m.content);
      if (parts.length) out.push({ role: 'user', content: parts });
    }
  }
  return out;
}

/**
 * For models without tool calling: the tools are described in the system prompt, the model answers with
 * one fenced JSON block of calls, and the results come back as text. The loop in agent.ts is unchanged.
 */
export function jsonModeSystem(system: string, tools: ToolDef[]): string {
  return `${system}\n\n## How to call tools in this conversation\nThis model cannot call tools directly. To call tools, end your reply with exactly one fenced code block marked json that holds {"calls": [{"name": "<tool>", "input": {...}}, ...]}. The results come back in the next user message. When you have finished, reply without a json block.\nTools (name, description, JSON schema of the input):\n${tools.map(t => `- ${t.name}: ${t.description}\n  input: ${JSON.stringify(t.input_schema)}`).join('\n')}`;
}
export function toJsonModeMessages(system: string, messages: Message[], tools: ToolDef[]): OaMsg[] {
  const out: OaMsg[] = [{ role: 'system', content: jsonModeSystem(system, tools) }];
  for (const m of messages) {
    if (m.role === 'assistant') {
      const text = m.content.filter((b): b is TextBlock => b.type === 'text').map(b => b.text).join('');
      const calls = m.content.filter((b): b is ToolUseBlock => b.type === 'tool_use').map(b => ({ name: b.name, input: b.input }));
      out.push({ role: 'assistant', content: calls.length ? `${text}\n\n\`\`\`json\n${JSON.stringify({ calls })}\n\`\`\`` : text });
    } else {
      const results = m.content.filter(b => b.type === 'tool_result');
      const parts = userParts(m.content);
      const prefix = results.length ? `Tool results, in order:\n${results.map(b => (b.type === 'tool_result' ? b.content : '')).join('\n')}` : '';
      if (prefix) parts.unshift({ type: 'text', text: prefix });
      out.push({ role: 'user', content: parts });
    }
  }
  return out;
}
/** Read the calls out of a JSON-mode reply. Throws a plain error if the block is there but cannot be read. */
export function parseJsonCalls(text: string, round: number): { text: string; calls: ToolUseBlock[] } {
  const re = /```json\s*([\s\S]*?)```/g, blocks = [...text.matchAll(re)];
  if (!blocks.length) return { text, calls: [] };
  const last = blocks[blocks.length - 1];
  let data: unknown;
  try { data = JSON.parse(last[1]); } catch { throw new ApiError('The model replied with components that could not be read (the JSON was not valid). Try again, or pick another model.', 'request'); }
  const list = Array.isArray(data) ? data : (data as { calls?: unknown })?.calls;
  if (!Array.isArray(list) || !list.every(c => c && typeof (c as { name?: unknown }).name === 'string')) throw new ApiError('The model replied with components in an unexpected form. Try again, or pick another model.', 'request');
  const calls = list.map((c, i) => ({ type: 'tool_use' as const, id: `json_${round}_${i}`, name: (c as { name: string }).name, input: (c as { input?: unknown }).input ?? {} }));
  return { text: text.slice(0, last.index).trim(), calls };
}

// ---- the transport ----------------------------------------------------------------------------
export interface OrOptions { model: OrModel; referer?: string; fetcher?: typeof fetch }
let jsonRound = 0;
/** A transport for agent.ts: one request to OpenRouter, the reply turned back into Anthropic-style blocks. */
export function openRouterTransport(o: OrOptions) {
  return async (req: Request): Promise<Reply> => {
    if (!isAllowedId(o.model.id)) throw new ApiError('This model is not allowed in Nodal.', 'request');
    const tools = req.tools as ToolDef[];
    const body = o.model.tools
      ? { model: o.model.id, messages: toOpenAiMessages(req.system, req.messages), tools: toOpenAiTools(tools), max_tokens: req.maxTokens ?? 8000 }
      : { model: o.model.id, messages: toJsonModeMessages(req.system, req.messages, tools), max_tokens: req.maxTokens ?? 8000 };
    let res: Response;
    try {
      res = await (o.fetcher ?? fetch)(CHAT_URL, {
        method: 'POST', signal: req.signal, body: JSON.stringify(body),
        headers: { Authorization: `Bearer ${req.key}`, 'Content-Type': 'application/json', 'HTTP-Referer': o.referer ?? (location.origin + location.pathname), 'X-Title': 'Nodal' },
      });
    } catch (e) {
      if (req.signal?.aborted || (e as Error)?.name === 'AbortError') throw new ApiError('Stopped.', 'cancelled');
      throw new ApiError(DOWN_TEXT, 'network');
    }
    if (!res.ok) {
      if (res.status === 401) throw new ApiError(EXPIRED_TEXT, 'key');
      if (res.status === 402) throw new ApiError(CREDIT_TEXT, 'credit');
      const body = await readBody(res), detail = detailOf(body);
      if (res.status === 429) throw new ApiError(limitText(body), 'busy');
      if (res.status >= 500) throw new ApiError(downWith(res.status, detail), 'server');
      throw new ApiError(`OpenRouter rejected the request (${res.status})${detail ? ': ' + detail : '.'}`, 'request');
    }
    let j: any;
    try { j = await res.json(); } catch { throw new ApiError(DOWN_TEXT, 'server'); }
    // Some failures arrive with status 200 and an error object.
    if (j?.error) {
      const code = Number(j.error.code);
      if (code === 401) throw new ApiError(EXPIRED_TEXT, 'key');
      if (code === 402) throw new ApiError(CREDIT_TEXT, 'credit');
      if (code === 429) throw new ApiError(limitText(j), 'busy');
      throw new ApiError(downWith(Number.isFinite(code) && code ? code : 'error', detailOf(j)), 'server');
    }
    const msg = j?.choices?.[0]?.message ?? {}, finish = String(j?.choices?.[0]?.finish_reason ?? '');
    const usage = { input: Number(j?.usage?.prompt_tokens) || 0, output: Number(j?.usage?.completion_tokens) || 0, cacheRead: 0, cacheWrite: 0 };
    const text = typeof msg.content === 'string' ? msg.content : Array.isArray(msg.content) ? msg.content.map((p: any) => (typeof p?.text === 'string' ? p.text : '')).join('') : '';
    let content: (TextBlock | ToolUseBlock)[], uses: ToolUseBlock[];
    if (o.model.tools) {
      uses = (Array.isArray(msg.tool_calls) ? msg.tool_calls : []).map((c: any, i: number) => {
        let input: unknown; try { input = JSON.parse(c?.function?.arguments || '{}'); } catch { input = { __invalid_json: true }; }
        return { type: 'tool_use' as const, id: String(c?.id || `call_${i}`), name: String(c?.function?.name ?? ''), input };
      });
      content = [...(text ? [{ type: 'text' as const, text }] : []), ...uses];
    } else {
      const parsed = parseJsonCalls(text, jsonRound++);
      uses = parsed.calls;
      content = [...(parsed.text ? [{ type: 'text' as const, text: parsed.text }] : []), ...uses];
    }
    if (text) req.onText?.(o.model.tools ? text : content.filter((b): b is TextBlock => b.type === 'text').map(b => b.text).join(''));
    return { content, stop: uses.length ? 'tool_use' : finish || 'end_turn', usage };
  };
}
