/**
 * An imported model as ordinary components: for each group of members a Panel with the start points, one with the end
 * points, a Line, a section, a material and a Beam (or Truss); for shells a mesh from two Panels; then supports, loads and
 * Assemble Model. Nothing here is special to an import: everything can be edited, and re-used, like a model built by hand.
 */
import { V3, v, mul, dot, len, xScale, O } from '../../geom/vec';
import * as cv from '../../geom/curve';
import { isMesh, Mesh } from '../../geom/mesh';
import { isV3 } from '../../geom/vec';
import { emptyProject, makeNode, newId, portsOf } from '../../core/graph';
import type { GraphDoc, NodeData } from '../../core/types';
import { MATERIAL_PRESETS, memberAxes } from '../../fe/model';
import { unitSystem } from '../../fe/units';
import { shellSize } from './poly';
import { hasSolidMesher, NO_MESHER, SOLID_MESH, solidPorts } from './solid-handoff';
import { clean, Converted, count, idOf, MaterialSpec, OutGroup, OutMember, SectionSpec } from './types';

export interface ImportGraph { graph: GraphDoc; notes: string[] }
/** The name of the frame around an import on the canvas. A file whose frame is there already has been imported before. */
export const frameOf = (name: string): string => `From ${clean(name, 40)}`;
/** A number as a person would type it, to a hundredth of a millimeter or better. */
const n6 = (x: number): string => { const s = String(Math.round(x * 1e6) / 1e6); return s === '-0' ? '0' : s; };
const g5 = (x: number): number => Number(x.toPrecision(6));

export function toGraph(c: Converted, units: 'SI' | 'US'): ImportGraph {
  const u = unitSystem(units), us = units === 'US', k = 1 / u.len.f, D = 1 / u.dim.f, g: GraphDoc = { nodes: [], wires: [], groups: [] }, proj = { ...emptyProject(), units, graph: g }, notes: string[] = [], P = (p: V3): string => `${n6(p.x * k)}, ${n6(p.y * k)}, ${n6(p.z * k)}`;
  const add1 = (type: string, x: number, y: number, o: Partial<NodeData> = {}): NodeData => { const n = makeNode(type, Math.round(x / 10) * 10, Math.round(y / 10) * 10, o); g.nodes.push(n); return n; };
  const wire = (a: NodeData, out: string | number, b: NodeData, inp: string | number): void => { const oi = typeof out === 'number' ? out : portsOf(a, proj).outputs.findIndex(p => p.name === out), ii = typeof inp === 'number' ? inp : portsOf(b, proj).inputs.findIndex(p => p.name === inp); if (oi < 0 || ii < 0) throw new Error(`The component ${b.type} has no port ${inp}`); g.wires.push({ id: newId('w'), from: a.id, out: oi, to: b.id, inp: ii }); };
  /** “COLUMNS: starts”, short enough that the title does not widen the panel into its neighbor. */
  const titled = (name: string, what: string, max = 24): string => `${clean(name, Math.max(5, max - what.length))}: ${what}`;
  const panel = (x: number, y: number, label: string, lines: string[]): NodeData => add1('param.panel', x, y, { label, state: { text: lines.join('\n') }, h: PANEL, w: 220 });
  /** Room for the longest name of a group on its Beam or Shell; what follows moves to the right. */
  const more = c.use === 'structure' ? Math.max(0, 8 * Math.max(0, ...c.groups.filter(g => g.as !== 'out').map(g => g.label.length)) + 50 - 160) : 0;
  const X = { a: 0, line: 250, mat: 430, beam: 660, rel: 830 + more, sum: 1000 + more, run: 1180 + more, view: 1350 + more }, file = clean(c.name, 40), /** Height of the text of a panel, and the distance from one panel to the next below it: the text, its title and a gap. */ PANEL = 110, NEXT = 150, elements: NodeData[] = []; let y = 0;

  // ---- surfaces and loose geometry
  const scaleMesh = (m: Mesh): Mesh => ({ k: 'mesh', v: m.v.map(x => Math.round(x * k * 1e7) / 1e7), f: m.f, ...(m.solid ? { solid: true } : {}) });
  if (c.use !== 'structure') {
    const data = [...c.bodies.map(scaleMesh), ...c.points.map(p => mul(p, k)), ...c.loose.map(o => (isMesh(o) ? scaleMesh(o) : isV3(o) ? mul(o, k) : cv.xformCurve(o, xScale(O, k))))];
    const f = add1('param.file', 0, 0, { label: file, state: { data, name: `${file} (${count(data.length, 'object')}, read in ${c.unit.label}, here in ${u.len.label})` } });
    if (c.use === 'shell' && c.bodies.length) { const t = us ? 8 : 200, s = add1('fe.shell', 250, 0, { label: 'Shell', consts: { Thickness: t, ID: 'shell' } }); wire(f, 0, s, 'Geometry'); notes.push(`The faces became shells ${t} ${u.dim.label} thick of concrete. Set the thickness and the material.`); }
    if (c.use === 'solid' && c.bodies.length) {
      if (hasSolidMesher()) { const s = add1(SOLID_MESH.type, 250, 0), q = solidPorts(s, proj as any); if (q.mesh >= 0) wire(f, 0, s, q.mesh); else notes.push(NO_MESHER); } else notes.push(NO_MESHER);
    }
    return finish();
  }

  // ---- members
  const mats = new Map<string, NodeData>(), material = (m: MaterialSpec | undefined, yy: number, kind: 'steel' | 'concrete'): NodeData => {
    const preset = m?.preset ?? (kind === 'steel' ? (us ? 'Steel A992 (Fy 50 ksi)' : 'Steel S355') : 'Concrete C30/37'), key = m?.custom ? JSON.stringify(m.custom) + m.label : preset, old = mats.get(key); if (old) return old; let n: NodeData;
    if (m?.custom) { const q = m.custom; n = add1('fe.material.custom', X.mat, yy, { label: clean(m.label, 24), consts: { Name: m.label, E: g5(q.E / u.stress.f), Nu: q.nu, Density: g5(q.rho / u.density.f), Strength: g5(q.fy / u.stress.f), Alpha: g5(q.alpha / u.alpha.f) } }); } else n = add1('fe.material', X.mat, yy, { state: { items: Object.keys(MATERIAL_PRESETS).map(name => ({ name, value: name })), index: Object.keys(MATERIAL_PRESETS).indexOf(preset) }, label: preset });
    mats.set(key, n); return n;
  };
  const d = (x: number) => g5(x * D), secs = new Map<string, NodeData>();
  const section = (o: OutGroup, yy: number): NodeData => {
    const s: SectionSpec = o.section ?? (o.as === 'beam' ? (us ? { kind: 'aisc', name: 'W12x26' } : { kind: 'i', h: 0.3, b: 0.15, tw: 0.0071, tf: 0.0107 }) : us ? { kind: 'tube', d: 6.625 * 0.0254, t: 0.28 * 0.0254 } : { kind: 'tube', d: 0.1683, t: 0.0063 }), key = o.section ? JSON.stringify(s) : `own ${o.index}`, old = secs.get(key); if (old) return old;
    const at = (type: string, consts: Record<string, unknown>) => add1(type, X.mat, yy, { label: clean(o.sectionName || `Section of ${o.label}`, 24), consts }); let n: NodeData;
    switch (s.kind) {
      case 'i': n = at('fe.sec.i', { Depth: d(s.h), Width: d(s.b), Web: d(s.tw), Flange: d(s.tf) }); break; case 'rect': n = at('fe.sec.rect', { Width: d(s.b), Depth: d(s.h) }); break; case 'rhs': n = at('fe.sec.rhs', { Width: d(s.b), Depth: d(s.h), Thickness: d(s.t) }); break;
      case 'circle': n = at('fe.sec.circle', { Diameter: d(s.d) }); break; case 'tube': n = at('fe.sec.tube', { Diameter: d(s.d), Thickness: d(s.t) }); break; case 'channel': n = at('fe.sec.channel', { Depth: d(s.h), Width: d(s.b), Web: d(s.tw), Flange: d(s.tf) }); break;
      case 'angle': n = at('fe.sec.angle', { 'Leg h': d(s.h), 'Leg b': d(s.b), Thickness: d(s.t) }); break; case 'aisc': n = at('fe.sec.aisc', { Name: s.name }); break;
      case 'outline': {
        const ring = (r: number[][]) => r.map(p => `${n6(p[0] * D)}, ${n6(p[1] * D)}, 0`), pts = panel(X.line - 250, yy + 250, `Corners of ${o.sectionName ? clean(o.sectionName, 30) : o.label}`, ring(s.outer)); n = at('fe.sec.outline', { Name: clean(o.sectionName && o.sectionName !== 'custom shape' ? o.sectionName : o.label, 40) }); wire(pts, 0, n, 'Points');
        s.holes.forEach((h, i) => { const q = panel(X.line - 250 - 240 * (i + 1), yy + 250, `Hole ${i + 1} of ${o.label}`, ring(h)), c0 = add1('crv.polyline', X.line, yy + 250 + 50 * i, { consts: { Closed: true } }); wire(q, 0, c0, 'Vertices'); wire(c0, 0, n, 'Holes'); });
      }
    }
    secs.set(key, n); return n;
  };
  /** Angle that turns the section from its usual position to where the file has it, in degrees. */
  const angle = (m: OutMember, s: SectionSpec | undefined): number => {
    if (!m.up || s?.kind === 'circle' || s?.kind === 'tube') return 0; const r = (p: V3) => v(Number(n6(p.x * k)), Number(n6(p.y * k)), Number(n6(p.z * k))), R = memberAxes(r(m.a), r(m.b), null, 0), yy = v(R[3], R[4], R[5]), z = v(R[6], R[7], R[8]); let a = Math.atan2(-dot(m.up, yy), dot(m.up, z)) * 180 / Math.PI;
    if (!s || (s.kind === 'outline' && s.sym) || s.kind === 'i' || s.kind === 'rect' || s.kind === 'rhs' || (s.kind === 'aisc' && /^(W|S|M|HP|HSS)\d/i.test(s.name))) { if (a > 90 - 1e-6) a -= 180; if (a <= -90 - 1e-6) a += 180; if (a <= -90 + 1e-6) a = 90; } a = Math.round(a * 100) / 100; return a <= -179.99 ? 180 : a === 0 ? 0 : a;
  };
  const usedIds = new Set<string>(), lineLoads = c.loads.filter(l => l.kind === 'line'), wanted = new Set(lineLoads.flatMap(l => (l.kind === 'line' ? l.members : []))), idFor = new Map<string, string>();
  const id1 = (label: string): string => { const b = idOf(label); let i = b, q = 2; while (usedIds.has(i)) i = `${b} ${q++}`; usedIds.add(i); return i; };
  // Members with end releases that were split: only the first and the last piece keep the release of their end.
  const bars = c.groups.flatMap((o): OutGroup[] => {
    if (!o.rel || o.as !== 'beam') return [o]; const part = new Map<string, OutMember[]>(); for (const m of o.members) { const e = (m as { ends?: [boolean, boolean] }).ends ?? [true, true], k = `${e[0] ? o.rel[0] : ''}|${e[1] ? o.rel[1] : ''}`, l = part.get(k); if (l) l.push(m); else part.set(k, [m]); }
    return [...part].map(([k, members], i) => ({ ...o, members, rel: k.split('|') as [string, string], ...(i ? { label: `${o.label}, piece ${i + 1}` } : {}) }));
  });
  for (const o of bars) {
    if (!o.members.length) continue; const single = o.members.length === 1, id = id1(o.label), truss = o.as !== 'beam', A = panel(X.a, y, titled(o.label, 'starts'), o.members.map(m => P(m.a))), B = panel(X.a, y + NEXT, titled(o.label, 'ends'), o.members.map(m => P(m.b))), line = add1('crv.line', X.line, y, { label: single ? 'Line' : `${count(o.members.length, 'line')}` }); wire(A, 0, line, 'A'); wire(B, 0, line, 'B');
    const el = add1(truss ? 'fe.truss' : 'fe.beam', X.beam, y, { label: o.label, consts: { ID: id, ...(truss ? { Mode: o.as === 'tension' ? 1 : o.as === 'compression' ? 2 : 0 } : {}) } }); wire(line, 0, el, 'Curve'); wire(section(o, y), 'Section', el, 'Section'); wire(material(o.material, y + 120, 'steel'), 'Material', el, 'Material');
    let low = o.material?.custom ? 340 : 2 * NEXT; if (o.members.some(m => m.name && wanted.has(m.name))) { const p = panel(X.line - 10, y + 120, titled(o.label, 'names', 13), o.members.map(m => m.name ?? id)); p.w = 150; wire(p, 0, el, 'ID'); for (const m of o.members) if (m.name) idFor.set(m.name, m.name); low = Math.max(low, 250); } else for (const m of o.members) if (m.name) idFor.set(m.name, id);
    if (!truss) { const a = o.members.map(m => angle(m, o.section)); if (a.every(x => x === a[0])) { if (a[0]) el.consts.Angle = a[0]; } else { const p = panel(X.beam, y + 200, titled(o.label, 'angles', 13), a.map(String)); p.w = 150; wire(p, 0, el, 'Angle'); low = 320; } }
    if (o.section?.kind === 'outline') low = Math.max(low, 370);
    if (o.rel && !truss && (o.rel[0] || o.rel[1])) { const r = add1('fe.release', X.rel, y, { label: titled(o.label, 'releases', 15), consts: { Start: o.rel[0], End: o.rel[1] } }); wire(el, 0, r, 'Elements'); elements.push(r); } else elements.push(el);
    y += low + 40;
  }
  // ---- shells
  for (const o of c.groups) {
    if (!o.mesh?.f.length) continue; const vs = Array.from({ length: o.mesh.v.length / 3 }, (_, i) => P(v(o.mesh!.v[3 * i], o.mesh!.v[3 * i + 1], o.mesh!.v[3 * i + 2]))), A = panel(X.a, y, titled(o.label, 'corners'), vs), B = panel(X.a, y + NEXT, titled(o.label, 'faces'), o.mesh.f.map(f => f.join(';'))), m = add1('mesh.construct', X.line, y, { label: `${count(o.mesh.f.length, 'face')}` }); wire(A, 0, m, 'Vertices'); wire(B, 0, m, 'Faces');
    // About 120 elements in a group of rectangles, and none smaller than a quarter of a meter.
    const h = c.format === 'IFC' ? shellSize(o.mesh, Math.max(us ? 0.3048 : 0.25, Math.min(2, Math.sqrt(o.area / 120)))) * k : 0, el = add1('fe.shell', X.beam, y, { label: o.label, consts: { Thickness: d(o.thickness ?? (us ? 8 * 0.0254 : 0.2)), ID: id1(o.label), ...(h ? { Size: Math.ceil(h * 10) / 10 } : {}) } }); wire(m, 0, el, 'Geometry'); wire(material(o.material, y + 120, 'concrete'), 'Material', el, 'Material'); elements.push(el); y += 2 * NEXT + 20;
  }
  // ---- supports, loads, the model
  const bySupport = new Map<string, V3[]>(); for (const s of c.supports) { const l = bySupport.get(s.cond); if (l) l.push(s.p); else bySupport.set(s.cond, [s.p]); }
  const sup: NodeData[] = []; for (const [cond, pts] of bySupport) { const p = panel(X.beam - 250, y, titled('Supported', cond), pts.map(P)), s = add1('fe.support', X.beam, y, { label: `Supports: ${cond}`, consts: { Conditions: cond } }); wire(p, 0, s, 'Point'); sup.push(s); y += NEXT; }
  const loads: NodeData[] = [], V = (q: V3, f: number) => `${n6(q.x / f)}, ${n6(q.y / f)}, ${n6(q.z / f)}`;
  for (const cs of new Set(c.loads.map(l => l.case))) {
    const pl = c.loads.flatMap(l => (l.kind === 'point' && l.case === cs ? [l] : [])); if (pl.length) { const a = panel(X.beam - 490, y, titled(cs, 'points'), pl.map(l => P(l.p))), b = panel(X.beam - 250, y, titled(cs, 'forces'), pl.map(l => V(l.f, u.force.f))), n = add1('fe.load.point', X.beam, y, { label: `Point loads ${cs}`, consts: { Case: cs } }); wire(a, 0, n, 'Point'); wire(b, 0, n, 'Force'); if (pl.some(l => len(l.m) > 0)) { const q = panel(X.beam - 730, y, titled(cs, 'moments'), pl.map(l => V(l.m, u.moment.f))); wire(q, 0, n, 'Moment'); } loads.push(n); y += NEXT; }
    for (const l of c.loads) if (l.kind === 'weight' && l.case === cs) { loads.push(add1('fe.load.gravity', X.beam, y, { label: `Self-weight ${cs}`, consts: { Direction: [l.g.x, l.g.y, l.g.z].map(n6).join(', '), Case: cs } })); y += NEXT; }
    const same = new Map<string, string[]>(); for (const l of c.loads) if (l.kind === 'line' && l.case === cs) { const key = V(l.q, u.lineLoad.f), ids = l.members.map(m => idFor.get(m)).filter((x): x is string => !!x); same.set(key, [...(same.get(key) ?? []), ...ids]); }
    for (const [q, ids] of same) { const n = add1('fe.load.line', X.beam, y, { label: `Line load ${cs}`, consts: { Load: q, Case: cs, ...(ids.length === 1 ? { IDs: ids } : {}) } }); if (ids.length > 1) { const p = panel(X.beam - 250, y, titled(cs, 'loaded members'), [...new Set(ids)]); wire(p, 0, n, 'IDs'); } loads.push(n); y += NEXT; }
  }
  if (elements.length) {
    const mid = Math.max(0, y / 2 - 100), asm = add1('fe.assemble', X.sum, mid, { label: 'Assemble Model' }); elements.forEach(e => wire(e, 'Elements', asm, 'Elements')); sup.forEach(s => wire(s, 0, asm, 'Supports')); loads.forEach(l => wire(l, 0, asm, 'Loads'));
    if (sup.length && loads.length) { const run = add1('fe.static', X.run, mid, { label: 'Linear Static' }), view = add1('fe.view', X.view, mid, { label: 'Result View' }); wire(asm, 'Model', run, 'Model'); wire(run, 'Result', view, 'Result'); }
    else notes.push(sup.length ? 'Add loads and an analysis to solve the model.' : 'Add supports, loads and an analysis to solve the model.');
  }
  return finish();

  function finish(): ImportGraph {
    const x0 = Math.min(...g.nodes.map(n => n.x)); for (const n of g.nodes) n.x -= x0;
    g.groups.push({ id: newId('g'), label: frameOf(c.name), color: '#5b8def', nodes: g.nodes.map(n => n.id) }); return { graph: g, notes };
  }
}
