/**
 * The part of the assistant's system prompt that describes the components. It is generated from the
 * component registry at run time, so it cannot drift from the components that really exist.
 */
import type { ComponentDef, PortSpec } from '../core/types';
import { registry, Registry } from '../core/graph';
import { unitSystem } from '../fe/units';
import template from './system-prompt.md?raw';

/** Components the assistant may not create: scripting (no code execution on its behalf) and cluster plumbing. */
export const BLOCKED_TYPES = new Set(['script.js', 'cluster', 'cluster.in', 'cluster.out']);
export const isBlocked = (type: string): boolean => BLOCKED_TYPES.has(type) || type.startsWith('cluster');

/** "Name:type"; a number has no type, because most ports are numbers. */
const port = (p: PortSpec, input: boolean): string => `${p.name}${p.type === 'number' ? '' : ':' + p.type}${p.access === 'list' ? '[]' : p.access === 'tree' ? '{}' : ''}${input && p.default === undefined && !p.optional ? '*' : ''}`;
/** The first sentence of a description, at most about 110 characters. */
export function shortDesc(desc: string, max = 110): string {
  const first = (desc.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? desc).trim();
  if (first.length <= max) return first.replace(/[.!?]$/, '');
  const cut = first.slice(0, max - 3), at = cut.lastIndexOf(' ');
  return (at > max / 2 ? cut.slice(0, at) : cut).replace(/[,;:]$/, '') + '…';
}
export function catalogueLine(d: ComponentDef): string {
  return `\`${d.id}\` ${d.name}: ${shortDesc(d.desc)}. ${d.inputs.map(p => port(p, true)).join(', ') || '(no inputs)'} -> ${d.outputs.map(p => port(p, false)).join(', ') || '(no outputs)'}`;
}
/**
 * The prompt is sent with every request (cached, but not free), so only what a structural model usually needs is listed
 * with its ports. The rest is named; `describe_components` gives the details when they are wanted.
 */
export const LISTED_IN_FULL = new Set(['param.slider', 'param.panel', 'math.expr', 'math.series', 'math.neg', 'math.div', 'math.bounds', 'vec.point', 'vec.vector', 'crv.line', 'crv.polyline', 'crv.explode', 'crv.divide', 'crv.ends', 'list.item', 'list.cullindex', 'srf.plane', 'mesh.naked', 'xform.move', 'disp.plot']);
/** Structure components that are seldom wanted, or that a newer one replaces. */
export const NAMED_ONLY = new Set(['fe.fiber.mk', 'fe.res.fiber', 'fe.creep.aci209', 'fe.sec.table', 'fe.sec.generic', 'fe.sec.angle', 'fe.sec.channel', 'fe.sec.circle', 'fe.offset', 'fe.load.mesh', 'fe.check.aisc', 'fe.check.aci', 'fe.res.deformed', 'fe.res.modes', 'fe.res.table', 'fe.benchmark', 'fe.benchmark.check', 'fe.fiber.custom', 'fe.link.general', 'fe.solid', 'fe.solid.loft', 'fe.solid.extrude', 'fe.influence', 'fe.nlmotion', 'fe.solid.mesh', 'fe.solid.pick', 'fe.solid.check', 'fe.solid.hold', 'fe.solid.press', 'fe.solid.force', 'fe.solid.join', 'fe.solid.joinshell', 'fe.solid.solver', 'fe.solid.plastic', 'fe.res.solidline', 'fe.res.solidcheck', 'fe.creep.curve', 'fe.creep.rate', 'fe.capacity', 'fe.sizing', 'fe.nonlinear', 'fe.res.axial', 'fe.moving.step', 'fe.tendon.secondary', 'fe.sec.builtup', 'fe.rc.section', 'fe.rc.strength', 'fe.rc.interaction', 'fe.rc.cracked', 'fe.rc.curvature', 'fe.rc.prestress', 'fe.rc.shear', 'fe.rc.torsion', 'fe.rc.slender', 'fe.rc.development', 'fe.composite', 'bridge.find', 'bridge.record', 'bridge.inputs', 'bridge.effects', 'bridge.capacity', 'bridge.factor', 'bridge.model', 'bridge.rating', 'bridge.limit', 'bridge.official']);
const inFull = (d: ComponentDef): boolean => (d.category === 'Structure' ? !NAMED_ONLY.has(d.id) : LISTED_IN_FULL.has(d.id));
/** Categories in the order a structural model is usually built; any other category follows. */
const ORDER = ['Structure', 'Params', 'Math', 'Vector', 'Curve', 'Lists', 'Trees', 'Surface', 'Mesh', 'Transform', 'Display', 'Form-Finding', 'Optimization', 'Environment', 'Script'];
export function buildCatalogue(reg: Registry = registry): string {
  const defs = reg.all().filter(d => !isBlocked(d.id)), cats = [...new Set(defs.map(d => d.category))];
  cats.sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b));
  return cats.map(c => {
    const list = defs.filter(d => d.category === c), full = list.filter(inFull), rest = list.filter(d => !inFull(d));
    return `## ${c} (${list.length})\n${[...full.map(catalogueLine), ...(rest.length ? [`${full.length ? 'Also: ' : ''}${rest.map(d => `\`${d.id}\` ${d.name}`).join(', ')}`] : [])].join('\n')}`;
  }).join('\n\n');
}
/** The unit conventions, read from the unit tables the components themselves use. */
export function unitsText(units: 'SI' | 'US'): string {
  const u = unitSystem(units), l = (k: keyof typeof u) => (u[k] as { label: string }).label;
  return `This project uses ${units === 'SI' ? 'SI' : 'US customary'} units: lengths and coordinates in ${l('len')}, forces in ${l('force')}, moments in ${l('moment')}, distributed loads in ${l('lineLoad')}, pressures in ${l('pressure')}, stresses and moduli in ${l('stress')}, section dimensions and displacements in ${l('dim')}, density in ${l('density')}, mass in ${l('mass')}. Ports with a unit say so in their description. Z is up; gravity acts along -Z. Points are written "x, y, z".`;
}
export function buildSystemPrompt(units: 'SI' | 'US', reg: Registry = registry): string {
  return template.replace('{{UNITS}}', unitsText(units)).replace('{{CATALOGUE}}', buildCatalogue(reg));
}

/**
 * What a connected app (Claude, through Nodal Connect) reads before it builds: the facts of the assistant's own
 * instructions, from the unit conventions to the catalogue, without the rules of conversation. Claude has its own.
 */
export function buildGuide(units: 'SI' | 'US', reg: Registry = registry): string {
  const facts = buildSystemPrompt(units, reg).split('\n# Conventions\n')[1].replace(/`add_component`/g, '`add_components`').replace(/^Every number you report comes from `get_results`, and you say it comes from Nodal's solver\. State the units\. /m, 'Results come from Nodal\'s solver, through `get_results`, with their units. ');
  return `# Nodal modeling guide

Nodal is a browser app for parametric modeling and structural analysis: components on a canvas, joined by wires, with a finite element solver. The model is on the user's screen and can be edited by hand at the same time.

- A model is a graph that a person could have built: sliders or panels for the main numbers, then geometry, material, section, elements, supports, loads, Assemble Model, an analysis, a Result View and a few result panels. Labels are short and all different.
- \`add_components\` takes a whole model in one call, sources first; a later component refers to an earlier one by its label. If one is rejected, the others stay: correct that one and add it again. \`run_analysis\` lists every error and warning, \`get_results\` reads values, \`arrange\` tidies the layout.
- To change a model, change the slider or input that holds the value. \`get_graph\` gives the ids and shows what the user has changed.
- \`load_example\` replaces everything on the canvas.
- A quick hand check (wL²/8, total load = sum of reactions) shows most modeling slips.
- Nodal is a calculation aid: passing its checks does not make a structure safe or ready to build. A licensed engineer has to check anything that may be built, and an existing structure cannot be judged from here. Nonlinear results are for research and teaching.

# Conventions
${facts}`;
}

/** The whole guide, or only its first half (conventions, analyses, recipes) or the list of components; null for another name. */
export function guidePart(units: 'SI' | 'US', part?: unknown, reg: Registry = registry): string | null {
  const g = buildGuide(units, reg), i = g.indexOf('\n# Component catalogue\n');
  return part === undefined || part === null || part === '' ? g : part === 'basics' ? g.slice(0, i).trimEnd() + '\n\nThe components and their ports: part "components".' : part === 'components' ? g.slice(i + 1) : null;
}
