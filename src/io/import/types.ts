/**
 * What the import of a model passes around. A reader (dxf.ts, ifc.ts, tables.ts, bodies.ts) turns a file into a
 * `RawModel` in the unit of the file; convert.ts applies the user's choices (unit, tolerance, splitting) and gives a
 * `Converted` model in meters with its counts and everything that was assumed or left out; graph.ts makes ordinary
 * components of it. Plain data only, so that the reading can happen in a worker.
 */
import type { V3 } from '../../geom/vec';
import type { Mesh } from '../../geom/mesh';

/** A cross-section. Sizes in meters, whatever the unit of the file. `outline` is width, depth about any origin. */
export type SectionSpec =
  | { kind: 'i'; h: number; b: number; tw: number; tf: number }
  | { kind: 'rect'; b: number; h: number }
  | { kind: 'rhs'; b: number; h: number; t: number }
  | { kind: 'circle'; d: number }
  | { kind: 'tube'; d: number; t: number }
  | { kind: 'channel'; h: number; b: number; tw: number; tf: number }
  | { kind: 'angle'; h: number; b: number; t: number }
  | { kind: 'aisc'; name: string }
  /** `sym`: both axes are axes of symmetry; `size`: its sizes for a name. */
  | { kind: 'outline'; outer: number[][]; holes: number[][][]; sym?: true; size?: string };
/** A material: a preset of Nodal, or its own values in SI. `assumed` when the file did not say it clearly. */
export interface MaterialSpec { label: string; preset?: string; custom?: { E: number; nu: number; rho: number; fy: number; alpha: number }; assumed?: string }
export type Role = 'beam' | 'column' | 'brace' | 'member' | 'slab' | 'wall' | 'plate' | 'footing';
/** How a group comes onto the canvas. */
export type As = 'beam' | 'truss' | 'tension' | 'compression' | 'shell' | 'out';
export interface RawGroup {
  label: string; role: Role; as: As;
  section?: SectionSpec; sectionName?: string; material?: MaterialSpec;
  /** Shells: meters. */
  thickness?: number;
  /** Releases at the start and the end, as in End Releases ("ry rz"). */
  rel?: [string, string];
  /** Why the group is left out at first (a hidden layer, a footing). */
  off?: string;
}
/** `up`: direction of the depth of the section, when the file says it. */
export interface RawMember { a: V3; b: V3; g: number; up?: V3; name?: string }
/** A point runs c + x cos t + y sin t, t from 0 to `sweep`; p0 and p1 are its exact ends. */
export interface RawArc { c: V3; x: V3; y: V3; sweep: number; p0: V3; p1: V3; g: number }
export interface RawShell { mesh: Mesh; g: number; name?: string }
export interface RawSupport { p: V3; cond: string }
export type RawLoad =
  | { kind: 'point'; case: string; p: V3; f: V3; m: V3 }                      // N, N·m
  | { kind: 'line'; case: string; members: string[]; q: V3 }                  // N/m, global axes; `members` are names
  | { kind: 'weight'; case: string; g: V3 };                                  // weight of everything, in multiples of g
export interface Skipped { what: string; count: number; why: string }
export type Format = 'DXF' | 'IFC' | 'STL' | 'OBJ' | '3DM' | 'CSV';
export interface RawModel {
  format: Format; name: string;
  /** Meters per unit of the file; `known` when the file says it. */
  unit: { f: number; label: string; known: boolean };
  groups: RawGroup[]; members: RawMember[]; arcs: RawArc[]; shells: RawShell[];
  /** Loose geometry: closed or open surfaces, points. */
  bodies: Mesh[]; points: V3[];
  supports: RawSupport[]; loads: RawLoad[];
  /** Facts about the file, for the import window and the assistant. */
  facts: string[]; assumed: string[]; skipped: Skipped[];
  /** What the user has to know before the model is added: damage of the file, and where the model may be wrong. */
  warnings: string[];
  /** The file can be read in more than one way: nothing is added until the user has chosen one. This model is the first of them. */
  ask?: { text: string; choices: { key: string; label: string; model: RawModel }[] };
  /** An IFC file can hold the building and a structural analysis model: the other one. */
  other?: { label: string; model: RawModel }; label?: string;
}

export type Split = 'none' | 'meet' | 'cross';
/** structure = members and shells; geometry = loose curves, points and meshes; shell, solid = what a mesh becomes. */
export type Use = 'structure' | 'geometry' | 'shell' | 'solid';
export interface ImportOptions {
  /** Key of UNITS; undefined = the unit of the file. */
  unit?: string;
  /** Largest gap between ends that are taken as one point, in meters. */
  tol: number;
  split: Split;
  /** Largest turn of one straight piece of a curve, in degrees. */
  arc: number;
  /** A drawing in the plane z = 0 stands up: its y becomes the height. */
  standUp: boolean;
  /** Move a model that lies far from the origin to it. */
  toOrigin: boolean;
  supports: 'file' | 'pinned' | 'fixed';
  as: Record<number, As>;
  use: Use;
  /** Use `other` of the raw model. */
  other?: boolean;
  /** Key of the chosen reading, when the file asks (`RawModel.ask`). */
  answer?: string;
}

export interface MeshReport { faces: number; bodies: number; closed: boolean; open: number; tangled: number; flipped: number; size: V3; volume: number; area: number; /** Hollow spaces inside bodies; pairs of bodies that overlap (each counted in full in `volume`), bodies that cross themselves, faces without area that are left away; false when overlaps were not looked for. */ cavities: number; overlaps: number; selfCrossing: number; dropped: number; checked: boolean }
export interface OutMember { a: V3; b: V3; up?: V3; name?: string }
export interface OutGroup extends Omit<RawGroup, 'off'> { members: OutMember[]; mesh: Mesh | null; length: number; area: number; count: number; off?: string; index: number }
export interface Converted {
  format: Format; name: string; use: Use; unit: { f: number; label: string; known: boolean };
  groups: OutGroup[];
  bodies: Mesh[]; points: V3[]; loose: any[];
  supports: RawSupport[]; loads: RawLoad[];
  mesh: MeshReport | null;
  stats: { members: number; nodes: number; shells: number; plates: number; sections: number; length: number; shortest: number; longest: number; min: V3; max: V3; parts: number; /** Member ends that meet nothing, without the feet of columns. */ free: number; ends: number; touching: number; crossing: number; merged: number; moved: number; duplicates: number; zero: number; split: number; /** Members that lie on another one in the same line, over a part of their length. */ overlaps: number; /** Removed duplicates that had another section, material or type than the one that stays. */ unlike: number };
  facts: string[]; assumed: string[]; warnings: string[]; skipped: Skipped[];
  /** The model lies in the plane z = 0. */
  flat: boolean; shift: V3 | null;
  /** Too much for the canvas: nothing can be added until this is empty. */
  blocked: string;
  /** The open question of the file, without an answer so far or with the one that was given. */
  ask?: { text: string; choices: { key: string; label: string }[]; answer?: string };
}

/** The units a file can be in, with the usual ones first. */
export const UNITS: { key: string; f: number; label: string }[] = [
  { key: 'mm', f: 0.001, label: 'mm' }, { key: 'cm', f: 0.01, label: 'cm' }, { key: 'm', f: 1, label: 'm' }, { key: 'in', f: 0.0254, label: 'in' }, { key: 'ft', f: 0.3048, label: 'ft' },
];
export const unitOf = (key: string | undefined, raw: RawModel): { f: number; label: string; known: boolean } => { const u = UNITS.find(x => x.key === key); return u ? { f: u.f, label: u.label, known: true } : raw.unit; };

/** What Nodal takes on. Above these the file is refused with a message, so that the page does not stall. */
export const LIMITS = { bytes: 200e6, bytesPhone: 60e6, entities: 400_000, members: 10_000, shellFaces: 8_000, bodyFaces: 150_000 };
/** `readAs`: what the file really is, when it can be read as that. */
export class ImportError extends Error { constructor(m: string, readonly readAs?: Format) { super(m); } }

/** Text from a file that is shown or used as a name: one line, no control characters, not endless. */
export const clean = (s: unknown, max = 60): string => { const t = String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim(); return t.length > max ? t.slice(0, max - 1) + '…' : t; };
/** The same as an element ID: no separators that would make a list of it. */
export const idOf = (s: string): string => clean(s).replace(/[,;"<>]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Member';
export const count = (n: number, one: string, many = one + 's'): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const MANY: Record<string, string> = { 'object without a class': 'objects without a class', 'part of an element': 'parts of elements', 'pipe or duct': 'pipes or ducts', 'bolt or fastener': 'bolts or fasteners', 'weld or fastener': 'welds or fasteners', 'dimension or leader': 'dimensions or leaders', 'hatch, fill or image': 'hatches, fills or images', 'line or area support': 'line or area supports', body: 'bodies', accessory: 'accessories', 'line of text': 'lines of text', 'end of a member': 'ends of members', 'surface of a solid': 'surfaces of solids' };
/** “12 doors”: a count with the name of what was left out. */
export const countOf = (s: { count: number; what: string }): string => count(s.count, s.what, MANY[s.what] ?? (/(sh|ch|s|x)$/.test(s.what) ? s.what + 'es' : s.what + 's'));
/** Collects what was left out, by kind and reason. */
export class SkipList {
  private m = new Map<string, Skipped>();
  add(what: string, why: string, n = 1): void { const k = what + '|' + why, s = this.m.get(k); if (s) s.count += n; else this.m.set(k, { what, why, count: n }); }
  list(): Skipped[] { return [...this.m.values()].sort((a, b) => b.count - a.count); }
}
