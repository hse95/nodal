/**
 * Staged construction with creep and shrinkage.
 *
 * The structure is linear elastic (or aging viscoelastic) and its make-up changes from stage to stage. At the start of
 * a stage, elements and supports are added and removed and loads are put on or taken off, all in one instant; then time
 * passes. Every step solves for the increment Δu from the out-of-balance forces of the structure that is in place:
 *
 *   K̄ Δu = F − Σ Bᵀ s,
 *
 * so removed elements and supports hand their forces over by themselves and errors do not add up. An element that is
 * added is free of stress at that moment, whatever its nodes have moved before: its strains come from u − u0, with the
 * displacement u0 of its nodes at its activation kept for each element.
 *
 * Creep: a homogeneous element with stiffness k (for the modulus at 28 days) follows  k d(t) = ∫ E J(t, t') ds(t') for
 * the vector s of its end forces without the fixed-end part (correspondence principle), so the scalar compliance
 * function acts on every component alike. The integral over the whole history is taken by the trapezoidal rule in time
 * steps that grow in geometric progression (Bažant 1972):
 *   Δs_n = [k Δd_n − Σ_{i<n} (J̄_{n,i} − J̄_{n−1,i}) Δs_i − k Δd_free] / J̄_{n,n},   J̄_{n,i} = E [J(t_n, t_i) + J(t_n, t_{i−1})]/2.
 * A load put on in an instant is a step of zero length and enters exactly. Shrinkage and temperature are free strains.
 */
import { coarseWarning } from './refine';
import { kinOf, memberForces } from './post';
import { FEModel, FESupport, FELoad, nodeCount, largestStress } from './model';
import { FESystem, FEResult, CaseResult, CaseLoads, ModelError, now } from './system';
import { heldReactions } from './constraints';
import { checkModel, refuseTendons } from './analysis';
import type { AnalysisOptions } from './analysis';
import { BeamKin, localDisplacements, endForces, localGeometric, matVec, tMatVec, congruence } from './beam';
import { shellStress } from './shell';
import { solidGaussStress, solidNodeStress, solidSlots } from './solid';
import { creepFunctions, CreepFunctions, timeSteps } from './creep';

export interface StageDef {
  name: string;
  /** Length of the stage in days (0 = the changes only). */
  days: number;
  /** IDs of elements placed and taken away at the start of the stage; a trailing * matches any ending. */
  add: string[]; remove: string[];
  /** Points (m) of supports that act from this stage on, and of supports that are taken away. */
  supAdd: number[][]; supRemove: number[][];
  /** Load cases or combinations put on, with a factor, and taken off again. */
  loads: { name: string; factor: number }[]; unload: string[];
  /** Age of the concrete added in this stage, in days. */
  age: number;
}
export interface StagedCase { stage: number; day: number; beams: Uint8Array; shells: Uint8Array; springs: Uint8Array; solids: Uint8Array; supports: Uint8Array; factors: number[] }
export interface StagedInfo {
  stages: { name: string; start: number; days: number; first: number; last: number }[];
  cases: StagedCase[];
  /** Every time step: day, monitored displacement. */
  days: number[]; monitor: number[];
  creep: boolean;
}

const MAX_HISTORY = 6e7;           // numbers kept for the creep history (about 480 MB)
const matcher = (list: string[]) => { const ex = new Set(list.filter(x => !x.endsWith('*'))), pre = list.filter(x => x.endsWith('*')).map(x => x.slice(0, -1)); return (id: string) => ex.has(id) || pre.some(p => id.startsWith(p)); };

/** "0.5 LL" stands for the case LL with a factor, unless a case has exactly that name. */
function named(l: { name: string; factor: number }, m: FEModel): { name: string; factor: number } {
  const known = (n: string) => m.cases.includes(n) || m.combos.some(c => c.name === n), q = /^([+-]?(?:\d+\.?\d*|\.\d+))\s*[*x×·]?\s*(\S.*)$/.exec(l.name);
  return !known(l.name) && q && known(q[2]) ? { name: q[2], factor: l.factor * Number(q[1]) } : l;
}
/** Stage in which each element is placed and removed (−1 = never). */
function schedule(ids: string[], stages: StageDef[], messages: string[]): { on: Int32Array; off: Int32Array } {
  const on = new Int32Array(ids.length).fill(-1), off = new Int32Array(ids.length).fill(-1);
  stages.forEach((s, k) => {
    const add = matcher(s.add), rem = matcher(s.remove);
    for (const [list, what] of [[s.add, 'added'], [s.remove, 'removed']] as const) for (const x of list) if (!ids.some(matcher([x]))) throw new ModelError(`Stage "${s.name}": there is no element with the ID "${x}" to be ${what}. IDs in the model: ${[...new Set(ids)].slice(0, 20).join(', ')}.`);
    ids.forEach((id, e) => {
      if (add(id)) { if (on[e] >= 0) throw new ModelError(`Element "${id}" is added in stage "${stages[on[e]].name}" and again in stage "${s.name}". Give it another ID if it is a new element.`); on[e] = k; }
      if (rem(id)) off[e] = k;
    });
  });
  // Elements that no stage mentions stand from the beginning.
  const rest = new Set<string>();
  ids.forEach((id, e) => { if (on[e] < 0) { on[e] = 0; rest.add(id); } if (off[e] >= 0 && off[e] <= on[e]) throw new ModelError(`Element "${id}" is removed in stage "${stages[off[e]].name}" but not placed before that stage.`); });
  if (rest.size && stages[0].add.length) messages.push(`No stage adds the elements ${[...rest].slice(0, 12).join(', ')}${rest.size > 12 ? ', …' : ''}: they are in place from the first stage.`);
  return { on, off };
}

export function solveStaged(model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): FEResult {
  const t0 = now(), stages = opt.stages ?? [], messages: string[] = [], notes: string[] = [];
  if (!stages.length) throw new ModelError('Give at least one construction stage (connect Construction Stage components).');
  messages.push(...checkModel(model, opt));
  if (opt.pDelta) refuseTendons(model, [...model.cases, ...model.combos.map(c => c.name)].filter(name => stages.some(st => st.loads.some(l => l.name === name))));
  const nn = nodeCount(model), nb = model.beams.length, springs = model.springs ?? [], links = model.links ?? [], solids = model.solids ?? [], ns = model.shells.length;
  const withCreep = opt.creep !== false, withShrink = opt.shrinkage !== false, perDecade = Math.min(200, Math.max(2, opt.stepsPerDecade ?? 12));
  // Elements in one list: beams, shells, springs, links, solids.
  const ids = [...model.beams, ...model.shells, ...springs, ...links, ...solids].map(e => e.id);
  const { on, off } = schedule(ids, stages, messages), oS = nb, oK = oS + ns, oL = oK + springs.length, oV = oL + links.length;
  const elNodes = [...model.beams, ...model.shells, ...springs, ...links, ...solids].map(e => e.n as number[]);
  if (model.beams.some(b => b.type !== 'beam' && b.type !== 'truss')) notes.push('Cables and tension- or compression-only members act as ordinary bars in the staged construction analysis.');
  if (links.length) notes.push('Links use their elastic stiffness in the staged construction analysis.');

  // Supports: the ones named in "Supports Added" act from that stage; all others as soon as their node is in the structure.
  const supOn = new Int32Array(model.supports.length).fill(-1), supOff = new Int32Array(model.supports.length).fill(-1);
  const supportsAt = (p: number[], s: StageDef): number => {
    let best = -1, bd = Infinity;
    model.supports.forEach((q, i) => { const d = Math.hypot(...[0, 1, 2].map(k => model.nodes[3 * q.node + k] - p[k])); if (d < bd) { bd = d; best = i; } });
    if (!(bd < 1e-3)) throw new ModelError(`Stage "${s.name}": there is no support at (${p.map(x => +x.toFixed(3)).join(', ')}) in the model. Connect the support to Assemble Model and give its point to the stage.`);
    return best;
  };
  stages.forEach((s, k) => {
    for (const p of s.supAdd) { const i = supportsAt(p, s); if (supOn[i] >= 0) throw new ModelError(`The support at (${p.map(x => +x.toFixed(3)).join(', ')}) is added in two stages.`); supOn[i] = k; }
    for (const p of s.supRemove) supOff[supportsAt(p, s)] = k;
  });
  model.supports.forEach((q, i) => { if (supOff[i] >= 0 && supOff[i] <= supOn[i]) { const at = [0, 1, 2].map(d => +model.nodes[3 * q.node + d].toFixed(3)).join(', '); throw new ModelError(`The support at (${at}) is taken away in stage "${stages[supOff[i]].name}" and set in stage "${stages[supOn[i]].name}". A support can be set once and then taken away once. Model a prop that comes back as a bar to a fixed point, with another ID for each time it stands.`); } });

  // ---- state (global axes)
  const u = new Float64Array(6 * nn), nodeOn = new Uint8Array(nn), u0: (Float64Array | null)[] = elNodes.map(() => null), supU0: (number[] | null)[] = model.supports.map(() => null);
  const s = new Float64Array(12 * nb), imposed = new Float64Array(12 * nb), feqCond = new Float64Array(12 * nb), beamW = new Float64Array(6 * nb), axial = new Float64Array(nb), feqNow = new Float64Array(12 * nb);
  const birth = new Float64Array(nb), hist: Float64Array[] = [], times: number[] = [], actStep = new Int32Array(nb);
  const factors = model.cases.map(() => 0);
  /** Members of one material, notional size and casting day share their compliance values. */
  interface Group { fn: CreepFunctions; birth: number; first: number; prev: Float64Array; w: Float64Array; r: number; dsh: number }
  const groups = new Map<string, Group>(), groupOf: (Group | null)[] = model.beams.map(() => null);
  const cases: CaseResult[] = [], info: StagedInfo = { stages: [], cases: [], days: [], monitor: [], creep: false };
  const mon = opt.monitor && opt.monitor.node >= 0 && opt.monitor.node < nn ? 6 * opt.monitor.node + opt.monitor.dof : -1;
  let day = 0, stats: FESystem['stats'] | null = null, high: { id: string; ratio: number; name: string; limit: number } | null = null, tFactor = 0, largest = 1e-300;

  stages.forEach((stage, k) => {
    const fail = (e: unknown): never => { if (e instanceof ModelError) throw new ModelError(`Stage ${k + 1} "${stage.name}": ${e.message}`); throw e; };
    if (!(stage.days >= 0) || !(stage.age > 0)) throw new ModelError(`Stage "${stage.name}": the duration must not be negative, and the age of the concrete must be positive.`);
    // ---- what is in place
    const active = (e: number) => on[e] <= k && (off[e] < 0 || off[e] > k), act = elNodes.map((_, e) => e).filter(active);
    if (!act.length) throw new ModelError(`Stage "${stage.name}": no element is in place.`);
    const nodeNow = new Uint8Array(nn); for (const e of act) for (const n of elNodes[e]) nodeNow[n] = 1;
    const supActive = model.supports.map((q, i) => i).filter(i => nodeNow[model.supports[i].node] && supOn[i] <= k && (supOff[i] < 0 || supOff[i] > k));
    const fresh = act.filter(e => on[e] === k), freshNode = new Uint8Array(nn); for (let n = 0; n < nn; n++) if (nodeNow[n] && !nodeOn[n]) freshNode[n] = 1;
    for (let n = 0; n < nn; n++) if (!nodeOn[n] || !nodeNow[n]) for (let d = 0; d < 6; d++) u[6 * n + d] = 0;
    const subset = (list: number[]) => ({ beams: list.filter(e => e < oS), shells: list.filter(e => e >= oS && e < oK).map(e => e - oS), springs: list.filter(e => e >= oK && e < oL).map(e => e - oK), links: list.filter(e => e >= oL && e < oV).map(e => e - oL), solids: list.filter(e => e >= oV).map(e => e - oV) });
    const sub = (list: number[], supports: FESupport[], withLoads: boolean): FEModel => {
      const q = subset(list), at = (a: number[]) => { const m = new Map<number, number>(); a.forEach((e, i) => m.set(e, i)); return m; }, mb = at(q.beams), ms = at(q.shells), mv = at(q.solids);
      const loads = !withLoads ? [] : model.loads.flatMap((l): FELoad[] => {
        if (l.t === 'node') return nodeNow[l.node] ? [l] : [];
        if (l.t === 'gravity') return [l];
        const to = (l.t === 'line' || l.t === 'temp' ? mb : l.t === 'pressure' ? ms : mv).get(l.el);
        return to === undefined ? [] : [{ ...l, el: to }];
      });
      const diaphragms = !withLoads ? [] : (model.diaphragms ?? []).map(d => { const all = [d.master, ...d.slaves].filter(n => nodeNow[n]); return { ...d, master: all[0], slaves: all.slice(1) }; }).filter(d => d.slaves.length);
      return { ...model, beams: q.beams.map(i => model.beams[i]), shells: q.shells.map(i => model.shells[i]), springs: q.springs.map(i => springs[i]), links: q.links.map(i => links[i]), solids: q.solids.map(i => solids[i]), diaphragms, masses: [], supports, loads };
    };
    // New nodes start where they are drawn, or where the new elements carry the movement of the old ones without strain.
    if (opt.tangent && k > 0 && fresh.some(e => elNodes[e].some(n => freshNode[n])) && fresh.some(e => elNodes[e].some(n => !freshNode[n]))) {
      const used = new Set(fresh.flatMap(e => elNodes[e])), sup: FESupport[] = [];
      for (const n of used) if (!freshNode[n]) sup.push({ node: n, fix: [true, true, true, true, true, true], axes: null, disp: Array.from(u.subarray(6 * n, 6 * n + 6)), spring: null });
      for (const i of supActive) { const q = model.supports[i]; if (freshNode[q.node] && used.has(q.node) && q.fix.some(Boolean)) sup.push({ ...q, disp: null, spring: null }); }
      const g = new FESystem(sub(fresh, sup, false), cancelled), f = g.factorRaw(g.assembleK(), { regularize: true }), x = g.expand(f.solve(g.rhs(new Float64Array(6 * nn))));
      f.dispose?.(); g.toGlobalAxes(x);
      for (const n of used) if (freshNode[n]) for (let d = 0; d < 6; d++) u[6 * n + d] = x[6 * n + d];
    }
    nodeOn.set(nodeNow);
    for (const e of fresh) u0[e] = Float64Array.from(elNodes[e].flatMap(n => Array.from(u.subarray(6 * n, 6 * n + 6))));
    for (let i = 0; i < model.supports.length; i++) if (!supActive.includes(i)) supU0[i] = null;
    const newSup = supActive.filter(i => !supU0[i]);
    for (const i of newSup) { const n = model.supports[i].node; supU0[i] = Array.from(u.subarray(6 * n, 6 * n + 6)); }
    for (const e of act) if (e < nb && on[e] === k) {
      birth[e] = day - stage.age; actStep[e] = times.length;
      const mat = model.materials[model.beams[e].mat], sec = model.sections[model.beams[e].sec];
      if (withCreep && mat.creep) {
        const key = `${model.beams[e].mat}|${mat.creep.t === 'rate' || mat.creep.h0 > 0 ? '' : model.beams[e].sec}|${birth[e]}|${k}`;
        let gr = groups.get(key);
        if (!gr) { gr = { fn: creepFunctions(mat.creep, mat, sec), birth: birth[e], first: times.length, prev: new Float64Array(0), w: new Float64Array(0), r: 1, dsh: 0 }; groups.set(key, gr); }
        groupOf[e] = gr;
      }
    }
    for (const l of stage.unload) { const i = model.cases.indexOf(l), c = model.combos.find(x => x.name === l); if (i >= 0) factors[i] = 0; else if (c) c.factors.forEach((f, j) => { if (f) factors[j] = 0; }); else throw new ModelError(`Stage "${stage.name}": there is no load case "${l}" to take off. Cases: ${model.cases.join(', ')}.`); }
    for (const l0 of stage.loads) { const l = named(l0, model), i = model.cases.indexOf(l.name), c = model.combos.find(x => x.name === l.name); if (i >= 0) factors[i] += l.factor; else if (c) c.factors.forEach((f, j) => { factors[j] += f * l.factor; }); else throw new ModelError(`Stage "${stage.name}": there is no load case or combination "${l.name}". Cases: ${model.cases.join(', ')}.`); }

    // ---- the system of this stage
    const list = subset(act), sm = sub(act, supActive.map(i => ({ ...model.supports[i], disp: newSup.includes(i) ? model.supports[i].disp : null })), true);
    let sys: FESystem, loads: CaseLoads, thermal: CaseLoads;
    try {
      sys = new FESystem(sm, cancelled);
      const all = sm.loads, one = (l: typeof all) => { sm.loads = l; const c = sys.combine(sys.buildLoads(false), factors); sm.loads = all; return c; };
      thermal = one(all.filter(l => l.t === 'temp')); loads = one(all.filter(l => l.t !== 'temp'));
    } catch (e) { return fail(e); }
    const ne = sys.elNodes.length, orig = [...list.beams, ...list.shells.map(i => i + oS), ...list.springs.map(i => i + oK), ...list.links.map(i => i + oL), ...list.solids.map(i => i + oV)];
    const creeping = list.beams.some(e => groupOf[e]);
    if (creeping) info.creep = true;
    const strain0 = (kin: BeamKin, feq: ArrayLike<number>): number[] => { const f = Array.from(feq); return endForces(kin, localDisplacements(kin, new Array(12).fill(0), f), f); };
    // Free strains of members: temperature, and the pretension of a new cable. Forces per unit of shrinkage strain.
    const dImposed = new Float64Array(12 * nb), shrinkF = new Float64Array(12 * nb);
    list.beams.forEach((e, i) => {
      const kin = sys.kin[i], b = model.beams[e], EA = model.materials[b.mat].E * model.sections[b.sec].A, q = strain0(kin, thermal.feq.subarray(12 * i, 12 * i + 12)), fresh1 = on[e] === k;
      const pre = fresh1 ? sys.effPre(i) : 0, qp = pre ? strain0(kin, [pre, 0, 0, 0, 0, 0, -pre, 0, 0, 0, 0, 0]) : null, qs = groupOf[e] ? strain0(kin, [EA, 0, 0, 0, 0, 0, -EA, 0, 0, 0, 0, 0]) : null, qf = strain0(kin, loads.feq.subarray(12 * i, 12 * i + 12));
      for (let j = 0; j < 12; j++) { dImposed[12 * e + j] = q[j] - imposed[12 * e + j] + (qp ? qp[j] : 0); imposed[12 * e + j] = q[j]; if (qs) shrinkF[12 * e + j] = qs[j]; feqCond[12 * e + j] = -qf[j]; }
      for (let j = 0; j < 6; j++) beamW[6 * e + j] = loads.w[6 * i + j];
      for (let j = 0; j < 12; j++) feqNow[12 * e + j] = loads.feq[12 * i + j] + thermal.feq[12 * i + j];
    });

    const nodesOf = (e: number, g: ArrayLike<number>) => { const n = elNodes[e], o = new Array<number>(6 * n.length); n.forEach((q, a) => { for (let d = 0; d < 6; d++) o[6 * a + d] = g[6 * q + d]; }); return o; };
    /** Displacement of the nodes of element e since it was placed, in solver axes (3 per node for solids). */
    const since = (e: number): number[] => {
      const d = nodesOf(e, u).map((x, i) => x - u0[e]![i]), n = elNodes[e];
      if (sys.nodeAxes.size) n.forEach((q, a) => { const Q = sys.nodeAxes.get(q); if (Q) for (const o of [6 * a, 6 * a + 3]) { const v = d.slice(o, o + 3); for (let i = 0; i < 3; i++) d[o + i] = Q[3 * i] * v[0] + Q[3 * i + 1] * v[1] + Q[3 * i + 2] * v[2]; } });
      return e >= oV ? d.filter((_, i) => i % 6 < 3) : d;
    };
    /** Local end displacements of a member: those since it was placed, on top of the straight line between its ends at that moment. */
    const lineDisp = (e: number, kin: BeamKin): number[] => {
      const a = matVec(kin.Tg, u0[e]!), b = matVec(kin.Tg, nodesOf(e, u)), ry = -(a[8] - a[2]) / kin.L, rz = (a[7] - a[1]) / kin.L, c = [a[0], a[1], a[2], a[3], ry, rz, a[6], a[7], a[8], a[9], ry, rz], d = b.map((x, i) => c[i] + x - a[i]);
      return kin.Tc ? matVec(kin.Tc, d) : d;
    };
    const support = new Float64Array(6 * nn);          // forces of spring supports on the structure, solver axes
    /** Internal minus external forces of everything in place, in solver axes. `add` adds local end forces per member. */
    const residual = (N: Float64Array | null, add?: Float64Array): Float64Array => {
      const g = new Float64Array(6 * nn), r = new Float64Array(6 * nn);
      list.beams.forEach((e, i) => {
        const kin = sys.kin[i], q = Array.from({ length: 12 }, (_, j) => s[12 * e + j] + (add ? add[12 * e + j] : 0));
        if (N && N[i] !== 0) { const kg = matVec(localGeometric(N[i], kin.L, kin.axialOnly), lineDisp(e, kin)); for (let j = 0; j < 12; j++) q[j] += kg[j]; }
        const f = tMatVec(kin.B, q), n = elNodes[e];
        for (let j = 0; j < 12; j++) g[6 * n[j < 6 ? 0 : 1] + j % 6] += f[j];
      });
      sys.toSolverAxes(g);
      for (let i = sys.nb; i < ne; i++) { const f = matVec(sys.Ke[i], since(orig[i])), dofs = sys.elementDofs(i); for (let j = 0; j < dofs.length; j++) r[dofs[j]] += f[j]; }
      support.fill(0);
      supActive.forEach(i => { const q = model.supports[i], n = q.node; if (!q.spring) return; const d = Array.from({ length: 6 }, (_, j) => u[6 * n + j] - supU0[i]![j]), Q = q.axes; if (Q) for (const o of [0, 3]) { const v = d.slice(o, o + 3); for (let a = 0; a < 3; a++) d[o + a] = Q[3 * a] * v[0] + Q[3 * a + 1] * v[1] + Q[3 * a + 2] * v[2]; } for (let j = 0; j < 6; j++) if (sys.spring[6 * n + j] > 0) support[6 * n + j] = -sys.spring[6 * n + j] * d[j]; });
      for (let i = 0; i < r.length; i++) r[i] += g[i] - support[i] - loads.F[i];
      return r;
    };
    const scale = new Float64Array(sys.nb).fill(1), Pd = !!opt.pDelta;
    const axialNow = () => { const N = new Float64Array(sys.nb); list.beams.forEach((e, i) => { N[i] = (s[12 * e + 6] - feqCond[12 * e + 6] - s[12 * e] + feqCond[12 * e]) / 2; }); return N; };

    /** One step to day t; the first of a stage is the instant of its changes. */
    const step = (t: number, first: boolean) => {
      if (cancelled?.()) throw new Error('Analysis cancelled');
      const n = times.length, tPrev = n ? times[n - 1] : t;
      times.push(t);
      for (const gr of groups.values()) {
        const m = n - gr.first, a = t - gr.birth, w = new Float64Array(m), cur = new Float64Array(m + 1);
        let before = 0;
        for (let i = 0; i <= m; i++) {
          const ti = times[gr.first + i] - gr.birth, J = gr.fn.J(a, ti);
          cur[i] = i === 0 || times[gr.first + i] === times[gr.first + i - 1] ? J : (J + before) / 2;
          before = J;
          if (i < m) w[i] = cur[i] - gr.prev[i];
        }
        gr.w = w; gr.r = 1 / cur[m]; gr.prev = cur;
        gr.dsh = withShrink && m > 0 ? gr.fn.shrink(a) - gr.fn.shrink(tPrev - gr.birth) : 0;
      }
      // Known part of the change of the end forces: creep of the past, shrinkage, temperature.
      const known = new Float64Array(12 * nb);
      list.beams.forEach((e, i) => {
        const gr = groupOf[e], r = gr ? gr.r : 1; scale[i] = r;
        for (let j = 0; j < 12; j++) known[12 * e + j] = (first ? dImposed[12 * e + j] : 0) + (gr ? shrinkF[12 * e + j] * gr.dsh : 0);
        if (gr) for (let q = 0; q < gr.w.length; q++) { const wq = gr.w[q], h = hist[gr.first + q]; if (wq !== 0) for (let j = 12 * e; j < 12 * e + 12; j++) known[j] -= wq * h[j]; }
        if (r !== 1) for (let j = 12 * e; j < 12 * e + 12; j++) known[j] *= r;
      });
      let N = Pd ? axialNow() : null, ds: Float64Array = known;
      const uStart = Float64Array.from(u), K = sys.assembleK(scale);
      for (let it = 1; ; it++) {
        u.set(uStart);
        const g = residual(N, known).map(x => -x) as Float64Array, Kg = N ? sys.assembleKg(N) : null, Kt = Kg ? K.axpy(1, Kg) : K;
        let x: Float64Array;
        try {
          const f = Pd ? sys.factorRaw(Kt) : sys.factor(Kt);
          if (Pd && (f.zeroPivots.length || f.negativePivots > 0)) throw new ModelError(`the structure is not stable under its axial forces on day ${+t.toPrecision(4)} (buckling, or creep buckling).`);
          x = sys.expand(f.solve(sys.rhs(g, e => {
            if (e >= sys.nb || (scale[e] === 1 && !N)) return sys.Ke[e];
            const G = N ? congruence(localGeometric(N[e], sys.kin[e].L, sys.kin[e].axialOnly), sys.B[e]) : null;
            return sys.Ke[e].map((r, i) => r.map((y, j) => y * scale[e] + (G ? G[i][j] : 0)));
          })));
          f.dispose?.();
        } catch (e) { return fail(e); }
        sys.toGlobalAxes(x);
        for (let i = 0; i < u.length; i++) u[i] = uStart[i] + x[i];
        ds = Float64Array.from(known);
        list.beams.forEach((e, i) => { const kin = sys.kin[i], q = matVec(kin.k, matVec(kin.B, nodesOf(e, x))), rel = kin.released; for (let j = 0; j < 12; j++) if (!rel.includes(j)) ds[12 * e + j] += scale[i] * q[j]; });
        if (!N) break;
        const old = N; for (let i = 0; i < s.length; i++) s[i] += ds[i];
        N = axialNow(); for (let i = 0; i < s.length; i++) s[i] -= ds[i];
        const size = Math.max(1e-300, ...N.map(Math.abs));
        if (N.every((q, i) => Math.abs(q - old[i]) <= 1e-9 * size)) { N = old; break; }
        if (it >= 40) { messages.push(`Stage "${stage.name}", day ${+t.toPrecision(4)}: the second-order iteration did not converge.`); break; }
      }
      for (let i = 0; i < s.length; i++) s[i] += ds[i];
      if (N) list.beams.forEach((e, i) => { axial[e] = N![i]; });
      if (creepAhead) { if (hist.length * 12 * nb > MAX_HISTORY) throw new ModelError('The creep history of this model does not fit into memory. Use fewer steps per decade, fewer stages, or fewer elements per member.'); hist.push(ds); } else hist.push(new Float64Array(0));
      if (first) sys.presc.fill(0);                     // imposed support movements happen once
      info.days.push(t); info.monitor.push(mon >= 0 ? u[mon] : 0);
    };

    const store = (label: string) => {
      const r = residual(Pd ? Float64Array.from(list.beams, e => axial[e]) : null), reactions = Float64Array.from(support), F = Float64Array.from(loads.F);
      for (let i = 0; i < r.length; i++) if (sys.fixed[i] === 1) { reactions[i] += r[i]; r[i] = 0; }
      for (const dg of sys.diaphragms) for (const h of heldReactions(dg, r)) { reactions[h.dof] = h.value; r[h.dof] -= h.value; }
      let maxRes = 0; for (const x of sys.gather(r)) maxRes = Math.max(maxRes, Math.abs(x));
      sys.toGlobalAxes(reactions); sys.toGlobalAxes(F);
      const beamQ = new Float64Array(12 * nb), beamD = new Float64Array(12 * nb), w = new Float64Array(6 * nb), shellS = new Float64Array(8 * ns), springF = new Float64Array(6 * (springs.length + links.length));
      list.beams.forEach((e, i) => {
        const kin = sys.kin[i], d = lineDisp(e, kin), b = model.beams[e], sec = model.sections[b.sec], mat = model.materials[b.mat];
        const kg = Pd ? matVec(localGeometric(axial[e], kin.L, kin.axialOnly), d) : null;
        for (let j = 0; j < 12; j++) beamQ[12 * e + j] = s[12 * e + j] - feqCond[12 * e + j] + (kg ? kg[j] : 0);
        if (kin.kccInv) kin.released.forEach((ci, a) => { let q = 0; kin.released.forEach((cj, bb) => { q += kin.kccInv![a][bb] * feqNow[12 * e + cj]; }); d[ci] += q; });
        beamD.set(d, 12 * e); w.set(beamW.subarray(6 * e, 6 * e + 6), 6 * e);
        const gr = groupOf[e];
        if (gr && mat.fy > 0 && sec.Iy > 0 && sec.Iz > 0) for (const o of [0, 6]) { const ratio = (Math.max(0, (o ? -1 : 1) * beamQ[12 * e + o]) / sec.A + (sec.Iyz ? largestStress(sec, 0, beamQ[12 * e + o + 4] * (o ? -1 : 1), beamQ[12 * e + o + 5] * (o ? 1 : -1)) : Math.abs(beamQ[12 * e + o + 4]) * sec.cz / sec.Iy + Math.abs(beamQ[12 * e + o + 5]) * sec.cy / sec.Iz)) / mat.fy; if (ratio > gr.fn.limit && ratio > (high?.ratio ?? 0)) high = { id: b.id, ratio, name: gr.fn.name, limit: gr.fn.limit }; }
      });
      list.shells.forEach((e, i) => { const j = sys.nb + i, sh = model.shells[e], st = shellStress(sys.sgeom[i], model.materials[sh.mat], sh.t, matVec(sys.B[j], since(oS + e))); shellS.set([...st.N, ...st.M, ...st.Q], 8 * e); });
      [...list.springs.map(e => [e, oK + e]), ...list.links.map(e => [springs.length + e, oL + e])].forEach(([to, e], i) => { const j = sys.nb + sys.ns + i, q = matVec(sys.kl[j], matVec(sys.B[j], since(e))); for (let d = 0; d < 6; d++) springF[6 * to + d] = q[6 + d]; });
      const solidS = new Float64Array(6 * solids.length), slots = solids.length ? solidSlots(model) : null, solidN = new Float64Array(6 * (slots?.count ?? 0));
      if (slots) {
        const count = new Uint16Array(slots.count);
        list.solids.forEach((e, i) => {
          const q = solids[e], mat = model.materials[q.mat], d = nodesOf(oV + e, u).map((x, a) => x - u0[oV + e]![a]).filter((_, a) => a % 6 < 3);
          const st = solidNodeStress(q.n.length, solidGaussStress(sys.solidOp(i), d, (loads.sT?.[i] ?? 0) * mat.alpha));
          solidS.set(st.mean, 6 * e);
          slots.el[e].forEach((p, a) => { count[p]++; for (let c = 0; c < 6; c++) solidN[6 * p + c] += st.nodes[6 * a + c]; });
        });
        for (let p = 0; p < slots.count; p++) if (count[p]) for (let c = 0; c < 6; c++) solidN[6 * p + c] /= count[p];
      }
      const applied = [0, 0, 0], react = [0, 0, 0]; let ref = largest;
      for (let n = 0; n < nn; n++) for (let d = 0; d < 3; d++) { applied[d] += F[6 * n + d]; react[d] += reactions[6 * n + d]; ref = Math.max(ref, Math.abs(F[6 * n + d]), Math.abs(reactions[6 * n + d])); }
      const error = Math.hypot(...applied.map((x, d) => x + react[d]));
      // Relative to the largest force so far: after everything is unloaded only round-off is left.
      ref = largest = Math.max(ref, Math.hypot(...applied), Math.hypot(...react));
      cases.push({ name: label, u: Float64Array.from(u), reactions, beamQ, beamD, beamW: w, shellS, springF, ...(slots ? { solidS, solidN } : {}), equilibrium: { applied, reactions: react, error, relError: error / ref, maxResidual: maxRes }, active: null, iterations: 1 });
      const flag = (n: number, on1: number[]) => { const o = new Uint8Array(n); for (const i of on1) o[i] = 1; return o; };
      info.cases.push({ stage: k, day: times[times.length - 1], beams: flag(nb, list.beams), shells: flag(ns, list.shells), springs: flag(springs.length + links.length, [...list.springs, ...list.links.map(e => springs.length + e)]), solids: flag(solids.length, list.solids), supports: flag(model.supports.length, supActive), factors: [...factors] });
    };

    const creepAhead = withCreep && model.beams.some((b, e) => model.materials[b.mat].creep && on[e] <= k && (off[e] < 0 || off[e] > k)), first = cases.length, fmt = (x: number) => String(+x.toPrecision(4));
    step(day, true);
    store(`${k + 1} ${stage.name}, start (day ${fmt(day)})`);
    if (stage.days > 0) {
      const offs = creeping ? timeSteps(stage.days, perDecade) : [stage.days], shots = Math.max(0, Math.round(opt.snapshots ?? 0)), at = new Set<number>();
      for (let q = 1; q <= shots; q++) { const i = Math.round(offs.length * q / (shots + 1)) - 1; if (i >= 0 && i < offs.length - 1) at.add(i); }
      offs.forEach((d, i) => { step(day + d, false); if (creeping && at.has(i)) store(`${k + 1} ${stage.name}, day ${fmt(day + d)}`); });
      day += stage.days;
      store(`${k + 1} ${stage.name}, end (day ${fmt(day)})`);
    }
    info.stages.push({ name: stage.name, start: day - stage.days, days: stage.days, first, last: cases.length - 1 });
    const done = sys.finish('staged', [], [], t0);
    tFactor += done.stats.tFactor; if (!stats || done.stats.freeDofs >= stats.freeDofs) stats = done.stats;
    for (const x of done.messages) if (!messages.includes(x)) messages.push(x);
  });

  const hi = high as { id: string; ratio: number; name: string; limit: number } | null;
  if (hi) messages.push(`Member "${hi.id}": the compressive stress reaches ${(hi.ratio * 100).toFixed(0)} % of the concrete strength. Above ${hi.limit * 100} % creep grows faster than the stress, which ${hi.name} (linear creep) as used here does not cover.`);
  if (info.creep) notes.push(`Creep${withShrink ? ' and shrinkage' : ''}: ${[...new Set([...groups.values()].map(g => g.fn.name))].join(', ')}; full load history, ${times.length} time steps. The concrete is uncracked; prestress and relaxation of steel are not included.`);
  else if (withCreep && !model.materials.some(m => m.creep)) notes.push('No material has creep properties, so nothing changes with time within a stage.');
  if (model.shells.some(x => model.materials[x.mat].creep) || solids.some(x => model.materials[x.mat].creep)) messages.push('Creep and shrinkage act in line elements only: shells and solids of a creeping material stay elastic.');
  notes.push(opt.tangent ? 'New nodes start on the tangent of the deformed structure.' : 'New nodes start at their drawn position; displacements count from the moment a node is placed.');
  if (opt.pDelta) { const coarse = coarseWarning(model, cases, (c, e) => memberForces(model, c, e, kinOf(model, e).L / 2)); if (coarse) messages.push(coarse); }
  const worst = cases.reduce((mx, c) => Math.max(mx, c.equilibrium.relError), 0);
  return {
    k: 'result', kind: 'staged', model, cases, modes: [], stats: { ...stats!, nodes: nn, lineElements: nb, shellElements: ns, tFactor, tTotal: now() - t0 }, messages: [...new Set([...model.warnings, ...messages])], notes, staged: info,
    summary: `staged result: ${stages.length} stage${stages.length === 1 ? '' : 's'}, ${cases.length} cases, day ${+day.toPrecision(5)}, equilibrium error ${worst.toExponential(1)}`,
  };
}

export interface StageView { result: FEResult; beams: number[]; shells: number[]; solids: number[] }
/** One case of a staged result with only the parts that are in place, for drawing; the lists give the original element numbers. */
export function stageView(r: FEResult, ci: number): StageView {
  const m = r.model, c = r.cases[ci], q = r.staged!.cases[ci], pick = (f: Uint8Array) => Array.from(f.keys()).filter(i => f[i]);
  const beams = pick(q.beams), shells = pick(q.shells), solids = pick(q.solids), nk = (m.springs ?? []).length, two = pick(q.springs);
  const take = (a: Float64Array | undefined, list: number[], w: number) => { const o = new Float64Array(w * list.length); if (a) list.forEach((e, i) => o.set(a.subarray(w * e, w * e + w), w * i)); return o; };
  const at = (l: number[]) => new Map(l.map((e, i) => [e, i])), mb = at(beams), ms = at(shells), mv = at(solids), k = (f: number[], x: number) => f.map(y => y * x);
  const nodeOn = new Set([...beams.flatMap(e => m.beams[e].n as number[]), ...shells.flatMap(e => m.shells[e].n), ...solids.flatMap(e => m.solids![e].n), ...two.flatMap(e => (e < nk ? m.springs[e] : m.links![e - nk]).n as number[])]);
  const loads = m.loads.flatMap((l): FELoad[] => {
    const f = q.factors[l.lc]; if (!f) return [];
    switch (l.t) {
      case 'node': return nodeOn.has(l.node) ? [{ ...l, lc: 0, f: k(l.f, f) }] : [];
      case 'gravity': return [{ ...l, lc: 0, dir: k(l.dir, f) }];
      case 'line': { const e = mb.get(l.el); return e === undefined ? [] : [{ ...l, lc: 0, el: e, w1: k(l.w1, f), w2: k(l.w2, f) }]; }
      case 'temp': { const e = mb.get(l.el); return e === undefined ? [] : [{ ...l, lc: 0, el: e, dT: l.dT * f, gy: l.gy * f, gz: l.gz * f }]; }
      case 'solidTemp': { const e = mv.get(l.el); return e === undefined ? [] : [{ ...l, lc: 0, el: e, dT: l.dT * f }]; }
      case 'pressure': { const e = ms.get(l.el); return e === undefined ? [] : [{ ...l, lc: 0, el: e, p: l.p * f }]; }
      case 'face': { const e = mv.get(l.el); return e === undefined ? [] : [{ ...l, lc: 0, el: e, p: l.p * f }]; }
    }
  });
  const model: FEModel = { ...m, beams: beams.map(e => m.beams[e]), shells: shells.map(e => m.shells[e]), springs: two.filter(e => e < nk).map(e => m.springs[e]), links: two.filter(e => e >= nk).map(e => m.links![e - nk]), solids: solids.map(e => m.solids![e]), supports: m.supports.filter((_, i) => q.supports[i]), loads, cases: [c.name], combos: [] };
  const solidN = new Float64Array(6 * (solids.length ? solidSlots(model).count : 0));
  if (solids.length) { const all = solidSlots(m), part = solidSlots(model); solids.forEach((e, i) => part.el[i].forEach((p, a) => { const o = 6 * all.el[e][a]; solidN.set(c.solidN!.subarray(o, o + 6), 6 * p); })); }
  const one: CaseResult = { ...c, beamQ: take(c.beamQ, beams, 12), beamD: take(c.beamD, beams, 12), beamW: take(c.beamW, beams, 6), shellS: take(c.shellS, shells, 8), springF: take(c.springF, two, 6), ...(solids.length ? { solidS: take(c.solidS, solids, 6), solidN } : {}) };
  return { result: { ...r, model, cases: [one], staged: undefined }, beams, shells, solids };
}
