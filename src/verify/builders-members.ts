/**
 * Benchmark builders: design of all members of a model. Each builds an ordinary model, solves it, and designs the result with
 * the same functions as the Steel Design, Concrete Design and Direct Analysis components. Reference values are published
 * worked examples (US units, converted here) or closed forms derived in the comments. Lengths in ft and in., forces in kips.
 */
import { v } from '../geom/vec';
import { material, secRect, secCircle, LoadPart, SupportPart, Section } from '../fe/model';
import { beamChain, support, pointLoad, lineLoad, combo } from '../fe/parts';
import type { FEResult } from '../fe/system';
import { memberForces, nearestNode, kinOf } from '../fe/post';
import { BUILDERS, mk } from './builders';
import type { Builder } from './builders';
import { findShape, sectionOf, shapeNames, builtUpI, SteelShape } from '../design/shapes';
import { check, MemberCheck, shear, torsion } from '../design/aisc360';
import { checkSteel, steelDesign, DEFAULT_SETTINGS, SteelOptions, SteelRow, SteelSettings } from '../design/steel-frame';
import { solveDirect, notionalLoads } from '../design/direct';
import { concreteDesign, ColumnRow, BeamRow, Rebar } from '../design/concrete-frame';

const FT = 0.3048, IN = 0.0254, KIP = 4448.2216152605, KFT = KIP * FT, KSI = KIP / IN ** 2;
/** Shapes by number, because benchmark parameters are numbers. */
export const SHAPE_LIST = ['W14x132', 'W14x90', '2L4x3-1/2x3/8x3/4LLBB', '2L5x3x1/4x3/4LLBB', 'WT7x34', 'WT7x15', 'HSS12x10x3/8', 'HSS12x8x3/16', 'Pipe10STD', 'L8x4x1/2', 'W18x50', 'C15x33.9', 'HSS10x6x3/16', 'HSS8x8x3/16', 'Pipe8XS', 'WT5x6', 'L4x4x1/4', 'W14x99', 'W10x33', 'W21x48', 'W12x58', 'HSS6x4x1/4', 'W14x48', 'W12x65', 'W24x62', 'C9x20', 'L5x3x1/4', 'HSS6x4x3/8', 'HSS16.000x0.375', 'HSS5.000x0.250'];
const shapeAt = (i: number): SteelShape => (i < 0 ? [builtUpI(17, 8, 0.25, 1), builtUpI(8, 10.5, 0.25, 0.375), builtUpI(66, 14, 0.5, 2)][-i - 1] : findShape(SHAPE_LIST[Math.round(i)])!);
const steel = (fyKsi: number) => material('Steel', 29000 * KSI, 0.3, 0, fyKsi * KSI, 1.17e-5, 11200 * KSI);

/**
 * A simply supported member along X with its x axis horizontal: end loads P (tension positive), equal end moments Mx and My, and
 * uniform loads w (down) and wy (along y). `seg` equal unbraced segments (0: continuously braced); kx, ky: effective lengths
 * over the length (0: the default).
 */
const steelMember: Builder = p => {
  const L = p.L * FT, s = shapeAt(p.s), n = Math.round(p.n ?? 4), els = beamChain(v(), v(L, 0, 0), n, steel(p.Fy), sectionOf(s), { id: 'm' }), A = v(), B = v(L, 0, 0);
  const loads: LoadPart[] = [];
  if (p.P) loads.push(pointLoad(B, v(p.P * KIP, 0, 0)));
  // Compression on the +z side (Mx > 0) and on the +y side (My > 0) along the whole member.
  if (p.Mx || p.My) loads.push(pointLoad(A, v(), v(0, (p.Mx ?? 0) * KFT, -(p.My ?? 0) * KFT)), pointLoad(B, v(), v(0, -(p.Mx ?? 0) * KFT, (p.My ?? 0) * KFT)));
  if (p.w || p.wy) loads.push(lineLoad(v(0, -(p.wy ?? 0) * KIP / FT, -(p.w ?? 0) * KIP / FT)));
  if (p.T) loads.push(pointLoad(B, v(), v(p.T * KFT, 0, 0)));
  const seg = Math.round(p.seg ?? 1), set: SteelSettings = { ...DEFAULT_SETTINGS, connectors: Math.round(p.conn ?? 2), braces: seg > 1 ? Array.from({ length: seg - 1 }, (_, i) => (i + 1) / seg) : [], ...(seg === 0 ? { Lb: 0 } : {}), ...(p.kx ? { Lcx: p.kx } : {}), ...(p.ky ? { Lcy: p.ky, Lcz: p.ky } : {}) };
  const opt: SteelOptions = { method: p.asd ? 'ASD' : 'LRFD', edition: p.ed === 2016 ? '360-16' : '360-22', settings: [set], stations: 24 };
  const row = (r: FEResult): SteelRow => checkSteel(r, opt).rows[0], full = (r: FEResult): MemberCheck => { const q = row(r); return check(s, q.data, q.demand); };
  return {
    model: mk(els, [support(A, 'ux uy uz rx'), support(B, 'uy uz')], loads), options: { kind: 'static' },
    quantities: {
      members: r => checkSteel(r, opt).rows.length, ratio: r => row(r).ratio, cb: r => row(r).data.Cb!, combined: r => full(r).ratios.combined,
      Pc: r => full(r).axial!.avail, Pn: r => full(r).axial!.Rn, Ae: r => (full(r).axial as any).Ae, Fcr: r => (full(r).axial as any).Fcr, Fe: r => (full(r).axial as any).Fe,
      Mcx: r => full(r).mx!.avail / 12, Mcy: r => full(r).my!.avail / 12, Mnx: r => full(r).mx!.Rn / 12, axial: r => full(r).ratios.axial,
      Vcy: r => shear(s, row(r).data, 'y').avail, Vcx: r => shear(s, row(r).data, 'x').avail, Tc: r => torsion(s, row(r).data).avail,
    },
  };
};
/** Exact elastic beam-column with uniform load w and compression P: M(x) = (w/k²)(cos k(L/2 − x)/cos(kL/2) − 1), k² = P/EI. */
const beamColumn: Builder = p => {
  const L = p.L * FT, s = shapeAt(p.s), sec = sectionOf(s), m = steel(50), EI = m.E * sec.Iy, P = p.P * KIP, w = p.w * KIP / FT, k = Math.sqrt(P / EI), els = beamChain(v(), v(L, 0, 0), Math.round(p.n), m, sec, { id: 'm' });
  const M = (x: number) => (P > 0 ? w / (k * k) * (Math.cos(k * (L / 2 - x)) / Math.cos(k * L / 2) - 1) : w * x * (L - x) / 2), u = k * L / 2;
  const at = (r: FEResult, x: number) => { let e = 0, a = 0; while (e < r.model.beams.length - 1 && a + kinOf(r.model, e).L < x - 1e-9) a += kinOf(r.model, e++).L; return memberForces(r.model, r.cases[0], e, x - a)[4]; };
  return {
    model: mk(els, [support(v(), 'ux uy uz rx'), support(v(L, 0, 0), 'uy uz rx'), ...Array.from({ length: Math.round(p.n) - 1 }, (_, i) => support(v(L * (i + 1) / Math.round(p.n), 0, 0), 'uy rx'))], [lineLoad(v(0, 0, -w)), ...(P > 0 ? [pointLoad(v(L, 0, 0), v(-P, 0, 0))] : [])]), options: { kind: 'second-order' },
    quantities: {
      mid: r => at(r, L / 2) / (KIP * IN), quarter: r => at(r, L / 4) / (KIP * IN), third: r => at(r, 0.3 * L) / (KIP * IN), end: r => at(r, L) / (KIP * IN), defl: r => -r.cases[0].u[6 * nearestNode(r.model, v(L / 2, 0, 0)) + 2] / IN,
      // The largest moment that Steel Design finds along the member.
      design: r => Math.max(...checkSteel(r, { method: 'LRFD', edition: '360-22', settings: [{ ...DEFAULT_SETTINGS, Lb: 0 }] }).rows.map(q => Math.abs(q.demand.Mx))),
    },
    reference: () => ({ mid: M(L / 2) / (KIP * IN), quarter: M(L / 4) / (KIP * IN), third: M(0.3 * L) / (KIP * IN), defl: 5 * w * L ** 4 / (384 * EI) * (12 * (2 / Math.cos(u) - u * u - 2) / (5 * u ** 4)) / IN }),
  };
};
/**
 * Direct analysis of a fixed-base column of height L with P down and H sideways at the top. Exact with EI* = 0.8 τb EI and
 * k² = αP/EI*: base moment H tan(kL)/k, tip displacement H (tan kL − kL)/(kP); τb = 4q(1 − q) for q = αP/(Fy A) > 0.5.
 */
const directColumn: Builder = p => {
  const L = p.L * FT, s = shapeAt(p.s), sec = sectionOf(s), m = steel(50), P = p.P * KIP, H = p.H * KIP, asd = !!p.asd, al = asd ? 1.6 : 1, q = al * P / (50 * KSI * sec.A), tau = q <= 0.5 ? 1 : 4 * q * (1 - q), EI = 0.8 * tau * m.E * sec.Iy, k = Math.sqrt(al * P / EI), top = v(0, 0, L);
  const run = (r: FEResult) => solveDirect(r.model, { method: asd ? 'ASD' : 'LRFD', tau: true });
  return {
    model: mk(beamChain(v(), top, Math.round(p.n), m, sec, { id: 'col' }), [support(v(), 'fixed'), support(top, 'uy')], [pointLoad(top, v(H, 0, -P), v(), 'D'), combo('C', { D: 1 })]), options: { kind: 'static' },
    quantities: { base: r => { const c = run(r).cases[0]; return Math.abs(c.reactions[4]) / KFT; }, tip: r => { const d = run(r); return d.cases[0].u[6 * nearestNode(d.model, top)] / IN; }, tau: r => run(r).direct!.tau1[0]?.tau ?? 1, ratio: r => { const d = run(r); return checkSteel(d, { method: asd ? 'ASD' : 'LRFD', edition: '360-22', settings: [] }).rows[0].ratio; } },
    reference: () => ({ base: H * Math.tan(k * L) / k / KFT, tip: H * (Math.tan(k * L) - k * L) / (k * al * P) * al / al / IN, tau }),
  };
};
/** Two columns and a beam with dead load D and live load Q on the beam and wind W at the top: notional loads and their combinations. */
const notionalFrame: Builder = p => {
  const L = p.L, h = p.h, m = steel(50), c = sectionOf(findShape('W12x65')!), b = sectionOf(findShape('W18x50')!), els = [...beamChain(v(), v(0, 0, h), 2, m, c, { id: 'col' }), ...beamChain(v(L, 0, 0), v(L, 0, h), 2, m, c, { id: 'col' }), ...beamChain(v(0, 0, h), v(L, 0, h), 4, m, b, { id: 'beam' })];
  const raw: LoadPart[] = [lineLoad(v(0, 0, -p.D), v(0, 0, -p.D), { ids: ['beam'], lc: 'D' }), lineLoad(v(0, 0, -p.Q), v(0, 0, -p.Q), { ids: ['beam'], lc: 'L' }), pointLoad(v(0, 0, h), v(p.W, 0, 0), v(), 'W'), combo('G', { D: 1.2, L: 1.6 }), combo('S', { D: 1.2, L: 1, W: 1 })], sups: SupportPart[] = [support(v(), 'fixed'), support(v(L, 0, 0), 'fixed')];
  const sum = (r: FEResult, name: string, d: number) => { const q = r.cases.find(x => x.name === name); return q ? q.equilibrium.reactions[d] : NaN; };
  return { model: mk(els, sups, notionalLoads(raw, { ratio: p.f, axes: 'both', always: !!p.always }).loads), options: { kind: 'static' }, quantities: { x: r => sum(r, 'G + N+X', 0), xMinus: r => sum(r, 'G + N−X', 0), y: r => sum(r, 'G + N+Y', 1), z: r => sum(r, 'G + N+X', 2), wind: r => sum(r, p.always ? 'S + N+X' : 'S', 0), combos: r => r.model.combos.length } };
};
/** Selection of the lightest shape for a column: axial load P and different effective lengths, all shapes of one family as candidates. */
const lightest: Builder = p => {
  const L = p.L * FT, first = findShape(p.family === 15 ? 'C15x50' : 'W14x730')!, names = shapeNames([p.family === 15 ? 'C' : 'I']).filter(n => (p.family === 15 ? /^C\d/.test(n) : n.startsWith('W14x'))), els = beamChain(v(), v(L, 0, 0), 2, steel(p.Fy), sectionOf(first), { id: 'm' });
  const loads = [...(p.P ? [pointLoad(v(L, 0, 0), v(-p.P * KIP, 0, 0))] : []), ...(p.w ? [lineLoad(v(0, 0, -p.w * KIP / FT))] : [])], set: SteelSettings = { ...DEFAULT_SETTINGS, ...(p.ky ? { Lcy: p.ky, Lcz: p.ky } : {}), ...(p.w ? { Lb: 0 } : {}) };
  const run = (r: FEResult) => steelDesign(r, { method: p.asd ? 'ASD' : 'LRFD', edition: '360-22', settings: [set], candidates: names });
  return { model: mk(els, [support(v(), 'ux uy uz rx'), support(v(L, 0, 0), 'uy uz')], loads), options: { kind: 'static' }, quantities: { weight: r => findShape(run(r).rows[0].shape)!.W, candidates: () => names.length, ratio: r => run(r).rows[0].ratio } };
};

/** Plane frame of two bays and two storeys, direct analysis and design of all members; compared with OpenSees and an AISC check in Python (scripts/crosscheck/opensees_direct_analysis.py). */
const directFrame: Builder = p => {
  const m = material('Steel', 200e9, 0.3, 0, 345e6, 1.17e-5), c = sectionOf(findShape('W12x45')!), b = sectionOf(findShape('W16x36')!), n = Math.round(p.n), els = [0, 1, 2].flatMap(i => [0, 1].flatMap(k => beamChain(v(i * p.B, 0, k * p.H), v(i * p.B, 0, (k + 1) * p.H), n, m, c, { id: 'column' }))).concat([1, 2].flatMap(k => [0, 1].flatMap(i => beamChain(v(i * p.B, 0, k * p.H), v((i + 1) * p.B, 0, k * p.H), n, m, b, { id: 'beam' }))));
  // Only the joints are held out of the plane: a support inside a member would divide it when the benchmark is rebuilt from single elements.
  const sups: SupportPart[] = [0, 1, 2].flatMap(i => [0, 1, 2].map(k => support(v(i * p.B, 0, k * p.H), k === 0 ? 'fixed' : 'uy rx rz')));
  const run = (r: FEResult) => solveDirect(r.model, { method: 'LRFD', tau: true }), worst = (r: FEResult, id: string) => Math.max(...checkSteel(run(r), { method: 'LRFD', edition: '360-22', settings: [{ ...DEFAULT_SETTINGS, ids: ['beam'], braces: [0.25, 0.5, 0.75] }], stations: 16 }).rows.filter(q => q.id === id).map(q => q.ratio));
  const base = (i: number) => (r: FEResult) => { const d = run(r); return Math.abs(d.cases[0].reactions[6 * nearestNode(d.model, v(i * p.B, 0, 0)) + 4]) / 1e3; };
  return { model: mk(els, sups, [lineLoad(v(0, 0, -p.w), v(0, 0, -p.w), { ids: ['beam'], lc: 'A' }), pointLoad(v(0, 0, p.H), v(p.F, 0, 0), v(), 'A'), pointLoad(v(0, 0, 2 * p.H), v(p.F, 0, 0), v(), 'A'), combo('C', { A: 1 })]), options: { kind: 'static' }, quantities: { sway: r => { const d = run(r); return 1000 * d.cases[0].u[6 * nearestNode(d.model, v(0, 0, 2 * p.H))]; }, m0: base(0), m1: base(1), m2: base(2), column: r => worst(r, 'column'), beam: r => worst(r, 'beam'), members: r => checkSteel(run(r), { method: 'LRFD', edition: '360-22', settings: [] }).rows.length } };
};

// ---- concrete
const concrete = (fcPsi: number) => material('Concrete', 57000 * Math.sqrt(fcPsi) * KSI / 1000, 0.2, 0, fcPsi * KSI / 1000, 1e-5);
/** A cantilever column with compression P and moments My and Mz at the free end: constant forces, so the demand is known exactly. Bars in inches. */
const rcColumn: Builder = p => {
  const L = (p.L ?? 5) * FT, round = !!p.round, sec: Section = round ? secCircle(p.h * IN) : secRect(p.b * IN, p.h * IN), top = v(0, 0, L), x = memberAxesOfColumn;
  const rebar: Rebar = { kind: 'column', ids: null, b: 0, h: 0, fc: 0, fy: p.fy * KSI, ny: p.ny, nz: p.nz ?? 2, bar: p.Ab * IN ** 2, cover: p.cover * IN, spiral: !!p.spiral, Avy: 0, Avz: 0, s: 1, fyt: 0, magnify: !!p.magnify, kf: p.k ?? 1, lu: (p.lu ?? 0) * IN, betaDns: p.bd ?? 0.6 };
  const row = (r: FEResult) => concreteDesign(r, { rebar: [rebar] }).rows[0] as ColumnRow, M = x((p.My ?? 0) * KFT, (p.Mz ?? 0) * KFT), Mb = p.bottom === undefined ? null : p.bottom;
  // Pinned at both ends with moments there when `bottom` (ratio of the end moments) is given, else fixed at the base.
  const loads = Mb === null ? [pointLoad(top, v(0, 0, -p.P * KIP), M)] : [pointLoad(top, v(0, 0, -p.P * KIP), M), pointLoad(v(), v(), v(-M.x * Mb, -M.y * Mb, 0))];
  return {
    model: mk(beamChain(v(), top, 2, concrete(p.fc), sec, { id: 'col' }), Mb === null ? [support(v(), 'fixed')] : [support(v(), 'ux uy uz rz'), support(top, 'ux uy')], loads), options: { kind: 'static' },
    quantities: { ratio: r => row(r).ratioPM, phi: r => { const q = row(r); return q.ratioPM; }, rho: r => row(r).rho, delta: r => row(r).slender!.y.delta, klr: r => row(r).slender!.y.klr, Pc: r => row(r).slender!.y.Pc / 1000, EI: r => row(r).slender!.y.EI / 1e9, Mc: r => row(r).slender!.y.Mc / 12000, cm: r => row(r).slender!.y.Cm, limit: r => row(r).slender!.y.limit },
  };
};
/** Moment vector at the top of a vertical member that gives My = a and Mz = b in its local axes (local y = global Y, local z = global −X; Mz positive with compression at +y). */
const memberAxesOfColumn = (a: number, b: number) => v(b, -a, 0);
/** A simply supported rectangular concrete beam with a factored uniform load. */
const rcBeam: Builder = p => {
  const L = p.L * FT, rebar: Rebar = { kind: 'beam', ids: null, b: 0, h: 0, fc: 0, fy: p.fy * KSI, bottom: p.As * IN ** 2, top: 0.4 * IN ** 2, cover: (p.h - p.d) * IN, Av: p.Av * IN ** 2, s: p.sp * IN, fyt: p.fy * KSI }, row = (r: FEResult) => concreteDesign(r, { rebar: [rebar] }).rows[0] as BeamRow;
  return {
    model: mk(beamChain(v(), v(L, 0, 0), 4, concrete(p.fc), secRect(p.b * IN, p.h * IN), { id: 'beam' }), [support(v(), 'ux uy uz rx'), support(v(L, 0, 0), 'uy uz')], [lineLoad(v(0, 0, -p.w * KIP / FT))]), options: { kind: 'static' },
    quantities: { need: r => row(r).bottom.need.As, needComp: r => row(r).bottom.need.AsPrime, flexure: r => row(r).bottom.ratio, shear: r => row(r).shear.check.ratios.shear, avs: r => row(r).shear.needAvS, asmin: r => row(r).bottom.need.AsMin },
  };
};
Object.assign(BUILDERS, { steelMember, beamColumn, directColumn, notionalFrame, lightest, directFrame, rcColumn, rcBeam });
