/**
 * A template in US units. The templates are written for SI: the sliders carry their unit in the label ("Span [m]"),
 * and constants and defaults of ports with a unit are plain numbers in the units of the project. Put into a US project
 * unchanged, a 6 m beam with a 300 mm section would become a 6 ft beam with a 300 in section.
 */
import type { GraphDoc, NodeData } from '../core/types';
import { isV3 } from '../geom/vec';
import { makeNode, newId, portsOf, registry } from '../core/graph';
import { tidy } from '../ui/untangle';
import { unitSystem } from '../fe/units';
import type { ProjectFile } from '../core/types';

const SI = unitSystem('SI') as any, US = unitSystem('US') as any;
const LABELS: [string, string][] = [['m', 'len'], ['mm', 'dim'], ['kN', 'force'], ['kN/m', 'lineLoad'], ['kPa', 'pressure'], ['MPa', 'stress'], ['kN m', 'moment'], ['kN·m', 'moment'], ['kg', 'mass'], ['cm²', 'area']];
const digits = (x: number, n: number): number => (x === 0 ? 0 : parseFloat(x.toPrecision(n)));
/** 1, 2 or 5 times a power of ten, not above x. */
const niceStep = (x: number): number => { const p = 10 ** Math.floor(Math.log10(x)); return digits((x / p >= 5 ? 5 : x / p >= 2 ? 2 : 1) * p, 2); };
const factor = (unit: string): number => SI[unit].f / US[unit].f;

/** Values that have a usual US counterpart, in MPa and ksi: concrete, bars, strands, structural steel, moduli. */
const STRESS: [number, number][] = [[20, 3], [25, 3.5], [28, 4], [30, 4], [35, 5], [40, 6], [250, 36], [345, 50], [355, 50], [420, 60], [500, 75], [1725, 250], [1860, 270], [200000, 29000], [210000, 29000]];
/** A size of a section in round inches: whole even inches from 20 in, whole inches from 8 in, halves from 3 in, quarters from 1.2 in. */
const inches = (x: number): number => { const a = Math.abs(x), s = a >= 20 ? 2 : a >= 8 ? 1 : a >= 3 ? 0.5 : a >= 1.2 ? 0.25 : 0; return s ? Math.sign(x) * Math.round(a / s) * s : digits(x, 2); };
const inUS = (x: number, unit: string, n: number): number => { const f = factor(unit); return unit === 'dim' ? inches(x * f) : unit === 'stress' ? STRESS.find(q => q[0] === x)?.[1] ?? digits(x * f, n) : digits(x * f, n); };
/** Bars by their usual US counterpart. */
const BARS: [number, number][] = [[10, 3], [12, 4], [16, 5], [20, 6], [22, 7], [25, 8], [28, 9], [32, 10], [36, 11]];
/** A text such as a row of bars: "Ø25 mm" becomes #8, "50 mm" 2 in, "200 mm" 8 in. */
const text = (s: string): string => s.replace(/[øØ]\s*(\d+(?:\.\d+)?)\s*mm\b/g, (t, v) => { const b = BARS.find(q => q[0] === Number(v)); return b ? `#${b[1]}` : t; }).replace(/(\d+(?:\.\d+)?)\s*mm\b/g, (_, v) => `${inches(Number(v) / 25.4)} in`);
/** Connections and foundations: plates and welds in sixteenths and eighths of an inch, lengths in half feet, round forces, the usual US strengths. */
const JOINT: [number, number][] = [[400, 58], [450, 65], [485, 70]];
const jointUS = (x: number, unit: string): number => { const v = x * factor(unit), a = Math.abs(v), to = (s: number) => Math.round(v / s) * s; return unit === 'dim' ? (a >= 1.5 ? inches(v) : to(a >= 1 ? 0.25 : a >= 0.5 ? 0.125 : 0.0625)) : unit === 'len' ? (a >= 0.7 ? to(0.5) : digits(v, 2)) : unit === 'stress' ? JOINT.find(q => q[0] === x)?.[1] ?? inUS(x, unit, 2) : digits(v, unit === 'density' ? 3 : 2); };
/** Formulas of the templates with factors that belong to metric units, and the same for kips, feet, inches and ksi. tests/terms.test.ts finds a formula that is missing here. */
export const FORMULAS: Record<string, string> = {
  '25*b*h/10^6': '0.15*b*h/144', 'w*(L/2 - 0.8*h/1000)': 'w*(L/2 - 0.8*h/12)', '5*M*L^2*10^8/(48*4733*sqrt(fc)*I)': '5*M*L^2*12^3/(48*1802.5*sqrt(fc)*I)', '1000*L/360': '12*L/360', '1/1000': '1/12', '1000*N/(W*t)': 'N/(W*t)', 'p*1000': 'p*144000', '1000*L/240': '12*L/240',
};

/** `form`: the graph was built from a form whose numbers are already feet and kips. `given` are the sliders with such a number; lengths and loads on components are left alone too. */
export function graphInUS(graph: GraphDoc, form?: { given: Set<string> }): GraphDoc {
  const g = JSON.parse(JSON.stringify(graph)) as GraphDoc, project = { graph: g, units: 'US', clusters: [] } as unknown as ProjectFile, mine = (unit: string) => !!form && ['len', 'force', 'lineLoad', 'moment'].includes(unit);
  const relabel = (n: NodeData): string | null => {
    const m = /^(.*)\[([^\]]+)\]\s*$/.exec(n.label ?? ''), hit = m && LABELS.find(l => l[0] === m[2].trim());
    if (!m || !hit) { if (form && n.label) n.label = n.label.replace(/\bkN\/m\b/g, 'kip/ft').replace(/\bkN\b/g, 'kip').replace(/(\d) m\b/g, '$1 ft'); return null; }
    n.label = `${m[1]}[${US[hit[1]].label}]`; return hit[1];
  };
  for (const n of g.nodes) {
    const unit = relabel(n);
    if (n.type === 'param.slider') {
      if (!unit) continue;
      const f = factor(unit), s = n.state as Record<string, number>, kept = form?.given.has(n.id) ? s.value : null;
      s.step = niceStep(s.step * f); const to = (x: number) => (unit === 'dim' || unit === 'stress' ? inUS(x, unit, 2) : digits(Math.round(digits(x * f, 2) / s.step) * s.step, 6));
      s.value = to(s.value); if ((unit === 'dim' && s.value >= 3) || (unit === 'stress' && s.value < 15)) s.step = 0.5; if (kept !== null) { s.value = kept; s.min = Math.min(s.min, kept); s.max = Math.max(s.max, kept); } s.min = Math.min(to(s.min), s.value); s.max = Math.max(to(s.max), s.value);
      continue;
    }
    if (n.type === 'fe.material') { const items = (n.state.items ?? []) as { value: string }[], a = items.findIndex(i => i.value === STEEL), at = items[n.state.index as number ?? 0]?.value; if (a >= 0 && at === 'Steel S355') n.state.index = a; }
    if (n.type === 'math.expr' && FORMULAS[n.state.expr as string]) n.state.expr = FORMULAS[n.state.expr as string];
    if (n.type === 'param.panel' && typeof n.state.text === 'string') n.state.text = text(n.state.text);
    const joint = /^(conn|found)\./.test(n.type);
    for (const [i, p] of portsOf(n, project).inputs.entries()) {
      if (joint && p.type === 'text' && !g.wires.some(w => w.to === n.id && w.inp === i)) { const t = n.consts[p.name] ?? p.default; if (typeof t === 'string' && text(t) !== t) n.consts[p.name] = text(t); continue; }
      if (!p.unit || mine(p.unit) || !SI[p.unit] || SI[p.unit].f === US[p.unit].f || p.name === 'Tolerance' || g.wires.some(w => w.to === n.id && w.inp === i)) continue;
      const x = n.consts[p.name] ?? p.default, f = factor(p.unit);
      if (joint && Array.isArray(x)) { if (x.some(q => typeof q === 'number' && q !== 0)) n.consts[p.name] = (x as number[]).map(q => jointUS(Number(q), p.unit!)) as any; } else if (joint && typeof x === 'number') { if (x !== 0) n.consts[p.name] = jointUS(x, p.unit); }
      else if (typeof x === 'number' && x !== 0) n.consts[p.name] = inUS(x, p.unit, 3);
      else if (isV3(x) && (x.x || x.y || x.z)) n.consts[p.name] = [x.x, x.y, x.z].map(q => digits(q * f, 3)).join(', ');
      else if (typeof x === 'string' && (p.type === 'vector' || p.type === 'point')) { const l = x.split(/[,\s]+/).filter(Boolean).map(Number); if (l.length === 3 && l.every(Number.isFinite) && l.some(q => q !== 0)) n.consts[p.name] = l.map(q => digits(q * f, 3)).join(', '); }
    }
  }
  return g;
}
const STEEL = 'Steel A992 (Fy 50 ksi)';
/** Members without a material take the metric default; in a US model they get A992 from a Material component. */
function steelUS(g: GraphDoc): GraphDoc {
  const inp = (n: NodeData) => registry.get(n.type)!.inputs.findIndex(p => p.name === 'Material'), bare = g.nodes.filter(n => (n.type === 'fe.beam' || n.type === 'fe.truss') && !g.wires.some(w => w.to === n.id && w.inp === inp(n))); if (!bare.length) return g;
  const items = registry.get('fe.material')!.state!.items as { value: string }[], m = makeNode('fe.material', Math.min(...bare.map(b => b.x)) - 230, Math.max(...bare.map(b => b.y)) + 90, { state: { ...JSON.parse(JSON.stringify(registry.get('fe.material')!.state)), index: items.findIndex(i => i.value === STEEL) } });
  const out = { ...g, nodes: [...g.nodes, m], wires: [...g.wires, ...bare.map(b => ({ id: newId('w'), from: m.id, out: 0, to: b.id, inp: inp(b) }))], groups: g.groups.map((q, i) => (i || !q.nodes.includes(bare[0].id) ? q : { ...q, nodes: [...q.nodes, m.id] })) };
  tidy({ graph: out } as ProjectFile); return out;
}
/** A project built from a form in feet and kips, as a US project. */
export const formInUS = (p: ProjectFile, given: Set<string>): ProjectFile => ({ ...p, units: 'US', name: p.name.replace(/(\d) m\b/g, '$1 ft'), graph: steelUS(graphInUS(p.graph, { given })) });
/** A template for a project with these units. */
export const templateGraph = (t: { build: () => { project: ProjectFile } }, units: 'SI' | 'US'): GraphDoc => (units === 'US' ? steelUS(graphInUS(t.build().project.graph)) : t.build().project.graph);
