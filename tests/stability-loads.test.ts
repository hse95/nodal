/**
 * Where a load acts in the buckling analysis with warping and twist (src/stability/frame.ts): a force on a node against the same force spread over 20 mm
 * as a line load, and against a Ritz solution of the energy of a beam with one axis of symmetry, written here for itself (twelve sine waves for the
 * twist, the sideways movement eliminated by EI v″ = −Mφ).
 */
import { describe, it, expect } from 'vitest';
import { solveTwistBuckling } from '../src/stability/frame';
import { thinWalled, sectionFromPlates, platesT, platesI, platesCold, wagner } from '../src/stability/thinwall';
import * as fm from '../src/fe/model';
import { beam, support, pointLoad, lineLoad, gravityLoad, spring } from '../src/fe/parts';
import { v, V3, add, mul, cross, unit } from '../src/geom/vec';

const near = (a: number, b: number, tol: number, what = '') => expect(Math.abs(a / b - 1), `${what} ${a} and ${b}`).toBeLessThan(tol), L = 6, P = 1e4;
const mat = fm.material('S', 210e9, 0.3, 0, 1, 0), I = sectionFromPlates('I', platesI(0.3, 0.15, 0.0107, 0.075, 0.0107, 0.0071)), T = sectionFromPlates('T', platesT(0.2, 0.15, 0.008, 0.01)), C = sectionFromPlates('C', platesCold('C', 0.206, 0.083, 0, 0.006)), EB = { shear: false };

/** A beam with fork ends along x with the local z axis given; the force F (local y, z) at mid-span, on a node or spread over 2 d. */
interface Q { mat?: fm.Material; sec: fm.Section; x?: V3; z?: V3; F: [number, number]; lift?: number; line?: boolean; flip?: boolean; more?: (mid: V3, y: V3) => { e: fm.ElementPart[]; s: fm.SupportPart[] } }
function run(q: Q) {
  const x = unit(q.x ?? v(1, 0, 0)), z = unit(q.z ?? v(0, 0, 1)), y = cross(z, x), ax = { k: 'plane' as const, o: v(), x, y, z }, at = (t: number) => mul(x, t), force = add(mul(y, q.F[0]), mul(z, q.F[1])), d = q.line ? 0.01 : 0, stops = q.line ? [0, L / 2 - d, L / 2 + d, L] : [0, L / 2, L];
  const e: fm.ElementPart[] = stops.slice(1).map((b, i) => { const [p, r] = [at(stops[i]), at(b)]; return beam(q.flip ? r : p, q.flip ? p : r, q.mat ?? mat, q.sec, { ...EB, ref: z, id: q.line && i === 1 ? 'mid' : 'B' }); }), more = q.more?.(at(L / 2), y);
  return solveTwistBuckling(fm.buildModel([...e, ...(more?.e ?? [])], [support(v(), 'ux uy uz rx', { axes: ax }), support(at(L), 'uy uz rx', { axes: ax }), ...(more?.s ?? [])], [q.line ? lineLoad(mul(force, 1 / (2 * d)), undefined, { ids: ['mid'] }) : pointLoad(at(L / 2), force)]), { loadHeight: q.lift ?? 0 });
}
const kN = (q: Q) => run(q).modes[0].value * P / 1e3;
/** Critical force at mid-span in kN. Bending in the plane of the load, which is the axis of symmetry (axis z or y); `s` is the sign of the force along it and `h` its distance from the shear center. */
function ritz(sec: fm.Section, axis: 'y' | 'z', s: number, h: number, part = 1): number {
  const t = thinWalled(sec)!, { E, G } = mat, EI = E * (axis === 'z' ? t.Iz : t.Iy), beta = axis === 'z' ? wagner(t).by : wagner(t).bz, n = 12, N = 600;
  const positive = (F: number) => {
    const A = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    for (let k = 0; k < N; k++) for (const g of [-1, 1]) { const x = L / N * (k + 0.5 + g * 0.5 / Math.sqrt(3)), w = L / N / 2, M = -s * part * F * Math.min(x, L - x) / 2; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const a = (i + 1) * Math.PI / L, b = (j + 1) * Math.PI / L, ss = Math.sin(a * x) * Math.sin(b * x), cc = a * b * Math.cos(a * x) * Math.cos(b * x); A[i][j] += w * ((G * t.J - M * beta) * cc + (E * t.Cw * a * a * b * b - M * M / EI) * ss); } }
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) A[i][j] += s * F * h * Math.sin((i + 1) * Math.PI / 2) * Math.sin((j + 1) * Math.PI / 2);
    for (let c = 0; c < n; c++) { if (!(A[c][c] > 0)) return false; for (let r = c + 1; r < n; r++) { const f = A[r][c] / A[c][c]; for (let j = c; j < n; j++) A[r][j] -= f * A[c][j]; } } return true;
  };
  let a = 0, b = 1e3; while (positive(b)) { a = b; b *= 1.5; } for (let i = 0; i < 50; i++) { const c = (a + b) / 2; if (positive(c)) a = c; else b = c; } return a / 1e3;
}
const up = { x: v(0, 0, 1), z: v(1, 0, 0) }, S = (sec: fm.Section) => thinWalled(sec)!;

describe('a force on a node acts where the result says', () => {
  const cases: [string, Q, 'y' | 'z', number][] = [
    ['level, unequal I, wide flange compressed', { sec: I, F: [0, -P] }, 'z', -1], ['level, unequal I, narrow flange compressed', { sec: I, F: [0, P] }, 'z', 1],
    ['standing, unequal I, wide flange compressed', { sec: I, ...up, F: [0, -P] }, 'z', -1], ['standing, unequal I, narrow flange compressed', { sec: I, ...up, F: [0, P] }, 'z', 1],
    ['standing tee, flange compressed', { sec: T, ...up, F: [0, -P] }, 'z', -1], ['standing tee, stem compressed', { sec: T, ...up, F: [0, P] }, 'z', 1],
    ['level channel pushed sideways', { sec: C, F: [P, 0] }, 'y', 1], ['level channel pulled sideways', { sec: C, F: [-P, 0] }, 'y', -1],
    ['inclined tee, turned in space', { sec: T, x: v(1, 2, 2), z: v(2, 1, -2), F: [0, -P] }, 'z', -1], ['drawn backward', { sec: I, ...up, flip: true, F: [0, -P] }, 'z', -1],
  ];
  for (const [name, q, axis, s] of cases) it(name, () => { const a = kN(q), b = kN({ ...q, line: true }), c = ritz(q.sec, axis, s, 0); near(a, b, 2e-4, 'line load'); near(a, c, 2e-3, 'Ritz'); });
  it('the values of the blind test for the same load spread over 20 mm', () => {
    const S2 = fm.material('S', 200e9, 0.3, 0, 1, 0, 76.923077e9); near(kN({ sec: I, ...up, F: [0, -P] }), 51.66, 1e-3); near(kN({ sec: I, ...up, F: [0, P] }), 35.56, 1e-3);
    near(kN({ mat: S2, sec: T, ...up, F: [0, -P] }), 32.9, 1e-3); near(kN({ mat: S2, sec: T, ...up, F: [0, P] }), 22.85, 1e-3); near(kN({ mat: S2, sec: C, F: [P, 0] }), 75.1, 1e-3); near(kN({ mat: S2, sec: C, F: [-P, 0] }), 16.91, 1e-3);
  });
});
describe('Load Height on members in any position', () => {
  it('standing: 1 is the side that the load pushes on, −1 the side away from it', () => {
    const s = S(I); for (const f of [-1, 1]) for (const h of [1, -1]) { const face = f * h < 0 ? s.top : s.bottom, c = ritz(I, 'z', f, face - s.zs); near(kN({ sec: I, ...up, F: [0, f * P], lift: h }), c, 3e-3, `force ${f}, height ${h}`); near(kN({ sec: I, ...up, F: [0, f * P], lift: h, line: true }), c, 3e-3, `line ${f}, height ${h}`); }
    near(kN({ sec: I, ...up, F: [0, -P], lift: 1 }), 47.5, 1e-3, 'blind test');
  });
  it('level: 1 is the top, whatever way the load points; turned on its side, the height is measured along the other axis', () => {
    const s = S(I); for (const f of [-1, 1]) near(kN({ sec: I, F: [0, f * P], lift: 1 }), ritz(I, 'z', f, s.top - s.zs), 3e-3, `force ${f}`);
    const c = S(C); near(kN({ sec: C, z: v(0, -1, 0), F: [-P, 0], lift: 1 }), ritz(C, 'y', -1, c.right - c.ys), 3e-3, 'channel with its flanges up, load on their tips'); near(kN({ sec: C, z: v(0, -1, 0), F: [-P, 0], lift: 1, line: true }), ritz(C, 'y', -1, c.right - c.ys), 3e-3, 'the same as a line load');
  });
});
describe('a loaded joint', () => {
  const soft = fm.secGeneric('soft', 1e-5, 1e-11, 1e-11, 1e-11), cross3 = (sec: fm.Section, id = 'X') => (mid: V3, y: V3) => ({ e: [beam(mid, add(mid, mul(y, 3)), mat, sec, { ...EB, id })], s: [support(add(mid, mul(y, 3)), 'ux uz rx ry rz')] });
  it('a soft cross member changes nothing, and the result says which member carries the load', () => { const q = { sec: I, F: [0, -P] as [number, number], more: cross3(soft) }, r = run(q); near(r.modes[0].value * P / 1e3, 51.66, 2e-3); expect(r.notes.join()).toMatch(/Loads on joints act on the member that takes them up.*"B" at \(3, 0, 0\)/); near(run({ ...q, lift: 1 }).modes[0].value * P / 1e3, 47.5, 2e-3); });
  it('two beams that cross: the unfavorable place for both, with a warning', () => {
    const W = sectionFromPlates('W', platesI(0.3, 0.15, 0.01, 0.15, 0.01, 0.007)), both = (mid: V3, y: V3) => ({ e: [-3, 3].map(t => beam(mid, add(mid, mul(y, t)), mat, W, { ...EB, id: 'X' })), s: [-3, 3].map(t => support(add(mid, mul(y, t)), t < 0 ? 'ux uz ry' : 'ux uz ry')) }), q = { sec: W, F: [0, -P] as [number, number], more: both };
    const top = run({ ...q, lift: 1 }), mid = run({ ...q, lift: 0 }), low = run({ ...q, lift: -1 }); expect(top.modes[0].value).toBeLessThan(mid.modes[0].value * (1 + 1e-5)); near(low.modes[0].value, mid.modes[0].value, 1e-9); expect(top.messages.join()).toMatch(/Several members share the load on a joint \(\(3, 0, 0\): "B" and "X"\)/); expect(mid.messages.join()).not.toMatch(/share/);
  });
  it('a spring below the joint takes 40 % of the load: less moment, and the whole load at its height', () => {
    const W = sectionFromPlates('W', platesI(0.3, 0.15, 0.01, 0.15, 0.01, 0.007)), k = 48 * mat.E * W.Iy / L ** 3 * 0.4 / 0.6, more = (mid: V3) => ({ e: [spring(mid, v(mid.x, 0, -1), [0, 0, k, 0, 0, 0])], s: [support(v(mid.x, 0, -1), 'fixed')] }), r = run({ sec: W, F: [0, -P], lift: 1, more }); near(r.modes[0].value * P / 1e3, ritz(W, 'z', -1, S(W).top, 0.6), 3e-3); expect(r.messages.join()).toMatch(/"B" with other parts/);
  });
  it('a column takes a vertical load along its axis: no term from the beam beside it, no warning', () => {
    const e = [beam(v(), v(0, 0, 4), mat, I, { ...EB, id: 'col' }), beam(v(0, 0, 4), v(5, 0, 4), mat, I, { ...EB, id: 'beam' }), beam(v(5, 0, 0), v(5, 0, 4), mat, I, { ...EB, id: 'col' })], m = fm.buildModel(e, [support(v(), 'fixed'), support(v(5, 0, 0), 'fixed')], [0, 5].map(x => pointLoad(v(x, 0, 4), v(0, 0, -P)))), a = solveTwistBuckling(m, { loadHeight: 1 }), b = solveTwistBuckling(m, { loadHeight: 0 }); near(a.modes[0].value, b.modes[0].value, 1e-12); expect(a.messages).toEqual([]);
    const c = solveTwistBuckling({ ...m, sections: m.sections.map(() => C) }, { loadHeight: 1 }); expect(c.messages.join()).not.toMatch(/twist the member|share/);
  });
});
describe('loads beside the shear center', () => {
  it('a channel under vertical load is warned about, also for its own weight; an I-beam is not', () => {
    for (const line of [false, true]) { expect(run({ sec: C, F: [0, -P], line }).messages.join()).toMatch(/would also twist the member before it buckles/); expect(run({ sec: C, F: [P, 0], line }).messages.join()).not.toMatch(/twist the member/); expect(run({ sec: I, F: [0, -P], line, lift: 1 }).messages.join()).not.toMatch(/twist the member/); expect(run({ sec: I, F: [P, 0], line }).messages.join()).toMatch(/twist the member/); }
    const heavy = fm.material('h', 210e9, 0.3, 7850, 1, 0); expect(solveTwistBuckling(fm.buildModel([beam(v(), v(L, 0, 0), heavy, C, EB)], [support(v(), 'ux uy uz rx'), support(v(L, 0, 0), 'uy uz rx')], [gravityLoad()]), {}).messages.join()).toMatch(/twist the member/);
  });
});
