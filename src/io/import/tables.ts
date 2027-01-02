/**
 * A model as tables in a CSV or text file, as a spreadsheet saves it: a row with only the name of a table (Units, Nodes,
 * Sections, Materials, Members, Supports, Loads), then the names of its columns, then the rows. The layout is described in
 * the user guide; EXAMPLE_CSV is the file that the import window offers to download.
 */
import { V3, v } from '../../geom/vec';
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
interface Row { n: number; c: string[] }
interface Table { title: string; head: string[]; unit: string[]; rows: Row[]; used: Set<number> }

/**
 * The separator of a file: a tab or semicolon when at least half of the lines with a separator have one (a number never holds
 * either), otherwise the comma. What stands in quotes does not count.
 */
export function separator(text: string): ',' | ';' | '\t' {
  let tab = 0, semi = 0, any = 0; for (const l of text.split('\n', 400)) { const q = l.replace(/"[^"]*"/g, ''); if (!/[,;\t]/.test(q)) continue; any++; if (q.includes('\t')) tab++; if (q.includes(';')) semi++; }
  return tab * 2 >= any && tab ? '\t' : semi * 2 >= any && semi ? ';' : ',';
}
/**
 * What the commas in the numbers of a file are. One cell can settle it for all: “1,5” and “0,125” can only be decimals, “1,200,000”
 * and “1,200.5” only thousands. With nothing but cells such as “1,200” both readings are possible, and the user has to say.
 */
export type Commas = 'none' | 'decimal' | 'thousands' | 'open' | 'mixed';
export function commasOf(all: string[][]): { kind: Commas; sample: string; dots: boolean } {
  let dec = 0, tho = 0, open = '', dots = false, point = false; for (const r of all) for (const c0 of r) {
    const c = c0.replace(/\s/g, ''); if (!/^[-+]?[\d.,]*\d[\d.,]*(e[-+]?\d+)?$/i.test(c)) continue;
    if (!c.includes(',')) { if (/^[-+]?\d*\.\d+$/.test(c) && !/^[-+]?[1-9]\d{0,2}\.\d{3}$/.test(c)) point = true; continue; }
    if (/^[-+]?\d{1,3}(\.\d{3})+,\d+$/.test(c)) { dec++; dots = true; } else if (/^[-+]?[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(c)) { if (/,.*[,.]/.test(c)) tho++; else open ||= c; } else if (/^[-+]?\d*,\d+(e[-+]?\d+)?$/i.test(c)) dec++;
  }
  const kind: Commas = dec && tho ? 'mixed' : dec ? 'decimal' : tho ? 'thousands' : open ? (point ? 'thousands' : 'open') : 'none'; return { kind, sample: open, dots };
}
/** The number in a cell, NaN when it is none or does not fit the way the file writes its numbers. An empty cell is NaN too: each table says what that means for it. */
const reader = (commas: Commas, dots: boolean) => (s: string | undefined): number => {
  const t = (s ?? '').replace(/\s/g, ''); if (t === '') return NaN; if (!/^[-+]?[\d.,]+(e[-+]?\d+)?$/i.test(t)) return NaN;
  if (!t.includes(',')) return commas === 'decimal' && /^[-+]?[1-9]\d{0,2}(\.\d{3})+$/.test(t) ? (dots ? Number(t.replace(/\./g, '')) : NaN) : Number(t);
  if (commas === 'decimal') return dots && /^[-+]?\d{1,3}(\.\d{3})+,\d+$/.test(t) ? Number(t.replace(/\./g, '').replace(',', '.')) : Number(t.replace(',', '.'));
  if (commas === 'thousands') return /^[-+]?[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(t) ? Number(t.replace(/,/g, '')) : NaN;
  return NaN;
};
/** Heading of a column without its unit, and that unit: “x [mm]” → x, mm. */
const heading = (x: string): [string, string] => { const m = /[[(]\s*([^\])]*)/.exec(x); return [x.toLowerCase().replace(/\s*[[(].*$/, '').replace(/[\s_-]/g, ''), (m?.[1] ?? '').trim().toLowerCase().replace('²', '2')]; };
const NODE_WORDS = ['node', 'nodes', 'joint', 'joints', 'knoten', 'nœud', 'noeud', 'nodo'];

export function readTables(name: string, buf: ArrayBuffer): RawModel {
  if (new Uint8Array(buf.slice(0, 2)).join() === '80,75') throw new ImportError('This is a spreadsheet file, not CSV. In your spreadsheet program choose “Save as” and the type CSV.');
  let text: string; try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { text = new TextDecoder(buf.byteLength > 1 && new Uint8Array(buf)[0] === 0xff ? 'utf-16le' : 'windows-1252').decode(buf); }
  text = text.replace(/^\uFEFF/, ''); if (!text.trim()) throw new ImportError('This file is empty.');
  if (/\u0000/.test(text.slice(0, 2000))) throw new ImportError('This is not a text file.');
  const all = cells(text, separator(text)), c = commasOf(all), one = (k: Commas) => build(name, all, reader(k, c.dots));
  if (c.kind !== 'open') {
    const MIXED = 'Commas stand for decimals in some numbers of this file and for thousands in others. The rows with such numbers are left out: write all numbers in one way.'; let r: RawModel; try { r = one(c.kind); } catch (e) { throw c.kind === 'mixed' ? new ImportError(`${MIXED} ${(e as Error).message}`) : e; }
    if (c.kind === 'mixed') r.warnings.push(MIXED);
    if (c.kind === 'decimal') r.assumed.push('The comma in numbers is the decimal comma: 1,5 is one and a half.'); if (c.kind === 'thousands') r.assumed.push('The comma in numbers separates thousands: 1,200 is twelve hundred.');
    return r;
  }
  // Both readings are made, and the window asks which one is meant.
  const n = c.sample, big = n.replace(/,/g, ''), small = String(Number(n.replace(',', '.'))), a = one('thousands'), b = one('decimal');
  return { ...a, ask: { text: `Numbers such as ${n} can be read in two ways.`, choices: [{ key: 'thousands', label: `${n} is ${big} (comma for thousands)`, model: a }, { key: 'decimal', label: `${n} is ${small} (decimal comma)`, model: b }] } };
}

function build(name: string, all: string[][], num: (s: string | undefined) => number): RawModel {
  const skip = new SkipList(), tables = new Map<string, Table>(), row = (r: Row) => `row ${r.n}`; let now = null as Table | null, order = null as number[] | null, title = false, blank = true, other = '', early = 0;
  /** A number that may be missing: empty is 0. */
  const num0 = (s: string | undefined): number => ((s ?? '').trim() === '' ? 0 : num(s));
  all.forEach((c, i) => {
    const filled = c.filter(Boolean); if (!filled.length) { blank = true; return; } if (c[0].startsWith('#')) return; const t = c[0].toLowerCase().replace(/[:\s[\]*]/g, ''), after = blank; blank = false;
    if (filled.length === 1 && TABLES.includes(t)) { other = ''; if (tables.has(t)) now = tables.get(t)!; else tables.set(t, now = { title: c[0].replace(/[:[\]*]/g, '').trim(), head: [], unit: [], rows: [], used: new Set() }); title = true; return; }
    // A single word after an empty row, where the table has more columns: the name of a table that the import does not know.
    if (now && !title && filled.length === 1 && c[0] && after && now.head.length > 1 && Number.isNaN(num(c[0]))) { other = clean(c[0], 30); skip.add('table', `“${other}” is not one of ${TABLES.map(x => x[0].toUpperCase() + x.slice(1)).join(', ')}`); return; }
    if (other) return; if (!now) { early++; return; }
    if (title) {
      const h = c.map(heading), names = h.map(x => x[0]), units = h.map(x => x[1]); while (names.length && !names[names.length - 1]) names.pop(); title = false;
      // The same table a second time may have its columns in another order: they are brought into the first one.
      if (now.head.length) { order = names.map(x => { let k = now!.head.indexOf(x); if (k < 0) { k = now!.head.length; now!.head.push(x); now!.unit.push(units[names.indexOf(x)]); } return k; }); } else { now.head = names; now.unit = units; order = null; } return;
    }
    if (c.slice(order ? order.length : now.head.length).some(Boolean)) { skip.add('row', `row ${i + 1} has more cells than the table ${now.title} has columns. A comma inside of a number needs quotes, or a semicolon between the cells`); return; }
    let cells1 = c; if (order) { cells1 = now.head.map(() => ''); order.forEach((k, q) => { cells1[k] = c[q] ?? ''; }); } now.rows.push({ n: i + 1, c: cells1 });
  });
  const raw: RawModel = { format: 'CSV', name, unit: { f: 1, label: 'm', known: false }, groups: [], members: [], arcs: [], shells: [], bodies: [], points: [], supports: [], loads: [], facts: [], assumed: [], skipped: [], warnings: [] };
  if (!tables.has('nodes') || !tables.has('members')) { if (tables.size) throw new ImportError(`The tables Nodes and Members are needed; this file has ${[...tables.keys()].join(', ')}.`); return points(raw, all, num); }
  if (early) skip.add('row', 'it stands before the first table', early);
  const T = (t: string): Table => tables.get(t) ?? { title: t, head: [], unit: [], rows: [], used: new Set() }, col = (t: Table, ...names: string[]) => { const i = t.head.findIndex(h => names.includes(h)); if (i >= 0) t.used.add(i); return (c: string[]) => (i < 0 ? '' : c[i] ?? ''); };
  // Units: from the table Units, or from the headings (“x [mm]”). Where the two do not agree, the headings are what stands at the numbers, and nobody can say which is right.
  const U = T('units'), u0 = U.rows[0]?.c ?? [], uw = (...k: string[]) => col(U, ...k)(u0).toLowerCase(), known = (w: string, m: Record<string, number>): number | undefined => m[w.replace('²', '2')] ?? m[w.replace('²', '2').split('/')[0]], pick = (w: string, m: Record<string, number>, def: number, what: string) => { if (!w) return def; const f = m[w.replace('²', '2')]; if (!f) throw new ImportError(`The unit “${clean(w)}” for ${what} is not known. Known: ${Object.keys(m).filter(k => /\w/.test(k)).join(', ')}.`); return f; };
  const inHead = (t: string, m: Record<string, number>, ...names: string[]): string => { const q = T(t); for (let i = 0; i < q.head.length; i++) if (names.includes(q.head[i]) && q.unit[i] && known(q.unit[i], m) !== undefined) return m[q.unit[i]] !== undefined ? q.unit[i] : q.unit[i].split('/')[0]; return ''; }, given = (w: string, h: string, m: Record<string, number>, what: string): string => { if (w && h && m[w.replace('²', '2')] && known(h, m) !== m[w.replace('²', '2')]) raw.warnings.push(`The table Units gives ${w} for ${what}, but a heading says ${h}. ${w} is used: check the sizes.`); return w || h; };
  const wl = given(uw('length'), inHead('nodes', LENGTHS, 'x', 'y', 'z'), LENGTHS, 'lengths'), us = ['in', 'inch', '"', 'ft', "'"].includes(wl), wf = given(uw('force'), inHead('loads', FORCES, 'fx', 'fy', 'fz'), FORCES, 'forces'), wd = given(uw('section', 'sections', 'sectionsize', 'size'), inHead('sections', LENGTHS, 'depth', 'width', 'web', 'flange', 'diameter', 'height', 'thickness', 'wall', 'h', 'b', 'd', 't', 'tw', 'tf'), LENGTHS, 'section sizes'), ws = given(uw('stress'), inHead('materials', STRESSES, 'e', 'modulus'), STRESSES, 'stresses');
  const L = pick(wl, LENGTHS, 1, 'lengths'), F = pick(wf, FORCES, us ? 4448.2216152605 : 1e3, 'forces'), DIM = pick(wd, LENGTHS, us ? 0.0254 : 1e-3, 'section sizes'), ST = pick(ws, STRESSES, us ? 6894757.293168 : 1e6, 'stresses'); if (U.rows.length > 1) skip.add('row', 'the table Units has one row of units: the others are not used', U.rows.length - 1);
  raw.unit = { f: L, label: wl || 'm', known: !!wl }; { const loads = T('loads').rows.length > 0, secs = T('sections').rows.length > 0, mts = T('materials').rows.length > 0, miss = [loads && !wf && `forces in ${us ? 'kip' : 'kN'}`, secs && !wd && `section sizes in ${us ? 'in' : 'mm'}`, mts && !ws && `stresses in ${us ? 'ksi' : 'MPa'}`].filter(Boolean); if (miss.length) raw.assumed.push(`The file does not give these units: ${miss.join(', ')} are assumed.`); }
  /** The cells of these columns that are empty or no number, in words; empty when all are numbers. */
  const wrong = (r: Row, c: [string, (c: string[]) => string][], need = true): string => c.map(([w, f]) => { const s = f(r.c).trim(); return s === '' ? (need ? `no ${w}` : '') : Number.isFinite(num(s)) ? '' : `${w} = “${clean(s, 15)}” is not a number`; }).filter(Boolean).join(', ');
  // Nodes
  const N = T('nodes'), nn = col(N, 'name', ...NODE_WORDS, 'id', 'no', 'number'), X = col(N, 'x'), Y = col(N, 'y'), Z = col(N, 'z'), nodes = new Map<string, V3>(), lostNodes = new Set<string>();
  if (!N.head.includes('x')) throw new ImportError('The table Nodes needs the columns Name, X, Y and Z.');
  const flat = ['y', 'z'].filter(k => !N.head.includes(k)); if (flat.length) raw.assumed.push(`The table Nodes has no column ${flat.map(k => k.toUpperCase()).join(' and no column ')}: ${flat.join(' and ')} = 0 for all nodes.`); const axes: [string, (c: string[]) => string][] = [['x', X], ['y', Y], ['z', Z]].filter(([k]) => !flat.includes(k as string)) as [string, (c: string[]) => string][];
  for (const r of N.rows) { const k = nn(r.c), bad = wrong(r, axes); if (!k) { skip.add('node', `${row(r)} has no name`); continue; } if (bad) { skip.add('node', `${row(r)}, node ${clean(k, 20)}: ${bad}`); lostNodes.add(k); continue; } if (nodes.has(k)) { skip.add('node', `${row(r)}: the name ${clean(k, 20)} is used twice. The first one counts`); continue; } nodes.set(k, v(num0(X(r.c)), num0(Y(r.c)), num0(Z(r.c)))); }
  const noNode = (k: string): string => (!k ? 'a node is not given' : `node ${clean(k, 20)} ${lostNodes.has(k) ? 'could not be read' : 'is not in the table Nodes'}`);
  // Sections and materials
  const sections = new Map<string, SectionSpec>(), S = T('sections'), sn = col(S, 'name', 'section'), sh = col(S, 'shape', 'type'), dims = [col(S, 'depth', 'diameter', 'height', 'h', 'd'), col(S, 'width', 'b'), col(S, 'web', 'thickness', 'wall', 'tw', 't'), col(S, 'flange', 'tf')], square: string[] = []; let sharp = false;
  for (const r of S.rows) {
    const k = sn(r.c), bad = wrong(r, [['Depth', dims[0]], ['Width', dims[1]], ['Web', dims[2]], ['Flange', dims[3]]], false); if (k && bad) { skip.add('section', `${row(r)}, ${clean(k, 20)}: ${bad}`); continue; }
    const [h, b, t, tf] = dims.map(f => num0(f(r.c)) * DIM), w = sh(r.c).toLowerCase(), ok = (...x: number[]) => x.every(q => q > 0); let s: SectionSpec | null = null;
    if (/^(i|h|wide ?flange|i-?section)$/.test(w) && ok(h, b, t, tf)) s = { kind: 'i', h, b, tw: t, tf }; else if (/^(rect|rectangle|rectangular|square)$/.test(w) && ok(h)) s = { kind: 'rect', h, b: b || h }; else if (/^(box|rhs|shs|hollow ?rectangle|hollow)$/.test(w) && ok(h, t)) s = { kind: 'rhs', h, b: b || h, t };
    else if (/^(circle|round|circular|rod|bar)$/.test(w) && ok(h)) s = { kind: 'circle', d: h }; else if (/^(tube|chs|pipe)$/.test(w) && ok(h, t)) s = { kind: 'tube', d: h, t }; else if (/^(channel|c|u)$/.test(w) && ok(h, b, t, tf)) s = { kind: 'channel', h, b, tw: t, tf }; else if (/^(angle|l)$/.test(w) && ok(h, t)) s = { kind: 'angle', h, b: b || h, t }; else if (w === 'aisc' && findShape(k)) s = { kind: 'aisc', name: findShape(k)!.name };
    if (k && s && sections.has(k)) { skip.add('section', `${row(r)}: the name ${clean(k, 20)} is used twice. The first one counts`); continue; } if (s && !b && (s.kind === 'rect' || s.kind === 'rhs' || s.kind === 'angle') && !/^(square|shs)$/.test(w)) square.push(clean(k, 20)); if (s && /^(rhs|i|channel|angle)$/.test(s.kind)) sharp = true;
    if (k && s) sections.set(k, s); else skip.add('section', `${row(r)}: ${k ? 'the shape is not known or a size is missing. Shapes: I, rectangle, box, circle, tube, channel, angle, AISC' : 'it has no name'}`);
  }
  if (square.length) raw.assumed.push(`No width is given for ${square.slice(0, 6).join(', ')}${square.length > 6 ? ' …' : ''}: as wide as deep.`);
  if (sharp) raw.assumed.push('Sections from sizes have sharp corners. Rolled I-shapes, channels and angles have 1 to 4 % more area, rounded hollow sections 2 to 10 % less: give an AISC name where the table values matter.');
  const mats = new Map<string, MaterialSpec>(), M = T('materials'), mn = col(M, 'name', 'material'), mE = col(M, 'e', 'modulus'), mf = col(M, 'strength', 'fy', 'fc'), mr = col(M, 'density'), mv = col(M, 'nu', 'poisson');
  for (const r of M.rows) {
    const k = mn(r.c), E = num0(mE(r.c)) * ST, bad = wrong(r, [['E', mE], ['Strength', mf], ['Density', mr], ['Nu', mv]], false); if (!k || bad || !(E > 0)) { skip.add('material', `${row(r)}: ${bad || 'a name and the modulus E are needed'}`); continue; } if (mats.has(k)) { skip.add('material', `${row(r)}: the name ${clean(k, 20)} is used twice. The first one counts`); continue; }
    const rho = num0(mr(r.c)), nu = num0(mv(r.c)), fy = num0(mf(r.c)); mats.set(k, { label: clean(k), custom: { E, nu: nu || 0.3, rho: (us ? 16.01846337396 : 1) * rho || 0, fy: fy * ST || 0, alpha: 1.2e-5 } }); const miss = [!rho && 'no density, so its weight is zero', !fy && 'no strength, so its utilization is not computed', !nu && "no Poisson's ratio: 0.3 is used"].filter(Boolean); if (miss.length) raw.assumed.push(`Material ${clean(k, 30)} has ${miss.join('; ')}.`);
  }
  // Members: one group for each section, material, type and release
  const B = T('members'), bn = col(B, 'name', 'member', 'id', 'no', 'number'), b1 = col(B, 'start', 'from', 'starts', 'node1', 'i'), b2 = col(B, 'end', 'to', 'node2', 'j'), bs = col(B, 'section'), bm = col(B, 'material'), bt = col(B, 'type', 'kind'), ba = col(B, 'angle', 'rotation'), r1 = col(B, 'startrelease'), r2 = col(B, 'endrelease'), index = new Map<string, number>(), names = new Set<string>();
  for (const r of B.rows) {
    const a = nodes.get(b1(r.c)), b = nodes.get(b2(r.c)), nm = idOf(bn(r.c) || `M${r.n}`), w = bt(r.c).toLowerCase(), as: As = /^(truss|bar)/.test(w) ? 'truss' : /^(tension|cable|tie)/.test(w) ? 'tension' : /^(compression|strut)/.test(w) ? 'compression' : 'beam';
    if (!a || !b) { skip.add('member', `${row(r)}: ${noNode((a ? b2 : b1)(r.c))}`); continue; } if (names.has(nm)) { skip.add('member', `${row(r)}: the name ${nm} is used twice`); continue; } names.add(nm);
    if (a === b) raw.warnings.push(`Row ${r.n}: member ${nm} starts and ends at node ${clean(b1(r.c), 20)}. It has no length and is left out.`); if (w && as === 'beam' && !/^(beam|frame|column|member)/.test(w)) raw.warnings.push(`Row ${r.n}: “${clean(w, 20)}” is not a type of member (beam, truss, tension, compression): ${nm} is a beam.`);
    const k = bs(r.c), sec = sections.get(k) ?? (findShape(k) ? { kind: 'aisc' as const, name: findShape(k)!.name } : undefined), m = bm(r.c), mat = mats.get(m) ?? materialSpec(m, 'member'), rel: [string, string] = [r1(r.c), r2(r.c)].map(x => (/^(pin|pinned|hinge|hinged)$/i.test(x) ? 'ry rz' : x.toLowerCase())) as [string, string];
    if (k && !sec) raw.assumed.push(`Section “${clean(k, 30)}” is not in the table Sections and not an AISC name: an I-section stands in for it.`); else if (!k) raw.assumed.push('Members without a section in the table get an I-section to start with. Change it on the canvas.'); if (rel.some(x => x && !/^((ux|uy|uz|rx|ry|rz)(\s+|$))+$/.test(x))) { skip.add('end release', `${row(r)}: “${clean(rel.find(x => x), 20)}” is not one of ux uy uz rx ry rz or pin`); rel[0] = rel[1] = ''; }
    if (as !== 'beam' && /u|rx/.test(rel.join())) skip.add('end release', `${row(r)}: a ${as === 'truss' ? 'truss bar' : `${as}-only bar`} has hinges at its ends and no other release`);
    const key = JSON.stringify([k, m, as, rel]); let g = index.get(key); if (g === undefined) { g = raw.groups.length; index.set(key, g); raw.groups.push({ label: clean(k) || 'Members', role: 'member', as, ...(sec ? { section: sec, sectionName: clean(k) } : {}), material: mat, ...(as === 'beam' && (rel[0] || rel[1]) ? { rel } : {}) }); }
    let ang = num0(ba(r.c)); if (!Number.isFinite(ang)) { skip.add('angle', `${row(r)}: it is not a number, so the member is not turned`); ang = 0; } raw.members.push({ a, b, g, name: nm, ...(ang ? { up: upFrom(a, b, ang) } : {}) });
  }
  if (!raw.members.length) throw new ImportError(`No member could be read. ${skip.list().slice(0, 3).map(s => `${s.what}: ${s.why}`).join('; ')}.`);
  for (const g of raw.groups) if (g.material?.assumed) raw.assumed.push(g.material.assumed + '.');
  // Supports and loads
  const Q = T('supports'), qn = col(Q, 'node', 'name'), qc = col(Q, 'conditions', 'condition', 'type', 'support');
  for (const r of Q.rows) { const p = nodes.get(qn(r.c)), c = (qc(r.c) || 'fixed').toLowerCase().replace(/[,;+]/g, ' ').trim(); if (!p) { skip.add('support', `${row(r)}: ${noNode(qn(r.c))}`); continue; } if (!/^(fixed|pinned|((ux|uy|uz|rx|ry|rz)(\s+|$))+)$/.test(c)) { skip.add('support', `${row(r)}: “${clean(c, 20)}” is not fixed, pinned or a list such as ux uy uz`); continue; } if (!qc(r.c)) raw.assumed.push('Supports without conditions in the table are fixed.'); raw.supports.push({ p, cond: c }); }
  const W = T('loads'), wc = col(W, 'case', 'loadcase'), wn = col(W, 'node'), wm = col(W, 'member'), f = ['fx', 'fy', 'fz', 'mx', 'my', 'mz'].map(k => col(W, k)), part = ['from', 'to', 'start', 'end', 'a', 'b', 'l1', 'l2', 'x1', 'x2', 'distance', 'position', 'x'].filter(k => W.head.includes(k)).map(k => col(W, k));
  for (const r of W.rows) {
    const bad = wrong(r, ['Fx', 'Fy', 'Fz', 'Mx', 'My', 'Mz'].map((k, i) => [k, f[i]]), false), q = f.map(k => num0(k(r.c))), cs = idOf(wc(r.c) || 'LC1'), on = wn(r.c), me = wm(r.c); if (bad || !q.some(x => x)) { skip.add('load', `${row(r)}: ${bad || 'it has no value'}`); continue; }
    if (on && me) { skip.add('load', `${row(r)}: it names a node and a member. Give one of them`); continue; }
    if (on) { const p = nodes.get(on); if (!p) { skip.add('load', `${row(r)}: ${noNode(on)}`); continue; } raw.loads.push({ kind: 'point', case: cs, p, f: v(q[0] * F, q[1] * F, q[2] * F), m: v(q[3] * F * L, q[4] * F * L, q[5] * F * L) }); }
    else if (me) { if (!names.has(idOf(me))) { skip.add('load', `${row(r)}: member ${clean(me, 20)} is not in the table Members`); continue; } if (q[3] || q[4] || q[5]) { skip.add('load', `${row(r)}: a load on a member has Fx, Fy and Fz only`); continue; } if (part.some(k => k(r.c))) { skip.add('load', `${row(r)}: it acts on a part of member ${clean(me, 20)}. Loads of this table cover the whole length: add it with a Line Load or Point Load on the canvas`); continue; } raw.loads.push({ kind: 'line', case: cs, members: [idOf(me)], q: v(q[0] * F / L, q[1] * F / L, q[2] * F / L) }); }
    else skip.add('load', `${row(r)}: it names neither a node nor a member`);
  }
  // Columns with values that nothing above has asked for.
  for (const t of tables.values()) t.head.forEach((h, i) => { const n = t.rows.filter(r => r.c[i]).length; if (!t.used.has(i) && n) skip.add('column', `“${clean(h, 30) || i + 1}” of the table ${t.title} is not one that the import uses (${count(n, 'value')})${t === N && /support|restraint|fix/.test(h) ? '. Supports have a table of their own: Supports, with the columns Node and Conditions' : ''}`); });
  raw.assumed = [...new Set(raw.assumed)]; raw.skipped = skip.list(); raw.facts.push(`Tables with ${count(nodes.size, 'node')}, ${count(raw.members.length, 'member')}, ${count(raw.supports.length, 'support')} and ${count(raw.loads.length, 'load')}`);
  return raw;
}

/** A file without tables: rows of points, with or without the names of the columns. */
function points(raw: RawModel, all: string[][], num: (s: string | undefined) => number): RawModel {
  const NONE = 'This file holds neither points (two or three numbers in a row) nor the tables Nodes and Members. The import window has an example of the layout to download.', rows = all.map((c, i) => ({ n: i + 1, c })).filter(r => r.c.some(Boolean) && !r.c[0].startsWith('#')), h = rows[0].c.map(x => heading(x)), names = h.map(x => x[0]), skip = new SkipList();
  const titled = names.includes('x') && names.includes('y'), worded = !titled && rows.length > 1 && rows[0].c.every(x => !Number.isFinite(num(x))), body = titled || worded ? rows.slice(1) : rows, ix = titled ? ['x', 'y', 'z'].map(k => names.indexOf(k)) : [0, 1, 2], other = titled ? names.map((_, i) => i).filter(i => !ix.includes(i) && body.some(r => r.c[i])) : [];
  // Nodes in space with names are one half of a model. Taken as points, their names and everything beside them would be lost.
  if (titled && names.some(x => NODE_WORDS.includes(x)) && (ix[2] >= 0 || other.length > 1)) throw new ImportError('This is a table of nodes without members. For a model, put the tables Nodes and Members into one file: the import window has an example of the layout to download. For points alone, remove the column with the names of the nodes.');
  const unit = titled ? h[ix[0]][1] : ''; if (LENGTHS[unit]) raw.unit = { f: LENGTHS[unit], label: unit, known: true };
  const filled = (r: Row) => r.c.length - [...r.c].reverse().findIndex(Boolean), wide = body.some(r => filled(r) === 3);
  let two = 0; for (const r of body) {
    const c = titled ? ix.map(i => (i < 0 ? '0' : r.c[i] ?? '')) : Array.from({ length: wide ? Math.max(3, filled(r)) : filled(r) }, (_, i) => r.c[i] ?? ''), p = c.map(num);
    if (!titled && c.length !== 2 && c.length !== 3) { skip.add('row', `row ${r.n} has ${count(c.length, 'cell')}, a point has two or three numbers`); continue; } const bad = p.findIndex(x => !Number.isFinite(x)); if (bad >= 0) { skip.add('row', `row ${r.n}: ${c[bad] ? `“${clean(c[bad], 15)}” is not a number` : 'a coordinate is missing'}`); continue; }
    if (p.length === 2) two++; raw.points.push(v(p[0], p[1], p[2] ?? 0));
  }
  if (!titled && names.some(x => /^(start|from|node1|i)$/.test(x)) && names.some(x => /^(end|to|node2|j)$/.test(x))) throw new ImportError('This is a table of members without nodes. Put the tables Nodes and Members into one file: the import window has an example of the layout to download.');
  if (!raw.points.length || raw.points.length * 2 < body.length) throw new ImportError(NONE);
  if (two || (titled && ix[2] < 0)) raw.warnings.push('The points have no z: z = 0 is used.'); for (const i of other) skip.add('column', `“${clean(names[i], 30) || i + 1}” is not used: a point has x, y and z only`);
  if (!titled && raw.points.length > 2 && raw.points.every((p, i) => p.x === i + 1)) raw.warnings.push('The first column counts 1, 2, 3 and so on, and is read as x. If these are the numbers of the points, put a row with the names of the columns on top: no, x, y, z.');
  raw.skipped = skip.list(); raw.facts.push(`${count(raw.points.length, 'point')}, no members`); return raw;
}
/** The depth direction of a section turned by an angle (degrees) about its member, by the same rule as the Angle of Beam. */
function upFrom(a: V3, b: V3, deg: number): V3 { const R = memberAxes(a, b, null, deg * Math.PI / 180); return v(R[6], R[7], R[8]); }
