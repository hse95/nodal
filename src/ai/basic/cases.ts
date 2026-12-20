/**
 * The test set of the on-device experiment: typed requests and the two hand sketches, each with the correct
 * form. Unstated sizes or loads may take any sensible value, so only what the request states is checked.
 */
import { C, all, Expect } from './form';

/** image: a sketch in docs/demo (by name), or a path in the repository on the experiment branch. */
/** held: written after the first test and never used to tune the instructions, so it shows whether a change generalizes. */
export interface Case { id: string; text: string; image?: string; expect: Expect; held?: boolean }

const beam = (L: number, w: number) => all(C.eq('kind', 'simple_beam'), C.num('length_m', L), C.num('uniform_load_kN_per_m', w), C.eq('supports', 'pin_roller'));

export const CASES: Case[] = [
  { id: 'beam', text: 'Make a 6 m simply supported steel beam with a 10 kN/m uniform load', expect: all(beam(6, 10), C.points([]), C.eq('material', 'steel', false)) },
  { id: 'frame-3x2', text: 'Make a 3-bay, 2-story 2D frame', expect: all(C.eq('kind', 'frame'), C.eq('bays', 3), C.eq('stories', 2), C.positive('bay_width_m'), C.positive('story_height_m')) },
  { id: 'cantilever-tip', text: 'Make a cantilever with a point load at the tip', expect: all(C.eq('kind', 'cantilever'), C.eq('supports', 'fixed_free'), C.positive('length_m'), C.points([{ at: 'length', dir: 'down' }])) },
  { id: 'pratt', text: 'Make a simple Pratt truss spanning 12 m', expect: all(C.eq('kind', 'truss'), C.num('length_m', 12), C.eq('truss_type', 'pratt')) },
  { id: 'continuous', text: 'Continuous beam with three equal spans of 5 m carrying 20 kN/m', expect: all(C.eq('kind', 'continuous_beam'), C.eq('spans', 3), C.num('span_m', 5), C.num('uniform_load_kN_per_m', 20)) },
  { id: 'portal', text: 'Portal frame 8 m wide and 4 m high with fixed bases and a 15 kN sideways load at the top', expect: all(C.eq('kind', 'frame'), C.eq('bays', 1), C.eq('stories', 1), C.num('bay_width_m', 8), C.num('story_height_m', 4), C.eq('supports', 'fixed_bases'), C.points([{ value: 15, at: 4, dir: 'sideways' }])) },
  { id: 'cantilever-timber', text: 'A 4 m timber cantilever with 2 kN at the free end and a uniform load of 1 kN/m', expect: all(C.eq('kind', 'cantilever'), C.num('length_m', 4), C.eq('supports', 'fixed_free'), C.num('uniform_load_kN_per_m', 1), C.points([{ value: 2, at: 4, dir: 'down' }]), C.eq('material', 'timber', false)) },
  { id: 'beam-point', text: '8 m beam, pin at the left end and roller at the right, 50 kN point load 3 m from the left support', expect: all(C.eq('kind', 'simple_beam'), C.num('length_m', 8), C.eq('supports', 'pin_roller'), C.num('uniform_load_kN_per_m', 0), C.points([{ value: 50, at: 3, dir: 'down' }])) },
  { id: 'us-units', text: 'A 20 ft simply supported beam with a uniform load of 2 kip/ft', expect: all(C.eq('kind', 'simple_beam'), C.num('length_m', 6.096, 0.02), C.num('uniform_load_kN_per_m', 29.19, 0.02), C.eq('supports', 'pin_roller')) },
  { id: 'frame-loaded', text: 'Make a 3-bay, 2-story 2D frame with 25 kN/m on each beam', expect: all(C.eq('kind', 'frame'), C.eq('bays', 3), C.eq('stories', 2), C.num('uniform_load_kN_per_m', 25)) },
  { id: 'out-of-scope', text: 'Design the reinforcement of a 30-story concrete core wall for seismic loads', expect: C.eq('kind', 'not_supported') },
  { id: 'sketch-beam', text: 'Build the model in this hand sketch.', image: 'sketch-beam', expect: all(beam(6, 10), C.points([])) },
  // The same sketch with other numbers, so that the defaults in the instructions (6 m, 10 kN/m) cannot pass for reading it.
  { id: 'sketch-beam-8m', text: 'Build the model in this hand sketch.', image: 'tools/on-device-eval/sketch-beam-8m.png', expect: all(beam(8, 15), C.points([])) },
  // Held-out cases.
  { id: 'held-frame-2x3', held: true, text: 'Two-bay, three-story frame: bays of 7 m, stories of 3 m, 12 kN/m on the beams and 8 kN sideways at every floor', expect: all(C.eq('kind', 'frame'), C.eq('bays', 2), C.eq('stories', 3), C.num('bay_width_m', 7), C.num('story_height_m', 3), C.num('uniform_load_kN_per_m', 12), C.points([{ value: 8, at: 3, dir: 'sideways' }, { value: 8, at: 6, dir: 'sideways' }, { value: 8, at: 9, dir: 'sideways' }])) },
  { id: 'held-cantilever-mid', held: true, text: '3.5 m cantilever with a 6 kN load 2 m from the fixed end', expect: all(C.eq('kind', 'cantilever'), C.num('length_m', 3.5), C.eq('supports', 'fixed_free'), C.points([{ value: 6, at: 2, dir: 'down' }])) },
  { id: 'held-us-beam', held: true, text: '12 ft simply supported beam carrying 0.8 kip/ft', expect: all(C.eq('kind', 'simple_beam'), C.num('length_m', 3.658, 0.02), C.num('uniform_load_kN_per_m', 11.675, 0.02), C.eq('supports', 'pin_roller')) },
  { id: 'held-warren', held: true, text: 'Warren truss, 18 m span, 2.5 m deep, 6 panels', expect: all(C.eq('kind', 'truss'), C.eq('truss_type', 'warren'), C.num('length_m', 18), C.num('depth_m', 2.5), C.eq('panels', 6)) },
  { id: 'held-fixed-beam', held: true, text: 'A 7 m beam fixed at both ends carrying 12 kN/m', expect: all(C.eq('kind', 'simple_beam'), C.eq('supports', 'fixed_fixed'), C.num('length_m', 7), C.num('uniform_load_kN_per_m', 12), C.points([])) },
  { id: 'held-portal-roof', held: true, text: 'Portal frame 6 m wide and 3.5 m tall, pinned bases, 12 kN horizontal load at roof level', expect: all(C.eq('kind', 'frame'), C.eq('bays', 1), C.eq('stories', 1), C.num('bay_width_m', 6), C.num('story_height_m', 3.5), C.eq('supports', 'pinned_bases'), C.points([{ value: 12, at: 3.5, dir: 'sideways' }])) },
  { id: 'sketch-frame', text: 'Build the model in this hand sketch.', image: 'sketch-frame', expect: all(C.eq('kind', 'frame'), C.eq('bays', 1), C.eq('stories', 2), C.num('bay_width_m', 5), C.num('story_height_m', 3.5), C.eq('supports', 'fixed_bases'), C.num('uniform_load_kN_per_m', 20), C.points([{ value: 10, at: 3.5, dir: 'sideways' }, { value: 15, at: 7, dir: 'sideways' }])) },
];
