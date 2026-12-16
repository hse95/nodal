import { describe, it, expect } from 'vitest';
import { expSO3, logSO3, mm, corotForces, corotTangent, localK7, CorotElement, M3 } from '../src/fe/corot';
import { localStiffness } from '../src/fe/beam';
import { beamChain, support, pointLoad, spring, pointMass } from '../src/fe/parts';
import { buildModel, material, secGeneric } from '../src/fe/model';
import { runAnalysis } from '../src/fe/analysis';
import { nearestNode } from '../src/fe/post';
import { v } from '../src/geom/vec';
import { resultTable } from '../src/components/structure';
import { unitSystem } from '../src/fe/units';

/** A pseudo-random generator with a fixed seed, so that failures can be reproduced. */
function rng(seed: number) { return () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 - 0.5; }; }

function element(): CorotElement {
  const mat = material('Steel', 210e9, 0.3, 7850, 355e6, 1.2e-5), sec = secGeneric('Bar', 2e-3, 3e-6, 1.5e-6, 2e-6);
  const L = 1.7, a = [0.6, 0.8, 0], R0: M3 = [a[0], -a[1], 0, a[1], a[0], 0, 0, 0, 1];   // columns = local axes
  const k12 = localStiffness(mat, sec, L, false, false);
  return { n: [0, 1], R0, off: [[0, 0, 0], [0, 0, 0]], l0: L, K7: localK7(k12, []) };
}
const state = (r: () => number, s = 0.4) => ({ x1: [0.1 * r(), 0.1 * r(), 0.1 * r()], x2: [1.02 + 0.1 * r(), 1.36 + 0.1 * r(), 0.1 * r()], R1: expSO3([s * r(), s * r(), s * r()]), R2: expSO3([s * r(), s * r(), s * r()]) });

describe('co-rotational frame element', () => {
  it('exp and log of rotations are inverse to each other, also close to a half turn', () => {
    const r = rng(7);
    for (let k = 0; k < 50; k++) {
      const w = [r(), r(), r()], n = Math.hypot(...w), t = k < 25 ? 3 * r() + 1.5 : Math.PI - 10 ** (-1 - 0.4 * k / 5);
      const ww = w.map(x => x * t / n), back = logSO3(expSO3(ww));
      for (let i = 0; i < 3; i++) expect(back[i]).toBeCloseTo(ww[i], 7);
    }
  });

  it('the nodal forces are the exact gradient of the strain energy', () => {
    const el = element(), r = rng(3);
    for (let k = 0; k < 5; k++) {
      const { x1, x2, R1, R2 } = state(r), f = corotForces(el, x1, x2, R1, R2).f;
      const scale = Math.max(...f.map(Math.abs));
      for (let c = 0; c < 12; c++) {
        const h = c % 6 < 3 ? 1e-7 : 1e-7, E = (sg: number) => {
          let y1 = x1, y2 = x2, S1 = R1, S2 = R2;
          if (c % 6 < 3) { const y = [...(c < 6 ? x1 : x2)]; y[c % 6] += sg * h; if (c < 6) y1 = y; else y2 = y; }
          else { const w = [0, 0, 0]; w[c % 6 - 3] = sg * h; if (c < 6) S1 = mm(expSO3(w), R1); else S2 = mm(expSO3(w), R2); }
          return corotForces(el, y1, y2, S1, S2).energy;
        };
        expect(Math.abs((E(1) - E(-1)) / (2 * h) - f[c]) / scale).toBeLessThan(1e-5);
      }
    }
  });

  it('a rigid-body motion gives no strain and no force', () => {
    const el = element(), r = rng(11);
    for (let k = 0; k < 5; k++) {
      const Q = expSO3([2 * r(), 2 * r(), 2 * r()]), t = [r(), r(), r()];
      const X1 = [0, 0, 0], X2 = [el.l0 * 0.6, el.l0 * 0.8, 0];
      const move = (x: number[]) => [0, 1, 2].map(i => Q[3 * i] * x[0] + Q[3 * i + 1] * x[1] + Q[3 * i + 2] * x[2] + t[i]);
      const st = corotForces(el, move(X1), move(X2), Q, Q);
      expect(Math.max(...st.p.map(Math.abs))).toBeLessThan(1e-12);
      expect(Math.max(...st.f.map(Math.abs))).toBeLessThan(1e-3);
    }
  });

  it('the tangent is symmetric and, in the undeformed state, equals the linear stiffness', () => {
    const el = element(), I: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    const K = corotTangent(el, [0, 0, 0], [el.l0 * 0.6, el.l0 * 0.8, 0], I, I);
    const mat = material('Steel', 210e9, 0.3, 7850, 355e6, 1.2e-5), sec = secGeneric('Bar', 2e-3, 3e-6, 1.5e-6, 2e-6);
    const kl = localStiffness(mat, sec, el.l0, false, false), T = el.R0, big = Math.max(...kl.flat().map(Math.abs));
    // Global linear stiffness: Λᵀ k Λ with Λ = blockdiag(R0ᵀ).
    const L = (i: number, j: number) => (Math.floor(i / 3) === Math.floor(j / 3) ? T[3 * (j % 3) + (i % 3)] : 0);
    for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) {
      let s = 0; for (let a = 0; a < 12; a++) for (let b = 0; b < 12; b++) s += L(a, i) * kl[a][b] * L(b, j);
      expect(Math.abs(K[i][j] - s) / big).toBeLessThan(1e-6);
      expect(K[i][j]).toBe(K[j][i]);
    }
  });

  it('a small load out of plane gives the linear solution', () => {
    const mat = material('Steel', 210e9, 0.3, 0, 355e6, 0), sec = secGeneric('Tube', 2e-3, 3e-6, 1.5e-6, 2e-6);
    const parts = [...beamChain(v(0, 0, 0), v(2, 1, 0), 6, mat, sec), ...beamChain(v(2, 1, 0), v(2, 1, 1.5), 4, mat, sec)];
    const m = buildModel(parts, [support(v(0, 0, 0))], [pointLoad(v(2, 1, 1.5), v(3, -2, -4), v(1, 0.5, -0.7))]);
    const lin = runAnalysis(m, { kind: 'static' }), nl = runAnalysis(m, { kind: 'nonlinear', steps: 1 });
    const a = lin.cases[0].u, b = nl.cases[0].u, big = Math.max(...a.map(Math.abs));
    for (let i = 0; i < a.length; i++) expect(Math.abs(a[i] - b[i]) / big).toBeLessThan(1e-4);
  });

  it('records the displacement of a monitored node along the path', () => {
    const mat = material('Steel', 210e9, 0.3, 0, 355e6, 0), sec = secGeneric('Bar', 1e-3, 1e-6, 1e-6, 2e-6);
    const m = buildModel(beamChain(v(0, 0, 0), v(1, 0, 0), 10, mat, sec), [support(v(0, 0, 0))], [pointLoad(v(1, 0, 0), v(0, 0, -100))]);
    const r = runAnalysis(m, { kind: 'nonlinear', steps: 4, monitor: { node: nearestNode(m, v(1, 0, 0)), dof: 2 } });
    expect(r.path!.length).toBe(5);
    const last = r.path![4];
    expect(last[0]).toBeCloseTo(1, 9);
    expect(last[2]).toBeCloseTo(r.cases[0].u[6 * nearestNode(m, v(1, 0, 0)) + 2], 12);
  });

  it('a pure end moment gives a clean equilibrium check (no applied force to compare with)', () => {
    const mat = material('Steel', 210e9, 0.3, 0, 355e6, 0), sec = secGeneric('Bar', 1e-3, 1e-6, 1e-6, 2e-6), M = Math.PI / 2 * 210e9 * 1e-6;
    const m = buildModel(beamChain(v(0, 0, 0), v(1, 0, 0), 10, mat, sec), [support(v(0, 0, 0))], [pointLoad(v(1, 0, 0), v(0, 0, 0), v(0, -M, 0))]);
    const r = runAnalysis(m, { kind: 'nonlinear', steps: 4 });
    expect(r.cases[0].equilibrium.relError).toBeLessThan(1e-9);
    expect(r.messages.filter(x => /equilibrium/.test(x))).toEqual([]);
  });
});

describe('two-node springs and point masses', () => {
  it('a spring in local axes is stiff along its line and soft across it', () => {
    // Spring from a fixed point to a free node at 30 degrees in plan: k1 along the line, k2 across it.
    const c = Math.cos(Math.PI / 6), sn = Math.sin(Math.PI / 6), A = v(0, 0, 0), B = v(2 * c, 2 * sn, 0), k1 = 4e6, k2 = 1e5, P = 1000;
    const solve = (F: ReturnType<typeof v>) => {
      const m = buildModel([spring(A, B, [k1, k2, k2, 0, 0, 0], { local: true })], [support(A), support(B, 'rx ry rz')], [pointLoad(B, F)]);
      const r = runAnalysis(m, { kind: 'static' }), n = nearestNode(m, B), u = r.cases[0].u;
      return { d: v(u[6 * n], u[6 * n + 1], u[6 * n + 2]), f: r.cases[0].springF!, table: resultTable(r, 0, 4, unitSystem('SI')) };
    };
    const along = solve(v(P * c, P * sn, 0));
    expect(along.d.x).toBeCloseTo(P / k1 * c, 12); expect(along.d.y).toBeCloseTo(P / k1 * sn, 12);
    expect(along.f[0]).toBeCloseTo(P, 6);                      // axial force in the spring axes
    expect(along.table[0].slice(0, 5)).toEqual(['Spring', 'ID', 'Node a', 'Node b', 'Fx [kN]']);
    expect(along.table[1][4]).toBeCloseTo(P / 1000, 6);
    const across = solve(v(-P * sn, P * c, 0));
    expect(across.d.x).toBeCloseTo(-P / k2 * sn, 10); expect(across.d.y).toBeCloseTo(P / k2 * c, 10);
    expect(across.f[1]).toBeCloseTo(P, 6);
  });

  it('point masses enter the mass matrix only (no weight under gravity)', () => {
    const mat = material('Steel', 210e9, 0.3, 0, 355e6, 0), sec = secGeneric('Bar', 1e-3, 1e-6, 1e-6, 2e-6);
    const m = buildModel([...beamChain(v(0, 0, 0), v(0, 0, 3), 3, mat, sec), pointMass(v(0, 0, 3), 1000)], [support(v(0, 0, 0))], []);
    expect(m.masses.length).toBe(1);
    const modal = runAnalysis(m, { kind: 'modal', modes: 2 });
    expect(modal.modes[0].value).toBeCloseTo(Math.sqrt(3 * 210e9 * 1e-6 / (1000 * 27)) / (2 * Math.PI), 6);
    const missing = buildModel([...beamChain(v(0, 0, 0), v(0, 0, 3), 3, mat, sec), pointMass(v(5, 5, 5), 1000)], [support(v(0, 0, 0))], []);
    expect(missing.masses.length).toBe(0);
    expect(missing.warnings.join(' ')).toMatch(/does not touch any node/);
  });
});
