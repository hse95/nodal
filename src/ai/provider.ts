/**
 * Which service the AI Assistant uses, and the OpenRouter model chosen. These are preferences, not
 * secrets, so they are kept in localStorage. New users start with OpenRouter (sign in, no key to copy).
 */
import { createSignal } from 'solid-js';
import { DEFAULT_OR_MODEL, isAllowedId } from './openrouter';

export type Provider = 'openrouter' | 'anthropic';
const PROVIDER = 'nodal.ai.provider', OR_MODEL = 'nodal.ai.orModel';
const get = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k: string, v: string): void => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } };

export const [provider, setProviderSignal] = createSignal<Provider>(get(PROVIDER) === 'anthropic' ? 'anthropic' : 'openrouter');
export function setProvider(p: Provider): void { setProviderSignal(p); put(PROVIDER, p); }
/** The OpenRouter model ID; anything outside the allowlist falls back to the default. */
const savedModel = get(OR_MODEL);
export const [orModelId, setOrModelSignal] = createSignal(savedModel && isAllowedId(savedModel) ? savedModel : DEFAULT_OR_MODEL);
export function setOrModelId(id: string): void { if (!isAllowedId(id)) return; setOrModelSignal(id); put(OR_MODEL, id); }
