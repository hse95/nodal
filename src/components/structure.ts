/**
 * Component library, part 3: structural modeling, analysis, results,
 * form-finding, optimization, scripting and clusters.
 *
 * Every numeric port that carries a physical quantity declares its unit kind
 * (`u`), and values are converted between the project's display units and the
 * solver's SI units here and nowhere else.
 */
import * as cmp from '../core/compare';
import { P, formatValue, registry } from '../core/graph';
import { DataTree } from '../core/tree';
import type { NodeData, PortSpec, ProjectFile, SolveContext, TableValue } from '../core/types';
import { C, num, int, pt, vec } from './basic';
import { toMesh } from './geometry';
import { V3, v, mul, add, sub, len, dist, Z, O, Plane } from '../geom/vec';
import * as cv from '../geom/curve';
import * as sf from '../geom/surface';
import * as ms from '../geom/mesh';
import { unitSystem, UnitSystem } from '../fe/units';
import * as fm from '../fe/model';
import { beamChain, shellsFromMesh, support, parseDofs, pointLoad, lineLoad, gravityLoad, tempLoad, pressureLoad, combo, beam, spring, pointMass } from '../fe/parts';
import { runJob } from '../fe/client';
import type { FEResult } from '../fe/system';
import type { SizingResult } from '../fe/sizing';
import { influenceAreas, influenceBands, InfluenceResult } from '../fe/influence';
import { centeredOutline, doubleTeeOutline, secOutline, teeOutline } from '../fe/outline';
import { findPrecast, PRECAST_NAMES } from '../design/precast';
import * as post from '../fe/post';
import { solidElementValue, SolidQuantity } from '../fe/solid';
import { buildNet, forceDensity, dynamicRelaxation } from '../geom/formfind';

const U = (ctx: SolveContext): UnitSystem => unitSystem(ctx.units);
const txt = (n: string, d: string, def?: string, o: any = {}) => P(n, 'text', d, { d: def, ...o });
const bool = (n: string, d: string, def = false, o: any = {}) => P(n, 'boolean', d, { d: def, ...o });
const ids = () => P('IDs', 'text', 'Element IDs the load applies to (leave empty for all)', { list: true, opt: true, nick: 'Id' });
const lc = () => txt('Case', 'Name of the load case', 'LC1', { nick: 'LC' });
const scaleV = (a: V3, f: number): V3 => mul(a, f);
const DEFAULT_MAT = fm.MATERIAL_PRESETS['Steel S355'];

// ======================================================================= Materials and sections
C('fe.material', 'Material', 'Mat', 'Structure', 'A material from the built-in list of typical values (steel, concrete, timber, aluminum). Always check the values against your project data.', [], [P('Material', 'material', 'The material', { nick: 'M' })],
  (_i, ctx) => { const it = (ctx.node.state.items ?? [])[ctx.node.state.index ?? 0]; const m = fm.MATERIAL_PRESETS[it?.value]; if (!m) throw new Error('Unknown material'); return [m]; },
  { widget: 'valuelist', state: { items: Object.keys(fm.MATERIAL_PRESETS).map(k => ({ name: k, value: k })), index: 0 }, width: 190, noPreview: true, example: 'Material -> Mat input of Beam' });
C('fe.material.custom', 'Custom Material', 'CMat', 'Structure', 'An isotropic material from its properties. If G is left at 0 it is computed from E and Poisson\'s ratio.',
  [txt('Name', 'Material name', 'Custom', { nick: 'N' }), num('E', 'Young\'s modulus', 210000, { u: 'stress' }), num('Nu', 'Poisson\'s ratio', 0.3, { nick: 'ν' }), num('G', 'Shear modulus (0 = from E and ν)', 0, { u: 'stress' }), num('Density', 'Mass density', 7850, { nick: 'ρ', u: 'density' }), num('Strength', 'Yield or characteristic strength used for utilization', 355, { nick: 'fy', u: 'stress' }), num('Alpha', 'Coefficient of thermal expansion', 1.2e-5, { nick: 'α', u: 'alpha' })],
  [P('Material', 'material', 'The material', { nick: 'M' })],
  ([n, E, nu, G, rho, fy, al], ctx) => { const u = U(ctx); if (E <= 0) throw new Error('E must be positive'); return [fm.material(n, E * u.stress.f, nu, rho * u.density.f, fy * u.stress.f, al * u.alpha.f, G > 0 ? G * u.stress.f : undefined)]; }, { noPreview: true });
const dimPort = (n: string, d: string, def: number, nick?: string) => num(n, d, def, { u: 'dim', nick });
const secOut = [P('Section', 'section', 'The cross-section', { nick: 'S' })];
const sec = (id: string, name: string, desc: string, ins: PortSpec[], make: (a: number[]) => fm.Section, example?: string) =>
  C(`fe.sec.${id}`, name, id.slice(0, 5), 'Structure', desc + ' Local z is the depth direction (strong-axis bending is about local y).', ins, secOut, (a, ctx) => { const f = U(ctx).dim.f; if (a.some((x: number) => !(x > 0))) throw new Error('All dimensions must be positive'); const s = make(a.map((x: number) => x * f)); return [ctx.units === 'US' ? { ...s, name: `${s.name.split(' ')[0]} ${a.map((x: number) => parseFloat(x.toPrecision(4))).join('x')}` } : s]; }, { noPreview: true, example });
sec('rect', 'Rectangular Section', 'Solid rectangle of width b and depth h.', [dimPort('Width', 'Width b (along local y)', 200, 'b'), dimPort('Depth', 'Depth h (along local z)', 400, 'h')], ([b, h]) => fm.secRect(b, h), 'Rectangular Section 200 x 400 -> Beam');
sec('rhs', 'Hollow Rectangular Section', 'Rectangular hollow section.', [dimPort('Width', 'Outer width b', 150, 'b'), dimPort('Depth', 'Outer depth h', 250, 'h'), dimPort('Thickness', 'Wall thickness', 8, 't')], ([b, h, t]) => fm.secRectHollow(b, h, t));
sec('circle', 'Circular Section', 'Solid round bar.', [dimPort('Diameter', 'Diameter', 100, 'd')], ([d]) => fm.secCircle(d));
sec('tube', 'Tube Section', 'Circular hollow section.', [dimPort('Diameter', 'Outer diameter', 168.3, 'd'), dimPort('Thickness', 'Wall thickness', 6.3, 't')], ([d, t]) => fm.secTube(d, t), 'Tube Section -> Truss members');
sec('i', 'I Section', 'I or H section.', [dimPort('Depth', 'Overall depth h', 300, 'h'), dimPort('Width', 'Flange width b', 150, 'b'), dimPort('Web', 'Web thickness', 7.1, 'tw'), dimPort('Flange', 'Flange thickness', 10.7, 'tf')], ([h, b, tw, tf]) => fm.secI(h, b, tw, tf), 'I Section 300 x 150 x 7.1 x 10.7 (similar to IPE 300)');
sec('channel', 'Channel Section', 'Channel (C) section. The shear-center offset is ignored.', [dimPort('Depth', 'Overall depth h', 200, 'h'), dimPort('Width', 'Flange width b', 75, 'b'), dimPort('Web', 'Web thickness', 8.5, 'tw'), dimPort('Flange', 'Flange thickness', 11.5, 'tf')], ([h, b, tw, tf]) => fm.secChannel(h, b, tw, tf));
sec('angle', 'Angle Section', 'Angle (L) section. Forces, moments, Iy and Iz are about the axes parallel to the legs. The product of inertia is included, so an angle loaded along one leg also moves sideways. The shear-center offset is ignored. For code checks use an angle from AISC Shape.', [dimPort('Leg h', 'Leg along local z', 100, 'h'), dimPort('Leg b', 'Leg along local y', 100, 'b'), dimPort('Thickness', 'Leg thickness', 10, 't')], ([h, b, t]) => fm.secAngle(h, b, t));
/** Corner points as [y, z] in their own plane: drawn in xy, xz or yz (the direction without extent is left out). */
const flatRing = (p: V3[], what: string): number[][] => {
  const span = (k: 'x' | 'y' | 'z') => Math.max(...p.map(q => q[k])) - Math.min(...p.map(q => q[k])), s = [span('x'), span('y'), span('z')], tol = 1e-6 * Math.max(...s);
  if (p.length < 3) throw new Error(`${what} needs at least three points`);
  const [a, b] = s[2] <= tol ? ['x', 'y'] as const : s[1] <= tol ? ['x', 'z'] as const : s[0] <= tol ? ['y', 'z'] as const : (() => { throw new Error(`${what} must lie in the xy, xz or yz plane`); })();
  return p.map(q => [q[a], q[b]]);
};
const curveRing = (c: cv.Curve, what: string): number[][] => {
  const p = cv.curveToPoints(c, 1); if (p.length > 2 && dist(p[0], p[p.length - 1]) > 1e-6 * Math.max(...p.map(q => dist(q, p[0])))) throw new Error(`${what} must be a closed curve`);
  return flatRing(p, what);
};
/** The outline inputs of a section, in meters; null when none is given. */
const outlineOf = (points: V3[], curve: cv.Curve | null, holes: cv.Curve[], f: number): { outer: number[][]; holes: number[][][] } | null => {
  const m = (r: number[][]) => r.map(q => [q[0] * f, q[1] * f]); if (!curve && !points?.length) return null;
  return { outer: m(curve ? curveRing(curve, 'The outline') : flatRing(points, 'The outline')), holes: (holes ?? []).filter(Boolean).map(h => m(curveRing(h, 'A hole'))) };
};
const sizeCheck = (s: fm.Section, u: UnitSystem, ctx: SolveContext) => { const d = 2 * Math.max(s.cy, s.cz); if (d < 0.01 || d > 30) ctx.warn(`This section is about ${formatValue(d / u.dim.f)} ${u.dim.label} across. Coordinates are in ${u.dim.label}: check the units.`); };
C('fe.sec.tee', 'Tee Section', 'tee', 'Structure', 'A T-section, for example a concrete T-beam or an inverted-tee cap beam. The web may taper. The member axis is at the centroid; Section Properties gives its distance to the top and bottom face. Rolled steel tees are in AISC Shape (WT).',
  [dimPort('Depth', 'Overall depth', 600, 'h'), dimPort('Width', 'Flange width', 1200, 'b'), dimPort('Flange', 'Flange thickness', 150, 'tf'), dimPort('Web', 'Web width where it meets the flange', 300, 'tw'), dimPort('Web End', 'Web width at the free end (0 = same as Web)', 0, 'te'), bool('Inverted', 'Flange at the bottom (inverted tee)', false, { nick: 'Inv' })], secOut,
  ([h, b, tf, tw, te, inv], ctx) => { const f = U(ctx).dim.f; if (![h, b, tf, tw].every(x => x > 0) || te < 0) throw new Error('All dimensions must be positive'); return [secOutline(`Tee ${formatValue(h)}x${formatValue(b)}x${formatValue(tf)}x${formatValue(tw)}`, teeOutline(h * f, b * f, tf * f, tw * f, (te || tw) * f, inv))]; }, { noPreview: true, example: 'Tee Section 600 x 1200 -> Beam' });
C('fe.sec.doubletee', 'Double Tee Section', 'DT', 'Structure', 'A double tee: a flat deck on two tapered stems, the common precast, prestressed floor, roof and parking member. For the standard sizes use Precast Section. The member axis is at the centroid; Section Properties gives its distance to the top and bottom face, from which a tendon eccentricity is measured.',
  [dimPort('Depth', 'Overall depth', 600, 'h'), dimPort('Width', 'Width of the deck', 2400, 'b'), dimPort('Flange', 'Thickness of the deck', 50, 'tf'), dimPort('Spacing', 'Distance between the stems, center to center (0 = half the width)', 0, 's'), dimPort('Stem Top', 'Stem width where it meets the deck', 145, 'tw'), dimPort('Stem Bottom', 'Stem width at the bottom (0 = same as the top)', 95, 'te')], secOut,
  ([h, b, tf, s, tw, te], ctx) => { const f = U(ctx).dim.f; if (![h, b, tf, tw].every(x => x > 0) || te < 0 || s < 0) throw new Error('All dimensions must be positive'); return [secOutline(`Double tee ${formatValue(h)}x${formatValue(b)}`, doubleTeeOutline(h * f, b * f, tf * f, (s || b / 2) * f, tw * f, (te || tw) * f))]; }, { noPreview: true, example: 'Double Tee Section 600 x 2400 -> Beam -> Tendon' });
C('fe.sec.precast', 'Precast Section', 'PC', 'Structure', `A standard precast, prestressed concrete section by name, drawn in its true shape: PCI double tees (10DT24 is 10 ft wide and 24 in deep; the 10DT26 and 10DT34 have a 4 in deck and need no topping), AASHTO I-beams and PCI bulb-tees. Names: ${PRECAST_NAMES.join(', ')}. Properties of the bare concrete section, without topping or strands.`,
  [txt('Name', 'Section name, for example 10DT24, AASHTO IV or BT-72', '10DT24', { nick: 'N' })], [...secOut, num('Weight', 'Weight per unit length for concrete of 150 lb/ft³ (23.6 kN/m³)', undefined, { nick: 'w', u: 'lineLoad' }), num('Bottom', 'Distance from the member axis (centroid) to the bottom face', undefined, { u: 'dim', nick: 'yb' }), num('Top', 'Distance from the member axis to the top face', undefined, { u: 'dim', nick: 'yt' })],
  ([name], ctx) => { const u = U(ctx), p = findPrecast(String(name)); if (!p) throw new Error(`"${name}" is not in the table. Names: ${PRECAST_NAMES.join(', ')}. For other sizes use Double Tee Section, Tee Section or Custom Section.`); const s = secOutline(p.name, p.outline.map(q => [q[0] * 0.0254, q[1] * 0.0254])), z = s.shape!.outer.map(q => q[1]); return [s, s.A * 150 * 157.08746384 / u.lineLoad.f, -Math.min(...z) / u.dim.f, Math.max(...z) / u.dim.f]; }, { noPreview: true, example: 'Precast Section "10DT24" -> Section input of Beam' });
C('fe.sec.outline', 'Custom Section', 'CSec', 'Structure', 'A cross-section of any shape from its outline, with any number of holes. Area, moments of inertia, plastic moduli, shear areas and the torsion constant are computed from the shape, and the 3D view draws it. Give the corners in order around the section, width first and depth second, or connect a closed curve. Coordinates are in the units of section sizes (mm or in), from any origin: the member axis is put at the centroid.',
  [P('Points', 'point', 'Corners in order: width, depth. For example 0, 0; 300, 0; 200, 500; 100, 500', { list: true, opt: true, nick: 'P' }), P('Outline', 'curve', 'A closed curve in place of the points', { opt: true, nick: 'C' }), P('Holes', 'curve', 'Closed curves of the holes, in the same coordinates', { list: true, opt: true, nick: 'H' }), txt('Name', 'Section name', 'Custom', { nick: 'N' })], secOut,
  ([p, c, h, name], ctx) => { const u = U(ctx), o = outlineOf(p, c, h, u.dim.f); if (!o) throw new Error('Give the corner points or connect a closed curve'); const s = secOutline(String(name || 'Custom'), o.outer, o.holes); sizeCheck(s, u, ctx); return [s]; }, { noPreview: true, example: 'Points 0, 0; 300, 0; 200, 500; 100, 500 -> Custom Section -> Beam' });
C('fe.sec.generic', 'Generic Section', 'GSec', 'Structure', 'A cross-section given by its properties alone, for shapes that no other section component covers. Local y and z are taken as its principal axes: for an unsymmetric shape use Custom Section, which includes the product of inertia. Without an Outline the 3D view can only draw a solid rectangle with the same area and stiffness, so for a tee, double tee, girder or any known shape use Tee, Double Tee, Precast or Custom Section.', [txt('Name', 'Section name', 'Generic', { nick: 'N' }), num('A', 'Area', 50, { u: 'area' }), num('Iy', 'Second moment of area about local y (strong axis for a beam under gravity)', 8000, { u: 'inertia' }), num('Iz', 'Second moment of area about local z', 600, { u: 'inertia' }), num('J', 'Torsion constant', 20, { u: 'inertia' }), num('Asy', 'Shear area along y (0 = 5/6 A)', 0, { u: 'area' }), num('Asz', 'Shear area along z (0 = 5/6 A)', 0, { u: 'area' }), num('Zy', 'Plastic modulus about local y, for plastic hinges (0 = not known)', 0, { u: 'modulus' }), num('Zz', 'Plastic modulus about local z (0 = not known)', 0, { u: 'modulus' }), P('Outline', 'point', 'Corners of the true shape in order: width, depth. For drawing and for the distances to the extreme fibers; the properties above stay as given', { list: true, opt: true, nick: 'O' })], secOut,
  ([n, A, Iy, Iz, J, ay, az, zy, zz, pts], ctx) => {
    const u = U(ctx); if (!(A > 0)) throw new Error('Area must be positive'); const sec = fm.secGeneric(n, A * u.area.f, Iy * u.inertia.f, Iz * u.inertia.f, J * u.inertia.f, ay * u.area.f, az * u.area.f); if (zy > 0) sec.Zy = zy * u.modulus.f; if (zz > 0) sec.Zz = zz * u.modulus.f;
    const o = outlineOf(pts, null, [], u.dim.f); if (o) { const q = centeredOutline(o.outer), far = (k: number) => Math.max(...q.map(p => Math.abs(p[k]))); sec.shape = { outer: q }; sec.cy = far(0); sec.cz = far(1); }
    return [sec];
  }, { noPreview: true });
C('fe.sec.table', 'Section Table', 'STab', 'Structure', 'Reads cross-sections from CSV text with the columns name, A, Iy, Iz, J (and optionally Asy, Asz, cy, cz) in the project units. Use it to bring in standard steel shapes from your own table.',
  [txt('CSV', 'CSV text, one section per line (a header line is allowed)', undefined, { list: true, nick: 'T' }), txt('Name', 'Name filter: only sections whose name contains this text', '', { opt: true, nick: 'N' })], [P('Sections', 'section', 'The sections, in table order', { list: true, nick: 'S' }), P('Names', 'text', 'Their names', { list: true, nick: 'N' })],
  ([lines, filter], ctx) => {
    const u = U(ctx), out: fm.Section[] = [];
    for (const line of lines.flatMap((l: string) => String(l).split('\n'))) {
      const c = line.split(/[,;\t]/).map((s: string) => s.trim());
      if (c.length < 5 || !Number.isFinite(Number(c[1]))) continue;      // header or blank line
      if (filter && !c[0].toLowerCase().includes(String(filter).toLowerCase())) continue;
      const n = c.slice(1).map(Number);
      const s = fm.secGeneric(c[0], n[0] * u.area.f, n[1] * u.inertia.f, n[2] * u.inertia.f, n[3] * u.inertia.f, (n[4] || 0) * u.area.f, (n[5] || 0) * u.area.f, (n[6] || 0) * u.dim.f, (n[7] || 0) * u.dim.f);
      out.push(s);
    }
    if (!out.length) throw new Error('No sections found. Each line needs: name, A, Iy, Iz, J');
    return [out, out.map(s => s.name)];
  }, { noPreview: true, example: 'Panel with "IPE200, 28.5, 1943, 142, 6.98" -> Section Table' });
C('fe.sec.props', 'Section Properties', 'SProp', 'Structure', 'The properties of a cross-section. Iyz is the product of inertia: zero when y and z are the principal axes.', [P('Section', 'section', 'A cross-section', { nick: 'S' })], [num('A', 'Area', undefined, { u: 'area' }), num('Iy', 'Second moment about y', undefined, { u: 'inertia' }), num('Iz', 'Second moment about z', undefined, { u: 'inertia' }), num('J', 'Torsion constant', undefined, { u: 'inertia' }), txt('Name', 'Section name', undefined, { nick: 'N' }), num('Top', 'Distance from the member axis (centroid) to the top face', undefined, { u: 'dim', nick: 'yt' }), num('Bottom', 'Distance from the member axis (centroid) to the bottom face', undefined, { u: 'dim', nick: 'yb' }), num('Iyz', 'Product of inertia', undefined, { u: 'inertia' })],
  ([s], ctx) => { const u = U(ctx), z = (s as fm.Section).shape?.outer.map(q => q[1]) ?? [s.cz, -s.cz]; return [s.A / u.area.f, s.Iy / u.inertia.f, s.Iz / u.inertia.f, s.J / u.inertia.f, s.name, Math.max(...z) / u.dim.f, -Math.min(...z) / u.dim.f, (s.Iyz ?? 0) / u.inertia.f]; }, { noPreview: true });

// ======================================================================= Elements
const toSI = (p: V3, u: UnitSystem): V3 => mul(p, u.len.f);
const fromSI = (p: V3, u: UnitSystem): V3 => mul(p, 1 / u.len.f);
/** Straight members of a curve as SI point pairs; curved parts are replaced by chords no longer than `size`. The chords of one part belong to one member, so that a load that varies, releases and offsets refer to its two ends: `of` holds the chord, their number, and the stretch of the length it covers. */
function curvePieces(c: cv.Curve, size: number, u: UnitSystem): { a: V3; b: V3; n: number; of?: [number, number, number, number] }[] {
  const out: { a: V3; b: V3; n: number; of?: [number, number, number, number] }[] = [];
  for (const seg of cv.explodeCurve(c)) {
    const L = cv.curveLength(seg);
    if (L < 1e-12) continue;
    if (seg.k === 'line') out.push({ a: toSI(seg.a, u), b: toSI(seg.b, u), n: size > 0 ? Math.max(1, Math.ceil(L / size - 1e-9)) : 1 });
    else {
      const n = size > 0 ? Math.max(2, Math.ceil(L / size - 1e-9)) : 12, pts = cv.divideByCount(seg, n).map(t => cv.curvePoint(seg, t));
      if (cv.curveClosed(seg)) pts.push(pts[0]);
      const s = [0]; for (let i = 0; i + 1 < pts.length; i++) s.push(s[i] + len(sub(pts[i + 1], pts[i])));
      const all = s[pts.length - 1]; for (let i = 0; i + 1 < pts.length; i++) out.push({ a: toSI(pts[i], u), b: toSI(pts[i + 1], u), n: 1, of: [i, pts.length - 1, s[i] / all, s[i + 1] / all] });
    }
  }
  return out;
}
const elemOut = [P('Elements', 'element', 'Structural elements', { list: true, nick: 'E' })];
C('fe.beam', 'Beam', 'Beam', 'Structure', 'Turns curves into frame (beam-column) elements with six degrees of freedom per node. Straight lines become one element, or several when a target size is given; curves are replaced by straight chords.',
  [P('Curve', 'curve', 'Member axis', { nick: 'C' }), P('Section', 'section', 'Cross-section', { nick: 'S' }), P('Material', 'material', 'Material', { d: DEFAULT_MAT, nick: 'M' }), num('Size', 'Target element length (0 = one element per straight member)', 0, { u: 'len', nick: 'h' }), txt('ID', 'Element ID, used by loads and results to refer to this member', 'B', { nick: 'Id' }), bool('Shear', 'Include shear deformation (Timoshenko); off = Euler–Bernoulli', false, { nick: 'T' }), num('Angle', 'Rotation of the section about the member axis', 0, { u: 'angle', nick: 'β' }), P('Up', 'vector', 'Optional reference direction for the section depth (default: global Z)', { opt: true, nick: 'Up' })], elemOut,
  ([c, s, m, h, id, sh, ang, up], ctx) => { const u = U(ctx); return [curvePieces(c, h, u).flatMap(p => beamChain(p.a, p.b, p.n, m, s, { id, shear: sh, angle: ang * Math.PI / 180, ref: up ?? null }).map(e => (p.of ? { ...e, ci: p.of[0], cn: p.of[1], span: [p.of[2], p.of[3]] as [number, number] } : e)))]; }, { example: 'Line + I Section -> Beam -> Assemble Model' });
C('fe.truss', 'Truss', 'Truss', 'Structure', 'Turns curves into axial-only bar elements (pinned at both ends). Mode 1 makes the bar tension-only, mode 2 compression-only; those are solved by iteration.',
  [P('Curve', 'curve', 'Member axis', { nick: 'C' }), P('Section', 'section', 'Cross-section', { nick: 'S' }), P('Material', 'material', 'Material', { d: DEFAULT_MAT, nick: 'M' }), txt('ID', 'Element ID', 'T', { nick: 'Id' }), int('Mode', '0 = tension and compression, 1 = tension only, 2 = compression only', 0, { nick: 'Md' })], elemOut,
  ([c, s, m, id, mode], ctx) => { const u = U(ctx); return [curvePieces(c, 0, u).map(p => beam(p.a, p.b, m, s, { id, type: mode === 1 ? 'tension' : mode === 2 ? 'compression' : 'truss' }))]; }, { example: 'Lines of a truss -> Truss' });
C('fe.cable', 'Cable', 'Cable', 'Structure', 'Tension-only cable between the ends of a line, split into segments so it can sag in a nonlinear analysis. Pretension and a slack factor (unstressed length divided by drawn length) set its initial state.',
  [P('Curve', 'curve', 'Cable chord (straight line)', { nick: 'C' }), P('Section', 'section', 'Cross-section', { nick: 'S' }), P('Material', 'material', 'Material', { d: DEFAULT_MAT, nick: 'M' }), int('Segments', 'Number of cable elements (1 for stays in linear analysis)', 1, { nick: 'n' }), num('Pretension', 'Pretension force', 0, { u: 'force', nick: 'P0' }), num('Slack', 'Unstressed length / drawn length (1 = exactly as drawn)', 1, { nick: 'L0' }), txt('ID', 'Element ID', 'C', { nick: 'Id' })], elemOut,
  ([c, s, m, n, pre, l0, id], ctx) => { const u = U(ctx), a = toSI(cv.curveStart(c), u), b = toSI(cv.curveEnd(c), u); return [beamChain(a, b, Math.max(1, n), m, s, { id, type: 'cable', pre: pre * u.force.f, l0 })]; }, { example: 'Cable with 20 segments -> Nonlinear analysis' });
C('fe.spring', 'Spring', 'Spring', 'Structure', 'A linear elastic spring between the two ends of a line, with a stiffness for each of the six relative movements. In global axes by default; with Local on, x runs from the start to the end of the line and y, z follow the same rule as for beams. The ends must be at different points: to model a connection, leave a short gap.',
  [P('Curve', 'curve', 'Line from one end of the spring to the other', { nick: 'C' }), vec('Stiffness', 'Translational stiffness along X, Y, Z (or local x, y, z)', v(0, 0, 10000), { u: 'spring', nick: 'K' }), vec('Rotational', 'Rotational stiffness about X, Y, Z (or local x, y, z)', v(), { u: 'rotSpring', nick: 'Kr' }), bool('Local', 'Stiffnesses act in the axes of the line instead of global axes', false, { nick: 'Loc' }), txt('ID', 'Element ID', 'K', { nick: 'Id' })], elemOut,
  ([c, k, kr, loc, id], ctx) => { const u = U(ctx); return [spring(toSI(cv.curveStart(c), u), toSI(cv.curveEnd(c), u), [k.x * u.spring.f, k.y * u.spring.f, k.z * u.spring.f, kr.x * u.rotSpring.f, kr.y * u.rotSpring.f, kr.z * u.rotSpring.f], { local: loc, id })]; }, { example: 'Short line at a column base -> Spring with rotational stiffness only' });
C('fe.mass', 'Point Mass', 'Mass', 'Structure', 'A mass (and optionally a rotational inertia about global X, Y, Z) at a node, used by modal, response spectrum and time history analyses. It adds mass only: add its weight as a load if it also has weight.',
  [pt('Point', 'Position of the node', null, { nick: 'P' }), num('Mass', 'Translational mass', 1000, { u: 'mass', nick: 'm' }), vec('Inertia', 'Rotational inertia about global X, Y, Z', v(), { u: 'massInertia', nick: 'I' })], elemOut,
  ([p, m, I], ctx) => { const u = U(ctx); if (!(m >= 0) || [I.x, I.y, I.z].some(x => !(x >= 0))) throw new Error('Mass and inertia must not be negative'); return [pointMass(toSI(p, u), m * u.mass.f, [I.x * u.massInertia.f, I.y * u.massInertia.f, I.z * u.massInertia.f])]; }, { example: 'Floor mass at the top of a column -> Modal Analysis' });
C('fe.release', 'End Releases', 'Rel', 'Structure', 'Adds hinges to beam ends. Write the released local DOFs as text: "ry rz" (or "pin") releases both bending moments, "rx" torsion, "ux" axial force.',
  [P('Elements', 'element', 'Beam elements', { list: true, nick: 'E' }), txt('Start', 'Releases at the start of each member', '', { nick: 'S' }), txt('End', 'Releases at the end of each member', 'pin', { nick: 'E' })], elemOut,
  ([els, s, e]) => { const rs = parseDofs(s), re = parseDofs(e); return [els.map((el: fm.ElementPart) => { if (el.kind !== 'beam' || el.type !== 'beam') return el; const rel = [...el.rel]; if (el.ci === 0) rs.forEach((f, i) => { if (f) rel[i] = true; }); if (el.ci === el.cn - 1) re.forEach((f, i) => { if (f) rel[6 + i] = true; }); return { ...el, rel }; })]; }, { example: 'Pin-ended secondary beams' });
C('fe.hinge', 'Plastic Hinges', 'Hinge', 'Structure', 'Lets the ends of frame elements yield in a Pushover Analysis. The plastic moments default to Z·fy of the section (Z is known for parametric and AISC sections); give them for other sections. Hardening is the rotational stiffness of a hinge after yield (0 = elastic–perfectly plastic). Interaction reduces the plastic moment for the axial force P: 1 = wide-flange strong axis, Mpc = 1.18 Mp (1 − P/Py) ≤ Mp; 2 = solid rectangle, Mpc = Mp (1 − (P/Py)²); Py = A·fy.',
  [P('Elements', 'element', 'Frame elements', { list: true, nick: 'E' }), num('Mp y', 'Plastic moment about local y (0 = Zy·fy)', 0, { u: 'moment', nick: 'Mpy' }), num('Mp z', 'Plastic moment about local z (0 = Zz·fy)', 0, { u: 'moment', nick: 'Mpz' }), num('Hardening', 'Rotational stiffness of a hinge after yield (0 = elastic–perfectly plastic)', 0, { u: 'rotSpring', nick: 'Kh' }), int('Interaction', '0 none, 1 wide-flange strong axis, 2 solid rectangle', 0, { nick: 'PM' })], elemOut,
  ([els, my, mz, kh, pm], ctx) => {
    const u = U(ctx);
    if (![0, 1, 2].includes(pm)) throw new Error('Interaction must be 0, 1 or 2');
    if (my < 0 || mz < 0 || kh < 0) throw new Error('Plastic moments and hardening must not be negative');
    return [els.map((el: fm.ElementPart) => (el.kind === 'beam' && el.type === 'beam' ? { ...el, hinge: { my: my * u.moment.f, mz: mz * u.moment.f, kh: kh * u.rotSpring.f, pm } } : el))];
  }, { example: 'Beam -> Plastic Hinges -> Assemble Model -> Pushover Analysis' });
C('fe.offset', 'Rigid Offsets', 'Off', 'Structure', 'Connects beam ends to their nodes through rigid arms. Each vector goes from the node to the member end, so the member is moved off the node line (eccentric connections, beams below a slab).',
  [P('Elements', 'element', 'Beam elements', { list: true, nick: 'E' }), vec('Start', 'Offset at the member start', v(), { u: 'len', nick: 'S' }), vec('End', 'Offset at the member end', v(), { u: 'len', nick: 'E' })], elemOut,
  ([els, s, e], ctx) => { const u = U(ctx); return [els.map((el: fm.ElementPart) => (el.kind !== 'beam' ? el : { ...el, offA: el.ci === 0 && len(s) > 0 ? toSI(s, u) : el.offA, offB: el.ci === el.cn - 1 && len(e) > 0 ? toSI(e, u) : el.offB }))]; });
C('fe.shell', 'Shell', 'Shell', 'Structure', 'Turns a surface or mesh into shell elements (quads use MITC4 bending with an enriched membrane; triangles use DKT bending with a constant-strain membrane). Quads are more accurate than triangles.',
  [P('Geometry', 'brep', 'Surface or mesh', { nick: 'G' }), num('Thickness', 'Shell thickness', 200, { u: 'dim', nick: 't' }), P('Material', 'material', 'Material', { d: fm.MATERIAL_PRESETS['Concrete C30/37'], nick: 'M' }), num('Size', 'Target element edge length (0 = use the mesh as it is, or 8 x 8 for a surface)', 0, { u: 'len', nick: 'h' }), txt('ID', 'Element ID', 'S', { nick: 'Id' }), bool('Triangles', 'Split quads into triangles', false, { nick: 'Tri' })], [...elemOut, P('Mesh', 'mesh', 'The mesh that was used', { nick: 'M' })],
  ([g, t, m, h, id, tri], ctx) => {
    const u = U(ctx);
    let mesh: ms.Mesh;
    if (sf.isSurface(g)) { const [lu, lv] = sf.srfSize(g); mesh = sf.surfaceToMesh(g, h > 0 ? Math.max(1, Math.ceil(lu / h)) : 8, h > 0 ? Math.max(1, Math.ceil(lv / h)) : 8); }
    else mesh = h > 0 ? ms.quadRemesh(toMesh(g), h) : toMesh(g);
    mesh = ms.weld(mesh, 1e-9);
    if (tri) mesh = ms.triangulate(mesh);
    if (!(t > 0)) throw new Error('Thickness must be positive');
    const si: ms.Mesh = { ...mesh, v: mesh.v.map(x => x * u.len.f) };
    return [shellsFromMesh(si, m, t * u.dim.f, id), mesh];
  }, { example: 'Plane Surface -> Shell (size 0.5) -> Assemble Model' });

// ======================================================================= Supports and loads
const supOut = [P('Support', 'support', 'The support', { nick: 'S' })];
C('fe.support', 'Support', 'Sup', 'Structure', 'Restrains a node. Conditions are text: "fixed" (all six), "pinned" (three translations), or a list such as "ux uz ry". A plane makes the conditions act in rotated axes.',
  [pt('Point', 'Position of the supported node', null, { nick: 'P' }), txt('Conditions', 'Restrained DOFs: fixed, pinned, or e.g. "ux uy uz rx"', 'fixed', { nick: 'C' }), P('Plane', 'plane', 'Optional rotated axes for the conditions', { opt: true, nick: 'Pl' })], supOut,
  ([p, c, pl], ctx) => [support(toSI(p, U(ctx)), parseDofs(c), { axes: (pl as Plane) ?? null })], { example: 'End points of columns -> Support "fixed"' });
C('fe.support.disp', 'Support Displacement', 'SupD', 'Structure', 'A support that imposes a displacement or rotation (settlement). The listed conditions are fixed at the given values.',
  [pt('Point', 'Position of the node', null, { nick: 'P' }), txt('Conditions', 'DOFs that are prescribed', 'ux uy uz', { nick: 'C' }), vec('Translation', 'Imposed displacement', v(0, 0, -10), { u: 'dim', nick: 'T' }), vec('Rotation', 'Imposed rotation in radians', v(), { nick: 'R' })], supOut,
  ([p, c, t, r], ctx) => { const u = U(ctx); return [support(toSI(p, u), parseDofs(c), { disp: [t.x * u.dim.f, t.y * u.dim.f, t.z * u.dim.f, r.x, r.y, r.z] })]; });
C('fe.support.spring', 'Spring Support', 'Spr', 'Structure', 'Linear elastic springs at a node, in global directions.',
  [pt('Point', 'Position of the node', null, { nick: 'P' }), vec('Stiffness', 'Translational stiffness in X, Y, Z', v(0, 0, 10000), { u: 'spring', nick: 'K' }), vec('Rotational', 'Rotational stiffness about X, Y, Z', v(), { u: 'rotSpring', nick: 'Kr' })], supOut,
  ([p, k, kr], ctx) => { const u = U(ctx); return [support(toSI(p, u), [false, false, false, false, false, false], { spring: [k.x * u.spring.f, k.y * u.spring.f, k.z * u.spring.f, kr.x * u.rotSpring.f, kr.y * u.rotSpring.f, kr.z * u.rotSpring.f] })]; }, { example: 'Elastic foundation under a column' });
const loadOut = [P('Load', 'load', 'The load', { nick: 'L' })];
C('fe.load.point', 'Point Load', 'PLoad', 'Structure', 'A force and/or moment on a node, in global axes.', [pt('Point', 'Position of the loaded node', null, { nick: 'P' }), vec('Force', 'Force vector', v(0, 0, -10), { u: 'force', nick: 'F' }), vec('Moment', 'Moment vector', v(), { u: 'moment', nick: 'M' }), lc()], loadOut,
  ([p, f, m, c], ctx) => { const u = U(ctx); return [pointLoad(toSI(p, u), scaleV(f, u.force.f), scaleV(m, u.moment.f), c)]; }, { example: 'Point Load (0, 0, -10) at the top chord nodes' });
C('fe.load.line', 'Line Load', 'LLoad', 'Structure', 'A distributed load on line elements. Give an end value for a linearly varying load. System: 0 = global axes per unit member length, 1 = member local axes, 2 = global per unit projected length (for example snow on plan).',
  [vec('Load', 'Load per unit length (at the member start)', v(0, 0, -5), { u: 'lineLoad', nick: 'w' }), P('End Load', 'vector', 'Optional load at the member end: the load varies evenly from the start to the end of each member, however many elements it has', { opt: true, u: 'lineLoad', nick: 'w2' }), ids(), int('System', '0 global, 1 local, 2 projected', 0, { nick: 'Sys' }), lc()], loadOut,
  ([w, w2, id, sys, c], ctx) => { const u = U(ctx); return [lineLoad(scaleV(w, u.lineLoad.f), scaleV(w2 ?? w, u.lineLoad.f), { ids: id?.length ? id.map(String) : null, sys: sys === 1 ? 'local' : sys === 2 ? 'projected' : 'global', lc: c })]; }, { example: 'Line Load (0, 0, -12) on elements with ID "beam"' });
C('fe.load.gravity', 'Self Weight', 'SW', 'Structure', 'The weight of all elements from their density and section. The vector is in multiples of g (default one g downward).', [vec('Direction', 'Gravity vector in multiples of g', v(0, 0, -1), { nick: 'g' }), lc()], loadOut, ([d, c]) => [gravityLoad(d, c)], { example: 'Self Weight in case "DL"' });
C('fe.load.temp', 'Temperature Load', 'Temp', 'Structure', 'Uniform temperature change and through-section gradients on line elements. A positive gradient means the +z (or +y) face is warmer.', [num('Change', 'Uniform temperature change', 30, { u: 'temp', nick: 'ΔT' }), num('Gradient Z', 'Temperature gradient across the depth', 0, { u: 'tempGrad', nick: 'gz' }), num('Gradient Y', 'Temperature gradient across the width', 0, { u: 'tempGrad', nick: 'gy' }), ids(), lc()], loadOut,
  ([dT, gz, gy, id, c], ctx) => { const u = U(ctx); return [tempLoad(dT * u.temp.f, gy * u.tempGrad.f, gz * u.tempGrad.f, id?.length ? id.map(String) : null, c)]; });
C('fe.load.area', 'Area Load', 'ALoad', 'Structure', 'Pressure on shell elements. Without a direction it acts along each element normal; with a direction it acts along that vector, per unit surface area or (Projected) per unit area seen along the direction.',
  [num('Pressure', 'Load per unit area', 5, { u: 'pressure', nick: 'p' }), P('Direction', 'vector', 'Optional load direction (default: element normal)', { opt: true, d: v(0, 0, -1), nick: 'D' }), bool('Projected', 'Measure the area perpendicular to the direction (snow-type load)', false, { nick: 'Pr' }), ids(), lc()], loadOut,
  ([p, d, pr, id, c], ctx) => { const u = U(ctx); return [pressureLoad(p * u.pressure.f, { dir: d ?? null, projected: pr, ids: id?.length ? id.map(String) : null, lc: c })]; }, { example: 'Area Load 5 downward on a slab' });
C('fe.load.mesh', 'Mesh Load', 'MLoad', 'Structure', 'Spreads a pressure acting on a load mesh (cladding, deck) to the structure: each mesh vertex gets its share of the face areas and passes it to the nearest structural node.',
  [P('Mesh', 'mesh', 'Loaded surface', { nick: 'M' }), vec('Pressure', 'Load vector per unit mesh area', v(0, 0, -1), { u: 'pressure', nick: 'p' }), lc()], [P('Loads', 'load', 'Point loads', { list: true, nick: 'L' })],
  ([m, p, c], ctx) => { const u = U(ctx), acc = new Map<number, number>(); for (const f of m.f) { const a = ms.faceArea(m, f) / f.length; for (const i of f) acc.set(i, (acc.get(i) ?? 0) + a); } return [[...acc.entries()].map(([i, a]) => ({ ...pointLoad(toSI(ms.mv(m, i), u), scaleV(p, u.pressure.f * a * u.len.f * u.len.f), v(), c), snap: true }))]; });
C('fe.load.combo', 'Load Combination', 'Combo', 'Structure', 'A factored combination of load cases, such as 1.2 DL + 1.6 LL.', [txt('Name', 'Name of the combination', 'ULS', { nick: 'N' }), P('Cases', 'text', 'Load case names', { list: true, nick: 'LC' }), P('Factors', 'number', 'One factor per case', { list: true, nick: 'F' })], loadOut,
  ([n, cs, fs]) => { const f: Record<string, number> = {}; cs.forEach((c: string, i: number) => { f[String(c)] = fs[Math.min(i, fs.length - 1)]; }); return [combo(n, f)]; }, { example: 'Cases DL, LL with factors 1.2, 1.6' });

// ======================================================================= Model and analyses
C('fe.assemble', 'Assemble Model', 'Model', 'Structure', 'Builds the structural model: elements are joined at nodes that coincide within the tolerance, and supports and loads are attached to the nodes they touch. All incoming data is used, whatever its tree structure.',
  [P('Elements', 'element', 'Line and shell elements', { tree: true, nick: 'E' }), P('Supports', 'support', 'Supports', { tree: true, nick: 'S' }), P('Loads', 'load', 'Loads and combinations', { tree: true, opt: true, nick: 'L' }), num('Tolerance', 'Distance below which nodes are merged', 0.001, { u: 'len', nick: 'Tol', tree: true })],
  [P('Model', 'model', 'The structural model', { nick: 'M' }), txt('Info', 'Summary and warnings', undefined, { list: true, nick: 'i' }), num('Mass', 'Total structural mass', undefined, { u: 'mass', nick: 'm' })], null,
  {
    example: 'Elements + Supports + Loads -> Assemble Model -> Linear Static',
    solveTrees: ([e, s, l, tol], ctx) => {
      const u = U(ctx), m = fm.buildModel(e.allItems() as fm.ElementPart[], s.allItems() as fm.SupportPart[], l.allItems() as fm.LoadPart[], Number(tol.first() ?? 0.001) * u.len.f);
      m.warnings.forEach(w => ctx.warn(w));
      return [DataTree.of(m), DataTree.fromList([m.summary, ...m.warnings]), DataTree.of(post.modelMass(m) / u.mass.f)];
    },
  });
const resOut = (extra: PortSpec[] = []) => [P('Result', 'result', 'Analysis result', { nick: 'R' }), ...extra, txt('Info', 'Solver statistics and messages', undefined, { list: true, nick: 'i' })];
const statsInfo = (r: FEResult): string[] => {
  const s = r.stats, eq = r.cases.map(c => `${c.name}: applied (${c.equilibrium.applied.map(x => (x / 1000).toFixed(3)).join(', ')}) kN, reactions (${c.equilibrium.reactions.map(x => (x / 1000).toFixed(3)).join(', ')}) kN, error ${c.equilibrium.relError.toExponential(1)}`);
  return [r.summary, `${s.nodes} nodes${s.divided ? ` (${s.divided} of them inside members that were divided for this analysis)` : ''}, ${s.lineElements} line + ${s.shellElements} shell${s.solidElements ? ` + ${s.solidElements} solid` : ''} elements, ${s.freeDofs} equations of ${s.dofs} DOF`, `Non-zeros: K ${s.nnzK}, factor ${s.nnzL} (${s.ordering}${s.kernel ? `; ${s.kernel} kernel` : ''})`, `Time: setup ${s.tAssemble.toFixed(0)} ms, factorization ${s.tFactor.toFixed(0)} ms, total ${s.tTotal.toFixed(0)} ms${(s.cores ?? 1) > 1 ? ` on ${s.cores} cores` : ''}`, ...eq.map(e => 'Equilibrium ' + e), ...(r.errors ?? []), ...r.notes, ...r.messages];
};
async function analyze(model: fm.FEModel, options: any, ctx: SolveContext): Promise<FEResult> {
  const r = await runJob({ type: 'analysis', model, options }, ctx.cancelled) as FEResult;
  r.messages.forEach(m => ctx.warn(m)); r.errors?.forEach(m => ctx.fail(m));
  return r;
}
const maxDisp = (r: FEResult, u: UnitSystem) => Math.max(0, ...r.cases.map(c => post.maxDisplacement(c).value)) / u.dim.f;
C('fe.static', 'Linear Static', 'Static', 'Structure', 'Solves every load case with one factorization and builds the combinations by superposition. Reports the largest displacement and an equilibrium check.',
  [P('Model', 'model', 'Structural model', { nick: 'M' })], resOut([num('Max Displacement', 'Largest nodal displacement over all cases', undefined, { u: 'dim', nick: 'd' })]),
  async ([m], ctx) => { const r = await analyze(m, { kind: 'static' }, ctx); return [r, maxDisp(r, U(ctx)), statsInfo(r)]; }, { example: 'Assemble Model -> Linear Static -> Result View' });
C('fe.second', 'Second-Order Analysis', '2nd', 'Structure', 'Equilibrium on the deformed structure through the geometric stiffness (P-Δ and P-δ), iterated until the displacements settle. Members with an axial force are divided into shorter elements automatically, so that bending between the nodes is included. Torsional and lateral-torsional buckling of members are not found here; the design checks cover them.',
  [P('Model', 'model', 'Structural model', { nick: 'M' }), txt('Load Set', 'Load case or combination (empty = all combinations, or all cases)', '', { opt: true, nick: 'LC' })], resOut([num('Max Displacement', 'Largest nodal displacement', undefined, { u: 'dim', nick: 'd' })]),
  async ([m, set], ctx) => { const r = await analyze(m, { kind: 'second-order', loadSet: set || undefined }, ctx); return [r, maxDisp(r, U(ctx)), statsInfo(r)]; });
C('fe.buckling', 'Buckling Analysis', 'Buckl', 'Structure', 'Linear (eigenvalue) buckling: the factors by which the chosen load set must be multiplied to reach elastic instability, with the buckled shapes. Members with an axial force are divided into shorter elements automatically. Members buckle in bending and sway only: torsional and lateral-torsional buckling are not found here; the design checks cover them.',
  [P('Model', 'model', 'Structural model', { nick: 'M' }), txt('Load Set', 'Load case or combination (empty = first combination, or first case)', '', { opt: true, nick: 'LC' }), int('Modes', 'Number of modes', 4, { nick: 'n' })], resOut([P('Factors', 'number', 'Buckling load factors, lowest first', { list: true, nick: 'λ' })]),
  async ([m, set, n], ctx) => { const r = await analyze(m, { kind: 'buckling', loadSet: set || undefined, modes: Math.max(1, n) }, ctx); return [r, r.modes.map(x => x.value), statsInfo(r)]; }, { example: 'Column -> Buckling Analysis -> first factor' });
C('fe.modal', 'Modal Analysis', 'Modal', 'Structure', 'Natural frequencies and mode shapes from the stiffness and the mass of the elements.',
  [P('Model', 'model', 'Structural model', { nick: 'M' }), int('Modes', 'Number of modes', 6, { nick: 'n' }), bool('Consistent', 'Consistent mass matrix (off = lumped)', true, { nick: 'C' })], resOut([P('Frequencies', 'number', 'Natural frequencies in Hz, lowest first', { list: true, u: 'freq', nick: 'f' }), P('Periods', 'number', 'Periods in seconds', { list: true, nick: 'T' })]),
  async ([m, n, cons], ctx) => { const r = await analyze(m, { kind: 'modal', modes: Math.max(1, n), consistentMass: cons }, ctx); return [r, r.modes.map(x => x.value), r.modes.map(x => 1 / x.value), statsInfo(r)]; }, { example: 'Tower -> Modal Analysis -> first period' });
C('fe.nonlinear', 'Nonlinear Analysis', 'NL', 'Structure', 'Large-displacement analysis (Newton–Raphson with load steps, or arc-length to pass limit points). Cables and trusses use an exact large-strain bar; frame members use a co-rotational formulation (large rotations, small strains), and those in compression are divided into shorter elements automatically; shells and springs stay geometrically linear. A load step that does not converge is repeated in smaller steps; if the full load cannot be reached, the component shows an error and its results are marked as partial. Give a monitored point to get the load–displacement path at that node.',
  [P('Model', 'model', 'Structural model', { nick: 'M' }), txt('Load Set', 'Load case or combination (empty = all combinations, or all cases)', '', { opt: true, nick: 'LC' }), int('Steps', 'Number of load steps', 5, { nick: 'n' }), bool('Arc Length', 'Follow the path with the arc-length method (for snap-through)', false, { nick: 'Arc' }), pt('Monitor', 'Optional node whose displacement is recorded at every step', null, { opt: true, nick: 'Mon' }), txt('Direction', 'Which displacement to record: ux, uy, uz, rx, ry or rz', 'uz', { nick: 'Dir' })],
  [...resOut([num('Max Displacement', 'Largest nodal displacement', undefined, { u: 'dim', nick: 'd' }), P('Path', 'text', 'Load factor and displacement norm at each step (and the monitored displacement)', { list: true, nick: 'P' })]), P('Factors', 'number', 'Load factor at each step', { list: true, nick: 'λ' }), P('Displacements', 'number', 'Monitored displacement at each step (length units, or radians for a rotation)', { list: true, nick: 'u' })],
  async ([m, set, n, arc, mon, dir], ctx) => {
    const u = U(ctx), d = ['ux', 'uy', 'uz', 'rx', 'ry', 'rz'].indexOf(String(dir || 'uz').trim().toLowerCase());
    if (mon && d < 0) throw new Error('Direction must be one of ux, uy, uz, rx, ry, rz');
    const monitor = mon ? { node: post.nearestNode(m as fm.FEModel, toSI(mon, u)), dof: d } : undefined;
    const r = await analyze(m, { kind: 'nonlinear', loadSet: set || undefined, steps: Math.max(1, n), arcLength: arc, monitor }, ctx), path = r.path ?? [];
    const md = (x: number) => (d < 3 ? x / u.dim.f : x);
    return [r, maxDisp(r, U(ctx)), path.map(p => `${p[0].toFixed(4)}, ${p[1].toExponential(4)}${monitor ? `, ${md(p[2]).toPrecision(6)}` : ''}`), statsInfo(r), path.map(p => p[0]), monitor ? path.map(p => md(p[2])) : []];
  }, { example: 'Cable net -> Nonlinear Analysis' });
C('fe.pushover', 'Pushover Analysis', 'Push', 'Structure', 'Nonlinear static (pushover) analysis with the plastic hinges of the Plastic Hinges component, by the event-to-event method: the gravity load set first, then a lateral pattern increased under displacement control at a node until the target displacement, a mechanism, or the stiffness limit. Pattern: uniform (proportional to mass), triangular (mass × height above the base), mode (the mode with the largest effective mass in the direction), or the name of a load case or combination. Nonlinear static analysis for teaching and early design, not an ASCE 41 evaluation.',
  [P('Model', 'model', 'Structural model with plastic hinges', { nick: 'M' }), txt('Gravity', 'Load case or combination applied first (empty = none)', '', { opt: true, nick: 'G' }), txt('Pattern', 'uniform, triangular, mode, or a load case or combination name', 'uniform', { nick: 'Pat' }), txt('Direction', 'Push direction: x, y or z, with an optional sign (-x)', 'x', { nick: 'Dir' }), pt('Control', 'Node whose displacement is controlled (usually the roof)', null, { nick: 'C' }), num('Target', 'Displacement of the control node at which to stop', 500, { u: 'dim', nick: 'δ' }), num('Min Stiffness', 'Stop when the tangent stiffness falls to this fraction of the initial (0 = at zero; negative values follow a descending branch)', 0, { nick: 'k' }), bool('P-Delta', 'Include the geometric stiffness of the gravity axial forces during the push', false, { nick: 'PΔ' }), int('Max Steps', 'Largest number of steps', 200, { nick: 'n' })],
  [...resOut([P('Base Shear', 'number', 'Base shear (total pattern load) at each step', { list: true, u: 'force', nick: 'V' }), P('Displacement', 'number', 'Control displacement at each step', { list: true, u: 'dim', nick: 'δ' }), txt('Stop', 'Why the analysis stopped', undefined, { nick: 'S' })])],
  async ([m, g, pat, dir, c, tgt, kmin, pd, n], ctx) => {
    const u = U(ctx);
    if (!c) throw new Error('Connect the control point (the node whose displacement is pushed, usually at the roof)');
    const control = post.nearestNode(m as fm.FEModel, toSI(c, u));
    const r = await analyze(m, { kind: 'pushover', gravity: String(g ?? '').trim() || undefined, pattern: String(pat || 'uniform'), direction: String(dir || 'x'), control, target: tgt * u.dim.f, minStiffness: kmin, pDelta: !!pd, maxSteps: Math.max(1, n) }, ctx);
    const st = r.pushover!.steps;
    return [r, st.map(x => x.baseShear / u.force.f), st.map(x => x.disp / u.dim.f), r.pushover!.stop, statsInfo(r)];
  }, { example: 'Frame with Plastic Hinges -> Assemble Model -> Pushover Analysis -> Capacity Curve' });
const csvRows = (lines: string[]): number[][] => lines.flatMap(l => String(l).split(/\r?\n/)).map(l => l.trim()).filter(l => l && !/^[#a-z]/i.test(l)).map(l => l.split(/[\s,;]+/).map(Number));
C('fe.spectrum', 'Response Spectrum', 'RSA', 'Structure', 'Modal response spectrum analysis: the modes of the structure (element masses and point masses), each with its spectral acceleration, combined by CQC or SRSS. The built-in spectrum is the two-period design spectrum of ASCE 7-16 (Section 11.4.6) from SDS, SD1 and TL. ASCE 7-22 asks for the multi-period spectrum in modal analysis: give it, or any other spectrum, as a table of period [s] and Sa [g], one pair per line. Results are envelopes of absolute values. Not a code-compliant seismic design check.',
  [P('Model', 'model', 'Structural model with mass', { nick: 'M' }), num('SDS', 'Design spectral acceleration at short periods [g]', 1, { nick: 'SDS' }), num('SD1', 'Design spectral acceleration at 1 s [g]', 0.6, { nick: 'SD1' }), num('TL', 'Long-period transition period [s]', 8, { nick: 'TL' }), txt('Spectrum', 'Optional table: period [s] and Sa [g] per line (replaces the ASCE 7-16 spectrum)', '', { opt: true, list: true, nick: 'Sa' }), txt('Direction', 'Direction of the ground motion: x, y or z', 'x', { nick: 'Dir' }), int('Modes', 'Number of modes', 12, { nick: 'n' }), txt('Combination', 'CQC or SRSS', 'CQC', { nick: 'C' }), num('Damping', 'Damping ratio for CQC', 0.05, { nick: 'ζ' }), num('Scale', 'Factor on Sa (for example Ie/R)', 1, { nick: 'f' }), bool('Consistent', 'Consistent mass (off = lumped)', true, { nick: 'Con' })],
  [...resOut([num('Base Shear', 'Combined base shear', undefined, { u: 'force', nick: 'V' }), P('Periods', 'number', 'Period of each mode [s]', { list: true, nick: 'T' }), P('Mass Shares', 'number', 'Effective mass of each mode as a share of the total', { list: true, nick: 'Σm' }), P('Table', 'any', 'Modal participation as a table (connect a Panel)', { nick: 'Tab' })])],
  async ([m, sds, sd1, tl, tab, dir, n, comb, z, f, con], ctx) => {
    const u = U(ctx), table = csvRows((tab ?? []) as string[]);
    const r = await analyze(m, { kind: 'spectrum', SDS: sds, SD1: sd1, TL: tl, table: table.length ? table : undefined, direction: String(dir || 'x'), modes: Math.max(1, n), combination: String(comb).toUpperCase() === 'SRSS' ? 'SRSS' : 'CQC', damping: z, scale: f, consistentMass: !!con }, ctx);
    const rows = resultTable(r, 0, 7, u), sp = r.spectrum!;
    const t = { k: 'table', title: `Modal participation, ${sp.combination}, direction ${sp.direction}`, head: rows[0].map(String), rows: rows.slice(1).map(x => x.map(String)), foot: 'Not a code-compliant seismic design check.', summary: `${sp.modes.length} modes` };
    return [r, sp.baseShear / u.force.f, sp.modes.map(x => x.T), sp.modes.map(x => x.ratio), t, statsInfo(r)];
  }, { example: 'Building frame with masses -> Response Spectrum -> Result View' });
C('fe.history', 'Time History', 'THA', 'Structure', 'Linear time history analysis by Newmark\'s average acceleration method with Rayleigh damping. Input "ground": the record is a ground acceleration in g in the given direction; otherwise the name of a load case or combination, scaled by the record. The record is a table of time [s] and value, one pair per line. The analysis starts at rest in static equilibrium with the record\'s first value. Not a code-compliant seismic design check.',
  [P('Model', 'model', 'Structural model with mass', { nick: 'M' }), txt('Record', 'Time [s] and value per line', '0, 0\n1, 0', { list: true, nick: 'R' }), txt('Input', '"ground" (acceleration in g) or a load case or combination name', 'ground', { nick: 'In' }), txt('Direction', 'Direction of the ground motion: x, y or z', 'x', { nick: 'Dir' }), num('Time Step', 'Integration time step [s] (0 = the spacing of the record)', 0, { nick: 'Δt' }), num('Duration', 'Length of the analysis [s] (0 = the record)', 0, { nick: 'T' }), num('Damping', 'Damping ratio', 0.05, { nick: 'ζ' }), num('Period A', 'First period with that damping [s] (0 = the mode that responds most to the input)', 0, { nick: 'Ta' }), num('Period B', 'Second period with that damping [s] (0 = the mode that responds next most)', 0, { nick: 'Tb' }), pt('Monitor', 'Node whose displacement is recorded', null, { opt: true, nick: 'Mon' }), txt('Monitor Direction', 'ux, uy, uz, rx, ry or rz', 'ux', { nick: 'MD' }), int('Frames', 'Number of snapshots kept for the view', 100, { nick: 'F' }), bool('Consistent', 'Consistent mass (off = lumped)', true, { nick: 'Con' })],
  [...resOut([P('Time', 'number', 'Time of each step [s]', { list: true, nick: 't' }), P('Displacement', 'number', 'Monitored displacement at each step (length units, or radians for a rotation)', { list: true, nick: 'u' }), P('Base Shear', 'number', 'Base shear (elastic forces) at each step', { list: true, u: 'force', nick: 'V' }), num('Peak', 'Largest monitored displacement (with sign)', undefined, { nick: 'max' })])],
  async ([m, rec, inp, dir, dt, dur, z, ta, tb, mon, md, fr, con], ctx) => {
    const u = U(ctx), record = csvRows((rec ?? []) as string[]), dof = ['ux', 'uy', 'uz', 'rx', 'ry', 'rz'].indexOf(String(md || 'ux').trim().toLowerCase());
    if (mon && dof < 0) throw new Error('Monitor Direction must be one of ux, uy, uz, rx, ry, rz');
    const monitor = mon ? { node: post.nearestNode(m as fm.FEModel, toSI(mon, u)), dof } : undefined;
    const r = await analyze(m, { kind: 'history', record, input: String(inp || 'ground'), direction: String(dir || 'x'), dt, duration: dur, damping: z, periodA: ta, periodB: tb, monitor, frames: Math.max(2, fr), consistentMass: !!con }, ctx);
    const h = r.history!, sc = (x: number) => (dof < 3 ? x / u.dim.f : x);
    return [r, h.t, h.monitor.map(sc), h.baseShear.map(x => x / u.force.f), sc(h.peak.value), statsInfo(r)];
  }, { example: 'Frame with masses -> Time History (ground record) -> Plot' });
C('fe.sizing', 'Section Sizing', 'Size', 'Structure', 'Picks, for each group of members with the same ID, the lightest section from a list that keeps the simplified stress utilization under the target, repeating the analysis until the choice settles. A sizing aid, not a design-code check.',
  [P('Model', 'model', 'Structural model', { nick: 'M' }), P('Sections', 'section', 'Candidate sections', { list: true, nick: 'S' }), num('Target', 'Largest allowed utilization', 1, { nick: 'U' }), int('Passes', 'Largest number of analysis passes', 10, { nick: 'n' })],
  [P('Model', 'model', 'Model with the chosen sections', { nick: 'M' }), P('Result', 'result', 'Linear static result of the sized model', { nick: 'R' }), num('Mass', 'Structural mass', undefined, { u: 'mass', nick: 'm' }), num('Utilization', 'Largest utilization', undefined, { nick: 'U' }), txt('Log', 'What happened in each pass', undefined, { list: true, nick: 'i' })],
  async ([m, s, t, n], ctx) => { const r = await runJob({ type: 'sizing', model: m, sections: s, target: t, maxIter: Math.max(1, n) }, ctx.cancelled) as SizingResult; return [r.model, r.result, r.mass / U(ctx).mass.f, r.maxUtil, r.log]; }, { example: 'Truss + list of tubes -> Section Sizing -> Mass' });

C('fe.influence', 'Influence Line', 'IL', 'Structure', 'How one response changes while a load of 1 moves along the structure: the moment, shear or axial force at a point of a member, a support reaction, or a deflection. Drawn on the component and in the 3D view, where values above the path are positive. Signs are those of the member diagrams. The section is just after the point, in the direction of travel. On truss members the load is shared by the two joints of the bar. The structure is linear, and the loads of the model are not used.',
  [P('Model', 'model', 'Structural model (its loads are not used)', { nick: 'M' }), txt('Response', 'moment, shear, axial, reaction or deflection, or an exact name: N, Vy, Vz, T, My, Mz; reaction x, y, z, mx, my, mz; ux, uy, uz, rx, ry, rz', 'moment', { nick: 'R' }), pt('Point', 'Where the response is read: a point on a member, or a support for a reaction', null, { nick: 'P' }), P('Path', 'text', 'IDs of the members the load moves along (empty = all line elements, which must then form one line)', { list: true, opt: true, nick: 'Id' }), vec('Direction', 'Direction of the moving load', v(0, 0, -1), { nick: 'D' }), int('Positions', 'Number of load positions along the path', 100, { nick: 'n' }), num('Scale', 'Height of the largest ordinate in the 3D view (0 = automatic)', 0, { u: 'len', nick: 'h' })],
  [num('Position', 'Distance of the load along the path', undefined, { u: 'len', nick: 's' }), P('Value', 'number', 'Response to a load of 1 at each position: moments per unit force (a length), forces per unit force, or displacement per unit force', { list: true, nick: 'y' }), P('Curve', 'curve', 'The influence line drawn on the structure', { nick: 'C' }), num('Max', 'Largest value', undefined, { nick: 'max' }), num('Max At', 'Load position of the largest value', undefined, { u: 'len', nick: 's+' }), num('Min', 'Smallest value', undefined, { nick: 'min' }), num('Min At', 'Load position of the smallest value', undefined, { u: 'len', nick: 's−' }), num('Positive Area', 'Area above zero: multiply by a uniform load to get its largest effect', undefined, { nick: 'A+' }), num('Negative Area', 'Area below zero: multiply by a uniform load to get its smallest effect', undefined, { nick: 'A−' }), P('Table', 'any', 'Positions and values as a table (connect a Panel)', { nick: 'T' }), txt('Info', 'What was computed', undefined, { list: true, nick: 'i' })].map((p, i) => (i === 0 ? { ...p, access: 'list' as const } : p)),
  async ([m, resp, p, path, dir, n, h], ctx) => {
    if (!p) throw new Error('Connect the point where the response is read (a point on a member, or a support for a reaction)');
    const u = U(ctx), r = await runJob({ type: 'influence', model: m, options: { response: resp, at: toSI(p, u), ids: (path ?? []).map(String), dir, positions: n } }, ctx.cancelled) as InfluenceResult;
    r.messages.forEach(x => ctx.warn(x));
    const { factor, unit: ul } = influenceUnit(r, u), y = r.value.map(x => x * factor), s = r.s.map(x => x / u.len.f), hi = Math.max(...y), lo = Math.min(...y), iHi = y.indexOf(hi), iLo = y.indexOf(lo), A = influenceAreas(s, y);
    // Drawn from the path against the direction of the load, so that a positive ordinate is above the path for a downward load.
    const peak = Math.max(Math.abs(hi), Math.abs(lo)), up = mul(dir, -1 / len(dir)), k = peak > 0 ? (h > 0 ? h : 0.12 * r.length / u.len.f) / peak : 0, base = r.pts.map(q => fromSI(q, u));
    const top = base.map((q, i) => add(q, mul(up, k * y[i]))), curve = cv.polyline([base[0], ...top, base[base.length - 1]]);
    const g = (x: number) => String(parseFloat(x.toPrecision(5))), at = fromSI(r.at, u), title = `Influence line of ${INFLUENCE_NAMES[r.name] ?? r.name} at (${g(at.x)}, ${g(at.y)}, ${g(at.z)}) ${u.len.label}`;
    influenceBands.set(curve, { base, top, y, at, up, text: `${title}: ${g(lo)} to ${g(hi)}${ul ? ` ${ul}` : ''} (blue +, red −)` });
    const step = Math.max(1, Math.ceil(s.length / 60)), keep = s.map((_, i) => i).filter(i => i % step === 0 || i === s.length - 1 || i === iHi || i === iLo || (i > 0 && s[i] === s[i - 1]) || s[i] === s[i + 1]);
    const table = { k: 'table', title, head: [`Load position [${u.len.label}]`, `Value${ul ? ` [${ul}]` : ''}`], rows: keep.map(i => [g(s[i]), g(y[i])]), foot: `Response to a load of 1 ${u.force.label}. Areas: +${g(A.positive)}, ${g(A.negative)}.`, summary: title };
    return [s, y, curve, hi, s[iHi], lo, s[iLo], A.positive, A.negative, table, [`${title}${ul ? `, in ${ul}` : ''}`, `Path of ${g(r.length / u.len.f)} ${u.len.label}, ${s.length} positions`, `Largest ${g(hi)} with the load at ${g(s[iHi])} ${u.len.label}; smallest ${g(lo)} at ${g(s[iLo])} ${u.len.label}`]];
  }, { widget: 'chart', width: 260, example: 'Assemble Model -> Influence Line with Response "moment" and Point at midspan' });
const INFLUENCE_NAMES: Record<string, string> = { N: 'the axial force N', Vy: 'the shear force Vy', Vz: 'the shear force Vz', T: 'the torque T', My: 'the bending moment My', Mz: 'the bending moment Mz', Rx: 'the reaction Rx', Ry: 'the reaction Ry', Rz: 'the reaction Rz', Mx: 'the support moment Mx', ux: 'the displacement ux', uy: 'the displacement uy', uz: 'the displacement uz', rx: 'the rotation rx', ry: 'the rotation ry', rz: 'the rotation rz' };
/** From the response to 1 N (SI) to the response to one unit of force in the project's units, with the label of the result. */
function influenceUnit(r: InfluenceResult, u: UnitSystem): { factor: number; unit: string } {
  const { kind, k } = r.response, F = u.force.f;
  if (kind === 'displacement') return k < 3 ? { factor: F / u.dim.f, unit: `${u.dim.label}/${u.force.label}` } : { factor: F, unit: `rad/${u.force.label}` };
  return k < 3 ? { factor: 1, unit: '' } : { factor: F / u.moment.f, unit: `${u.moment.label}/${u.force.label}` };
}

// ======================================================================= Results
const resIn = () => P('Result', 'result', 'Analysis result', { nick: 'R' });
const caseIn = () => txt('Case', 'Load case or combination name (empty = first)', '', { opt: true, nick: 'LC' });
export { analyze, statsInfo };
export const VIEW_DEFAULTS = { caseIndex: 0, scale: -1, deformed: true, undeformed: true, diagram: 'none', contour: 'none', layer: 'top', reactions: true, loads: true, supports: true, utilization: false, mode: 0, animate: false, values: true, sections: true, localAxes: false, principal: false, nodes: false };
C('fe.view', 'Result View', 'View', 'Structure', 'Shows a result in the 3D view: deformed shape, member diagrams, contours of shells and solids, reactions and utilization. The result of a staged construction shows one moment at a time, and Animate plays them in order. Choose what to show in the inspector.',
  [resIn()], [P('View', 'geometry', 'The display object', { nick: 'V' })], ([r], ctx) => [{ k: 'feview', result: r, opts: { ...VIEW_DEFAULTS, ...ctx.node.state }, summary: `View of ${r.summary}` }], { state: { ...VIEW_DEFAULTS }, example: 'Linear Static -> Result View, then pick "My" diagrams in the inspector' });
C('fe.capacity', 'Capacity Curve', 'Cap', 'Structure', 'The capacity curve of a pushover result (base shear against control displacement), drawn on the component, with the steps as a table for a Panel and as CSV text, and the hinges in the order they formed.',
  [P('Result', 'result', 'Pushover result', { nick: 'R' })],
  [P('Displacement', 'number', 'Control displacement at each step', { list: true, u: 'dim', nick: 'δ' }), P('Base Shear', 'number', 'Base shear at each step', { list: true, u: 'force', nick: 'V' }), P('Table', 'any', 'Steps as a table (connect a Panel)', { nick: 'T' }), txt('CSV', 'Steps as CSV text (first row is the header)', undefined, { list: true, nick: 'csv' }), num('Peak', 'Largest base shear', undefined, { u: 'force', nick: 'Vmax' }), txt('Hinges', 'Hinges in the order they formed', undefined, { list: true, nick: 'H' })],
  ([r], ctx) => {
    const res = r as FEResult, u = U(ctx);
    if (res.kind !== 'pushover' || !res.pushover) throw new Error('Connect the result of a Pushover Analysis');
    const rows = resultTable(res, 0, 5, u), hrows = resultTable(res, 0, 6, u), st = res.pushover.steps;
    const table = { k: 'table', title: `Capacity curve: ${res.pushover.stop}`, head: rows[0].map(String), rows: rows.slice(1).map(x => x.map(String)), foot: 'Nonlinear static analysis for teaching and early design, not an ASCE 41 evaluation.', summary: `Capacity curve, ${st.length} steps` };
    return [st.map(x => x.disp / u.dim.f), st.map(x => x.baseShear / u.force.f), table, rows.map(x => x.join(', ')), Math.max(...st.map(x => x.baseShear)) / u.force.f, hrows.slice(1).map(x => `${x[0]}: element ${x[1]} ${x[2]} (${x[3]}), step ${x[4]}`)];
  }, { widget: 'chart', width: 260, example: 'Pushover Analysis -> Capacity Curve -> Panel' });
C('fe.res.disp', 'Nodal Displacements', 'Disp', 'Structure', 'Displacements and rotations of all nodes for one load case.', [resIn(), caseIn()],
  [P('Nodes', 'point', 'Node positions', { list: true, nick: 'P' }), P('Translations', 'vector', 'Displacement vectors', { list: true, u: 'dim', nick: 'U' }), P('Rotations', 'vector', 'Rotation vectors in radians', { list: true, nick: 'R' }), num('Max', 'Largest displacement', undefined, { u: 'dim' })],
  ([r, c], ctx) => { const u = U(ctx), cr = (r as FEResult).cases[post.caseIndex(r, c)]; if (!cr) throw new Error('This result has no load cases (modal results only contain modes)'); const n = fm.nodeCount(r.model), P0: V3[] = [], T: V3[] = [], R: V3[] = []; for (let i = 0; i < n; i++) { P0.push(fromSI(fm.nodeXYZ(r.model, i), u)); T.push(v(cr.u[6 * i] / u.dim.f, cr.u[6 * i + 1] / u.dim.f, cr.u[6 * i + 2] / u.dim.f)); R.push(v(cr.u[6 * i + 3], cr.u[6 * i + 4], cr.u[6 * i + 5])); } return [P0, T, R, post.maxDisplacement(cr).value / u.dim.f]; }, { noPreview: true, example: 'Max output -> optimizer fitness' });
C('fe.res.at', 'Displacement At Point', 'DispPt', 'Structure', 'Displacement of the node nearest to a point.', [resIn(), pt('Point', 'Where to read the displacement', null, { nick: 'P' }), caseIn()], [P('Translation', 'vector', 'Displacement vector', { u: 'dim', nick: 'U' }), P('Rotation', 'vector', 'Rotation vector in radians', { nick: 'R' }), num('Magnitude', 'Size of the displacement', undefined, { u: 'dim', nick: 'd' })],
  ([r, p, c], ctx) => { const u = U(ctx), cr = (r as FEResult).cases[post.caseIndex(r, c)], n = post.nearestNode(r.model, toSI(p, u)), d = post.nodeDisp(cr, n); return [v(d[0] / u.dim.f, d[1] / u.dim.f, d[2] / u.dim.f), v(d[3], d[4], d[5]), Math.hypot(d[0], d[1], d[2]) / u.dim.f]; }, { noPreview: true, example: 'Midspan deflection of a bridge' });
C('fe.res.react', 'Reactions', 'React', 'Structure', 'Support reactions for one load case, with the equilibrium check (sum of reactions against sum of applied loads).', [resIn(), caseIn()],
  [P('Points', 'point', 'Support positions', { list: true, nick: 'P' }), P('Forces', 'vector', 'Reaction forces', { list: true, u: 'force', nick: 'F' }), P('Moments', 'vector', 'Reaction moments', { list: true, u: 'moment', nick: 'M' }), P('Sum', 'vector', 'Sum of the reaction forces', { u: 'force', nick: 'ΣF' }), P('Applied', 'vector', 'Sum of the applied loads', { u: 'force', nick: 'ΣP' }), num('Error', 'Equilibrium error relative to the total load', undefined, { nick: 'err' })],
  ([r, c], ctx) => { const u = U(ctx), cr = (r as FEResult).cases[post.caseIndex(r, c)], Pp: V3[] = [], F: V3[] = [], M: V3[] = []; for (const s of (r as FEResult).model.supports) { const q = post.nodeReaction(cr, s.node); Pp.push(fromSI(fm.nodeXYZ(r.model, s.node), u)); F.push(v(q[0] / u.force.f, q[1] / u.force.f, q[2] / u.force.f)); M.push(v(q[3] / u.moment.f, q[4] / u.moment.f, q[5] / u.moment.f)); } const e = cr.equilibrium; return [Pp, F, M, v(e.reactions[0] / u.force.f, e.reactions[1] / u.force.f, e.reactions[2] / u.force.f), v(e.applied[0] / u.force.f, e.applied[1] / u.force.f, e.applied[2] / u.force.f), e.relError]; }, { noPreview: true });
C('fe.res.forces', 'Member Forces', 'MForces', 'Structure', 'Internal forces along every line element at equally spaced stations: one branch per element. N is positive in tension; My is positive for sagging (tension on the -z side).', [resIn(), caseIn(), int('Stations', 'Number of intervals along each element', 4, { nick: 'n' })],
  [P('N', 'number', 'Axial force', { tree: true, u: 'force' }), P('Vy', 'number', 'Shear force along local y', { tree: true, u: 'force' }), P('Vz', 'number', 'Shear force along local z', { tree: true, u: 'force' }), P('T', 'number', 'Torque', { tree: true, u: 'moment' }), P('My', 'number', 'Bending moment about local y', { tree: true, u: 'moment' }), P('Mz', 'number', 'Bending moment about local z', { tree: true, u: 'moment' }), P('IDs', 'text', 'Element IDs', { tree: true, nick: 'Id' })], null,
  { noPreview: true, solveTrees: ([rt, ct, nt], ctx) => { const r = rt.first() as FEResult, u = U(ctx), cr = r.cases[post.caseIndex(r, ct.first() as string)], n = Math.max(1, Number(nt.first() ?? 4)); const outs = Array.from({ length: 7 }, () => new DataTree<any>()); const f = [u.force.f, u.force.f, u.force.f, u.moment.f, u.moment.f, u.moment.f]; r.model.beams.forEach((b, e) => { const st = post.memberStations(r.model, cr, e, n); for (let k = 0; k < 6; k++) outs[k].add([e], st.f.map(x => x[k] / f[k])); outs[6].add([e], [b.id]); }); return outs; }, example: 'Member Forces -> Bounds -> largest moment' });
C('fe.res.envelope', 'Force Envelope', 'Env', 'Structure', 'The smallest and largest value of one internal force in every line element, over all load combinations (or over all load cases when the model has no combinations). Force: N, Vy, Vz, T, My or Mz.', [resIn(), txt('Force', 'Which force: N, Vy, Vz, T, My or Mz', 'My', { nick: 'F' })],
  [P('Min', 'number', 'Smallest value in each element', { list: true }), P('Max', 'number', 'Largest value in each element', { list: true }), num('Lowest', 'Smallest value in the model', undefined, { nick: 'lo' }), num('Highest', 'Largest value in the model', undefined, { nick: 'hi' }), P('IDs', 'text', 'Element IDs', { list: true, nick: 'Id' })],
  ([r, f], ctx) => { const res = r as FEResult, k = ['N', 'Vy', 'Vz', 'T', 'My', 'Mz'].indexOf(String(f)); if (k < 0) throw new Error('Force must be one of N, Vy, Vz, T, My, Mz'); if (!res.cases.length) throw new Error('This result has no load cases'); const u = U(ctx), fac = k < 3 ? u.force.f : u.moment.f, cases = res.model.combos.length && res.cases.length > res.model.combos.length ? res.cases.slice(res.model.cases.length) : res.cases; const env = res.model.beams.map((_, e) => post.memberEnvelope(res.model, cases, e)); const mn = env.map(x => x.min[k] / fac), mx = env.map(x => x.max[k] / fac); return [mn, mx, Math.min(...mn), Math.max(...mx), res.model.beams.map(b => b.id)]; }, { noPreview: true, example: 'Envelope of My over all combinations for member design' });
C('fe.res.axial', 'Axial Forces', 'Axial', 'Structure', 'One axial force per line element (average of both ends), tension positive. Handy for trusses.', [resIn(), caseIn()], [P('N', 'number', 'Axial forces', { list: true, u: 'force' }), P('Lines', 'curve', 'Element axes, in the same order', { list: true, nick: 'L' }), P('IDs', 'text', 'Element IDs', { list: true, nick: 'Id' })],
  ([r, c], ctx) => { const u = U(ctx), cr = (r as FEResult).cases[post.caseIndex(r, c)], m = (r as FEResult).model; return [m.beams.map((_, e) => (cr.beamQ[12 * e + 6] - cr.beamQ[12 * e]) / 2 / u.force.f), m.beams.map(b => cv.line(fromSI(fm.nodeXYZ(m, b.n[0]), u), fromSI(fm.nodeXYZ(m, b.n[1]), u))), m.beams.map(b => b.id)]; }, { noPreview: true, example: 'Color truss members by tension and compression' });
C('fe.res.util', 'Utilization', 'Util', 'Structure', 'Simplified elastic stress utilization of line elements: (|N|/A + |My|/Wy + |Mz|/Wz) / strength, the worst station of each element. It ignores buckling, shear and all code factors and is not a design-code check.', [resIn(), caseIn()],
  [P('Utilization', 'number', 'Utilization of each element (1 = at the strength)', { list: true, nick: 'U' }), num('Max', 'Largest utilization'), P('Stress', 'number', 'Largest normal stress in each element', { list: true, u: 'stress', nick: 'σ' }), num('Mass', 'Structural mass', undefined, { u: 'mass', nick: 'm' })],
  ([r, c], ctx) => { const u = U(ctx), res = r as FEResult; const list = c ? [res.cases[post.caseIndex(res, c)]] : res.cases; if (!list.length) throw new Error('This result has no load cases'); const ut = res.model.beams.map((_, e) => { let best = { util: 0, sigma: 0, N: 0 }; for (const cr of list) { const x = post.memberUtilization(res.model, cr, e); if (x.util > best.util) best = x; } return best; }); return [ut.map(x => x.util), Math.max(0, ...ut.map(x => x.util)), ut.map(x => x.sigma / u.stress.f), post.modelMass(res.model) / u.mass.f]; }, { noPreview: true, example: 'Max utilization as a constraint in optimization' });
C('fe.res.shell', 'Shell Results', 'ShRes', 'Structure', 'One value per shell element at its center. Quantity: vonMises, s1, s2 (surface stresses), N1, N2, Nx, Ny, Nxy (membrane forces), M1, M2, Mx, My, Mxy (moments), Qx, Qy (shears), disp. Layer: top, mid or bottom.', [resIn(), caseIn(), txt('Quantity', 'What to read', 'vonMises', { nick: 'Q' }), txt('Layer', 'top, mid or bottom', 'top', { nick: 'L' })],
  [P('Values', 'number', 'Value in each shell element', { list: true, nick: 'V' }), P('Centers', 'point', 'Element centers', { list: true, nick: 'P' }), num('Max', 'Largest value'), num('Min', 'Smallest value')],
  ([r, c, q, layer], ctx) => { const u = U(ctx), res = r as FEResult, cr = res.cases[post.caseIndex(res, c)]; const stress = ['vonMises', 's1', 's2'].includes(q), force = /^N|^Q/.test(q), mom = /^M/.test(q); const f = stress ? u.stress.f : force ? u.forcePerLen.f : mom ? u.momentPerLen.f : u.dim.f; if (!res.model.shells.length) throw new Error('The model has no shell elements'); const vals = res.model.shells.map((_, s) => post.shellElementValue(res.model, cr, s, q, layer) / f); const cen = res.model.shells.map(s => { let o = v(); for (const n of s.n) o = add(o, fm.nodeXYZ(res.model, n)); return fromSI(mul(o, 1 / s.n.length), u); }); return [vals, cen, Math.max(...vals), Math.min(...vals)]; }, { noPreview: true });
C('fe.res.deformed', 'Deformed Geometry', 'Deform', 'Structure', 'The deformed structure as geometry (member curves and shell mesh) for use further down the graph.', [resIn(), caseIn(), num('Scale', 'Displacement magnification', 1, { nick: 's' })], [P('Curves', 'curve', 'Deformed member axes', { list: true, nick: 'C' }), P('Mesh', 'mesh', 'Deformed shell mesh', { nick: 'M' })],
  ([r, c, s], ctx) => { const u = U(ctx), res = r as FEResult, cr = res.cases[post.caseIndex(res, c)], m = res.model; const curves = m.beams.map((_, e) => cv.polyline(Array.from({ length: 9 }, (_, i) => fromSI(post.memberDeflected(m, cr, e, i / 8, s), u)))); let mesh: ms.Mesh | null = null; if (m.shells.length) { const pts = Array.from({ length: fm.nodeCount(m) }, (_, i) => fromSI(add(fm.nodeXYZ(m, i), v(s * cr.u[6 * i], s * cr.u[6 * i + 1], s * cr.u[6 * i + 2])), u)); mesh = ms.meshFromPointsFaces(pts, m.shells.map(sh => sh.n)); } return [curves, mesh]; });
C('fe.res.modes', 'Modes', 'Modes', 'Structure', 'The values (frequencies in Hz or buckling load factors) and labels of the modes in a modal or buckling result.', [resIn()], [P('Values', 'number', 'Frequency or load factor of each mode', { list: true, nick: 'V' }), P('Labels', 'text', 'Description of each mode', { list: true, nick: 'L' })], ([r]) => [(r as FEResult).modes.map(m => m.value), (r as FEResult).modes.map(m => m.label)], { noPreview: true });
C('fe.res.table', 'Result Table', 'Table', 'Structure', 'A table of results as CSV text (first row is the header). Table: 0 nodal displacements, 1 reactions, 2 member end forces, 3 shell stress resultants, 4 spring and link forces (in their own axes, tension positive), 5 pushover steps, 6 pushover hinges, 7 response spectrum modes, 8 time history, 20 solid stresses (element means, global axes), 21 construction stages. Connect it to a Panel, or use the result tables in the inspector.', [resIn(), caseIn(), int('Table', '0 displacements, 1 reactions, 2 member forces, 3 shells, 4 springs, 5 pushover steps, 6 hinges, 7 spectrum modes, 8 time history, 20 solids, 21 stages', 0, { nick: 'T' })], [P('Rows', 'text', 'CSV rows', { list: true, nick: 'R' })],
  ([r, c, t], ctx) => [resultTable(r, post.caseIndex(r, c), t, U(ctx)).map(row => row.join(', '))], { noPreview: true });
/** Result tables shared by the Result Table component, the inspector and CSV export. */
export function resultTable(r: FEResult, ci: number, table: number, u: UnitSystem): (string | number)[][] {
  const cr = r.cases[ci], m = r.model, g = (x: number) => parseFloat(x.toPrecision(6));
  if (!cr) return [['Mode', r.kind === 'modal' ? 'Frequency [Hz]' : 'Load factor'], ...r.modes.map((md, i) => [i + 1, g(md.value)])];
  if (table === 1) return [['Node', `X [${u.len.label}]`, `Y [${u.len.label}]`, `Z [${u.len.label}]`, `Fx [${u.force.label}]`, `Fy [${u.force.label}]`, `Fz [${u.force.label}]`, `Mx [${u.moment.label}]`, `My [${u.moment.label}]`, `Mz [${u.moment.label}]`],
    ...m.supports.map(s => { const p = fm.nodeXYZ(m, s.node), q = post.nodeReaction(cr, s.node); return [s.node + 1, g(p.x / u.len.f), g(p.y / u.len.f), g(p.z / u.len.f), ...q.slice(0, 3).map(x => g(x / u.force.f)), ...q.slice(3).map(x => g(x / u.moment.f))]; })];
  if (table === 2) return [['Element', 'ID', 'End', `N [${u.force.label}]`, `Vy [${u.force.label}]`, `Vz [${u.force.label}]`, `T [${u.moment.label}]`, `My [${u.moment.label}]`, `Mz [${u.moment.label}]`, 'Utilization'],
    ...m.beams.flatMap((b, e) => { if (r.staged?.cases[ci].beams[e] === 0) return []; const L = post.kinOf(m, e).L, ut = post.memberUtilization(m, cr, e).util; return [0, L].map((x, k) => { const f = post.memberForces(m, cr, e, x); return [e + 1, b.id, k ? 'end' : 'start', ...f.slice(0, 3).map(q => g(q / u.force.f)), ...f.slice(3).map(q => g(q / u.moment.f)), g(ut)]; }); })];
  if (table === 5 && r.pushover) return [['Step', 'Load factor', `Base shear [${u.force.label}]`, `Displacement [${u.dim.label}]`, 'Stiffness ratio', 'Hinges formed'],
    ...r.pushover.steps.map((s, i) => [i, g(s.lambda), g(s.baseShear / u.force.f), g(s.disp / u.dim.f), g(s.stiffness), s.events.length ? s.events.map(e => e.replace(/^hinge (\d+) at /, '#$1 ')).join('; ') : ''])];
  if (table === 6 && r.pushover) return [['Order', 'Element', 'End', 'Moment', 'Step formed', `Mp [${u.moment.label}]`, `Yield moment [${u.moment.label}]`, 'P/Py', 'Plastic rotation at the last step [rad]', 'Unloaded at step'],
    ...[...r.pushover.hinges].sort((a, b) => a.order - b.order).map(h => [h.order, h.e + 1, h.end ? 'end' : 'start', h.axis ? 'Mz' : 'My', h.formed, g(h.mp / u.moment.f), g(h.mpc / u.moment.f), g(h.pRatio), g(h.rot[h.rot.length - 1] ?? 0), h.unloaded >= 0 ? h.unloaded : ''])];
  if (table === 7 && r.spectrum) return [['Mode', 'Period [s]', 'Frequency [Hz]', 'Participation factor', `Effective mass [${u.mass.label}]`, 'Mass share', 'Cumulative share', 'Sa [g]', `Base shear [${u.force.label}]`],
    ...r.spectrum.modes.map((md, i) => [i + 1, g(md.T), g(1 / md.T), g(md.gamma), g(md.mEff / u.mass.f), g(md.ratio), g(md.cumRatio), g(md.Sa), g(md.baseShear / u.force.f)]),
    [`${r.spectrum.combination}`, '', '', '', g(r.spectrum.totalMass / u.mass.f), '', '', '', g(r.spectrum.baseShear / u.force.f)]];
  if (table === 8 && r.history) return [['Time [s]', 'Monitored displacement', `Base shear [${u.force.label}]`], ...r.history.t.map((t, i) => [g(t), g(r.history!.monitor[i]), g(r.history!.baseShear[i] / u.force.f)])];
  if (table === 20) return [['Solid', 'ID', ...['σxx', 'σyy', 'σzz', 'τxy', 'τyz', 'τzx', 'σ1', 'σ2', 'σ3', 'von Mises'].map(x => `${x} [${u.stress.label}]`)],
    ...(m.solids ?? []).flatMap((k, i) => (cr.solidS && r.staged?.cases[ci].solids[i] !== 0 ? [[i + 1, k.id, ...(['sxx', 'syy', 'szz', 'sxy', 'syz', 'szx', 's1', 's2', 's3', 'vonMises'] as SolidQuantity[]).map(q => g(solidElementValue(m, cr, i, q) / u.stress.f))]] : []))];
  if (table === 21 && r.staged) return [['Case', 'Stage', 'Day', `Largest displacement [${u.dim.label}]`, `Sum of loads Z [${u.force.label}]`, `Sum of reactions Z [${u.force.label}]`],
    ...r.staged.cases.map((k, i) => { const c = r.cases[i], e = c.equilibrium; return [c.name, r.staged!.stages[k.stage].name, g(k.day), g(post.maxDisplacement(c).value / u.dim.f), g(e.applied[2] / u.force.f), g(e.reactions[2] / u.force.f)]; })];
  if (table === 4) return [['Spring', 'ID', 'Node a', 'Node b', `Fx [${u.force.label}]`, `Fy [${u.force.label}]`, `Fz [${u.force.label}]`, `Mx [${u.moment.label}]`, `My [${u.moment.label}]`, `Mz [${u.moment.label}]`],
    ...[...(m.springs ?? []), ...(m.links ?? [])].map((k, i) => { const f = cr.springF ?? new Float64Array(6 * (i + 1)); return [i + 1, k.id, k.n[0] + 1, k.n[1] + 1, ...[0, 1, 2].map(d => g(f[6 * i + d] / u.force.f)), ...[3, 4, 5].map(d => g(f[6 * i + d] / u.moment.f))]; })];
  if (table === 3) return [['Shell', 'ID', `Nx [${u.forcePerLen.label}]`, `Ny [${u.forcePerLen.label}]`, `Nxy [${u.forcePerLen.label}]`, `Mx [${u.momentPerLen.label}]`, `My [${u.momentPerLen.label}]`, `Mxy [${u.momentPerLen.label}]`, `von Mises top [${u.stress.label}]`, `von Mises bottom [${u.stress.label}]`],
    ...m.shells.map((s, i) => [i + 1, s.id, ...[0, 1, 2].map(k => g(cr.shellS[8 * i + k] / u.forcePerLen.f)), ...[3, 4, 5].map(k => g(cr.shellS[8 * i + k] / u.momentPerLen.f)), g(post.shellElementValue(m, cr, i, 'vonMises', 'top') / u.stress.f), g(post.shellElementValue(m, cr, i, 'vonMises', 'bottom') / u.stress.f)])];
  return [['Node', `X [${u.len.label}]`, `Y [${u.len.label}]`, `Z [${u.len.label}]`, `ux [${u.dim.label}]`, `uy [${u.dim.label}]`, `uz [${u.dim.label}]`, 'rx [rad]', 'ry [rad]', 'rz [rad]'],
    ...Array.from({ length: fm.nodeCount(m) }, (_, n) => { const p = fm.nodeXYZ(m, n), d = post.nodeDisp(cr, n); return [n + 1, g(p.x / u.len.f), g(p.y / u.len.f), g(p.z / u.len.f), ...d.slice(0, 3).map(x => g(x / u.dim.f)), ...d.slice(3).map(g)]; })];
}

// ======================================================================= Form-finding
const lineList = () => P('Lines', 'curve', 'Network of lines (cables, mesh edges, grid members)', { list: true, nick: 'L' });
const netOuts = [P('Lines', 'curve', 'Lines in their equilibrium position', { list: true, nick: 'L' }), P('Points', 'point', 'Node positions', { list: true, nick: 'P' }), P('Forces', 'number', 'Force in each line (tension positive, in the units implied by the inputs)', { list: true, nick: 'F' })];
const asLines = (cs: cv.Curve[]) => cs.flatMap(c => cv.explodeCurve(c)).map(c => ({ a: cv.curveStart(c), b: cv.curveEnd(c) }));
const perNode = (loads: V3[] | undefined, n: number, fixed: boolean[]): V3[] => Array.from({ length: n }, (_, i) => (fixed[i] || !loads?.length ? v() : loads[Math.min(i, loads.length - 1)]));
C('ff.fdm', 'Force Density', 'FDM', 'Form-Finding', 'Finds the equilibrium shape of a cable or bar network with the force density method: each line gets a force density q = force / length, and the node positions follow from a linear system. Anchors stay where they are.',
  [lineList(), P('Anchors', 'point', 'Fixed points', { list: true, nick: 'A' }), P('Density', 'number', 'Force density of each line (one value for all, or a list)', { list: true, d: [1], nick: 'q' }), P('Load', 'vector', 'Load on each free node (one vector for all, or a list in node order)', { list: true, d: [v(0, 0, 0)], nick: 'P' }), num('Tolerance', 'Distance below which line ends are treated as one node', 1e-4, { nick: 'Tol' })],
  [...netOuts, num('Residual', 'Largest out-of-balance force', undefined, { nick: 'r' })],
  ([ls, an, q, ld, tol]) => { const net = buildNet(asLines(ls), an, tol); if (!net.fixed.some(Boolean)) throw new Error('No anchor touches the network. Anchors must lie on line ends.'); const qs = net.edges.map((_, k) => q[Math.min(k, q.length - 1)]), pts = forceDensity(net, qs, perNode(ld, net.pts.length, net.fixed)); return [net.edges.map(([a, b]) => cv.line(pts[a], pts[b])), pts, net.edges.map(([a, b], k) => qs[k] * dist(pts[a], pts[b])), 0]; }, { example: 'Flat cable net + raised anchors -> Force Density' });
C('ff.dr', 'Dynamic Relaxation', 'DR', 'Form-Finding', 'Relaxes a network of elastic lines to equilibrium under loads (dynamic relaxation with kinetic damping). Rest length factor < 1 pretensions the lines; target lengths override it. Use it for cable nets, membranes modeled by their mesh edges, and hanging-chain gridshells (apply the load upward).',
  [lineList(), P('Anchors', 'point', 'Fixed points', { list: true, nick: 'A' }), P('Load', 'vector', 'Load on each free node (one vector for all, or a list)', { list: true, d: [v(0, 0, 0)], nick: 'P' }), P('Stiffness', 'number', 'Axial stiffness EA of the lines (one value or a list)', { list: true, d: [1000], nick: 'EA' }), P('Rest Factor', 'number', 'Rest length as a fraction of the drawn length (one value or a list)', { list: true, d: [1], nick: 'k' }), P('Target Lengths', 'number', 'Optional rest lengths that replace the factor', { list: true, opt: true, nick: 'L0' }), bool('Tension Only', 'Lines go slack instead of taking compression', false, { nick: 'T' }), num('Anchor Spring', 'Optional spring stiffness holding free nodes near their start position', 0, { nick: 'ks' }), int('Iterations', 'Largest number of iterations', 20000, { nick: 'n' }), num('Tolerance', 'Residual force relative to the largest force', 1e-6, { nick: 'Tol' })],
  [...netOuts, int('Iterations', 'Iterations used', undefined, { nick: 'i' }), num('Residual', 'Largest out-of-balance force', undefined, { nick: 'r' })],
  ([ls, an, ld, ea, rf, tl, to, ks, it, tol], ctx) => {
    const net = buildNet(asLines(ls), an, 1e-6);
    if (!net.fixed.some(Boolean) && !(ks > 0)) throw new Error('No anchor touches the network. Anchors must lie on line ends.');
    const rest = net.edges.map(([a, b], k) => (tl?.length ? tl[Math.min(k, tl.length - 1)] : rf[Math.min(k, rf.length - 1)] * dist(net.pts[a], net.pts[b])));
    const r = dynamicRelaxation(net, { stiffness: net.edges.map((_, k) => ea[Math.min(k, ea.length - 1)]), rest, loads: perNode(ld, net.pts.length, net.fixed), tensionOnly: to, anchorSpring: ks, maxIter: it, tol, cancelled: ctx.cancelled });
    if (!r.converged) ctx.warn(`Not converged after ${r.iterations} iterations (residual ${r.residual.toExponential(2)}). Increase the iteration limit or check that the network can carry the load.`);
    return [net.edges.map(([a, b]) => cv.line(r.pts[a], r.pts[b])), r.pts, r.forces, r.iterations, r.residual];
  }, { example: 'Grid of lines + upward load + corner anchors -> gridshell shape' });

// ======================================================================= Optimization, script, clusters
C('opt.evolve', 'Evolutionary Optimizer', 'Evolve', 'Optimization', 'Searches slider values that minimize (or maximize) a number. Select this component, choose the sliders it may change in the inspector, then press Run. Uses a genetic algorithm with an optional local search, and keeps the best designs so any of them can be reinstated.',
  [num('Fitness', 'The number to minimize or maximize', undefined, { nick: 'F' })], [num('Fitness', 'The current fitness value', undefined, { nick: 'F' })], ([f]) => [f],
  { widget: 'optimizer', state: { genes: [], population: 20, generations: 15, maximize: false, localSearch: true, seed: 1, history: [], top: [] }, width: 200, noPreview: true, example: 'Mass + penalty -> Fitness; sliders for depth and width as genes' });

C('opt.compare', 'Compare Designs', 'Compare', 'Optimization', 'Tries every combination of the inputs you choose (spans, sizes, loads), measures each design and checks it against your limits. The plot and the table show which designs pass and which is best; click one and the model becomes it. Several systems on the same canvas can be compared at once. Open it to set it up.',
  [P('Mass', 'number', 'A number to measure', { tree: true, opt: true })],
  [P('Table', 'any', 'The best designs as a table (connect a Panel)', { nick: 'Tab' }), num('Best', 'The goal value of the best design that meets every limit', undefined, { nick: 'B' }), int('Passing', 'How many designs meet every limit', undefined, { nick: 'n' })], null,
  {
    widget: 'compare', state: JSON.parse(JSON.stringify(cmp.EMPTY_COMPARE)), width: 230, noPreview: true, example: 'Mass, Drift and Utilization of a frame -> Compare Designs; sliders for span and sizes',
    ports: n => { const c = cmp.compareState(n), units = c.systems.flatMap(() => c.measures); return { inputs: cmp.portNames(c).map((name, i) => P(name, 'number', `A number to measure${units[i].unit ? ` [${units[i].unit}]` : ''}. When several values arrive, the governing one counts: the smallest for "at least", else the largest.`, { tree: true, opt: true })), outputs: registry.get('opt.compare')!.outputs }; },
    solveTrees: (_in, ctx) => {
      const c = cmp.compareState(ctx.node), b = cmp.best(c), pass = c.rows.filter(r => cmp.passes(r, c)).length;
      if (!c.rows.length) return [new DataTree(), new DataTree(), DataTree.of(0)];
      const vars = c.vary.map(v => ctx.project.graph.nodes.find(n => n.id === v.id)), many = c.systems.length > 1, unit = (m: cmp.Measure) => (m.unit ? ` [${m.unit}]` : '');
      const table: TableValue = { k: 'table', title: `${c.rows.length} designs, ${pass} meet every limit`, head: ['', ...(many ? ['System'] : []), ...vars.map(n => n?.label ?? 'Input'), ...c.measures.map(m => m.name + unit(m))],
        rows: cmp.ranked(c).slice(0, 12).map(r => [cmp.passes(r, c) ? 'OK' : 'fails', ...(many ? [c.systems[r.s]] : []), ...r.x.map((x, k) => cmp.valueText(vars[k], x)), ...r.m.map(cmp.show)]), summary: b ? `Best of ${c.rows.length} designs: ${c.measures[c.goal]?.name} ${cmp.show(b.m[c.goal])}` : `None of ${c.rows.length} designs meets every limit` };
      return [DataTree.of<any>(table), b && b.m[c.goal] !== null ? DataTree.of<any>(b.m[c.goal]) : new DataTree(), DataTree.of(pass)];
    },
  });

/** Helper functions available inside user scripts for building geometry values. */
export const SCRIPT_PRELUDE = 'const pt = (x, y, z = 0) => ({ x, y, z }); const line = (a, b) => ({ k: "line", a, b }); const polyline = (pts, closed = false) => ({ k: "polyline", pts, closed });';
/** Sandboxed script execution is installed by the app (a worker); tests may install their own. */
export type ScriptRunner = (code: string, inputs: Record<string, any>, outputs: string[], cancelled: () => boolean) => Promise<Record<string, any>>;
let scriptRunner: ScriptRunner = async () => { throw new Error('The script sandbox is not available in this environment'); };
export function setScriptRunner(r: ScriptRunner): void { scriptRunner = r; }
const names = (s: any, d: string[]) => { const l = String(s ?? '').split(/[,\s]+/).filter(x => /^[A-Za-z_][A-Za-z0-9_]*$/.test(x)); return l.length ? l : d; };
C('script.js', 'Script', 'JS', 'Script', 'Runs your own JavaScript in a sandboxed worker (no page, storage or network access). Inputs are available as variables holding the whole list for each branch; assign your results to the output variables. Helpers: pt(x, y, z), line(a, b), polyline(points, closed). Edit the code and the port names in the inspector.',
  [], [], async (ins, ctx) => {
    const st = ctx.node.state, inN = names(st.inputs, ['a', 'b']), outN = names(st.outputs, ['result']);
    const data: Record<string, any> = {};
    inN.forEach((n, i) => { data[n] = ins[i] ?? []; });
    const res = await scriptRunner(String(st.code ?? ''), data, outN, ctx.cancelled);
    return outN.map(n => { const r = res[n]; return r === undefined || r === null ? [] : Array.isArray(r) ? r : [r]; });
  }, {
    state: { code: '// Inputs: a, b (arrays). Assign outputs.\nresult = a.map((x, i) => x + (b[i] ?? b[b.length - 1] ?? 0));', inputs: 'a, b', outputs: 'result' }, width: 150, example: 'Custom formula over lists',
    ports: (node: NodeData) => ({ inputs: names(node.state.inputs, ['a', 'b']).map(n => P(n, 'any', `Input "${n}" (the list of items in each branch)`, { list: true, opt: true, nick: n })), outputs: names(node.state.outputs, ['result']).map(n => P(n, 'any', `Output "${n}"`, { list: true, nick: n })) }),
  });

const clusterPorts = (node: NodeData, project: ProjectFile) => {
  const def = project.clusters[node.state.clusterId], ins: PortSpec[] = [], outs: PortSpec[] = [];
  for (const n of def?.graph.nodes ?? []) {
    if (n.type === 'cluster.in') ins.push(P(n.state.name || 'In', 'any', 'Cluster input', { tree: true, opt: true }));
    if (n.type === 'cluster.out') outs.push(P(n.state.name || 'Out', 'any', 'Cluster output', { tree: true }));
  }
  return { inputs: ins, outputs: outs };
};
C('cluster', 'Cluster', 'Cluster', 'Script', 'A reusable group of components with its own inputs and outputs. Make one by selecting components and choosing Cluster in the right-click menu; saved clusters appear under Tools in the ribbon.',
  [], [], null, { state: { clusterId: '' }, ports: clusterPorts, width: 150, solveTrees: async (trees, ctx) => {
    const def = ctx.project.clusters[ctx.node.state.clusterId];
    if (!def) throw new Error('This cluster definition is missing from the project');
    const { inputs, outputs } = clusterPorts(ctx.node, ctx.project), data: Record<string, DataTree> = {};
    inputs.forEach((p, i) => { data[p.name] = trees[i]; });
    const res = await ctx.runSubgraph(def.graph, data);
    return outputs.map(p => res[p.name] ?? new DataTree());
  } });
C('cluster.in', 'Cluster Input', 'In', 'Script', 'An input of the cluster it sits in. Its name becomes the port name.', [], [P('Data', 'any', 'Data arriving at the cluster input', { tree: true, nick: 'D' })], null,
  { state: { name: 'In' }, widget: 'text', width: 120, noPreview: true, solveTrees: (_t, ctx) => [((ctx as any).clusterInputs?.[ctx.node.state.name || 'In'] as DataTree) ?? new DataTree()] });
C('cluster.out', 'Cluster Output', 'Out', 'Script', 'An output of the cluster it sits in. Its name becomes the port name.', [P('Data', 'any', 'Data to send out of the cluster', { tree: true, opt: true, nick: 'D' })], [], null, { state: { name: 'Out' }, widget: 'text', width: 120, noPreview: true, solveTrees: () => [] });

export { registry, formatValue, sub, Z, O };
