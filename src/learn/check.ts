/** What the model of a worked problem gives for the quantities of the hand solution, in the units of the project. */
import type { DataTree } from '../core/tree';
import type { ProjectFile } from '../core/types';
import type { FEResult } from '../fe/system';
import { memberStations, maxDisplacement, nodeReaction } from '../fe/post';
import { unitSystem } from '../fe/units';
import type { Hand } from './problems';

export function modelValue(p: ProjectFile, outputs: (id: string) => DataTree[], h: Hand): number {
  const u = unitSystem(p.units), of = (type: string) => p.graph.nodes.find(n => n.type === type)!, all = (id: string) => outputs(id).flatMap(t => t?.allItems() ?? []) as any[];
  if (h.from === 'phiMn') return outputs(of('fe.rc.strength').id)[0].first() as number; if (h.from === 'fs') return outputs(of('fe.rc.cracked').id)[0].first() as number;
  const r = all(of(h.from === 'buckling' ? 'fe.buckling' : 'fe.static').id).find(x => x?.k === 'result') as FEResult; if (h.from === 'buckling') return r.modes[0].value;
  const c = r.cases[0], m = r.model; if (h.from === 'disp') return maxDisplacement(c).value / u.dim.f; if (h.from === 'react') return nodeReaction(c, m.supports[h.at![0]].node)[h.at![1]] / u.force.f;
  const k = h.from.endsWith('M') ? 4 : h.from.endsWith('V') ? 2 : 0, v = m.beams.flatMap((_, e) => memberStations(m, c, e, 200).f.map(f => f[k])); return (h.from === 'maxV' ? Math.max(...v.map(Math.abs)) : h.from.startsWith('min') ? Math.min(...v) : Math.max(...v)) / (k === 4 ? u.moment.f : u.force.f);
}
