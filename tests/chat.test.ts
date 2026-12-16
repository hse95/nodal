import { describe, expect, it } from 'vitest';
import { capChat, IMAGE_NOTE, StoredChat } from '../src/ai/chat-cap';
import type { Message } from '../src/ai/client';

const img = (n: number) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/png', data: 'A'.repeat(n) } });
function turn(text: string, imageSize = 0): { shown: StoredChat['shown']; history: Message[] } {
  return {
    shown: [{ role: 'user', text, images: imageSize ? ['data:image/png;base64,' + 'A'.repeat(imageSize)] : [] }, { role: 'assistant', text: 'ok ' + text, images: [] }],
    history: [
      { role: 'user', content: [...(imageSize ? [img(imageSize)] : []), { type: 'text', text }] },
      { role: 'assistant', content: [{ type: 'tool_use', id: 't' + text, name: 'get_graph', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't' + text, content: '{}' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'ok ' + text }] },
    ],
  };
}
function chat(...turns: ReturnType<typeof turn>[]): StoredChat {
  return { v: 1, shown: turns.flatMap(t => t.shown), history: turns.flatMap(t => t.history), draft: '' };
}

describe('stored assistant conversation', () => {
  it('is kept whole when it fits', () => {
    const c = chat(turn('a', 1000), turn('b'));
    expect(capChat(c, 1e6)).toEqual(c);
  });
  it('drops images first, oldest first, in both the shown list and the history', () => {
    const c = chat(turn('a', 5000), turn('b', 5000), turn('c'));
    const out = capChat(c, JSON.stringify(c).length - 6000);         // room for one image only
    expect(out.shown[0].images).toEqual([]); expect(out.shown[0].imagesDropped).toBe(1);
    expect(out.shown[2].images.length).toBe(1);                        // the newer image is kept
    expect(out.history[0].content[0]).toEqual({ type: 'text', text: IMAGE_NOTE });
    expect(out.history[4].content[0].type).toBe('image');
    expect(out.history.length).toBe(c.history.length);                // no turn was dropped
    expect(c.shown[0].images.length).toBe(1);                         // the original is not changed
  });
  it('then drops whole turns, oldest first, and the history still starts with a typed message', () => {
    const big = (t: string) => { const x = turn(t); x.history[3].content = [{ type: 'text', text: t.repeat(4000) }]; return x; };
    const c = chat(big('a'), big('b'), big('c'));
    const out = capChat(c, JSON.stringify(c).length * 0.5);
    expect(out.history.length).toBe(4);
    expect(out.history[0]).toEqual({ role: 'user', content: [{ type: 'text', text: 'c' }] });
    expect(out.shown.map(m => m.text)).toEqual(['c', 'ok c']);
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(JSON.stringify(c).length * 0.5);
  });
});
