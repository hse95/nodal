import { describe, it, expect } from 'vitest';
import '../src/components';
import { guardForm, carryLoads, applyPhrases, isNewRequest, cannotShow } from '../src/ai/basic/correct';
import { toSI, withSides } from '../src/ai/basic/refine';
import { CORRECTION_CASES } from '../src/ai/basic/cases';
import { completeForm, score, StructureForm } from '../src/ai/basic/form';
import { buildFromForm } from '../src/ai/basic/build';
import { describeForm, formChanges } from '../src/ai/basic/describe';
import { refineForm } from '../src/ai/basic/refine';

const byId = (id: string) => CORRECTION_CASES.find(c => c.id === id)!;
const edit = (f: StructureForm, ch: Partial<StructureForm>): StructureForm => ({ ...JSON.parse(JSON.stringify(f)), ...ch });
/** The code that corrects a changed form, on its own: `next` is the changed form before it, right or wrong. */
const finishCorrection = (current: StructureForm, next: StructureForm, request: string) => { const r = toSI(request); return refineForm(carryLoads(current, applyPhrases(current, guardForm(current, completeForm(next), r), r), r), r); };

describe('basic mode: follow-up corrections', () => {
  it('a correct change passes every case, and every corrected form builds', () => {
    const right: Record<string, Partial<StructureForm>> = {
      'fix-roller': { supports: 'pin_roller' }, 'fix-fixed-ends': { supports: 'fixed_fixed' }, 'fix-load': { uniform_load_kN_per_m: 20 }, 'fix-span': { length_m: 10, span_m: 10 },
      'add-point': { point_loads: [{ value_kN: 30, position_m: 4, direction: 'down' }] }, 'us-load': { uniform_load_kN_per_m: 29.188 }, material: { material: 'timber' },
      'cant-tip': { point_loads: [{ value_kN: 12, position_m: 3, direction: 'down' }] }, 'cant-longer': { length_m: 5 }, 'cant-swap': { point_loads: [], uniform_load_kN_per_m: 4 },
      'frame-stories': { stories: 4 }, 'frame-bays': { bay_width_m: 7 }, 'frame-lateral': { point_loads: [3.5, 7, 10.5].map(z => ({ value_kN: 10, position_m: z, direction: 'sideways' as const })) },
      'frame-pinned': { supports: 'pinned_bases' }, 'truss-type': { truss_type: 'warren' }, 'truss-depth': { depth_m: 2, panels: 8 }, 'cont-spans': { spans: 4 },
      'to-cantilever': { kind: 'cantilever', supports: 'fixed_free' },
      'h-point-at': { point_loads: [{ value_kN: 25, position_m: 2, direction: 'down' }] }, 'h-longer': { length_m: 12 }, 'h-carries': { uniform_load_kN_per_m: 8 }, 'h-pins': { supports: 'pinned_pinned' },
      'h-3bays': { bays: 3 }, 'h-story-h': { story_height_m: 4 }, 'h-no-udl': { uniform_load_kN_per_m: 0 }, 'h-cant-udl': { uniform_load_kN_per_m: 3 }, 'h-truss-span': { length_m: 16 }, 'h-cont-6': { span_m: 6 },
      'h2-middle': { point_loads: [{ value_kN: 40, position_m: 4, direction: 'down' }] }, 'h2-span': { length_m: 7.5 }, 'h2-pin-roller': { supports: 'pin_roller' }, 'h2-two-stories': { stories: 2 },
      'h2-fixed-bases': { supports: 'fixed_bases' }, 'h2-double': { point_loads: [{ value_kN: 20, position_m: 3, direction: 'down' }] }, 'h2-howe': { truss_type: 'howe' }, 'h2-concrete': { material: 'concrete' },
      'h3-right-fixed': { supports: 'pinned_fixed' }, 'h3-left-fixed': { supports: 'fixed_pinned' }, 'h3-meters': { length_m: 9 }, 'h3-from-right': { point_loads: [{ value_kN: 20, position_m: 6, direction: 'down' }] },
      'h3-new-cant': { kind: 'cantilever', length_m: 4, supports: 'fixed_free', uniform_load_kN_per_m: 0, point_loads: [{ value_kN: 5, position_m: 4, direction: 'down' }] },
      'h3-roof': { point_loads: [{ value_kN: 15, position_m: 10.5, direction: 'sideways' }] }, 'h3-half': { uniform_load_kN_per_m: 7.5 }, 'h3-deep': { depth_m: 3 }, 'h3-feet': { length_m: 7.925 },
      'h3-one-bay': { bays: 1 }, 'h3-no-udl': { uniform_load_kN_per_m: 0 }, 'h3-simply': { supports: 'pin_roller' },
    };
    for (const c of CORRECTION_CASES) {
      const f = finishCorrection(c.base, edit(c.base, right[c.id]), c.text);
      const s = score(f, c.expect);
      expect(s.failed.map(x => `${c.id} ${x.field}: ${JSON.stringify(x.got)}`)).toEqual([]);
      expect('error' in buildFromForm(f), c.id).toBe(false);
    }
  });
  it('code moves the tip load with a longer cantilever, and keeps fields the message does not mention', () => {
    const c = byId('cant-longer');
    expect(finishCorrection(c.base, edit(c.base, { length_m: 5 }), c.text).point_loads).toEqual([{ value_kN: 10, position_m: 5, direction: 'down' }]);
    const b = byId('fix-load');                                   // the model also changed the span and supports: put back
    const f = finishCorrection(b.base, edit(b.base, { uniform_load_kN_per_m: 20, length_m: 6, supports: 'fixed_fixed', material: 'concrete' }), b.text);
    expect([f.uniform_load_kN_per_m, f.length_m, f.supports, f.material]).toEqual([20, 8, 'pin_roller', 'steel']);
    const r = byId('fix-roller');                                 // a change of kind that was not asked for is undone
    expect(guardForm(r.base, { ...r.base, kind: 'cantilever', supports: 'pin_roller' }, r.text).kind).toBe('simple_beam');
    const fr = byId('frame-stories');                             // taller stories move the sideways loads; loads above the top go
    const g = carryLoads({ ...fr.base, point_loads: [{ value_kN: 5, position_m: 7, direction: 'sideways' }] }, { ...fr.base, story_height_m: 4, point_loads: [{ value_kN: 5, position_m: 7, direction: 'sideways' }] }, 'stories are 4 m high');
    expect(g.point_loads[0].position_m).toBe(8);
    expect(carryLoads(fr.base, { ...fr.base, stories: 1, point_loads: [{ value_kN: 5, position_m: 7, direction: 'sideways' }] }, 'one story').point_loads).toEqual([]);
  });
  it('puts right the mistakes a first reading made on these cases', () => {
    // The model's own answers (from the first run on Sam's PC): each one is wrong; code must give the right form.
    const bad: Record<string, Partial<StructureForm>> = {
      'fix-roller': {}, 'fix-load': { point_loads: [{ value_kN: 20, position_m: 0, direction: 'down' }] }, 'us-load': {}, 'cant-swap': {},
      'frame-bays': { bays: 7 }, 'frame-lateral': {},
      // From the second run (held-out cases and one tuned case), fixed in code afterwards:
      'to-cantilever': { kind: 'cantilever', supports: 'fixed_free', uniform_load_kN_per_m: 0 }, 'h-no-udl': {}, 'h-cont-6': { length_m: 6 },
    };
    for (const [id, ch] of Object.entries(bad)) {
      const c = byId(id), f = finishCorrection(c.base, edit(c.base, ch), c.text);
      expect(score(f, c.expect).failed.map(x => `${id} ${x.field}: ${JSON.stringify(x.got)}`)).toEqual([]);
    }
    // From the third run: the model blanked the number of spans while changing their length.
    const third: Record<string, Partial<StructureForm>> = { 'h-cont-6': { spans: 0, span_m: 6 },
    };
    for (const [id, ch] of Object.entries(third)) {
      const c = byId(id), f = finishCorrection(c.base, edit(c.base, ch), c.text);
      expect(score(f, c.expect).failed.map(x => `${id} ${x.field}: ${JSON.stringify(x.got)}`)).toEqual([]);
    }
  });
  it('tells a new request from a change, and the prompt carries the current form', () => {
    expect(isNewRequest('Make a 3-bay, 2-story frame', false)).toBe(true);
    expect(isNewRequest('Now build a Pratt truss spanning 20 m', false)).toBe(true);
    expect(isNewRequest('Build the model in this sketch', true)).toBe(true);
    expect(isNewRequest('A new 5 m cantilever with 8 kN at the tip', false)).toBe(true);
    expect(isNewRequest('Make a roller at the right end', false)).toBe(false);
    expect(isNewRequest('make a 10 m beam with 5 kN/m', false)).toBe(true);
    for (const t of ['Make the span 10 m', 'make it a cantilever', 'The right support is a roller', 'Both ends are fixed', 'Add a 30 kN point load at midspan', 'make the load 20 kN/m']) expect(isNewRequest(t, false), t).toBe(false);
  });
  it('the table and the change list say what was built', () => {
    const beam = byId('fix-load').base;
    const up = { ...beam, point_loads: [{ value_kN: -10, position_m: 2, direction: 'down' as const }] };
    expect(describeForm(up).find(r => r.label === 'Point loads')!.value).toBe('10 kN up at 2 m from the left end');
    const b = buildFromForm(up); expect('error' in b).toBe(false);
    if (!('error' in b)) expect(b.project.graph.nodes.find(n => n.type === 'fe.load.point')!.consts.Force).toBe('0, 0, 10');
    const cant = byId('cant-tip').base;
    expect(formChanges(cant, { ...cant, kind: 'simple_beam', supports: 'pin_roller' })).toContain('Point loads: 10 kN down at 3 m from the fixed end → 10 kN down at 3 m from the left end');
    const truss = byId('truss-type').base;
    expect(formChanges(truss, { ...truss, truss_type: 'howe' }).length).toBe(1);
    const portal = refineForm({ ...byId('frame-stories').base, bays: 6, stories: 1, bay_width_m: 0, story_height_m: 0 }, 'a two-story portal frame 6 m wide and 3.5 m high');
    expect([portal.bays, portal.stories, portal.bay_width_m, portal.story_height_m]).toEqual([1, 2, 6, 3.5]);
  });
  it('reads ends named by side, meters, and positions from the right end, whatever the first reading was', () => {
    const wrong: Record<string, Partial<StructureForm>> = {
      'h3-right-fixed': { supports: 'pinned_pinned' },            
      'h3-left-fixed': { supports: 'fixed_fixed' },
      'h3-meters': { length_m: 9 }, 'h3-from-right': { point_loads: [{ value_kN: 20, position_m: 2, direction: 'down' }] },
      'h3-new-cant': { kind: 'cantilever', length_m: 4, supports: 'fixed_free', point_loads: [{ value_kN: 5, position_m: 4, direction: 'down' }] },
      'h3-half': { point_loads: [{ value_kN: 7.5, position_m: 4, direction: 'down' }] }, 'h3-roof': { point_loads: [{ value_kN: 15, position_m: 0, direction: 'sideways' }] },
      'h3-one-bay': { stories: 0, uniform_load_kN_per_m: 0 },        // seen before the fixes
      'h-pins': {}, 'truss-depth': { panels: 8 }, 'h3-from-right_7': { point_loads: [{ value_kN: 20, position_m: 7, direction: 'down' }] },   // and after them
    };
    for (const [key, ch] of Object.entries(wrong)) {
      const id = key.replace(/_\d+$/, ''), c = byId(id), f = finishCorrection(c.base, edit(c.base, ch), c.text);
      expect(score(f, c.expect).failed.map(x => `${id} ${x.field}: ${JSON.stringify(x.got)}`)).toEqual([]);
    }
    expect(withSides('pin_roller', 'fixed at the left end and a roller at the right')).toBe('fixed_pinned');
    expect(withSides('fixed_fixed', 'the right one should be a pin')).toBe('fixed_pinned');
    expect(withSides('pin_roller', 'a pin on the left and a hinge on the right')).toBe('pinned_pinned');
    expect(withSides('pin_roller', 'both ends are fixed')).toBe('pin_roller');                      // no end named: left to other rules
    expect(refineForm({ ...byId('fix-load').base, kind: 'cantilever', supports: 'fixed_free' }, 'a 6 m propped cantilever with 10 kN/m').supports).toBe('fixed_pinned');
    expect(cannotShow(byId('frame-stories').base, 'make the top floor 4 m tall')).toMatch(/equal story heights/);
    expect(cannotShow(byId('frame-stories').base, 'the left base is pinned')).toMatch(/same support/);
    expect(cannotShow(byId('cont-spans').base, 'make the middle span 8 m')).toMatch(/equal spans/);
    expect(cannotShow(byId('frame-stories').base, 'add 10 kN sideways at the second floor')).toBeNull();
  });
});

