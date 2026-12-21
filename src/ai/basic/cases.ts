/**
 * The test set of the on-device experiment: typed requests and the two hand sketches, each with the correct
 * form. Unstated sizes or loads may take any sensible value, so only what the request states is checked.
 */
import { C, all, Expect, StructureForm } from './form';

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

// ---- follow-up corrections: the current form, the user's message, and what the corrected form must be ----
export interface CorrectionCase { id: string; base: StructureForm; text: string; expect: Expect; held?: boolean }
const F = (f: Partial<StructureForm>): StructureForm => ({ kind: 'simple_beam', length_m: 0, spans: 0, span_m: 0, bays: 0, stories: 0, bay_width_m: 0, story_height_m: 0, truss_type: 'none', panels: 0, depth_m: 0, supports: 'other', material: 'unspecified', uniform_load_kN_per_m: 0, point_loads: [], ...f });
const BEAM_PP = F({ kind: 'simple_beam', length_m: 8, span_m: 8, supports: 'pinned_pinned', material: 'steel', uniform_load_kN_per_m: 15 });
const BEAM = { ...BEAM_PP, supports: 'pin_roller' as const };
const CANT = F({ kind: 'cantilever', length_m: 3, supports: 'fixed_free', point_loads: [{ value_kN: 10, position_m: 3, direction: 'down' }] });
const FRAME = F({ kind: 'frame', bays: 2, stories: 3, bay_width_m: 6, story_height_m: 3.5, supports: 'fixed_bases', uniform_load_kN_per_m: 20 });
const TRUSS = F({ kind: 'truss', length_m: 12, truss_type: 'pratt', panels: 6, depth_m: 1.5, supports: 'pin_roller' });
const CONT = F({ kind: 'continuous_beam', spans: 3, span_m: 5, supports: 'other', uniform_load_kN_per_m: 20 });
const S_BEAM: (keyof StructureForm)[] = ['span_m'];   // a simple beam does not use span_m
export const CORRECTION_CASES: CorrectionCase[] = [
  { id: 'fix-roller', base: BEAM_PP, text: 'The right support is a roller, not a pin', expect: all(C.eq('supports', 'pin_roller'), C.same(BEAM_PP, ['supports', ...S_BEAM])) },
  { id: 'fix-fixed-ends', base: BEAM, text: 'Both ends are fixed', expect: all(C.eq('supports', 'fixed_fixed'), C.same(BEAM, ['supports', ...S_BEAM])) },
  { id: 'fix-load', base: BEAM, text: 'The load is 20 kN/m', expect: all(C.num('uniform_load_kN_per_m', 20), C.same(BEAM, ['uniform_load_kN_per_m', ...S_BEAM])) },
  { id: 'fix-span', base: BEAM, text: 'Make the span 10 m', expect: all(C.num('length_m', 10), C.same(BEAM, ['length_m', ...S_BEAM])) },
  { id: 'add-point', base: BEAM, text: 'Add a 30 kN point load at midspan', expect: all(C.points([{ value: 30, at: 4, dir: 'down' }]), C.same(BEAM, ['point_loads', ...S_BEAM])) },
  { id: 'us-load', base: BEAM, text: 'Change the load to 2 kip/ft', expect: all(C.num('uniform_load_kN_per_m', 29.19, 0.02), C.same(BEAM, ['uniform_load_kN_per_m', ...S_BEAM])) },
  { id: 'material', base: BEAM, text: 'It is a timber beam', expect: all(C.eq('material', 'timber'), C.same(BEAM, ['material', ...S_BEAM])) },
  { id: 'cant-tip', base: CANT, text: 'The tip load is 12 kN', expect: all(C.points([{ value: 12, at: 3, dir: 'down' }]), C.same(CANT, ['point_loads'])) },
  { id: 'cant-longer', base: CANT, text: 'Make it 5 m long', expect: all(C.num('length_m', 5), C.points([{ value: 10, at: 5, dir: 'down' }]), C.same(CANT, ['length_m', 'point_loads', 'span_m'])) },
  { id: 'cant-swap', base: CANT, text: 'Remove the point load and put 4 kN/m on it', expect: all(C.points([]), C.num('uniform_load_kN_per_m', 4), C.same(CANT, ['point_loads', 'uniform_load_kN_per_m'])) },
  { id: 'frame-stories', base: FRAME, text: 'Make it 4 stories', expect: all(C.eq('stories', 4), C.same(FRAME, ['stories'])) },
  { id: 'frame-bays', base: FRAME, text: 'The bays are 7 m wide', expect: all(C.num('bay_width_m', 7), C.same(FRAME, ['bay_width_m', 'length_m'])) },
  { id: 'frame-lateral', base: FRAME, text: 'Add 10 kN sideways at every floor', expect: all(C.points([{ value: 10, at: 3.5, dir: 'sideways' }, { value: 10, at: 7, dir: 'sideways' }, { value: 10, at: 10.5, dir: 'sideways' }]), C.same(FRAME, ['point_loads'])) },
  { id: 'frame-pinned', base: FRAME, text: 'The bases are pinned', expect: all(C.eq('supports', 'pinned_bases'), C.same(FRAME, ['supports'])) },
  { id: 'truss-type', base: TRUSS, text: 'Use a Warren truss', expect: all(C.eq('truss_type', 'warren'), C.same(TRUSS, ['truss_type'])) },
  { id: 'truss-depth', base: TRUSS, text: 'Make it 2 m deep with 8 panels', expect: all(C.num('depth_m', 2), C.eq('panels', 8), C.same(TRUSS, ['depth_m', 'panels'])) },
  { id: 'cont-spans', base: CONT, text: 'Four spans', expect: all(C.eq('spans', 4), C.same(CONT, ['spans'])) },
  { id: 'to-cantilever', base: BEAM, text: "Actually it's a cantilever", expect: all(C.eq('kind', 'cantilever'), C.num('length_m', 8), C.num('uniform_load_kN_per_m', 15), C.eq('supports', 'fixed_free')) },
  // Held out: written after the code rules above, to measure them on messages they were not made for.
  { id: 'h-point-at', held: true, base: BEAM, text: 'Put a 25 kN load 2 m from the left end', expect: all(C.points([{ value: 25, at: 2, dir: 'down' }]), C.same(BEAM, ['point_loads', ...S_BEAM])) },
  { id: 'h-longer', held: true, base: BEAM, text: 'Make it 12 m long', expect: all(C.num('length_m', 12), C.same(BEAM, ['length_m', ...S_BEAM])) },
  { id: 'h-carries', held: true, base: BEAM, text: 'The beam carries 8 kN/m', expect: all(C.num('uniform_load_kN_per_m', 8), C.same(BEAM, ['uniform_load_kN_per_m', ...S_BEAM])) },
  { id: 'h-pins', held: true, base: BEAM, text: 'Both supports are pins', expect: all(C.eq('supports', 'pinned_pinned'), C.same(BEAM, ['supports', ...S_BEAM])) },
  { id: 'h-3bays', held: true, base: FRAME, text: 'Use 3 bays', expect: all(C.eq('bays', 3), C.same(FRAME, ['bays'])) },
  { id: 'h-story-h', held: true, base: FRAME, text: 'Stories are 4 m high', expect: all(C.num('story_height_m', 4), C.same(FRAME, ['story_height_m'])) },
  { id: 'h-no-udl', held: true, base: FRAME, text: 'Remove the load on the beams', expect: all(C.num('uniform_load_kN_per_m', 0), C.same(FRAME, ['uniform_load_kN_per_m'])) },
  { id: 'h-cant-udl', held: true, base: CANT, text: 'Add 3 kN/m along the cantilever', expect: all(C.num('uniform_load_kN_per_m', 3), C.same(CANT, ['uniform_load_kN_per_m'])) },
  { id: 'h-truss-span', held: true, base: TRUSS, text: 'Span 16 m', expect: all(C.num('length_m', 16), C.same(TRUSS, ['length_m'])) },
  { id: 'h-cont-6', held: true, base: CONT, text: 'Spans of 6 m', expect: all(C.num('span_m', 6), C.same(CONT, ['span_m'])) },
  // A second held-out set, written after the rules made for the first one.
  { id: 'h2-middle', held: true, base: BEAM, text: 'Use a 40 kN load at the middle', expect: all(C.points([{ value: 40, at: 4, dir: 'down' }]), C.same(BEAM, ['point_loads', ...S_BEAM])) },
  { id: 'h2-span', held: true, base: BEAM, text: 'Span is 7.5 m', expect: all(C.num('length_m', 7.5), C.same(BEAM, ['length_m', ...S_BEAM])) },
  { id: 'h2-pin-roller', held: true, base: BEAM_PP, text: 'Make the supports a pin and a roller', expect: all(C.eq('supports', 'pin_roller'), C.same(BEAM_PP, ['supports', ...S_BEAM])) },
  { id: 'h2-two-stories', held: true, base: FRAME, text: 'Two stories', expect: all(C.eq('stories', 2), C.same(FRAME, ['stories'])) },
  { id: 'h2-fixed-bases', held: true, base: { ...FRAME, supports: 'pinned_bases' }, text: 'The bases are fixed', expect: all(C.eq('supports', 'fixed_bases'), C.same({ ...FRAME, supports: 'pinned_bases' }, ['supports'])) },
  { id: 'h2-double', held: true, base: CANT, text: 'Double the tip load', expect: all(C.points([{ value: 20, at: 3, dir: 'down' }]), C.same(CANT, ['point_loads'])) },
  { id: 'h2-howe', held: true, base: TRUSS, text: 'Howe truss please', expect: all(C.eq('truss_type', 'howe'), C.same(TRUSS, ['truss_type'])) },
  { id: 'h2-concrete', held: true, base: BEAM, text: 'Change the material to concrete', expect: all(C.eq('material', 'concrete'), C.same(BEAM, ['material', ...S_BEAM])) },
  // Everyday follow-ups, written after Sam's report (2026-12-20) and before the fixes for it; measured before and after.
  { id: 'h3-right-fixed', held: true, base: BEAM, text: 'no no, the one on the right is fixed, the one on the left is pinned', expect: all(C.eq('supports', 'pinned_fixed' as any), C.same(BEAM, ['supports', ...S_BEAM])) },
  { id: 'h3-left-fixed', held: true, base: BEAM, text: 'make the left support fixed', expect: all(C.eq('supports', 'fixed_pinned' as any), C.same(BEAM, ['supports', ...S_BEAM])) },
  { id: 'h3-meters', held: true, base: BEAM, text: 'actually make it 9 meters', expect: all(C.num('length_m', 9), C.same(BEAM, ['length_m', ...S_BEAM])) },
  { id: 'h3-from-right', held: true, base: BEAM, text: 'put a 20 kN point load 2 m from the right end', expect: all(C.points([{ value: 20, at: 6, dir: 'down' }]), C.same(BEAM, ['point_loads', ...S_BEAM])) },
  { id: 'h3-new-cant', held: true, base: BEAM, text: 'make it a 4 m cantilever with 5 kN at the end', expect: all(C.eq('kind', 'cantilever'), C.num('length_m', 4), C.points([{ value: 5, at: 4, dir: 'down' }]), C.num('uniform_load_kN_per_m', 0)) },
  { id: 'h3-roof', held: true, base: FRAME, text: 'add a 15 kN horizontal load at the roof', expect: all(C.points([{ value: 15, at: 10.5, dir: 'sideways' }]), C.same(FRAME, ['point_loads'])) },
  { id: 'h3-half', held: true, base: BEAM, text: 'half the load', expect: all(C.num('uniform_load_kN_per_m', 7.5), C.same(BEAM, ['uniform_load_kN_per_m', ...S_BEAM])) },
  { id: 'h3-deep', held: true, base: TRUSS, text: 'make it 3 m deep', expect: all(C.num('depth_m', 3), C.same(TRUSS, ['depth_m'])) },
  { id: 'h3-feet', held: true, base: BEAM, text: 'change the span to 26 ft', expect: all(C.num('length_m', 7.925, 0.01), C.same(BEAM, ['length_m', ...S_BEAM])) },
  { id: 'h3-one-bay', held: true, base: FRAME, text: 'single bay please', expect: all(C.eq('bays', 1), C.same(FRAME, ['bays'])) },
  { id: 'h3-no-udl', held: true, base: BEAM, text: 'take off the distributed load', expect: all(C.num('uniform_load_kN_per_m', 0), C.same(BEAM, ['uniform_load_kN_per_m', ...S_BEAM])) },
  { id: 'h3-simply', held: true, base: BEAM_PP, text: 'simply supported please', expect: all(C.eq('supports', 'pin_roller'), C.same(BEAM_PP, ['supports', ...S_BEAM])) },
];
