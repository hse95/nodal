/**
 * A verification benchmark rebuilt from ordinary components.
 *
 * The benchmark's builder produces the same parts that components produce
 * (elements, supports, loads). This file writes those parts back out as a graph:
 * coordinate lists in panels, Line and Construct Mesh components, a material
 * and a section, element components (with releases and offsets), supports,
 * loads, Assemble Model, the analysis, a Result View and a Verification Check
 * that compares the result of this graph with the published values.
 *
 * Elements with the same properties share one component, so a beam of eight
 * elements is two coordinate panels and one Beam, not eight Beams. The test
 * suite opens every benchmark this way and requires all checks to pass.
 */
import { GB, BLUE, GREEN, RED, PURPLE, ORANGE } from '../examples';
import { tidy } from '../ui/untangle';
import { registry } from '../core/graph';
import type { ProjectFile } from '../core/types';
import type { BeamPart, ShellPart, SpringPart, MassPart, SolidPart, LinkPart, SupportPart, DiaphragmPart, LoadPart, Material, Section } from '../fe/model';
import { nodeXYZ } from '../fe/model';
import { unitSystem } from '../fe/units';
import { V3, v, sub, cross, unit, len } from '../geom/vec';
import { BUILDERS, lastParts } from './builders';
import type { BenchmarkDef } from './runner';
import { BENCHMARKS } from './load';
import { writeBody } from './explode-body';
import { formatLink, formatUniaxial } from '../components/nonlinear';

const DOF = ['ux', 'uy', 'uz', 'rx', 'ry', 'rz'];
const num = (x: number): string => String(Object.is(x, -0) ? 0 : x);
const pt = (p: V3): string => `${num(p.x)}, ${num(p.y)}, ${num(p.z)}`;
const dofs = (f: boolean[]): string => (f.every(Boolean) ? 'fixed' : f.map((on, i) => (on ? DOF[i] : '')).filter(Boolean).join(' '));

export function benchmarkAsComponents(def: BenchmarkDef): ProjectFile {
  const built = BUILDERS[def.builder](def.params), parts = lastParts;
  if (!parts) throw new Error('This benchmark cannot be opened as components.');
  const u = unitSystem('SI'), g = new GB(`${def.id} ${def.title} (as components)`, `${def.description}\n\nReference: ${def.source}\n\nThis is the verification model built from ordinary components. The table compares the result of this graph with the reference values, which belong to the dimensions and loads as given here.`);
  const ends: string[] = [], sups: string[] = [], loads: string[] = [];
  /** Next free row in each column of the layout. */
  const rows: number[] = [];
  let count = 0;
  const place = (type: string, col: number, init: Record<string, unknown> = {}): string => {
    const d = registry.get(type)!, key = `n${count++}`, r = rows[col] ?? 0;
    const height = type === 'param.panel' ? Number(init.h ?? 90) + 30 : 30 + 20 * Math.max(d.inputs.length, d.outputs.length, 1) + (d.widget ? 26 : 0);
    g.n(key, type, col, r, init as any);
    rows[col] = r + Math.max(1, Math.ceil((height + 16) / 66 * 10) / 10);
    return key;
  };
  const level = (...cols: number[]) => { const r = Math.max(...cols.map(c => rows[c] ?? 0)); for (const c of cols) rows[c] = r; };
  const panel = (label: string, lines: string[], col: number) => place('param.panel', col, { label, state: { text: lines.join('\n') }, w: 175, h: Math.min(170, 26 + 15 * lines.length) });
  /** A point input: one point is written on the component itself, several come from a panel. */
  const points = (target: string, input: string, list: V3[], label: string, col: number) => { const key = panel(label, list.map(pt), col); g.w(key, target, input); return key; };

  // ---- materials and sections, one component each
  const mats = new Map<Material, string>(), secs = new Map<Section, string>(), geometryKeys: string[] = [], propertyKeys: string[] = [], elementKeys: string[] = [];
  const creepKey = (m: Material): string => {
    const c = m.creep!;
    if (c.t === 'rate') return place('fe.creep.rate', 2, { consts: { Creep: c.phi, Time: c.tau, Shrinkage: c.sh } });
    if (c.t === 'ec2') return place('fe.creep.ec2', 2, { consts: { Humidity: c.RH, 'Notional Size': c.h0 / u.dim.f, Curing: c.ts, Cement: c.cls, 'Mean Strength': c.fcm / u.stress.f } });
    return place('fe.creep.aci209', 2, { consts: { Humidity: c.RH, 'Notional Size': c.h0 / u.dim.f, Curing: c.ts, Slump: c.slump / u.dim.f, Fines: c.fine, Air: c.air, Cement: c.cement / u.density.f, 'Type III': c.type3, Steam: c.steam } });
  };
  const matKey = (m: Material) => { let k = mats.get(m); if (!k) { k = place('fe.material.custom', 2, { consts: { Name: m.name, E: m.E / u.stress.f, Nu: m.nu, G: m.G / u.stress.f, Density: m.rho / u.density.f, Strength: m.fy / u.stress.f, Alpha: m.alpha / u.alpha.f } }); if (m.creep) { const base = k; k = creepKey(m); g.w(base, k, 'Material'); propertyKeys.push(base); } mats.set(m, k); propertyKeys.push(k); } return k; };
  const hollow = (s: Section) => { const far = (r: number[][], k: number) => Math.max(...r.map(q => q[k])), o = s.shape!.outer, i = s.shape!.inner!, label = `Section: ${s.name}`, d = (x: number) => x / u.dim.f; return s.name.startsWith('CHS') ? place('fe.sec.tube', 2, { label, consts: { Diameter: d(2 * far(o, 0)), Thickness: d(far(o, 0) - far(i, 0)) } }) : place('fe.sec.rhs', 2, { label, consts: { Width: d(2 * far(o, 0)), Depth: d(2 * far(o, 1)), Thickness: d(far(o, 0) - far(i, 0)) } }); };
  const angle = (s: Section) => { const o = s.shape!.outer, w = (k: number) => Math.max(...o.map(q => q[k])) - Math.min(...o.map(q => q[k])); return place('fe.sec.angle', 2, { label: `Section: ${s.name}`, consts: { 'Leg h': w(1) / u.dim.f, 'Leg b': w(0) / u.dim.f, Thickness: (o[2][1] - o[1][1]) / u.dim.f } }); };
  const secKey = (s: Section) => { let k = secs.get(s); if (!k) { const shape = (s as any).aisc, round = !s.shape?.inner && (s.shape?.outer.length ?? 0) > 12; k = shape && shape.kind !== 'BU' ? place('fe.sec.aisc', 2, { label: `Section: ${s.name}`, consts: { Name: s.name } }) : s.Iyz && s.name.startsWith('L ') ? angle(s) : round && s.name.startsWith('Round') ? place('fe.sec.circle', 2, { label: `Section: ${s.name}`, consts: { Diameter: 2 * s.cz / u.dim.f } }) : s.shape?.inner && /^(CHS|RHS)/.test(s.name) ? hollow(s) : place('fe.sec.generic', 2, { label: `Section: ${s.name}`, consts: { ...(s.shape && !s.shape.standIn && !s.shape.inner && s.shape.outer.length <= 64 ? { Outline: s.shape.outer.map(q => `${q[0] / u.dim.f}, ${q[1] / u.dim.f}, 0`) } : {}), Name: s.name, A: s.A / u.area.f, Iy: s.Iy / u.inertia.f, Iz: s.Iz / u.inertia.f, J: s.J / u.inertia.f, Asy: s.Asy / u.area.f, Asz: s.Asz / u.area.f, ...(s.Zy ? { Zy: s.Zy / u.modulus.f } : {}), ...(s.Zz ? { Zz: s.Zz / u.modulus.f } : {}), ...((s as any).typed?.Cw !== undefined ? { Cw: (s as any).typed.Cw / u.dim.f ** 6 } : {}) } }); secs.set(s, k); propertyKeys.push(k); } return k; };

  // ---- line elements: one component per set of equal properties
  const beams = parts.els.filter((e): e is BeamPart => e.kind === 'beam'), shells = parts.els.filter((e): e is ShellPart => e.kind === 'shell');
  // Elements are grouped in runs: consecutive elements with equal properties share a component. Keeping the
  // original order keeps the node and element numbering of the benchmark, which some of its checks rely on.
  const matIds = new Map<object, number>(), idOf = (o: object) => { if (!matIds.has(o)) matIds.set(o, matIds.size); return matIds.get(o)!; };
  const runs = <T,>(list: T[], keyOf: (x: T) => string): T[][] => { const out: T[][] = []; let last = ''; for (const x of list) { const k = keyOf(x); if (out.length && k === last) out[out.length - 1].push(x); else out.push([x]); last = k; } return out; };
  const beamGroups = runs(beams, b => JSON.stringify([b.type, idOf(b.mat), idOf(b.sec), b.shear, b.angle, b.ref, b.rel, b.offA, b.offB, b.pre, b.l0, b.id, b.hinge ?? null, b.fiber ?? null]));
  // A load that varies along a member needs the member as one line; otherwise every element is a line of its own.
  const graded = parts.loads.some(l => l.kind === 'line' && !l.at && len(sub(l.w2, l.w1)) > 0);
  beamGroups.forEach((list, gi) => {
    const b = list[0], n = b.cn, members = graded && b.type === 'beam' && n > 1 && list.length % n === 0 && list.every((e, i) => e.ci === i % n && e.cn === n) ? list.filter((_, i) => i % n === 0).map((e, k) => ({ a: e.a, b: list[(k + 1) * n - 1].b })) : null, axes = members ?? list, many = beamGroups.length > 1, tag = many ? ` ${gi + 1}` : '';
    level(0, 1, 3);
    const line = place('crv.line', 1, { label: `Member axes${tag}` });
    geometryKeys.push(points(line, 'A', axes.map(e => e.a), `Start points${tag}`, 0), points(line, 'B', axes.map(e => e.b), `End points${tag}`, 0), line);
    let el: string;
    if (b.type === 'cable') el = place('fe.cable', 3, { consts: { Segments: 1, Pretension: b.pre / u.force.f, Slack: b.l0, ID: b.id } });
    else if (b.type === 'beam') el = place('fe.beam', 3, { consts: { Size: members ? len(sub(b.b, b.a)) * (1 + 1e-9) / u.len.f : 0, ID: b.id, Shear: b.shear, Angle: b.angle * 180 / Math.PI, ...(b.ref ? { Up: b.ref } : {}) } });
    else el = place('fe.truss', 3, { consts: { ID: b.id, Mode: b.type === 'tension' ? 1 : b.type === 'compression' ? 2 : 0 } });
    g.w(line, el, 'Curve').w(secKey(b.sec), el, 'Section').w(matKey(b.mat), el, 'Material');
    elementKeys.push(el);
    // Each line is one element, so a release or an offset on the element is one at the member start or end.
    if (b.rel.some(Boolean)) { const r = place('fe.release', 4, { consts: { Start: b.rel.slice(0, 6).map((on, i) => (on ? DOF[i] : '')).filter(Boolean).join(' '), End: b.rel.slice(6).map((on, i) => (on ? DOF[i] : '')).filter(Boolean).join(' ') } }); g.w(el, r, 'Elements'); elementKeys.push(r); el = r; }
    if (b.offA || b.offB) { const o = place('fe.offset', 4, { consts: { Start: b.offA ?? { x: 0, y: 0, z: 0 }, End: b.offB ?? { x: 0, y: 0, z: 0 } } }); g.w(el, o, 'Elements'); elementKeys.push(o); el = o; }
    if (b.hinge) { const hk = place('fe.hinge', 4, { consts: { 'Mp y': b.hinge.my / u.moment.f, 'Mp z': b.hinge.mz / u.moment.f, Hardening: b.hinge.kh / u.rotSpring.f, Interaction: b.hinge.pm } }); g.w(el, hk, 'Elements'); elementKeys.push(hk); el = hk; }
    if (b.fiber) {
      if (b.fiber.joint) throw new Error(`"${b.fiber.name}" has bars that slip by a law. Custom Fibers cannot hold that; use RC Fibers.`);
      const fk = place('fe.fiber.custom', 4, { consts: { Points: b.fiber.nip, Name: b.fiber.name, ...(b.fiber.slip ? { 'Slip Start': b.fiber.slip[0] / u.dim.f, 'Slip End': b.fiber.slip[1] / u.dim.f } : {}) } }), rows = panel(`Fibers (${b.fiber.fibers.length})`, b.fiber.fibers.map(f => `${num(f[0] / u.dim.f)}, ${num(f[1] / u.dim.f)}, ${num(f[2] / u.area.f)}, ${f[3] + 1}`), 3), laws = panel('Uniaxial laws', b.fiber.mats.map(m => formatUniaxial(m, u.stress.f)), 3);
      g.w(el, fk, 'Elements').w(rows, fk, 'Fibers').w(laws, fk, 'Materials'); elementKeys.push(fk, rows, laws); el = fk;
    }
    ends.push(el);
  });

  // ---- shells: a mesh from a list of vertices and a list of faces
  for (const list of runs(shells, s => JSON.stringify([idOf(s.mat), s.t, s.id]))) {
    const s = list[0], index = new Map<string, number>(), verts: V3[] = [], faces: string[] = [];
    for (const e of list) faces.push(e.pts.map(p => { const k = pt(p); let i = index.get(k); if (i === undefined) { i = verts.length; verts.push(p); index.set(k, i); } return i; }).join(';'));
    level(0, 1, 3);
    const mesh = place('mesh.construct', 1, { preview: false });
    geometryKeys.push(points(mesh, 'Vertices', verts, `Mesh vertices (${verts.length})`, 0), mesh);
    const fk = panel(`Mesh faces (${faces.length})`, faces, 0); g.w(fk, mesh, 'Faces'); geometryKeys.push(fk);
    const el = place('fe.shell', 3, { consts: { Thickness: s.t / u.dim.f, Size: 0, ID: s.id, Triangles: false } });
    g.w(mesh, el, 'Geometry').w(matKey(s.mat), el, 'Material');
    elementKeys.push(el); ends.push(el);
  }

  // ---- a body filled by Mesh Solid, with supports, loads and connections on its faces
  const bodyKeys = built.body ? writeBody(built.body, g, u, { place, panel, level, matKey }) : null;
  if (bodyKeys) { ends.push(bodyKeys.mesh); sups.push(...bodyKeys.supports); loads.push(...bodyKeys.loads); geometryKeys.push(...bodyKeys.shape); elementKeys.push(bodyKeys.mesh); }

  // ---- solids: the corner points of all elements in one list
  const solids = parts.els.filter((e): e is SolidPart => e.kind === 'solid');
  for (const list of runs(solids, s => JSON.stringify([idOf(s.mat), s.id, s.pts.length]))) {
    const s = list[0], n = s.pts.length === 10 ? 4 : s.pts.length;
    level(0, 1, 3);
    const el = place('fe.solid', 3, { consts: { Corners: n, ID: s.id, Quadratic: s.pts.length === 10 } });
    geometryKeys.push(points(el, 'Points', list.flatMap(e => e.pts.slice(0, n)), `Corners of ${list.length} solids`, 0));
    g.w(matKey(s.mat), el, 'Material');
    elementKeys.push(el); ends.push(el);
  }

  // ---- two-node springs: one Spring component per set of equal stiffnesses
  const springs = parts.els.filter((e): e is SpringPart => e.kind === 'spring');
  for (const list of runs(springs, k => JSON.stringify([k.stiff, k.local, k.id]))) {
    const k = list[0];
    level(0, 1, 3);
    const line = place('crv.line', 1, { label: 'Spring lines' });
    geometryKeys.push(points(line, 'A', list.map(e => e.a), 'Spring start points', 0), points(line, 'B', list.map(e => e.b), 'Spring end points', 0), line);
    const el = place('fe.spring', 3, { consts: { Stiffness: { x: k.stiff[0] / u.spring.f, y: k.stiff[1] / u.spring.f, z: k.stiff[2] / u.spring.f }, Rotational: { x: k.stiff[3] / u.rotSpring.f, y: k.stiff[4] / u.rotSpring.f, z: k.stiff[5] / u.rotSpring.f }, Local: k.local, ID: k.id } });
    g.w(line, el, 'Curve');
    elementKeys.push(el); ends.push(el);
  }
  // ---- links: one General Link per set of equal laws
  for (const list of runs(parts.els.filter((e): e is LinkPart => e.kind === 'link'), k => JSON.stringify([k.laws, k.ref, k.angle, k.id]))) {
    const k = list[0]; level(0, 1, 3);
    const line = place('crv.line', 1, { label: 'Link lines' });
    geometryKeys.push(points(line, 'A', list.map(e => e.a), 'Link start points', 0), points(line, 'B', list.map(e => e.b), 'Link end points', 0), line);
    const el = place('fe.link.general', 3, { consts: { ID: k.id, Angle: k.angle * 180 / Math.PI, ...(k.ref ? { Up: k.ref } : {}) } }), laws = panel('Link laws', k.laws.flatMap((l, d) => (l ? [formatLink(d, l, u)] : [])), 2);
    g.w(line, el, 'Curve').w(laws, el, 'Laws'); elementKeys.push(el, laws); ends.push(el);
  }
  // ---- point masses
  const masses = parts.els.filter((e): e is MassPart => e.kind === 'mass');
  for (const list of runs(masses, q => JSON.stringify([q.m, q.I]))) {
    const q = list[0];
    level(0, 1, 3);
    const el = place('fe.mass', 3, { consts: { Mass: q.m / u.mass.f, Inertia: { x: q.I[0] / u.massInertia.f, y: q.I[1] / u.massInertia.f, z: q.I[2] / u.massInertia.f } } });
    geometryKeys.push(points(el, 'Point', list.map(e => e.p), list.length > 1 ? `Mass points (${list.length})` : 'Mass point', 0));
    elementKeys.push(el); ends.push(el);
  }

  // ---- supports
  const supportKeys: string[] = [], supGroups = new Map<string, SupportPart[]>();
  for (const s of parts.sups) {
    if (s.kind === 'diaphragm') continue;
    const key = JSON.stringify([s.fix, s.disp, s.spring, s.axes ? [s.axes.x, s.axes.y] : null]); const l = supGroups.get(key); if (l) l.push(s); else supGroups.set(key, [s]);
  }
  level(5, 6);
  for (const list of supGroups.values()) {
    const s = list[0];
    let k: string;
    if (s.axes && (s.spring || s.disp)) throw new Error('This benchmark has springs or settlements in rotated axes, which this conversion does not write out.');
    if (s.spring && !s.fix.some(Boolean)) k = place('fe.support.spring', 6, { consts: { Stiffness: { x: s.spring[0] / u.spring.f, y: s.spring[1] / u.spring.f, z: s.spring[2] / u.spring.f }, Rotational: { x: s.spring[3] / u.rotSpring.f, y: s.spring[4] / u.rotSpring.f, z: s.spring[5] / u.rotSpring.f } } });
    else if (s.spring) throw new Error('This benchmark combines a spring with a restraint at one node, which this conversion does not write out.');
    else if (s.disp) k = place('fe.support.disp', 6, { consts: { Conditions: dofs(s.fix), Translation: { x: s.disp[0] / u.dim.f, y: s.disp[1] / u.dim.f, z: s.disp[2] / u.dim.f }, Rotation: { x: s.disp[3], y: s.disp[4], z: s.disp[5] } } });
    else k = place('fe.support', 6, { label: `Support: ${dofs(s.fix)}`, consts: { Conditions: dofs(s.fix) } });
    if (s.axes) { const o = v(), q = place('plane.3pt', 5, { label: 'Axes of the support', consts: { A: o, B: s.axes.x, C: s.axes.y } }); g.w(q, k, 'Plane'); supportKeys.push(q); }
    supportKeys.push(k, points(k, 'Point', list.map(x => x.p), list.length > 1 ? `Supported points (${list.length})` : 'Supported point', 5));
    level(5, 6);
    sups.push(k);
  }
  // Rigid floors: one component each, with its own name.
  for (const d of parts.sups.filter((s): s is DiaphragmPart => s.kind === 'diaphragm')) {
    const k = place('fe.diaphragm', 6, { consts: { Levels: [d.level / u.len.f], Tolerance: d.tol / u.len.f, Name: d.name } });
    if (d.outline) { const p = place('crv.polyline', 5, { label: 'Outline of the floor', consts: { Closed: true } }); g.w(p, k, 'Outline'); supportKeys.push(p, panel('Outline points', d.outline.map(q => pt(v(q[0], q[1], d.level))), 4)); g.w(supportKeys[supportKeys.length - 1], p, 0); }
    supportKeys.push(k); sups.push(k);
  }

  // ---- loads
  const loadKeys: string[] = [], pointGroups = new Map<string, Extract<LoadPart, { kind: 'point' }>[]>();
  for (const l of parts.loads) if (l.kind === 'point') { const key = JSON.stringify([l.f, l.m, l.lc]); const list = pointGroups.get(key); if (list) list.push(l); else pointGroups.set(key, [l]); }
  for (const list of pointGroups.values()) {
    const l = list[0];
    level(5, 6);
    const k = place('fe.load.point', 6, { consts: { Force: { x: l.f.x / u.force.f, y: l.f.y / u.force.f, z: l.f.z / u.force.f }, Moment: { x: l.m.x / u.moment.f, y: l.m.y / u.moment.f, z: l.m.z / u.moment.f }, Case: l.lc } });
    loadKeys.push(k, points(k, 'Point', list.map(x => x.p), list.length > 1 ? `Loaded points (${list.length})` : 'Loaded point', 5));
    level(5, 6);
    loads.push(k);
  }
  for (const l of parts.loads) {
    if (l.kind === 'point') continue;
    let k: string;
    const ids = (list: string[] | null) => (list?.length ? { IDs: list } : {});
    if (l.kind === 'line') k = place('fe.load.line', 6, { consts: { Load: { x: l.w1.x / u.lineLoad.f, y: l.w1.y / u.lineLoad.f, z: l.w1.z / u.lineLoad.f }, ...(len(sub(l.w2, l.w1)) > 0 ? { 'End Load': { x: l.w2.x / u.lineLoad.f, y: l.w2.y / u.lineLoad.f, z: l.w2.z / u.lineLoad.f } } : {}), System: l.sys === 'local' ? 1 : l.sys === 'projected' ? 2 : 0, Case: l.lc, ...ids(l.ids) } });
    else if (l.kind === 'gravity') k = place('fe.load.gravity', 6, { consts: { Direction: l.dir, Case: l.lc } });
    else if (l.kind === 'temp') k = place('fe.load.temp', 6, { consts: { Change: l.dT / u.temp.f, 'Gradient Z': l.gz / u.tempGrad.f, 'Gradient Y': l.gy / u.tempGrad.f, Case: l.lc, ...ids(l.ids) } });
    else if (l.kind === 'pressure') {
      // The Area Load component always takes a direction. A pressure along the element normal is written with the
      // normal of the shells, which is only possible when they all share one (a flat plate).
      let dir = l.dir;
      if (!dir) { const ns = shells.map(s => unit(cross(sub(s.pts[1], s.pts[0]), sub(s.pts[2], s.pts[0])))); if (!ns.length || ns.some(n => len(sub(n, ns[0])) > 1e-9)) throw new Error('This benchmark has a pressure normal to a curved shell, which this conversion does not write out.'); dir = ns[0]; }
      k = place('fe.load.area', 6, { consts: { Pressure: l.p / u.pressure.f, Direction: dir, Projected: l.projected, Case: l.lc, ...ids(l.ids) } });
    } else if (l.kind === 'mass') k = place('fe.masssource', 6, { consts: { ...(Object.keys(l.factors).length ? { Cases: Object.keys(l.factors), Factors: Object.values(l.factors) } : {}), 'Include Self': l.self, 'Shift X': l.shift?.[0] ?? 0, 'Shift Y': l.shift?.[1] ?? 0 } });
    else if (l.kind === 'face') k = place('fe.solid.load', 6, { consts: { Point: { x: l.p.x / u.len.f, y: l.p.y / u.len.f, z: l.p.z / u.len.f }, Pressure: l.q / u.pressure.f, ...(l.dir ? { Direction: l.dir } : {}), Projected: l.projected, Angle: l.angle, Case: l.lc } });
    else if (l.kind === 'resultant') throw new Error('This benchmark has a force spread over faces, which this conversion does not write out.');
    else k = place('fe.load.combo', 6, { consts: { Name: l.lc, Cases: Object.keys(l.factors), Factors: Object.values(l.factors) } });
    loadKeys.push(k); loads.push(k);
  }

  // ---- model, analysis, results
  const top = 0;
  rows[7] = top; rows[8] = top; rows[9] = top;
  let model = place('fe.assemble', 7, { consts: { Tolerance: parts.tol / u.len.f } });
  // Each element component puts the elements of every line on a branch of its own. With several components
  // those branches would be merged side by side, which mixes up the element order, so each list is flattened first.
  if (ends.length > 1) { rows[5] = Math.max(rows[5] ?? 0, 0); ends.forEach((e, i) => { const f = place('tree.flatten', 4, { label: 'Flatten' }); g.w(e, f, 0); ends[i] = f; elementKeys.push(f); }); }
  for (const e of ends) g.w(e, model, 'Elements');
  for (const s of sups) g.w(s, model, 'Supports');
  for (const l of loads) g.w(l, model, 'Loads');
  const assembled = model; if (built.model.solver) { model = place('fe.solid.solver', 7, { consts: { Method: built.model.solver.method, Accuracy: built.model.solver.tol } }); g.w(assembled, model, 'Model'); }
  const o = built.options, set = o.loadSet ?? '';
  const at = (n: number) => (({ x, y, z }) => ({ x: x / u.len.f, y: y / u.len.f, z: z / u.len.f }))(nodeXYZ(built.model, n)), rec = (r: number[][] | null | undefined) => (r ?? []).map(row => row.map(x => String(x)).join(', ')), nl = o.nl ?? {}, geo = ['linear', 'pdelta', 'corot'].indexOf(nl.geometry ?? 'pdelta');
  const analysis = built.plastic ? place('fe.solid.plastic', 8, { consts: { Steps: built.plastic.steps ?? 10, Hardening: built.plastic.hardening ?? 0 } })
    : o.kind === 'nl-static' ? place('fe.nlstatic', 8, { consts: { Gravity: nl.gravity ?? '', Pattern: nl.pattern ?? 'uniform', Direction: nl.direction ?? 'x', Control: at(nl.node ?? 0), Targets: (nl.protocol ?? []).map(x => (nl.control === 'load' ? x : x / u.dim.f)), Step: (nl.step ?? 0) / (nl.control === 'load' ? 1 : u.dim.f), 'Load Control': nl.control === 'load', Geometry: geo, 'Stop At': nl.drop ?? 0 } })
    : o.kind === 'nl-history' ? place('fe.nlhistory', 8, { consts: { ...(nl.ground?.[0] ? { 'Ground X': rec(nl.ground[0]) } : {}), ...(nl.ground?.[1] ? { 'Ground Y': rec(nl.ground[1]) } : {}), ...(nl.ground?.[2] ? { 'Ground Z': rec(nl.ground[2]) } : {}), Gravity: nl.gravity ?? '', Damping: nl.damping ?? 0.05, ...(nl.monitors?.length ? { Monitor: nl.monitors.map(at) } : {}), 'Monitor Direction': DOF[nl.dof ?? 0], 'Time Step': nl.dt ?? 0, Duration: nl.duration ?? 0, Geometry: geo, 'Load Set': nl.input ?? '', ...(nl.record ? { 'Load Record': rec(nl.record) } : {}), Alpha: nl.alpha ?? 0, Frames: nl.frames ?? 100 } })
    : o.kind === 'static' ? place('fe.static', 8)
    : o.kind === 'second-order' ? place('fe.second', 8, { consts: { 'Load Set': set } })
    : o.kind === 'buckling' ? place('fe.buckling', 8, { consts: { 'Load Set': set, Modes: o.modes ?? 4, ...(o.twist ? { 'Warping and Twist': true, 'Load Height': o.twist.loadHeight ?? 0, 'Warping Ends': o.twist.warpEnds ?? 0 } : {}) } })
    : o.kind === 'modal' ? place('fe.modal', 8, { consts: { Modes: o.modes ?? 6, Consistent: o.consistentMass !== false } })
    : o.kind === 'spectrum' ? place('fe.spectrum', 8, { consts: { SDS: o.SDS ?? 1, SD1: o.SD1 ?? 0.6, TL: o.TL ?? 8, ...(o.table ? { Spectrum: o.table.map(row => row.join(', ')) } : {}), Direction: o.direction ?? 'x', Modes: o.modes ?? 12, Combination: o.combination ?? 'CQC', Damping: o.damping ?? 0.05, Scale: o.scale ?? 1, Consistent: o.consistentMass !== false } })
    : o.kind === 'history' ? place('fe.history', 8, { consts: { Record: (o.record ?? []).map(row => row.map(x => String(x)).join(', ')), Input: o.input ?? 'ground', Direction: o.direction ?? 'x', 'Time Step': o.dt ?? 0, Duration: o.duration ?? 0, Damping: o.damping ?? 0.05, 'Period A': o.periodA ?? 0, 'Period B': o.periodB ?? 0, ...(o.monitor ? { Monitor: (({ x, y, z }) => ({ x: x / u.len.f, y: y / u.len.f, z: z / u.len.f }))(nodeXYZ(built.model, o.monitor.node)), 'Monitor Direction': DOF[o.monitor.dof] } : {}), Frames: o.frames ?? 100, Consistent: o.consistentMass !== false } })
    : o.kind === 'pushover' ? place('fe.pushover', 8, { consts: { Gravity: o.gravity ?? '', Pattern: o.pattern ?? 'uniform', Direction: o.direction ?? 'x', Control: (({ x, y, z }) => ({ x: x / u.len.f, y: y / u.len.f, z: z / u.len.f }))(nodeXYZ(built.model, o.control ?? 0)), Target: (o.target ?? 0) / u.dim.f, 'Min Stiffness': o.minStiffness ?? 0, 'P-Delta': !!o.pDelta, 'Max Steps': o.maxSteps ?? 200 } })
    : o.kind === 'staged' ? place('fe.staged', 8, { consts: { Creep: o.creep !== false, Shrinkage: o.shrinkage !== false, 'P-Delta': !!o.pDelta, Tangent: !!o.tangent, Snapshots: o.snapshots ?? 0, Steps: o.stepsPerDecade ?? 12 } })
    : place('fe.nonlinear', 8, { consts: { 'Load Set': set, Steps: o.steps ?? 5, 'Arc Length': !!o.arcLength, ...(o.monitor ? { Monitor: (({ x, y, z }) => ({ x: x / u.len.f, y: y / u.len.f, z: z / u.len.f }))(nodeXYZ(built.model, o.monitor.node)), Direction: DOF[o.monitor.dof] } : {}) } });
  g.w(model, analysis, 'Model');
  const pointsOf = (p: number[][]) => p.map(q => ({ x: q[0] / u.len.f, y: q[1] / u.len.f, z: q[2] / u.len.f })), stageKeys = (o.kind === 'staged' ? o.stages ?? [] : []).map(s => {
    const k = place('fe.stage', 7, { label: `Stage: ${s.name}`, consts: { Name: s.name, Days: s.days, Age: s.age, ...(s.add.length ? { Add: s.add } : {}), ...(s.remove.length ? { Remove: s.remove } : {}), ...(s.loads.length ? { Loads: s.loads.map(l => (l.factor === 1 ? l.name : `${l.factor} ${l.name}`)) } : {}), ...(s.unload.length ? { 'Loads Off': s.unload } : {}), ...(s.supAdd.length ? { 'Supports On': pointsOf(s.supAdd) } : {}), ...(s.supRemove.length ? { 'Supports Off': pointsOf(s.supRemove) } : {}) } });
    g.w(k, analysis, 'Stages'); return k;
  });
  const hasBeams = beams.length > 0, modes = o.kind === 'buckling' || o.kind === 'modal', frame = beams.some(b => b.type === 'beam');
  const view = place('fe.view', 9, { state: { diagram: !hasBeams || modes ? 'none' : frame ? 'My' : 'N', contour: shells.length || solids.length || built.body ? 'disp' : 'none', reactions: !modes, loads: !modes && !shells.length && !solids.length && !built.body, values: !shells.length && !solids.length && !built.body, animate: modes } });
  g.w(analysis, view, 'Result');
  const index = BENCHMARKS.findIndex(b => b.id === def.id);
  const check = place('fe.benchmark.check', 9, { state: { index } });
  g.w(analysis, check, 'Result');
  const table = place('param.panel', 9, { label: 'Computed vs reference', w: 520, h: 100 + 36 * def.checks.length });
  g.w(check, table, 'Data', 'Table');

  if (geometryKeys.length) g.group('Geometry: coordinates in meters', geometryKeys, GREEN);
  if (propertyKeys.length) g.group('Material and section', propertyKeys, ORANGE);
  if (elementKeys.length) g.group('Elements', elementKeys, BLUE);
  if (supportKeys.length || loadKeys.length || bodyKeys) g.group('Supports and loads', [...supportKeys, ...loadKeys, ...(bodyKeys?.on ?? [])], RED);
  g.group('Model, analysis and check', [...(model !== assembled ? [assembled] : []), model, ...stageKeys, analysis, view, check, table], PURPLE);
  tidy(g.p);
  return g.p;
}
