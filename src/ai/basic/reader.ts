/**
 * Reads a typed request for a plane structure without any AI: plain rules that look for the kind of structure,
 * its sizes, supports and loads. It fills the same form as Gemini Nano (form.ts), so everything after it (building,
 * the table of what was read, follow-up changes) is shared. It is the free choice on phones, where no browser has a
 * built-in model that can do this; it works offline and is instant. It cannot read sketches.
 */
import { completeForm, PointLoad, StructureForm } from './form';
import { applyPhrases, carryLoads, guardForm } from './correct';
import { refineForm, toSI } from './refine';
import { advanced } from './advanced';

const WORDS: Record<string, string> = { single: '1', one: '1', two: '2', double: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', twelve: '12' };
const NUM = String.raw`(\d+(?:\.\d+)?)`;
/** One spelling for the things the rules look for: "6m" → "6 m", "20kN/m", "20 kN per meter" → "20 kn/m", "two-span" → "2 span". */
export function normalize(text: string): string {
  let t = toSI(text.replace(/[–—−]/g, '-').replace(/(\d),(\d{3})\b/g, '$1$2').replace(/(\d)\s*(k?n|m)\b/gi, '$1 $2')).toLowerCase();
  t = t.replace(/\bkn\s*(?:\/|per)\s*(?:m|meters?|metres?)\b/g, 'kn/m').replace(/(\d)\s*(?:meters?|metres?|mtrs?)\b/g, '$1 m');
  t = t.replace(/\b(single|one|two|double|three|four|five|six|seven|eight|nine|ten|twelve)[\s-]+(equal\s+)?(?=(?:\d+(?:\.\d+)?\s*m\s+)?(?:spans?|bays?|stor|floors?|levels?|panels?|supports?)\b|stor(?:y|ey|ies|eys))/g, (_, w: string) => WORDS[w] + ' ');
  return t.replace(/\b(spans?|bays?|stories|storeys|floors?|panels)\s*\(([^)]*)\)/g, '$1 of $2').replace(/(\d)-(?=(?:spans?|bays?|stor|floors?|panels?|m\b))/g, '$1 ').replace(/\s+/g, ' ').trim();
}
const first = (t: string, ...res: RegExp[]): number | undefined => { for (const re of res) { const m = re.exec(t); if (m) { const v = Number(m.slice(1).find(x => x !== undefined)); if (Number.isFinite(v)) return v; } } return undefined; };

const OUT = /\b(slabs?|domes?|shells?|arch(?:es)?|vaults?|tanks?|towers?|walls?|cores?|stairs?|foundations?|footings?|piles?|buildings?|rebar|reinforcement|overhang\w*|cables?|suspension|plates?|gridshell|3d|three dimensional|columns? only)\b/;
/**
 * What the form cannot hold, said in words. Building the nearest thing instead would give a wrong model that looks
 * right, so the reader refuses: a load that varies or covers part of a span, a moment, unequal spans or bays, a column.
 */
export function outside(text: string): string | null {
  const more = advanced(text); if (more) return more;
  const t = normalize(text), no = (what: string) => `The free reader cannot build ${what}. Build the rest here and add it in Graph, or choose Claude in Settings.`;
  if (/\b(triangular|trapezoidal|linearly varying|varying|parabolic|hydrostatic)\b/.test(t)) return no('a load that varies along the beam');
  if (/\bkn\/m\b[^.;]*\b(?:over|on|along|for|from)\s+(?:the\s+)?(?:first|last|left|right|half|middle|part|\d+(?:\.\d+)?\s*(?:m\s*)?(?:to|and|-)\s*\d)|\bpartial(?:ly)?\b|\bhalf (?:of )?the (?:span|beam|length)\b/.test(t)) return no('a load over part of a span');
  if (/\d\s*kn[\s·.*-]*m\b(?!\s*\/)|\b(?:applied|concentrated|end|point) (?:moment|couple)\b|\bcouple\b/.test(t.replace(/kn\/m/g, ''))) return no('an applied moment');
  if (/\b(kpa|kn\/m\s*[²2^]|psf|ksf|mpa)\b|kn\/m[²^]/.test(t)) return no('a pressure on an area');
  if (/\b(settle\w*|springs?|elastic support|temperature|thermal|prestress\w*|hinge at|internal hinge)\b/.test(t)) return no('springs, settlements, temperature or internal hinges');
  if (/\bcolumns?\b/.test(t) && !/\b(frames?|portals?|beams?|bays?)\b/.test(t)) return no('a single column');
  if (/\bunequal\b|\bdifferent (?:spans|bays)\b|\d\s*m\s*(?:,|and|\+)\s*(?:\d+(?:\.\d+)?\s*m\s*(?:,|and|\+)\s*)*\d+(?:\.\d+)?\s*m\s+(?:spans|bays)\b|\b(?:spans|bays)\b(?: of| are|:)?\s*\d+(?:\.\d+)?\s*m?\s*(?:,|and|\+)\s*\d+(?:\.\d+)?\s*m\b/.test(t)) return no('spans or bays of different lengths');
  if (/^(?:what|why|how|explain|when|which|who|is|are|does|do|can you explain)\b/.test(t) && !/\d/.test(t)) return 'The free reader builds models but cannot answer questions. Describe a structure, such as "6 m beam, 20 kN/m", or choose Claude in Settings.';
  return null;
}
function kindOf(t: string): StructureForm['kind'] {
  if (OUT.test(t.replace(/wall on the (left|right)/g, ''))) return 'not_supported';
  if (/\b(truss(?:es)?|pratt|howe|warren)\b/.test(t)) return 'truss';
  if (/\b(frames?|portals?|bays?|stor(?:y|ey|ies|eys))\b/.test(t)) return 'frame';
  if (/\bpropped\b/.test(t)) return 'simple_beam';
  if (/\bcantilever/.test(t)) return 'cantilever';
  const spans = first(t, /\b(\d+) (?:equal )?(?:\d+(?:\.\d+)?\s*m )?spans?\b/), sup = first(t, /\b(\d+) supports?\b/);
  if (/\bcontinuous\b/.test(t) || (spans ?? 0) >= 2 || (sup ?? 0) >= 3) return 'continuous_beam';
  if (/\b(beams?|girders?|joists?|lintels?|purlins?|simply[- ]supported|fixed[- ]fixed)\b/.test(t)) return 'simple_beam';
  return 'not_supported';
}

/** Lengths in the text that are sizes, not the place of a load ("at 3 m", "2 m from the left"). */
const withoutPlaces = (t: string) => t.replace(new RegExp(String.raw`\b(?:at|@|x\s*=)\s*(?:x\s*=\s*)?${NUM}\s*m\b(?!\s*(?:span|long|wide|high|tall|deep))`, 'g'), ' ').replace(new RegExp(String.raw`${NUM}\s*m\s+(?:in\s+)?from\b`, 'g'), ' ');

function pointLoads(t: string, f: StructureForm): PointLoad[] {
  const frame = f.kind === 'frame', L = f.kind === 'continuous_beam' ? f.spans * f.span_m : f.length_m, top = f.stories * f.story_height_m, out: PointLoad[] = [];
  const hits = [...t.matchAll(new RegExp(String.raw`${NUM}\s*kn\b(?!\s*\/)`, 'g'))];
  const place = (s: string): number[] | null => {
    let m;
    if ((m = new RegExp(String.raw`${NUM}\s*m\s+(?:in\s+)?from\s+(?:the\s+)?(right|left|fixed|wall|free|tip|end|support|start)?`).exec(s))) { const x = Number(m[1]); return [m[2] === 'right' || m[2] === 'free' || m[2] === 'tip' ? L - x : x]; }
    if (/\bthird points?\b/.test(s)) return [L / 3, 2 * L / 3];
    if (/\bquarter points?\b/.test(s)) return [L / 4, 3 * L / 4];
    if ((m = new RegExp(String.raw`(?:\bat|@|\bx\s*=)\s*(?:x\s*=\s*)?${NUM}\s*m\b`).exec(s))) return [Number(m[1])];
    if (/\bmid[- ]?(?:span|point|dle)?\b|\bmiddle\b|\bcent(?:er|re)\b|\bhalf ?way\b/.test(s)) return [L / 2];
    if (/\btip\b|\bfree end\b|\bat the end\b|\bat its end\b|\bend load\b/.test(s)) return [L];
    return null;
  };
  hits.forEach((h, i) => {
    const v = Number(h[1]), from = h.index! + h[0].length, next = hits[i + 1]?.index ?? t.length, prev = i ? hits[i - 1].index! + hits[i - 1][0].length : 0;
    // What is said after the value, up to the next load; if nothing there says where, what is said before it.
    const after = t.slice(from, next).split(/;|\band (?=\d)|, (?=\d+(?:\.\d+)?\s*kn)/)[0], before = t.slice(prev, h.index);
    const sideways = /\b(sideways|lateral|horizontal(?:ly)?|wind)\b/, up = /\b(upwards?|uplift|up)\b/.test(after) ? -1 : 1;
    if (frame) { if (sideways.test(after) || sideways.test(before) || /\b(roof|eaves?|top)\b/.test(after)) out.push({ value_kN: v, position_m: place(after)?.[0] ?? top, direction: 'sideways' }); return; }
    const at = place(after) ?? place(before) ?? [f.kind === 'cantilever' ? L : L / 2];
    for (const x of at) out.push({ value_kN: v * up, position_m: Math.round(Math.max(0, Math.min(L || x, x)) * 1000) / 1000, direction: 'down' });
  });
  // A load without a value ("a point load at the tip") gets the usual 10 kN.
  if (!hits.length && !frame && /\b(point|concentrated|tip) loads?\b/.test(t) && !/\b(no|without)\s+(?:a\s+)?(?:point|tip)/.test(t)) out.push({ value_kN: 10, position_m: place(t)?.[0] ?? (f.kind === 'cantilever' ? L : L / 2), direction: 'down' });
  if (!hits.length && frame && /\b(sideways|lateral|horizontal|wind)\b[^.]*\b(loads?|forces?)\b/.test(t)) out.push({ value_kN: 10, position_m: top, direction: 'sideways' });
  return out;
}

const materialOf = (t: string): StructureForm['material'] => (/\b(timber|wood(?:en)?|glulam|lumber)\b/.test(t) ? 'timber' : /\bconcrete\b/.test(t) ? 'concrete' : /\bsteel\b/.test(t) ? 'steel' : 'unspecified');
const udl = (t: string): number => Math.round([...t.matchAll(new RegExp(String.raw`${NUM}\s*kn\/m\b(?!\s*[²2^])`, 'g'))].reduce((s, m) => s + Number(m[1]), 0) * 1000) / 1000;   // dead and live load add up

/** Read a whole request. The kind is "not_supported" when the text is not about one of the five plane structures. */
export function readRequest(text: string): StructureForm {
  const t = normalize(text), f = completeForm({ kind: outside(text) ? 'not_supported' : kindOf(t), material: materialOf(t) });
  if (f.kind === 'not_supported') return f;
  const s = withoutPlaces(t).replace(new RegExp(String.raw`${NUM}\s*kn(?:\/m)?\b`, 'g'), ' '), any = (re = '') => new RegExp(NUM + String.raw`\s*m\b(?!\s*\/)` + re);
  switch (f.kind) {
    case 'simple_beam': case 'cantilever':
      f.length_m = first(s, new RegExp(String.raw`\b(?:span(?:ning|s)?|length|long|l)\b(?:\s+(?:of|is|=)|\s*=|\s*:)?\s*${NUM}\s*m\b`), any(String.raw`\s*(?:long|span|clear|length)`), any()) ?? (f.kind === 'cantilever' ? 3 : 6);
      f.supports = f.kind === 'cantilever' ? 'fixed_free' : 'pin_roller';
      f.uniform_load_kN_per_m = udl(t);
      break;
    case 'continuous_beam': {
      const sup = first(t, /\b(\d+) supports?\b/), total = first(s, any(String.raw`\s*(?:long|in total|total)`));
      f.spans = first(t, /\b(\d+) (?:equal )?(?:\d+(?:\.\d+)?\s*m )?spans?\b/) ?? (sup ? sup - 1 : 2);
      f.span_m = first(s, new RegExp(String.raw`\bspans?\b(?:\s+(?:of|are|is|at|=)|\s*,)?\s*(?:each\s+)?${NUM}\s*m\b`), any(String.raw`\s*(?:spans?|each)`)) ?? (total ? total / f.spans : undefined) ?? first(s, any()) ?? 6;
      f.uniform_load_kN_per_m = udl(t);
      break;
    }
    case 'frame': {
      const by = new RegExp(String.raw`${NUM}\s*m?\s*(?:by|x|×)\s*${NUM}\s*m\b`).exec(s);
      f.bays = first(t, /\b(\d+) bays?\b/) ?? 1; f.stories = first(t, /\b(\d+) (?:stor(?:y|ey|ies|eys)|floors?|levels?)\b/) ?? 1;
      f.bay_width_m = first(s, new RegExp(String.raw`\bbays?\b(?:\s+(?:of|are|is|at|width)|\s*=)?(?:\s+(?:of|is))?\s*${NUM}\s*m\b`), any(String.raw`\s*(?:wide|bays?|span)`), new RegExp(String.raw`\b(?:span(?:ning)?|width)\b(?:\s+(?:of|is))?\s*${NUM}\s*m\b`)) ?? (by ? Number(by[1]) : 6);
      f.story_height_m = first(s, new RegExp(String.raw`\b(?:stor(?:y|ey|ies|eys)|floors?|heights?)\b(?:\s+(?:heights?|of|are|is|at))*\s*${NUM}\s*m\b`), any(String.raw`\s*(?:stor(?:y|ey|ies|eys)|floors?|high|tall|height)`)) ?? (by ? Number(by[2]) : 3.5);
      f.supports = 'fixed_bases'; f.uniform_load_kN_per_m = udl(t);
      break;
    }
    case 'truss': {
      const deep = first(s, any(String.raw`\s*(?:deep|high|tall|depth|height)`), new RegExp(String.raw`\b(?:depth|height|deep)\b(?:\s+(?:of|is)|\s*=)?\s*${NUM}\s*m\b`)), rest = deep === undefined ? s : s.replace(any(String.raw`\s*(?:deep|high|tall|depth|height)`), ' ');
      f.length_m = first(rest, new RegExp(String.raw`\b(?:span(?:ning|s)?|length|long)\b(?:\s+(?:of|is|=)|\s*=)?\s*${NUM}\s*m\b`), any(String.raw`\s*(?:long|span)`), any()) ?? 12;
      f.depth_m = deep ?? Math.round(f.length_m / 8 * 100) / 100; f.panels = first(t, /\b(\d+) panels?\b/) ?? 6;
      f.truss_type = /\bpratt\b/.test(t) ? 'pratt' : /\bhowe\b/.test(t) ? 'howe' : /\bwarren\b/.test(t) ? 'warren' : 'none'; f.supports = 'pin_roller';
    }
  }
  if (f.kind !== 'truss') f.point_loads = pointLoads(t, f);
  return refineForm(f, t);
}

/** Apply a follow-up ("make it 10 m", "the right support is a roller") to the form of the current model. */
export function readChange(current: StructureForm, text: string): StructureForm {
  const t = normalize(text), next: StructureForm = JSON.parse(JSON.stringify(current)), said = kindOf(t);
  if (said !== 'not_supported' && said !== current.kind && new RegExp(said === 'simple_beam' ? 'simply|simple beam|propped' : said === 'cantilever' ? 'cantilever' : said === 'truss' ? 'truss' : said === 'frame' ? 'frame|portal' : 'continuous').test(t)) {
    // Another kind of structure: read it as a request, and keep the length and loads that the message does not mention.
    const f = readRequest(text), hasLength = /\d\s*m\b(?!\s*\/)/.test(withoutPlaces(t));
    if (!hasLength && current.length_m > 0 && f.length_m > 0) f.length_m = current.length_m;
    if (!/\bkn\b/.test(t)) { f.uniform_load_kN_per_m = current.uniform_load_kN_per_m; f.point_loads = f.kind === 'frame' ? [] : f.point_loads; }
    if (!/\b(steel|timber|wood|concrete)\b/.test(t)) f.material = current.material;
    return refineForm(guardForm(current, f, t), t);
  }
  const s = withoutPlaces(t), size = (...re: RegExp[]) => first(s.replace(new RegExp(String.raw`${NUM}\s*kn(?:\/m)?\b`, 'g'), ' '), ...re), m = new RegExp(NUM + String.raw`\s*m\b(?!\s*\/)`);
  if (current.kind === 'simple_beam' || current.kind === 'cantilever' || current.kind === 'truss') {
    const v = size(new RegExp(NUM + String.raw`\s*m\b(?!\s*\/)(?!\s*(?:deep|high|tall|wide))`)); if (v !== undefined) next.length_m = v;
  } else if (current.kind === 'continuous_beam') {
    const n = first(t, /\b(\d+) (?:equal )?spans?\b/), v = size(m); if (n) next.spans = n; if (v !== undefined) next.span_m = v;
  } else if (current.kind === 'frame') {
    const f = readRequest('frame ' + text);
    if (/\d+ bays?\b/.test(t)) next.bays = f.bays; if (/\d+ (?:stor|floors?|levels?)/.test(t)) next.stories = f.stories;
    if (/\bbays?\b|\bwide\b|\bwidth\b/.test(t) && size(m) !== undefined) next.bay_width_m = f.bay_width_m; if (/\b(?:stor|floors?|high|tall|height)/.test(t) && size(m) !== undefined) next.story_height_m = f.story_height_m;
  }
  if (current.kind === 'truss') { if (/\bpratt\b/.test(t)) next.truss_type = 'pratt'; if (/\bhowe\b/.test(t)) next.truss_type = 'howe'; if (/\bwarren\b/.test(t)) next.truss_type = 'warren'; }
  if (materialOf(t) !== 'unspecified') next.material = materialOf(t);
  if (/\bkn\/m\b/.test(t)) next.uniform_load_kN_per_m = udl(t);
  if (/\bpinned\b/.test(t) && current.kind === 'frame') next.supports = 'pinned_bases'; if (/\bfixed\b/.test(t) && current.kind === 'frame') next.supports = 'fixed_bases';
  const loads = current.kind === 'truss' ? [] : /\bkn\b(?!\s*\/)/.test(t) ? pointLoads(t, { ...next, kind: current.kind }) : [];
  if (loads.length) {
    const said = /\bat\b|\bfrom\b|@|\bmid|\bmiddle\b|\bcent(?:er|re)\b|\btip\b|\bend\b|\bthird|\bquarter|\broof\b|\btop\b|\bfloor\b/.test(t), dir = loads[0].direction, same = next.point_loads.filter(p => p.direction === dir);
    if (!/\b(add|another|also|plus|extra|second)\b/.test(t) && same.length === 1 && loads.length === 1) next.point_loads = next.point_loads.map(p => (p === same[0] ? { ...loads[0], position_m: said ? loads[0].position_m : p.position_m } : p));
    else next.point_loads = [...next.point_loads, ...loads];
  } else if (/\b(move|put|shift)\b[^.]*\bloads?\b/.test(t) && next.point_loads.length === 1) {
    const at = pointLoads(t + ' 1 kn', { ...next, kind: current.kind }); if (at.length) next.point_loads[0] = { ...next.point_loads[0], position_m: at[0].position_m };
  }
  if (current.kind === 'cantilever' && /\bdouble|half|halve|twice\b/.test(t)) next.point_loads = current.point_loads;
  if (current.kind === 'simple_beam' && /\bboth\b[^.]{0,24}\bfixed\b|\bfixed\b[^.]{0,24}\bboth\b/.test(t)) next.supports = 'fixed_fixed';
  return refineForm(carryLoads(current, applyPhrases(current, guardForm(current, completeForm(next), t), t), t), t);
}
