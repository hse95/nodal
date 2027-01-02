/**
 * The calculation report: what was modeled, what loads it carries, what the analysis gave and how the code checks
 * come about, as a PDF. It is written from the project and the results on the canvas; nothing is analyzed again.
 * Drawings are vector lines made here, not pictures of the screen, so they stay sharp in print.
 */
import type { ProjectFile, NodeData, TableValue, CalcSheet } from '../core/types';
import type { DataTree } from '../core/tree';
import { registry } from '../core/graph';
import { Pdf, RGB, textWidth, withMath } from './pdf';
import { unitSystem, UnitSystem } from '../fe/units';
import { FEModel, FESupport, nodeXYZ, nodeCount, beamEnds, memberAxes } from '../fe/model';
import type { FEResult, CaseResult } from '../fe/system';
import * as post from '../fe/post';
import { floorOutlines } from '../fe/mass';
import { outerFacesOf, faceCorners, solidElementValue, SolidQuantity } from '../fe/solid';
import { resultTable } from '../components/structure';
import { n4 } from '../design/calc';
import type { RCSection } from '../design/section';
import { Figure, INKS } from '../design/figure';
import { V3, v, add, mul, unit, len, dist } from '../geom/vec';

export interface ReportOptions {
  title: string; by?: string; notes?: string; date: string; version: string; paper: 'A4' | 'Letter';
  /** IDs of the analysis components to report (all when missing). */
  include?: string[];
  /** Add a table with the end forces of every member. */
  members?: boolean;
}
export interface ReportSource { project: ProjectFile; outputs: (id: string) => DataTree[]; status?: (id: string) => { state: string; messages: string[] } }
export interface ReportItem { id: string; name: string; result: FEResult }

const INK: RGB = [0.12, 0.14, 0.18], MUTED: RGB = [0.4, 0.43, 0.48], LINE: RGB = [0.25, 0.3, 0.38], POS: RGB = [0.16, 0.42, 0.78], NEG: RGB = [0.8, 0.25, 0.2], POSF: RGB = [0.8, 0.88, 0.97], NEGF: RGB = [0.98, 0.85, 0.83], GOOD: RGB = [0.1, 0.45, 0.2], BAD: RGB = [0.72, 0.15, 0.12], SHELL: RGB = [0.93, 0.94, 0.96];
const SOLID_TEX: Partial<Record<SolidQuantity, string>> = { sxx: '$\\sigma_x$', syy: '$\\sigma_y$', szz: '$\\sigma_z$', sxy: '$\\tau_{xy}$', syz: '$\\tau_{yz}$', szx: '$\\tau_{zx}$', vonMises: 'von Mises stress' };
const KIND: Record<FEResult['kind'], string> = { static: 'Linear static analysis', 'second-order': 'Second-order analysis', buckling: 'Linear buckling analysis', modal: 'Modal analysis', nonlinear: 'Nonlinear analysis (large displacements)', pushover: 'Pushover analysis', spectrum: 'Response spectrum analysis', history: 'Linear time history analysis', staged: 'Staged construction analysis' };
const FORCES = ['N', 'Vy', 'Vz', 'T', 'My', 'Mz'], FORCE_TEX = ['$N$', '$V_y$', '$V_z$', '$T$', '$M_y$', '$M_z$'];
const items = (t?: DataTree): any[] => (t ? t.allItems() : []);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const DOF = ['ux', 'uy', 'uz', 'rx', 'ry', 'rz'];

/** Analysis results on the canvas, one per component that makes one (not the components that only pass them on). */
export function reportItems(s: ReportSource): ReportItem[] {
  const out: ReportItem[] = [];
  for (const n of s.project.graph.nodes) {
    if (n.enabled === false) continue;
    const def = registry.get(n.type), i = def?.outputs.findIndex(p => p.type === 'result') ?? -1;
    if (!def || i < 0) continue;
    items(s.outputs(n.id)[i]).forEach((r: FEResult, k, all) => { if (r?.k === 'result') out.push({ id: n.id, name: (n.label || def.name) + (all.length > 1 ? ` ${k + 1}` : ''), result: r }); });
  }
  return out;
}
/** Components outside the code checks whose table carries a written-out calculation. */
const CALCULATIONS = new Set(['fe.load.seismic', 'fe.load.wind', 'fe.story', 'fe.composite', 'fe.stab.member', 'fe.stab.result', 'fe.stab.section']);
/** Calculations for one cross-section: their result is a strength or a stress, with a ratio only when a demand is given. */
const ofSection = (n: NodeData): boolean => n.type.startsWith('fe.rc.') || n.type === 'fe.composite';
interface Named<T> { node: NodeData; name: string; value: T }
export function reportChecks(s: ReportSource): Named<TableValue & { calc: CalcSheet }>[] {
  return s.project.graph.nodes.filter(n => (/^(fe\.(check|design|rc)|conn|found)\./.test(n.type) || CALCULATIONS.has(n.type)) && n.enabled !== false).flatMap(node => s.outputs(node.id).flatMap(items).filter(t => t?.k === 'table' && t.calc).map((value, i, all) => ({ node, name: (node.label || registry.get(node.type)!.name) + (node.type.startsWith('fe.design.') || node.type === 'found.supports' ? `: ${node.type === 'found.supports' ? String(value.title).split(',')[0] : value.title}` : all.length > 1 ? ` ${i + 1}` : ''), value })));
}
/** Tables of all members from the design components. */
export function reportDesigns(s: ReportSource): Named<TableValue>[] {
  return s.project.graph.nodes.filter(n => n.type.startsWith('fe.design.') && n.enabled !== false).flatMap(node => s.outputs(node.id).flatMap(items).filter(t => t?.k === 'table' && t.design).map(value => ({ node, name: node.label || registry.get(node.type)!.name, value })));
}
interface Influence { s: number[]; y: number[]; info: string[]; title: string }
export function reportInfluence(s: ReportSource): Named<Influence>[] {
  return s.project.graph.nodes.filter(n => n.type === 'fe.influence' && n.enabled !== false).flatMap(node => { const o = s.outputs(node.id), y = o[1]; return y ? y.branches.map((_b, i) => ({ node, name: node.label || 'Influence Line', value: { s: o[0].branches[i]?.items as number[] ?? [], y: y.branches[i].items as number[], info: (o[10]?.branches[i]?.items ?? []) as string[], title: String(o[10]?.branches[i]?.items[0] ?? 'Influence line') } })).filter(x => x.value.y.length > 1) : []; });
}

// ---- drawing ------------------------------------------------------------------------------------------------
interface View { p: (q: V3) => [number, number]; h: number; k: number; plane: string }
/** Fits a model into a box at (x, y = bottom) of width w: front or side view for a model in an upright plane, else a view from the front right (also for a floor, whose deflection and moments cannot be seen from above). */
function viewOf(m: FEModel, x: number, w: number, hMax: number, pad: number): (yTop: number) => View {
  const pts = Array.from({ length: nodeCount(m) }, (_, i) => nodeXYZ(m, i)), ext = (f: (p: V3) => number) => { let a = Infinity, b = -Infinity; for (const p of pts) { a = Math.min(a, f(p)); b = Math.max(b, f(p)); } return b - a; };
  const ex = ext(p => p.x), ey = ext(p => p.y), ez = ext(p => p.z), size = Math.max(ex, ey, ez, 1e-9), flat = 1e-6 * size, a = Math.PI / 6;
  const [px, py, plane]: [(p: V3) => number, (p: V3) => number, string] = ey < flat ? [p => p.x, p => p.z, 'front view, X to the right and Z up'] : ex < flat ? [p => p.y, p => p.z, 'side view, Y to the right and Z up'] : [p => p.x * Math.cos(a) + p.y * Math.cos(a) * 0.75, p => p.z * 0.92 + (p.y * 0.75 - p.x) * Math.sin(a) * 0.75, 'view from the front, Z up'];
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (const p of pts) { x0 = Math.min(x0, px(p)); x1 = Math.max(x1, px(p)); y0 = Math.min(y0, py(p)); y1 = Math.max(y1, py(p)); }
  hMax *= ex >= flat && ey >= flat ? 1.4 : ez > 0.6 * Math.max(ex, ey) ? 1.3 : 1;
  const k = Math.min((w - 2 * pad) / Math.max(x1 - x0, 1e-9), (hMax - 2 * pad) / Math.max(y1 - y0, 1e-9)), h = (y1 - y0) * k + 2 * pad, ox = x + (w - (x1 - x0) * k) / 2;
  return yTop => ({ p: q => [ox + (px(q) - x0) * k, yTop - h + pad + (py(q) - y0) * k], h, k, plane });
}
function structure(pdf: Pdf, m: FEModel, V: View, o: { labels?: boolean; faint?: boolean; supports?: Map<number, string> } = {}): void {
  const many = m.beams.length + m.shells.length > 1500;
  if (!o.faint) for (const f of floorOutlines(m)) pdf.path([...f, f[0]].map(q => V.p(q)), f.length > 2 ? { fill: [0.93, 0.95, 0.98], stroke: [0.62, 0.7, 0.8], w: 0.4 } : { stroke: [0.62, 0.7, 0.8], w: 0.4 });
  for (const s of m.shells) pdf.path([...s.n, s.n[0]].map(n => V.p(nodeXYZ(m, n))), { fill: SHELL, stroke: [0.72, 0.75, 0.8], w: many ? 0.15 : 0.35 });
  if (m.solids?.length) for (const s of outerFacesOf(m)) { const c = faceCorners(s.n); pdf.path([...c, c[0]].map(n => V.p(nodeXYZ(m, n))), { fill: SHELL, stroke: [0.72, 0.75, 0.8], w: 0.2 }); }
  for (const b of m.beams) { const [a, c] = beamEnds(m, b); pdf.path([V.p(a), V.p(c)], { stroke: o.faint ? [0.5, 0.54, 0.6] : LINE, w: o.faint ? 0.7 : b.type === 'beam' ? 1.5 : 1, dash: b.type === 'cable' ? [3, 2] : undefined }); }
  for (const s of m.springs ?? []) pdf.path([V.p(nodeXYZ(m, s.n[0])), V.p(nodeXYZ(m, s.n[1]))], { stroke: LINE, w: 0.8, dash: [1.5, 1.5] });
  if (nodeCount(m) <= 60 && !o.faint) for (let i = 0; i < nodeCount(m); i++) pdf.circle(...V.p(nodeXYZ(m, i)), 1.2, { fill: LINE });
  for (const s of m.supports) {
    if (!shown(m, s)) continue;
    const [x, y] = V.p(nodeXYZ(m, s.node)), t = m.supports.length > 40 ? 2.4 : 5, all = s.fix.slice(0, 3).every(Boolean), rot = s.fix[4] && (s.fix[3] || s.fix[5]) || s.fix.slice(3).every(Boolean);
    if (all && rot) { pdf.path([[x - t, y], [x + t, y], [x + t, y - t * 0.7], [x - t, y - t * 0.7], [x - t, y]], { fill: [0.8, 0.83, 0.87], stroke: LINE, w: 0.7 }); }
    else { pdf.path([[x, y], [x - t * 0.8, y - t * 1.3], [x + t * 0.8, y - t * 1.3], [x, y]], { fill: [1, 1, 1], stroke: LINE, w: 0.7 }); if (!all) pdf.path([[x - t, y - t * 1.7], [x + t, y - t * 1.7]], { stroke: LINE, w: 0.7 }); }
    const l = o.supports?.get(s.node); if (l) pdf.text(x, y - t * 1.7 - 9, l, { size: 7.5, bold: true, align: 'center', color: INK });
  }
  if (o.labels) {
    const seen = new Set<string>(), groups = new Map<string, number[]>(); m.beams.forEach((b, e) => groups.set(b.id, [...(groups.get(b.id) ?? []), e]));
    for (const [id, es] of groups) { if (seen.size > 24) break; seen.add(id); const [a, c] = beamEnds(m, m.beams[es[Math.floor((es.length - 1) / 2)]]), p = V.p(mul(add(a, c), 0.5)); pdf.text(p[0] + 3, p[1] + 4, id, { size: 7.5, color: POS }); }
  }
}
/** Restraints that only hold a flat model in its plane are not supports in the ordinary sense: they are left out of drawings and tables. */
const planeOf = (m: FEModel): number => { const s = [0, 1, 2].map(d => { let a = Infinity, b = -Infinity; for (let i = d; i < m.nodes.length; i += 3) { a = Math.min(a, m.nodes[i]); b = Math.max(b, m.nodes[i]); } return b - a; }), t = 1e-6 * Math.max(...s); return s[1] <= t ? 1 : s[0] <= t ? 0 : s[2] <= t ? 2 : -1; };
function shown(m: FEModel, s: FESupport): boolean {
  if (s.axes || s.spring) return true;
  const n = planeOf(m); if (n < 0) return s.fix.some(Boolean);
  // Degrees of freedom that belong to the plane of the model: two translations and the rotation about its normal.
  const inPlane = [0, 1, 2].filter(d => d !== n).concat(3 + n);
  return inPlane.some(d => s.fix[d]);
}
function arrow(pdf: Pdf, a: [number, number], b: [number, number], color: RGB, w = 0.9): void {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.5) return;
  const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], h = Math.min(4, L * 0.5);
  pdf.path([a, [b[0] - u[0] * h * 0.7, b[1] - u[1] * h * 0.7]], { stroke: color, w });
  pdf.path([b, [b[0] - u[0] * h - u[1] * h * 0.4, b[1] - u[1] * h + u[0] * h * 0.4], [b[0] - u[0] * h + u[1] * h * 0.4, b[1] - u[1] * h - u[0] * h * 0.4], b], { fill: color });
}
function loadsOn(pdf: Pdf, m: FEModel, lc: number, V: View): void {
  const A = 24, RED: RGB = [0.82, 0.36, 0.1]; let pMax = 0, wMax = 0;
  for (const l of m.loads) if (l.lc === lc) { if (l.t === 'node') { const f = l.spread ? (l.spread === true ? [0, 0, 0] : l.spread.f) : l.f; pMax = Math.max(pMax, Math.hypot(f[0], f[1], f[2])); } if (l.t === 'line') wMax = Math.max(wMax, Math.hypot(...l.w1), Math.hypot(...l.w2)); }
  /** Where an arrow of length L [pt] must start to end at q in direction d. */
  const tail = (q: V3, d: V3, L: number): [number, number] => { const e = V.p(q), f = V.p(add(q, mul(unit(d), 1 / V.k))); return [e[0] - (f[0] - e[0]) * L, e[1] - (f[1] - e[1]) * L]; };
  for (const l of m.loads) {
    if (l.lc !== lc) continue;
    if (l.t === 'node' && l.spread === true) continue;
    if (l.t === 'node') { const s0 = l.spread as { f: number[]; at: number[] } | undefined, d = s0 ? v(s0.f[0], s0.f[1], s0.f[2]) : v(l.f[0], l.f[1], l.f[2]), q = s0 ? v(s0.at[0], s0.at[1], s0.at[2]) : nodeXYZ(m, l.node); if (len(d) > 0 && pMax > 0) arrow(pdf, tail(q, d, 10 + (A - 10) * len(d) / pMax), V.p(q), RED, 1.1); else if (l.f.slice(3).some(x => x !== 0)) { const [x, y] = V.p(q); pdf.path(Array.from({ length: 13 }, (_, i) => [x + 7 * Math.cos(i * Math.PI / 8), y + 7 * Math.sin(i * Math.PI / 8)] as [number, number]), { stroke: RED, w: 1 }); } }
    else if (l.t === 'line' && wMax > 0) {
      const b = m.beams[l.el], [a, c] = beamEnds(m, b), R = memberAxes(a, c, b.ref, b.angle), g = (w: number[]) => (l.sys === 'local' ? v(R[0] * w[0] + R[3] * w[1] + R[6] * w[2], R[1] * w[0] + R[4] * w[1] + R[7] * w[2], R[2] * w[0] + R[5] * w[1] + R[8] * w[2]) : v(w[0], w[1], w[2]));
      const w1 = g(l.w1), w2 = g(l.w2), n = Math.max(1, Math.min(8, Math.round(dist(a, c) * V.k / 14))), top: [number, number][] = [];
      for (let i = 0; i <= n; i++) { const t = i / n, q = add(mul(a, 1 - t), mul(c, t)), w = add(mul(w1, 1 - t), mul(w2, t)); if (len(w) < 1e-9 * wMax) { top.push(V.p(q)); continue; } const s = tail(q, w, 5 + 9 * len(w) / wMax); top.push(s); arrow(pdf, s, V.p(q), RED, 0.5); }
      pdf.path(top, { stroke: RED, w: 0.6 });
    }
  }
}
/** Straight members: runs of elements that continue each other in one line, away from supports and joints. */
function chains(m: FEModel): { e: number; flip: boolean }[][] {
  const at = new Map<number, number[]>(), held = new Set(m.supports.filter(s => shown(m, s)).map(s => s.node)), used = new Set<number>(), axis = m.beams.map(b => { const [a, c] = beamEnds(m, b); return unit(add(c, mul(a, -1))); });
  m.beams.forEach((b, e) => b.n.forEach(n => at.set(n, [...(at.get(n) ?? []), e])));
  const next = (e: number, n: number): number => { const l = at.get(n)!; if (l.length !== 2 || held.has(n)) return -1; const o = l[0] === e ? l[1] : l[0], d = axis[e].x * axis[o].x + axis[e].y * axis[o].y + axis[e].z * axis[o].z; return Math.abs(d) > 0.9999 && m.beams[o].type === m.beams[e].type ? o : -1; };
  const walk = (e0: number, n0: number): { e: number; flip: boolean }[] => { const out: { e: number; flip: boolean }[] = []; let e = e0, n = n0; while (e >= 0 && !used.has(e)) { used.add(e); const flip = m.beams[e].n[0] !== n; out.push({ e, flip }); n = m.beams[e].n[flip ? 0 : 1]; e = next(e, n); } return out; };
  const out: { e: number; flip: boolean }[][] = [];
  m.beams.forEach((b, e) => { if (used.has(e)) return; let s = e, n = b.n[0]; const seen = new Set([e]); for (;;) { const o = next(s, n); if (o < 0 || seen.has(o)) break; seen.add(o); n = m.beams[o].n[m.beams[o].n[0] === n ? 1 : 0]; s = o; } out.push(walk(s, n)); });
  return out;
}
function diagram(pdf: Pdf, m: FEModel, c: CaseResult, k: number, V: View, u: UnitSystem): void {
  const n = 10, st = m.beams.map((_, e) => post.memberStations(m, c, e, n).f.map(f => f[k])), max = Math.max(...st.flat().map(Math.abs)); if (!(max > 0)) return;
  const amp = Math.min(34, V.h * 0.28) / V.k / max, f = k < 3 ? u.force.f : u.moment.f, labels: { p: [number, number]; x: number; d: [number, number] }[] = [], tops: ((i: number) => { p: [number, number]; x: number; d: [number, number] })[] = [];
  m.beams.forEach((b, e) => {
    const [a, q] = beamEnds(m, b), R = memberAxes(a, q, b.ref, b.angle), y = v(R[3], R[4], R[5]), z = v(R[6], R[7], R[8]), at = (t: number) => add(mul(a, 1 - t), mul(q, t));
    if (k === 0 && b.type !== 'beam') { const x = st[e][n / 2]; if (Math.abs(x) < 1e-9 * max) return; pdf.path([V.p(a), V.p(q)], { stroke: x > 0 ? POS : NEG, w: 0.8 + 2.4 * Math.abs(x) / max }); labels.push({ p: V.p(at(0.5)), x, d: [0, 1] }); return; }
    const dir = k === 1 ? y : k === 5 ? mul(y, -1) : k === 4 ? mul(z, -1) : z, top = (t: number, x: number) => V.p(add(at(t), mul(dir, x * amp)));
    for (let i = 0; i < n; i++) {
      const v0 = st[e][i], v1 = st[e][i + 1], t0 = i / n, t1 = (i + 1) / n, band = (ta: number, xa: number, tb: number, xb: number) => { if (Math.abs(xa) + Math.abs(xb) < 1e-9 * max) return; const s = xa + xb >= 0; pdf.path([V.p(at(ta)), V.p(at(tb)), top(tb, xb), top(ta, xa)], { fill: s ? POSF : NEGF }); pdf.path([top(ta, xa), top(tb, xb)], { stroke: s ? POS : NEG, w: 0.8 }); };
      if (v0 * v1 < 0) { const tz = t0 + (t1 - t0) * v0 / (v0 - v1); band(t0, v0, tz, 0); band(tz, 0, t1, v1); } else band(t0, v0, t1, v1);
    }
    for (const i of [0, n]) if (Math.abs(st[e][i]) > 1e-9 * max) pdf.path([V.p(at(i / n)), top(i / n, st[e][i])], { stroke: st[e][i] > 0 ? POS : NEG, w: 0.5 });
    tops[e] = i => { const x = st[e][i], p = top(i / n, x), o = V.p(at(i / n)), L = Math.hypot(p[0] - o[0], p[1] - o[1]) || 1; return { p, x, d: [(p[0] - o[0]) / L, (p[1] - o[1]) / L] }; };
  });
  // Each straight member gets its end values and its largest value, however many elements it is divided into.
  for (const chain of chains(m)) {
    if (k === 0 && m.beams[chain[0].e].type !== 'beam') continue;
    const pts = chain.flatMap(({ e, flip }) => Array.from({ length: n + 1 }, (_, i) => ({ e, i: flip ? n - i : i }))), val = (q: { e: number; i: number }) => st[q.e][q.i], a = pts[0], b = pts[pts.length - 1], hi = pts.reduce((x, y) => (Math.abs(val(y)) > Math.abs(val(x)) * 1.0001 ? y : x), a), spread = Math.max(...pts.map(val)) - Math.min(...pts.map(val));
    const pick = spread < 0.05 * max ? [pts[Math.floor(pts.length / 2)]] : [a, b, hi];
    for (const q of new Set(pick)) if (Math.abs(val(q)) >= 0.05 * max) labels.push(tops[q.e](q.i));
  }
  structure(pdf, m, V, { faint: true });
  // The largest values first; a value that would cover one already written is left out.
  const placed: [number, number, number, number][] = [], most = labels.length > 90 ? 16 : 40;
  for (const l of labels.sort((a, b) => Math.abs(b.x) - Math.abs(a.x))) { const t = n4(l.x / f), w = t.length * 3.6 + 3, x = l.p[0] + l.d[0] * 5, y = l.p[1] + l.d[1] * 7 - 2.5, box: [number, number, number, number] = [x - w / 2, y - 1, x + w / 2, y + 7]; if (placed.some(q => box[0] < q[2] && box[2] > q[0] && box[1] < q[3] && box[3] > q[1])) continue; placed.push(box); pdf.rect(box[0] + 1, box[1] - 0.5, w - 2, 7.5, [1, 1, 1]); pdf.text(x, y, t, { size: 7, align: 'center', color: l.x > 0 ? POS : NEG }); if (placed.length >= most) break; }
}
function deflected(pdf: Pdf, m: FEModel, c: CaseResult, V: View): number {
  const max = post.maxDisplacement(c).value; structure(pdf, m, V, { faint: true }); if (!(max > 0)) return 0;
  const raw = Math.min(26, V.h * 0.3) / V.k / max, e = 10 ** Math.floor(Math.log10(raw)), scale = [5, 2, 1].map(x => x * e).find(x => x <= raw) ?? e;
  const at = (n: number) => add(nodeXYZ(m, n), mul(v(c.u[6 * n], c.u[6 * n + 1], c.u[6 * n + 2]), scale));
  for (const s of m.shells) pdf.path([...s.n, s.n[0]].map(n => V.p(at(n))), { stroke: POS, w: 0.35 });
  if (m.solids?.length) for (const s of outerFacesOf(m)) { const q = faceCorners(s.n); pdf.path([...q, q[0]].map(n => V.p(at(n))), { stroke: POS, w: 0.25 }); }
  m.beams.forEach((_b, i) => pdf.path(Array.from({ length: 11 }, (_, j) => V.p(post.memberDeflected(m, c, i, j / 10, scale))), { stroke: POS, w: 1.2 }));
  return scale;
}
/** A line chart with its axes, zero line and largest and smallest values. */
function chart(pdf: Pdf, xs: number[], ys: number[], xLabel: string, yLabel: string, h = 120): void {
  pdf.room(h + 26);
  const x = pdf.margin + 44, w = pdf.width - 2 * pdf.margin - 54, y = pdf.y - h, x0 = Math.min(0, ...xs), x1 = Math.max(...xs), y0 = Math.min(0, ...ys), y1 = Math.max(0, ...ys), X = (q: number) => x + (q - x0) / ((x1 - x0) || 1) * w, Y = (q: number) => y + 6 + (q - y0) / ((y1 - y0) || 1) * (h - 18), pts = xs.map((q, i) => [X(q), Y(ys[i])] as [number, number]);
  // One filled area for each stretch of one sign, split where the line crosses zero.
  let run: [number, number][] = [], sign = 0; const flush = () => { if (run.length > 1 && sign) pdf.path([[run[0][0], Y(0)], ...run, [run[run.length - 1][0], Y(0)]], { fill: sign > 0 ? POSF : NEGF }); run = []; };
  pts.forEach((q, i) => { const s = Math.sign(ys[i]); if (i && s && sign && s !== sign) { const t = ys[i - 1] / (ys[i - 1] - ys[i]), z: [number, number] = [pts[i - 1][0] + t * (q[0] - pts[i - 1][0]), Y(0)]; run.push(z); flush(); run.push(z); } if (s) sign = s; run.push(q); }); flush();
  pdf.line(x, Y(0), x + w, Y(0), 0.35, 0.7); pdf.line(x, y + 6, x, y + h - 12, 0.35, 0.7); pdf.path(pts, { stroke: LINE, w: 1.3 });
  for (const q of [...new Set([y0, 0, y1])]) pdf.text(x - 4, Y(q) - 2.5, n4(q), { size: 7.5, align: 'right', color: MUTED });
  for (const q of [x0, (x0 + x1) / 2, x1]) pdf.text(X(q), y - 6, n4(q), { size: 7.5, align: 'center', color: MUTED });
  const hi = ys.indexOf(Math.max(...ys)), lo = ys.indexOf(Math.min(...ys)); for (const i of new Set([hi, lo])) if (ys[i] !== 0) pdf.circle(...pts[i], 2, { fill: ys[i] > 0 ? POS : NEG });
  pdf.text(x + w, y - 16, xLabel, { size: 8, align: 'right', color: MUTED }); pdf.text(x - 36, y + h - 4, yLabel, { size: 8, color: MUTED });
  pdf.y = y - 26;
}

/** The concrete section that a calculation got from Reinforced Section or Prestressed Beam, through its first wire. */
function sectionBehind(s: ReportSource, n: NodeData): RCSection | null { const w = s.project.graph.wires.find(w => w.to === n.id && w.inp === 0), v = w && items(s.outputs(w.from)[w.out])[0]; return v?.k === 'rc-section' ? v : null; }
function drawSection(pdf: Pdf, s: RCSection, u: UnitSystem): void {
  const sh = s.section.shape!, xs = sh.outer.map(q => q[0]), ys = sh.outer.map(q => q[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), k = Math.min(300 / (x1 - x0), 150 / (y1 - y0)), H = (y1 - y0) * k; pdf.room(H + 44);
  const ox = pdf.margin + (pdf.width - 2 * pdf.margin - (x1 - x0) * k) / 2, oy = pdf.y - H - 4, P = (q: number[]): [number, number] => [ox + (q[0] - x0) * k, oy + (q[1] - y0) * k], ring = (r: number[][]) => [...r, r[0]].map(P);
  pdf.path(ring(sh.outer), { fill: SHELL, stroke: LINE, w: 1 }); for (const r of [...(sh.inner ? [sh.inner] : []), ...(sh.more ?? [])]) pdf.path(ring(r), { fill: [1, 1, 1], stroke: LINE, w: 1 });
  for (const b of s.steel) pdf.circle(...P(b), Math.max(1.1, b[2] / 2 * k), b[3] ? { fill: POS } : { fill: INK });
  const dim = (a: number) => n4(a / u.dim.f); pdf.line(ox, oy - 8, ox + (x1 - x0) * k, oy - 8, 0.5, 0.5); for (const x of [ox, ox + (x1 - x0) * k]) pdf.line(x, oy - 11, x, oy - 5, 0.5, 0.5); pdf.text(ox + (x1 - x0) * k / 2, oy - 18, dim(x1 - x0), { size: 8, align: 'center', color: MUTED });
  pdf.line(ox - 8, oy, ox - 8, oy + H, 0.5, 0.5); for (const y of [oy, oy + H]) pdf.line(ox - 11, y, ox - 5, y, 0.5, 0.5); pdf.text(ox - 13, oy + H / 2 - 3, dim(y1 - y0), { size: 8, align: 'right', color: MUTED }); pdf.y = oy - 26;
}

/** A drawing of a connection or a foundation (design/figure.ts), centered on the page. */
const figureScale = (pdf: Pdf, g: Figure): number => Math.min(1.12, (pdf.width - 2 * pdf.margin) / g.w, (pdf.height - 2 * pdf.margin - 90) / g.h);
function drawFigure(pdf: Pdf, g: Figure): void {
  const k = figureScale(pdf, g), H = g.h * k; pdf.room(H + 26); const ox = (pdf.width - g.w * k) / 2, oy = pdf.y - H, P = (q: [number, number]): [number, number] => [ox + q[0] * k, oy + q[1] * k];
  for (const m of g.marks) {
    if (m.t === 'text') { const s = (m.size ?? 9) * k, q = P(m.c), w = textWidth(m.s, s, m.bold); if (m.clear) pdf.rect(q[0] - (m.align === 'center' ? w / 2 : m.align === 'right' ? w : 0) - 1.5, q[1] - s * 0.2, w + 3, s, INKS.paper); pdf.text(q[0], q[1], m.s, { size: s, bold: m.bold, align: m.align, color: INKS[m.ink ?? 'ink'] }); }
    else if (m.t === 'circle') pdf.circle(...P(m.c), m.r * k, { fill: m.fill && INKS[m.fill], stroke: m.stroke && INKS[m.stroke], w: (m.w ?? 0.8) * k });
    else if (m.fill || m.stroke) pdf.path((m.close ? [...m.p, m.p[0]] : m.p).map(P), { fill: m.fill && INKS[m.fill], stroke: m.stroke && INKS[m.stroke], w: (m.w ?? 0.8) * k, dash: m.dash });
  }
  pdf.y = oy - 8;
}

// ---- the report ---------------------------------------------------------------------------------------------
export function calculationReport(src: ReportSource, o: ReportOptions): Uint8Array {
  const pdf = new Pdf(o.paper), u = unitSystem(src.project.units), W = pdf.width - 2 * pdf.margin, all = reportItems(src).filter(r => !o.include || o.include.includes(r.id)), checks = reportChecks(src), lines = reportInfluence(src);
  let section = 0, sub1 = 0, figure = 0;
  const h1 = (t: string) => { pdf.room(80); if (section) pdf.y -= 8; sub1 = 0; pdf.paragraph(`${++section}  ${t}`, { size: 14, bold: true, gap: 4 }); }, h2 = (t: string) => { pdf.room(105); pdf.y -= 4; pdf.paragraph(`${section}.${++sub1}  ${t}`, { size: 11, bold: true, gap: 3 }); };
  const p = (t: string, x: { size?: number; color?: RGB; gap?: number; bold?: boolean } = {}) => pdf.paragraph(withMath(t), { size: 9.5, gap: 5, ...x }), table = (head: string[], rows: string[][], widths: number[], x: Parameters<Pdf['table']>[3] = {}) => { const s = widths.reduce((a, b) => a + b, 0); pdf.table(head.map(withMath), rows.map(r => r.map(withMath)), widths.map(w => w / s), x); };
  const caption = (t: string) => { pdf.paragraph(withMath(`Figure ${++figure}. ${t}`), { size: 8.5, color: MUTED, gap: 8 }); };
  /** A drawing across the page; returns false when there is nothing to draw. */
  const draw = (m: FEModel, hMax: number, pad: number, body: (V: View) => string): void => { const make = viewOf(m, pdf.margin, W, hMax, pad), h = make(0).h; pdf.room(h + 26); const V = make(pdf.y), t = body(V); pdf.y -= h + 4; caption(t); };
  const F = (x: number) => n4(x / u.force.f), M = (x: number) => n4(x / u.moment.f), Le = (x: number) => n4(x / u.len.f), D = (x: number) => n4(x / u.dim.f), xyz = (q: V3) => `${Le(q.x)}, ${Le(q.y)}, ${Le(q.z)}`;
  const right = (n: number, first = 1): ('left' | 'right')[] => Array.from({ length: n }, (_, i) => (i < first ? 'left' : 'right'));

  // ---- title and summary
  pdf.paragraph(o.title, { size: 20, bold: true, gap: 2 });
  pdf.paragraph(['Structural calculation report', o.by ? `prepared by ${o.by}` : '', o.date].filter(Boolean).join('  ·  '), { size: 10, color: MUTED, gap: 8 });
  if (o.notes?.trim()) for (const t of o.notes.trim().split(/\n+/)) p(t);
  const messages = [...new Set(all.flatMap(r => [...(r.result.errors ?? []), ...r.result.messages]))];
  // A model that several analyses share is described once.
  const models: { m: FEModel; names: string[]; labels: Map<number, string>; reduced?: boolean }[] = [], keys: string[] = [];
  // Without an analysis (influence lines or checks alone), the assembled models are described.
  const bare = all.length ? [] : src.project.graph.nodes.filter(n => n.type === 'fe.assemble' && n.enabled !== false).flatMap(n => items(src.outputs(n.id)[0]).filter(m => m?.k === 'model').map(m => ({ name: n.label || 'Assemble Model', result: { model: m as FEModel } })));
  for (const r of [...all, ...bare]) { const m = r.result.model, key = JSON.stringify([m.nodes, m.beams.map(b => [b.n, b.sec, b.mat, b.id]), m.shells.map(s => [s.n, s.t]), m.sections.map(s => s.name), m.loads.length]), i = keys.indexOf(key); if (i >= 0) models[i].names.push(r.name); else { keys.push(key); const vis = m.supports.filter(s => shown(m, s)); models.push({ m, names: [r.name], labels: new Map(vis.map((s, j) => [s.node, `S${j + 1}`])), reduced: !!(r.result as Partial<FEResult>).notes?.some(t => t.includes('stiffness × 0.8')) }); } }
  const labelsOf = (m: FEModel) => models.find(x => x.m === m)?.labels ?? new Map(m.supports.filter(s => shown(m, s)).map((s, j) => [s.node, `S${j + 1}`]));
  const governs = post.governingCases;

  const summary: string[][] = [];
  for (const { name, result: r } of all) {
    const cases = governs(r);
    if (cases.length) {
      let best = { x: 0, c: '' }; for (const c of cases) { const x = post.maxDisplacement(c).value; if (x > best.x) best = { x, c: c.name }; }
      summary.push([`${name}: largest displacement`, `${D(best.x)} ${u.dim.label}`, best.c]);
      if (r.model.beams.some(b => b.type === 'beam')) { const top = [4, 5].map(k => { let g = { x: 0, c: '' }; for (const c of cases) r.model.beams.forEach((_, e) => { for (const f of post.memberStations(r.model, c, e, 10).f) if (Math.abs(f[k]) > Math.abs(g.x)) g = { x: f[k], c: c.name }; }); return g; }), m = Math.max(...top.map(g => Math.abs(g.x))); top.forEach((g, i) => { if (Math.abs(g.x) > Math.max(1e-6 * u.moment.f, 0.02 * m)) summary.push([`${name}: largest bending moment ${FORCE_TEX[4 + i]}`, `${M(g.x)} ${u.moment.label}`, g.c]); }); }
    }
    if (r.kind === 'modal' && r.modes[0]) summary.push([`${name}: first frequency`, `${n4(r.modes[0].value)} Hz (period ${n4(1 / r.modes[0].value)} s)`, '']);
    if (r.kind === 'buckling' && r.modes[0]) summary.push([`${name}: first buckling load factor`, n4(r.modes[0].value), r.cases[0]?.name ?? '']);
    if (r.pushover) summary.push([`${name}: largest base shear`, `${F(Math.max(...r.pushover.steps.map(s => s.baseShear)))} ${u.force.label}`, '']);
    if (r.spectrum) summary.push([`${name}: base shear`, `${F(r.spectrum.baseShear)} ${u.force.label}`, r.spectrum.combination]);
  }
  for (const c of checks) summary.push([`${c.name} (${c.value.calc.code})`, c.value.calc.result ?? (ofSection(c.node) ? c.value.summary : undefined) ?? `ratio ${c.value.calc.ratio.toFixed(3)}, ${c.value.calc.ok ? 'OK' : 'not OK'}`, '']);
  if (summary.length) { pdf.paragraph('Summary', { size: 12, bold: true, gap: 4 }); table(['Result', 'Value', 'Load case'], summary, [0.52, 0.28, 0.2]); }
  if (messages.length) { pdf.paragraph(messages.length === 1 ? 'Warning from the analysis' : 'Warnings from the analysis', { size: 10.5, bold: true, color: BAD, gap: 2 }); for (const t of messages) p(`• ${t}`, { gap: 2 }); pdf.y -= 4; }
  p(`Units are ${u.force.label} and ${u.len.label}; displacements and section sizes are in ${u.dim.label}. Axial force is positive in tension. $M_y$ is positive when the lower side of a member is in tension; diagrams of moment are drawn on the tension side.`, { size: 8.5, color: MUTED });

  // ---- model and loads
  models.forEach(({ m, names, labels, reduced }, mi) => {
    const T = models.length > 1 ? `Model ${mi + 1} (${names.join(', ')})` : 'Model';
    h1(T);
    p(`${plural(nodeCount(m), 'node')}${m.beams.length ? `, ${plural(m.beams.length, 'line element')}` : ''}${m.shells.length ? `, ${plural(m.shells.length, 'shell element')}` : ''}${m.solids?.length ? `, ${plural(m.solids.length, 'solid element')}` : ''}${(m.springs ?? []).length ? `, ${plural(m.springs.length, 'spring')}` : ''}${(m.masses ?? []).length ? `, ${plural(m.masses.length, 'point mass').replace('masss', 'masses')}` : ''}, ${plural(labels.size, 'support')}. Structural mass ${n4(post.modelMass(m) / u.mass.f)} ${u.mass.label}.`);
    draw(m, 230, 26, V => { structure(pdf, m, V, { labels: true, supports: labels.size <= 40 ? labels : undefined }); return `${T}: ${V.plane}. ${[m.beams.length ? 'Blue names are member IDs' : '', labels.size && labels.size <= 40 ? 'S1, S2… are supports' : ''].filter(Boolean).join(', ')}`.trim().replace(/[^.]$/, '$&.'); });
    if (m.beams.length) {
      const g = new Map<string, { id: string; type: string; sec: string; mat: string; n: number; L: number }>();
      m.beams.forEach((b, e) => { const key = [b.id, b.type, b.sec, b.mat].join('|'), x = g.get(key) ?? { id: b.id, type: b.type === 'beam' ? 'frame' : b.type === 'truss' ? 'truss' : b.type === 'cable' ? 'cable' : `${b.type} only`, sec: m.sections[b.sec].name, mat: m.materials[b.mat].name, n: 0, L: 0 }; x.n++; x.L += post.kinOf(m, e).L; g.set(key, x); });
      h2('Members'); table(['ID', 'Type', 'Section', 'Material', 'Elements', `Total length [${u.len.label}]`], [...g.values()].slice(0, 80).map(x => [x.id, x.type, x.sec, x.mat, String(x.n), Le(x.L)]), [0.13, 0.13, 0.28, 0.2, 0.11, 0.15], { align: ['left', 'left', 'left', 'left', 'right', 'right'] });
      const used = [...new Set(m.beams.map(b => b.sec))].slice(0, 60);
      table(['Section', `$A$ [${u.area.label}]`, `$I_y$ [${u.inertia.label}]`, `$I_z$ [${u.inertia.label}]`, `$J$ [${u.inertia.label}]`], used.map(i => { const s = m.sections[i]; return [s.name, n4(s.A / u.area.f), n4(s.Iy / u.inertia.f), n4(s.Iz / u.inertia.f), n4(s.J / u.inertia.f)]; }), [0.32, 0.17, 0.17, 0.17, 0.17], { align: right(5) });
      const skew = used.map(i => m.sections[i]).filter(s => s.Iyz); if (skew.length) p(`Product of inertia $I_{yz}$ of the unsymmetric sections: ${skew.map(s => `${s.name} ${n4(s.Iyz! / u.inertia.f)} ${u.inertia.label}`).join(', ')}. Forces and moments refer to the y and z axes of the section, not to its principal axes.`);
    }
    if (m.shells.length) { const g = new Map<string, { id: string; t: number; mat: string; n: number }>(); m.shells.forEach(s => { const key = [s.id, s.t, s.mat].join('|'), x = g.get(key) ?? { id: s.id, t: s.t, mat: m.materials[s.mat].name, n: 0 }; x.n++; g.set(key, x); }); h2('Shells'); table(['ID', `Thickness [${u.dim.label}]`, 'Material', 'Elements'], [...g.values()].slice(0, 60).map(x => [x.id, D(x.t), x.mat, String(x.n)]), [0.25, 0.25, 0.3, 0.2], { align: ['left', 'right', 'left', 'right'] }); }
    h2('Materials'); const mats = [...new Set([...m.beams.map(b => b.mat), ...m.shells.map(s => s.mat), ...(m.solids ?? []).map(s => s.mat)])];
    table(['Material', `$E$ [${u.stress.label}]`, '$\\nu$', `Density [${u.density.label}]`, `Strength [${u.stress.label}]`], mats.map(i => { const x = m.materials[i]; return [x.name, n4(x.E / u.stress.f), n4(x.nu), n4(x.rho / u.density.f), n4(x.fy / u.stress.f)]; }), [0.32, 0.17, 0.13, 0.19, 0.19], { align: right(5) });
    if (reduced) p('$E$ is 0.8 times that of the material here: the direct analysis method (AISC 360, C2.3) reduces the stiffness for the analysis. The member checks use the full value.', { size: 8.5, color: MUTED });
    const vis = m.supports.filter(s => shown(m, s));
    if (vis.length) {
      h2('Supports'); const state = (s: FESupport, d: number) => (s.fix[d] ? (s.disp?.[d] ? (d < 3 ? `${D(s.disp[d])} ${u.dim.label}` : `${n4(s.disp[d])} rad`) : 'fixed') : (s.spring?.[d] ?? 0) > 0 ? `${n4(s.spring![d] / (d < 3 ? u.spring.f : u.rotSpring.f))}` : 'free');
      const dofs = DOF.map(d => `$${d[0]}_${d[1]}$`);
      if (vis.length <= 24) table(['Support', `X, Y, Z [${u.len.label}]`, ...dofs], vis.map(s => [labels.get(s.node)!, xyz(nodeXYZ(m, s.node)), ...DOF.map((_, d) => state(s, d))]), [0.1, 0.24, 0.11, 0.11, 0.11, 0.11, 0.11, 0.11]);
      else {
        // Many supports: one row for all that are held in the same way. Their positions are printed with the reactions.
        const g = new Map<string, number[]>(); vis.forEach((s, i) => { const key = DOF.map((_, d) => state(s, d)).join('|'); g.set(key, [...(g.get(key) ?? []), i + 1]); });
        const span = (l: number[]) => { const out: string[] = []; for (let i = 0; i < l.length;) { let j = i; while (j + 1 < l.length && l[j + 1] === l[j] + 1) j++; out.push(j > i ? `S${l[i]}–S${l[j]}` : `S${l[i]}`); i = j + 1; } return out.join(', '); };
        table(['Supports', 'Number', ...dofs], [...g].slice(0, 60).map(([key, l]) => [span(l), String(l.length), ...key.split('|')]), [0.26, 0.08, 0.11, 0.11, 0.11, 0.11, 0.11, 0.11]);
      }
      if (vis.some(s => s.spring)) p(`Numbers are spring stiffnesses in ${u.spring.label} (translations) and ${u.rotSpring.label} (rotations).`, { size: 8.5, color: MUTED });
      if (vis.some(s => s.axes)) p('Some supports act in rotated axes; their directions are those of the plane given to the support.', { size: 8.5, color: MUTED });
      if (vis.length < m.supports.length) p(`${plural(m.supports.length - vis.length, 'further restraint')} only hold${m.supports.length - vis.length === 1 ? 's' : ''} the flat model in its plane.`, { size: 8.5, color: MUTED });
    }
    if (m.diaphragms?.length) p(`${plural(m.diaphragms.length, 'rigid diaphragm')}: ${m.diaphragms.slice(0, 30).map(d => `${d.name} at Z = ${Le(d.level)} ${u.len.label} (${plural(d.slaves.length + 1, 'node')})`).join('; ')}. The nodes of each move together in X, Y and in rotation about Z.`, { size: 9 });
    if (m.couplings?.length) p(`Connections of members and shells to solids: ${m.couplings.slice(0, 30).map(c => `${c.name} (${c.type === 'shell' ? 'shell edge' : c.type}, ${plural(c.nodes.length, 'node')} of the solid)`).join('; ')}.`, { size: 9 });
    if (m.massSource) p(`Mass source: ${[...(m.massSource.self ? ['element masses'] : []), ...((m.masses ?? []).length ? ['point masses'] : []), ...m.massSource.factors.map((f, i) => (f ? `${n4(f)} × the vertical loads of ${m.cases[i]}` : '')).filter(Boolean)].join(' + ')}${m.massSource.shift ? `, floor masses shifted by ${m.massSource.shift.map(x => `${n4(100 * x)} %`).join(' and ')} of the floor size in X and Y` : ''}.`, { size: 9 });
    // Loads.
    const loaded = m.cases.map((name, i) => ({ name, i, list: m.loads.filter(l => l.lc === i) })).filter(c => c.list.length);
    if (loaded.length) {
      h1(models.length > 1 ? `Loads on model ${mi + 1}` : 'Loads');
      const vecOf = (w: number[], f: number) => `(${w.map(x => n4(x / f)).join(', ')})`, rows: string[][] = [];
      for (const c of loaded) {
        const g = new Map<string, { text: string; n: number; at: string[] }>(), put = (text: string, at: string) => { const x = g.get(text) ?? { text, n: 0, at: [] }; x.n++; if (!x.at.includes(at)) x.at.push(at); g.set(text, x); };
        for (const l of c.list) {
          if (l.t === 'node' && l.spread) { if (l.spread !== true) put(`Force ${vecOf(l.spread.f, u.force.f)} ${u.force.label}${l.spread.m.some(x => x) ? ` and moment ${vecOf(l.spread.m, u.moment.f)} ${u.moment.label}` : ''} spread over faces of a solid`, `(${xyz(v(l.spread.at[0], l.spread.at[1], l.spread.at[2]))})`); }
          else if (l.t === 'node') put(`Point load${l.f.slice(0, 3).some(x => x) || !l.f.slice(3).some(x => x) ? ` ${vecOf(l.f.slice(0, 3), u.force.f)} ${u.force.label}` : ''}${l.f.slice(3).some(x => x) ? ` moment ${vecOf(l.f.slice(3), u.moment.f)} ${u.moment.label}` : ''}`, `(${xyz(nodeXYZ(m, l.node))})`);
          else if (l.t === 'line') { const same = l.w1.every((x, i) => Math.abs(x - l.w2[i]) < 1e-9 * (Math.abs(x) + 1)); put(`Line load ${vecOf(l.w1, u.lineLoad.f)}${same ? '' : ` to ${vecOf(l.w2, u.lineLoad.f)}`} ${u.lineLoad.label}${l.sys === 'local' ? ', member axes' : l.sys === 'projected' ? ', per projected length' : ''}`, m.beams[l.el].id); }
          else if (l.t === 'gravity') put(`Self-weight, ${vecOf(l.dir, 1)} g`, 'all elements');
          else if (l.t === 'temp') put(`Temperature ${n4(l.dT / u.temp.f)} ${u.temp.label}${l.gy || l.gz ? `, gradients ${n4(l.gy / u.tempGrad.f)}, ${n4(l.gz / u.tempGrad.f)} ${u.tempGrad.label}` : ''}`, m.beams[l.el].id);
          else if (l.t === 'solidTemp') put(`Temperature ${n4(l.dT / u.temp.f)} ${u.temp.label}`, m.solids![l.el].id);
          else if (l.t === 'face') put(`Pressure ${n4(l.p / u.pressure.f)} ${u.pressure.label}${l.dir ? ` along ${vecOf(l.dir, 1)}` : ' onto the surface'}${l.projected ? ', per projected area' : ''}`, `faces of ${m.solids![l.el].id}`);
          else put(`Area load ${n4(l.p / u.pressure.f)} ${u.pressure.label}${l.dir ? ` along ${vecOf(l.dir, 1)}` : ' normal to the surface'}${l.projected ? ', per projected area' : ''}`, m.shells[l.el].id);
        }
        const list = [...g.values()]; list.slice(0, 40).forEach((x, i) => rows.push([i ? '' : c.name, x.text, x.at.length > 6 ? `${x.at.slice(0, 5).join('; ')}; … (${x.n} in all)` : x.at.join('; ')])); if (list.length > 40) rows.push(['', `… and ${list.length - 40} more different loads`, '']);
      }
      table(['Case', 'Load', 'On'], rows, [0.13, 0.52, 0.35]);
      for (const c of loaded.filter(x => x.list.some(l => l.t === 'node' || l.t === 'line')).slice(0, 4)) draw(m, 170, 34, V => { structure(pdf, m, V, { faint: true }); loadsOn(pdf, m, c.i, V); return `Load case ${c.name}${c.list.some(l => l.t === 'gravity') ? ' (self-weight is not drawn)' : ''}. Arrow lengths are proportional within a kind of load.`; });
      if (m.combos.length) { h2('Load combinations'); table(['Combination', 'Factors'], m.combos.map(c => [c.name, c.factors.map((f, i) => (f ? `${n4(f)} ${m.cases[i]}` : '')).filter(Boolean).join(' + ').replace(/\+ -/g, '− ')]), [0.4, 0.6]); }
    }
  });

  // ---- results
  for (const { name, result: r } of all) {
    const m = r.model, cases = governs(r), labels = labelsOf(m), nl = r.kind === 'spectrum';
    h1(name); p(`${r.nl ? (r.nl.type === 'static' ? 'Nonlinear static analysis' : 'Nonlinear time history analysis') : KIND[r.kind]}${r.stats.freeDofs ? `, ${r.stats.freeDofs} equations` : ''}.${nl ? ' Values are envelopes of absolute values.' : ''}${r.notes.length ? ' ' + r.notes.join(' ') : ''}`);
    if (r.modes.length) { h2(r.kind === 'buckling' ? 'Buckling load factors' : 'Modes'); table(r.kind === 'buckling' ? ['Mode', 'Load factor'] : ['Mode', 'Frequency [Hz]', 'Period [s]'], r.modes.map((q, i) => (r.kind === 'buckling' ? [String(i + 1), n4(q.value)] : [String(i + 1), n4(q.value), n4(1 / q.value)])), r.kind === 'buckling' ? [0.3, 0.7] : [0.3, 0.35, 0.35], { align: right(3) }); }
    if (r.spectrum) { const t = resultTable(r, 0, 7, u); h2('Modal participation'); table(t[0].map(String), t.slice(1).map(x => x.map(q => (typeof q === 'number' ? n4(q) : q))), t[0].map(() => 1), { size: 7.5, align: right(9) }); }
    if (r.pushover) {
      const st = r.pushover.steps; h2('Capacity curve'); p(`Stopped because: ${r.pushover.stop}.`.replace('..', '.')); chart(pdf, st.map(s => s.disp / u.dim.f), st.map(s => s.baseShear / u.force.f), `Control displacement [${u.dim.label}]`, `Base shear [${u.force.label}]`); caption(`Capacity curve of ${name}.`);
      const t = resultTable(r, 0, 6, u); if (t.length > 1) { h2('Plastic hinges in the order they formed'); table(['Order', 'Element', 'End', 'Moment', 'Step', `$M_p$ [${u.moment.label}]`, `Yield moment [${u.moment.label}]`, 'Rotation [rad]'], t.slice(1, 81).map(x => [0, 1, 2, 3, 4, 5, 6, 8].map(i => (typeof x[i] === 'number' ? n4(x[i] as number) : String(x[i])))), [1, 1, 1, 1, 1, 1.4, 1.6, 1.4], { size: 8 }); }
    }
    if (r.nl?.disp) { h2('Load–displacement curve'); p(`Ended because: ${r.nl.stop}.`); chart(pdf, r.nl.disp.map(x => x / u.dim.f), r.nl.shear!.map(x => x / u.force.f), `Control displacement [${u.dim.label}]`, `Lateral load [${u.force.label}]`); caption(`Load–displacement curve of ${name}.`); }
    if (r.history) { h2('Response at the monitored node'); chart(pdf, r.history.t, r.history.monitor.map(x => x / u.dim.f), 'Time [s]', `Displacement [${u.dim.label}]`); caption(`Response history of ${name}.`); }
    const last = r.kind === 'pushover' || r.kind === 'history' || r.nl ? cases.slice(-1) : cases;
    if (!last.length) continue;

    // Displacements and equilibrium of every case.
    if (!nl && r.kind !== 'history') {
      h2(r.kind === 'buckling' ? 'Reference load set: displacements and equilibrium' : 'Displacements and equilibrium');
      const sum = (x: number[]) => x.map(q => n4(q / u.force.f)).join(', ');
      table(['Case', `Largest displacement [${u.dim.label}]`, 'At X, Y, Z', `Sum of loads X, Y, Z [${u.force.label}]`, `Sum of reactions [${u.force.label}]`, 'Error'], r.cases.slice(0, 80).map(c => { const d = post.maxDisplacement(c), clean = (x: number[]) => x.map(q => (Math.abs(q) < 1e-9 * Math.max(...x.map(Math.abs)) ? 0 : q)); return [c.name, D(d.value), xyz(nodeXYZ(m, d.node)), sum(clean(c.equilibrium.applied)), sum(clean(c.equilibrium.reactions)), c.equilibrium.relError < 1e-6 ? '< 1e-6' : c.equilibrium.relError.toExponential(1)]; }), [0.2, 0.15, 0.16, 0.2, 0.2, 0.09], { size: 8 });
    }
    let dBest = last[0]; for (const c of last) if (post.maxDisplacement(c).value > post.maxDisplacement(dBest).value) dBest = c;
    if (!nl && post.maxDisplacement(dBest).value > 0) draw(m, 170, 32, V => { const s = deflected(pdf, m, dBest, V), d = post.maxDisplacement(dBest); return `Deflected shape, ${dBest.name}, displacements drawn ${n4(s)} times larger. The largest is ${D(d.value)} ${u.dim.label}.`; });

    // Reactions: each case if that stays readable, else the largest and smallest.
    const sup = m.supports.filter(s => shown(m, s)), rf = (c: CaseResult, s: FESupport) => post.nodeReaction(c, s.node), small = 1e-9 * Math.max(1e-300, ...last.flatMap(c => sup.flatMap(s => rf(c, s).slice(0, 3).map(Math.abs)))), R = (x: number, d: number) => (Math.abs(x) <= small * (d < 3 ? 1 : 10) ? '0' : d < 3 ? F(x) : M(x));
    if (sup.length) {
      h2('Support reactions'); const many = sup.length > 24, tag = (s: FESupport) => `${labels.get(s.node) ?? ''}${many ? ` (${xyz(nodeXYZ(m, s.node))})` : ''}`, head = ['$R_x$', '$R_y$', '$R_z$'].map(t => `${t} [${u.force.label}]`).concat(['$M_x$', '$M_y$', '$M_z$'].map(t => `${t} [${u.moment.label}]`));
      if (sup.length * last.length <= 90) table(['Case', 'Support', ...head], last.flatMap(c => sup.map((s, i) => [i ? '' : c.name, tag(s), ...rf(c, s).map(R)])), many ? [0.13, 0.2, 0.11, 0.11, 0.11, 0.115, 0.115, 0.115] : [0.2, 0.1, 0.115, 0.115, 0.115, 0.115, 0.115, 0.115], { size: 8, align: right(8, 2) });
      else { p(`Smallest and largest value of each reaction over ${plural(last.length, 'case')}.`); table(['Support', '', ...head], sup.slice(0, 200).flatMap(s => [Math.min, Math.max].map((f, i) => [i ? '' : tag(s), i ? 'max' : 'min', ...DOF.map((_, d) => R(f(...last.map(c => rf(c, s)[d])), d))])), [many ? 0.2 : 0.12, 0.07, 0.13, 0.13, 0.13, 0.13, 0.13, 0.13], { size: 8, align: right(8, 2) }); }
    }

    // Member forces: extremes by member ID, with the case that gives them, and diagrams.
    if (m.beams.length) {
      const N = 10, peak = [0, 0, 0, 0, 0, 0], ext = new Map<string, { min: number; max: number; cmin: string; cmax: string }[]>(), at: { c: CaseResult; x: number }[] = Array.from({ length: 6 }, () => ({ c: last[0], x: 0 }));
      for (const c of last) m.beams.forEach((b, e) => { let g = ext.get(b.id); if (!g) ext.set(b.id, g = Array.from({ length: 6 }, () => ({ min: Infinity, max: -Infinity, cmin: '', cmax: '' }))); for (const f of post.memberStations(m, c, e, N).f) for (let k = 0; k < 6; k++) { const x = f[k], q = g[k]; if (x < q.min) { q.min = x; q.cmin = c.name; } if (x > q.max) { q.max = x; q.cmax = c.name; } if (Math.abs(x) > peak[k]) peak[k] = Math.abs(x); if (Math.abs(x) > Math.abs(at[k].x)) at[k] = { c, x }; } });
      const fMax = Math.max(peak[0], peak[1], peak[2]), mMax = Math.max(peak[3], peak[4], peak[5]), keep = [0, 1, 2, 3, 4, 5].filter(k => peak[k] > (k < 3 ? 1e-6 * fMax : Math.max(1e-6 * mMax, 1e-9 * fMax)));
      if (keep.length) {
        h2('Member forces'); p(`Smallest and largest values along the members of each ID${last.length > 1 ? ', over all cases' : `, ${last[0].name}`}.`);
        table(['ID', 'Force', 'Smallest', ...(last.length > 1 ? ['Case'] : []), 'Largest', ...(last.length > 1 ? ['Case'] : [])], [...ext].slice(0, 80).flatMap(([id, g]) => keep.map((k, i) => { const un = k < 3 ? u.force : u.moment, z = (x: number) => (Math.abs(x) < 1e-7 * peak[k] ? '0' : n4(x / un.f)); return [i ? '' : id, `${FORCE_TEX[k]} [${un.label}]`, z(g[k].min), ...(last.length > 1 ? [g[k].cmin] : []), z(g[k].max), ...(last.length > 1 ? [g[k].cmax] : [])]; })), last.length > 1 ? [0.14, 0.15, 0.13, 0.225, 0.13, 0.225] : [0.25, 0.25, 0.25, 0.25], { size: 8, align: last.length > 1 ? ['left', 'left', 'right', 'left', 'right', 'left'] : ['left', 'left', 'right', 'right'] });
        if (!nl) for (const k of [0, 2, 1, 4, 5].filter(k => keep.includes(k) && peak[k] > 0.02 * (k < 3 ? fMax : mMax))) draw(m, 180, 36, V => { diagram(pdf, m, at[k].c, k, V, u); return `${k === 0 ? 'Axial force' : k < 3 ? 'Shear force' : 'Bending moment'} ${FORCE_TEX[k]} in ${k < 3 ? u.force.label : u.moment.label}, ${at[k].c.name}${last.length > 1 ? ', the case with the largest value' : ''}. Blue is positive, red negative.`; });
      }
      if (o.members) {
        h2(`End forces of every element, ${last.length > 1 ? 'all cases' : last[0].name}`); let rows: string[][] = [];
        for (const c of last) m.beams.forEach((b, e) => { const L = post.kinOf(m, e).L; [0, L].forEach((x, i) => rows.push([i ? '' : c.name, i ? '' : `${e + 1} ${b.id}`, i ? 'end' : 'start', ...post.memberForces(m, c, e, x).map((q, k) => (Math.abs(q) < 1e-7 * peak[k] ? '0' : k < 3 ? F(q) : M(q)))])); });
        const cut = rows.length - 1200; if (cut > 0) rows = rows.slice(0, 1200);
        table(['Case', 'Element', 'End', ...FORCES.map((_, k) => `${FORCE_TEX[k]} [${(k < 3 ? u.force : u.moment).label}]`)], rows, [0.17, 0.14, 0.07, 0.1, 0.1, 0.1, 0.1, 0.11, 0.11], { size: 7, align: right(9, 3) }); if (cut > 0) p(`The first 1200 rows are printed; ${cut} more are in the Result Table component on the canvas.`);
      }
    }
    if (m.shells.length) {
      h2('Shell forces and stresses'); p('Smallest and largest value at the element centers, over all cases, in the local axes of each element.');
      const Q: [post.ShellQuantity, string, number, string][] = [['Nx', '$N_x$', u.forcePerLen.f, u.forcePerLen.label], ['Ny', '$N_y$', u.forcePerLen.f, u.forcePerLen.label], ['Nxy', '$N_{xy}$', u.forcePerLen.f, u.forcePerLen.label], ['Mx', '$M_x$', u.momentPerLen.f, u.momentPerLen.label], ['My', '$M_y$', u.momentPerLen.f, u.momentPerLen.label], ['Mxy', '$M_{xy}$', u.momentPerLen.f, u.momentPerLen.label], ['vonMises', 'von Mises stress, top', u.stress.f, u.stress.label]];
      table(['Quantity', 'Smallest', 'Case', 'Largest', 'Case'], Q.map(([q, label, f, un]) => { let a = { x: Infinity, c: '' }, b = { x: -Infinity, c: '' }; for (const c of last) for (let s = 0; s < m.shells.length; s++) { const x = post.shellElementValue(m, c, s, q, 'top'); if (x < a.x) a = { x, c: c.name }; if (x > b.x) b = { x, c: c.name }; } return [`${label} [${un}]`, n4(a.x / f), a.c, n4(b.x / f), b.c]; }), [0.28, 0.14, 0.22, 0.14, 0.22], { size: 8, align: ['left', 'right', 'left', 'right', 'left'] });
    }
    if (m.solids?.length) {
      h2('Stresses in the solids'); p('Smallest and largest mean stress of an element, over all cases, in global axes. Stresses at the surface can be higher.');
      table(['Quantity', 'Smallest', 'Case', 'Largest', 'Case'], (['sxx', 'syy', 'szz', 'sxy', 'syz', 'szx', 'vonMises'] as SolidQuantity[]).map(q => { let a = { x: Infinity, c: '' }, b = { x: -Infinity, c: '' }; for (const c of last) if (c.solidS) for (let e = 0; e < m.solids!.length; e++) { const x = solidElementValue(m, c, e, q); if (x < a.x) a = { x, c: c.name }; if (x > b.x) b = { x, c: c.name }; } return [`${SOLID_TEX[q]} [${u.stress.label}]`, n4(a.x / u.stress.f), a.c, n4(b.x / u.stress.f), b.c]; }), [0.28, 0.14, 0.22, 0.14, 0.22], { size: 8, align: ['left', 'right', 'left', 'right', 'left'] });
    }
  }
  if (!all.length && !lines.length && !checks.length) { h1('Analysis'); p('There is no analysis result on the canvas, or none was chosen for this report.'); }

  // ---- influence lines
  if (lines.length) { h1('Influence lines'); for (const l of lines) { pdf.room(190); p(l.value.title.replace(/\b([VTMRu])([xyz])\b/, '$$$1_$2$$'), { size: 10, bold: true, gap: 4 }); chart(pdf, l.value.s, l.value.y, `Position of the load along the path [${u.len.label}]`, /, in (.+)$/.exec(l.value.title)?.[1] ?? 'per unit load'); caption(`${l.name}. ${l.value.info[2] ?? ''}. The load is 1 ${u.force.label}.`); } }

  // ---- design of all members
  for (const { name, value: t } of reportDesigns(src)) {
    h1(name); p(t.title ?? ''); const last = t.head.length - 1;
    table(t.head, t.rows.slice(0, 400), t.widths ?? t.head.map(() => 1), { size: 8, mark: r => (r[last] === 'OK' ? GOOD : BAD) });
    if (t.rows.length > 400) p(`The 400 members with the largest ratios are printed, of ${t.rows.length}.`);
    if (t.foot) p(t.foot, { size: 8.5, color: MUTED });
  }

  // ---- code checks
  const loadCalcs = checks.filter(c => c.value.calc.result !== undefined), ratios = checks.filter(c => c.value.calc.result === undefined);
  if (loadCalcs.length) {
    h1('Loads by code');
    for (const { name, value } of loadCalcs) {
      const c = value.calc; if (value.figure) pdf.room(value.figure.h * figureScale(pdf, value.figure) + 70); h2(`${name}, ${c.code}`); table(['Given', ''], c.given, [0.2, 0.8]);
      for (const s of c.steps) { pdf.room(56); pdf.paragraph(`${s.title} (${s.ref})`, { size: 9.5, bold: true, gap: 1 }); for (const t of s.lines) p(t, { size: 9, gap: 1.5 }); pdf.y -= 4; }
      table(value.head, value.rows, value.head.map((_, i) => (i ? 0.8 / (value.head.length - 1) : 0.2)), { align: right(value.head.length) });
      p(c.note, { size: 8.5, color: MUTED });
    }
  }
  if (ratios.length) {
    h1('Code checks');
    if (ratios.length > 1) table(['Check', 'Code', 'Ratio', 'Result'], ratios.map(c => [c.name, c.value.calc.code, c.value.calc.ratio.toFixed(3), c.value.calc.ok ? 'OK' : 'not OK']), [0.46, 0.24, 0.14, 0.16], { align: ['left', 'left', 'right', 'left'], mark: r => (r[3] === 'OK' ? GOOD : BAD) });
    const drawn = new Set<RCSection>(); for (const { node, name, value } of ratios) {
      const c = value.calc; if (value.figure) pdf.room(value.figure.h * figureScale(pdf, value.figure) + 70); h2(`${name}, ${c.code}`); const pic = sectionBehind(src, node); if (pic && !drawn.has(pic)) { drawn.add(pic); drawSection(pdf, pic, u); caption(`${pic.name}: the concrete, the bars and the strands, with the outer dimensions in ${u.dim.label}.`); } if (value.figure) { drawFigure(pdf, value.figure); caption(`${value.figure.title}. ${value.figure.caption}`); } table(['Given', ''], c.given, [0.2, 0.8]);
      for (const s of c.steps) { pdf.room(56); pdf.paragraph(`${s.title} (${s.ref})`, { size: 9.5, bold: true, gap: 1 }); for (const t of s.lines) p(t, { size: 9, gap: 1.5 }); pdf.y -= 4; }
      if (node.type === 'fe.story') table(value.head, value.rows.map(r => r.map(x => (x === '✓' ? 'OK' : x === '✗' ? 'not OK' : x))), value.head.map((_, i) => (i ? 0.86 / (value.head.length - 1) : 0.14)), { align: right(value.head.length) });
      if (!c.steps.length) p('No required strength was given, so there is nothing to check.');
      pdf.room(24); if (ofSection(node) && !(c.ratio > 0)) { p(`${value.summary ?? ''}. ${c.ok ? 'The rules checked here are kept.' : 'The rules checked here are not all kept.'}`.replace(/^\. /, ''), { size: 10, bold: true }); p(c.note, { size: 8.5, color: MUTED }); continue; }
      pdf.paragraph(`Largest ratio ${c.ratio.toFixed(3)}: ${c.ok ? 'passes these checks.' : 'does not pass.'}`, { size: 10, bold: true, color: c.ok ? GOOD : BAD, gap: 2 }); p(c.note, { size: 8.5, color: MUTED });
    }
  }

  // ---- basis
  h1('Basis of the calculation');
  p(`Made with Nodal ${o.version}, a free and open-source program (https://hse95.github.io/nodal). Methods and sign conventions are described in its theory manual, and its solver is compared with published solutions in its verification report, both at https://github.com/hse95/nodal.`);
  p('This report prints what was modeled and computed. It does not judge whether the model, the loads or the checks are right or complete for the structure. An engineer must check them before they are used for design.');
  return pdf.build({ title: `${o.title} - calculation report`, author: o.by || 'Nodal' });
}
