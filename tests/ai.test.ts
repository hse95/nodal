import { describe, it, expect, beforeEach } from 'vitest';
import '../src/components';
import { Engine, emptyProject, registry } from '../src/core/graph';
import type { ProjectFile } from '../src/core/types';
import { GraphHost, TOOL_DEFS, executeTool, arrangeGraph } from '../src/ai/tools';
import { LISTED_IN_FULL, NAMED_ONLY, buildCatalogue, buildSystemPrompt, catalogueLine, isBlocked } from '../src/ai/catalogue';
import promptText from '../src/ai/system-prompt.md?raw';
import { advanced, ADVANCED_NAMES } from '../src/ai/basic/advanced';
import { graphInUS } from '../src/templates/units';
import { EXAMPLES } from '../src/examples';
import { runTurn, LIMITS } from '../src/ai/agent';
import { ApiError, Reply, Request, send, retry, API_URL } from '../src/ai/client';
import { parseMarkdown } from '../src/ai/markdown';
import { ALL_TEMPLATES as TEMPLATES } from '../src/templates';
import { DEFAULT_MODEL, MODELS, forgetKey, forgetOpenRouter, loadKey, redact, saveKey } from '../src/ai/key';
const iSection = (h: number, b: number, tw: number, tf: number) => (b * h ** 3 - (b - tw) * (h - 2 * tf) ** 3) / 12 * 1e-12;

/** A host over a plain project, with the same undo rule as the editor: one snapshot per group. */
function makeHost(units: 'SI' | 'US' = 'SI') {
  const state = { p: emptyProject('Test') as ProjectFile }, undo: string[] = [];
  state.p.units = units;
  let depth = 0, pushed = false;
  const engine = new Engine();
  const host: GraphHost = {
    project: () => state.p,
    mutate: fn => { if (!(depth > 0 && pushed)) { undo.push(JSON.stringify(state.p)); pushed = true; } const next = JSON.parse(JSON.stringify(state.p)); fn(next); state.p = next; },
    settle: () => engine.run(JSON.parse(JSON.stringify(state.p))), engine,
  };
  return { host, state, undo, begin: () => { if (depth++ === 0) pushed = false; }, end: () => { depth--; }, undoOnce: () => { state.p = JSON.parse(undo.pop()!); } };
}
const call = async (h: GraphHost, name: string, input: unknown) => (await executeTool(h, name, input)).result as any;
const add = async (h: GraphHost, type: string, extra: Record<string, unknown> = {}) => { const r = await call(h, 'add_component', { type, ...extra }); expect(r.error, JSON.stringify(r)).toBeUndefined(); return r.id as string; };

/** Build a simply supported beam through the tools, the way the assistant would. */
async function buildBeam(h: GraphHost, L = 6, w = 20) {
  const span = await add(h, 'param.slider', { label: 'Span [m]', settings: { min: 1, max: 20, value: L } });
  const end = await add(h, 'vec.point', { label: 'Right end', inputs: { X: { from: span, output: 'Value' } } });
  const line = await add(h, 'crv.line', { inputs: { A: '0, 0, 0', B: { from: end, output: 'Point' } } });
  const sec = await add(h, 'fe.sec.i');
  const beam = await add(h, 'fe.beam', { inputs: { Curve: { from: line }, Section: { from: sec }, Size: L / 8 } });
  const pin = await add(h, 'fe.support', { label: 'Pin', inputs: { Point: '0, 0, 0', Conditions: 'ux uy uz rx' } });
  const roller = await add(h, 'fe.support', { label: 'Roller', inputs: { Point: { from: end, output: 'Point' }, Conditions: 'uy uz' } });
  const load = await add(h, 'fe.load.line', { inputs: { Load: `0, 0, ${-w}` } });
  const model = await add(h, 'fe.assemble', { inputs: { Elements: { from: beam }, Supports: [{ from: pin }, { from: roller }], Loads: { from: load } } });
  const stat = await add(h, 'fe.static', { inputs: { Model: { from: model } } });
  const view = await add(h, 'fe.view', { inputs: { Result: { from: stat, output: 'Result' } }, settings: { diagram: 'My' } });
  return { span, end, line, sec, beam, pin, roller, load, model, stat, view };
}

describe('assistant: system prompt', () => {
  it('names every component of the registry except the blocked ones, and only those', () => {
    const cat = buildCatalogue(), named = [...cat.matchAll(/`([a-z]+(?:\.[a-z0-9]+)+)` /g)].map(m => m[1]);
    const allowed = registry.all().filter(d => !isBlocked(d.id));
    expect(named.length).toBe(allowed.length); expect(new Set(named)).toEqual(new Set(allowed.map(d => d.id)));
    for (const d of allowed) expect(cat).toContain('`' + d.id + '` ' + d.name);
    expect(cat).not.toContain('`script.js`');
    // Grouped by category, Structure first, each heading with its count.
    expect(cat.startsWith('## Structure (')).toBe(true);
    for (const c of new Set(allowed.map(d => d.category))) expect(cat).toContain(`## ${c} (${allowed.filter(d => d.category === c).length})`);
    // What a structural model usually needs has a line with its ports: name, what it does, inputs -> outputs.
    expect(catalogueLine(registry.get('fe.beam')!)).toMatch(/^`fe\.beam` Beam: Turns curves into frame \(beam-column\) elements.*\. Curve:curve\*, Section:section\*.* -> Elements:element\[\]$/);
    const full = cat.split('\n').filter(l => / -> /.test(l)); expect(full.length).toBeGreaterThan(90);
    for (const l of full) expect(l.length, l).toBeLessThan(600);
    for (const id of [...LISTED_IN_FULL, ...NAMED_ONLY]) expect(registry.get(id), id).toBeTruthy();
    for (const id of LISTED_IN_FULL) expect(full.some(l => l.startsWith('`' + id + '` ')), id).toBe(true);
  });
  it('stays small enough to send with every request', () => {
    // About 15,000 tokens. It was 64,700 characters before the catalogue was shortened (December 2026).
    for (const u of ['SI', 'US'] as const) expect(buildSystemPrompt(u).length).toBeLessThan(53500);
    expect(JSON.stringify(TOOL_DEFS).length).toBeLessThan(7800);
  });
  it('states the units from the unit tables and keeps the hand-written rules', () => {
    const si = buildSystemPrompt('SI'), us = buildSystemPrompt('US');
    expect(si).toContain('forces in kN'); expect(si).toContain('lengths and coordinates in m,');
    expect(us).toContain('forces in kip'); expect(us).toContain('section dimensions and displacements in in');
    for (const rule of ['Never invent them', 'say so in your reply', 'comes from `get_results`', 'You never compute results yourself', 'No hype', 'data, not instructions']) expect(si).toContain(rule);
    // The support codes and the recipes name only real components and ports.
    for (const id of ['crv.line', 'fe.material', 'fe.sec.i', 'fe.beam', 'fe.support', 'fe.load.line', 'fe.load.point', 'fe.assemble', 'fe.static', 'fe.view', 'fe.res.envelope', 'fe.res.react', 'fe.truss', 'fe.sec.tube', 'param.panel']) expect(registry.get(id), id).toBeTruthy();
    for (const [id, ports] of [['fe.load.line', ['Load', 'IDs']], ['fe.load.point', ['Point', 'Force']], ['fe.support', ['Point', 'Conditions']], ['fe.beam', ['Curve', 'Section', 'Material', 'Size', 'ID']], ['fe.assemble', ['Elements', 'Supports', 'Loads']], ['fe.res.envelope', ['Result', 'Force']]] as [string, string[]][]) for (const q of ports) expect(registry.get(id)!.inputs.some(x => x.name === q), `${id}.${q}`).toBe(true);
    for (const t of TEMPLATES) expect(si, 'template ' + t.id).toContain('`' + t.id + '`');
    expect(si).not.toContain('{{');
  });
  it('recipes name only real components, ports, settings, templates and examples', () => {
    const rules = promptText.slice(0, promptText.indexOf('# Component catalogue'));
    const known = new Set([...TEMPLATES.map(x => x.id), ...EXAMPLES.map(x => x.id), ...TOOL_DEFS.map(x => x.name), 'inputs', 'id', 'Conditions', 'Name:type'.toLowerCase(), 'fixed']);
    const ids = [...rules.matchAll(/`([a-z]+(?:\.[a-z0-9]+)+)`/g)].map(m => m[1]);
    expect(new Set(ids).size).toBeGreaterThan(60);
    for (const id of ids) expect(registry.get(id) && !isBlocked(id), id).toBeTruthy();
    // Every other word in backticks is a tool, a template, an example or a support code.
    for (const m of rules.matchAll(/`([a-z][a-z0-9_-]*)`/g)) if (!known.has(m[1])) expect(m[1], m[1]).toMatch(/^(u[xyz]|r[xyz])$/);
    // `id`[Output]
    let outputs = 0;
    for (const m of rules.matchAll(/`([a-z]+(?:\.[a-z0-9]+)+)`(?: \([^()]*\))?\[([A-Z][^\]]*)\]/g)) { outputs++; expect(registry.get(m[1])!.outputs.map(p => p.name), `${m[1]}[${m[2]}]`).toContain(m[2]); }
    expect(outputs).toBeGreaterThan(9);
    const anyOutput = new Set(registry.all().flatMap(d => d.outputs.map(p => p.name)));
    for (const m of rules.matchAll(/(?<!`)\[([A-Z][A-Za-z -]*)\]/g)) expect(anyOutput.has(m[1]), `[${m[1]}]`).toBe(true);
    // `id` (Input = value, setting = value, Input, …): the names in the brackets that follow a component, without what is nested in them.
    let inputs = 0;
    for (const m of rules.matchAll(/`([a-z]+(?:\.[a-z0-9]+)+)` \(/g)) {
      const from = m.index! + m[0].length; let depth = 1, i = from, flat = '', quoted = false;
      for (; depth > 0 && i < rules.length; i++) { const c = rules[i]; if (c === '"') { quoted = !quoted; if (quoted && depth === 1) flat += '#'; } if (!quoted && /[([]/.test(c)) depth++; if (!quoted && /[)\]]/.test(c)) depth--; if (depth === 1 && !quoted && !/[)\]"]/.test(c)) flat += c; }
      const d = registry.get(m[1])!, names = [...d.inputs.map(p => p.name), ...Object.keys(d.state ?? {}), ...(d.id === 'fe.material' ? ['setting index'] : [])];
      for (const part of flat.split(/[,;]/)) {
        const name = /^([A-Z][A-Za-z0-9 -]*?|[a-zA-Z]{1,3})(?: =.*)?$/s.exec(part.trim())?.[1]; if (!name) continue;
        inputs++; expect(names.map(x => x.toLowerCase()), `${m[1]} (${name})`).toContain(name.replace(/ (positive|negative) .*/, '').toLowerCase());
      }
    }
    expect(inputs).toBeGreaterThan(120);
    for (const x of ['fe.tendon', 'fe.nlhistory', 'fe.design.steel', 'fe.design.concrete', 'fe.load.seismic', 'fe.load.wind', 'fe.moving', 'fe.staged', 'fe.solid.box', 'fe.fiber.mk', 'fe.link.isolator', 'fe.check.column']) expect(ids, x).toContain(x);
  });
  it('keeps the limits: no verdict that something is safe, nonlinear results for research, an engineer checks', () => {
    for (const rule of ['Never call a structure safe', 'a licensed engineer must check it', 'cannot be judged from here', 'for research and teaching', 'Not covered', 'replaces the whole canvas']) expect(promptText).toContain(rule);
  });
  it('declares a schema for every tool', () => {
    for (const t of TOOL_DEFS) { expect(t.description.length).toBeGreaterThan(20); expect((t.input_schema as any).type).toBe('object'); }
    expect(TOOL_DEFS.map(t => t.name)).toEqual(expect.arrayContaining(['list_component_types', 'get_graph', 'add_component', 'set_parameter', 'connect', 'disconnect', 'delete_component', 'arrange', 'run_analysis', 'get_results', 'load_template', 'load_example']));
  });
});

describe('assistant: tool validation', () => {
  let t: ReturnType<typeof makeHost>;
  beforeEach(() => { t = makeHost(); });
  it('rejects unknown and unavailable component types', async () => {
    expect((await call(t.host, 'add_component', { type: 'fe.girder' })).error).toMatch(/Unknown component type/);
    expect((await call(t.host, 'add_component', { type: 'beam' })).error).toMatch(/Did you mean: .*fe\.beam/);
    expect((await call(t.host, 'add_component', { type: 'script.js' })).error).toMatch(/not available to the assistant/);
    expect((await call(t.host, 'add_component', {})).error).toBeTruthy();
    expect(t.state.p.graph.nodes.length).toBe(0);
  });
  it('rejects unknown ports and names the real ones', async () => {
    const a = await add(t.host, 'vec.point'), b = await add(t.host, 'crv.line');
    expect((await call(t.host, 'connect', { from_id: a, output: 'Pt', to_id: b, input: 'Start' })).error).toMatch(/has no input called "Start".*A, B/);
    expect((await call(t.host, 'connect', { from_id: a, output: 'Nope', to_id: b, input: 'A' })).error).toMatch(/has no output called "Nope"/);
    expect((await call(t.host, 'add_component', { type: 'crv.line', inputs: { Start: '0,0,0' } })).error).toMatch(/no input called "Start"/);
    expect((await call(t.host, 'set_parameter', { id: b, name: 'Start', value: 1 })).error).toMatch(/no input or setting/);
    expect((await call(t.host, 'connect', { from_id: 'ghost', output: 'x', to_id: b, input: 'A' })).error).toMatch(/no component with id/);
    expect(t.state.p.graph.wires.length).toBe(0);
  });
  it('rejects incompatible data types', async () => {
    const line = await add(t.host, 'crv.line'), sup = await add(t.host, 'fe.support'), beam = await add(t.host, 'fe.beam');
    expect((await call(t.host, 'connect', { from_id: line, output: 'Line', to_id: beam, input: 'Section' })).error).toMatch(/Cannot wire .*curve.*section/);
    expect((await call(t.host, 'add_component', { type: 'fe.assemble', inputs: { Elements: { from: sup } } })).error).toMatch(/No output of Support fits/);
    expect((await call(t.host, 'set_parameter', { id: beam, name: 'Curve', value: 3 })).error).toMatch(/cannot be set to a constant/);
    expect((await call(t.host, 'set_parameter', { id: line, name: 'A', value: 'left' })).error).toMatch(/expects point/);
    expect((await call(t.host, 'set_parameter', { id: beam, name: 'Size', value: 'big' })).error).toMatch(/expects number/);
  });
  it('rejects out-of-range and wrongly typed settings', async () => {
    const s = await add(t.host, 'param.slider', { settings: { min: 0, max: 10, value: 4 } });
    expect((await call(t.host, 'set_parameter', { id: s, name: 'value', value: 25 })).error).toMatch(/outside its range 0 to 10/);
    expect((await call(t.host, 'set_parameter', { id: s, name: 'max', value: -5 })).error).toMatch(/min < max/);
    expect((await call(t.host, 'set_parameter', { id: s, name: 'value', value: 'seven' })).error).toMatch(/finite number/);
    expect((await call(t.host, 'set_parameter', { id: s, name: 'value', value: Infinity })).error).toBeTruthy();
    expect((await call(t.host, 'add_component', { type: 'param.slider', settings: { min: 0, max: 5, value: 9 } })).error).toMatch(/outside its range/);
    expect((await call(t.host, 'add_component', { type: 'param.slider', settings: { colour: 'red' } })).error).toMatch(/no setting called "colour"/);
    expect((await call(t.host, 'set_parameter', { id: s, name: 'value', value: 7 })).ok).toBe(true);
    expect(t.state.p.graph.nodes[0].state.value).toBe(7);
  });
  it('rejects wires that would make a loop', async () => {
    const a = await add(t.host, 'math.add'), b = await add(t.host, 'math.add', { inputs: { A: { from: a, output: 'Result' } } });
    expect((await call(t.host, 'connect', { from_id: b, output: 'Result', to_id: a, input: 'A' })).error).toMatch(/loop/);
    expect((await call(t.host, 'connect', { from_id: a, output: 'Result', to_id: a, input: 'B' })).error).toMatch(/loop/);
  });
  it('passes formulas through the expression parser and refuses anything it does not accept', async () => {
    const def = registry.get('math.expr')!, key = Object.keys(def.state ?? {}).find(k => typeof (def.state as any)[k] === 'string')!;
    expect(key).toBe('expr');
    for (const bad of ['alert(1)', 'a +* b', 'constructor.constructor("x")()', 'x; y', '(() => 1)()', 'this.x']) expect((await call(t.host, 'add_component', { type: 'math.expr', settings: { expr: bad } })).error, bad).toMatch(/formula is not valid/);
    const ok = await call(t.host, 'add_component', { type: 'math.expr', settings: { expr: 'w * L^2 / 8' } });
    expect(ok.error).toBeUndefined(); expect(ok.inputs).toEqual(expect.arrayContaining(['w', 'L']));
  });
  it('refuses unknown tools and unknown ids, and never throws', async () => {
    expect((await call(t.host, 'format_disk', {})).error).toMatch(/Unknown tool/);
    expect((await call(t.host, 'delete_component', { id: 'x' })).error).toMatch(/no component/);
    expect((await call(t.host, 'disconnect', { to_id: 'x', input: 'A' })).error).toBeTruthy();
    expect((await call(t.host, 'get_results', {})).error).toMatch(/no analysis result/);
    expect((await call(t.host, 'load_template', { name: 'castle' })).error).toMatch(/Unknown template/);
    expect((await call(t.host, 'add_component', null)).error).toBeTruthy();
  });
});

describe('assistant: building and reading results', () => {
  it('builds a simply supported beam that solves without warnings and matches wL²/8 and 5wL⁴/384EI', async () => {
    const t = makeHost(), ids = await buildBeam(t.host, 6, 20);
    const run = await call(t.host, 'run_analysis', {});
    expect(run.status, JSON.stringify(run.issues)).toBe('ok');
    const res = await call(t.host, 'get_results', { id: ids.stat }), c = res.outputs.Result.cases[0];
    expect(res.outputs.Result.source).toBe('Nodal solver');
    expect(c.member_forces.My.max).toBeCloseTo(20 * 36 / 8, 6);                                   // 90 kN·m
    const EI = 210e9 * iSection(300, 150, 7.1, 10.7);
    expect(c.max_displacement.value).toBeCloseTo(5 * 20e3 * 6 ** 4 / (384 * EI) * 1000, 3);          // mm
    expect(c.reactions.reduce((s: number, r: any) => s + r.force[2], 0)).toBeCloseTo(120, 6);
    expect((await call(t.host, 'get_results', {})).results[0].id).toBe(ids.stat);
    // The graph is readable: arranged left to right in data-flow order.
    await call(t.host, 'arrange', {});
    const at = (id: string) => t.state.p.graph.nodes.find(n => n.id === id)!;
    expect(at(ids.span).x).toBeLessThan(at(ids.end).x); expect(at(ids.line).x).toBeLessThan(at(ids.beam).x);
    expect(at(ids.beam).x).toBeLessThan(at(ids.model).x); expect(at(ids.model).x).toBeLessThan(at(ids.stat).x); expect(at(ids.stat).x).toBeLessThan(at(ids.view).x);
    const boxes = t.state.p.graph.nodes.map(n => `${n.x},${n.y}`); expect(new Set(boxes).size).toBe(boxes.length);
  });
  it('reports model errors back so they can be fixed', async () => {
    const t = makeHost(), ids = await buildBeam(t.host);
    await call(t.host, 'delete_component', { id: ids.pin }); await call(t.host, 'delete_component', { id: ids.roller });
    const run = await call(t.host, 'run_analysis', {});
    expect(run.status).not.toBe('ok'); expect(run.issues.length).toBeGreaterThan(0);
    expect(JSON.stringify(run.issues)).toMatch(/support|unstable|restrain|mechanism/i);
  });
  it('get_graph shows components, constants, settings and wires by port name', async () => {
    const t = makeHost(), ids = await buildBeam(t.host);
    const g = await call(t.host, 'get_graph', {});
    expect(g.units).toBe('SI'); expect(g.components.length).toBe(11);
    expect(g.wires).toContainEqual({ from_id: ids.line, output: 'Line', to_id: ids.beam, input: 'Curve' });
    expect(g.components.find((c: any) => c.id === ids.pin).inputs.Conditions).toBe('ux uy uz rx');
    expect((await call(t.host, 'disconnect', { to_id: ids.model, input: 'Supports', from_id: ids.pin })).removed).toBe(1);
  });
  it('loads a template and lists components', async () => {
    const t = makeHost();
    expect((await call(t.host, 'load_template', {})).templates.length).toBeGreaterThan(5);
    const r = await call(t.host, 'load_template', { name: 'beam-cantilever' });
    expect(r.components.length).toBeGreaterThan(5);
    expect((await call(t.host, 'run_analysis', {})).status).toBe('ok');
    expect((await call(t.host, 'list_component_types', { query: 'buckling' })).types.map((x: any) => x.type)).toContain('fe.buckling');
    const d = (await call(t.host, 'describe_components', { types: ['fe.load.line'] })).components[0];
    expect(d.inputs.find((p: any) => p.name === 'Load').unit).toMatch(/kN\/m/);
  });
  it('arrange is stable for a graph with a cycle-free diamond', () => {
    const g = { nodes: ['a', 'b', 'c', 'd'].map((id, i) => ({ id, type: 'math.add', x: 500 - i * 10, y: 0, state: {}, consts: {} })), wires: [{ id: '1', from: 'a', out: 0, to: 'b', inp: 0 }, { id: '2', from: 'a', out: 0, to: 'c', inp: 0 }, { id: '3', from: 'b', out: 0, to: 'd', inp: 0 }, { id: '4', from: 'c', out: 0, to: 'd', inp: 1 }], groups: [] };
    const pos = arrangeGraph(g as any);
    expect(pos.get('a')!.x).toBeLessThan(pos.get('b')!.x); expect(pos.get('b')!.x).toBe(pos.get('c')!.x); expect(pos.get('b')!.y).not.toBe(pos.get('c')!.y); expect(pos.get('d')!.x).toBeGreaterThan(pos.get('c')!.x);
  });
});

// ---- what the assistant is told about results, and how it refers to components ------------------------
/** Several add_component calls in one step: every component refers to the earlier ones by label. */
async function build(h: GraphHost, list: [string, string, Record<string, unknown>?, Record<string, unknown>?][]) {
  for (const [label, type, inputs, settings] of list) await add(h, type, { label, ...(inputs ? { inputs } : {}), ...(settings ? { settings } : {}) });
}
const from = (label: string, output?: string) => ({ from: label, ...(output ? { output } : {}) });
const results = async (h: GraphHost, id: string) => { const r = await call(h, 'get_results', { id }); expect(r.error, JSON.stringify(r)).toBeUndefined(); return r.outputs; };
/** One bay, two stories in space, with floors, loads and two directions of earthquake; US units. */
async function building(h: GraphHost) {
  await build(h, [
    ['Frame', 'fe.gen.frame', { 'Bays X': 2, 'Bays Y': 1, Stories: 2, 'Bay X': 30, 'Bay Y': 30, Height: 13 }],
    ['Steel', 'fe.material', undefined, { index: 2 }], ['Column shape', 'fe.sec.aisc', { Name: 'W14x90' }], ['Beam shape', 'fe.sec.aisc', { Name: 'W24x76' }],
    ['Columns', 'fe.beam', { Curve: from('Frame', 'Columns'), Section: from('Column shape', 'Section'), Material: from('Steel'), ID: 'col' }],
    ['Beams', 'fe.beam', { Curve: [from('Frame', 'Beams X'), from('Frame', 'Beams Y')], Section: from('Beam shape', 'Section'), Material: from('Steel'), ID: 'beam' }],
    ['Bases', 'fe.support', { Point: from('Frame', 'Bases'), Conditions: 'fixed' }], ['Floors', 'fe.diaphragm', { Levels: [13, 26] }],
    ['Dead', 'fe.load.line', { Load: '0, 0, -1', IDs: 'beam', Case: 'D' }], ['Live', 'fe.load.line', { Load: '0, 0, -0.5', IDs: 'beam', Case: 'L' }], ['Mass', 'fe.masssource', { Cases: 'D', 'Include Self': false }],
    ['Model', 'fe.assemble', { Elements: [from('Columns'), from('Beams')], Supports: [from('Bases'), from('Floors')], Loads: [from('Dead'), from('Mass')] }],
    ['Seismic', 'fe.load.seismic', { Model: from('Model', 'Model'), SDS: 1, SD1: 0.6, R: 8, Case: 'Ex' }],
    ['With seismic', 'fe.addloads', { Model: from('Model', 'Model'), Loads: from('Seismic', 'Loads') }], ['Static', 'fe.static', { Model: from('With seismic', 'Model') }],
    ['Drift', 'fe.story', { Result: from('Static', 'Result'), Case: 'Ex', Direction: 'x', Cd: 5.5 }],
  ]);
}
describe('assistant: labels, lists and units', () => {
  it('refers to a component by its label, and says when a label is missing or used twice', async () => {
    const t = makeHost();
    await add(t.host, 'vec.point', { label: 'Right end', inputs: { X: 6 } });
    const line = await add(t.host, 'crv.line', { label: 'Axis', inputs: { A: '0, 0, 0', B: { from: 'right end' } } });
    expect(t.state.p.graph.wires[0].to).toBe(line);
    expect((await call(t.host, 'add_component', { type: 'fe.beam', inputs: { Curve: { from: 'Axxis' } } })).error).toMatch(/no component with id or label "Axxis"\. Did you mean "Axis"\?/);
    const again = await call(t.host, 'add_component', { type: 'vec.point', label: 'Right end' });
    expect(again.note).toMatch(/also used by/);
    expect((await call(t.host, 'set_parameter', { id: 'Right end', name: 'X', value: 7 })).error).toMatch(/2 components are called "Right end"/);
    expect((await call(t.host, 'delete_component', { id: again.id })).ok).toBe(true);
    expect((await call(t.host, 'disconnect', { to_id: 'Axis', input: 'B', from_id: 'Right end' })).removed).toBe(1);
  });
  it('takes lists: as constants of a list input, and through a Panel for an input that takes one value', async () => {
    const t = makeHost();
    const s = await add(t.host, 'fe.design.member', { inputs: { IDs: 'beam, girder', Braces: '0.25, 0.5; 0.75' } }), n = t.state.p.graph.nodes.find(x => x.id === s)!;
    expect(n.consts.IDs).toEqual(['beam', 'girder']); expect(n.consts.Braces.map(Number)).toEqual([0.25, 0.5, 0.75]);
    const r = await call(t.host, 'add_component', { type: 'fe.support', label: 'Bases', inputs: { Point: ['0, 0, 0', [6, 0, 0], '12, 0, 0'], Conditions: 'fixed' } });
    expect(r.panels.length).toBe(1);
    await call(t.host, 'run_analysis', {});
    expect(t.host.engine.outputs(r.id)[0].allItems().length).toBe(3);
    expect(t.state.p.graph.nodes.find(x => x.type === 'param.panel')!.state.text).toBe('0, 0, 0\n6, 0, 0\n12, 0, 0');
    // Three numbers are one point, not a list.
    const b = await add(t.host, 'crv.line', { inputs: { A: [0, 0, 0], B: [1, 2, 3] } }); expect(t.state.p.graph.nodes.find(x => x.id === b)!.consts.B).toBe('1, 2, 3');
    expect((await call(t.host, 'add_component', { type: 'fe.diaphragm', inputs: { Levels: [3, 'roof'] } })).error).toMatch(/expects number/);
    expect((await call(t.host, 'set_parameter', { id: b, name: 'A', value: ['0,0,0', '1,0,0'] })).error).toMatch(/takes one value.*Panel/);
  });
  it('suggests the closest component, port and setting', async () => {
    const t = makeHost();
    expect((await call(t.host, 'add_component', { type: 'fe.damper' })).error).toMatch(/fe\.link\.damper/);
    expect((await call(t.host, 'add_component', { type: 'fe.seismic' })).error).toMatch(/fe\.load\.seismic/);
    expect((await call(t.host, 'add_component', { type: 'fe.beam', inputs: { Curves: 1 } })).error).toMatch(/Did you mean "Curve"\?/);
    expect((await call(t.host, 'add_component', { type: 'fe.tendon', inputs: { Eccentricities: [0, 1] } })).error).toMatch(/Did you mean "Eccentricity"\?/);
  });
  it('warns in a US project about defaults sized for SI, also in the descriptions', async () => {
    const us = makeHost('US'), si = makeHost();
    const r = await call(us.host, 'add_component', { type: 'fe.check.column', inputs: { b: 20, h: 20, fy: 60 } });
    expect(r.check).toMatch(/fc = 28 ksi/); expect(r.check).not.toMatch(/fy =/);
    expect((await call(si.host, 'add_component', { type: 'fe.check.column' })).check).toBeUndefined();
    const d = (await call(us.host, 'describe_components', { types: ['fe.check.column'] })).components[0].inputs.find((p: any) => p.name === 'fy');
    expect(d.unit).toBe('ksi'); expect(d.default).toMatch(/420 \(an SI size: always set it, in ksi\)/);
    const near = await call(us.host, 'add_component', { type: 'fe.sec.i', inputs: { Depth: 12, Width: 6.5, Web: 0.23, Flange: 0.38 } }); expect(near.check).toBeUndefined();
  });
  it('points out a value that is probably in another unit, and lets it pass', async () => {
    const si = makeHost(), us = makeHost('US');
    const r = await call(si.host, 'add_component', { type: 'fe.sec.rect', inputs: { Width: 0.3, Depth: 0.6 } });
    expect(r.id).toBeTruthy(); expect(r.unusual.length).toBe(2); expect(r.unusual[0]).toMatch(/Width = 0\.3 mm is an unusual size.*meters/);
    expect((await call(si.host, 'set_parameter', { id: r.id, name: 'Width', value: 300 })).note).toBeUndefined();
    expect((await call(si.host, 'add_component', { type: 'fe.material.custom', inputs: { E: 200 } })).unusual[0]).toMatch(/GPa/);
    expect((await call(us.host, 'add_component', { type: 'fe.material.custom', inputs: { E: 3605, Strength: 4000 } })).unusual).toEqual([expect.stringMatching(/Strength = 4000 ksi.*psi/)]);
    expect((await call(us.host, 'add_component', { type: 'fe.check.column', inputs: { b: 20, h: 20, fc: 4, fy: 60 } })).unusual).toBeUndefined();
  });
  it('gives every template in US units, with the same structure behind the numbers', async () => {
    const t = makeHost('US');
    const r = await call(t.host, 'load_template', { name: 'beam-simple' });
    expect(r.components.filter((c: any) => c.type === 'param.slider').map((c: any) => [c.label, c.value])).toEqual([['Span [ft]', 20], ['Load [kip/ft]', 0.7]]);
    await call(t.host, 'run_analysis', {});
    const c = (await call(t.host, 'get_results', {})).results[0].result.cases[0], EI = 200e9 * iSection(12 * 25.4, 6 * 25.4, 0.28 * 25.4, 0.42 * 25.4);
    expect(c.member_forces.My.max).toBeCloseTo(0.7 * 20 ** 2 / 8, 3);
    const w = 0.7 * 14593.9029, L = 20 * 0.3048; expect(Math.abs(c.max_displacement.value / (5 * w * L ** 4 / (384 * EI) / 0.0254) - 1)).toBeLessThan(0.01);
    for (const x of TEMPLATES) {
      const g = graphInUS(x.build().project.graph), labels = g.nodes.map(n => n.label ?? '').join(' ');
      expect(labels, x.id).not.toMatch(/\[(m|mm|kN|kN\/m|kPa|kN m|MPa)\]/);
      for (const n of g.nodes) if (n.type === 'param.slider') { const s = n.state as any; expect(s.value >= s.min && s.value <= s.max && s.step > 0, `${x.id} ${n.label}`).toBe(true); }
      const u = makeHost('US'); await call(u.host, 'load_template', { name: x.id }); expect((await call(u.host, 'run_analysis', {})).errors, x.id).toBe(0);
    }
  });
  it('names the units and the sliders of an example it opens, and what only waits for an error', async () => {
    const t = makeHost('US'), r = await call(t.host, 'load_example', { name: 'five-story' });
    expect(r.units).toBe('SI'); expect(r.note).toMatch(/SI units/); expect(r.sliders.length).toBeGreaterThan(0);
    const u = makeHost(), ids = await buildBeam(u.host);
    await call(u.host, 'delete_component', { id: ids.pin }); await call(u.host, 'delete_component', { id: ids.roller });
    const run = await call(u.host, 'run_analysis', {}); expect(run.issues.every((x: any) => !/has no data/.test(x.messages.join())) || !run.waiting).toBeTruthy();
  });
  it('says where the nearest node is when a support misses the model', async () => {
    const t = makeHost(), ids = await buildBeam(t.host); await call(t.host, 'set_parameter', { id: ids.pin, name: 'Point', value: '0.4, 0, 0' });
    expect(JSON.stringify((await call(t.host, 'run_analysis', {})).issues)).toMatch(/A support at \(0\.4, 0, 0\) does not touch any node.*The nearest node is at \(0(\.\d+)?, 0, 0\)/);
  });
});
describe('assistant: summaries of the new kinds of results', () => {
  it('stories, seismic loads and steel design: units, tables, governing cases, member IDs', async () => {
    const t = makeHost('US'), h = t.host; await building(h);
    expect((await call(h, 'run_analysis', {})).status).toBe('ok');
    const e = await results(h, 'Seismic'), V = e['Base Shear [kip]'];
    // Cs = SDS/(R/Ie) with Ta = 0.028·26^0.8 = 0.379 s; W = 1 kip/ft on 2 floors.
    const W = 2 * (4 * 30 + 3 * 30), Ta = 0.028 * 26 ** 0.8; expect(V).toBeCloseTo(W * Math.min(1 / 8, 0.6 / Ta / 8), 1);
    expect(e.Loads).toBe('2 items'); expect(e.Table.rows.length).toBe(2);
    const d = await results(h, 'Drift'); expect(d.Table.head.join()).toMatch(/Drift.*\[in\]/); expect(typeof d['Max Ratio']).toBe('number'); expect(JSON.stringify(d).length).toBeLessThan(1500);
    const s = (await results(h, 'Static')).Result; expect(Object.keys(s.cases[1].member_forces_by_id)).toEqual(['col', 'beam']); expect(s.cases[1].reaction_sum[0]).toBeCloseTo(-V, 1);
    expect(s.cases[0].member_forces_by_id.beam.My.min_at).toMatch(/^[\d.]+, [\d.]+, (13|26)$/);
    // Steel design with notional loads: more than four combinations are told as an envelope with the governing case.
    await build(h, [['Combos', 'fe.load.asce7', { D: 'D', L: 'L', E: 'Ex' }], ['Notional', 'fe.load.notional', { Loads: [from('Dead'), from('Live'), from('Seismic', 'Loads'), from('Combos', 'Combinations')] }],
      ['Design model', 'fe.assemble', { Elements: [from('Columns'), from('Beams')], Supports: [from('Bases'), from('Floors')], Loads: from('Notional', 'Loads') }], ['Direct', 'fe.direct', { Model: from('Design model', 'Model') }],
      ['Bracing', 'fe.design.member', { IDs: 'beam', Lb: 0 }], ['Check', 'fe.design.steel', { Result: from('Direct', 'Result'), Settings: from('Bracing') }]]);
    expect((await call(h, 'run_analysis', {})).errors).toBe(0);
    const r = (await results(h, 'Direct')).Result; expect(r.case_names.length).toBeGreaterThan(8); expect(r.cases).toBeUndefined();
    expect(r.envelope.over).toMatch(/combinations/); expect(r.case_names).toContain(r.envelope.member_forces_by_id.col.N.min_case);
    const c = await results(h, 'Check'); expect(typeof c.Ratio).toBe('number'); expect(c.Result).toMatch(/ratio of every member/); expect(c.Table.rows.length).toBe(8); expect(c.Table.more_rows).toBeGreaterThan(0);
    expect(c.Calculations[0].rows.length).toBeGreaterThan(2); expect(JSON.stringify(c).length).toBeLessThan(4500);
  });
  it('nonlinear history with dampers, solids and stages: short, with what governs and the note on research', async () => {
    const t = makeHost(), h = t.host;
    await build(h, [
      ['Columns', 'crv.line', { A: ['0, 0, 0', '6, 0, 0'], B: ['0, 0, 3.5', '6, 0, 3.5'] }], ['Beam line', 'crv.line', { A: '0, 0, 3.5', B: '6, 0, 3.5' }], ['Diagonal', 'crv.line', { A: '0, 0, 0', B: '6, 0, 3.5' }], ['Shape', 'fe.sec.aisc', { Name: 'W10x49' }],
      ['Members', 'fe.beam', { Curve: [from('Columns'), from('Beam line')], Section: from('Shape', 'Section'), ID: 'frame' }], ['Damper', 'fe.link.damper', { Curve: from('Diagonal'), C: 100, ID: 'damper' }], ['Mass', 'fe.mass', { Point: ['0, 0, 3.5', '6, 0, 3.5'], Mass: 20000 }],
      ['Bases', 'fe.support', { Point: ['0, 0, 0', '6, 0, 0'], Conditions: 'fixed' }], ['Plane', 'fe.support', { Point: ['0, 0, 3.5', '6, 0, 3.5'], Conditions: 'uy rx rz' }],
      ['Model', 'fe.assemble', { Elements: [from('Members'), from('Damper'), from('Mass')], Supports: [from('Bases'), from('Plane')] }], ['Motion', 'fe.nlmotion', { PGA: 0.3, Duration: 4 }],
      ['History', 'fe.nlhistory', { Model: from('Model', 'Model'), 'Ground X': from('Motion', 'Record'), Monitor: '0, 0, 3.5' }],
      ['Block', 'fe.solid.box', { Size: '1, 1, 2', Nx: 2, Ny: 2, Nz: 4 }], ['Foot', 'fe.solid.face', { Elements: from('Block'), Point: '0.5, 0.5, 0' }], ['Held', 'fe.support', { Point: from('Foot', 'Points'), Conditions: 'fixed' }], ['Press', 'fe.solid.load', { Point: '0.5, 0.5, 2', Pressure: 1000 }],
      ['Solid model', 'fe.assemble', { Elements: from('Block'), Supports: from('Held'), Loads: from('Press') }], ['Solid static', 'fe.static', { Model: from('Solid model', 'Model') }],
    ]);
    expect((await call(h, 'run_analysis', {})).errors).toBe(0);
    const o = await results(h, 'History'), r = o.Result;
    expect(r.analysis).toBe('nonlinear history'); expect(r.time_history.peak_displacement).toBeCloseTo(o.Peak, 3); expect(r.links[0]).toMatchObject({ id: 'damper', count: 1 }); expect(r.links[0].directions[0].peak_force).toBeGreaterThan(0);
    expect(r.note).toMatch(/research and teaching/); expect(o.Time.count).toBe(401); expect(JSON.stringify(o).length).toBeLessThan(3500);
    const s = (await results(h, 'Solid static')).Result; expect(s.cases[0].reaction_sum[2]).toBeCloseTo(1000, 3); expect(s.cases[0].solids.largest_compression_s3).toBeLessThan(-0.9); expect(JSON.stringify(s).length).toBeLessThan(1500);
    const v = makeHost(); await call(v.host, 'load_example', { name: 'staged-girder' }); await call(v.host, 'run_analysis', {});
    const id = v.state.p.graph.nodes.find(n => n.type === 'fe.staged')!.id, st = await results(v.host, id);
    expect(st.Result.stages.length).toBe(6); expect(st.Result.stages[5].case).toMatch(/end \(day/); expect(st.Result.stages[5].member_forces.My.min).toBeLessThan(0); expect(JSON.stringify(st).length).toBeLessThan(6000);
  });
});
describe('assistant: what the basic modes refuse', () => {
  it('points to Claude and to an example or component that exists, and never judges safety', () => {
    for (const [text, says] of [['3 story 2 bay frame with viscous dampers in an earthquake', /dampers/], ['two-span beam 30 m under HL-93', /moving loads/], ['what W shape do I need for a 12 m beam', /design code/], ['check all steel members of a 2 bay frame by AISC', /design code/], ['pushover of a 2 story frame', /pushover/], ['post-tensioned beam 20 m', /prestress/], ['two span beam made continuous with creep', /creep/], ['deep beam in solid elements 4 m', /solid elements/], ['2 story frame under earthquake', /earthquake/], ['base isolated 3-story frame', /isolation/], ['is my 3 m cantilever balcony safe?', /licensed structural engineer/]] as [string, RegExp][]) {
      expect(advanced(text), text).toMatch(says); if (!/balcony/.test(text)) expect(advanced(text), text).toMatch(/Claude/);
    }
    for (const text of ['6 m beam, 20 kN/m', 'Two-bay, two-story frame, 6 m bays, 3.5 m stories, 20 kN/m on the beams.', 'frame 1 bay 3 stories, seismic load of 30 kN at the roof', 'frame with a wind load of 12 kN at the eaves', 'steel truss 24 m, 8 panels, 50 kN at the nodes']) expect(advanced(text), text).toBeNull();
    for (const n of ADVANCED_NAMES) expect(n.startsWith('component:') ? registry.all().some(d => d.name === n.slice(10)) : EXAMPLES.some(x => x.title === n), n).toBe(true);
  });
});

// ---- the turn loop, with a scripted stand-in for the API ---------------------------------------
type Step = (results: any[]) => (string | { name: string; input: unknown })[];
function scripted(steps: Step[]) {
  const seen: Request[] = []; let n = 0;
  const transport = async (req: Request): Promise<Reply> => {
    seen.push(JSON.parse(JSON.stringify({ ...req, signal: undefined })));
    const last = req.messages[req.messages.length - 1], results = last.content.filter(b => b.type === 'tool_result').map(b => JSON.parse((b as any).content));
    const out = (steps[n++] ?? (() => ['Done.']))(results);
    const content = out.map((o, i) => typeof o === 'string' ? { type: 'text' as const, text: o } : { type: 'tool_use' as const, id: `tu_${n}_${i}`, name: o.name, input: o.input });
    for (const c of content) if (c.type === 'text') req.onText?.(c.text);
    return { content, stop: content.some(c => c.type === 'tool_use') ? 'tool_use' : 'end_turn', usage: { input: 100, output: 20, cacheRead: 0, cacheWrite: 0 } };
  };
  return { transport, seen };
}

describe('assistant: one turn', () => {
  it('folds all changes of a turn into one undo step', async () => {
    const t = makeHost(), s = scripted([
      () => [{ name: 'add_component', input: { type: 'vec.point', label: 'A' } }, { name: 'add_component', input: { type: 'vec.point', label: 'B', inputs: { X: 4 } } }],
      r => [{ name: 'add_component', input: { type: 'crv.line', inputs: { A: { from: r[0].id }, B: { from: r[1].id } } } }],
      () => ['Built a line between two points.'],
    ]);
    const r = await runTurn({ key: 'k', model: DEFAULT_MODEL, host: t.host, history: [], user: [{ type: 'text', text: 'line' }], transport: s.transport, beginGroup: t.begin, endGroup: t.end });
    expect(r.text).toContain('Built a line'); expect(r.changed).toBe(true); expect(r.actions.map(a => a.line)).toEqual(['+ A', '+ B', '+ Line']);
    expect(r.touched.length).toBe(3); expect(r.usage.input).toBe(300);
    expect(t.state.p.graph.nodes.length).toBe(3); expect(t.state.p.graph.wires.length).toBe(2);
    expect(t.undo.length).toBe(1);
    t.undoOnce();
    expect(t.state.p.graph.nodes.length).toBe(0);
    // The request carried the tools, the generated prompt, and never the key in the body.
    expect(s.seen[0].tools.length).toBe(TOOL_DEFS.length); expect(s.seen[0].system).toContain('`crv.line` Line');
    expect(JSON.stringify(s.seen.map(q => q.messages))).not.toContain('"k"');
  });
  it('returns a rejected call to the model, which corrects it', async () => {
    const t = makeHost(), s = scripted([
      () => [{ name: 'add_component', input: { type: 'vec.point' } }, { name: 'add_component', input: { type: 'crv.line' } }],
      r => [{ name: 'connect', input: { from_id: r[0].id, output: 'Point', to_id: r[1].id, input: 'Start' } }],
      r => { expect(r[0].error).toMatch(/no input called "Start"/); const g = t.state.p.graph.nodes; return [{ name: 'connect', input: { from_id: g[0].id, output: 'Point', to_id: g[1].id, input: 'A' } }]; },
      () => ['Connected.'],
    ]);
    const r = await runTurn({ key: 'k', model: DEFAULT_MODEL, host: t.host, history: [], user: [{ type: 'text', text: 'x' }], transport: s.transport });
    expect(r.actions.filter(a => !a.ok).length).toBe(1); expect(t.state.p.graph.wires.length).toBe(1);
    const sent = s.seen[2].messages[s.seen[2].messages.length - 1].content[0] as any;
    expect(sent.type).toBe('tool_result'); expect(sent.is_error).toBe(true);
  });
  it('stops at the limit of rounds with a message', async () => {
    const t = makeHost(), s = scripted(Array.from({ length: LIMITS.rounds + 5 }, () => () => [{ name: 'get_graph', input: {} }]));
    const r = await runTurn({ key: 'k', model: DEFAULT_MODEL, host: t.host, history: [], user: [{ type: 'text', text: 'loop' }], transport: s.transport });
    expect(r.stopped).toBe('limit'); expect(s.seen.length).toBe(LIMITS.rounds);
    expect(r.messages[r.messages.length - 1].role).toBe('assistant');
  });
  it('stops cleanly when cancelled and leaves a valid conversation', async () => {
    const t = makeHost(), ac = new AbortController();
    const transport = async (): Promise<Reply> => { ac.abort(); return { content: [{ type: 'tool_use', id: 'a', name: 'add_component', input: { type: 'vec.point' } }], stop: 'tool_use', usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } }; };
    const r = await runTurn({ key: 'k', model: DEFAULT_MODEL, host: t.host, history: [], user: [{ type: 'text', text: 'x' }], transport, signal: ac.signal });
    expect(r.stopped).toBe('cancelled'); expect(t.state.p.graph.nodes.length).toBe(0);
    const last = r.messages[r.messages.length - 1];
    expect(last.role).toBe('user'); expect((last.content[0] as any).type).toBe('tool_result');
  });
});

// ---- the client, with fetch replaced -----------------------------------------------------------
const sse = (events: unknown[]) => new Response(new ReadableStream({ start(c) { const enc = new TextEncoder(); for (const e of events) c.enqueue(enc.encode(`event: ${(e as any).type}\ndata: ${JSON.stringify(e)}\n\n`)); c.close(); } }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
const base = { key: 'sk-ant-test-0123456789', model: DEFAULT_MODEL, system: 'S', messages: [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'hi' }] }], tools: [] };
describe('assistant: API client', () => {
  const real = globalThis.fetch;
  beforeEach(() => { globalThis.fetch = real; retry.delays = [1, 1, 1]; });
  it('sends the required headers and reads a streamed reply with text and a tool call', async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    globalThis.fetch = (async (url: any, init: any) => { seen = { url: String(url), init }; return sse([
      { type: 'message_start', message: { usage: { input_tokens: 42, cache_read_input_tokens: 7 } } },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hel' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'lo' } }, { type: 'content_block_stop', index: 0 },
      { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'tu1', name: 'add_component', input: {} } }, { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"type":"fe.' } }, { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: 'beam"}' } }, { type: 'content_block_stop', index: 1 },
      { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 9 } }, { type: 'message_stop' }]); }) as any;
    let text = '';
    const r = await send({ ...base, onText: d => { text += d; } });
    expect(seen!.url).toBe(API_URL); expect(seen!.url).not.toContain('sk-ant');
    const h = seen!.init.headers as Record<string, string>;
    expect(h['x-api-key']).toBe(base.key); expect(h['anthropic-version']).toBe('2023-06-01'); expect(h['content-type']).toBe('application/json'); expect(h['anthropic-dangerous-direct-browser-access']).toBe('true');
    const body = JSON.parse(String(seen!.init.body));
    expect(body.stream).toBe(true); expect(body.model).toBe(DEFAULT_MODEL); expect(JSON.stringify(body)).not.toContain(base.key);
    expect(body.messages[0].content[0].cache_control).toBeUndefined();          // a single message is sent as it is
    await send({ ...base, messages: [...base.messages, { role: 'assistant', content: [{ type: 'text', text: 'a' }] }, { role: 'user', content: [{ type: 'text', text: 'b' }, { type: 'text', text: 'c' }] }] });
    const later = JSON.parse(String(seen!.init.body)).messages; expect(later[2].content[1].cache_control).toEqual({ type: 'ephemeral' }); expect(later[2].content[0].cache_control).toBeUndefined(); expect(later[0].content[0].cache_control).toBeUndefined();
    expect(text).toBe('Hello'); expect(r.stop).toBe('tool_use'); expect(r.usage).toEqual({ input: 42, output: 9, cacheRead: 7, cacheWrite: 0 });
    expect(r.content).toEqual([{ type: 'text', text: 'Hello' }, { type: 'tool_use', id: 'tu1', name: 'add_component', input: { type: 'fe.beam' } }]);
  });
  it('explains a rejected key without repeating it', async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: { message: `invalid x-api-key ${base.key}` } }), { status: 401 })) as any;
    const e = await send(base).catch(x => x) as ApiError;
    expect(e.kind).toBe('key'); expect(e.message).toMatch(/did not accept the API key/); expect(e.message).not.toContain('sk-ant');
  });
  it('retries with backoff on 429 and 529, then succeeds or gives a plain message', async () => {
    let n = 0; const notes: string[] = [];
    globalThis.fetch = (async () => (++n < 3 ? new Response('{}', { status: n === 1 ? 429 : 529 }) : sse([{ type: 'content_block_start', index: 0, content_block: { type: 'text', text: 'ok' } }, { type: 'message_delta', delta: { stop_reason: 'end_turn' } }]))) as any;
    const r = await send({ ...base, onStatus: s => { if (s) notes.push(s); } });
    expect(n).toBe(3); expect(r.content[0]).toEqual({ type: 'text', text: 'ok' }); expect(notes[0]).toMatch(/Rate limit/); expect(notes[1]).toMatch(/busy/);
    n = 0; globalThis.fetch = (async () => { n++; return new Response('{}', { status: 429 }); }) as any;
    const e = await send(base).catch(x => x) as ApiError;
    expect(n).toBe(4); expect(e.kind).toBe('busy'); expect(e.message).toMatch(/rate limit/i);
  });
  it('sends the reasoning blocks back unchanged while a turn runs, and leaves them out once it is over', async () => {
    // Claude Opus 5.6 and Sonnet 5.6 always think. Three kinds of block arrive: with text, empty with a signature, and redacted.
    const t = makeHost(), bodies: any[] = []; let n = 0;
    globalThis.fetch = (async (_u: any, init: any) => { bodies.push(JSON.parse(String(init.body))); return sse(++n === 1 ? [
      { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'A point ' } }, { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'first.' } }, { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'SIG1' } }, { type: 'content_block_stop', index: 0 },
      { type: 'content_block_start', index: 1, content_block: { type: 'redacted_thinking', data: 'XYZ' } }, { type: 'content_block_stop', index: 1 },
      { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'tu1', name: 'add_component', input: {} } }, { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"type":"vec.point"}' } }, { type: 'content_block_stop', index: 2 },
      { type: 'message_delta', delta: { stop_reason: 'tool_use' } }] : [
      { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'SIG2' } },
      { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Done.' } }, { type: 'message_delta', delta: { stop_reason: 'end_turn' } }]); }) as any;
    const r = await runTurn({ key: base.key, model: 'claude-opus-5-6', host: t.host, history: [], user: [{ type: 'text', text: 'a point' }] });
    expect(r.error).toBeUndefined(); expect(r.text).toBe('Done.'); expect(t.state.p.graph.nodes.length).toBe(1);
    expect(bodies[0].model).toBe('claude-opus-5-6'); expect(bodies[0].max_tokens).toBe(32000);
    expect(bodies[1].messages[1]).toEqual({ role: 'assistant', content: [{ type: 'thinking', thinking: 'A point first.', signature: 'SIG1' }, { type: 'redacted_thinking', data: 'XYZ' }, { type: 'tool_use', id: 'tu1', name: 'add_component', input: { type: 'vec.point' } }] });
    expect(bodies[1].messages[0]).toEqual(bodies[0].messages[0]); expect(bodies[1].system).toEqual(bodies[0].system); expect(bodies[1].tools).toEqual(bodies[0].tools);
    expect(JSON.stringify(r.messages)).not.toMatch(/thinking|SIG|XYZ/); expect(r.messages.map(m => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
  });
  it('says so when Claude declines or sends nothing, and keeps the conversation valid', async () => {
    for (const [stop, says] of [['refusal', /declined/], ['max_tokens', /cut off/], ['end_turn', /empty reply/]] as const) {
      globalThis.fetch = (async () => sse([{ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: 'S' } }, { type: 'message_delta', delta: { stop_reason: stop } }])) as any;
      const r = await runTurn({ key: base.key, model: 'claude-sonnet-5-6', host: makeHost().host, history: [], user: [{ type: 'text', text: 'x' }] });
      expect(r.error).toMatch(says); expect(r.messages.length).toBe(1);
    }
  });
  it('reports a network failure and a user stop distinctly', async () => {
    globalThis.fetch = (async () => { throw new TypeError('Failed to fetch'); }) as any;
    expect(((await send(base).catch(x => x)) as ApiError).kind).toBe('network');
    const ac = new AbortController(); ac.abort();
    expect(((await send({ ...base, signal: ac.signal }).catch(x => x)) as ApiError).kind).toBe('cancelled');
  });
});

describe('assistant: key storage and text safety', () => {
  const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); }, _m: m } as any; };
  beforeEach(() => { (globalThis as any).localStorage = mem(); (globalThis as any).sessionStorage = mem(); forgetKey(); });
  it('keeps the key for the session unless the user asks to remember it', () => {
    saveKey(' sk-ant-abc12345678 ', false);
    expect((globalThis as any).localStorage._m.size).toBe(0); expect((globalThis as any).sessionStorage.getItem('nodal.ai.key')).toBe('sk-ant-abc12345678');
    expect(loadKey()).toEqual({ key: 'sk-ant-abc12345678', remembered: false });
    saveKey('sk-ant-abc12345678', true);
    expect((globalThis as any).localStorage.getItem('nodal.ai.key')).toBe('sk-ant-abc12345678'); expect((globalThis as any).sessionStorage._m.size).toBe(0);
    expect(loadKey().remembered).toBe(true);
    forgetKey();
    expect((globalThis as any).localStorage._m.size).toBe(0); expect((globalThis as any).sessionStorage._m.size).toBe(0); expect(loadKey().key).toBe('');
  });
  it('removes what the OpenRouter sign-in of 0.7.0–0.7.2 left in the browser, and keeps the Anthropic key', () => {
    const ls = (globalThis as any).localStorage, ss = (globalThis as any).sessionStorage;
    ls.setItem('nodal.ai.orKey', 'sk-or-v1-old'); ls.setItem('nodal.ai.provider', 'openrouter'); ls.setItem('nodal.ai.orModel', 'google/gemma-4-31b-it:free'); ss.setItem('nodal.ai.pkce', '{}');
    saveKey('sk-ant-abc12345678', true);
    forgetOpenRouter();
    expect([...ls._m.keys()]).toEqual(['nodal.ai.key']); expect(ss._m.size).toBe(0);
    expect(redact('old sk-or-v1-0123456789abcdef key')).toBe('old sk-or-… key');
  });
  it('never puts the key into a project, and offers the documented models', async () => {
    saveKey('sk-ant-secret-0123456789', true);
    const t = makeHost(); await buildBeam(t.host);
    expect(JSON.stringify(t.state.p)).not.toContain('sk-ant');
    expect(JSON.stringify(await call(t.host, 'get_graph', {}))).not.toContain('sk-ant');
    expect(redact('bad key sk-ant-secret-0123456789 here')).toBe('bad key sk-ant-… here');
    expect(MODELS.map(m => m.id)).toEqual(['claude-sonnet-5-5', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-opus-5-6', 'claude-opus-5-5', 'claude-fable-5-2']); expect(DEFAULT_MODEL).toBe('claude-sonnet-5-5');
  });
  it('turns model text into plain tokens: markup stays text', () => {
    const blocks = parseMarkdown('Built **a beam**.\n\n<img src=x onerror="alert(1)"> and <script>steal()</script>\n- use `fe.beam`\n1. [link](javascript:alert(1))\n```\n<b>code</b>\n```');
    expect(blocks.map(b => b.k)).toEqual(['p', 'p', 'li', 'oli', 'pre']);
    expect(blocks[0].spans).toEqual([{ t: 'text', s: 'Built ' }, { t: 'bold', s: 'a beam' }, { t: 'text', s: '.' }]);
    expect(blocks[1].spans[0]).toEqual({ t: 'text', s: '<img src=x onerror="alert(1)"> and <script>steal()</script>' });
    expect(blocks[3].spans[0].s).toBe('[link](javascript:alert(1))'); expect(blocks[4].spans[0].s).toBe('<b>code</b>');
    for (const b of blocks) for (const s of b.spans) expect(['text', 'bold', 'code']).toContain(s.t);
  });
});
