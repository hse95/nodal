/**
 * Influence lines: how one response (a section force, a reaction or a displacement) changes while a load of 1
 * moves along a chain of members.
 *
 * A response r of a linear structure is r = aᵀu + (loads applied straight at a support), and u = K⁻¹F, so
 * r = yᵀF with K y = a. One solution for y therefore gives the influence of a load at every node of the path
 * (Maxwell–Betti reciprocity). The frame members of the path are first divided at the load positions, and the
 * member that carries the response is divided at the section, so all loads sit on nodes and no fixed-end forces
 * enter. Dividing a member does not change the solution: the member stiffness is exact for loads at its ends.
 *
 * A truss bar cannot carry a load between its ends, so on truss members the load is handed to the two joints in
 * proportion (as by stringers and floor beams), which makes the line straight between joints.
 *
 * The section is just after the given point, in the direction of travel (just before it at the end of the path).
 */
import { FEModel, FEBeam, nodeXYZ, nodeCount, beamEnds } from './model';
import { FESystem, ModelError } from './system';
import { runSerial, Steps } from './parallel';
import { checkModel } from './analysis';
import { beamKinematics, sectionForces } from './beam';
import { V3, v, add, sub, mul, dot, cross, dist, unit, len } from '../geom/vec';

export const SECTION_FORCES = ['N', 'Vy', 'Vz', 'T', 'My', 'Mz'];
const DOFS = ['x', 'y', 'z', 'mx', 'my', 'mz'], DISPS = ['ux', 'uy', 'uz', 'rx', 'ry', 'rz'];
export type Response = { kind: 'section' | 'reaction' | 'displacement'; k: number };
/** "moment", "shear", "axial", "reaction", "deflection", or an exact name: My, Vz, N, "reaction x", "reaction my", uz… */
export function parseResponse(text: string): Response {
  const raw = String(text ?? '').trim(), t = raw.toLowerCase().replace(/[\s_-]+/g, ' ');
  const sec = SECTION_FORCES.indexOf(raw);
  if (sec >= 0) return { kind: 'section', k: sec };
  const plain: Record<string, Response> = { moment: { kind: 'section', k: 4 }, 'bending moment': { kind: 'section', k: 4 }, shear: { kind: 'section', k: 2 }, 'shear force': { kind: 'section', k: 2 }, axial: { kind: 'section', k: 0 }, 'axial force': { kind: 'section', k: 0 }, torsion: { kind: 'section', k: 3 }, torque: { kind: 'section', k: 3 }, reaction: { kind: 'reaction', k: 2 }, deflection: { kind: 'displacement', k: 2 }, displacement: { kind: 'displacement', k: 2 } };
  if (plain[t]) return plain[t];
  const d = DISPS.indexOf(t); if (d >= 0) return { kind: 'displacement', k: d };
  const m = /^reaction (.+)$/.exec(t), r = m ? DOFS.indexOf(m[1].replace(/^f/, '')) : -1;
  if (r >= 0) return { kind: 'reaction', k: r };
  throw new ModelError(`Response "${raw}" is not known. Use moment, shear, axial, reaction or deflection, or an exact name: ${SECTION_FORCES.join(', ')}, reaction x / y / z / mx / my / mz, ${DISPS.join(', ')}.`);
}

export interface InfluenceOptions {
  response: string;
  /** Where the response is read [m]. */
  at: V3;
  /** IDs of the members the load moves along (empty = all line elements). */
  ids?: string[];
  /** Direction of the load of 1 N. */
  dir?: V3;
  /** Number of load positions along the whole path, about. */
  positions?: number;
}
export interface InfluenceResult {
  k: 'influence';
  response: Response;
  /** Name of the response, for tables and drawings. */
  name: string;
  /** Distance along the path [m], the load position in space, and the response to a load of 1 N there (SI). */
  s: number[]; pts: V3[]; value: number[];
  length: number;
  /** The point where the response is read, on the structure. */
  at: V3;
  messages: string[];
  summary: string;
}

/** How a drawn influence line is shown in the 3D view: points on the path and on the line, and the values between them (project units). Kept beside the curve, so the curve itself stays an ordinary curve. */
export interface InfluenceBand { base: V3[]; top: V3[]; y: number[]; at: V3; up: V3; text: string }
export const influenceBands = new WeakMap<object, InfluenceBand>();

/** The members of the path in order, each with its direction of travel. */
export function chain(m: FEModel, els: number[]): { e: number; flip: boolean }[] {
  const at = new Map<number, number[]>();
  for (const e of els) for (const n of m.beams[e].n) at.set(n, [...(at.get(n) ?? []), e]);
  const branch = [...at].find(([, l]) => l.length > 2);
  const p = (n: number) => { const q = nodeXYZ(m, n); return `(${+q.x.toFixed(3)}, ${+q.y.toFixed(3)}, ${+q.z.toFixed(3)})`; };
  if (branch) throw new ModelError(`The load path branches at ${p(branch[0])}, in m: ${branch[1].length} of its members meet there. Give the beams the load moves along their own ID and write it in Path.`);
  const ends = [...at].filter(([, l]) => l.length === 1).map(([n]) => n);
  if (ends.length === 0) throw new ModelError('The load path is a closed loop. Give Path the ID of members that form an open line.');
  if (ends.length > 2) throw new ModelError(`The load path is not one continuous line: it has ${ends.length / 2} separate parts. Write the ID of the members the load moves along in Path.`);
  ends.sort((a, b) => { const A = nodeXYZ(m, a), B = nodeXYZ(m, b), tol = 1e-9 + 1e-6 * dist(A, B); return Math.abs(A.x - B.x) > tol ? A.x - B.x : Math.abs(A.y - B.y) > tol ? A.y - B.y : A.z - B.z; });
  const out: { e: number; flip: boolean }[] = [], used = new Set<number>();
  let n = ends[0];
  for (;;) {
    const e = at.get(n)!.find(x => !used.has(x));
    if (e === undefined) break;
    used.add(e);
    const flip = m.beams[e].n[0] !== n;
    out.push({ e, flip });
    n = m.beams[e].n[flip ? 0 : 1];
  }
  return out;
}

export const influenceLine = (model: FEModel, opt: InfluenceOptions, cancelled?: () => boolean): InfluenceResult => runSerial(influenceSteps(model, opt, cancelled));
export function* influenceSteps(model: FEModel, opt: InfluenceOptions, cancelled?: () => boolean): Steps<InfluenceResult> {
  const messages = checkModel(model, opt), resp = parseResponse(opt.response), ids = (opt.ids ?? []).map(x => x.trim()).filter(Boolean);
  const dir = opt.dir ?? v(0, 0, -1);
  if (!(len(dir) > 0)) throw new ModelError('The load direction must not be zero');
  const d = unit(dir), nPos = Math.min(2000, Math.max(2, Math.round(opt.positions ?? 100)));
  const pathEls = model.beams.map((_, i) => i).filter(i => !ids.length || ids.includes(model.beams[i].id));
  if (!pathEls.length) throw new ModelError(ids.length ? `No line element has the ID ${ids.map(x => `"${x}"`).join(' or ')}. IDs in the model: ${[...new Set(model.beams.map(b => b.id))].map(x => `"${x}"`).join(', ')}.` : 'The model has no line elements for the load to move along.');
  const path = chain(model, pathEls);
  if (model.beams.some(b => b.type === 'cable' || b.type === 'tension' || b.type === 'compression')) messages.push('Influence lines need a linear structure: cables and tension- or compression-only members are treated as ordinary two-way bars.');

  // ---- where the response is read
  const ends = model.beams.map(b => beamEnds(model, b)), L = ends.map(([a, b]) => dist(a, b));
  let lo = v(Infinity, Infinity, Infinity), hi = v(-Infinity, -Infinity, -Infinity);
  for (let i = 0; i < nodeCount(model); i++) { const q = nodeXYZ(model, i); lo = v(Math.min(lo.x, q.x), Math.min(lo.y, q.y), Math.min(lo.z, q.z)); hi = v(Math.max(hi.x, q.x), Math.max(hi.y, q.y), Math.max(hi.z, q.z)); }
  const size = Math.max(dist(lo, hi), 1e-9), far = 0.01 * size, order = new Map(path.map((x, i) => [x.e, i]));
  const where = (p: V3) => `(${+p.x.toFixed(3)}, ${+p.y.toFixed(3)}, ${+p.z.toFixed(3)}) m`;
  const cuts = model.beams.map(() => new Set<number>());          // interior fractions at which each member is divided
  let secEl = -1, secT = 0, node = -1;                             // section: member and fraction; or a node
  const onMember = (wantBeam: boolean): { e: number; t: number; d: number } | null => {
    let best: { e: number; t: number; d: number; r: number } | null = null;
    model.beams.forEach((b, e) => {
      const [a, c] = ends[e], ax = sub(c, a), t = Math.min(1, Math.max(0, dot(sub(opt.at, a), ax) / (L[e] * L[e]))), dd = dist(opt.at, add(a, mul(ax, t)));
      if (wantBeam && b.type !== 'beam' && resp.k !== 0) return;
      // Where members meet: the member after the point on the path, then other path members, then the rest.
      const o = order.get(e), after = o !== undefined && !((path[o].flip ? 1 - t : t) > 1 - 1e-9), r = o === undefined ? 2 : after ? 0 : 1;
      if (!best || dd < best.d - 1e-7 * size || (dd < best.d + 1e-7 * size && r < best.r)) best = { e, t, d: dd, r };
    });
    return best;
  };
  if (resp.kind === 'reaction') {
    let bd = Infinity;
    for (const s of model.supports) { const dd = dist(nodeXYZ(model, s.node), opt.at); if (dd < bd) { bd = dd; node = s.node; } }
    if (bd > far) throw new ModelError(`There is no support at ${where(opt.at)}. The nearest one is at ${where(nodeXYZ(model, node))}.`);
    const s = model.supports.find(x => x.node === node)!, held = (i: number) => s.fix[i] || (s.spring?.[i] ?? 0) > 0;
    if (resp.k !== 2 && resp.k !== 3 && resp.k !== 4 && (model.diaphragms ?? []).some(g => g.master === node || g.slaves.includes(node))) throw new ModelError(`The support at ${where(nodeXYZ(model, node))} lies on a rigid diaphragm. Influence lines of its reactions in the plane of the floor (x, y, mz) are not available; the other reactions are.`);
    if (!(s.axes ? [0, 1, 2].some(i => held(i + (resp.k > 2 ? 3 : 0))) : held(resp.k))) throw new ModelError(`The support at ${where(nodeXYZ(model, node))} does not restrain that direction, so it has no such reaction.`);
  } else {
    const h = onMember(resp.kind === 'section');
    let nn = -1, nd = Infinity;
    if (resp.kind === 'displacement') for (let i = 0; i < nodeCount(model); i++) { const dd = dist(nodeXYZ(model, i), opt.at); if (dd < nd) { nd = dd; nn = i; } }
    if (resp.kind === 'displacement' && nn >= 0 && (!h || nd <= h.d + 1e-7 * size)) { if (nd > far) throw new ModelError(`There is no node or member at ${where(opt.at)}.`); node = nn; }
    else {
      if (!h || h.d > far) throw new ModelError(`There is no ${resp.kind === 'section' && resp.k ? 'frame member' : 'member'} at ${where(opt.at)}. Put the point on a member.`);
      secEl = h.e; secT = h.t < 1e-7 ? 0 : h.t > 1 - 1e-7 ? 1 : h.t;
      const frame = model.beams[secEl].type === 'beam';
      if (resp.kind === 'displacement' && !frame) { node = model.beams[secEl].n[secT < 0.5 ? 0 : 1]; messages.push('Deflections of a truss are read at its joints; the nearest joint was used.'); secEl = -1; }
      else if (frame && secT > 0 && secT < 1) cuts[secEl].add(secT);
    }
  }

  // ---- divide the members of the path at the load positions
  const length = path.reduce((s, x) => s + L[x.e], 0);
  for (const { e } of path) if (model.beams[e].type === 'beam') { const n = Math.max(1, Math.ceil(nPos * L[e] / length - 1e-9)); for (let i = 1; i < n; i++) { const t = i / n; if (![...cuts[e]].some(x => Math.abs(x - t) < 1e-6)) cuts[e].add(t); } }
  const nodes = [...model.nodes], beams: FEBeam[] = [], pieces: { el: number[]; t: number[]; nodes: number[] }[] = [];
  model.beams.forEach((b, e) => {
    const t = [0, ...[...cuts[e]].sort((x, y) => x - y), 1], [a, c] = ends[e], ns = [b.n[0]], el: number[] = [];
    for (let i = 1; i < t.length - 1; i++) { const q = add(a, mul(sub(c, a), t[i])); ns.push(nodes.length / 3); nodes.push(q.x, q.y, q.z); }
    ns.push(b.n[1]);
    for (let i = 0; i + 1 < t.length; i++) {
      const first = i === 0, last = i === t.length - 2, none = [false, false, false, false, false, false];
      el.push(beams.length);
      beams.push({ ...b, n: [ns[i], ns[i + 1]], rel: [...(first ? b.rel.slice(0, 6) : none), ...(last ? b.rel.slice(6) : none)], off: b.off && (first || last) ? [first ? b.off[0] : [0, 0, 0], last ? b.off[1] : [0, 0, 0]] : null, pre: 0, l0: 1 });
    }
    pieces.push({ el, t, nodes: ns });
  });
  const fine: FEModel = { ...model, nodes, beams, loads: [], cases: ['LC1'], combos: [], supports: model.supports.map(s => ({ ...s, disp: null })) };

  // ---- K y = a
  const sys = new FESystem(fine, cancelled), a = new Float64Array(6 * sys.nn), direct = new Float64Array(6 * sys.nn);   // `direct`: effect of a load straight on a restrained degree of freedom
  let atStart = true, secPiece = -1, bodyAfter = true;
  if (secEl >= 0 && resp.kind === 'displacement') { const pc = pieces[secEl]; node = pc.nodes[pc.t.findIndex(t => Math.abs(t - secT) < 1e-9)]; }
  if (resp.kind === 'section') {
    // The piece of the member beyond the point in the direction of travel (or before it, at the end of the member).
    const pc = pieces[secEl], o = order.get(secEl), flip = o !== undefined && path[o].flip, frame = model.beams[secEl].type === 'beam';
    const i = frame ? pc.t.findIndex(t => Math.abs(t - secT) < 1e-9) : 0;
    bodyAfter = flip ? i > 0 : i < pc.el.length;
    atStart = flip ? !bodyAfter : bodyAfter;
    secPiece = pc.el[atStart ? i : i - 1];
    const kin = beamKinematics(fine, beams[secPiece]), z = [0, 0, 0], B = sys.B[secPiece], dofs = sys.elementDofs(secPiece);
    const c = [0, 1, 2, 3, 4, 5].map(j => sectionForces([0, 1, 2, 3, 4, 5].map(q => (q === j ? 1 : 0)), z, z, kin.L, atStart ? 0 : kin.L)[resp.k]);
    for (let j = 0; j < 12; j++) { let s = 0; for (let q = 0; q < 6; q++) if (c[q] !== 0) for (let r = 0; r < 12; r++) s += c[q] * kin.k[q][r] * B[r][j]; a[dofs[j]] += s; }
  } else {
    // Global component k at a node whose degrees of freedom may be in rotated support axes.
    const Q = sys.nodeAxes.get(node), g = resp.k % 3, o = 6 * node + (resp.k > 2 ? 3 : 0);
    for (let j = 0; j < 3; j++) {
      const w = Q ? Q[3 * j + g] : j === g ? 1 : 0, i = o + j;
      if (w === 0) continue;
      if (resp.kind === 'displacement') { a[i] += w; continue; }
      if (sys.fixed[i] === 1) {
        direct[i] -= w;
        for (let e = 0; e < sys.elNodes.length; e++) { const ds = sys.elementDofs(e), r = ds.indexOf(i); if (r >= 0) ds.forEach((dj, q) => { a[dj] += w * sys.Ke[e][r][q]; }); }
      } else if (sys.spring[i] > 0) a[i] -= w * sys.spring[i];
    }
  }
  const b = sys.gather(a);
  const f = yield* sys.factorP(sys.assembleK()), x = f.solve(b), y = new Float64Array(6 * sys.nn);
  f.dispose?.();
  for (let i = 0; i < y.length; i++) y[i] = (sys.eq[i] >= 0 ? x[sys.eq[i]] : 0) + direct[i];
  for (const [i, ts] of sys.terms) for (const t of ts) if (sys.eq[t.d] >= 0) y[i] += t.c * x[sys.eq[t.d]];
  sys.toGlobalAxes(y);

  // ---- read y along the path
  const s: number[] = [], pts: V3[] = [], value: number[] = [];
  const at = (n: number, off: number[] | null): number => {
    if (!sys.nodeAxes.has(n)) for (let i = 0; i < 3; i++) if (sys.fixed[6 * n + i] === 2 && Math.abs([d.x, d.y, d.z][i]) > 1e-9) throw new ModelError(`Nothing in the model can carry a load in that direction at ${where(v(nodes[3 * n], nodes[3 * n + 1], nodes[3 * n + 2]))}. Use frame members, or change the load direction.`);
    const u = v(y[6 * n], y[6 * n + 1], y[6 * n + 2]), th = v(y[6 * n + 3], y[6 * n + 4], y[6 * n + 5]);
    return dot(d, off ? add(u, cross(th, v(off[0], off[1], off[2]))) : u);
  };
  const push = (si: number, p: V3, val: number) => { const k = s.length - 1; if (k >= 0 && Math.abs(s[k] - si) < 1e-9 * length && Math.abs(value[k] - val) < 1e-9 * (Math.abs(val) + Math.abs(value[k])) + 1e-15) return; s.push(si); pts.push(p); value.push(val); };
  let s0 = 0;
  for (const { e, flip } of path) {
    const pc = pieces[e], n = pc.t.length, off = model.beams[e].off, [pa, pb] = ends[e];
    for (let q = 0; q < n; q++) {
      const i = flip ? n - 1 - q : q, t = pc.t[i], here = s0 + (flip ? 1 - t : t) * L[e], p = add(pa, mul(sub(pb, pa), t));
      const val = at(pc.nodes[i], off ? (i === 0 ? off[0] : i === n - 1 ? off[1] : null) : null);
      // At the section itself the load passes from one side to the other: the force there jumps by the load.
      let jump = 0;
      if (secPiece >= 0 && e === secEl && resp.k < 3 && model.beams[e].type === 'beam' && i === (atStart ? pc.el.indexOf(secPiece) : pc.el.indexOf(secPiece) + 1)) {
        const R = beamKinematics(fine, beams[secPiece]).R, w = [0, 1, 2].map(r => R[3 * r] * d.x + R[3 * r + 1] * d.y + R[3 * r + 2] * d.z);
        jump = (atStart ? -1 : 1) * sectionForces([0, 0, 0, 0, 0, 0], w, w, 1, 1)[resp.k];
      }
      if (Math.abs(jump) > 1e-12) { const inside = val + jump; if (bodyAfter) { push(here, p, val); push(here, p, inside); } else { push(here, p, inside); push(here, p, val); } }
      else push(here, p, val);
    }
    s0 += L[e];
  }
  const read = resp.kind === 'section' ? (() => { const [p, q] = ends[secEl]; return add(p, mul(sub(q, p), secT)); })() : v(nodes[3 * node], nodes[3 * node + 1], nodes[3 * node + 2]);
  const name = resp.kind === 'section' ? SECTION_FORCES[resp.k] : resp.kind === 'reaction' ? (resp.k < 3 ? 'R' : 'M') + 'xyz'[resp.k % 3] : DISPS[resp.k];
  return { k: 'influence', response: resp, name, s, pts, value, length, at: read, messages: [...messages, ...sys.messages], summary: `Influence line of ${name}: ${s.length} load positions over ${+length.toFixed(3)} m` };
}
/** Areas of the parts above and below zero (trapezoidal rule, split at the zero crossings) [response · m]. */
export function influenceAreas(s: number[], y: number[]): { positive: number; negative: number } {
  let positive = 0, negative = 0;
  const put = (A: number) => { if (A > 0) positive += A; else negative += A; };
  for (let i = 1; i < s.length; i++) {
    const h = s[i] - s[i - 1], a = y[i - 1], b = y[i];
    if (a * b >= 0) put(h * (a + b) / 2); else { const t = a / (a - b); put(t * h * a / 2); put((1 - t) * h * b / 2); }
  }
  return { positive, negative };
}
