/**
 * Follow-up messages in the basic mode. After Gemini Nano has filled the form and Nodal has built the model,
 * the user can type a correction ("the right support is a roller", "make it 10 m"). Gemini Nano gets the current
 * form and the correction and fills the whole form again; plain code then keeps every field the message does not
 * talk about (a small model sometimes changes fields it was not asked to), moves loads that sat at the tip,
 * midspan or a floor when the geometry changes, and applies the phrases in refine.ts.
 */
import { completeForm, parseForm, StructureForm, Kind } from './form';
import { refineForm, toSI, withSides, sidesSaid } from './refine';

const clone = (f: StructureForm): StructureForm => JSON.parse(JSON.stringify(f));
const show = (f: StructureForm) => JSON.stringify(f);

/** The user message for a correction. */
export function correctionPrompt(current: StructureForm, request: string): string {
  return `This is the form for the current model:\n${show(current)}\n\nThe user asks for this change: "${request}"\n\n`
    + 'Fill in the whole form again with that change made. Copy every other field exactly as it is. '
    + 'If the user asks for a different kind of structure, change "kind" and fill in the fields of that kind.';
}

/** Is this message a new structure rather than a change to the current one? */
const STRUCTURE = /\b(beams?|cantilevers?|frames?|portals?|truss(es)?|structures?|models?|bridges?|girders?|columns?)\b/;
export function isNewRequest(text: string, hasImage: boolean): boolean {
  if (hasImage) return true;
  const t = text.trim().toLowerCase();
  if (/\b(a|another|one more)\s+new\b|\bnew\s+(model|structure|beam|frame|truss|cantilever|portal)\b|^(another|one more)\b/.test(t)) return true;
  // "Make a 10 m beam …" is new; "make a roller at the right end" or "make it 10 m" is a change.
  return /^(please\s+)?(now\s+)?(make|build|create|draw|model|design|analy[sz]e)\s+(me\s+)?(a|an|another|one|the following)\b/.test(t) && STRUCTURE.test(t);
}

// Which words let a correction change which fields. A field whose words do not appear keeps its value.
const KIND_WORDS: Record<Kind, RegExp> = {
  simple_beam: /\b(simply supported|simple beam|beam on two supports|single span|just a beam|it'?s a beam|a beam\b|propped)/,
  cantilever: /\bcantilever/, continuous_beam: /\b(continuous|spans\b)/, frame: /\b(frame|portal|bays?\b|stor(y|ey|ies|eys))/,
  truss: /\b(truss|pratt|howe|warren)/, not_supported: /^$/,
};
const N = String.raw`(?:\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|single)`;
const WORD_N: Record<string, number> = { single: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const count = (x: string) => WORD_N[x] ?? Number(x);
const GROUPS: { fields: (keyof StructureForm)[]; words: RegExp }[] = [
  { fields: ['length_m'], words: /\b(span|length|long|longer|shorter)\b|\d(\.\d+)?\s*m\b(?!\s*\/)(?!\s+(wide|high|tall|deep))/ },
  { fields: ['spans', 'span_m'], words: /\bspans?\b/ },
  { fields: ['bays'], words: new RegExp(String.raw`\b${N}[\s-]*bays?\b|\bbays?\s*(count|number)|\bnumber of bays`) },
  { fields: ['bay_width_m'], words: /\b(wide|width)\b|\bbays?\b[^.]*\d\s*m\b/ },
  { fields: ['stories'], words: new RegExp(String.raw`\b${N}[\s-]*(stor(y|ey|ies|eys)|floors?|levels?)\b|\bnumber of (stories|floors)`) },
  { fields: ['story_height_m'], words: /\b(height|high|tall)\b|\b(stor(y|ey|ies|eys)|floors?)\b[^.]*\d\s*m\b/ },
  { fields: ['truss_type'], words: /\b(truss|pratt|howe|warren)\b/ },
  { fields: ['panels'], words: /\bpanels?\b/ },
  { fields: ['depth_m'], words: /\b(deep|depth)\b/ },
  { fields: ['supports'], words: /\b(supports?|supported|pins?|pinned|rollers?|fixed|fix|hinged?|clamped|bases?|restrain\w*|free)\b/ },
  { fields: ['material'], words: /\b(steel|timber|wood|wooden|glulam|concrete|material)\b/ },
  { fields: ['uniform_load_kN_per_m'], words: /\b(udl|distributed|uniform|kn\/m|weight|unloaded|line load)\b|kn\s*\/\s*m|\b(remove|delete|drop|no|without|zero|half|halve|halved|double|doubled|triple|twice|increase|decrease|reduce|raise|lower|scale)\b[^.]*\bloads?\b/ },
  { fields: ['point_loads'], words: /\b(point|concentrated|forces?|sideways|lateral|horizontal|tip|midspan|mid-span|free end|remove|delete|without|unloaded)\b|kn\b(?!\s*\/)|\b(half|halve|halved|double|doubled|triple|twice|increase|decrease|reduce|raise|lower|scale)\b[^.]*\b(point )?loads?\b/ },
];

/** Keep every field the message does not talk about, and a change of kind the message does not ask for. */
export function guardForm(current: StructureForm, next: StructureForm, request: string): StructureForm {
  const t = request.toLowerCase();
  if (next.kind !== current.kind && !KIND_WORDS[next.kind].test(t)) next = { ...next, kind: current.kind };
  const out = clone(next), cur = clone(current);
  if (next.kind !== current.kind) {
    // A new kind: its own fields come from the model, but what both kinds share and the message does not mention stays.
    const beamLike = (k: StructureForm['kind']) => k === 'simple_beam' || k === 'cantilever' || k === 'truss';
    // A new kind described with its own loads ("a 4 m cantilever with 5 kN at the end") takes only those loads.
    const ownLoads = /\bkn\b|kn\s*\/\s*m|\bloads?\b|\bkips?\b/.test(t);
    const shared: (keyof StructureForm)[] = ownLoads ? ['material'] : ['material', 'uniform_load_kN_per_m'];
    if (ownLoads && !/kn\s*\/\s*m/.test(t)) out.uniform_load_kN_per_m = 0;   // no load per meter in the message: none
    if (beamLike(next.kind) && beamLike(current.kind)) shared.push('length_m');
    for (const g of GROUPS) if (!g.words.test(t)) for (const k of g.fields) if (shared.includes(k)) (out as any)[k] = cur[k];
    return out;
  }
  for (const g of GROUPS) if (!g.words.test(t)) for (const k of g.fields) (out as any)[k] = cur[k];
  // Fields this kind does not use stay as they were, whatever the model wrote in them.
  const unused: (keyof StructureForm)[] = out.kind === 'continuous_beam' || out.kind === 'frame' ? ['length_m'] : out.kind === 'simple_beam' || out.kind === 'cantilever' ? ['span_m', 'spans'] : [];
  for (const k of unused) (out as any)[k] = cur[k];
  // A size cannot become zero: keep the old one (the small model sometimes blanks a field it did not mean to change).
  for (const k of ['length_m', 'spans', 'span_m', 'bays', 'stories', 'bay_width_m', 'story_height_m', 'panels', 'depth_m'] as const) if (!(out[k] > 0) && cur[k] > 0) (out as any)[k] = cur[k];
  return out;
}

const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.01 * Math.abs(b), 1e-6);
/** When the geometry changes, loads that sat at the tip, at midspan or at a floor move with it. */
export function carryLoads(current: StructureForm, next: StructureForm, request: string): StructureForm {
  const out = clone(next), t = request.toLowerCase();
  if (out.kind !== current.kind) return out;
  const L0 = current.length_m, L1 = out.length_m;
  if (L0 > 0 && L1 > 0 && !near(L0, L1) && !/\bat\s+\d/.test(t)) {
    for (const p of out.point_loads) if (p.direction === 'down') {
      if (near(p.position_m, L0)) p.position_m = L1;                 // at the tip or the right end
      else if (near(p.position_m, L0 / 2)) p.position_m = L1 / 2;     // at midspan
    }
  }
  const h0 = current.story_height_m, h1 = out.story_height_m;
  if (out.kind === 'frame' && h0 > 0 && h1 > 0 && !near(h0, h1)) {
    for (const p of out.point_loads) if (p.direction === 'sideways') { const k = Math.round(p.position_m / h0); if (k >= 1 && near(p.position_m, k * h0)) p.position_m = k * h1; }
  }
  if (out.kind === 'frame' && out.stories > 0 && out.story_height_m > 0) {
    const top = out.stories * out.story_height_m;
    out.point_loads = out.point_loads.filter(p => p.direction !== 'sideways' || p.position_m <= top + 1e-6);
  }
  const len = out.kind === 'continuous_beam' ? out.spans * out.span_m : out.length_m;
  if (out.kind !== 'frame' && len > 0) out.point_loads = out.point_loads.filter(p => p.direction !== 'down' || (p.position_m >= -1e-6 && p.position_m <= len + 1e-6));
  return out;
}

/** Changes that code reads from the message itself, whatever the model did with them. */
export function applyPhrases(current: StructureForm, next: StructureForm, request: string): StructureForm {
  const out = clone(next), t = request.toLowerCase(), num = (x: string) => Number(x);
  const perM = [...t.matchAll(/(\d+(?:\.\d+)?)\s*kn\s*\/\s*m\b/g)];
  if (perM.length === 1 && out.kind !== 'truss') {
    const w = num(perM[0][1]);
    out.uniform_load_kN_per_m = w;
    // A "point load" of the same size that the model added instead is dropped.
    if (!/\b(point|concentrated)\b|kn\b(?!\s*\/)/.test(t.replace(perM[0][0], ''))) out.point_loads = out.point_loads.filter(p => !(near(p.value_kN, w) && !current.point_loads.some(q => near(q.value_kN, p.value_kN) && near(q.position_m, p.position_m))));
  }
  if (/\b(remove|delete|drop|no|without|take away)\b[^.]*\bpoint loads?\b|\bno point loads?\b/.test(t)) out.point_loads = out.point_loads.filter(p => p.direction !== 'down');
  else if (/\b(remove|delete|drop|without|take away|take off)\b[^.]*\bloads?\b|\bno loads?\b/.test(t) && !/\b(point|concentrated|sideways|lateral|horizontal)\b|kn\b/.test(t)) {
    out.uniform_load_kN_per_m = 0; out.point_loads = out.point_loads.filter(p => p.direction !== 'down');   // "remove the load(s)": every vertical load
  }
  const sides = sidesSaid(t);
  if (out.kind === 'simple_beam' && current.kind === 'simple_beam' && (sides.left || sides.right)) out.supports = withSides(current.supports, t);   // the end not named keeps its support
  // "Half the load", "double the point load": the arithmetic is done here, on the current loads.
  const scale = t.match(/\b(half|halve|halved|double|doubled|twice|triple|tripled)\b[^.]*?\b(point |uniform |distributed |line |sideways |lateral |horizontal )?loads?\b/);
  if (scale && out.kind === current.kind) {
    const k = /half|halve/.test(scale[1]) ? 0.5 : /tripl/.test(scale[1]) ? 3 : 2, what = (scale[2] ?? '').trim();
    const pts = what === 'point' || (!what && !(current.uniform_load_kN_per_m > 0) && current.point_loads.some(p => p.direction === 'down'));
    const side = /sideways|lateral|horizontal/.test(what) || (!what && out.kind === 'frame' && !(current.uniform_load_kN_per_m > 0));
    out.point_loads = current.point_loads.map(p => ({ ...p, value_kN: (pts && p.direction === 'down') || (side && p.direction === 'sideways') ? p.value_kN * k : p.value_kN }));
    out.uniform_load_kN_per_m = !pts && !side ? current.uniform_load_kN_per_m * k : current.uniform_load_kN_per_m;
  }
  if (out.kind === 'truss') {
    const d = t.match(/(\d+(?:\.\d+)?)\s*m\s+(?:deep|depth|high|tall)\b|\bdepth\b[^.\d]*(\d+(?:\.\d+)?)\s*m\b/); if (d) out.depth_m = num(d[1] ?? d[2]);
    const np = t.match(/\b(\d+)\s*panels?\b/); if (np) out.panels = num(np[1]);
  }
  if (out.kind === 'continuous_beam') {
    const sp = t.match(/\bspans?\b[^.\d]*(\d+(?:\.\d+)?)\s*m\b|(\d+(?:\.\d+)?)\s*m\s+spans?\b/); if (sp) out.span_m = num(sp[1] ?? sp[2]);
    const ns = t.match(/\b(\d+)[\s-]*spans?\b(?!\s*of)/); if (ns && !/\d\s*m\s+spans?/.test(t)) out.spans = num(ns[1]);
  }
  if (/\b(remove|delete|drop|no|without)\b[^.]*\b(sideways|lateral|horizontal) (loads?|forces?)\b/.test(t)) out.point_loads = out.point_loads.filter(p => p.direction !== 'sideways');
  if (out.kind === 'frame') {
    const w = t.match(/\bbays?\b[^.\d]*(\d+(?:\.\d+)?)\s*m\b|(\d+(?:\.\d+)?)\s*m\s+(?:wide|bays?)\b/);
    if (w) out.bay_width_m = num(w[1] ?? w[2]);
    const nb = t.match(/\b(\d+|single|one|two|three|four|five|six)[\s-]*bays?\b/); if (nb) out.bays = count(nb[1]);
    const h = t.match(/\b(?:stor(?:y|ey|ies|eys)|floors?)\b[^.\d]*(\d+(?:\.\d+)?)\s*m\b|(\d+(?:\.\d+)?)\s*m\s+(?:high|tall)\b/);
    if (h) out.story_height_m = num(h[1] ?? h[2]);
    const ns = t.match(/\b(\d+|single|one|two|three|four|five|six)[\s-]*(?:stor(?:y|ey|ies|eys)|floors?)\b/); if (ns) out.stories = count(ns[1]);
  }
  return out;
}

/** The corrected form from the model's answer: parsed, completed, guarded, loads carried, phrases applied. */
export function finishCorrection(current: StructureForm, raw: string, request: string): StructureForm | null {
  const f = parseForm(raw);
  if (!f) return null;
  const r = toSI(request);
  return refineForm(carryLoads(current, applyPhrases(current, guardForm(current, completeForm(f), r), r), r), r);
}

/**
 * Changes the form cannot hold, answered at once instead of building something else: the basic mode's continuous
 * beams have equal spans, its frames equal bays, equal stories and the same support at every base.
 */
export function cannotShow(current: StructureForm, request: string): string | null {
  const t = request.toLowerCase();
  const tail = ' Choose Claude in Settings for that, or change it on the canvas.';
  if (current.kind === 'continuous_beam' && /\b(first|middle|last|end|second|third|one of the|unequal|different)\b[^.]*\bspans?\b[^.]*\b(longer|shorter|\d|different)|\bunequal spans\b/.test(t))
    return 'In the basic mode a continuous beam has equal spans, so I cannot make one span different.' + tail;
  if (current.kind === 'frame' && /\b(top|first|second|third|ground|bottom|upper|lower)\s+(floor|story|storey|level)\b[^.]*\b(tall|taller|high|higher|height|shorter|lower)\b/.test(t))
    return 'In the basic mode a frame has equal story heights, so I cannot change one story on its own.' + tail;
  if (current.kind === 'frame' && /\b(left|right|middle|first|last)\b[^.]*\b(base|column|support)s?\b[^.]*\b(fixed|pinned|pin|hinged?)\b|\b(fixed|pinned|pin|hinged?)\b[^.]*\b(left|right|middle)\s+(base|column|support)/.test(t))
    return 'In the basic mode every base of a frame has the same support, fixed or pinned, so I cannot change one base on its own.' + tail;
  if (current.kind === 'frame' && /\b(left|right|middle|first|last)\s+bay\b[^.]*\b(wide|wider|narrower|\d)/.test(t))
    return 'In the basic mode a frame has equal bays, so I cannot change one bay on its own.' + tail;
  return null;
}

