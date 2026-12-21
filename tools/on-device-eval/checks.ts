/** The checks for a random hand sketch (tools/sketches/random-sketches.mjs): the fields its kind uses, against the correct form. */
import { C, all, Expect, StructureForm } from '../../src/ai/basic/form';
type StructureFormT = StructureForm;
const near2 = (field: keyof StructureFormT, v: number) => C.num(field, v, 0.02);
/** The checks for a sketch: the fields its kind uses, against the correct form. */
export function sketchChecks(t: StructureFormT): Expect {
  const pts = (dir: 'down' | 'sideways') => C.points(t.point_loads.filter(p => p.direction === dir).map(p => ({ value: p.value_kN, at: p.position_m, dir })));
  const mat = t.material !== 'unspecified' ? [C.eq('material', t.material)] : [];
  switch (t.kind) {
    case 'simple_beam': return all(C.eq('kind', 'simple_beam'), near2('length_m', t.length_m), C.eq('supports', t.supports), near2('uniform_load_kN_per_m', t.uniform_load_kN_per_m), pts('down'), ...mat);
    case 'cantilever': return all(C.eq('kind', 'cantilever'), near2('length_m', t.length_m), near2('uniform_load_kN_per_m', t.uniform_load_kN_per_m), pts('down'), ...mat);
    case 'continuous_beam': return all(C.eq('kind', 'continuous_beam'), C.eq('spans', t.spans), near2('span_m', t.span_m), near2('uniform_load_kN_per_m', t.uniform_load_kN_per_m), ...mat);
    case 'frame': return all(C.eq('kind', 'frame'), C.eq('bays', t.bays), C.eq('stories', t.stories), near2('bay_width_m', t.bay_width_m), near2('story_height_m', t.story_height_m), C.eq('supports', t.supports), near2('uniform_load_kN_per_m', t.uniform_load_kN_per_m), pts('sideways'), ...mat);
    case 'truss': return all(C.eq('kind', 'truss'), near2('length_m', t.length_m), near2('depth_m', t.depth_m), C.eq('panels', t.panels), ...(t.truss_type !== 'none' ? [C.eq('truss_type', t.truss_type)] : []));
    default: return all(C.eq('kind', t.kind as any));
  }
}
