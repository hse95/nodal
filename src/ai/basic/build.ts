/**
 * Experiment: from a filled form to a Nodal graph, without any model. Built from the existing templates by
 * setting their sliders, so the result is the same tested graph a user gets from the ribbon. What a template
 * cannot express yet is listed in `notBuilt` (or refused) rather than guessed.
 */
import type { ProjectFile } from '../../core/types';
import { TEMPLATES } from '../../templates';
import type { StructureForm } from './form';

export type Built = { project: ProjectFile; template: string; notBuilt: string[] } | { error: string };

function template(id: string): ProjectFile { return TEMPLATES.find(t => t.id === id)!.build().project; }
function set(p: ProjectFile, label: string, value: number): void {
  const n = p.graph.nodes.find(q => q.type === 'param.slider' && q.label === label);
  if (!n) throw new Error(`The template has no slider "${label}".`);
  n.state.value = value; n.state.min = Math.min(n.state.min, value); n.state.max = Math.max(n.state.max, value);
}
const pos = (x: number) => Number.isFinite(x) && x > 0;

export function buildFromForm(f: StructureForm): Built {
  const notBuilt: string[] = [], loads = Array.isArray(f.point_loads) ? f.point_loads : [];
  switch (f.kind) {
    case 'simple_beam': {
      if (!pos(f.length_m)) return { error: 'The beam has no length.' };
      const p = template('beam-simple'); set(p, 'Span [m]', f.length_m); set(p, 'Load [kN/m]', Math.max(0, f.uniform_load_kN_per_m));
      if (loads.length) notBuilt.push('point loads on a simple beam');
      if (f.supports !== 'pin_roller') notBuilt.push(`supports "${f.supports}" (built as pin and roller)`);
      return { project: p, template: 'beam-simple', notBuilt };
    }
    case 'cantilever': {
      if (!pos(f.length_m)) return { error: 'The cantilever has no length.' };
      const p = template('beam-cantilever'); set(p, 'Length [m]', f.length_m);
      const tip = loads.filter(l => l.direction === 'down' && Math.abs(l.position_m - f.length_m) <= 0.02 * f.length_m);
      set(p, 'Tip load [kN]', tip.reduce((s, l) => s + l.value_kN, 0));
      if (loads.length > tip.length) notBuilt.push('point loads away from the tip');
      if (f.uniform_load_kN_per_m > 0) notBuilt.push('a uniform load on a cantilever');
      return { project: p, template: 'beam-cantilever', notBuilt };
    }
    case 'continuous_beam': {
      if (!(f.spans >= 2) || !pos(f.span_m)) return { error: 'A continuous beam needs at least two spans and a span length.' };
      const p = template('beam-continuous'); set(p, 'Spans', Math.round(f.spans)); set(p, 'Span [m]', f.span_m); set(p, 'Load [kN/m]', Math.max(0, f.uniform_load_kN_per_m));
      if (loads.length) notBuilt.push('point loads on a continuous beam');
      return { project: p, template: 'beam-continuous', notBuilt };
    }
    case 'truss': {
      if (!pos(f.length_m)) return { error: 'The truss has no span.' };
      const p = template('truss-plane'); set(p, 'Span [m]', f.length_m); set(p, 'Depth [m]', pos(f.depth_m) ? f.depth_m : f.length_m / 8);
      if (f.panels >= 2) set(p, 'Panels', Math.round(f.panels));
      if (f.truss_type !== 'none') notBuilt.push(`the ${f.truss_type} pattern (the template has one pattern of verticals and diagonals)`);
      return { project: p, template: 'truss-plane', notBuilt };
    }
    case 'frame': {
      if (f.bays !== 1 || f.stories !== 1) return { error: `Frames with ${f.bays} bays and ${f.stories} stories are not built yet; only a portal frame (one bay, one story).` };
      if (!pos(f.bay_width_m) || !pos(f.story_height_m)) return { error: 'The frame has no width or height.' };
      const p = template('frame-portal'); set(p, 'Span [m]', f.bay_width_m); set(p, 'Height [m]', f.story_height_m); set(p, 'Beam load [kN/m]', Math.max(0, f.uniform_load_kN_per_m));
      set(p, 'Side load [kN]', loads.filter(l => l.direction === 'sideways').reduce((s, l) => s + l.value_kN, 0));
      if (loads.some(l => l.direction === 'down')) notBuilt.push('downward point loads on a frame');
      if (f.supports === 'pinned_bases') notBuilt.push('pinned bases (built as fixed)');
      return { project: p, template: 'frame-portal', notBuilt };
    }
    default: return { error: 'This request is outside what the basic mode can build (2D beams, simple frames and trusses).' };
  }
}
