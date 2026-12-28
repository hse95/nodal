import { describe, it, expect } from 'vitest';
import { siteCoefficients, responseCoefficient, equivalentLateralForce, periodCap, exponentK, approximatePeriod, allowableDrift, torsionAmplification, spectrumScale, exposureKz, meanKz, leewardCp, windLoads, elevationFactor, WindInput } from '../src/design/asce7';

const ft = 0.3048;
describe('ASCE 7-16 site coefficients (Tables 11.4-1 and 11.4-2, Supplements 1 and 3)', () => {
  it('table values and interpolation', () => {
    const c = siteCoefficients(1.5, 0.6, 'C'); expect(c.Fa).toBe(1.2); expect(c.Fv).toBe(1.4); expect(c.SDS).toBeCloseTo(1.2, 12); expect(c.SD1).toBeCloseTo(0.56, 12);
    expect(siteCoefficients(0.625, 0.15, 'D').Fa).toBeCloseTo(1.3, 12); expect(siteCoefficients(0.625, 0.15, 'd').Fv).toBeCloseTo(2.3, 12);
    expect(siteCoefficients(0.1, 0.05, 'E').Fa).toBe(2.4); expect(siteCoefficients(2, 0.9, 'B').Fa).toBe(0.9);
    expect(siteCoefficients(1.5, 0.15, 'default').Fa).toBe(1.2); expect(siteCoefficients(1.5, 0.15, 'D').Fa).toBe(1);
  });
  it('asks for a site-specific study where Section 11.4.8 does', () => {
    expect(() => siteCoefficients(1, 0.4, 'F')).toThrow(/site response analysis/); expect(() => siteCoefficients(1, 0.1, 'E')).toThrow(/hazard analysis/); expect(() => siteCoefficients(0.5, 0.2, 'D')).toThrow(/hazard analysis.*Exception/);
    expect(siteCoefficients(0.5, 0.19, 'D').SM1).toBeCloseTo(2.22 * 0.19, 10); expect(siteCoefficients(0.5, 0.2, 'D', true).SM1).toBeCloseTo(1.5 * 2.2 * 0.2, 12); expect(() => siteCoefficients(1.2, 0.3, 'E', true)).toThrow(/hazard analysis/);
    expect(() => siteCoefficients(1, 0.3, 'G')).toThrow(/Site class must be/); expect(() => siteCoefficients(0, 0.3, 'C')).toThrow(/positive/);
  });
});
describe('equivalent lateral force procedure', () => {
  const base = { SDS: 1, SD1: 0.6, S1: 0.4, TL: 8, R: 8, Ie: 1 };
  it('Cs follows its branches and is continuous between them', () => {
    expect(responseCoefficient({ ...base, T: 0.3 }).Cs).toBe(0.125); expect(responseCoefficient({ ...base, T: 0.6 }).Cs).toBeCloseTo(0.125, 12); expect(responseCoefficient({ ...base, T: 1.2 }).Cs).toBeCloseTo(0.0625, 12);
    expect(responseCoefficient({ ...base, T: 5 })).toMatchObject({ Cs: 0.044, governs: 'min1' }); expect(responseCoefficient({ ...base, S1: 0.8, T: 5 })).toMatchObject({ Cs: 0.05, governs: 'min2' }); expect(responseCoefficient({ ...base, S1: 0.8, T: 0.3 }).governs).toBe('basic');
    const big = { ...base, SD1: 3, SDS: 1.1, R: 1.5 }; expect(responseCoefficient({ ...big, T: 8.0001 }).cap / responseCoefficient({ ...big, T: 8 }).cap).toBeCloseTo(1, 3); expect(responseCoefficient({ ...big, T: 16 }).cap).toBeCloseTo(3 * 8 / 256 / 1.5, 12);
    expect(responseCoefficient({ ...base, SDS: 0.1, SD1: 0.05, R: 8, T: 1 }).Cs).toBe(0.01); expect(() => responseCoefficient({ ...base, R: 0, T: 1 })).toThrow(/R must be positive/); expect(() => responseCoefficient({ ...base, S1: 0, T: 1 })).not.toThrow();
    expect(responseCoefficient({ ...base, Ie: 1.5, T: 0.2 }).Cs).toBeCloseTo(1 / (8 / 1.5), 12);
  });
  it('period, its limit and the exponent k', () => {
    expect(approximatePeriod(4, 60 * ft)).toBeCloseTo(0.02 * 60 ** 0.75, 12); expect(approximatePeriod(1, 100 * ft)).toBeCloseTo(0.016 * 100 ** 0.9, 12); expect(() => approximatePeriod(7, 10)).toThrow(/System/);
    expect([0.05, 0.1, 0.125, 0.15, 0.2, 0.25, 0.3, 0.35, 0.6].map(periodCap).map(x => +x.toFixed(4))).toEqual([1.7, 1.7, 1.65, 1.6, 1.5, 1.45, 1.4, 1.4, 1.4]); expect([0.2, 0.5, 1.5, 2.5, 4].map(exponentK)).toEqual([1, 1, 1.5, 2, 2]);
    // Metric form of Table 12.8-2 (Ct = 0.0724 for heights in m).
    expect(approximatePeriod(0, 40) / (0.0724 * 40 ** 0.8)).toBeCloseTo(1, 2);
  });
  it('forces add up to V, take the right period, and equal weights at k = 1 give an inverted triangle', () => {
    const lev = [1, 2, 3].map(i => ({ name: `${i}`, h: 3 * i, w: 1e6 })), r = equivalentLateralForce({ ...base, system: 4, hn: 9 }, lev);
    expect(r.k).toBe(1); expect(r.V).toBeCloseTo(0.125 * 3e6, 6); r.rows.forEach((x, i) => expect(x.F).toBeCloseTo(r.V * (i + 1) / 6, 6)); expect(r.rows[0].V).toBeCloseTo(r.V, 6); expect(r.rows[0].M).toBeCloseTo(r.V * (1 + 4 + 9) * 3 / 6, 4); expect(r.rows[1].M).toBeCloseTo(r.rows[1].F * 3 + r.rows[2].F * 6, 4);
    expect(equivalentLateralForce({ ...base, system: 4, hn: 9, Tcalc: 0.1 }, lev)).toMatchObject({ T: 0.1, Tsource: 'computed' }); expect(equivalentLateralForce({ ...base, system: 4, hn: 9, Tcalc: 5 }, lev).Tsource).toBe('capped'); expect(equivalentLateralForce({ ...base, system: 4, hn: 9, Tgiven: 5 }, lev).T).toBe(5);
    expect(() => equivalentLateralForce({ ...base, system: 4, hn: 9 }, lev.map(l => ({ ...l, w: 0 })))).toThrow(/no seismic weight/);
  });
  it('torsion, drift limits and spectrum scaling', () => {
    expect(torsionAmplification(1.1)).toBe(1); expect(torsionAmplification(1.5)).toBeCloseTo(1.5625, 12); expect(torsionAmplification(9)).toBe(3);
    expect([1, 2, 3, 4].map(c => allowableDrift(c, 0))).toEqual([0.02, 0.02, 0.015, 0.01]); expect([1, 3, 4].map(c => allowableDrift(c, 1))).toEqual([0.025, 0.02, 0.015]); expect(allowableDrift(4, 2)).toBe(0.01); expect(allowableDrift(1, 3)).toBe(0.007); expect(() => allowableDrift(5, 0)).toThrow(/Risk category/); expect(() => allowableDrift(1, 4)).toThrow(/Building/);
    expect(spectrumScale(80, 100, false)).toEqual({ force: 1.25, drift: 1 }); expect(spectrumScale(80, 100, true)).toEqual({ force: 1.25, drift: 1.25 }); expect(spectrumScale(120, 100, true)).toEqual({ force: 1, drift: 1 });
  });
  it('reproduces the stability coefficients of NIST TN 1863-1, Table B-10 (building MC4, ELF)', () => {
    // Vi x Cd [kip], Px [kip], drift [in], story height [in], published theta.
    for (const [VC, P, D, h, th] of [[488, 1095, 2.28, 168, 0.030], [874, 2479, 3.0, 168, 0.051], [1088, 3877, 3.33, 168, 0.071], [1171, 5293, 3.51, 216, 0.074]]) expect(Math.abs(P * D / (VC * h) - th)).toBeLessThan(6e-4);
  });
});
describe('wind on buildings', () => {
  const q: WindInput = { edition: '7-22', V: 50, exposure: 'C', Kzt: 1, Kd: 0.85, Ke: 1, G: 0.85, GCpi: 0.18, B: 30, L: 20, h: 40 }, levels = Array.from({ length: 10 }, (_, i) => ({ name: `${i}`, z: 4 * (i + 1) }));
  it('exposure coefficients at 15 ft and the closed-form mean', () => {
    // Table 26.10-1 rounds these to 0.57, 0.85, 1.03 (7-16 and 7-22).
    expect(exposureKz('7-16', 'B', 1)).toBeCloseTo(0.575, 3); expect(exposureKz('7-16', 'C', 0)).toBeCloseTo(0.849, 3); expect(exposureKz('7-16', 'D', 4)).toBeCloseTo(1.03, 2); expect(exposureKz('7-22', 'C', 4)).toBeCloseTo(0.85, 2); expect(exposureKz('7-22', 'D', 4)).toBeCloseTo(1.04, 2);
    expect(exposureKz('7-22', 'C', 5000)).toBe(2.41);
    for (const [a, b] of [[0, 3], [2, 9], [10, 33], [700, 900]]) { let s = 0; const n = 20000; for (let i = 0; i < n; i++) s += exposureKz('7-22', 'C', a + (b - a) * (i + 0.5) / n); expect(meanKz('7-22', 'C', a, b)).toBeCloseTo(s / n, 7); }
  });
  it('leeward coefficient, elevation factor', () => { expect([0.5, 1, 1.5, 2, 3, 4, 8].map(leewardCp).map(x => +x.toFixed(4))).toEqual([-0.5, -0.5, -0.4, -0.3, -0.25, -0.2, -0.2]); expect(elevationFactor(0)).toBe(1); expect(elevationFactor(1000 * ft)).toBeCloseTo(0.96, 2); expect(elevationFactor(5000 * ft)).toBeCloseTo(0.83, 2); });
  it('both editions give the same pressures except for the change of Kz: Kd moves, but acts once', () => {
    const a = windLoads(q, levels), b = windLoads({ ...q, edition: '7-16' }, levels), k = exposureKz('7-22', 'C', 40) / exposureKz('7-16', 'C', 40); expect(a.leeward / b.leeward).toBeCloseTo(k, 10); expect(a.qh / b.qh).toBeCloseTo(k / 0.85, 10); expect(a.internal / b.internal).toBeCloseTo(k, 10);
    // SI form: q = 0.613 Kz Kzt Ke V².
    expect(a.qh / (0.613 * a.Kh * 2500)).toBeCloseTo(1, 2); expect(windLoads({ ...q, si: true }, levels).qh / (0.613 * a.Kh * 2500)).toBeCloseTo(1, 12);
  });
  it('strips cover the wall, forces grow with the square of the speed, and the minimum of 16 psf holds in light wind', () => {
    const a = windLoads(q, levels), b = windLoads({ ...q, V: 100 }, levels), c = windLoads({ ...q, V: 20 }, levels); expect(a.rows[0].z0).toBe(2); expect(a.rows[9].z1).toBe(40); a.rows.forEach((r, i) => { if (i) expect(r.z0).toBe(a.rows[i - 1].z1); }); expect(b.total / a.total).toBeCloseTo(4, 10); expect(b.ground / a.ground).toBeCloseTo(4, 10);
    expect(c.rows.every(r => r.governs === 'minimum')).toBe(true); expect(c.total).toBeCloseTo(16 * 47.880258980336 * 30 * 38, 3); expect(16 * 47.880258980336 / 1000).toBeCloseTo(0.77, 2); expect(windLoads({ ...q, h: 41 }, levels).rows[9].z1).toBe(41);
  });
});
