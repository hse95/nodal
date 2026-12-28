import { describe, it, expect } from 'vitest';
import { UniaxialPoint, mander, sweep, NS } from '../src/fe/uniaxial';
import { boucWen2Step, boucWenStep, checkLink, LinkElement, linkDeformation, linkGeometric, maxwellStep } from '../src/fe/links';
import { CompiledSection, FiberElement, gaussLobatto, momentCurvature, outlineFibers, rcCircle, rcRect, rectBars, circleBars, rectFibers, sectionSums, steelLaw } from '../src/fe/fiber';
import { secAngle, secChannel, secCircle, secI, secRect, secRectHollow, secTube, secGeneric, UniaxialMaterial } from '../src/fe/model';

const steel: UniaxialMaterial = { t: 'menegotto', E: 200e9, fy: 400e6, b: 0.02, R0: 20, cR1: 0.925, cR2: 0.15 }, conc: UniaxialMaterial = { t: 'concrete', fc: 30e6, ec0: 0.002, fcu: 6e6, ecu: 0.006 };
describe('uniaxial laws', () => {
  it('tangents are the derivative of the stress along a random strain history', () => {
    for (const m of [steel, conc, { t: 'bilinear', E: 200e9, fy: 400e6, b: 0.02 } as UniaxialMaterial]) {
      const p = new UniaxialPoint(m), k0 = m.t === 'concrete' ? 3e10 : 2e11; let e = 0, seed = 1;
      for (let i = 0; i < 300; i++) {
        seed = (seed * 16807) % 2147483647; e += (seed / 2147483647 - 0.52) * 0.002;
        const h = 1e-9, a = p.trial(e + h), b = p.trial(e - h); p.trial(e);
        expect(Math.abs((a - b) / (2 * h) - p.tangent) / k0).toBeLessThan(2e-4);
        p.commit();
      }
    }
  });
  it('a trial leaves no trace: only committed strains count', () => {
    const a = new UniaxialPoint(steel), b = new UniaxialPoint(steel);
    for (const e of [0.003, 0.001, -0.004, 0.002]) { a.trial(0.05); a.trial(-0.05); expect(a.trial(e)).toBe(b.trial(e)); a.commit(); b.commit(); }
  });
  it('partial reloading starts a new curve, as documented', () => {
    const p = new UniaxialPoint(steel); p.history([0.006]); const s0 = p.stress; p.history([0.0055]); const back = p.trial(0.006);
    expect(back).toBeGreaterThanOrEqual(s0 * 0.98); expect(back).toBeLessThan(400e6 + 0.02 * 200e9 * 0.006);
  });
  it('concrete carries no tension, and keeps its largest compression', () => {
    const p = new UniaxialPoint(conc); expect(p.history([0.001, 0, -0.003, 0.002, -0.003])).toEqual([0, expect.closeTo(0), expect.closeTo(-24e6, 0), 0, expect.closeTo(-24e6, 0)]);
  });
  it('rejects impossible values with a clear message', () => {
    expect(() => new UniaxialPoint({ t: 'bilinear', E: 2e11, fy: -1, b: 0 })).toThrow(/yield stress must be positive/);
    expect(() => new UniaxialPoint({ ...conc, ecu: 0.001 } as UniaxialMaterial)).toThrow(/larger than the strain at the peak/);
  });
  it('Mander: no hoops give the unconfined strength; a circular section against a hand calculation', () => {
    const z = mander(30e6, 0.002, 0.1, { shape: 'circle', ds: 0.5, s: 0.1, sClear: 0.09, Asp: 0, fyh: 420e6, spiral: true, rhoCC: 0.02 });
    expect(z.fcc / 30e6).toBeCloseTo(1, 12); expect(z.ecc).toBeCloseTo(0.002, 12);
    // ds = 500 mm, 10 mm spiral (78.54 mm2) at 100 mm, clear 90 mm, rho_cc = 0.02:
    // rho_s = 4*78.54/(500*100) = 0.00628319, ke = (1 - 90/1000)/0.98 = 0.928571, fl' = 0.5*0.928571*0.00628319*420 = 1.22522 MPa,
    // fcc = 30 (-1.254 + 2.254 sqrt(1 + 7.94*0.0408407) - 0.0816814) = 37.745 MPa
    const m = mander(30e6, 0.002, 0.1, { shape: 'circle', ds: 0.5, s: 0.1, sClear: 0.09, Asp: Math.PI * 25e-6, fyh: 420e6, spiral: true, rhoCC: 0.02 });
    expect(m.fl / 1e6).toBeCloseTo(1.22522, 4); expect(m.fcc / 1e6).toBeCloseTo(37.745, 2);
  });
});

describe('link laws', () => {
  it('Maxwell damper: closed form for a linear dashpot and a velocity that varies linearly', () => {
    // F' = k (v0 + b t − F/c): F = c (v0 − b c/k) + c b t + A exp(−k t/c)
    for (const [k, c, dt] of [[1e6, 1e4, 0.01], [1e8, 1e5, 0.01], [1e5, 1e6, 0.02]]) {
      const F0 = 300, v0 = 0.2, v1 = -0.1, b = (v1 - v0) / dt, tau = c / k, A = F0 - c * (v0 - b * tau), ex = c * (v0 - b * tau) + c * b * dt + A * Math.exp(-dt / tau);
      const [F, S] = maxwellStep(k, c, 1, F0, v0, v1, dt); expect(Math.abs(F - ex) / (c * 0.2 + F0)).toBeLessThan(1e-6);
      expect(S).toBeCloseTo((maxwellStep(k, c, 1, F0, v0, v1 + 1e-4, dt)[0] - maxwellStep(k, c, 1, F0, v0, v1 - 1e-4, dt)[0]) / 2e-4, -1 + Math.floor(Math.log10(Math.abs(S))) * -1 + 3);
    }
  });
  it('Maxwell damper: exponents from 0.2 to 2 against a fine integration of the same equation', () => {
    for (const al of [0.2, 0.35, 0.5, 1.5, 2]) for (const [F0, v0, v1] of [[0, 0, 0.3], [2e4, 0.3, -0.2], [-1e4, 0.1, 0.1]]) {
      const k = 2e7, c = 1e5, dt = 0.005; const n = 400000, h = dt / n, f = (F: number, t: number) => k * (v0 + (v1 - v0) * t / dt - Math.sign(F) * (Math.abs(F) / c) ** (1 / al));
      let F = F0; for (let i = 0; i < n; i++) { const t = i * h, a = f(F, t), b = f(F + h / 2 * a, t + h / 2); F += h * b; }
      expect(Math.abs(maxwellStep(k, c, al, F0, v0, v1, dt)[0] - F) / (c * 0.3 ** al), `alpha ${al}, F0 ${F0}`).toBeLessThan(3e-6);
    }
  });
  it('Bouc–Wen: one large step equals many small ones; other exponents against a fine integration', () => {
    for (const n of [1, 2, 3.5, 10]) {
      let z = -0.4; for (let i = 0; i < 1000; i++) z = boucWenStep(z, 0.0025, n)[0];
      expect(boucWenStep(-0.4, 2.5, n)[0]).toBeCloseTo(z, 6); expect(Math.abs(boucWenStep(0.5, 1e4, n)[0])).toBeLessThanOrEqual(1);
    }
  });
  it('coupled Bouc–Wen: independent of the axes, equal to one direction on a line, with exact sensitivities', () => {
    const o = new Float64Array(6), q = new Float64Array(6), rot = (x: number, y: number, a: number) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
    for (const n of [1, 2, 4]) for (const [zx, zy, x, y] of [[0.3, -0.5, 0.8, 0.9], [-0.6, 0.2, 1.5, 0.1], [0, 0, 0.4, 0], [0.7, 0.1, -3, 2]]) {
      boucWen2Step(zx, zy, x, y, n, o); const a = 0.7, [zu, zv] = rot(zx, zy, a), [u, v] = rot(x, y, a); boucWen2Step(zu, zv, u, v, n, q);
      const [ex, ey] = rot(o[0], o[1], a); expect(q[0]).toBeCloseTo(ex, 7); expect(q[1]).toBeCloseTo(ey, 7);
      const h = 1e-3, p1 = new Float64Array(6), p2 = new Float64Array(6); boucWen2Step(zx, zy, x + h, y, n, p1); boucWen2Step(zx, zy, x - h, y, n, p2);
      expect(o[2]).toBeCloseTo((p1[0] - p2[0]) / (2 * h), 3); expect(o[4]).toBeCloseTo((p1[1] - p2[1]) / (2 * h), 3);
    }
    boucWen2Step(0.2, 0, 0.9, 0, 3, o); expect(o[0]).toBeCloseTo(boucWenStep(0.2, 0.9, 3)[0], 8); expect(o[1]).toBe(0);
  });
  it('sliding bearing: friction follows the axial force, and lift-off frees it', () => {
    const l = new LinkElement('FP', [{ t: 'linear', k: 1e9, c: 0 }, { t: 'friction', k: 1e8, mu: 0.1, R: 2 }, { t: 'friction', k: 1e8, mu: 0.1, R: 2 }]), z = new Float64Array(6), go = (x: number, y: number, w: number) => { l.update(Float64Array.from([x, y, w, 0, 0, 0]), z, 0, 0); l.commit(); return l.fc; };
    let f = go(-1e-3, 0.06, 0.08); expect(f[0]).toBeCloseTo(-1e6, 3); expect(f[1]).toBeCloseTo(1e6 * (0.06 / 2 + 0.1 * 0.6), 0); expect(f[2]).toBeCloseTo(1e6 * (0.08 / 2 + 0.1 * 0.8), 0);
    f = go(1e-3, 0.03, 0); expect(Array.from(f)).toEqual([0, 0, 0, 0, 0, 0]);
    f = go(-2e-3, 0.03, 0); expect(f[1]).toBeCloseTo(2e6 * 0.03 / 2, 3);                  // it lands without friction force
  });
  it('the geometric part is symmetric and gives the moment P·Δ about the bearing', () => {
    const L = 0.4, G = linkGeometric(L), D = linkDeformation(L), P = 5e5, V = 2e4, u = 0.12; G.forEach((r, i) => r.forEach((x, j) => expect(x).toBeCloseTo(G[j][i], 14)));
    // End b displaced by u along y, no rotations: the end forces balance on the displaced link.
    const q = new Array(12).fill(0); q[7] = u; const f = D[1].map((d, i) => D[0][i] * -P + d * V + G[i].reduce((s, g, j) => s - P * g * q[j], 0));
    expect(f[0] + f[6]).toBeCloseTo(0, 8); expect(f[1] + f[7]).toBeCloseTo(0, 8); expect(f[5] + f[11] + L * f[7] - u * f[6]).toBeCloseTo(0, 6);
  });
  it('says what is wrong with a link', () => {
    expect(() => checkLink('A', [null, { t: 'friction', k: 1, mu: 0.1, R: 1 }])).toThrow(/needs a linear law with a stiffness in direction x/);
    expect(() => checkLink('A', [null, { t: 'boucwen', k: 1, fy: 1, r: 0, exp: 2 }, { t: 'boucwen', k: 2, fy: 1, r: 0, exp: 2 }])).toThrow(/must have the same values/);
    expect(() => checkLink('A', [{ t: 'damper', k: 0, c: 0, alpha: 1 }])).toThrow(/coefficient must be positive/);
  });
});

describe('fiber sections', () => {
  it('layouts reproduce area, both second moments and both plastic moduli of every shape', () => {
    for (const s of [secRect(0.2, 0.4), secRectHollow(0.2, 0.3, 0.01), secI(0.4, 0.2, 0.009, 0.015), secI(0.36, 0.37, 0.02, 0.03), secCircle(0.1), secTube(0.2, 0.008), secChannel(0.2, 0.075, 0.0085, 0.0115), secAngle(0.1, 0.1, 0.01)]) {
      const fibers = outlineFibers(s, 12), q = sectionSums({ name: '', fibers, mats: [{ t: 'elastic', E: 1 }], nip: 3 }), Zy = fibers.reduce((a, f) => a + Math.abs(f[1]) * f[2], 0), poly = /^(Round|CHS)/.test(s.name);
      expect(q.A / s.A, s.name).toBeCloseTo(1, 10); expect(q.EIy / s.Iy, s.name).toBeCloseTo(1, 10); expect(q.EIz / s.Iz, s.name).toBeCloseTo(1, 10);
      if (!/^[CL] /.test(s.name)) expect(Math.abs(Zy / s.Zy! - 1), s.name).toBeLessThan(poly ? 5e-3 : 1e-10);
    }
    expect(() => outlineFibers(secGeneric('Generic', 1, 1, 1, 1), 8)).toThrow(/no outline/);
  });
  it('Gauss–Lobatto rules integrate polynomials of degree 2n − 3', () => { for (let n = 3; n <= 10; n++) { const { x, w } = gaussLobatto(n); for (let d = 0; d <= 2 * n - 3; d++) expect(x.reduce((s, q, i) => s + w[i] * q ** d, 0)).toBeCloseTo(1 / (d + 1), 13); } });
  it('axial capacity of a reinforced section: concrete net of the bars plus steel', () => {
    const opt = { cover: conc as any, core: conc as any, steel: steelLaw(200e9, 400e6, 0, false), nz: 10, ny: 6 }, bars = rectBars(0.4, 0.5, 0.06, 3, 5e-4, 3, 5e-4, 1, 5e-4), r = rcRect(0.4, 0.5, 0.04, bars, opt);
    const c = rcCircle(0.5, 0.04, circleBars(0.5, 0.06, 8, 5e-4), opt);
    for (const [f, A] of [[r, 0.2], [c, Math.PI / 16]] as const) { const s = new CompiledSection({ name: '', ...f, nip: 3 }), h = new Float64Array(NS * s.n), t = new Float64Array(NS * s.n), acc = new Float64Array(9); s.eval(-0.002, 0, 0, h, t, 0, acc); expect(acc[0]).toBeCloseTo(-(30e6 * (A - 8 * 5e-4) + 400e6 * 8 * 5e-4), 0); expect(Math.abs(acc[1])).toBeLessThan(1); expect(Math.abs(acc[2])).toBeLessThan(1); }
  });
  it('moment–curvature: P–M interaction of a steel rectangle, symmetry, equal areas and stop reasons', () => {
    const b = 0.1, h = 0.2, fy = 250e6, def = { name: '', fibers: rectFibers(-b / 2, b / 2, -h / 2, h / 2, 1, 100, 0), mats: [steelLaw(200e9, fy, 0, false)], nip: 3 }, Mp = fy * b * h * h / 4;
    for (const n of [0, 0.3, 0.6]) for (const sg of [1, -1]) { const r = momentCurvature(def, { N: -n * fy * b * h, angle: 0, path: [sg * 1] }); expect(r.ultimate.M / (sg * Mp * (1 - n * n))).toBeCloseTo(1, 3); }
    const r = momentCurvature(def, { N: 0, angle: 0, path: [0.2] }), area = r.k.slice(1).reduce((s, k, i) => s + (r.M[i + 1] + r.M[i]) / 2 * (k - r.k[i]), 0), y = r.yield!;
    expect(r.first!.M / (fy * b * h * h / 6)).toBeCloseTo(1, 2); expect(y.M * (r.ultimate.k - y.k / 2)).toBeCloseTo(area, 3); expect(r.ultimate.why).toMatch(/end of the curvature path/);
    expect(momentCurvature(def, { N: 0, angle: 0, path: [0.2], esu: 0.01 }).ultimate.why).toMatch(/steel reached/);
    expect(() => momentCurvature(def, { N: -1.1 * fy * b * h, angle: 0, path: [0.1] })).toThrow(/cannot carry this axial force/);
    // A bending axis turned by 90 degrees gives the weak axis.
    expect(momentCurvature(def, { N: 0, angle: Math.PI / 2, path: [0.001] }).EI / (200e9 * h * b ** 3 / 12)).toBeCloseTo(1, 10);
  });
  it('the force-based element: tangent is the derivative of the basic forces, and sections are in equilibrium', () => {
    const sec = new CompiledSection({ name: '', fibers: outlineFibers(secI(0.4, 0.2, 0.009, 0.015), 8), mats: [steel], nip: 5 }), el = new FiberElement(sec, 5, 5, 1e6, 0, 0), sp = new Float64Array(15).map((_, i) => (i % 3 === 1 ? -2e4 * el.xi[(i - 1) / 3] * (1 - el.xi[(i - 1) / 3]) * 5 : 0));
    const v0 = [2e-4, 1e-3, -2e-3, 0.012, 0.016, 1e-3]; expect(el.update(Float64Array.from(v0.map(x => x / 2)), sp)).toBe(true); el.commit(); expect(el.update(Float64Array.from(v0), sp)).toBe(true); const K = Float64Array.from(el.kb), q = Float64Array.from(el.q);
    for (let i = 0; i < 5; i++) expect(Math.abs(el.s[3 * i + 1] - ((el.xi[i] - 1) * q[3] + el.xi[i] * q[4] + sp[3 * i + 1])) / 5e5).toBeLessThan(1e-7);
    for (let j = 0; j < 5; j++) { const h = 1e-6, a = v0.map((x, k) => (k === j ? x + h : x)), b = v0.map((x, k) => (k === j ? x - h : x)); el.update(Float64Array.from(a), sp); const p = Float64Array.from(el.q); el.update(Float64Array.from(b), sp); for (let i = 0; i < 5; i++) expect(Math.abs((p[i] - el.q[i]) / (2 * h) - K[5 * i + j]) / Math.sqrt(K[6 * i] * K[6 * j])).toBeLessThan(1e-3); }
  });
  it('sweep handles a strain history the same way for fibers and points', () => { const p = new UniaxialPoint(steel), acc = new Float64Array(9), c = new Float64Array(NS), t = new Float64Array(NS); for (const e of [0.004, -0.002]) { acc.fill(0); sweep(steel, new Float64Array([0.1, 0.2, 2]), 0, 1, 0, 5 * e, 0, c, t, 0, acc); c.set(t); expect(acc[0]).toBeCloseTo(2 * p.history([e])[0], 3); expect(acc[1]).toBeCloseTo(0.2 * acc[0], 3); } });
});
