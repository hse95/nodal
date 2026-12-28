import { describe, it, expect } from 'vitest';
import { findShape, shapeNames, sectionOf, angleGeometry, shapeOf, SteelShape, builtUpI, doubleAngle } from '../src/design/shapes';
import { findHss, findW, hssNames } from '../src/design/steel';

const S = (n: string): SteelShape => { const s = findShape(n); if (!s) throw new Error(`no shape ${n}`); return s; };
const all = (k: any[]) => shapeNames(k).map(S);
/** Relative difference of two numbers, with the name of the shape in the message. */
const near = (got: number, ref: number, tol: number, what: string) => expect(Math.abs(got / ref - 1), `${what}: ${got} against ${ref}`).toBeLessThan(tol);

describe('AISC shapes tables', () => {
  it('has every family, and finds shapes by the usual spellings', () => {
    const n = (k: any[]) => all(k).length; expect(n(['I'])).toBe(289 + 66); expect(n(['C'])).toBe(72); expect(n(['T'])).toBe(331); expect(n(['L'])).toBe(137); expect(n(['CHS'])).toBe(239); expect(n(['RHS'])).toBe(525);
    for (const [a, b] of [['l4 x 4 x 1/4', 'L4x4x1/4'], ['L3-1/2X3X3/8', 'L3-1/2x3x3/8'], ['L4x4x0.25', 'L4x4x1/4'], ['HSS6.625×0.280', 'HSS6.625x0.280'], ['pipe6std', 'Pipe6STD'], ['PIPE8XS', 'Pipe8XS'], ['Pipe1-1/2STD', 'Pipe1-1/2STD'], ['wt7x34', 'WT7x34'], ['HP12X53', 'HP12x53'], ['2l4x4x1/2', '2L4x4x1/2'], ['HSS3-1/2x3-1/2x1/8', 'HSS3-1/2x3-1/2x1/8'], ['W6x8_5', 'W6x8.5'], ['HSS1/1/2x1/1/2x1/8', 'HSS1-1/2x1-1/2x1/8']]) expect(S(a).name, a).toBe(b);
    for (const bad of ['', 'W12', 'W13x26', 'L4x4', 'Pipe6', 'X12x3', 'HSS', '2L4x4', 'W12x26x3', 'L4x4x', 'HSS4xx2', 'Pipe6XXXS']) expect(findShape(bad), bad).toBeUndefined();
  });
  it('gives the same W and HSS values as the tables of earlier versions', () => {
    for (const s of all(['I']).filter(x => x.name.startsWith('W'))) { const o = findW(s.name)! as any; for (const k of Object.keys(o)) expect((s as any)[k], `${s.name} ${k}`).toBe(o[k]); }
    for (const n of hssNames()) { const o = findHss(n)!, s = S(n); expect([s.d, s.bf, s.tf, s.A, s.Ix, s.Iy, s.J, s.Zx, s.Zy]).toEqual([o.Ht, o.B, o.t, o.A, o.Ix, o.Iy, o.J, o.Zx, o.Zy]); }
  });
  it('I-shapes: Cw, rts and the moments of inertia agree with the dimensions', () => { for (const s of all(['I'])) { near(s.Iy * s.ho! ** 2 / 4, s.Cw, 0.025, s.name + ' Cw'); near(Math.sqrt(Math.sqrt(s.Iy * s.Cw) / s.Sx), s.rts!, 0.01, s.name + ' rts'); near(2 * s.Ix / s.d, s.Sx, 0.012, s.name + ' Sx'); near(s.A * s.rx ** 2, s.Ix, 0.02, s.name + ' rx'); near(s.A * s.ry ** 2, s.Iy, 0.02, s.name + ' ry'); } });
  it('channels: area, inertia, centroid, radii and rts agree with the dimensions', () => {
    for (const s of all(['C'])) { const h = s.d - 2 * s.tf; near(2 * s.bf * s.tf + h * s.tw, s.A, 0.02, s.name + ' A'); near((s.bf * s.d ** 3 - (s.bf - s.tw) * h ** 3) / 12, s.Ix, 0.02, s.name + ' Ix'); near(s.Iy / (s.bf - s.x!), s.Sy, 0.01, s.name + ' Sy'); near(Math.sqrt(s.Iy / s.A), s.ry, 0.01, s.name + ' ry'); near(Math.sqrt(Math.sqrt(s.Iy * s.Cw) / s.Sx), s.rts!, 0.01, s.name + ' rts'); near(1 - (s.ro! ** 2 - (s.Ix + s.Iy) / s.A) / s.ro! ** 2, s.H!, 0.01, s.name + ' H'); }
  });
  it('tees: area, centroid, section moduli, ro and H agree with the dimensions', () => {
    for (const s of all(['T'])) { const A = s.bf * s.tf + (s.d - s.tf) * s.tw, y = (s.bf * s.tf ** 2 / 2 + (s.d - s.tf) * s.tw * (s.d + s.tf) / 2) / A, yo = s.y! - s.tf / 2, ro = Math.sqrt(yo * yo + (s.Ix + s.Iy) / s.A); near(A, s.A, 0.05, s.name + ' A'); near(y, s.y!, 0.03, s.name + ' y'); near(s.Ix / (s.d - s.y!), s.Sx, 0.015, s.name + ' Sx'); near(ro, s.ro!, 0.015, s.name + ' ro'); near(1 - yo * yo / ro ** 2, s.H!, 0.01, s.name + ' H'); near(2 * s.Iy / s.bf, s.Sy, 0.01, s.name + ' Sy'); }
  });
  it('angles: area, principal axes and shear center agree with the dimensions', () => {
    for (const s of all(['L'])) {
      const { d, bf: b, tf: t } = s, boxes = [[0, t, 0, d], [t, b, 0, t]]; let A = 0, Y = 0, Z = 0, Iy = 0, Iz = 0, P = 0; expect(d).toBeGreaterThanOrEqual(b);
      for (const [a, c, e, f] of boxes) { const q = (c - a) * (f - e); A += q; Y += q * (a + c) / 2; Z += q * (e + f) / 2; } Y /= A; Z /= A;
      for (const [a, c, e, f] of boxes) { const q = (c - a) * (f - e), y = (a + c) / 2 - Y, z = (e + f) / 2 - Z; Iy += q * (z * z + (f - e) ** 2 / 12); Iz += q * (y * y + (c - a) ** 2 / 12); P += q * y * z; }
      near(A, s.A, 0.02, s.name + ' A'); near(Iy, s.Ix, 0.05, s.name + ' Ix'); near(Iz, s.Iy, 0.05, s.name + ' Iy'); near((Iy + Iz) / 2 - Math.hypot((Iy - Iz) / 2, P), s.Iz!, 0.07, s.name + ' Iz'); near(Math.tan(0.5 * Math.atan2(-2 * P, Iy - Iz)), s.tanA!, 0.015, s.name + ' tan'); near(s.A * s.rz! ** 2, s.Iz!, 0.015, s.name + ' rz');
      near(Math.sqrt((s.x! - t / 2) ** 2 + (s.y! - t / 2) ** 2 + (s.Ix + s.Iy) / s.A), s.ro!, 0.01, s.name + ' ro');
    }
  });
  it('angles: section moduli about the principal axes are the tabulated ones, and βw is that of Commentary Table C-F10.1', () => {
    // Tabulated S at the toe of the long leg, heel and toe of the short leg (AISC Shapes Database).
    for (const [n, swLong, swShort, szB, szLong, szShort] of [['L4x4x1/4', 1.76, 1.76, 0.778, 0.856, 0.856], ['L8x4x1/2', 7.98, 12.4, 2.77, 5.81, 1.82], ['L6x4x3/8', 3.86, 5.46, 1.66, 2.79, 1.31]] as [string, ...number[]][]) { const g = angleGeometry(S(n)); near(g.Iw / Math.abs(g.A[1]), swLong, 0.01, n); near(g.Iw / Math.abs(g.C[1]), swShort, 0.01, n); near(g.Iz / Math.abs(g.B[0]), szB, 0.01, n); near(g.Iz / Math.abs(g.A[0]), szLong, 0.01, n); near(g.Iz / Math.abs(g.C[0]), szShort, 0.01, n); }
    for (const [n, b] of [['L8x6x1', 3.31], ['L8x4x1', 5.48], ['L7x4x3/4', 4.37], ['L6x4x1/2', 3.14], ['L6x3-1/2x1/2', 3.69], ['L5x3-1/2x1/2', 2.40], ['L5x3x1/2', 2.99], ['L4x3-1/2x1/2', 0.87], ['L4x3x1/2', 1.65], ['L3-1/2x3x3/8', 0.87], ['L3-1/2x2-1/2x3/8', 1.62], ['L3x2-1/2x3/8', 0.86], ['L3x2x3/8', 1.56], ['L2-1/2x2x1/4', 0.85], ['L2-1/2x1-1/2x1/4', 1.49]] as [string, number][]) near(angleGeometry(S(n)).betaW, b, 0.02, n + ' βw');
    expect(angleGeometry(S('L4x4x1/4')).betaW).toBe(0);
  });
  it('round HSS and pipe: all properties agree with the design wall thickness', () => { for (const s of all(['CHS'])) { const i = s.d - 2 * s.tf; near(Math.PI / 4 * (s.d ** 2 - i ** 2), s.A, 0.035, s.name + ' A'); near(Math.PI / 64 * (s.d ** 4 - i ** 4), s.Ix, 0.035, s.name + ' I'); near((s.d ** 3 - i ** 3) / 6, s.Zx, 0.035, s.name + ' Z'); near(s.J, 2 * s.Ix, 0.02, s.name + ' J'); } });
  it('double angles are assembled as in the AISC tables', () => {
    // 2L5x3x1/4 with a 3/4 in. gap: rx = 1.62, ry = 1.33, Iy = 6.86, Zy = 3.97, ro = 2.59, H = 0.657; short legs back to back: Iy = 25.8, H = 0.964.
    const a = S('2L5x3x1/4x3/4LLBB'), b = S('2L5x3x1/4x3/4SLBB'); expect(a.name).toBe('2L5x3x1/4x3/4LLBB'); near(a.ry, 1.33, 0.01, 'ry'); near(a.Iy, 6.86, 0.01, 'Iy'); near(a.Zy, 3.97, 0.01, 'Zy'); near(a.ro!, 2.59, 0.01, 'ro'); near(a.H!, 0.657, 0.01, 'H'); near(b.Iy, 25.8, 0.01, 'Iy'); near(b.H!, 0.964, 0.01, 'H'); near(b.Sx, 1.20, 0.01, 'Sx'); expect(doubleAngle(S('L4x4x1/2'), 0, 'LLBB').name).toBe('2L4x4x1/2');
  });
  it('the analysis section has the tabulated properties, an outline about the centroid, and carries the shape', () => {
    for (const n of ['W12x26', 'S12x35', 'C10x20', 'MC10x22', 'WT7x34', 'L6x4x1/2', '2L4x3x3/8x3/8LLBB', 'HSS8x4x1/4', 'HSS6.625x0.280', 'Pipe6STD']) {
      const s = S(n), q = sectionOf(s), o = q.shape!.outer, IN = 0.0254; expect(q.A).toBeCloseTo(s.A * IN ** 2, 12); expect(q.Iy / IN ** 4).toBeCloseTo(s.Ix, 9); expect(q.Iz / IN ** 4).toBeCloseTo(s.Iy, 9); expect(shapeOf(q)!.name).toBe(s.name); expect(q.Asy).toBeGreaterThan(0); expect(q.Asz).toBeGreaterThan(0);
      // The extreme fibers match the outline, and the centroid of the outline is at the origin (fillets aside).
      expect(Math.max(...o.map(p => Math.abs(p[1]))) / q.cz, n).toBeCloseTo(1, 6); let A = 0, Y = 0, Z = 0; for (let i = 0; i < o.length; i++) { const a = o[i], b = o[(i + 1) % o.length], c = a[0] * b[1] - b[0] * a[1]; A += c / 2; Y += (a[0] + b[0]) * c / 6; Z += (a[1] + b[1]) * c / 6; } if (!q.shape!.inner && s.kind !== '2L') { expect(Math.abs(Y / A) / IN, n).toBeLessThan(0.12); expect(Math.abs(Z / A) / IN, n).toBeLessThan(0.12); }
    }
  });
  it('welded I-shapes: properties from the plates, and impossible plates are refused', () => { const g = builtUpI(17, 8, 0.25, 1); near(g.A, 19.75, 1e-9, 'A'); near(g.Ix, 1100, 0.01, 'Ix'); near(g.Iy, 85.4, 0.01, 'Iy'); near(g.Cw, 5470, 0.01, 'Cw'); near(g.J, 5.41, 0.01, 'J'); expect(() => builtUpI(2, 8, 0.25, 1)).toThrow(/too large/); expect(() => builtUpI(10, 0, 1, 1)).toThrow(/positive/); });
});
