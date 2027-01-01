/**
 * IFC (IFC2x3, IFC4 and IFC4.3) as a structural model: beams, columns, members, piles, slabs, walls, plates and footings
 * with their placements, units, profiles and materials, and the structural analysis model when the file has one. Written
 * from the published schemas of buildingSMART; the numbers in `a[…]` are positions of attributes in those schemas.
 */
import { V3, v, add, sub, mul, cross, dot, len, unit, dist, Xform, xMul, xPoint, xVector, xIdentity } from '../../geom/vec';
import type { Mesh } from '../../geom/mesh';
import { newellNormal } from '../../geom/curve';
import { findShape } from '../../design/shapes';
import { Arg, isEnum, isRef, isTyped, plain, StepFile } from './step';
import { area2, centroid2, memberOfBody, P2, plateMeshSized, plateOfBody, prism, recognize, triangulate2 } from './poly';
import { materialSpec } from './materials';
import { As, clean, count, countOf, ImportError, RawGroup, RawModel, Role, SectionSpec, SkipList, UNITS } from './types';

const PREFIX: Record<string, number> = { EXA: 1e18, PETA: 1e15, TERA: 1e12, GIGA: 1e9, MEGA: 1e6, KILO: 1e3, HECTO: 1e2, DECA: 10, DECI: 0.1, CENTI: 0.01, MILLI: 1e-3, MICRO: 1e-6, NANO: 1e-9, PICO: 1e-12 };
/** Structural classes; the StandardCase classes of IFC2x3 and IFC4 begin with the same word. */
const CLASSES: [string, Role][] = [['IFCBEAM', 'beam'], ['IFCCOLUMN', 'column'], ['IFCMEMBER', 'member'], ['IFCPILE', 'column'], ['IFCSLAB', 'slab'], ['IFCWALL', 'wall'], ['IFCPLATE', 'plate'], ['IFCFOOTING', 'footing']];
const SUB = ['', 'STANDARDCASE', 'ELEMENTEDCASE'];
const OTHER: Record<string, string> = { IFCDOOR: 'door', IFCWINDOW: 'window', IFCSTAIR: 'stair', IFCSTAIRFLIGHT: 'stair flight', IFCRAMP: 'ramp', IFCRAMPFLIGHT: 'ramp flight', IFCRAILING: 'railing', IFCCOVERING: 'covering', IFCCURTAINWALL: 'curtain wall', IFCROOF: 'roof', IFCFURNISHINGELEMENT: 'furniture item', IFCFURNITURE: 'furniture item', IFCREINFORCINGBAR: 'reinforcing bar', IFCREINFORCINGMESH: 'reinforcing mesh', IFCTENDON: 'tendon', IFCMECHANICALFASTENER: 'bolt or fastener', IFCFASTENER: 'weld or fastener', IFCDISCRETEACCESSORY: 'accessory', IFCBUILDINGELEMENTPROXY: 'object without a class', IFCBUILDINGELEMENTPART: 'part of an element', IFCFLOWSEGMENT: 'pipe or duct', IFCFLOWFITTING: 'pipe or duct', IFCPIPESEGMENT: 'pipe or duct', IFCDUCTSEGMENT: 'pipe or duct', IFCPIPEFITTING: 'pipe or duct', IFCDUCTFITTING: 'pipe or duct', IFCCABLESEGMENT: 'cable', IFCBEARING: 'bearing', IFCSHADINGDEVICE: 'shading device', IFCCHIMNEY: 'chimney' };
const WHY: Record<string, string> = { 'object without a class': 'the file gives no structural class. Give one, such as beam or column, in the program the file comes from' };

interface Profile { name: string; outer: P2[]; holes: P2[][]; spec: SectionSpec | null; cx: number; cy: number; ux: number; uy: number; param: boolean; notes: string[] }
interface Leaf { id: number; type: string; M: Xform }
interface Bar { a: V3; b: V3; up?: V3; spec: SectionSpec; name: string; length: number }

export function readIFC(name: string, buf: ArrayBuffer): RawModel {
  const head = new TextDecoder('latin1').decode(buf.slice(0, 200));
  if (head.startsWith('PK')) throw new ImportError('This is a zipped IFC file. Unzip it and import the .ifc file inside.');
  if (/^\s*(\uFEFF|ï»¿)?\s*<\?xml/i.test(head)) throw new ImportError('This is an IFC file in XML form, which Nodal cannot read. Export the model as .ifc (STEP).');
  const S = new StepFile(new TextDecoder().decode(buf), 6_000_000), A = (id: number) => S.args(id), skip = new SkipList(), facts: string[] = [], assumed = new Set<string>();
  const ref = (x: Arg | undefined): number => (isRef(x) ? x.r : 0), T = (x: Arg | undefined): string => (isRef(x) ? S.type(x.r) : ''), refs = (x: Arg | undefined): number[] => (Array.isArray(x) ? x.filter(isRef).map(q => q.r) : isRef(x) ? [x.r] : []), N = (x: Arg | undefined, d = 0): number => { const p = plain(x); return typeof p === 'number' ? p : d; }, str = (x: Arg | undefined): string => { const p = plain(x); return typeof p === 'string' ? p : ''; }, E = (x: Arg | undefined): string => { const p = plain(x); return isEnum(p) ? p.e : ''; };

  // ---- units: meters, radians, newtons for one unit of the file
  const factor = (id: number, depth = 0): number => {
    const t = S.type(id), a = A(id); if (depth > 8) return NaN;
    if (t === 'IFCSIUNIT') return (PREFIX[E(a[2])] ?? 1) * (E(a[3]) === 'GRAM' ? 1e-3 : 1);
    if (t.startsWith('IFCCONVERSIONBASEDUNIT')) { const m = A(ref(a[3])); return N(m[0], NaN) * factor(ref(m[1]), depth + 1); }
    if (t === 'IFCDERIVEDUNIT') return refs(a[0]).reduce((p, e) => p * factor(ref(A(e)[0]), depth + 1) ** N(A(e)[1], 1), 1);
    return NaN;
  };
  const project = S.all('IFCPROJECT')[0], units = refs(A(ref(project ? A(project)[8] : undefined) || (S.all('IFCUNITASSIGNMENT')[0] ?? 0))[0]);
  const unitFor = (kind: string): number => { for (const u of units) if (E(A(u)[1]) === kind) { const f = factor(u); if (f > 0 && Number.isFinite(f)) return f; } return 0; };
  const uLen = unitFor('LENGTHUNIT'), F = uLen || 0.001, ANG = unitFor('PLANEANGLEUNIT') || 1, FORCE = unitFor('FORCEUNIT') || 1, LINE = unitFor('LINEARFORCEUNIT') || FORCE / F, MOM = unitFor('TORQUEUNIT') || FORCE * F;
  const label = UNITS.find(u => Math.abs(u.f - F) < 1e-9 * u.f)?.label ?? `${F} m`;
  const base = (): RawModel => ({ format: 'IFC', name, unit: { f: F, label, known: uLen > 0 }, groups: [], members: [], arcs: [], shells: [], bodies: [], points: [], supports: [], loads: [], facts: [], assumed: [], skipped: [] });

  // ---- points, axes, placements
  const P = (x: Arg | undefined): V3 => { const c = A(ref(x))[0]; return Array.isArray(c) ? v(N(c[0]), N(c[1]), N(c[2])) : v(); };
  const mat = (o: V3, x: V3, y: V3, z: V3): Xform => [x.x, y.x, z.x, o.x, x.y, y.y, z.y, o.y, x.z, y.z, z.z, o.z, 0, 0, 0, 1];
  const axes = (o: V3, zx: V3 | null, rx: V3 | null): Xform => { const z = zx && len(zx) > 0 ? unit(zx) : v(0, 0, 1); let x = rx && len(rx) > 0 ? rx : Math.abs(z.x) < 0.9999 ? v(1, 0, 0) : v(0, 1, 0); x = sub(x, mul(z, dot(x, z))); if (len(x) < 1e-9) x = Math.abs(z.x) < 0.9 ? cross(cross(z, v(1, 0, 0)), z) : cross(cross(z, v(0, 1, 0)), z); x = unit(x); return mat(o, x, cross(z, x), z); };
  const frame = (x: Arg | undefined): Xform => { const a = A(ref(x)), t = T(x); if (t === 'IFCAXIS2PLACEMENT3D') return axes(P(a[0]), isRef(a[1]) ? P(a[1]) : null, isRef(a[2]) ? P(a[2]) : null); if (t === 'IFCAXIS2PLACEMENT2D') return axes(P(a[0]), null, isRef(a[1]) ? P(a[1]) : null); return xIdentity(); };
  const placed = new Map<number, Xform | null>();
  const placement = (x: Arg | undefined, depth = 0): Xform | null => {
    if (!isRef(x)) return xIdentity(); const old = placed.get(x.r); if (old !== undefined) return old; if (depth > 200 || S.type(x.r) !== 'IFCLOCALPLACEMENT') { placed.set(x.r, null); return null; }
    const a = A(x.r), up = placement(a[0], depth + 1), m = up ? xMul(up, frame(a[1])) : null; placed.set(x.r, m); return m;
  };
  /** IfcCartesianTransformationOperator3D. */
  const operator = (x: Arg | undefined): Xform => {
    const a = A(ref(x)), t = T(x); if (!t.startsWith('IFCCARTESIANTRANSFORMATIONOPERATOR')) return frame(x); const D = (q: Arg | undefined) => (isRef(q) ? P(q) : null), s = N(a[3], 1);
    const z = unit(D(a[4]) ?? v(0, 0, 1)), x0 = D(a[0]) ?? (Math.abs(z.x) < 0.9999 ? v(1, 0, 0) : v(0, 1, 0)), ex = unit(sub(x0, mul(z, dot(x0, z)))), y0 = D(a[1]), c = cross(z, ex), ey = y0 && dot(y0, c) < 0 ? mul(c, -1) : c, non = t.includes('NONUNIFORM');
    return mat(P(a[2]), mul(ex, s), mul(ey, non ? N(a[5], s) : s), mul(z, non ? N(a[6], s) : s));
  };
  const inverse = (m: Xform): Xform => { const x = v(m[0], m[4], m[8]), y = v(m[1], m[5], m[9]), z = v(m[2], m[6], m[10]), o = v(m[3], m[7], m[11]); return [x.x, x.y, x.z, -dot(x, o), y.x, y.y, y.z, -dot(y, o), z.x, z.y, z.z, -dot(z, o), 0, 0, 0, 1]; };

  // ---- curves as points (arcs in steps of at most 15 degrees)
  const arcPts = (M: Xform, r: number, r2: number, a0: number, a1: number): V3[] => { const n = Math.max(2, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 12) - 1e-9)); return Array.from({ length: n + 1 }, (_, i) => { const t = a0 + (a1 - a0) * i / n; return xPoint(M, v(r * Math.cos(t), r2 * Math.sin(t))); }); };
  const curve = (id: number, depth = 0): V3[] => {
    const t = S.type(id), a = A(id); if (depth > 20) return [];
    if (t === 'IFCPOLYLINE') return refs(a[0]).map(r => P({ r }));
    if (t === 'IFCINDEXEDPOLYCURVE') {
      const l = A(ref(a[0]))[0], p = (Array.isArray(l) ? l : []).map(q => (Array.isArray(q) ? v(N(q[0]), N(q[1]), N(q[2])) : v())); if (!Array.isArray(a[1])) return p;
      const out: V3[] = [], put = (q: V3) => { if (!out.length || dist(out[out.length - 1], q) > 0) out.push(q); };
      for (const s of a[1]) { if (!isTyped(s)) continue; const ix = (Array.isArray(s.v[0]) ? s.v[0] : s.v).map(q => N(q) - 1).filter(i => p[i]); if (s.t === 'IFCARCINDEX' && ix.length === 3) through(p[ix[0]], p[ix[1]], p[ix[2]]).forEach(put); else ix.forEach(i => put(p[i])); }
      return out;
    }
    if (t === 'IFCCIRCLE' || t === 'IFCELLIPSE') return arcPts(frame(a[0]), N(a[1]), t === 'IFCELLIPSE' ? N(a[2]) : N(a[1]), 0, 2 * Math.PI);
    if (t === 'IFCTRIMMEDCURVE') {
      const b = ref(a[0]), bt = S.type(b), ba = A(b), sense = E(a[3]) !== 'F', round = bt === 'IFCCIRCLE' || bt === 'IFCELLIPSE', r1 = round ? N(ba[1]) : 1, r2 = bt === 'IFCELLIPSE' ? N(ba[2]) : r1, M = round ? frame(ba[0]) : xIdentity();
      const trim = (q: Arg | undefined): { p?: V3; t?: number } => { const o: { p?: V3; t?: number } = {}; for (const k of Array.isArray(q) ? q : []) if (isRef(k)) o.p = P(k); else if (isTyped(k) || typeof k === 'number') o.t = N(k); return o; }, t0 = trim(a[1]), t1 = trim(a[2]);
      if (round) { const at = (q: { p?: V3; t?: number }) => { if (q.t !== undefined) return q.t * ANG; const l = xPoint(inverse(M), q.p ?? v()); return Math.atan2(l.y / r2, l.x / r1); }; let a0 = at(t0), a1 = at(t1); if (sense) while (a1 <= a0 + 1e-9) a1 += 2 * Math.PI; else while (a1 >= a0 - 1e-9) a1 -= 2 * Math.PI; return arcPts(M, r1, r2, a0, a1); }
      if (bt === 'IFCLINE') { const o = P(ba[0]), vec = A(ref(ba[1])), d = mul(unit(P(vec[0])), N(vec[1], 1)), at = (q: { p?: V3; t?: number }) => q.p ?? add(o, mul(d, q.t ?? 0)); return [at(t0), at(t1)]; }
      const p = curve(b, depth + 1); return p;
    }
    if (t === 'IFCCOMPOSITECURVE' || t === 'IFC2DCOMPOSITECURVE') { const out: V3[] = []; for (const s of refs(a[0])) { const q = A(s), p = curve(ref(q[2]), depth + 1); if (E(q[1]) === 'F') p.reverse(); for (const w of p) if (!out.length || dist(out[out.length - 1], w) > 1e-9) out.push(w); } return out; }
    if (t === 'IFCLINE') return [];
    return [];
  };
  const through = (p: V3, q: V3, r: V3): V3[] => {
    const a = sub(q, p), b = sub(r, p), n = cross(a, b), d = 2 * dot(n, n); if (d < 1e-24) return [p, r];
    const c = add(p, mul(add(mul(cross(n, a), dot(b, b)), mul(cross(b, n), dot(a, a))), 1 / d)), x = sub(p, c), R = len(x), ex = mul(x, 1 / R), ey = cross(unit(n), ex), at = (w: V3) => { let t = Math.atan2(dot(sub(w, c), ey), dot(sub(w, c), ex)); if (t < 1e-9) t += 2 * Math.PI; return t; }, l = arcPts(mat(c, ex, ey, unit(n)), R, R, 0, at(r)); l[0] = p; l[l.length - 1] = r; return l;
  };
  const ring = (id: number): P2[] => { const p = curve(id).map(q => [q.x, q.y]); if (p.length > 1 && Math.hypot(p[0][0] - p[p.length - 1][0], p[0][1] - p[p.length - 1][1]) < 1e-9 * (1 + Math.abs(p[0][0]) + Math.abs(p[0][1]))) p.pop(); return p; };

  // ---- profiles
  const arcRing = (r: number): P2[] => Array.from({ length: 24 }, (_, i) => [r * Math.cos(i * Math.PI / 12), r * Math.sin(i * Math.PI / 12)]);
  const profiles = new Map<number, Profile | null>();
  const profile = (id: number, depth = 0): Profile | null => { const old = profiles.get(id); if (old !== undefined) return old; const p = depth > 8 ? null : makeProfile(id, depth); profiles.set(id, p); return p; };
  const makeProfile = (id: number, depth: number): Profile | null => {
    const t = S.type(id), a = A(id), nm = clean(str(a[1])), R = (b: number, h: number): P2[] => [[-b / 2, -h / 2], [b / 2, -h / 2], [b / 2, h / 2], [-b / 2, h / 2]], m = (x: number) => x * F, notes: string[] = []; let outer: P2[] = [], holes: P2[][] = [], spec: SectionSpec | null = null, param = true, M = xIdentity();
    const n = a.slice(3).map(x => N(x));
    switch (t) {
      case 'IFCRECTANGLEPROFILEDEF': case 'IFCROUNDEDRECTANGLEPROFILEDEF': outer = R(n[0], n[1]); spec = { kind: 'rect', b: m(n[0]), h: m(n[1]) }; break;
      case 'IFCRECTANGLEHOLLOWPROFILEDEF': outer = R(n[0], n[1]); holes = [R(n[0] - 2 * n[2], n[1] - 2 * n[2])]; spec = { kind: 'rhs', b: m(n[0]), h: m(n[1]), t: m(n[2]) }; break;
      case 'IFCCIRCLEPROFILEDEF': outer = arcRing(n[0]); spec = { kind: 'circle', d: m(2 * n[0]) }; break;
      case 'IFCCIRCLEHOLLOWPROFILEDEF': outer = arcRing(n[0]); holes = [arcRing(n[0] - n[1])]; spec = { kind: 'tube', d: m(2 * n[0]), t: m(n[1]) }; break;
      case 'IFCISHAPEPROFILEDEF': case 'IFCASYMMETRICISHAPEPROFILEDEF': {
        // Width, depth, web, flange, fillet; the unequal one goes on with the width and the thickness of the top flange.
        const [b, h, tw, tf] = n, as = t !== 'IFCISHAPEPROFILEDEF', bt = as ? n[5] || b : b, tt = as ? n[6] || tf : tf, x = tw / 2;
        outer = [[-b / 2, -h / 2], [b / 2, -h / 2], [b / 2, -h / 2 + tf], [x, -h / 2 + tf], [x, h / 2 - tt], [bt / 2, h / 2 - tt], [bt / 2, h / 2], [-bt / 2, h / 2], [-bt / 2, h / 2 - tt], [-x, h / 2 - tt], [-x, -h / 2 + tf], [-b / 2, -h / 2 + tf]];
        if (bt === b && tt === tf) spec = { kind: 'i', h: m(h), b: m(b), tw: m(tw), tf: m(tf) }; break;
      }
      case 'IFCUSHAPEPROFILEDEF': { const [h, b, tw, tf] = n, x = -b / 2; outer = [[x, -h / 2], [b / 2, -h / 2], [b / 2, -h / 2 + tf], [x + tw, -h / 2 + tf], [x + tw, h / 2 - tf], [b / 2, h / 2 - tf], [b / 2, h / 2], [x, h / 2]]; spec = { kind: 'channel', h: m(h), b: m(b), tw: m(tw), tf: m(tf) }; break; }
      case 'IFCLSHAPEPROFILEDEF': { const h = n[0], b = n[1] || n[0], k = n[2], x = -b / 2, y = -h / 2; outer = [[x, y], [b / 2, y], [b / 2, y + k], [x + k, y + k], [x + k, h / 2], [x, h / 2]]; spec = { kind: 'angle', h: m(h), b: m(b), t: m(k) }; break; }
      case 'IFCTSHAPEPROFILEDEF': { const [h, b, tw, tf] = n, x = tw / 2; outer = [[-x, -h / 2], [x, -h / 2], [x, h / 2 - tf], [b / 2, h / 2 - tf], [b / 2, h / 2], [-b / 2, h / 2], [-b / 2, h / 2 - tf], [-x, h / 2 - tf]]; break; }
      case 'IFCCSHAPEPROFILEDEF': { const [h, b, k, g] = n, x = -b / 2, X = b / 2, H = h / 2; outer = [[x, -H], [X, -H], [X, -H + g], [X - k, -H + g], [X - k, -H + k], [x + k, -H + k], [x + k, H - k], [X - k, H - k], [X - k, H - g], [X, H - g], [X, H], [x, H]]; break; }
      case 'IFCZSHAPEPROFILEDEF': { const [h, b, tw, tf] = n, x = tw / 2, H = h / 2; outer = [[-x, -H], [b - x, -H], [b - x, -H + tf], [x, -H + tf], [x, H], [x - b, H], [x - b, H - tf], [-x, H - tf]]; break; }
      case 'IFCTRAPEZIUMPROFILEDEF': { const [b, bt, h, off] = n; outer = [[-b / 2, -h / 2], [b / 2, -h / 2], [-b / 2 + off + bt, h / 2], [-b / 2 + off, h / 2]]; break; }
      case 'IFCARBITRARYCLOSEDPROFILEDEF': case 'IFCARBITRARYPROFILEDEFWITHVOIDS': { outer = ring(ref(a[2])); holes = t.endsWith('VOIDS') ? refs(a[3]).map(ring).filter(r => r.length > 2) : []; param = false; break; }
      case 'IFCDERIVEDPROFILEDEF': case 'IFCMIRROREDPROFILEDEF': {
        const p = profile(ref(a[2]), depth + 1); if (!p) return null; const o = A(ref(a[3])), s = N(o[3], 1), e1 = isRef(o[0]) ? unit(P(o[0])) : v(1, 0), y1 = isRef(o[1]) ? P(o[1]) : v(-e1.y, e1.x), e2 = mul(v(-e1.y, e1.x), dot(y1, v(-e1.y, e1.x)) < 0 ? -1 : 1), c = P(o[2]), mir = t === 'IFCMIRROREDPROFILEDEF', f = (q: P2): P2 => (mir ? [-q[0], q[1]] : [c.x + s * (e1.x * q[0] + e2.x * q[1]), c.y + s * (e1.y * q[0] + e2.y * q[1])]);
        outer = p.outer.map(f); holes = p.holes.map(h => h.map(f)); param = p.param; break;
      }
      default: return null;
    }
    if (/^IFC(RECT|ROUNDED|CIRCLE|ISHAPE|ASYM|USHAPE|LSHAPE|TSHAPE|CSHAPE|ZSHAPE|TRAP)/.test(t) && isRef(a[2])) M = frame(a[2]);
    if (outer.length < 3 || !(Math.abs(area2(outer)) > 0) || !outer.flat().every(Number.isFinite)) return null;
    const mv2 = (q: P2): P2 => { const w = xPoint(M, v(q[0], q[1])); return [w.x, w.y]; }, c0 = centroid2(outer, holes), c = xPoint(M, v(c0.x, c0.y)), up = xVector(M, v(0, 1));
    // A rolled shape of the AISC tables, if the name says so and the sizes agree.
    const shape = nm ? findShape(nm) : undefined; if (shape && spec) { const w = Math.max(...outer.map(q => q[0])) - Math.min(...outer.map(q => q[0])), h = Math.max(...outer.map(q => q[1])) - Math.min(...outer.map(q => q[1])), I = 0.0254; if (Math.abs(h * F - shape.d * I) < 0.03 * h * F && Math.abs(w * F - shape.bf * I) < 0.03 * w * F) spec = { kind: 'aisc', name: shape.name }; }
    if (!spec) spec = recognize(outer.map(q => [(q[0] - c0.x) * F, (q[1] - c0.y) * F]), holes.map(r => r.map(q => [(q[0] - c0.x) * F, (q[1] - c0.y) * F])));
    return { name: nm, outer: outer.map(mv2), holes: holes.map(r => r.map(mv2)), spec, cx: c.x, cy: c.y, ux: up.x, uy: up.y, param, notes };
  };

  // ---- shapes of an element
  const cut = new Set<number>();
  const leaves = (id: number, M: Xform, el: number, out: Leaf[], depth = 0): void => {
    const t = S.type(id), a = A(id); if (depth > 20) return;
    if (t === 'IFCMAPPEDITEM') { const src = A(ref(a[0])), rep = ref(src[1]), L = xMul(xMul(M, operator(a[1])), inverse(frame(src[0]))); for (const i of refs(A(rep)[3])) leaves(i, L, el, out, depth + 1); return; }
    if (t === 'IFCBOOLEANRESULT' || t === 'IFCBOOLEANCLIPPINGRESULT') { if (E(a[0]) === 'DIFFERENCE') cut.add(el); leaves(ref(a[1]), M, el, out, depth + 1); if (E(a[0]) === 'UNION') leaves(ref(a[2]), M, el, out, depth + 1); return; }
    if (t === 'IFCSOLIDMODEL' || t === 'IFCCSGSOLID') { leaves(ref(a[0]), M, el, out, depth + 1); return; }
    out.push({ id, type: t, M });
  };
  const shapeReps = (el: number): number[] => refs(A(ref(A(el)[6]))[2]);
  const bodyOf = (el: number, M: Xform): Leaf[] => { const reps = shapeReps(el), pick = reps.filter(r => str(A(r)[1]).toUpperCase() === 'BODY'), use = pick.length ? pick : reps.filter(r => !/^(AXIS|BOX|FOOTPRINT|ANNOTATION|PLAN|CLEARANCE|REFERENCE|SURFACE)$/i.test(str(A(r)[1])) && S.type(r) === 'IFCSHAPEREPRESENTATION'), out: Leaf[] = []; for (const r of use) for (const i of refs(A(r)[3])) leaves(i, M, el, out); return out; };
  const faceMesh = (faces: number[], m: Mesh, at: Map<string, number>, M: Xform): void => {
    const put = (p: V3) => { const k = `${p.x},${p.y},${p.z}`; let i = at.get(k); if (i === undefined) { const q = xPoint(M, p); i = m.v.length / 3; m.v.push(q.x, q.y, q.z); at.set(k, i); } return i; };
    for (const f of faces) {
      const loops: V3[][] = []; for (const b of refs(A(f)[0])) { const a = A(b), l = ref(a[0]); if (S.type(l) !== 'IFCPOLYLOOP') continue; const p = refs(A(l)[0]).map(r => P({ r })); if (E(a[1]) === 'F') p.reverse(); if (p.length > 2) { if (S.type(b) === 'IFCFACEOUTERBOUND') loops.unshift(p); else loops.push(p); } }
      if (loops.length === 1) m.f.push(loops[0].map(put)); else if (loops.length) { const n = newellNormal(loops[0]), o = loops[0][0], x = unit(sub(loops[0][1], o)), y = cross(n, x), to = (p: V3): P2 => [dot(sub(p, o), x), dot(sub(p, o), y)]; for (const t of triangulate2(loops[0].map(to), loops.slice(1).map(l => l.map(to)))) m.f.push(t.map(q => put(add(o, add(mul(x, q[0]), mul(y, q[1])))))); }
    }
  };
  /** The surface of a shape in the unit of the file, or null when this kind of shape is not read. */
  const meshOf = (l: Leaf): Mesh | null => {
    const a = A(l.id), m: Mesh = { k: 'mesh', v: [], f: [] }, at = new Map<string, number>();
    if (l.type.startsWith('IFCFACETEDBREP')) faceMesh(refs(A(ref(a[0]))[0]), m, at, l.M);
    else if (l.type === 'IFCSHELLBASEDSURFACEMODEL' || l.type === 'IFCFACEBASEDSURFACEMODEL') for (const s of refs(a[0])) faceMesh(refs(A(s)[0]), m, at, l.M);
    else if (l.type === 'IFCCLOSEDSHELL' || l.type === 'IFCOPENSHELL' || l.type === 'IFCCONNECTEDFACESET') faceMesh(refs(a[0]), m, at, l.M);
    else if (l.type === 'IFCTRIANGULATEDFACESET' || l.type === 'IFCPOLYGONALFACESET') {
      const c = A(ref(a[0]))[0]; if (!Array.isArray(c)) return null; for (const q of c) { const p = Array.isArray(q) ? xPoint(l.M, v(N(q[0]), N(q[1]), N(q[2]))) : v(); m.v.push(p.x, p.y, p.z); }
      const pn = Array.isArray(a[l.type === 'IFCTRIANGULATEDFACESET' ? 4 : 3]) ? (a[l.type === 'IFCTRIANGULATEDFACESET' ? 4 : 3] as Arg[]).map(x => N(x)) : null, ix = (x: Arg): number => { const k = N(x); return (pn ? pn[k - 1] : k) - 1; };
      if (l.type === 'IFCTRIANGULATEDFACESET') for (const q of Array.isArray(a[3]) ? a[3] : []) { if (Array.isArray(q)) m.f.push(q.map(ix)); }
      else for (const f of refs(a[2])) { const q = A(f), r = (Array.isArray(q[0]) ? q[0] : []).map(ix), h = Array.isArray(q[1]) ? q[1].filter(Array.isArray).map(w => (w as Arg[]).map(ix)) : []; if (!h.length) m.f.push(r); else { const p3 = (i: number) => v(m.v[3 * i], m.v[3 * i + 1], m.v[3 * i + 2]), o = p3(r[0]), n = newellNormal(r.map(p3)), x = unit(sub(p3(r[1]), o)), y = cross(n, x), to = (i: number): P2 => [dot(sub(p3(i), o), x), dot(sub(p3(i), o), y), i]; for (const t of triangulate2(r.map(to), h.map(w => w.map(to)))) m.f.push(t.map(w => w[2])); } }
      if (m.f.some(f => f.some(i => !(i >= 0 && i < m.v.length / 3)))) return null;
    } else if (l.type.startsWith('IFCEXTRUDEDAREASOLID')) {
      const p = profile(ref(a[0])); if (!p) return null; const M = xMul(l.M, frame(a[1])), d = mul(unit(P(a[2])), N(a[3])); return prism(p.outer, p.holes, (x, y, top) => xPoint(M, v(x + (top ? d.x : 0), y + (top ? d.y : 0), top ? d.z : 0)));
    } else return null;
    return m.f.length ? m : null;
  };

  // ---- materials, types, openings
  const matOf = new Map<number, number>(), typeOf = new Map<number, number>(), open = new Map<number, number>(), propsOf = new Map<number, number>();
  for (const r of S.all('IFCRELASSOCIATESMATERIAL')) { const a = A(r); for (const e of refs(a[4])) matOf.set(e, ref(a[5])); }
  for (const r of S.all('IFCRELDEFINESBYTYPE')) { const a = A(r); for (const e of refs(a[4])) typeOf.set(e, ref(a[5])); }
  for (const r of S.all('IFCRELVOIDSELEMENT')) { const e = ref(A(r)[4]); open.set(e, (open.get(e) ?? 0) + 1); }
  for (const r of S.all('IFCRELASSOCIATESPROFILEPROPERTIES')) { const a = A(r); for (const e of refs(a[4])) propsOf.set(e, ref(A(ref(a[5]))[1])); }
  const material = (el: number): { name: string; profile: number; layers: number; cardinal: number } => {
    let id = matOf.get(el) ?? matOf.get(typeOf.get(el) ?? 0) ?? 0, cardinal = 0; const no = { name: '', profile: 0, layers: 0, cardinal: 0 };
    for (let g = 0; g < 6 && id; g++) {
      const t = S.type(id), a = A(id);
      if (t === 'IFCMATERIAL') return { ...no, name: str(a[0]) };
      if (t === 'IFCMATERIALLAYERSETUSAGE') id = ref(a[0]);
      else if (t === 'IFCMATERIALPROFILESETUSAGE' || t === 'IFCMATERIALPROFILESETUSAGETAPERING') { cardinal = N(a[1]); id = ref(a[0]); }
      else if (t === 'IFCMATERIALLAYERSET') { const l = refs(a[0]), b = l.reduce((p, q) => (N(A(q)[1]) > N(A(p)[1]) ? q : p), l[0]); return { ...no, name: str(A(ref(A(b)[0]))[0]), layers: l.length }; }
      else if (t === 'IFCMATERIALPROFILESET') { const p = A(refs(a[2])[0] ?? 0); return { ...no, name: str(A(ref(p[2]))[0]), profile: ref(p[3]), cardinal }; }
      else if (t === 'IFCMATERIALPROFILE') return { ...no, name: str(A(ref(a[2]))[0]), profile: ref(a[3]), cardinal };
      else if (t === 'IFCMATERIALLIST') return { ...no, name: str(A(refs(a[0])[0] ?? 0)[0]), layers: refs(a[0]).length };
      else if (t === 'IFCMATERIALCONSTITUENTSET') { const c = refs(a[2]); return { ...no, name: str(A(ref(A(c[0] ?? 0)[2]))[0]), layers: c.length }; }
      else if (t === 'IFCMATERIALLAYER') id = ref(a[0]); else return no;
    }
    return no;
  };

  /** Edge of the triangles in a plate that is no rectangle: about 60 triangles, each half a meter to two meters. They are split once more on the canvas. */
  const edgeFor = (area: number): number => Math.max(0.5 / F, Math.min(2 / F, Math.sqrt(area / 25)));

  // ---- groups: one for each class, section and material
  const grouper = (raw: RawModel) => { const index = new Map<string, number>(); return (g: RawGroup, extra = ''): number => { const k = JSON.stringify([g.role, g.as, g.section, g.sectionName, g.material?.preset ?? g.material?.label, g.thickness && Math.round(g.thickness * 1e4), g.rel, extra]), old = index.get(k); if (old !== undefined) return old; raw.groups.push(g); index.set(k, raw.groups.length - 1); return raw.groups.length - 1; }; };
  const ROLE: Record<Role, string> = { beam: 'Beams', column: 'Columns', brace: 'Braces', member: 'Members', slab: 'Slabs', wall: 'Walls', plate: 'Plates', footing: 'Footings' };
  const titled = (role: Role, n: string): string => (n.toLowerCase().startsWith(ROLE[role].toLowerCase().slice(0, -1)) ? n : `${ROLE[role]} ${n}`);
  const sizeName = (s: SectionSpec): string => { const k = (x: number) => String(Math.round(x * 1e4) / 10); switch (s.kind) { case 'aisc': return s.name; case 'i': return `I ${k(s.h)}×${k(s.b)}`; case 'rect': return `${k(s.b)}×${k(s.h)}`; case 'rhs': return `${k(s.b)}×${k(s.h)}×${k(s.t)}`; case 'circle': return `Ø${k(s.d)}`; case 'tube': return `Ø${k(s.d)}×${k(s.t)}`; case 'channel': return `U ${k(s.h)}×${k(s.b)}`; case 'angle': return `L ${k(s.h)}×${k(s.b)}×${k(s.t)}`; case 'outline': return 'custom shape'; } };

  // ======================================================================================= the building
  const building = base(), put = grouper(building), seen = new Map<string, number>(); let holes = 0, layered = 0, sideways = 0, multi = 0, tapered = 0, fromBody = 0, noMat = 0;
  /** A member from an extrusion along its axis. */
  const barOf = (l: Leaf, role: Role): Bar | null => {
    const a = A(l.id);
    if (l.type.startsWith('IFCEXTRUDEDAREASOLID')) {
      const p = profile(ref(a[0])); if (p) {
        const M = xMul(l.M, frame(a[1])), d = xVector(M, mul(unit(P(a[2])), N(a[3]))), L = len(d), w = (k: 0 | 1) => Math.max(...p.outer.map(q => q[k])) - Math.min(...p.outer.map(q => q[k])), s = len(xVector(M, v(1))), big = Math.max(w(0), w(1)) * s;
        if (L > 0 && (big <= L || (p.param && p.spec?.kind !== 'rect'))) {
          const A0 = xPoint(M, v(p.cx, p.cy)), up = xVector(M, v(p.ux, p.uy)), side = xVector(M, v(p.uy, -p.ux)), flip = dot(cross(side, up), d) < 0; let spec = p.spec!; const turn = flip && (spec.kind === 'channel' || (spec.kind === 'aisc' && /^M?C\d/.test(spec.name)));
          if (Math.abs(s - 1) > 1e-6) spec = scaled(spec, s); if (l.type.endsWith('TAPERED')) tapered++;
          // A mirrored placement or an extrusion against the normal of the profile turns left and right of the section around.
          return { a: A0, b: add(A0, d), up: unit(turn ? mul(up, -1) : up), spec: flip ? mirrored(spec) : spec, name: p.name, length: L };
        }
      }
    }
    if (l.type === 'IFCSWEPTDISKSOLID') return null;
    const m = meshOf(l), b = m && memberOfBody(m); if (!b) return null;
    if (role !== 'member' || l.type !== 'IFCEXTRUDEDAREASOLID') { if (l.type.startsWith('IFCEXTRUDED')) sideways++; else fromBody++; } if (!b.constant) tapered++;
    return { a: b.a, b: b.b, up: b.up, spec: recognize(b.outer.map(q => [q[0] * F, q[1] * F]), b.holes.map(h => h.map(q => [q[0] * F, q[1] * F]))), name: '', length: dist(b.a, b.b) };
  };
  /** A number in the placement or the shape of an element is not one (nan, inf, text). */
  const spoiled = (ls: Leaf[], M: Xform): boolean => !M.every(Number.isFinite) || ls.some(l => !l.M.every(Number.isFinite) || (l.type.startsWith('IFCEXTRUDED') && (Number.isNaN(N(A(l.id)[3])) || A(ref(A(l.id)[0])).some(x => Number.isNaN(x as number)))) || !!meshOf(l)?.v.some(x => !Number.isFinite(x)));
  for (const [cls, role] of CLASSES) for (const sub1 of SUB) for (const el of S.all(cls + sub1)) {
    const a = A(el), word = ROLE[role].toLowerCase().replace(/s$/, ''), M = placement(a[5]), nm = clean(str(a[2])) || clean(str(a[7])) || str(a[0]); seen.set(role, (seen.get(role) ?? 0) + 1);
    if (!M) { skip.add(word, 'it is placed on a grid or along an alignment, which Nodal does not read'); continue; }
    const ls = bodyOf(el, M), mt = material(el), mk = (as: As, x: Partial<RawGroup>): RawGroup => ({ label: '', role, as, material: materialSpec(mt.name, role), ...x }); if (!mt.name) noMat++;
    if (role === 'slab' || role === 'wall' || role === 'plate' || role === 'footing') {
      if (!ls.length) { if (!shapeReps(el).length && S.all('IFCRELAGGREGATES').some(r => ref(A(r)[4]) === el)) { seen.set(role, seen.get(role)! - 1); continue; } skip.add(word, 'it has no body in the file'); continue; }
      if (spoiled(ls, M)) { skip.add(word, 'a number of it cannot be read'); continue; }
      let ok = 0, why = '';
      for (const l of ls) {
        const m = meshOf(l); if (!m) { why ||= `its shape (${l.type.replace('IFC', '').toLowerCase()}) is not one that Nodal reads`; continue; }
        const p = plateOfBody(m); if (!p) { why ||= 'it is not a flat plate of one thickness'; continue; }
        const t = p.thickness * F; if (!(t > 0)) continue; ok++;
        const g = put(mk(role === 'footing' ? 'out' : 'shell', { thickness: Math.round(t * 1e5) / 1e5, ...(role === 'footing' ? { off: 'footings stand on the ground, which the file does not describe: supports take their place. Choose Shell to bring them in as plates' } : {}) }));
        if (!building.groups[g].label) building.groups[g].label = `${ROLE[role]} ${Math.round(t * 1e4) / 10} mm`; building.shells.push({ mesh: plateMeshSized(p.outer, p.holes, p.at, edgeFor(Math.abs(area2(p.outer)))), g, name: nm });
      }
      if (!ok) skip.add(word, why || 'it has no body in the file'); else { if (mt.layers > 1) layered++; if (!ls.every(l => !l.type.startsWith('IFCEXTRUDED'))) holes += open.get(el) ?? 0; }
      continue;
    }
    if (spoiled(ls, M)) { skip.add(word, 'a number of it cannot be read'); continue; }
    // Members. A swept disk gives one straight piece for each part of its center line.
    const disks = ls.filter(l => l.type === 'IFCSWEPTDISKSOLID'), revolved = ls.find(l => l.type === 'IFCREVOLVEDAREASOLID'), add1 = (b: Bar, n: string) => { const g = put(mk('beam', { section: b.spec, sectionName: b.name || sizeName(b.spec) })); if (!building.groups[g].label) building.groups[g].label = titled(role, b.name || sizeName(b.spec)); building.members.push({ a: b.a, b: b.b, g, ...(b.up ? { up: b.up } : {}), name: n }); };
    if (disks.length) { for (const l of disks) { const q = A(l.id), r = N(q[1]), ri = N(q[2]), p = curve(ref(q[0])).map(w => xPoint(l.M, w)), spec: SectionSpec = ri > 0 ? { kind: 'tube', d: 2 * r * F, t: (r - ri) * F } : { kind: 'circle', d: 2 * r * F }; for (let i = 0; i + 1 < p.length; i++) add1({ a: p[i], b: p[i + 1], spec, name: '', length: 0 }, nm); if (p.length < 2) skip.add(word, 'its center line is a curve that Nodal does not read'); } continue; }
    const bars = ls.map(l => barOf(l, role)).filter((b): b is Bar => !!b).sort((p, q) => q.length - p.length);
    if (bars.length) { if (ls.length > 1) multi++; add1(bars[0], nm); continue; }
    if (revolved) {
      const q = A(revolved.id), p = profile(ref(q[0])), ax = A(ref(q[2]));
      if (p?.spec) { const R = xMul(revolved.M, frame(q[1])), c0 = P(ax[0]), dz = isRef(ax[1]) ? unit(P(ax[1])) : v(0, 0, 1), g0 = v(p.cx, p.cy), c = add(c0, mul(dz, dot(sub(g0, c0), dz))), x = sub(g0, c), y = cross(dz, x), sw = N(q[3]) * ANG, X = xVector(R, x), Y = xVector(R, mul(y, Math.sign(sw))), C = xPoint(R, c), g = put(mk('beam', { section: p.spec, sectionName: p.name || sizeName(p.spec) }));
        if (!building.groups[g].label) building.groups[g].label = titled(role, p.name || sizeName(p.spec)); const s = Math.abs(sw); building.arcs.push({ c: C, x: X, y: Y, sweep: s, p0: add(C, X), p1: add(C, add(mul(X, Math.cos(s)), mul(Y, Math.sin(s)))), g }); continue; }
    }
    // No body that can be read: the axis of the element with the section of its material.
    const axis = shapeReps(el).filter(r => /^AXIS$/i.test(str(A(r)[1]))).flatMap(r => refs(A(r)[3])), prof = mt.profile ? profile(mt.profile) : null, pts = axis.length ? curve(axis[0]).map(w => xPoint(M, w)) : [];
    if (pts.length > 1 && prof?.spec) { for (let i = 0; i + 1 < pts.length; i++) add1({ a: pts[i], b: pts[i + 1], spec: prof.spec, name: prof.name, length: 0 }, nm); assumed.add('Some members have no body that Nodal reads: their axis line and the section of their material are used, with the depth upward. Check how they are turned.'); continue; }
    skip.add(word, !ls.length ? 'it has no body in the file' : `its shape (${[...new Set(ls.map(l => l.type.replace('IFC', '').toLowerCase()))].slice(0, 2).join(', ')}) is not a straight member that Nodal reads`);
  }
  for (const [t, n] of S.typeCounts()) { const k = OTHER[t] ?? OTHER[t.replace('STANDARDCASE', '')]; if (!k) continue; const real = t === 'IFCROOF' || t === 'IFCSTAIR' || t === 'IFCRAMP' || t === 'IFCCURTAINWALL' ? S.all(t).filter(e => isRef(A(e)[6])).length : n; if (real) skip.add(k, WHY[k] ?? 'it is not part of the structural model', real); }
  for (const g of building.groups) if (g.material?.assumed) assumed.add(g.material.assumed + '.');
  if (cut.size) assumed.add(`Cuts, copes and sloped ends of ${count(cut.size, 'element')} are ignored: each keeps its full length and section.`);
  if (holes) assumed.add(`${count(holes, 'opening')} in walls and slabs (doors, windows, shafts) ${holes === 1 ? 'is' : 'are'} not cut out.`);
  if (layered) assumed.add(`${count(layered, 'wall or slab', 'walls or slabs')} with several layers: the whole thickness is used, with the material of the thickest layer. Keep only the load-bearing layer.`);
  if (sideways) assumed.add(`${count(sideways, 'member')} drawn from the side: axis and section are taken from the middle of the body.`);
  if (fromBody) assumed.add(`${count(fromBody, 'member')} given as a surface without a profile: axis and section are measured at the middle of the body.`);
  if (tapered) assumed.add(`${tapered === 1 ? '1 member changes its' : `${tapered} members change their`} section along the length: one section is used for all of it.`);
  if (multi) assumed.add(`${count(multi, 'element')} made of several parts: only the longest part is used.`);
  if (building.shells.length) assumed.add('Shells lie in the middle of their thickness. They are joined to members only where a corner of their mesh meets a node.');
  numbered(building.groups);
  facts.push(`${S.schema || 'IFC'} file with ${count([...seen.values()].reduce((p, q) => p + q, 0), 'structural element')}: ${[...seen].filter(x => x[1]).map(([r, n]) => `${n} ${n === 1 ? ROLE[r as Role].toLowerCase().slice(0, -1) : ROLE[r as Role].toLowerCase()}`).join(', ') || 'none'}`);
  if (!/^IFC(2X3|4)/.test(S.schema)) assumed.add(`The schema of this file is ${S.schema || 'not given'}. Nodal is made for IFC2x3 and IFC4.`);
  building.facts = facts; building.assumed = [...assumed]; building.skipped = skip.list();

  // ======================================================================================= the structural analysis model
  const model = analysis();
  const has = (m: RawModel | null): boolean => !!m && m.members.length + m.shells.length + m.arcs.length > 0;
  if (model && has(model)) { model.label = 'Structural analysis model'; if (has(building)) { building.label = 'Building elements'; model.other = { label: 'Building elements', model: building }; } return model; }
  if (!has(building)) throw new ImportError(`There are no beams, columns, slabs, walls or other structural elements that Nodal can read in this IFC file.${building.skipped.length ? ' It holds: ' + building.skipped.slice(0, 5).map(s => `${countOf(s)} (${s.why})`).join('; ') + '.' : ''}`);
  return building;

  function analysis(): RawModel | null {
    const curves = S.all('IFCSTRUCTURALCURVEMEMBER', 'IFCSTRUCTURALCURVEMEMBERVARYING'), surfs = S.all('IFCSTRUCTURALSURFACEMEMBER', 'IFCSTRUCTURALSURFACEMEMBERVARYING'); if (!curves.length && !surfs.length) return null;
    const raw = base(), group = grouper(raw), out = new SkipList(), said = new Set<string>(), names = new Map<number, string>(), used = new Set<string>(), ends = new Map<number, { a: V3; b: V3 }>();
    const topo = (el: number): number => refs(A(ref(A(el)[6]))[2]).flatMap(r => refs(A(r)[3]))[0] ?? 0, vertex = (x: Arg | undefined) => P(A(ref(x))[0]), M = (el: number) => placement(A(el)[5]) ?? xIdentity();
    // End releases: the connection of a member with a point, with free rotations.
    const free = (x: Arg | undefined): boolean => { const e = E(x); if (e) return e === 'F'; const p = plain(x); return p === null || p === 0; }, rel = new Map<number, [V3, boolean[]][]>(); let springs = 0;
    const dofs = (id: number): boolean[] => { const a = A(id); return [1, 2, 3, 4, 5, 6].map(i => { const p = plain(a[i]); if (typeof p === 'number' && p > 0) springs++; return !free(a[i]); }); };
    for (const r of S.all('IFCRELCONNECTSSTRUCTURALMEMBER', 'IFCRELCONNECTSWITHECCENTRICITY')) { const a = A(r), c = ref(a[6]); if (!c || S.type(c) !== 'IFCBOUNDARYNODECONDITION') continue; const k = ref(a[4]), pc = ref(a[5]), l = rel.get(k) ?? []; l.push([xPoint(M(pc), vertex({ r: topo(pc) })), dofs(c)]); rel.set(k, l); }
    for (const el of curves) {
      const a = A(el), e = topo(el), t = S.type(e); if (!/^IFC(EDGE|EDGECURVE|ORIENTEDEDGE|SUBEDGE)$/.test(t)) { out.add('member', 'its line is not in a form that Nodal reads'); continue; }
      const q = t === 'IFCORIENTEDEDGE' ? A(ref(A(e)[2])) : A(e), pa = xPoint(M(el), topoPoint(q[0])), pb = xPoint(M(el), topoPoint(q[1])), kind = E(a[7]), as: As = kind === 'PIN_JOINED_MEMBER' ? 'truss' : kind === 'CABLE' || kind === 'TENSION_MEMBER' ? 'tension' : kind === 'COMPRESSION_MEMBER' ? 'compression' : 'beam';
      const mt = material(el), pid = mt.profile || propsOf.get(el) || 0, p = pid ? profile(pid) : null; let nm = clean(str(a[2])) || `M${el}`; if (used.has(nm)) nm = `${nm} #${el}`; used.add(nm); names.set(el, nm); ends.set(el, { a: pa, b: pb });
      const R = ['', ''] as [string, string]; for (const [pt, d] of rel.get(el) ?? []) { const f = ['rx', 'ry', 'rz'].filter((_, i) => !d[3 + i]).join(' '); if (f) R[dist(pt, pa) <= dist(pt, pb) ? 0 : 1] = f; }
      const g: RawGroup = { label: `Members ${p ? p.name || sizeName(p.spec!) : 'without a section'}`, role: 'member', as, material: materialSpec(mt.name, 'member'), ...(p?.spec ? { section: p.spec, sectionName: p.name || sizeName(p.spec) } : {}), ...(as === 'beam' && (R[0] || R[1]) ? { rel: R } : {}) };
      if (!p?.spec) said.add(pid ? 'Some sections are not in a form that Nodal reads: an I-section stands in for them.' : 'Some members have no section in the file: an I-section stands in for them.'); if (R[0] || R[1]) said.add('End releases are read in the axes of each member.');
      raw.members.push({ a: pa, b: pb, g: group(g), ...(isRef(a[8]) ? { up: unit(xVector(M(el), P(a[8]))) } : {}), name: nm });
    }
    for (const el of surfs) {
      const a = A(el), f = topo(el), b = refs(A(f)[0]), loop = (id: number): V3[] => { const l = ref(A(id)[0]), t = S.type(l); if (t === 'IFCPOLYLOOP') return refs(A(l)[0]).map(r => xPoint(M(el), P({ r }))); if (t === 'IFCEDGELOOP') return refs(A(l)[0]).map(o => { const q = A(o), e = A(ref(q[2])); return xPoint(M(el), topoPoint(E(q[3]) === 'F' ? e[1] : e[0])); }); return []; }, rs = b.map(loop).filter(l => l.length > 2); if (!rs.length) { out.add('surface', 'its edges are not in a form that Nodal reads'); continue; }
      const n = newellNormal(rs[0]), o = rs[0][0], x = unit(sub(rs[0][1], o)), y = cross(n, x), to = (p: V3): P2 => [dot(sub(p, o), x), dot(sub(p, o), y)], t = N(a[8]) * F; if (!(t > 0)) said.add('Some surfaces have no thickness: 200 mm is used.');
      raw.shells.push({ mesh: plateMeshSized(rs[0].map(to), rs.slice(1).map(l => l.map(to)), q => add(o, add(mul(x, q[0]), mul(y, q[1]))), edgeFor(Math.abs(area2(rs[0].map(to))))), g: group({ label: `Surfaces ${Math.round((t || 0.2) * 1e4) / 10} mm`, role: 'slab', as: 'shell', thickness: t || 0.2, material: materialSpec(material(el).name, 'slab') }), name: clean(str(a[2])) });
    }
    const at = new Map<number, V3>();
    for (const el of S.all('IFCSTRUCTURALPOINTCONNECTION')) { const a = A(el), q = topo(el); if (!q) continue; const p = xPoint(M(el), vertex({ r: q })); at.set(el, p); if (!isRef(a[7])) continue; const d = dofs(ref(a[7])), c = ['ux', 'uy', 'uz', 'rx', 'ry', 'rz'].filter((_, i) => d[i]); if (c.length) raw.supports.push({ p, cond: c.length === 6 ? 'fixed' : c.join(' ') }); if (isRef(a[8])) said.add('Supports are taken in global axes.'); }
    if (springs) said.add('Springs at supports and connections are taken as rigid.');
    for (const t of ['IFCSTRUCTURALCURVECONNECTION', 'IFCSTRUCTURALSURFACECONNECTION']) for (const el of S.all(t)) if (isRef(A(el)[7])) out.add('line or area support', 'Nodal takes supports at points');
    // Loads
    const on = new Map<number, number>(), caseOf = new Map<number, string>(); for (const r of S.all('IFCRELCONNECTSSTRUCTURALACTIVITY')) { const a = A(r); on.set(ref(a[5]), ref(a[4])); } for (const r of S.all('IFCRELASSIGNSTOGROUP')) { const a = A(r), g = ref(a[6]); if (/LOAD(GROUP|CASE)/.test(S.type(g))) for (const o of refs(a[4])) caseOf.set(o, clean(str(A(g)[2]), 40).replace(/[,;]/g, ' ') || 'LC1'); }
    for (const el of S.all('IFCSTRUCTURALPOINTACTION', 'IFCSTRUCTURALLINEARACTION', 'IFCSTRUCTURALCURVEACTION', 'IFCSTRUCTURALPLANARACTION', 'IFCSTRUCTURALSURFACEACTION')) {
      const a = A(el), l = ref(a[7]), lt = S.type(l), b = A(l), n = (i: number) => N(b[i]), to = on.get(el) ?? 0, cs = caseOf.get(el) ?? 'LC1';
      if (E(a[8]) === 'LOCAL_COORDS') { out.add('load', 'it acts in local axes'); continue; }
      if (S.type(el) === 'IFCSTRUCTURALPOINTACTION' && lt === 'IFCSTRUCTURALLOADSINGLEFORCE') { const q = topo(el), p = q && S.type(q) === 'IFCVERTEXPOINT' ? xPoint(M(el), vertex({ r: q })) : at.get(to); if (!p) { out.add('point load', 'it has no place'); continue; } raw.loads.push({ kind: 'point', case: cs, p, f: mul(v(n(1), n(2), n(3)), FORCE), m: mul(v(n(4), n(5), n(6)), MOM) }); continue; }
      if (/IFCSTRUCTURAL(LINEAR|CURVE)ACTION/.test(S.type(el)) && lt === 'IFCSTRUCTURALLOADLINEARFORCE' && names.has(to)) { if (n(4) || n(5) || n(6)) { out.add('line load', 'it has distributed moments'); continue; } if (/PROJECTED/.test(JSON.stringify(a.slice(9)))) { out.add('line load', 'it acts on the projected length'); continue; } raw.loads.push({ kind: 'line', case: cs, members: [names.get(to)!], q: mul(v(n(1), n(2), n(3)), LINE) }); continue; }
      out.add('load', `${lt.replace('IFCSTRUCTURALLOAD', '').toLowerCase() || 'this kind of'} loads are not read`);
    }
    for (const g of raw.groups) if (g.material?.assumed) said.add(g.material.assumed + '.');
    numbered(raw.groups); raw.facts.push(`${S.schema} structural analysis model: ${count(curves.length, 'curve member')}, ${count(surfs.length, 'surface member')}, ${count(raw.supports.length, 'support')}, ${count(raw.loads.length, 'load')}`); raw.assumed = [...said]; raw.skipped = out.list(); return raw;
    function topoPoint(x: Arg | undefined): V3 { return T(x) === 'IFCVERTEXPOINT' ? vertex(x) : v(); }
  }
}

/** Groups with one name get numbers: “Beams custom shape 2”. */
function numbered(gs: RawGroup[]): void { const n = new Map<string, number>(); for (const g of gs) { const k = (n.get(g.label) ?? 0) + 1; n.set(g.label, k); if (k > 1) g.label += ` (${k})`; } }

function scaled(s: SectionSpec, k: number): SectionSpec { if (s.kind === 'aisc') return s; if (s.kind === 'outline') return { kind: 'outline', outer: s.outer.map(p => p.map(x => x * k)), holes: s.holes.map(h => h.map(p => p.map(x => x * k))) }; return Object.fromEntries(Object.entries(s).map(([n, x]) => [n, typeof x === 'number' ? x * k : x])) as unknown as SectionSpec; }
/** The section with left and right exchanged. Symmetric ones stay; a channel is turned around by the caller. */
function mirrored(s: SectionSpec): SectionSpec {
  const flip = (r: number[][]) => r.map(p => [-p[0], p[1]]).reverse();
  if (s.kind === 'outline') return { kind: 'outline', outer: flip(s.outer), holes: s.holes.map(flip) };
  const shape = s.kind === 'aisc' && /^L\d/.test(s.name) ? findShape(s.name) : undefined; if (shape) return mirrored({ kind: 'angle', h: shape.d * 0.0254, b: shape.bf * 0.0254, t: shape.tf * 0.0254 });
  if (s.kind === 'angle') { const o = [[0, 0], [s.b, 0], [s.b, s.t], [s.t, s.t], [s.t, s.h], [0, s.h]], c = centroid2(o); return { kind: 'outline', outer: flip(o.map(p => [p[0] - c.x, p[1] - c.y])), holes: [] }; }
  return s;
}
