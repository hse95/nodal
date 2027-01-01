/**
 * Templates for buckling with twist: a beam with a top-flange load and a brace, a cantilever, a tee column, a plate in compression and a cold-formed
 * section. Each is checked against a formula by tests/stability-templates.test.ts. They are kept beside TEMPLATES because the assistant's
 * instructions list those by name; ALL_TEMPLATES holds both.
 */
import { GB, BLUE } from '../examples';
import { tidy } from '../ui/untangle';
import { findShape } from '../design/shapes';
import { plateProperties, platesCold, platesT } from '../stability/thinwall';
import type { Template } from './index';

const E = 210e9, G = E / 2.6, IN = 0.0254, pi = Math.PI;
function bracedBeam() {
  const g = new GB('Beam: lateral-torsional buckling with a brace', '');
  g.slider('L', 'Span [m]', 0, 0, 9, 3, 20, 0.5); g.slider('w', 'Load [kN/m]', 0, 1, 20, 1, 200, 1); g.slider('zq', 'Load height', 0, 2, 1, -1, 1, 0.1); g.slider('xb', 'Position of the brace [m]', 0, 3, 4.5, 0.5, 20, 0.25); g.slider('zb', 'Brace height', 0, 4, 1, -1, 1, 0.1);
  g.n('sec', 'fe.sec.aisc', 1, 0, { consts: { Name: 'W21x50' } });
  g.n('xs', 'math.min', 1, 1.5, { label: 'Brace inside the span' }); g.w('xb', 'xs', 'A').w('L', 'xs', 'B');
  g.n('m', 'fe.stab.member', 2, 0); g.w('sec', 'm', 'Section').w('L', 'm', 'Spans').w('w', 'm', 'Load').w('zq', 'm', 'Load Height').w('xs', 'm', 'Brace Positions').w('zb', 'm', 'Brace Height');
  g.n('p1', 'param.panel', 3, 0, { label: 'Modes', w: 420, h: 170 }); g.w('m', 'p1', 'Data', 'Table'); g.n('p2', 'param.panel', 3, 3, { label: 'Critical moment Mcr [kN m]', w: 220, h: 46 }); g.w('m', 'p2', 'Data', 'Mcr'); g.n('p3', 'param.panel', 3, 4.3, { label: 'Equivalent Cb', w: 220, h: 46 }); g.w('m', 'p3', 'Data', 'Cb');
  g.group('Move the load or the brace and watch the beam (heights: 1 = top flange, 0 = shear center, −1 = bottom flange)', Object.keys(g.ids), BLUE);
  // Two halves braced at midspan: each with the moment gradient factor 1.30 of AISC F1-1. Load height and the brace at the top flange change this by some percent.
  const s = findShape('W21x50')!, Iz = s.Iy * IN ** 4, Lb = 4.5, M = 20e3 * 81 / 8, Mcr = 1.2987 * pi / Lb * Math.sqrt(E * Iz * (G * s.J * IN ** 4 + pi ** 2 * E * s.Cw * IN ** 6 / Lb ** 2));
  return { project: g.p, expected: [g.exp('Mcr of half the span with Cb = 1.30 (AISC F2-4)', 'm', 0, 'first', Mcr / M, 0.12, '')] };
}
function cantilever() {
  const g = new GB('Cantilever: lateral-torsional buckling', '');
  g.slider('L', 'Length [m]', 0, 0, 5, 1, 15, 0.25); g.slider('P', 'Tip load [kN]', 0, 1, 50, 1, 500, 1); g.slider('zq', 'Load height', 0, 2, 0, -1, 1, 0.1);
  g.n('sec', 'fe.sec.aisc', 1, 0, { consts: { Name: 'W21x50' } });
  g.n('m', 'fe.stab.member', 2, 0, { consts: { Start: 'fixed', End: 'free', Load: 0 } }); g.w('sec', 'm', 'Section').w('L', 'm', 'Spans').w('P', 'm', 'Point Loads').w('L', 'm', 'Point Positions').w('zq', 'm', 'Load Height');
  g.n('p1', 'param.panel', 3, 0, { label: 'Modes', w: 420, h: 170 }); g.w('m', 'p1', 'Data', 'Table'); g.n('p2', 'param.panel', 3, 3, { label: 'Critical moment Mcr [kN m]', w: 220, h: 46 }); g.w('m', 'p2', 'Data', 'Mcr');
  g.group('Cantilever with a tip load (height: 1 = top flange, 0 = shear center, −1 = bottom flange)', Object.keys(g.ids), BLUE);
  // Trahair's approximation for a tip load at the shear center, M = (3.95 + 3.52 K)√(EIz GJ)/L, as quoted in Dowswell, Engineering Journal (AISC) 41 (2004).
  const s = findShape('W21x50')!, Iz = s.Iy * IN ** 4, J = s.J * IN ** 4, K = pi / 5 * Math.sqrt(E * s.Cw * IN ** 6 / (G * J));
  return { project: g.p, expected: [g.exp('Critical moment (3.95 + 3.52K)√(EIzGJ)/L', 'm', 1, 'first', (3.95 + 3.52 * K) * Math.sqrt(E * Iz * G * J) / 5 / 1000, 0.03, 'kN m')] };
}
function teeColumn() {
  const g = new GB('Tee column: flexural-torsional buckling', '');
  g.slider('L', 'Height [m]', 0, 0, 3, 0.5, 10, 0.25); g.slider('N', 'Compression [kN]', 0, 1, 200, 1, 2000, 10);
  g.n('sec', 'fe.sec.thin', 1, 0, { consts: { Shape: 5, Depth: 200, Width: 200, Thickness: 8, Flange: 12 }, label: 'Tee section' });
  g.n('m', 'fe.stab.member', 2, 0, { consts: { Load: 0 } }); g.w('sec', 'm', 'Section').w('L', 'm', 'Spans').w('N', 'm', 'Compression');
  g.n('p1', 'param.panel', 3, 0, { label: 'Modes', w: 420, h: 170 }); g.w('m', 'p1', 'Data', 'Table'); g.n('p2', 'param.panel', 3, 3, { label: 'Critical compression [kN]', w: 220, h: 46 }); g.w('m', 'p2', 'Data', 'Ncr'); g.n('p3', 'param.panel', 2, 4.5, { label: 'Section properties', w: 430, h: 215 }); g.w('sec', 'p3', 'Data', 'Properties');
  g.group('Tee column', Object.keys(g.ids), BLUE);
  const s = plateProperties(platesT(0.2, 0.2, 0.008, 0.012)), L = 3, Pe = pi ** 2 * E * s.Iz / L ** 2, Pt = (G * s.J + pi ** 2 * E * s.Cw / L ** 2) / s.r02, H = 1 - s.zs ** 2 / s.r02;
  return { project: g.p, expected: [g.exp('Flexural-torsional load, as in AISC E4-3', 'm', 2, 'first', (Pe + Pt - Math.sqrt((Pe + Pt) ** 2 - 4 * Pe * Pt * H)) / (2 * H) / 1000, 1e-4, 'kN')] };
}
function plateBuckling() {
  const g = new GB('Plate buckling', '');
  g.slider('a', 'Length along the compression [m]', 0, 0, 1, 0.5, 4, 0.1); g.slider('b', 'Width [m]', 0, 1, 1, 0.5, 2, 0.1); g.slider('t', 'Thickness [mm]', 0, 2, 10, 4, 30, 1); g.slider('p', 'Compression [kN/m]', 0, 3, 100, 10, 2000, 10);
  g.n('srf', 'srf.plane', 1, 0); g.w('a', 'srf', 'X Size').w('b', 'srf', 'Y Size'); g.n('size', 'math.div', 1, 1.6, { consts: { B: 12 }, label: 'Element size' }); g.w('b', 'size', 'A');
  g.n('mat', 'fe.material', 1, -1.4, { label: 'Steel' }); g.n('shell', 'fe.shell', 2, 0); g.w('mat', 'shell', 'Material').w('srf', 'shell', 'Geometry').w('t', 'shell', 'Thickness').w('size', 'shell', 'Size');
  // The loaded edges: points at the nodes, each with its share of the line load; half a share at the corners.
  g.n('i', 'math.series', 1, 4, { consts: { Start: 0, Step: 1, Count: 13 }, label: 'Nodes of a loaded edge' });
  g.n('y', 'math.expr', 2, 3.2, { label: 'Position', state: { expr: 'b*i/12' } }); g.w('b', 'y', 'b').w('i', 'y', 'i'); g.n('F', 'math.expr', 2, 4.8, { label: 'Share of the load', state: { expr: 'p*b/12*min(1, 0.5 + min(i, 12 - i))' } }); g.w('p', 'F', 'p').w('b', 'F', 'b').w('i', 'F', 'i'); g.n('Fn', 'math.neg', 3, 5.6); g.w('F', 'Fn', 'X');
  g.n('e0', 'vec.point', 3, 3, { label: 'Left edge' }); g.w('y', 'e0', 'Y'); g.n('e1', 'vec.point', 3, 4.3, { label: 'Right edge' }); g.w('a', 'e1', 'X').w('y', 'e1', 'Y'); g.n('v0', 'vec.vector', 4, 4.3, { label: 'To the right' }); g.w('F', 'v0', 'X'); g.n('v1', 'vec.vector', 4, 5.6, { label: 'To the left' }); g.w('Fn', 'v1', 'X');
  g.n('l0', 'fe.load.point', 5, 3.2, { label: 'Load, left edge' }); g.w('e0', 'l0', 'Point').w('v0', 'l0', 'Force'); g.n('l1', 'fe.load.point', 5, 4.6, { label: 'Load, right edge' }); g.w('e1', 'l1', 'Point').w('v1', 'l1', 'Force');
  g.n('naked', 'mesh.naked', 3, 0, { label: 'Plate edges' }); g.w('shell', 'naked', 'Mesh', 'Mesh'); g.n('ends', 'crv.ends', 4, 0, { label: 'Edge nodes' }); g.w('naked', 'ends', 'Curve');
  g.n('s1', 'fe.support', 5, 0, { consts: { Conditions: 'uz' }, label: 'Edges held against deflection' }); g.w('ends', 's1', 'Point', 'Start'); g.n('s2', 'fe.support', 5, 1.4, { consts: { Point: '0, 0, 0', Conditions: 'ux uy' }, label: 'One corner' }); g.n('c', 'vec.point', 4, 2.3, { label: 'Second corner' }); g.w('a', 'c', 'X'); g.n('s3', 'fe.support', 5, 6, { consts: { Conditions: 'uy' }, label: 'No turning' }); g.w('c', 's3', 'Point');
  g.n('model', 'fe.assemble', 6, 1); g.w('shell', 'model', 'Elements').w('s1', 'model', 'Supports').w('s2', 'model', 'Supports').w('s3', 'model', 'Supports').w('l0', 'model', 'Loads').w('l1', 'model', 'Loads');
  g.n('buck', 'fe.buckling', 7, 1, { consts: { Modes: 3 } }); g.w('model', 'buck', 'Model'); g.n('view', 'fe.view', 8, 0, { state: { contour: 'disp', animate: true, loads: false, reactions: false, values: false } }); g.w('buck', 'view', 'Result');
  g.n('k', 'fe.stab.plate', 8, 2); g.w('buck', 'k', 'Result').w('b', 'k', 'Width').w('a', 'k', 'Length'); g.n('p1', 'param.panel', 9, 2, { label: 'Buckling coefficient', w: 420, h: 150 }); g.w('k', 'p1', 'Data', 'Table');
  g.group('Plate in compression, simply supported on four sides', Object.keys(g.ids), BLUE);
  return { project: g.p, expected: [g.exp('Coefficient k = (b/a + a/b)² = 4', 'k', 1, 'first', 4, 0.02, '')] };
}
function sectionBuckling() {
  const g = new GB('Cold-formed section: local and distortional buckling', '');
  g.slider('h', 'Depth [mm]', 0, 0, 200, 80, 400, 5); g.slider('b', 'Flange width [mm]', 0, 1, 75, 30, 150, 5); g.slider('c', 'Lip [mm]', 0, 2, 20, 5, 50, 1); g.slider('t', 'Thickness [mm]', 0, 3, 2, 0.8, 6, 0.1); g.slider('M', 'Moment [kN m]', 0, 4, 10, 1, 100, 1);
  g.n('sec', 'fe.sec.thin', 1, 0, { label: 'Lipped channel' }); g.w('h', 'sec', 'Depth').w('b', 'sec', 'Width').w('c', 'sec', 'Lip').w('t', 'sec', 'Thickness');
  g.n('sb', 'fe.stab.section', 2, 0, { consts: { Compression: 0 } }); g.w('sec', 'sb', 'Section').w('M', 'sb', 'My');
  g.n('p1', 'param.panel', 3, 0, { label: 'Minima of the curve', w: 420, h: 160 }); g.w('sb', 'p1', 'Data', 'Table'); g.n('p2', 'param.panel', 1, 4.6, { label: 'Section properties', w: 430, h: 215 }); g.w('sec', 'p2', 'Data', 'Properties');
  g.group('Lipped channel in bending', Object.keys(g.ids), BLUE);
  // The compressed flange alone, simply supported at web and lip, has k = 4; here the web in bending and the lip buckle with it.
  const s = plateProperties(platesCold('C', 0.2, 0.075, 0.02, 0.002)), fl = 4 * pi ** 2 * E / (12 * 0.91) * (2 / 73) ** 2, top = 10e3 * 0.099 / s.Iy;
  return { project: g.p, expected: [g.exp('Local buckling near k = 4 of the flange', 'sb', 2, 'first', fl / top, 0.1, '')] };
}
const LIST: Template[] = [
  { id: 'beam-braced', title: 'Beam with a brace', group: 'Complete models', summary: 'Lateral-torsional buckling: load at the top flange, a brace you can move, Mcr and the twisted beam.', build: bracedBeam },
  { id: 'cantilever-ltb', title: 'Cantilever that twists', group: 'Complete models', summary: 'Lateral-torsional buckling with a tip load at any height of the section.', build: cantilever },
  { id: 'tee-column', title: 'Tee column', group: 'Complete models', summary: 'Flexural-torsional buckling: bending and twist together under compression.', build: teeColumn },
  { id: 'plate-buckling', title: 'Plate buckling', group: 'Complete models', summary: 'Shells in compression, critical stress and the coefficient k.', build: plateBuckling },
  { id: 'section-buckling', title: 'Cold-formed section', group: 'Complete models', summary: 'Local and distortional buckling of a lipped channel in bending, with its signature curve.', build: sectionBuckling },
];
export const STABILITY_TEMPLATES: Template[] = LIST.map(t => ({ ...t, build: () => { const r = t.build(); tidy(r.project); return r; } }));
