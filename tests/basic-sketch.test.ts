import { describe, it, expect } from 'vitest';
import { sketchToForm, lengthsOf, placeLoads, Look, readSketch, LOOK_SCHEMA, BEAM_SCHEMA } from '../src/ai/basic/sketch';

const look = (o: Partial<Look>): Look => ({ structure: 'beam', left_end: 'pin', right_end: 'roller', middle_supports: 0, base: 'fixed', units: 'm and kN', material: 'unspecified', ...o });

describe('reading a sketch: from the answers to the form', () => {
  it('tidies lengths and finds load positions', () => {
    expect(lengthsOf([7, 2.5, 9.5], 0)).toEqual({ lengths: [7, 2.5], L: 9.5 });
    expect(lengthsOf([], 10)).toEqual({ lengths: [10], L: 10 });
    expect(lengthsOf([0, 6, 0], 0)).toEqual({ lengths: [6], L: 6 });
    expect(lengthsOf([2, 2], 2)).toEqual({ lengths: [2], L: 2 });
    expect(lengthsOf([1.5, 3.5, 1.5, 3.5], 5)).toEqual({ lengths: [1.5, 3.5], L: 5 });
    expect(lengthsOf([5, 5], 10)).toEqual({ lengths: [5, 5], L: 10 });
    expect(lengthsOf([14, 7, 7, 14], 28)).toEqual({ lengths: [14, 7, 7, 14], L: 42 });
    expect(placeLoads(1, [1.5, 3.5], 5, null)).toEqual([1.5]);
    expect(placeLoads(2, [3, 1.5, 3.5], 8, null)).toEqual([3, 4.5]);
    expect(placeLoads(1, [14, 7, 7, 14], 42, null)).toEqual([21]);
    expect(placeLoads(1, [10], 10, null)).toEqual([5]);
    expect(placeLoads(1, [10], 10, 'right')).toEqual([10]);
    expect(placeLoads(2, [4, 6], 10, 'right')).toEqual([4, 10]);
  });
  it('simple beams: supports from the end symbols', () => {
    const n = { lengths: [5, 5], total: 10, uniform_load: 0, point_loads: [15] };
    const f = sketchToForm(look({}), n);
    expect(f).toMatchObject({ kind: 'simple_beam', length_m: 10, supports: 'pin_roller', point_loads: [{ value_kN: 15, position_m: 5, direction: 'down' }] });
    expect(sketchToForm(look({ left_end: 'pin', right_end: 'pin' }), n).supports).toBe('pin_roller'); // the model rarely sees a roller's circles
    expect(sketchToForm(look({ left_end: 'wall', right_end: 'wall' }), n).supports).toBe('fixed_fixed');
    expect(sketchToForm(look({ left_end: 'wall', right_end: 'pin' }), n).supports).toBe('fixed_pinned');
    expect(sketchToForm(look({ left_end: 'roller', right_end: 'wall' }), n).supports).toBe('pinned_fixed');
  });
  it('a beam with one free end is a cantilever, fixed at the other end', () => {
    expect(sketchToForm(look({ left_end: 'pin', right_end: 'free' }), { lengths: [2], total: 2, uniform_load: 0, point_loads: [15] })).toMatchObject({ kind: 'cantilever', length_m: 2, point_loads: [{ position_m: 2 }] });
  });
  it('cantilevers: positions from the fixed end, also when the wall is on the right', () => {
    const n = { lengths: [1.5, 3.5], total: 0, uniform_load: 0, point_loads: [45] };
    expect(sketchToForm(look({ left_end: 'free', right_end: 'wall' }), n)).toMatchObject({ kind: 'cantilever', length_m: 5, supports: 'fixed_free', point_loads: [{ value_kN: 45, position_m: 3.5 }] });
    expect(sketchToForm(look({ left_end: 'wall', right_end: 'free' }), n).point_loads[0].position_m).toBe(1.5);
  });
  it('feet and kips are converted', () => {
    const f = sketchToForm(look({ left_end: 'wall', right_end: 'free', units: 'ft and kips' }), { lengths: [10], total: 0, uniform_load: 2.5, point_loads: [8] });
    expect(f).toMatchObject({ kind: 'cantilever', length_m: 3.048, uniform_load_kN_per_m: 36.485, point_loads: [{ value_kN: 35.586, position_m: 3.048 }] });
  });
  it('continuous beams: spans from the middle supports', () => {
    const f = sketchToForm(look({ middle_supports: 2, units: 'ft and kips' }), { lengths: [15, 15, 15], total: 45, uniform_load: 1, point_loads: [] });
    expect(f).toMatchObject({ kind: 'continuous_beam', spans: 3, span_m: 4.572, uniform_load_kN_per_m: 14.594 });
  });
  it('frames: bays, stories, bases, and sideways loads from the top floor down', () => {
    // a wall read at either end means fixed bases, whatever the model says about the base
    expect(sketchToForm(look({ structure: 'frame', base: 'pinned', left_end: 'wall' }), { columns: 2, bay_widths: [6, 6], floors: 1, story_heights: [4], uniform_load: 5, sideways_loads: [5] })).toMatchObject({ bays: 1, bay_width_m: 6, supports: 'fixed_bases', point_loads: [{ value_kN: 5, position_m: 4 }] });
    const f = sketchToForm(look({ structure: 'frame', base: 'pinned' }), { columns: 4, bay_widths: [5, 5, 5], floors: 2, story_heights: [3, 3], uniform_load: 0, sideways_loads: [10, 8] });
    expect(f).toMatchObject({ kind: 'frame', bays: 3, bay_width_m: 5, stories: 2, story_height_m: 3, supports: 'pinned_bases', point_loads: [{ value_kN: 10, position_m: 6, direction: 'sideways' }, { value_kN: 8, position_m: 3, direction: 'sideways' }] });
    // the loads go from the top floor down; "3 @ 7.5 = 22.5" gives the bays
    const g = sketchToForm(look({ structure: 'frame' }), { columns: 4, bay_widths: [7.5, 7.5, 7.5, 7.5], total_width: 22.5, floors: 3, story_heights: [3, 3, 3], uniform_load: 0, sideways_loads: [15, 15, 12] });
    expect(g).toMatchObject({ bays: 3, stories: 3, supports: 'fixed_bases', point_loads: [{ value_kN: 15, position_m: 9 }, { value_kN: 15, position_m: 6 }, { value_kN: 12, position_m: 3 }] });
  });
  it('trusses: the written name first, else the pattern; equal panel lengths give the panels', () => {
    const base = { lengths: [5, 5], total: 0, depth: 2, verticals: false, diagonals: 'zigzag' as const, written_name: 'none' as const, panels: 3, point_loads: [5] };
    expect(sketchToForm(look({ structure: 'truss' }), base)).toMatchObject({ kind: 'truss', length_m: 10, depth_m: 2, truss_type: 'warren', panels: 3, point_loads: [{ value_kN: 5, position_m: 5 }] });
    expect(sketchToForm(look({ structure: 'truss' }), { ...base, verticals: true, diagonals: 'up to the middle' }).truss_type).toBe('howe');
    expect(sketchToForm(look({ structure: 'truss' }), { ...base, written_name: 'Pratt' }).truss_type).toBe('pratt');
    expect(sketchToForm(look({ structure: 'truss' }), { ...base, lengths: [2, 2, 2, 2, 2, 2], panels: 5 }).panels).toBe(6);
  });
  it('asks the look question, then the numbers question for that kind', async () => {
    const asked: object[] = [];
    const got = await readSketch(async (_p, schema) => {
      asked.push(schema);
      return schema === LOOK_SCHEMA ? JSON.stringify(look({ left_end: 'wall', right_end: 'free' })) : JSON.stringify({ lengths: [3], total: 0, uniform_load: 0, point_loads: [10] });
    });
    expect(asked).toEqual([LOOK_SCHEMA, BEAM_SCHEMA]);
    expect(got?.form).toMatchObject({ kind: 'cantilever', length_m: 3, point_loads: [{ value_kN: 10, position_m: 3 }] });
    expect(await readSketch(async () => 'not json')).toBeNull();
  });
});
