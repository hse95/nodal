/**
 * Experiment (branch experiment/on-device-ai): a "basic mode" for the AI Assistant that a small on-device model
 * can manage. Instead of building the graph with dozens of tool calls, the model fills one short form that
 * describes a plane structure; Nodal then builds the components itself (see build.ts).
 *
 * The same form, instructions and scoring are used for every model in the comparison (Chrome's built-in
 * Gemini Nano and Claude), so the results compare like with like.
 */

export type Kind = 'simple_beam' | 'cantilever' | 'continuous_beam' | 'frame' | 'truss' | 'not_supported';
export interface PointLoad { value_kN: number; position_m: number; direction: 'down' | 'sideways' }
export interface StructureForm {
  kind: Kind;
  length_m: number;
  spans: number; span_m: number;
  bays: number; stories: number; bay_width_m: number; story_height_m: number;
  truss_type: 'pratt' | 'howe' | 'warren' | 'none'; panels: number; depth_m: number;
  supports: 'pin_roller' | 'fixed_free' | 'fixed_fixed' | 'pinned_pinned' | 'fixed_bases' | 'pinned_bases' | 'other';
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
    supports: { type: 'string', enum: ['pin_roller', 'fixed_free', 'fixed_fixed', 'pinned_pinned', 'fixed_bases', 'pinned_bases', 'other'] },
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

/** The instructions given to every model. Kept short: the on-device model handles short prompts best. */
export const FORM_INSTRUCTIONS = `You turn a request or a hand sketch of a plane (2D) structure into a form for a structural analysis program. Answer only with the form.
Units: meters and kN. Convert other units: 1 ft = 0.3048 m, 1 kip = 4.448 kN, 1 kip/ft = 14.594 kN/m.
kind: simple_beam (one span on two supports), cantilever (fixed at one end, free at the other), continuous_beam (several spans in a row), frame (columns and beams, including a portal frame), truss, or not_supported for anything else (buildings in 3D, walls, slabs, reinforcement design, and so on).
supports: simple_beam usually pin_roller; cantilever fixed_free; frames fixed_bases or pinned_bases.
If a size or load is not given, choose a typical value: beam 6 m, cantilever 3 m, bay 6 m, story 3.5 m, truss depth one eighth of the span, load 10 kN or 10 kN/m.
uniform_load_kN_per_m is the downward load per meter on the beam (for a frame, on every beam).
point_loads: for beams, position_m is the distance from the left end (a load at the tip of a cantilever is at position_m = length_m). For frames, sideways loads act at floor levels and position_m is the height of that floor above the base.
Use 0, "none" or an empty list for anything that does not apply.`;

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
