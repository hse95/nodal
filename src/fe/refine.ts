/**
 * Members divided into shorter elements for the analyses with geometric stiffness, and the results brought back to the
 * elements of the user's model.
 *
 * The geometric stiffness of a frame element belongs to a cubic deflection. With one element per member a pin-ended column
 * buckles at 12 EI/L² in place of π² EI/L² (21.6 % too high), and a fixed-fixed one does not buckle at all. The relative error of
 * the buckling load is close to (π² r)²/720, where r = N L²/(π² E I) is the axial force over the Euler load of one element.
 * Members in compression are therefore divided until r is small. The model that the user sees keeps its nodes, elements, IDs and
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

export const LEAST = 4, MOST = 32;
/** Ratios N L²/(π² E I) of one element below which the error is negligible, acceptable for the first mode (0.1 %), and for higher modes (1 %). */
export const SMALL = 0.002, FIRST = 0.085, HIGHER = 0.27;
/** The same for the co-rotational elements, which are straight beams without geometric stiffness of their own: their error is close to π² r/12, here 0.2 %. */
export const COROT = 0.002;
/** More added elements than this are not made. */
const ADDED = 40000;

/** N L²/(π² E I) of every element for a compression of 1 N, with the smallest moment of inertia. */
export function unitRatio(m: FEModel, e: number): number {
  const b = m.beams[e], s = m.sections[b.sec], p = principalSection(s)?.sec ?? s, [x, y] = beamEnds(m, b), L = dist(x, y);
  return L * L / (Math.PI ** 2 * m.materials[b.mat].E * Math.min(p.Iy, p.Iz));
}
export const compression = (c: CaseResult, e: number): number => Math.max(0, (c.beamQ[12 * e] - c.beamQ[12 * e + 6]) / 2);

/**
 * Number of pieces for every element. `r` holds the ratio of each element (1 for the element at its Euler load); elements above
 * `small` get at least four pieces per drawn member and at most `limit` for the ratio of one piece. `old` is the division so far.
 */
export function plan(m: FEModel, r: ArrayLike<number>, small: number, limit: number, old?: Uint8Array): { n: Uint8Array; some: boolean; left: number[] } {
  const n = old ? Uint8Array.from(old) : new Uint8Array(m.beams.length).fill(1), left: number[] = []; let some = false, added = 0;
  m.beams.forEach((b, e) => {
    if (b.type !== 'beam' || !(r[e] > small)) { added += n[e] - 1; return; }
    const want = Math.min(MOST, Math.max(n[e], Math.ceil(LEAST / (b.cn ?? 1)), Math.ceil(Math.sqrt(r[e] / limit) - 1e-9)));
    if (want > n[e]) { if (added + want - 1 > ADDED) left.push(e); else { n[e] = want; some = true; } }
    added += n[e] - 1;
  });
  return { n, some, left };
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
export function divisionNote(m: FEModel, n: Uint8Array): string {
  const by = new Map<number, number>(); let all = 0; n.forEach(k => { if (k > 1) { by.set(k, (by.get(k) ?? 0) + 1); all++; } });
  const parts = [...by].sort((a, b) => a[0] - b[0]).map(([k, c]) => `${c} into ${k}`);
  return `${all} frame element${all === 1 ? '' : 's'} in compression ${all === 1 ? 'was' : 'were'} divided into shorter ones for this analysis (${parts.join(', ')}), so that bending between the nodes is included. The model, its IDs and the tables of results keep your elements.`;
}
export const tooCoarse = (m: FEModel, left: number[]): string => `${left.length} member(s) in compression could not be divided into shorter elements, because the model would become too large (for example "${m.beams[left[0]].id}"). Their buckling load may be too high: use a smaller Size at Beam where buckling matters.`;
/** For analyses that keep the elements as drawn (fiber elements, plastic hinges): a warning when a frame element carries more than a tenth of its own Euler load. */
export function coarseWarning(m: FEModel, cases: CaseResult[]): string | null {
  let worst = 0, at = -1; m.beams.forEach((b, e) => { if (b.type !== 'beam') return; let N = 0; for (const c of cases) N = Math.max(N, compression(c, e)); const r = N * unitRatio(m, e); if (r > worst) { worst = r; at = e; } });
  return worst > 0.1 ? `Member "${m.beams[at].id}" has elements that carry ${(100 * worst).toFixed(0)} % of their own Euler load. This analysis does not divide members, so their buckling load may be too high: give Beam a smaller Size.` : null;
}
