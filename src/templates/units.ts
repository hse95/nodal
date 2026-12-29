/**
 * A template in US units. The templates are written for SI: the sliders carry their unit in the label ("Span [m]"),
 * and constants and defaults of ports with a unit are plain numbers in the units of the project. Put into a US project
 * unchanged, a 6 m beam with a 300 mm section would become a 6 ft beam with a 300 in section.
 */
import type { GraphDoc, NodeData } from '../core/types';
import { isV3 } from '../geom/vec';
import { portsOf } from '../core/graph';
import { unitSystem } from '../fe/units';
import type { ProjectFile } from '../core/types';

const SI = unitSystem('SI') as any, US = unitSystem('US') as any;
const LABELS: [string, string][] = [['m', 'len'], ['mm', 'dim'], ['kN', 'force'], ['kN/m', 'lineLoad'], ['kPa', 'pressure'], ['MPa', 'stress'], ['kN m', 'moment'], ['kN·m', 'moment'], ['kg', 'mass'], ['cm²', 'area']];
const digits = (x: number, n: number): number => (x === 0 ? 0 : parseFloat(x.toPrecision(n)));
/** 1, 2 or 5 times a power of ten, not above x. */
const niceStep = (x: number): number => { const p = 10 ** Math.floor(Math.log10(x)); return digits((x / p >= 5 ? 5 : x / p >= 2 ? 2 : 1) * p, 2); };
const factor = (unit: string): number => SI[unit].f / US[unit].f;

export function graphInUS(graph: GraphDoc): GraphDoc {
  const g = JSON.parse(JSON.stringify(graph)) as GraphDoc, project = { graph: g, units: 'US', clusters: [] } as unknown as ProjectFile;
  const relabel = (n: NodeData): string | null => {
    const m = /^(.*)\[([^\]]+)\]\s*$/.exec(n.label ?? ''), hit = m && LABELS.find(l => l[0] === m[2].trim());
    if (!m || !hit) return null;
    n.label = `${m[1]}[${US[hit[1]].label}]`; return hit[1];
  };
  for (const n of g.nodes) {
    const unit = relabel(n);
    if (n.type === 'param.slider') {
      if (!unit) continue;
      const f = factor(unit), s = n.state as Record<string, number>;
      s.step = niceStep(s.step * f); const to = (x: number) => digits(Math.round(digits(x * f, 2) / s.step) * s.step, 6);
      s.value = to(s.value); s.min = Math.min(to(s.min), s.value); s.max = Math.max(to(s.max), s.value);
      continue;
    }
    for (const [i, p] of portsOf(n, project).inputs.entries()) {
      if (!p.unit || !SI[p.unit] || SI[p.unit].f === US[p.unit].f || p.name === 'Tolerance' || g.wires.some(w => w.to === n.id && w.inp === i)) continue;
      const x = n.consts[p.name] ?? p.default, f = factor(p.unit);
      if (typeof x === 'number' && x !== 0) n.consts[p.name] = digits(x * f, 3);
      else if (isV3(x) && (x.x || x.y || x.z)) n.consts[p.name] = [x.x, x.y, x.z].map(q => digits(q * f, 3)).join(', ');
      else if (typeof x === 'string' && (p.type === 'vector' || p.type === 'point')) { const l = x.split(/[,\s]+/).filter(Boolean).map(Number); if (l.length === 3 && l.every(Number.isFinite) && l.some(q => q !== 0)) n.consts[p.name] = l.map(q => digits(q * f, 3)).join(', '); }
    }
  }
  return g;
}
