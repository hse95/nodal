/**
 * The basic mode's answer in words: the table of what Gemini Nano read and what Nodal assumed, and the list of
 * what a follow-up changed. Pure functions, so they can be tested and shown without the model.
 */
import type { StructureForm, PointLoad } from './form';

export interface Row { label: string; value: string; assumed?: boolean }
const fmt = (x: number) => String(Math.round(x * 1000) / 1000).replace('-', '−');
export const KIND_LABEL: Record<StructureForm['kind'], string> = {
  simple_beam: 'Beam on two supports', cantilever: 'Cantilever', continuous_beam: 'Continuous beam', frame: 'Plane frame', truss: 'Truss', not_supported: 'Something else',
};
export const SUPPORT_LABEL: Record<StructureForm['supports'], string> = {
  pin_roller: 'Pin and roller', pinned_pinned: 'Two pins', fixed_fixed: 'Fixed at both ends', fixed_free: 'Fixed at one end, free at the other',
  fixed_pinned: 'Fixed at the left, pinned at the right', pinned_fixed: 'Pinned at the left, fixed at the right',
  fixed_bases: 'Fixed bases', pinned_bases: 'Pinned bases', other: 'Pin and rollers',
};
export const MATERIAL_LABEL: Record<StructureForm['material'], string> = { steel: 'Steel S355', concrete: 'Concrete C30/37', timber: 'Timber GL24h', unspecified: 'Steel S355' };
const load = (p: PointLoad, cantilever: boolean) => p.direction === 'sideways'
  ? `${fmt(p.value_kN)} kN sideways at ${fmt(p.position_m)} m height`
  : `${fmt(Math.abs(p.value_kN))} kN ${p.value_kN < 0 ? 'up' : 'down'} at ${fmt(p.position_m)} m from the ${cantilever ? 'fixed' : 'left'} end`;
const loadsText = (f: StructureForm, dir: PointLoad['direction']) => {
  const l = f.point_loads.filter(p => p.direction === dir);
  return l.length ? l.map(p => load(p, f.kind === 'cantilever')).join('; ') : 'none';
};

/** The table shown with a model built in the basic mode. */
export function describeForm(f: StructureForm): Row[] {
  const rows: Row[] = [{ label: 'Structure', value: KIND_LABEL[f.kind] }];
  const material = (): Row => ({ label: 'Material', value: MATERIAL_LABEL[f.material], assumed: f.material === 'unspecified' });
  switch (f.kind) {
    case 'simple_beam': case 'cantilever':
      rows.push({ label: 'Length', value: `${fmt(f.length_m)} m` }, { label: 'Supports', value: SUPPORT_LABEL[f.kind === 'cantilever' ? 'fixed_free' : f.supports] },
        { label: 'Uniform load', value: f.uniform_load_kN_per_m > 0 ? `${fmt(f.uniform_load_kN_per_m)} kN/m` : 'none' }, { label: 'Point loads', value: loadsText(f, 'down') },
        material(), { label: 'Section', value: 'I-section 300 × 150 mm', assumed: true });
      break;
    case 'continuous_beam':
      rows.push({ label: 'Spans', value: `${f.spans} × ${fmt(f.span_m)} m` }, { label: 'Supports', value: 'A pin at the start, rollers at the others' },
        { label: 'Uniform load', value: f.uniform_load_kN_per_m > 0 ? `${fmt(f.uniform_load_kN_per_m)} kN/m` : 'none' }, material(), { label: 'Section', value: 'I-section 300 × 150 mm', assumed: true });
      break;
    case 'truss':
      rows.push({ label: 'Span', value: `${fmt(f.length_m)} m` },
        f.depth_m > 0 ? { label: 'Depth', value: `${fmt(f.depth_m)} m` } : { label: 'Depth', value: `${fmt(f.length_m / 8)} m (span / 8)`, assumed: true },
        f.panels >= 2 ? { label: 'Panels', value: String(f.panels) } : { label: 'Panels', value: '6', assumed: true },
        { label: 'Pattern', value: f.truss_type === 'none' || f.truss_type === 'pratt' ? 'Verticals and diagonals' : `${f.truss_type === 'howe' ? 'Howe' : 'Warren'} read; built with verticals and diagonals`, assumed: f.truss_type !== 'none' && f.truss_type !== 'pratt' },
        { label: 'Loads', value: f.point_loads.length || f.uniform_load_kN_per_m > 0 ? 'Read, but the template loads every bottom node (see the note)' : 'Every bottom node (template)', assumed: true },
        { label: 'Members', value: 'Tubes 219.1 × 8 mm', assumed: true });
      break;
    case 'frame':
      rows.push({ label: 'Bays', value: `${f.bays} × ${fmt(f.bay_width_m)} m` }, { label: 'Stories', value: `${f.stories} × ${fmt(f.story_height_m)} m` },
        { label: 'Bases', value: SUPPORT_LABEL[f.supports === 'pinned_bases' ? 'pinned_bases' : 'fixed_bases'] },
        { label: 'Load on the beams', value: f.uniform_load_kN_per_m > 0 ? `${fmt(f.uniform_load_kN_per_m)} kN/m` : 'none' }, { label: 'Sideways loads', value: loadsText(f, 'sideways') },
        material(), { label: 'Sections', value: 'Columns I 300 × 300 mm, beams I 360 × 170 mm', assumed: true });
      break;
  }
  return rows;
}

/** What a follow-up changed, in words: "Supports: Two pins → Pin and roller". */
export function formChanges(a: StructureForm, b: StructureForm): string[] {
  const ra = describeForm(a), rb = describeForm(b), out: string[] = [];
  for (const r of rb) { const o = ra.find(x => x.label === r.label); if (o ? o.value !== r.value : a.kind !== b.kind && r.label !== 'Structure') out.push(o ? `${r.label}: ${o.value} → ${r.value}` : `${r.label}: ${r.value}`); }
  return out;
}
/** True when a follow-up changed nothing the table shows. */
export const sameForm = (a: StructureForm, b: StructureForm) => formChanges(a, b).length === 0;
