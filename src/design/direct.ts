/**
 * Direct analysis method of design (AISC 360-22 and 360-16, Chapter C): a second-order analysis with 0.8 of the
 * stiffness (C2.3) and τb on the flexural stiffness of members with a high axial force. The effective length factor of the
 * members is then 1 (C3). Notional loads (C2.2b) are ordinary loads in the model; `notionalLoads` makes them.
 * Torsional and lateral-torsional buckling are not part of the frame analysis (localGeometric in fe/beam.ts); they belong to
 * the member strengths (E4, F2).
 * For ASD the analysis runs under 1.6 times the combinations and the results are divided by 1.6 (C2.1(d)).
 */
import { refusePartial } from '../fe/system';
import type { FEModel, LoadPart } from '../fe/model';
import type { CaseResult, FEResult } from '../fe/system';
import { solveSecondOrder, solveStatic } from '../fe/analysis';
import { memberForces, kinOf } from '../fe/post';
import { V3, v, mul, unit, len } from '../geom/vec';
import { shapeOf } from './shapes';
import { effectiveArea } from './aisc360';

export interface DirectOptions { method: 'LRFD' | 'ASD'; tau: boolean }
export interface DirectInfo extends DirectOptions { /** τb of the members below 1, in the load set with the smallest value. */ tau1: { e: number; tau: number; set: string }[]; /** Largest ratio of second-order to first-order displacement of a node perpendicular to gravity, by load set. */ drift: { set: string; ratio: number }[] }
const KSI = 6894757.2931783;
/** τb of Equation C2-2 for the ratio αPr/Pns. */
export const tauB = (q: number): number => (q <= 0.5 ? 1 : Math.max(0, 4 * q * (1 - q)));
/** Cross-section compressive strength Pns [N]: Fy Ag, or Fy Ae with slender elements (E7 at the stress Fy). */
export function crossSectionStrength(m: FEModel, e: number): number {
  const b = m.beams[e], sec = m.sections[b.sec], fy = m.materials[b.mat].fy, s = shapeOf(sec);
  return s ? fy * effectiveArea(s, { Fy: fy / KSI, Lcx: 0, Lcy: 0, Lb: 0 }, fy / KSI).Ae * 6.4516e-4 : fy * sec.A;
}
/** The model with 0.8 E and 0.8 G, τb on the flexural stiffness, and factored loads. */
function reduced(m: FEModel, tau: Float64Array | null, alpha: number): FEModel {
  const out: FEModel = { ...m, materials: m.materials.map(x => ({ ...x, E: 0.8 * x.E, G: 0.8 * x.G })) };
  if (alpha !== 1) out.combos = m.combos.map(c => ({ name: c.name, factors: c.factors.map(f => alpha * f) }));
  if (tau) { out.sections = [...m.sections]; out.beams = m.beams.map((b, e) => { if (tau[e] === 1) return b; const s = m.sections[b.sec]; out.sections.push({ ...s, Iy: s.Iy * tau[e], Iz: s.Iz * tau[e], ...(s.Iyz ? { Iyz: s.Iyz * tau[e] } : {}) }); return { ...b, sec: out.sections.length - 1 }; }); }
  return out;
}
const scaled = (c: CaseResult, f: number): CaseResult => { if (f === 1) return c; const k = (a: Float64Array) => a.map(x => x * f), q = c.equilibrium; return { ...c, u: k(c.u), reactions: k(c.reactions), beamQ: k(c.beamQ), beamD: k(c.beamD), beamW: k(c.beamW), shellS: k(c.shellS), ...(c.springF ? { springF: k(c.springF) } : {}), ...(c.axial ? { axial: c.axial } : {}), ...(c.fine ? { fine: { ...c.fine, c: scaled(c.fine.c, f) } } : {}), equilibrium: { ...q, applied: q.applied.map(x => x * f), reactions: q.reactions.map(x => x * f), error: q.error * f, maxResidual: q.maxResidual * f } }; };

export function solveDirect(model: FEModel, opt: DirectOptions, cancelled?: () => boolean): FEResult {
  if (!model.combos.length) {
    // Without combinations each load case is taken as a combination of its own.
    model = { ...model, combos: model.cases.map((name, i) => ({ name, factors: model.cases.map((_, j) => (i === j ? 1 : 0)) })) };
  }
  const alpha = opt.method === 'ASD' ? 1.6 : 1, base = reduced(model, null, alpha), nb = model.beams.length;
  const whole = (r: FEResult): FEResult => { refusePartial(r); return r; };
  const first = whole(solveSecondOrder(base, { kind: 'second-order' }, cancelled)), cases = [...first.cases], messages = [...first.messages], tau1: DirectInfo['tau1'] = [], low = new Map<number, { tau: number; set: string }>();
  if (opt.tau) {
    const Pns = Float64Array.from({ length: nb }, (_, e) => crossSectionStrength(model, e));
    // The stiffness depends on the load set, so a set with αPr > 0.5 Pns somewhere is solved again on its own, until τb settles.
    model.combos.forEach((cb, i) => {
      const taus = (c: CaseResult) => Float64Array.from({ length: nb }, (_, e) => { if (model.beams[e].type !== 'beam') return 1; const L = kinOf(base, e).L, N = Math.min(memberForces(base, c, e, 0)[0], memberForces(base, c, e, L)[0]); return tauB(Math.max(0, -N) / Pns[e]); });
      let t = taus(cases[i]); if (t.every(x => x === 1)) return;
      for (let it = 0; ; it++) {
        const full = t.findIndex(x => x <= 0.01); if (full >= 0) throw new Error(`Combination "${cb.name}": the axial force in member "${model.beams[full].id}" reaches its cross-section strength Fy·A, so no stiffness is left for the direct analysis (τb = 0). Use a larger section.`);
        cases[i] = whole(solveSecondOrder(reduced(model, t, alpha), { kind: 'second-order', loadSet: cb.name }, cancelled)).cases[0];
        const u = taus(cases[i]), d = Math.max(...u.map((x, e) => Math.abs(x - t[e]))); t = u;
        if (d < 1e-6) break;
        if (it >= 20) { messages.push(`Combination "${cb.name}": τb did not settle in 20 passes (change ${d.toExponential(1)}).`); break; }
      }
      t.forEach((x, e) => { if (x < 1 && x < (low.get(e)?.tau ?? 1)) low.set(e, { tau: x, set: cb.name }); });
    });
    for (const [e, q] of low) tau1.push({ e, ...q });
  }
  // First-order displacements with the same reduced stiffness, for the ratio of Section C2.2b(d).
  const linear = solveStatic(base, cancelled).cases.slice(base.cases.length), drift = cases.map((c, i) => {
    let ref = 0, r = 1; const h = (q: CaseResult, n: number) => Math.hypot(q.u[6 * n], q.u[6 * n + 1]), nn = c.u.length / 6; for (let n = 0; n < nn; n++) ref = Math.max(ref, h(linear[i], n));
    for (let n = 0; n < nn; n++) if (h(linear[i], n) > 0.1 * ref && ref > 0) r = Math.max(r, h(c, n) / h(linear[i], n));
    return { set: c.name, ratio: r };
  });
  const top = Math.max(1, ...drift.map(d => d.ratio)); if (top > 1.7 && drift.some(d => !d.set.includes(' + N'))) messages.push(`The second-order displacements are ${top.toFixed(2)} times the first-order ones. Above 1.7 the notional loads belong in every combination, also in those with lateral loads (Section C2.2b): turn on Always in Notional Loads.`);
  // The result carries the reduced materials (the deflections belong to them) and the original sections and combinations.
  const res: FEResult = { ...first, model: { ...base, combos: model.combos }, cases: cases.map(c => scaled(c, 1 / alpha)), messages };
  res.notes = [...first.notes, `Direct analysis method (AISC 360, Chapter C), ${opt.method}: stiffness × 0.8${opt.tau ? `, τb${tau1.length ? ` down to ${Math.min(...tau1.map(x => x.tau)).toFixed(3)}` : ' = 1 for all members'}` : ', τb not applied'}${alpha !== 1 ? '; analyzed under 1.6 times the ASD combinations, results divided by 1.6' : ''}. Displacements belong to the reduced stiffness and are not for serviceability checks.`];
  res.direct = { ...opt, tau1, drift };
  res.summary = `direct analysis (${opt.method}): ${res.cases.length} combination${res.cases.length === 1 ? '' : 's'}, largest second-order to first-order displacement ratio ${Math.max(1, ...drift.map(d => d.ratio)).toFixed(3)}`;
  return res;
}

// ---- notional loads -------------------------------------------------------------------------------------------------
const NAMES: [string, V3][] = [['+X', v(1, 0, 0)], ['−X', v(-1, 0, 0)], ['+Y', v(0, 1, 0)], ['−Y', v(0, -1, 0)]];
/**
 * The lateral load that goes with a gravity load: `ratio` times its downward part, in the direction `d`. Loads per projected
 * length or area become loads per true length or area: the same for horizontal members and floors, a little more for inclined ones.
 */
function lateral(l: LoadPart, d: V3, ratio: number, lc: string): LoadPart | null {
  const t = (w: V3) => mul(d, -w.z * ratio), s = `Notional load, ${ratio} × gravity load of ${l.lc}, in ${lc}`;
  switch (l.kind) {
    case 'point': return l.f.z === 0 ? null : { ...l, lc, f: t(l.f), m: v(), summary: s };
    case 'gravity': return l.dir.z === 0 ? null : { ...l, lc, dir: t(l.dir), summary: s };
    case 'line': if (l.sys === 'local' || (l.w1.z === 0 && l.w2.z === 0)) return null; return { ...l, lc, sys: 'global', w1: t(l.w1), w2: t(l.w2), summary: s };
    // Pressure p along the unit vector of `dir`: the same area with the vertical part of the pressure turned sideways.
    case 'pressure': { if (!l.dir || !(len(l.dir) > 0)) return null; const z = unit(l.dir).z; return z === 0 ? null : { ...l, lc, p: -l.p * z * ratio, dir: d, projected: false, summary: s }; }
    default: return null;
  }
}
export interface NotionalOptions { ratio: number; axes: 'x' | 'y' | 'both'; /** Also add them to combinations with lateral loads. */ always: boolean }
/**
 * Notional loads of Section C2.2b: 0.002 times the gravity loads, where the gravity loads act. Each load case with gravity
 * loads gets a lateral companion case per direction, and every gravity combination is replaced by one combination per
 * direction with the same factors, so that Ni = 0.002 Yi holds in each of them.
 */
export function notionalLoads(loads: LoadPart[], o: NotionalOptions): { loads: LoadPart[]; info: string[] } {
  const dirs = NAMES.filter(([n]) => o.axes === 'both' || n.endsWith(o.axes.toUpperCase())), combos = loads.filter(l => l.kind === 'combo') as Extract<LoadPart, { kind: 'combo' }>[], plain = loads.filter(l => l.kind !== 'combo'), out: LoadPart[] = [...plain], has = new Set<string>(), skipped = new Set<string>();
  // A combination without gravity-only cases is left as it is, unless `always`.
  const sideways = (l: LoadPart) => (l.kind === 'point' ? Math.hypot(l.f.x, l.f.y) > 0 : l.kind === 'line' ? l.sys !== 'local' && Math.hypot(l.w1.x, l.w1.y, l.w2.x, l.w2.y) > 0 : l.kind === 'gravity' ? Math.hypot(l.dir.x, l.dir.y) > 0 : l.kind === 'pressure' ? !!l.dir && Math.hypot(l.dir.x, l.dir.y) > 1e-9 * len(l.dir) : false), side = new Set(plain.filter(sideways).map(l => l.lc));
  for (const l of plain) {
    if ((l.kind === 'line' && l.sys === 'local') || (l.kind === 'pressure' && !l.dir)) { skipped.add(l.lc); continue; }
    for (const [n, d] of dirs) { const q = lateral(l, d, o.ratio, `N${n}(${l.lc})`); if (q) { out.push(q); has.add(l.lc); } }
  }
  if (!has.size) throw new Error('No gravity loads found (loads with a downward part), so there are no notional loads to make. Connect the point, line, area and self-weight loads of the model.');
  const base = combos.length ? combos.map(c => ({ name: c.lc, factors: c.factors })) : [...new Set(plain.filter(l => l.kind !== 'mass').map(l => l.lc))].map(name => ({ name, factors: { [name]: 1 } as Record<string, number> }));
  let made = 0, kept = 0;
  for (const c of base) {
    const lat = Object.entries(c.factors).some(([k, f]) => f !== 0 && side.has(k)), grav = Object.entries(c.factors).filter(([k, f]) => f !== 0 && has.has(k));
    if ((lat && !o.always) || !grav.length) { out.push({ k: 'load', kind: 'combo', lc: c.name, factors: c.factors, summary: `Combination ${c.name}` }); kept++; continue; }
    for (const [n] of dirs) { made++; out.push({ k: 'load', kind: 'combo', lc: `${c.name} + N${n}`, factors: { ...c.factors, ...Object.fromEntries(grav.map(([k, f]) => [`N${n}(${k})`, f])) }, summary: `Combination ${c.name} with notional loads in ${n}` }); }
  }
  const info = [`Notional loads of ${o.ratio} times the gravity loads of ${[...has].join(', ')}`, `${made} combination${made === 1 ? '' : 's'} with notional loads${kept ? `, ${kept} left without them (they have lateral loads)` : ''}`];
  if (skipped.size) info.push(`Loads in member axes or normal to a surface in ${[...skipped].join(', ')} were left out: their vertical part is not known here.`);
  return { loads: out, info };
}
