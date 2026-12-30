/**
 * The short form that describes a plane structure. The free reader (reader.ts) fills it from a typed sentence,
 * Nodal builds the components from it (build.ts), and follow-up messages change it (correct.ts).
 */

export type Kind = 'simple_beam' | 'cantilever' | 'continuous_beam' | 'frame' | 'truss' | 'not_supported';
export interface PointLoad { value_kN: number; position_m: number; direction: 'down' | 'sideways' }
export interface StructureForm {
  kind: Kind;
  length_m: number;
  spans: number; span_m: number;
  bays: number; stories: number; bay_width_m: number; story_height_m: number;
  truss_type: 'pratt' | 'howe' | 'warren' | 'none'; panels: number; depth_m: number;
  supports: 'pin_roller' | 'fixed_free' | 'fixed_fixed' | 'pinned_pinned' | 'fixed_pinned' | 'pinned_fixed' | 'fixed_bases' | 'pinned_bases' | 'other';
  material: 'steel' | 'concrete' | 'timber' | 'unspecified';
  uniform_load_kN_per_m: number;
  point_loads: PointLoad[];
}

/** Fill every field that was left out, so the form is always complete. */
export function completeForm(f: Partial<StructureForm>): StructureForm {
  const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
  return {
    kind: f.kind ?? 'not_supported', length_m: n(f.length_m), spans: Math.round(n(f.spans)), span_m: n(f.span_m), bays: Math.round(n(f.bays)), stories: Math.round(n(f.stories)),
    bay_width_m: n(f.bay_width_m), story_height_m: n(f.story_height_m), truss_type: f.truss_type ?? 'none', panels: Math.round(n(f.panels)), depth_m: n(f.depth_m),
    supports: f.supports ?? 'other', material: f.material ?? 'unspecified', uniform_load_kN_per_m: n(f.uniform_load_kN_per_m),
    point_loads: (Array.isArray(f.point_loads) ? f.point_loads : []).filter(p => p && typeof p === 'object').map(p => ({ value_kN: n(p.value_kN), position_m: n(p.position_m), direction: p.direction === 'sideways' ? 'sideways' : 'down' })),
  };
}

// ---- checking an answer against the correct one -------------------------------------------------------
export interface Check { field: string; ok: boolean; got: unknown; want: string; critical: boolean }
export type Expect = (f: StructureForm) => Check[];
const near = (a: unknown, b: number, rel = 0.01) => typeof a === 'number' && Math.abs(a - b) <= Math.max(rel * Math.abs(b), 1e-6);
export const C = {
  eq: (field: keyof StructureForm, want: unknown, critical = true): Expect => f => [{ field, ok: f[field] === want, got: f[field], want: String(want), critical }],
  oneOf: (field: keyof StructureForm, want: unknown[], critical = true): Expect => f => [{ field, ok: want.includes(f[field]), got: f[field], want: want.join(' or '), critical }],
  num: (field: keyof StructureForm, want: number, rel = 0.01, critical = true): Expect => f => [{ field, ok: near(f[field], want, rel), got: f[field], want: String(want), critical }],
  positive: (field: keyof StructureForm, critical = true): Expect => f => [{ field, ok: typeof f[field] === 'number' && (f[field] as number) > 0, got: f[field], want: '> 0', critical }],
  /** The point loads, in any order: each wanted load must be present (value, position, direction). */
  points: (want: { value?: number; at?: number | 'length'; dir: 'down' | 'sideways' }[], exact = true, rel = 0.01): Expect => f => {
    const got = Array.isArray(f.point_loads) ? f.point_loads : [];
    const used = new Set<number>(), checks: Check[] = [];
    for (const w of want) {
      const at = w.at === 'length' ? f.length_m : w.at;
      const i = got.findIndex((p, k) => !used.has(k) && p && p.direction === w.dir && (w.value === undefined ? p.value_kN > 0 : near(p.value_kN, w.value, rel)) && (at === undefined || near(p.position_m, at, Math.max(rel, 0.02))));
      if (i >= 0) used.add(i);
      checks.push({ field: 'point load', ok: i >= 0, got: got.map(p => `${p?.value_kN} kN ${p?.direction} at ${p?.position_m} m`).join('; ') || 'none', want: `${w.value ?? 'any'} kN ${w.dir} at ${w.at === 'length' ? 'the tip' : (w.at ?? 'any') + ' m'}`, critical: true });
    }
    if (exact) checks.push({ field: 'no extra point loads', ok: got.length === want.length, got: got.length, want: String(want.length), critical: true });
    return checks;
  },
  /** Every field except `except` is as in `base` (a correction must leave the rest alone). */
  same: (base: StructureForm, except: (keyof StructureForm)[]): Expect => f => (Object.keys(base) as (keyof StructureForm)[]).filter(k => !except.includes(k)).map(k => {
    const a = JSON.stringify(f[k]), b = JSON.stringify(base[k]);
    return { field: `${k} unchanged`, ok: typeof base[k] === 'number' ? near(f[k], base[k] as number) || f[k] === base[k] : a === b, got: f[k], want: b, critical: true };
  }),
};
export const all = (...e: Expect[]): Expect => f => e.flatMap(x => x(f));

export interface Score { valid: boolean; correct: boolean; passed: number; total: number; failed: Check[] }
export function score(form: StructureForm | null, expect: Expect): Score {
  if (!form) return { valid: false, correct: false, passed: 0, total: 1, failed: [{ field: 'answer', ok: false, got: 'not a valid form', want: 'a form', critical: true }] };
  const checks = expect(form), failed = checks.filter(c => !c.ok);
  return { valid: true, correct: !failed.some(c => c.critical), passed: checks.length - failed.length, total: checks.length, failed };
}
