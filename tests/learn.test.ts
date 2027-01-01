import { describe, it, expect } from 'vitest';
import '../src/components';
import { Engine } from '../src/core/graph';
import { PROBLEMS } from '../src/learn/problems';
import { modelValue } from '../src/learn/check';

describe('worked problems', () => {
  for (const p of PROBLEMS) it(p.title, async () => {
    const q = p.build(), e = new Engine(); await e.run(q); for (const n of q.graph.nodes) expect(e.status(n.id).state, `${n.label ?? n.type}: ${e.status(n.id).messages.join()}`).not.toBe('error');
    for (const h of p.results) { const got = modelValue(q, id => e.outputs(id), h); expect(Math.abs(got / h.value - 1), `${h.name}: by hand ${h.value}, model ${got}`).toBeLessThan(h.tol ?? 1e-4); }
    // The numbers in the text of the solution are those that are checked.
    const text = p.steps.map(s => s.join(' ')).join(' ').replace(/\\,/g, ''); for (const h of p.results) if (h.from !== 'react' || p.id.startsWith('simple') || p.id === 'propped-cantilever') expect([3, 4].some(n => text.includes(String(parseFloat(Math.abs(h.value).toPrecision(n))))), `${h.name} = ${h.value} in the text`).toBe(true);
  });
  it('ids are unique and plain', () => { expect(new Set(PROBLEMS.map(p => p.id)).size).toBe(PROBLEMS.length); for (const p of PROBLEMS) expect(p.id).toMatch(/^[a-z0-9-]+$/); });
});
describe('pages of the worked problems', () => { it('public/learn holds a page for every problem, made from the present text (npm run learn)', async () => { const { readFileSync } = await import('node:fs'); for (const p of PROBLEMS) { const html = readFileSync(new URL(`../public/learn/${p.id}/index.html`, import.meta.url), 'utf8'), esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;'); for (const t of [p.title, p.question, p.ask[1], ...p.steps.map(s => s[0])]) expect(html).toContain(esc(t)); expect(html).not.toMatch(/NaN|undefined/); } expect(readFileSync(new URL('../public/learn/index.html', import.meta.url), 'utf8').match(/<li>/g)!.length).toBe(PROBLEMS.length); }); });
