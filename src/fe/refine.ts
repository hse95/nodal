/**
 * Members divided into shorter elements for the analyses with geometric stiffness, and the results brought back to the
 * elements of the user's model.
 *
 * The geometric stiffness of a frame element belongs to a cubic deflection. With one element per member a pin-ended column
 * buckles at 12 EI/L² in place of π² EI/L² (21.6 % too high), and a fixed-fixed one does not buckle at all. The relative error of
 * the buckling load is close to (π² r)²/720, where r = N L²/(π² E I) is the axial force over the Euler load of one element.
 * Members in compression are therefore divided until r is small. In second-order and nonlinear analysis the same holds for members in
 * tension: the axial force times the deflection inside the element reduces the moment, and one element cannot follow it. The model that the user sees keeps its nodes, elements, IDs and
 * loads; section forces and deflections inside a member are read from the shorter elements (post.ts).
 */
import { FEBeam, FELoad, FEModel, beamEnds, principalSection } from './model';
import type { CaseResult, ModeResult } from './system';
import { dist } from '../geom/vec';

/** Where the pieces of every element are: piece 0 keeps the index of the element, the others follow from `at[e]` on. */
export interface Pieces { model: FEModel; n: Uint8Array; at: Int32Array }
/** A case or a mode on the divided members. */
export interface FineCase extends Pieces { c: CaseResult }
export interface FineMode extends Pieces { shape: Float64Array }

export const MOST = 32;
/** Ratios N L²/(π² E I) of one element that are acceptable for the first mode (error about 0.1 %) and for higher modes (1 %). */
export const FIRST = 0.085, HIGHER = 0.27;
/** The same for the co-rotational elements, which are straight beams without geometric stiffness of their own: their error is close to π² r/12, here 0.2 %. */
export const COROT = 0.002;
/** Share of the moment from a load inside a member that second-order analysis may miss. */
export const INSIDE = 0.002;
/** Pieces of a whole member, ratio r, for a ratio of at most `limit` in each piece. */
export const byRatio = (limit: number) => (r: number): number => Math.sqrt(r / limit);
/**
 * Pieces of a whole member in second-order analysis. The stiffness needs at most FIRST in each piece. Inside a piece the moments
 * are those of first-order theory, so that a share of about r/k² of the moment in the piece is missing; that moment is itself 1/k²
 * of the moment in the member. The share of the member is r/k⁴.
 */
export const byMoment = (r: number): number => Math.max(Math.sqrt(r / FIRST), (r / INSIDE) ** 0.25);
/** More added elements than this are not made. */
const ADDED = 40000;

/** N L²/(π² E I) of every element for a compression of 1 N, with the smallest moment of inertia. */
export function unitRatio(m: FEModel, e: number): number {
  const b = m.beams[e], s = m.sections[b.sec], p = principalSection(s)?.sec ?? s, [x, y] = beamEnds(m, b), L = dist(x, y);
  return L * L / (Math.PI ** 2 * m.materials[b.mat].E * Math.min(p.Iy, p.Iz));
}
export const axialForce = (c: CaseResult, e: number): number => (c.beamQ[12 * e + 6] - c.beamQ[12 * e]) / 2;
export const compression = (c: CaseResult, e: number): number => Math.max(0, -axialForce(c, e));

/** Difference of the axial force between the two ends of an element. */
export const axialChange = (c: CaseResult, e: number): number => Math.abs(c.beamQ[12 * e + 6] + c.beamQ[12 * e]);
/** An element carries one axial force, the mean. Where the force changes by d (as a ratio like r) along a member of k pieces, the error is about d/(2 k²); this keeps it at 0.3 %. */
const byChange = (d: number): number => Math.sqrt(d / 2 / 0.003);

/** Change of slope between the ends of one co-rotational element [rad] that its small-displacement beam still takes (pure bending is exact at any slope). */
export const TURN = 0.7;
/** Bound of the change of slope along an element in which the moments are at most My and Mz. */
export function slopeChange(m: FEModel, e: number, My: number, Mz: number): number {
  const b = m.beams[e], s = m.sections[b.sec], p = principalSection(s)?.sec, [x, y] = beamEnds(m, b), k = dist(x, y) / m.materials[b.mat].E;
  return p ? k * Math.hypot(My, Mz) / Math.min(p.Iy, p.Iz) : k * Math.hypot(My / s.Iy, Mz / s.Iz);
}

/**
 * A straight element does not get longer when it bows out between its ends, so a beam between fixed supports gets no tension from
 * its deflection as long as it is one element. With a bow δ and ends that cannot move the tension would be about (δ/i)²/4 of the
 * Euler load, i the radius of gyration. Above 1 % the element gets four pieces; if the tension is really there, twenty, which
 * give it within about 1 %.
 */
export const bowRatio = (m: FEModel, e: number, [y, z]: [number, number]): number => { const s = m.sections[m.beams[e].sec], p = principalSection(s)?.sec; return s.A > 0 ? s.A / 4 * (p ? (y * y + z * z) / Math.min(p.Iy, p.Iz) : y * y / s.Iz + z * z / s.Iy) : 0; };
export const bowPieces = (possible: number, r: number): number => (possible < 0.01 ? 0 : r > 0.1 * possible ? 20 : 4);

/**
 * Number of pieces for every element. `r` holds the ratio of each element (1 for an element at its Euler load); `pieces` gives the
 * number for a whole member of a ratio, `least` a number of pieces that each element needs for another reason, `d` holds the change of the axial force along each element as the same ratio, and a member drawn as several elements needs that many together. `old` is the division so far.
 */
export function plan(m: FEModel, r: ArrayLike<number>, d: ArrayLike<number>, pieces: (r: number) => number, old?: Uint8Array, least?: ArrayLike<number>): { n: Uint8Array; some: boolean; left: number[]; short?: number[] } {
  const n = old ? Uint8Array.from(old) : new Uint8Array(m.beams.length).fill(1), left: number[] = [], short: number[] = []; let some = false, added = 0;
  m.beams.forEach((b, e) => {
    if (b.type === 'beam' && (r[e] > 0 || d[e] > 0 || (least?.[e] ?? 0) > 1)) {
      const k = b.cn ?? 1, need = Math.ceil(Math.max(Math.max(pieces(r[e] * k * k), byChange(d[e] * k ** 3)) / k, least?.[e] ?? 0) - 1e-9), want = Math.min(MOST, Math.max(n[e], need));
      if (need > 1.5 * MOST) short.push(e);
      if (want > n[e]) { if (added + want - 1 > ADDED) left.push(e); else { n[e] = want; some = true; } }
    }
    added += n[e] - 1;
  });
  return { n, some, left, short };
}

/** The model with element e divided into n[e] equal pieces. New nodes and elements come after the existing ones, whose numbers stay. */
export function divide(m: FEModel, n: Uint8Array): Pieces {
  const nodes = [...m.nodes], beams: FEBeam[] = m.beams.slice(), at = new Int32Array(n.length).fill(-1), none = () => new Array<boolean>(6).fill(false), zero = [0, 0, 0];
  m.beams.forEach((b, e) => {
    const k = n[e]; if (k < 2) return;
    const [p, q] = beamEnds(m, b), id: number[] = [b.n[0]];
    for (let i = 1; i < k; i++) { const t = i / k; id.push(nodes.length / 3); nodes.push(p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t, p.z + (q.z - p.z) * t); }
    id.push(b.n[1]); at[e] = beams.length;
    for (let i = 0; i < k; i++) {
      const piece: FEBeam = { ...b, n: [id[i], id[i + 1]], rel: [...(i === 0 ? b.rel.slice(0, 6) : none()), ...(i === k - 1 ? b.rel.slice(6) : none())], off: b.off && (i === 0 || i === k - 1) ? [i === 0 ? b.off[0] : zero, i === k - 1 ? b.off[1] : zero] : null };
      if (i) beams.push(piece); else beams[e] = piece;
    }
  });
  const loads: FELoad[] = [];
  for (const l of m.loads) {
    const k = l.t === 'line' || l.t === 'temp' ? n[l.el] : 1;
    if (k < 2) { loads.push(l); continue; }
    for (let i = 0; i < k; i++) {
      const el = i ? at[(l as { el: number }).el] + i - 1 : (l as { el: number }).el;
      if (l.t === 'line') { const w = (t: number) => l.w1.map((x, d) => x + (l.w2[d] - x) * t); loads.push({ ...l, el, w1: w(i / k), w2: w((i + 1) / k) }); } else loads.push({ ...l, el } as FELoad);
    }
  }
  return { model: { ...m, nodes, beams, loads, warnings: [] }, n, at };
}

/** A case of the divided model for the elements and nodes of the user's model. End forces and end displacements are those of the outer pieces. */
export function joinCase(m: FEModel, p: Pieces, c: CaseResult): CaseResult {
  const nn = m.nodes.length, nb = m.beams.length, both = (a: Float64Array, k: number) => { const o = a.slice(0, 2 * k * nb); for (let e = 0; e < nb; e++) if (p.n[e] > 1) { const last = p.at[e] + p.n[e] - 2; o.set(a.subarray(2 * k * last + k, 2 * k * (last + 1)), 2 * k * e + k); } return o; };
  return { ...c, u: c.u.slice(0, 2 * nn), reactions: c.reactions.slice(0, 2 * nn), beamQ: both(c.beamQ, 6), beamD: both(c.beamD, 6), beamW: both(c.beamW, 3), ...(c.axial ? { axial: c.axial.slice(0, nb) } : {}), active: c.active ? c.active.slice(0, nb) : null, fine: { ...p, c } };
}
export const joinMode = (m: FEModel, p: Pieces, q: ModeResult): ModeResult => ({ ...q, shape: q.shape.slice(0, 2 * m.nodes.length), fine: { ...p, shape: q.shape } });

/** The piece at a distance x from the start of element e of length L, and the distance from the start of that piece. */
export function pieceAt(p: Pieces, e: number, x: number, L: number): { e: number; x: number } {
  const n = p.n[e], k = Math.min(n - 1, Math.max(0, Math.floor(x / L * n + 1e-9)));
  return { e: k ? p.at[e] + k - 1 : e, x: Math.max(0, x - k * L / n) };
}

/** What the user is told about the division. */
export function divisionNote(m: FEModel, n: Uint8Array, what = 'with an axial force'): string {
  const by = new Map<number, number>(); let all = 0; n.forEach(k => { if (k > 1) { by.set(k, (by.get(k) ?? 0) + 1); all++; } });
  const parts = [...by].sort((a, b) => a[0] - b[0]).map(([k, c]) => `${c} into ${k}`);
  return `${all} frame element${all === 1 ? '' : 's'} ${what} ${all === 1 ? 'was' : 'were'} divided into shorter ones for this analysis (${parts.join(', ')}), so that bending between the nodes is included. The model, its IDs and the tables of results keep your elements.`;
}
export const tooCoarse = (m: FEModel, left: number[]): string => `${left.length} member(s) with a large axial force could not be divided into shorter elements, because the model would become too large (for example "${m.beams[left[0]].id}"). Their buckling load may be too high and their moments wrong: use a smaller Size at Beam for them.`;
export const wantsMore = (m: FEModel, n: Uint8Array, old: Uint8Array, why: string): string => { let e = 0; n.forEach((k, i) => { if (k / old[i] > n[e] / old[e]) e = i; }); return `The result has large rotations, or tension from the deflection of members between fixed points, for which the elements are too long (for example "${m.beams[e].id}", ${n[e]} pieces would be right). ${why} Use a smaller Size at Beam and compare.`; };
export const manyPieces = (m: FEModel, short: number[]): string => `${short.length} member(s) are so slender for their axial force that ${MOST} pieces are not enough (for example "${m.beams[short[0]].id}"). Moments close to their ends may be several percent too low: use a Size at Beam for them.`;
/** For analyses that keep the elements as drawn (fiber elements, plastic hinges): a warning when a frame element carries more than 3 % of its own Euler load. `inside` gives the forces at the middle of an element. */
export function coarseWarning(m: FEModel, cases: CaseResult[], inside?: (c: CaseResult, e: number) => number[]): string | null {
  let worst = 0, at = -1; m.beams.forEach((b, e) => { if (b.type !== 'beam') return; let N = 0, My = 0, Mz = 0; for (const c of cases) { N = Math.max(N, Math.abs(axialForce(c, e))); for (const o of [4, 5, 10, 11]) { const M = Math.abs(c.beamQ[12 * e + o]); if (o % 6 === 4) My = Math.max(My, M); else Mz = Math.max(Mz, M); } if (inside) { const f = inside(c, e); My = Math.max(My, Math.abs(f[4])); Mz = Math.max(Mz, Math.abs(f[5])); } }
    // Only the planes in which the member bends count: a plane frame does not bend about the weak axis.
    const s = m.sections[b.sec], least = Math.min(s.Iy, s.Iz), I = principalSection(s) || My + Mz === 0 || Mz > 0.01 * My && s.Iz <= s.Iy || My > 0.01 * Mz && s.Iy <= s.Iz ? least : My > Mz ? s.Iy : s.Iz, r = N * unitRatio(m, e) * (I > 0 ? least / I : 1); if (r > worst) { worst = r; at = e; } });
  return worst > 0.03 ? `Member "${m.beams[at].id}" has elements with an axial force of ${(100 * worst).toPrecision(2)} % of their own Euler load. This analysis does not divide members, so moments inside them from a load on the member can be wrong by about as much${worst > 0.3 ? ', and their buckling load is too high' : ''}: give Beam a smaller Size.` : null;
}
