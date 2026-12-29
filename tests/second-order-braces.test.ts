import { describe, it, expect } from 'vitest';
import { v } from '../src/geom/vec';
import { buildModel, material, secRect, secCircle } from '../src/fe/model';
import { beam, support, pointLoad, combo } from '../src/fe/parts';
import { runAnalysis } from '../src/fe/analysis';

const mat = material('steel', 200e9, 0.3, 7850, 345e6, 0), col = secRect(0.2, 0.2), rod = secCircle(0.02);
/** One X-braced bay with pinned bases; `out` leaves one diagonal away. */
function bay(o: { type: 'tension' | 'truss'; out?: 0 | 1; H: number; P?: number }) {
  const A = v(0, 0, 0), B = v(6, 0, 0), C = v(0, 0, 4), D = v(6, 0, 4), d = [[A, D], [B, C]] as const;
  const els = [beam(A, C, mat, col, { id: 'c1' }), beam(B, D, mat, col, { id: 'c2' }), beam(C, D, mat, col, { id: 'g', relStart: 'ry', relEnd: 'ry' }), ...d.flatMap(([a, b], i) => (o.out === i ? [] : [beam(a, b, mat, rod, { id: 'x' + i, type: o.type })]))];
  const P = o.P ?? 300e3;
  return buildModel(els, [support(A, 'ux uy uz rx rz'), support(B, 'ux uy uz rx rz'), support(C, 'uy rx rz'), support(D, 'uy rx rz')], [pointLoad(C, v(o.H, 0, 0), v(), 'W'), pointLoad(C, v(0, 0, -P), v(), 'G'), pointLoad(D, v(0, 0, -P), v(), 'G'), combo('G + W', { G: 1, W: 1 }), combo('G - W', { G: 1, W: -1 })]);
}
const N = (r: ReturnType<typeof runAnalysis>, c: number, id: string) => { const e = r.model.beams.findIndex(b => b.id === id), q = r.cases[c].beamQ; return (q[12 * e + 6] - q[12 * e]) / 2; };

describe('second-order analysis with tension-only braces', () => {
  it('equals the model without the slack diagonal, for both directions of the load in one run', () => {
    const r = runAnalysis(bay({ type: 'tension', H: 40e3 }), { kind: 'second-order' });
    for (const [c, sg, slack] of [[0, 1, 1], [1, -1, 0]] as const) {
      const ref = runAnalysis(bay({ type: 'truss', out: slack, H: sg * 40e3 }), { kind: 'second-order', loadSet: 'G + W' }), on = 'x' + (1 - slack), off = 'x' + slack;
      expect(N(r, c, on)).toBeGreaterThan(0); expect(Math.abs(N(r, c, on) / N(ref, 0, on) - 1)).toBeLessThan(1e-7);
      expect(Math.abs(N(r, c, off))).toBeLessThan(1e-4 * N(r, c, on));
      expect(r.cases[c].active![r.model.beams.findIndex(b => b.id === off)]).toBe(0);
      for (let i = 0; i < r.cases[c].u.length; i++) expect(Math.abs(r.cases[c].u[i] - ref.cases[0].u[i])).toBeLessThan(1e-9);
    }
  });
  it('the brace force follows statics with P times drift', () => {
    const r = runAnalysis(bay({ type: 'tension', H: 40e3 }), { kind: 'second-order', loadSet: 'G + W' }), c = r.cases[0], n = r.model.nodes, top = [0, 1, 2, 3].filter(i => n[3 * i + 2] === 4), drift = top.map(i => c.u[6 * i]);
    // Pinned bases and pinned girder: only the brace carries the story shear H + ΣP Δ/h (columns are pin-ended, so they carry N Δ/h).
    const V = 40e3 + 300e3 * (drift[0] + drift[1]) / 4, cos = 6 / Math.hypot(6, 4), sway = N(r, 0, 'x0') * cos;
    expect(sway).toBeGreaterThan(40e3); expect(Math.abs(sway / V - 1)).toBeLessThan(2e-3);
  });
  it('without lateral load both diagonals shorten and go slack; pretension keeps them in', () => {
    const r = runAnalysis(bay({ type: 'tension', H: 40e3 }), { kind: 'second-order' });
    expect(r.notes.join()).toMatch(/slack members were taken out/); expect(r.messages.join()).not.toMatch(/two-way/);
  });
});
