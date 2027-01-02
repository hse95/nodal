/**
 * The tool that brings an attached model file onto the canvas. It is offered only in a conversation with such a file, so the
 * tools of every other conversation, and those of Nodal Connect, stay as they are.
 */
import type { As, Converted, ImportOptions } from '../io/import/types';
import { count, countOf, UNITS } from '../io/import/types';
import { frameOf, toGraph } from '../io/import/graph';
import { unitSystem } from '../fe/units';
import type { GraphHost, ToolDef, ToolOutcome } from './tools';
import type { RawFacts } from './file-text';

/** An attached file that stays open in this tab: its name, what is known about it, and the way to read it with other choices. */
export interface ModelFile { name: string; raw: RawFacts & { bodies: number }; options(): ImportOptions; convert(o: ImportOptions): Promise<Converted> }
const AS: As[] = ['beam', 'truss', 'tension', 'compression', 'shell', 'out'];
export const IMPORT_TOOL: ToolDef = {
  name: 'import_file',
  description: 'Put a model file that the user attached in this conversation on the canvas, as ordinary components: for every group a list of lines, a section, a material and Beam (or Truss, or a mesh and Shell), then Assemble Model; supports, loads and Linear Static when the file has them. Returns the components with their ids, what was assumed and what is not connected. Sections that the file does not have are stand-ins: change them afterwards with set_parameter, then add supports and loads, and check what the file leaves open with the user.',
  input_schema: { type: 'object', additionalProperties: false, required: ['file'], properties: {
    file: { type: 'string', description: 'Name of the attached file' },
    unit: { type: 'string', enum: UNITS.map(u => u.key), description: 'Needed when the file does not say its unit' },
    use: { type: 'string', enum: ['structure', 'geometry', 'shell', 'solid', 'other'], description: 'structure: members and shells. For a surface (STL, OBJ, 3DM): geometry, shell or solid elements. other: the second model of an IFC file' },
    join_within: { type: 'number', description: 'Largest gap between ends that become one point, in section units (mm or in). About 300 mm for a building model (IFC), 1 mm for a drawing' },
    split: { type: 'string', enum: ['none', 'meet', 'cross'], description: 'Split members where an end meets them, or also where they cross' },
    stand_up: { type: 'boolean', description: 'The drawing is an elevation in the plane z = 0: turn it upright' },
    supports: { type: 'string', enum: ['file', 'pinned', 'fixed'], description: 'From the file, or at the lowest ends of the members' },
    numbers: { type: 'string', enum: ['thousands', 'decimal'], description: 'Only when the facts ask how 1,200 is meant in a table' },
    again: { type: 'boolean', description: 'Add a file that is on the canvas already a second time. Ask the user first' },
    groups: { type: 'object', description: `How to bring in single groups, by name: ${AS.join(', ')}` },
  } },
};
const no = (error: string): ToolOutcome => ({ result: { error } });

export async function importFile(h: GraphHost, a: any): Promise<ToolOutcome> {
  const files = h.files?.() ?? [], want = String(a.file ?? '').toLowerCase(), f = files.find(x => x.name.toLowerCase() === want) ?? (files.length === 1 && !a.file ? files[0] : undefined), units = h.project().units, u = unitSystem(units);
  if (!f) return no(files.length ? `There is no attached file "${String(a.file ?? '').slice(0, 80)}". Attached: ${files.map(x => x.name).join(', ')}.` : 'No model file is open in this tab any more. Ask the user to attach it again.');
  if (a.again !== true && h.project().graph.groups.some(g => g.label === frameOf(f.name))) return no(`"${f.name}" is on the canvas already. A second copy would lie on top of the first one. Ask the user: delete the first copy, or import it again with again = true.`);
  const o = f.options(); if (a.numbers !== undefined) { if (a.numbers !== 'thousands' && a.numbers !== 'decimal') return no('"numbers" must be thousands or decimal.'); o.answer = a.numbers; }
  if (a.unit !== undefined) { if (!UNITS.some(x => x.key === a.unit)) return no(`"unit" must be one of ${UNITS.map(x => x.key).join(', ')}.`); o.unit = a.unit; } else if (!f.raw.unit.known) return no('The file does not say its unit. Give `unit` (mm, cm, m, in or ft): deduce it from what the user said, or ask.');
  if (a.use === 'other') { if (!f.raw.other) return no('This file has no second model.'); o.other = true; } else if (a.use !== undefined) { if (!['structure', 'geometry', 'shell', 'solid'].includes(a.use)) return no('"use" must be structure, geometry, shell, solid or other.'); if ((a.use === 'shell' || a.use === 'solid') && !f.raw.bodies) return no('This file has no surfaces. Use "structure" or "geometry".'); o.use = a.use; }
  if (a.join_within !== undefined) { const t = Number(a.join_within) * u.dim.f; if (!(t >= 0 && t <= 2)) return no(`"join_within" must be a number from 0 to ${Math.round(2 / u.dim.f)} ${u.dim.label}.`); o.tol = t; }
  if (a.split !== undefined) { if (!['none', 'meet', 'cross'].includes(a.split)) return no('"split" must be none, meet or cross.'); o.split = a.split; }
  if (a.supports !== undefined) { if (!['file', 'pinned', 'fixed'].includes(a.supports)) return no('"supports" must be file, pinned or fixed.'); o.supports = a.supports; }
  if (a.stand_up !== undefined) o.standUp = a.stand_up === true;
  if (a.groups && typeof a.groups === 'object') { const c0 = await f.convert(o); for (const [name, as] of Object.entries(a.groups as Record<string, unknown>)) { const g = c0.groups.find(x => x.label.toLowerCase() === name.toLowerCase()); if (!g) return no(`There is no group "${name.slice(0, 80)}". Groups: ${c0.groups.map(x => x.label).slice(0, 30).join(', ')}.`); const line = g.role !== 'slab' && g.role !== 'wall' && g.role !== 'plate' && g.role !== 'footing'; if (!AS.includes(as as As) || (as === 'shell') === line && as !== 'out') return no(`Group "${g.label}" can be ${line ? 'beam, truss, tension, compression or out' : 'shell or out'}.`); o.as[g.index] = as as As; } }
  let c: Converted; try { c = await f.convert(o); } catch (e) { return no((e as Error).message); } if (c.blocked) return no(c.blocked);
  const g = toGraph(c, units), old = h.project().graph.nodes, dy = old.length ? Math.max(...old.map(n => n.y)) + 180 : 60, dx = old.length ? Math.min(...old.map(n => n.x)) : 60; for (const n of g.graph.nodes) { n.x += dx; n.y += dy; }
  h.mutate(q => { q.graph.nodes.push(...g.graph.nodes); q.graph.wires.push(...g.graph.wires); q.graph.groups.push(...g.graph.groups); });
  const s = c.stats, main = g.graph.nodes.filter(n => n.type !== 'param.panel'), L = (x: number) => `${Number((x / u.len.f).toPrecision(4))} ${u.len.label}`;
  return { touched: g.graph.nodes.map(n => n.id), action: `import ${f.name}`, result: {
    ok: true, components: main.slice(0, 60).map(n => ({ id: n.id, type: n.type, label: n.label })), more: main.length > 60 ? main.length - 60 : undefined, panels: g.graph.nodes.length - main.length,
    ...(s.members ? { members: s.members, nodes: s.nodes, total_length: L(s.length), connected_parts: s.parts, open_ends: s.free } : {}), ...(c.mesh ? { surface: { closed: c.mesh.closed, bodies: c.mesh.bodies, faces: c.mesh.faces } } : {}), supports: c.supports.length, loads: c.loads.length,
    lowest_ends: lowest(c, u.len.f), changed: [s.merged && `${count(s.merged, 'end')} moved onto a neighbor`, s.duplicates && `${count(s.duplicates, 'duplicate member')} removed`, s.zero && `${count(s.zero, 'part')} shorter than the joining distance removed`, s.split && `${count(s.split, 'member')} split`].filter(Boolean), assumed: c.assumed, warnings: [...c.warnings, ...g.notes], not_read: [...c.skipped.slice(0, 40).map(q => `${countOf(q)}: ${q.why}`), ...(c.skipped.length > 40 ? [`and ${c.skipped.length - 40} more kinds`] : [])],
  } };
}
/** Where supports usually go: the lowest points of the members, at most 20 of them. */
function lowest(c: Converted, f: number): string[] | undefined {
  const z = c.stats.min.z, P = new Set<string>(); for (const g of c.groups) for (const m of g.members) for (const p of [m.a, m.b]) if (p.z - z < 0.01) P.add([p.x, p.y, p.z].map(x => Number((x / f).toFixed(4))).join(', ')); return P.size && P.size <= 20 ? [...P] : undefined;
}
