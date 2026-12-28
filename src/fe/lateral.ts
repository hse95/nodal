/**
 * Horizontal forces and torsional moments on the levels of a building, put on the nodes: on a rigid floor as a force and a
 * moment at its master node (every statically equivalent choice gives the same result there), else shared by the nodes.
 */
import { FEModel, FEDiaphragm, LoadPart, nodeXYZ } from './model';
import { ModelError } from './system';
import { pointLoad } from './parts';
import { v } from '../geom/vec';
import { planBox } from './mass';
import type { LevelMass } from './story';

export interface FloorLoad { /** Force [N] through the point (x, y). */ Fx: number; Fy: number; x: number; y: number; /** Extra moment about Z [N·m]. */ Mz: number }
const part = (m: FEModel, n: number, fx: number, fy: number, mz: number, lc: string, pattern: string): LoadPart => ({ ...pointLoad(nodeXYZ(m, n), v(fx, fy, 0), v(0, 0, mz), lc), pattern } as LoadPart);
const levelText = (m: FEModel, n: number) => `The level at ${+m.nodes[3 * n + 2].toFixed(3)} m`;

/** Load on a rigid floor. */
export function onFloor(m: FEModel, d: FEDiaphragm, q: FloorLoad, lc: string, pattern: string): LoadPart {
  const n = d.master, dx = q.x - m.nodes[3 * n], dy = q.y - m.nodes[3 * n + 1];
  return part(m, n, q.Fx, q.Fy, q.Mz + dx * q.Fy - dy * q.Fx, lc, pattern);
}
/**
 * Load shared by nodes that no rigid floor connects, in proportion to the weights w. The moment about the center of the weights
 * becomes forces w r around it. The forces have the given resultant exactly.
 */
export function onNodes(m: FEModel, nodes: number[], w: number[], q: FloorLoad, lc: string, pattern: string): LoadPart[] {
  const W = w.reduce((a, x) => a + x, 0), X = (n: number) => m.nodes[3 * n], Y = (n: number) => m.nodes[3 * n + 1];
  if (!(W > 0)) throw new ModelError(`${levelText(m, nodes[0])} has no mass at its nodes, so its force cannot be shared. Add a Rigid Diaphragm or mass at that level.`);
  const cx = nodes.reduce((a, n, i) => a + w[i] * X(n), 0) / W, cy = nodes.reduce((a, n, i) => a + w[i] * Y(n), 0) / W, J = nodes.reduce((a, n, i) => a + w[i] * ((X(n) - cx) ** 2 + (Y(n) - cy) ** 2), 0);
  const Mz = q.Mz + (q.x - cx) * q.Fy - (q.y - cy) * q.Fx, b = planBox(m, nodes), size = Math.max(b.x1 - b.x0, b.y1 - b.y0, 1e-3), turn = Math.abs(Mz) > 1e-9 * (Math.abs(q.Fx) + Math.abs(q.Fy)) * size;
  if (turn && !(J > 1e-12 * W * size * size)) throw new ModelError(`${levelText(m, nodes[0])} cannot take a torsional moment, because its nodes with mass are all at one point in plan. Set the eccentricity to 0 or add a Rigid Diaphragm.`);
  const a = turn ? Mz / J : 0;
  return nodes.map((n, i) => part(m, n, w[i] * (q.Fx / W - a * (Y(n) - cy)), w[i] * (q.Fy / W + a * (X(n) - cx)), 0, lc, pattern)).filter(l => l.kind === 'point' && (l.f.x !== 0 || l.f.y !== 0));
}

/**
 * Seismic forces F[i] [N] on the levels in direction dir (0 = X, 1 = Y), through the centers of mass, with the accidental torsion
 * F × ecc × (plan size across the force) × Ax. A level with several separate floors, or with nodes outside its floor, shares its
 * force by mass, and each part has its own center and its own accidental torsion.
 */
export function seismicFloorLoads(m: FEModel, levels: LevelMass[], mass: ArrayLike<number>, F: number[], dir: 0 | 1, ecc: number, Ax: number, lc: string, pattern: string): LoadPart[] {
  const out: LoadPart[] = [];
  levels.forEach((l, i) => {
    if (F[i] === 0) return;
    const on = new Set(l.nodes), floors = (m.diaphragms ?? []).filter(d => on.has(d.master)), tied = new Set(floors.flatMap(d => [d.master, ...d.slaves]));
    const groups = [...floors.map(d => ({ d: d as FEDiaphragm | null, nodes: [d.master, ...d.slaves] })), { d: null, nodes: l.nodes.filter(n => !tied.has(n)) }].map(g => ({ ...g, M: g.nodes.reduce((a, n) => a + mass[n], 0) })).filter(g => g.nodes.length && (g.d ? g.M > 0 || floors.length === 1 : g.M > 0));
    if (!groups.length) throw new ModelError(`${levelText(m, l.nodes[0])} has no mass at its nodes, so its force cannot be shared. Add a Rigid Diaphragm or mass at that level.`);
    const total = groups.reduce((a, g) => a + g.M, 0);
    for (const g of groups) {
      const f = groups.length === 1 ? F[i] : F[i] * g.M / total, b = planBox(m, g.nodes), mean = (k: number) => g.nodes.reduce((a, n) => a + mass[n] * m.nodes[3 * n + k], 0) / g.M;
      const x = groups.length === 1 ? l.x : mean(0), y = groups.length === 1 ? l.y : mean(1);
      // A positive eccentricity moves the force towards +X or +Y: the moment about Z is −F ey for a force along X and F ex along Y.
      const e = ecc * Ax * (dir === 0 ? b.y1 - b.y0 : b.x1 - b.x0), q: FloorLoad = { Fx: dir === 0 ? f : 0, Fy: dir === 1 ? f : 0, x, y, Mz: dir === 0 ? -f * e : f * e };
      if (g.d) out.push(onFloor(m, g.d, q, lc, pattern)); else out.push(...onNodes(m, g.nodes, g.nodes.map(n => mass[n]), q, lc, pattern));
    }
  });
  return out;
}

/** Wind force on one level through (x, y), with a torsional moment. Without a rigid floor the nodes share it by the width between them across the wind. */
export function windFloorLoads(m: FEModel, nodes: number[], q: FloorLoad, lc: string, pattern: string): LoadPart[] {
  const on = new Set(nodes), floors = (m.diaphragms ?? []).filter(d => on.has(d.master));
  if (floors.length > 1) throw new ModelError(`${levelText(m, nodes[0])} has ${floors.length} separate rigid floors. Wind on several floors at one level cannot be shared automatically: use one model per building part, or give the loads as point loads.`);
  if (floors.length) return [onFloor(m, floors[0], q, lc, pattern)];
  const share = (f: 'Fx' | 'Fy'): LoadPart[] => {
    const k = f === 'Fx' ? 1 : 0, c = nodes.map(n => m.nodes[3 * n + k]), lines = [...new Set(c.map(x => Math.round(x * 1e3) / 1e3))].sort((a, b) => a - b), last = lines.length - 1;
    const w = c.map(x => { const j = lines.findIndex(q => Math.abs(q - x) < 1.01e-3), width = last > 0 ? ((j > 0 ? lines[j] - lines[j - 1] : 0) + (j < last ? lines[j + 1] - lines[j] : 0)) / 2 : 1; return width / c.filter(y => Math.abs(y - lines[j]) < 1.01e-3).length; });
    return onNodes(m, nodes, w, { ...q, Fx: f === 'Fx' ? q.Fx : 0, Fy: f === 'Fy' ? q.Fy : 0, Mz: f === 'Fx' || q.Fx === 0 ? q.Mz : 0 }, lc, pattern);
  };
  return [...(q.Fx !== 0 ? share('Fx') : []), ...(q.Fy !== 0 ? share('Fy') : [])];
}
