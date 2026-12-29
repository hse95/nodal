/**
 * Shells: Nodal (incompatible-mode membrane, MITC4 plate; CST and DKT triangle) and OpenSees (ShellMITC4, ShellDKGT) use
 * different elements, so single meshes differ. Here the same structures are solved on three meshes in both programs and
 * the values extrapolated to zero element size are compared (assuming an error proportional to the square of the size).
 *   npx tsx scripts/crosscheck/shells.ts [python]
 */
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { V3, v } from '../../src/geom/vec';
import { material, buildModel, secRect, ElementPart, SupportPart, LoadPart } from '../../src/fe/model';
import { shell, support, pressureLoad, gravityLoad, pointLoad, beam } from '../../src/fe/parts';
import { solveStatic } from '../../src/fe/analysis';
import { openSeesScript } from '../../src/io/opensees';
import { runBatch, Job } from './opensees';

const mat = material('Concrete', 30e9, 0.2, 2400, 30e6, 1e-5), MESHES = [8, 16, 32];
interface Case { name: string; order: number; build: (n: number) => { els: ElementPart[]; sups: SupportPart[]; loads: LoadPart[]; at: V3; dof: number } }
/** Grid of quads or (tri) triangles over a surface p(s, t), 0 <= s, t <= 1. */
const grid = (n: number, m: number, p: (s: number, t: number) => V3, t: number, tri = false): ElementPart[] => {
  const out: ElementPart[] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { const q = [p(i / n, j / m), p((i + 1) / n, j / m), p((i + 1) / n, (j + 1) / m), p(i / n, (j + 1) / m)]; if (tri) out.push(shell([q[0], q[1], q[2]], mat, t), shell([q[0], q[2], q[3]], mat, t)); else out.push(shell(q, mat, t)); }
  return out;
};
const edge = (n: number, p: (k: number) => V3, fix: string) => Array.from({ length: n + 1 }, (_, k) => support(p(k / n), fix));
const cases: Case[] = [
  ...[false, true].map((tri): Case => ({ name: `simply supported plate 6 x 4 x 0.2 m, pressure${tri ? ', triangles' : ''}`, order: 2, build: n => ({ els: grid(n, n, (s, t) => v(6 * s, 4 * t, 0), 0.2, tri), sups: [...edge(n, k => v(6 * k, 0, 0), 'ux uy uz ry'), ...edge(n, k => v(6 * k, 4, 0), 'ux uy uz ry'), ...edge(n, k => v(0, 4 * k, 0), 'ux uy uz rx'), ...edge(n, k => v(6, 4 * k, 0), 'ux uy uz rx')], loads: [pressureLoad(-5000)], at: v(3, 2, 0), dof: 2 }) })),
  { name: 'cantilever wall 3 x 6 x 0.2 m, horizontal pressure in its plane at the top', order: 2, build: n => ({ els: grid(n, 2 * n, (s, t) => v(3 * s, 0, 6 * t), 0.2), sups: edge(n, k => v(3 * k, 0, 0), 'fixed'), loads: Array.from({ length: n + 1 }, (_, k) => pointLoad(v(3 * k / n, 0, 6), v(1e5 * (k && k < n ? 1 : 0.5) / n, 0, 0))), at: v(1.5, 0, 6), dof: 0 }) },
  { name: 'cylindrical roof, radius 25, half angle 40 degrees, length 50, on end diaphragms, self-weight', order: 2, build: n => ({ els: grid(n, n, (s, t) => { const a = (2 * s - 1) * 40 * Math.PI / 180; return v(25 * Math.sin(a), 50 * t, 25 * Math.cos(a)); }, 0.25), sups: [0, 1].flatMap(y => edge(n, k => { const a = (2 * k - 1) * 40 * Math.PI / 180; return v(25 * Math.sin(a), 50 * y, 25 * Math.cos(a)); }, y ? 'ux uz' : 'ux uy uz')), loads: [gravityLoad()], at: v(25 * Math.sin(40 * Math.PI / 180), 25, 25 * Math.cos(40 * Math.PI / 180)), dof: 2 }) },
  { name: 'floor slab 6 x 6 x 0.15 m on four corner columns with edge beams, pressure', order: 2, build: n => {
    const P = (s: number, t: number) => v(6 * s, 6 * t, 3), els = grid(n, n, P, 0.15), b = secRect(0.3, 0.5), c = secRect(0.3, 0.3);
    for (let k = 0; k < n; k++) for (const e of [0, 1]) els.push(beam(P(k / n, e), P((k + 1) / n, e), mat, b, { id: 'B' }), beam(P(e, k / n), P(e, (k + 1) / n), mat, b, { id: 'B' }));
    const corners = [[0, 0], [1, 0], [0, 1], [1, 1]]; for (const [x, y] of corners) els.push(beam(v(6 * x, 6 * y, 0), P(x, y), mat, c, { id: 'C' }));
    return { els, sups: corners.map(([x, y]) => support(v(6 * x, 6 * y, 0), 'fixed')), loads: [pressureLoad(5000, { dir: v(0, 0, -1) })], at: P(0.5, 0.5), dof: 2 };
  } },
];
const jobs: Job[] = [], nodal: number[][] = [];
cases.forEach((c, i) => { nodal.push(MESHES.map((n, k) => {
  const q = c.build(n), m = buildModel(q.els, q.sups, q.loads, 1e-6), r = solveStatic(m).cases[0];
  let node = 0, bd = Infinity; for (let a = 0; a < m.nodes.length / 3; a++) { const d = Math.hypot(m.nodes[3 * a] - q.at.x, m.nodes[3 * a + 1] - q.at.y, m.nodes[3 * a + 2] - q.at.z); if (d < bd) { bd = d; node = a; } }
  jobs.push({ seed: 10 * i + k, script: openSeesScript(m, { modes: 0 }), static: false, modal: false, condition: false, extra: { solution: { nodes: [node + 1] } } });
  return r.u[6 * node + q.dof];
})); });
const ops = runBatch(jobs, process.argv[2]), rich = (a: number[], p: number) => a[2] + (a[2] - a[1]) / (2 ** p - 1);
const out = cases.map((c, i) => {
  const o = MESHES.map((_, k) => { const r = ops.get(10 * i + k) as unknown as { error?: string; solution?: number[][] }; if (!r.solution) throw new Error(`${c.name}: ${r.error}`); return r.solution[0][c.build(2).dof]; }), a = rich(nodal[i], c.order), b = rich(o, c.order);
  return { structure: c.name, meshes: MESHES, nodal: nodal[i], opensees: o, finestDifference: Number((nodal[i][2] / o[2] - 1).toExponential(2)), extrapolated: [a, b], difference: Number((a / b - 1).toExponential(2)) };
});
console.log(JSON.stringify(out, null, 1));
if (!process.env.DRY) writeFileSync(join(dirname(fileURLToPath(import.meta.url)), 'results', 'shells.json'), JSON.stringify(out, null, 1) + '\n');
