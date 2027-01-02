/** Component library: material nonlinearity: fiber sections, links (dampers, isolators, gaps), nonlinear static and nonlinear time history analysis. */
import { P } from '../core/graph';
import type { PortSpec, SolveContext } from '../core/types';
import { C, num, int, pt } from './basic';
import { V3, mul, dist } from '../geom/vec';
import * as cv from '../geom/curve';
import { unitSystem, UnitSystem } from '../fe/units';
import type { BeamPart, ElementPart, FEModel, FiberSection, LinkLaw, UniaxialMaterial } from '../fe/model';
import { link } from '../fe/parts';
import { runJob } from '../fe/client';
import type { FEResult } from '../fe/system';
import type { NLOptions } from '../fe/nonlinear';
import * as post from '../fe/post';
import { checkUniaxial, mander, Confinement } from '../fe/uniaxial';
import { momentCurvature, outlineFibers, rcSection, sectionSums, steelLaw } from '../fe/fiber';
import { checkLink } from '../fe/links';

const U = (ctx: SolveContext): UnitSystem => unitSystem(ctx.units);
const txt = (n: string, d: string, def?: string, o: any = {}) => P(n, 'text', d, { d: def, ...o });
const bool = (n: string, d: string, def = false, o: any = {}) => P(n, 'boolean', d, { d: def, ...o });
const toSI = (p: V3, u: UnitSystem): V3 => mul(p, u.len.f);
const g5 = (x: number) => String(parseFloat(x.toPrecision(5)));
const NOTE = 'Nonlinear results depend on modeling choices. For research and teaching; not a code evaluation.';
const DOF = ['ux', 'uy', 'uz', 'rx', 'ry', 'rz'];

// ======================================================================= Fiber sections
const els = () => P('Elements', 'element', 'Frame elements', { list: true, nick: 'E' });
const elemOut = (extra: PortSpec[] = []) => [P('Elements', 'element', 'The elements with their fiber section', { list: true, nick: 'E' }), ...extra];
const nipPort = () => int('Points', 'Gauss–Lobatto integration points along each element (3 to 10). The weight of the end point times the element length is the plastic hinge length that a softening section works with.', 5, { nick: 'n' });
const isFrame = (e: ElementPart): e is BeamPart => e.kind === 'beam' && e.type === 'beam';
function decorate(list: ElementPart[], make: (e: BeamPart) => FiberSection): { list: ElementPart[]; made: Map<string, { sec: FiberSection; el: BeamPart }> } {
  const made = new Map<string, { sec: FiberSection; el: BeamPart }>();
  const out = list.map(e => {
    if (!isFrame(e)) return e;
    const key = JSON.stringify([e.sec, e.mat]); let m = made.get(key);
    if (!m) { m = { sec: make(e), el: e }; made.set(key, m); }
    return { ...e, fiber: m.sec };
  });
  if (!made.size) throw new Error('No frame elements arrived. Connect the output of a Beam component (trusses and cables have no fiber section).');
  return { list: out, made };
}
const checkPoints = (n: number) => { if (!(n >= 3 && n <= 10)) throw new Error('Points must lie between 3 and 10'); return n; };
C('fe.fiber.steel', 'Steel Fibers', 'FibS', 'Structure', 'Gives frame elements a fiber section made from their own cross-section and material, so that they can yield gradually over the section and along the member in the nonlinear analyses. Works for solid and hollow rectangles, I, channel and angle shapes, round bars and tubes. The yield stress is the strength of the member\'s material. Linear analyses do not change.',
  [els(), num('Hardening', 'Stiffness after yield as a share of E', 0.01, { nick: 'b' }), int('Law', '0 bilinear with kinematic hardening, 1 Giuffré–Menegotto–Pinto (rounded, with the Bauschinger effect)', 1, { nick: 'Law' }), int('Cells', 'Fiber cells over the depth and the width (each cell has 2 × 2 fibers)', 8, { nick: 'nf' }), nipPort()],
  elemOut([txt('Info', 'Checks of the fiber layout', undefined, { list: true, nick: 'i' })]),
  ([list, b, law, n, nip], ctx) => {
    checkPoints(nip); if (![0, 1].includes(law)) throw new Error('Law must be 0 or 1');
    const u = U(ctx), info: string[] = [], r = decorate(list, e => {
      if (!(e.mat.fy > 0)) throw new Error(`The material "${e.mat.name}" has no strength, which is used as the yield stress`);
      if (e.mat.E < 50e9) ctx.warn(`"${e.mat.name}" does not look like a metal (E = ${g5(e.mat.E / u.stress.f)} ${u.stress.label}). Use RC Fibers for concrete.`);
      const m = steelLaw(e.mat.E, e.mat.fy, b, law === 1); checkUniaxial(m);
      const sec: FiberSection = { name: e.sec.name, fibers: outlineFibers(e.sec, n), mats: [m], nip }, s = sectionSums(sec), dA = s.A / e.sec.A - 1, dI = s.EIy / e.mat.E / e.sec.Iy - 1, dJ = s.EIz / e.mat.E / e.sec.Iz - 1;
      const Z = sec.fibers.reduce((q, f) => q + Math.abs(f[1] - s.zc) * f[2], 0);
      info.push(`${e.sec.name}: ${sec.fibers.length} fibers, A ${(100 * dA).toFixed(2)} %, Iy ${(100 * dI).toFixed(2)} %, Iz ${(100 * dJ).toFixed(2)} % from the section properties; plastic moment about y ${g5(Z * e.mat.fy / u.moment.f)} ${u.moment.label}`);
      if (Math.max(Math.abs(dA), Math.abs(dI), Math.abs(dJ)) > 0.03) ctx.warn(`The fibers of "${e.sec.name}" differ from its tabulated properties by up to ${(100 * Math.max(Math.abs(dA), Math.abs(dI), Math.abs(dJ))).toFixed(1)} % (the outline is simplified). Nonlinear analyses use the fibers.`);
      return sec;
    });
    return [r.list, info];
  }, { noPreview: true, example: 'I Section -> Beam -> Steel Fibers -> Assemble Model -> Nonlinear Time History' });

C('fe.fiber.rc', 'RC Fibers', 'FibRC', 'Structure', 'Gives frame elements with a solid rectangular or circular section a reinforced concrete fiber section: cover, core confined by the hoops (Mander, Priestley and Park 1988), and bars. Concrete follows the Kent–Scott–Park law without tension, bars the Giuffré–Menegotto–Pinto law, or that of Dodd and Restrepo-Posada when their strength is given. Local z is the depth. The slip of the bars in a footing can be added at the member ends. Slip along the member, bar buckling and shear failure are not modeled. In linear analyses the elements keep their gross section.',
  [els(), num('fc', 'Concrete strength (0 = the strength of the member\'s material)', 0, { u: 'stress', nick: 'fc' }), num('fy', 'Yield stress of the bars', 420, { u: 'stress', nick: 'fy' }), num('Cover', 'From the surface to the centerline of the hoops', 40, { u: 'dim', nick: 'c' }), num('Bar Diameter', 'Diameter of the longitudinal bars', 20, { u: 'dim', nick: 'db' }), int('Top', 'Bars in the top row (+z); for a circle: all bars', 3, { nick: 'nt' }), int('Bottom', 'Bars in the bottom row (−z)', 3, { nick: 'nb' }), int('Side', 'Bars on each side face between the rows', 1, { nick: 'ns' }), num('Hoop Diameter', 'Diameter of the hoops (0 = unconfined core)', 10, { u: 'dim', nick: 'dh' }), num('Hoop Spacing', 'Spacing of the hoops along the member', 100, { u: 'dim', nick: 's' }), int('Hoop Legs', 'Legs in each direction (rectangle)', 2, { nick: 'nl' }), num('Hoop fy', 'Yield stress of the hoops', 420, { u: 'stress', nick: 'fyh' }), num('Hardening', 'Stiffness of the bars after yield as a share of E', 0.01, { nick: 'b' }), int('Cells', 'Fiber cells over the depth of the core', 12, { nick: 'nf' }), nipPort(), num('Steel Strain', 'Strain of the hoop steel at its largest stress, for the ultimate strain of the core', 0.1, { nick: 'εsu' }), txt('Layers', 'More rows of bars, one per line: height above the bottom face, number of bars, diameter, and the yield stress if it is not fy. Set Top, Bottom and Side to 0 to use only these', undefined, { opt: true, list: true, nick: 'Ly' }), int('Anchorage', 'Where the bars go on into a footing or joint and slip there: 0 nowhere, 1 at the start of each member, 2 at its end, 3 at both. Adds the strain penetration 0.022 fy db of Priestley, Calvi and Kowalsky (2007) to the end section. With 4 points the plastic hinge is then close to 0.08 L + 0.022 fy db', 0, { nick: 'An' }), num('Bar Strength', 'Ultimate strength of the bars. Above 0 the bars follow the law of Dodd and Restrepo-Posada (1995): yield plateau, curved hardening and Bauschinger effect. 0 = the straight hardening line of Hardening', 0, { u: 'stress', nick: 'fu' }), num('Plateau End', 'Strain of the bars where hardening starts (with Bar Strength)', 0.01, { nick: 'εsh' }), num('Hardening Modulus', 'Slope of the bars where hardening starts (with Bar Strength). 8400 MPa is the mean of tests on Grade 380 bars by Andriono and Park (1986)', 8400, { u: 'stress', nick: 'Esh' }), num('Bar Strain', 'Strain of the bars at their ultimate strength (with Bar Strength)', 0.12, { nick: 'εu' }), int('Slip Law', 'How much the bars slip where Anchorage puts a footing: 0 = the fixed length 0.022 fy db at every stress, 1 = slip that grows with the bar stress, from the uniform bond stress of Sezen and Setzler (2008)', 0, { nick: 'SL' })],
  elemOut([txt('Info', 'Confined concrete and reinforcement', undefined, { list: true, nick: 'i' })]),
  ([list, fc0, fy, cover, db, nt, nb, ns, dh, s, legs, fyh, b, n, nip, esu, layers, anchor, fu, esh, Esh, eu, slipLaw], ctx) => {
    checkPoints(nip); const u = U(ctx), d = u.dim.f, S = u.stress.f, info: string[] = [];
    if (!(fy > 0 && db > 0) || nt < 0 || nb < 0 || ns < 0) throw new Error('Bar diameter and yield stress must be positive');
    if (![0, 1, 2, 3].includes(anchor)) throw new Error('Anchorage must be 0, 1, 2 or 3');
    if (![0, 1].includes(slipLaw)) throw new Error('Slip Law must be 0 or 1');
    const joints = new Map<FiberSection, NonNullable<FiberSection['joint']>>(); let most = 0;
    const rows = lines(layers).map(l => { const x = l.split(/[\s,;]+/).map(Number); if (x.length < 3 || x.some(q => !Number.isFinite(q))) throw new Error(`Each layer needs its height above the bottom face, the number of bars and their diameter; "${l}" does not have them`); return { z: x[0] * d, n: Math.round(x[1]), db: x[2] * d, fy: (x[3] ?? fy) * S }; });
    let slip = 0;
    const r = decorate(list, e => {
      const o = e.sec.shape?.outer, round = !!o && o.length >= 12 && /^Round/.test(e.sec.name), rect = !!o && o.length === 4 && !e.sec.shape?.inner && /^Rect/.test(e.sec.name);
      if (!round && !rect) throw new Error(`RC Fibers needs the Rectangular Section or the Circular Section component; "${e.sec.name}" is neither`);
      const fc = fc0 > 0 ? fc0 * S : e.mat.fy;
      if (!(fc > 0)) throw new Error('Give the concrete strength');
      if (fc > 120e6) throw new Error(`The concrete strength is ${g5(fc / S)} ${u.stress.label}. Give fc, or give the member a concrete material.`);
      const f = rcSection({ round, B: 2 * e.sec.cy, H: 2 * e.sec.cz, cover: cover * d, fc, ec0: 0.002, fy: fy * S, db: db * d, top: nt, bottom: nb, side: ns, layers: rows, dh: dh * d, s: s * d, legs, fyh: fyh * S, esu, hard: b, cells: n, ...(fu > 0 ? { curve: { fu: fu * S, esh, Esh: Esh * S, esu: eu } } : {}) }), m = f.confined;
      slip = Math.max(slip, f.slip);
      const note = m ? `confined core fcc = ${g5(m.fcc / S)} ${u.stress.label} at ${g5(m.ecc)}, ultimate strain ${g5(m.ecu)} (ke = ${g5(m.ke)}, lateral pressure ${g5(m.fl / S)} ${u.stress.label})` : 'core not confined';
      info.push(`${e.sec.name}: ${f.fibers.length} fibers, ${f.bars.length} bars, reinforcement ratio ${(100 * f.rho / e.sec.A).toFixed(2)} %; ${note}`);
      const sec: FiberSection = { name: `RC ${e.sec.name}`, fibers: f.fibers, mats: f.mats, nip };
      if (anchor && slipLaw) { const j = { ...f.joint('bond'), ends: [false, false] as [boolean, boolean] }; joints.set(sec, j); for (const q of j.mats) if (q.t === 'slip') most = Math.max(most, q.y * j.depth); }
      return sec;
    });
    if (!anchor) return [r.list, info];
    if (slipLaw) {
      info.push(`Bar slip at the ${['', 'start', 'end', 'start and end'][anchor]} of each member, growing with the bar stress: ${g5(most / d)} ${u.dim.label} at yield`);
      return [anchored(r.list, anchor & 1, anchor & 2, joints), info];
    }
    info.push(`Strain penetration at the ${['', 'start', 'end', 'start and end'][anchor]} of each member: 0.022 fy db = ${g5(slip / d)} ${u.dim.label}`);
    return [anchored(r.list, anchor & 1 ? slip : 0, anchor & 2 ? slip : 0), info];
  }, { noPreview: true, example: 'Rectangular Section + concrete -> Beam -> RC Fibers -> Assemble Model' });
/** Adds strain penetration (lengths a, b), or the joints with a slip law where a, b are not 0, at the first and the last element of every member. Elements with the same ends share one section. */
function anchored(list: ElementPart[], a: number, b: number, joints?: Map<FiberSection, NonNullable<FiberSection['joint']>>): ElementPart[] {
  const made = new Map<FiberSection, Map<string, FiberSection>>();
  return list.map(e => {
    if (e.kind !== 'beam' || !e.fiber) return e;
    const slip: [number, number] = [(e.ci ?? 0) === 0 ? a : 0, (e.ci ?? 0) === (e.cn ?? 1) - 1 ? b : 0]; if (!slip[0] && !slip[1]) return e;
    let m = made.get(e.fiber); if (!m) made.set(e.fiber, m = new Map());
    const key = slip.join(); let f = m.get(key); if (!f) m.set(key, f = joints ? { ...e.fiber, joint: { ...joints.get(e.fiber)!, ends: [!!slip[0], !!slip[1]] } } : { ...e.fiber, slip });
    return { ...e, fiber: f };
  });
}

/** "bilinear E=200000 fy=355 b=0.01" -> law. Stresses in project units. */
export function parseUniaxial(line: string, S: number): UniaxialMaterial {
  const [t, ...rest] = line.trim().split(/[\s,;]+/), a = keyValues(rest, line), n = (k: string, d?: number) => { const x = a[k] ?? d; if (x === undefined) throw new Error(`"${line.trim()}": ${k} is missing`); return x; };
  switch (t.toLowerCase()) {
    case 'elastic': return { t: 'elastic', E: n('E') * S };
    case 'bilinear': return { t: 'bilinear', E: n('E') * S, fy: n('fy') * S, b: n('b', 0) };
    case 'menegotto': return { t: 'menegotto', E: n('E') * S, fy: n('fy') * S, b: n('b', 0.01), R0: n('R0', 20), cR1: n('cR1', 0.925), cR2: n('cR2', 0.15) };
    case 'rebar': return { t: 'rebar', E: n('E') * S, fy: n('fy') * S, fu: n('fu') * S, esh: n('esh', 0.01), Esh: n('Esh') * S, esu: n('esu', 0.12) };
    case 'concrete': return { t: 'concrete', fc: n('fc') * S, ec0: n('ec0', 0.002), fcu: n('fcu', 0) * S, ecu: n('ecu', 0.006) };
    case 'slip': {
      const x = [0], f = [0]; for (let i = 1; `x${i}` in a; i++) { x.push(n(`x${i}`)); f.push(n(`f${i}`) * S); }
      return { t: 'slip', x, f, k: n('k') * S, y: n('y') };
    }
    default: throw new Error(`Unknown law "${t}". Use elastic, bilinear, menegotto, rebar, concrete or slip.`);
  }
}
export function formatUniaxial(m: UniaxialMaterial, S: number): string {
  switch (m.t) {
    case 'elastic': return `elastic E=${m.E / S}`;
    case 'bilinear': return `bilinear E=${m.E / S} fy=${m.fy / S} b=${m.b}`;
    case 'menegotto': return `menegotto E=${m.E / S} fy=${m.fy / S} b=${m.b} R0=${m.R0} cR1=${m.cR1} cR2=${m.cR2}`;
    case 'rebar': return `rebar E=${m.E / S} fy=${m.fy / S} fu=${m.fu / S} esh=${m.esh} Esh=${m.Esh / S} esu=${m.esu}`;
    case 'slip': return `slip k=${m.k / S} y=${m.y} ${m.x.slice(1).map((x, i) => `x${i + 1}=${x} f${i + 1}=${m.f[i + 1] / S}`).join(' ')}`;
    case 'concrete': return `concrete fc=${m.fc / S} ec0=${m.ec0} fcu=${m.fcu / S} ecu=${m.ecu}`;
  }
}
function keyValues(parts: string[], line: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of parts) { if (!p) continue; const m = /^([A-Za-z0-9]+)=(.+)$/.exec(p), x = m ? Number(m[2]) : NaN; if (!m || !Number.isFinite(x)) throw new Error(`"${line.trim()}": write each value as name=number, for example k=1000; "${p}" is not`); out[m[1]] = x; }
  return out;
}
const lines = (t: string[] | undefined): string[] => (t ?? []).flatMap(l => String(l).split(/\r?\n/)).map(l => l.trim()).filter(l => l && !l.startsWith('#'));
C('fe.fiber.custom', 'Custom Fibers', 'FibC', 'Structure', 'Gives frame elements a fiber section from a list: one fiber per line as y, z, area and the number of its material (starting at 1), in the local axes of the member. Materials are written one per line: "elastic E=200000", "bilinear E=200000 fy=355 b=0.01", "menegotto E=200000 fy=355 b=0.01 R0=20 cR1=0.925 cR2=0.15", or "concrete fc=30 ec0=0.002 fcu=6 ecu=0.006" (compression as positive numbers).',
  [els(), txt('Fibers', 'y, z, area, material number per line', undefined, { list: true, nick: 'F' }), txt('Materials', 'One uniaxial law per line', 'bilinear E=200000 fy=355 b=0.01', { list: true, nick: 'M' }), nipPort(), txt('Name', 'Name of the section', 'Custom fibers', { nick: 'N' }), num('Slip Start', 'Strain penetration length at the start of each member (0 = none; 0.022 fy db for bars in a footing)', 0, { u: 'dim', nick: 'ls' }), num('Slip End', 'The same at the end of each member', 0, { u: 'dim', nick: 'le' })],
  elemOut([txt('Info', 'Area and stiffness of the layout', undefined, { list: true, nick: 'i' })]),
  ([list, f, m, nip, name, ls, le], ctx) => {
    checkPoints(nip); const u = U(ctx), mats = lines(m).map(l => parseUniaxial(l, u.stress.f)); mats.forEach(checkUniaxial);
    const fibers = lines(f).map(l => { const x = l.split(/[\s,;]+/).map(Number); if (x.length < 4 || x.some(q => !Number.isFinite(q))) throw new Error(`Each fiber needs y, z, area and material number; "${l}" does not have them`); if (!(x[3] >= 1 && x[3] <= mats.length)) throw new Error(`"${l}" refers to material ${x[3]}, but ${mats.length} are given`); return [x[0] * u.dim.f, x[1] * u.dim.f, x[2] * u.area.f, x[3] - 1]; });
    if (!fibers.length) throw new Error('Give at least one fiber');
    const sec: FiberSection = { name, fibers, mats, nip }, s = sectionSums(sec);
    if (!(ls >= 0 && le >= 0)) throw new Error('The slip lengths cannot be negative');
    return [anchored(decorate(list, () => sec).list, ls * u.dim.f, le * u.dim.f), [`${fibers.length} fibers, area ${g5(s.A / u.area.f)} ${u.area.label}, centroid at y = ${g5(s.yc / u.dim.f)}, z = ${g5(s.zc / u.dim.f)} ${u.dim.label}`]];
  }, { noPreview: true, example: 'Panel with fiber rows -> Custom Fibers' });

C('fe.fiber.mk', 'Moment–Curvature', 'M-κ', 'Structure', 'Moment–curvature analysis of a fiber section with a constant axial force. The first frame element with fibers that arrives is used. Reports the first yield, an equal-area bilinear idealization through it, and the ultimate point, where the concrete core or the steel reaches its ultimate strain or the moment falls to a share of its peak. Give several curvatures to load in cycles. The moment acts about local y turned by the angle towards local z; the moment about the perpendicular axis is kept at zero.',
  [P('Elements', 'element', 'Elements with a fiber section', { list: true, nick: 'E' }), num('Axial Force', 'Axial force, tension positive (compression negative)', 0, { u: 'force', nick: 'N' }), P('Curvature', 'number', 'Largest curvature, or a list of curvatures to pass through [rad per m or ft]. Positive puts tension at the top (+z), negative (sagging) at the bottom', { list: true, d: [0.1], nick: 'κ' }), num('Angle', 'Axis of the moment from local y towards local z', 0, { u: 'angle', nick: 'β' }), num('Concrete Strain', 'Ultimate compression strain (0 = the ultimate strain of the core)', 0, { nick: 'εcu' }), num('Steel Strain', 'Ultimate steel strain (0 = no limit)', 0.1, { nick: 'εsu' }), num('Drop', 'Stop when the moment falls to this share of its peak (0 = no limit)', 0.8, { nick: 'dr' })],
  [P('Curvature', 'number', 'Curvature at each step [rad per m or ft]', { list: true, nick: 'κ' }), P('Moment', 'number', 'Moment at each step', { list: true, u: 'moment', nick: 'M' }), num('Yield Curvature', 'Curvature of the idealized yield point', undefined, { nick: 'κy' }), num('Yield Moment', 'Moment of the idealized yield point', undefined, { u: 'moment', nick: 'My' }), num('Ultimate Curvature', 'Curvature at the end', undefined, { nick: 'κu' }), num('Ultimate Moment', 'Moment at the end', undefined, { u: 'moment', nick: 'Mu' }), num('Ductility', 'Ultimate over yield curvature', undefined, { nick: 'μ' }), P('Table', 'any', 'The curve as a table (connect a Panel)', { nick: 'T' }), txt('Info', 'Key points of the curve', undefined, { list: true, nick: 'i' })],
  ([list, N, ks, ang, ecu, esu, drop], ctx) => {
    const u = U(ctx), e = (list as ElementPart[]).find(x => isFrame(x) && x.fiber) as BeamPart | undefined; if (!e) throw new Error('No element with a fiber section arrived. Connect Steel Fibers, RC Fibers or Custom Fibers.');
    const path = (ks as number[]).filter(k => Number.isFinite(k)).map(k => k / u.len.f), conc = e.fiber!.mats.filter(m => m.t === 'concrete') as Extract<UniaxialMaterial, { t: 'concrete' }>[];
    const r = momentCurvature(e.fiber!, { N: N * u.force.f, angle: ang * Math.PI / 180, path, ecu: ecu > 0 ? ecu : conc.length ? Math.max(...conc.map(m => m.ecu)) : 0, esu, drop }), M = (x: number) => x / u.moment.f, K = (x: number) => x * u.len.f, kl = `1/${u.len.label}`;
    if (!r.converged) ctx.warn(`The analysis ended early: ${r.ultimate.why}.`);
    const y = r.yield ?? r.first, mu = y ? Math.abs(r.ultimate.k / y.k) : NaN, step = Math.max(1, Math.ceil(r.k.length / 60));
    const rows = r.k.map((k, i) => [g5(K(k)), g5(M(r.M[i])), g5(r.e0[i]), g5(r.ec[i]), g5(r.es[i])]).filter((_, i) => i % step === 0 || i === r.k.length - 1);
    const table = { k: 'table', title: `Moment–curvature of ${e.fiber!.name}, N = ${g5(N)} ${u.force.label}`, head: [`Curvature [${kl}]`, `Moment [${u.moment.label}]`, 'Axial strain', 'Concrete compression strain', 'Steel strain'], rows, foot: NOTE, summary: `${r.k.length} points` };
    const info = [`Initial stiffness ${g5(r.EI / (u.moment.f * u.len.f))} ${u.moment.label}·${u.len.label}`, ...(r.first ? [`First yield: κ = ${g5(K(r.first.k))} ${kl}, M = ${g5(M(r.first.M))} ${u.moment.label}`] : ['No yielding']), ...(r.yield ? [`Idealized yield (equal areas): κ = ${g5(K(r.yield.k))} ${kl}, M = ${g5(M(r.yield.M))} ${u.moment.label}`] : []), `Peak: κ = ${g5(K(r.peak.k))} ${kl}, M = ${g5(M(r.peak.M))} ${u.moment.label}`, `End: κ = ${g5(K(r.ultimate.k))} ${kl}, M = ${g5(M(r.ultimate.M))} ${u.moment.label}: ${r.ultimate.why}`];
    return [r.k.map(K), r.M.map(M), y ? K(y.k) : null, y ? M(y.M) : null, K(r.ultimate.k), M(r.ultimate.M), Number.isFinite(mu) ? mu : null, table, info];
  }, { widget: 'chart', width: 260, example: 'Beam -> RC Fibers -> Moment–Curvature' });

// ======================================================================= Links
const linkLine = (d: string) => P('Curve', 'curve', d, { nick: 'C' });
const linkOut = [P('Elements', 'element', 'Link elements', { list: true, nick: 'E' })];
const make = (c: cv.Curve, u: UnitSystem, laws: (LinkLaw | null)[], id: string, o: { ref?: V3 | null; angle?: number } = {}) => {
  const a = toSI(cv.curveStart(c), u), b = toSI(cv.curveEnd(c), u); if (dist(a, b) < 1e-9) throw new Error('A link needs two different end points. A short line (for example 10 mm) is enough.');
  checkLink(id, laws); return link(a, b, laws, { id, ...o });
};
C('fe.link.damper', 'Damper', 'Damp', 'Structure', 'A viscous damper along a line. Its force is F = C |v|^α, in series with a spring (the brace and the clevises), so F follows a Maxwell model. α = 1 is a linear damper. It works in the Nonlinear Time History; in static and linear analyses it carries no force. Give a realistic spring stiffness: a damper without one is stiffer than any real assembly and is harder to solve.',
  [linkLine('Line from one end of the damper to the other'), num('C', 'Damping coefficient: force at a velocity of 1 m/s (1 ft/s in US units)', 500, { nick: 'C' }), num('Exponent', 'Velocity exponent α (0.1 to 3)', 0.5, { nick: 'α' }), num('Spring', 'Axial stiffness of the brace in series (0 = none)', 100000, { u: 'spring', nick: 'k' }), txt('ID', 'Element ID', 'Damper', { nick: 'Id' })], linkOut,
  ([c, C0, al, k, id], ctx) => { const u = U(ctx); return [make(c, u, [{ t: 'damper', k: k * u.spring.f, c: C0 * u.force.f / u.len.f ** al, alpha: al }], id)]; }, { example: 'Diagonal line in a frame bay -> Damper -> Assemble Model' });
C('fe.link.isolator', 'Isolator', 'Isol', 'Structure', 'A seismic isolator along a line from its bottom to its top. Type 0: rubber or lead rubber bearing (Bouc–Wen law, coupled in both horizontal directions). Type 1: friction pendulum with the friction force μ N and the restoring force N u / R, where N follows the current axial force; it can lift off. Rotations and torsion are free. With P-Δ, the moment of the axial force on the displaced bearing is shared equally by both ends.',
  [linkLine('Short vertical line from the bottom to the top of the bearing'), int('Type', '0 rubber or lead rubber (Bouc–Wen), 1 friction pendulum', 0, { nick: 'T' }), num('Stiffness', 'Initial shear stiffness (type 1: stiffness before sliding)', 10000, { u: 'spring', nick: 'K1' }), num('Yield Force', 'Yield force in shear (type 0)', 50, { u: 'force', nick: 'Fy' }), num('Ratio', 'Stiffness after yield as a share of the initial stiffness (type 0)', 0.1, { nick: 'r' }), num('Friction', 'Friction coefficient (type 1)', 0.05, { nick: 'μ' }), num('Radius', 'Effective radius of the pendulum (type 1; 0 = flat slider)', 2, { u: 'len', nick: 'R' }), num('Vertical', 'Vertical stiffness', 1000000, { u: 'spring', nick: 'Kv' }), num('Exponent', 'Sharpness of the yield transition (type 0)', 2, { nick: 'n' }), txt('ID', 'Element ID', 'Isolator', { nick: 'Id' })], linkOut,
  ([c, type, k, fy, r, mu, R, kv, n, id], ctx) => {
    const u = U(ctx), v: LinkLaw = { t: 'linear', k: kv * u.spring.f, c: 0 }; if (type !== 0 && type !== 1) throw new Error('Type must be 0 or 1');
    const h: LinkLaw = type === 0 ? { t: 'boucwen', k: k * u.spring.f, fy: fy * u.force.f, r, exp: n } : { t: 'friction', k: k * u.spring.f, mu, R: R * u.len.f };
    const a = cv.curveStart(c), b = cv.curveEnd(c); if (Math.hypot(b.x - a.x, b.y - a.y) > 1e-6 * dist(a, b)) ctx.warn('The line of this isolator is not vertical, so its shear directions are not horizontal.');
    if (b.z < a.z) ctx.warn('The line of this isolator runs downwards. That works, but signs are clearer from the bottom to the top.');
    return [make(c, u, [v, h, h], id)];
  }, { example: 'Short vertical line under each column -> Isolator' });
C('fe.link.gap', 'Gap or Hook', 'Gap', 'Structure', 'A stop along a line. Gap: carries compression once the ends have moved together by the opening (pounding, uplift supports). Hook: carries tension once they have moved apart by it (restrainers, slack cables). It carries no force in linear analyses.',
  [linkLine('Line between the two parts'), num('Stiffness', 'Contact stiffness', 100000, { u: 'spring', nick: 'k' }), num('Opening', 'Free movement before contact', 20, { u: 'dim', nick: 'g' }), bool('Hook', 'Off = gap (compression), on = hook (tension)', false, { nick: 'H' }), txt('ID', 'Element ID', 'Gap', { nick: 'Id' })], linkOut,
  ([c, k, g, hook, id], ctx) => { const u = U(ctx); return [make(c, u, [{ t: hook ? 'hook' : 'gap', k: k * u.spring.f, open: g * u.dim.f }], id)]; }, { example: 'Line between two buildings -> Gap or Hook' });

/** "ux: boucwen k=10000 fy=50 r=0.1 n=2" -> direction and law. Forces, stiffnesses and lengths in project units; rotational directions use moments and radians. */
export function parseLink(line: string, u: UnitSystem): [number, LinkLaw] {
  const m = /^\s*(ux|uy|uz|rx|ry|rz|x|y|z)\s*:\s*(\w+)\s*(.*)$/i.exec(line); if (!m) throw new Error(`"${line}": write a direction, a colon and a law, for example "ux: linear k=1000 c=0"`);
  const d = DOF.indexOf(m[1].length === 1 ? 'u' + m[1].toLowerCase() : m[1].toLowerCase()), t = m[2].toLowerCase(), a = keyValues(m[3].split(/[\s,;]+/), line), rot = d > 2, K = rot ? u.rotSpring.f : u.spring.f, F = rot ? u.moment.f : u.force.f, L = rot ? 1 : u.len.f, D = rot ? 1 : u.dim.f;
  const n = (k: string, def?: number) => { const x = a[k] ?? def; if (x === undefined) throw new Error(`"${line}": ${k} is missing`); return x; };
  switch (t) {
    case 'linear': return [d, { t, k: n('k') * K, c: n('c', 0) * F / L }];
    case 'damper': { const al = n('alpha', 1); return [d, { t, k: n('k', 0) * K, c: n('c') * F / L ** al, alpha: al }]; }
    case 'bilinear': return [d, { t, k: n('k') * K, fy: n('fy') * F, r: n('r', 0) }];
    case 'boucwen': return [d, { t, k: n('k') * K, fy: n('fy') * F, r: n('r', 0), exp: n('n', 2) }];
    case 'friction': return [d, { t, k: n('k') * K, mu: n('mu'), R: n('R', 0) * u.len.f }];
    case 'gap': case 'hook': return [d, { t, k: n('k') * K, open: n('open', 0) * D }];
    default: throw new Error(`Unknown link law "${t}". Use linear, damper, bilinear, boucwen, friction, gap or hook.`);
  }
}
export function formatLink(d: number, l: LinkLaw, u: UnitSystem): string {
  const rot = d > 2, K = rot ? u.rotSpring.f : u.spring.f, F = rot ? u.moment.f : u.force.f, L = rot ? 1 : u.len.f, D = rot ? 1 : u.dim.f, k = `k=${l.k / K}`;
  const rest = l.t === 'linear' ? `c=${l.c * L / F}` : l.t === 'damper' ? `c=${l.c * L ** l.alpha / F} alpha=${l.alpha}` : l.t === 'bilinear' ? `fy=${l.fy / F} r=${l.r}` : l.t === 'boucwen' ? `fy=${l.fy / F} r=${l.r} n=${l.exp}` : l.t === 'friction' ? `mu=${l.mu} R=${l.R / u.len.f}` : `open=${l.open / D}`;
  return `${DOF[d]}: ${l.t} ${k} ${rest}`;
}
C('fe.link.general', 'General Link', 'Link', 'Structure', 'A two-node link with its own law in each of the six directions of its axes (x along the line; y and z as for a beam). Write one line per direction: "ux: linear k=1000 c=0", "ux: damper c=500 alpha=0.5 k=100000", "uy: bilinear k=1000 fy=50 r=0.1", "uy: boucwen k=1000 fy=50 r=0.1 n=2", "uy: friction k=100000 mu=0.05 R=2", "ux: gap k=100000 open=20", "ux: hook k=100000 open=20". Values are in project units; velocities in m/s (ft/s). Shear forces act at mid-length.',
  [linkLine('Line from the start to the end of the link'), txt('Laws', 'One direction and law per line', 'ux: linear k=1000 c=0', { list: true, nick: 'L' }), P('Up', 'vector', 'Optional reference direction for local z (default: global Z)', { opt: true, nick: 'Up' }), num('Angle', 'Rotation of the axes about the line', 0, { u: 'angle', nick: 'β' }), txt('ID', 'Element ID', 'Link', { nick: 'Id' })], linkOut,
  ([c, l, up, ang, id], ctx) => { const u = U(ctx), laws: (LinkLaw | null)[] = [null, null, null, null, null, null]; for (const q of lines(l)) { const [d, law] = parseLink(q, u); if (laws[d]) throw new Error(`Direction ${DOF[d]} is given twice`); laws[d] = law; } if (!laws.some(Boolean)) throw new Error('Give at least one direction and law'); return [make(c, u, laws, id, { ref: up ?? null, angle: ang * Math.PI / 180 })]; }, { example: 'Panel with "uy: boucwen k=1000 fy=50 r=0.1 n=2" -> General Link' });

// ======================================================================= Ground motions
/** Artificial ground acceleration in g: phases from a fixed random sequence, amplitudes from the Kanai–Tajimi spectrum with a low-frequency cut, and a trapezoidal envelope. */
export function artificialMotion(pga: number, duration: number, dt: number, fg: number, seed: number): number[][] {
  let s = (Math.round(seed) >>> 0) || 1; const rnd = () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const zg = 0.6, ff = 0.25, n = Math.round(duration / dt), df = 1 / duration, waves: [number, number, number][] = [];
  for (let f = df; f <= Math.min(20, 0.4 / dt); f += df) {
    const r = f / fg, q = f / ff, S = (1 + 4 * zg * zg * r * r) / ((1 - r * r) ** 2 + 4 * zg * zg * r * r) * q ** 4 / ((1 - q * q) ** 2 + 4 * 0.36 * q * q);
    waves.push([2 * Math.PI * f, Math.sqrt(S), 2 * Math.PI * rnd()]);
  }
  const env = (t: number) => (t < 0.15 * duration ? (t / (0.15 * duration)) ** 2 : t < 0.5 * duration ? 1 : Math.exp(-3 * (t / duration - 0.5) / 0.5) * Math.min(1, 10 * (1 - t / duration)));
  const a = Array.from({ length: n + 1 }, (_, i) => { const t = i * dt; let x = 0; for (const [w, A, p] of waves) x += A * Math.sin(w * t + p); return env(t) * x; }), mx = Math.max(...a.map(Math.abs)) || 1;
  return a.map((x, i) => [i * dt, x / mx * pga]);
}
/** Velocity pulse of Mavroeidis and Papageorgiou (2003) as an acceleration in g: v = (A/2) [1 + cos(2π fp τ/γ)] cos(2π fp τ + ν), |τ| ≤ γ/(2 fp). */
export function pulseMotion(pga: number, dt: number, Tp: number, gam: number, nu: number): number[][] {
  const fp = 1 / Tp, half = gam / (2 * fp), T = 2 * half, w = 2 * Math.PI * fp, n = Math.round(T / dt);
  // Time derivative of v for A = 1.
  const acc = (x: number) => -0.5 * (w / gam * Math.sin(w * x / gam) * Math.cos(w * x + nu) + (1 + Math.cos(w * x / gam)) * w * Math.sin(w * x + nu));
  const a = Array.from({ length: n + 1 }, (_, i) => acc(i * dt - half)), mx = Math.max(...a.map(Math.abs)); a[0] = 0; a[n] = 0;
  return a.map((x, i) => [i * dt, x / mx * pga]);
}
C('fe.nlmotion', 'Synthetic Ground Motion', 'GM', 'Structure', 'A made-up ground acceleration for teaching and testing, as text rows of time [s] and acceleration [g]. Type 0: artificial motion from random phases with the Kanai–Tajimi spectrum and an envelope; the same seed gives the same motion. Type 1: near-fault velocity pulse of Mavroeidis and Papageorgiou (2003). These are not recorded earthquakes and are not matched to a design spectrum: use recorded motions for real work.',
  [int('Type', '0 artificial, 1 velocity pulse', 0, { nick: 'T' }), num('PGA', 'Largest acceleration [g]', 0.4, { nick: 'PGA' }), num('Duration', 'Length of the artificial motion [s]', 20, { nick: 'D' }), num('Time Step', 'Spacing of the rows [s]', 0.01, { nick: 'Δt' }), num('Frequency', 'Type 0: ground frequency of the Kanai–Tajimi filter [Hz] (2.5 is firm soil)', 2.5, { nick: 'fg' }), int('Seed', 'Type 0: start of the random sequence', 1, { nick: 'S' }), num('Pulse Period', 'Type 1: period of the pulse [s]', 1.5, { nick: 'Tp' }), num('Cycles', 'Type 1: shape parameter γ (more than 1)', 2, { nick: 'γ' })],
  [txt('Record', 'Time [s] and acceleration [g] per line', undefined, { list: true, nick: 'R' }), P('Time', 'number', 'Times [s]', { list: true, nick: 't' }), P('Acceleration', 'number', 'Accelerations [g]', { list: true, nick: 'a' })],
  ([type, pga, D, dt, fg, seed, Tp, gam]) => {
    if (!(pga > 0 && dt > 0 && D > 0 && fg > 0 && Tp > 0)) throw new Error('PGA, duration, time step, frequency and period must be positive');
    if (type === 1 && !(gam > 1)) throw new Error('Cycles must be larger than 1'); if (D / dt > 20000 || Tp * gam / dt > 20000) throw new Error('That is more than 20,000 rows; use a larger time step or a shorter duration');
    const r = type === 1 ? pulseMotion(pga, dt, Tp, gam, Math.PI / 2) : artificialMotion(pga, D, dt, fg, seed);
    return [r.map(q => `${+q[0].toFixed(6)}, ${q[1].toPrecision(6)}`), r.map(q => q[0]), r.map(q => q[1])];
  }, { noPreview: true, example: 'Synthetic Ground Motion -> Nonlinear Time History' });

// ======================================================================= Analyses
const csv = (l: string[] | undefined): number[][] | null => { const r = lines(l).filter(x => !/^[a-z]/i.test(x)).map(x => x.split(/[\s,;]+/).map(Number)); return r.length ? r : null; };
async function run(model: FEModel, kind: 'nl-static' | 'nl-history', nl: NLOptions, ctx: SolveContext): Promise<FEResult> { const r = await runJob({ type: 'analysis', model, options: { kind, nl } }, ctx.cancelled) as FEResult; r.messages.forEach(m => ctx.warn(m)); r.errors?.forEach(m => ctx.fail(m)); return r; }
const GEOMETRY = ['linear', 'pdelta', 'corot'] as const;
const geometry = (g: number) => { if (![0, 1, 2].includes(g)) throw new Error('Geometry must be 0, 1 or 2'); return GEOMETRY[g]; };
const geoPort = () => int('Geometry', '0 small displacements, 1 P-Δ, 2 large displacements (co-rotational)', 1, { nick: 'Geo' });
const info = (r: FEResult): string[] => { const s = r.stats, c = r.nl!.convergence; return [r.summary, `${s.nodes} nodes, ${s.freeDofs} equations, ${r.nl!.fiberElements} fiber elements with ${r.nl!.fibers} fibers, ${r.nl!.links.length} links`, `${c.steps} steps, ${c.cuts} cuts, ${c.iterations} iterations, ${c.factorizations} factorizations, ${r.nl!.seconds.toFixed(1)} s`, `End: ${r.nl!.stop}`, ...r.notes, ...r.messages]; };
C('fe.nlstatic', 'Nonlinear Static', 'NLS', 'Structure', 'Nonlinear static analysis with fiber sections, links, one-way members and all elastic elements: the gravity loads first, then a lateral pattern under displacement control (or load control) through one or more targets, so a structure can be pushed or cycled. Pattern: uniform (mass), triangular (mass × height), mode, or a load case or combination. Dampers carry no force. Steps that do not converge are cut; if that fails, the analysis stops and says why. Nonlinear results depend on modeling choices. For research and teaching; not a code evaluation.',
  [P('Model', 'model', 'Structural model', { nick: 'M' }), txt('Gravity', 'Load case or combination applied first and kept (empty = none)', '', { opt: true, nick: 'G' }), txt('Pattern', 'uniform, triangular, mode, or a load case or combination name', 'uniform', { nick: 'Pat' }), txt('Direction', 'Push direction: x, y or z, with an optional sign (-x)', 'x', { nick: 'Dir' }), pt('Control', 'Node whose displacement is controlled', null, { nick: 'C' }), P('Targets', 'number', 'Displacements to pass through, one after the other (for example 20, −20, 40, −40), or load factors with load control', { list: true, d: [100], nick: 'δ' }), num('Step', 'Largest displacement (or load factor) increment (0 = the path divided by 100)', 0, { nick: 'Δ' }), bool('Load Control', 'Targets are load factors instead of displacements', false, { nick: 'LC' }), geoPort(), num('Stop At', 'Stop when the load falls to this share of its peak (single target; 0 = never)', 0, { nick: 'dr' }), pt('Monitor', 'Other nodes whose displacements are recorded', null, { list: true, opt: true, nick: 'Mon' }), num('Tolerance', 'Largest unbalance relative to the force level', 1e-7, { nick: 'Tol' })],
  [P('Result', 'result', 'Analysis result', { nick: 'R' }), P('Displacement', 'number', 'Control displacement at each step', { list: true, u: 'dim', nick: 'δ' }), P('Load', 'number', 'Total lateral load at each step', { list: true, u: 'force', nick: 'V' }), num('Peak', 'Largest load', undefined, { u: 'force', nick: 'Vmax' }), P('Factors', 'number', 'Load factor at each step', { list: true, nick: 'λ' }), txt('Stop', 'Why the analysis ended', undefined, { nick: 'S' }), txt('Info', 'Statistics, notes and warnings', undefined, { list: true, nick: 'i' })],
  async ([m, g, pat, dir, c, tg, step, lc, geo, drop, mon, tol], ctx) => {
    const u = U(ctx), f = lc ? 1 : u.dim.f; if (!c) throw new Error('Connect the control point (the node whose displacement is followed)');
    const at = (p: V3) => post.nearestNode(m as FEModel, toSI(p, u));
    const r = await run(m, 'nl-static', { gravity: String(g ?? '').trim() || undefined, pattern: String(pat || 'uniform'), direction: String(dir || 'x'), node: at(c), control: lc ? 'load' : 'displacement', protocol: (tg as number[]).map(x => x * f), step: step * f, geometry: geometry(geo), drop, monitors: (mon ?? []).map(at), tol: tol > 0 ? tol : undefined }, ctx), n = r.nl!;
    return [r, n.disp!.map(x => x / u.dim.f), n.shear!.map(x => x / u.force.f), Math.max(...n.shear!.map(Math.abs)) / u.force.f, n.t, n.stop, info(r)];
  }, { example: 'Frame with Steel Fibers -> Assemble Model -> Nonlinear Static with Targets 50, -50, 100, -100' });
C('fe.nlhistory', 'Nonlinear Time History', 'NLTHA', 'Structure', 'Time history analysis with yielding members and links. Fiber sections, dampers, isolators, gaps and one-way members act together with all elastic elements. The gravity loads are applied first and stay on. Input: ground accelerations in g in up to three directions at once, or a load case scaled by a record, as rows of time [s] and value (two rows with the same time make a jump). Newmark\'s average acceleration method, or Hilber–Hughes–Taylor with α below 0. Rayleigh damping is proportional to mass and to the current stiffness without links; the damping proportional to the initial stiffness causes false damping forces once members yield. For isolated structures use a small ratio: the mass part also damps the isolated mode. Nonlinear results depend on modeling choices. For research and teaching; not a code evaluation.',
  [P('Model', 'model', 'Structural model with mass', { nick: 'M' }), txt('Ground X', 'Ground acceleration along X: time [s] and value [g] per line', undefined, { list: true, opt: true, nick: 'gX' }), txt('Ground Y', 'Ground acceleration along Y', undefined, { list: true, opt: true, nick: 'gY' }), txt('Ground Z', 'Ground acceleration along Z', undefined, { list: true, opt: true, nick: 'gZ' }), txt('Gravity', 'Load case or combination applied first and kept (empty = none)', '', { opt: true, nick: 'G' }), num('Damping', 'Rayleigh damping ratio (0 = none)', 0.03, { nick: 'ζ' }), pt('Monitor', 'Nodes whose displacements are recorded; the first one is the output', null, { list: true, opt: true, nick: 'Mon' }), txt('Monitor Direction', 'ux, uy, uz, rx, ry or rz', 'ux', { nick: 'MD' }), num('Time Step', 'Integration time step [s] (0 = the spacing of the record)', 0, { nick: 'Δt' }), num('Duration', 'Length of the analysis [s] (0 = the record)', 0, { nick: 'T' }), geoPort(), num('Period A', 'First period with that damping [s] (0 = the mode that responds most)', 0, { nick: 'Ta' }), num('Period B', 'Second period with that damping [s] (0 = the mode that responds next most)', 0, { nick: 'Tb' }), txt('Load Set', 'Load case or combination scaled by the load record (empty = none)', '', { opt: true, nick: 'LS' }), txt('Load Record', 'Time [s] and factor per line', undefined, { list: true, opt: true, nick: 'LR' }), num('Alpha', 'Hilber–Hughes–Taylor parameter: 0 (no numerical damping) to −0.33', 0, { nick: 'α' }), bool('Initial Stiffness', 'Damping proportional to the initial instead of the current stiffness', false, { nick: 'IS' }), bool('Consistent', 'Consistent mass (off = lumped)', false, { nick: 'Con' }), int('Frames', 'Number of snapshots kept for the view', 100, { nick: 'F' }), num('Tolerance', 'Largest unbalance relative to the force level', 1e-7, { nick: 'Tol' })],
  [P('Result', 'result', 'Analysis result', { nick: 'R' }), P('Time', 'number', 'Time of each step [s]', { list: true, nick: 't' }), P('Displacement', 'number', 'Displacement of the first monitored node (length units, or radians)', { list: true, nick: 'u' }), num('Peak', 'Largest monitored displacement (with sign)', undefined, { nick: 'max' }), P('Base Shear', 'number', 'Base shear from the resisting forces of the structure', { list: true, u: 'force', nick: 'V' }), num('Peak Shear', 'Largest base shear (with sign)', undefined, { u: 'force', nick: 'Vmax' }), num('Energy Error', 'Largest error of the energy balance as a share of the input energy', undefined, { nick: 'err' }), txt('Info', 'Statistics, notes and warnings', undefined, { list: true, nick: 'i' })],
  async ([m, gx, gy, gz, g, z, mon, md, dt, dur, geo, ta, tb, ls, lr, al, ini, con, fr, tol], ctx) => {
    const u = U(ctx), dof = DOF.indexOf(String(md || 'ux').trim().toLowerCase()); if (dof < 0) throw new Error('Monitor Direction must be one of ux, uy, uz, rx, ry, rz');
    const r = await run(m, 'nl-history', { ground: [csv(gx), csv(gy), csv(gz)], input: String(ls ?? '').trim() || undefined, record: csv(lr) ?? undefined, gravity: String(g ?? '').trim() || undefined, damping: z, monitors: (mon ?? []).map((p: V3) => post.nearestNode(m as FEModel, toSI(p, u))), dof, dt, duration: dur, geometry: geometry(geo), periodA: ta, periodB: tb, alpha: al, dampingStiffness: ini ? 'initial' : 'committed', consistentMass: !!con, frames: Math.max(2, fr), tol: tol > 0 ? tol : undefined }, ctx);
    const h = r.history!, sc = (x: number) => (dof < 3 ? x / u.dim.f : x);
    return [r, h.t, h.monitor.map(sc), sc(h.peak.value), h.baseShear.map(x => x / u.force.f), h.peakShear.value / u.force.f, r.nl!.energyError, info(r)];
  }, { example: 'Isolated building + Synthetic Ground Motion -> Nonlinear Time History -> Nonlinear Plot' });

// ======================================================================= Plot of loops and energies
const ENERGY: Record<string, string> = { input: 'Input energy', kinetic: 'Kinetic energy', damping: 'Rayleigh damping', members: 'Dissipated in members', links: 'Dissipated in links', strain: 'Stored in strain', error: 'Error of the balance' };
C('fe.nlplot', 'Nonlinear Plot', 'Loop', 'Structure', 'One curve of a nonlinear result, drawn on the component. What = "link": force against deformation of a link; "section": moment against curvature of a member section (the stored sections are the most strained ones, worst first); "energy": an energy against time. Item: the ID or the number of the link or section. Component: ux to rz for a link, My or Mz for a section; for energies input, kinetic, damping, members, links, strain or error.',
  [P('Result', 'result', 'Result of a Nonlinear Static or Nonlinear Time History analysis', { nick: 'R' }), txt('What', 'link, section or energy', 'link', { nick: 'W' }), txt('Item', 'ID or number (1 = first; empty = first)', '', { opt: true, nick: 'It' }), txt('Component', 'Direction, moment or energy (empty = the first one with a law, My, or input)', '', { opt: true, nick: 'Cmp' })],
  [P('X', 'number', 'Deformation, curvature or time', { list: true, nick: 'X' }), P('Y', 'number', 'Force, moment or energy', { list: true, nick: 'Y' }), num('Peak X', 'Largest deformation or curvature (absolute)', undefined, { nick: 'Xm' }), num('Peak Y', 'Largest value (absolute)', undefined, { nick: 'Ym' }), num('Area', 'Work done: the area enclosed by the loops plus the energy stored at the end (link and section)', undefined, { nick: 'A' }), txt('Labels', 'Title and axis labels', undefined, { list: true, nick: 'L' }), P('Table', 'any', 'The curve as a table (connect a Panel)', { nick: 'T' })],
  ([r, what, item, comp], ctx) => {
    const res = r as FEResult, n = res.nl, u = U(ctx); if (!n) throw new Error('Connect the result of a Nonlinear Static or Nonlinear Time History analysis');
    const w = String(what || 'link').trim().toLowerCase(), it = String(item ?? '').trim(), c = String(comp ?? '').trim();
    const pick = <T extends { id: string }>(list: T[], name: string): T => { if (!list.length) throw new Error(`This result has no ${name}s`); if (!it) return list[0]; const k = list.findIndex(x => x.id === it); if (k >= 0) return list[k]; const i = Number(it); if (Number.isInteger(i) && i >= 1 && i <= list.length) return list[i - 1]; throw new Error(`There is no ${name} "${it}". Give a number from 1 to ${list.length}, or one of the IDs ${[...new Set(list.map(x => x.id))].slice(0, 12).join(', ')}`); };
    let X: number[], Y: number[], title: string, xl: string, yl: string;
    if (w === 'link') {
      const l = pick(n.links, 'link'), d = c ? DOF.indexOf(c.toLowerCase()) : l.dirs[0], k = l.dirs.indexOf(d); if (k < 0) throw new Error(`Link "${l.id}" has no law in "${c}". It has ${l.dirs.map(x => DOF[x]).join(', ')}.`);
      const rot = d > 2; X = l.d[k].map(x => (rot ? x : x / u.dim.f)); Y = l.f[k].map(x => x / (rot ? u.moment.f : u.force.f)); title = `Link ${l.index + 1} "${l.id}", ${DOF[d]}`; xl = rot ? 'Rotation [rad]' : `Deformation [${u.dim.label}]`; yl = rot ? `Moment [${u.moment.label}]` : `Force [${u.force.label}]`;
    } else if (w === 'section') {
      const s = pick(n.sections, 'section'), z = /^m?z$/i.test(c); if (c && !/^m?[yz]$/i.test(c)) throw new Error('Component of a section must be My or Mz');
      // Moments as in the member diagrams: My positive for tension at −z, with the curvature of the same sign.
      X = (z ? s.kz : s.ky.map(x => -x)).map(x => x * u.len.f); Y = (z ? s.Mz : s.My.map(x => -x)).map(x => x / u.moment.f); title = `Element ${s.e + 1} "${s.id}" at ${g5(s.x / u.len.f)} ${u.len.label}, ${z ? 'Mz' : 'My'} (strain ${g5(s.demand)} × yield)`; xl = `Curvature [1/${u.len.label}]`; yl = `Moment [${u.moment.label}]`;
    } else if (w === 'energy') {
      const k = (c || 'input').toLowerCase(); if (!(k in ENERGY)) throw new Error(`The energy must be one of ${Object.keys(ENERGY).join(', ')}`);
      X = n.type === 'history' ? n.t : n.disp!.map(x => x / u.dim.f); Y = n.energy[k as keyof typeof n.energy].map(x => x / (u.force.f * u.len.f)); title = ENERGY[k]; xl = n.type === 'history' ? 'Time [s]' : `Control displacement [${u.dim.label}]`; yl = `Energy [${u.force.label}·${u.len.label}]`;
    } else throw new Error('What must be link, section or energy');
    let area = 0; if (w !== 'energy') { const f = w === 'link' && xl.startsWith('Def') ? u.dim.f / u.len.f : 1; for (let i = 1; i < X.length; i++) area += (Y[i] + Y[i - 1]) / 2 * (X[i] - X[i - 1]) * f; }
    const step = Math.max(1, Math.ceil(X.length / 200)), rows = X.map((x, i) => [g5(x), g5(Y[i])]).filter((_, i) => i % step === 0 || i === X.length - 1), abs = (q: number[]) => q.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
    return [X, Y, abs(X), abs(Y), w === 'energy' ? null : area, [title, xl, yl], { k: 'table', title, head: [xl, yl], rows, foot: NOTE, summary: title }];
  }, { widget: 'chart', width: 260, example: 'Nonlinear Time History: Result -> Nonlinear Plot with What "link"' });
