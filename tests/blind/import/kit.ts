/** Helpers of the blind import run: a file goes the way a user's file goes (reader, choices, components, engine), and the numbers are taken from the finished finite element model. */
import { readFileSync } from 'node:fs';
import '../../../src/components';
import { emptyProject, Engine, makeNode, newId, portsOf } from '../../../src/core/graph';
import { toGraph } from '../../../src/io/import/graph';
import { convert, defaultOptions } from '../../../src/io/import/convert';
import { readModel } from '../../../src/io/import/read';
import type { Converted, ImportOptions, RawModel } from '../../../src/io/import/types';
import type { FEModel } from '../../../src/fe/model';
import { memberAxes } from '../../../src/fe/model';
import { v, V3, sub, len, dist } from '../../../src/geom/vec';

export const DIR = new URL('./files/', import.meta.url).pathname;
export const fileOf = (f: string): ArrayBuffer => { const b = readFileSync(f.startsWith('/') ? f : DIR + f.replace(/^files\//, '')); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer; };
/** One value of a case: a number, a yes or no with what was seen, or "not supported" with whether the program says so. */
export type Got = number | { ok: boolean; note: string } | { no: string; said: boolean };
export const yes = (ok: boolean, note: string): Got => ({ ok, note });
export const open = (f: string, as = f): Promise<RawModel> => readModel(as, fileOf(f));
/** The message of a refused file; empty when it was read. */
export const refused = async (f: string, as = f): Promise<string> => { try { await open(f, as); return ''; } catch (e) { return (e as Error).message; } };
export const take = (raw: RawModel, o: Partial<ImportOptions> = {}): Converted => convert(raw, { ...defaultOptions(raw), ...o });
export interface Member { a: V3; b: V3; L: number; group: string; id: string; A: number; Iy: number; Iz: number; Iyz: number; y: V3; z: V3; mat: string; sec: any }
/** Runs the components of the import. Assemble Model gives nothing without a support, so an import without supports gets one at the first node, as a user would have to add. */
async function run(c: Converted) {
  const g = toGraph(c, 'SI'), p = { ...emptyProject(), graph: g.graph }, asm = g.graph.nodes.find(n => n.type === 'fe.assemble');
  if (asm && !c.supports.length) { const m = c.groups.find(q => q.members.length)?.members[0], k = c.groups.find(q => q.mesh)?.mesh, q = m ? m.a : v(k!.v[0], k!.v[1], k!.v[2]), pan = makeNode('param.panel', 0, 0, { state: { text: `${q.x}, ${q.y}, ${q.z}` } }), s = makeNode('fe.support', 0, 0, { consts: { Conditions: 'fixed' } }); g.graph.nodes.push(pan, s); const i = (n: any, name: string) => portsOf(n, p).inputs.findIndex(x => x.name === name); g.graph.wires.push({ id: newId('w'), from: pan.id, out: 0, to: s.id, inp: i(s, 'Point') }, { id: newId('w'), from: s.id, out: 0, to: asm.id, inp: i(asm, 'Supports') }); }
  const e = new Engine(); await e.run(p); const errors = g.graph.nodes.filter(n => e.status(n.id).state === 'error').map(n => `${n.label}: ${e.status(n.id).messages.join('; ')}`); if (errors.length) throw new Error('component in error: ' + errors.join(' | '));
  return { ...g, e, p, out: (type: string, port = 0): any[] => { const n = g.graph.nodes.find(x => x.type === type); return n ? e.outputs(n.id)[port]?.allItems() ?? [] : []; } };
}
export interface Done { c: Converted; g: Awaited<ReturnType<typeof run>>; fe: FEModel | null; m: Member[]; nodes: number; said: string }
/** From the choices to the finite element model. Members are read from the model that the solver would get. */
export async function done(raw: RawModel, o: Partial<ImportOptions> = {}): Promise<Done> {
  const c = take(raw, o), g = await run(c), fe = (g.out('fe.assemble')[0] ?? null) as FEModel | null, m: Member[] = [];
  const label = new Map<string, string>(); for (const n of g.graph.nodes) if (n.type === 'fe.beam' || n.type === 'fe.truss') label.set(String(n.consts.ID), n.label ?? '');
  const P = (i: number) => v(fe!.nodes[3 * i], fe!.nodes[3 * i + 1], fe!.nodes[3 * i + 2]);
  for (const b of fe?.beams ?? []) { const a = P(b.n[0]), q = P(b.n[1]), s = fe!.sections[b.sec], R = memberAxes(a, q, b.ref, b.angle), group = [...label].filter(([k]) => b.id === k || b.id.startsWith(k)).sort((x, y) => y[0].length - x[0].length)[0]?.[1] ?? b.id; m.push({ a, b: q, L: dist(a, q), group, id: b.id, A: s.A, Iy: s.Iy, Iz: s.Iz, Iyz: s.Iyz ?? 0, y: v(R[3], R[4], R[5]), z: v(R[6], R[7], R[8]), mat: fe!.materials[b.mat].name, sec: s }); }
  return { c, g, fe, m, nodes: fe ? fe.nodes.length / 3 : 0, said: [...c.facts, ...c.assumed, ...c.warnings, ...c.skipped.map(s => `${s.count} ${s.what}: ${s.why}`), ...g.notes, c.blocked].join('\n') };
}
export const sum = (l: number[]): number => l.reduce((a, b) => a + b, 0);
export const length = (d: Done, group?: string): number => sum(d.m.filter(x => !group || x.group === group).map(x => x.L));
export const number = (d: Done, group?: string): number => d.m.filter(x => !group || x.group === group).length;
export const near = (p: V3, x: number, y: number, z: number, tol = 1e-4): boolean => len(sub(p, v(x, y, z))) < tol;
export const has = (d: Done, a: number[], b: number[], tol = 1e-4): Member | undefined => d.m.find(m => (near(m.a, a[0], a[1], a[2], tol) && near(m.b, b[0], b[1], b[2], tol)) || (near(m.b, a[0], a[1], a[2], tol) && near(m.a, b[0], b[1], b[2], tol)));
/** Second moment about a horizontal axis across the member (bending under gravity), and the other one, from the axes the member really has. */
export const about = (m: Member, d: V3): number => { const p = m.y.x * d.x + m.y.y * d.y + m.y.z * d.z, q = m.z.x * d.x + m.z.y * d.y + m.z.z * d.z; return p * p * m.Iz + q * q * m.Iy + 2 * p * q * m.Iyz; };
