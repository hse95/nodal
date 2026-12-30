/**
 * Physical members of a model, for design: the pieces of a subdivided member are one member, and pieces that meet end to
 * end in one line, with nothing else at the joint, are one member too. Internal forces are read along the whole member.
 */
import { FEModel, nodeXYZ, memberAxes, beamEnds } from '../fe/model';
import type { CaseResult } from '../fe/system';
import { kinOf, forceReader, ForceReader } from '../fe/post';
import { V3, add, mul, sub, dot, unit, v } from '../geom/vec';

export interface PhysicalMember {
  /** Element ID and running number (from 1) in the order of the model. */
  id: string; no: number;
  /** Elements in order along the member, whether each runs backwards, and the signs of its local z and y against those of the member. */
  els: { e: number; flip: boolean; sz: number; sy: number }[];
  /** Length [m], distance of the start of each element, and nodes from start to end. */
  L: number; at: number[]; nodes: number[];
  /** Distances of inner nodes where other elements or supports are connected. */
  joints: number[];
  /** True where nothing else is connected to the end of the member (tip of a cantilever). */
  free: [boolean, boolean];
  type: string; sec: number; mat: number;
  /** Length of the line of members through this one [m]: it runs on where two members meet at up to 45° and nothing else is connected (another ID or shape, a hinge, a chord of a curve). Such a joint braces nothing. Equal to L when the member stands alone. */
  run: number;
  /** True when a member goes on straight past an end where other members are connected too, so that this joint is taken as a brace. */
  past: boolean;
}
const COL = 1 - 1e-8;
export function physicalMembers(m: FEModel): PhysicalMember[] {
  const nb = m.beams.length, touch = new Map<number, number[]>(), held = new Set<number>(m.supports.map(s => s.node)), put = (n: number, e: number) => { const l = touch.get(n); if (l) l.push(e); else touch.set(n, [e]); };
  m.beams.forEach((b, e) => b.n.forEach(n => put(n, e)));
  for (const list of [m.shells, m.springs ?? [], m.links ?? [], m.solids ?? []]) for (const x of list) for (const n of x.n) held.add(n);
  const axis = m.beams.map(b => { const [a, c] = beamEnds(m, b); return unit(sub(c, a)); }), frame = m.beams.map(b => { const [a, c] = beamEnds(m, b); return memberAxes(a, c, b.ref, b.angle); });
  /** The element that continues e past its node n: the next piece of a subdivided member, or the only other element there if it runs on in line. */
  const next = (e: number, n: number): number => {
    const b = m.beams[e], l = touch.get(n)!, q = l.filter(o => o !== e && m.beams[o].id === b.id && m.beams[o].type === b.type && m.beams[o].sec === b.sec && m.beams[o].mat === b.mat && Math.abs(dot(axis[o], axis[e])) > COL);
    const chain = q.find(o => { const c = m.beams[o]; return b.cn && c.cn === b.cn && ((c.part === b.part + 1 && c.ci === b.ci! + 1 && b.n[1] === n) || (c.part === b.part - 1 && c.ci === b.ci! - 1 && b.n[0] === n)); });
    if (chain !== undefined) return chain;
    if (b.type !== 'beam' || l.length !== 2 || held.has(n) || q.length !== 1) return -1;
    const o = q[0], ends = [e, o].map(i => (m.beams[i].n[0] === n ? 0 : 6)), hinged = [e, o].some((i, k) => m.beams[i].rel.slice(ends[k], ends[k] + 6).some(Boolean));
    // Local axes must be parallel, and the two elements must not lie on top of each other.
    const out = (i: number) => mul(axis[i], m.beams[i].n[0] === n ? 1 : -1), Z = (i: number) => v(frame[i][6], frame[i][7], frame[i][8]);
    return !hinged && dot(out(e), out(o)) < 0 && Math.abs(dot(Z(e), Z(o))) > COL ? o : -1;
  };
  const used = new Uint8Array(nb), list: PhysicalMember[] = [];
  for (let s = 0; s < nb; s++) {
    if (used[s]) continue;
    // Back to the first element, then forward.
    let e = s, n = m.beams[s].n[0]; const seen = new Set([s]);
    for (;;) { const o = next(e, n); if (o < 0 || seen.has(o)) break; seen.add(o); n = m.beams[o].n[m.beams[o].n[0] === n ? 1 : 0]; e = o; }
    const els: PhysicalMember['els'] = [], at: number[] = [], nodes = [n]; let L = 0;
    const d0 = axis[e], back = m.beams[e].n[0] !== n, x0 = back ? mul(d0, -1) : d0, f0 = frame[e], z0 = v(f0[6], f0[7], f0[8]), y0 = v(f0[3], f0[4], f0[5]);
    while (e >= 0 && !used[e]) {
      used[e] = 1; const f = frame[e];
      els.push({ e, flip: dot(axis[e], x0) < 0, sz: Math.sign(dot(v(f[6], f[7], f[8]), z0)) || 1, sy: Math.sign(dot(v(f[3], f[4], f[5]), y0)) || 1 });
      at.push(L); L += kinOf(m, e).L; n = m.beams[e].n[m.beams[e].n[0] === n ? 1 : 0]; nodes.push(n); e = next(e, n);
    }
    const mine = new Set(els.map(x => x.e)), other = (q: number) => held.has(q) || touch.get(q)!.some(o => !mine.has(o)), b = m.beams[els[0].e];
    list.push({ id: b.id, no: list.length + 1, els, L, at, nodes, joints: at.slice(1).filter((_, i) => other(nodes[i + 1])), free: [!other(nodes[0]), !other(nodes[nodes.length - 1])], type: b.type, sec: b.sec, mat: b.mat, run: L, past: false });
  }
  // Lines of members: group the members that meet at a joint where nothing else is connected.
  const owner = new Int32Array(nb), group = list.map((_, i) => i), find = (i: number): number => (group[i] === i ? i : (group[i] = find(group[i]))); list.forEach((p, i) => p.els.forEach(q => { owner[q.e] = i; }));
  list.forEach((p, i) => { for (const n of [p.nodes[0], p.nodes[p.nodes.length - 1]]) {
    const l = touch.get(n)!, e = l.find(o => owner[o] === i)!, out = (o: number) => mul(axis[o], m.beams[o].n[0] === n ? 1 : -1);
    for (const o of l) { if (owner[o] === i || held.has(n) || p.type !== 'beam' || m.beams[o].type !== 'beam') continue; const c = dot(out(e), out(o)); if (l.length === 2) { if (c < -Math.SQRT1_2) group[find(i)] = find(owner[o]); } else if (c < -COL) p.past = true; }
  } });
  const sum = new Float64Array(list.length); list.forEach((p, i) => { sum[find(i)] += p.L; }); list.forEach((p, i) => { p.run = sum[find(i)]; });
  return list;
}
/** Point on the member axis at distance x from its start. */
export function memberPoint(m: FEModel, p: PhysicalMember, x: number): V3 { const a = nodeXYZ(m, p.nodes[0]), b = nodeXYZ(m, p.nodes[p.nodes.length - 1]), t = p.L > 0 ? x / p.L : 0; return add(mul(a, 1 - t), mul(b, t)); }

/** One reader for each element of a finished case: the checks read each element at hundreds of points. */
const readers = new WeakMap<FEModel, WeakMap<CaseResult, ForceReader[]>>();
function readerOf(m: FEModel, c: CaseResult, e: number): ForceReader {
  let byCase = readers.get(m); if (!byCase) readers.set(m, byCase = new WeakMap());
  let list = byCase.get(c); if (!list) byCase.set(c, list = []);
  return (list[e] ??= forceReader(m, c, e));
}
/** Internal forces [N, Vy, Vz, T, My, Mz] of the member at distance x, in the axes of its first element. `after` picks the element after a node. */
export function forcesAt(m: FEModel, c: CaseResult, p: PhysicalMember, x: number, after = false, shearOnly = false): number[] {
  let i = p.els.length - 1; while (i > 0 && (after ? x < p.at[i] - 1e-9 * p.L : x <= p.at[i] + 1e-9 * p.L)) i--;
  const { e, flip, sz, sy } = p.els[i], L = kinOf(m, e).L, s = Math.min(L, Math.max(0, x - p.at[i])), r = readerOf(m, c, e), at = flip ? L - s : s, f = shearOnly ? r.first(at) : r(at), sx = flip ? -1 : 1;
  // Moments follow the side in compression, so their signs go with the z and y axes; shears and torque also with the direction.
  return [f[0], f[1] * sy * sx, f[2] * sz * sx, f[3], f[4] * sz, f[5] * sy];
}
export interface Station { x: number; f: number[] }
/**
 * Stations for design in one load case: at least `n` intervals per member, both sides of every node, and the points where a
 * shear force passes through zero, which are the places of largest moment.
 */
export function stations(m: FEModel, c: CaseResult, p: PhysicalMember, n = 20): Station[] {
  const out: Station[] = [], per = Math.max(2, Math.ceil(n / p.els.length));
  p.els.forEach(({ e }, i) => {
    const L = kinOf(m, e).L, a = p.at[i], row: Station[] = [];
    for (let k = 0; k <= per; k++) row.push({ x: a + L * k / per, f: forcesAt(m, c, p, a + L * k / per, k === 0) });
    for (let k = 0; k < per; k++) for (const q of [1, 2]) {
      const u = row[k].f[q], w = row[k + 1].f[q]; if (u * w >= 0) continue;
      let lo = row[k].x, hi = row[k + 1].x; for (let it = 0; it < 40; it++) { const mid = (lo + hi) / 2; if (forcesAt(m, c, p, mid, false, true)[q] * u > 0) lo = mid; else hi = mid; }
      out.push({ x: (lo + hi) / 2, f: forcesAt(m, c, p, (lo + hi) / 2) });
    }
    out.push(...row);
  });
  return out.sort((a, b) => a.x - b.x);
}
/** Cb of Equation F1-1 for the moments of a segment: Mmax over the whole segment and the values at its quarter points. */
export function cbFactor(Mmax: number, MA: number, MB: number, MC: number): number { const [m, a, b, c] = [Mmax, MA, MB, MC].map(Math.abs); return m > 0 ? 12.5 * m / (2.5 * m + 3 * a + 4 * b + 3 * c) : 1; }
