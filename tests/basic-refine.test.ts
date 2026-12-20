import { describe, it, expect } from 'vitest';
import { toSI, refineForm } from '../src/ai/basic/refine';
import type { StructureForm } from '../src/ai/basic/form';

const blank = (): StructureForm => ({ kind: 'simple_beam', length_m: 0, spans: 0, span_m: 0, bays: 0, stories: 0, bay_width_m: 0, story_height_m: 0, truss_type: 'none', panels: 0, depth_m: 0, supports: 'pin_roller', material: 'unspecified', uniform_load_kN_per_m: 0, point_loads: [] });

describe('basic mode: plain code around the small model', () => {
  it('converts US customary units in the request to m, kN and kN/m', () => {
    expect(toSI('A 20 ft simply supported beam with a uniform load of 2 kip/ft')).toBe('A 6.096 m simply supported beam with a uniform load of 29.188 kN/m');
    expect(toSI('12 ft beam carrying 0.8 kip/ft')).toBe('3.658 m beam carrying 11.675 kN/m');
    expect(toSI('10 kips at midspan, 500 lb/ft, 2 klf, 300 plf')).toBe('44.482 kN at midspan, 7.297 kN/m, 29.188 kN/m, 4.378 kN/m');
    expect(toSI("a 30' span and 18 inches deep")).toBe('a 9.144 m span and 0.457 m deep');
    expect(toSI('6 m beam, 10 kN/m, put it in the frame')).toBe('6 m beam, 10 kN/m, put it in the frame');   // SI and the word "in" untouched
  });
  it('applies phrases the model misses: every floor, the top, the tip, simply supported, fixed ends, out of scope', () => {
    const frame: StructureForm = { ...blank(), kind: 'frame', bays: 2, stories: 3, bay_width_m: 7, story_height_m: 3, supports: 'fixed_bases', point_loads: [{ value_kN: 8, position_m: 3, direction: 'sideways' }] };
    expect(refineForm(frame, 'Two-bay, three-story frame, 8 kN sideways at every floor').point_loads).toEqual([3, 6, 9].map(z => ({ value_kN: 8, position_m: z, direction: 'sideways' })));
    const portal: StructureForm = { ...blank(), kind: 'frame', bays: 1, stories: 1, bay_width_m: 6, story_height_m: 3.5, supports: 'pinned_bases', point_loads: [{ value_kN: 12, position_m: 5, direction: 'sideways' }] };
    expect(refineForm(portal, 'Portal frame, 12 kN horizontal load at roof level').point_loads[0].position_m).toBe(3.5);
    const cant: StructureForm = { ...blank(), kind: 'cantilever', length_m: 4, supports: 'other', point_loads: [{ value_kN: 2, position_m: 0, direction: 'down' }] };
    const c = refineForm(cant, 'A 4 m cantilever with 2 kN at the free end');
    expect(c.point_loads[0].position_m).toBe(4); expect(c.supports).toBe('fixed_free');
    expect(refineForm({ ...cant, point_loads: [{ value_kN: 6, position_m: 2, direction: 'down' }] }, '3.5 m cantilever with 6 kN 2 m from the fixed end').point_loads[0].position_m).toBe(2);   // left alone
    expect(refineForm({ ...blank(), supports: 'pinned_pinned' }, 'simply supported beam').supports).toBe('pin_roller');
    expect(refineForm({ ...blank(), supports: 'pin_roller' }, 'A 7 m beam fixed at both ends').supports).toBe('fixed_fixed');
    expect(refineForm({ ...blank(), supports: 'pinned_pinned' }, 'beam on two pins').supports).toBe('pinned_pinned');
    expect(refineForm({ ...blank(), kind: 'frame' }, 'Design the reinforcement of a 30-story concrete core wall').kind).toBe('not_supported');
    // The input form is not changed.
    expect(cant.point_loads[0].position_m).toBe(0);
  });
});
