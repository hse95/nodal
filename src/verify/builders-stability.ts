/**
 * Benchmark builders: buckling with warping and twist of frame members (src/stability/frame.ts) and buckling of plates made of shells. Expected values
 * are closed forms, or a Ritz solution with sine series made here, which shares nothing with the finite elements.
 */
import { v, V3 } from '../geom/vec';
import { secGeneric, LoadPart, SupportPart, ShellPart, BeamPart } from '../fe/model';
import { beam, beamChain, support, pointLoad, lineLoad, shell } from '../fe/parts';
import { findShape, sectionOf } from '../design/shapes';
import { thinWalled, typedConstants } from '../stability/thinwall';
import { BUILDERS, mk, steel } from './builders';
import type { Builder } from './builders';

const pi = Math.PI, EB = { shear: false };
/**
 * Smallest λ of a beam with fork ends by φ = Σ a_i sin(iπx/L): with v'' = λMφ/(EIz) the energy is
 * ½∫[ECw φ''² + GJ φ'² − λ²M²φ²/(EIz) + λ q z φ²]dx + ½λ F z φ²(L/2), loads q and F upward positive at the height z.
 */
function ritz(EI: number, EC: number, GJ: number, L: number, M: (x: number) => number, q: number, F: number, z: number, n = 10): number {
  const m = 2000, A = Array.from({ length: n }, () => new Array<number>(n).fill(0)), B = A.map(r => r.slice()), C = A.map(r => r.slice()), s = (i: number, x: number) => Math.sin((i + 1) * pi * x / L);
  for (let i = 0; i < n; i++) { const k = (i + 1) * pi / L; A[i][i] = (EC * k ** 4 + GJ * k * k) * L / 2; }
  for (let p = 0; p < m; p++) { const x = (p + 0.5) * L / m, c = L / m; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const f = s(i, x) * s(j, x) * c; B[i][j] += f * M(x) ** 2 / EI; C[i][j] += f * q * z; } }
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) C[i][j] += F * z * s(i, L / 2) * s(j, L / 2);
  const stable = (lam: number): boolean => { const K = A.map((r, i) => r.map((a, j) => a - lam * lam * B[i][j] + lam * C[i][j])); for (let c = 0; c < n; c++) { if (!(K[c][c] > 0)) return false; for (let r = c + 1; r < n; r++) { const t = K[r][c] / K[c][c]; for (let j = c; j < n; j++) K[r][j] -= t * K[c][j]; } } return true; };
  let lo = 0, hi = 1; while (stable(hi)) hi *= 2; for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (stable(mid)) lo = mid; else hi = mid; } return lo;
}
const W = () => sectionOf(findShape('W21x50')!);

/** One element between fork supports, W21x50. load: 0 uniform moment of 100 kN·m, 1 uniform load of 10 kN/m, 2 load of 100 kN at midspan; h: height of the load from −1 to 1. */
const twistBeam: Builder = p => {
  const mat = steel(p), sec = W(), t = thinWalled(sec)!, { L } = p, load = Math.round(p.load ?? 0), M = 1e5, els: BeamPart[] = load === 2 ? [beam(v(), v(L / 2, 0, 0), mat, sec, EB), beam(v(L / 2, 0, 0), v(L, 0, 0), mat, sec, EB)] : [beam(v(), v(L, 0, 0), mat, sec, EB)];
  const loads: LoadPart[] = load === 0 ? [pointLoad(v(), v(), v(0, M, 0)), pointLoad(v(L, 0, 0), v(), v(0, -M, 0))] : load === 1 ? [lineLoad(v(0, 0, -1e4))] : [pointLoad(v(L / 2, 0, 0), v(0, 0, -1e5))];
  return { model: mk(els, [support(v(), 'ux uy uz rx'), support(v(L, 0, 0), 'uy uz rx')], loads), options: { kind: 'buckling', modes: 2, twist: { loadHeight: p.h ?? 0, warpEnds: 0, pieces: p.n ?? 8 } }, quantities: { factor: r => r.modes[0].value, second: r => r.modes[1].value },
    reference: (): Record<string, number> => { const EI = mat.E * t.Iz, EC = mat.E * t.Cw, GJ = mat.G * t.J, z = (p.h ?? 0) * t.top, u = (n: number) => n * pi / L * Math.sqrt(EI * (GJ + EC * (n * pi / L) ** 2)) / M; return load === 0 ? { factor: u(1), second: u(2) } : load === 1 ? { factor: ritz(EI, EC, GJ, L, x => 1e4 * x * (L - x) / 2, -1e4, 0, z) } : { factor: ritz(EI, EC, GJ, L, x => 1e5 * Math.min(x, L - x) / 2, 0, -1e5, z, 16) }; } };
};
/** Two equal legs at a right angle in the vertical plane, 30 × 0.6 mm strip, equal and opposite end moments of the sign c. */
const rightAngle: Builder = p => {
  const mat = steel(p), b = p.t, d = p.d, J = d * b ** 3 / 3, sec = typedConstants(secGeneric('Strip', b * d, b * d ** 3 / 12 * 1e3, d * b ** 3 / 12, J), undefined, 0), a = p.L / Math.SQRT2, M = 1;
  return { model: mk([beam(v(), v(a, 0, a), mat, sec, EB), beam(v(a, 0, a), v(2 * a, 0, 0), mat, sec, EB)], [support(v(), 'ux uy uz rx rz'), support(v(2 * a, 0, 0), 'uy uz rx rz')], [pointLoad(v(), v(), v(0, p.c * M, 0)), pointLoad(v(2 * a, 0, 0), v(), v(0, -p.c * M, 0))]), options: { kind: 'buckling', modes: 1, twist: { loadHeight: 0, warpEnds: 0, pieces: p.n ?? 16 } }, quantities: { moment: r => r.modes[0].value * M }, reference: () => ({ moment: pi / p.L * Math.sqrt(mat.E * sec.Iz * mat.G * J) }) };
};
/** Pinned column of a tee (WT8x13) under axial load: flexural-torsional buckling. */
const twistColumn: Builder = p => {
  const mat = steel(p), sec = sectionOf(findShape('WT8x13')!), t = thinWalled(sec)!, { L } = p;
  return { model: mk([beam(v(), v(0, 0, L), mat, sec, EB)], [support(v(), 'ux uy uz rz'), support(v(0, 0, L), 'ux uy rz')], [pointLoad(v(0, 0, L), v(0, 0, -1e5))]), options: { kind: 'buckling', modes: 3, twist: { loadHeight: 0, warpEnds: 0, pieces: 8 } }, quantities: { load: r => r.modes[0].value * 1e5, twist: r => r.twist!.kinds[0].twist },
    reference: () => { const k = pi ** 2 * mat.E / L ** 2, P = k * t.Iz, T = (mat.G * t.J + k * t.Cw) / t.r02, H = 1 - t.zs ** 2 / t.r02; return { load: Math.min(k * t.Iy, (P + T - Math.sqrt((P + T) ** 2 - 4 * P * T * H)) / (2 * H)) }; } };
};
/** Cantilever of a narrow strip with a load at its tip or a uniform load, at the axis. */
const twistCantilever: Builder = p => {
  const mat = steel(p), b = p.b, h = p.d, sec = typedConstants(secGeneric('Narrow strip', b * h, b * h ** 3 / 12, h * b ** 3 / 12, h * b ** 3 / 3), undefined, 0), { L } = p, line = p.load === 1, B = Math.sqrt(mat.E * sec.Iz * mat.G * sec.J) / L ** 2;
  return { model: mk(beamChain(v(), v(L, 0, 0), 2, mat, sec, EB), [support(v(), 'fixed')], [line ? lineLoad(v(0, 0, -1e3)) : pointLoad(v(L, 0, 0), v(0, 0, -1e3))]), options: { kind: 'buckling', modes: 1, twist: { loadHeight: 0, warpEnds: 0, pieces: p.n ?? 16 } }, quantities: { coefficient: r => r.modes[0].value * 1e3 * (line ? L : 1) / B } };
};
/** Rectangular plate of shells, four edges held against deflection. load: 0 compression along X, 1 bending in the plane, 2 shear. The coefficient k of σcr = k π²E/(12(1 − ν²))(t/b)². */
const plateStability: Builder = p => {
  const mat = steel(p), { a, b, t } = p, ny = Math.round(p.n ?? 16), nx = Math.max(2, Math.round(ny * a / b)), load = Math.round(p.load ?? 0), q = 1e4, P = (i: number, j: number): V3 => v(a * i / nx, b * j / ny, 0), els: ShellPart[] = [], sups: SupportPart[] = [], loads: LoadPart[] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) els.push(shell([P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)], mat, t));
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) if (i === 0 || j === 0 || i === nx || j === ny) sups.push(support(P(i, j), i === 0 && j === 0 ? 'ux uy uz' : i === nx && j === 0 ? 'uy uz' : 'uz'));
  const f = (r: number) => (load === 1 ? 1 - 2 * r : 1), half = (i: number, n: number) => (i % n ? 1 : 0.5);
  if (load < 2) for (const i of [0, nx]) for (let j = 0; j <= ny; j++) { let F = 0; for (const d of [-1, 1]) if (j + d >= 0 && j + d <= ny) F += b / ny * (2 * f(j / ny) + f((j + d) / ny)) / 6; loads.push(pointLoad(P(i, j), v((i ? -1 : 1) * q * F, 0, 0))); }
  else { for (const i of [0, nx]) for (let j = 0; j <= ny; j++) loads.push(pointLoad(P(i, j), v(0, (i ? 1 : -1) * q * b / ny * half(j, ny), 0))); for (const j of [0, ny]) for (let i = 0; i <= nx; i++) loads.push(pointLoad(P(i, j), v((j ? 1 : -1) * q * a / nx * half(i, nx), 0, 0))); }
  return { model: mk(els, sups, loads), options: { kind: 'buckling', modes: 1 }, quantities: { k: r => r.modes[0].value * q * 12 * (1 - mat.nu ** 2) * b * b / (pi ** 2 * mat.E * t ** 3) } };
};
Object.assign(BUILDERS, { twistBeam, rightAngle, twistColumn, twistCantilever, plateStability });
