/**
 * A model as tables in a CSV or text file, as a spreadsheet saves it: a row with only the name of a table (Units, Nodes,
 * Sections, Materials, Members, Supports, Loads), then the names of its columns, then the rows. The layout is described in
 * the user guide; EXAMPLE_CSV is the file that the import window offers to download.
 */
import { V3, v, isV3 } from '../../geom/vec';
import { parseCSV } from '../formats';
import { memberAxes } from '../../fe/model';
import { findShape } from '../../design/shapes';
import { materialSpec } from './materials';
import { As, clean, count, idOf, ImportError, MaterialSpec, RawModel, SectionSpec, SkipList } from './types';

export const EXAMPLE_CSV = `Units
Length,Force,Section,Stress
m,kN,mm,MPa

Nodes
Name,X,Y,Z
A0,0,0,0
B0,6,0,0
A1,0,0,4
B1,6,0,4

Sections
Name,Shape,Depth,Width,Web,Flange
Column,I,240,240,10,17
Girder,I,300,150,7.1,10.7

Members
Name,Start,End,Section,Material
C1,A0,A1,Column,Steel S355
C2,B0,B1,Column,Steel S355
G1,A1,B1,Girder,Steel S355

Supports
Node,Conditions
A0,fixed
B0,fixed

Loads
Case,Node,Member,Fx,Fy,Fz
G,,G1,0,0,-20
W,A1,,15,0,0
`;
const TABLES = ['units', 'nodes', 'sections', 'materials', 'members', 'supports', 'loads'];
const LENGTHS: Record<string, number> = { mm: 1e-3, cm: 1e-2, m: 1, in: 0.0254, inch: 0.0254, '"': 0.0254, ft: 0.3048, "'": 0.3048 };
const FORCES: Record<string, number> = { n: 1, kn: 1e3, mn: 1e6, lb: 4.4482216152605, lbf: 4.4482216152605, kip: 4448.2216152605, kips: 4448.2216152605, k: 4448.2216152605, kgf: 9.80665, tf: 9806.65 };
const STRESSES: Record<string, number> = { pa: 1, kpa: 1e3, mpa: 1e6, 'n/mm2': 1e6, gpa: 1e9, psi: 6894.757293168, ksi: 6894757.293168 };

/** Cells of a delimited text, with quotes. */
export function cells(text: string, d: string): string[][] {
  const rows: string[][] = [[]]; let c = '', q = false; const end = () => { rows[rows.length - 1].push(c.trim()); c = ''; };
  for (let i = 0; i < text.length; i++) { const k = text[i]; if (q) { if (k === '"') { if (text[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += k; } else if (k === '"' && !c.trim()) { q = true; c = ''; } else if (k === d) end(); else if (k === '\n') { end(); rows.push([]); } else if (k !== '\r') c += k; }
  end(); return rows;
}
interface Table { head: string[]; rows: { n: number; c: string[] }[] }

export function readTables(name: string, buf: ArrayBuffer): RawModel {
  if (new Uint8Array(buf.slice(0, 2)).join() === '80,75') throw new ImportError('This is a spreadsheet file, not CSV. In your spreadsheet program choose “Save as” and the type CSV.');
  let text: string; try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { text = new TextDecoder(buf.byteLength > 1 && new Uint8Array(buf)[0] === 0xff ? 'utf-16le' : 'windows-1252').decode(buf); }
  text = text.replace(/^\uFEFF/, ''); if (!text.trim()) throw new ImportError('This file is empty.');
  if (/\u0000/.test(text.slice(0, 2000))) throw new ImportError('This is not a text file.');
  const lines = text.split('\n', 400), n = (d: string) => lines.reduce((s, l) => s + l.split(d).length - 1, 0), D = [',', ';', '\t'].reduce((a, b) => (n(b) > n(a) ? b : a)), all = cells(text, D), comma = D !== ',' && /\d,\d/.test(text);
  const num = (s: string | undefined): number => { const t = (s ?? '').replace(/\s/g, ''); return t === '' ? 0 : Number(comma ? t.replace(',', '.') : t); };
  const tables = new Map<string, Table>(); let now: Table | null = null, title = false;
  all.forEach((c, i) => {
    const filled = c.filter(Boolean); if (!filled.length || c[0].startsWith('#')) return; const t = c[0].toLowerCase().replace(/[:\s[\]*]/g, '');
    if (filled.length === 1 && TABLES.includes(t)) { if (tables.has(t)) now = tables.get(t)!; else tables.set(t, now = { head: [], rows: [] }); title = true; return; }
    if (!now) return; if (title) { now.head = c.map(x => x.toLowerCase().replace(/\s*[[(].*$/, '').replace(/[\s_-]/g, '')); title = false; return; } now.rows.push({ n: i + 1, c });
  });
  const raw: RawModel = { format: 'CSV', name, unit: { f: 1, label: 'm', known: false }, groups: [], members: [], arcs: [], shells: [], bodies: [], points: [], supports: [], loads: [], facts: [], assumed: [], skipped: [] };
  if (!tables.has('nodes') || !tables.has('members')) {
    const pts = parseCSV(text).filter((p): p is V3 => isV3(p)); if (!pts.length) throw new ImportError(tables.size ? `The tables Nodes and Members are needed; this file has ${[...tables.keys()].join(', ')}.` : 'This file holds neither points (two or three numbers in a row) nor the tables Nodes and Members. The import window has an example of the layout to download.');
    raw.points = pts; raw.facts.push(`${count(pts.length, 'point')}, no members`); return raw;
  }
  const skip = new SkipList(), T = (t: string) => tables.get(t) ?? { head: [], rows: [] }, col = (t: Table, ...names: string[]) => { const i = t.head.findIndex(h => names.includes(h)); return (c: string[]) => (i < 0 ? '' : c[i] ?? ''); };
  // Units
  const U = T('units'), u0 = U.rows[0]?.c ?? [], uw = (...k: string[]) => col(U, ...k)(u0).toLowerCase(), pick = (w: string, m: Record<string, number>, def: number, what: string) => { if (!w) return def; const f = m[w.replace('²', '2')]; if (!f) throw new ImportError(`The unit “${clean(w)}” for ${what} is not known. Known: ${Object.keys(m).filter(k => /\w/.test(k)).join(', ')}.`); return f; };
  const wl = uw('length'), us = ['in', 'inch', '"', 'ft', "'"].includes(wl), L = pick(wl, LENGTHS, 1, 'lengths'), F = pick(uw('force'), FORCES, us ? 4448.2216152605 : 1e3, 'forces'), DIM = pick(uw('section', 'sections', 'sectionsize', 'size'), LENGTHS, us ? 0.0254 : 1e-3, 'section sizes'), ST = pick(uw('stress'), STRESSES, us ? 6894757.293168 : 1e6, 'stresses');
  raw.unit = { f: L, label: wl || 'm', known: !!wl }; if (!U.rows.length) raw.assumed.push('The file has no table Units: forces in kN, section sizes in mm.'); else if (!uw('force') || !uw('section', 'sections', 'sectionsize', 'size')) raw.assumed.push(`Units that are not given: ${us ? 'kip, in and ksi' : 'kN, mm and MPa'}.`);
  const row = (r: { n: number }) => `row ${r.n}`;
  // Nodes
  const N = T('nodes'), nn = col(N, 'name', 'node', 'id', 'no', 'number'), X = col(N, 'x'), Y = col(N, 'y'), Z = col(N, 'z'), nodes = new Map<string, V3>();
  if (!N.head.includes('x')) throw new ImportError('The table Nodes needs the columns Name, X, Y and Z.');
  for (const r of N.rows) { const p = v(num(X(r.c)), num(Y(r.c)), num(Z(r.c))), k = nn(r.c); if (!k || ![p.x, p.y, p.z].every(Number.isFinite)) { skip.add('node', `${row(r)} has no name or a coordinate that is not a number`); continue; } if (nodes.has(k)) { skip.add('node', `${row(r)}: the name ${clean(k, 20)} is used twice`); continue; } nodes.set(k, p); }
  // Sections and materials
  const sections = new Map<string, SectionSpec>(), S = T('sections'), sn = col(S, 'name', 'section'), sh = col(S, 'shape', 'type'), dims = [col(S, 'depth', 'diameter', 'height', 'h', 'd'), col(S, 'width', 'b'), col(S, 'web', 'thickness', 'wall', 'tw', 't'), col(S, 'flange', 'tf')];
  for (const r of S.rows) {
    const [h, b, t, tf] = dims.map(f => num(f(r.c)) * DIM), k = sn(r.c), w = sh(r.c).toLowerCase(), ok = (...x: number[]) => x.every(q => q > 0); let s: SectionSpec | null = null;
    if (/^(i|h|wide ?flange|i-?section)$/.test(w) && ok(h, b, t, tf)) s = { kind: 'i', h, b, tw: t, tf }; else if (/^(rect|rectangle|rectangular|square)$/.test(w) && ok(h)) s = { kind: 'rect', h, b: b || h }; else if (/^(box|rhs|shs|hollow ?rectangle|hollow)$/.test(w) && ok(h, t)) s = { kind: 'rhs', h, b: b || h, t };
    else if (/^(circle|round|circular|rod|bar)$/.test(w) && ok(h)) s = { kind: 'circle', d: h }; else if (/^(tube|chs|pipe)$/.test(w) && ok(h, t)) s = { kind: 'tube', d: h, t }; else if (/^(channel|c|u)$/.test(w) && ok(h, b, t, tf)) s = { kind: 'channel', h, b, tw: t, tf }; else if (/^(angle|l)$/.test(w) && ok(h, t)) s = { kind: 'angle', h, b: b || h, t }; else if (w === 'aisc' && findShape(k)) s = { kind: 'aisc', name: findShape(k)!.name };
    if (k && s) sections.set(k, s); else skip.add('section', `${row(r)}: ${k ? 'the shape is not known or a size is missing. Shapes: I, rectangle, box, circle, tube, channel, angle, AISC' : 'it has no name'}`);
  }
  const mats = new Map<string, MaterialSpec>(), M = T('materials'), mn = col(M, 'name', 'material'), mE = col(M, 'e', 'modulus'), mf = col(M, 'strength', 'fy', 'fc'), mr = col(M, 'density'), mv = col(M, 'nu', 'poisson');
  for (const r of M.rows) { const E = num(mE(r.c)) * ST, k = mn(r.c); if (!k || !(E > 0)) { skip.add('material', `${row(r)}: a name and the modulus E are needed`); continue; } const rho = num(mr(r.c)); if (![rho, num(mf(r.c)), num(mv(r.c))].every(Number.isFinite)) { skip.add('material', `${row(r)}: a value is not a number`); continue; } mats.set(k, { label: clean(k), custom: { E, nu: num(mv(r.c)) || 0.3, rho: (us ? 16.01846337396 : 1) * rho || 0, fy: num(mf(r.c)) * ST || 0, alpha: 1.2e-5 } }); if (!rho) raw.assumed.push(`Material ${clean(k, 30)} has no density: its weight is zero.`); }
  // Members: one group for each section, material, type and release
  const B = T('members'), bn = col(B, 'name', 'member', 'id', 'no', 'number'), b1 = col(B, 'start', 'from', 'starts', 'node1', 'i'), b2 = col(B, 'end', 'to', 'node2', 'j'), bs = col(B, 'section'), bm = col(B, 'material'), bt = col(B, 'type', 'kind'), ba = col(B, 'angle', 'rotation'), r1 = col(B, 'startrelease'), r2 = col(B, 'endrelease'), index = new Map<string, number>(), names = new Set<string>();
  for (const r of B.rows) {
    const a = nodes.get(b1(r.c)), b = nodes.get(b2(r.c)), nm = idOf(bn(r.c) || `M${r.n}`), w = bt(r.c).toLowerCase(), as: As = /^(truss|bar)/.test(w) ? 'truss' : /^(tension|cable|tie)/.test(w) ? 'tension' : /^(compression|strut)/.test(w) ? 'compression' : 'beam';
    if (!a || !b) { skip.add('member', `${row(r)}: node ${clean((a ? b2 : b1)(r.c), 20) || '(none)'} is not in the table Nodes`); continue; } if (names.has(nm)) { skip.add('member', `${row(r)}: the name ${nm} is used twice`); continue; } names.add(nm);
    const k = bs(r.c), sec = sections.get(k) ?? (findShape(k) ? { kind: 'aisc' as const, name: findShape(k)!.name } : undefined), m = bm(r.c), mat = mats.get(m) ?? materialSpec(m, 'member'), rel: [string, string] = [r1(r.c), r2(r.c)].map(x => (/^(pin|pinned|hinge|hinged)$/i.test(x) ? 'ry rz' : x.toLowerCase())) as [string, string];
    if (k && !sec) raw.assumed.push(`Section “${clean(k, 30)}” is not in the table Sections and not an AISC name: an I-section stands in for it.`); if (rel.some(x => x && !/^((ux|uy|uz|rx|ry|rz)(\s+|$))+$/.test(x))) { skip.add('end release', `${row(r)}: “${clean(rel.find(x => x), 20)}” is not one of ux uy uz rx ry rz or pin`); rel[0] = rel[1] = ''; }
    const key = JSON.stringify([k, m, as, rel]); let g = index.get(key); if (g === undefined) { g = raw.groups.length; index.set(key, g); raw.groups.push({ label: clean(k) || 'Members', role: 'member', as, ...(sec ? { section: sec, sectionName: clean(k) } : {}), material: mat, ...(as === 'beam' && (rel[0] || rel[1]) ? { rel } : {}) }); }
    let ang = num(ba(r.c)); if (!Number.isFinite(ang)) { skip.add('angle', `${row(r)}: it is not a number, so the member is not turned`); ang = 0; } raw.members.push({ a, b, g, name: nm, ...(ang ? { up: upFrom(a, b, ang) } : {}) });
  }
  if (!raw.members.length) throw new ImportError(`No member could be read. ${skip.list().slice(0, 3).map(s => `${s.what}: ${s.why}`).join('; ')}.`);
  for (const g of raw.groups) if (g.material?.assumed) raw.assumed.push(g.material.assumed + '.'); raw.assumed = [...new Set(raw.assumed)];
  // Supports and loads
  const Q = T('supports'), qn = col(Q, 'node', 'name'), qc = col(Q, 'conditions', 'condition', 'type', 'support');
  for (const r of Q.rows) { const p = nodes.get(qn(r.c)), c = (qc(r.c) || 'fixed').toLowerCase().replace(/[,;+]/g, ' ').trim(); if (!p) { skip.add('support', `${row(r)}: node ${clean(qn(r.c), 20) || '(none)'} is not in the table Nodes`); continue; } if (!/^(fixed|pinned|((ux|uy|uz|rx|ry|rz)(\s+|$))+)$/.test(c)) { skip.add('support', `${row(r)}: “${clean(c, 20)}” is not fixed, pinned or a list such as ux uy uz`); continue; } raw.supports.push({ p, cond: c }); }
  const W = T('loads'), wc = col(W, 'case', 'loadcase'), wn = col(W, 'node'), wm = col(W, 'member'), f = ['fx', 'fy', 'fz', 'mx', 'my', 'mz'].map(k => col(W, k));
  for (const r of W.rows) {
    const q = f.map(k => num(k(r.c))), cs = idOf(wc(r.c) || 'LC1'), on = wn(r.c), me = wm(r.c); if (!q.every(Number.isFinite) || !q.some(x => x)) { skip.add('load', `${row(r)}: it has no number, or one that cannot be read`); continue; }
    if (on) { const p = nodes.get(on); if (!p) { skip.add('load', `${row(r)}: node ${clean(on, 20)} is not in the table Nodes`); continue; } raw.loads.push({ kind: 'point', case: cs, p, f: v(q[0] * F, q[1] * F, q[2] * F), m: v(q[3] * F * L, q[4] * F * L, q[5] * F * L) }); }
    else if (me) { if (!names.has(idOf(me))) { skip.add('load', `${row(r)}: member ${clean(me, 20)} is not in the table Members`); continue; } if (q[3] || q[4] || q[5]) { skip.add('load', `${row(r)}: a load on a member has Fx, Fy and Fz only`); continue; } raw.loads.push({ kind: 'line', case: cs, members: [idOf(me)], q: v(q[0] * F / L, q[1] * F / L, q[2] * F / L) }); }
    else skip.add('load', `${row(r)}: it names neither a node nor a member`);
  }
  raw.skipped = skip.list(); raw.facts.push(`Tables with ${count(nodes.size, 'node')}, ${count(raw.members.length, 'member')}, ${count(raw.supports.length, 'support')} and ${count(raw.loads.length, 'load')}`);
  return raw;
}
/** The depth direction of a section turned by an angle (degrees) about its member, by the same rule as the Angle of Beam. */
function upFrom(a: V3, b: V3, deg: number): V3 { const R = memberAxes(a, b, null, deg * Math.PI / 180); return v(R[6], R[7], R[8]); }
