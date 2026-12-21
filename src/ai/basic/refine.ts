/**
 * Plain code around the small model, for what it gets wrong but code gets right every time.
 * Before: US customary units in the request are converted to meters and kN (a small model copies numbers
 * instead of multiplying). After: a few phrases that the model tends to miss are applied to its form.
 * The user still sees the form and can correct it before anything is built.
 */
import type { StructureForm } from './form';

const fmt = (x: number) => String(Math.round(x * 1000) / 1000);
const NUM = String.raw`(\d+(?:\.\d+)?)`;
/** Convert ft, in, kip, lb, kip/ft (klf) and lb/ft (plf) in a request to m, kN and kN/m. */
export function toSI(text: string): string {
  const rules: [RegExp, number, string][] = [
    [new RegExp(NUM + String.raw`\s*(?:kips?\s*(?:\/|per)\s*(?:ft|foot|feet)\b|klf\b|k\/ft\b)`, 'gi'), 14.5939, 'kN/m'],
    [new RegExp(NUM + String.raw`\s*(?:(?:lbs?|pounds?)\s*(?:\/|per)\s*(?:ft|foot|feet)\b|plf\b)`, 'gi'), 0.0145939, 'kN/m'],
    [new RegExp(NUM + String.raw`\s*(?:kips?\b)`, 'gi'), 4.44822, 'kN'],
    [new RegExp(NUM + String.raw`\s*(?:lbs?\b|pounds?\b)`, 'gi'), 0.00444822, 'kN'],
    [new RegExp(NUM + String.raw`\s*(?:ft\b|feet\b|foot\b|['’](?![\w]))`, 'gi'), 0.3048, 'm'],
    [new RegExp(NUM + String.raw`\s*(?:inch(?:es)?\b|in\.(?=\s|$)|")`, 'gi'), 0.0254, 'm'],
  ];
  let t = text;
  for (const [re, k, unit] of rules) t = t.replace(re, (_, n: string) => `${fmt(Number(n) * k)} ${unit}`);
  return t;
}

const has = (t: string, re: RegExp) => re.test(t);
/** Apply phrases of the request that the model tends to miss. Returns the corrected form (a copy). */
export function refineForm(form: StructureForm, request: string): StructureForm {
  const f: StructureForm = JSON.parse(JSON.stringify(form)), t = request.toLowerCase();
  // Outside the basic mode, whatever the model chose.
  if (has(t, /\b(reinforc\w*|rebar|slabs?|shear walls?|core walls?|retaining walls?|foundations?|footings?)\b/)) { f.kind = 'not_supported'; return f; }
  if (f.kind === 'simple_beam') {
    if (has(t, /fixed at both ends|both ends fixed|fixed[- ]fixed|fixed ends/)) f.supports = 'fixed_fixed';
    else if (has(t, /\b(two pins|both pinned|pinned at both ends|pins at both ends|pin at both ends)\b/)) f.supports = 'pinned_pinned';
    else if (has(t, /simply[- ]supported|\broller\b/) && !has(t, /\b(no|not a|without)\s+roller/) || !['pin_roller', 'pinned_pinned', 'fixed_fixed'].includes(f.supports)) f.supports = 'pin_roller';
  }
  if (f.kind === 'cantilever') {
    f.supports = 'fixed_free';
    // "At the tip / free end": a load the model put at the support belongs at the tip.
    if (has(t, /\b(tip|free end|at the end)\b/)) for (const p of f.point_loads) if (p.direction === 'down' && p.position_m <= 1e-9 && f.length_m > 0) p.position_m = f.length_m;
  }
  if (f.kind === 'frame') {
    // A portal frame is one bay and one story; read "8 m wide" and "4 m high" from the request itself.
    if (has(t, /\bportal\b/)) {
      const wide = t.match(/(\d+(?:\.\d+)?)\s*m\s+(?:wide|span\b|bay\b)/), high = t.match(/(\d+(?:\.\d+)?)\s*m\s+(?:high|tall)\b/);
      if (wide) f.bay_width_m = Number(wide[1]); else if (!(f.bay_width_m > 0) && f.bays > 1) f.bay_width_m = f.bays;
      if (high) f.story_height_m = Number(high[1]); else if (!(f.story_height_m > 0) && f.stories > 1) f.story_height_m = f.stories;
      const n = '(\\d+|one|two|three|four|five|six)', words: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
      const st = t.match(new RegExp(n + '[\\s-]*(stor(y|ey|ies|eys)|floors?)')), by = t.match(new RegExp(n + '[\\s-]*bays?'));
      f.bays = by ? (words[by[1]] ?? Number(by[1])) : 1; f.stories = st ? (words[st[1]] ?? Number(st[1])) : 1;
    }
    if (has(t, /\bpinned\b|\bpin[- ]?(?:based|bases|supports?)\b/) && !has(t, /\bfixed\b/)) f.supports = 'pinned_bases';
    else if (has(t, /\bfixed\b/) && !has(t, /\bpinned\b/)) f.supports = 'fixed_bases';
  }
  if (f.kind === 'frame' && f.stories >= 1 && f.story_height_m > 0) {
    // "10 kN sideways at every floor": the value is in the request, so the loads are made here even if the model gave none.
    const every = t.match(/(\d+(?:\.\d+)?)\s*kn\s+(?:sideways|lateral|horizontal(?:ly)?)\b[^.]*\b(?:every|each)\s+(?:floor|story|storey|level)\b/);
    if (every) f.point_loads = [...f.point_loads.filter(p => p.direction !== 'sideways'), { value_kN: Number(every[1]), position_m: f.story_height_m, direction: 'sideways' as const }];
    const side = f.point_loads.filter(p => p.direction === 'sideways'), top = f.stories * f.story_height_m;
    // "At every floor": one sideways load at each floor height.
    if (side.length >= 1 && has(t, /\b(every|each) (floor|story|storey|level)\b/)) {
      f.point_loads = [...f.point_loads.filter(p => p.direction !== 'sideways'), ...Array.from({ length: f.stories }, (_, k) => ({ value_kN: side[0].value_kN, position_m: (k + 1) * f.story_height_m, direction: 'sideways' as const }))];
    } else if (side.length === 1 && has(t, /\b(at the top|at roof|roof level|at the eaves?|top of the frame)\b/)) side[0].position_m = top;
  }
  return f;
}
