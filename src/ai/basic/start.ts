/** The five plane structures of the start screen, with the numbers their forms open with. */
import { completeForm, StructureForm } from './form';

export type QuickKind = Exclude<StructureForm['kind'], 'not_supported'>;
/** What the form starts with: sizes and loads that give a sensible picture at once. */
export const START: Record<QuickKind, StructureForm> = {
  simple_beam: completeForm({ kind: 'simple_beam', length_m: 6, supports: 'pin_roller', uniform_load_kN_per_m: 20 }),
  cantilever: completeForm({ kind: 'cantilever', length_m: 3, supports: 'fixed_free', point_loads: [{ value_kN: 10, position_m: 3, direction: 'down' }] }),
  continuous_beam: completeForm({ kind: 'continuous_beam', spans: 3, span_m: 5, uniform_load_kN_per_m: 20 }),
  frame: completeForm({ kind: 'frame', bays: 2, stories: 2, bay_width_m: 6, story_height_m: 3.5, supports: 'fixed_bases', uniform_load_kN_per_m: 20, point_loads: [{ value_kN: 15, position_m: 7, direction: 'sideways' }] }),
  truss: completeForm({ kind: 'truss', length_m: 12, depth_m: 1.5, panels: 6, supports: 'pin_roller' }),
};
/** The same with round numbers in feet and kips. */
export const START_US: Record<QuickKind, StructureForm> = {
  simple_beam: completeForm({ kind: 'simple_beam', length_m: 20, supports: 'pin_roller', uniform_load_kN_per_m: 1.5 }),
  cantilever: completeForm({ kind: 'cantilever', length_m: 10, supports: 'fixed_free', point_loads: [{ value_kN: 2, position_m: 10, direction: 'down' }] }),
  continuous_beam: completeForm({ kind: 'continuous_beam', spans: 3, span_m: 15, uniform_load_kN_per_m: 1.5 }),
  frame: completeForm({ kind: 'frame', bays: 2, stories: 2, bay_width_m: 20, story_height_m: 12, supports: 'fixed_bases', uniform_load_kN_per_m: 1.5, point_loads: [{ value_kN: 3, position_m: 24, direction: 'sideways' }] }),
  truss: completeForm({ kind: 'truss', length_m: 40, depth_m: 5, panels: 6, supports: 'pin_roller' }),
};
