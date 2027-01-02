/**
 * The stored copy of the assistant's conversation is kept under a size limit, and never holds a PDF. Images go first, oldest
 * first; only if the text alone is still too large are the oldest turns dropped. The conversation in
 * memory is not touched: this works on a copy.
 */
import type { Message } from './client';

export const PDF_NOTE = '(A PDF was attached here. It was not kept when the conversation was stored.)';
/** The conversation without its PDFs, which are never stored: they stay in memory until the tab is closed. */
export const withoutDocuments = (history: Message[], note = PDF_NOTE): Message[] => history.map(m => (m.content.some(b => b.type === 'document') ? { ...m, content: m.content.map(b => (b.type === 'document' ? { type: 'text' as const, text: note } : b)) } : m));

export interface StoredShown { role: 'user' | 'assistant'; text: string; images: string[]; imagesDropped?: number; [k: string]: unknown }
export interface StoredChat { v: 1; shown: StoredShown[]; history: Message[]; draft: string }

/** About 4 MB of JSON text. A single photo can be 1 to 4 MB as base64. */
export const CHAT_STORE_LIMIT = 4_000_000;
export const IMAGE_NOTE = '(An image was attached here. It was not kept when the conversation was stored.)';

const size = (c: StoredChat) => JSON.stringify(c).length;
/** A user message that starts a turn (typed by the person), as opposed to one carrying tool results. */
const startsTurn = (m: Message) => m.role === 'user' && !m.content.some(b => b.type === 'tool_result');

export function capChat(chat: StoredChat, limit = CHAT_STORE_LIMIT): StoredChat {
  const c: StoredChat = JSON.parse(JSON.stringify({ ...chat, history: withoutDocuments(chat.history) }));
  if (size(c) <= limit) return c;
  // 1. Images, oldest first: in the messages shown and in the history sent to the model.
  for (;;) {
    const s = c.shown.find(m => m.images.length), h = c.history.find(m => m.role === 'user' && m.content.some(b => b.type === 'image'));
    if (!s && !h) break;
    if (s) { s.imagesDropped = (s.imagesDropped ?? 0) + s.images.length; s.images = []; }
    if (h) h.content = h.content.map(b => b.type === 'image' ? { type: 'text' as const, text: IMAGE_NOTE } : b);
    if (size(c) <= limit) return c;
  }
  // 2. Whole turns, oldest first, keeping the history a valid conversation (it starts with a typed user message).
  while (size(c) > limit && c.history.length) {
    const next = c.history.findIndex((m, i) => i > 0 && startsTurn(m));
    c.history = next < 0 ? [] : c.history.slice(next);
    const nextShown = c.shown.findIndex((m, i) => i > 0 && m.role === 'user');
    c.shown = nextShown < 0 ? [] : c.shown.slice(nextShown);
  }
  if (size(c) > limit) { c.shown = []; c.history = []; }
  return c;
}
