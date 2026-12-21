/**
 * The basic mode of the AI Assistant, for a small model that runs on the user's computer (Gemini Nano in Chrome).
 * Instead of building the graph with dozens of tool calls, the model fills one short form that describes a
 * plane structure; Nodal then builds the components itself (build.ts). Follow-up messages change the form
 * (correct.ts). The same form and scoring are used to measure the models (tools/on-device-eval).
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

const num = (description: string) => ({ type: 'number', description });
const int = (description: string) => ({ type: 'integer', description });
/** The form as a JSON Schema: Chrome's responseConstraint and Claude's forced tool use both take it. */
export const FORM_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    kind: { type: 'string', enum: ['simple_beam', 'cantilever', 'continuous_beam', 'frame', 'truss', 'not_supported'] },
    length_m: num('Length of a simple beam or cantilever, or the span of a truss. 0 if it does not apply.'),
    spans: int('Continuous beam: number of equal spans. 0 otherwise.'),
    span_m: num('Continuous beam: length of each span. 0 otherwise.'),
    bays: int('Frame: number of bays. 0 otherwise.'),
    stories: int('Frame: number of stories. 0 otherwise.'),
    bay_width_m: num('Frame: width of each bay. 0 otherwise.'),
    story_height_m: num('Frame: height of each story. 0 otherwise.'),
    truss_type: { type: 'string', enum: ['pratt', 'howe', 'warren', 'none'] },
    panels: int('Truss: number of panels. 0 otherwise.'),
    depth_m: num('Truss: depth. 0 otherwise.'),
    supports: { type: 'string', enum: ['pin_roller', 'fixed_free', 'fixed_fixed', 'pinned_pinned', 'fixed_pinned', 'pinned_fixed', 'fixed_bases', 'pinned_bases', 'other'] },
    material: { type: 'string', enum: ['steel', 'concrete', 'timber', 'unspecified'] },
    uniform_load_kN_per_m: num('Downward uniform load on the beam, or on every frame beam, in kN/m. 0 if none.'),
    point_loads: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        properties: {
          value_kN: num('Size of the load in kN.'),
          position_m: num('Beams: distance from the left end. Frames: height above the base of the floor where a sideways load acts.'),
          direction: { type: 'string', enum: ['down', 'sideways'] },
        },
        required: ['value_kN', 'position_m', 'direction'],
      },
    },
  },
  required: ['kind', 'length_m', 'spans', 'span_m', 'bays', 'stories', 'bay_width_m', 'story_height_m', 'truss_type', 'panels', 'depth_m', 'supports', 'material', 'uniform_load_kN_per_m', 'point_loads'],
} as const;

/** The first instructions (the test of 2026-12-20), kept to compare with the current ones. */
export const FORM_INSTRUCTIONS_V1 = `You turn a request or a hand sketch of a plane (2D) structure into a form for a structural analysis program. Answer only with the form.
Units: meters and kN. Convert other units: 1 ft = 0.3048 m, 1 kip = 4.448 kN, 1 kip/ft = 14.594 kN/m.
kind: simple_beam (one span on two supports), cantilever (fixed at one end, free at the other), continuous_beam (several spans in a row), frame (columns and beams, including a portal frame), truss, or not_supported for anything else (buildings in 3D, walls, slabs, reinforcement design, and so on).
supports: simple_beam usually pin_roller; cantilever fixed_free; frames fixed_bases or pinned_bases.
If a size or load is not given, choose a typical value: beam 6 m, cantilever 3 m, bay 6 m, story 3.5 m, truss depth one eighth of the span, load 10 kN or 10 kN/m.
uniform_load_kN_per_m is the downward load per meter on the beam (for a frame, on every beam).
point_loads: for beams, position_m is the distance from the left end (a load at the tip of a cantilever is at position_m = length_m). For frames, sideways loads act at floor levels and position_m is the height of that floor above the base.
Use 0, "none" or an empty list for anything that does not apply.`;

/**
 * The instructions for the on-device model (Gemini Nano). Short rules in plain words, one topic per block.
 * No worked examples with numbers: in the second test the model copied their numbers into its answers.
 * Units are converted by code before the model sees the request, and a few phrases are applied by code
 * afterwards (refine.ts).
 */
export const FORM_INSTRUCTIONS = `You read a request or a hand sketch of a plane (2D) structure and fill in a form for a structural analysis program. Answer only with the form. Use only the numbers given in the request or written on the sketch.

KIND.
not_supported: anything that is not one of the kinds below, such as a building in 3D, a wall, a core, a slab, reinforcement or a design check.
simple_beam: one span on two supports.
cantilever: fixed at one end, free at the other.
continuous_beam: one beam over three or more supports.
frame: columns and beams. A portal frame is a frame with 1 bay and 1 story.
truss: bars joined at nodes (Pratt, Howe, Warren).

SUPPORTS. simple_beam: pin_roller, unless the request says fixed at both ends (fixed_fixed), two pins (pinned_pinned), fixed at the left end and pinned at the right (fixed_pinned), or pinned at the left end and fixed at the right (pinned_fixed). cantilever: fixed_free. frame: fixed_bases unless the request says pinned.

SIZES. All lengths in meters, loads in kN. A height in meters is the story height, never the number of stories.
If a size is missing: beam 6 m, cantilever 3 m, bay 6 m, story 3.5 m, truss depth = span / 8.

LOADS.
uniform_load_kN_per_m: the downward load per meter on the beam, or on every beam of a frame. 0 if there is none.
point_loads: each load once.
- Beams: position_m is the distance from the left end, which is the fixed end of a cantilever. A load "at the tip", "at the free end" or "at the end" of a cantilever has position_m equal to length_m. "At midspan" is length_m / 2.
- Frames: sideways loads only. position_m is the height above the base of the floor where the load acts. "At the top" or "at roof level" is the height of the top floor: stories times story_height_m. "At every floor" means one load at each floor height.
If a load is asked for without a size, use 10 kN or 10 kN/m.

SKETCHES. Read every number written on the sketch. In a frame: bays = number of columns minus 1. The dimension under the frame is the bay width; the dimensions beside it are story heights. An arrow pointing sideways at a floor is a sideways load at that floor's height. Arrows pointing down along a beam are a uniform load.

Use 0, "none" or an empty list for anything that does not apply.`;

/** Fill every field the model left out, so the form is always complete. */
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

/** Parse a model's answer; anything that is not a JSON object of the right shape fails every check. */
export function parseForm(text: string): StructureForm | null {
  try {
    const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    const o = JSON.parse(t);
    return o && typeof o === 'object' && typeof o.kind === 'string' ? o as StructureForm : null;
  } catch { return null; }
}
export interface Score { valid: boolean; correct: boolean; passed: number; total: number; failed: Check[] }
export function score(form: StructureForm | null, expect: Expect): Score {
  if (!form) return { valid: false, correct: false, passed: 0, total: 1, failed: [{ field: 'answer', ok: false, got: 'not a valid form', want: 'a form', critical: true }] };
  const checks = expect(form), failed = checks.filter(c => !c.ok);
  return { valid: true, correct: !failed.some(c => c.critical), passed: checks.length - failed.length, total: checks.length, failed };
}
