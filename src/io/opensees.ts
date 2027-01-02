/**
 * Export of a structural model as an OpenSeesPy script (OpenSees: McKenna, Fenves and Scott; https://opensees.github.io/OpenSeesDocumentation/).
 *
 * The script builds the same model, runs every load case and combination and a modal analysis, and writes the nodal
 * displacements, support reactions and member end forces to a JSON file in Nodal's axes and signs, so that the numbers
 * can be compared one by one. Units are N, m, kg, s.
 *
 * How each part is represented (all of it is exact for a linear analysis):
 *   frame members        elasticBeamColumn (Euler–Bernoulli) or ElasticTimoshenkoBeam (with shear deformation)
 *   end releases         a second node at the member end, tied to the joint in the directions that are not released
 *   rigid offsets        a node at the member end, joined to the joint by rigidLink('beam')
 *   truss, cable         Truss; tension- or compression-only by a modulus of 1e-9 E in the other direction
 *   springs, links       zeroLength; twoNodeLink with the shear at mid-length
 *   rotated supports     equations between the displacement components (equationConstraint)
 *   varying line loads   three point loads at the Gauss points of the member: the product of a linear load and the cubic
 *                        shape functions has degree 4 and is integrated exactly. ElasticTimoshenkoBeam takes no point
 *                        loads, so there the member is divided at these points and the forces act on the nodes.
 *   temperature          initial strain in bars; in frame members the restraint forces E A alpha dT and E I alpha g
 *                        act on the member ends and are taken off its end forces again
 *   distributed mass     a second element with the mass and 1e-12 of the stiffness, because OpenSees uses the torsion
 *                        constant for the rotary inertia about the member axis and Nodal uses Iy + Iz
 *
 * Whatever cannot be represented stops the export with a message; nothing is left out silently.
 */
import type { ProjectFile, NodeData } from '../core/types';
import type { DataTree } from '../core/tree';
import { FEModel, FEBeam, beamEnds, memberAxes, nodeXYZ, nodeCount, principalSection } from '../fe/model';
import { FESystem } from '../fe/system';
import { initialStiffness } from '../fe/links';
import { shellGeometry, shellNodalAreas } from '../fe/shell';
import { dist } from '../geom/vec';

export interface OpenSeesOptions {
  /** Title in the header of the script. */
  name?: string;
  /** Number of modes (0 = no modal analysis). */
  modes?: number;
  /** Consistent (default) or lumped mass of the members, as in Nodal's modal analysis. */
  consistentMass?: boolean;
  /** Name of the JSON file that the script writes. */
  output?: string;
}
export class ExportError extends Error {}

const DOF = ['ux', 'uy', 'uz', 'rx', 'ry', 'rz'];
/** Member end forces that are applied as nodal loads: line loads on bars, temperature in frame members. */
type EndLoads = Map<number, number[]>;
const num = (x: number): string => { if (!Number.isFinite(x)) throw new ExportError('The model contains a number that is not finite.'); return Object.is(x, -0) ? '0.0' : /[.e]/.test(String(x)) ? String(x) : `${x}.0`; };
const list = (a: ArrayLike<number>): string => Array.from(a, num).join(', ');
const str = (s: string): string => JSON.stringify(s);
/** Text that is safe inside a Python comment. */
const note = (s: string): string => s.replace(/[\r\n\u2028\u2029]+/g, ' ');
/** The global axis (0, 1, 2) and sign of a unit vector along an axis, or null for a skew one. */
function alongAxis(e: number[]): { g: number; s: number } | null {
  for (let g = 0; g < 3; g++) if (Math.abs(Math.abs(e[g]) - 1) < 1e-14 && [0, 1, 2].every(k => k === g || Math.abs(e[k]) < 1e-14)) return { g, s: Math.sign(e[g]) };
  return null;
}

/** The model to export: of the selected component if it gives one, else of the only Assemble Model component on the canvas. */
export function modelToExport(p: ProjectFile, outputs: (id: string) => DataTree[], selected: string[]): { model: FEModel; name: string } {
  const models = (n: NodeData) => outputs(n.id).flatMap(t => t.allItems() as any[]).filter((x): x is FEModel => x?.k === 'model');
  const nodes = p.graph.nodes.filter(n => n.type === 'fe.assemble' && n.enabled !== false), chosen = nodes.filter(n => selected.includes(n.id)), from = chosen.length ? chosen : nodes;
  if (!nodes.length) throw new ExportError('There is no structural model to export. Add an Assemble Model component with elements, supports and loads.');
  if (from.length > 1) throw new ExportError(`There are ${from.length} Assemble Model components. Select the one to export.`);
  const all = models(from[0]);
  if (!all.length) throw new ExportError('The Assemble Model component has no model yet. Check its inputs and messages.');
  if (all.length > 1) throw new ExportError(`The Assemble Model component gives ${all.length} models. Give it one set of elements, supports and loads to export.`);
  return { model: all[0], name: p.name || 'Nodal model' };
}

/** Reasons why a model cannot be written as an OpenSees script (empty when it can). */
export function openSeesProblems(m: FEModel): string[] {
  const out: string[] = [];
  if (m.solids?.length) out.push(`it has ${m.solids.length} solid element${m.solids.length === 1 ? '' : 's'}, which this export does not write yet`);
  if (m.beams.length + m.shells.length + (m.springs ?? []).length + (m.links ?? []).length + (m.solids ?? []).length === 0) out.push('it has no elements');
  if (!m.supports.length) out.push('it has no supports');
  const bars = m.beams.some(b => ['cable', 'tension', 'compression'].includes(b.type));
  if (bars) for (const l of m.loads) if (l.t === 'line' && m.beams[l.el].type !== 'beam' && l.w1.some((w, i) => w !== l.w2[i])) { out.push(`member "${m.beams[l.el].id}" is a bar with a line load that varies along its length, in a model with tension- or compression-only members (OpenSees judges slackness from the force at the end, Nodal from the mean force)`); break; }
  return out;
}

export function openSeesScript(m: FEModel, o: OpenSeesOptions = {}): string {
  const problems = openSeesProblems(m);
  if (problems.length) throw new ExportError(`This model cannot be exported to OpenSees: ${problems.join('; ')}.`);
  const sys = new FESystem(m);
  sys.buildLoads(false);                                   // stops with a message if a load acts where no element is stiff: fixing that direction would hide it
  const nn = nodeCount(m), modes = Math.max(0, Math.round(o.modes ?? 6)), consistent = o.consistentMass !== false;
  const unilateral = sys.unilateral.length > 0, ownMass = m.massSource?.self !== false;
  const L: string[] = [];                                  // body of build()
  const put = (s = '', deep = 0) => L.push(s ? '    '.repeat(1 + deep) + s : '');
  let extra = 10; while (extra <= nn + 1) extra *= 10;    // node tags of member ends and grounds
  const remarks: string[] = [];
  const remark = (s: string) => { if (!remarks.includes(s)) remarks.push(s); };

  // ---- constraints, collected first because they decide on the constraint handler ----
  const constrained = new Set<number>(), retained = new Set<number>(), held = new Map<number, boolean[]>();
  let equations = 0, rows = 0;                              // equations between displacements; all constraint equations
  const hold = (n: number, d: number) => { const f = held.get(n) ?? [false, false, false, false, false, false]; f[d] = true; held.set(n, f); };
  const out = { nodes: [] as string[], fixes: [] as string[], ties: [] as string[], supports: [] as string[], floors: [] as string[], elements: [] as string[], masses: [] as string[] };
  const moves: string[] = [], inertiaLines: string[] = [], nodeMass = new Map<number, number[]>();
  const movedDofs: [number, number][] = [], constrainedBySupport = new Set<number>();
  const transfer: string[] = [];                           // (constrained node, retained node, arm)
  const newNode = (p: ArrayLike<number>, why: string): number => { const t = ++extra; out.nodes.push(`ops.node(${t}, ${list(p)})  # ${note(why)}`); return t; };
  const equation = (terms: [number, number, number][]): string => { equations++; rows++; return `ops.equationConstraint(${terms.map(([n, d, c]) => `${n}, ${d + 1}, ${num(c)}`).join(', ')})`; };
  /** Terms c * e . u(node) of a displacement (off = 0) or rotation (off = 3) component along the unit vector e, largest first. */
  const component = (n: number, off: number, e: number[], c: number): [number, number, number][] =>
    [0, 1, 2].filter(k => Math.abs(e[k]) > 1e-15).sort((a, b) => Math.abs(e[b]) - Math.abs(e[a])).map(k => [n, off + k, c * e[k]]);

  // ---- supports ----
  const floorOf = new Map<number, number>();
  (m.diaphragms ?? []).forEach((d, i) => { for (const n of [d.master, ...d.slaves]) floorOf.set(n, i); });
  /** Rows of the independent in-plane supports of each floor; more of them would repeat an equation. */
  const floorRows: number[][][] = (m.diaphragms ?? []).map(() => []);
  const redundant = (n: number, d: number): boolean => {
    const f = floorOf.get(n);
    if (f === undefined || ![0, 1, 5].includes(d)) return false;
    const def = m.diaphragms![f], rows = floorRows[f], X = m.nodes;
    let size = 1e-9; for (const s of def.slaves) size = Math.max(size, Math.hypot(X[3 * s] - X[3 * def.master], X[3 * s + 1] - X[3 * def.master + 1]));
    const dx = (X[3 * n] - X[3 * def.master]) / size, dy = (X[3 * n + 1] - X[3 * def.master + 1]) / size;
    let r = d === 0 ? [1, 0, -dy] : d === 1 ? [0, 1, dx] : [0, 0, 1];
    for (const q of rows) { const c = r[0] * q[0] + r[1] * q[1] + r[2] * q[2]; r = r.map((x, i) => x - c * q[i]); }
    const s = Math.hypot(...r);
    if (s < 1e-9) return true;
    rows.push(r.map(x => x / s));
    return false;
  };
  const sup = new Map(m.supports.map(s => [s.node, s]));
  /** Fix (or move) the component along e of the translation or rotation of a node. */
  const fixAlong = (n: number, off: number, e: number[], value: number, why: string) => {
    const a = alongAxis(e), t = n + 1;
    if (a) {
      if (redundant(n, off + a.g)) { remark('Some supports on a rigid floor only repeat what other supports of that floor already fix; they are left out because OpenSees cannot take a repeated equation. The sum of the reactions is not affected.'); return; }
      if (value !== 0) { moves.push(`ops.sp(${t}, ${off + a.g + 1}, ${num(value * a.s)})`); movedDofs.push([t, off + a.g]); constrainedBySupport.add(t); } else hold(t, off + a.g);
    } else if (value !== 0) {
      const g = newNode([0, 0, 0], `carries the movement of the support at node ${t}`);
      for (let d = 1; d < 6; d++) hold(g, d);
      moves.push(`ops.sp(${g}, 1, ${num(value)})`); movedDofs.push([g, 0]);
      out.supports.push(`${equation([...component(t, off, e, 1), [g, 0, -1]])}  # ${why}`);
    } else {
      const c = component(t, off, e, 1);
      out.supports.push(`${equation(c)}  # ${why}`);
    }
  };
  const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1], row = (Q: number[], i: number) => Q.slice(3 * i, 3 * i + 3);
  const grounds: string[] = [];
  let mat = 0;
  const materials: string[] = [], matOf = new Map<string, number>();
  const uniaxial = (args: string): number => { let t = matOf.get(args); if (!t) { t = ++mat; matOf.set(args, t); materials.push(`ops.uniaxialMaterial('Elastic', ${t}, ${args})`); } return t; };
  for (const s of m.supports) {
    const Q = s.axes ?? I3, free = [0, 1, 2, 3, 4, 5].filter(d => !s.fix[d] && s.spring && s.spring[d] > 0);
    for (let d = 0; d < 6; d++) if (s.fix[d]) fixAlong(s.node, d < 3 ? 0 : 3, row(Q, d % 3), s.disp ? s.disp[d] : 0, `support direction ${DOF[d]} of node ${s.node + 1}`);
    if (free.length) {
      const g = newNode(m.nodes.slice(3 * s.node, 3 * s.node + 3), `ground of the spring support at node ${s.node + 1}`);
      for (let d = 0; d < 6; d++) hold(g, d);
      const tag = `E_SPRING_SUPPORT + ${s.node + 1}`;
      out.supports.push(`ops.element('zeroLength', ${tag}, ${g}, ${s.node + 1}, '-mat', ${free.map(d => uniaxial(num(s.spring![d]))).join(', ')}, '-dir', ${free.map(d => d + 1).join(', ')}, '-orient', ${list(row(Q, 0))}, ${list(row(Q, 1))}, '-doRayleigh', 1)`);
      grounds.push(`${s.node + 1}: ${g}`);
    }
  }
  // Directions without any stiffness (such as the rotations at a node that only bars meet).
  let idle = 0;
  for (let n = 0; n < nn; n++) for (let d = 0; d < 6; d++) if (sys.fixed[6 * n + d] === 2) { idle++; fixAlong(n, d < 3 ? 0 : 3, row(sup.get(n)?.axes ?? I3, d % 3), 0, `no element is stiff in this direction at node ${n + 1}`); }
  if (idle) remark(`${idle} directions that no element stiffens (for example the rotations of nodes that only bars meet) are fixed, as Nodal does.`);

  // ---- members ----
  const cases = m.cases.map(() => ({ lines: [] as string[], warm: [] as string[], thermal: new Map() as EndLoads, ends: new Map() as EndLoads, strain: new Map<number, number>() }));
  const nodeLoad = m.cases.map(() => new Map<number, number[]>());
  const addNode = (lc: number, tag: number, f: number[]) => { const a = nodeLoad[lc].get(tag) ?? [0, 0, 0, 0, 0, 0]; f.forEach((x, i) => { a[i] += x; }); nodeLoad[lc].set(tag, a); };
  const uniform = m.cases.map(() => new Map<number, { w1: number[]; w2: number[] }>());
  const lineSum = (lc: number, e: number, w1: number[], w2: number[]) => { const a = uniform[lc].get(e) ?? { w1: [0, 0, 0], w2: [0, 0, 0] }; for (let i = 0; i < 3; i++) { a.w1[i] += w1[i]; a.w2[i] += w2[i]; } uniform[lc].set(e, a); };
  const axes = m.beams.map(b => { const [a, c] = beamEnds(m, b); return { R: memberAxes(a, c, b.ref, b.angle), L: dist(a, c), a, c }; });
  const toLocal = (R: number[], w: number[]) => [0, 1, 2].map(i => R[3 * i] * w[0] + R[3 * i + 1] * w[1] + R[3 * i + 2] * w[2]);
  const toGlobal = (R: number[], w: number[]) => [0, 1, 2].map(i => R[i] * w[0] + R[3 + i] * w[1] + R[6 + i] * w[2]);
  for (const l of m.loads) {
    if (l.t === 'node') addNode(l.lc, l.node + 1, l.f);
    else if (l.t === 'line') {
      const R = axes[l.el].R;
      if (l.sys === 'local') lineSum(l.lc, l.el, l.w1, l.w2);
      else {
        let f = 1;
        if (l.sys === 'projected') { const d = l.w1.map((x, i) => x + l.w2[i]), s = Math.hypot(...d); if (s > 0) { const c = (R[0] * d[0] + R[1] * d[1] + R[2] * d[2]) / s; f = Math.sqrt(Math.max(0, 1 - c * c)); } }
        lineSum(l.lc, l.el, toLocal(R, l.w1).map(x => f * x), toLocal(R, l.w2).map(x => f * x));
      }
    } else if (l.t === 'gravity') {
      m.beams.forEach((b, e) => { const q = m.materials[b.mat].rho * m.sections[b.sec].A * m.g, w = toLocal(axes[e].R, l.dir.map(x => x * q)); lineSum(l.lc, e, w, w); });
      m.shells.forEach(s => { const q = m.materials[s.mat].rho * s.t * m.g; shellNodalAreas(shellGeometry(s.n.map(i => nodeXYZ(m, i)))).forEach((A, k) => addNode(l.lc, s.n[k] + 1, [q * A * l.dir[0], q * A * l.dir[1], q * A * l.dir[2], 0, 0, 0])); });
    } else if (l.t === 'temp') {
      const b = m.beams[l.el], s = m.sections[b.sec], mt = m.materials[b.mat], c = cases[l.lc];
      if (b.type !== 'beam') { c.strain.set(l.el, (c.strain.get(l.el) ?? 0) - mt.alpha * l.dT); continue; }
      const N = mt.E * s.A * mt.alpha * l.dT, p = s.Iyz ?? 0, My = mt.E * (s.Iy * l.gz + p * l.gy) * mt.alpha, Mz = mt.E * (s.Iz * l.gy + p * l.gz) * mt.alpha, f = c.thermal.get(l.el) ?? new Array<number>(12).fill(0);
      f[0] -= N; f[6] += N; f[4] -= My; f[10] += My; f[5] += Mz; f[11] -= Mz;
      c.thermal.set(l.el, f);
    } else if (l.t === 'pressure') {
      const s = m.shells[l.el], g = shellGeometry(s.n.map(i => nodeXYZ(m, i))), nrm = g.R.slice(6, 9);
      let dir = nrm, f = 1;
      if (l.dir) { const dl = Math.hypot(...l.dir) || 1; dir = l.dir.map(x => x / dl); if (l.projected) f = Math.abs(dir[0] * nrm[0] + dir[1] * nrm[1] + dir[2] * nrm[2]); }
      shellNodalAreas(g).forEach((A, k) => addNode(l.lc, s.n[k] + 1, [...dir.map(x => l.p * f * A * x), 0, 0, 0]));
    }
  }
  const varies = (e: number) => uniform.some(u => { const w = u.get(e); return !!w && w.w1.some((x, i) => x !== w.w2[i]); });
  const GAUSS: [number, number][] = [[0.5 - Math.sqrt(0.15), 5 / 18], [0.5, 8 / 18], [0.5 + Math.sqrt(0.15), 5 / 18]];
  const transf = new Map<string, number>(), transfLines: string[] = [];
  const transfOf = (z: number[]): number => { const k = list(z); let t = transf.get(k); if (!t) { t = transf.size + 1; transf.set(k, t); transfLines.push(`ops.geomTransf('Linear', ${t}, ${k})`); } return t; };
  const memberNodes: [number, number][] = [], memberRows: string[] = [], barStrain: string[] = [];
  const massLines: string[] = [];
  /** Node of a member end: the joint, a node at the end of the rigid offset, and a node behind the releases. */
  const endNode = (b: FEBeam, k: 0 | 1, R: number[]): number => {
    let n = b.n[k] + 1;
    const off = b.off?.[k], p = k ? axes[memberNodes.length].c : axes[memberNodes.length].a;
    if (off && off.some(x => x !== 0)) {
      const t = newNode([p.x, p.y, p.z], `${k ? 'end' : 'start'} of member ${b.id} at its rigid offset`);
      out.ties.push(`ops.rigidLink('beam', ${n}, ${t})`); constrained.add(t); retained.add(n); rows += 6;
      transfer.unshift(`(${t}, ${n}, (${list(off)}))`); n = t;
    }
    const rel = b.type === 'beam' ? b.rel.slice(6 * k, 6 * k + 6) : [];
    if (rel.some(x => x)) {
      const t = newNode([p.x, p.y, p.z], `${k ? 'end' : 'start'} of member ${b.id} behind its releases (${rel.map((r, i) => (r ? DOF[i] : '')).filter(x => x).join(' ')})`);
      const same: number[] = [], eqs: string[] = [];
      for (const o3 of [0, 3]) {
        const keep = [0, 1, 2].filter(i => !rel[o3 + i]);
        if (keep.length === 3) { same.push(o3, o3 + 1, o3 + 2); continue; }
        for (const i of keep) {
          const e = row(R, i), a = alongAxis(e);
          if (a) same.push(o3 + a.g); else eqs.push(equation([...component(t, o3, e, 1), ...component(n, o3, e, -1)]));
        }
      }
      rows += same.length;
      if (same.length) out.ties.push(`ops.equalDOF(${n}, ${t}, ${same.sort((x, y) => x - y).map(d => d + 1).join(', ')})`);
      out.ties.push(...eqs); constrained.add(t); retained.add(n);
      transfer.unshift(`(${t}, ${n}, (0.0, 0.0, 0.0))`); n = t;
    }
    return n;
  };
  m.beams.forEach((b, e) => {
    const { R, L: len, a } = axes[e], s0 = m.sections[b.sec], pr = b.type === 'beam' ? principalSection(s0) : null, s = pr?.sec ?? s0, mt = m.materials[b.mat], z = pr ? row(R, 1).map((y, i) => -pr.s * y + pr.c * row(R, 2)[i]) : row(R, 2), rhoA = mt.rho * s.A;
    // Unsymmetric section: the element stands in its principal axes, and its forces are turned back into y and z.
    const turn = pr ? `(${num(pr.c)}, ${num(pr.s)})` : 'None';
    if (pr) remark(`Members with an unsymmetric section (${note(s0.name)}) stand in their principal axes here; their forces are turned back into the y and z axes of Nodal.`);
    const i = endNode(b, 0, R), j = endNode(b, 1, R), tag = e + 1;
    memberNodes.push([i, j]);
    out.elements.push(`# ${tag}: ${note(b.id)}, ${note(s.name)}, ${note(mt.name)}`);
    if (b.type !== 'beam') {
      const E = num(mt.E), slack = num(mt.E * 1e-9), eps = unilateral ? sys.effPre(e) / (mt.E * s.A) : 0;
      const args = b.type === 'truss' ? E : b.type === 'compression' ? `${slack}, 0.0, ${E}` : `${E}, 0.0, ${slack}`;
      const anyStrain = eps !== 0 || cases.some(c => c.strain.has(e));
      let mtag = String(uniaxial(args));
      if (b.type !== 'truss') { mtag = `(${uniaxial(E)} if modal else @M@)`; remark('In the modal analysis tension- and compression-only members act both ways, as in Nodal.'); }
      const inCases = anyStrain ? `M_BAR + ${tag}` : String(uniaxial(args));
      mtag = mtag.replace('@M@', inCases);
      if (anyStrain) { if (b.type === 'truss') mtag = inCases; barStrain.push(`${tag}: (${matOf.get(args)}, ${num(eps)})`); }
      out.elements.push(`ops.element('Truss', ${tag}, ${i}, ${j}, ${num(s.A)}, ${mtag}${ownMass && rhoA > 0 ? `, '-rho', @MS@${num(rhoA)}, '-cMass', ${consistent ? 1 : 0}` : ''}, '-doRayleigh', 1)`);
      memberRows.push(`${tag}: ('bar', (${tag},), (${list(R)}))`);
      return;
    }
    const t = transfOf(z), G = num(mt.G), E = num(mt.E), I = `${num(s.J)}, ${num(s.Iy)}, ${num(s.Iz)}`;
    const shear = b.shear && (s.Asy > 0 || s.Asz > 0);
    if (shear) {
      const Av = `${num(s.Asy > 0 ? s.Asy : 1e12 * s.A)}, ${num(s.Asz > 0 ? s.Asz : 1e12 * s.A)}`, one = (tg: string, p: number, q: number) => out.elements.push(`ops.element('ElasticTimoshenkoBeam', ${tg}, ${p}, ${q}, ${E}, ${G}, ${num(s.A)}, ${I}, ${Av}, ${t})`);
      if (varies(e)) {
        const inner = GAUSS.map(([x], k) => newNode([0, 1, 2].map(d => [a.x, a.y, a.z][d] + x * len * R[d]), `load point ${k + 1} on member ${b.id}`)), chain = [i, ...inner, j], tags = [0, 1, 2, 3].map(k => `E_PART + ${4 * e + k + 1}`);
        tags.forEach((tg, k) => one(tg, chain[k], chain[k + 1]));
        uniform.forEach((u, lc) => { const w = u.get(e); if (w) GAUSS.forEach(([x, wt], k) => addNode(lc, inner[k], [...toGlobal(R, w.w1.map((q, d) => wt * len * (q + (w.w2[d] - q) * x))), 0, 0, 0])); });
        memberRows.push(`${tag}: ('parts', (${tags[0]}, ${tags[3]}), ${turn})`);
      } else { one(String(tag), i, j); memberRows.push(`${tag}: ('frame', (${tag},), ${turn})`); }
    } else { out.elements.push(`ops.element('elasticBeamColumn', ${tag}, ${i}, ${j}, ${num(s.A)}, ${E}, ${G}, ${I}, ${t})`); memberRows.push(`${tag}: ('frame', (${tag},), ${turn})`); }
    // Distributed mass: Hermite consistent matrix with the polar inertia rho (Iy + Iz) about the axis, or half of it all at each end.
    if (ownMass && rhoA > 0) {
      const Ip = s.Iy + s.Iz;
      if (consistent) massLines.push(`ops.element('elasticBeamColumn', E_MASS + ${tag}, ${i}, ${j}, ${num(s.A)}, ${num(mt.E * 1e-12)}, ${num(mt.G * 1e-12)}, ${num(Ip)}, ${num(s.Iy)}, ${num(s.Iz)}, ${t}, '-mass', @MS@${num(rhoA)}, '-cMass')`);
      else for (const n of [i, j]) { addMass(n, rhoA * len / 2, [0, 0, 0]); axialInertia(n, row(R, 0), mt.rho * Ip * len / 2); }
    }
  });

  // ---- shells, springs, links ----
  const E0 = m.beams.length;
  const sections = new Map<string, number>(), sectionLines: string[] = [];
  m.shells.forEach((s, k) => {
    const mt = m.materials[s.mat], key = `${num(mt.E)}, ${num(mt.nu)}, ${num(s.t)}, ${ownMass && mt.rho > 0 ? `@MS@${num(mt.rho)}` : '0.0'}`;
    let t = sections.get(key); if (!t) { t = sections.size + 1; sections.set(key, t); sectionLines.push(`ops.section('ElasticMembranePlateSection', ${t}, ${key})`); }
    out.elements.push(`ops.element('${s.n.length === 4 ? 'ShellMITC4' : 'ShellDKGT'}', ${E0 + k + 1}, ${s.n.map(n => n + 1).join(', ')}, ${t})  # ${note(s.id)}`);
  });
  if (m.shells.length) {
    remark('Shells: OpenSees and Nodal use different shell elements (membrane part and drilling rotation), so the results agree only as the mesh is refined.');
    if (modes && ownMass) remark('Shell mass: OpenSees lumps it at the nodes, Nodal uses a consistent matrix by default.');
  }
  const springRows: string[] = [], S0 = E0 + m.shells.length;
  (m.springs ?? []).forEach((s, k) => {
    const dirs = [0, 1, 2, 3, 4, 5].filter(d => s.k[d] !== 0), tag = S0 + k + 1;
    if (!dirs.length) return;
    out.elements.push(`ops.element('zeroLength', ${tag}, ${s.n[0] + 1}, ${s.n[1] + 1}, '-mat', ${dirs.map(d => uniaxial(num(s.k[d]))).join(', ')}, '-dir', ${dirs.map(d => d + 1).join(', ')}, '-orient', ${list(s.axes.slice(0, 6))}, '-doRayleigh', 1)  # spring ${note(s.id)}`);
    springRows.push(`${k + 1}: (${tag}, 'force', (${list(s.axes)}))`);
  });
  if ((m.springs ?? []).length) remark('Two-node springs between separate points make OpenSees print "length is greater than the tolerance". This is expected: like Nodal, it then ignores the distance.');
  const K0 = S0 + (m.springs ?? []).length;
  (m.links ?? []).forEach((l, k) => {
    const ks = l.laws.map(initialStiffness), dirs = [0, 1, 2, 3, 4, 5].filter(d => ks[d] !== 0), tag = K0 + k + 1;
    if (l.laws.some(w => w && w.t !== 'linear')) remark('Links: only the elastic stiffness that Nodal uses in linear analyses is written; gaps, hooks and dampers carry nothing there.');
    if (!dirs.length) return;
    out.elements.push(`ops.element('twoNodeLink', ${tag}, ${l.n[0] + 1}, ${l.n[1] + 1}, '-mat', ${dirs.map(d => uniaxial(num(ks[d]))).join(', ')}, '-dir', ${dirs.map(d => d + 1).join(', ')}, '-orient', ${list(l.axes.slice(0, 6))}, '-shearDist', 0.5, 0.5, '-doRayleigh')  # link ${note(l.id)}`);
    springRows.push(`${(m.springs ?? []).length + k + 1}: (${tag}, 'globalForce', (${list(l.axes)}))`);
  });
  if (m.beams.some(b => b.hinge || b.fiber)) remark('Plastic hinges and fiber sections are not written: they act in the nonlinear analyses only.');

  // ---- rigid floors ----
  const floorRowsOut: string[] = [];
  (m.diaphragms ?? []).forEach(d => {
    const X = m.nodes, mz = X[3 * d.master + 2], flat = d.slaves.filter(s => Math.abs(X[3 * s + 2] - mz) < 1e-12), tilted = d.slaves.filter(s => !flat.includes(s)), M = d.master + 1;
    retained.add(M);
    out.floors.push(`# ${note(d.name)}`);
    rows += 3 * flat.length;
    if (flat.length) out.floors.push(`ops.rigidDiaphragm(3, ${M}, ${flat.map(s => s + 1).join(', ')})`);
    for (const s of tilted) {                              // slightly above or below the master: the same three equations written out
      const dx = X[3 * s] - X[3 * d.master], dy = X[3 * s + 1] - X[3 * d.master + 1], S = s + 1;
      out.floors.push(equation([[S, 0, 1], [M, 0, -1], [M, 5, dy]]), equation([[S, 1, 1], [M, 1, -1], [M, 5, -dx]]), equation([[S, 5, 1], [M, 5, -1]]));
    }
    for (const s of d.slaves) constrained.add(s + 1);
    const on = m.supports.some(s => [d.master, ...d.slaves].includes(s.node) && [0, 1, 5].some(k => s.fix[k] || (s.spring?.[k] ?? 0) > 0));
    floorRowsOut.push(`${str(d.name)}: (${M}, (${[d.master, ...d.slaves].map(s => s + 1).join(', ')},), ${on ? 'True' : 'False'})`);
  });

  // ---- masses at nodes ----
  for (const p of m.masses ?? []) addMass(p.node + 1, p.m, p.I);
  const massSource = m.massSource && m.massSource.factors.some(f => f !== 0) ? m.massSource.factors : null;

  // ---- loads ----
  cases.forEach((c, lc) => {
    const eleLoads: string[] = [];
    uniform[lc].forEach((w0, e) => {
      // Loads on a member are given in the axes of its element: the principal axes of an unsymmetric section.
      const pr = m.beams[e].type === 'beam' ? principalSection(m.sections[m.beams[e].sec]) : null, to = (q: number[]) => (pr ? [q[0], pr.c * q[1] + pr.s * q[2], -pr.s * q[1] + pr.c * q[2]] : q), w = { w1: to(w0.w1), w2: to(w0.w2) };
      const b = m.beams[e], len = axes[e].L, same = w.w1.every((x, i) => x === w.w2[i]), tag = e + 1;
      if (b.type !== 'beam') {                             // bars: consistent nodal forces, taken off the end forces again
        const f = c.ends.get(e) ?? new Array<number>(12).fill(0);
        for (let d = 0; d < 3; d++) { f[d] += len * (2 * w.w1[d] + w.w2[d]) / 6; f[6 + d] += len * (w.w1[d] + 2 * w.w2[d]) / 6; }
        c.ends.set(e, f);
      } else if (varies(e) && b.shear && (m.sections[b.sec].Asy > 0 || m.sections[b.sec].Asz > 0)) return;      // already on the inner nodes
      else if (same) eleLoads.push(`ops.eleLoad('-ele', ${tag}, '-type', '-beamUniform', ${num(w.w1[1])}, ${num(w.w1[2])}, ${num(w.w1[0])})`);
      else for (const [x, wt] of GAUSS) { const q = w.w1.map((a, d) => wt * len * (a + (w.w2[d] - a) * x)); eleLoads.push(`ops.eleLoad('-ele', ${tag}, '-type', '-beamPoint', ${num(q[1])}, ${num(q[2])}, ${num(x)}, ${num(q[0])})`); }
    });
    const onNodes = (ends: EndLoads, add: (tag: number, f: number[]) => void) => ends.forEach((f, e) => { const R = axes[e].R; [0, 1].forEach(k => add(memberNodes[e][k], [...toGlobal(R, f.slice(6 * k, 6 * k + 3)), ...toGlobal(R, f.slice(6 * k + 3, 6 * k + 6))])); });
    const write = (loads: Map<number, number[]>, to: string[]) => loads.forEach((f, tag) => { if (f.some(x => x !== 0)) to.push(`ops.load(${tag}, ${list(f)})`); });
    onNodes(c.ends, (tag, f) => addNode(lc, tag, f));
    write(nodeLoad[lc], c.lines);
    const warm = new Map<number, number[]>();
    onNodes(c.thermal, (tag, f) => { const a = warm.get(tag) ?? [0, 0, 0, 0, 0, 0]; warm.set(tag, a.map((x, i) => x + f[i])); });
    write(warm, c.warm);
    c.thermal.forEach((f, e) => { const a = c.ends.get(e); c.ends.set(e, a ? a.map((x, i) => x + f[i]) : f); });
    c.lines.push(...eleLoads);
  });

  // ---- constraint handler ----
  // The Transformation handler takes no chains of constraints, and loses inertia forces when a node that others follow is itself supported.
  const supported = (n: number) => held.has(n) || constrainedBySupport.has(n);
  const lagrange = equations > 0 || [...constrained].some(n => retained.has(n) || supported(n)) || [...retained].some(supported);

  // ---- write the body of build() ----
  put("ops.wipe(); ops.model('basic', '-ndm', 3, '-ndf', 6)");
  put('# nodes: tag = Nodal\'s node number + 1');
  for (let n = 0; n < nn; n++) put(`ops.node(${n + 1}, ${list(m.nodes.slice(3 * n, 3 * n + 3))})`);
  for (const s of out.nodes) put(s);
  if (materials.length) { put('# stiffnesses of bars, springs and links'); materials.forEach(s => put(s)); }
  if (barStrain.length) {
    put('# bars with an initial strain (pretension, temperature)');
    put('for e, (base, eps) in BAR_STRAIN.items():');
    put("ops.uniaxialMaterial('InitStrainMaterial', M_BAR + e, base, eps * (0.0 if hold else 1.0) + strain.get(e, 0.0))", 1);
  }
  if (sectionLines.length) { put('# shell sections: E, nu, thickness, density'); sectionLines.forEach(s => put(s)); }
  if (transfLines.length) { put('# member axes: the vector is the local z axis'); transfLines.forEach(s => put(s)); }
  put('# elements: A, E, G, J, Iy, Iz (elasticBeamColumn); E, G, A, J, Iy, Iz, Avy, Avz (ElasticTimoshenkoBeam)');
  out.elements.forEach(s => put(s));
  if (out.ties.length) { put('# member ends: rigid offsets and releases'); out.ties.forEach(s => put(s)); }
  const groundTags = [...held.keys()].filter(t => t > nn);
  put('if hold:');
  put('# every joint held: used to turn loads into masses', 1);
  put(`for n in range(1, ${nn + 1}): ops.fix(n, 1, 1, 1, 1, 1, 1)`, 1);
  if (groundTags.length) put(`for n in (${groundTags.join(', ')},): ops.fix(n, 1, 1, 1, 1, 1, 1)`, 1);
  put('return', 1);
  put('# supports');
  held.forEach((f, t) => put(`ops.fix(${t}, ${f.map(x => (x ? 1 : 0)).join(', ')})`));
  if (movedDofs.length) { put('if modal:  # in a modal analysis the supports that move in the load cases stay in place'); movedDofs.forEach(([t, d]) => put(`ops.fix(${t}, ${[0, 1, 2, 3, 4, 5].map(k => (k === d ? 1 : 0)).join(', ')})`, 1)); }
  out.supports.forEach(s => put(s));
  if (out.floors.length) { put('# rigid floors'); out.floors.forEach(s => put(s)); }
  put('if modal:');
  if (massLines.length) { put('# distributed mass of the members', 1); massLines.forEach(s => put(s, 1)); }
  inertiaLines.forEach(s => put(s, 1));
  put('for n in set(NODE_MASS) | set(load_mass):', 1);
  put('m, ix, iy, iz = NODE_MASS.get(n, (0.0, 0.0, 0.0, 0.0)); m += load_mass.get(n, 0.0)', 2);
  put(`ops.mass(n, *(${lagrange ? 'MASS_SCALE * ' : ''}x for x in (m, m, m, ix, iy, iz)))`, 2);
  held.forEach(f => { rows += f.filter(x => x).length; }); rows += movedDofs.length;

  const mult = (f: number[]) => `{${f.map((x, i) => (x !== 0 ? `${i + 1}: ${num(x)}` : '')).filter(x => x).join(', ')}}`;
  const sets = [...m.cases.map((n, i) => `(${str(n)}, {${i + 1}: 1.0})`), ...m.combos.map(c => `(${str(c.name)}, ${mult(c.factors)})`)];
  const dict = (name: string, rows: string[]) => (rows.length ? `${name} = {\n${rows.map(r => `    ${r},`).join('\n')}\n}` : `${name} = {}`);
  const endRows = cases.flatMap((c, i) => (c.ends.size ? [`${i + 1}: {${[...c.ends].map(([e, f]) => `${e + 1}: (${list(f)})`).join(', ')}}`] : []));
  const strainRows = cases.flatMap((c, i) => (c.strain.size ? [`${i + 1}: {${[...c.strain].map(([e, s]) => `${e + 1}: ${num(s)}`).join(', ')}}`] : []));
  const supRows = m.supports.map(s => `${s.node + 1}`);
  const warmFns = cases.flatMap((c, i) => (c.warm.length ? [`def temperature_${i + 1}():  # restraint forces of the temperature change in ${note(m.cases[i])}\n${c.warm.map(s => '    ' + s).join('\n')}`] : []));
  const loadFns = cases.map((c, i) => `def loads_${i + 1}():  # ${note(m.cases[i])}\n${(c.lines.length ? c.lines : ['pass']).map(s => '    ' + s).join('\n')}`);
  const eTop = 10 ** Math.ceil(Math.log10(K0 + (m.links ?? []).length + m.supports.length + 5));

  const text = `"""
OpenSeesPy script written by Nodal${o.name ? `: ${note(o.name).replace(/\\/g, '\\\\').replace(/"/g, "'")}` : ''}
Run it with:  pip install openseespy  and  python ${o.output ? note(o.output).replace(/\.json$/, '.py') : 'nodal-opensees.py'}
Units: N, m, kg, s. Global Z is up.

It solves every load case and combination${modes ? ' and the first modes' : ''} and writes ${o.output ?? 'nodal-opensees.json'}:
  disp       node: ux, uy, uz, rx, ry, rz in global axes
  reactions  node: fx, fy, fz, mx, my, mz in global axes, acting on the structure
  members    member: end forces in member axes, start then end (fx, fy, fz, mx, my, mz), acting on the member
  springs    spring or link: force and moment in its own axes (tension positive)
${modes ? `  modes      frequencies in Hz and shapes (largest translation 1)\n` : ''}Numbers start at 1; Nodal's tables start at 0.
${remarks.length ? '\nRemarks\n' + remarks.map(r => `  - ${note(r)}`).join('\n') + '\n' : ''}"""
import json, math${equations ? ', multiprocessing' : ''}
import openseespy.opensees as ops

HANDLER = ('${lagrange ? 'Lagrange' : 'Transformation'}',)
E_PART, E_MASS, E_SPRING_SUPPORT = ${10 * eTop}, ${100 * eTop}, ${200 * eTop}
M_BAR = ${10 ** Math.ceil(Math.log10(mat + 2))}
GRAVITY = ${num(m.g)}${lagrange ? `
# The modal analysis of OpenSees with Lagrange multipliers returns two extra eigenvalues of 1 for every constraint equation.
# The masses are scaled down there, which moves the eigenvalues of the structure far above 1, and the extra ones are skipped.
MASS_SCALE, CONSTRAINT_ROWS = 1e-6, ${rows}` : ''}
JOINTS = ${nn}
# member: kind, first and last element, member axes (rows x, y, z) for bars
${dict('MEMBERS', memberRows)}
${dict('SPRINGS', springRows)}
# node: ground node of its spring support
GROUND = {${grounds.join(', ')}}
SUPPORTED = (${supRows.map(s => s + ', ').join('')})
# forces at member-end nodes go to the joint: (node, joint, arm from the joint to the node)
TRANSFER = [${transfer.join(', ')}]
# rigid floors: master node, all nodes, whether supports hold the floor in its plane
${dict('FLOORS', floorRowsOut)}
# mass and rotational inertia at nodes
${dict('NODE_MASS', [...nodeMass].map(([n, v]) => `${n}: (${list(v)})`))}
# bars: base material and initial strain
${dict('BAR_STRAIN', barStrain)}
# per load case: member end loads that act on the end nodes (temperature; line loads on bars), and strains of bars
${dict('END_LOADS', endRows)}
${dict('STRAIN', strainRows)}
LOAD_SETS = [
${sets.map(s => `    ${s},`).join('\n')}
]


def build(strain={}, modal=False, hold=False, load_mass=()):
    load_mass = dict(load_mass)
${L.join('\n')}


${[...loadFns, ...warmFns].join('\n\n')}


def support_movements():
${(moves.length ? moves : ['pass']).map(s => '    ' + s).join('\n')}


LOADS = {${m.cases.map((_c, i) => `${i + 1}: loads_${i + 1}`).join(', ')}}
TEMPERATURE = {${cases.flatMap((c, i) => (c.warm.length ? [`${i + 1}: temperature_${i + 1}`] : [])).join(', ')}}


def solve(factors, hold=False):
    """Static solution of the factored load cases; movements of supports act in full in every load set."""
    strain = {}
    for c, f in factors.items():
        for e, s in STRAIN.get(c, {}).items() if not hold else (): strain[e] = strain.get(e, 0.0) + f * s
    build(strain, hold=hold)
    ops.timeSeries('Constant', 1)
    for c, f in factors.items():
        ops.pattern('Plain', c, 1, '-fact', f); LOADS[c]()
        if c in TEMPERATURE and not hold: TEMPERATURE[c]()
    if not hold:
        ops.pattern('Plain', len(LOADS) + 1, 1); support_movements()
    ops.constraints(*HANDLER); ops.numberer('RCM'); ops.system('UmfPack')
    ops.test('RelativeNormDispIncr', 1e-9, 100); ops.algorithm(${unilateral ? "'Newton'" : "'Linear'"})
    ops.integrator('LoadControl', 1.0); ops.analysis('Static')
    if ops.analyze(1) != 0: raise RuntimeError('OpenSees found no solution: the structure is not stable or the iteration failed.')
    ops.reactions()


def joint_forces():
    """Element forces minus loads at every joint, with the forces of member-end nodes carried to their joint."""
    r = {n: list(ops.nodeReaction(n)) for n in ops.getNodeTags()}
    for n, j, (x, y, z) in TRANSFER:
        f = r[n]; r[n] = [0.0] * 6
        moment = (f[3] + y * f[2] - z * f[1], f[4] + z * f[0] - x * f[2], f[5] + x * f[1] - y * f[0])
        for i in range(3): r[j][i] += f[i]; r[j][3 + i] += moment[i]
    return r


def results(factors):
    out = {'disp': {}, 'reactions': {}, 'members': {}, 'springs': {}, 'floors': {}}
    for n in range(1, JOINTS + 1): out['disp'][n] = list(ops.nodeDisp(n))
    r = joint_forces()
    for name, (master, nodes, supported) in FLOORS.items():
        # the forces in the plane of a rigid floor: only their sum about the master node is defined
        x0, y0 = ops.nodeCoord(master)[:2]
        out['floors'][name] = [sum(r[n][0] for n in nodes), sum(r[n][1] for n in nodes), sum(r[n][5] + (ops.nodeCoord(n)[0] - x0) * r[n][1] - (ops.nodeCoord(n)[1] - y0) * r[n][0] for n in nodes)]
        for n in nodes: r[n][0] = r[n][1] = r[n][5] = 0.0
    for n in SUPPORTED:
        g = r[GROUND[n]] if n in GROUND else [0.0] * 6
        out['reactions'][n] = [a + b for a, b in zip(r[n], g)]
    for m, (kind, tags, axes) in MEMBERS.items():
        if kind == 'bar':
            N = ops.eleResponse(tags[0], 'axialForce')[0]
            q = [-N, 0.0, 0.0, 0.0, 0.0, 0.0, N, 0.0, 0.0, 0.0, 0.0, 0.0]
        else:
            q = list(ops.eleResponse(tags[0], 'localForce')[:6]) + list(ops.eleResponse(tags[-1], 'localForce')[6:])
            if axes:
                for i in (1, 4, 7, 10): q[i], q[i + 1] = axes[0] * q[i] - axes[1] * q[i + 1], axes[1] * q[i] + axes[0] * q[i + 1]
        for c, f in factors.items():
            for i, x in enumerate(END_LOADS.get(c, {}).get(m, ())): q[i] -= f * x
        out['members'][m] = q
    for s, (tag, response, A) in SPRINGS.items():
        f = ops.eleResponse(tag, response)[6:]
        out['springs'][s] = [sum(A[3 * i + k] * f[o + k] for k in range(3)) for o in (0, 3) for i in range(3)]
    return out


def solve_set(factors):
    solve(factors)
    return results(factors)

${equations ? `
def fresh(task, *args):
    """Run a task in a process of its own, because wipe() of OpenSees 3.8 does not remove equation constraints."""
    with multiprocessing.Pool(1) as pool: return pool.apply(task, args)
` : `
def fresh(task, *args): return task(*args)
`}

def static():
    return {name: fresh(solve_set, factors) for name, factors in LOAD_SETS}

${massSource ? `
def load_masses():
    """Mass source: downward nodal loads of these cases, with every joint held, divided by g."""
    solve(${mult(massSource)}, hold=True)
    r = joint_forces()
    return [(n, r[n][2] / GRAVITY) for n in range(1, JOINTS + 1) if r[n][2] > 0.0]

` : ''}
def solve_modes(count, load_mass):
    build(modal=True, load_mass=load_mass)
    ops.constraints(*HANDLER); ops.numberer('RCM'); ops.system('UmfPack')
${lagrange ? `    size = 6 * len(ops.getNodeTags()) + CONSTRAINT_ROWS
    found = ops.eigen('-fullGenLapack', min(count + 2 * CONSTRAINT_ROWS, size))      # slow for models with many hundreds of nodes
    modes = [(k + 1, v * MASS_SCALE) for k, v in enumerate(found) if 1e3 < v < 1e30][:count]` : `    found = ops.eigen('-fullGenLapack' if len(ops.getNodeTags()) < 250 else '-genBandArpack', count)
    modes = [(k + 1, v) for k, v in enumerate(found) if 0.0 < v < 1e30]`}
    shapes = []
    for k, _ in modes:
        s = [ops.nodeEigenvector(n, k) for n in range(1, JOINTS + 1)]
        big = max((abs(x) for v in s for x in v[:3]), default=0.0) or 1.0
        shapes.append([[x / big for x in v] for v in s])
    return {'frequency': [math.sqrt(v) / (2 * math.pi) for _, v in modes], 'shapes': shapes}


def modal(count=${modes}):
    return fresh(solve_modes, count, ${massSource ? 'fresh(load_masses)' : '()'})


if __name__ == '__main__':
    result = {'cases': static()${modes ? ", 'modes': modal()" : ''}}
    with open(${str(o.output ?? 'nodal-opensees.json')}, 'w') as f: json.dump(result, f, indent=1)
    for name, c in result['cases'].items():
        n, d = max(c['disp'].items(), key=lambda kv: max(map(abs, kv[1][:3])))
        print(f"{name}: largest displacement {max(map(abs, d[:3])):.6g} m at node {n}")
${modes ? "    print('frequencies [Hz]:', ', '.join(f'{f:.6g}' for f in result['modes']['frequency']))\n" : ''}`;
  return text.replaceAll('@MS@', lagrange ? 'MASS_SCALE * ' : '');

  function addMass(tag: number, mass: number, I: number[]) { const a = nodeMass.get(tag) ?? [0, 0, 0, 0]; a[0] += mass; for (let i = 0; i < 3; i++) a[1 + i] += I[i]; nodeMass.set(tag, a); }
  function axialInertia(tag: number, x: number[], J: number) { const a = alongAxis(x); if (a) { const I = [0, 0, 0]; I[a.g] = J; addMass(tag, 0, I); return; }
    // About a skew axis: an extra node whose rotation about X follows the rotation about that axis and carries the inertia.
    const t = ++extra;
    inertiaLines.push(`ops.node(${t}, 0.0, 0.0, 0.0); ops.fix(${t}, 1, 1, 1, 0, 1, 1); ops.mass(${t}, 0.0, 0.0, 0.0, MASS_SCALE * ${num(J)}, 0.0, 0.0)`, equation([...component(tag, 3, x, -1), [t, 3, 1]])); rows += 5;
  }
}
