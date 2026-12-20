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
  const solve = async (f: StructureForm) => {
    const b = buildFromForm(f); if ('error' in b) throw new Error(b.error);
    const engine = new Engine(); await engine.run(b.project);
    for (const n of b.project.graph.nodes) expect(engine.status(n.id).state, `${n.label ?? n.type}: ${engine.status(n.id).messages.join(' | ')}`).toBe('ok');
    const env = (o: number) => (engine.outputs('ex_env')[o] as any)?.items?.[0] ?? (engine.outputs('ex_env')[o] as any);
    return { b, env };
  };
  const first = (v: any): number => typeof v === 'number' ? v : Array.isArray(v) ? first(v[0]) : first(v?.branches?.[0]?.items?.[0] ?? v?.items?.[0]);
  it('simple beam 8 m, 20 kN/m: largest moment wL²/8 = 160 kN m', async () => {
    const { b, env } = await solve({ ...blank(), length_m: 8, uniform_load_kN_per_m: 20 });
    expect('notBuilt' in b && b.notBuilt).toEqual([]);
    expect(first(env(3))).toBeCloseTo(160, 6);
  });
  it('the beam of the hand sketch (6 m, 10 kN/m): 45 kN m', async () => {
    const { env } = await solve({ ...blank(), ...RIGHT['sketch-beam'] } as StructureForm);
    expect(first(env(3))).toBeCloseTo(45, 6);
  });
  it('cantilever 4 m with 2 kN at the tip: fixed-end moment −PL = −8 kN m; the uniform load is reported as not built', async () => {
    const { b, env } = await solve({ ...blank(), ...RIGHT['cantilever-timber'] } as StructureForm);
    expect(first(env(2))).toBeCloseTo(-8, 6);
    expect('notBuilt' in b && b.notBuilt).toEqual(['a uniform load on a cantilever']);
  });
  it('continuous beam, three spans of 5 m, 20 kN/m: interior support moment −0.1 wL² = −50 kN m', async () => {
    const { env } = await solve({ ...blank(), ...RIGHT.continuous } as StructureForm);
    expect(first(env(2))).toBeCloseTo(-50, 1);
  });
  it('portal frame and truss build and solve; frames with several bays or stories, and out-of-scope requests, are refused plainly', async () => {
    await solve({ ...blank(), ...RIGHT.portal } as StructureForm);
    await solve({ ...blank(), ...RIGHT.pratt } as StructureForm);
    expect(buildFromForm({ ...blank(), ...RIGHT['frame-3x2'] } as StructureForm)).toEqual({ error: 'Frames with 3 bays and 2 stories are not built yet; only a portal frame (one bay, one story).' });
    expect('error' in buildFromForm({ ...blank(), ...RIGHT['out-of-scope'] } as StructureForm)).toBe(true);
  });
});
