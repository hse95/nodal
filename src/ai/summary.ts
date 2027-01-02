/**
 * What the assistant is told about results: short, with units, and complete enough to answer from. Every number is
 * read from the solver's output; nothing is computed here except extremes over cases, members and stations.
 */
import type { TableValue } from '../core/types';
import { formatValue } from '../core/graph';
import { unitSystem } from '../fe/units';
import { beamEnds, nodeCount, nodeXYZ } from '../fe/model';
import * as post from '../fe/post';
import { solidNodalValues } from '../fe/solid';
import type { CaseResult, FEResult } from '../fe/system';

type Obj = Record<string, unknown>;
const g = (x: number): number => (Number.isFinite(x) ? parseFloat(x.toPrecision(5)) : x);
/** Rounding noise next to the size of the other values is zero. */
const clean = (x: number, size: number): number => (Math.abs(x) <= 1e-5 * size ? 0 : x);
const RESEARCH = 'Nonlinear results depend on modeling choices: for research and teaching, not a code evaluation.';

export const isTable = (x: any): x is TableValue => !!x && typeof x === 'object' && x.k === 'table' && Array.isArray(x.rows);
const cell = (s: unknown): string => { const t = String(s ?? ''); return t.length > 160 ? t.slice(0, 157) + '…' : t; };
/** A table: all rows of a short one, the first rows of a sorted one (members by their ratio), evenly spaced rows of a long curve. */
export function compactTable(t: TableValue, max = 12): Obj {
  const n = t.rows.length, sorted = !!(t as { design?: boolean }).design, step = n > 24 && !sorted ? Math.ceil((n - 1) / 10) : 1;
  const rows = n <= (sorted ? max : Math.max(max, 24)) ? t.rows : step > 1 ? t.rows.filter((_, i) => i % step === 0 || i === n - 1) : t.rows.slice(0, max);
  return { title: t.title, head: t.head, ...(step > 1 ? { every_nth_row: step } : {}), rows: rows.map(r => r.map(cell)), more_rows: sorted && n > max ? n - max : undefined };
}
/** One value, a short list as it is, or a long list by its size, its extremes and evenly spaced samples. */
export function compactValues(items: unknown[], samples = true): unknown {
  const size = items.reduce((m: number, x) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(m, Math.abs(x)) : m), 0);
  const one = (x: unknown) => (typeof x === 'number' ? g(Math.abs(x) < 1e-12 * size ? 0 : x) : typeof x === 'boolean' ? x : cell(formatValue(x)));
  if (items.length === 1) return one(items[0]);
  if (items.length <= 24) return items.map(one);
  if (items.every(x => typeof x === 'number')) {
    const v = items as number[]; let lo = 0, hi = 0;
    v.forEach((x, i) => { if (x < v[lo]) lo = i; if (x > v[hi]) hi = i; });
    const step = Math.ceil((v.length - 1) / 10), sample: number[] = []; for (let i = 0; i < v.length; i += step) sample.push(one(v[i]) as number);
    return { count: v.length, min: g(v[lo]), min_index: lo, max: g(v[hi]), max_index: hi, ...(samples ? { [`every_${step}th`]: sample } : {}) };
  }
  return { count: items.length, first: items.slice(0, 5).map(one) };
}
/** The lines of an Info output that say something about the model: no solver statistics, no SI forces in a US project. */
export function usefulInfo(lines: string[], units: 'SI' | 'US'): string[] | undefined {
  const out = lines.filter(l => !/^(Non-zeros|Time:|Equilibrium |The WebAssembly|\d+ nodes?,|\d+ (time )?steps?,|\w+ result:|End:|Nonlinear results depend|Largest strain)/.test(l) && !(units === 'US' && /\d\s*(kN|mm|MPa|m)\b/.test(l))).slice(0, 6).map(cell);
  return out.length ? out : undefined;
}

const F = ['N', 'Vy', 'Vz', 'T', 'My', 'Mz'];
interface Extreme { v: number; c: number; e: number; x: number }
/** Largest and smallest force of the chosen members over the chosen cases, with where and in which case. */
function forces(r: FEResult, members: number[], cases: number[], units: 'SI' | 'US', named: boolean): Obj {
  const u = unitSystem(units), m = r.model, n = members.length * cases.length > 20000 ? 2 : 8;
  const lo: Extreme[] = F.map(() => ({ v: Infinity, c: 0, e: 0, x: 0 })), hi: Extreme[] = F.map(() => ({ v: -Infinity, c: 0, e: 0, x: 0 }));
  for (const c of cases) for (const e of members) {
    if (r.staged && r.staged.cases[c] && !on(r, c, e)) continue;
    const s = post.memberStations(m, r.cases[c], e, n);
    s.f.forEach((f, i) => f.forEach((v, k) => { if (v < lo[k].v) lo[k] = { v, c, e, x: s.x[i] }; if (v > hi[k].v) hi[k] = { v, c, e, x: s.x[i] }; }));
  }
  const size = [Math.max(...[0, 1, 2].map(k => Math.max(Math.abs(lo[k].v), Math.abs(hi[k].v)))), Math.max(...[3, 4, 5].map(k => Math.max(Math.abs(lo[k].v), Math.abs(hi[k].v))))];
  const out: Obj = {};
  F.forEach((name, k) => {
    const fac = k < 3 ? u.force.f : u.moment.f, a = clean(lo[k].v, size[k < 3 ? 0 : 1]), b = clean(hi[k].v, size[k < 3 ? 0 : 1]);
    // A force below a thousandth of the others of its kind is left out: it says nothing about the structure.
    if (!Number.isFinite(lo[k].v) || Math.max(Math.abs(a), Math.abs(b)) <= 1e-3 * size[k < 3 ? 0 : 1]) return;
    const more = (q: Extreme, what: string): Obj => ({ ...(k === 4 ? { [`${what}_at`]: where(r, q, u.len.f) } : {}), ...(named ? { [`${what}_case`]: r.cases[q.c].name } : {}) });
    out[name] = { min: g(a / fac), ...more(lo[k], 'min'), max: g(b / fac), ...more(hi[k], 'max'), unit: k < 3 ? u.force.label : u.moment.label };
  });
  return out;
}
const on = (r: FEResult, c: number, e: number): boolean => !!r.staged!.cases[c].beams[e];
const point = (p: { x: number; y: number; z: number }, f: number): string => [p.x, p.y, p.z].map(x => +(x / f).toFixed(3)).join(', ');
function where(r: FEResult, q: Extreme, f: number): string {
  const [a, b] = beamEnds(r.model, r.model.beams[q.e]), s = q.x / (post.kinOf(r.model, q.e).L || 1);
  return point({ x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s, z: a.z + (b.z - a.z) * s }, f);
}
/** Members grouped by their ID; more than six IDs are taken together. */
function groups(r: FEResult): [string, number[]][] {
  const by = new Map<string, number[]>();
  r.model.beams.forEach((b, e) => { const l = by.get(b.id); if (l) l.push(e); else by.set(b.id, [e]); });
  return by.size > 6 ? [['all members', r.model.beams.map((_, e) => e)]] : [...by];
}
function memberForces(r: FEResult, cases: number[], units: 'SI' | 'US', named: boolean): Obj {
  const list = groups(r);
  if (!list.length) return {};
  if (list.length === 1) return { member_forces: forces(r, list[0][1], cases, units, named) };
  return { member_forces_by_id: Object.fromEntries(list.map(([id, l]) => [id, forces(r, l, cases, units, named)])) };
}
function displacement(r: FEResult, cases: number[], units: 'SI' | 'US', named: boolean): Obj {
  const u = unitSystem(units); let best = { value: -1, node: 0 }, at = cases[0];
  for (const c of cases) { const d = post.maxDisplacement(r.cases[c]); if (!(d.value <= best.value)) { best = d; at = c; } }
  const q = post.nodeDisp(r.cases[at], best.node);
  return { value: g(best.value / u.dim.f), unit: u.dim.label, at: point(nodeXYZ(r.model, best.node), u.len.f), ux_uy_uz: q.slice(0, 3).map(x => g(clean(x, best.value) / u.dim.f)), ...(named ? { case: r.cases[at].name } : {}) };
}
function reactions(r: FEResult, c: CaseResult, units: 'SI' | 'US', max: number): Obj {
  const u = unitSystem(units), all = [...new Set(r.model.supports.map(s => s.node))].map(n => ({ n, q: post.nodeReaction(c, n) }));
  const size = Math.max(0, ...all.flatMap(a => a.q.map(Math.abs))), list = all.filter(a => a.q.some(x => Math.abs(x) > 1e-7 * size)).sort((a, b) => Math.abs(b.q[2]) - Math.abs(a.q[2]));
  const sum = [0, 1, 2].map(k => list.reduce((s, a) => s + a.q[k], 0));
  const shown = list.length > max ? list.slice(0, 3) : r.model.supports.length ? all.filter(a => list.some(b => b.n === a.n)) : [];
  return {
    reactions: shown.map(({ n, q }) => ({ at: point(nodeXYZ(r.model, n), u.len.f), force: q.slice(0, 3).map(x => clean(x, size) / u.force.f).map(g), ...(q.slice(3).some(x => Math.abs(x) > 1e-7 * size) ? { moment: q.slice(3).map(x => g(clean(x, size) / u.moment.f)) } : {}) })),
    ...(list.length > shown.length ? { more_reactions: `${list.length - shown.length} supports with smaller vertical reactions are not listed` } : {}),
    reaction_sum: sum.map(x => g(clean(x, size) / u.force.f)), reaction_units: `${u.force.label}, ${u.moment.label}`,
  };
}
/** Extreme stresses of shells and solids for one case. */
function stresses(r: FEResult, c: CaseResult, units: 'SI' | 'US'): Obj {
  const u = unitSystem(units), m = r.model, out: Obj = {};
  if (m.shells.length) {
    let vm = 0; const mo = { Mx: [Infinity, -Infinity], My: [Infinity, -Infinity] };
    m.shells.forEach((_, s) => {
      vm = Math.max(vm, post.shellElementValue(m, c, s, 'vonMises', 'top'), post.shellElementValue(m, c, s, 'vonMises', 'bottom'));
      for (const k of ['Mx', 'My'] as const) { const v = post.shellElementValue(m, c, s, k); mo[k][0] = Math.min(mo[k][0], v); mo[k][1] = Math.max(mo[k][1], v); }
    });
    const f = u.momentPerLen, two = (l: number[]) => l.map(x => g(clean(x, Math.max(...Object.values(mo).flat().map(Math.abs))) / f.f));
    out.shells = { von_mises_max: g(vm / u.stress.f), stress_unit: u.stress.label, Mx_min_max: two(mo.Mx), My_min_max: two(mo.My), moment_unit: f.label, note: 'at element centers, in local axes' };
  }
  if (m.solids?.length) {
    const ext = (q: 's1' | 's3' | 'vonMises', big: boolean) => { let x = big ? -Infinity : Infinity; for (const v of solidNodalValues(m, c, q)) if (Number.isFinite(v)) x = big ? Math.max(x, v) : Math.min(x, v); return g(x / u.stress.f); };
    out.solids = { largest_tension_s1: ext('s1', true), largest_compression_s3: ext('s3', false), von_mises_max: ext('vonMises', true), unit: u.stress.label, note: 'nodal values; next to point loads, point supports and sharp inner corners they grow without limit as the mesh is refined' };
  }
  return out;
}

/** A short summary of a structural result, in project units. */
export function summarizeResult(r: FEResult, units: 'SI' | 'US'): Obj {
  const u = unitSystem(units), m = r.model, n = r.cases.length;
  const out: Obj = { source: 'Nodal solver', analysis: r.nl ? `nonlinear ${r.nl.type}` : r.direct ? 'direct analysis (reduced stiffness)' : r.kind, nodes: nodeCount(m) || undefined, members: m.beams.length || undefined, shells: m.shells.length || undefined, solids: m.solids?.length || undefined, links: m.links?.length || undefined, errors: r.errors?.length ? r.errors : undefined, warnings: r.messages.length ? r.messages : undefined };
  if (r.modes.length) out.modes = r.modes.slice(0, 12).map(q => ({ label: q.label, value: g(q.value) }));
  if (r.spectrum) out.spectrum = { base_shear: g(r.spectrum.baseShear / u.force.f), unit: u.force.label, modes: r.spectrum.modes.filter(q => q.ratio > 1e-3).slice(0, 8).map(q => ({ T_s: g(q.T), mass_share: g(q.ratio) })), mass_share_sum: g(r.spectrum.modes[r.spectrum.modes.length - 1]?.cumRatio ?? 0) };
  if (!n) return out;
  const one = (i: number, list = n > 1 ? 6 : 12): Obj => ({
    case: r.cases[i].name || `case ${i + 1}`, max_displacement: displacement(r, [i], units, false), ...memberForces(r, [i], units, false), ...(r.kind === 'spectrum' ? {} : stresses(r, r.cases[i], units)), ...reactions(r, r.cases[i], units, list),
    ...((r.cases[i].equilibrium?.relError ?? 0) > 1e-6 ? { equilibrium_error: g(r.cases[i].equilibrium!.relError) } : {}),
  });
  if (r.history) {
    const h = r.history;
    out.time_history = { peak_displacement: g(h.peak.value / u.dim.f), unit: u.dim.label, at_s: g(h.peak.t), peak_base_shear: g(h.peakShear.value / u.force.f), shear_unit: u.force.label, input: h.input, direction: h.direction, damping: h.damping.zeta, note: 'peak_displacement is that of the monitored node' };
    out.state_at_peak = one(0);
  } else if (r.nl) {
    const d = r.nl.disp ?? [], v = r.nl.shear ?? []; let k = 0; v.forEach((x, i) => { if (Math.abs(x) > Math.abs(v[k])) k = i; });
    out.push = { largest_load: g((v[k] ?? 0) / u.force.f), unit: u.force.label, at_displacement: g((d[k] ?? 0) / u.dim.f), last_load: g((v[v.length - 1] ?? 0) / u.force.f), last_displacement: g((d[d.length - 1] ?? 0) / u.dim.f), displacement_unit: u.dim.label, stopped: r.nl.stop };
    out.last_step = one(n - 1);
  } else if (r.staged) {
    out.stages = r.staged.stages.flatMap(s => [s.first, s.last]).filter((x, i, a) => a.indexOf(x) === i).slice(0, 16).map(i => {
      const list = m.beams.map((_, e) => e), f = m.beams.length ? forces(r, list, [i], units, false) : {};
      return { case: r.cases[i].name, max_displacement: g(post.maxDisplacement(r.cases[i]).value / u.dim.f), member_forces: f };
    });
    out.stage_units = `displacement ${u.dim.label}`;
  } else if (r.pushover || (r.kind === 'nonlinear' && n > 4)) {
    if (r.pushover) { const s = r.pushover.steps, k = s.reduce((b, x, i) => (Math.abs(x.baseShear) > Math.abs(s[b].baseShear) ? i : b), 0); out.push = { largest_base_shear: g(s[k].baseShear / u.force.f), unit: u.force.label, at_displacement: g(s[k].disp / u.dim.f), displacement_unit: u.dim.label, hinges_formed: r.pushover.hinges.filter(q => q.formed >= 0).length, stopped: r.pushover.stop }; }
    out.last_step = one(n - 1);
  } else if (r.kind === 'spectrum') { out.combined = one(0);
  } else if (n <= 4) out.cases = r.cases.map((_, i) => one(i));
  else {
    // Many cases: an envelope with the governing case of every value, over the combinations when there are any.
    const names = new Set(m.combos.map(c => c.name)), combos = r.cases.map((_, i) => i).filter(i => names.has(r.cases[i].name)), over = combos.length ? combos : r.cases.map((_, i) => i);
    out.case_names = r.cases.slice(0, 40).map(c => c.name);
    if (n > 40) out.more_cases = n - 40;
    out.envelope = { over: combos.length ? `${combos.length} combinations` : `${n} cases`, max_displacement: displacement(r, over, units, true), ...memberForces(r, over, units, true) };
    const heavy = over.reduce((b, i) => (vertical(r, i) > vertical(r, b) ? i : b), over[0]);
    out.largest_vertical_reaction_case = { case: r.cases[heavy].name, ...reactions(r, r.cases[heavy], units, 6) };
    if (m.shells.length || m.solids?.length) out.stresses_in_that_case = stresses(r, r.cases[heavy], units);
  }
  if (r.nl) {
    if (r.nl.links.length) out.links = byId(r.nl.links).slice(0, 6).map(l => ({ id: l.id, count: l.count, directions: l.dirs.map(([k, d, f]) => ({ direction: ['ux', 'uy', 'uz', 'rx', 'ry', 'rz'][k], peak_deformation: g(k < 3 ? d / u.dim.f : d), peak_force: g(f / (k < 3 ? u.force.f : u.moment.f)) })), units: `${u.dim.label}, ${u.force.label}` }));
    const strain = r.notes.find(x => /Largest strain/.test(x)); if (strain) out.yielding = strain;
    out.note = RESEARCH;
  }
  return out;
}
const vertical = (r: FEResult, i: number): number => Math.max(0, ...r.model.supports.map(s => Math.abs(r.cases[i].reactions[6 * s.node + 2])));
/** Peak deformation and force of the links with the same ID, in every direction that has a law. */
function byId(links: { id: string; dirs: number[]; d: number[][]; f: number[][] }[]): { id: string; count: number; dirs: [number, number, number][] }[] {
  const by = new Map<string, { id: string; count: number; dirs: Map<number, [number, number]> }>(), peak = (l: number[]) => l.reduce((a, x) => Math.max(a, Math.abs(x)), 0);
  for (const l of links) {
    const q = by.get(l.id) ?? { id: l.id, count: 0, dirs: new Map<number, [number, number]>() }; by.set(l.id, q); q.count++;
    l.dirs.forEach((k, i) => { const was = q.dirs.get(k) ?? [0, 0]; q.dirs.set(k, [Math.max(was[0], peak(l.d[i])), Math.max(was[1], peak(l.f[i]))]); });
  }
  return [...by.values()].map(q => ({ id: q.id, count: q.count, dirs: [...q.dirs].map(([k, [d, f]]) => [k, d, f] as [number, number, number]) }));
}
