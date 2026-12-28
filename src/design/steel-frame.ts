/**
 * Design of all steel members of a model by AISC 360 (aisc360.ts): every physical member, at every station, in every load
 * combination of a result; and, on request, the lightest passing shape for each group of members with the same ID, with a
 * new analysis after each change.
 */
import type { FEModel } from '../fe/model';
import type { CaseResult, FEResult } from '../fe/system';
import { solveSecondOrder, solveStatic } from '../fe/analysis';
import { modelMass, memberForces } from '../fe/post';
import { physicalMembers, PhysicalMember, stations, Station, forcesAt, cbFactor } from './physical';
import { SteelShape, shapeOf, sectionOf, findShape, angleGeometry } from './shapes';
import { check, Demand, Edition, MemberCheck, MemberData, Method, Strength } from './aisc360';
import { solveDirect } from './direct';

/** Design settings for the members with some IDs. Lengths in m, or factors of the member length. */
export interface SteelSettings {
  ids: string[] | null; factors: boolean;
  Lb?: number; Lcx?: number; Lcy?: number; Lcz?: number;
  /** Points braced against lateral movement and twist, as fractions of the member length; `joints`: also where other elements are connected. */
  braces: number[]; joints: boolean;
  /** 0 = Cb from the moment diagram. */
  Cb: number;
  /** Pa; 0 = the strength of the material (Fy), no rupture check (Fu). */
  Fy: number; Fu: number; /** Effective net area over gross area, for tension rupture. */ ae: number;
  angle: NonNullable<MemberData['angle']>; connectors: number;
  /** Names of candidate shapes for these members (instead of the common list). */
  shapes: string[];
}
export const DEFAULT_SETTINGS: SteelSettings = { ids: null, factors: true, braces: [], joints: false, Cb: 0, Fy: 0, Fu: 0, ae: 0, angle: 'none', connectors: 2, shapes: [] };
export interface SteelOptions { method: Method; edition: Edition; settings: SteelSettings[]; stations?: number; /** Candidate shapes for the selection; empty = check only. */ candidates?: string[]; target?: number; maxIter?: number }
/** Everything needed to repeat the governing check of a member (kips and inches), and where it is. */
export interface SteelRow {
  id: string; no: number; els: number[]; length: number; shape: string; ratio: number; ok: boolean; governs: string; equation: string; combo: string; x: number;
  data: MemberData; demand: Demand; covered: boolean; notes: string[]; joints: number;
}
export interface SteelDesign { k: 'steel-design'; rows: SteelRow[]; /** Line elements without an AISC shape, by ID. */ skipped: string[]; util: number[]; messages: string[]; model: FEModel; result: FEResult; log: string[]; mass: number; converged: boolean }

const IN = 0.0254, KIP = 4448.2216152605, KSI = KIP / IN ** 2, KIPIN = KIP * IN;
/** The settings of an ID: the last entry that names it, else the last one for all members. */
export const settingsOf = (list: SteelSettings[], id: string): SteelSettings => [...list].reverse().find(s => s.ids?.includes(id)) ?? [...list].reverse().find(s => !s.ids?.length) ?? DEFAULT_SETTINGS;

/** Load cases to design for: the combinations when the model has them, else all cases. */
export function designCases(r: FEResult): CaseResult[] {
  if (!['static', 'second-order', 'nonlinear'].includes(r.kind)) throw new Error(`Design needs the member forces of a static, second-order, direct or nonlinear analysis; this is a ${r.kind} result${r.kind === 'spectrum' ? ' (its values are unsigned envelopes, so compression cannot be told from tension)' : ''}.`);
  const nc = r.model.combos.length, list = nc && r.cases.length === r.model.cases.length + nc ? r.cases.slice(r.model.cases.length) : r.cases;
  if (!list.length) throw new Error('This result has no load cases.');
  return list;
}
interface Segment { a: number; b: number; Lb: number }
interface Plan { s: SteelSettings; segs: Segment[]; data: MemberData; autoCb: boolean; notes: string[] }
const demandOf = (f: number[]): Demand => ({ P: f[0] / KIP, Mx: f[4] / KIPIN, My: f[5] / KIPIN, Vx: f[1] / KIP, Vy: f[2] / KIP, T: f[3] / KIPIN });

/** Unbraced segments, effective lengths and material of a member. */
function planOf(m: FEModel, p: PhysicalMember, s: SteelSettings, opt: SteelOptions): Plan {
  const { L } = p, alone = p.run <= L * (1 + 1e-6), given = s.braces.length > 0 || s.joints, notes: string[] = [], len = (x: number | undefined, d: number) => (x === undefined ? d : s.factors ? x * L : x), eps = 1e-6 * L;
  const cuts = [...new Set([0, ...s.braces.map(b => b * L), ...(s.joints ? p.joints : []), L])].filter(x => x >= -eps && x <= L + eps).sort((a, b) => a - b).filter((x, i, q) => i === 0 || x - q[i - 1] > eps);
  let segs: Segment[] = cuts.slice(1).map((b, i) => ({ a: cuts[i], b, Lb: b - cuts[i] })); const longest = Math.max(...segs.map(q => q.Lb)); let autoCb = s.Cb === 0;
  if (s.Lb !== undefined) {
    const Lb = len(s.Lb, L), n = L / Math.max(Lb, 1e-12);
    if (segs.length > 1) segs = segs.map(q => ({ ...q, Lb }));                                         // brace points place the segments, Lb gives their length
    else if (Lb < L - eps && Lb > 0 && Math.abs(n - Math.round(n)) < 1e-3) { const k = Math.round(n); segs = Array.from({ length: k }, (_, i) => ({ a: L * i / k, b: L * (i + 1) / k, Lb })); }
    else { segs = [{ a: 0, b: L, Lb }]; if (Lb > 0 && Lb < L - eps && autoCb) { autoCb = false; notes.push(`Lb is not the member length divided by a whole number, so the places of the braces are not known and Cb = 1 is used. Give the brace positions to get Cb from the moments.`); } }
  }
  // The next piece of the line does not brace the end of this one: without settings, the length is that of the whole line, whose moment diagram is not known here.
  if (!alone && !given && s.Lb === undefined) { segs = [{ a: 0, b: L, Lb: p.run }]; autoCb = false; }
  const fy = s.Fy > 0 ? s.Fy : m.materials[p.mat].fy;
  if (!(fy > 0)) throw new Error(`Members "${p.id}" have no yield stress. Give their material a strength, or set Fy in Steel Member Settings.`);
  const Lcy = len(s.Lcy, given ? longest : p.run), data: MemberData = { Fy: fy / KSI, method: opt.method, edition: opt.edition, Lcx: len(s.Lcx, p.run) / IN, Lcy: Lcy / IN, Lcz: len(s.Lcz, Lcy) / IN, Lb: 0, Cb: s.Cb > 0 ? s.Cb : 1, angle: s.angle, connectors: s.connectors, Lv: L / IN, ...(s.Fu > 0 && s.ae > 0 ? { Fu: s.Fu / KSI } : {}) };
  return { s, segs, data, autoCb, notes };
}
const withArea = (d: MemberData, s: SteelSettings, A: number): MemberData => (s.Fu > 0 && s.ae > 0 ? { ...d, Ae: s.ae * A } : d);
/** Strengths that depend on the unbraced segment and its moments are kept apart from those of the whole member. */
const layered = (base: Map<string, Strength>, tag: string): Map<string, Strength> => { const key = (k: string) => (/^(C|T|vx|vy|tor)$/.test(k) ? k : `${tag}|${k}`); return { get: (k: string) => base.get(key(k)), set: (k: string, v: Strength) => base.set(key(k), v) } as unknown as Map<string, Strength>; };

interface Worst { r: MemberCheck; x: number; combo: string; data: MemberData; demand: Demand }
/** The governing check of one member for one shape. With `stop`, returns as soon as a ratio above it is found (or the shape is not covered). */
function governing(m: FEModel, p: PhysicalMember, s: SteelShape, plan: Plan, cases: CaseResult[], sts: Station[][], stop = Infinity): Worst {
  const base = new Map<string, Strength>(), data0 = withArea(plan.data, plan.s, s.A), g = s.kind === 'L' ? angleGeometry(s) : null, notes = new Set<string>();
  // The moment that lateral-torsional buckling belongs to: about x, or about the major principal axis of an angle.
  const M = (f: number[]) => (g ? f[4] * g.wy - f[5] * g.wz : f[4]);
  let best: Worst | null = null;
  for (let c = 0; c < cases.length; c++) {
    const list = sts[c], info = plan.segs.map((q, i) => {
      const inside = list.filter(t => t.x >= q.a - 1e-9 * p.L && t.x <= q.b + 1e-9 * p.L).map(t => M(t.f)), peak = Math.max(...inside.map(Math.abs)), at = (r: number, after = false) => M(forcesAt(m, cases[c], p, q.a + r * (q.b - q.a), after));
      const tip = (i === 0 && p.free[0]) || (i === plan.segs.length - 1 && p.free[1]);      // cantilever with an unbraced tip: Cb = 1 (F1)
      const Cb = plan.autoCb ? (tip || !(peak > 0) ? 1 : Math.max(1, cbFactor(peak, at(0.25), at(0.5), at(0.75)))) : plan.data.Cb!;
      const lo = Math.min(...inside), hi = Math.max(...inside), small = 1e-6 * peak;
      return { Cb, neg: lo < -small, pos: hi > small };
    });
    for (const t of list) {
      const dem = demandOf(t.f);
      // A station at a brace belongs to the segments on both sides.
      plan.segs.forEach((q, i) => {
        if (t.x < q.a - 1e-9 * p.L || t.x > q.b + 1e-9 * p.L) return;
        const { Cb, neg, pos } = info[i], data: MemberData = { ...data0, Lb: q.Lb / IN, Cb, reversed: s.kind === 'L' ? pos : neg };
        const r = check(s, data, dem, { cache: layered(base, `${c}|${i}`) }); r.notes.forEach(n => notes.add(n));
        if (!best || r.ratio > best.r.ratio || (!r.covered && best.r.covered)) best = { r, x: t.x, combo: cases[c].name, data, demand: dem };
      });
      if (best && (best as Worst).r.ratio > stop) return best;
    }
  }
  best!.r.notes = [...notes];
  return best!;
}
const row = (p: PhysicalMember, s: SteelShape, w: Worst, plan: Plan): SteelRow => ({ id: p.id, no: p.no, els: p.els.map(q => q.e), length: p.L, shape: s.name, ratio: w.r.ratio, ok: w.r.ok, governs: w.r.governs, equation: w.r.equation, combo: w.combo, x: w.x, data: w.data, demand: w.demand, covered: w.r.covered, notes: [...w.r.notes, ...plan.notes], joints: p.joints.length });

/** Checks every steel member of a result. */
export function checkSteel(result: FEResult, opt: SteelOptions, cancelled: () => boolean = () => false): Pick<SteelDesign, 'rows' | 'skipped' | 'util' | 'messages'> {
  const m = result.model, cases = designCases(result), long = new Map<string, number>(), past = new Set<string>(); let single = false; const rows: SteelRow[] = [], skipped = new Set<string>(), util = new Array<number>(m.beams.length).fill(0), messages: string[] = [];
  for (const p of physicalMembers(m)) {
    if (cancelled()) throw new Error('Cancelled');
    const s = shapeOf(m.sections[p.sec]); if (!s || p.type === 'cable') { skipped.add(p.id); continue; }
    const plan = planOf(m, p, settingsOf(opt.settings, p.id), opt), w = governing(m, p, s, plan, cases, cases.map(c => stations(m, c, p, opt.stations ?? 20)));
    const set = settingsOf(opt.settings, p.id), own = set.braces.length > 0 || set.joints || (set.Lb !== undefined && set.Lcy !== undefined);
    if (!own && p.run > p.L * (1 + 1e-6)) long.set(p.id, Math.max(p.run, long.get(p.id) ?? 0)); if (!own && p.past) past.add(p.id); if (p.type === 'beam' && w.demand.P < 0) single = true;
    rows.push(row(p, s, w, plan)); for (const q of p.els) util[q.e] = w.r.ratio;
  }
  // Second-order analyses keep tension-only and compression-only members in both directions. Once one of them carries the wrong sign, the forces of the bracing are not right: half of the tension of an X brace is missing, for example.
  const oneWay = result.kind !== 'second-order' ? [] : m.beams.flatMap((b, e) => { const s = b.type === 'compression' ? -1 : b.type === 'tension' || b.type === 'cable' ? 1 : 0; return s && cases.some(c => s * memberForces(m, c, e, 0)[0] < -1e-6 * m.materials[b.mat].fy * m.sections[b.sec].A) ? [b.id] : []; });
  if (oneWay.length) {
    for (const r of rows) if (m.beams[r.els[0]].type !== 'beam' && m.beams[r.els[0]].type !== 'truss') { r.ok = false; r.covered = false; r.notes.push('The second-order analysis let one-way members act in both directions, so the force in this member is not right.'); }
    messages.push(`${[...new Set(oneWay)].join(', ')}: tension-only, compression-only or cable members that carry the opposite force, because second-order analyses treat them as ordinary bars. The forces in the bracing, and in the members it is connected to, are not right for design. Take out the slack member and use one model per load direction, or use Linear Static, which leaves out slack members.`);
  }
  if (!rows.length) throw new Error('No member of this model has an AISC shape. Make the sections with AISC Shape or Built-up I Section: the checks need the dimensions of the shape, not only its area and inertia.');
  if (skipped.size) messages.push(`Not checked, because their sections are not AISC shapes: ${[...skipped].join(', ')}.`);
  const open = rows.filter(r => r.joints && !settingsOf(opt.settings, r.id).braces.length && !settingsOf(opt.settings, r.id).joints && settingsOf(opt.settings, r.id).Lb === undefined && settingsOf(opt.settings, r.id).Lcy === undefined);
  if (open.length) messages.push(`${[...new Set(open.map(r => r.id))].join(', ')}: other members are connected along these members, but the unbraced length is the full member length. If those joints brace them, turn on Joints or give the brace positions in Steel Member Settings.`);
  if (long.size) messages.push(`${[...long].map(([id, x]) => `${id} (${x.toFixed(2)} m)`).join(', ')}: these members run on into the next one at a joint where nothing else is connected. That joint does not brace them, so the unbraced and effective lengths are those of the whole line, with Cb = 1. Give other lengths or brace points in Steel Member Settings where they apply, for example for arches.`);
  if (past.size) messages.push(`${[...past].join(', ')}: drawn as separate members from joint to joint along one line. Each joint with other members counts as a brace against lateral movement, sidesway and twist. Where it is not one, give the lengths in Steel Member Settings, or draw the line as one member.`);
  if (result.kind === 'second-order' && opt.method === 'ASD' && !result.direct) messages.push('For ASD, a second-order analysis must run under 1.6 times the ASD combinations and its results be divided by 1.6 (Section C2.1). The Direct Analysis component does this; the Second-Order Analysis component does not.');
  if (result.direct && result.direct.method !== opt.method) messages.push(`The direct analysis was made for ${result.direct.method}, but this check is for ${opt.method}. Use the same method in both.`);
  if (result.kind === 'static' && single) messages.push('The forces are from a linear analysis, without second-order effects, and the effective length factor is 1. Chapter C requires second-order effects: use Direct Analysis (or Second-Order Analysis) for members with compression. K = 1 is not safe for columns of unbraced frames and cantilevers in a linear analysis.');
  const uncovered = rows.filter(r => !r.covered); if (uncovered.length) messages.push(`Not covered by the checks (counted as not OK): ${[...new Set(uncovered.map(r => `${r.id} (${r.shape})`))].join(', ')}. The reasons are in the notes of the table.`);
  return { rows, skipped: [...skipped], util, messages };
}
/** Runs the analysis that a result came from again, for a changed model. */
export function reanalyze(like: FEResult, m: FEModel, cancelled?: () => boolean): FEResult { return like.direct ? solveDirect(m, { method: like.direct.method, tau: like.direct.tau }, cancelled) : like.kind === 'second-order' ? solveSecondOrder(m, { kind: 'second-order' }, cancelled) : solveStatic(m, cancelled); }

/**
 * Steel design of a result. With candidate shapes, each group of members with the same ID gets the lightest candidate whose
 * governing ratio is at most `target`, and the analysis runs again, until no group changes. After five passes a group can only
 * become heavier, so that the search cannot go back and forth forever.
 */
export function steelDesign(result: FEResult, opt: SteelOptions, cancelled: () => boolean = () => false): SteelDesign {
  // The model of a direct analysis carries 0.8 E and 0.8 G; the model handed on has the full stiffness again.
  const full = (m: FEModel): FEModel => (result.direct ? { ...m, materials: m.materials.map(x => ({ ...x, E: x.E / 0.8, G: x.G / 0.8 })) } : m); let base = full(result.model);
  const lists = [opt.candidates ?? [], ...opt.settings.map(s => s.shapes)], shapes = new Map<string, SteelShape>();
  for (const n of lists.flat()) { const s = findShape(n); if (!s) throw new Error(`"${n}" is not a shape of the AISC tables. Use names such as W12x26, HSS6x6x1/4 or L4x4x1/4.`); shapes.set(n, s); }
  const log: string[] = [], target = opt.target ?? 1, maxIter = opt.maxIter ?? 12; let r = result, converged = true;
  if (shapes.size) {
    if (r.kind === 'nonlinear') throw new Error('The selection of shapes repeats a static, second-order or direct analysis. Connect one of these results.');
    let m: FEModel = { ...base }; converged = false;
    for (let it = 1; it <= maxIter; it++) {
      if (cancelled()) throw new Error('Cancelled');
      const cases = designCases(r), groups = new Map<string, PhysicalMember[]>(); for (const p of physicalMembers(m)) if (shapeOf(m.sections[p.sec]) && p.type !== 'cable') groups.set(p.id, [...(groups.get(p.id) ?? []), p]);
      const change = new Map<string, SteelShape>(); let failed = 0;
      for (const [id, ps] of groups) {
        const set = settingsOf(opt.settings, id), names = set.shapes.length ? set.shapes : opt.candidates ?? []; if (!names.length) continue;
        const now = shapeOf(m.sections[ps[0].sec])!, list = names.map(n => shapes.get(n)!).sort((a, b) => a.W - b.W || a.A - b.A), sts = ps.map(p => cases.map(c => stations(r.model, c, p, opt.stations ?? 20)));
        const plans = ps.map(p => planOf(m, p, set, opt)), ratio = (s: SteelShape, stop: number) => { let u = 0; for (let i = 0; i < ps.length; i++) { const w = governing(r.model, ps[i], s, plans[i], cases, sts[i], stop); u = Math.max(u, w.r.covered ? w.r.ratio : Infinity); if (u > stop) break; } return u; };
        let pick = list.find(s => ratio(s, target + 1e-9) <= target + 1e-9);
        if (!pick) { failed++; let u = Infinity; for (const s of list) { const q = ratio(s, u); if (q < u) { u = q; pick = s; } } pick ??= list[list.length - 1]; }
        if (it > 5 && pick.W < now.W && list.some(s => s.name === now.name)) pick = now;
        if (pick.name !== now.name || ps.some(p => p.sec !== ps[0].sec)) change.set(id, pick);
      }
      log.push(`Pass ${it}: ${change.size ? [...change].map(([id, s]) => `${id} → ${s.name}`).join(', ') : 'no change'}${failed ? `; no candidate passes in ${failed} group${failed === 1 ? '' : 's'}` : ''}`);
      if (!change.size) { converged = true; break; }
      const sections = [...m.sections], index = new Map([...change].map(([id, s]) => { sections.push(sectionOf(s)); return [id, sections.length - 1] as const; }));
      m = { ...m, sections, beams: m.beams.map(b => (index.has(b.id) && shapeOf(m.sections[b.sec]) ? { ...b, sec: index.get(b.id)! } : b)) };
      r = reanalyze(result, m, cancelled); base = m;
    }
    if (!converged) log.push(`Stopped after ${maxIter} passes without settling.`);
  }
  const c = checkSteel(r, opt, cancelled), model = base, design = { title: `AISC ${opt.edition}, ${opt.method}: demand / capacity`, util: c.util };
  return { k: 'steel-design', ...c, model, result: { ...r, design }, log, mass: modelMass(model), converged };
}
