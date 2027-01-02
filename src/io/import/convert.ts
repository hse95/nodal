/**
 * From what is in a file to a model in meters: the unit, ends that nearly meet, members that are split where others meet or
 * cross them, members drawn twice, curves in straight pieces. Every change is counted, and what stays unconnected is said.
 */
import { V3, v, add, sub, mul, cross, dot, len, dist, lerp, unit } from '../../geom/vec';
import type { Mesh } from '../../geom/mesh';
import * as cv from '../../geom/curve';
import { boxOf, meshReport } from './poly';
import { As, Converted, count, ImportOptions, LIMITS, MeshReport, OutGroup, OutMember, RawLoad, RawModel, RawSupport, unitOf, Use } from './types';

/** What the file can become, the usual one first. */
export function usesOf(raw: RawModel): Use[] { const m = raw.members.length + raw.arcs.length + raw.shells.length > 0; return raw.bodies.length ? ['geometry', 'solid', 'shell', ...(m ? ['structure' as Use] : [])] : m ? ['structure', 'geometry'] : ['geometry']; }
/** The choices that a file starts with. Ends that lie on another member are joined to it: left apart, the model would be much softer than the drawing means, or not stand at all. */
export const defaultOptions = (raw: RawModel): ImportOptions => ({ tol: 0.001, split: 'meet', arc: 15, standUp: false, toOrigin: true, supports: 'file', as: {}, use: usesOf(raw)[0] });

/** A grid of cells that holds numbers by position. */
class Grid {
  private m = new Map<string, number[]>();
  constructor(private s: number) {}
  private k(x: number, y: number, z: number): string { return `${x},${y},${z}`; }
  put(p: V3, i: number): void { const k = this.k(Math.floor(p.x / this.s), Math.floor(p.y / this.s), Math.floor(p.z / this.s)), l = this.m.get(k); if (l) l.push(i); else this.m.set(k, [i]); }
  near(p: V3): number[] { const x = Math.floor(p.x / this.s), y = Math.floor(p.y / this.s), z = Math.floor(p.z / this.s), o: number[] = []; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) { const l = this.m.get(this.k(x + a, y + b, z + c)); if (l) o.push(...l); } return o; }
  line(a: V3, b: V3, i: number): void { const n = Math.max(1, Math.ceil(dist(a, b) / this.s * 2)), seen = new Set<string>(); for (let j = 0; j <= n; j++) { const p = lerp(a, b, j / n), k = this.k(Math.floor(p.x / this.s), Math.floor(p.y / this.s), Math.floor(p.z / this.s)); if (seen.has(k)) continue; seen.add(k); const l = this.m.get(k); if (l) l.push(i); else this.m.set(k, [i]); } }
  cells(): IterableIterator<number[]> { return this.m.values(); }
}
const key2 = (a: number, b: number): string => (a < b ? `${a}_${b}` : `${b}_${a}`);

export function convert(raw0: RawModel, o: ImportOptions): Converted {
  const chosen = raw0.ask?.choices.find(c => c.key === o.answer), raw1 = chosen?.model ?? raw0, raw = o.other && raw1.other ? raw1.other.model : raw1, unitNow = unitOf(o.unit, raw), f = unitNow.f, warnings: string[] = [...raw.warnings], assumed = raw.assumed.filter(a => o.use === 'structure' || /straight pieces/.test(a)), facts = [...raw.facts];
  // ---- size, place and turn
  const box = { min: v(Infinity, Infinity, Infinity), max: v(-Infinity, -Infinity, -Infinity) }, see = (p: V3) => boxOf([p.x * f, p.y * f, p.z * f], box.min, box.max);
  for (const m of raw.members) { see(m.a); see(m.b); } for (const a of raw.arcs) { see(a.p0); see(a.p1); } for (const s of raw.shells) for (let i = 0; i < s.mesh.v.length; i += 3) see(v(s.mesh.v[i], s.mesh.v[i + 1], s.mesh.v[i + 2])); for (const b of raw.bodies) for (let i = 0; i < b.v.length; i += 3) see(v(b.v[i], b.v[i + 1], b.v[i + 2])); raw.points.forEach(see);
  const diag = Math.max(1e-9, len(sub(box.max, box.min))), flat = Math.max(Math.abs(box.min.z), Math.abs(box.max.z)) < 1e-6 * diag + 1e-9, far = Math.max(...[box.min, box.max].flatMap(p => [p.x, p.y, p.z]).map(Math.abs)), away = far > 1000 && far > 10 * diag;
  const shift = away && o.toOrigin ? v(-Math.floor(box.min.x), -Math.floor(box.min.y), -Math.floor(box.min.z)) : null, stand = o.standUp && flat;
  if (away) warnings.push(shift ? `The model lies ${Math.round(far).toLocaleString('en-US')} m from the origin, as site coordinates do. It is moved by ${[shift.x, shift.y, shift.z].map(x => x.toLocaleString('en-US')).join(', ')} m.` : `The model lies ${Math.round(far).toLocaleString('en-US')} m from the origin: small lengths lose digits there.`);
  const turn = (p: V3): V3 => (stand ? v(p.x, -p.z, p.y) : p), T = (p: V3): V3 => { const q = v(p.x * f, p.y * f, p.z * f); return turn(shift ? add(q, shift) : q); }, as = (g: number): As => o.as[g] ?? raw.groups[g].as, isLine = (a: As) => a !== 'shell' && a !== 'out';

  // ---- members in straight pieces
  interface M { a: V3; b: V3; g: number; up?: V3; name?: string; id: number }
  const use = o.use, mem: M[] = []; let zero = 0;
  if (use === 'structure' || use === 'geometry') {
    for (const m of raw.members) if (isLine(as(m.g))) mem.push({ a: T(m.a), b: T(m.b), g: m.g, ...(m.up ? { up: turn(m.up) } : {}), name: m.name, id: mem.length });
    let curved = 0;
    for (const r of raw.arcs) { if (!isLine(as(r.g))) continue; const n = Math.max(1, Math.ceil(r.sweep * 180 / Math.PI / Math.max(1, o.arc) - 1e-9)); curved++; let last = r.p0; for (let i = 1; i <= n; i++) { const t = r.sweep * i / n, p = i === n ? r.p1 : add(r.c, add(mul(r.x, Math.cos(t)), mul(r.y, Math.sin(t)))); mem.push({ a: T(last), b: T(p), g: r.g, id: mem.length }); last = p; } }
    if (curved && use === 'structure') assumed.push(`${count(curved, 'arc or circle', 'arcs and circles')} in straight pieces of at most ${o.arc}°.`);
  }

  // ---- ends that are one point. Columns keep their place and others come to them; then the longer member leads.
  const tol = Math.max(o.tol, 1e-6), vertical = mem.map(m => { const d = sub(m.b, m.a), L = len(d); return L > 0 && Math.abs(d.z) > 0.996 * L; }), L0 = mem.map(m => dist(m.a, m.b)), order = mem.map((_, i) => i).sort((i, j) => Number(vertical[j]) - Number(vertical[i]) || L0[j] - L0[i] || i - j);
  const nodes: V3[] = [], grid = new Grid(tol * 1.0001), ends: [number, number][] = mem.map(() => [-1, -1]); let merged = 0, moved = 0, farthest = 0;
  const nearest = (p: V3, not = -1): number => { let best = -1, d = tol; for (const j of grid.near(p)) { const q = dist(nodes[j], p); if (j !== not && q <= d) { d = q; best = j; } } return best; }, make = (p: V3): number => { nodes.push(p); grid.put(p, nodes.length - 1); return nodes.length - 1; };
  for (const i of order) for (const e of [0, 1] as const) {
    const p = e ? mem[i].b : mem[i].a; if (L0[i] <= 1e-9) continue; let j = nearest(p, e ? ends[i][0] : -1);
    if (j < 0) j = make(p); else { const d = dist(nodes[j], p); if (d > 1e-6) { merged++; farthest = Math.max(farthest, d); } } ends[i][e] = j;
  }
  // ---- members that others meet or cross
  const live = mem.map((_, i) => i).filter(i => { if (L0[i] <= 1e-9 || ends[i][0] === ends[i][1]) { zero++; return false; } return true; }), deg = new Int32Array(nodes.length), hasCol = new Uint8Array(nodes.length + 1); for (const i of live) for (const j of ends[i]) { deg[j]++; if (vertical[i]) hasCol[j] = 1; }
  const at = new Map<number, number[]>(); for (const i of live) for (const j of ends[i]) { const l = at.get(j); if (l) l.push(i); else at.set(j, [i]); }
  const A = (i: number) => nodes[ends[i][0]], B = (i: number) => nodes[ends[i][1]], mid = [...live].map(i => L0[i]).sort((a, b) => a - b)[Math.floor(live.length / 2)] ?? 1, size = Math.max(2 * tol, mid, diag / 2000), lines = new Grid(size); for (const i of live) lines.line(A(i), B(i), i);
  const cuts = new Map<number, { t: number; n: number }[]>(), put = (i: number, t: number, n: number) => { const l = cuts.get(i); if (l) { if (!l.some(c => c.n === n)) l.push({ t, n }); } else cuts.set(i, [{ t, n }]); }; let touching = 0, crossing = 0, splitN = 0;
  /** An end beside the last stretch of a member, farther from its end point than the distance but near its axis, goes to that end point. */
  const alias = new Map<number, number>(), real = (n: number): number => { while (alias.has(n)) n = alias.get(n)!; return n; };
  const first = nodes.length;
  for (let n = 0; n < first; n++) {
    if (!deg[n] || alias.has(n)) continue; let hit = 0; const seen = new Set<number>();
    for (const i of lines.near(nodes[n])) {
      if (seen.has(i) || ends[i].includes(n)) continue; seen.add(i); const a = A(i), b = B(i), L = dist(a, b), c = cv.closestPointOnSegment(nodes[n], a, b), d = dist(c.q, nodes[n]); if (d > tol) continue;
      if (c.t * L <= tol || (1 - c.t) * L <= tol) { const e = ends[i][c.t < 0.5 ? 0 : 1]; if (o.split !== 'none' && !hasCol[n] && e !== n && !(at.get(n) ?? []).some(m => ends[m].includes(e))) { const far = dist(nodes[e], nodes[n]); merged++; farthest = Math.max(farthest, far); alias.set(n, e); for (const m of at.get(n) ?? []) { ends[m] = ends[m].map(q => (q === n ? e : q)) as [number, number]; (at.get(e) ?? at.set(e, []).get(e)!).push(m); } hit = 0; break; } continue; }
      hit++;
      if (o.split !== 'none') { put(i, c.t, n); if (hit === 1 && !hasCol[n] && d > 1e-6) { merged++; farthest = Math.max(farthest, d); nodes[n] = c.q; } }
    }
    if (hit && !alias.has(n)) touching++;
  }
  const pairs = new Set<string>(); let overlaps = 0;
  /** Two members on one line that share a part of it, but not all. */
  const along = (i: number, j: number): boolean => { const a = A(i), d = sub(B(i), a), L = len(d), t = [A(j), B(j)].map(p => dot(sub(p, a), d) / L), lo = Math.max(0, Math.min(...t)), hi = Math.min(L, Math.max(...t)), M = dist(A(j), B(j)); return hi - lo > Math.max(2 * tol, 1e-6 * L) && [A(j), B(j)].every(p => len(cross(sub(p, a), d)) / L <= Math.max(tol, 1e-9 * M)) && !(ends[i].includes(ends[j][0]) && ends[i].includes(ends[j][1])); };
  for (const l of lines.cells()) for (let x = 0; x < l.length && pairs.size < 3e6; x++) for (let y = x + 1; y < l.length; y++) {
    const i = l[x], j = l[y], k = key2(i, j); if (pairs.has(k)) continue; pairs.add(k); if (along(i, j)) { overlaps++; continue; } if (ends[i].some(e => ends[j].includes(e))) continue;
    const r = cv.segSegClosest(A(i), B(i), A(j), B(j)), Li = dist(A(i), B(i)), Lj = dist(A(j), B(j)); if (r.d > tol || r.s * Li <= tol || (1 - r.s) * Li <= tol || r.t * Lj <= tol || (1 - r.t) * Lj <= tol) continue; if (len(cross(sub(B(i), A(i)), sub(B(j), A(j)))) < 1e-6 * Li * Lj) continue;
    // A node of one member that already lies on the other joins them.
    const known = (cuts.get(i) ?? []).find(c => dist(nodes[c.n], r.a) <= 2 * tol && (cuts.get(j) ?? []).some(q => q.n === c.n)); if (known) continue;
    crossing++; if (o.split === 'cross') { const p = vertical[j] && !vertical[i] ? r.b : r.a; let n = nearest(p); if (n < 0) n = make(p); if (!ends[i].includes(n)) put(i, r.s, n); if (!ends[j].includes(n)) put(j, r.t, n); }
  }
  // ---- pieces; the same piece twice is one
  const pieces: { i: number; n0: number; n1: number; first: boolean; last: boolean }[] = [], have = new Map<string, number>(); let duplicates = 0, unlike = 0, shared = 0; const kind = (i: number): string => { const g = raw.groups[mem[i].g]; return JSON.stringify([as(mem[i].g), g.section, g.material?.label, g.rel]); };
  const whole = new Map<string, number>();
  for (const i of live) {
    // The same member twice, from end to end.
    const w = key2(ends[i][0], ends[i][1]), twin = whole.get(w); if (twin !== undefined) { duplicates++; if (kind(twin) !== kind(i)) unlike++; continue; } whole.set(w, i);
    const c = (cuts.get(i) ?? []).sort((p, q) => p.t - q.t), chain = [ends[i][0], ...c.map(q => real(q.n)), ends[i][1]].filter((n, k, l) => k === 0 || n !== l[k - 1]); if (chain.length > 2) splitN++;
    for (let k = 0; k + 1 < chain.length; k++) { const h = key2(chain[k], chain[k + 1]); const old = have.get(h); if (old !== undefined) { shared++; if (kind(old) !== kind(i)) unlike++; continue; } have.set(h, i); pieces.push({ i, n0: chain[k], n1: chain[k + 1], first: k === 0, last: k + 2 === chain.length }); }
  }
  moved = merged;
  // ---- shells: corners on a node take its place
  const weld = Math.min(tol, 0.01), shellNode = (p: V3): number => { let best = -1, d = weld; for (const j of grid.near(p)) { const q = dist(nodes[j], p); if (q <= d) { d = q; best = j; } } return best < 0 ? make(p) : best; };
  const meshes = new Map<number, Mesh>(), used = new Set<number>(pieces.flatMap(p => [p.n0, p.n1])), memberNodes = new Set(used), up: number[] = [], root = (i: number): number => { while ((up[i] ??= i) !== i) i = up[i] = up[up[i]] ?? up[i]; return i; }, tie = (a: number, b: number) => { up[root(a)] = root(b); };
  for (const p of pieces) tie(p.n0, p.n1);
  let plates = 0;
  if (use === 'structure' || use === 'geometry') for (const s of raw.shells) {
    if (as(s.g) !== 'shell') continue; plates++; let m = meshes.get(s.g); if (!m) meshes.set(s.g, m = { k: 'mesh', v: [], f: [] }); const ix = new Map<number, number>();
    for (const q of s.mesh.f) { const ns = q.map(i => { let n = ix.get(i); if (n === undefined) { n = shellNode(T(v(s.mesh.v[3 * i], s.mesh.v[3 * i + 1], s.mesh.v[3 * i + 2]))); ix.set(i, n); } return n; }).filter((n, k, l) => n !== l[(k + l.length - 1) % l.length]); if (new Set(ns).size < 3) { zero++; continue; } ns.forEach(n => { used.add(n); tie(n, ns[0]); }); const o0 = m.v.length / 3; for (const n of ns) m.v.push(nodes[n].x, nodes[n].y, nodes[n].z); m.f.push(ns.map((_, k) => o0 + k)); }
  }
  for (const [g, m] of meshes) meshes.set(g, joinSame(m));

  // ---- groups
  const groups: OutGroup[] = raw.groups.map((g, index) => ({ ...g, as: as(index), index, members: [], mesh: meshes.get(index) ?? null, length: 0, area: 0, count: 0 }));
  let length = 0, shortest = Infinity, longest = 0;
  for (const p of pieces) { const m = mem[p.i], g = groups[m.g], L = dist(nodes[p.n0], nodes[p.n1]), out: OutMember & { ends?: [boolean, boolean] } = { a: nodes[p.n0], b: nodes[p.n1], ...(m.up ? { up: m.up } : {}), ...(m.name ? { name: m.name } : {}) }; if (g.rel) out.ends = [p.first, p.last]; g.members.push(out); g.length += L; g.count++; length += L; shortest = Math.min(shortest, L); longest = Math.max(longest, L); }
  for (const [g, m] of meshes) { groups[g].count = m.f.length; for (const q of m.f) { const P = (i: number) => v(m.v[3 * i], m.v[3 * i + 1], m.v[3 * i + 2]); for (let k = 1; k + 1 < q.length; k++) groups[g].area += len(cross(sub(P(q[k]), P(q[0])), sub(P(q[k + 1]), P(q[0])))) / 2; } }
  raw.members.forEach(m => { if (as(m.g) === 'out') groups[m.g].count++; }); raw.shells.forEach(s => { if (as(s.g) === 'out') groups[s.g].count++; }); raw.arcs.forEach(s => { if (as(s.g) === 'out') groups[s.g].count++; });

  // ---- supports and loads
  const now = new Int32Array(nodes.length); for (const p of pieces) { now[p.n0]++; now[p.n1]++; }
  const snap = (p: V3): V3 | null => { let best: V3 | null = null, d = Math.max(tol, 0.002); for (const j of grid.near(p)) if (used.has(j)) { const q = dist(nodes[j], p); if (q <= d) { d = q; best = nodes[j]; } } return best; };
  let supports: RawSupport[] = [], loose = 0; const loads: RawLoad[] = [];
  for (const s of raw.supports) { const p = T(s.p), q = snap(p); if (!q) { loose++; continue; } supports.push({ p: q, cond: s.cond }); } if (loose) warnings.push(`${count(loose, 'support')} of the file ${loose === 1 ? 'touches' : 'touch'} no member and ${loose === 1 ? 'is' : 'are'} left out.`);
  if (o.supports !== 'file') { supports = []; const low = new Map<number, number>(); for (const p of pieces) { const d = nodes[p.n1].z - nodes[p.n0].z, L = dist(nodes[p.n0], nodes[p.n1]), b = d > 0.05 * L ? [1, -1] : d < -0.05 * L ? [-1, 1] : [0, 0]; for (const [n, x] of [[p.n0, b[0]], [p.n1, b[1]]]) low.set(n, Math.min(low.get(n) ?? 1, x)); } for (const [n, x] of low) if (x > 0) supports.push({ p: nodes[n], cond: o.supports }); if (!supports.length && pieces.length) warnings.push('No member stands on a lower end, so no supports are added.'); }
  let lost = 0; const names = new Set(pieces.map(p => mem[p.i].name)); for (const l of raw.loads) { if (l.kind === 'point') { const q = snap(T(l.p)); if (q) loads.push({ ...l, p: q, f: turn(l.f), m: turn(l.m) }); else lost++; } else if (l.kind === 'weight') { if (pieces.length || meshes.size) loads.push({ ...l, g: turn(l.g) }); } else if (l.members.some(m => names.has(m))) loads.push({ ...l, q: turn(l.q) }); else lost++; } if (lost) warnings.push(`${count(lost, 'load')} of the file ${lost === 1 ? 'acts' : 'act'} on nothing that is imported and ${lost === 1 ? 'is' : 'are'} left out.`);

  // ---- surfaces
  let bodies: Mesh[] = [], report: MeshReport | null = null; if (raw.bodies.length && use !== 'structure') { const r = reported(raw.bodies), at = [shift?.x ?? 0, shift?.y ?? 0, shift?.z ?? 0]; report = { ...r.report, size: mul(r.report.size, f), volume: r.report.volume * f ** 3, area: r.report.area * f * f }; bodies = (use === 'geometry' && !report.closed ? raw.bodies : r.bodies).map(b => ({ ...b, v: b.v.map((x, i) => x * f + at[i % 3]) })); }
  const points = use === 'geometry' ? raw.points.map(T) : [], foot = new Set(pieces.filter(p => vertical[p.i]).map(p => (nodes[p.n0].z < nodes[p.n1].z ? p.n0 : p.n1))),
    free = [...memberNodes].filter(n => now[n] === 1 && !foot.has(n) && !supports.some(s => s.p === nodes[n])).length, parts = new Set([...used].map(root)).size;
  const out = { min: v(Infinity, Infinity, Infinity), max: v(-Infinity, -Infinity, -Infinity) }; for (const n of used) boxOf([nodes[n].x, nodes[n].y, nodes[n].z], out.min, out.max); for (const b of bodies) boxOf(b.v, out.min, out.max); for (const p of points) boxOf([p.x, p.y, p.z], out.min, out.max); if (!Number.isFinite(out.min.x)) { out.min = v(); out.max = v(); }
  const loose2: any[] = use === 'geometry' ? geometryOf(raw, T, as) : [];

  // ---- what to say
  const big = Math.max(out.max.x - out.min.x, out.max.y - out.min.y, out.max.z - out.min.z), structure = use === 'structure';
  if (big > 3000) warnings.push(`The model is ${Math.round(big).toLocaleString('en-US')} m long. Is the unit right?`); else if (big > 0 && big < (structure ? 0.2 : 0.002)) warnings.push(`The model is only ${(big * 1000).toPrecision(2)} mm long. Is the unit right?`);
  if (structure && pieces.length) {
    if (touching && o.split !== 'none') warnings.push(`${count(touching, 'end')} ${touching === 1 ? 'lies' : 'lie'} on another member between its ends. That member is split there, so that ${touching === 1 ? 'the two are' : 'they are'} joined. If they only pass each other, choose “No” at Split members.`);
    if (overlaps && o.split === 'none') warnings.push(`${count(overlaps, 'pair')} of members overlap: they lie on the same line over a part of their length, where the stiffness of both counts. Split members where others meet them to keep the common part once.`);
    if (shared) warnings.push(`${count(shared, 'piece')} of members ${shared === 1 ? 'lies' : 'lie'} on top of another member on the same line (an overlap). ${shared === 1 ? 'It is' : 'They are'} kept once.`);
    if (unlike) warnings.push(`${count(unlike, 'member')} that ${unlike === 1 ? 'was' : 'were'} removed because another one lies in the same place had another section, material or type. The first one in the file stays: check which one is meant.`);
    if (touching && o.split === 'none') warnings.push(`${count(touching, 'joint')} ${touching === 1 ? 'lies' : 'lie'} on a member between its ends, without connection. Split members where others meet them to join ${touching === 1 ? 'it' : 'them'}.`);
    if (crossing && o.split !== 'cross') warnings.push(`${count(crossing, 'pair')} of members cross without connection.`);
    if (parts > 1) warnings.push(`The model is in ${parts} separate parts. Each needs supports of its own.`);
    if (free) warnings.push(`${count(free, 'member end')} ${free === 1 ? 'meets' : 'meet'} no other member${raw.format === 'IFC' && !raw.label?.startsWith('Structural') && o.tol < 0.05 ? '. In a building model the axes of members seldom meet: join ends within a larger distance' : ''}.`);
    if (shortest < 0.02 && longest > 1) warnings.push(`The shortest member is ${(shortest * 1000).toPrecision(2)} mm long. Very short members make a model badly conditioned.`);
    if (farthest > 0.05) warnings.push(`Ends were moved by up to ${Math.round(farthest * 1000)} mm to join them: forces from eccentric joints are lost.`);
  }
  if (use === 'geometry' && raw.supports.length + raw.loads.length + raw.groups.filter(g => g.section || g.rel).length) warnings.push('Geometry only: sections, materials, releases, supports and loads of the file are left out.');
  if ((use === 'shell' || use === 'solid') && raw.points.length) warnings.push(`${count(raw.points.length, 'point')} of the file ${raw.points.length === 1 ? 'is' : 'are'} left out: only the surfaces are used.`);
  if (structure && raw.points.length) warnings.push(`${count(raw.points.length, 'point')} of the file ${raw.points.length === 1 ? 'is' : 'are'} left out: a point is not a member. Choose “Geometry only” to bring ${raw.points.length === 1 ? 'it' : 'them'} in.`);
  if (report) {
    if (report.overlaps) warnings.push(`${count(report.overlaps, 'pair')} of bodies overlap: they fill the same space, and the volume counts it twice. Join the bodies into one in the program they come from${use === 'solid' ? ': solid elements would lie in each other there' : ''}.`);
    if (report.selfCrossing) warnings.push(`${count(report.selfCrossing, 'body', 'bodies')} ${report.selfCrossing === 1 ? 'crosses' : 'cross'} ${report.selfCrossing === 1 ? 'itself' : 'themselves'}: the surface passes through itself, and its volume is not certain. Repair it in the program it comes from.`);
    if (!report.checked) warnings.push('This surface is too large to look for bodies that overlap. If it has several bodies, make sure that they do not.');
    if (report.dropped) assumed.push(`${count(report.dropped, 'face')} without area ${report.dropped === 1 ? 'is' : 'are'} left away.`);
  }
  if ((use === 'shell' || use === 'solid') && raw.members.length) warnings.push(`${count(raw.members.length, 'line')} of the file ${raw.members.length === 1 ? 'is' : 'are'} left out: only the surfaces are used.`);
  if (structure && raw.bodies.length) warnings.push(`${count(raw.bodies.length, 'surface')} of the file ${raw.bodies.length === 1 ? 'is' : 'are'} left out: only the lines are used.`);
  if (report && use !== 'geometry' && use !== 'shell' && !report.closed) warnings.push(`The surface is not closed (${[report.open && count(report.open, 'open edge'), report.tangled && `${count(report.tangled, 'edge')} with more than two faces`, report.flipped && `${count(report.flipped, 'edge')} where the faces point to different sides`].filter(Boolean).join(', ')}). It cannot be filled with solid elements: repair it in the program it comes from.`);
  let blocked = ''; const ask = raw0.ask && { text: raw0.ask.text, choices: raw0.ask.choices.map(c => ({ key: c.key, label: c.label })), ...(chosen ? { answer: chosen.key } : {}) }; const faces = [...meshes.values()].reduce((s, m) => s + m.f.length, 0), bf = bodies.reduce((s, b) => s + b.f.length, 0);
  if (structure && pieces.length > LIMITS.members) blocked = `This is more than Nodal takes on at once: ${count(pieces.length, 'member')}, the limit is ${LIMITS.members.toLocaleString('en-US')}. Leave groups out below, or export fewer layers.`;
  else if (structure && faces > LIMITS.shellFaces) blocked = `This is more than Nodal takes on at once: ${count(faces, 'shell face')}, the limit is ${LIMITS.shellFaces.toLocaleString('en-US')}. Leave groups out below.`;
  else if (bf > LIMITS.bodyFaces) blocked = `This surface has ${count(bf, 'face')}; the limit is ${LIMITS.bodyFaces.toLocaleString('en-US')}. Make it coarser in the program it comes from.`;
  else if (structure && !pieces.length && !faces) blocked = 'Nothing is left to import: every group is left out.';
  else if (!structure && !bodies.length && !points.length && !loose2.length) blocked = 'There is nothing of this kind in the file.';
  if (ask && !chosen) blocked = `${ask.text} Choose one of these first: ${ask.choices.map(c => c.label).join('; ')}.`;
  return {
    format: raw.format, name: raw.name, use, unit: unitNow, groups, bodies, points, loose: loose2, supports, loads, mesh: report,
    stats: { members: pieces.length, nodes: used.size, shells: faces, plates, sections: new Set(groups.filter(g => g.members.length).map(g => JSON.stringify(g.section) ?? 'none')).size, length, shortest: Number.isFinite(shortest) ? shortest : 0, longest, min: out.min, max: out.max, parts, free, ends: 2 * pieces.length, touching, crossing, merged, moved: farthest, duplicates, zero, split: splitN, overlaps: overlaps + shared, unlike },
    facts, assumed, warnings, skipped: raw.skipped, flat, shift, blocked, ...(ask ? { ask } : {}),
  };
}
/** The report of a surface in the unit of its file. It is the same for every choice, so it is made once. */
const reports = new WeakMap<Mesh[], ReturnType<typeof meshReport>>();
function reported(list: Mesh[]): ReturnType<typeof meshReport> { let r = reports.get(list); if (!r) reports.set(list, r = meshReport(list, LIMITS.bodyFaces)); return r; }
/** Corners at one place become one vertex, so that the shells of a group share their edges. */
function joinSame(m: Mesh): Mesh { const at = new Map<string, number>(), vs: number[] = [], f = m.f.map(q => q.map(i => { const k = `${m.v[3 * i]},${m.v[3 * i + 1]},${m.v[3 * i + 2]}`; let j = at.get(k); if (j === undefined) { j = vs.length / 3; at.set(k, j); vs.push(m.v[3 * i], m.v[3 * i + 1], m.v[3 * i + 2]); } return j; })); return { k: 'mesh', v: vs, f }; }
/** Lines, arcs, meshes and points as they are drawn, for use as loose geometry. */
function geometryOf(raw: RawModel, T: (p: V3) => V3, as: (g: number) => As): any[] {
  const out: any[] = raw.members.filter(m => as(m.g) !== 'out').map(m => cv.line(T(m.a), T(m.b)));
  for (const r of raw.arcs) {
    if (as(r.g) === 'out') continue; const c = T(r.c), x = sub(T(add(r.c, r.x)), c), y = sub(T(add(r.c, r.y)), c), R = len(x);
    if (Math.abs(len(y) - R) < 1e-9 * R && Math.abs(dot(x, y)) < 1e-9 * R * R) out.push({ k: 'arc', plane: { k: 'plane', o: c, x: unit(x), y: unit(y), z: unit(cross(x, y)) }, r: R, a0: 0, a1: r.sweep } as cv.Arc);
    else out.push(cv.polyline(Array.from({ length: 49 }, (_, i) => { const t = r.sweep * i / 48; return add(c, add(mul(x, Math.cos(t)), mul(y, Math.sin(t)))); })));
  }
  for (const s of raw.shells) if (as(s.g) !== 'out') { const vs: number[] = []; for (let i = 0; i < s.mesh.v.length; i += 3) { const p = T(v(s.mesh.v[i], s.mesh.v[i + 1], s.mesh.v[i + 2])); vs.push(p.x, p.y, p.z); } out.push({ k: 'mesh', v: vs, f: s.mesh.f }); }
  return out;
}
