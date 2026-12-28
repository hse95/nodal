/**
 * Runs the cross-check cases of the nonlinear engine in Nodal and writes the models and results as JSON for
 * nonlinear_opensees.py. Usage: npx tsx scripts/crosscheck/nonlinear_export.mts out-folder [case]
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { v } from '../../src/geom/vec';
import { material, secI, secRect, buildModel, FEModel, FiberSection, LinkLaw } from '../../src/fe/model';
import { beam, beamChain, support, pointLoad, pointMass, link } from '../../src/fe/parts';
import { outlineFibers, rcRect, rectBars, steelLaw, mander } from '../../src/fe/fiber';
import { FESystem } from '../../src/fe/system';
import { runAnalysis } from '../../src/fe/analysis';
import { artificialMotion } from '../../src/components/nonlinear';
import type { NLOptions } from '../../src/fe/nonlinear';
import { loadWasmKernel } from '../../src/fe/wasm';

await loadWasmKernel();
const dir = process.argv[2] ?? '/tmp/nlx', only = process.argv[3] ?? ''; mkdirSync(dir, { recursive: true });
const at = (m: FEModel, x: number, y: number, z: number) => { for (let i = 0; i < m.nodes.length / 3; i++) if (Math.hypot(m.nodes[3 * i] - x, m.nodes[3 * i + 1] - y, m.nodes[3 * i + 2] - z) < 1e-6) return i; throw new Error('no node'); };
function emit(name: string, kind: 'nl-static' | 'nl-history', model: FEModel, nl: NLOptions) {
  if (only && !name.includes(only)) return;
  const r = runAnalysis(model, { kind, nl }), sys = new FESystem(model, undefined, false, true), Md = sys.assembleM(false).diagonal(), mass = Array.from(sys.eq, q => (q >= 0 ? Md[q] : 0));
  writeFileSync(`${dir}/${name}.json`, JSON.stringify({ name, kind, model: { ...model, warnings: [] }, nl, mass, damping: r.history?.damping ?? null, result: { t: r.nl!.t, disp: r.nl!.disp, shear: r.nl!.shear, nodes: r.nl!.nodes, base: r.nl!.base, links: r.nl!.links, energy: r.nl!.energy, stop: r.nl!.stop, seconds: r.nl!.seconds, energyError: r.nl!.energyError, convergence: r.nl!.convergence } }));
  console.log(name, r.nl!.stop, `${r.nl!.seconds.toFixed(1)} s, energy error ${r.nl!.energyError.toExponential(1)}`, r.messages.join(' | ').slice(0, 160));
}
// 1. RC cantilever column, 400 x 400 mm, 10 bars, confined core, 10 % axial load, cyclic.
{
  const b = 0.4, h = 0.4, L = 1.8, c = 0.04, ab = Math.PI * 0.02 ** 2 / 4, fc = 30e6, bars = rectBars(b, h, 0.055, 3, ab, 3, ab, 2, ab);
  const cc = mander(fc, 0.002, 0.1, { shape: 'rect', bc: b - 2 * c, dc: h - 2 * c, s: 0.08, sClear: 0.07, Asx: 3 * 7.85e-5, Asy: 3 * 7.85e-5, fyh: 420e6, rhoCC: 10 * ab / 0.1024, w: new Array(8).fill(0.09) });
  const f = rcRect(b, h, c, bars, { cover: { t: 'concrete', fc, ec0: 0.002, fcu: 0, ecu: 0.006 }, core: { t: 'concrete', fc: cc.fcc, ec0: cc.ecc, fcu: cc.residual, ecu: cc.ecu }, steel: steelLaw(200e9, 420e6, 0.01, true), nz: 10, ny: 2 });
  const fiber: FiberSection = { name: 'RC', ...f, nip: 5 }, mat = material('C30', 27e9, 0.2, 0, fc, 0), els = [{ ...beam(v(), v(0, 0, L), mat, secRect(b, h)), fiber }];
  for (const geometry of ['linear', 'pdelta'] as const) {
    const m = buildModel(els, [support(v(), 'fixed'), support(v(0, 0, L), 'uy rx rz')], [pointLoad(v(0, 0, L), v(0, 0, -480e3), v(), 'G'), pointLoad(v(0, 0, L), v(1000, 0, 0), v(), 'H')]);
    emit(`rc-column-${geometry}`, 'nl-static', m, { geometry, gravity: 'G', pattern: 'H', node: at(m, 0, 0, L), protocol: [0.009, -0.009, 0.018, -0.018, 0.036, -0.036, 0.054, -0.054, 0.072, -0.072, 0], step: 0.0005 });
  }
}
const steel = material('S355', 200e9, 0.3, 7850, 355e6, 0), col = secI(0.3, 0.3, 0.012, 0.02), bm = secI(0.4, 0.2, 0.009, 0.015);
const fib = (s: ReturnType<typeof secI>, law = steelLaw(200e9, 355e6, 0.01, true)): FiberSection => ({ name: s.name, fibers: outlineFibers(s, 8), mats: [law], nip: 5 });
// 2. Steel portal, cyclic, P-Δ.
{
  const H = 4, B = 6, els = [...beamChain(v(), v(0, 0, H), 1, steel, col), ...beamChain(v(B, 0, 0), v(B, 0, H), 1, steel, col)].map(e => ({ ...e, fiber: fib(col) })), g = beamChain(v(0, 0, H), v(B, 0, H), 2, steel, bm).map(e => ({ ...e, fiber: fib(bm) }));
  const m = buildModel([...els, ...g], [support(v(), 'fixed'), support(v(B, 0, 0), 'fixed'), ...[0, B / 2, B].map(x => support(v(x, 0, H), 'uy rx rz'))], [pointLoad(v(0, 0, H), v(0, 0, -300e3), v(), 'G'), pointLoad(v(B, 0, H), v(0, 0, -300e3), v(), 'G'), pointLoad(v(B / 2, 0, H), v(0, 0, -100e3), v(), 'G'), pointLoad(v(0, 0, H), v(1000, 0, 0), v(), 'H')]);
  emit('steel-portal', 'nl-static', m, { geometry: 'pdelta', gravity: 'G', pattern: 'H', node: at(m, 0, 0, H), protocol: [0.05, -0.05, 0.1, -0.1, 0.15, -0.15], step: 0.001 });
}
const motion = (pga: number, seed: number) => artificialMotion(pga, 12, 0.01, 2.5, seed);
/** Two-storey, one-bay plane frame with floor masses. */
function frame2(fiber: boolean, dampers: boolean) {
  const H = 3.5, B = 6, els: any[] = [];
  for (const x of [0, B]) for (const k of [0, 1]) els.push({ ...beam(v(x, 0, k * H), v(x, 0, (k + 1) * H), steel, col, { id: 'col' }), ...(fiber ? { fiber: fib(col) } : {}) });
  for (const k of [1, 2]) els.push({ ...beam(v(0, 0, k * H), v(B, 0, k * H), steel, bm, { id: 'beam' }), ...(fiber ? { fiber: fib(bm) } : {}) });
  for (const x of [0, B]) for (const k of [1, 2]) els.push(pointMass(v(x, 0, k * H), 25e3));
  if (dampers) for (const k of [0, 1]) els.push(link(v(0, 0, k * H), v(B, 0, (k + 1) * H), [{ t: 'damper', k: 1e8, c: 4e5, alpha: 0.5 }], { id: 'Damper' }));
  const g = [0, B].flatMap(x => [1, 2].map(k => pointLoad(v(x, 0, k * H), v(0, 0, -245e3), v(), 'G')));
  const m = buildModel(els, [support(v(), 'fixed'), support(v(B, 0, 0), 'fixed'), ...[0, B].flatMap(x => [1, 2].map(k => support(v(x, 0, k * H), 'uy rx rz')))], g);
  return { m, roof: at(m, 0, 0, 2 * H) };
}
{ const { m, roof } = frame2(true, false); emit('frame-history', 'nl-history', m, { geometry: 'linear', gravity: 'G', ground: [motion(0.8, 3), null, null], damping: 0.03, monitors: [roof], dt: 0.005 }); }
{ const { m, roof } = frame2(true, false); emit('frame-history-pdelta', 'nl-history', m, { geometry: 'pdelta', gravity: 'G', ground: [motion(0.8, 3), null, null], damping: 0, monitors: [roof], dt: 0.005 }); }
{ const { m, roof } = frame2(false, true); emit('frame-dampers', 'nl-history', m, { geometry: 'linear', ground: [motion(0.5, 5), null, null], damping: 0, monitors: [roof], dt: 0.005 }); }
// 5. Rigid block on one biaxial bearing: along a line at 45 degrees, and under two different motions.
for (const [name, a, b] of [['isolator-line', motion(0.4, 7), motion(0.4, 7)], ['isolator-orbit', motion(0.4, 7), motion(0.4, 8)]] as const) {
  const k = 1e7, bw: LinkLaw = { t: 'boucwen', k, fy: 5e4, r: 0.1, exp: 2 }, m = buildModel([link(v(), v(0, 0, 0.3), [{ t: 'linear', k: 1e9, c: 0 }, bw, bw], { id: 'Isolator' }), pointMass(v(0, 0, 0.3), 1e5)], [support(v(), 'fixed'), support(v(0, 0, 0.3), 'rx ry rz')], []);
  emit(name, 'nl-history', m, { geometry: 'linear', ground: [a, b, null], damping: 0, monitors: [at(m, 0, 0, 0.3)], dt: 0.005 });
}
