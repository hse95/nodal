/**
 * Builds Three.js objects from graph outputs: plain geometry, structural
 * models, and analysis results (deformed shape, diagrams, contours, reactions).
 * Everything is drawn in model units (m or ft); solver data is converted here.
 */
import { pieceAt } from '../fe/refine';
import * as THREE from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { V3, v, add, dot, sub, mul, isV3, isPlane, unit, cross, len } from '../geom/vec';
import { influenceBands, InfluenceBand } from '../fe/influence';
import * as cv from '../geom/curve';
import * as sf from '../geom/surface';
import * as ms from '../geom/mesh';
import { FEModel, SolidPart, BeamPart, LinkLaw, Section, SectionShape, buildModel, holesOf, nodeXYZ, nodeCount, beamEnds, memberAxes } from '../fe/model';
import { floorOutlines } from '../fe/mass';
import { gaussLobatto } from '../fe/fiber';
import type { FEResult, CaseResult } from '../fe/system';
import * as post from '../fe/post';
import { outerFacesOf, facePieces, faceCorners, solidFaces, solidSlots, solidNodalValues, SOLID_QUANTITIES, EXTRA_QUANTITIES, quantityName, SolidQuantity } from '../fe/solid';
import { cutSolids, solidError } from '../fe/solid-post';
import { stageView } from '../fe/staged';
import { rampColor } from '../components/geometry';
import { UnitSystem } from '../fe/units';
import { fmtNum } from '../core/graph';
import { drawBuckled, drawTwist } from './scene-stability';

/** A text label in the 3D view. `pri` decides which label stays when two would overlap (higher wins). */
export interface Label { p: THREE.Vector3; text: string; cls: string; size?: number; pri: number; /** World direction in which the label is pushed away from its point (default: straight up on screen). */ off?: THREE.Vector3 }
export interface Legend { title: string; min: number; max: number; unit: string }
export interface ViewOptions { caseIndex: number; scale: number; deformed: boolean; undeformed: boolean; diagram: string; contour: string; layer: 'top' | 'mid' | 'bottom'; reactions: boolean; loads: boolean; supports: boolean; utilization: boolean; mode: number; animate: boolean; values: boolean; sections: boolean; localAxes: boolean; principal: boolean; nodes?: boolean }
/** Vertex buffers that move with the animation factor: position = base + factor * delta. */
/** Nodal offsets of the drawn shape (model units, scaled), and of every frame when a time history is played. */
type Caps = Map<SectionShape, number[][]>;
interface Mover { U: (n: number) => V3; frames: ((n: number) => V3)[] | null }
interface Morph { array: Float32Array; touch: () => void; base: Float32Array; delta: Float32Array }

const C = { ink: 0x2b3440, beam: 0x2f3b4a, truss: 0x2f6fd6, cable: 0x8a5a2b, shell: 0xb9c2cc, solid: 0xbfc4c9, support: 0x2a9d8f, load: 0xd9730d, react: 0x7b2cbf, hi: 0x19c37d, pos: 0x2f6fd6, neg: 0xd1495b, ghost: 0x9aa4b1, spring: 0x0e7c86, mass: 0x5b3e96 };
const DIAGRAM_INDEX: Record<string, number> = { N: 0, Vy: 1, Vz: 2, T: 3, My: 4, Mz: 5 };

/** Line segments (pairs of points, flattened) of a zigzag spring symbol from a to b. */
function zigzag(a: V3, b: V3): number[] {
  const d = sub(b, a), L = len(d); if (!(L > 0)) return [];
  const t = mul(d, 1 / L), ref = Math.abs(t.z) < 0.9 ? v(0, 0, 1) : v(1, 0, 0), n = unit(cross(t, ref)), amp = 0.12 * L, k = 8;
  const pts: V3[] = [a, add(a, mul(d, 0.15))];
  for (let i = 0; i < k; i++) pts.push(add(add(a, mul(d, 0.15 + 0.7 * (i + 0.5) / k)), mul(n, i % 2 ? -amp : amp)));
  pts.push(add(a, mul(d, 0.85)), b);
  const out: number[] = [];
  for (let i = 0; i + 1 < pts.length; i++) out.push(pts[i].x, pts[i].y, pts[i].z, pts[i + 1].x, pts[i + 1].y, pts[i + 1].z);
  return out;
}

/** Line segments of a link symbol from a to b: dashpot (damper), layered block (isolator), two plates (gap, hook), otherwise a spring with end plates. */
function linkSymbol(a: V3, b: V3, laws: (LinkLaw | null)[]): number[] {
  const d = sub(b, a), L = len(d); if (!(L > 0)) return [];
  const t = mul(d, 1 / L), ref = Math.abs(t.z) < 0.9 ? v(0, 0, 1) : v(1, 0, 0), n = unit(cross(t, ref)), has = (...k: string[]) => laws.some(l => l && k.includes(l.t)), out: number[] = [];
  const at = (x: number, y: number) => add(add(a, mul(d, x)), mul(n, y * L)), seg = (x0: number, y0: number, x1: number, y1: number) => { const p = at(x0, y0), q = at(x1, y1); out.push(p.x, p.y, p.z, q.x, q.y, q.z); };
  if (has('damper')) { const h = 0.06; seg(0, 0, 0.35, 0); seg(0.35, -h, 0.35, h); seg(0.35, h, 0.65, h); seg(0.35, -h, 0.65, -h); seg(0.5, -0.8 * h, 0.5, 0.8 * h); seg(0.5, 0, 1, 0); }
  else if (has('boucwen', 'friction')) { const w = 0.6; for (const x of has('friction') ? [0, 0.4, 0.6, 1] : [0, 0.2, 0.4, 0.6, 0.8, 1]) seg(x, -w, x, w); seg(0, -w, 1, -w); seg(0, w, 1, w); if (has('friction')) seg(0.4, -w, 0.6, w); }
  else if (has('gap', 'hook')) { const h = 0.08; seg(0, 0, 0.42, 0); seg(0.42, -h, 0.42, h); seg(0.58, -h, 0.58, h); seg(0.58, 0, 1, 0); }
  else { const h = 0.08; seg(0, -h, 0, h); seg(1, -h, 1, h); out.push(...zigzag(a, b)); }
  return out;
}

let disc: THREE.Texture | null = null;
/** A small round sprite so that points are drawn as dots instead of squares. */
function discTexture(): THREE.Texture {
  if (disc) return disc;
  const n = 32, data = new Uint8Array(4 * n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const d = Math.hypot(x - 15.5, y - 15.5), k = 4 * (y * n + x); data[k] = data[k + 1] = data[k + 2] = 255; data[k + 3] = Math.round(255 * Math.min(1, Math.max(0, 14.5 - d))); }
  disc = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  disc.magFilter = disc.minFilter = THREE.LinearFilter; disc.needsUpdate = true;
  return disc;
}

/**
 * Collects triangles with a color per vertex, so that many small solids (member sections, support
 * symbols, arrow heads) become one mesh and one draw call. `owner` records, per triangle, which
 * structural element it belongs to, for picking.
 */
export class Batch {
  pos: number[] = []; col: number[] = []; idx: number[] = []; owner: number[] = [];
  private c = new THREE.Color();
  get empty(): boolean { return !this.idx.length; }
  color(hex: number | string | THREE.Color): this { this.c.set(hex as any); return this; }
  vert(p: V3): number { this.pos.push(p.x, p.y, p.z); this.col.push(this.c.r, this.c.g, this.c.b); return this.pos.length / 3 - 1; }
  tri(a: number, b: number, c: number, owner = -1): void { this.idx.push(a, b, c); this.owner.push(owner); }
  quad(a: number, b: number, c: number, d: number, owner = -1): void { this.tri(a, b, c, owner); this.tri(a, c, d, owner); }
  /** Box from its center and three half-edge vectors. */
  box(c: V3, x: V3, y: V3, z: V3): void {
    const q: number[] = [];
    for (const sz of [-1, 1]) for (const sy of [-1, 1]) for (const sx of [-1, 1]) q.push(this.vert(add(c, add(mul(x, sx), add(mul(y, sy), mul(z, sz))))));
    for (const [a, b, d, e] of [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]]) this.quad(q[a], q[b], q[d], q[e]);
  }
  /** Cone (or pyramid when n = 4): apex, center of the base, and two radius vectors of the base. */
  cone(apex: V3, base: V3, u: V3, w: V3, n = 10): void {
    const a = this.vert(apex), c0 = this.vert(base), ring: number[] = [];
    for (let i = 0; i < n; i++) { const t = 2 * Math.PI * (i + (n === 4 ? 0.5 : 0)) / n; ring.push(this.vert(add(base, add(mul(u, Math.cos(t)), mul(w, Math.sin(t)))))); }
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; this.tri(a, ring[i], ring[j]); this.tri(c0, ring[j], ring[i]); }
  }
  /** Cylinder between two points, with two radius vectors perpendicular to its axis. */
  cylinder(a: V3, b: V3, u: V3, w: V3, n = 12): void {
    const ra: number[] = [], rb: number[] = [], ca = this.vert(a), cb = this.vert(b);
    for (let i = 0; i < n; i++) { const t = 2 * Math.PI * i / n, r = add(mul(u, Math.cos(t)), mul(w, Math.sin(t))); ra.push(this.vert(add(a, r))); rb.push(this.vert(add(b, r))); }
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; this.quad(ra[i], ra[j], rb[j], rb[i]); this.tri(ca, ra[j], ra[i]); this.tri(cb, rb[i], rb[j]); }
  }
  build(opt: { opacity?: number; metalness?: number; roughness?: number } = {}): THREE.Mesh {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    const opacity = opt.opacity ?? 1;
    const o = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide, roughness: opt.roughness ?? 0.62, metalness: opt.metalness ?? 0.12, transparent: opacity < 1, opacity, depthWrite: opacity >= 1 }));
    o.castShadow = opacity >= 1;
    return o;
  }
}

/**
 * A plausible surface for a material, judged by its density and stiffness: color, and how metallic and
 * how rough it looks under the lighting (steel is semi-gloss, concrete matte, timber satin).
 */
export interface Look { color: number; metalness: number; roughness: number; kind: 'steel' | 'aluminum' | 'concrete' | 'timber' | 'other' }
export function materialLook(mat: { rho: number; E: number } | undefined): Look {
  if (!mat) return { color: 0x8b98ab, metalness: 0.2, roughness: 0.6, kind: 'other' };
  if (mat.rho > 7000) return { color: 0x8e9db3, metalness: 0.55, roughness: 0.42, kind: 'steel' };
  if (mat.rho > 2600 && mat.E > 5e10) return { color: 0xc9ced6, metalness: 0.7, roughness: 0.34, kind: 'aluminum' };
  if (mat.rho > 1500) return { color: 0xbdb9b0, metalness: 0, roughness: 0.92, kind: 'concrete' };
  if (mat.rho > 0) return { color: 0xb98d5a, metalness: 0, roughness: 0.68, kind: 'timber' };
  return { color: 0x8b98ab, metalness: 0.2, roughness: 0.6, kind: 'other' };
}
const materialColor = (mat: { rho: number; E: number } | undefined): number => materialLook(mat).color;

export class SceneBuilder {
  group = new THREE.Group();
  labels: Label[] = [];
  legend: Legend | null = null;
  morphs: Morph[] = [];
  animated = false;
  /** Pushover and large-displacement results animate from the undeformed state to the chosen step (0 → 1) instead of oscillating. */
  ramp = false;
  /** Time history frames: deflected-line offsets for each stored frame, played by the animation. */
  frameDeltas: Float32Array[] | null = null;
  private frameMorph: Morph | null = null;
  /** Solid members and devices that move with the structure: `at(k)` gives the offsets of their vertices in frame k. */
  private frameParts: { mo: Morph; at: (k: number) => Float32Array }[] = [];
  private frameTotal = 0;
  frameNames: string[] = [];
  /** Show frame k of a time history (positions = base + frame offsets). */
  setFrame(k: number): void { if (this.stageGroups.length) { this.stageGroups.forEach((g, i) => { g.visible = i === k; }); return; } for (const q of this.frameParts) { const d = q.at(k), a = q.mo.array; for (let i = 0; i < a.length; i++) a[i] = q.mo.base[i] + d[i]; q.mo.touch(); } const mo = this.frameMorph, fr = this.frameDeltas?.[k]; if (!mo || !fr) return; const a = mo.array; for (let i = 0; i < a.length; i++) a[i] = mo.base[i] + fr[i]; mo.touch(); }
  /** Hinge markers of a pushover step, shown during the ramp once the deformation passes the step where each formed. */
  private hingeObjs: { obj: THREE.Object3D; at: number }[] = [];
  /** Objects that can be clicked, with the element index per primitive. */
  pickables: THREE.Object3D[] = [];
  info: string[] = [];
  /** The different cross-sections of the members drawn, by name, for the pictures beside the model. */
  readonly sections = new Map<string, Section>();
  private seen(m: FEModel): void { for (const b of m.beams) { const s = m.sections[b.sec]; if (b.type !== 'cable' && s.shape?.outer.length) this.sections.set(s.name, s); } }
  /** All members lie on one line (a beam); `wideBeam`: and their section is wider than deep, so a view from the front hides its shape. */
  oneLine = false;
  wideBeam = false;
  beamDir = 0;
  private lone(m: FEModel): void {
    if (!m.beams.length || m.shells.length || m.solids?.length) return;
    const p = nodeXYZ(m, m.beams[0].n[0]), d = unit(sub(nodeXYZ(m, m.beams[0].n[1]), p)), on = (n: number) => { const q = sub(nodeXYZ(m, n), p), t = q.x * d.x + q.y * d.y + q.z * d.z; return len(sub(q, mul(d, t))) < 1e-6 * (1 + Math.abs(t)); };
    this.oneLine = m.beams.every(b => on(b.n[0]) && on(b.n[1]));
    this.beamDir = Math.atan2(d.y, d.x); this.wideBeam = this.oneLine && Math.abs(d.z) < 0.5 && m.beams.every(b => { const s = m.sections[b.sec]; return !!s.shape && !s.shape.standIn && s.shape.outer.length > 4 && s.cy > s.cz * 1.05; });
  }
  /** A tendon as an orange line that stays visible inside the concrete. */
  tendon(c: cv.Curve): void { const p = cv.curveToPoints(c, 2), seg: number[] = []; for (let i = 0; i + 1 < p.length; i++) seg.push(p[i].x, p[i].y, p[i].z, p[i + 1].x, p[i + 1].y, p[i + 1].z); if (seg.length) this.fat(seg, { color: 0xe07b1f, width: 2.6, overlay: true }).name = 'tendon'; }
  private box = new THREE.Box3();
  private labelKeys = new Set<string>();
  /** `solid` = draw members with their cross-sections as solids (the realistic display); false = lines only. */
  constructor(private u: UnitSystem, private dark: boolean, private solid = true) {}
  /** Support symbols and arrow heads of everything drawn; built into one mesh by finish(). */
  private heads = new Batch(); private glyphs = new Batch();
  /** How far each support symbol reaches from its node, per global direction (-X, +X, -Y, +Y, -Z, +Z), so that reactions are drawn clear of it. */
  private reach = new Map<number, number[]>();
  private shafts = new Map<number, number[]>();
  /** Solid elements that are not in a model yet: drawn together, so that only their outer surface shows. */
  private looseSolids: SolidPart[] = []; private looseHi = false; private looseBeams: BeamPart[] = [];
  /** Call once after the last draw: builds the batched symbols. */
  finish(): void {
    if (this.looseBeams.length) { const list = this.looseBeams; this.looseBeams = []; if (list.length <= 1500) this.sectionSolids(buildModel(list, [], []), this.looseHi, ''); this.skin = false; }
    if (this.looseSolids.length) { const list = this.looseSolids; this.looseSolids = []; try { this.solids(buildModel(list, [], []), '', { hi: this.looseHi }); } catch (e) { this.info.push((e as Error).message); } }
    for (const [color, seg] of this.shafts) { const g = new LineSegmentsGeometry(); g.setPositions(seg); this.group.add(new LineSegments2(g, new LineMaterial({ color, linewidth: 1.7 }))); }
    this.shafts.clear();
    if (!this.glyphs.empty) { const o = this.glyphs.build({ roughness: 0.85, metalness: 0 }); o.userData.shaded = true; o.name = 'supports'; this.group.add(o); this.glyphs = new Batch(); }
    // Arrowheads are annotation, not structure: they stay out of renders and glTF exports.
    if (!this.heads.empty) { const o = this.heads.build(); o.userData.shaded = true; o.userData.annotation = true; o.castShadow = false; this.group.add(o); this.heads = new Batch(); }
  }

  /** Bounds of the geometry and structure only, without arrows, support symbols, diagrams and other annotation. */
  private core = new THREE.Box3();
  private decor = 0;
  /** Points of everything drawn (up to a limit), used to zoom to fit more tightly than the bounding box allows. */
  cloud: number[] = [];
  private track(p: V3): void { const q = new THREE.Vector3(p.x, p.y, p.z); this.box.expandByPoint(q); if (!this.decor) this.core.expandByPoint(q); if (this.cloud.length < 90000) this.cloud.push(p.x, p.y, p.z); }
  /** Run a drawing step whose output is annotation (it widens the view bounds but not the core bounds). */
  private annotate(fn: () => void): void { this.decor++; try { fn(); } finally { this.decor--; } }
  coreBounds(): THREE.Box3 { return this.core.clone(); }
  get size(): number { return this.box.isEmpty() ? 10 : Math.max(this.box.getSize(new THREE.Vector3()).length(), 1e-6); }

  // ---- primitives -------------------------------------------------------------
  points(pts: V3[], color: number | string, size = 6): THREE.Points {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts.flatMap(p => [p.x, p.y, p.z]), 3));
    const o = new THREE.Points(g, new THREE.PointsMaterial({ color, size, sizeAttenuation: false, map: discTexture(), alphaTest: 0.5, transparent: true }));
    pts.forEach(p => this.track(p)); this.group.add(o);
    return o;
  }
  lines(segs: number[], color: number | string, opacity = 1): THREE.LineSegments {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(segs, 3));
    const o = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity }));
    for (let i = 0; i < segs.length; i += 3) this.track(v(segs[i], segs[i + 1], segs[i + 2]));
    this.group.add(o);
    return o;
  }
  polyline(pts: V3[], color: number | string): void { const s: number[] = []; for (let i = 0; i + 1 < pts.length; i++) s.push(pts[i].x, pts[i].y, pts[i].z, pts[i + 1].x, pts[i + 1].y, pts[i + 1].z); if (s.length) this.lines(s, color); }
  mesh(m: ms.Mesh, color: number | string, opt: { opacity?: number; edges?: boolean; colors?: Float32Array; flat?: boolean } = {}): THREE.Mesh {
    const tri = ms.triangulate(m), g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(m.v, 3));
    g.setIndex(tri.f.flat());
    if (opt.colors) g.setAttribute('color', new THREE.BufferAttribute(opt.colors, 3));
    g.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ color: opt.colors ? 0xffffff : color, vertexColors: !!opt.colors, flatShading: !!opt.flat, side: THREE.DoubleSide, roughness: 0.85, metalness: 0.02, transparent: (opt.opacity ?? 1) < 1, opacity: opt.opacity ?? 1, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    const o = new THREE.Mesh(g, mat);
    o.userData.shaded = true;
    for (let i = 0; i < m.v.length; i += 3) this.track(v(m.v[i], m.v[i + 1], m.v[i + 2]));
    this.group.add(o);
    if (opt.edges !== false) { const s: number[] = []; for (const [a, b] of ms.meshEdges(m)) s.push(m.v[3 * a], m.v[3 * a + 1], m.v[3 * a + 2], m.v[3 * b], m.v[3 * b + 1], m.v[3 * b + 2]); const e = this.lines(s, this.dark ? 0x10141a : 0x3a4350, 0.35); e.userData.edgeOf = o; }
    return o;
  }
  /** Arrow with a solid cone head. Shafts and heads of all arrows are batched (see finish()). */
  arrow(from: V3, to: V3, color: number, head = 0.22): void {
    const d = sub(to, from), L = len(d);
    if (L < 1e-12) return;
    const n = unit(d), side = unit(cross(n, Math.abs(n.z) < 0.9 ? v(0, 0, 1) : v(1, 0, 0))), side2 = cross(n, side), h = L * head, b = add(to, mul(n, -h));
    const seg = this.shafts.get(color) ?? []; if (!seg.length) this.shafts.set(color, seg);
    seg.push(from.x, from.y, from.z, b.x, b.y, b.z);
    this.heads.color(color).cone(to, b, mul(side, h * 0.34), mul(side2, h * 0.34), 8);
    this.track(from); this.track(to);
  }
  /**
   * Curved arrow for a moment: three quarters of a circle around the moment vector, turning the way the
   * moment acts (right-hand rule). Returns a point on the arc where its value can be written.
   */
  private momentArc(p: V3, m: V3, color: number, r: number): V3 {
    const n = unit(m), a = unit(cross(Math.abs(n.z) < 0.9 ? v(0, 0, 1) : v(1, 0, 0), n)), b = cross(n, a), N = 20, t0 = -0.25 * Math.PI, t1 = 1.25 * Math.PI;
    const at = (t: number) => add(p, add(mul(a, r * Math.cos(t)), mul(b, r * Math.sin(t)))), seg: number[] = [];
    for (let i = 0; i < N; i++) { const q0 = at(t0 + (t1 - t0) * i / N), q1 = at(t0 + (t1 - t0) * (i + 1) / N); seg.push(q0.x, q0.y, q0.z, q1.x, q1.y, q1.z); this.track(q0); }
    const list = this.shafts.get(color) ?? []; if (!list.length) this.shafts.set(color, list);
    list.push(...seg);
    const end = at(t1), tan = add(mul(a, -Math.sin(t1)), mul(b, Math.cos(t1))), h = r * 0.55;
    this.heads.color(color).cone(add(end, mul(tan, h)), end, mul(n, h * 0.36), mul(unit(sub(end, p)), h * 0.36), 8);
    return at(0.5 * Math.PI);
  }
  /** Add a label; an identical label at the same place is added only once (members meeting at a node report the same value). */
  label(p: V3, text: string, cls = '', size?: number, pri = 1, off?: V3): void {
    const key = `${text}|${cls}|${p.x.toFixed(4)}|${p.y.toFixed(4)}|${p.z.toFixed(4)}`;
    if (this.labelKeys.has(key) || this.labels.length >= 600) return;
    this.labelKeys.add(key);
    const d = off && len(off) > 1e-12 ? unit(off) : null;
    this.labels.push({ p: new THREE.Vector3(p.x, p.y, p.z), text, cls, size, pri, off: d ? new THREE.Vector3(d.x, d.y, d.z) : undefined });
  }
  /**
   * Thick line segments with a width in screen pixels, used for structural members so that they read
   * clearly at any zoom. (Plain WebGL lines are always one pixel wide.)
   */
  fat(segs: number[], opt: { color?: number | string; colors?: number[]; width?: number; opacity?: number; dash?: number; overlay?: boolean } = {}): LineSegments2 {
    const g = new LineSegmentsGeometry();
    g.setPositions(segs);
    if (opt.colors) g.setColors(opt.colors);
    const mat = new LineMaterial({ color: opt.colors ? 0xffffff : opt.color ?? C.beam, vertexColors: !!opt.colors, linewidth: opt.width ?? 2.6, transparent: (opt.opacity ?? 1) < 1, opacity: opt.opacity ?? 1 });
    const o = new LineSegments2(g, mat);
    if (opt.dash) {
      // Dash lengths run on along consecutive segments (a curve drawn as many short pieces), and start again where a new line begins.
      mat.dashed = true; mat.dashSize = opt.dash; mat.gapSize = opt.dash * 0.65; mat.defines.USE_DASH = ''; mat.needsUpdate = true;
      const n = segs.length / 6, dist = new Float32Array(2 * n);
      let run = 0;
      for (let i = 0; i < n; i++) {
        const k = 6 * i, joined = i > 0 && Math.abs(segs[k] - segs[k - 3]) + Math.abs(segs[k + 1] - segs[k - 2]) + Math.abs(segs[k + 2] - segs[k - 1]) < 1e-9;
        if (!joined) run = 0;
        dist[2 * i] = run; run += Math.hypot(segs[k + 3] - segs[k], segs[k + 4] - segs[k + 1], segs[k + 5] - segs[k + 2]); dist[2 * i + 1] = run;
      }
      const buf = new THREE.InstancedInterleavedBuffer(dist, 2, 1);
      g.setAttribute('instanceDistanceStart', new THREE.InterleavedBufferAttribute(buf, 1, 0));
      g.setAttribute('instanceDistanceEnd', new THREE.InterleavedBufferAttribute(buf, 1, 1));
    }
    if (opt.overlay) { mat.depthTest = false; o.renderOrder = 6; }
    for (let i = 0; i < segs.length; i += 3) this.track(v(segs[i], segs[i + 1], segs[i + 2]));
    this.group.add(o);
    return o;
  }

  // ---- generic geometry ----------------------------------------------------------
  /** Draw any value produced by a component. `hi` draws it in the selection color. */
  draw(g: any, hi: boolean, color?: string, nodeId = ''): void {
    if (g === null || g === undefined) return;
    const col = hi ? C.hi : color ?? (this.dark ? 0xdfe5ec : C.ink);
    if (Array.isArray(g)) { g.forEach(x => this.draw(x, hi, color, nodeId)); return; }
    if (isV3(g)) { this.points([g], col, hi ? 9 : 7); return; }
    if (isPlane(g)) { const s = 1; this.lines([g.o, add(g.o, mul(g.x, s))].flatMap(p => [p.x, p.y, p.z]), 0xd1495b); this.lines([g.o, add(g.o, mul(g.y, s))].flatMap(p => [p.x, p.y, p.z]), 0x3fae6b); return; }
    const band = typeof g === 'object' && g ? influenceBands.get(g) : undefined;
    if (band && !hi) { this.influence(band); return; }
    if (cv.isCurve(g)) { this.polyline(cv.curveToPoints(g, 2), col); return; }
    if (sf.isSurface(g)) { this.mesh(sf.surfaceToMesh(g, 20, 20), hi ? C.hi : color ?? 0x8fb3d9, { edges: false, opacity: 0.92 }); for (const c of [sf.isoCurve(g, 'u', 0), sf.isoCurve(g, 'u', 1), sf.isoCurve(g, 'v', 0), sf.isoCurve(g, 'v', 1)]) this.polyline(cv.curveToPoints(c, 2), this.dark ? 0x10141a : 0x3a4350); return; }
    if (ms.isMesh(g)) { this.mesh(g, hi ? C.hi : color ?? (g.solid ? 0xc9b79c : 0xa9c1a6)); return; }
    switch (g.k) {
      case 'styled': this.draw(g.g, hi, g.color, nodeId); return;
      case 'tag': this.label(g.p, g.text, 'tag', g.size, 4); this.track(g.p); return;
      case 'model': this.model(g as FEModel, { supports: true, loads: true, sections: true, caseIndex: 0, values: true, localAxes: false } as ViewOptions, hi, nodeId); return;
      case 'result': this.result(g as FEResult, { caseIndex: 0, scale: -1, deformed: true, undeformed: true, diagram: 'none', contour: (g as FEResult).model.shells.length || (g as FEResult).model.solids?.length ? 'disp' : 'none', layer: 'top', reactions: true, loads: false, supports: true, utilization: !!(g as FEResult).design, mode: 0, animate: false, values: true, sections: false, localAxes: false, principal: false }, nodeId); return;
      case 'feview': this.result(g.result, g.opts, nodeId); return;
      case 'buckled': drawBuckled(this, g, this.u, this.dark, hi); return;
      case 'element': this.element(g, col); return;
      case 'support': if (g.kind === 'diaphragm') { if (g.outline) this.floor((g.outline as number[][]).map(q => mul(v(q[0], q[1], g.level), 1 / this.u.len.f))); return; } else { const p = mul(g.p, 1 / this.u.len.f); this.track(p); this.annotate(() => this.supportSymbol(p, g.fix, !!g.spring, v(0, 0, 1), this.size * 0.03, false)); return; }
      case 'load': if (g.kind === 'point') { const p = mul(g.p, 1 / this.u.len.f), mag = len(g.f); this.track(p); if (mag > 0) this.annotate(() => this.arrow(sub(p, mul(g.f, this.size * 0.09 / mag)), p, C.load)); else this.points([p], C.load, 8); } return;
    }
  }
  /** An influence line: a band along the path, blue where the value is positive and red where it is negative, with its extremes and the section marked. */
  private influence(b: InfluenceBand): void {
    const fill = { pos: [] as number[], neg: [] as number[] }, edge = { pos: [] as number[], neg: [] as number[] }, put = (a: number[], ...ps: V3[]) => { for (const p of ps) a.push(p.x, p.y, p.z); };
    const piece = (p0: V3, q0: V3, p1: V3, q1: V3, s: number) => { const k = s >= 0 ? 'pos' : 'neg'; put(fill[k], p0, p1, q1, p0, q1, q0); put(edge[k], q0, q1); };
    for (let i = 1; i < b.y.length; i++) {
      const y0 = b.y[i - 1], y1 = b.y[i];
      if (y0 * y1 < 0) { const t = y0 / (y0 - y1), z = add(b.base[i - 1], mul(sub(b.base[i], b.base[i - 1]), t)); piece(b.base[i - 1], b.top[i - 1], z, z, y0); piece(z, z, b.base[i], b.top[i], y1); } else piece(b.base[i - 1], b.top[i - 1], b.base[i], b.top[i], y0 + y1);
    }
    for (const key of ['pos', 'neg'] as const) {
      if (!fill[key].length) continue;
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(fill[key], 3));
      const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: key === 'pos' ? C.pos : C.neg, side: THREE.DoubleSide, transparent: true, opacity: 0.22, depthWrite: false, depthTest: false })); mesh.renderOrder = 4; this.group.add(mesh);
      this.fat(edge[key], { color: key === 'pos' ? C.pos : C.neg, width: 1.8, overlay: true });
    }
    for (const p of [...b.base, ...b.top]) this.track(p);
    const hi = b.y.indexOf(Math.max(...b.y)), lo = b.y.indexOf(Math.min(...b.y)), big = Math.max(Math.abs(b.y[hi]), Math.abs(b.y[lo]));
    for (const i of new Set([hi, lo])) if (Math.abs(b.y[i]) > 1e-6 * big) this.label(b.top[i], fmtNum(b.y[i], 4), Math.abs(b.y[i]) >= 0.999 * big ? 'diag strong' : 'diag', undefined, 3, mul(b.up, Math.sign(b.y[i])));
    this.points([b.at], C.pos, 9); this.info.push(b.text);
  }
  private element(e: any, col: number | string): void {
    const f = 1 / this.u.len.f;
    if (e.kind === 'beam') { if (e.type !== 'cable') { this.looseBeams.push(e); if (col === C.hi) this.looseHi = true; } this.polyline([mul(e.a, f), mul(e.b, f)], e.type === 'beam' ? col : e.type === 'cable' ? C.cable : C.truss); }
    else if (e.kind === 'spring') { const a = mul(e.a, f), b = mul(e.b, f); this.track(a); this.track(b); this.lines(zigzag(a, b), C.spring); }
    else if (e.kind === 'link') { const a = mul(e.a, f), b = mul(e.b, f); this.track(a); this.track(b); this.links([[a, b, e.laws]]); }
    else if (e.kind === 'mass') { const p = mul(e.p, f); this.track(p); this.points([p], C.mass, 13); }
    else if (e.kind === 'solid') { this.looseSolids.push(e); if (col === C.hi) this.looseHi = true; for (const p of e.pts) this.track(mul(p, f)); }
    else this.mesh(ms.meshFromPointsFaces(e.pts.map((p: V3) => mul(p, f)), [e.pts.map((_: V3, i: number) => i)]), C.shell, { opacity: 0.9 });
  }

  // ---- structural model -------------------------------------------------------------
  private P(m: FEModel, i: number): V3 { return mul(nodeXYZ(m, i), 1 / this.u.len.f); }
  private memberColor(type: string): number { return type === 'beam' ? (this.dark ? 0xdfe5ec : C.beam) : type === 'cable' ? C.cable : C.truss; }
  model(m: FEModel, o: ViewOptions, hi = false, nodeId = '', ghost = false): void {
    this.seen(m); this.lone(m);
    const f = 1 / this.u.len.f, nn = nodeCount(m);
    for (let i = 0; i < nn; i++) this.track(this.P(m, i));
    const size = this.size;
    // Line elements, grouped by type so each group is one draw call.
    const groups: Record<string, { seg: number[]; ids: number[] }> = {};
    m.beams.forEach((b, e) => { const [a, c] = beamEnds(m, b), key = ghost ? 'ghost' : b.type; (groups[key] ??= { seg: [], ids: [] }); groups[key].seg.push(a.x * f, a.y * f, a.z * f, c.x * f, c.y * f, c.z * f); groups[key].ids.push(e); });
    for (const [key, g] of Object.entries(groups)) {
      if (key === 'ghost') { this.lines(g.seg, C.ghost, 0.75); continue; }
      const o3 = this.fat(g.seg, { color: hi ? C.hi : this.memberColor(key), width: key === 'beam' ? 2.8 : 2.4 });
      o3.userData.pick = { kind: 'beam', ids: g.ids, nodeId }; this.pickables.push(o3);
    }
    this.skin = false;
    if (o.sections && !ghost) this.sectionSolids(m, hi, nodeId);
    if (m.shells.length) {
      const mesh: ms.Mesh = { k: 'mesh', v: m.nodes.map(x => x * f), f: m.shells.map(s => s.n) };
      if (ghost) { const s: number[] = []; for (const [a, b] of ms.meshEdges(mesh)) s.push(mesh.v[3 * a], mesh.v[3 * a + 1], mesh.v[3 * a + 2], mesh.v[3 * b], mesh.v[3 * b + 1], mesh.v[3 * b + 2]); this.lines(s, C.ghost, 0.35); }
      else { const o3 = this.mesh(mesh, hi ? C.hi : C.shell, { opacity: 0.95 }); o3.userData.pick = { kind: 'shell', tri: this.triMap(mesh), nodeId }; this.pickables.push(o3); }
    }
    if (m.solids?.length && !ghost) this.solids(m, nodeId, { hi });
    if (ghost) return;
    this.springsAndMasses(m);
    this.nodeDots(m, nodeId);
    this.annotate(() => {
      if (o.supports !== false) this.supports(m, size);
      if (o.loads !== false) this.loads(m, o.caseIndex, size, o.values !== false);
      if (o.localAxes) this.localAxes(m, size);
    });
  }
  /**
   * Plastic hinges of a pushover step: a dot near the element end on the deflected shape, red while yielding and
   * grey once unloaded, numbered in the order of formation (hinges that formed together share a number).
   */
  private hingeMarks(m: FEModel, r: FEResult, step: number, cr: CaseResult, scale: number): void {
    const info = r.pushover!, f = 1 / this.u.len.f, s0 = info.steps[Math.max(0, info.gravitySteps - 1)], sk = info.steps[step];
    const span = sk && s0 ? sk.disp - s0.disp : 0;
    const shown = info.hinges.filter(h => h.formed >= 0 && h.formed <= step);
    for (const h of shown) {
      const b = m.beams[h.e], [a, c] = beamEnds(m, b), end = h.end ? c : a, other = h.end ? a : c, n = b.n[h.end];
      const d = sub(other, end), Lb = len(d), off = Math.min(0.18 * Lb, 0.025 * this.size * this.u.len.f);
      const p = add(add(end, mul(d, off / Math.max(Lb, 1e-300))), mul(v(cr.u[6 * n], cr.u[6 * n + 1], cr.u[6 * n + 2]), scale));
      const unloaded = h.unloaded >= 0 && h.unloaded <= step, pos = mul(p, f);
      const obj = this.points([pos], unloaded ? 0x9aa4b1 : C.neg, 12);
      const sf = info.steps[h.formed];
      this.hingeObjs.push({ obj, at: span > 0 && sf ? (sf.disp - s0.disp) / span : 0 });
      this.label(pos, String(h.order), 'hinge', undefined, 3, v(0, 0, 1));
    }
    if (sk) this.info.push(`${info.gravitySteps > 1 && step < info.gravitySteps ? 'Gravity stage' : `Step ${step} of ${r.cases.length - 1}`} · base shear ${fmtNum(sk.baseShear / this.u.force.f, 4)} ${this.u.force.label} · control displacement ${fmtNum(sk.disp / this.u.dim.f, 4)} ${this.u.dim.label} · ${shown.length} hinge${shown.length === 1 ? '' : 's'}${step === r.cases.length - 1 ? ` · ${info.stop}` : ''}`);
  }
  /** Register a mesh or line set whose vertices move with the structure: `disp(i, U)` is the offset of vertex i for nodal offsets U. */
  private follow(o: THREE.Mesh | THREE.LineSegments, base: number[], move: Mover, disp: (i: number, U: (n: number) => V3) => V3, main?: Float32Array): void {
    const attr = o.geometry.getAttribute('position') as THREE.BufferAttribute, n = base.length / 3;
    const offsets = (U: (n: number) => V3) => { const d = new Float32Array(3 * n); for (let i = 0; i < n; i++) { const q = disp(i, U); d[3 * i] = q.x; d[3 * i + 1] = q.y; d[3 * i + 2] = q.z; } return d; };
    const mo: Morph = { array: attr.array as Float32Array, touch: () => { attr.needsUpdate = true; }, base: Float32Array.from(base), delta: main ?? offsets(move.U) };
    o.frustumCulled = false; this.morphs.push(mo);
    if (move.frames) { const cache = new Map<number, Float32Array>(); this.frameTotal = move.frames.length; this.frameParts.push({ mo, at: k => { let d = cache.get(k); if (!d) { d = offsets(move.frames![k]); if (cache.size * d.length < 4e7) cache.set(k, d); } return d; } }); }
  }
  /** Links: dampers as a cylinder with its rod, isolators as a stack of plates, sliders as a puck between two plates, the others as line symbols. */
  private links(list: [V3, V3, (LinkLaw | null)[]][], ends?: [number, number][], move?: Mover): void {
    const b = new Batch(), at0: number[] = [], seg: number[] = [], body = 0x2f8f9d, rod = 0xb9c4cc, plate = 0x4a5560;
    list.forEach(([p, q, laws], li) => {
      const d = sub(q, p), L = len(d), has = (...k: string[]) => laws.some(l => l && k.includes(l.t));
      if (!(L > 0)) return;
      if (!has('damper', 'boucwen', 'friction')) { seg.push(...linkSymbol(p, q, laws)); return; }
      const t = mul(d, 1 / L), u = unit(cross(t, Math.abs(t.z) < 0.9 ? v(0, 0, 1) : v(1, 0, 0))), w = cross(t, u), at = (x: number) => add(p, mul(d, x)), cyl = (x0: number, x1: number, rad: number, color: number) => b.color(color).cylinder(at(x0), at(x1), mul(u, rad), mul(w, rad), 20);
      if (has('damper')) { const R = Math.min(0.022 * L, 0.03 * this.size); cyl(0, 0.36, 0.38 * R, rod); cyl(0.36, 0.62, R, body); cyl(0.35, 0.375, 1.15 * R, plate); cyl(0.605, 0.63, 1.15 * R, plate); cyl(0.62, 1, 0.38 * R, rod); }
      else if (has('friction')) { cyl(0, 0.35, 1.1 * L, plate); cyl(0.35, 0.65, 0.45 * L, body); cyl(0.65, 1, 1.1 * L, plate); }
      else { for (let k = 0; k < 9; k++) cyl(k / 9, (k + 1) / 9, k === 0 || k === 8 ? 0.95 * L : k % 2 ? 0.8 * L : 0.76 * L, k === 0 || k === 8 ? plate : k % 2 ? body : 0x26343c); }
      while (at0.length < b.pos.length / 3) at0.push(li);
    });
    if (!b.empty) {
      const o = b.build({ metalness: 0.25, roughness: 0.5 }); this.group.add(o);
      // Every vertex follows the straight line between the two moved ends.
      if (move && ends) this.follow(o, b.pos, move, (i, U) => { const li = at0[i], [p, q] = list[li], [n1, n2] = ends[li], d = sub(q, p), x = ((b.pos[3 * i] - p.x) * d.x + (b.pos[3 * i + 1] - p.y) * d.y + (b.pos[3 * i + 2] - p.z) * d.z) / dot(d, d); return add(mul(U(n1), 1 - x), mul(U(n2), x)); });
    }
    if (seg.length) this.fat(seg, { color: C.spring, width: 2 });
  }
  /** Two-node springs as zigzag lines, links as symbols, point masses as large dots, and small dots at the integration points of fiber elements, at their undeformed positions. */
  private springsAndMasses(m: FEModel, move?: Mover): void {
    const seg: number[] = [];
    for (const k of m.springs ?? []) seg.push(...zigzag(this.P(m, k.n[0]), this.P(m, k.n[1])));
    if (m.links?.length) this.links(m.links.map(l => [this.P(m, l.n[0]), this.P(m, l.n[1]), l.laws]), m.links.map(l => l.n), move);
    if (seg.length) this.lines(seg, C.spring);
    const ip = m.beams.filter(b => b.fiber); if (ip.length && ip.length <= 1000) this.points(ip.flatMap(b => { const [p, q] = beamEnds(m, b), f = 1 / this.u.len.f; return gaussLobatto(b.fiber!.nip).x.map(x => mul(add(p, mul(sub(q, p), x)), f)); }), C.spring, 4);
    if (m.masses?.length) this.points(m.masses.map(q => this.P(m, q.node)), C.mass, 13);
  }
  private nodeDots(m: FEModel, nodeId: string): void {
    const nn = nodeCount(m);
    if (nn > 5000) return;
    const pts = this.points(Array.from({ length: nn }, (_, i) => this.P(m, i)), this.dark ? 0xdfe5ec : C.ink, nn > 400 ? 4 : 6);
    pts.userData.pick = { kind: 'node', nodeId }; this.pickables.push(pts);
  }
  private localAxes(m: FEModel, size: number): void {
    const f = 1 / this.u.len.f, s = size * 0.025, seg: number[][] = [[], [], []];
    m.beams.forEach((b) => { const [a, c] = beamEnds(m, b), R = memberAxes(a, c, b.ref, b.angle), mid = mul(add(a, c), 0.5 * f); for (let k = 0; k < 3; k++) { const q = add(mid, mul(v(R[3 * k], R[3 * k + 1], R[3 * k + 2]), s)); seg[k].push(mid.x, mid.y, mid.z, q.x, q.y, q.z); } });
    [0xd1495b, 0x3fae6b, 0x2f6fd6].forEach((col, k) => { if (seg[k].length) this.lines(seg[k], col); });
  }
  /** For each triangle of a triangulated mesh, the index of the face it came from. */
  private triMap(m: ms.Mesh): number[] { const map: number[] = []; m.f.forEach((q, i) => { for (let k = 0; k < Math.max(1, q.length - 2); k++) map.push(i); }); return map; }
  /**
   * Members drawn as solids: each cross-section outline is extruded along its member, with end caps,
   * the hole of a hollow section, and thin edge lines. The color follows the material (steel, concrete,
   * timber, aluminum), or `colors` per member when given (utilization).
   */
  /** True while the model being drawn has its members shown as solids, so loads and supports are placed on the surface. */
  private skin = false;
  /** Distance from a member's axis to its surface in the direction `dir` (model units); zero when members are drawn as lines. */
  private surface(m: FEModel, e: number, dir: V3): number {
    const b = m.beams[e], shape = m.sections[b.sec].shape;
    if (!this.skin || !shape?.outer || b.type === 'cable') return 0;
    const [a, c] = beamEnds(m, b), R = memberAxes(a, c, b.ref, b.angle), dy = dir.x * R[3] + dir.y * R[4] + dir.z * R[5], dz = dir.x * R[6] + dir.y * R[7] + dir.z * R[8];
    let r = 0; for (const q of shape.outer) r = Math.max(r, q[0] * dy + q[1] * dz);
    return r;
  }
  /** The end face of a section as triangles, holes left open; the corners are numbered through the outer face and then the holes. */
  private capOf(shape: SectionShape, caps: Caps): number[][] {
    let t = caps.get(shape); if (!t) { const flat = (r: number[][]) => r.map(q => new THREE.Vector2(q[0], q[1])); caps.set(shape, t = THREE.ShapeUtils.triangulateShape(flat(shape.outer), holesOf(shape).map(flat))); }
    return t;
  }
  /** Members as solids that follow the deflected shape: every member is cut into short pieces along its length. */
  private movingSolids(m: FEModel, nodeId: string, move: Mover, seg: number, main: (e: number, i: number) => V3, colors?: (number | string)[]): void {
    const f = 1 / this.u.len.f, batches = new Map<string, { batch: Batch; look: Look; at: number[] }>(), edges: number[] = [], eAt: number[] = [], caps: Caps = new Map();
    m.beams.forEach((b, e) => {
      const shape = m.sections[b.sec].shape; if (!shape?.outer || b.type === 'cable') return;
      const [a, c] = beamEnds(m, b), R = memberAxes(a, c, b.ref, b.angle), y = v(R[3], R[4], R[5]), z = v(R[6], R[7], R[8]), look = materialLook(m.materials[b.mat]);
      let entry = batches.get(look.kind); if (!entry) { entry = { batch: new Batch(), look, at: [] }; batches.set(look.kind, entry); }
      const { batch, at } = entry; batch.color(colors ? colors[e] : look.color);
      const ends: [number[], number[]] = [[], []];
      for (const ring of [shape.outer, ...holesOf(shape)]) {
        const n = ring.length, id: number[][] = [], P = (i: number, k: number) => { const t = i / seg, o = add(mul(y, ring[k][0]), mul(z, ring[k][1])); return mul(add(add(mul(a, 1 - t), mul(c, t)), o), f); };
        for (let i = 0; i <= seg; i++) id.push(ring.map((_, k) => { at.push(e * (seg + 1) + i); return batch.vert(P(i, k)); }));
        for (let k = 0; k < n; k++) {
          const j = (k + 1) % n, h = (k + n - 1) % n, ax = ring[k][0] - ring[h][0], ay = ring[k][1] - ring[h][1], bx = ring[j][0] - ring[k][0], by = ring[j][1] - ring[k][1], sharp = Math.abs(ax * by - ay * bx) > 0.5 * Math.hypot(ax, ay) * Math.hypot(bx, by);
          for (let i = 0; i < seg; i++) { batch.quad(id[i][k], id[i][j], id[i + 1][j], id[i + 1][k], e); if (sharp) for (const q of [i, i + 1]) { const p = P(q, k); edges.push(p.x, p.y, p.z); eAt.push(e * (seg + 1) + q); } }
        }
        ends[0].push(...id[0]); ends[1].push(...id[seg]);
      }
      for (const t of this.capOf(shape, caps)) { batch.tri(ends[0][t[0]], ends[0][t[1]], ends[0][t[2]], e); batch.tri(ends[1][t[0]], ends[1][t[2]], ends[1][t[1]], e); }
    });
    // The current shape uses the deflected curve of the member; the frames of a record are straight between the nodes.
    const straight = (at: number[]) => (i: number, U: (n: number) => V3) => { const e = Math.floor(at[i] / (seg + 1)), t = (at[i] % (seg + 1)) / seg, n = m.beams[e].n; return add(mul(U(n[0]), 1 - t), mul(U(n[1]), t)); };
    const curve = (at: number[]) => { const d = new Float32Array(3 * at.length); at.forEach((q, i) => { const w = main(Math.floor(q / (seg + 1)), q % (seg + 1)); d[3 * i] = w.x; d[3 * i + 1] = w.y; d[3 * i + 2] = w.z; }); return d; };
    for (const { batch, look, at } of batches.values()) {
      if (batch.empty) continue;
      const o = batch.build(colors ? { metalness: 0.05, roughness: 0.7 } : { metalness: look.metalness, roughness: look.roughness });
      o.userData.shaded = true; o.userData.solid = true; o.userData.pick = { kind: 'beam', tri: batch.owner, nodeId }; this.pickables.push(o); this.group.add(o);
      this.follow(o, batch.pos, move, straight(at), curve(at));
    }
    if (edges.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(edges, 3)); const o = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: this.dark ? 0x0d1116 : 0x2b3440, transparent: true, opacity: 0.45 })); this.group.add(o); this.follow(o, edges, move, straight(eAt), curve(eAt)); }
  }
  private sectionSolids(m: FEModel, hi: boolean, nodeId: string, colors?: (number | string)[]): void {
    if (!this.solid || !m.beams.length || m.beams.length > 4000) return;
    const f = 1 / this.u.len.f, edges: number[] = [];
    // One mesh per kind of material, so that steel, concrete and timber each get their own surface.
    const batches = new Map<string, { batch: Batch; look: Look }>();
    const caps: Caps = new Map();
    // A member split into several elements is drawn as one piece: the outline is drawn at an element end
    // only where the member really ends or changes direction or section.
    const at = new Map<number, { e: number; sec: number; d: V3 }[]>();
    m.beams.forEach((b, e) => { const [a, c] = beamEnds(m, b), d = unit(sub(c, a)); for (const n of b.n) { const l = at.get(n); if (l) l.push({ e, sec: b.sec, d }); else at.set(n, [{ e, sec: b.sec, d }]); } });
    const runsOn = (n: number, e: number, sec: number, d: V3) => (at.get(n) ?? []).some(o => o.e !== e && o.sec === sec && Math.abs(o.d.x * d.x + o.d.y * d.y + o.d.z * d.z) > 0.9995);
    m.beams.forEach((b, e) => {
      const shape = m.sections[b.sec].shape;
      if (!shape?.outer || b.type === 'cable') return;
      const [a, c] = beamEnds(m, b), R = memberAxes(a, c, b.ref, b.angle), y = v(R[3], R[4], R[5]), z = v(R[6], R[7], R[8]);
      const dir = unit(sub(c, a)), ring0 = !runsOn(b.n[0], e, b.sec, dir), ring1 = !runsOn(b.n[1], e, b.sec, dir);
      const look = materialLook(m.materials[b.mat]);
      let entry = batches.get(look.kind); if (!entry) { entry = { batch: new Batch(), look }; batches.set(look.kind, entry); }
      const batch = entry.batch;
      batch.color(hi ? C.hi : colors ? colors[e] : look.color);
      const ends: [number[], number[]] = [[], []];
      for (const ring of [shape.outer, ...holesOf(shape)]) {
        const n = ring.length, i0: number[] = [], i1: number[] = [], p0: V3[] = [], p1: V3[] = [];
        for (const [py, pz] of ring) { const off = add(mul(y, py), mul(z, pz)); p0.push(mul(add(a, off), f)); p1.push(mul(add(c, off), f)); i0.push(batch.vert(p0[p0.length - 1])); i1.push(batch.vert(p1[p1.length - 1])); }
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n, h = (i + n - 1) % n;
          batch.quad(i0[i], i0[j], i1[j], i1[i], e);
          if (ring0) edges.push(p0[i].x, p0[i].y, p0[i].z, p0[j].x, p0[j].y, p0[j].z);
          if (ring1) edges.push(p1[i].x, p1[i].y, p1[i].z, p1[j].x, p1[j].y, p1[j].z);
          // A line along the member at each sharp corner of the outline (not along the facets of a round section).
          const ax = ring[i][0] - ring[h][0], ay = ring[i][1] - ring[h][1], bx = ring[j][0] - ring[i][0], by = ring[j][1] - ring[i][1];
          if (Math.abs(ax * by - ay * bx) > 0.5 * Math.hypot(ax, ay) * Math.hypot(bx, by)) edges.push(p0[i].x, p0[i].y, p0[i].z, p1[i].x, p1[i].y, p1[i].z);
        }
        ends[0].push(...i0); ends[1].push(...i1);
      }
      // End caps: the outline triangulated once per section, holes included.
      for (const t of this.capOf(shape, caps)) { batch.tri(ends[0][t[0]], ends[0][t[1]], ends[0][t[2]], e); batch.tri(ends[1][t[0]], ends[1][t[2]], ends[1][t[1]], e); }
    });
    let any = false;
    for (const { batch, look } of batches.values()) {
      if (batch.empty) continue;
      any = true;
      // Result colors (utilization) are read more easily on a matte surface.
      const o = batch.build(colors || hi ? { metalness: 0.05, roughness: 0.7 } : { metalness: look.metalness, roughness: look.roughness });
      o.userData.shaded = true; o.userData.solid = true; o.userData.pick = { kind: 'beam', tri: batch.owner, nodeId }; this.pickables.push(o);
      this.group.add(o);
    }
    if (!any) return;
    this.skin = true;
    if (edges.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(edges, 3)); this.group.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: this.dark ? 0x0d1116 : 0x2b3440, transparent: true, opacity: 0.55 }))); }
  }
  /**
   * Support symbols, drawn as small solids so that the kind of support is clear at a glance:
   *
   *   fixed    a block with ground hatching behind it: a level footing under a column, an upright
   *            wall behind a beam (see standDir; it never leans, also where a brace meets a column)
   *   pinned   a pyramid under the node standing on a base plate with hatching
   *   roller   the same pyramid on two rollers
   *   spring   a zigzag down to a base plate
   *
   * A node that is held only sideways gets a short bar along each held direction instead, which keeps
   * models with many such restraints readable.
   */
  private supports(m: FEModel, size: number, move?: Mover): void {
    floorOutlines(m).forEach((h, i) => {
      // The corners of a floor are nodes on it, so in an animation each corner moves with its node.
      const d = m.diaphragms![i], on = [d.master, ...d.slaves];
      this.floor(h.map(p => mul(p, 1 / this.u.len.f)), move, h.map(p => on.find(n => m.nodes[3 * n] === p.x && m.nodes[3 * n + 1] === p.y) ?? d.master));
    });
    const many = m.supports.length > 24, s = size * (many ? 0.011 : 0.026);
    this.reach.clear();
    const dirs = this.memberDirs(m);
    // Half the largest section dimension meeting each node, so that a symbol is never hidden inside a deep member.
    const half = new Map<number, number>(), ext = new Map<number, number>(), f = 1 / this.u.len.f;
    for (const b of m.beams) {
      if (!this.skin || b.type === 'cable') continue;
      let r = ext.get(b.sec);
      if (r === undefined) { r = 0; for (const q of m.sections[b.sec].shape?.outer ?? []) r = Math.max(r, Math.abs(q[0]), Math.abs(q[1])); r *= f; ext.set(b.sec, r); }
      for (const n of b.n) half.set(n, Math.max(half.get(n) ?? 0, r));
    }
    for (const sp of m.supports) {
      this.reach.set(sp.node, this.supportSymbol(this.P(m, sp.node), sp.fix, !!sp.spring, standDir(dirs.get(sp.node) ?? []), s, many, Math.min(half.get(sp.node) ?? 0, size * 0.12)));
    }
  }
  /** Unit directions from each node along the members that meet there, with the bars (trusses, cables) marked. */
  private memberDirs(m: FEModel): Map<number, MemberDir[]> {
    const out = new Map<number, MemberDir[]>(), put = (n: number, d: V3, bar: boolean) => { const l = out.get(n); if (l) l.push({ d, bar }); else out.set(n, [{ d, bar }]); };
    for (const b of m.beams) { const [a, c] = beamEnds(m, b), d = sub(c, a), L = len(d); if (!(L > 0)) continue; const e = mul(d, 1 / L); put(b.n[0], e, b.type !== 'beam'); put(b.n[1], mul(e, -1), b.type !== 'beam'); }
    return out;
  }
  /** A rigid floor: a light plate with its outline. */
  private floor(pts: V3[], move?: Mover, nodes?: number[]): void {
    for (const p of pts) this.track(p);
    if (pts.length > 2) {
      const pos: number[] = [], at: number[] = [], tri = THREE.ShapeUtils.triangulateShape(pts.map(p => new THREE.Vector2(p.x, p.y)), []);
      for (const t of tri) for (const i of t) { pos.push(pts[i].x, pts[i].y, pts[i].z); at.push(i); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const o = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: C.support, side: THREE.DoubleSide, transparent: true, opacity: 0.12, depthWrite: false })); o.renderOrder = 1; o.userData.annotation = true; this.group.add(o);
      if (move && nodes) this.follow(o, pos, move, (i, U) => U(nodes[at[i]]));
    }
    const seg = pts.flatMap((p, i) => { const q = pts[(i + 1) % pts.length]; return [p.x, p.y, p.z, q.x, q.y, q.z]; }), edge = this.lines(seg, C.support);
    if (move && nodes) this.follow(edge, seg, move, (i, U) => U(nodes[(i >> 1) + (i & 1) === pts.length ? 0 : (i >> 1) + (i & 1)]));
  }
  private supportSymbol(p: V3, fix: boolean[], spring: boolean, d: V3, s0: number, simple: boolean, member = 0): number[] {
    const s = Math.max(s0, member * 0.75);
    const g = this.glyphs, [fx, fy, fz] = fix, allT = fx && fy && fz, allR = fix[3] && fix[4] && fix[5];
    const X = v(1, 0, 0), Y = v(0, 1, 0), Z = v(0, 0, 1), body = C.support, plate = this.dark ? 0x5c6877 : 0x6b7684;
    let ext = [s, s, s, s, 0.4 * s, 0.4 * s];
    const seg: number[] = [], line = (a: V3, b: V3) => seg.push(a.x, a.y, a.z, b.x, b.y, b.z);
    /** Ground hatching: short slanted strokes leaving a plate on the side away from the structure. */
    const hatch = (c: V3, along: V3, away: V3, half: number, n = 2) => { const k = half / (n + 0.2); line(add(c, mul(along, -half)), add(c, mul(along, half))); for (let i = -n; i <= n; i++) { const q = add(c, mul(along, i * k)); line(q, add(q, add(mul(away, 0.8 * k), mul(along, -0.65 * k)))); } };
    if (allT && allR) {
      // Fixed: a plate square to the member, with its face on the node.
      const u1 = unit(cross(Math.abs(d.z) < 0.9 ? Y : X, d)), u2 = cross(d, u1), h = Math.max(1.8 * s0, 1.7 * member), t = Math.max(0.3 * s0, 0.14 * h), c = add(p, mul(d, -t));
      g.color(body).box(c, mul(d, t), mul(u1, h), mul(u2, simple ? h * 0.6 : h));
      if (!simple) { const back = add(p, mul(d, -2 * t)); hatch(back, u1, mul(d, -1), h, 4); if (Math.abs(d.z) > 0.9) hatch(back, u2, mul(d, -1), h, 4); }
      const deep = 2 * t + (simple ? 0 : 0.2 * h);
      ext = [X, Y, Z].flatMap(e => { const k = dot(e, d), side = h * Math.sqrt(Math.max(0, 1 - k * k)); return [side + deep * Math.max(0, k), side + deep * Math.max(0, -k)]; });
    } else if (fz) {
      const hgt = 1.5 * s, base = add(p, mul(Z, -hgt)), w = 0.95 * s * Math.SQRT2;
      g.color(body).cone(p, base, mul(X, w), mul(Y, w), 4);
      let under = base, low = hgt;
      if (!(fx && fy)) {
        // Roller: two rollers under the pyramid, with their axes across the direction that is free to move.
        const axis = fx ? X : Y, roll = fx ? Y : X, r = 0.24 * s;
        g.color(plate);
        for (const q of [-0.5, 0.5]) { const c = add(base, add(mul(roll, q * s), mul(Z, -r))); g.cylinder(add(c, mul(axis, -0.9 * s)), add(c, mul(axis, 0.9 * s)), mul(roll, r), mul(Z, r), 10); }
        under = add(base, mul(Z, -2 * r)); low += 2 * r;
      }
      if (!simple) { g.color(plate).box(add(under, mul(Z, -0.1 * s)), mul(X, 1.35 * s), mul(Y, 1.35 * s), mul(Z, 0.1 * s)); hatch(add(under, mul(Z, -0.2 * s)), X, mul(Z, -1), 1.35 * s); }
      if (allR) g.color(body).box(p, mul(X, 0.35 * s), mul(Y, 0.35 * s), mul(Z, 0.35 * s));
      ext = [w, w, w, w, low + (simple ? 0 : 0.7 * s), 0.35 * s];
    } else {
      if (fx) { line(add(p, mul(X, -s)), add(p, mul(X, s))); for (const q of [-1, 1]) line(add(p, v(q * s, 0, -0.4 * s)), add(p, v(q * s, 0, 0.4 * s))); }
      if (fy) { line(add(p, mul(Y, -s)), add(p, mul(Y, s))); for (const q of [-1, 1]) line(add(p, v(0, q * s, -0.4 * s)), add(p, v(0, q * s, 0.4 * s))); }
      if (allR && (fx || fy)) g.color(body).box(p, mul(X, 0.3 * s), mul(Y, 0.3 * s), mul(Z, 0.3 * s));
      if (!fix.some(Boolean) && spring) {
        for (let k = 0; k < 6; k++) line(add(p, v((k % 2 ? 1 : -1) * 0.45 * s, 0, -k * 0.3 * s)), add(p, v((k % 2 ? -1 : 1) * 0.45 * s, 0, -(k + 1) * 0.3 * s)));
        g.color(plate).box(add(p, mul(Z, -1.9 * s)), mul(X, s), mul(Y, s), mul(Z, 0.1 * s)); ext[4] = 2 * s;
      }
    }
    const reach = Math.max(1.6 * s, 1.9 * member);
    for (const q of [add(p, v(-reach, -reach, -Math.max(2.4 * s, reach))), add(p, v(reach, reach, Math.max(0.4 * s, reach)))]) this.track(q);
    if (seg.length) { const list = this.shafts.get(plate) ?? []; if (!list.length) this.shafts.set(plate, list); list.push(...seg); }
    return ext.map(x => Math.max(x, member));
  }
  private middle(m: FEModel): V3 { const f = 1 / this.u.len.f, c = [0, 0, 0], n = m.nodes.length / 3; for (let i = 0; i < m.nodes.length; i++) c[i % 3] += m.nodes[i] / n; return v(c[0] * f, c[1] * f, c[2] * f); }
  private loads(m: FEModel, lc: number, size: number, values: boolean): void {
    const f = 1 / this.u.len.f, caseIdx = Math.min(lc, m.cases.length - 1), list = m.loads.filter(l => l.lc === caseIdx);
    let maxP = 0, maxW = 0, maxQ = 0;
    for (const l of list) { if (l.t === 'node') { const q = l.spread ? (l.spread === true ? [0, 0, 0] : l.spread.f) : l.f; maxP = Math.max(maxP, Math.hypot(q[0], q[1], q[2])); } if (l.t === 'line') maxW = Math.max(maxW, Math.hypot(...l.w1), Math.hypot(...l.w2)); if (l.t === 'pressure' || l.t === 'face') maxQ = Math.max(maxQ, Math.abs(l.p)); }
    const band: number[] = [];
    const L = size * 0.09, lineLabels = new Map<string, { mid: V3; base: V3 }[]>(), pointLabels = new Map<string, { mid: V3; base: V3 }[]>();
    let faceCount: number | undefined, faceIndex = 0, shown = 0, byNode: Map<number, number[]> | null = null;
    const atNode = () => { if (!byNode) { byNode = new Map(); if (this.skin) m.beams.forEach((b, e) => { for (const n of b.n) { const q = byNode!.get(n); if (q) q.push(e); else byNode!.set(n, [e]); } }); } return byNode; };
    // An arrow that comes in along a member would be hidden inside it (a load on the bottom chord, under a vertical):
    // it is drawn leaving the node on the other side instead, unless a member or a support is there too.
    const dirs = new Map<number, V3[]>(), holds = (n: number, d: V3) => m.supports.some(q => q.node === n && (!!q.axes || [d.x, d.y, d.z].some((c, i) => Math.abs(c) > 0.1 && (q.fix[i] || !!q.spring?.[i]))));
    for (const b of m.beams) { const [i, j] = [b.n[0], b.n[b.n.length - 1]], u = sub(this.P(m, j), this.P(m, i)), k = len(u); if (k > 0) for (const [n, w] of [[i, 1 / k], [j, -1 / k]]) { const q = dirs.get(n), e = mul(u, w); if (q) q.push(e); else dirs.set(n, [e]); } }
    const near = (n: number, d: V3) => (dirs.get(n) ?? []).some(e => dot(e, d) > 0.985);
    const along = (n: number, back: V3) => near(n, back) && !near(n, mul(back, -1)) && !holds(n, back);
    for (const l of list) {
      if (l.t === 'node' && l.spread) {
        // A force spread over faces is drawn once, where it acts.
        if (l.spread === true) continue; const q = l.spread, F = v(q.f[0], q.f[1], q.f[2]), M = v(q.m[0], q.m[1], q.m[2]), p = v(q.at[0] * f, q.at[1] * f, q.at[2] * f);
        if (len(F) > 0) { const d = mul(F, 1.5 * L * (0.45 + 0.55 * len(F) / maxP) / len(F)), pull = m.solids?.[0] && dot(F, sub(p, this.middle(m))) > 0; const a = pull ? p : sub(p, d), b = pull ? add(p, d) : p; this.arrow(a, b, C.load); if (values) this.label(pull ? b : a, `${fmtNum(len(F) / this.u.force.f, 4)} ${this.u.force.label} on the face`, 'load', undefined, 4, pull ? d : mul(d, -1)); }
        if (len(M) > 0) { const at = this.momentArc(p, M, C.load, L * 0.6); if (values) this.label(at, `${fmtNum(len(M) / this.u.moment.f, 4)} ${this.u.moment.label}`, 'load', undefined, 4, sub(at, p)); }
        continue;
      }
      if (l.t === 'node') {
        const p0 = this.P(m, l.node), p = p0, mag = Math.hypot(l.f[0], l.f[1], l.f[2]);
        if (mag > 0) { const back = mul(v(l.f[0], l.f[1], l.f[2]), -1 / mag); let off = 0; for (const e of atNode().get(l.node) ?? []) off = Math.max(off, this.surface(m, e, back)); const d = mul(v(l.f[0], l.f[1], l.f[2]), L * (0.45 + 0.55 * mag / maxP) / mag); const below = along(l.node, back); if (below) off = -off - len(d) / f; const p = add(p0, mul(back, off * f)), text = `${fmtNum(mag / this.u.force.f, 4)} ${this.u.force.label}`; this.arrow(sub(p, d), p, C.load); if (values) { const l2 = pointLabels.get(text); const at = below ? { mid: p, base: sub(p, d) } : { mid: sub(p, d), base: p }; if (l2) l2.push(at); else pointLabels.set(text, [at]); } }
        const mm = Math.hypot(l.f[3], l.f[4], l.f[5]);
        if (mm > 0) { const at = this.momentArc(p, v(l.f[3], l.f[4], l.f[5]), C.load, L * 0.42); if (values) this.label(at, `${fmtNum(mm / this.u.moment.f, 4)} ${this.u.moment.label}`, 'load', undefined, 2, sub(at, p)); }
      } else if (l.t === 'line' && shown < 3000) {
        const b = m.beams[l.el], [a, c] = beamEnds(m, b), R = memberAxes(a, c, b.ref, b.angle);
        const glob = (w: number[]) => (l.sys === 'local' ? v(R[0] * w[0] + R[3] * w[1] + R[6] * w[2], R[1] * w[0] + R[4] * w[1] + R[7] * w[2], R[2] * w[0] + R[5] * w[1] + R[8] * w[2]) : v(w[0], w[1], w[2]));
        const n = 4, tops: V3[] = [], feet: V3[] = [];
        for (let i = 0; i <= n; i++) { const t = i / n, w = add(mul(glob(l.w1), 1 - t), mul(glob(l.w2), t)), mag = len(w), p = mul(add(mul(a, 1 - t), mul(c, t)), f); feet[i] = p; if (mag <= 0) { tops.push(p); continue; } const d = mul(w, L * 0.6 * (mag / maxW) / mag), q = add(p, mul(w, -this.surface(m, l.el, mul(w, -1 / mag)) * f / mag)); feet[i] = q; this.arrow(sub(q, d), q, C.load, 0.3); tops.push(sub(q, d)); shown++; }
        this.polyline(tops, C.load);
        // A light band between the member and the tops of the arrows, so a distributed load reads as one block.
        for (let i = 0; i < n; i++) { const p0 = feet[i], p1 = feet[i + 1]; for (const q of [p0, p1, tops[i + 1], p0, tops[i + 1], tops[i]]) band.push(q.x, q.y, q.z); }
        const w0 = Math.hypot(...l.w1), w1 = Math.hypot(...l.w2), text = (Math.abs(w0 - w1) < 1e-9 * Math.max(w0, w1, 1) ? fmtNum(w0 / this.u.lineLoad.f, 4) : `${fmtNum(w0 / this.u.lineLoad.f, 4)} to ${fmtNum(w1 / this.u.lineLoad.f, 4)}`) + ' ' + this.u.lineLoad.label;
        if (values && Math.max(w0, w1) > 0) { const mid = tops[n / 2], base = mul(add(a, c), 0.5 * f); const l2 = lineLabels.get(text); if (l2) l2.push({ mid, base }); else lineLabels.set(text, [{ mid, base }]); }
      } else if (l.t === 'face') {
        // A sample of the loaded faces, like the pressure on shells.
        const nf = (faceCount ??= list.filter(q => q.t === 'face').length); if (faceIndex++ % Math.ceil(nf / 80)) continue;
        const c = faceCorners(solidFaces(m.solids![l.el].n)[l.face]).map(n => this.P(m, n)), cen = mul(c.reduce((a, q) => add(a, q), v()), 1 / c.length);
        const dir = l.dir ? unit(v(l.dir[0], l.dir[1], l.dir[2])) : mul(unit(cross(sub(c[1], c[0]), sub(c[2], c[0]))), -1), d = mul(dir, L * 0.45 * l.p / maxQ), into = l.p * dot(dir, unit(cross(sub(c[1], c[0]), sub(c[2], c[0])))) < 0;
        if (into) this.arrow(sub(cen, d), cen, C.load, 0.3); else this.arrow(cen, add(cen, d), C.load, 0.3);
        if (values && faceIndex === 1) this.label(into ? sub(cen, d) : add(cen, d), `${fmtNum(Math.abs(l.p) / this.u.pressure.f, 4)} ${this.u.pressure.label}`, 'load', undefined, 2);
      } else if (l.t === 'pressure' && shown < 1500) {
        const s = m.shells[l.el]; let cen = v(); for (const n of s.n) cen = add(cen, this.P(m, n)); cen = mul(cen, 1 / s.n.length);
        const p0 = this.P(m, s.n[0]), p1 = this.P(m, s.n[1]), p2 = this.P(m, s.n[2]);
        const dir = l.dir ? unit(v(l.dir[0], l.dir[1], l.dir[2])) : unit(cross(sub(p1, p0), sub(p2, p0)));
        const d = mul(dir, L * 0.45 * Math.sign(l.p) * Math.abs(l.p) / maxQ);
        // A sample of the loaded elements is enough to show a pressure; an arrow on every element hides the surface.
        if (m.shells.length <= 150 || l.el % Math.ceil(m.shells.length / 150) === 0) { this.arrow(sub(cen, d), cen, C.load, 0.3); shown++; }
      }
    }
    // Each distinct line-load value is labelled once, on the middle one of the members that carry it.
    if (band.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(band, 3)); const o3 = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: C.load, side: THREE.DoubleSide, transparent: true, opacity: 0.12, depthWrite: false })); o3.renderOrder = 1; this.group.add(o3); }
    // Equal point loads on many nodes (a loaded chord, a roof grid) are labelled once as well.
    for (const [text, at] of pointLabels) for (const q of at.length > 2 ? [at[Math.floor(at.length / 2)]] : at) this.label(q.mid, at.length > 2 ? `${text} each` : text, 'load', undefined, 2, sub(q.mid, q.base));
    for (const [text, at] of lineLabels) { const q = at[Math.floor(at.length / 2)]; this.label(q.mid, text, 'load', undefined, 2, sub(q.mid, q.base)); }
    const pr = list.find(l => l.t === 'pressure');
    if (pr && pr.t === 'pressure' && values) { const s = m.shells[pr.el]; this.label(this.P(m, s.n[0]), `${fmtNum(Math.abs(pr.p) / this.u.pressure.f, 4)} ${this.u.pressure.label}`, 'load', undefined, 2); }
    if (list.some(l => l.t === 'gravity')) this.info.push('Self-weight is included in this load case.');
  }

  /** The outer surface of the solids: colored by `vals` (one value per place of solidSlots) between lo and hi, and moved by the displacements U. */
  private solids(m: FEModel, nodeId: string, o: { hi?: boolean; U?: Float64Array; scale?: number; vals?: Float64Array; lo?: number; top?: number }): void {
    const f = 1 / this.u.len.f, faces = outerFacesOf(m), slots = solidSlots(m), side = smoothSides(m), at = new Map<number, number>(), used: number[] = [], owner: number[] = [], polys: number[][] = [], edges = new Map<string, number>(), seg: number[] = [], sharp: number[] = [];
    // A vertex on a sharp edge is drawn once for every side of the body, so that each side has its own shading.
    const vert = (q: number, g: number) => { const key = q * side.count + g; let i = at.get(key); if (i === undefined) { i = used.length; at.set(key, i); used.push(q); } return i; };
    faces.forEach((fc, j) => {
      const n = m.solids![fc.el].n, g = side.of[j], v2 = new Map(fc.n.map(k => [k, vert(slots.el[fc.el][n.indexOf(k)], g)]));
      for (const p of facePieces(fc.n)) { polys.push(p.map(k => v2.get(k)!)); for (let k = 0; k < p.length - 2; k++) owner.push(fc.el); }
      const c = faceCorners(fc.n); c.forEach((a, k) => { const b = c[(k + 1) % c.length], key = a < b ? `${a},${b}` : `${b},${a}`, was = edges.get(key); if (was === undefined) edges.set(key, g); else if (was !== g) edges.set(key, -1); });
    });
    const base = new Float32Array(3 * used.length), delta = new Float32Array(3 * used.length);
    used.forEach((q, i) => { const n = slots.node[q]; for (let d = 0; d < 3; d++) { base[3 * i + d] = m.nodes[3 * n + d] * f; if (o.U) delta[3 * i + d] = o.U[6 * n + d] * (o.scale ?? 0) * f; } });
    const pos = Array.from(base, (x, i) => x + delta[i]), all = new Float32Array(m.nodes.length); for (let i = 0; i < all.length; i++) all[i] = (m.nodes[i] + (o.U ? o.U[6 * Math.floor(i / 3) + i % 3] * (o.scale ?? 0) : 0)) * f;
    let colors: Float32Array | undefined;
    if (o.vals) { colors = new Float32Array(3 * used.length); const col = new THREE.Color(), lo = o.lo!, hi = o.top!; used.forEach((q, i) => { col.set(rampColor(hi > lo ? (o.vals![q] - lo) / (hi - lo) : 0.5)); colors!.set([col.r, col.g, col.b], 3 * i); }); }
    const o3 = this.mesh({ k: 'mesh', v: pos, f: polys }, o.hi ? C.hi : C.solid, { colors, edges: false });
    o3.userData.solid = true; if (nodeId) { o3.userData.pick = { kind: 'solid', tri: owner, nodeId }; this.pickables.push(o3); }
    for (const [e, g] of edges) { const [a, b] = e.split(',').map(Number), l = g === -1 ? sharp : faces.length < 30000 ? seg : null; l?.push(all[3 * a], all[3 * a + 1], all[3 * a + 2], all[3 * b], all[3 * b + 1], all[3 * b + 2]); }
    const ink = this.dark ? 0x10141a : 0x3a4350; if (seg.length) this.lines(seg, ink, faces.length > 1500 ? 0.16 : 0.35).userData.edgeOf = o3; if (sharp.length) this.lines(sharp, ink, 0.65).userData.edgeOf = o3;
    if (o.U) { const attr = o3.geometry.getAttribute('position') as THREE.BufferAttribute; this.morphs.push({ array: attr.array as Float32Array, touch: () => { attr.needsUpdate = true; }, base, delta }); }
    this.cuts.push({ m, pos: all, vals: o.vals, lo: o.lo ?? 0, hi: o.top ?? 1, owner: nodeId });
  }
  /** Solids that a section plane can cut, and the faces of the cut that are shown. */
  private cuts: { m: FEModel; pos: Float32Array; vals?: Float64Array; lo: number; hi: number; owner: string }[] = []; private caps: THREE.Mesh[] = [];
  /** Close the solids where the section plane cuts them, colored by the result inside. `null` takes the cut away. The side with n · x > d is the one that is cut off. */
  setCut(n: [number, number, number] | null, d = 0): void {
    for (const c of this.caps) { this.group.remove(c); c.geometry.dispose(); (c.material as THREE.Material).dispose(); } this.caps = [];
    if (!n || this.animated) return;
    for (const q of this.cuts) {
      const r = cutSolids(q.m, q.pos, n, d - 1e-5 * this.size, q.vals); if (!r.val.length) continue;
      const g = new THREE.BufferGeometry(), col = new THREE.Color(); g.setAttribute('position', new THREE.BufferAttribute(r.xyz, 3));
      if (q.vals) { const c = new Float32Array(3 * r.val.length); r.val.forEach((x, i) => { col.set(rampColor(q.hi > q.lo ? (x - q.lo) / (q.hi - q.lo) : 0.5)); c.set([col.r, col.g, col.b], 3 * i); }); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); }
      const nrm = new Float32Array(r.xyz.length); for (let i = 0; i < nrm.length; i++) nrm[i] = n[i % 3]; g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
      const o = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: q.vals ? 0xffffff : 0x8f979f, vertexColors: !!q.vals, side: THREE.DoubleSide, roughness: 0.9, metalness: 0 })); o.userData.cap = true; this.caps.push(o); this.group.add(o);
    }
  }
  /** Staged construction: groups with the structure at each moment, shown one after the other by the animation. */
  private stageGroups: THREE.Group[] = [];
  /** Number of frames of the animation, and how long each one is shown (ms). */
  get frameCount(): number { return this.stageGroups.length || this.frameTotal || (this.frameDeltas?.length ?? 0); }
  get frameTime(): number { return this.stageGroups.length ? 1100 : 50; }
  /** A staged construction result: only the parts in place at the chosen moment, at one displacement scale for all moments. */
  private staged(r: FEResult, o: ViewOptions, nodeId: string): void {
    const m = r.model, nn = nodeCount(m), n = r.cases.length, ci = Math.min(Math.max(0, o.caseIndex), n - 1);
    for (let i = 0; i < nn; i++) this.track(this.P(m, i));
    let umax = 0; for (const c of r.cases) for (let i = 0; i < nn; i++) umax = Math.max(umax, Math.hypot(c.u[6 * i], c.u[6 * i + 1], c.u[6 * i + 2]));
    const scale = o.scale > 0 ? o.scale : umax > 0 ? 0.05 * this.size * this.u.len.f / umax : -1;
    const draw = (k: number, animate: boolean) => {
      const from = this.pickables.length, v1 = stageView(r, k), lists: Record<string, number[]> = { beam: v1.beams, shell: v1.shells, solid: v1.solids };
      this.result(v1.result, { ...o, caseIndex: 0, scale, animate: false, values: o.values && !animate }, nodeId);
      for (const p of this.pickables.slice(from)) { const pk = p.userData.pick, l = lists[pk.kind]; if (!l) continue; for (const key of ['ids', 'tri']) if (pk[key]) pk[key] = pk[key].map((i: number) => (i >= 0 ? l[i] : i)); }
    };
    if (!o.animate || n < 2) { draw(ci, false); return; }
    // At most 40 moments, evenly spread; every one is a complete drawing in its own group.
    this.finish();
    const all = this.group, show = Array.from({ length: Math.min(n, 40) }, (_, i) => Math.round(i * (n - 1) / (Math.min(n, 40) - 1)));
    for (const k of show) {
      const g = new THREE.Group(); this.group = g;
      try { draw(k, true); this.finish(); } finally { this.group = all; }
      g.visible = k === show[0]; all.add(g); this.stageGroups.push(g);
    }
    this.pickables = this.pickables.filter(p => !this.stageGroups.some(g => g.children.includes(p)));
    this.info = [`Staged construction, ${show.length} moments from day ${fmtNum(r.staged!.cases[0].day, 4)} to day ${fmtNum(r.staged!.cases[n - 1].day, 4)}`];
    this.animated = true;
  }

  // ---- results -------------------------------------------------------------------------
  result(r: FEResult, o: ViewOptions, nodeId = ''): void {
    this.seen(r.model); this.lone(r.model);
    if (r.staged) { this.staged(r, o, nodeId); return; }
    const m = r.model, f = 1 / this.u.len.f, nn = nodeCount(m);
    for (let i = 0; i < nn; i++) this.track(this.P(m, i));
    const size = this.size;
    const isMode = r.modes.length > 0 && (r.kind === 'modal' || r.kind === 'buckling');
    const mode = isMode ? r.modes[Math.min(Math.max(0, o.mode), r.modes.length - 1)] : null;
    const cr: CaseResult | null = mode ? null : r.cases[Math.min(Math.max(0, o.caseIndex), r.cases.length - 1)] ?? null;
    const U = mode ? mode.shape : cr ? cr.u : new Float64Array(6 * nn);
    let umax = 0; for (let i = 0; i < nn; i++) umax = Math.max(umax, Math.hypot(U[6 * i], U[6 * i + 1], U[6 * i + 2]));
    // Members divided for the analysis also move between their nodes.
    const atNodes = umax, inner = mode?.fine?.shape ?? cr?.fine?.c.u; if (inner) for (let i = nn; i < inner.length / 6; i++) umax = Math.max(umax, Math.hypot(inner[6 * i], inner[6 * i + 1], inner[6 * i + 2]));
    // Automatic scale: the largest displacement is drawn as 5 % of the model size. A large-displacement result is
    // drawn at true scale, since its deformed shape is the equilibrium geometry itself.
    const nl = r.kind === 'nonlinear', envelope = r.kind === 'spectrum' && o.caseIndex === 0;
    // A time history animates through its frames: one scale for all of them, from the largest displacement of any.
    const frames = r.kind === 'history' && o.animate ? r.cases.slice(1) : null;
    if (frames) for (const c of frames) for (let i = 0; i < nn; i++) umax = Math.max(umax, Math.hypot(c.u[6 * i], c.u[6 * i + 1], c.u[6 * i + 2]));
    const scale = !o.deformed || envelope ? 0 : o.scale > 0 ? o.scale : nl ? 1 : umax > 0 ? (0.05 * size * this.u.len.f) / umax : 0;
    this.info.push((mode ? mode.label : cr ? `Case ${cr.name}` : '') + (scale > 0 && !(mode && r.twist) ? ` · deformation ${nl && scale === 1 ? 'at true scale' : `×${fmtNum(scale, 3)}`}${mode ? '' : `, largest ${inner && umax > 1.001 * atNodes ? `at the nodes ${fmtNum(atNodes / this.u.dim.f, 4)}, inside members ${fmtNum(umax / this.u.dim.f, 4)}` : fmtNum(umax / this.u.dim.f, 4)} ${this.u.dim.label}`}` : ''));
    this.animated = !!o.animate && scale > 0;
    // A large-displacement shape has no mirror image, so like a pushover it grows from the start.
    this.ramp = r.kind === 'pushover' || r.kind === 'nonlinear';
    if (envelope) this.info.push('Combined values are envelopes of absolute values, so no deformed shape is drawn; pick a mode in the case list to see its shape.');
    if (mode && r.twist && o.sections && this.solid && m.beams.length <= 1500) { drawTwist(this, r, Math.min(Math.max(0, o.mode), r.modes.length - 1), o, this.u, this.dark, nodeId); if (!m.shells.length && !m.solids?.length && m.beams.every(b => b.type === 'beam')) { this.skin = true; this.annotate(() => { if (o.supports !== false) this.supports(m, size); if (o.nodes) this.nodeNumbers(m); if (o.localAxes) this.localAxes(m, size); }); return; } }
    if (mode && r.kind === 'buckling' && !r.twist && m.beams.some(b => b.type === 'beam' && m.sections[b.sec].J < 0.1 * m.sections[b.sec].Iz)) this.info.push('Modes in which members twist were not searched: see "Warping and Twist" in Buckling Analysis.');
    const diagram = !!cr && o.diagram !== 'none' && DIAGRAM_INDEX[o.diagram] !== undefined;
    // The structure itself is drawn as it was built (bold lines, or solid sections); the deflected shape is a
    // dashed line on top of it. A mode, and everything that is animated, is the other way around: the deflected members are solid and a
    // thin dashed line shows where they were. Shells show their deflected surface, with the outline of where they were.
    if (o.undeformed && scale > 0 && m.shells.length) {
      const g: ms.Mesh = { k: 'mesh', v: m.nodes.map(x => x * f), f: m.shells.map(s => s.n) }, seg: number[] = [];
      for (const [a, b] of outline(g)) seg.push(g.v[3 * a], g.v[3 * a + 1], g.v[3 * a + 2], g.v[3 * b], g.v[3 * b + 1], g.v[3 * b + 2]);
      this.lines(seg, C.ghost, 0.35);
    }

    // While an animation plays, members with sections and devices move as solids instead of a dashed line.
    const nodal = (u: ArrayLike<number>) => (n: number): V3 => mul(v(u[6 * n], u[6 * n + 1], u[6 * n + 2]), scale * f);
    const move: Mover | undefined = (this.animated || (!!mode && scale > 0)) && o.sections && this.solid && m.beams.length + (m.links?.length ?? 0) <= 1200 ? { U: nodal(U), frames: frames ? frames.map(c => nodal(c.u)) : null } : undefined;
    this.springsAndMasses(m, move);
    // Line elements: sampled deflected curves.
    const nSeg = 8, util = o.utilization && cr ? r.design?.util ?? m.beams.map((_, e) => post.memberUtilization(m, cr, e).util) : null;
    if (m.beams.length) {
      const base: number[] = [], delta: number[] = [], colors: number[] = [], ids: number[] = [], straight: number[] = [], straightColors: number[] = [];
      const col = new THREE.Color();
      m.beams.forEach((b, e) => {
        const [a, c] = beamEnds(m, b);
        const pts: V3[] = [], dsp: V3[] = [];
        for (let i = 0; i <= nSeg; i++) {
          const t = i / nSeg, p0 = add(mul(a, 1 - t), mul(c, t));
          let d: V3;
          // Large-displacement results: straight between the displaced nodes (the small-rotation curve does not apply).
          if (cr && !nl) d = sub(post.memberDeflected(m, cr, e, t, 1), p0);
          else {
            const fine = mode ? mode.fine : cr?.fine, L = fine && fine.n[e] > 1 ? post.kinOf(m, e).L : 0, q = L ? pieceAt(fine!, e, t * L, L) : null;
            const fm = q ? fine!.model : m, fb = q ? fm.beams[q.e] : b, W = q ? (mode ? mode.fine!.shape : cr!.fine!.c.u) : U, s = q ? Math.min(1, q.x * fine!.n[e] / L) : t, n1 = fb.n[0], n2 = fb.n[1];
            d = add(mul(v(W[6 * n1], W[6 * n1 + 1], W[6 * n1 + 2]), 1 - s), mul(v(W[6 * n2], W[6 * n2 + 1], W[6 * n2 + 2]), s)); if (!nl) d = this.hermite(fm, fb, W, s) ?? d;
          }
          pts.push(mul(p0, f)); dsp.push(mul(d, scale * f));
        }
        if (util) col.set(rampColor(Math.min(1, util[e]))); else col.set(this.memberColor(b.type));
        if (cr?.active && !cr.active[e]) col.set(0xb8bec7);
        for (let i = 0; i < nSeg; i++) for (const k of [i, i + 1]) { base.push(pts[k].x, pts[k].y, pts[k].z); delta.push(dsp[k].x, dsp[k].y, dsp[k].z); colors.push(col.r, col.g, col.b); }
        for (let i = 0; i < nSeg; i++) ids.push(e);
        straight.push(pts[0].x, pts[0].y, pts[0].z, pts[nSeg].x, pts[nSeg].y, pts[nSeg].z); straightColors.push(col.r, col.g, col.b, col.r, col.g, col.b);
      });
      const pos = new Float32Array(base.length);
      for (let i = 0; i < pos.length; i++) pos[i] = base[i] + delta[i];
      const members = move ? this.fat(straight, { color: this.dark ? 0x9aa6b6 : 0x5b6675, width: 1.5, dash: size * 0.011, overlay: true, opacity: o.undeformed ? 1 : 0 }) : this.fat(straight, { colors: straightColors, width: 2.8 });
      members.userData.pick = { kind: 'beam', ids: m.beams.map((_, e) => e), nodeId }; this.pickables.push(members);
      this.skin = false;
      const curve: V3[][] = move ? m.beams.map((_, e) => Array.from({ length: nSeg + 1 }, (_, i) => { const k = 3 * (e * 2 * nSeg + (i === 0 ? 0 : 2 * i - 1)); return v(delta[k], delta[k + 1], delta[k + 2]); })) : [];
      if (move) this.movingSolids(m, nodeId, move, nSeg, (e, i) => curve[e][i], util || cr?.active ? m.beams.map((b, e) => (cr?.active && !cr.active[e] ? 0xb8bec7 : util ? rampColor(Math.min(1, util[e])) : materialColor(m.materials[b.mat]))) : undefined);
      else if (o.sections) this.sectionSolids(m, false, nodeId, util || cr?.active ? m.beams.map((b, e) => (cr?.active && !cr.active[e] ? 0xb8bec7 : util ? rampColor(Math.min(1, util[e])) : materialColor(m.materials[b.mat]))) : undefined);
      if (frames) this.frameNames = frames.map(fc => fc.name);
      if (scale > 0 && !move) {
        const o3 = this.fat(Array.from(pos), { color: this.dark ? 0x9fc0ff : 0x1d4ed8, width: 1.9, dash: size * 0.011, overlay: true });
        o3.frustumCulled = false;
        o3.userData.pick = { kind: 'beam', ids, nodeId }; this.pickables.push(o3);
        const buf = (o3.geometry.getAttribute('instanceStart') as THREE.InterleavedBufferAttribute).data;
        this.morphs.push({ array: buf.array as Float32Array, touch: () => { buf.needsUpdate = true; }, base: Float32Array.from(base), delta: Float32Array.from(delta) });
        if (frames) {
          // Each frame of the record: the member lines between the displaced nodes (straight, like the base shape's sampling).
          this.frameDeltas = frames.map(fc => { const out = new Float32Array(delta.length); let k = 0; m.beams.forEach(bm => { const [n1, n2] = bm.n; for (let i = 0; i < nSeg; i++) for (const j of [i, i + 1]) { const t = j / nSeg; for (let c = 0; c < 3; c++) out[k++] = scale * f * ((1 - t) * fc.u[6 * n1 + c] + t * fc.u[6 * n2 + c]); } }); return out; });
          this.frameMorph = this.morphs[this.morphs.length - 1];
          this.frameNames = frames.map(fc => fc.name);
        }
      }
      if (util) this.legend = { title: r.design?.title ?? 'Utilization (stress-based, simplified)', min: 0, max: 1, unit: '' };
    }
    if (r.pushover && cr) this.hingeMarks(m, r, Math.min(Math.max(0, o.caseIndex), r.cases.length - 1), cr, scale);
    // Solids and shells: deformed surface, optionally colored by a result quantity, on one scale when both have it.
    let range: { lo: number; hi: number } | null = null, solidVals: Float64Array | null = null;
    if (m.solids?.length && o.contour !== 'none' && (o.contour in SOLID_QUANTITIES || o.contour in EXTRA_QUANTITIES) && (cr || mode)) {
      solidVals = cr && o.contour === 'err' ? errorAtNodes(m, cr) : solidNodalValues(m, cr ?? { u: mode!.shape }, cr ? o.contour as SolidQuantity : 'disp');
      range = { lo: Infinity, hi: -Infinity }; const sl = solidSlots(m); for (const fc of outerFacesOf(m)) { const n = m.solids[fc.el].n; for (const k of fc.n) { const x = solidVals[sl.el[fc.el][n.indexOf(k)]]; range.lo = Math.min(range.lo, x); range.hi = Math.max(range.hi, x); } }
      if (envelope && ['vonMises', 's1', 's2', 's3'].includes(o.contour)) this.info.push('Principal and von Mises stresses of a combination of modes are made from envelopes of the components; they are not stresses of one state.');
    }
    if (m.shells.length) {
      const base = new Float32Array(3 * nn), delta = new Float32Array(3 * nn);
      for (let i = 0; i < nn; i++) for (let d = 0; d < 3; d++) { base[3 * i + d] = m.nodes[3 * i + d] * f; delta[3 * i + d] = U[6 * i + d] * scale * f; }
      const pos = new Float32Array(3 * nn); for (let i = 0; i < pos.length; i++) pos[i] = base[i] + delta[i];
      const mesh: ms.Mesh = { k: 'mesh', v: Array.from(pos), f: m.shells.map(s => s.n) };
      let colors: Float32Array | undefined;
      if (o.contour !== 'none' && o.contour in CONTOUR_NAMES && (cr || mode)) {
        const q = o.contour as post.ShellQuantity;
        const vals = cr ? post.shellNodalValues(m, cr, q, o.layer) : Float64Array.from({ length: nn }, (_, i) => Math.hypot(U[6 * i], U[6 * i + 1], U[6 * i + 2]));
        const used = new Uint8Array(nn); for (const s of m.shells) for (const n of s.n) used[n] = 1;
        let lo = range?.lo ?? Infinity, hi = range?.hi ?? -Infinity; for (let i = 0; i < nn; i++) if (used[i]) { lo = Math.min(lo, vals[i]); hi = Math.max(hi, vals[i]); }
        range = { lo, hi };
        colors = new Float32Array(3 * nn); const col = new THREE.Color();
        for (let i = 0; i < nn; i++) { col.set(rampColor(hi > lo ? (vals[i] - lo) / (hi - lo) : 0.5)); colors[3 * i] = col.r; colors[3 * i + 1] = col.g; colors[3 * i + 2] = col.b; }
        const kind = ['disp', 'ux', 'uy', 'uz'].includes(q) ? 'dim' : ['vonMises', 's1', 's2'].includes(q) ? 'stress' : /^M/.test(q) ? 'momentPerLen' : 'forcePerLen';
        const un = (this.u as any)[kind];
        if (cr) this.legend = { title: `${CONTOUR_NAMES[q] ?? q}${kind === 'stress' ? ` (${o.layer})` : ''}`, min: lo / un.f, max: hi / un.f, unit: un.label };
      }
      const o3 = this.mesh(mesh, C.shell, { colors, edges: m.shells.length < 20000 });
      o3.userData.pick = { kind: 'shell', tri: this.triMap(mesh), nodeId }; this.pickables.push(o3);
      const attr = o3.geometry.getAttribute('position') as THREE.BufferAttribute;
      this.morphs.push({ array: attr.array as Float32Array, touch: () => { attr.needsUpdate = true; }, base, delta });
      if (o.principal && cr && m.shells.length <= 3000) {
        const sp: number[] = [], sn: number[] = [], h = size * 0.012;
        m.shells.forEach((_, s) => { const pr = post.shellPrincipal(m, cr, s, o.layer), c = mul(pr.o, f); for (const [d, val] of [[pr.d1, pr.s1], [pr.d2, pr.s2]] as [V3, number][]) { const a = add(c, mul(d, h)), b = sub(c, mul(d, h)); (val >= 0 ? sp : sn).push(a.x, a.y, a.z, b.x, b.y, b.z); } });
        if (sp.length) this.lines(sp, C.pos); if (sn.length) this.lines(sn, C.neg);
      }
    }
    if (m.solids?.length) {
      this.solids(m, nodeId, { U, scale, ...(solidVals && range ? { vals: solidVals, lo: range.lo, top: range.hi } : {}) });
      if (solidVals && range && cr) {
        const q = o.contour as SolidQuantity, plain = q === 'peq' || q === 'err', un = plain ? { f: 1, label: '' } : ['disp', 'ux', 'uy', 'uz'].includes(q) ? this.u.dim : this.u.stress; this.legend = { title: quantityName(q), min: range.lo / un.f, max: range.hi / un.f, unit: un.label };
        // The place of the largest value.
        if (q !== 'err' && !this.animated) { const sl = solidSlots(m); let k = -1, big = -Infinity; for (const fc of outerFacesOf(m)) { const n = m.solids[fc.el].n; for (const i of fc.n) { const j = sl.el[fc.el][n.indexOf(i)], x = Math.abs(solidVals[j]); if (x > big) { big = x; k = j; } } } if (k >= 0 && big > 0) { const n = sl.node[k], p = v(...[0, 1, 2].map(d => (m.nodes[3 * n + d] + U[6 * n + d] * scale) * f) as [number, number, number]); this.points([p], 0x111111, 7).renderOrder = 5; this.label(p, `${solidVals[k] < 0 ? 'min' : 'max'} ${fmtNum(solidVals[k] / un.f, 4)}${un.label ? ` ${un.label}` : ''}`, 'react', undefined, 9); } }
      }
    }
    this.reach.clear();
    this.annotate(() => {
      if (o.supports !== false) this.supports(m, size, move);
      if (o.loads && cr && !mode) this.loads(m, Math.min(o.caseIndex, m.cases.length - 1), size, o.values);
      if (cr && diagram) this.diagrams(m, cr, o.diagram, size, o.values);
      if (cr && o.reactions) this.reactions(m, cr, size, o.values);
      if (o.nodes) this.nodeNumbers(m);
      if (o.localAxes) this.localAxes(m, size);
    });
    // The equilibrium check is always in the inspector; it is only repeated here when it is not satisfied.
    if (cr && cr.equilibrium.relError > 1e-6) this.info.push(`Check the model: applied loads and reactions differ by ${fmtNum(cr.equilibrium.error / this.u.force.f, 3)} ${this.u.force.label}.`);
  }
  /** Cubic interpolation of a mode shape along a beam from its nodal translations and rotations. */
  private hermite(m: FEModel, b: FEModel['beams'][number], U: ArrayLike<number>, t: number): V3 | null {
    if (b.type !== 'beam') return null;
    const [a, c] = beamEnds(m, b), L = len(sub(c, a)), R = memberAxes(a, c, b.ref, b.angle);
    const loc = (n: number, off: number) => [0, 1, 2].map(i => R[3 * i] * U[6 * n + off] + R[3 * i + 1] * U[6 * n + off + 1] + R[3 * i + 2] * U[6 * n + off + 2]);
    const u1 = loc(b.n[0], 0), r1 = loc(b.n[0], 3), u2 = loc(b.n[1], 0), r2 = loc(b.n[1], 3);
    const N1 = 1 - 3 * t * t + 2 * t ** 3, N2 = L * (t - 2 * t * t + t ** 3), N3 = 3 * t * t - 2 * t ** 3, N4 = L * (-t * t + t ** 3);
    const ul = u1[0] + (u2[0] - u1[0]) * t, vl = N1 * u1[1] + N2 * r1[2] + N3 * u2[1] + N4 * r2[2], wl = N1 * u1[2] - N2 * r1[1] + N3 * u2[2] - N4 * r2[1];
    return v(R[0] * ul + R[3] * vl + R[6] * wl, R[1] * ul + R[4] * vl + R[7] * wl, R[2] * ul + R[5] * vl + R[8] * wl);
  }
  /**
   * Member force diagram: a filled band along each member, blue where the value is positive and red
   * where it is negative, split exactly at the zero crossings. Values are written at member ends and
   * at an extreme inside a member; the largest one is bold.
   */
  private diagrams(m: FEModel, cr: CaseResult, which: string, size: number, values: boolean): void {
    const k = DIAGRAM_INDEX[which], f = 1 / this.u.len.f, n = 10, un = k < 3 ? this.u.force : this.u.moment;
    let maxAbs = 0, lo = Infinity, hi = -Infinity;
    const st = m.beams.map((_, e) => { const s = post.memberStations(m, cr, e, n); for (const x of s.f) { maxAbs = Math.max(maxAbs, Math.abs(x[k])); lo = Math.min(lo, x[k]); hi = Math.max(hi, x[k]); } return s; });
    if (maxAbs <= 0) { this.info.push(`${which} is zero everywhere in this case.`); return; }
    const amp = size * 0.085 / maxAbs, tiny = 1e-9 * maxAbs;
    const fill: Record<'pos' | 'neg', number[]> = { pos: [], neg: [] }, edge: Record<'pos' | 'neg', number[]> = { pos: [], neg: [] }, ord: Record<'pos' | 'neg', number[]> = { pos: [], neg: [] };
    const push = (arr: number[], ...ps: V3[]) => { for (const p of ps) arr.push(p.x, p.y, p.z); };
    const ordinates = m.beams.length * n <= 4000;
    const cands: { p: V3; val: number; off: V3 }[] = [];
    // Where two elements of one straight member meet, the value is written only if it is a local peak;
    // otherwise a member split into many elements would be covered in numbers.
    const atNode = new Map<number, number[]>(), supported = new Set(m.supports.map(sp => sp.node));
    m.beams.forEach((b, e) => { for (const nd of b.n) { const l = atNode.get(nd); if (l) l.push(e); else atNode.set(nd, [e]); } });
    const axis = (e: number) => { const [a, c] = beamEnds(m, m.beams[e]); return unit(sub(c, a)); };
    /** For an element end inside a straight chain: the value at the far end of the neighbouring element; otherwise null. */
    const neighbourFar = (e: number, end: 0 | 1): number | null => {
      const nd = m.beams[e].n[end], list = atNode.get(nd)!;
      if (list.length !== 2 || supported.has(nd)) return null;
      const o = list[0] === e ? list[1] : list[0], d1 = axis(e), d2 = axis(o);
      if (Math.abs(d1.x * d2.x + d1.y * d2.y + d1.z * d2.z) < 0.999) return null;
      return st[o].f[m.beams[o].n[0] === nd ? n : 0][k];
    };
    // Axial force in bars (truss and cable members) is shown by color and line weight instead of a band:
    // blue for tension, red for compression, in three weights. Bands on every diagonal of a truss overlap.
    const bars: Record<string, number[]> = {};
    m.beams.forEach((b, e) => {
      const [a, c] = beamEnds(m, b), R = memberAxes(a, c, b.ref, b.angle);
      if (which === 'N' && b.type !== 'beam') {
        const x = st[e].f[n / 2][k];
        if (Math.abs(x) <= tiny) return;
        const key = (x >= 0 ? 'pos' : 'neg') + (Math.abs(x) > 0.66 * maxAbs ? 3 : Math.abs(x) > 0.33 * maxAbs ? 2 : 1), pa = mul(a, f), pc = mul(c, f);
        (bars[key] ??= []).push(pa.x, pa.y, pa.z, pc.x, pc.y, pc.z);
        cands.push({ p: mul(add(pa, pc), 0.5), val: x, off: v(R[6], R[7], R[8]) });
        return;
      }
      // Moments are drawn on the tension side; forces along local z (Vy along local y).
      const dir = which === 'Vy' ? v(R[3], R[4], R[5]) : which === 'Mz' ? mul(v(R[3], R[4], R[5]), -1) : which === 'My' ? mul(v(R[6], R[7], R[8]), -1) : v(R[6], R[7], R[8]);
      const val = (i: number) => st[e].f[i][k], at = (t: number) => mul(add(mul(a, 1 - t), mul(c, t)), f), top = (t: number, x: number) => add(at(t), mul(dir, x * amp));
      for (let i = 0; i < n; i++) {
        const v0 = val(i), v1 = val(i + 1), t0 = i / n, t1 = (i + 1) / n;
        const piece = (ta: number, va: number, tb: number, vb: number) => { const key = va + vb >= 0 ? 'pos' : 'neg', pa = at(ta), pb = at(tb), qa = top(ta, va), qb = top(tb, vb); push(fill[key], pa, pb, qb, pa, qb, qa); push(edge[key], qa, qb); };
        if (v0 * v1 < 0 && Math.abs(v0) > tiny && Math.abs(v1) > tiny) { const tz = t0 + (t1 - t0) * v0 / (v0 - v1); piece(t0, v0, tz, 0); piece(tz, 0, t1, v1); } else piece(t0, v0, t1, v1);
      }
      for (let i = 0; i <= n; i++) { const x = val(i); if (Math.abs(x) <= tiny) continue; if (ordinates || i === 0 || i === n) push(ord[x >= 0 ? 'pos' : 'neg'], at(i / n), top(i / n, x)); }
      // Label candidates: both ends, and the largest value inside the member when it exceeds both ends.
      let im = 0, vmin = Infinity, vmax = -Infinity; for (let i = 0; i <= n; i++) { if (Math.abs(val(i)) > Math.abs(val(im))) im = i; vmin = Math.min(vmin, val(i)); vmax = Math.max(vmax, val(i)); }
      // A value that is constant along the member (an axial force in a truss bar) is written once, at mid-length.
      if (vmax - vmin < 0.01 * maxAbs) { const x = val(n / 2); if (Math.abs(x) > 0.02 * maxAbs) cands.push({ p: top(0.5, x), val: x, off: mul(dir, Math.sign(x)) }); return; }
      for (const i of new Set([0, n, im])) {
        const x = val(i);
        if (Math.abs(x) <= 0.02 * maxAbs) continue;
        if (i === 0 || i === n) { const far = neighbourFar(e, i === 0 ? 0 : 1); if (far !== null && !(Math.abs(x) >= Math.abs(far) && Math.abs(x) >= Math.abs(val(n - i)) && Math.abs(x) > 1.005 * Math.min(Math.abs(far), Math.abs(val(n - i))))) continue; }
        else if (Math.abs(x) <= 1.02 * Math.max(Math.abs(val(0)), Math.abs(val(n)))) continue;
        cands.push({ p: top(i / n, x), val: x, off: mul(dir, Math.sign(x)) });
      }
    });
    for (const key of ['pos', 'neg'] as const) {
      const color = key === 'pos' ? C.pos : C.neg;
      if (fill[key].length) {
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(fill[key], 3));
        // Diagrams are an overlay: they are not hidden by the solid members they start from.
        const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.22, depthWrite: false, depthTest: false }));
        mesh.renderOrder = 4; this.group.add(mesh);
        for (let i = 0; i < fill[key].length; i += 3) this.track(v(fill[key][i], fill[key][i + 1], fill[key][i + 2]));
      }
      if (edge[key].length) this.fat(edge[key], { color, width: 1.6, overlay: true });
      if (ord[key].length) { const o3 = this.lines(ord[key], color, 0.45); (o3.material as THREE.Material).depthTest = false; o3.renderOrder = 5; }
    }
    for (const [key, seg] of Object.entries(bars)) { const o3 = this.fat(seg, { color: key.startsWith('pos') ? C.pos : C.neg, width: 1.2 + 1.5 * Number(key.slice(3)) }); o3.material.depthTest = false; o3.renderOrder = 3; }
    if (values && cands.length && m.beams.length <= 150) {
      const peak = cands.reduce((best, c) => (Math.abs(c.val) > Math.abs(best.val) ? c : best), cands[0]);
      for (const c of cands) { const strong = Math.abs(c.val) >= 0.999 * Math.abs(peak.val); this.label(c.p, fmtNum(c.val / un.f, 3), strong ? 'diag strong' : 'diag', undefined, strong ? 3 : 1 + Math.abs(c.val) / maxAbs, c.off); }
    }
    const name: Record<string, string> = { N: 'Axial force N', Vy: 'Shear force Vy', Vz: 'Shear force Vz', T: 'Torsion T', My: 'Bending moment My', Mz: 'Bending moment Mz' };
    const clean = (x: number) => (Math.abs(x) < 1e-9 * maxAbs ? 0 : x / un.f);
    this.info.push(`${name[which]}: ${fmtNum(clean(lo), 4)} to ${fmtNum(clean(hi), 4)} ${un.label} (${which === 'N' ? 'blue tension, red compression' : 'blue +, red −'}${which.startsWith('M') ? ', drawn on the tension side' : ''}${Object.keys(bars).length ? '; a heavier line is a larger force' : ''})`);
  }
  /**
   * Reactions, one arrow for each global direction (X, Y, Z) and one curved arrow for each moment axis, as they are
   * listed in the tables. An arrow is drawn beside the support symbol, on the side without a member: it points at the
   * node where the support pushes and away from it where the support pulls. Components below 1/1000 of the largest
   * reaction are left out of the drawing; the tables have them. With more than 24 supports only the largest component at each one has its value written.
   */
  private reactions(m: FEModel, cr: CaseResult, size: number, values: boolean): void {
    if (m.solids?.length && m.supports.length > 80) this.info.push(`Reactions add up to (${cr.equilibrium.reactions.map(x => fmtNum(Math.abs(x) < 1e-9 * Math.hypot(...cr.equilibrium.reactions) ? 0 : x / this.u.force.f, 4)).join(', ')}) ${this.u.force.label}`);
    let maxR = 0, maxM = 0;
    for (const s of m.supports) for (let i = 0; i < 6; i++) { const x = Math.abs(cr.reactions[6 * s.node + i]); if (i < 3) maxR = Math.max(maxR, x); else maxM = Math.max(maxM, x); }
    const L = size * 0.1, few = m.supports.length <= 80, E = [v(1, 0, 0), v(0, 1, 0), v(0, 0, 1)], dirs = this.memberDirs(m), gap = 0.12 * L, sparse = m.supports.length <= 24, done = new Set<number>();
    for (const s of m.supports) {
      if (done.has(s.node)) continue; done.add(s.node);
      const q = post.nodeReaction(cr, s.node), p = this.P(m, s.node), ext = this.reach.get(s.node), at = dirs.get(s.node) ?? [];
      for (let i = 0; i < 3; i++) {
        const x = q[i]; if (!(Math.abs(x) > 1e-3 * maxR)) continue;
        const e = mul(E[i], Math.sign(x)), l = L * (0.4 + 0.6 * Math.abs(x) / maxR), member = (d: V3) => at.some(o => dot(o.d, d) > 0.5);
        // side -1: the arrow comes in from behind and its head is at the support; side 1: it leaves the support.
        const side = member(mul(e, -1)) && !member(e) ? 1 : -1, off = gap + (ext ? ext[2 * i + (side * Math.sign(x) > 0 ? 1 : 0)] : 0.3 * L), near = add(p, mul(e, side * off)), far = add(near, mul(e, side * l));
        if (side < 0) this.arrow(far, near, C.react); else this.arrow(near, far, C.react);
        if (values && few && (sparse || Math.abs(x) >= Math.max(Math.abs(q[0]), Math.abs(q[1]), Math.abs(q[2])))) this.label(far, `${fmtNum(Math.abs(x) / this.u.force.f, 4)} ${this.u.force.label}`, 'react', undefined, 2 + 0.5 * Math.abs(x) / maxR, mul(e, side));
      }
      if (few) for (let i = 0; i < 3; i++) {
        const x = q[3 + i]; if (!(Math.abs(x) > 1e-3 * maxM) || !(Math.abs(x) > 1e-9 * Math.max(maxR, 1))) continue;
        const a = this.momentArc(p, mul(E[i], Math.sign(x)), C.react, L * (0.5 + 0.08 * i));
        if (values) this.label(a, `${fmtNum(Math.abs(x) / this.u.moment.f, 4)} ${this.u.moment.label}`, 'react', undefined, 2, sub(a, p));
      }
    }
  }
  /**
   * Node numbers (counted from 1, as in the result tables). Each number sits on the side of its node that is
   * away from the members meeting there, so it does not cover them: below a beam, outside a frame corner,
   * beside a column base. Numbers give way to load and reaction values where they would overlap.
   */
  private nodeNumbers(m: FEModel): void {
    const nn = nodeCount(m);
    if (nn > 400) return; // beyond this they cannot be read anyway
    const P = Array.from({ length: nn }, (_, i) => this.P(m, i)), away = P.map(() => v()), used = new Array<boolean>(nn).fill(false);
    for (const b of m.beams) {
      const [i, j] = b.n, d = sub(P[j], P[i]), L = len(d); if (!(L > 0)) continue;
      const e = mul(d, 1 / L); away[i] = sub(away[i], e); away[j] = add(away[j], e); used[i] = used[j] = true;
    }
    for (const s of m.shells) for (const n of s.n) used[n] = true;
    for (const s of outerFacesOf(m)) for (const n of s.n) used[n] = true;
    let c = v(); for (const p of P) c = add(c, p); c = mul(c, 1 / Math.max(1, nn));
    const supported = new Set(m.supports.map(s => s.node));
    for (let i = 0; i < nn; i++) {
      if (!used[i] && !supported.has(i)) continue;
      let d = away[i];
      if (len(d) < 0.3) {
        // Members in a straight line through the node: go across them, downward for a beam, outward for a column.
        const s = m.beams.find(b => b.n[0] === i || b.n[1] === i), ax = s ? unit(sub(P[s.n[1]], P[s.n[0]])) : v(1, 0, 0);
        d = Math.abs(ax.z) > 0.7 ? unit(v(P[i].x - c.x || 1, P[i].y - c.y, 0)) : unit(sub(v(0, 0, -1), mul(ax, -ax.z)));
      } else d = unit(d);
      // At a support the symbol sits under the node and reactions come in level and from below: move the number up and outward.
      if (supported.has(i)) { const out = v(P[i].x - c.x, P[i].y - c.y, 0); d = unit(add(len(out) > 1e-9 ? unit(out) : v(-1, 0, 0), v(0, 0, 0.9))); }
      this.label(P[i], String(i + 1), 'node', undefined, 0.5, d);
    }
  }
  /** Move animated geometry: factor in [-1, 1]. */
  setFactor(fac: number): void { for (const h of this.hingeObjs) h.obj.visible = fac >= h.at - 1e-9; for (const mo of this.morphs) { const a = mo.array; for (let i = 0; i < a.length; i++) a[i] = mo.base[i] + fac * mo.delta[i]; mo.touch(); } }
  bounds(): THREE.Box3 { return this.box.clone(); }
  disposeShapes(): void { this.group.traverse(o => (o as any).geometry?.dispose?.()); }
  materials(): THREE.Material[] { const all = new Set<THREE.Material>(); this.group.traverse(o => { const m = (o as any).material; if (Array.isArray(m)) m.forEach((x: any) => all.add(x)); else if (m) all.add(m); }); return [...all]; }
}
/** The free edges of a mesh and its folds sharper than 30°: enough to see where a surface was. */
function outline(m: ms.Mesh): [number, number][] {
  const at = new Map<string, { e: [number, number]; n: V3[] }>(), P = (k: number) => v(m.v[3 * k], m.v[3 * k + 1], m.v[3 * k + 2]);
  for (const f of m.f) { const n = unit(cross(sub(P(f[1]), P(f[0])), sub(P(f[2]), P(f[0])))); for (let i = 0; i < f.length; i++) { const a = f[i], b = f[(i + 1) % f.length], key = a < b ? `${a}_${b}` : `${b}_${a}`, q = at.get(key); if (q) q.n.push(n); else at.set(key, { e: [a, b], n: [n] }); } }
  return [...at.values()].filter(q => q.n.length !== 2 || Math.abs(q.n[0].x * q.n[1].x + q.n[0].y * q.n[1].y + q.n[0].z * q.n[1].z) < 0.866).map(q => q.e);
}
export interface MemberDir { d: V3; bar: boolean }
/**
 * The direction in which a fixed support faces the structure. The symbol always stands straight: a level footing
 * where a member goes up or down from the support (within 45° of vertical), otherwise an upright wall square to the
 * members in plan. Bars such as braces count only where nothing else is connected.
 */
export function standDir(members: MemberDir[]): V3 {
  const own = members.filter(o => !o.bar), list = own.length ? own : members, steep = list.filter(o => Math.abs(o.d.z) > 0.7);
  if (steep.length) return v(0, 0, steep.every(o => o.d.z < 0) ? -1 : 1);
  let h = v(); for (const o of list) h = add(h, v(o.d.x, o.d.y, 0));
  return len(h) > 0.5 ? unit(h) : v(0, 0, 1);
}
export const CONTOUR_NAMES: Record<string, string> = { disp: 'Displacement', ux: 'Displacement X', uy: 'Displacement Y', uz: 'Displacement Z', vonMises: 'von Mises stress', s1: 'Principal stress 1', s2: 'Principal stress 2', N1: 'Principal membrane force 1', N2: 'Principal membrane force 2', Nx: 'Membrane force Nx', Ny: 'Membrane force Ny', Nxy: 'Membrane shear Nxy', M1: 'Principal moment 1', M2: 'Principal moment 2', Mx: 'Moment Mx', My: 'Moment My', Mxy: 'Twisting moment Mxy', Qx: 'Shear Qx', Qy: 'Shear Qy' };
/** The contour quantities a model can show: shells, solids, or both. */
export const contourNames = (m: FEModel, r?: FEResult): [string, string][] => Object.entries({ ...(m.shells.length ? CONTOUR_NAMES : {}), ...(m.solids?.length ? SOLID_QUANTITIES : {}), ...(m.solids?.length && r?.cases.some(c => 'peqN' in c) ? { peq: EXTRA_QUANTITIES.peq } : {}), ...(m.solids?.length && r?.kind === 'static' ? { err: EXTRA_QUANTITIES.err } : {}) });
const errors = new WeakMap<object, Float64Array>();
/** Estimated error of the elements as one value per place of solidSlots. */
function errorAtNodes(m: FEModel, c: CaseResult): Float64Array { let out = errors.get(c); if (!out) { const sl = solidSlots(m), e = solidError(m, c).element, n = new Uint16Array(sl.count); out = new Float64Array(sl.count); m.solids!.forEach((_, i) => { for (const k of sl.el[i]) { out![k] += e[i]; n[k]++; } }); for (let k = 0; k < sl.count; k++) out[k] /= n[k] || 1; errors.set(c, out); } return out; }
const sidesOf = new WeakMap<object, { of: Int32Array; count: number }>();
/** The sides of the solids: outer faces that run on into each other without a sharp edge (30°) have one number. */
function smoothSides(m: FEModel): { of: Int32Array; count: number } {
  const F = outerFacesOf(m), hit = sidesOf.get(F); if (hit) return hit;
  const x = (n: number) => [m.nodes[3 * n], m.nodes[3 * n + 1], m.nodes[3 * n + 2]], N = F.map(f => { const c = faceCorners(f.n).map(x), a = c[0], b = c[1], d = c[2], u = b.map((q, i) => q - a[i]), w = d.map((q, i) => q - a[i]), n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(n[0], n[1], n[2]) || 1; return n.map(q => q / l); });
  const meet = new Map<string, number[]>(), of = new Int32Array(F.length).fill(-1); let count = 0; F.forEach((f, i) => { const c = faceCorners(f.n); c.forEach((a, k) => { const b = c[(k + 1) % c.length], key = a < b ? `${a},${b}` : `${b},${a}`, l = meet.get(key); if (l) l.push(i); else meet.set(key, [i]); }); });
  for (let s = 0; s < F.length; s++) { if (of[s] >= 0) continue; const st = [s]; of[s] = count; while (st.length) { const i = st.pop()!, c = faceCorners(F[i].n); c.forEach((a, k) => { const b = c[(k + 1) % c.length]; for (const j of meet.get(a < b ? `${a},${b}` : `${b},${a}`)!) if (of[j] < 0 && N[i][0] * N[j][0] + N[i][1] * N[j][1] + N[i][2] * N[j][2] > 0.866) { of[j] = count; st.push(j); } }); } count++; }
  const out = { of, count }; sidesOf.set(F, out); return out;
}
