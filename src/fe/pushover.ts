/**
 * Pushover (nonlinear static) analysis with concentrated plastic hinges, by the event-to-event method.
 *
 * Between two events the structure is linear: a hinge that has yielded is an end release (elastic–perfectly
 * plastic) or a rotational spring of the hardening stiffness (bilinear), and every other element end is rigid.
 * Each segment is solved for a unit load, the next event is found exactly (a hinge reaching its plastic moment,
 * a yielded hinge starting to unload, the target displacement), and the increments are added. For an
 * elastic–perfectly plastic structure this gives the exact first-order collapse load of simple plastic theory,
 * with the full load–displacement path up to it.
 *
 * Stages: the gravity load set (optional) is applied first under load control, then the lateral pattern is
 * increased under displacement control at one node until the target displacement, a mechanism, or the
 * stiffness limit. P-Δ (optional) adds the geometric stiffness of the gravity axial forces during the push.
 *
 * Nonlinear static analysis for teaching and early design, not an ASCE 41 evaluation.
 */
import { coarseWarning } from './refine';
import { FEModel, FESpring, FELoad, nodeXYZ, nodeCount } from './model';
import { FESystem, FEResult, CaseResult, CaseLoads, ModelError, now } from './system';
import { kinOf, memberForces } from './post';
import { checkModel, refuseTendons, subspaceIteration } from './analysis';
import type { AnalysisOptions } from './analysis';
import { nodalMasses } from './mass';

export interface PushoverHinge {
  /** Element, end (0 start, 1 end) and axis (0 bending about local y, 1 about local z). */
  e: number; end: 0 | 1; axis: 0 | 1;
  /** Plastic moment without axial force, and the yield moment when the hinge formed (with the axial-force reduction). */
  mp: number; mpc: number;
  /** Step at which it formed (−1 = never), the number of that event (1, 2, …; hinges that form together share it), and the step at which it unloaded (−1 = never). */
  formed: number; order: number; unloaded: number;
  /** Plastic rotation at every step. */
  rot: number[];
  /** Axial force over squash load when it formed. */
  pRatio: number;
}
export interface PushoverStep { lambda: number; baseShear: number; disp: number; stiffness: number; events: string[] }
export interface PushoverInfo {
  steps: PushoverStep[]; hinges: PushoverHinge[];
  /** Why the analysis stopped. */
  stop: string;
  /** Number of steps that belong to the gravity stage (the push starts after them). */
  gravitySteps: number;
  direction: string; control: number; pattern: string;
}

interface Hinge {
  e: number; end: 0 | 1; axis: 0 | 1; idx: number; mp: number; kh: number; pm: number; py: number;
  plastic: boolean;
  /** Yielded, but kept connected in the model because every other member end at its joint in the same plane has yielded too. */
  shadow?: boolean; mpc: number; thp: number; formed: number; order: number; unloaded: number; rot: number[]; pRatio: number;
}

const AXES = ['x', 'y', 'z'];
/** Yield moment for the axial force N: Mp·f(|N|/Py). */
function yieldMoment(h: Hinge, N: number): number {
  if (h.pm === 0 || !(h.py > 0)) return h.mp;
  const p = Math.min(Math.abs(N) / h.py, 1);
  return h.pm === 1 ? h.mp * Math.min(1, 1.18 * (1 - p)) : h.mp * (1 - p * p);
}

/** Parse "x", "-y", "+z" into an axis index and a sign. */
export function parseDirection(dir: string): { d: number; sg: number } {
  const m = /^\s*([+-]?)\s*([xyz])\s*$/i.exec(dir || 'x');
  if (!m) throw new ModelError(`Direction must be x, y or z, optionally with a sign (for example -x), not "${dir}".`);
  return { d: AXES.indexOf(m[2].toLowerCase()), sg: m[1] === '-' ? -1 : 1 };
}

export function solvePushover(model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): FEResult {
  if (model.solids?.length) throw new ModelError('Pushover analysis does not support solid elements. Model the parts that yield with frame elements and plastic hinges.');
  const t0 = now(), warn = checkModel(model, opt), base = new FESystem(model, cancelled);
  if (model.beams.some(b => b.hinge && model.sections[b.sec].Iyz)) warn.push('Plastic hinges on an unsymmetric section (an angle, for example) form separately about local y and z. Its real plastic bending is about inclined axes: do not rely on the strength of these members here.');
  base.messages.push(...warn);
  const nn0 = nodeCount(model), nb = model.beams.length, ns = model.shells.length, nk0 = (model.springs ?? []).length;
  const { d, sg } = parseDirection(opt.direction ?? 'x');
  const control = opt.control ?? -1;
  if (!(control >= 0 && control < nn0)) throw new ModelError('Give the control node of the pushover (the point whose displacement is pushed).');
  const maxSteps = Math.max(1, Math.round(opt.maxSteps ?? 200));
  const minRatio = opt.minStiffness ?? 0;

  // ---- hinges
  const hinges: Hinge[] = [];
  model.beams.forEach((b, e) => {
    if (!b.hinge || b.type !== 'beam') return;
    const mat = model.materials[b.mat], sec = model.sections[b.sec];
    for (const axis of [0, 1] as const) {
      const given = axis === 0 ? b.hinge.my : b.hinge.mz, Z = axis === 0 ? sec.Zy : sec.Zz;
      const mp = given > 0 ? given : Z && mat.fy > 0 ? Z * mat.fy : 0;
      if (!(mp > 0)) throw new ModelError(`Element "${b.id}": the section "${sec.name}" has no plastic modulus Z${axis === 0 ? 'y' : 'z'} (or the material no yield strength), so its plastic moment is not known. Give "Mp ${axis === 0 ? 'y' : 'z'}" on the Plastic Hinges component.`);
      if (b.hinge.pm && !(mat.fy > 0)) throw new ModelError(`Element "${b.id}": the axial force interaction needs the yield strength of the material.`);
      for (const end of [0, 1] as const) {
        const idx = 6 * end + 4 + axis;
        if (b.rel[idx]) continue;                     // already a pin: no moment, no hinge
        hinges.push({ e, end, axis, idx, mp, kh: b.hinge.kh, pm: b.hinge.pm, py: sec.A * mat.fy, plastic: false, mpc: mp, thp: 0, formed: -1, order: 0, unloaded: -1, rot: [], pRatio: 0 });
      }
    }
  });
  if (!hinges.length) base.messages.push('No element has plastic hinge properties, so the pushover is linear. Connect frame elements through the Plastic Hinges component.');
  if (base.unilateral.length) base.notes.push('Tension-only, compression-only and cable members are treated as ordinary bars in the pushover.');

  // ---- load sets
  const findSet = (name: string): { lc?: number; factors?: number[] } | null => {
    const lc = model.cases.indexOf(name);
    if (lc >= 0) return { lc };
    const c = model.combos.find(x => x.name === name);
    return c ? { factors: c.factors } : null;
  };
  const gravity = opt.gravity ? findSet(opt.gravity) : null;
  if (gravity && opt.pDelta) refuseTendons(model, [opt.gravity!]);
  if (opt.gravity && !gravity) throw new ModelError(`There is no load case or combination named "${opt.gravity}" for the gravity loads. Cases: ${model.cases.join(', ') || 'none'}.`);
  const patternName = (opt.pattern ?? 'uniform').trim();
  const massPattern = ['uniform', 'triangular', 'mode'].includes(patternName.toLowerCase());
  const patternSet = massPattern ? null : findSet(patternName);
  if (!massPattern && !patternSet) throw new ModelError(`The pattern must be uniform, triangular, mode, or the name of a load case or combination; "${patternName}" is none of these.`);

  // Mass-based patterns: nodal forces in global direction d, scaled so that they add up to 1 N (so λ is the base shear).
  let patternLoads: FELoad[] = [];
  const PATTERN_CASE = model.cases.length;
  if (massPattern) {
    const kind = patternName.toLowerCase(), M = base.assembleM(false), mass = nodalMasses(model);
    // Nodes held in all three translations take no part.
    for (let n = 0; n < nn0; n++) if ([0, 1, 2].every(j => base.fixed[6 * n + j] === 1)) mass[n] = 0;
    const supported = (n: number) => model.supports.some(s => s.node === n && !s.axes && s.fix[d]);
    let shape = new Float64Array(nn0);
    if (kind === 'uniform') for (let n = 0; n < nn0; n++) shape[n] = 1;
    else if (kind === 'triangular') {
      const zs = model.supports.map(s => nodeXYZ(model, s.node).z), z0 = zs.length ? Math.min(...zs) : 0;
      for (let n = 0; n < nn0; n++) shape[n] = Math.max(0, nodeXYZ(model, n).z - z0);
    } else {
      const K = base.assembleK(), f = base.factor(K), p = Math.min(Math.max(6, 1), base.neq);
      const { vectors } = subspaceIteration(K, f, M, p, cancelled);
      f.dispose?.();
      let best = -1, bestMass = 0, bestShape = shape;
      for (const x of vectors) {
        const u = base.expand(x); base.toGlobalAxes(u);
        let L = 0, mm = 0;
        for (let n = 0; n < nn0; n++) { L += mass[n] * u[6 * n + d]; for (let j = 0; j < 3; j++) mm += mass[n] * u[6 * n + j] ** 2; }
        const eff = mm > 0 ? L * L / mm : 0;
        if (eff > bestMass) { bestMass = eff; best = vectors.indexOf(x); bestShape = Float64Array.from({ length: nn0 }, (_, n) => u[6 * n + d] * Math.sign(L)); }
      }
      if (best < 0) throw new ModelError(`No mode of the structure moves in the ${sg < 0 ? '-' : ''}${AXES[d]} direction, so a first-mode pattern cannot be made.`);
      shape = bestShape;
      base.notes.push(`First-mode pattern: mode ${best + 1} of the ${vectors.length} lowest, the one with the largest effective mass in ${AXES[d]}.`);
    }
    let sum = 0;
    for (let n = 0; n < nn0; n++) if (!supported(n)) sum += mass[n] * shape[n];
    if (!(sum > 0)) throw new ModelError(`The ${kind} pattern needs mass at the free nodes: give the materials a density or add Point Masses, or use a load case as the pattern.`);
    for (let n = 0; n < nn0; n++) {
      const f = mass[n] * shape[n] / sum;
      if (f === 0 || supported(n)) continue;
      const v = [0, 0, 0, 0, 0, 0]; v[d] = sg * f;
      patternLoads.push({ lc: PATTERN_CASE, t: 'node', node: n, f: v } as FELoad);
    }
  }

  // ---- segment models: hinges as releases (no hardening) or as stiff springs to a copy of the node (hardening)
  const kinCache = model.beams.map((_, e) => kinOf(model, e));
  /**
   * At a joint where every frame-element end bending in one plane has yielded (and nothing else restrains that
   * rotation), releasing them all would leave the joint free to turn and the split of plastic rotation between
   * the hinges undetermined. One of them (the last to form) is kept connected: it still carries its plastic
   * moment, by equilibrium of the joint, and the others take the plastic rotation.
   */
  /** Is the rotation of node n about the unit vector ax held by a support, a spring support or a two-node spring? */
  const restrained = (n: number, ax: number[]): boolean => {
    for (const sp of model.supports) {
      if (sp.node !== n) continue;
      for (let k = 0; k < 3; k++) {
        const along = sp.axes ? Math.abs(sp.axes[3 * k] * ax[0] + sp.axes[3 * k + 1] * ax[1] + sp.axes[3 * k + 2] * ax[2]) : Math.abs(ax[k]);
        if (along > 0.999 && (sp.fix[3 + k] || (sp.spring?.[3 + k] ?? 0) > 0)) return true;
      }
    }
    if (floorNodes.has(n) && Math.abs(ax[2]) > 0.999) return true;       // the rotation about Z is that of the floor
    return (model.springs ?? []).some(k => k.n.includes(n) && k.k.slice(3).some(x => x > 0));
  };
  const floorNodes = new Set((model.diaphragms ?? []).flatMap(g => [g.master, ...g.slaves]));
  const endsAt = new Map<number, { e: number; end: 0 | 1 }[]>();
  model.beams.forEach((b, e) => { if (b.type !== 'beam') return; for (const end of [0, 1] as const) { const l = endsAt.get(b.n[end]); if (l) l.push({ e, end }); else endsAt.set(b.n[end], [{ e, end }]); } });
  const assignShadows = () => {
    for (const h of hinges) h.shadow = false;
    const byNode = new Map<number, Hinge[]>();
    for (const h of hinges) if (h.plastic && h.kh === 0) { const n = model.beams[h.e].n[h.end]; const l = byNode.get(n); if (l) l.push(h); else byNode.set(n, [h]); }
    for (const [n, list] of byNode) {
      for (const h of list) {
        if (h.shadow) continue;
        const R = kinCache[h.e].R, row = 1 + h.axis, ax = [R[3 * row], R[3 * row + 1], R[3 * row + 2]];
        if (restrained(n, ax)) continue;
        // Member-end bending components at this joint about the same axis: all must be released or plastic.
        const same: Hinge[] = [];
        let allYield = true;
        for (const { e, end } of endsAt.get(n) ?? []) for (const axis of [0, 1] as const) {
          const Q = kinCache[e].R, r = 1 + axis, dot = Math.abs(Q[3 * r] * ax[0] + Q[3 * r + 1] * ax[1] + Q[3 * r + 2] * ax[2]);
          if (dot < 0.999) continue;
          const idx = 6 * end + 4 + axis;
          if (model.beams[e].rel[idx]) continue;
          const g = list.find(x => x.e === e && x.end === end && x.axis === axis);
          if (!g) { allYield = false; break; }
          same.push(g);
        }
        if (allYield && same.length) { const keep = same.reduce((a, b) => (b.order > a.order || (b.order === a.order && b.e > a.e) ? b : a)); keep.shadow = true; }
      }
    }
  };
  const segmentModel = (): FEModel => {
    const nodes = [...model.nodes], beams = model.beams.map(b => ({ ...b, n: [b.n[0], b.n[1]] as [number, number], rel: [...b.rel] }));
    const springs: FESpring[] = [...(model.springs ?? [])];
    assignShadows();
    const byEnd = new Map<string, Hinge[]>();
    for (const h of hinges) if (h.plastic && !h.shadow) { const k = `${h.e}:${h.end}`; const l = byEnd.get(k); if (l) l.push(h); else byEnd.set(k, [h]); }
    for (const list of byEnd.values()) {
      const h0 = list[0], b = beams[h0.e];
      if (h0.kh === 0) { for (const h of list) b.rel[h.idx] = true; continue; }
      const kin = kinCache[h0.e], mat = model.materials[b.mat], sec = model.sections[b.sec];
      const rt = 1e6 * mat.E * sec.A / kin.L, rr = 1e6 * 4 * mat.E * Math.max(sec.Iy, sec.Iz, sec.J) / kin.L;
      const k = [rt, rt, rt, rr, rr, rr];
      for (const h of list) k[4 + h.axis] = h.kh;
      const nOld = b.n[h0.end], nNew = nodes.length / 3;
      nodes.push(nodes[3 * nOld], nodes[3 * nOld + 1], nodes[3 * nOld + 2]);
      b.n[h0.end] = nNew;
      springs.push({ id: `hinge ${b.id}`, n: [nOld, nNew], k, axes: [...kin.R], part: -1 });
    }
    return { ...model, nodes, beams, springs, cases: massPattern ? [...model.cases, '__pattern'] : model.cases, loads: [...model.loads, ...patternLoads], warnings: [] };
  };

  // ---- accumulated state (original nodes and elements)
  const st = {
    u: new Float64Array(6 * nn0), reactions: new Float64Array(6 * nn0), beamQ: new Float64Array(12 * nb), beamD: new Float64Array(12 * nb),
    beamW: new Float64Array(6 * nb), shellS: new Float64Array(8 * ns), springF: new Float64Array(6 * nk0), applied: [0, 0, 0],
  };
  const steps: PushoverStep[] = [], cases: CaseResult[] = [], path: number[][] = [];
  let lambda = 0, vUnit = 0, k0 = 0, stop = '', events = 0, stalled = 0, Ng: Float64Array | null = null, from: CaseResult['axialFrom'];
  const floorK = (model.diaphragms ?? []).map(() => 0);        // geometric stiffness of rigid floors, summed over the gravity stage
  const dispC = () => sg * st.u[6 * control + d];
  const record = (name: string, stiffness: number, evs: string[]) => {
    const err = Math.hypot(st.applied[0] + sum3(st.reactions, 0), st.applied[1] + sum3(st.reactions, 1), st.applied[2] + sum3(st.reactions, 2));
    const ref = Math.max(Math.hypot(...st.applied), 1e-300);
    cases.push({
      name, u: Float64Array.from(st.u), reactions: Float64Array.from(st.reactions), beamQ: Float64Array.from(st.beamQ), beamD: Float64Array.from(st.beamD), beamW: Float64Array.from(st.beamW),
      shellS: Float64Array.from(st.shellS), springF: Float64Array.from(st.springF),
      equilibrium: { applied: [...st.applied], reactions: [0, 1, 2].map(i => sum3(st.reactions, i)), error: err, relError: err / ref, maxResidual: 0 }, active: null, iterations: 1, ...(Ng ? { axial: Ng, axialFrom: from } : {}),
    });
    const V = lambda * vUnit;
    steps.push({ lambda, baseShear: V, disp: dispC(), stiffness, events: evs });
    path.push([lambda, V, dispC()]);
    for (const h of hinges) h.rot.push(h.thp);
  };
  const sum3 = (r: Float64Array, i: number) => { let s = 0; for (let n = 0; n < nn0; n++) s += r[6 * n + i]; return s; };

  /** Solve the current segment for a unit load; returns the increments per unit, or null for a mechanism. */
  const solveUnit = (which: 'gravity' | 'pattern'): { inc: CaseResult; dTh: Float64Array; unitLoads: CaseLoads } | null => {
    const seg = segmentModel(), sys = new FESystem(seg, cancelled);
    const loads = sys.buildLoads(false);
    const set = which === 'gravity' ? gravity! : massPattern ? { lc: PATTERN_CASE } : patternSet!;
    const L = set.lc !== undefined ? loads[set.lc] : sys.combine(loads, set.factors!);
    let K = sys.assembleK();
    if (which === 'pattern' && Ng) K = sys.addFloorK(K.axpy(1, sys.assembleKg(Ng)), floorK);
    const f = sys.factorRaw(K, { regularize: true });
    if (f.zeroPivots.length) { f.dispose?.(); return null; }
    const du = sys.expand(f.solve(sys.rhs(L.F)));
    f.dispose?.();
    const inc = sys.recover(which, du, L, which === 'pattern' && Ng ? { axial: Ng } : {});
    // Plastic rotation rate of every hinge: node rotation (in member axes) minus element-end rotation.
    const dTh = new Float64Array(hinges.length);
    hinges.forEach((h, i) => {
      const n = model.beams[h.e].n[h.end], R = kinCache[h.e].R, row = 4 + h.axis - 3;
      const wn = R[3 * row] * inc.u[6 * n + 3] + R[3 * row + 1] * inc.u[6 * n + 4] + R[3 * row + 2] * inc.u[6 * n + 5];
      dTh[i] = wn - inc.beamD[12 * h.e + h.idx];
    });
    return { inc, dTh, unitLoads: L };
  };
  /** Add t times the unit increments to the state. */
  const advance = (inc: CaseResult, dTh: Float64Array, t: number) => {
    for (let i = 0; i < st.u.length; i++) { st.u[i] += t * inc.u[i]; st.reactions[i] += t * inc.reactions[i]; }
    for (let i = 0; i < st.beamQ.length; i++) { st.beamQ[i] += t * inc.beamQ[i]; st.beamD[i] += t * inc.beamD[i]; }
    for (let i = 0; i < st.beamW.length; i++) st.beamW[i] += t * inc.beamW[i];
    for (let i = 0; i < st.shellS.length; i++) st.shellS[i] += t * inc.shellS[i];
    for (let i = 0; i < st.springF.length; i++) st.springF[i] += t * (inc.springF?.[i] ?? 0);
    for (let i = 0; i < 3; i++) st.applied[i] += t * inc.equilibrium.applied[i];
    if (!Ng) inc.floorK?.forEach((k, i) => { floorK[i] += t * k; });
    hinges.forEach((h, i) => { if (h.plastic) h.thp += t * dTh[i]; });
  };
  const momentOf = (q: Float64Array, h: Hinge) => q[12 * h.e + h.idx];
  const axialOf = (q: Float64Array, h: Hinge) => (q[12 * h.e + 6] - q[12 * h.e]) / 2;
  /** Smallest t in (0, T] at which an elastic hinge reaches its yield moment, or Infinity. */
  const yieldAt = (h: Hinge, inc: CaseResult, T: number): number => {
    const M0 = momentOf(st.beamQ, h), m = momentOf(inc.beamQ, h), N0 = axialOf(st.beamQ, h), nr = axialOf(inc.beamQ, h);
    const g = (t: number) => Math.abs(M0 + m * t) - yieldMoment(h, N0 + nr * t);
    if (h.pm === 0) {
      if (m === 0) return Infinity;
      if (Math.abs(M0) >= h.mp * (1 - 1e-12) && m * Math.sign(M0) > 0) return 0;
      const t = ((m > 0 ? h.mp : -h.mp) - M0) / m;
      return t >= 0 && t <= T ? t : Infinity;
    }
    if (g(0) >= 0) return 0;
    const K = 256;
    let a = 0;
    for (let i = 1; i <= K; i++) {
      const b = T * i / K;
      if (g(b) >= 0) { let lo = a, hi = b; for (let it = 0; it < 80; it++) { const mid = (lo + hi) / 2; if (g(mid) >= 0) hi = mid; else lo = mid; } return hi; }
      a = b;
    }
    return Infinity;
  };
  /** Mark the hinges that reach yield at t (within a tolerance) as plastic. */
  const formHinges = (inc: CaseResult, t: number, ts: number[], step: number): string[] => {
    const out: string[] = [];
    let any = false;
    hinges.forEach((h, i) => {
      if (h.plastic || !(ts[i] <= t * (1 + 1e-9) + 1e-300)) return;
      if (!any) { events++; any = true; }
      h.plastic = true; h.formed = h.formed < 0 ? step : h.formed; h.order = h.order || events; h.unloaded = -1;
      const N = axialOf(st.beamQ, h); h.mpc = yieldMoment(h, N); h.pRatio = h.py > 0 ? Math.abs(N) / h.py : 0;
      // Remove rounding drift: the hinge carries exactly its yield moment.
      const M = momentOf(st.beamQ, h); st.beamQ[12 * h.e + h.idx] = Math.sign(M || 1) * h.mpc;
      out.push(`hinge ${h.order} at element ${h.e + 1} ${h.end ? 'end' : 'start'} (M${h.axis ? 'z' : 'y'})`);
    });
    return out;
  };
  /**
   * Close hinges whose plastic rotation would reverse (elastic unloading) in a step whose load factor changes in
   * the direction dir (+1 or −1: with negative stiffness the load factor falls as the push goes on).
   */
  const unload = (dTh: Float64Array, step: number, dir: number, inc: CaseResult): boolean => {
    // Rates below a millionth of the largest rotation rate of the structure are rounding noise, not unloading.
    let scale = 0; for (let n = 0; n < nn0; n++) for (let j = 3; j < 6; j++) scale = Math.max(scale, Math.abs(inc.u[6 * n + j]));
    let any = false;
    hinges.forEach((h, i) => {
      if (!h.plastic || h.shadow) return;
      const M = momentOf(st.beamQ, h), rate = dir * dTh[i];
      if (rate * Math.sign(M) < -1e-6 * scale) { h.plastic = false; h.unloaded = step; any = true; }
    });
    return any;
  };

  // ---- gravity stage (load control from 0 to 1)
  record(gravity ? 'Start' : 'Start (no gravity loads)', 1, []);
  if (gravity) {
    let s = 0;
    while (s < 1 - 1e-12) {
      if (cancelled?.()) throw new Error('Analysis cancelled');
      let sol = solveUnit('gravity');
      for (let k = 0; sol && k < hinges.length && unload(sol.dTh, cases.length, 1, sol.inc); k++) sol = solveUnit('gravity');
      if (!sol) { stop = 'A mechanism formed under the gravity loads alone.'; break; }
      const ts = hinges.map(h => (h.plastic ? Infinity : yieldAt(h, sol!.inc, 1 - s)));
      const t = Math.min(1 - s, ...ts);
      advance(sol.inc, sol.dTh, t);
      s += t;
      const evs = formHinges(sol.inc, t, ts, cases.length);
      if (evs.length || s >= 1 - 1e-12) record(s >= 1 - 1e-12 ? 'Gravity loads' : `Gravity ${(s * 100).toFixed(1)} %`, 1, evs);
      if (cases.length > maxSteps) { stop = `Stopped after ${maxSteps} steps under gravity.`; break; }
    }
    if (opt.pDelta) {
      Ng = Float64Array.from({ length: nb }, (_, e) => (st.beamQ[12 * e + 6] - st.beamQ[12 * e]) / 2);
      from = { beamD: Float64Array.from(st.beamD), beamW: Float64Array.from(st.beamW) };
    }
  }
  const gravitySteps = cases.length;

  // ---- push (displacement control at the control node)
  const target = opt.target ?? 0;
  if (!stop) {
    if (!(target > dispC())) stop = `The target displacement (${target}) is not beyond the displacement after the gravity loads (${dispC().toPrecision(4)}).`;
    while (!stop) {
      if (cancelled?.()) throw new Error('Analysis cancelled');
      let sol = solveUnit('pattern'), dc = 0;
      for (let k = 0; sol; k++) {
        dc = sg * sol.inc.u[6 * control + d];
        if (k >= hinges.length || !unload(sol.dTh, cases.length, Math.sign(dc) || 1, sol.inc)) break;
        sol = solveUnit('pattern');
      }
      if (!sol) { stop = 'A mechanism formed: the structure cannot carry more of this load pattern.'; break; }
      if (vUnit === 0) vUnit = sg * sol.inc.equilibrium.applied[d] || 1;
      if (!Number.isFinite(dc) || Math.abs(dc) < 1e-300) { stop = 'The control node does not move under this pattern (check the control point and direction).'; break; }
      const k = vUnit / dc;
      if (k0 === 0) k0 = k;
      // Before the stiffness test: at a mechanism the computed stiffness is zero plus rounding error, of either sign.
      if (Math.abs(dc) > 1e10 * Math.abs(vUnit / k0)) { stop = 'A mechanism formed: the structure cannot carry more of this load pattern.'; break; }
      if (k / k0 <= minRatio && steps.length > gravitySteps) { stop = `The stiffness fell to ${(100 * k / k0).toPrecision(3)} % of the initial stiffness (limit ${(100 * minRatio).toPrecision(3)} %).`; break; }
      // Events in terms of the control displacement: t = Δδ, Δλ = t / dc.
      const remaining = target - dispC();
      const unitPerDisp = { ...sol.inc, beamQ: sol.inc.beamQ.map(x => x / dc) } as CaseResult;
      const ts = hinges.map(h => (h.plastic ? Infinity : yieldAt(h, unitPerDisp, remaining)));
      const t = Math.min(remaining, ...ts);
      stalled = t <= 1e-14 * Math.max(Math.abs(target), 1e-300) ? stalled + 1 : 0;
      if (stalled > hinges.length + 2) { stop = 'The analysis made no progress (hinges keep forming and unloading at the same point).'; break; }
      advance(sol.inc, sol.dTh, t / dc);
      lambda += t / dc;
      const evs = formHinges(unitPerDisp, t, ts, cases.length);
      const done = dispC() >= target * (1 - 1e-12);
      record(`Step ${cases.length}`, k / k0, evs);
      if (done) { stop = 'Reached the target displacement.'; break; }
      if (cases.length - gravitySteps >= maxSteps) { stop = `Stopped after ${maxSteps} steps (the step limit).`; break; }
    }
  }
  if (vUnit === 0) vUnit = 1;
  steps.forEach((s, i) => { s.baseShear = path[i][0] * vUnit; path[i][1] = s.baseShear; });

  if (opt.pDelta) { const coarse = coarseWarning(model, cases, (c, e) => memberForces(model, c, e, kinOf(model, e).L / 2)); if (coarse) base.messages.push(coarse); }
  const out = base.finish('pushover', cases, [], t0, `, ${steps.length} steps, ${hinges.filter(h => h.formed >= 0).length} hinges; ${stop}`);
  out.path = path;
  out.pushover = {
    steps, stop, gravitySteps, direction: `${sg < 0 ? '-' : ''}${AXES[d]}`, control, pattern: patternName,
    hinges: hinges.filter(h => h.formed >= 0).map(h => ({ e: h.e, end: h.end, axis: h.axis, mp: h.mp, mpc: h.mpc, formed: h.formed, order: h.order, unloaded: h.unloaded, rot: h.rot, pRatio: h.pRatio })),
  };
  out.notes.push('Nonlinear static analysis for teaching and early design, not an ASCE 41 evaluation.');
  if (hinges.some(h => h.pm) ) out.notes.push('With the axial force interaction, a hinge keeps the yield moment it had when it formed; it is not updated as the axial force changes afterwards.');
  if (opt.pDelta) out.notes.push('P-Δ: the geometric stiffness of the axial forces under the gravity loads is included during the push. Torsional and lateral-torsional buckling of members are not found.');
  return out;
}
