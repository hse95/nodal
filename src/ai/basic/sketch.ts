/**
 * Reading a hand sketch with the on-device model (Gemini Nano). Measured on random hand-drawn sketches
 * (tools/sketches/random-sketches.mjs), the model fills the whole form from a sketch poorly: it calls most
 * cantilevers and frames simple beams, does not convert feet and kips, and puts sideways loads at 0 m. It does
 * better on small, concrete questions about what is drawn. So a sketch is read in two short questions:
 *   1. look: what kind of drawing it is, the symbol at each end, the units, written notes;
 *   2. numbers: the numbers as written, for that kind of drawing (lengths left to right, loads and where they sit).
 * Code then does the rest: kind and supports from the symbols, unit conversion, sums of lengths, load positions.
 * The questions hold no numbers: the model copies numbers from its instructions into its answers.
 */
import { StructureForm, PointLoad, completeForm } from './form';

export type End = 'wall' | 'pin' | 'roller' | 'free';
export interface Look {
  structure: 'beam' | 'frame' | 'truss';
  /** The symbol at each end of a beam, and the supports between them. */
  left_end?: End; right_end?: End; middle_supports?: number;
  /** Tried instead (fifth try): which ends are walls, which end is free, how many triangles. The model did worse. */
  walls?: 'none' | 'left end' | 'right end' | 'both ends'; free_end?: 'none' | 'left end' | 'right end'; triangles?: number;
  base: 'fixed' | 'pinned';
  units: 'm and kN' | 'ft and kips';
  material: 'steel' | 'concrete' | 'timber' | 'unspecified';
}
export interface BeamNumbers { lengths: number[]; total: number; uniform_load: number; point_loads: number[] }
export interface FrameNumbers { columns?: number; bay_widths: number[]; total_width?: number; floors?: number; story_heights: number[]; uniform_load: number; sideways_loads: ({ value: number; level?: number } | number)[] }
export interface TrussNumbers { lengths: number[]; total: number; depth: number; verticals: boolean; diagonals: 'zigzag' | 'down to the middle' | 'up to the middle'; written_name: 'Pratt' | 'Howe' | 'Warren' | 'none'; panels: number; point_loads: number[] }

const ENDS = ['wall', 'pin', 'roller', 'free'];
// maxItems: without it the model sometimes repeats a number (or 0) dozens of times.
const nums = { type: 'array', items: { type: 'number' }, maxItems: 8 };

export const LOOK_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    structure: { type: 'string', enum: ['beam', 'frame', 'truss'] },
    left_end: { type: 'string', enum: ENDS }, right_end: { type: 'string', enum: ENDS },
    middle_supports: { type: 'integer' },
    base: { type: 'string', enum: ['fixed', 'pinned'] },
    units: { type: 'string', enum: ['m and kN', 'ft and kips'] },
    material: { type: 'string', enum: ['steel', 'concrete', 'timber', 'unspecified'] },
  },
  required: ['structure', 'left_end', 'right_end', 'middle_supports', 'base', 'units', 'material'],
} as const;

export const LOOK_PROMPT = `Look at this hand sketch of a structure and answer what is drawn.
structure: "truss" if it is made of triangles of bars with diagonal members. "frame" if vertical columns stand on the ground with horizontal beams joining them, like a building. "beam" if it is one horizontal beam on supports or built into a wall.
left_end and right_end, for a beam: the symbol at that end of the beam. "wall": a vertical line with short slanted hatch strokes that the beam is built into. "pin": a triangle. "roller": a triangle standing on small circles. "free": no symbol, the beam just ends.
middle_supports: how many supports (triangles) are under the beam between its two ends. 0 if none.
base, for a frame: "pinned" if the columns stand on triangles, "fixed" if they stand on hatched lines without triangles.
units: "ft and kips" if the numbers are written with ft, ', k, kip or k/ft. Otherwise "m and kN".
material: steel if steel or a steel section (like W-section) is written, concrete, or timber if timber or wood is written. Otherwise unspecified.`;

export const BEAM_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: { total: { type: 'number' }, lengths: nums, uniform_load: { type: 'number' }, point_loads: nums },
  required: ['total', 'lengths', 'uniform_load', 'point_loads'],
} as const;
export const BEAM_PROMPT = `Read the numbers written on this hand sketch of a beam. Write each number as it is written, without units.
total: the overall length of the beam if it is written as one number (like "L = ...", "span ...", a single dimension under the whole beam, or a longer dimension line under the others). Otherwise 0.
lengths: the pieces of the dimension line under the beam, between its tick marks, from left to right, each once. If it is written like "n @ a = total", write a, n times.
uniform_load: the value of a load spread along the beam, drawn as a row of small arrows (w = ..., q = ..., per m or per ft). 0 if there is none.
point_loads: the values of the single arrows that each have their own force (P = ..., a value in kN or kips), from left to right.`;

export const FRAME_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: { columns: { type: 'integer' }, bay_widths: nums, total_width: { type: 'number' }, floors: { type: 'integer' }, story_heights: nums, uniform_load: { type: 'number' }, sideways_loads: { type: 'array', maxItems: 6, items: { type: 'object', additionalProperties: false, properties: { value: { type: 'number' }, level: { type: 'integer' } }, required: ['value', 'level'] } } },
  required: ['columns', 'bay_widths', 'total_width', 'floors', 'story_heights', 'uniform_load', 'sideways_loads'],
} as const;
export const FRAME_PROMPT = `Read the numbers written on this hand sketch of a frame. Write each number as it is written, without units.
columns: how many columns stand on the ground.
bay_widths: the widths written along the bottom, one for each space between two columns, from left to right. If it is written like "n @ a = total", write a, n times.
total_width: the overall width, if it is written as a total (like the total in "n @ a = total"). Otherwise 0.
floors: how many levels of horizontal beams there are above the ground.
story_heights: the heights written along the side, one for each story, from the bottom up.
uniform_load: the value of the load spread along the beams, drawn as rows of small arrows (w = ..., q = ..., per m or per ft). 0 if there is none.
sideways_loads: one entry for each horizontal arrow with a force, from the top down. value: its number. level: the floor it points at.`;

export const TRUSS_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    total: { type: 'number' }, lengths: nums, depth: { type: 'number' }, verticals: { type: 'boolean' },
    diagonals: { type: 'string', enum: ['zigzag', 'down to the middle', 'up to the middle'] },
    written_name: { type: 'string', enum: ['Pratt', 'Howe', 'Warren', 'none'] },
    panels: { type: 'integer' }, point_loads: nums,
  },
  required: ['total', 'lengths', 'depth', 'verticals', 'diagonals', 'written_name', 'panels', 'point_loads'],
} as const;
export const TRUSS_PROMPT = `Read this hand sketch of a truss. Write each number as it is written, without units.
total: the overall span if it is written as one number (like "L = ..." or a single dimension under the whole truss). Otherwise 0.
lengths: the pieces of the dimension line under the truss, between its tick marks, from left to right, each once. If it is written like "n @ a = total", write a, n times.
depth: the height of the truss, written beside a vertical dimension line at the side (like "h = ...", "d = ..." or a number alone).
verticals: true if there are vertical bars inside the truss.
diagonals: "zigzag" if the diagonal bars go up and down in turn, making V shapes. "down to the middle" if the diagonals slope down toward the middle of the truss. "up to the middle" if they slope up toward the middle.
written_name: the name of the truss if it is written (Pratt, Howe or Warren). Otherwise none.
panels: the number of pieces the bottom chord is divided into by its joints.
point_loads: the values of the arrows with a force, from left to right.`;

// ---- from the answers to the form ------------------------------------------------------------------------
const FT = 0.3048, KIP = 4.44822, KIP_FT = 14.5939;
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const pos = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0);
const list = (a: unknown) => (Array.isArray(a) ? a.map(pos).filter(x => x > 0) : []);
const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);
const close = (a: number, b: number) => Math.abs(a - b) <= 0.02 * Math.max(a, b);
const total0 = (n: { total?: unknown }) => pos(n.total);

/** The lengths left to right and the overall length, tidied: a total copied in as the last length is dropped. */
export function lengthsOf(lengths0: unknown, total0: unknown): { lengths: number[]; L: number } {
  let lengths = list(lengths0); const total = pos(total0);
  if (lengths.length >= 3 && close(lengths[lengths.length - 1], sum(lengths.slice(0, -1)))) lengths = lengths.slice(0, -1);
  // The total copied in twice, or every piece written twice ([2, 2] for one 2 m dimension).
  const half = lengths.length / 2;
  if (total > 0 && lengths.length % 2 === 0 && close(sum(lengths), 2 * total) && lengths.slice(0, half).every((x, i) => x === lengths[half + i])) lengths = lengths.slice(0, half);
  if (total > 0 && lengths.length === 2 && lengths.every(x => close(x, total))) lengths = [total];
  // Two or more pieces are what is drawn under the beam; a total the model gives besides them is sometimes made up.
  // But equal pieces that do not add up to the total are one number repeated ([10, 10, 10] for "L = 3 m").
  const repeated = lengths.length >= 3 && total > 0 && !close(sum(lengths), total) && lengths.every(x => close(x, lengths[0]));
  if (repeated) lengths = [total];
  const L = lengths.length >= 2 ? sum(lengths) : total > 0 ? total : sum(lengths);
  if (!lengths.length && L > 0) lengths = [L];
  return { lengths, L };
}
/**
 * Where the point loads sit. In a hand sketch a point load is drawn at a tick mark of the dimension line (that is
 * what the marks are for), so the loads, read left to right, go to the marks inside the beam in order; a single load
 * with several marks goes to the middle one. Loads beyond the marks go to the free end of a cantilever, or midspan.
 * The model cannot say where an arrow is reliably (asked to count pieces or copy the piece's number, it answers 0).
 */
export function placeLoads(n: number, lengths: number[], L: number, free: 'left' | 'right' | null): number[] {
  const ticks: number[] = []; let x = 0;
  for (const l of lengths.slice(0, -1)) { x += l; if (x > 1e-9 && x < L - 1e-9) ticks.push(x); }
  if (n <= ticks.length) return n === 1 ? [ticks[Math.floor((ticks.length - 1) / 2)]] : ticks.slice(0, n);
  const out = [...ticks], rest = free === 'right' ? L : free === 'left' ? 0 : L / 2;
  while (out.length < n) out.push(rest);
  return out;
}

/** The ends of a beam, from either form of the look answer. */
export function endsOf(look: Look): { wallL: boolean; wallR: boolean; freeL: boolean; freeR: boolean; triangles: number } {
  if (look.walls !== undefined) {
    const w = look.walls, f = look.free_end;
    return { wallL: w === 'left end' || w === 'both ends', wallR: w === 'right end' || w === 'both ends', freeL: f === 'left end', freeR: f === 'right end', triangles: Math.round(pos(look.triangles)) };
  }
  const tri = (e?: End) => (e === 'pin' || e === 'roller' ? 1 : 0);
  return { wallL: look.left_end === 'wall', wallR: look.right_end === 'wall', freeL: look.left_end === 'free', freeR: look.right_end === 'free', triangles: tri(look.left_end) + tri(look.right_end) + Math.round(pos(look.middle_supports)) };
}

function beamKind(look: Look): { kind: StructureForm['kind']; supports: StructureForm['supports']; fixedRight: boolean } {
  const { wallL, wallR, freeL, freeR, triangles } = endsOf(look);
  if (triangles >= 3 && !wallL && !wallR) return { kind: 'continuous_beam', supports: 'other', fixedRight: false };
  // A beam with a free end is a cantilever (a pin with a free end would be a mechanism): fixed at the other end.
  if (freeL !== freeR) return { kind: 'cantilever', supports: 'fixed_free', fixedRight: wallR && !wallL ? true : wallL && !wallR ? false : freeL };
  if (wallL && wallR) return { kind: 'simple_beam', supports: 'fixed_fixed', fixedRight: false };
  if (wallL || wallR) return { kind: 'simple_beam', supports: wallR && !wallL ? 'pinned_fixed' : 'fixed_pinned', fixedRight: false };
  // Two pins: the model rarely sees a roller's small circles, and a pin and a roller is the usual simple beam.
  return { kind: 'simple_beam', supports: 'pin_roller', fixedRight: false };
}

/** The form for a sketch, from the two answers. */
export function sketchToForm(look: Look, numbers: BeamNumbers | FrameNumbers | TrussNumbers): StructureForm {
  const us = look.units === 'ft and kips';
  const len = (x: number) => r3(us ? x * FT : x), force = (x: number) => r3(us ? x * KIP : x), line = (x: number) => r3(us ? x * KIP_FT : x);
  const loadsAt = (values: number[], at: number[]): PointLoad[] => values.map((v, i) => ({ value_kN: force(v), position_m: len(at[i]), direction: 'down' as const }));
  const material = look.material ?? 'unspecified';
  if (look.structure === 'frame') {
    const n = numbers as FrameNumbers;
    const bays = list(n.bay_widths), heights = list(n.story_heights), width = bays.length ? sum(bays) / bays.length : 0, totalW = pos(n.total_width);
    // The bays. A total width the model read by itself (not the sum of the widths it listed) divided by the width;
    // else the columns it counts, less one (it writes a single width several times, [6, 6] for one 6 m bay, so the
    // widths listed are a worse count); else the widths listed.
    const cols = Math.round(pos(n.columns)), own = totalW > 0 && width > 0 && !close(totalW, sum(bays));
    const nb = own && Math.round(totalW / width) >= 1 ? Math.round(totalW / width) : cols >= 2 ? cols - 1 : bays.length;
    const stories = Math.max(1, Math.round(pos(n.floors)) || heights.length), h = len(heights.length ? sum(heights) / heights.length : 0);
    // Sideways loads: the model lists them from the top down, but the floors it gives are wrong (always 1, or counted
    // from the top): the first load goes to the top floor, the next one floor down, and so on.
    // (The model's floor numbers are ignored: always 1, or counted from the top.)
    // When there are none, the model sometimes counts instead: values 1, 2, 3 at floors 1, 2, 3. Those are dropped.
    const raw = Array.isArray(n.sideways_loads) ? n.sideways_loads : [];
    const counting = raw.length >= 2 && raw.every(p => typeof p === 'object' && p && p.value === p.level);
    const side = counting ? [] : list(raw.map(p => typeof p === 'number' ? p : p?.value));
    const loads: PointLoad[] = side.map((v, i) => ({ value_kN: force(v), position_m: r3(h * Math.max(1, stories - i)), direction: 'sideways' as const }));
    return completeForm({
      kind: 'frame', bays: Math.max(1, nb), bay_width_m: len(own ? totalW / Math.max(1, nb) : width), stories, story_height_m: h,
      // The model answers "pinned" for most bases; a hatched line it reads as a wall at either end means fixed.
      supports: look.base === 'fixed' || endsOf(look).wallL || endsOf(look).wallR ? 'fixed_bases' : 'pinned_bases', material,
      uniform_load_kN_per_m: line(pos(n.uniform_load)), point_loads: loads,
    });
  }
  if (look.structure === 'truss') {
    const n = numbers as TrussNumbers;
    const { lengths, L } = lengthsOf(n.lengths, n.total);
    // Equal pieces that add up to the span are the panels (the model repeats a piece without end otherwise).
    const equal = lengths.length >= 3 && lengths.every(x => close(x, lengths[0])) && (total0(n) === 0 || close(sum(lengths), total0(n)));
    const type = n.written_name && n.written_name !== 'none' ? n.written_name.toLowerCase() as 'pratt' | 'howe' | 'warren'
      : !n.verticals || n.diagonals === 'zigzag' ? 'warren' : n.diagonals === 'up to the middle' ? 'howe' : 'pratt';
    return completeForm({
      kind: 'truss', length_m: len(total0(n) > 0 ? total0(n) : L), depth_m: len(pos(n.depth)), panels: equal ? lengths.length : Math.round(pos(n.panels)), truss_type: type, supports: 'pin_roller', material,
      point_loads: loadsAt(list(n.point_loads), placeLoads(list(n.point_loads).length, lengths, L, null)),
    });
  }
  const n = numbers as BeamNumbers;
  const { lengths, L } = lengthsOf(n.lengths, n.total);
  const { kind, supports, fixedRight } = beamKind(look);
  const w = line(pos(n.uniform_load));
  const values = list(n.point_loads);
  const at = placeLoads(values.length, lengths, L, kind === 'cantilever' ? (fixedRight ? 'left' : 'right') : null);
  const loads = loadsAt(values, at.map(x => fixedRight ? L - x : x));
  if (kind === 'continuous_beam') {
    // Equal pieces ("3 @ 15 = 45") are the spans; else one more than the supports between the ends.
    const equal = lengths.length >= 2 && lengths.length <= 8 && lengths.every(x => close(x, lengths[0]));
    const spans = equal ? lengths.length : Math.max(2, endsOf(look).triangles - 1);
    return completeForm({ kind, spans, span_m: len(L / spans), supports, material, uniform_load_kN_per_m: w, point_loads: loads });
  }
  return completeForm({ kind, length_m: len(L), supports, material, uniform_load_kN_per_m: w, point_loads: loads });
}

/** The second question for the kind of drawing. */
export function numbersQuestion(look: Look): { prompt: string; schema: object } {
  return look.structure === 'frame' ? { prompt: FRAME_PROMPT, schema: FRAME_SCHEMA } : look.structure === 'truss' ? { prompt: TRUSS_PROMPT, schema: TRUSS_SCHEMA } : { prompt: BEAM_PROMPT, schema: BEAM_SCHEMA };
}

export function parseJSON<T>(raw: string): T | null {
  try { const v = JSON.parse(raw); return v && typeof v === 'object' ? v as T : null; } catch { return null; }
}

/**
 * Read a sketch with two questions. ask(prompt, schema) asks the model one question about the image and returns
 * its raw answer (the caller owns the session and the image). Returns null when an answer is not valid JSON.
 */
export async function readSketch(ask: (prompt: string, schema: object) => Promise<string>, prompts?: Partial<Record<'look' | 'beam' | 'frame' | 'truss', string>>): Promise<{ form: StructureForm; look: Look; numbers: unknown } | null> {
  const look = parseJSON<Look>(await ask(prompts?.look ?? LOOK_PROMPT, LOOK_SCHEMA));
  if (!look) return null;
  const q = numbersQuestion(look);
  const p = prompts?.[look.structure === 'frame' ? 'frame' : look.structure === 'truss' ? 'truss' : 'beam'] ?? q.prompt;
  const numbers = parseJSON<BeamNumbers>(await ask(p, q.schema));
  if (!numbers) return null;
  return { form: sketchToForm(look, numbers), look, numbers };
}
