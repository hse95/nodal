import { describe, it, expect } from 'vitest';
import { Engine, Registry, P, makeNode, emptyProject } from '../src/core/graph';
import { optimize, GAOptions, Gene } from '../src/core/optimize';
import { evaluateCopies } from '../src/core/copies';
import type { ComponentDef, ProjectFile } from '../src/core/types';

const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
function setUp() {
  const reg = new Registry(), log = { running: 0, most: 0, started: [] as number[], cancelled: 0 };
  const def = (id: string, o: Partial<ComponentDef>) => reg.add({ id, name: id, nick: id, category: 'T', description: '', inputs: [], outputs: [P('R', 'number', '')], ...o } as unknown as ComponentDef);
  def('num', { solve: (_i, ctx) => [ctx.node.state.value] });
  def('list', { outputs: [P('R', 'number', '', { list: true })], solve: (_i, ctx) => [ctx.node.state.items] });
  // An "analysis": takes longer for smaller numbers, so that the items end in the opposite order.
  def('slow', { inputs: [P('A', 'number', '')], solve: async ([a], ctx) => {
    log.started.push(a); log.running++; log.most = Math.max(log.most, log.running);
    for (let t = 0; t < 40 - 4 * (a % 8); t += 4) { await wait(4); if (ctx.cancelled()) { log.running--; log.cancelled++; throw new Error('cancelled'); } }
    log.running--; ctx.warn(`warning ${a}`);
    if (a === 5 || a === 13) throw new Error(`no result for ${a}`);
    return [a * a];
  } });
  def('sum', { inputs: [P('A', 'number', '', { list: true })], solve: ([a]) => [(a as number[]).reduce((s, x) => s + x, 0)] });
  const p = emptyProject(), add = (type: string, state: any = {}) => { const n = makeNode(type, 0, 0, { state }, reg); p.graph.nodes.push(n); return n.id; };
  let w = 0;
  const wire = (from: string, to: string, inp = 0) => p.graph.wires.push({ id: `w${w++}`, from, out: 0, to, inp } as any);
  return { reg, log, p, add, wire, e: new Engine(reg) };
}

describe('independent parts of a graph at the same time', () => {
  it('components that do not depend on each other overlap; the ones after them wait for all', async () => {
    const { log, p, add, wire, e } = setUp(), src = [1, 2, 3, 4].map(value => add('num', { value })), slow = src.map(s => { const n = add('slow'); wire(s, n); return n; }), sum = add('sum');
    slow.forEach(n => wire(n, sum));
    const seen: (string | null)[] = []; e.onProgress = id => seen.push(id);
    await e.run(p);
    expect(log.most).toBe(4); expect(e.outputs(sum)[0].first()).toBe(30); expect(seen[seen.length - 1]).toBe(null);
    log.most = 0; await e.run(p); expect(log.most).toBe(0);                    // nothing changed: nothing solved
  });
  it('a chain stays a chain', async () => {
    const { log, p, add, wire, e } = setUp(), a = add('num', { value: 2 }), b = add('slow'), c = add('slow');
    wire(a, b); wire(b, c); await e.run(p);
    expect(log.most).toBe(1); expect(e.outputs(c)[0].first()).toBe(16);
  });
  it('items of one component overlap, with results and warnings in their own order', async () => {
    const { log, p, add, wire, e } = setUp(), items = [0, 1, 2, 3, 4, 6, 7], l = add('list', { items }), s = add('slow'); wire(l, s);
    await e.run(p);
    expect(log.most).toBe(7); expect(e.outputs(s)[0].allItems()).toEqual(items.map(x => x * x)); expect(e.status(s).messages).toEqual(items.map(x => `warning ${x}`));
  });
  it('many items: not more than sixteen at a time', async () => {
    const { log, p, add, wire, e } = setUp(), l = add('list', { items: Array.from({ length: 40 }, () => 1) }), s = add('slow'); wire(l, s);
    await e.run(p); expect(log.most).toBe(16); expect(e.outputs(s)[0].allItems().length).toBe(40);
  });
  it('the error is that of the first item that fails, and the rest is stopped', async () => {
    const { log, p, add, wire, e } = setUp(), l = add('list', { items: [1, 13, 5, 0, 0, 0] }), s = add('slow'); wire(l, s);
    await e.run(p);
    expect(e.status(s).state).toBe('error'); expect(e.status(s).messages).toEqual(['no result for 13', 'warning 1', 'warning 13']);
    expect(log.running).toBe(0); expect(log.cancelled).toBeGreaterThan(0);
  });
  it('a new run waits until everything the old one started has stopped, and gives the new result', async () => {
    const { log, p, add, wire, e } = setUp(), a = add('num', { value: 1 }), s = add('slow'), t = add('slow'); wire(a, s); wire(a, t);
    const first = e.run(p); await wait(8);
    const q: ProjectFile = JSON.parse(JSON.stringify(p)); q.graph.nodes.find(n => n.id === a)!.state.value = 3;
    await Promise.all([first, e.run(q)]);
    expect(log.cancelled).toBe(2); expect(log.running).toBe(0); expect(log.most).toBe(2);
    expect(e.outputs(s)[0].first()).toBe(9); expect(e.outputs(t)[0].first()).toBe(9);
  });
});

describe('optimizer with several designs at a time', () => {
  const genes: Gene[] = [{ min: -3, max: 3 }, { min: 0, max: 10, integer: true }];
  const f = (x: number[]) => (x[0] > 2.5 ? NaN : (x[0] - 1) ** 2 + (x[1] - 4) ** 2 + Math.sin(5 * x[0]));
  it('gives exactly the serial run for the same seed: history, order of the records, number of evaluations', async () => {
    for (const o of [{ seed: 1 }, { seed: 7, maximize: true }, { seed: 3, localSearch: true, population: 9, generations: 6 }] as GAOptions[]) {
      const one = await optimize(genes, async x => f(x), o);
      const many = await optimize(genes, async x => f(x), o, undefined, undefined, xs => Promise.all(xs.map(async (x, i) => { await wait((xs.length - i) % 3); return f(x); })));
      expect(many).toEqual(one);
    }
  });
  it('copies of the graph give the same optimum as the graph itself, and stopping ends early with a best design', async () => {
    const { reg, p, add, wire, e } = setUp(), a = add('num', { value: 1 }), s = add('slow'), end = add('sum'); wire(a, s); wire(s, end);
    const g: Gene[] = [{ min: 0, max: 4 }], o = { seed: 2, population: 6, generations: 3 };
    const one = await optimize(g, async x => { p.graph.nodes.find(n => n.id === a)!.state.value = x[0]; await e.run(p); return e.outputs(end)[0].first() as number; }, o);
    expect(await optimize(g, async () => NaN, o, undefined, undefined, evaluateCopies(JSON.stringify(p), end, [a], 4, () => false, undefined, reg))).toEqual(one);
    let n = 0;
    const cut = await optimize(g, async () => NaN, o, undefined, () => n >= 3, evaluateCopies(JSON.stringify(p), end, [a], 2, () => n >= 3, () => { n++; }, reg));
    expect(cut.stopped).toBe(true); expect(cut.evaluations).toBeLessThan(6); expect(Number.isFinite(cut.best.f)).toBe(true);
  });
});
