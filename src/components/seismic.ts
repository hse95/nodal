/**
 * Component library: buildings under seismic and wind load. Rigid floors, mass source, lateral loads by ASCE 7 and story results.
 */
import { P } from '../core/graph';
import { DataTree } from '../core/tree';
import type { SolveContext, TableValue } from '../core/types';
import { C, num, int } from './basic';
import * as cv from '../geom/curve';
import { mul } from '../geom/vec';
import * as fm from '../fe/model';
import { diaphragm, massSource } from '../fe/parts';
import { unitSystem, UnitSystem } from '../fe/units';
import { runJob } from '../fe/client';
import type { FEResult } from '../fe/system';
import { parseDirection } from '../fe/pushover';
import { nodalMasses, planBox } from '../fe/mass';
import { storyLevels, levelMasses, storyResults, Levels, LevelMass } from '../fe/story';
import { addLoads } from '../fe/addloads';
import { seismicFloorLoads, windFloorLoads } from '../fe/lateral';
import * as asce from '../design/asce7';
import { elfCalc, windCalc } from '../design/asce7-calc';
import { n4 } from '../design/calc';

const U = (ctx: SolveContext): UnitSystem => unitSystem(ctx.units);
const txt = (n: string, d: string, def?: string, o: any = {}) => P(n, 'text', d, { d: def, ...o });
const bool = (n: string, d: string, def = false, o: any = {}) => P(n, 'boolean', d, { d: def, ...o });
const levelsIn = (d: string) => P('Levels', 'number', d, { list: true, opt: true, u: 'len', nick: 'Lv' });
const baseIn = () => num('Base', 'Height of the base of the building (empty = the lowest support)', undefined, { opt: true, u: 'len', nick: 'Z0' });
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const plan = (text: string): { d: 0 | 1; sg: number; name: string } => { const { d, sg } = parseDirection(String(text || 'x')); if (d === 2) throw new Error('Direction must be x or y, optionally with a sign'); return { d: d as 0 | 1, sg, name: `${sg < 0 ? '-' : ''}${'xy'[d]}` }; };
const edition = (x: number): asce.Edition => { if (x !== 0 && x !== 1) throw new Error('Edition must be 0 (ASCE 7-22) or 1 (ASCE 7-16)'); return x === 1 ? '7-16' : '7-22'; };

C('fe.diaphragm', 'Rigid Diaphragm', 'Floor', 'Structure', 'Makes floors rigid in their own plane: all nodes at a level move together in X, Y and in rotation about Z, as if a stiff slab connected them. They still move up and down and tilt freely, so floor beams bend as before. The condition is exact, not a stiff spring, and beams within the floor carry no axial force. Give one or more levels; draw an outline in plan when a level has several separate floors. The output goes to the Supports input of Assemble Model.',
  [P('Levels', 'number', 'Heights (global Z) of the floors', { list: true, u: 'len', nick: 'Z' }), P('Outline', 'curve', 'Optional closed curve in plan: only nodes inside it belong to the floor', { opt: true, nick: 'C' }), num('Tolerance', 'Largest distance of a node from the level', 0.001, { u: 'len', nick: 'Tol' }), txt('Name', 'Name of the floors; a number is added when there are several levels', 'Floor', { nick: 'N' })],
  [P('Diaphragms', 'support', 'One rigid floor per level, for the Supports input of Assemble Model', { list: true, nick: 'D' })],
  ([levels, c, tol, name], ctx) => {
    const u = U(ctx), z = (levels as number[]).filter(isNum);
    if (!z.length) throw new Error('Give at least one floor level (a height along Z)');
    if (!(tol > 0)) throw new Error('Tolerance must be positive');
    if (c && !cv.curveClosed(c)) throw new Error('The outline must be a closed curve');
    const outline = c ? cv.curveToPoints(c, 2).map(p => mul(p, u.len.f)) : null;
    return [z.map((x, i) => diaphragm(x * u.len.f, { name: z.length > 1 ? `${name} ${i + 1}` : String(name), outline, tol: tol * u.len.f }))];
  }, { example: 'Series of floor heights -> Rigid Diaphragm -> Supports of Assemble Model' });

C('fe.masssource', 'Mass Source', 'MSrc', 'Structure', 'Turns loads into mass for modal, response spectrum, time history and seismic load calculations: the downward loads of the named cases times their factors, divided by g, become masses at the nodes. The element masses (density) are added when Include Self is on; turn it off if one of the cases already contains the self-weight, or it counts twice. Point masses are always included. Shift X and Shift Y move the mass of every rigid floor sideways by a fraction of its size, for accidental torsion in modal and dynamic analyses (0.05 = 5 percent). The output goes to the Loads input of Assemble Model.',
  [P('Cases', 'text', 'Names of load cases with vertical loads', { list: true, opt: true, nick: 'LC' }), P('Factors', 'number', 'Factor for each case (the last one repeats)', { list: true, d: [1], nick: 'F' }), bool('Include Self', 'Add the mass of the elements from their density', true, { nick: 'Self' }), num('Shift X', 'Accidental shift of the floor masses along X, as a fraction of the floor size', 0, { nick: 'ex' }), num('Shift Y', 'Accidental shift of the floor masses along Y, as a fraction of the floor size', 0, { nick: 'ey' })],
  [P('Mass Source', 'load', 'The mass source, for the Loads input of Assemble Model', { nick: 'L' })],
  ([cases, f, self, ex, ey]) => {
    const names = ((cases ?? []) as unknown[]).map(x => String(x).trim()).filter(Boolean), q: Record<string, number> = {};
    if (names.length && !f?.length) throw new Error('Give at least one factor');
    if ((f ?? []).some((x: number) => !(x >= 0))) throw new Error('Factors must not be negative');
    if (Math.abs(ex) > 0.5 || Math.abs(ey) > 0.5) throw new Error('Shift is a fraction of the floor size, for example 0.05; values above 0.5 would put the mass outside the floor');
    names.forEach((n, i) => { q[n] = (q[n] ?? 0) + f[Math.min(i, f.length - 1)]; });
    if (!names.length && !self) throw new Error('Nothing gives mass: name at least one load case, or turn on Include Self');
    return [massSource(q, !!self, [ex, ey])];
  }, { noPreview: true, example: 'Cases D, L with factors 1, 0.25 -> Mass Source -> Loads of Assemble Model' });

C('fe.addloads', 'Add Loads', 'Add', 'Structure', 'Adds loads, load combinations or a mass source to a model that is already assembled. Lateral loads by code depend on the masses and floors of the model, so they are made from it and then added here. Load combinations that contain the new cases belong here too, not in Assemble Model. Nothing else in the model changes.',
  [P('Model', 'model', 'The assembled model', { nick: 'M' }), P('Loads', 'load', 'Loads and combinations to add', { tree: true, nick: 'L' })],
  [P('Model', 'model', 'The model with the added loads', { nick: 'M' }), txt('Info', 'Summary and warnings', undefined, { list: true, nick: 'i' })], null,
  {
    example: 'Assemble Model -> ASCE 7 Seismic Load -> Add Loads (with the same model) -> Linear Static',
    solveTrees: ([mt, l], ctx) => {
      const m = mt.first() as fm.FEModel | undefined;
      if (!m) throw new Error('Connect a model');
      const r = addLoads(m, l.allItems() as fm.LoadPart[]);
      r.warnings.slice(m.warnings.length).forEach(w => ctx.warn(w));
      return [DataTree.of(r), DataTree.fromList([r.summary, ...r.warnings])];
    },
  });

/** Levels and masses of a model, with the inputs in project units. */
const building = (m: fm.FEModel, levels: unknown, base: unknown, u: UnitSystem): { L: Levels; mass: Float64Array; lev: LevelMass[] } => {
  const given = ((levels ?? []) as unknown[]).filter(isNum).map(x => x * u.len.f), L = storyLevels(m, given.length ? given : null, isNum(base) ? base * u.len.f : null), mass = nodalMasses(m);
  return { L, mass, lev: levelMasses(m, L, mass) };
};
const massText = (m: fm.FEModel): string => { const s = m.massSource, f = s ? s.factors.map((x, i) => (x ? `${x === 1 ? '' : `${n4(x)} `}${m.cases[i]}` : '')).filter(Boolean) : []; return [...(s?.self !== false ? ['elements'] : []), ...((m.masses ?? []).length ? ['point masses'] : []), ...f].join(' + ') || 'none'; };

C('fe.load.site', 'ASCE 7-16 Site Coefficients', 'Site', 'Structure', 'Design spectral accelerations SDS and SD1 from the mapped values SS and S1 and the site class, by ASCE 7-16 Section 11.4 with the site coefficient tables of Supplements 1 and 3. Site Class F, and the soft-soil cases for which Section 11.4.8 requires a ground motion hazard analysis, give an error with the reason. For ASCE 7-22 take SDS and SD1 from the ASCE 7 Hazard Tool instead: that edition has no site coefficients.',
  [num('SS', 'Mapped spectral acceleration at short periods [g]', 1.0, { nick: 'SS' }), num('S1', 'Mapped spectral acceleration at 1 s [g]', 0.4, { nick: 'S1' }), txt('Site Class', 'A, B, C, D or E, or "default" (Class D where the soil is not known, with Fa at least 1.2)', 'C', { nick: 'SC' }), bool('Exception', 'Increase SM1 by 50 percent instead of a ground motion hazard analysis, where Section 11.4.8 allows it', false, { nick: 'Ex' })],
  [num('SDS', 'Design spectral acceleration at short periods [g]', undefined, { nick: 'SDS' }), num('SD1', 'Design spectral acceleration at 1 s [g]', undefined, { nick: 'SD1' }), num('Fa', 'Short-period site coefficient', undefined, { nick: 'Fa' }), num('Fv', 'Long-period site coefficient', undefined, { nick: 'Fv' }), num('Ts', 'Period SD1/SDS [s]', undefined, { nick: 'Ts' })],
  ([ss, s1, sc, ex], ctx) => { const r = asce.siteCoefficients(ss, s1, String(sc), !!ex); r.notes.forEach(n => ctx.warn(n)); return [r.SDS, r.SD1, r.Fa, r.Fv, r.Ts]; }, { noPreview: true, example: 'SS = 1.0, S1 = 0.4, Site Class C -> SDS, SD1 -> ASCE 7 Seismic Load' });

C('fe.load.seismic', 'ASCE 7 Seismic Load', 'ELF', 'Structure', 'Seismic forces on the floors by the equivalent lateral force procedure of ASCE 7-22 or 7-16 (Section 12.8). The seismic weight of every level comes from the masses of the model: element density, Point Masses and Mass Source. The base shear uses the approximate period Ta, or the computed period of the model limited to Cu Ta. The forces act at the centers of mass, on the rigid floors where there are any, with accidental torsion. For both signs of the eccentricity give two eccentricities and two case names. Add the output to the model with Add Loads. ASCE 7-22: the two-period form of Cs is used, with your SDS and SD1. Redundancy, vertical seismic load, overstrength and the limits on this procedure are not covered.',
  [P('Model', 'model', 'Assembled model with floors and masses', { nick: 'M' }), num('SDS', 'Design spectral acceleration at short periods [g]', 1, { nick: 'SDS' }), num('SD1', 'Design spectral acceleration at 1 s [g]', 0.6, { nick: 'SD1' }), num('S1', 'Mapped spectral acceleration at 1 s [g]: from 0.6 on, a larger minimum base shear applies', 0.4, { nick: 'S1' }), num('TL', 'Long-period transition period [s]', 8, { nick: 'TL' }), num('R', 'Response modification coefficient (Table 12.2-1)', 8, { nick: 'R' }), num('Ie', 'Importance factor', 1, { nick: 'Ie' }),
    int('System', 'For the approximate period: 0 steel moment frames, 1 concrete moment frames, 2 steel eccentrically braced frames, 3 buckling-restrained braced frames, 4 all other systems', 0, { nick: 'Sys' }), txt('Direction', 'x, y, -x or -y', 'x', { nick: 'Dir' }), num('Eccentricity', 'Accidental eccentricity as a fraction of the plan size across the force, with its sign (0 = none)', 0.05, { nick: 'e' }), num('Ax', 'Amplification of accidental torsion (Section 12.8.4.3), 1 to 3; Story Results gives it', 1, { nick: 'Ax' }), txt('Case', 'Name of the new load case', 'E', { nick: 'LC' }),
    num('Period', 'Fundamental period to use [s] (0 = from Ta or the computed period)', 0, { nick: 'T' }), bool('Computed Period', 'Use the computed period of the model, limited to Cu Ta', false, { nick: 'Tc' }), int('Edition', '0 = ASCE 7-22, 1 = ASCE 7-16', 0, { nick: 'Ed' }), levelsIn('Floor levels (empty = the rigid diaphragms, else every level with beams or slabs)'), baseIn(), num('Height', 'Structural height hn (0 = from the base to the top level)', 0, { u: 'len', nick: 'hn' })],
  [P('Loads', 'load', 'The forces as a load case, for Add Loads', { list: true, nick: 'L' }), num('Base Shear', 'Seismic base shear V', undefined, { u: 'force', nick: 'V' }), num('Cs', 'Seismic response coefficient', undefined, { nick: 'Cs' }), num('T', 'Period used [s]', undefined, { nick: 'T' }), P('Forces', 'number', 'Force on each level, from the bottom up', { list: true, u: 'force', nick: 'Fx' }), P('Weights', 'number', 'Seismic weight of each level', { list: true, u: 'force', nick: 'w' }), P('Levels', 'number', 'Height of each level', { list: true, u: 'len', nick: 'Z' }), P('Table', 'any', 'The vertical distribution as a table (connect a Panel); the report prints the calculation', { nick: 'Tab' })],
  async ([model, SDS, SD1, S1, TL, R, Ie, system, dirText, ecc, Ax, lc, period, computed, ed, levels, base, height], ctx) => {
    const m = model as fm.FEModel, u = U(ctx), dir = plan(dirText), E = edition(ed), name = String(lc || 'E').trim(), { L, mass, lev } = building(m, levels, base, u);
    if (m.loads.some(l => m.cases[l.lc] === name)) throw new Error(`The model already has loads in a case named "${name}". Choose another Case name.`);
    if (!(Ax >= 1 && Ax <= 3)) throw new Error('Ax must be between 1 and 3');
    if (Math.abs(ecc) > 0.5) throw new Error('Eccentricity is a fraction of the plan size, for example 0.05');
    if (!lev.some(l => l.m > 0)) throw new Error('The levels have no mass, so there is no seismic weight. Give the materials a density, or add a Mass Source or Point Masses to the model.');
    let Tcalc = 0;
    if (computed && !(period > 0)) {
      const r = await runJob({ type: 'analysis', model: m, options: { kind: 'spectrum', SDS: 1, SD1: 1, TL: 8, direction: 'xy'[dir.d], modes: 12 } }, ctx.cancelled) as FEResult, best = r.spectrum!.modes.reduce((a, x) => (x.mEff > a.mEff ? x : a));
      Tcalc = best.T;
    }
    const hn = height > 0 ? height * u.len.f : L.z[L.z.length - 1] - L.base, q: asce.ElfInput = { SDS, SD1, S1, TL, R, Ie, system, hn, Tcalc, Tgiven: period };
    const r = asce.equivalentLateralForce(q, lev.map(l => ({ name: l.name, h: l.z - L.base, w: l.m * m.g }))), F = (x: number) => x / u.force.f;
    const loads = seismicFloorLoads(m, lev, mass, r.rows.map(x => dir.sg * x.F), dir.d, ecc, Ax, name, `ASCE 7 seismic load in direction ${dir.name} with eccentricity ${n4(ecc)}`);
    const table: TableValue = { k: 'table', title: `ASCE ${E} equivalent lateral force, case ${name}, direction ${dir.name}`, head: ['Level', `h [${u.len.label}]`, `w [${u.force.label}]`, '$C_{vx}$', `$F_x$ [${u.force.label}]`, `$V_x$ [${u.force.label}]`, `Accidental torsion [${u.moment.label}]`],
      rows: [...r.rows].reverse().map((x, i) => { const l = lev[lev.length - 1 - i]; return [x.name, n4(x.h / u.len.f), n4(F(x.w)), x.Cv.toFixed(4), n4(F(x.F)), n4(F(x.V)), (m.diaphragms ?? []).filter(d => l.nodes.includes(d.master)).length > 1 ? 'each floor its own' : n4(Math.abs(ecc) * Ax * x.F * (dir.d === 0 ? l.by : l.bx) / u.moment.f)]; }),
      foot: `W = ${n4(F(r.W))} ${u.force.label}, T = ${n4(r.T)} s, Cs = ${n4(r.cs.Cs)}, V = ${n4(F(r.V))} ${u.force.label}, k = ${n4(r.k)}.${r.Tsource === 'capped' ? ` The computed period ${n4(Tcalc)} s is longer than Cu Ta, which is used for the forces; for drifts the computed period may be used (Section 12.8.6.2): give it in Period.` : ''} Check against the Standard before relying on it.`, summary: `V = ${n4(F(r.V))} ${u.force.label}` };
    table.calc = elfCalc(E, q, r, { dir: dir.name, ecc, Ax, caseName: name, gravity: massText(m) }, u);
    return [loads, F(r.V), r.cs.Cs, r.T, r.rows.map(x => F(x.F)), r.rows.map(x => F(x.w)), L.z.map(x => x / u.len.f), table];
  }, { noPreview: true, example: 'Assemble Model -> ASCE 7 Seismic Load -> Add Loads -> Linear Static -> Story Results' });

C('fe.load.specscale', 'Spectrum Scale Factor', 'Scale', 'Structure', 'The Scale input of a Response Spectrum analysis for design by ASCE 7-22 or 7-16. The elastic spectrum is divided by R/Ie. If the base shear Vt of that analysis is less than the base shear V of the equivalent lateral force procedure, the forces are scaled up to 100 percent of V (Section 12.9.1.4.1). Drifts are scaled up only when V is governed by the minimum for S1 of 0.6 g or more (Section 12.9.1.4.2). Run the spectrum once with Scale = Ie/R to get Vt, then use the factors here in the analysis for forces and in the one for drifts.',
  [num('Vt', 'Combined base shear of the spectrum analysis with Scale = Ie/R', undefined, { u: 'force', nick: 'Vt' }), num('V', 'Base shear of the equivalent lateral force procedure, with the computed period limited to Cu Ta', undefined, { u: 'force', nick: 'V' }), num('R', 'Response modification coefficient', 8, { nick: 'R' }), num('Ie', 'Importance factor', 1, { nick: 'Ie' }), bool('Near Fault', 'V is governed by 0.5 S1/(R/Ie)', false, { nick: 'NF' })],
  [num('Force Scale', 'Scale for forces', undefined, { nick: 'fF' }), num('Drift Scale', 'Scale for drifts; multiply the drifts by Cd/Ie afterwards (Story Results does)', undefined, { nick: 'fD' })],
  ([vt, v, R, Ie, nf]) => { if (!(R > 0) || !(Ie > 0)) throw new Error('R and Ie must be positive'); const s = asce.spectrumScale(vt, v, !!nf); return [s.force * Ie / R, s.drift * Ie / R]; }, { noPreview: true, example: 'Base Shear of Response Spectrum and of ASCE 7 Seismic Load -> Spectrum Scale Factor -> Scale of a second Response Spectrum' });

C('fe.load.wind', 'ASCE 7 Wind Load', 'Wind', 'Structure', 'Wind forces on the floors of a rigid rectangular building by the directional procedure of ASCE 7-22 or 7-16 (Chapter 27). Each floor takes the windward and leeward wall pressures between the middle of the story below and of the story above; the lowest half story goes to the ground. At least 16 psf (0.77 kPa) acts on the wall area. Load cases 1 to 4 of Figure 27.3-8 can be chosen; 2 and 4 include torsion. The wind speed is in m/s in SI projects and in mph in US projects. Add the output to the model with Add Loads. Roof pressures, parapets, flexible buildings, open buildings and cladding are not covered.',
  [P('Model', 'model', 'Assembled model with floors', { nick: 'M' }), num('Speed', 'Basic wind speed: m/s in SI projects, mph in US projects', 50, { nick: 'V' }), txt('Exposure', 'Exposure category B, C or D', 'B', { nick: 'Exp' }), txt('Direction', 'x, y, -x or -y (the way the wind blows)', 'x', { nick: 'Dir' }), int('Load Case', 'Design wind load case 1 to 4 (Figure 27.3-8)', 1, { nick: 'WC' }), int('Torsion Sign', 'Sign of the eccentricity in load cases 2 and 4: 1 or -1', 1, { nick: '±' }), num('Kzt', 'Topographic factor', 1, { nick: 'Kzt' }), num('Kd', 'Wind directionality factor', 0.85, { nick: 'Kd' }), num('Elevation', 'Ground elevation above sea level (0 gives Ke = 1)', 0, { u: 'len', nick: 'zg' }), num('G', 'Gust-effect factor (0.85 for rigid buildings)', 0.85, { nick: 'G' }), txt('Enclosure', 'enclosed, partially enclosed or partially open: sets the internal pressure on walls, which does not change the floor forces', 'enclosed', { nick: 'Enc' }), txt('Case', 'Name of the new load case', 'W', { nick: 'LC' }), num('Width X', 'Size of the building along X (0 = from the nodes)', 0, { u: 'len', nick: 'Bx' }), num('Width Y', 'Size of the building along Y (0 = from the nodes)', 0, { u: 'len', nick: 'By' }), num('Roof Height', 'Mean roof height above the ground (0 = the top level)', 0, { u: 'len', nick: 'h' }), int('Edition', '0 = ASCE 7-22, 1 = ASCE 7-16', 0, { nick: 'Ed' }), levelsIn('Floor levels (empty = the rigid diaphragms, else every level with beams or slabs)'), baseIn()],
  [P('Loads', 'load', 'The forces as a load case, for Add Loads', { list: true, nick: 'L' }), num('Total', 'Force on all levels in the wind direction for load case 1', undefined, { u: 'force', nick: 'ΣF' }), P('Forces', 'number', 'Force on each level for load case 1, from the bottom up', { list: true, u: 'force', nick: 'F' }), num('qh', 'Velocity pressure at the mean roof height', undefined, { u: 'pressure', nick: 'qh' }), num('Windward', 'Windward wall pressure at the roof, without internal pressure', undefined, { u: 'pressure', nick: 'pw' }), num('Leeward', 'Leeward wall pressure, without internal pressure (negative = suction)', undefined, { u: 'pressure', nick: 'pl' }), P('Table', 'any', 'Pressures and forces as a table (connect a Panel); the report prints the calculation', { nick: 'Tab' })],
  ([model, speed, exp, dirText, wc, sign, Kzt, Kd, elev, G, enc, lc, wx, wy, hr, ed, levels, base], ctx) => {
    const m = model as fm.FEModel, u = U(ctx), dir = plan(dirText), E = edition(ed), name = String(lc || 'W').trim(), exposure = String(exp).trim().toUpperCase() as asce.ExposureClass, wcase = asce.WIND_CASES[wc], GCpi = asce.GCPI[String(enc).trim().toLowerCase()];
    if (!wcase) throw new Error('Load Case must be 1, 2, 3 or 4');
    if (sign !== 1 && sign !== -1) throw new Error('Torsion Sign must be 1 or -1');
    if (GCpi === undefined) throw new Error('Enclosure must be enclosed, partially enclosed or partially open');
    if (GCpi === 0) throw new Error('An open building has no walls for the wind to act on. This component covers enclosed, partially enclosed and partially open buildings.');
    if (!(Kzt > 0) || !(Kd > 0) || !(G > 0)) throw new Error('Kzt, Kd and G must be positive');
    if (m.loads.some(l => m.cases[l.lc] === name)) throw new Error(`The model already has loads in a case named "${name}". Choose another Case name.`);
    const given = ((levels ?? []) as unknown[]).filter(isNum).map(x => x * u.len.f), L = storyLevels(m, given.length ? given : null, isNum(base) ? base * u.len.f : null), lev = levelMasses(m, L, new Float64Array(m.nodes.length / 3));
    const box = planBox(m, lev.flatMap(l => l.nodes)), X = wx > 0 ? wx * u.len.f : box.x1 - box.x0, Y = wy > 0 ? wy * u.len.f : box.y1 - box.y0;
    if (!(X > 1e-6) || !(Y > 1e-6)) throw new Error('The model is flat in plan, so the width of the building is not known. Give Width X and Width Y.');
    const h = hr > 0 ? hr * u.len.f : L.z[L.z.length - 1] - L.base, V = speed * (u.name === 'US' ? 0.44704 : 1), Ke = asce.elevationFactor(elev * u.len.f);
    if (h < L.z[L.z.length - 1] - L.base - 1e-6) throw new Error('Roof Height is below the top level');
    const run = (d: 0 | 1) => { const q: asce.WindInput = { edition: E, V, exposure, Kzt, Kd, Ke, G, GCpi, B: d === 0 ? Y : X, L: d === 0 ? X : Y, h, si: u.name === 'SI' }; return { q, r: asce.windLoads(q, lev.map(l => ({ name: l.name, z: l.z - L.base }))) }; };
    const main = run(dir.d), other = wcase.both ? run(dir.d === 0 ? 1 : 0) : null, f = wcase.f, cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2, pattern = `ASCE 7 wind in direction ${dir.name}, load case ${wc}${wcase.torsion ? `, torsion ${sign > 0 ? '+' : '-'}` : ''}`;
    const loads = lev.flatMap((l, i) => {
      const a = dir.sg * f * main.r.rows[i].F, b = other ? dir.sg * f * other.r.rows[i].F : 0, Mt = wcase.torsion ? sign * f * 0.15 * (main.r.rows[i].F * main.q.B + (other ? other.r.rows[i].F * other.q.B : 0)) : 0;
      return windFloorLoads(m, l.nodes, { Fx: dir.d === 0 ? a : b, Fy: dir.d === 1 ? a : b, x: cx, y: cy, Mz: Mt }, name, pattern);
    });
    const F = (x: number) => x / u.force.f, Pr = (x: number) => x / u.pressure.f, r = main.r;
    if (r.rows.some(x => x.governs === 'minimum')) ctx.warn('The minimum wind load of 16 psf (0.77 kPa) governs at one or more levels.');
    if (r.LB > 0 && h / Math.min(X, Y) > 4) ctx.warn('The building is more than four times as high as it is wide, so it may be flexible (natural frequency below 1 Hz). Then the gust-effect factor must be calculated and given in G.');
    const table: TableValue = { k: 'table', title: `ASCE ${E} wind, case ${name}, direction ${dir.name}`, head: ['Level', `Strip [${u.len.label}]`, '$K_z$', `$q_z$ [${u.pressure.label}]`, `Windward [${u.pressure.label}]`, `Leeward [${u.pressure.label}]`, `F [${u.force.label}]`], rows: [...r.rows].reverse().map(x => [x.name, `${n4(x.z0 / u.len.f)} to ${n4(x.z1 / u.len.f)}`, n4(x.Kz), n4(Pr(x.qz)), n4(Pr(x.pw)), n4(Pr(x.pl)), `${n4(F(x.F))}${x.governs === 'minimum' ? ' (min)' : ''}`]),
      foot: `Load case 1: total ${n4(F(r.total))} ${u.force.label} on the levels${wc !== 1 ? `. The loads of this component are for load case ${wc}: ${f} of these forces${wcase.both ? ' in both directions' : ''}${wcase.torsion ? ' with torsion' : ''}` : ''}. Check against the Standard before relying on it.`, summary: `${n4(F(r.total))} ${u.force.label} in direction ${dir.name}` };
    table.calc = windCalc(main.q, r, { dir: dir.name, wcase: wc, caseName: name }, u);
    return [loads, F(r.total), r.rows.map(x => F(x.F)), Pr(r.qh), Pr(r.windward), Pr(r.leeward), table];
  }, { noPreview: true, example: 'Assemble Model -> ASCE 7 Wind Load -> Add Loads -> Linear Static' });

C('fe.story', 'Story Results', 'Story', 'Structure', 'Results of a building by story. They are the displacement and drift at the center of mass and the largest at any point, story shear, overturning moment, stiffness and the stability coefficient θ for P-Δ effects (ASCE 7 Section 12.8.7), with a check of the drift against an allowable value (Table 12.12-1). It works with static, second-order, response spectrum and time history results. In a spectrum analysis the drifts are combined over the modes. For a time history the largest values over the stored times are given. The chart shows the design drift ratio over the height. Design drift is Cd times the elastic drift over Ie; leave both at 1 for wind or for elastic drifts.',
  [P('Result', 'result', 'Static, second-order, response spectrum or time history result', { nick: 'R' }), txt('Direction', 'x or y (empty = the direction of the ground motion, else the one with the larger base shear)', '', { opt: true, nick: 'Dir' }), txt('Case', 'Load case, combination, mode or time (empty = the first case, the combined spectrum, or the largest over time)', '', { opt: true, nick: 'LC' }), num('Cd', 'Deflection amplification factor (Table 12.2-1)', 1, { nick: 'Cd' }), num('Ie', 'Importance factor', 1, { nick: 'Ie' }), num('Allowable', 'Allowable design drift over story height (0 = no check)', 0.02, { nick: 'Δa' }), int('Risk Category', '1 to 4: takes the allowable drift from Table 12.12-1 instead (0 = use Allowable)', 0, { nick: 'RC' }), int('Building', 'Row of Table 12.12-1: 0 all other structures, 1 four stories or less with finishes that accommodate drift, 2 masonry cantilever shear walls, 3 other masonry shear walls', 0, { nick: 'Bld' }), bool('At Edges', 'Check the largest drift of any point (needed for torsionally irregular buildings) instead of the drift at the center of mass', true, { nick: 'Edg' }),
    txt('Gravity', 'Load case or combination with the gravity loads P for θ (empty = the weight of the masses)', '', { opt: true, nick: 'P' }), num('Beta', 'Ratio of shear demand to capacity of the story, for the limit of θ', 1, { nick: 'β' }), levelsIn('Floor levels (empty = the rigid diaphragms, else every level with beams or slabs)'), baseIn()],
  [P('Drift Ratio', 'number', 'Design drift over story height at each level, from the bottom up', { list: true, nick: 'Δ/h' }), P('Level', 'number', 'Height of each level', { list: true, u: 'len', nick: 'Z' }), P('Displacement', 'number', 'Elastic displacement at the center of mass', { list: true, u: 'dim', nick: 'δ' }), P('Drift', 'number', 'Elastic story drift at the center of mass', { list: true, u: 'dim', nick: 'Δe' }), P('Shear', 'number', 'Story shear', { list: true, u: 'force', nick: 'V' }), P('Moment', 'number', 'Overturning moment at the bottom of the story', { list: true, u: 'moment', nick: 'M' }), P('Stiffness', 'number', 'Story shear over elastic drift', { list: true, u: 'spring', nick: 'K' }), P('Theta', 'number', 'Stability coefficient θ', { list: true, nick: 'θ' }), P('Ax', 'number', 'Amplification of accidental torsion from this case (static results; 1 when it does not apply)', { list: true, nick: 'Ax' }), num('Max Ratio', 'Largest design drift over the allowable drift', undefined, { nick: 'DCR' }), P('OK', 'boolean', 'True when all drifts are allowed and θ is within its limit'), P('Table', 'any', 'All story results as a table (connect a Panel)', { nick: 'Tab' })],
  ([res, dirText, set, Cd, Ie, allow, risk, bld, edges, grav, beta, levels, base], ctx) => {
    const r = res as FEResult, u = U(ctx), given = ((levels ?? []) as unknown[]).filter(isNum).map(x => x * u.len.f), text = String(dirText ?? '').trim();
    const run = (d: 0 | 1) => storyResults(r, { levels: given.length ? given : null, base: isNum(base) ? base * u.len.f : null, set: String(set ?? ''), dir: d, Cd, Ie, gravity: String(grav ?? ''), beta });
    const known = r.spectrum?.direction ?? r.history?.direction;
    const s = text ? run(plan(text).d) : known && /[xy]$/.test(known) ? run(known.endsWith('y') ? 1 : 0) : (() => { const a = run(0), b = run(1), V = (q: typeof a) => Math.max(...q.rows.map(x => Math.abs(x.V))); return V(b) > V(a) * (1 + 1e-9) ? b : a; })();
    s.notes.forEach(n => ctx.warn(n));
    const lim = risk > 0 ? asce.allowableDrift(risk, bld) : allow, f = Cd / Ie, ratio = s.rows.map(x => f * (edges ? Math.max(x.driftMax, Math.abs(x.drift)) : Math.abs(x.drift)) / x.h), worst = Math.max(...ratio);
    if (!(lim >= 0)) throw new Error('Allowable must not be negative');
    if (risk > 0 && bld === 1 && s.rows.length > 4) throw new Error('Row 1 of Table 12.12-1 is for buildings of four stories or less above the base; this one has more. Use Building 0.');
    const thetaBad = s.rows.filter(x => x.theta > x.thetaMax), thetaBig = s.rows.filter(x => x.theta > 0.1), driftOk = !(lim > 0) || worst <= lim, ok = driftOk && !thetaBad.length;
    if (thetaBad.length) ctx.warn(`θ is above its limit ${n4(thetaBad[0].thetaMax)} at ${thetaBad.map(x => x.name).join(', ')}: the structure is potentially unstable and must be made stiffer (Section 12.8.7).`);
    else if (thetaBig.length && r.kind !== 'second-order') ctx.warn(`θ is above 0.10 at ${thetaBig.map(x => x.name).join(', ')}: P-Δ effects must be included. Use the second-order analysis, or multiply drifts and forces by 1/(1 − θ) (Section 12.8.7).`);
    const D = (x: number) => n4(x / u.dim.f), dName = 'xy'[s.dir].toUpperCase(), th = (x: number) => (Number.isFinite(x) ? x.toFixed(4) : '–');
    const table: TableValue = { k: 'table', title: `Story results, direction ${dName}: ${s.set}`, head: ['Level', `Z [${u.len.label}]`, `δ [${u.dim.label}]`, `δ max [${u.dim.label}]`, `Drift Δe [${u.dim.label}]`, `Δe max [${u.dim.label}]`, 'Design Δ/h', `V [${u.force.label}]`, `M [${u.moment.label}]`, `K [${u.spring.label}]`, 'θ', ...(lim > 0 ? ['Drift'] : [])],
      rows: s.rows.map((x, i) => [x.name, n4(x.z / u.len.f), D(x.disp), D(x.dispMax), D(x.drift), D(x.driftMax), ratio[i].toFixed(5), n4(x.V / u.force.f), n4(x.M / u.moment.f), n4(x.K / u.spring.f), th(x.theta), ...(lim > 0 ? [ratio[i] <= lim ? '✓' : '✗'] : [])]).reverse(),
      foot: `Drifts Δe are elastic, at the center of mass and the largest of any point. Design Δ = Cd Δe / Ie with Cd = ${n4(Cd)}, Ie = ${n4(Ie)}, ${edges ? 'largest of any point' : 'at the center of mass'}${lim > 0 ? `; allowable ${lim} h` : ''}.`, summary: `Largest drift ratio ${worst.toFixed(5)}${lim > 0 ? (driftOk ? ' (OK)' : ' (not OK)') : ''}` };
    const g = s.rows[ratio.indexOf(worst)], tMax = s.rows.filter(x => Number.isFinite(x.theta)).reduce((a: typeof g | null, x) => (!a || x.theta > a.theta ? x : a), null);
    if (lim > 0) {
      const e = edges ? Math.max(g.driftMax, Math.abs(g.drift)) : Math.abs(g.drift);
      table.calc = { code: 'ASCE 7, Sections 12.8.6, 12.8.7 and 12.12', ok, ratio: Math.max(worst / lim, tMax ? tMax.theta / tMax.thetaMax : 0),
        given: [['Result', `${s.set}, direction ${dName}`], ['Factors', `$C_d$ = ${n4(Cd)}, $I_e$ = ${n4(Ie)}`], ['Drift taken', edges ? 'largest of any point' : 'at the center of mass']],
        steps: [{ ref: '12.12.1', title: `Story drift, governed by ${g.name}`, lines: [`$\\Delta = C_d \\Delta_e/I_e$ = ${n4(Cd)} × ${D(e)} ${u.dim.label} / ${n4(Ie)} = ${D(f * e)} ${u.dim.label}`, `$\\Delta_a$ = ${lim} × ${n4(g.h / u.len.f)} ${u.len.label} = ${D(lim * g.h)} ${u.dim.label}${risk > 0 ? '  (Table 12.12-1)' : ''}`, `$\\Delta/\\Delta_a$ = ${(worst / lim).toFixed(3)}  ${worst <= lim ? '≤ 1, OK' : '> 1, not OK'}`] },
          ...(tMax ? [{ ref: '12.8.7', title: `P-delta, largest θ at ${tMax.name}`, lines: [`$\\theta = P_x \\Delta I_e/(V_x h_{sx} C_d)$ = ${n4(tMax.P / u.force.f)} × ${D(Math.abs(tMax.drift))} / (${n4(Math.abs(tMax.V) / u.force.f)} × ${n4(tMax.h / u.dim.f)}) = ${tMax.theta.toFixed(4)}, where $\\Delta I_e/C_d$ is the elastic drift at the center of mass`, `$\\theta_{max} = 0.5/(\\beta C_d)$ ≤ 0.25 = ${n4(tMax.thetaMax)}; ${tMax.theta <= 0.1 ? 'θ ≤ 0.10: P-delta effects need not be considered' : 'θ > 0.10: P-delta effects must be included'}`] }] : [])],
        note: 'For seismic design categories D to F, moment frames have the allowable drift divided by the redundancy factor (12.12.1.1); give it in Allowable. Building separation and deformation compatibility are not checked.' };
    }
    return [ratio, s.rows.map(x => x.z / u.len.f), s.rows.map(x => x.disp / u.dim.f), s.rows.map(x => x.drift / u.dim.f), s.rows.map(x => x.V / u.force.f), s.rows.map(x => x.M / u.moment.f), s.rows.map(x => x.K / u.spring.f), s.rows.map(x => (Number.isFinite(x.theta) ? x.theta : 0)), s.rows.map(x => (Number.isFinite(x.torsion) ? asce.torsionAmplification(x.torsion) : 1)), lim > 0 ? worst / lim : 0, ok, table];
  }, { widget: 'chart', width: 260, noPreview: true, example: 'Response Spectrum -> Story Results with Cd = 5.5 and Allowable = 0.02 -> Panel' });
