/** Reinforcing steel after Dodd and Restrepo-Posada (1995). */
import { describe, expect, it } from 'vitest';
import { UniaxialPoint, checkUniaxial } from '../src/fe/uniaxial';
import type { UniaxialMaterial } from '../src/fe/model';
import ops from './fixtures/opensees-rebar.json';

type Steel = Extract<UniaxialMaterial, { t: 'rebar' }>;
const steels = Object.entries(ops.steels).map(([k, m]) => [k, { t: 'rebar', ...m } as Steel] as const), G380 = steels[0][1];
const along = (path: number[], n: number): number[] => { const out: number[] = []; let at = 0; for (const t of path) { for (let i = 1; i <= n; i++) out.push(at + (t - at) * i / n); at = t; } return out; };

describe('reinforcing steel law', () => {
  it('follows its input: plateau, slope where hardening starts, ultimate strength', () => {
    for (const [, m] of steels) {
      const p = new UniaxialPoint(m), at = (e: number) => { p.trial(e); return [p.stress, p.tangent]; };
      expect(at(0.5 * m.fy / m.E)[1] / m.E).toBeCloseTo(1, 2); for (const e of [1.05 * m.fy / m.E, 0.99 * m.esh]) { expect(at(e)[0]).toBeCloseTo(m.fy, 8); expect(Math.abs(at(e)[1])).toBeLessThan(1e-9 * m.E); }
      expect(at(m.esh * (1 + 1e-9))[1] / m.Esh).toBeCloseTo(1, 6); expect(at(m.esu)[0]).toBeCloseTo(m.fu, 8); expect(Math.abs(at(m.esu * (1 - 1e-9))[1])).toBeLessThan(1e-3 * m.Esh); expect(at(1.2 * m.esu)[0]).toBeCloseTo(m.fu, 8);
    }
  });
  // OpenSees stops the iteration for the sharp bend of a reversal curve after ten steps; the differences lie there.
  it('agrees with OpenSees along cyclic strain histories', () => {
    for (const [k, m] of steels) for (const [name, path] of Object.entries(ops.paths)) {
      const s = new UniaxialPoint(m).history(along(path, ops.steps)).filter((_, i) => i % ops.every === ops.every - 1), o = (ops.stress as Record<string, number[]>)[`${k}: ${name}`], d = s.map((x, i) => Math.abs(x - o[i])).sort((a, b) => a - b);
      if (process.env.SHOW) console.log(k, name, 'median', d[d.length >> 1].toFixed(4), '90 %', d[Math.floor(0.9 * d.length)].toFixed(3), 'max', d[d.length - 1].toFixed(2), 'MPa');
      expect(s.length).toBe(o.length); expect(d[d.length >> 1], `${k}: ${name}, median`).toBeLessThan(0.2); expect(d[Math.floor(0.9 * d.length)], `${k}: ${name}, 90 %`).toBeLessThan(0.015 * m.fy); expect(d[d.length - 1], `${k}: ${name}, largest`).toBeLessThan(0.035 * m.fy);
    }
  });
  it('is continuous, has the tangent of its stress, and gives the same path for any step', () => {
    let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (const [, m] of steels) for (let run = 0; run < 25; run++) {
      const path = Array.from({ length: 10 }, () => 0.09 * (rnd() - 0.4)), p = new UniaxialPoint(m); let at = 0, s0 = 0;
      for (const t of path) {
        const n = 400, h = (t - at) / n;
        for (let i = 1; i <= n; i++) {
          const e = at + h * i, s = p.trial(e), k = p.tangent; expect(Math.abs(s)).toBeLessThan(1.3 * m.fu); expect(k).toBeGreaterThan(-1e-6 * m.E); expect(k).toBeLessThan(1.25 * m.E); expect(Math.abs(s - s0)).toBeLessThan(1.25 * m.E * Math.abs(h) + 1e-6 * m.fy);
          if (i % 37 === 0) { const d = 1e-7 * Math.sign(h), num = (p.trial(e + d) - p.trial(e - d)) / (2 * d); expect(Math.abs(num - k)).toBeLessThan(0.02 * m.E); p.trial(e); }
          p.commit(); s0 = s;
        }
        at = t;
      }
      const once = new UniaxialPoint(m).history(path); expect(Math.abs(once[once.length - 1] - s0)).toBeLessThan(1e-6 * m.fy);
    }
  });
  it('resumes the curve after a small unloading', () => {
    const p = new UniaxialPoint(G380), q = new UniaxialPoint(G380), a = p.history(along([0.03, 0.0285, 0.032], 50)), b = q.history(along([0.032], 50)); expect(a[a.length - 1]).toBeCloseTo(b[b.length - 1], 8);
  });
  it('explains wrong input', () => {
    const bad = (c: Partial<Steel>) => () => checkUniaxial({ ...G380, ...c }); expect(bad({ fu: 400 })).toThrow(/ultimate strength/); expect(bad({ esh: 0.001 })).toThrow(/after the yield strain/); expect(bad({ esu: 0.005 })).toThrow(/ultimate strain/); expect(bad({ Esh: 500 })).toThrow(/hardening modulus/);
  });
});
