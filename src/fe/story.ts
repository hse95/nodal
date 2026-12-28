/**
 * Building levels and stories: which nodes belong to a floor, the mass and weight of every level with its center of
 * mass, and the story results (displacements, drifts, shears, overturning moments, stiffness, stability coefficient) of
 * an analysis.
 *
 * Levels are heights (global Z, m), numbered from the bottom. Story i lies between level i − 1 (or the base) and level i.
 *  - A mass or load between two levels is shared by them by the lever rule, so a column gives half its mass to each end.
 *  - The displacement of a level is the plane rigid motion of its nodes: exact for a rigid floor; without one, the
 *    mass-weighted mean and the least-squares rotation of the nodes.
 *  - The shear of story i is the horizontal force in all members just below level i. By equilibrium it is the sum of all
 *    forces on the structure above that cut. The overturning moment is that of the loads above the cut, and of the inertia forces
 *    in a dynamic analysis, about the bottom of the story.
 *  - In a response spectrum analysis every quantity is found in each mode with its sign and then combined. Drifts are
 *    therefore combined drifts, not differences of combined displacements.
 */
import { FEModel, nodeXYZ, nodeCount } from './model';
import { FESystem, FEResult, CaseResult, ModelError } from './system';
import { shellGeometry, shellGeometric, shellLocalK, shellTransform } from './shell';
import { cqcRho } from './dynamics';
import { solidOperator, solidX } from './solid';
import { kinOf } from './post';
import { congruence, matVec, Mat } from './beam';
import { nodalMasses, planBox } from './mass';

export interface Levels { z: number[]; names: string[]; base: number; tol: number }

/** Levels of a building: the given ones, else the rigid floors, else every height above the base where a beam or slab meets a node. */
export function storyLevels(m: FEModel, given?: number[] | null, base?: number | null): Levels {
  const nn = nodeCount(m), floors = m.diaphragms ?? [], tol = Math.max(1e-3, ...floors.map(d => d.tol ?? 0));
  let zb = base ?? Infinity;
  if (base === undefined || base === null) for (const s of m.supports) if (!floors.some(d => d.master === s.node || d.slaves.includes(s.node))) zb = Math.min(zb, m.nodes[3 * s.node + 2]);
  if (!Number.isFinite(zb)) for (let n = 0; n < nn; n++) zb = Math.min(zb, m.nodes[3 * n + 2]);
  let z: number[];
  if (given?.length) z = given.filter(x => Number.isFinite(x));
  else if (floors.length) z = floors.map(d => d.level);
  else {
    z = [];
    for (const b of m.beams) { const a = nodeXYZ(m, b.n[0]), c = nodeXYZ(m, b.n[1]); if (Math.abs(a.z - c.z) <= tol) z.push(a.z); }
    for (const s of m.shells) { const h = s.n.map(n => m.nodes[3 * n + 2]); if (Math.max(...h) - Math.min(...h) <= tol) z.push(h[0]); }
  }
  z = z.sort((a, b) => a - b).filter((x, i, l) => i === 0 || x - l[i - 1] > 2 * tol).filter(x => x > zb + tol);
  if (!z.length) throw new ModelError('No floor levels were found above the base. Give the levels, or add Rigid Diaphragms.');
  for (const x of z) if (!Array.from({ length: nn }, (_, n) => m.nodes[3 * n + 2]).some(q => Math.abs(q - x) <= tol)) throw new ModelError(`There is no node at the level ${+x.toFixed(3)} m. Check the levels against the heights of the floors.`);
  return { z, base: zb, tol, names: z.map((x, i) => { const at = floors.filter(d => Math.abs(d.level - x) <= tol); return at.length === 1 ? at[0].name : `Level ${i + 1}`; }) };
}
/** Share of something at height z that belongs to each level (lever rule; the part that goes to the base is left out). */
export function levelShare(L: Levels, z: number): [number, number][] {
  const n = L.z.length;
  if (z <= L.base + L.tol) return [];
  if (z >= L.z[n - 1] - L.tol) return [[n - 1, 1]];
  let i = 0; while (L.z[i] < z - L.tol) i++;
  if (Math.abs(z - L.z[i]) <= L.tol) return [[i, 1]];
  const lo = i ? L.z[i - 1] : L.base, t = (z - lo) / (L.z[i] - lo);
  return i ? [[i - 1, 1 - t], [i, t]] : [[0, t]];
}
export const nodesAt = (m: FEModel, z: number, tol: number): number[] => { const out: number[] = []; for (let n = 0; n < nodeCount(m); n++) if (Math.abs(m.nodes[3 * n + 2] - z) <= tol) out.push(n); return out; };

export interface LevelMass { name: string; z: number; nodes: number[]; /** Mass [kg], center of mass, plan size. */ m: number; x: number; y: number; bx: number; by: number }
/** Mass of every level and its center. Without any mass the center is that of the nodes. */
export function levelMasses(m: FEModel, L: Levels, mass = nodalMasses(m)): LevelMass[] {
  const S = L.z.map(() => [0, 0, 0]);
  for (let n = 0; n < mass.length; n++) if (mass[n] > 0) for (const [i, f] of levelShare(L, m.nodes[3 * n + 2])) { S[i][0] += f * mass[n]; S[i][1] += f * mass[n] * m.nodes[3 * n]; S[i][2] += f * mass[n] * m.nodes[3 * n + 1]; }
  return L.z.map((z, i) => {
    const nodes = nodesAt(m, z, L.tol), b = planBox(m, nodes), [q, qx, qy] = S[i], mean = (k: number) => nodes.reduce((a, n) => a + m.nodes[3 * n + k], 0) / nodes.length;
    return { name: L.names[i], z, nodes, m: q, x: q > 0 ? qx / q : mean(0), y: q > 0 ? qy / q : mean(1), bx: b.x1 - b.x0, by: b.y1 - b.y0 };
  });
}
/** Vertical load of a load case or combination on every level [N, down positive], by the lever rule. */
export function levelLoads(m: FEModel, L: Levels, name: string): number[] {
  const lc = m.cases.indexOf(name), c = m.combos.find(x => x.name === name);
  if (lc < 0 && !c) throw new ModelError(`There is no load case or combination named "${name}" for the gravity loads. Available: ${[...m.cases, ...m.combos.map(x => x.name)].join(', ')}.`);
  const sys = new FESystem({ ...m, diaphragms: undefined }, () => false, true), loads = sys.buildLoads(false, false), F = lc >= 0 ? loads[lc].F : sys.combine(loads, c!.factors).F, out = L.z.map(() => 0);
  sys.toGlobalAxes(F);
  for (let n = 0; n < sys.nn; n++) if (F[6 * n + 2] !== 0) for (const [i, f] of levelShare(L, m.nodes[3 * n + 2])) out[i] -= f * F[6 * n + 2];
  return out;
}

// ---- forces between the parts of a structure ---------------------------------------------------------------
const shellK = new WeakMap<FEModel, Map<number, Mat>>();
/**
 * Force and moment (in the undeformed position) that the members crossing from the nodes `inside` to the other nodes put on those nodes: the internal
 * forces at the inside ends, with moments about (x, y, z). Equal to the resultant of everything that acts on the inside part.
 */
export function cutForce(m: FEModel, c: CaseResult, inside: Uint8Array, o: { x: number; y: number; z: number }, secondOrder = false): number[] {
  const R = [0, 0, 0, 0, 0, 0];
  const put = (n: number, f: number[]) => {
    const x = m.nodes[3 * n] - o.x, y = m.nodes[3 * n + 1] - o.y, z = m.nodes[3 * n + 2] - o.z;
    for (let i = 0; i < 6; i++) R[i] += f[i];
    R[3] += y * f[2] - z * f[1]; R[4] += z * f[0] - x * f[2]; R[5] += x * f[1] - y * f[0];
  };
  m.beams.forEach((b, e) => {
    if (inside[b.n[0]] === inside[b.n[1]]) return;
    const end = inside[b.n[0]] ? 0 : 1, Q = kinOf(m, e).R, q = c.beamQ.subarray(12 * e + 6 * end, 12 * e + 6 * end + 6), g = [0, 0, 0, 0, 0, 0], off = b.off?.[end];
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) { g[j] += Q[3 * i + j] * q[i]; g[3 + j] += Q[3 * i + j] * q[3 + i]; }
    if (off) { g[3] += off[1] * g[2] - off[2] * g[1]; g[4] += off[2] * g[0] - off[0] * g[2]; g[5] += off[0] * g[1] - off[1] * g[0]; }
    put(b.n[end], g);
  });
  m.shells.forEach((s, i) => {
    const k = s.n.filter(n => inside[n]).length;
    if (k === 0 || k === s.n.length) return;
    let cache = shellK.get(m); if (!cache) shellK.set(m, cache = new Map());
    let K = cache.get(i); if (!K) { const g = shellGeometry(s.n.map(n => nodeXYZ(m, n))); cache.set(i, K = congruence(shellLocalK(g, m.materials[s.mat], s.t), shellTransform(g))); }
    const ue = s.n.flatMap(n => Array.from(c.u.subarray(6 * n, 6 * n + 6))), f = matVec(K, ue);
    // In a second-order result the membrane forces act on the displaced shell.
    if (secondOrder) matVec(shellGeometric(shellGeometry(s.n.map(n => nodeXYZ(m, n))), Array.from(c.shellS.subarray(8 * i, 8 * i + 3))), ue).forEach((x, j) => { f[j] += x; });
    s.n.forEach((n, a) => { if (inside[n]) put(n, f.slice(6 * a, 6 * a + 6)); });
  });
  [...(m.springs ?? []), ...(m.links ?? [])].forEach((s, i) => {
    if (inside[s.n[0]] === inside[s.n[1]] || !c.springF) return;
    const q = c.springF.subarray(6 * i, 6 * i + 6), g = [0, 0, 0, 0, 0, 0], sg = inside[s.n[1]] ? 1 : -1;
    for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) { g[j] += sg * s.axes[3 * k + j] * q[k]; g[3 + j] += sg * s.axes[3 * k + j] * q[3 + k]; }
    // springF is the force on end b; the moment at end a follows from equilibrium of the element for links, which carry shear over their length.
    if (sg < 0 && i >= (m.springs ?? []).length) { const [a, b] = s.n, d = [0, 1, 2].map(k => m.nodes[3 * b + k] - m.nodes[3 * a + k]); g[3] += d[1] * g[2] - d[2] * g[1]; g[4] += d[2] * g[0] - d[0] * g[2]; g[5] += d[0] * g[1] - d[1] * g[0]; }
    put(s.n[sg > 0 ? 1 : 0], g);
  });
  // Solids: nodal forces K u of the elements that the cut passes through (three per node; without the effect of temperature).
  (m.solids ?? []).forEach(s => {
    const k = s.n.filter(n => inside[n]).length;
    if (k === 0 || k === s.n.length) return;
    const f = matVec(solidOperator(solidX(m, s), m.materials[s.mat]).K, s.n.flatMap(n => [c.u[6 * n], c.u[6 * n + 1], c.u[6 * n + 2]]));
    s.n.forEach((n, a) => { if (inside[n]) put(n, [f[3 * a], f[3 * a + 1], f[3 * a + 2], 0, 0, 0]); });
  });
  return R;
}

// ---- story results -------------------------------------------------------------------------------------------
export interface StoryOptions {
  levels?: number[] | null; base?: number | null;
  /** Load case, combination, mode or time to report ('' = the first one; the combined values of a spectrum, the largest over time of a history). */
  set?: string;
  /** 0 = X, 1 = Y. */
  dir: 0 | 1;
  /** Deflection amplification factor and importance factor: design drift = Cd × elastic drift / Ie. */
  Cd?: number; Ie?: number;
  /** Load case or combination with the gravity loads for P ('' = the weight of the masses). */
  gravity?: string;
  /** Ratio of shear demand to shear capacity in the limit of the stability coefficient. */
  beta?: number;
}
export interface StoryRow {
  name: string; z: number; h: number;
  /** Seismic weight [N], center of mass [m]. */
  W: number; x: number; y: number;
  /** Elastic displacement at the center of mass, the largest at any node, and max / average of the two edges. */
  disp: number; dispMax: number; torsion: number;
  /** Elastic drift at the center of mass and the largest over vertically aligned points. */
  drift: number; driftMax: number;
  /** Story shear, overturning moment at the bottom of the story, torsion about the center of mass of the level above. */
  V: number; M: number; T: number;
  /** V / drift; 0 when there is no drift. */
  K: number;
  /** Gravity load above, stability coefficient and its limit (NaN when it cannot be formed). */
  P: number; theta: number; thetaMax: number;
}
export interface StoryResult { dir: 0 | 1; set: string; absolute: boolean; rows: StoryRow[]; Cd: number; Ie: number; notes: string[] }

interface Motion { at: (x: number, y: number) => [number, number] }
/** Plane rigid motion of a set of nodes: weighted mean displacement and least-squares rotation. */
function planeMotion(m: FEModel, u: Float64Array, nodes: number[], w: number[]): Motion {
  let S = 0, cx = 0, cy = 0, ux = 0, uy = 0;
  nodes.forEach((n, i) => { S += w[i]; cx += w[i] * m.nodes[3 * n]; cy += w[i] * m.nodes[3 * n + 1]; ux += w[i] * u[6 * n]; uy += w[i] * u[6 * n + 1]; });
  cx /= S; cy /= S; ux /= S; uy /= S;
  const gx = nodes.reduce((a, n) => a + m.nodes[3 * n], 0) / nodes.length, gy = nodes.reduce((a, n) => a + m.nodes[3 * n + 1], 0) / nodes.length;
  let num = 0, den = 0, mx = 0, my = 0;
  for (const n of nodes) { mx += u[6 * n] / nodes.length; my += u[6 * n + 1] / nodes.length; }
  for (const n of nodes) { const dx = m.nodes[3 * n] - gx, dy = m.nodes[3 * n + 1] - gy; num += dx * (u[6 * n + 1] - my) - dy * (u[6 * n] - mx); den += dx * dx + dy * dy; }
  const th = den > 1e-12 ? num / den : nodes.length === 1 ? u[6 * nodes[0] + 5] : 0;
  return { at: (x, y) => [ux - th * (y - cy), uy + th * (x - cx)] };
}

export function storyResults(r: FEResult, opt: StoryOptions): StoryResult {
  const m = r.model, notes: string[] = [], d = opt.dir, Cd = opt.Cd ?? 1, Ie = opt.Ie ?? 1, beta = opt.beta ?? 1;
  if (r.kind === 'modal' || r.kind === 'buckling') throw new ModelError('Story results need displacements and forces from loads. Connect a static, second-order, response spectrum or time history result.');
  if (r.kind === 'nonlinear') throw new ModelError('Story results are not available for the large-displacement analysis, because its member forces are given in the deformed position. Use the second-order analysis.');
  if (!(Cd > 0) || !(Ie > 0) || !(beta > 0)) throw new ModelError('Cd, Ie and beta must be positive.');
  if ((m.solids ?? []).length) notes.push('Solid elements are not counted in the story shears and moments.');
  const L = storyLevels(m, opt.levels, opt.base), mass = nodalMasses(m), lev = levelMasses(m, L, mass), nl = lev.length, base = nodesAt(m, L.base, L.tol), at = (i: number) => (i < 0 ? base : lev[i].nodes);
  const shared = lev.filter(l => (m.diaphragms ?? []).filter(g => l.nodes.includes(g.master)).length > 1).map(l => l.name);
  if (shared.length) notes.push(`${shared.join(', ')}: several separate rigid floors at one level are taken together as one story. Shear, stiffness and θ are sums over them, and the drift at the center of mass is an average; a weak part can be hidden. Check the largest drift of any point, and use one model per building part for θ.`);
  // Nodes of level i that stand straight above a node of the level below.
  const below = lev.map((l, i) => l.nodes.map(n => at(i - 1).find(k => Math.hypot(m.nodes[3 * k] - m.nodes[3 * n], m.nodes[3 * k + 1] - m.nodes[3 * n + 1]) <= 10 * L.tol) ?? -1));
  if (below.some(b => b.every(n => n < 0))) notes.push('In some stories no node stands straight above a node of the level below; there the drift of a point is taken against the rigid motion of the level below.');
  const inside = lev.map(l => { const s = new Uint8Array(nodeCount(m)); for (let n = 0; n < s.length; n++) if (m.nodes[3 * n + 2] >= l.z - L.tol) s[n] = 1; return s; });
  const wts = (nodes: number[]) => { const w = nodes.map(n => mass[n]); return w.some(x => x > 0) ? w : nodes.map(() => 1); };
  const perp = d === 0 ? 1 : 0;
  // Nodes at the two edges of each level, across the direction considered.
  const edges = lev.map(l => { const c = l.nodes.map(n => m.nodes[3 * n + perp]), lo = Math.min(...c), hi = Math.max(...c); return [lo, hi].map(q => l.nodes.filter((_, i) => Math.abs(c[i] - q) <= 10 * L.tol)); });

  /** All story quantities of one case as one list of signed numbers, so that modes can be combined and times enveloped. */
  const raw = (c: CaseResult): number[][] => {
    const mo: Motion[] = [base.length ? planeMotion(m, c.u, base, base.map(() => 1)) : { at: () => [0, 0] }, ...lev.map(l => planeMotion(m, c.u, l.nodes, wts(l.nodes)))];
    return lev.map((l, i) => {
      const u = mo[i + 1].at(l.x, l.y)[d], ub = mo[i].at(l.x, l.y)[d], o = { x: l.x, y: l.y, z: i ? L.z[i - 1] : L.base }, F = cutForce(m, c, inside[i], o, r.kind === 'second-order');
      // Supports above the cut that hold nodes vertically or against tilting take part of the overturning moment of the loads: put it back.
      for (const s of m.supports) if (inside[i][s.node]) { const R = c.reactions.subarray(6 * s.node, 6 * s.node + 6); F[3] -= R[3] + (m.nodes[3 * s.node + 1] - o.y) * R[2]; F[4] -= R[4] - (m.nodes[3 * s.node] - o.x) * R[2]; }
      const nodes = l.nodes.map(n => c.u[6 * n + d]), some = below[i].some(n => n >= 0);
      const drifts = l.nodes.map((n, k) => (below[i][k] >= 0 ? nodes[k] - c.u[6 * below[i][k] + d] : some ? 0 : nodes[k] - mo[i].at(m.nodes[3 * n], m.nodes[3 * n + 1])[d]));
      const edge = edges[i].map(list => list.reduce((a, n) => a + c.u[6 * n + d], 0) / list.length);
      return [u, u - ub, F[d], d === 0 ? F[4] : -F[3], F[5], ...edge, ...nodes, ...drifts];
    });
  };
  const name = String(opt.set ?? '').trim();
  let q: number[][], set: string, absolute = false;
  if (name) { const c = r.cases.find(x => x.name === name); if (!c) throw new ModelError(`"${name}" is not in the results. Available: ${r.cases.slice(0, 12).map(x => x.name).join(', ')}${r.cases.length > 12 ? ', …' : ''}.`); if (r.kind === 'spectrum' && c === r.cases[0]) return storyResults(r, { ...opt, set: '' }); q = raw(c); set = c.name; }
  else if (r.kind === 'spectrum') {
    const modal = r.cases.slice(1).map(raw), sp = r.spectrum!, w = sp.modes.map(x => 2 * Math.PI / x.T), n = modal.length, rho = w.map((a, i) => w.map((b, j) => (sp.combination === 'SRSS' ? (i === j ? 1 : 0) : cqcRho(a, b, sp.damping))));
    q = modal[0].map((row, i) => row.map((_, k) => { let s = 0; for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) s += rho[a][b] * modal[a][i][k] * modal[b][i][k]; return Math.sqrt(Math.max(0, s)); }));
    set = r.cases[0].name; absolute = true;
  } else if (r.kind === 'history') {
    const all = r.cases.map(raw); q = all[0].map((row, i) => row.map((_, k) => Math.max(...all.map(x => Math.abs(x[i][k])))));
    set = 'largest over the stored times'; absolute = true;
    const steps = r.history!.t.length, kept = r.history!.frameTimes.length;
    if (kept < steps) notes.push(`These are the largest values over the ${kept} stored times of ${steps} time steps; a peak between them can be missed. Set Frames on the Time History to ${steps} or more to use every step.`);
  } else { if (!r.cases.length) throw new ModelError('This result has no load cases.'); q = raw(r.cases[0]); set = r.cases[0].name; }

  const g = opt.gravity?.trim(), W = lev.map(l => l.m * m.g), Pl = g ? levelLoads(m, L, g) : W, hasP = Pl.some(x => x > 0);
  const vTop = Math.max(...q.map(x => Math.abs(x[2])));
  const rows = lev.map((l, i): StoryRow => {
    const [disp, drift, V, M, T, e0, e1] = q[i], nn = l.nodes.length, big = (a: number[]) => Math.max(...a.map(Math.abs)), h = l.z - (i ? L.z[i - 1] : L.base);
    const dispMax = big(q[i].slice(7, 7 + nn)), avg = Math.abs(e0 + e1) / 2, P = Pl.slice(i).reduce((a, x) => a + x, 0), ok = hasP && P > 0 && Math.abs(V) > 1e-9 * vTop && vTop > 0;
    return { name: l.name, z: l.z, h, W: W[i], x: l.x, y: l.y, disp, dispMax, torsion: !absolute && avg > 1e-9 * dispMax && dispMax > 0 ? Math.max(Math.abs(e0), Math.abs(e1)) / avg : NaN, drift, driftMax: big(q[i].slice(7 + nn)), V, M, T, K: Math.abs(drift) > 1e-15 ? Math.abs(V / drift) : 0, P: hasP ? P : NaN, theta: ok ? P * Math.abs(drift) / (Math.abs(V) * h) : NaN, thetaMax: Math.min(0.5 / (beta * Cd), 0.25) };
  });
  return { dir: d, set, absolute, rows, Cd, Ie, notes };
}
