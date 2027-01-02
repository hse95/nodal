/**
 * Section constants of thin-walled sections made of flat plates: A, centroid, Iy, Iz, Iyz, J, the warping constant Cw, the
 * shear center, and the constants βy and βz of unsymmetric sections (Wagner terms). Open sections and sections with one cell.
 *
 * Theory: V. Z. Vlasov, Thin-Walled Elastic Beams (1961), chapter I (sectorial coordinate); N. S. Trahair, Flexural-Torsional
 * Buckling of Structures (1993); S. P. Timoshenko and J. M. Gere, Theory of Elastic Stability (1961), chapter 5.
 *
 * Axes as in the rest of Nodal: x along the member, y and z in the section, (x, y, z) right-handed, moments in the signs of the
 * member diagrams (My > 0: tension at −z; Mz > 0: tension at −y).
 *
 * The sectorial coordinate ω is the longitudinal displacement for a unit rate of twist, U = −ω φ'. On the middle line of a
 * plate dω/ds is the distance ρ of the plate from the shear center; through the thickness ω changes by n·s, with s measured from
 * the foot of the perpendicular. The second part is the only warping of angles, tees and cruciforms: it gives b³t³/36 for a
 * plate whose end is the shear center and b³t³/144 for one with the shear center in the middle, the values behind Cw in the
 * AISC tables. All integrals are exact for rectangles (Gauss points).
 *
 * βy = (1/Iy)∫z(y² + z²)dA − 2 zs and βz = (1/Iz)∫y(y² + z²)dA − 2 ys for principal axes. The buckling analysis does not use
 * them but the integrals Py = ∫y r² dA and Pz = ∫z r² dA (r from the shear center), which also hold for other axes.
 */
import type { Section } from '../fe/model';
import { shapeOf, SteelShape, angleGeometry } from '../design/shapes';

/** A plate from node i to node j. `a` and `b` shorten it at its ends (negative: it reaches past the node), so that corners are not counted twice. */
export interface Plate { i: number; j: number; t: number; a?: number; b?: number }
export interface Plates { nodes: [number, number][]; plates: Plate[] }
export interface ThinWalled {
  name: string;
  A: number; Iy: number; Iz: number; Iyz: number; J: number; Cw: number;
  /** Shear center from the centroid. */
  ys: number; zs: number;
  /** ∫y r² dA and ∫z r² dA with r the distance from the shear center. */
  Py: number; Pz: number;
  /** Polar second moment about the shear center over the area: r0². */
  r02: number;
  /** Largest and smallest z and y of the outline, from the centroid. */
  top: number; bottom: number; right: number; left: number;
  /** Where the numbers come from, in words. */
  source: string;
  /** Plates about the centroid, where the section is made of plates: needed for the finite strip analysis. */
  plates?: Plates;
  closed?: boolean;
}
const GS = [-0.8611363115940526, -0.3399810435848563, 0.3399810435848563, 0.8611363115940526], GW = [0.3478548451374538, 0.6521451548625461, 0.6521451548625461, 0.3478548451374538];

/** Properties and the sectorial coordinate at the nodes. */
export function plateProperties(p: Plates): ThinWalled & { omega: number[]; centroid: [number, number] } {
  const n = p.nodes.length, size = Math.max(...p.nodes.flatMap(q => q.map(Math.abs)), 1e-300);
  if (!p.plates.length) throw new Error('The section has no plates');
  const len = p.plates.map(q => { const d = Math.hypot(p.nodes[q.j][0] - p.nodes[q.i][0], p.nodes[q.j][1] - p.nodes[q.i][1]); if (!(d > 1e-9 * size)) throw new Error('A plate has no length'); if (!(q.t > 0)) throw new Error('Every plate needs a positive thickness'); if (!(d - (q.a ?? 0) - (q.b ?? 0) > 0)) throw new Error('A plate is shorter than the thickness of the plates it joins'); return d; });
  // Every plate must be reachable; a plate that closes a loop makes a cell.
  const adj: { to: number; e: number }[][] = Array.from({ length: n }, () => []); p.plates.forEach((q, e) => { adj[q.i].push({ to: q.j, e }); adj[q.j].push({ to: q.i, e }); });
  const parent = new Int32Array(n).fill(-2), via = new Int32Array(n).fill(-1), order: number[] = [], loops: number[] = [], used = new Uint8Array(p.plates.length), start = p.plates[0].i;
  parent[start] = -1; order.push(start);
  for (let k = 0; k < order.length; k++) for (const { to, e } of adj[order[k]]) { if (used[e]) continue; used[e] = 1; if (parent[to] === -2) { parent[to] = order[k]; via[to] = e; order.push(to); } else loops.push(e); }
  if (used.some(u => !u)) throw new Error('The plates are not all connected. Plates that meet must share an end point.');
  if (loops.length > 1) throw new Error('The section has more than one cell. Only open sections and sections with one cell are covered.');
  // Shear flow of Bredt in the cell, for a unit rate of twist over G: q = 2 Am / ∮ds/t, positive around the loop.
  const flow = new Float64Array(p.plates.length); let bredt = 0;
  if (loops.length) {
    const e = loops[0], up = (k: number) => { const l = [k]; while (parent[l[l.length - 1]] >= 0) l.push(parent[l[l.length - 1]]); return l; }, A = up(p.plates[e].i), B = up(p.plates[e].j), inB = new Set(B), top = A.find(k => inB.has(k))!;
    const ring = [...A.slice(0, A.indexOf(top) + 1).reverse(), ...B.slice(0, B.indexOf(top))]; // top … i, then j … back to top
    let Am = 0, sum = 0; const cyc: { e: number; s: number }[] = [];
    for (let k = 0; k < ring.length; k++) { const a = ring[k], b = ring[(k + 1) % ring.length]; Am += (p.nodes[a][0] * p.nodes[b][1] - p.nodes[b][0] * p.nodes[a][1]) / 2; const q = p.plates.findIndex((x, i) => (x.i === a && x.j === b || x.i === b && x.j === a) && !cyc.some(c => c.e === i)); cyc.push({ e: q, s: p.plates[q].i === a ? 1 : -1 }); sum += len[q] / p.plates[q].t; }
    const q = 2 * Am / sum; cyc.forEach(c => { flow[c.e] = c.s * q; }); bredt = 2 * Math.abs(Am) * Math.abs(q);
  }
  /** Integrates f(y, z, ω) over all plates, for a pole P and a middle-line ω at the nodes. */
  const integrate = (omega: number[] | null, P: number[], f: (y: number, z: number, w: number) => number[], m: number): number[] => {
    const out = new Array<number>(m).fill(0);
    p.plates.forEach((q, e) => {
      const A = p.nodes[q.i], L = len[e], ey = (p.nodes[q.j][0] - A[0]) / L, ez = (p.nodes[q.j][1] - A[1]) / L, s0 = q.a ?? 0, s1 = L - (q.b ?? 0), slope = omega ? (omega[q.j] - omega[q.i]) / L : 0;
      for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) {
        const s = (s0 + s1) / 2 + GS[i] * (s1 - s0) / 2, h = GS[k] * q.t / 2, y = A[0] + s * ey - h * ez, z = A[1] + s * ez + h * ey;
        const w = omega ? omega[q.i] + slope * s + h * ((A[0] + s * ey - P[0]) * ey + (A[1] + s * ez - P[1]) * ez) : 0, c = GW[i] * GW[k] * (s1 - s0) * q.t / 4, g = f(y, z, w);
        for (let r = 0; r < m; r++) out[r] += c * g[r];
      }
    });
    return out;
  };
  const sector = (P: number[]): number[] => {
    const w = new Array<number>(n).fill(0);
    for (const k of order.slice(1)) { const e = via[k], q = p.plates[e], a = p.nodes[q.i], L = len[e], ey = (p.nodes[q.j][0] - a[0]) / L, ez = (p.nodes[q.j][1] - a[1]) / L, rho = -(a[1] - P[1]) * ey + (a[0] - P[0]) * ez, d = (rho - flow[e] / q.t) * L; w[k] = w[parent[k]] + (q.j === k ? d : -d); }
    return w;
  };
  const [A, Sy, Sz] = integrate(null, [0, 0], (y, z) => [1, z, y], 3), c: [number, number] = [Sz / A, Sy / A];
  const [Iy, Iz, Iyz0] = integrate(null, c, (y, z) => [(z - c[1]) ** 2, (y - c[0]) ** 2, (y - c[0]) * (z - c[1])], 3), Iyz = Math.abs(Iyz0) < 1e-12 * (Iy + Iz) ? 0 : Iyz0;
  // Shear center: with the centroid as pole, ∫ωy and ∫ωz must vanish after the pole is moved. Moving it by (a, b) adds b·y − a·z + const to ω.
  const w0 = sector(c), [Ry, Rz] = integrate(w0, c, (y, z, w) => [w * (y - c[0]), w * (z - c[1])], 2), D = Iy * Iz - Iyz * Iyz;
  let ys = (Rz * Iz - Ry * Iyz) / D, zs = (Rz * Iyz - Ry * Iy) / D;
  if (Math.abs(ys) < 1e-9 * size) ys = 0; if (Math.abs(zs) < 1e-9 * size) zs = 0;
  const S = [c[0] + ys, c[1] + zs], w1 = sector(S), [mean] = integrate(w1, S, (_y, _z, w) => [w], 1), omega = w1.map(w => w - mean / A);
  const [Cw, Py, Pz] = integrate(omega, S, (y, z, w) => { const r2 = (y - S[0]) ** 2 + (z - S[1]) ** 2; return [w * w, (y - c[0]) * r2, (z - c[1]) * r2]; }, 3);
  const J = bredt + p.plates.reduce((s, q, e) => s + (len[e] - (q.a ?? 0) - (q.b ?? 0)) * q.t ** 3 / 3, 0);
  let top = -Infinity, bottom = Infinity, right = -Infinity, left = Infinity;
  p.plates.forEach((q, e) => { const a = p.nodes[q.i], L = len[e], ey = (p.nodes[q.j][0] - a[0]) / L, ez = (p.nodes[q.j][1] - a[1]) / L; for (const s of [q.a ?? 0, L - (q.b ?? 0)]) for (const h of [-q.t / 2, q.t / 2]) { const y = a[0] + s * ey - h * ez - c[0], z = a[1] + s * ez + h * ey - c[1]; top = Math.max(top, z); bottom = Math.min(bottom, z); right = Math.max(right, y); left = Math.min(left, y); } });
  const tidy = (x: number, ref: number) => (Math.abs(x) < 1e-10 * ref ? 0 : x);
  return { name: '', A, Iy, Iz, Iyz, J, Cw, ys, zs, Py: tidy(Py, A * size ** 3), Pz: tidy(Pz, A * size ** 3), r02: (Iy + Iz) / A + ys * ys + zs * zs, top, bottom, right, left, source: 'calculated from the plates of the section', plates: { nodes: p.nodes.map(q => [q[0] - c[0], q[1] - c[1]]), plates: p.plates.map(q => ({ ...q })) }, closed: loops.length > 0, omega, centroid: c };
}
/** βy and βz about the y and z axes, which should be principal axes (see the top of the file). */
export const wagner = (s: ThinWalled): { by: number; bz: number } => ({ by: s.Pz / s.Iy, bz: s.Py / s.Iz });

// ---- plates of the usual shapes -------------------------------------------------------------------------------------------
/** I-section; the flanges may differ. z is upward from the outer face of the bottom flange. */
export function platesI(h: number, bt: number, tt: number, bb: number, tb: number, tw: number): Plates {
  if (!(tt + tb < h) || !(tw < Math.min(bt, bb))) throw new Error('The flanges or the web are too thick for this I-section');
  const zt = h - tt / 2, zb = tb / 2;
  return { nodes: [[-bt / 2, zt], [0, zt], [bt / 2, zt], [-bb / 2, zb], [0, zb], [bb / 2, zb]], plates: [{ i: 0, j: 1, t: tt }, { i: 1, j: 2, t: tt }, { i: 3, j: 4, t: tb }, { i: 4, j: 5, t: tb }, { i: 4, j: 1, t: tw, a: tb / 2, b: tt / 2 }] };
}
/** Channel with the web on the −y side. */
export function platesC(h: number, b: number, tw: number, tf: number): Plates {
  if (!(2 * tf < h) || !(tw < b)) throw new Error('The flanges or the web are too thick for this channel');
  return { nodes: [[b, tf / 2], [tw / 2, tf / 2], [tw / 2, h - tf / 2], [b, h - tf / 2]], plates: [{ i: 0, j: 1, t: tf, b: -tw / 2 }, { i: 1, j: 2, t: tw, a: tf / 2, b: tf / 2 }, { i: 2, j: 3, t: tf, a: -tw / 2 }] };
}
/** Tee with the flange at the top. */
export function platesT(h: number, b: number, tw: number, tf: number): Plates {
  if (!(tf < h) || !(tw < b)) throw new Error('The flange or the stem is too thick for this tee');
  const z = h - tf / 2; return { nodes: [[-b / 2, z], [0, z], [b / 2, z], [0, 0]], plates: [{ i: 0, j: 1, t: tf }, { i: 1, j: 2, t: tf }, { i: 3, j: 1, t: tw, b: tf / 2 }] };
}
/** Angle with the heel at the −y, −z corner: leg h along z, leg b along y. */
export function platesL(h: number, b: number, t: number): Plates {
  if (!(t < Math.min(h, b))) throw new Error('The legs are too thick for this angle');
  return { nodes: [[t / 2, h], [t / 2, t / 2], [b, t / 2]], plates: [{ i: 0, j: 1, t, b: -t / 2 }, { i: 1, j: 2, t, a: t / 2 }] };
}
/** Cruciform: two plates that cross in their middles. */
export function platesX(h: number, b: number, tv: number, th: number): Plates {
  if (!(tv < b) || !(th < h)) throw new Error('The plates are too thick for this cruciform');
  return { nodes: [[0, -h / 2], [0, 0], [0, h / 2], [-b / 2, 0], [b / 2, 0]], plates: [{ i: 0, j: 1, t: tv, b: -th / 2 }, { i: 1, j: 2, t: tv, a: th / 2 }, { i: 3, j: 1, t: th, b: tv / 2 }, { i: 1, j: 4, t: th, a: tv / 2 }] };
}
/** Rectangular hollow section with sharp corners. */
export function platesBox(h: number, b: number, t: number): Plates {
  if (!(2 * t < Math.min(h, b))) throw new Error('The walls are too thick for this hollow section');
  const y = (b - t) / 2, z = (h - t) / 2; return { nodes: [[-y, -z], [y, -z], [y, z], [-y, z]], plates: [{ i: 0, j: 1, t, a: -t / 2, b: -t / 2 }, { i: 1, j: 2, t, a: t / 2, b: t / 2 }, { i: 2, j: 3, t, a: -t / 2, b: -t / 2 }, { i: 3, j: 0, t, a: t / 2, b: t / 2 }] };
}
/** Cold-formed shapes of one thickness with sharp corners, by their middle lines; h, b and the lip c are out to out. */
export function platesCold(kind: 'C' | 'Z' | 'hat', h: number, b: number, c: number, t: number, b2 = b): Plates {
  const H = h - t, B = b - t / (kind === 'hat' ? 1 : c > 0 ? 1 : 2), B2 = b2 - t / (kind === 'hat' ? 1 : c > 0 ? 1 : 2), C = c - t / 2;
  if (!(H > 0) || !(B > 0) || !(B2 > 0) || (c > 0 && !(C > 0))) throw new Error('The thickness is too large for this section');
  const join = (pts: [number, number][]): Plates => ({ nodes: pts, plates: pts.slice(1).map((_, i) => ({ i, j: i + 1, t })) });
  if (kind === 'hat') return join([[-B / 2 - C, 0], [-B / 2, 0], [-B / 2, H], [B / 2, H], [B / 2, 0], [B / 2 + C, 0]]);
  const s = kind === 'C' ? 1 : -1;      // the flanges of a Z point to opposite sides
  return join([...(c > 0 ? [[s * B2, C] as [number, number]] : []), [s * B2, 0], [0, 0], [0, H], [B, H], ...(c > 0 ? [[B, H - C] as [number, number]] : [])]);
}
export function platesTube(d: number, t: number, n = 32): Plates {
  // A polygon with the area of the middle circle.
  const k = 2 * Math.PI / n, r = (d - t) / 2 * k / (2 * Math.tan(k / 2)) / Math.cos(k / 2);
  return { nodes: Array.from({ length: n }, (_, i) => [r * Math.cos(k * (i + 0.5)), r * Math.sin(k * (i + 0.5))] as [number, number]), plates: Array.from({ length: n }, (_, i) => ({ i, j: (i + 1) % n, t })) };
}

/** The outlines of a section of plates as closed rings (outer face first, then the hole of a cell), for drawing and for the analysis section. */
export function platesOutline(p: Plates): number[][][] {
  const ang = (q: Plate, from: number) => { const a = p.nodes[from], b = p.nodes[from === q.i ? q.j : q.i]; return Math.atan2(b[1] - a[1], b[0] - a[0]); };
  const half = p.plates.flatMap((q, e) => [{ e, from: q.i, to: q.j }, { e, from: q.j, to: q.i }]), seen = new Set<number>(), rings: number[][][] = [];
  const line = (h: { e: number; from: number; to: number }) => { const q = p.plates[h.e], a = p.nodes[h.from], b = p.nodes[h.to], L = Math.hypot(b[0] - a[0], b[1] - a[1]), u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], nrm = [u[1], -u[0]]; return { u, o: [a[0] + nrm[0] * q.t / 2, a[1] + nrm[1] * q.t / 2], end: [b[0] + nrm[0] * q.t / 2, b[1] + nrm[1] * q.t / 2] }; };      // face on the right of the direction of travel
  for (let s = 0; s < half.length; s++) {
    if (seen.has(s)) continue;
    const ring: number[][] = []; let k = s;
    do {
      seen.add(k); const h = half[k], back = ang(p.plates[h.e], h.to);
      // Turn to the right-most plate at the end node, seen from the plate we came along.
      let best = -1, turn = Infinity; half.forEach((o, i) => { if (o.from !== h.to || (o.e === h.e)) return; let d = ang(p.plates[o.e], h.to) - back; while (d <= 1e-12) d += 2 * Math.PI; if (d < turn) { turn = d; best = i; } });
      const l = line(h);
      if (best < 0) { const o = half.findIndex(x => x.e === h.e && x.from === h.to); ring.push(l.end, line(half[o]).o); k = o; continue; }
      const m = line(half[best]), cr = l.u[0] * m.u[1] - l.u[1] * m.u[0];
      if (Math.abs(cr) < 1e-6) { ring.push(l.end); if (Math.hypot(l.end[0] - m.o[0], l.end[1] - m.o[1]) > 1e-9) ring.push(m.o); } else { const d = [m.o[0] - l.o[0], m.o[1] - l.o[1]], a = (d[0] * m.u[1] - d[1] * m.u[0]) / cr; ring.push([l.o[0] + a * l.u[0], l.o[1] + a * l.u[1]]); }
      k = best;
    } while (k !== s);
    rings.push(ring.filter((q, i) => { const r = ring[(i + 1) % ring.length]; return Math.hypot(q[0] - r[0], q[1] - r[1]) > 1e-9; }));
  }
  const area = (r: number[][]) => Math.abs(r.reduce((s, q, i) => { const o = r[(i + 1) % r.length]; return s + q[0] * o[1] - o[0] * q[1]; }, 0) / 2);
  return rings.sort((a, b) => area(b) - area(a));
}

// ---- from an analysis section ----------------------------------------------------------------------------------------------
const IN = 0.0254;
/** Plates of an AISC shape, sharp corners. */
export function platesOfShape(s: SteelShape): Plates | null {
  const d = s.d * IN, b = s.bf * IN, tw = s.tw * IN, tf = s.tf * IN;
  switch (s.kind) { case 'I': case 'BU': return platesI(d, b, tf, b, tf, tw); case 'C': return platesC(d, b, tw, tf); case 'T': return platesT(d, b, tw, tf); case 'L': return platesL(d, b, tf); case 'RHS': return platesBox(d, b, tf); case 'CHS': return platesTube(d, tf); default: return null; }
}
/** Tabulated values where the table has them, the rest from the plates. */
function fromTable(s: SteelShape): ThinWalled | null {
  const plates = platesOfShape(s); if (!plates) return null;
  const p = plateProperties(plates), i4 = IN ** 4, A = s.A * IN ** 2, Iy = s.Ix * i4, Iz = s.Iy * i4; let { ys, zs } = p, Iyz = 0, { top, bottom, right, left } = p;
  const Cw = s.Cw > 0 ? s.Cw * IN ** 6 : p.Cw;
  if (s.kind === 'C') { ys = -Math.sqrt(Math.max(0, (s.ro! * IN) ** 2 - (Iy + Iz) / A)); left = -s.x! * IN; right = s.bf * IN + left; }
  if (s.kind === 'T') { top = s.y! * IN; bottom = top - s.d * IN; zs = top - s.tf * IN / 2; }
  if (s.kind === 'L') { const g = angleGeometry(s), al = Math.atan2(g.wz, g.wy); left = -s.x! * IN; bottom = -s.y! * IN; right = left + s.bf * IN; top = bottom + s.d * IN; ys = left + s.tf * IN / 2; zs = bottom + s.tf * IN / 2; Iyz = -(g.Iw - g.Iz) / 2 * Math.sin(2 * al) * i4; if (Math.sign(Iyz) !== Math.sign(p.Iyz)) Iyz = -Iyz; }
  const r02 = (Iy + Iz) / A + ys * ys + zs * zs;
  // The integrals of the sharp-cornered plates, scaled to the tabulated second moments, so that βy and βz are those of the plates.
  return { name: s.name, A, Iy, Iz, Iyz, J: s.J * i4, Cw, ys, zs, Py: p.Py * Iz / p.Iz, Pz: p.Pz * Iy / p.Iy, r02, top, bottom, right, left, source: `AISC table for ${s.name}${s.kind === 'T' || s.kind === 'L' ? '; Wagner constants from the plates' : ''}`, plates: p.plates, closed: p.closed };
}
/** The plates behind the outline of a parametric section (I with any flanges, channel, tee, angle, hollow rectangle, tube), or null. */
function readOutline(o: number[][], hole?: number[][]): Plates | null {
  const y = o.map(q => q[0]), z = o.map(q => q[1]), h = Math.max(...z) - Math.min(...z), b = Math.max(...y) - Math.min(...y), ax = o.every((q, i) => { const r = o[(i + 1) % o.length]; return Math.abs(q[0] - r[0]) < 1e-9 * (h + b) || Math.abs(q[1] - r[1]) < 1e-9 * (h + b); }), eq = (a: number, c: number) => Math.abs(a - c) < 1e-6 * (h + b);
  if (hole) {
    if (o.length === 4 && hole.length === 4 && ax) { const t = Math.min(...y.map(Math.abs)) - Math.min(...hole.map(q => Math.abs(q[0]))), t2 = Math.min(...z.map(Math.abs)) - Math.min(...hole.map(q => Math.abs(q[1]))); return eq(t, t2) && t > 0 ? platesBox(h, b, t) : null; }
    const R = Math.hypot(...o[0] as [number, number]), r = Math.hypot(...hole[0] as [number, number]); return o.length >= 12 && o.every(q => eq(Math.hypot(q[0], q[1]), R)) && hole.every(q => eq(Math.hypot(q[0], q[1]), r)) ? platesTube(2 * R, R - r) : null;
  }
  if (!ax) return null;
  const lv = (a: number[]) => [...new Set(a.map(x => Math.round(x * 1e9)))].map(x => x / 1e9).sort((p, q) => p - q), Z = lv(z), Y = lv(y), wide = (lo: number, hi: number) => { const at = o.filter(q => q[1] >= lo - 1e-9 && q[1] <= hi + 1e-9).map(q => q[0]); return [Math.min(...at), Math.max(...at)]; };
  if (o.length === 12 && Z.length === 4) { const bot = wide(Z[0], Z[1]), tp = wide(Z[2], Z[3]), inner = o.filter(q => Math.abs(q[1] - Z[1]) < 1e-8).map(q => q[0]).sort((a, c) => a - c); if (inner.length !== 4 || !eq(bot[0] + bot[1], tp[0] + tp[1]) || !eq(inner[1] + inner[2], bot[0] + bot[1])) return null; return platesI(h, tp[1] - tp[0], Z[3] - Z[2], bot[1] - bot[0], Z[1] - Z[0], inner[2] - inner[1]); }
  if (o.length === 8 && Z.length === 4 && Y.length === 3 && eq(Z[1] - Z[0], Z[3] - Z[2])) return o.filter(q => Math.abs(q[0] - Y[0]) < 1e-8).length === 2 ? platesC(h, b, Y[1] - Y[0], Z[1] - Z[0]) : null;
  if (o.length === 8 && Z.length === 3 && Y.length === 4 && eq(Y[0] + Y[3], Y[1] + Y[2])) return o.filter(q => Math.abs(q[1] - Z[2]) < 1e-8 && (Math.abs(q[0] - Y[0]) < 1e-8 || Math.abs(q[0] - Y[3]) < 1e-8)).length === 2 ? platesT(h, b, Y[2] - Y[1], Z[2] - Z[1]) : null;
  if (o.length === 6 && Z.length === 3 && Y.length === 3 && eq(Z[1] - Z[0], Y[1] - Y[0]) && !o.some(q => Math.abs(q[0] - Y[2]) < 1e-8 && Math.abs(q[1] - Z[2]) < 1e-8)) return o.some(q => Math.abs(q[0] - Y[0]) < 1e-8 && Math.abs(q[1] - Z[2]) < 1e-8) && o.some(q => Math.abs(q[0] - Y[2]) < 1e-8 && Math.abs(q[1] - Z[0]) < 1e-8) ? platesL(h, b, Y[1] - Y[0]) : null;
  return null;
}
/** Torsion constant [m⁴] and warping constant [m⁶] typed by the user, for example from a table. */
export interface Typed { J?: number; Cw?: number }
export const typedConstants = (s: Section, J?: number, Cw?: number): Section => { if ((J !== undefined && !(J > 0)) || (Cw !== undefined && !(Cw >= 0))) throw new Error('J must be positive, and Cw zero or positive'); return J === undefined && Cw === undefined ? s : ({ ...s, ...(J !== undefined ? { J } : {}), typed: { ...(J !== undefined ? { J } : {}), ...(Cw !== undefined ? { Cw } : {}) } } as Section); };
/** A section of which only the analysis properties and a warping constant are known: as for two axes of symmetry, the shear center is at the centroid. */
export function centered(s: Section, Cw: number, source: string): ThinWalled { const o = s.shape?.outer ?? [[-s.cy, -s.cz], [s.cy, s.cz]], y = o.map(q => q[0]), z = o.map(q => q[1]); return { name: s.name, A: s.A, Iy: s.Iy, Iz: s.Iz, Iyz: s.Iyz ?? 0, J: s.J, Cw, ys: 0, zs: 0, Py: 0, Pz: 0, r02: (s.Iy + s.Iz) / s.A, top: Math.max(...z), bottom: Math.min(...z), right: Math.max(...y), left: Math.min(...y), source }; }
/**
 * The constants for torsion with warping of an analysis section, or null when they are not known: the values of the table for an AISC
 * shape, the plates of a parametric or thin-walled section, and St. Venant torsion alone for solid rectangles and round bars.
 */
export function thinWalled(sec: Section): ThinWalled | null {
  const own = (sec as { plates?: Plates }).plates, aisc = shapeOf(sec), typed = (sec as { typed?: Typed }).typed;
  if (own) { const p = plateProperties(own); return { ...p, name: sec.name, J: typed?.J ?? p.J, Cw: typed?.Cw ?? p.Cw, source: typed ? `${p.source}; ${[typed.J !== undefined ? 'J' : '', typed.Cw !== undefined ? 'Cw' : ''].filter(Boolean).join(' and ')} as typed` : p.source }; }
  if (typed?.Cw !== undefined) return centered(sec, typed.Cw, 'typed values, with the shear center at the centroid');
  if (aisc) { const t = fromTable(aisc); if (t) return t; }
  if (!sec.shape || sec.shape.standIn || (sec.shape.more?.length ?? 0) > 0) return null;
  const o = sec.shape.outer, plates = readOutline(o, sec.shape.inner), z = o.map(q => q[1]), y = o.map(q => q[0]), ends = { top: Math.max(...z), bottom: Math.min(...z), right: Math.max(...y), left: Math.min(...y) };
  if (plates) {
    const p = plateProperties(plates);
    // A section with fillets, or one that only looks like a shape, keeps its own stiffness: the plates then only add the warping constants.
    if (Math.abs(p.A - sec.A) < 0.02 * sec.A) return { ...p, name: sec.name, A: sec.A, Iy: sec.Iy, Iz: sec.Iz, J: sec.J, r02: (sec.Iy + sec.Iz) / sec.A + p.ys ** 2 + p.zs ** 2, ...ends };
  }
  const round = o.length >= 12 && !sec.shape.inner && o.every(q => Math.abs(Math.hypot(q[0], q[1]) - ends.top) < 1e-3 * ends.top), rect = o.length === 4 && !sec.shape.inner && Math.abs(sec.A - (ends.top - ends.bottom) * (ends.right - ends.left)) < 1e-6 * sec.A;
  if (!round && !rect) return null;
  // Secondary warping of a narrow rectangle; nothing for a round bar.
  return { name: sec.name, A: sec.A, Iy: sec.Iy, Iz: sec.Iz, Iyz: 0, J: sec.J, Cw: rect ? ((ends.top - ends.bottom) * (ends.right - ends.left)) ** 3 / 144 : 0, ys: 0, zs: 0, Py: 0, Pz: 0, r02: (sec.Iy + sec.Iz) / sec.A, ...ends, source: 'solid section: uniform torsion, with the small warping constant of a narrow rectangle' };
}
/** An analysis section from plates: its plates travel with it, so that Member Buckling, Section Buckling and the warping option know its constants. */
export function sectionFromPlates(name: string, plates: Plates, fy = 0): Section {
  void fy; const p = plateProperties(plates), c = p.centroid, rings = platesOutline(p.plates!), web = (k: 0 | 1) => p.plates!.plates.reduce((s, q) => { const a = p.plates!.nodes[q.i], b = p.plates!.nodes[q.j], d = Math.abs(b[k] - a[k]), L = Math.hypot(b[0] - a[0], b[1] - a[1]); return s + (d / L > 0.3 ? d * d / L * q.t : 0); }, 0); void c;
  return { k: 'section', name, A: p.A, Iy: p.Iy, Iz: p.Iz, J: p.J, Asy: Math.max(web(0), 1e-3 * p.A) * 5 / 6, Asz: Math.max(web(1), 1e-3 * p.A) * 5 / 6, cy: Math.max(p.right, -p.left), cz: Math.max(p.top, -p.bottom), ...(p.Iyz ? { Iyz: p.Iyz } : {}), shape: { outer: rings[0], ...(rings[1] ? { inner: rings[1] } : {}) }, plates: p.plates } as Section;
}
