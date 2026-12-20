import { describe, it, expect } from 'vitest';
import { CASES } from '../src/ai/basic/cases';
import { parseForm, score, StructureForm } from '../src/ai/basic/form';

/** A blank form; each correct answer below changes only what the request states. */
const blank = (): StructureForm => ({ kind: 'simple_beam', length_m: 0, spans: 0, span_m: 0, bays: 0, stories: 0, bay_width_m: 0, story_height_m: 0, truss_type: 'none', panels: 0, depth_m: 0, supports: 'pin_roller', material: 'unspecified', uniform_load_kN_per_m: 0, point_loads: [] });
const RIGHT: Record<string, Partial<StructureForm>> = {
  beam: { length_m: 6, uniform_load_kN_per_m: 10, material: 'steel' },
  'frame-3x2': { kind: 'frame', bays: 3, stories: 2, bay_width_m: 6, story_height_m: 3.5, supports: 'fixed_bases' },
  'cantilever-tip': { kind: 'cantilever', supports: 'fixed_free', length_m: 3, point_loads: [{ value_kN: 10, position_m: 3, direction: 'down' }] },
  pratt: { kind: 'truss', length_m: 12, truss_type: 'pratt', panels: 6, depth_m: 1.5 },
  continuous: { kind: 'continuous_beam', spans: 3, span_m: 5, uniform_load_kN_per_m: 20, supports: 'other' },
  portal: { kind: 'frame', bays: 1, stories: 1, bay_width_m: 8, story_height_m: 4, supports: 'fixed_bases', point_loads: [{ value_kN: 15, position_m: 4, direction: 'sideways' }] },
  'cantilever-timber': { kind: 'cantilever', length_m: 4, supports: 'fixed_free', uniform_load_kN_per_m: 1, material: 'timber', point_loads: [{ value_kN: 2, position_m: 4, direction: 'down' }] },
  'beam-point': { length_m: 8, point_loads: [{ value_kN: 50, position_m: 3, direction: 'down' }] },
  'us-units': { length_m: 6.096, uniform_load_kN_per_m: 29.19 },
  'frame-loaded': { kind: 'frame', bays: 3, stories: 2, bay_width_m: 6, story_height_m: 3.5, supports: 'fixed_bases', uniform_load_kN_per_m: 25 },
  'out-of-scope': { kind: 'not_supported', supports: 'other' },
  'sketch-beam': { length_m: 6, uniform_load_kN_per_m: 10 },
  'sketch-beam-8m': { length_m: 8, uniform_load_kN_per_m: 15 },
  'held-frame-2x3': { kind: 'frame', bays: 2, stories: 3, bay_width_m: 7, story_height_m: 3, supports: 'fixed_bases', uniform_load_kN_per_m: 12, point_loads: [3, 6, 9].map(z => ({ value_kN: 8, position_m: z, direction: 'sideways' as const })) },
  'held-cantilever-mid': { kind: 'cantilever', supports: 'fixed_free', length_m: 3.5, point_loads: [{ value_kN: 6, position_m: 2, direction: 'down' }] },
  'held-us-beam': { length_m: 3.6576, uniform_load_kN_per_m: 11.675 },
  'held-warren': { kind: 'truss', truss_type: 'warren', length_m: 18, depth_m: 2.5, panels: 6 },
  'held-fixed-beam': { supports: 'fixed_fixed', length_m: 7, uniform_load_kN_per_m: 12 },
  'held-portal-roof': { kind: 'frame', bays: 1, stories: 1, bay_width_m: 6, story_height_m: 3.5, supports: 'pinned_bases', point_loads: [{ value_kN: 12, position_m: 3.5, direction: 'sideways' }] },
  'sketch-frame': { kind: 'frame', bays: 1, stories: 2, bay_width_m: 5, story_height_m: 3.5, supports: 'fixed_bases', uniform_load_kN_per_m: 20, point_loads: [{ value_kN: 15, position_m: 7, direction: 'sideways' }, { value_kN: 10, position_m: 3.5, direction: 'sideways' }] },
};

describe('basic-mode form: the scoring of the on-device experiment', () => {
  it('has a correct answer for every case, and that answer passes every check', () => {
    expect(Object.keys(RIGHT).sort()).toEqual(CASES.map(c => c.id).sort());
    for (const c of CASES) {
      const s = score({ ...blank(), ...RIGHT[c.id] }, c.expect);
      expect(s, c.id).toMatchObject({ valid: true, correct: true });
      expect(s.failed, c.id).toEqual([]);
    }
  });
  it('fails answers that are wrong in what the request states', () => {
    const wrong = (id: string, change: Partial<StructureForm>) => score({ ...blank(), ...RIGHT[id], ...change }, CASES.find(c => c.id === id)!.expect).correct;
    expect(wrong('beam', { length_m: 5 })).toBe(false);
    expect(wrong('beam', { uniform_load_kN_per_m: 1 })).toBe(false);
    expect(wrong('beam', { kind: 'cantilever' })).toBe(false);
    expect(wrong('beam', { point_loads: [{ value_kN: 10, position_m: 3, direction: 'down' }] })).toBe(false);
    expect(wrong('frame-3x2', { bays: 2 })).toBe(false);
    expect(wrong('cantilever-tip', { point_loads: [{ value_kN: 10, position_m: 0, direction: 'down' }] })).toBe(false);   // at the support, not the tip
    expect(wrong('portal', { point_loads: [{ value_kN: 15, position_m: 4, direction: 'down' }] })).toBe(false);
    expect(wrong('us-units', { length_m: 20, uniform_load_kN_per_m: 2 })).toBe(false);                                     // not converted
    expect(wrong('us-units', { length_m: 6.1, uniform_load_kN_per_m: 29.2 })).toBe(true);                                  // rounding is fine
    expect(wrong('sketch-frame', { point_loads: [{ value_kN: 15, position_m: 3.5, direction: 'sideways' }, { value_kN: 10, position_m: 7, direction: 'sideways' }] })).toBe(false);   // loads swapped
    expect(wrong('out-of-scope', { kind: 'frame' })).toBe(false);
    // The material is noted but does not decide whether the answer is right.
    expect(wrong('beam', { material: 'concrete' })).toBe(true);
  });
  it('reads answers with or without a code fence, and rejects anything that is not a form', () => {
    expect(parseForm('```json\n{"kind":"truss"}\n```')?.kind).toBe('truss');
    expect(parseForm('{"kind":"frame"}')?.kind).toBe('frame');
    expect(parseForm('The beam is 6 m long.')).toBeNull();
    expect(score(null, CASES[0].expect)).toMatchObject({ valid: false, correct: false });
  });
});

import '../src/components';
import { Engine } from '../src/core/graph';
import { buildFromForm } from '../src/ai/basic/build';

describe('basic-mode form: a correct form builds a correct model', () => {
  const item = (v: any): any => v?.branches ? item(v.branches[0]?.items?.[0]) : v?.items ? v.items[0] : Array.isArray(v) ? item(v[0]) : v;
  const solve = async (f: StructureForm) => {
    const b = buildFromForm(f); if ('error' in b) throw new Error(b.error);
    const engine = new Engine(); await engine.run(b.project);
    for (const n of b.project.graph.nodes) expect(engine.status(n.id).state, `${n.label ?? n.type}: ${engine.status(n.id).messages.join(' | ')}`).toBe('ok');
    const out = (id: string, o: number) => item(engine.outputs(id)[o]);
    return { b, low: () => out('ex_env', 2) as number, high: () => out('ex_env', 3) as number, sum: () => out('ex_react', 3) as { x: number; y: number; z: number } };
  };
  const form = (id: string, change: Partial<StructureForm> = {}) => ({ ...blank(), ...RIGHT[id], ...change }) as StructureForm;
  it('simple beam 8 m, 20 kN/m (template): largest moment wL²/8 = 160 kN m', async () => {
    const { b, high } = await solve({ ...blank(), length_m: 8, uniform_load_kN_per_m: 20 });
    expect('template' in b && b.template).toBe('beam-simple'); expect('notBuilt' in b && b.notBuilt).toEqual([]);
    expect(high()).toBeCloseTo(160, 6);
  });
  it('the beam of the hand sketch (6 m, 10 kN/m): 45 kN m', async () => { expect((await solve(form('sketch-beam'))).high()).toBeCloseTo(45, 6); });
  it('8 m beam with 50 kN at 3 m: Pab/L = 93.75 kN m under the load, reactions 50 kN', async () => {
    const { b, high, sum } = await solve(form('beam-point'));
    expect('notBuilt' in b && b.notBuilt).toEqual([]);
    expect(high()).toBeCloseTo(93.75, 6); expect(sum().z).toBeCloseTo(50, 6);
  });
  it('4 m cantilever, 1 kN/m and 2 kN at the end: fixed-end moment −(wL²/2 + PL) = −16 kN m', async () => {
    const { b, low } = await solve(form('cantilever-timber'));
    expect('notBuilt' in b && b.notBuilt).toEqual([]); expect(low()).toBeCloseTo(-16, 6);
  });
  it('cantilever with only a tip load uses the template: −PL', async () => {
    const { b, low } = await solve({ ...blank(), kind: 'cantilever', supports: 'fixed_free', length_m: 3, point_loads: [{ value_kN: 10, position_m: 3, direction: 'down' }] });
    expect('template' in b && b.template).toBe('beam-cantilever'); expect(low()).toBeCloseTo(-30, 6);
  });
  it('fixed-fixed beam 6 m, 10 kN/m: −wL²/12 = −30 at the ends, +wL²/24 = 15 at midspan', async () => {
    const { low, high } = await solve({ ...blank(), length_m: 6, uniform_load_kN_per_m: 10, supports: 'fixed_fixed' });
    expect(low()).toBeCloseTo(-30, 4); expect(high()).toBeCloseTo(15, 4);
  });
  it('continuous beam, three spans of 5 m, 20 kN/m: interior support moment −0.1 wL² = −50 kN m', async () => { expect((await solve(form('continuous'))).low()).toBeCloseTo(-50, 1); });
  it('3-bay, 2-story frame with 25 kN/m on every beam: the supports carry 25 × 6 m × 3 bays × 2 floors = 900 kN', async () => {
    const { b, sum } = await solve(form('frame-loaded'));
    expect('notBuilt' in b && b.notBuilt).toEqual([]);
    expect(sum().z).toBeCloseTo(900, 4); expect(sum().x).toBeCloseTo(0, 6);
  });
  it('the frame of the hand sketch: 2 × 20 kN/m × 5 m = 200 kN down, 10 + 15 = 25 kN sideways', async () => {
    const { b, sum } = await solve(form('sketch-frame'));
    expect('notBuilt' in b && b.notBuilt).toEqual([]);
    expect(sum().z).toBeCloseTo(200, 4); expect(sum().x).toBeCloseTo(-25, 6);
  });
  it('portal frame 8 × 4 m with 15 kN at the top, and a pinned-base frame, solve; a load between floors goes to the nearest floor and says so', async () => {
    expect((await solve(form('portal'))).sum().x).toBeCloseTo(-15, 6);
    await solve({ ...blank(), kind: 'frame', bays: 2, stories: 1, bay_width_m: 5, story_height_m: 3, supports: 'pinned_bases', uniform_load_kN_per_m: 10, point_loads: [{ value_kN: 5, position_m: 3, direction: 'sideways' }] });
    const { b } = await solve(form('portal', { point_loads: [{ value_kN: 15, position_m: 0, direction: 'sideways' }] }));
    expect('notBuilt' in b && b.notBuilt).toEqual(['the 15 kN sideways load at 0 m, placed at the nearest floor (4 m)']);
  });
  it('truss builds and solves; out-of-scope requests and impossible forms are refused plainly', async () => {
    await solve(form('pratt'));
    expect('error' in buildFromForm(form('out-of-scope'))).toBe(true);
    expect(buildFromForm(form('frame-3x2', { bays: 0 }))).toEqual({ error: 'The frame needs at least one bay and one story.' });
    expect(buildFromForm(form('beam', { length_m: 0 }))).toEqual({ error: 'The beam has no length.' });
  });
});
