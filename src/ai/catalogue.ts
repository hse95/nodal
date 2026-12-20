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

const port = (p: PortSpec, input: boolean): string => `${p.name}:${p.type}${p.access === 'list' ? '[]' : p.access === 'tree' ? '{}' : ''}${input && p.default === undefined && !p.optional ? '*' : ''}`;
/** The first sentence of a description, at most about 110 characters. */
export function shortDesc(desc: string): string {
  const first = (desc.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? desc).trim();
  if (first.length <= 110) return first.replace(/[.!?]$/, '');
  const cut = first.slice(0, 107), at = cut.lastIndexOf(' ');
  return (at > 60 ? cut.slice(0, at) : cut).replace(/[,;:]$/, '') + '…';
}
export function catalogueLine(d: ComponentDef): string {
  return `\`${d.id}\` ${d.name}: ${shortDesc(d.desc)}. ${d.inputs.map(p => port(p, true)).join(', ') || '(no inputs)'} -> ${d.outputs.map(p => port(p, false)).join(', ') || '(no outputs)'}`;
}
/** Categories in the order a structural model is usually built; any other category follows. */
const ORDER = ['Structure', 'Params', 'Math', 'Vector', 'Curve', 'Lists', 'Trees', 'Surface', 'Mesh', 'Transform', 'Display', 'Form-Finding', 'Optimization', 'Environment', 'Script'];
export function buildCatalogue(reg: Registry = registry): string {
  const defs = reg.all().filter(d => !isBlocked(d.id)), cats = [...new Set(defs.map(d => d.category))];
  cats.sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b));
  return cats.map(c => { const list = defs.filter(d => d.category === c); return `## ${c} (${list.length})\n${list.map(catalogueLine).join('\n')}`; }).join('\n\n');
}
/** The unit conventions, read from the unit tables the components themselves use. */
export function unitsText(units: 'SI' | 'US'): string {
  const u = unitSystem(units), l = (k: keyof typeof u) => (u[k] as { label: string }).label;
  return `This project uses ${units === 'SI' ? 'SI' : 'US customary'} units: lengths and coordinates in ${l('len')}, forces in ${l('force')}, moments in ${l('moment')}, distributed loads in ${l('lineLoad')}, pressures in ${l('pressure')}, stresses and moduli in ${l('stress')}, section dimensions and displacements in ${l('dim')}, density in ${l('density')}, mass in ${l('mass')}. Ports with a unit say so in their description. Z is up; gravity acts along -Z. Points are written "x, y, z".`;
}
export function buildSystemPrompt(units: 'SI' | 'US', reg: Registry = registry): string {
  return template.replace('{{UNITS}}', unitsText(units)).replace('{{CATALOGUE}}', buildCatalogue(reg));
}
