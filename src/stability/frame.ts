/**
 * Linear buckling of a whole model with the twist and the warping of its frame members: the option "Warping and twist" of the
 * Buckling Analysis. Every frame member gets a seventh freedom, the rate of twist (element.ts), and is divided into pieces here, so a
 * member may be a single element in the model.
 *
 * The state before buckling is that of Linear Static: axial forces, shears, both moments and the torque of every member. Loads are taken to act
 * in the plane through the shear center, at a height that can be chosen. Everything else of the model (trusses, shells, solids, springs, links,
 * rigid floors, supports) takes part as in the buckling analysis without this option.
 *
 * Joints. The rate of twist, and with it the warping, runs on through a node from one member to the next that lies in line with it and has parallel
 * section axes. Every other member end is free to warp, or held against warping where asked for. Six freedoms of the joint turn as a vector; the
 * moments and shears at member ends act on the turned joint (addEnds in element.ts).
 */
import { FEModel, FEBeam, FELoad, nodeCount, nodeXYZ, Section } from '../fe/model';
import { FESystem, FEResult, CaseLoads, ModeResult, ModelError, now } from '../fe/system';
import { SymCSC, buildPattern } from '../fe/sparse';
import { Mat, zeros, localStiffness, congruence, BeamKin, matVec } from '../fe/beam';
import { kinOf, forceReader } from '../fe/post';
import { checkModel, refuseTendons } from '../fe/analysis';
import { divide, plan, joinMode, axialForce, axialChange, byRatio, unitRatio, tooCoarse, FIRST, HIGHER } from '../fe/refine';
import { ThinWalled, thinWalled, centered } from './thinwall';
import { elasticK, torsionK, geometricK, toCentroid, addEnds, Resultants } from './element';
import { positiveModes, Modes, NotHeld } from './eigen';
import { afterBuckling, bendsWeakly, weakText, WEAK_KIND } from './checks';

export interface TwistOptions {
  loadSet?: string; modes?: number;
  /** Member ends that are not in line with another member: 0 free to warp, 1 held where the support fixes all three rotations, 2 held everywhere. */
  warpEnds?: 0 | 1 | 2;
  /** Height of the loads on members: 1 at the top of the section (on a standing member the side that the load pushes on), 0 at the shear center, −1 at the other side, or between. Self-weight acts at the centroid. */
  loadHeight?: number;
  /** Smallest number of pieces per member (default 8). */
  pieces?: number;
  /** Keep the elements of the model as they are drawn: for studies of the mesh. */
  asDrawn?: boolean;
}
/** What the 3D view needs to draw members that twist: per mode and frame member, the displacement and the rotation of its axis at equal steps, in global axes. */
export interface TwistInfo {
  /** Frame members (indices into the model) and the steps in each. */
  members: number[]; steps: number[];
  /** Per mode, for all members one after the other and for each of their steps + 1 points: ux, uy, uz, rx, ry, rz. */
  shapes: Float64Array[];
  /** Name of the kind of every mode, and the member that takes the largest part in it. */
  kinds: { text: string; member: string; twist: number }[];
  warpEnds: 0 | 1 | 2; loadHeight: number;
}
export const heightOf = (s: ThinWalled, h: number): number => s.zs + (h >= 0 ? h * (s.top - s.zs) : -h * (s.bottom - s.zs));
/** The same along y: 1 at the right edge of the section, 0 at the shear center, −1 at the left edge. */
export const sideOf = (s: ThinWalled, h: number): number => s.ys + (h >= 0 ? h * (s.right - s.ys) : -h * (s.left - s.ys));
/**
 * Where a transverse load (fy, fz, local axes) acts, from the shear center. `uy` and `uz` are the vertical parts of the local y and z axes.
 * A member that is not steeper than 60° has a top: the height is measured along the local axis that is closer to the vertical. A steep or standing
 * member has none: there 1 is the side that the load pushes on and −1 the side away from it.
 */
export function loadArm(s: ThinWalled, uy: number, uz: number, lift: number, fy: number, fz: number): [number, number] {
  if (!lift) return [0, 0];
  if (Math.hypot(uy, uz) > 0.5) return Math.abs(uz) >= Math.abs(uy) ? [0, heightOf(s, uz > 0 ? lift : -lift) - s.zs] : [sideOf(s, uy > 0 ? lift : -lift) - s.ys, 0];
  return [fy ? sideOf(s, fy > 0 ? -lift : lift) - s.ys : 0, fz ? heightOf(s, fz > 0 ? -lift : lift) - s.zs : 0];
}
/** True where a load at this place turns the section about its shear center before it buckles, or would do so if it acted through the centroid. */
export const twistsBefore = (s: ThinWalled, arm: [number, number], fy: number, fz: number): boolean => { const f = Math.hypot(fy, fz), d = s.top - s.bottom; return Math.abs(s.ys * fz - s.zs * fy) > 1e-3 * f * d || Math.abs(arm[0] * fz - arm[1] * fy) > 0.02 * f * d; };
export const TWIST_BEFORE = 'The loads are taken in the plane through the shear center. Loads through the web or the centroid, or sideways loads at a flange, would also twist the member before it buckles; that is not included.';

interface Piece { e: number; x0: number; L: number; nodes: [number, number]; rel: boolean[]; chi: [number, number]; extra: number[] }
/** Buckling with warping and twist. Every frame member has at least eight pieces, and more where its axial force asks for them (refine.ts); `asDrawn` keeps the elements of the model. */
export function solveTwistBuckling(model: FEModel, opt: TwistOptions, cancelled: () => boolean = () => false): FEResult {
  const want = Math.max(2, Math.min(40, Math.round(opt.pieces ?? 8))), count = (b: FEBeam) => (b.type !== 'beam' || opt.asDrawn ? 1 : Math.max(1, Math.ceil(want / (b.cn ?? 1))));
  let coarse = 1; while (model.beams.reduce((s, b) => s + Math.ceil(count(b) / coarse), 0) > 24000 && coarse < want) coarse *= 2;
  let n = Uint8Array.from(model.beams, b => Math.ceil(count(b) / coarse)), r = solveDivided(model, opt, n, cancelled), left: number[] = [];
  if (opt.asDrawn) return r;
  const unit = model.beams.map((b, e) => (b.type === 'beam' ? Math.abs(axialForce(r.cases[0], e)) * unitRatio(model, e) : 0)), change = model.beams.map((b, e) => (b.type === 'beam' ? axialChange(r.cases[0], e) * unitRatio(model, e) : 0));
  for (let pass = 0; pass < 4; pass++) { const v = r.modes.map(q => q.value), p = plan(model, unit.map(x => Math.max(x * v[0], x * v[v.length - 1] * FIRST / HIGHER)), change.map(x => x * v[0]), byRatio(FIRST), n); left = p.left; if (!p.some) break; n = p.n as typeof n; r = solveDivided(model, opt, n, cancelled); }
  if (left.length) r.messages.push(tooCoarse(model, left)); if (coarse > 1) r.messages.push('The model is large, so its members are divided into fewer pieces than usual. Buckling between the joints may be overestimated.');
  return r;
}
function solveDivided(model: FEModel, opt: TwistOptions, division: Uint8Array, cancelled: () => boolean): FEResult {
  const t0 = now(), warn = checkModel(model), sys = new FESystem(model, cancelled); sys.messages.push(...warn);
  const warpEnds = opt.warpEnds ?? 0, lift = opt.loadHeight ?? 0; if (![0, 1, 2].includes(warpEnds)) throw new ModelError('The choice for warping at member ends must be 0, 1 or 2.'); if (!(Math.abs(lift) <= 1)) throw new ModelError('The height of the loads must be between −1 (bottom) and 1 (top).');
  const frames = model.beams.map((b, e) => (b.type === 'beam' ? e : -1)).filter(e => e >= 0); if (!frames.length) throw new ModelError('"Warping and twist" concerns frame members, and this model has none. Switch it off for trusses, shells and solids.');
  // ---- the state before buckling: linear static, as without the option
  const loads = sys.buildLoads(true), names = [...model.cases, ...model.combos.map(c => c.name)];
  const at = opt.loadSet ? names.indexOf(opt.loadSet) : model.combos.length ? model.cases.length : 0; if (at < 0) throw new ModelError(`Load case or combination "${opt.loadSet}" is not in the model. Available: ${names.join(', ')}.`);
  if (!names.length) throw new ModelError('The model has no loads, so there is nothing to buckle.');
  const factors = at < model.cases.length ? model.cases.map((_, i) => (i === at ? 1 : 0)) : model.combos[at - model.cases.length].factors, set: CaseLoads = at < model.cases.length ? loads[at] : sys.combine(loads, factors), name = names[at];
  if (sys.unilateral.length) sys.messages.push('Tension-only, compression-only and cable members act as ordinary two-way bars in the buckling analysis.');
  refuseTendons(model, [name]);
  const f0 = sys.factor(sys.assembleK()), uRef = sys.expand(f0.solve(sys.rhs(set.F))), ref = sys.recover(name, uRef, set);

  // ---- sections
  const props = new Map<number, ThinWalled>(), unknown = new Set<string>(), vague = new Set<number>();
  for (const e of frames) { const i = model.beams[e].sec; if (props.has(i)) continue; const s = model.sections[i], t = thinWalled(s); if (!t) { unknown.add(s.name); vague.add(i); } props.set(i, t ?? centered(s, 0, 'unknown')); }
  const unnamed = `The warping constant and the shear center of ${[...unknown].map(n => `"${n}"`).join(', ')} are not known.`, askFor = 'Type Cw in Generic Section (0 is the safe value for a section with two axes of symmetry), or use AISC Shape, Thin-Walled Section, or an I, channel, angle or hollow section.';
  if (unknown.size) sys.messages.push(`${unnamed} Modes in which these members twist are not reliable. ${askFor}`);

  // ---- pieces: refine.ts divides the members; releases are taken off, because a released end gets a freedom of its own here instead of being condensed
  const cut = divide({ ...model, loads: [] }, division), pieces: Piece[] = [], of = new Map<number, number[]>(), pieceBeam: number[] = [];
  for (const e of frames) {
    const n = division[e], L = kinOf(model, e).L, list: number[] = [];
    for (let i = 0; i < n; i++) { const at = i ? cut.at[e] + i - 1 : e, q = cut.model.beams[at]; list.push(pieces.length); pieceBeam.push(at); pieces.push({ e, x0: L * i / n, L: L / n, nodes: q.n, rel: q.rel, chi: [-1, -1], extra: [] }); cut.model.beams[at] = { ...q, rel: new Array<boolean>(12).fill(false) }; }
    of.set(e, list);
  }
  const fine = cut.model, S = new FESystem(fine, cancelled), base = 6 * S.nn;
  const pieceAt = new Map(pieceBeam.map((q, i) => [q, i]));

  // ---- freedoms beyond the six of the nodes: rates of twist, and the released ends of members
  const extraNode: number[] = []; const extraFree: boolean[] = [], fresh = (node: number, free = true) => { extraNode.push(node); extraFree.push(free); return base + extraNode.length - 1; };
  const meet = new Map<number, { p: number; end: 0 | 1 }[]>(); pieces.forEach((q, p) => q.nodes.forEach((n, end) => { const l = meet.get(n); if (l) l.push({ p, end: end as 0 | 1 }); else meet.set(n, [{ p, end: end as 0 | 1 }]); }));
  const fixedTurn = new Set(model.supports.filter(s => s.fix[3] && s.fix[4] && s.fix[5]).map(s => s.node)), axes = (p: number) => S.kin[pieceBeam[p]].R; let stepped = false;
  for (const [n, l] of meet) {
    const done = new Set<number>();
    l.forEach((a, i) => {
      if (done.has(i)) return; done.add(i);
      const A = axes(a.p), sa = a.end ? -1 : 1, mate = l.findIndex((b, j) => {
        if (j <= i || done.has(j)) return false; const B = axes(b.p), sb = b.end ? -1 : 1, c = (A[0] * B[0] + A[1] * B[1] + A[2] * B[2]) * sa * sb, z = Math.abs(A[6] * B[6] + A[7] * B[7] + A[8] * B[8]);
        return c < -0.9998 && z > 0.9998 && !pieces[a.p].rel[6 * a.end + 3] && !pieces[b.p].rel[6 * b.end + 3];
      });
      if (mate >= 0) { done.add(mate); const b = l[mate], d = fresh(n); pieces[a.p].chi[a.end] = d; pieces[b.p].chi[b.end] = d; if (model.beams[pieces[a.p].e].sec !== model.beams[pieces[b.p].e].sec) stepped = true; } else { const b = model.beams[pieces[a.p].e], t = props.get(b.sec)!, mat = model.materials[b.mat], stiffEnough = Math.sqrt(mat.E * t.Cw / (mat.G * t.J)) > 0.05 * pieces[a.p].L; pieces[a.p].chi[a.end] = fresh(n, !(stiffEnough && (warpEnds === 2 || (warpEnds === 1 && fixedTurn.has(n))))); }      // angles and tees hardly feel it
    });
  }
  for (const q of pieces) q.rel.forEach((r, i) => { if (r) q.extra.push(fresh(q.nodes[i < 6 ? 0 : 1])); });
  if (stepped) sys.notes.push('Where a member runs on in line with another section, the rate of twist is taken as continuous. That is approximate when the depth changes.');

  // ---- equations: those of the nodes in the order of the solver, each followed by the further freedoms at the same node
  const keys: { k: number; d: number }[] = [], lastOf = new Float64Array(S.nn).fill(-1); for (let i = 0; i < base; i++) if (S.eq[i] >= 0) { keys.push({ k: S.eq[i], d: i }); const n = Math.floor(i / 6); lastOf[n] = Math.max(lastOf[n], S.eq[i]); }
  extraNode.forEach((n, i) => { if (extraFree[i]) keys.push({ k: (lastOf[n] >= 0 ? lastOf[n] : S.neq) + 0.5, d: base + i }); });
  keys.sort((a, b) => a.k - b.k || a.d - b.d); const eq = new Int32Array(base + extraNode.length).fill(-1); keys.forEach((q, i) => { eq[q.d] = i; }); const neq = keys.length;
  const reduce = (dofs: number[]) => {
    const eqs: number[] = [], pos = new Map<number, number>(), T = dofs.map(i => ((i < base ? S.terms.get(i) : undefined) ?? [{ d: i, c: 1 }]).filter(t => eq[t.d] >= 0).map(t => { let k = pos.get(eq[t.d]); if (k === undefined) { k = eqs.length; eqs.push(eq[t.d]); pos.set(eq[t.d], k); } return { k, c: t.c }; }));
    return { eqs, T };
  };
  const isPiece = (e: number) => pieceAt.has(e), dofsOf = (e: number): number[] => { const d = S.elementDofs(e), p = pieceAt.get(e); return p === undefined ? d : [...d, ...pieces[p].chi, ...pieces[p].extra]; };
  const maps = S.elNodes.map((_, e) => reduce(dofsOf(e))), pattern = buildPattern(neq, maps.map(m => Int32Array.from(m.eqs)));
  const put = (K: SymCSC, { eqs, T }: { eqs: number[]; T: { k: number; c: number }[][] }, M: Mat) => {
    const n = eqs.length, R = zeros(n); for (let i = 0; i < T.length; i++) for (const a of T[i]) for (let j = 0; j < T.length; j++) { const m = M[i][j]; if (m !== 0) for (const b of T[j]) R[a.k][b.k] += a.c * m * b.c; }
    for (let a = 0; a < n; a++) for (let b = a; b < n; b++) if (R[a][b] !== 0) K.add(eqs[a], eqs[b], R[a][b]);
  };
  // ---- element matrices of the pieces
  const fold = (B: Mat, n: number[]): Mat => (S as unknown as { foldAxes(B: Mat, n: number[]): Mat }).foldAxes(B, n);
  /** Local freedoms (six at each end, then χ) from the freedoms of the model. */
  const toLocal = pieces.map((q, p) => {
    const kin: BeamKin = S.kin[pieceBeam[p]], B6 = fold(kin.Tg, q.nodes), nx = q.extra.length, B = zeros(14, 14 + nx); let k = 0;
    for (let i = 0; i < 12; i++) { if (q.rel[i]) B[i][14 + k++] = 1; else for (let j = 0; j < 12; j++) B[i][j] = B6[i][j]; } B[12][12] = 1; B[13][13] = 1; return B;
  });
  const stiff = (q: Piece): Mat => {
    const b = model.beams[q.e], mat = model.materials[b.mat], sec = model.sections[b.sec], s = props.get(b.sec)!, k12 = localStiffness(mat, sec, q.L, b.shear, false), k = zeros(14), T = zeros(12);
    for (const i of [3, 9]) for (const j of [3, 9]) k12[i][j] = 0;
    for (let i = 0; i < 12; i++) T[i][i] = 1; for (const o of [0, 6]) { T[o + 1][o + 3] = -s.zs; T[o + 2][o + 3] = s.ys; }
    const kb = congruence(k12, T), t = torsionK(mat.E, mat.G, sec.J, s.Cw, q.L), it = [3, 12, 9, 13];
    for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) k[i][j] = kb[i][j]; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) k[it[i]][it[j]] += t[i][j];
    // An unsymmetric section whose product of inertia the analysis section does not carry.
    if (s.Iyz && (sec as { Iyz?: number }).Iyz === undefined) { const c = toCentroid(elasticK(mat.E, mat.G, { ...s, Iy: 0, Iz: 0, J: 0, Cw: 0 }, q.L), s); for (let i = 0; i < 14; i++) for (let j = 0; j < 14; j++) k[i][j] += c[i][j]; }
    return k;
  };
  const gravity = [0, 0, 0]; model.loads.forEach((l: FELoad) => { if (l.t === 'gravity') l.dir.forEach((d, i) => { gravity[i] += factors[l.lc] * d; }); });
  const readers = new Map(frames.map(e => [e, forceReader(model, ref, e)])), before = new Set<string>();
  /** The resultants along a piece, the factor of φ²/2 from its distributed load, and the forces on its ends. */
  const state = (q: Piece) => {
    const b = model.beams[q.e], s = props.get(b.sec)!, sec = model.sections[b.sec], kin = kinOf(model, q.e), R = kin.R, L0 = kin.L, read = readers.get(q.e)!, w = ref.beamW.subarray(6 * q.e, 6 * q.e + 6), rhoAg = model.materials[b.mat].rho * sec.A * model.g;
    const own = [1, 2].map(i => rhoAg * (R[3 * i] * gravity[0] + R[3 * i + 1] * gravity[1] + R[3 * i + 2] * gravity[2])), tiny = 1e-9 * Math.max(...Array.from(w, Math.abs), 1e-300), net = (x: number) => (Math.abs(x) > tiny ? x : 0);
    const res = (x: number): Resultants => { const f = read(q.x0 + x); return { N: f[0], My: f[4], Mz: f[5], T: f[3] }; };
    // Self-weight acts at the centroid, every other load at the chosen height over the shear center.
    const loaded = Array.from(w).some(x => x !== 0), force = (x: number) => { const t = (q.x0 + x) / L0; return [net(w[1] + (w[4] - w[1]) * t - own[0]), net(w[2] + (w[5] - w[2]) * t - own[1])]; };
    const liftAt = (x: number) => { const [fy, fz] = force(x), [ay, az] = loadArm(s, R[5], R[8], lift, fy, fz); return fy * ay + fz * az - own[0] * s.ys - own[1] * s.zs; };
    for (const x of loaded ? [0, q.L] : []) { const [fy, fz] = force(x); if (twistsBefore(s, loadArm(s, R[5], R[8], lift, fy, fz), fy, fz) || twistsBefore(s, [0, 0], own[0], own[1])) before.add(b.id); }
    const a = read(q.x0), c = read(q.x0 + q.L), ends = [-a[0], -a[1], -a[2], -a[3], a[4], -a[5], c[0], c[1], c[2], c[3], -c[4], c[5]];
    return { s, res, lift: loaded ? liftAt : undefined, ends };
  };
  const geo = (q: Piece, only?: 'N' | 'M'): Mat => {
    const st = state(q), pick = (r: Resultants): Resultants => (only === 'N' ? { N: r.N, My: 0, Mz: 0, T: 0 } : only === 'M' ? { ...r, N: 0 } : r), k = toCentroid(geometricK(st.s, q.L, x => pick(st.res(x)), only === 'N' ? undefined : st.lift), st.s);
    if (only !== 'N') addEnds(k, st.ends, st.s);
    return k;
  };
  const K = pattern.like(), Kg = pattern.like(), axial = new Float64Array(S.nb); for (let e = 0; e < model.beams.length; e++) axial[e] = (ref.beamQ[12 * e + 6] - ref.beamQ[12 * e]) / 2;
  const uFine = new Float64Array(base); uFine.set(uRef.subarray(0, 6 * nodeCount(model)));
  const cong = (M: Mat, p: number) => congruence(M, toLocal[p]);
  for (let e = 0; e < S.elNodes.length; e++) {
    if (cancelled()) throw new Error('Analysis cancelled');
    const p = pieceAt.get(e);
    if (p !== undefined) { put(K, maps[e], cong(stiff(pieces[p]), p)); put(Kg, maps[e], cong(geo(pieces[p]), p)); continue; }
    put(K, maps[e], S.Ke[e]); const G = S.elementKg(e, axial, ref.shellS, { uS: uFine, loads: set }); if (G) put(Kg, maps[e], G);
  }
  for (let i = 0; i < S.spring.length; i++) if (S.spring[i] > 0) put(K, reduce([i]), [[S.spring[i]]]);
  ref.floorK?.forEach((k, i) => { if (k !== 0) put(Kg, reduce([6 * S.diaphragms[i].def.master + 5]), [[k]]); });
  /*
   * Loads on nodes. The ends of a member are at the centroid, and the joint turns with the member. A force F on the node that acts at the point
   * a = (ya, za) of the section moves by −a φ²/2 when the member twists by φ, so it adds (Fy ya + Fz za) φ²/2 to the energy. With the terms of addEnds,
   * −(Qy ys + Qz zs) φ²/2, where the forces Q on the ends add up to F, the sum is F times the distance from the shear center, as for a distributed load.
   * At a joint the load acts on the member that takes it up: the one that passes 90 % or more of it on, by the end forces of the state before buckling.
   * A member that takes it along its axis (a column under a vertical load) feels no term. Where several members share the load, each gets the term about
   * its own axis if that lowers the critical load. No choice of a single member can then give a lower one.
   */
  const Fn = new Map<number, number[]>(); model.loads.forEach(l => { if (l.t === 'node' && factors[l.lc] !== 0) { const f = Fn.get(l.node) ?? [0, 0, 0]; for (let d = 0; d < 3; d++) f[d] += factors[l.lc] * l.f[d]; Fn.set(l.node, f); } });
  const busy = new Set<number>(); for (const l of [model.shells, model.springs ?? [], model.links ?? [], model.solids ?? []]) for (const x of l) for (const n of x.n) busy.add(n); model.beams.forEach(b => { if (b.type !== 'beam') b.n.forEach(n => busy.add(n)); });
  const where = (n: number) => { const p = nodeXYZ(model, n); return `(${+p.x.toFixed(3)}, ${+p.y.toFixed(3)}, ${+p.z.toFixed(3)})`; }, carried: string[] = [], shared: string[] = [], onJoint: string[] = [];
  for (const [n, F] of Fn) {
    const l = meet.get(n), F2 = F[0] ** 2 + F[1] ** 2 + F[2] ** 2; if (!l || !F2) continue;
    const Q = S.nodeAxes.get(n) ?? [1, 0, 0, 0, 1, 0, 0, 0, 1], free = [0, 1, 2].map(i => reduce([6 * n + 3 + i]).eqs.length > 0), lines = new Map<number, { ex: number[]; c: number; share: number; id: string; aside: boolean }>(); let rest = [0, 1, 2].map(d => F[d] + ref.reactions[6 * n + d]);
    for (const { p, end } of l) {
      const q = pieces[p], R = kinOf(model, q.e).R, b = model.beams[q.e], s = props.get(b.sec)!, fy = F[0] * R[3] + F[1] * R[4] + F[2] * R[5], fz = F[0] * R[6] + F[1] * R[7] + F[2] * R[8], across = Math.hypot(fy, fz) > 1e-6 * Math.sqrt(F2), arm = loadArm(s, R[5], R[8], lift, fy, fz);
      const ex = [0, 1, 2].map(i => Q[3 * i] * R[0] + Q[3 * i + 1] * R[1] + Q[3 * i + 2] * R[2]), turns = ex.some((x, i) => free[i] && Math.abs(x) > 1e-6), c = across && turns ? fy * (s.ys + arm[0]) + fz * (s.zs + arm[1]) : 0, on = [0, 1, 2].map(i => ref.beamQ[12 * q.e + 6 * end + i]), G = [0, 1, 2].map(d => on[0] * R[d] + on[1] * R[3 + d] + on[2] * R[6 + d]);
      rest = rest.map((x, d) => x - G[d]); const aside = across && turns && twistsBefore(s, arm, fy, fz), share = (G[0] * F[0] + G[1] * F[1] + G[2] * F[2]) / F2, o = lines.get(q.chi[end]); if (o) { o.share += share; o.c = Math.min(o.c, c); o.aside ||= aside; } else lines.set(q.chi[end], { ex, c, share, id: b.id, aside });
    }
    const all = [...lines.values()], others = busy.has(n) ? Math.max(0, (rest[0] * F[0] + rest[1] * F[1] + rest[2] * F[2]) / F2) : 0, sum = all.reduce((t, q) => t + Math.max(0, q.share), others), most = Math.sqrt(F2) * 1e-9;
        const main = all.length === 1 && !busy.has(n) ? all[0] : all.find(q => q.share >= 0.9 * sum && sum > 1e-6), some = main ? [main] : others >= 0.9 * sum && sum > 1e-6 ? [] : all.filter(q => sum <= 1e-6 || q.share > 0.1 * sum);
    for (const q of some) if (q.aside) before.add(q.id);
    if (all.every(q => Math.abs(q.c) < most)) continue;      // the place of the load makes no difference here
    for (const q of some) { const c = main ? q.c : Math.min(0, q.c); if (Math.abs(c) >= most) put(Kg, reduce([6 * n + 3, 6 * n + 4, 6 * n + 5]), q.ex.map(a => q.ex.map(b => c * a * b))); }
    if (!some.length) onJoint.push(where(n)); else if (!main && some.some(q => Math.abs(q.c) >= most)) shared.push(`${where(n)}: ${[...new Set(some.map(q => `"${q.id}"`))].join(' and ')}${others > 0.1 * sum ? ' with other parts' : ''}`); else if (main && all.length > 1 && Math.abs(main.c) >= most) carried.push(`"${main.id}" at ${where(n)}`);
  }
  const few = (a: string[]) => `${a.slice(0, 4).join('; ')}${a.length > 4 ? `; and ${a.length - 4} more` : ''}`;
  if (carried.length) sys.notes.push(`Loads on joints act on the member that takes them up, at the chosen height: ${few(carried)}.`);
  if (shared.length) sys.messages.push(`Several members share the load on a joint (${few(shared)}). The load is taken at the chosen height of each of them where that lowers the factor, and at the axis of the joint elsewhere. This is on the safe side.`);
  if (onJoint.length) sys.messages.push(`Load Height is not applied to the loads at ${few(onJoint)}: other parts of the model take them up, so they act on the axis of the joint.`);
  if (before.size) sys.messages.push(`${[...before].slice(0, 4).map(q => `"${q}"`).join(', ')}${before.size > 4 ? ', …' : ''}: ${TWIST_BEFORE}`);

  const loose = (q: number): never => { const d = keys[q]?.d ?? 0, n = d < base ? Math.floor(d / 6) : extraNode[d - base], p = nodeXYZ(fine, n); throw new ModelError(`The structure is not stable with its members free to twist. Unrestrained motion at (${+p.x.toFixed(3)}, ${+p.y.toFixed(3)}, ${+p.z.toFixed(3)}): ${d < base ? ['translation in X', 'translation in Y', 'translation in Z', 'rotation about X', 'rotation about Y', 'rotation about Z'][d % 6] : 'a released member end'}. Check the supports and the end releases.`); };
  const E = model.materials.reduce((m, x) => Math.max(m, x.E), 0), strained = pieces.some(q => { const b = model.beams[q.e], A = model.sections[b.sec].A, c = E * 1e-15, r = state(q).res(q.L / 2), W = Math.sqrt(model.sections[b.sec].Iy * A); return Math.abs(r.N) / A > c || Math.abs(r.My) / W > c || Math.abs(r.Mz) / W > c; }) || axial.some((x, e) => !isPiece(e) && Math.abs(x) > 0) || ref.shellS.some(x => x !== 0);
  if (!strained) throw new ModelError(`Load set "${name}" produces no axial forces or moments, so there is nothing to buckle.`);
  const ts = now(); let m: Modes; try { m = positiveModes(K, Kg, Math.min(opt.modes ?? 4, neq), cancelled); } catch (e) { if (e instanceof NotHeld) return loose(e.equation); throw e; }
  if (!m.values.length) throw new ModelError(`Load set "${name}" only puts the structure in tension: no positive buckling load factor exists.`);
  if (!m.complete) sys.messages.push('The higher buckling modes did not settle completely; the first one is reliable, but some of the others may be inaccurate or missing.');

  const more = afterBuckling(sys, f0, uRef, axial, ref, m.values.map((value, i) => {
    const x = m.vectors[i], y = K.mul(Float64Array.from(x)), u = new Float64Array(6 * nodeCount(model)); let D = 0; for (let j = 0; j < y.length; j++) D += y[j] * x[j];
    for (let j = 0; j < u.length; j++) { const t = S.terms.get(j) ?? [{ d: j, c: 1 }]; for (const q of t) if (eq[q.d] >= 0) u[j] += q.c * x[eq[q.d]]; } return { value, u, D };
  })); f0.dispose?.(); sys.messages.push(...more.messages); sys.notes.push(...more.notes);
  // ---- shapes and names of the modes
  const steps = frames.map(e => of.get(e)!.length), shapes: Float64Array[] = [], kinds: TwistInfo['kinds'] = [], modes: ModeResult[] = [], many = new Set(frames.map(e => model.beams[e].id)).size > 1;
  /** True if the elements of a member bend about its weaker axis, by their largest moments. */
  const weakly = (id: string): boolean => { let My = 0, Mz = 0, s: ThinWalled | null = null; for (const e of frames) if (model.beams[e].id === id) { const L = kinOf(model, e).L, read = readers.get(e)!; s ??= props.get(model.beams[e].sec)!; for (const t of [0, 0.25, 0.5, 0.75, 1]) { const f = read(t * L); My = Math.max(My, Math.abs(f[4])); Mz = Math.max(Mz, Math.abs(f[5])); } } return !!s && bendsWeakly(s, My, Mz); };
  m.vectors.forEach((x, mi) => {
    const all = new Float64Array(base + extraNode.length); for (let i = 0; i < all.length; i++) all[i] = eq[i] >= 0 ? x[eq[i]] : 0; for (const [i, t] of S.terms) { let s = 0; for (const q of t) if (eq[q.d] >= 0) s += q.c * x[eq[q.d]]; all[i] = s; }
    const out = new Float64Array(6 * steps.reduce((s, n) => s + n + 1, 0)), energy = new Map<string, number[]>(); let o = 0, big = 0;
    for (const e of frames) {
      const list = of.get(e)!, R = kinOf(model, e).R, b = model.beams[e], s = props.get(b.sec)!, half = Math.max(s.top, -s.bottom, s.right, -s.left), sum = energy.get(b.id) ?? [0, 0, 0, 0, 0];
      list.forEach((p, k) => {
        const e2 = pieceBeam[p], d = matVec(toLocal[p], dofsOf(e2).map(i => all[i])), mat = model.materials[b.mat], q = pieces[p];
        const save = (at: number) => { for (let i = 0; i < 3; i++) for (const r of [0, 3]) out[o + r + i] = R[i] * d[at + r] + R[3 + i] * d[at + r + 1] + R[6 + i] * d[at + r + 2]; big = Math.max(big, Math.hypot(d[at], d[at + 1], d[at + 2]) + Math.abs(d[at + 3]) * half); o += 6; };
        if (k === 0) save(0); save(6);
        // Strain energy of bending about each axis and of twist, and the work of the axial force and of the moments.
        const S0 = { ...s, ys: 0, zs: 0 }, en = (M: Mat) => { const y = matVec(M, d); let w = 0; for (let i = 0; i < 14; i++) w += y[i] * d[i]; return w / 2; }, zero = { ...S0, Iy: 0, Iz: 0, Iyz: 0, J: 0, Cw: 0 }, sc = (k0: ThinWalled) => toCentroid(elasticK(mat.E, mat.G, k0, q.L), s);
        sum[0] += en(sc({ ...zero, Iz: s.Iz })); sum[1] += en(sc({ ...zero, Iy: s.Iy })); sum[2] += en(sc({ ...zero, J: s.J, Cw: s.Cw })); sum[3] += Math.abs(en(geo(q, 'N'))); sum[4] += Math.abs(en(geo(q, 'M')));
      });
      energy.set(b.id, sum);
    }
    const sign = (() => { let g = 1, mx = 0; for (let i = 0; i < out.length; i += 6) for (let d = 0; d < 3; d++) if (Math.abs(out[i + d]) > mx) { mx = Math.abs(out[i + d]); g = Math.sign(out[i + d]); } return g; })(), c = sign / (big || 1); for (let i = 0; i < out.length; i++) out[i] *= c; shapes.push(out);
    const u = all.slice(0, base); S.toGlobalAxes(u); for (let i = 0; i < u.length; i++) u[i] *= c;
    const tot = [0, 0, 0, 0, 0]; let member = '', most = -1; for (const [id, s] of energy) { s.forEach((q, i) => { tot[i] += q; }); if (s[0] + s[1] + s[2] > most) { most = s[0] + s[1] + s[2]; member = id; } }
    const twist = tot[2] / (tot[0] + tot[1] + tot[2] || 1), kind = kindOf(tot[0], tot[1], tot[2], tot[3], tot[4]), weak = kind === 'lateral-torsional buckling' && weakly(member), text = weak ? WEAK_KIND : kind; kinds.push({ text, member, twist });
    if (!mi && twist > 0.005 && frames.some(e => model.beams[e].id === member && vague.has(model.beams[e].sec))) throw new ModelError(`The members of the first mode twist, and it cannot be calculated: ${unnamed[0].toLowerCase()}${unnamed.slice(1)} ${askFor}`);
    if (!mi && weak) sys.messages.push(weakText(`"${member}"`, m.values[0]));
    modes.push(joinMode(model, cut, { value: m.values[mi], shape: u, label: `Mode ${mi + 1}: load factor ${m.values[mi].toPrecision(6)}, ${text}${many ? `, mostly in "${member}"` : ''}` }));
  });
  S.stats.tSolve = now() - ts;
  if (modes[0].value < 1) sys.messages.push(`The first buckling load factor is ${modes[0].value.toPrecision(4)} (< 1): load set "${name}" exceeds the elastic critical load.`);
  sys.notes.push(`Warping and twist are included: ${frames.length} frame member element${frames.length > 1 ? 's' : ''} in ${pieces.length} pieces with seven freedoms per node, ${neq} equations. Member ends that do not run on in line are ${warpEnds === 2 ? 'held against warping' : warpEnds === 1 ? 'held against warping at fixed supports and free elsewhere' : 'free to warp'}. Loads act ${lift === 0 ? 'at the shear center' : `${Math.abs(lift) === 1 ? '' : `${Math.round(100 * Math.abs(lift))} % of the way from the shear center to `}${Math.abs(lift) === 1 ? 'at ' : ''}the ${lift > 0 ? 'top' : 'bottom'} of the section`}.`, ELASTIC);
  const r = sys.finish('buckling', [ref], modes, t0, `, reference load set "${name}", with warping and twist`);
  return { ...r, twist: { members: frames, steps, shapes, kinds, warpEnds, loadHeight: lift } };
}
export const ELASTIC = 'These are elastic critical loads of a perfect structure. They are not design strengths: yielding, residual stresses and initial crookedness are left to the member checks.';
/** The kind of a mode from its strain energies (bending with v, bending with w, twist) and the work of the axial forces and of the moments. */
export function kindOf(v: number, w: number, t: number, N: number, M: number): string {
  const b = v + w, all = b + t || 1, share = t / all;
  if (share < 0.005) return v > 20 * w ? 'bending about the local z axis' : w > 20 * v ? 'bending about the local y axis' : 'bending';
  if (share > 0.995) return 'torsional buckling';
  return M > N ? 'lateral-torsional buckling' : 'flexural-torsional buckling';
}
