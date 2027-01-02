/**
 * Compares designs: runs every combination of a few inputs (sliders, value lists, switches), reads the measures
 * that are wired into a Compare Designs component, and checks them against limits. A canvas can hold several systems
 * (a moment frame and a braced frame, say) that share the inputs; each has its own wire for every measure, so one run
 * of the graph gives one design of every system. The designs are solved on copies of the graph that hold only what the
 * measures depend on, several at the same time, and the open model does not change.
 */
import { Engine, Registry, registry, errorBefore } from './graph';
import type { GraphDoc, NodeData, ProjectFile } from './types';

export interface Vary { id: string; /** Numbers ("6, 8, 10" or "6 to 12 step 2"), names of a value list, or empty for all of them. */ values: string }
export interface Measure { name: string; unit?: string; /** What a design must satisfy: at most or at least `value`. */ limit?: 'max' | 'min' | ''; value?: number }
/** One design of one system: the inputs (a number, the place in a value list, or 0/1 for a switch) and the measures. */
export interface Row { s: number; x: number[]; m: (number | null)[]; e?: string }
export interface CompareState { vary: Vary[]; measures: Measure[]; systems: string[]; goal: number; maximize: boolean; rows: Row[]; ran: string[]; key: string }
export const EMPTY_COMPARE: CompareState = { vary: [], measures: [{ name: 'Mass', limit: '' }], systems: [''], goal: 0, maximize: false, rows: [], ran: [], key: '' };
export const MAX_RUNS = 5000, MAX_VARY = 6, MAX_MEASURES = 6, MAX_SYSTEMS = 6;
export const VARIABLE = new Set(['param.slider', 'param.valuelist', 'param.toggle']);

export const compareState = (n: NodeData): CompareState => ({ ...EMPTY_COMPARE, ...(n.state as Partial<CompareState>) });
/** The input of a measure of a system. */
export const portOf = (c: Pick<CompareState, 'measures'>, s: number, m: number): number => s * c.measures.length + m;
export const portNames = (c: Pick<CompareState, 'measures' | 'systems'>): string[] => c.systems.flatMap(s => c.measures.map(m => (c.systems.length > 1 ? `${s || 'System'}: ${m.name}` : m.name)));

// ---- the values of one input -----------------------------------------------------------
const tidy = (x: number) => Number(x.toPrecision(12));
export function parseValues(text: string, n: NodeData): number[] {
  if (n.type === 'param.toggle') return [0, 1];
  if (n.type === 'param.valuelist') {
    const items = (n.state.items ?? []) as { name: string }[], names = text.split(',').map(t => t.trim()).filter(Boolean);
    if (!names.length) return items.map((_, i) => i);
    return names.map(t => { const i = items.findIndex(it => it.name.trim().toLowerCase() === t.toLowerCase()); if (i < 0) throw new Error(`"${t}" is not in the list ${n.label ?? ''}`.trim()); return i; });
  }
  const out: number[] = [];
  for (const part of text.split(/[,;\n]+/).map(t => t.trim()).filter(Boolean)) {
    const r = /^(-?[\d.]+(?:e-?\d+)?)\s*(?:to|:|…|\.\.\.?)\s*(-?[\d.]+(?:e-?\d+)?)\s*(?:(?:step|by|:|in steps of)\s*([\d.]+))?$/i.exec(part);
    if (!r) { const x = Number(part); if (!Number.isFinite(x)) throw new Error(`"${part}" is not a number. Write 6, 8, 10 or 6 to 12 step 2`); out.push(x); continue; }
    const a = Number(r[1]), b = Number(r[2]), step = r[3] ? Number(r[3]) : Math.abs(b - a) / 4;
    if (!(step > 0) || ![a, b].every(Number.isFinite)) throw new Error(`"${part}" is not a range. Write 6 to 12 step 2`);
    const count = Math.floor(Math.abs(b - a) / step + 1e-9) + 1;
    if (count > 200) throw new Error(`"${part}" gives ${count} values; 200 is the most`);
    for (let i = 0; i < count; i++) out.push(tidy(a + Math.sign(b - a) * i * step));
  }
  const vals = [...new Set(n.state.integer ? out.map(Math.round) : out)];
  if (!vals.length) throw new Error('Give at least one value');
  return vals;
}
/** Up to five values over the range of a slider, on its steps, as a first suggestion. */
export function suggestValues(n: NodeData): string {
  if (n.type !== 'param.slider') return '';
  const { min, max } = n.state, step = n.state.integer ? Math.max(1, n.state.step || 1) : n.state.step || (max - min) / 4;
  const by = Math.max(step, Math.round((max - min) / 4 / step) * step), vals: number[] = [];
  for (let x = min; x <= max + 1e-9 && vals.length < 6; x += by) vals.push(tidy(x));
  return vals.join(', ');
}
/** How a value of an input is written. */
export function valueText(n: NodeData | undefined, x: number): string {
  if (n?.type === 'param.toggle') return x ? 'yes' : 'no';
  if (n?.type === 'param.valuelist') return (n.state.items as { name: string }[])?.[x]?.name ?? String(x);
  return String(tidy(x));
}
export function setValue(n: NodeData, x: number): void {
  if (n.type === 'param.toggle') n.state.value = !!x;
  else if (n.type === 'param.valuelist') n.state.index = x;
  else { n.state.value = x; if (x < n.state.min) n.state.min = x; if (x > n.state.max) n.state.max = x; }
}
/** Every combination, the last input changing fastest. */
export function grid(values: number[][]): number[][] {
  const total = values.reduce((n, v) => n * v.length, 1);
  if (total > MAX_RUNS) throw new Error(`${total.toLocaleString('en-US')} combinations are too many; ${MAX_RUNS.toLocaleString('en-US')} is the most. Use fewer values.`);
  return values.reduce<number[][]>((all, v) => all.flatMap(a => v.map(x => [...a, x])), [[]]);
}
/** The designs a component asks for, or the reason why it cannot run. */
export function designsOf(p: ProjectFile, c: CompareState): { nodes: NodeData[]; designs: number[][] } {
  const nodes = c.vary.map(v => { const n = p.graph.nodes.find(q => q.id === v.id); if (!n || !VARIABLE.has(n.type)) throw new Error('An input of this comparison is no longer on the canvas.'); return n; });
  if (!nodes.length) throw new Error('Choose at least one input to vary.');
  return { nodes, designs: grid(c.vary.map((v, i) => { try { return parseValues(v.values, nodes[i]); } catch (e) { throw new Error(`${nodes[i].label ?? 'Input'}: ${(e as Error).message}.`.replace(/\.\.$/, '.')); } })) };
}

// ---- the part of the graph that matters ------------------------------------------------
/** Everything the given components depend on, themselves included. */
export function upstream(g: GraphDoc, ids: string[]): Set<string> {
  const seen = new Set(ids), stack = [...ids], into = new Map<string, string[]>();
  for (const w of g.wires) { const l = into.get(w.to); if (l) l.push(w.from); else into.set(w.to, [w.from]); }
  while (stack.length) for (const f of into.get(stack.pop()!) ?? []) if (!seen.has(f)) { seen.add(f); stack.push(f); }
  return seen;
}
/** What the results depend on, apart from the values that vary: a comparison is out of date when this changes. */
export function modelKey(p: ProjectFile, id: string): string {
  const n = p.graph.nodes.find(q => q.id === id); if (!n) return '';
  const c = compareState(n), up = upstream(p.graph, [id]), varied = new Set(c.vary.map(v => v.id));
  const body = JSON.stringify([p.units, c.vary, c.measures.length, c.systems.length,
    p.graph.nodes.filter(q => up.has(q.id) && q.id !== id).map(q => [q.id, q.type, varied.has(q.id) ? { ...q.state, value: 0, index: 0, min: 0, max: 0 } : q.state, q.consts, q.mods ?? 0, q.matching ?? 0, q.enabled !== false]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    p.graph.wires.filter(w => up.has(w.to)).map(w => [w.from, w.out, w.to, w.inp].join()).sort()]);
  let h = 2166136261;
  for (let k = 0; k < body.length; k++) { h ^= body.charCodeAt(k); h = Math.imul(h, 16777619) >>> 0; }
  return h.toString(36);
}
/** The Result Views of each system: a view belongs to a system when it shows something only that system has. */
export function viewsOf(p: ProjectFile, id: string): Map<string, number> {
  const n = p.graph.nodes.find(q => q.id === id), out = new Map<string, number>(); if (!n) return out;
  const c = compareState(n), ups = c.systems.map((_, s) => upstream(p.graph, p.graph.wires.filter(w => w.to === id && Math.floor(w.inp / c.measures.length) === s).map(w => w.from)));
  const own = ups.map((u, s) => new Set([...u].filter(x => !ups.some((v, t) => t !== s && v.has(x)))));
  for (const v of p.graph.nodes) if (v.type === 'fe.view') { const u = upstream(p.graph, [v.id]), s = own.map(o => [...u].some(x => o.has(x))); if (s.filter(Boolean).length === 1) out.set(v.id, s.indexOf(true)); }
  return out;
}

// ---- running ---------------------------------------------------------------------------
/** Several values on one wire: the one that governs the limit counts (the smallest for "at least", else the largest). */
export function governing(items: unknown[], m: Measure): number | null {
  const x = items.map(Number).filter(Number.isFinite);
  return x.length && x.length === items.length ? (m.limit === 'min' ? Math.min(...x) : Math.max(...x)) : null;
}
/**
 * Solves the designs on `count` copies of the graph and hands each finished one to `done`. Returns how many were
 * solved: fewer than asked for when `stopped` became true.
 */
export async function runDesigns(project: ProjectFile, id: string, designs: number[][], count: number, stopped: () => boolean, done: (i: number, rows: Row[]) => void, reg: Registry = registry): Promise<number> {
  const node = project.graph.nodes.find(n => n.id === id)!, c = compareState(node), up = upstream(project.graph, [id]);
  const small = JSON.stringify({ ...project, graph: { nodes: project.graph.nodes.filter(n => up.has(n.id)).map(n => (n.id === id ? { ...n, state: { ...n.state, rows: [], ran: [] } } : n)), wires: project.graph.wires.filter(w => up.has(w.to)), groups: [] } });
  let next = 0, solved = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(count, designs.length)) }, async () => {
    const p: ProjectFile = JSON.parse(small), e = new Engine(reg), vary = c.vary.map(v => p.graph.nodes.find(n => n.id === v.id));
    while (next < designs.length && !stopped()) {
      const i = next++;
      vary.forEach((n, k) => { if (n) setValue(n, designs[i][k]); });
      await e.run(p);
      const inputs = e.inputs(id);
      const why = () => { for (const n of p.graph.nodes) { const s = e.status(n.id); if (s.state === 'error') return `${n.label ?? reg.get(n.type)?.name ?? n.type}: ${s.messages[0]}`; } return 'A measure has no value.'; };
      done(i, c.systems.map((_, s) => {
        const m = c.measures.map((q, k) => governing(inputs[portOf(c, s, k)]?.allItems() ?? [], q));
        // A component in the error state may still put out the values of a partial result; they are no measure of a design. A measure that
        // does not depend on it, such as the mass, stays.
        let bad = ''; m.forEach((_, k) => { const why = errorBefore(p.graph, p.graph.wires.filter(w => w.to === id && w.inp === portOf(c, s, k)).map(w => w.from), e, reg); if (why) { m[k] = null; bad ||= why; } });
        if (bad) return { s, x: designs[i], m, e: bad };
        return { s, x: designs[i], m, ...(m.some(v => v === null) ? { e: why() } : {}) };
      }));
      solved++;
      await new Promise(r => setTimeout(r, 0));               // let the page draw and react between designs
    }
  }));
  return solved;
}

// ---- reading the results ---------------------------------------------------------------
export const meets = (v: number | null, m: Measure): boolean => v !== null && (!m.limit || m.value === undefined || !Number.isFinite(m.value) || (m.limit === 'max' ? v <= m.value + 1e-9 * Math.abs(m.value) : v >= m.value - 1e-9 * Math.abs(m.value)));
export const passes = (r: Row, c: Pick<CompareState, 'measures'>): boolean => c.measures.every((m, k) => meets(r.m[k], m));
/** Better first: designs that meet every limit, then by the goal. */
export function ranked(c: CompareState, rows: Row[] = c.rows): Row[] {
  const sign = c.maximize ? -1 : 1, g = (r: Row) => { const v = r.m[c.goal]; return v === null || v === undefined ? Infinity : sign * v; };
  return [...rows].sort((a, b) => Number(passes(b, c)) - Number(passes(a, c)) || (g(a) === g(b) ? 0 : g(a) - g(b)));
}
export function best(c: CompareState, rows: Row[] = c.rows): Row | null { const r = ranked(c, rows)[0]; return r && passes(r, c) ? r : null; }
/** The best design at every value of one input, for each system. */
export function bestBy(c: CompareState, k: number): { x: number; s: number; row: Row | null }[] {
  const xs = [...new Set(c.rows.map(r => r.x[k]))].sort((a, b) => a - b);
  return c.systems.flatMap((_, s) => xs.map(x => ({ x, s, row: best(c, c.rows.filter(r => r.s === s && r.x[k] === x)) })));
}
/** Rounded for reading: four significant digits, whole numbers kept. */
export function show(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '–';
  const a = Math.abs(v);
  return a >= 1000 ? Math.round(v).toLocaleString('en-US') : String(Number(v.toPrecision(a >= 100 ? 4 : 3)));
}

// ---- setting it up ----------------------------------------------------------------------
/** Replaces the measures and systems and moves the wires with them. The maps give the new place of each old one, or -1. */
export function reshape(p: ProjectFile, id: string, next: { measures?: Measure[]; systems?: string[] }, measureMap?: number[], systemMap?: number[]): void {
  const n = p.graph.nodes.find(q => q.id === id); if (!n) return;
  const c = compareState(n), old = c.measures.length, measures = next.measures ?? c.measures, systems = next.systems ?? c.systems;
  p.graph.wires = p.graph.wires.filter(w => {
    if (w.to !== id) return true;
    const s = Math.floor(w.inp / old), m = w.inp % old, ns = systemMap ? systemMap[s] ?? -1 : s, nm = measureMap ? measureMap[m] ?? -1 : m;
    if (ns < 0 || nm < 0 || ns >= systems.length || nm >= measures.length) return false;
    w.inp = ns * measures.length + nm; return true;
  });
  n.state.measures = measures; n.state.systems = systems;
  if (c.goal >= measures.length || (measureMap && measureMap[c.goal] !== c.goal)) n.state.goal = Math.max(0, Math.min(measures.length - 1, measureMap?.[c.goal] ?? 0));
  if (measures.length !== old || systems.length !== c.systems.length || measureMap || systemMap) { n.state.rows = []; n.state.ran = []; n.state.key = ''; }
}
/** Reads a measure of a system from an output of a component (null = from nothing). */
export function setSource(p: ProjectFile, id: string, s: number, m: number, src: { from: string; out: number } | null, wireId: string): void {
  const n = p.graph.nodes.find(q => q.id === id); if (!n) return;
  const inp = portOf(compareState(n), s, m);
  p.graph.wires = p.graph.wires.filter(w => !(w.to === id && w.inp === inp));
  if (src) p.graph.wires.push({ id: wireId, from: src.from, out: src.out, to: id, inp });
}
/** The measures that have no wire yet, by name. */
export const unwired = (p: ProjectFile, id: string): string[] => { const n = p.graph.nodes.find(q => q.id === id); return n ? portNames(compareState(n)).filter((_, i) => !p.graph.wires.some(w => w.to === id && w.inp === i)) : []; };
/** How many designs break each limit. */
export const broken = (c: CompareState): number[] => c.measures.map((m, k) => c.rows.filter(r => !meets(r.m[k], m)).length);
export const limitText = (m: Measure): string => (m.limit && m.value !== undefined && Number.isFinite(m.value) ? `${m.limit === 'max' ? '≤' : '≥'} ${show(m.value)}` : '');
/** Every design as comma-separated text, in ranked order. */
export function toCSV(p: ProjectFile, c: CompareState): string {
  const vars = c.vary.map(v => p.graph.nodes.find(n => n.id === v.id)), q = (x: unknown) => { const t = String(x ?? ''); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  return [['Meets every limit', 'System', ...vars.map(n => n?.label ?? 'Input'), ...c.measures.map(m => m.name + (m.unit ? ` [${m.unit}]` : '')), 'Note'],
    ...ranked(c).map(r => [passes(r, c) ? 'yes' : 'no', c.systems[r.s], ...r.x.map((x, k) => valueText(vars[k], x)), ...r.m.map(v => v ?? ''), r.e ?? ''])].map(l => l.map(q).join(',')).join('\n') + '\n';
}
