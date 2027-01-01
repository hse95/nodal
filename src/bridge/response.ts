/**
 * How a rated slab answers to a truck at any place, for the animation and for "what happens if the truck is heavier":
 * deflection and bending moment of the strip from Nodal's solver, one solution for a unit load at every station.
 * Moments in kip·ft per foot, deflections in inches with the uncracked stiffness.
 */
import { solveStatic } from '../fe/analysis';
import { memberForces } from '../fe/post';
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
    at(axles) {
      const M = new Float64Array(n), w = new Float64Array(n);
      for (const a of axles) {
        if (!(a.s >= 0 && a.s <= st.total)) continue;
        let i = 0; while (i < n - 2 && st.x[i + 1] < a.s) i++; const t = (a.s - st.x[i]) / (st.x[i + 1] - st.x[i]);
        for (let k = 0; k < n; k++) { M[k] += a.P * per[k] * ((1 - t) * GM[i][k] + t * GM[i + 1][k]); w[k] += a.P * per[k] * ((1 - t) * GW[i][k] + t * GW[i + 1][k]); }
      }
      return { M, w };
    },
  };
}
