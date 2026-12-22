/**
 * Requests for the reader without AI (src/ai/basic/reader.ts), typed the way people type on a phone. Written and
 * committed on 2026-12-21 before the reader existed, so that the first measurement was made on sentences it was not
 * written for. Only what a sentence states is checked.
 */
import { C, all, Expect } from '../src/ai/basic/form';

const down = (value: number, at: number | 'length') => ({ value, at, dir: 'down' as const });
const side = (value: number, at: number) => ({ value, at, dir: 'sideways' as const });
export const HELD: { text: string; expect: Expect }[] = [
  { text: 'simply supported beam 6m 20kN/m', expect: all(C.eq('kind', 'simple_beam'), C.num('length_m', 6), C.num('uniform_load_kN_per_m', 20), C.eq('supports', 'pin_roller'), C.points([])) },
  { text: 'beam 10 m long with 50 kN at midspan', expect: all(C.eq('kind', 'simple_beam'), C.num('length_m', 10), C.num('uniform_load_kN_per_m', 0), C.points([down(50, 5)])) },
  { text: 'cantilever 2.5m, 8 kN at the free end', expect: all(C.eq('kind', 'cantilever'), C.num('length_m', 2.5), C.points([down(8, 2.5)])) },
  { text: '4 m cantilever with 3 kN/m and 5 kN at the tip', expect: all(C.eq('kind', 'cantilever'), C.num('length_m', 4), C.num('uniform_load_kN_per_m', 3), C.points([down(5, 4)])) },
  { text: 'fixed-fixed beam, span 8 m, w = 15 kN/m', expect: all(C.eq('kind', 'simple_beam'), C.eq('supports', 'fixed_fixed'), C.num('length_m', 8), C.num('uniform_load_kN_per_m', 15)) },
  { text: 'A 9 m beam with two point loads: 20 kN at 3 m and 30 kN at 6 m', expect: all(C.eq('kind', 'simple_beam'), C.num('length_m', 9), C.points([down(20, 3), down(30, 6)])) },
  { text: 'propped cantilever 5 m long, 12 kN/m', expect: all(C.eq('kind', 'simple_beam'), C.eq('supports', 'fixed_pinned'), C.num('length_m', 5), C.num('uniform_load_kN_per_m', 12)) },
  { text: 'two span continuous beam, 7 m each, 18 kN/m', expect: all(C.eq('kind', 'continuous_beam'), C.eq('spans', 2), C.num('span_m', 7), C.num('uniform_load_kN_per_m', 18)) },
  { text: 'continuous beam with 4 spans of 6 m and a load of 25 kN/m', expect: all(C.eq('kind', 'continuous_beam'), C.eq('spans', 4), C.num('span_m', 6), C.num('uniform_load_kN_per_m', 25)) },
  { text: '24 ft beam, 1.5 kip/ft', expect: all(C.eq('kind', 'simple_beam'), C.num('length_m', 7.315, 0.01), C.num('uniform_load_kN_per_m', 21.89, 0.01)) },
  { text: 'cantilever 10 ft with 5 kips at the end', expect: all(C.eq('kind', 'cantilever'), C.num('length_m', 3.048, 0.01), C.points([{ value: 22.24, at: 'length', dir: 'down' }], true, 0.01)) },
  { text: 'portal frame, 10 m wide, 5 m high, pinned bases, 20 kN lateral load at the top', expect: all(C.eq('kind', 'frame'), C.eq('bays', 1), C.eq('stories', 1), C.num('bay_width_m', 10), C.num('story_height_m', 5), C.eq('supports', 'pinned_bases'), C.points([side(20, 5)])) },
  { text: '3 storey 2 bay frame, 6 m bays, 3.2 m floors, 30 kN/m', expect: all(C.eq('kind', 'frame'), C.eq('stories', 3), C.eq('bays', 2), C.num('bay_width_m', 6), C.num('story_height_m', 3.2), C.num('uniform_load_kN_per_m', 30)) },
  { text: 'frame with four bays of 5 m and two stories of 4 m, 10 kN sideways at every floor', expect: all(C.eq('kind', 'frame'), C.eq('bays', 4), C.eq('stories', 2), C.num('bay_width_m', 5), C.num('story_height_m', 4), C.points([side(10, 4), side(10, 8)])) },
  { text: 'warren truss 20 m span 2.5 m deep 8 panels', expect: all(C.eq('kind', 'truss'), C.eq('truss_type', 'warren'), C.num('length_m', 20), C.num('depth_m', 2.5), C.eq('panels', 8)) },
  { text: 'a truss bridge spanning 30 meters', expect: all(C.eq('kind', 'truss'), C.num('length_m', 30)) },
  { text: 'timber beam 4 m, 2 kN/m', expect: all(C.eq('kind', 'simple_beam'), C.eq('material', 'timber'), C.num('length_m', 4), C.num('uniform_load_kN_per_m', 2)) },
  { text: 'concrete beam spanning 7.5 m between two supports with 35 kN/m', expect: all(C.eq('kind', 'simple_beam'), C.eq('material', 'concrete'), C.num('length_m', 7.5), C.num('uniform_load_kN_per_m', 35)) },
  { text: 'Beam: L=6 m, P=40 kN at 2 m from the left', expect: all(C.eq('kind', 'simple_beam'), C.num('length_m', 6), C.points([down(40, 2)])) },
  { text: '12 m beam with a 60 kN load 4 m from the right end', expect: all(C.eq('kind', 'simple_beam'), C.num('length_m', 12), C.points([down(60, 8)])) },
  { text: 'beam pinned at the left and fixed at the right, 6 m, 10 kN/m', expect: all(C.eq('kind', 'simple_beam'), C.eq('supports', 'pinned_fixed'), C.num('length_m', 6), C.num('uniform_load_kN_per_m', 10)) },
  { text: 'a point load of 25 kN in the middle of a 5 m simply supported beam', expect: all(C.eq('kind', 'simple_beam'), C.num('length_m', 5), C.points([down(25, 2.5)])) },
  { text: 'uniform load of 14 kN/m on a beam with a span of 6.5 m', expect: all(C.eq('kind', 'simple_beam'), C.num('length_m', 6.5), C.num('uniform_load_kN_per_m', 14), C.points([])) },
  { text: 'cantilever beam length 3 m udl 6 kN/m', expect: all(C.eq('kind', 'cantilever'), C.num('length_m', 3), C.num('uniform_load_kN_per_m', 6), C.points([])) },
  { text: 'simple beam, 8 m, dead load 5 kN/m plus live load 7 kN/m', expect: all(C.eq('kind', 'simple_beam'), C.num('length_m', 8), C.num('uniform_load_kN_per_m', 12)) },
  { text: 'one story one bay frame 6 m by 4 m with fixed bases', expect: all(C.eq('kind', 'frame'), C.eq('bays', 1), C.eq('stories', 1), C.num('bay_width_m', 6), C.num('story_height_m', 4), C.eq('supports', 'fixed_bases')) },
  { text: 'multi story frame, 5 stories, 3 bays', expect: all(C.eq('kind', 'frame'), C.eq('stories', 5), C.eq('bays', 3)) },
  { text: 'Pratt truss with 6 panels, 18 m long and 3 m high', expect: all(C.eq('kind', 'truss'), C.eq('truss_type', 'pratt'), C.eq('panels', 6), C.num('length_m', 18), C.num('depth_m', 3)) },
  { text: 'beam with 3 supports, spans 5 m, 12 kN/m', expect: all(C.eq('kind', 'continuous_beam'), C.eq('spans', 2), C.num('span_m', 5), C.num('uniform_load_kN_per_m', 12)) },
  { text: 'design a retaining wall 4 m high', expect: C.eq('kind', 'not_supported') },
  { text: 'geodesic dome 20 m diameter', expect: C.eq('kind', 'not_supported') },
  { text: 'reinforced concrete slab 6 m by 5 m', expect: C.eq('kind', 'not_supported') },
  { text: '6m beam 10kN point load', expect: all(C.eq('kind', 'simple_beam'), C.num('length_m', 6), C.num('uniform_load_kN_per_m', 0), C.points([{ value: 10, dir: 'down' }])) },
  { text: 'I need a steel girder, 15 m span, carrying 45 kN per meter', expect: all(C.eq('kind', 'simple_beam'), C.num('length_m', 15), C.num('uniform_load_kN_per_m', 45), C.eq('material', 'steel')) },
  { text: 'overhang beam', expect: C.eq('kind', 'not_supported') },
  { text: '20 ft cantilever, 500 lb/ft', expect: all(C.eq('kind', 'cantilever'), C.num('length_m', 6.096, 0.01), C.num('uniform_load_kN_per_m', 7.297, 0.01)) },
];
