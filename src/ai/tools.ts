/**
 * The tools the assistant uses to edit the canvas. Every tool validates its input and returns a plain
 * object; a rejected call returns { error } so that the model can correct itself. All changes go through
 * the host, which in the app is the same command layer the editor uses (so undo, validation and
 * warnings behave the same) and in the tests is a plain project with an engine.
 */
import type { ComponentDef, GraphDoc, NodeData, PortSpec, ProjectFile } from '../core/types';
import { Engine, coerce, formatValue, makeNode, newId, portsOf, registry, typesCompatible, wouldCycle } from '../core/graph';
import { compileExpr } from '../core/expr';
import { isV3 } from '../geom/vec';
import { unitSystem } from '../fe/units';
import type { FEResult } from '../fe/system';
import { compactTable, compactValues, isTable, summarizeResult, usefulInfo } from './summary';
import { templateGraph } from '../templates/units';
import { ALL_TEMPLATES } from '../templates';
import { EXAMPLES } from '../examples';
import { isBlocked } from './catalogue';
import type { Row } from '../core/compare';
import { compareTool } from './compare-tool';
import { importFile, ModelFile } from './import-tool';

export interface GraphHost {
  /** The current project as plain data (read only). */
  project(): ProjectFile;
  /** Change the project through the editor's command layer (undoable, triggers a solve). */
  mutate(fn: (p: ProjectFile) => void): void;
  /** Resolves when the solver has finished everything queued. */
  settle(): Promise<void>;
  engine: Engine;
  /** Runs a comparison for at most `ms` and says how far it is; it goes on after that. The tests have none and run it to the end. */
  compare?(id: string, ms: number): Promise<{ done: number; total: number; running: boolean }>;
  /** Makes the open model this design of a comparison. */
  useDesign?(id: string, row: Row): void;
  /** Model files that the user attached in this conversation. Only the chat with an API key has them. */
  files?(): ModelFile[];
}
export interface ToolDef { name: string; description: string; input_schema: Record<string, unknown> }
/** One line for the list of actions shown under an assistant message. */
export interface ToolOutcome { result: Record<string, unknown>; action?: string; touched?: string[] }

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false });
const S = { type: 'string' }, ID = { type: 'string', description: 'Component id, or its label if no other component has that label' };
export const TOOL_DEFS: ToolDef[] = [
  { name: 'list_component_types', description: 'List component types with their category and one-line description. Optionally filter by category or by a search word. Use describe_components for ports and settings.', input_schema: obj({ category: S, query: S }) },
  { name: 'describe_components', description: 'Full details of up to 12 component types: description, inputs (name, type, unit, default, required), outputs and settings.', input_schema: obj({ types: { type: 'array', items: S, maxItems: 12 } }, ['types']) },
  { name: 'get_graph', description: 'The current canvas: components (id, type, label, position, values of unwired inputs, settings) and wires.', input_schema: obj({}) },
  { name: 'add_component', description: 'Add one component. `inputs` sets its inputs: a constant (number, text, true/false, or "x, y, z" for a point or vector), a list of constants as an array, or a wire given as {"from": id or label, "output": name}, or an array of wires. `output` may be left out when only one output fits. `settings` sets component settings such as a slider\'s min, max and value. Give every component a `label` of its own: later calls, also in the same step, can refer to it by that label.', input_schema: obj({ type: S, label: S, inputs: { type: 'object' }, settings: { type: 'object' }, position: obj({ x: { type: 'number' }, y: { type: 'number' } }, ['x', 'y']) }, ['type']) },
  { name: 'set_parameter', description: 'Set one input constant or one setting of an existing component. `name` is an input port name or a setting name; "label" renames the component.', input_schema: obj({ id: ID, name: S, value: { type: ['string', 'number', 'boolean', 'array', 'object'] } }, ['id', 'name', 'value']) },
  { name: 'connect', description: 'Wire an output of one component to an input of another. By default the new wire replaces what was connected to that input; set add=true to keep the existing wires (for inputs that collect several sources, such as Assemble Model).', input_schema: obj({ from_id: ID, output: S, to_id: ID, input: S, add: { type: 'boolean' } }, ['from_id', 'output', 'to_id', 'input']) },
  { name: 'disconnect', description: 'Remove the wire(s) into one input. Give from_id and output to remove only that wire.', input_schema: obj({ to_id: ID, input: S, from_id: ID, output: S }, ['to_id', 'input']) },
  { name: 'delete_component', description: 'Delete a component and its wires.', input_schema: obj({ id: ID }, ['id']) },
  { name: 'arrange', description: 'Tidy the layout left to right in data-flow order. With no ids, arranges everything.', input_schema: obj({ ids: { type: 'array', items: S } }) },
  { name: 'run_analysis', description: 'Solve the graph (including the structural analysis) and report the state of every component that has an error or a warning.', input_schema: obj({}) },
  { name: 'get_results', description: 'Read values computed by Nodal, with units. With an id: the outputs of that component (tables with their first rows; for an analysis, the largest displacement, member forces by element ID, reactions). Without an id: a summary of every analysis on the canvas. Ask for the component that answers the question.', input_schema: obj({ id: ID }) },
  { name: 'compare_designs', description: 'Solve every combination of a few inputs and find the best design that meets the limits: "try spans of 6 to 12 m and three systems, and show the lightest that meets drift". Adds a Compare Designs component (or updates the one with `id`), runs it, shows a plot and a table in Nodal, and returns the best designs. `vary`: sliders, value lists or toggles with their values ("6 to 12 step 2", [6, 8, 10], names of a value list; leave out for a whole list or a toggle). `measures`: numbers to read from component outputs, with at_most or at_least as limits; when an output has several values the governing one counts. `systems`: several models on the same canvas that share the inputs, each with its own source for every measure. Call again with only `id` when it says it is still running.',
    input_schema: obj({ id: ID, label: S, vary: { type: 'array', maxItems: 6, items: obj({ id: ID, values: { type: ['string', 'number', 'boolean', 'array'] } }, ['id']) }, measures: { type: 'array', maxItems: 6, items: obj({ name: S, unit: S, at_most: { type: 'number' }, at_least: { type: 'number' }, from: obj({ from: ID, output: S }, ['from']) }, ['name']) }, goal: { type: 'string', description: 'Name of the measure to make as low as possible (the first one by default)' }, maximize: { type: 'boolean', description: 'Make the goal as high as possible instead' }, systems: { type: 'array', maxItems: 6, items: obj({ name: S, measures: { type: 'object', description: 'For every measure name: {"from": id or label, "output": name}' } }, ['name', 'measures']) }, apply_best: { type: 'boolean', description: 'Put the best design in the model when finished' } }) },
  { name: 'load_template', description: 'Add a ready-made group of components to the canvas, in the units of the project. Call with no name to list the templates.', input_schema: obj({ name: S }) },
  { name: 'load_example', description: 'Replace the WHOLE canvas (and its units) with a ready-made example model. Call with no name to list the examples.', input_schema: obj({ name: S }) },
];

class Reject extends Error {}
export const reject = (msg: string): never => { throw new Reject(msg); };
const CONST_TYPES = new Set(['number', 'integer', 'boolean', 'text', 'point', 'vector', 'domain', 'color', 'any']);
const MAX_TEXT = 4000;

/** Edit distance, for "did you mean". */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))); row = next; }
  return row[b.length];
}
/** The names most like the wanted one: one contains the other, they share a word, or they differ by a few letters. */
export function closest(want: string, names: string[], max = 3): string[] {
  const w = want.trim().toLowerCase(), words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(x => x.length > 2), mine = words(want);
  return names.map(n => {
    const l = n.toLowerCase(), d = distance(w, l), share = words(n).filter(x => mine.some(y => y === x || (y.length > 3 && (x.startsWith(y) || y.startsWith(x))))).length;
    return { n, s: (w.length > 2 && l.includes(w)) || (l.length > 2 && w.includes(l)) ? 0.2 : share ? 0.4 - 0.1 * share : d / Math.max(w.length, l.length) };
  }).filter(x => x.s <= 0.45).sort((a, b) => a.s - b.s).slice(0, max).map(x => x.n);
}
const meant = (want: string, names: string[]): string => { const c = closest(want, names); return c.length ? ` Did you mean ${c.map(x => `"${x}"`).join(' or ')}?` : ''; };

function def(type: unknown): ComponentDef {
  if (typeof type !== 'string') return reject('"type" must be a component id such as "fe.beam".');
  const d = registry.get(type);
  if (!d || isBlocked(type)) {
    const all = registry.all().filter(x => !isBlocked(x.id)), key = type.toLowerCase();
    let near = all.filter(x => x.id.includes(key) || x.name.toLowerCase() === key).map(x => x.id);
    if (!near.length) { const tail = closest(key.split('.').pop()!, all.map(x => x.name), 5); near = [...new Set([...closest(key, all.map(x => x.id), 4), ...all.filter(x => tail.includes(x.name)).map(x => x.id)])]; }
    near = near.slice(0, 6);
    return reject(isBlocked(type) && d ? `The component "${type}" is not available to the assistant.` : `Unknown component type "${type}".${near.length ? ' Did you mean: ' + near.join(', ') + '?' : ' Use list_component_types.'}`);
  }
  return d;
}
export function node(h: GraphHost, id: unknown): NodeData {
  const nodes = h.project().graph.nodes, n = typeof id === 'string' ? nodes.find(x => x.id === id) : undefined;
  if (n) return n;
  const key = String(id).trim().toLowerCase(), named = nodes.filter(x => (x.label ?? registry.get(x.type)?.name ?? '').toLowerCase() === key);
  if (named.length === 1) return named[0];
  if (named.length > 1) return reject(`${named.length} components are called "${String(id)}". Use the id: ${named.slice(0, 8).map(x => x.id).join(', ')}.`);
  return reject(`There is no component with id or label "${String(id)}".${meant(String(id), nodes.map(x => x.label ?? '').filter(Boolean))} If the call that adds it failed, correct that call first. get_graph shows all ids.`);
}
export function findPort(list: PortSpec[], name: unknown, what: string, of: string): number {
  const key = String(name).trim().toLowerCase();
  let i = list.findIndex(p => p.name.toLowerCase() === key);
  if (i < 0) i = list.findIndex(p => p.nick.toLowerCase() === key);
  if (i < 0) reject(`${of} has no ${what} called "${String(name)}".${meant(String(name), list.map(p => p.name))} Its ${what}s are: ${list.map(p => p.name).join(', ') || '(none)'}.`);
  return i;
}
const NAMES = /^(IDs|Cases|Shapes|Members|Path|Add|Remove|Loads|Loads Off)$/;
/** The values of a list that was given as an array or as text ("0.25, 0.5", "0,0,0; 6,0,0"), or null for a single value. */
function listOf(p: PortSpec, value: unknown): unknown[] | null {
  const xyz = p.type === 'point' || p.type === 'vector';
  if (Array.isArray(value)) {
    if (value.some(x => x && typeof x === 'object' && !Array.isArray(x))) return null;
    if (xyz && value.length === 3 && value.every(x => typeof x === 'number')) return null;
    return p.access === 'item' && value.length === 1 ? null : value;
  }
  if (typeof value !== 'string') return null;
  const cut = xyz ? /\s*[;\n]\s*/ : p.access === 'item' ? null : p.type === 'number' || p.type === 'integer' ? /[\s,;]+/ : p.type === 'text' ? (NAMES.test(p.name) ? /\s*[,;\n]\s*/ : null) : null;
  const parts = cut ? value.trim().split(cut).filter(Boolean) : [];
  return parts.length > 1 ? parts : null;
}
/** Check a constant against the port type with the same coercion the solver applies to user input. */
function constant(p: PortSpec, value: unknown, of: string): unknown {
  if (!CONST_TYPES.has(p.type)) return reject(`Input "${p.name}" of ${of} takes ${p.type} data and cannot be set to a constant; wire it from a component that outputs ${p.type}.`);
  const list = listOf(p, value);
  if (list && p.access !== 'item') { if (!list.length || list.length > 2000) return reject(`Input "${p.name}" of ${of} needs a list of 1 to 2000 values.`); return list.map(x => constant({ ...p, access: 'item' }, x, of)); }
  if (list) return reject(`Input "${p.name}" of ${of} takes one value. For several, put them in a Panel, one per line, and wire it here.`);
  if (value === null || value === undefined || (typeof value === 'object' && !Array.isArray(value))) return reject(`Input "${p.name}" of ${of} needs a plain value (a number, text, true/false or "x, y, z").`);
  if (typeof value === 'string' && value.length > MAX_TEXT) return reject('Text is too long.');
  if (typeof value === 'number' && !Number.isFinite(value)) return reject(`Input "${p.name}" needs a finite number.`);
  const v = Array.isArray(value) ? value.join(', ') : value;
  try { coerce(v, p.type); } catch (e) { return reject(`Input "${p.name}" of ${of} expects ${p.type}: ${(e as Error).message}.`); }
  return v;
}
/** Check a setting against the component's own defaults (same kind of value, sensible range). */
function setting(d: ComponentDef, n: Pick<NodeData, 'state'>, key: string, value: unknown): unknown {
  const defaults = d.state ?? {};
  if (!(key in defaults)) return reject(`${d.name} has no setting called "${key}". Its settings are: ${Object.keys(defaults).join(', ') || '(none)'}.`);
  const was = defaults[key];
  if (typeof value === 'string' && value.length > MAX_TEXT) return reject('Text is too long.');
  if (typeof was === 'number') { if (typeof value !== 'number' || !Number.isFinite(value)) return reject(`Setting "${key}" of ${d.name} must be a finite number.`); }
  else if (typeof was === 'boolean') { if (typeof value !== 'boolean') return reject(`Setting "${key}" of ${d.name} must be true or false.`); }
  else if (typeof was === 'string') { if (typeof value !== 'string') return reject(`Setting "${key}" of ${d.name} must be text.`); }
  else if (value !== null && typeof value === 'object' && JSON.stringify(value).length > MAX_TEXT) return reject('Value is too large.');
  if (d.id === 'math.expr' && key === 'expr') { try { compileExpr(String(value)); } catch (e) { return reject(`The formula is not valid: ${(e as Error).message}`); } }
  if (d.widget === 'slider') {
    const st = { ...n.state, [key]: value } as Record<string, number>;
    if (st.min >= st.max) return reject(`A slider needs min < max (min ${st.min}, max ${st.max}).`);
    if (st.value < st.min || st.value > st.max) return reject(`The slider value ${st.value} is outside its range ${st.min} to ${st.max}. Set min or max first, or give all three in one add_component call.`);
    if (key === 'step' && !(st.step > 0)) return reject('A slider step must be positive.');
  }
  return value;
}
const label = (h: GraphHost, n: NodeData): string => n.label ?? registry.get(n.type)?.name ?? n.type;

/** Defaults are plain numbers sized for SI. In a US project the same number would count in US units: 420 MPa becomes 420 ksi. */
export function sizedForSI(p: PortSpec): boolean {
  const a = (unitSystem('SI') as any)[p.unit ?? 'none'], b = (unitSystem('US') as any)[p.unit ?? 'none'];
  const x = typeof p.default === 'number' ? p.default : isV3(p.default) ? Math.abs(p.default.x) + Math.abs(p.default.y) + Math.abs(p.default.z) : 0;
  return x !== 0 && p.name !== 'Tolerance' && !!a && !!b && a.f !== b.f;
}
/** A value that is probably in another unit: a width of 0.3 mm (meters?), a strength of 4000 ksi (psi?). Only a hint, never a refusal. */
export function unitSlip(p: PortSpec, value: unknown, units: 'SI' | 'US'): string | null {
  const x = Math.abs(Number(value)); if (!(x > 0) || !Number.isFinite(x)) return null;
  const si = units === 'SI';
  const guess = p.unit === 'dim' && /^(Width|Depth|Diameter|b|h)$/.test(p.name) ? (x < (si ? 3 : 0.1) ? (si ? 'meters' : 'feet') : x > (si ? 10000 : 200) ? (si ? '' : 'mm') : null)
    : p.unit === 'stress' && /^(fc|fy|fyt|Fy|Fu|Hoop fy|Strength)$/.test(p.name) ? (x > (si ? 2500 : 300) ? (si ? 'psi or kPa' : 'psi') : null)
    : p.unit === 'stress' && p.name === 'E' ? (si && x < 500 ? 'GPa' : !si && x > 100000 ? 'psi' : null) : null;
  return guess === null ? null : `${p.name} = ${x} ${unitLabel(p, units)} is an unusual size. The unit here is ${unitLabel(p, units)}${guess ? `; was it meant in ${guess}?` : '.'}`;
}
const unitLabel = (p: PortSpec, units: 'SI' | 'US'): string | undefined => (p.unit && (unitSystem(units) as any)[p.unit]?.label) || undefined;
function describe(d: ComponentDef, units: 'SI' | 'US'): Record<string, unknown> {
  const def0 = (p: PortSpec) => (p.default === undefined || formatValue(p.default) === '' ? undefined : formatValue(p.default) + (units === 'US' && sizedForSI(p) ? ` (an SI size: always set it, in ${unitLabel(p, units)})` : ''));
  const port = (p: PortSpec) => ({ name: p.name, type: p.type + (p.access === 'item' ? '' : ' list'), unit: unitLabel(p, units), default: def0(p), required: (p.default === undefined && !p.optional) || undefined, description: p.desc });
  return {
    type: d.id, name: d.name, description: d.desc, example: d.example,
    inputs: d.inputs.map(port), outputs: d.outputs.map(p => ({ ...port(p), required: undefined })),
    settings: d.state && Object.keys(d.state).length ? d.state : undefined,
    note: d.ports ? 'The ports of this component depend on its settings; get_graph shows the current ones.' : undefined,
  };
}

const isResult = (x: any): x is FEResult => !!x && typeof x === 'object' && x.k === 'result';
/** Things that a list of values says nothing about: only their number is reported. */
const THINGS = new Set(['element', 'load', 'support', 'curve', 'mesh', 'brep', 'geometry', 'surface']);
function outputsOf(h: GraphHost, n: NodeData): Record<string, unknown> {
  const ports = portsOf(n, h.project()).outputs, trees = h.engine.outputs(n.id), st = h.engine.status(n.id), units = h.project().units;
  const outs: Record<string, unknown> = {}, table = trees.map(t => t?.allItems()[0]).find(isTable), rows = table?.rows.length ?? 0;
  ports.forEach((p, i) => {
    const items = trees[i]?.allItems() ?? [], first = items[0], u = unitLabel(p, units), key = u ? `${p.name} [${u}]` : p.name;
    if (!items.length) return;
    if (isResult(first)) outs[p.name] = /^fe\.design\./.test(n.type) ? 'The analysis result with the ratio of every member, for the Result View. Read forces from the analysis component.' : summarizeResult(first, units);
    else if (isTable(first)) outs[p.name] = p.name === 'Calculations' ? [compactTable(first, 16), ...items.slice(1, 6).map(formatValue)] : compactTable(first, 8);
    else if (p.name === 'Info') outs[p.name] = usefulInfo(items.map(formatValue), units);
    else if (THINGS.has(p.type) && (items.length > 2 || p.type === 'load')) outs[p.name] = `${items.length} item${items.length === 1 ? '' : 's'}`;
    // A table that is shown says more than the lists behind it.
    else if (items.length > 1 && items.length === rows && rows <= 24) return;
    else outs[key] = compactValues(items, !table);
  });
  return { id: n.id, type: n.type, label: n.label, state: st.state, messages: st.messages.length ? st.messages : undefined, source: 'Nodal solver', outputs: outs };
}

/** The settings that differ from the component's defaults (a slider and a list show all of theirs). */
function changedState(d: ComponentDef | undefined, n: NodeData): Record<string, unknown> | undefined {
  if (!d?.state) return undefined;
  const e = Object.entries(n.state).filter(([k, v]) => d.widget === 'slider' || (k !== 'items' && JSON.stringify(v) !== JSON.stringify(d.state![k])));
  if (n.type === 'fe.material') { const it = (n.state.items as { name: string }[] | undefined)?.[Number(n.state.index ?? 0)]; if (it) return { index: n.state.index ?? 0, name: it.name }; }
  return e.length ? Object.fromEntries(e) : undefined;
}
function graphView(h: GraphHost): Record<string, unknown> {
  const p = h.project();
  return {
    units: p.units, name: p.name,
    components: p.graph.nodes.map(n => { const d = registry.get(n.type); return { id: n.id, type: n.type, label: n.label, inputs: Object.keys(n.consts).length ? n.consts : undefined, settings: isBlocked(n.type) ? undefined : changedState(d, n) }; }),
    wires: p.graph.wires.map(w => { const a = p.graph.nodes.find(n => n.id === w.from), b = p.graph.nodes.find(n => n.id === w.to); return { from_id: w.from, output: a ? portsOf(a, p).outputs[w.out]?.name : w.out, to_id: w.to, input: b ? portsOf(b, p).inputs[w.inp]?.name : w.inp }; }),
  };
}

/** Columns by data-flow depth, rows in the order the components already have. */
export function arrangeGraph(graph: GraphDoc, ids?: string[]): Map<string, { x: number; y: number }> {
  const pick = new Set(ids?.length ? ids : graph.nodes.map(n => n.id)), nodes = graph.nodes.filter(n => pick.has(n.id));
  const depth = new Map<string, number>(), ins = new Map<string, string[]>();
  for (const w of graph.wires) if (pick.has(w.from) && pick.has(w.to)) { const l = ins.get(w.to); if (l) l.push(w.from); else ins.set(w.to, [w.from]); }
  const visit = (id: string, seen: Set<string>): number => {
    const d = depth.get(id); if (d !== undefined) return d;
    if (seen.has(id)) return 0;
    seen.add(id);
    const v = Math.max(-1, ...(ins.get(id) ?? []).map(s => visit(s, seen))) + 1;
    depth.set(id, v); return v;
  };
  for (const n of nodes) visit(n.id, new Set());
  // Pull sources (sliders, panels) next to the first component that uses them, so wires stay short.
  const outs = new Map<string, number[]>();
  for (const w of graph.wires) if (pick.has(w.from) && pick.has(w.to)) { const l = outs.get(w.from); if (l) l.push(depth.get(w.to)!); else outs.set(w.from, [depth.get(w.to)!]); }
  for (const n of nodes) if (!(ins.get(n.id)?.length) && outs.get(n.id)?.length) depth.set(n.id, Math.max(0, Math.min(...outs.get(n.id)!) - 1));
  const x0 = Math.min(...nodes.map(n => n.x), 1e9) === 1e9 ? 40 : Math.min(...nodes.map(n => n.x)), y0 = nodes.length ? Math.min(...nodes.map(n => n.y)) : 40;
  const cols = new Map<number, NodeData[]>();
  for (const n of nodes) { const c = depth.get(n.id) ?? 0; const l = cols.get(c); if (l) l.push(n); else cols.set(c, [n]); }
  const pos = new Map<string, { x: number; y: number }>(), rowOf = new Map<string, number>();
  for (const c of [...cols.keys()].sort((a, b) => a - b)) {
    const list = cols.get(c)!;
    // Order a column by the average row of what feeds each component, which keeps wires from crossing much.
    const key = (n: NodeData) => { const s = (ins.get(n.id) ?? []).map(id => rowOf.get(id)).filter((v): v is number => v !== undefined); return s.length ? s.reduce((a, b) => a + b, 0) / s.length : n.y / 1000; };
    list.sort((a, b) => key(a) - key(b));
    let y = y0;
    for (const n of list) {
      const d = registry.get(n.type), rows = Math.max(d ? portsOf(n, { graph } as ProjectFile).inputs.length : 1, d?.outputs.length ?? 1, 1);
      const height = n.h ?? (d?.widget === 'panel' || d?.widget === 'note' ? 110 : d?.widget ? 56 : 34 + rows * 22);
      pos.set(n.id, { x: Math.round((x0 + c * 230) / 10) * 10, y: Math.round(y / 10) * 10 }); rowOf.set(n.id, y);
      y += height + 26;
    }
  }
  return pos;
}

export async function executeTool(h: GraphHost, name: string, input: any): Promise<ToolOutcome> {
  try { return await run(h, name, input && typeof input === 'object' ? input : {}); }
  catch (e) { if (e instanceof Reject) return { result: { error: e.message } }; return { result: { error: `The tool failed: ${(e as Error).message}` } }; }
}

async function run(h: GraphHost, name: string, a: any): Promise<ToolOutcome> {
  const p = h.project();
  switch (name) {
    case 'list_component_types': {
      const q = String(a.query ?? '').toLowerCase(), cat = String(a.category ?? '').toLowerCase();
      const list = registry.all().filter(d => !isBlocked(d.id) && (!cat || d.category.toLowerCase() === cat) && (!q || (d.id + ' ' + d.name + ' ' + d.desc).toLowerCase().includes(q)));
      return { result: { count: list.length, categories: cat || q ? undefined : [...new Set(list.map(d => d.category))], types: list.map(d => ({ type: d.id, name: d.name, category: d.category, description: d.desc.split('. ')[0] })) } };
    }
    case 'describe_components': {
      if (!Array.isArray(a.types) || !a.types.length) reject('"types" must be a list of component ids.');
      return { result: { components: (a.types as unknown[]).slice(0, 12).map(t => describe(def(t), p.units)) } };
    }
    case 'get_graph': return { result: graphView(h) };
    case 'add_component': {
      const d = def(a.type);
      const taken = p.graph.nodes, at = a.position && Number.isFinite(a.position.x) && Number.isFinite(a.position.y) ? { x: a.position.x, y: a.position.y } : { x: 40 + (taken.length % 6) * 230, y: (taken.length ? Math.max(...taken.map(n => n.y)) : 0) + 90 };
      const n = makeNode(d.id, Math.round(at.x / 10) * 10, Math.round(at.y / 10) * 10);
      if (a.label !== undefined) { if (typeof a.label !== 'string' || a.label.length > 80) reject('"label" must be short text.'); n.label = a.label; }
      // Settings first: they can change the ports (an Expression's variables, a Merge's inputs).
      const settings = a.settings && typeof a.settings === 'object' ? a.settings : {};
      for (const k of Object.keys(settings)) if (!(k in (d.state ?? {}))) reject(`${d.name} has no setting called "${k}". Its settings are: ${Object.keys(d.state ?? {}).join(', ') || '(none)'}.`);
      Object.assign(n.state, settings);
      for (const k of Object.keys(settings)) setting(d, n, k, settings[k]);
      const ports = (d.ports ? d.ports(n, p) : { inputs: d.inputs, outputs: d.outputs }).inputs, wires: { from: string; out: number; inp: number }[] = [], panels: NodeData[] = [];
      for (const [key, value] of Object.entries((a.inputs && typeof a.inputs === 'object' ? a.inputs : {}) as Record<string, any>)) {
        const i = findPort(ports, key, 'input', d.name);
        const sources = Array.isArray(value) && value.every(x => x && typeof x === 'object' && 'from' in x) ? value : value && typeof value === 'object' && !Array.isArray(value) && 'from' in value ? [value] : null;
        if (!sources) {
          const list = ports[i].access === 'item' && CONST_TYPES.has(ports[i].type) ? listOf(ports[i], value) : null;
          if (list) {
            // Several values for an input that takes one at a time: a Panel with one value per line, as a person would do it.
            const text = list.map(x => { const c = constant(ports[i], x, d.name); return String(c); }).join('\n');
            if (text.length > MAX_TEXT) reject('That list is too long.');
            const b = makeNode('param.panel', n.x - 230, n.y + 60 * panels.length); b.label = `${n.label ?? d.name}: ${ports[i].name}`; b.state.text = text;
            panels.push(b); wires.push({ from: b.id, out: 0, inp: i }); continue;
          }
          n.consts[ports[i].name] = constant(ports[i], value, d.name); continue;
        }
        for (const s of sources) {
          const src = node(h, s.from), so = portsOf(src, p).outputs, first = so.findIndex(x => typesCompatible(x.type, ports[i].type)), o = s.output === undefined ? (first >= 0 ? first : reject(`No output of ${label(h, src)} fits ${d.name}.${ports[i].name} (${ports[i].type}). Its outputs are: ${so.map(x => `${x.name} (${x.type})`).join(', ')}.`)) : findPort(so, s.output, 'output', label(h, src));
          if (!typesCompatible(so[o].type, ports[i].type)) reject(`Cannot wire ${label(h, src)}.${so[o].name} (${so[o].type}) into ${d.name}.${ports[i].name} (${ports[i].type}).`);
          wires.push({ from: src.id, out: o, inp: i });
        }
      }
      h.mutate(q => { q.graph.nodes.push(...panels, n); for (const w of wires) q.graph.wires.push({ id: newId('w'), from: w.from, out: w.out, to: n.id, inp: w.inp }); });
      const si = p.units === 'US' ? ports.filter((x, i) => sizedForSI(x) && n.consts[x.name] === undefined && !wires.some(w => w.inp === i)) : [];
      const slips = ports.map(x => unitSlip(x, n.consts[x.name], p.units)).filter((x): x is string => !!x);
      const same = n.label ? taken.filter(x => x.id !== n.id && x.label?.toLowerCase() === n.label!.toLowerCase()) : [];
      return { result: {
        id: n.id, inputs: ports.map(x => x.name), outputs: (d.ports ? d.ports(n, p) : d).outputs.map(x => x.name),
        panels: panels.length ? panels.map(b => ({ id: b.id, label: b.label })) : undefined,
        unusual: slips.length ? slips : undefined,
        check: si.length ? `This is a US project and these inputs still have defaults sized for SI: ${si.map(x => `${x.name} = ${formatValue(x.default)} ${unitLabel(x, 'US')}`).join(', ')}. Set the ones that matter with set_parameter.` : undefined,
        note: same.length ? `The label "${n.label}" is also used by ${same[0].id}, so refer to these components by id.` : undefined,
      }, action: `+ ${n.label ?? d.name}`, touched: [...panels.map(b => b.id), n.id] };
    }
    case 'set_parameter': {
      const n = node(h, a.id), d = registry.get(n.type)!;
      if (isBlocked(n.type)) reject('This component cannot be changed by the assistant.');
      const key = String(a.name ?? '');
      if (key === 'label') { if (typeof a.value !== 'string' || a.value.length > 80) reject('A label must be short text.'); h.mutate(q => { q.graph.nodes.find(x => x.id === n.id)!.label = a.value; }); return { result: { ok: true }, action: `rename ${d.name} to "${a.value}"`, touched: [n.id] }; }
      const ports = portsOf(n, p).inputs, i = ports.findIndex(x => x.name.toLowerCase() === key.toLowerCase() || x.nick.toLowerCase() === key.toLowerCase());
      if (i >= 0) {
        const v = constant(ports[i], a.value, label(h, n)), wire = p.graph.wires.find(w => w.to === n.id && w.inp === i), src = wire && p.graph.nodes.find(x => x.id === wire.from);
        h.mutate(q => { q.graph.nodes.find(x => x.id === n.id)!.consts[ports[i].name] = v; });
        return { result: { ok: true, note: src ? `Input "${ports[i].name}" is wired from ${label(h, src)} (${src.id}), so the wire still decides its value. Change that component, or disconnect the wire.` : unitSlip(ports[i], v, p.units) ?? undefined }, action: `${label(h, n)}.${ports[i].name} = ${formatValue(v)}`, touched: [n.id] };
      }
      if (d.state && key in d.state) {
        const v = setting(d, n, key, a.value);
        h.mutate(q => { q.graph.nodes.find(x => x.id === n.id)!.state[key] = v; });
        return { result: { ok: true }, action: `${label(h, n)}: ${key} = ${typeof v === 'string' ? JSON.stringify(v.length > 40 ? v.slice(0, 40) + '…' : v) : formatValue(v)}`, touched: [n.id] };
      }
      return reject(`${d.name} has no input or setting called "${key}".${meant(key, [...ports.map(x => x.name), ...Object.keys(d.state ?? {})])} Inputs: ${ports.map(x => x.name).join(', ') || '(none)'}. Settings: ${Object.keys(d.state ?? {}).join(', ') || '(none)'}.`);
    }
    case 'connect': {
      const from = node(h, a.from_id), to = node(h, a.to_id);
      if (isBlocked(to.type) || isBlocked(from.type)) reject('This component cannot be wired by the assistant.');
      const so = portsOf(from, p).outputs, ti = portsOf(to, p).inputs, o = findPort(so, a.output, 'output', label(h, from)), i = findPort(ti, a.input, 'input', label(h, to));
      if (!typesCompatible(so[o].type, ti[i].type)) reject(`Cannot wire ${label(h, from)}.${so[o].name} (${so[o].type}) into ${label(h, to)}.${ti[i].name} (${ti[i].type}).`);
      if (wouldCycle(p.graph, from.id, to.id)) reject('That wire would create a loop, which a graph cannot evaluate.');
      h.mutate(q => {
        if (!a.add) q.graph.wires = q.graph.wires.filter(w => !(w.to === to.id && w.inp === i));
        if (!q.graph.wires.some(w => w.from === from.id && w.out === o && w.to === to.id && w.inp === i)) q.graph.wires.push({ id: newId('w'), from: from.id, out: o, to: to.id, inp: i });
      });
      return { result: { ok: true }, action: `connect ${label(h, from)}.${so[o].name} → ${label(h, to)}.${ti[i].name}`, touched: [from.id, to.id] };
    }
    case 'disconnect': {
      const to = node(h, a.to_id), ti = portsOf(to, p).inputs, i = findPort(ti, a.input, 'input', label(h, to));
      let o = -1, src = ''; if (a.from_id !== undefined) { const from = node(h, a.from_id); src = from.id; o = a.output === undefined ? -2 : findPort(portsOf(from, p).outputs, a.output, 'output', label(h, from)); }
      const hit = (w: { from: string; out: number; to: string; inp: number }) => w.to === to.id && w.inp === i && (a.from_id === undefined || (w.from === src && (o === -2 || w.out === o)));
      const n = p.graph.wires.filter(hit).length;
      if (!n) reject(`There is no such wire into ${label(h, to)}.${ti[i].name}.`);
      h.mutate(q => { q.graph.wires = q.graph.wires.filter(w => !hit(w)); });
      return { result: { ok: true, removed: n }, action: `disconnect ${label(h, to)}.${ti[i].name}`, touched: [to.id] };
    }
    case 'delete_component': {
      const n = node(h, a.id), nm = label(h, n);
      h.mutate(q => { q.graph.nodes = q.graph.nodes.filter(x => x.id !== n.id); q.graph.wires = q.graph.wires.filter(w => w.from !== n.id && w.to !== n.id); for (const g of q.graph.groups) g.nodes = g.nodes.filter(x => x !== n.id); q.graph.groups = q.graph.groups.filter(g => g.nodes.length); });
      return { result: { ok: true }, action: `− ${nm}` };
    }
    case 'arrange': {
      if (a.ids !== undefined && (!Array.isArray(a.ids) || a.ids.some((x: unknown) => typeof x !== 'string'))) reject('"ids" must be a list of component ids.');
      const pos = arrangeGraph(p.graph, a.ids?.map((id: string) => node(h, id).id));
      h.mutate(q => { for (const n of q.graph.nodes) { const t = pos.get(n.id); if (t) { n.x = t.x; n.y = t.y; } } });
      return { result: { ok: true, arranged: pos.size }, action: `arrange ${pos.size} components` };
    }
    case 'compare_designs': return compareTool(h, a);
    case 'import_file': return importFile(h, a);
    case 'run_analysis': {
      await h.settle();
      const q = h.project(), issues: Record<string, unknown>[] = []; let ok = 0;
      for (const n of q.graph.nodes) { const st = h.engine.status(n.id); if (st.state === 'error' || st.state === 'warning') issues.push({ id: n.id, type: n.type, label: n.label, state: st.state, messages: st.messages }); else if (st.state === 'ok') ok++; }
      for (const n of q.graph.nodes) for (const t of h.engine.outputs(n.id)) { const r = t?.first?.(); if (isResult(r) && r.messages.length && !issues.some(x => x.id === n.id)) issues.push({ id: n.id, type: n.type, label: n.label, state: 'warning', messages: r.messages }); }
      // What only waits for a component with an error is named, not explained again.
      const errors = issues.filter(x => x.state === 'error').length, idle = errors ? issues.filter(x => x.state === 'warning' && (x.messages as string[]).every(m => /has no data\. Connect a wire/.test(m)) && q.graph.wires.some(w => w.to === x.id)) : [];
      const shown = issues.filter(x => !idle.includes(x)).sort((x, y) => Number(y.state === 'error') - Number(x.state === 'error')), seen = new Set<string>();
      for (const x of shown) { const m = (x.messages as string[]).filter(t => !seen.has(t)); m.forEach(t => seen.add(t)); x.messages = m.length ? m : ['As above.']; }
      const more = shown.length > 15 ? shown.length - 15 : 0;
      return { result: { status: errors ? 'errors' : issues.length ? 'warnings' : 'ok', components: q.graph.nodes.length, solved: ok, errors, warnings: issues.length - errors, issues: shown.slice(0, 15), more: more || undefined, waiting: idle.length ? `${idle.map(x => x.label ?? x.type).join(', ')}: no data until the errors are corrected` : undefined }, action: `run analysis: ${errors ? errors + ' error(s)' : issues.length ? issues.length + ' warning(s)' : 'no errors or warnings'}` };
    }
    case 'get_results': {
      await h.settle();
      const q = h.project();
      if (a.id !== undefined) return { result: outputsOf(h, node(h, a.id)) };
      const found: Record<string, unknown>[] = [];
      for (const n of q.graph.nodes) { const ports = portsOf(n, q).outputs; h.engine.outputs(n.id).forEach((t, i) => { const r = t?.first?.(); if (isResult(r) && ports[i]?.type === 'result') found.push({ id: n.id, type: n.type, label: n.label, result: summarizeResult(r, q.units) }); }); }
      if (!found.length) reject('There is no analysis result on the canvas yet. Add an analysis component (for example fe.static) and run it.');
      return { result: { source: 'Nodal solver', results: found } };
    }
    case 'load_template': {
      const key = String(a.name ?? '').toLowerCase(), t = ALL_TEMPLATES.find(x => x.id === key || x.title.toLowerCase() === key);
      if (!t) return a.name ? reject(`Unknown template "${a.name}". Templates: ${ALL_TEMPLATES.map(x => x.id).join(', ')}.`) : { result: { templates: ALL_TEMPLATES.map(x => ({ name: x.id, title: x.title, summary: x.summary })) } };
      const g = templateGraph(t, p.units), map = new Map<string, string>(), dy = (p.graph.nodes.length ? Math.max(...p.graph.nodes.map(n => n.y)) + 160 : 0);
      const nodes = g.nodes.map(n => { const id = newId(); map.set(n.id, id); return { ...n, id, y: n.y + dy }; });
      h.mutate(q => { q.graph.nodes.push(...nodes); for (const w of g.wires) q.graph.wires.push({ ...w, id: newId('w'), from: map.get(w.from)!, to: map.get(w.to)! }); for (const gr of g.groups) q.graph.groups.push({ ...gr, id: newId('g'), nodes: gr.nodes.map(x => map.get(x)!) }); });
      return { result: { ok: true, components: nodes.map(n => ({ id: n.id, type: n.type, label: n.label, ...(n.type === 'param.slider' ? { value: n.state.value, min: n.state.min, max: n.state.max } : {}) })) }, action: `+ template "${t.title}"`, touched: nodes.map(n => n.id) };
    }
    case 'load_example': {
      const key = String(a.name ?? '').toLowerCase(), ex = EXAMPLES.find(x => x.id === key || x.title.toLowerCase() === key);
      if (!ex) return a.name ? reject(`Unknown example "${a.name}". Use load_example with no name to list them.`) : { result: { examples: EXAMPLES.filter(x => !x.id.startsWith('bench-')).map(x => ({ name: x.id, title: x.title, summary: x.summary })) } };
      const np = ex.build().project;
      h.mutate(q => { q.graph = np.graph; q.name = np.name; q.description = np.description; q.units = np.units; q.clusters = np.clusters; });
      return { result: { ok: true, title: ex.title, description: np.description, units: np.units, note: np.units !== p.units ? `This example is in ${np.units} units, and the project now is too: use ${np.units} values from here on.` : undefined, components: np.graph.nodes.length, sliders: np.graph.nodes.filter(n => n.type === 'param.slider').map(n => ({ id: n.id, label: n.label, value: n.state.value })) }, action: `open example "${ex.title}"`, touched: np.graph.nodes.map(n => n.id) };
    }
    default: return reject(`Unknown tool "${name}".`);
  }
}
