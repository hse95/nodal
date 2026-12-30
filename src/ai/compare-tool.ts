/** The tool that sets up and runs a Compare Designs component, for the assistant and for Claude through Nodal Connect. */
import { makeNode, newId, portsOf, registry, typesCompatible, wouldCycle } from '../core/graph';
import type { NodeData, ProjectFile } from '../core/types';
import * as cmp from '../core/compare';
import type { CompareState, Measure, Row, Vary } from '../core/compare';
import { findPort, node, reject } from './tools';
import type { GraphHost, ToolOutcome } from './tools';

const name = (n: NodeData | undefined) => n?.label ?? registry.get(n?.type ?? '')?.name ?? 'Input';
const num = (x: number | null) => (x === null ? null : Number(x.toPrecision(5)));
interface Source { from?: unknown; output?: unknown }

function varyOf(h: GraphHost, list: any[]): Vary[] {
  if (list.length > cmp.MAX_VARY) reject(`At most ${cmp.MAX_VARY} inputs can vary.`);
  return list.map(v => {
    const n = node(h, v?.id);
    if (!cmp.VARIABLE.has(n.type)) reject(`"${name(n)}" cannot vary: only sliders, value lists and toggles can. Wire one into the input that should change and vary that.`);
    const values = Array.isArray(v.values) ? v.values.join(', ') : typeof v.values === 'string' || typeof v.values === 'number' ? String(v.values) : '';
    if (!values && n.type === 'param.slider') reject(`Give the values of "${name(n)}", for example "6 to 12 step 2" or [6, 8, 10].`);
    try { cmp.parseValues(values, n); } catch (e) { reject((e as Error).message); }
    return { id: n.id, values };
  });
}
function measuresOf(list: any[]): Measure[] {
  if (!list.length || list.length > cmp.MAX_MEASURES) reject(`Give 1 to ${cmp.MAX_MEASURES} measures.`);
  return list.map(m => {
    if (typeof m?.name !== 'string' || !m.name.trim()) reject('Every measure needs a name.');
    const max = m.at_most !== undefined, min = m.at_least !== undefined;
    if (max && min) reject(`"${m.name}" can have one limit: at_most or at_least.`);
    const value = max ? Number(m.at_most) : min ? Number(m.at_least) : undefined;
    if (value !== undefined && !Number.isFinite(value)) reject(`The limit of "${m.name}" must be a number.`);
    return { name: m.name.trim().slice(0, 40), ...(typeof m.unit === 'string' ? { unit: m.unit.slice(0, 16) } : {}), limit: max ? 'max' : min ? 'min' : '', ...(value !== undefined ? { value } : {}) } as Measure;
  });
}

export async function compareTool(h: GraphHost, a: any): Promise<ToolOutcome> {
  const existing = a.id !== undefined ? node(h, a.id) : undefined;
  if (existing && existing.type !== 'opt.compare') reject(`"${name(existing)}" is not a Compare Designs component.`);
  const setup = a.vary !== undefined || a.measures !== undefined || a.systems !== undefined;
  if (!existing && !setup) reject('Give "vary" and "measures" to set up a comparison, or the id of one that is on the canvas.');
  let id = existing?.id ?? '';
  if (setup) {
    const old = existing ? cmp.compareState(existing) : null;
    if (!old && (!Array.isArray(a.vary) || !Array.isArray(a.measures))) reject('A new comparison needs "vary" and "measures".');
    const vary = Array.isArray(a.vary) ? varyOf(h, a.vary) : old!.vary, given: any[] | null = Array.isArray(a.measures) ? a.measures : null, measures = given ? measuresOf(given) : old!.measures;
    const sys: any[] | null = Array.isArray(a.systems) && a.systems.length ? a.systems : null;
    if (sys && sys.length > cmp.MAX_SYSTEMS) reject(`At most ${cmp.MAX_SYSTEMS} systems can be compared at once.`);
    const systems = sys ? sys.map((s, i) => String(s?.name ?? `System ${i + 1}`).slice(0, 40)) : given || !old ? [''] : old.systems, p = h.project();
    // Where every measure of every system is read. Everything is checked before anything changes.
    const wires: { inp: number; from: string; out: number }[] = [];
    if (sys || given) systems.forEach((s, si) => measures.forEach((m, mi) => {
      const src: Source | undefined = sys ? sys[si]?.measures?.[m.name] ?? given?.[mi]?.from : given?.[mi]?.from;
      if (!src || typeof src !== 'object') return reject(sys ? `System "${s}" has no source for "${m.name}". Give measures: {"${m.name}": {"from": id or label, "output": name}} in it.` : `Say where "${m.name}" is read: "from": {"from": id or label, "output": name}.`);
      const n = node(h, src.from), outs = portsOf(n, p).outputs, o = src.output === undefined && outs.length === 1 ? 0 : findPort(outs, src.output, 'output', name(n));
      if (!typesCompatible(outs[o].type, 'number')) reject(`${name(n)}.${outs[o].name} is not a number.`);
      if (id && wouldCycle(p.graph, n.id, id)) reject('That wire would create a loop.');
      wires.push({ inp: si * measures.length + mi, from: n.id, out: o });
    }));
    let goal = old && !given ? old.goal : 0, maximize = old?.maximize ?? false;
    if (a.goal !== undefined) { goal = measures.findIndex(m => m.name.toLowerCase() === String(a.goal).trim().toLowerCase()); if (goal < 0) reject(`The goal must be the name of a measure: ${measures.map(m => m.name).join(', ')}.`); }
    if (a.maximize !== undefined) maximize = !!a.maximize;
    try { cmp.grid(vary.map(v => cmp.parseValues(v.values, node(h, v.id)))); } catch (e) { reject((e as Error).message); }
    const state: CompareState = { vary, measures, systems, goal, maximize, rows: [], ran: [], key: '' }, right = Math.max(0, ...p.graph.nodes.map(n => n.x));
    const made = existing ? null : Object.assign(makeNode('opt.compare', right + 300, Math.min(...p.graph.nodes.map(n => n.y), 400)), { label: typeof a.label === 'string' && a.label ? a.label.slice(0, 80) : 'Compare Designs' });
    if (made) id = made.id;
    h.mutate(q => {
      if (made) q.graph.nodes.push(made);
      const n = q.graph.nodes.find(x => x.id === id)!; Object.assign(n.state, state);
      if (sys || given) q.graph.wires = [...q.graph.wires.filter(w => w.to !== id), ...wires.map(w => ({ id: newId('w'), from: w.from, out: w.out, to: id, inp: w.inp }))];
    });
    await h.settle();
  }
  const now = (): { p: ProjectFile; c: CompareState } => { const p = h.project(); return { p, c: cmp.compareState(p.graph.nodes.find(n => n.id === id)!) }; };
  let { p, c } = now(), done = 0, total = 0, running = false;
  if (!c.rows.length || c.key !== cmp.modelKey(p, id)) {
    try { total = cmp.designsOf(p, c).designs.length; } catch (e) { reject((e as Error).message); }
    const open = cmp.unwired(p, id); if (open.length) reject(`Nothing is wired into ${open.join(', ')}. Give "measures" with their sources.`);
    if (h.compare) ({ done, total, running } = await h.compare(id, 75_000));
    else {
      const got: Row[][] = [], copy = JSON.parse(JSON.stringify(p)) as ProjectFile, key = cmp.modelKey(copy, id);
      await cmp.runDesigns(copy, id, cmp.designsOf(copy, c).designs, 1, () => false, (i, r) => { got[i] = r; });
      h.mutate(q => { const n = q.graph.nodes.find(x => x.id === id)!; n.state.rows = got.flat(); n.state.key = key; });
    }
    ({ p, c } = now());
  }
  const touched = [id], label = name(p.graph.nodes.find(n => n.id === id));
  if (running) return { result: { id, running: true, done, total, note: 'Still solving. Call compare_designs again with only this id to wait for the result. The user sees the designs appear in the panel.' }, action: `compare designs: ${done} of ${total} combinations so far`, touched };
  if (!c.rows.length) return { result: { id, error: 'The comparison was stopped before any design was solved.' } };
  const best = cmp.best(c);
  if (a.apply_best && best) h.useDesign ? h.useDesign(id, best) : h.mutate(q => { c.vary.forEach((v, k) => cmp.setValue(q.graph.nodes.find(n => n.id === v.id)!, best.x[k])); });
  return { result: { id, label, ...summary(p, c), ...(a.apply_best && best ? { applied: 'The model on the canvas is now the best design.' } : {}) }, action: `compare ${c.rows.length} designs: ${c.rows.filter(r => cmp.passes(r, c)).length} meet every limit`, touched };
}

/** What a finished comparison says, short enough to read: the best designs, how the best changes with each input, and which limits decide. */
export function summary(p: ProjectFile, c: CompareState): Record<string, unknown> {
  const vars = c.vary.map(v => p.graph.nodes.find(n => n.id === v.id)), many = c.systems.length > 1, bad = cmp.broken(c), failed = c.rows.filter(r => r.e);
  const row = (r: Row) => ({ ...(many ? { system: c.systems[r.s] } : {}), ...Object.fromEntries(r.x.map((x, k) => [name(vars[k]), vars[k]?.type === 'param.slider' ? x : cmp.valueText(vars[k], x)])), ...Object.fromEntries(c.measures.map((m, k) => [m.name + (m.unit ? ` [${m.unit}]` : ''), num(r.m[k])])) });
  const top = cmp.ranked(c).filter(r => cmp.passes(r, c)), b = cmp.best(c);
  return {
    designs: c.rows.length, meet_every_limit: top.length, goal: `${c.maximize ? 'highest' : 'lowest'} ${c.measures[c.goal].name}`,
    limits: c.measures.flatMap((m, k) => (cmp.limitText(m) ? [{ measure: m.name, limit: cmp.limitText(m), broken_by: bad[k] }] : [])),
    best: b ? row(b) : 'No design meets every limit.', next_best: top.slice(1, 5).map(row),
    ...(many ? { best_of_each_system: c.systems.map((s, i) => { const r = cmp.best(c, c.rows.filter(q => q.s === i)); return r ? row(r) : { system: s, result: 'none meets every limit' }; }) } : {}),
    ...(c.rows.length > 1 && cmp.bestBy(c, 0).length <= 60 ? { [`best_for_each_value_of_${name(vars[0])}`]: cmp.bestBy(c, 0).map(q => (q.row ? row(q.row) : { ...(many ? { system: c.systems[q.s] } : {}), [name(vars[0])]: vars[0]?.type === 'param.slider' ? q.x : cmp.valueText(vars[0], q.x), result: 'none meets every limit' })) } : {}),
    ...(failed.length ? { not_solved: failed.length, first_reason: failed[0].e } : {}),
  };
}
