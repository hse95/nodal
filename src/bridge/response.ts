/**
 * How a rated slab answers to a truck at any place, for the animation and for "what happens if the truck is heavier":
 * deflection and bending moment of the strip from Nodal's solver, one solution for a unit load at every station.
 * Moments in kip·ft per foot, deflections in inches with the uncracked stiffness.
 */
import { solveStatic } from '../fe/analysis';
import { memberForces } from '../fe/post';
import { line, rateGirder, sectionsOf, type GirderBridge } from './girder';
import { flexure, lfdImpact, lfdWheelWidth, slabStrip, type SlabBridge } from './slab';

export interface Response {
  /** Stations along the bridge [ft], with the depth of the slab [in]. */
  x: number[]; depth: number[]; length: number; ends: number[];
  dead: Float64Array;
  /** Moment at which the concrete cracks, and the strength, for tension at the bottom and at the top. */
  crackBottom: Float64Array; crackTop: Float64Array; strengthBottom: Float64Array; strengthTop: Float64Array;
  /** Effect of axles [kip] at positions s [ft], for the whole lane spread over its width, with impact. */
  at(axles: { s: number; P: number }[]): { M: Float64Array; w: Float64Array };
}
/** The HS20 truck: distance behind the front axle [ft] and load [kip]. */
export const AXLES = [{ at: 0, P: 8 }, { at: 14, P: 32 }, { at: 28, P: 32 }];
const FT = 0.3048, KIP = 4448.2216152605;
export function slabResponse(b: SlabBridge): Response {
  const st = slabStrip(b), n = st.x.length, els = st.h.length, m0 = st.model;
  // The same strip with its own loads and one unit load per station as load cases.
  const model = { ...m0, cases: [...m0.cases, ...st.x.map((_, i) => `P${i}`)], loads: [...m0.loads] };
  const nodeOf = st.x.map(q => { let k = 0; while (k < m0.nodes.length / 3 && Math.abs(m0.nodes[3 * k] - q * FT) > 1e-6) k++; return k; });
  nodeOf.forEach((node, i) => model.loads.push({ lc: m0.cases.length + i, t: 'node', node, f: [0, 0, -KIP, 0, 0, 0] }));
  const r = solveStatic(model), by = (name: string) => r.cases.find(c => c.name === name)!, mom = (c: ReturnType<typeof by>) => Float64Array.from({ length: n }, (_, i) => memberForces(model, c, Math.min(i, els - 1), i < els ? 0 : st.h[els - 1] * FT)[4] / (KIP * FT));
  const dc = mom(by('DC')), dw = mom(by('DW')), dead = dc.map((x, i) => x + dw[i] * b.dw);
  const GM = st.x.map((_, i) => mom(by(`P${i}`))), GW = st.x.map((_, i) => { const u = by(`P${i}`).u; return Float64Array.from(nodeOf, k => -u[6 * k + 2] / 0.0254); });
  const spanOf = (q: number) => { let i = 0; while (i < b.spans.length - 1 && q > st.ends[i + 1]) i++; return i; }, depth = st.x.map(st.depthAt), fr = 7.5 * Math.sqrt(1000 * b.fc) / 1000;
  const cr = (h: number) => fr * 12 * h * h / 6 / 12, pier = (q: number) => { let k = 0; for (let i = 1; i < b.spans.length - 1; i++) if (Math.abs(q - st.ends[i + 1]) < Math.abs(q - st.ends[k + 1])) k = i; return k; };
  const per = st.x.map(q => { const S = b.spans[spanOf(q)]; return (1 + lfdImpact(S)) / (2 * lfdWheelWidth(S)); });
  return {
    x: st.x, depth, length: st.total, ends: st.ends, dead: Float64Array.from(dead), crackBottom: Float64Array.from(depth, cr), crackTop: Float64Array.from(depth, h => -cr(h)),
    strengthBottom: Float64Array.from(st.x, (q, i) => flexure(b.bottom[spanOf(q)].As, b.bottom[spanOf(q)].d + depth[i] - b.depth, b.fc, b.fy).Mn),
    strengthTop: Float64Array.from(st.x, (q, i) => (b.top.length ? -flexure(b.top[pier(q)].As, b.top[pier(q)].d + depth[i] - (b.haunch?.depth ?? b.depth), b.fc, b.fy).Mn : -Infinity)),
    at: effect(st.x, GM, GW, per, st.total),
  };
}

/** The same for one girder of a girder bridge; `depth` is that of the girder with its deck. Moments in kip·ft for the girder. */
export function girderResponse(b: GirderBridge, parts = 30): Response {
  const q = sectionsOf(b), P = b.prestressed, T = b.steel, B = b.tbeam, EI = (x: number) => q.E * (q.near(x) ? q.negC.I : q.comp.I), l = line(b.spans, EI, q.cuts, parts), m0 = l.model, n = l.x.length, els = l.h.length;
  const nodeOf = l.x.map(x => { let k = 0; while (k < m0.nodes.length / 3 && Math.abs(m0.nodes[3 * k] - x * FT) > 1e-6) k++; return k; }), model = { ...m0, cases: [...m0.cases, ...l.x.map((_, i) => `P${i}`)], loads: [...m0.loads] }; nodeOf.forEach((node, i) => model.loads.push({ lc: m0.cases.length + i, t: 'node', node, f: [0, 0, -KIP, 0, 0, 0] }));
  const r = solveStatic(model), by = (name: string) => r.cases.find(c => c.name === name)!, mom = (c: ReturnType<typeof by>) => Float64Array.from({ length: n }, (_, i) => memberForces(model, c, Math.min(i, els - 1), i < els ? 0 : l.h[els - 1] * FT)[4] / (KIP * FT)), w = mom(by('w'));
  const spanOf = (x: number) => { let i = 0; while (i < b.spans.length - 1 && x > l.ends[i + 1]) i++; return i; }, pier = (x: number) => { let k = 0; for (let i = 1; i < b.spans.length - 1; i++) if (Math.abs(x - l.ends[i + 1]) < Math.abs(x - l.ends[k + 1])) k = i; return k; };
  const dead = Float64Array.from(l.x, (x, i) => { const j = spanOf(x), a = x - l.ends[j]; return (P ? a * (b.spans[j] - a) / 2 * b.dc1 : w[i] * b.dc1) + w[i] * (b.dc2 + b.dw); });
  const GM = l.x.map((_, i) => mom(by(`P${i}`))), GW = l.x.map((_, i) => { const u = by(`P${i}`).u; return Float64Array.from(nodeOf, k => -u[6 * k + 2] / 0.0254); }), pts = rateGirder(b, 'LFR', undefined, 'HS20', 20).points.filter(p => p.check === 'bending'), sag = b.spans.map((_, i) => pts.find(p => p.where.startsWith(`Span ${i + 1},`))!.detail.Mn), hog = b.spans.slice(1).map((_, i) => pts.find(p => p.where === `Pier ${i + 1}`)?.detail.Mn ?? Infinity);
  const H = P ? P.h + b.deck.haunch + b.deck.t : T ? q.bare.h + b.deck.haunch + b.deck.t : B!.h, fr = (fc: number) => 7.5 * Math.sqrt(1000 * fc) / 1000, Sc = q.comp.I / q.comp.y, per = l.x.map(x => (1 + lfdImpact(b.spans[spanOf(x)])) * b.spacing / (B ? 12 : 11)), top = P ? 0 : B ? fr(B.fc) * q.comp.I / (q.comp.h + b.deck.t - q.comp.y) / 12 : Infinity;
  const crack = P ? (Sc * (fr(P.fc) + P.Aps * P.fpe * (1 / P.A + P.e * P.yb / P.I))) / 12 : B ? fr(B.fc) * Sc / 12 : Infinity;
  return {
    x: l.x, depth: l.x.map(() => H), length: l.ends[l.ends.length - 1], ends: l.ends, dead, strengthBottom: Float64Array.from(l.x, x => sag[spanOf(x)]), strengthTop: Float64Array.from(l.x, x => (hog.length ? -hog[pier(x)] : -Infinity)),
    // Unshored: the dead load of girder and deck acts on the girder alone, so its share in the cracking moment is converted to the composite section.
    crackBottom: Float64Array.from(l.x, (x, i) => { if (!P) return crack; const M1 = dead[i] - w[i] * (b.dc2 + b.dw); return crack - M1 * (Sc * P.yb / P.I - 1); }), crackTop: Float64Array.from(l.x, () => (P ? -fr(b.deck.fc) * q.comp.I / (q.comp.h + b.deck.haunch + b.deck.t - q.comp.y) / q.ratio / 12 : -top)),
    at: effect(l.x, GM, GW, per, l.ends[l.ends.length - 1]),
  };
}
/** Adds up the influence of axles, each spread over its width by `per`. */
function effect(x: number[], GM: Float64Array[], GW: Float64Array[], per: number[], total: number): Response['at'] {
  const n = x.length; return axles => {
    const M = new Float64Array(n), w = new Float64Array(n);
    for (const a of axles) { if (!(a.s >= 0 && a.s <= total)) continue; let i = 0; while (i < n - 2 && x[i + 1] < a.s) i++; const t = (a.s - x[i]) / (x[i + 1] - x[i]); for (let k = 0; k < n; k++) { M[k] += a.P * per[k] * ((1 - t) * GM[i][k] + t * GM[i + 1][k]); w[k] += a.P * per[k] * ((1 - t) * GW[i][k] + t * GW[i + 1][k]); } }
    return { M, w };
  };
}
