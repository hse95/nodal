/**
 * Templates with solid bodies. The shapes are drawn in the units of section sizes (mm, or inches in a US project) and one
 * Scale component turns them into the units of the model. tests/templates.test.ts checks each against a hand calculation.
 */
import { GB, Expected, BLUE, RED, PURPLE } from '../examples';
import type { ProjectFile } from '../core/types';
import type { Template } from './index';

/** Only the result is drawn: the shapes before the Scale component are a thousand times larger than the model. */
const onlyResult = (g: GB): void => { for (const n of g.p.graph.nodes) if (/^(solid|vec|plane|crv|xform)\.|^fe\.solid\.(pick|mesh)$/.test(n.type)) n.preview = false; };
type Built = { project: ProjectFile; expected: Expected[] };
/** The factor from section sizes to lengths of the model, and a Scale component for a body or a point. */
const factor = (g: GB, col: number, row: number) => g.n('k', 'math.expr', col, row, { state: { expr: '1/1000' }, label: 'Section sizes to model lengths' });
const scaled = (g: GB, key: string, from: string, col: number, row: number, label: string, out: string | number = 0) => { g.n(key, 'xform.scale', col, row, { consts: { Center: '0, 0, 0' }, label }); g.w(from, key, 'Geometry', out).w('k', key, 'Factor'); };
const half = (g: GB, key: string, from: string, col: number, row: number, label: string) => { g.n(key, 'math.div', col, row, { consts: { B: 2 }, label }); g.w(from, key, 'A'); };

function plateHole(): Built {
  const g = new GB('Plate with a hole in tension', 'The stress at the edge of the hole is about three times that of the plate. Drag the diameter and watch the elements follow.');
  g.slider('L', 'Length [mm]', 0, 0, 400, 100, 1000, 10); g.slider('W', 'Width [mm]', 0, 1.1, 200, 50, 500, 10); g.slider('t', 'Thickness [mm]', 0, 2.2, 20, 5, 60, 1); g.slider('d', 'Hole diameter [mm]', 0, 3.3, 40, 10, 150, 1); g.slider('N', 'Tension [kN]', 0, 4.4, 400, 0, 3000, 10);
  factor(g, 1, 5.6); half(g, 'r', 'd', 1, 3.3, 'Radius'); half(g, 'cx', 'L', 1, 0, 'Middle, X'); half(g, 'cy', 'W', 1, 1.3, 'Middle, Y'); half(g, 'cz', 't', 1, 2.3, 'Middle, Z');
  g.n('box', 'solid.box', 2, 0, { label: 'Plate' }); g.w('L', 'box', 'X').w('W', 'box', 'Y').w('t', 'box', 'Z');
  g.n('c0', 'vec.point', 2, 2.3, { consts: { Z: -100 }, label: 'Axis of the hole' }); g.w('cx', 'c0', 'X').w('cy', 'c0', 'Y'); g.n('pl', 'plane.normal', 3, 2.3, { label: 'Plane of the circle' }); g.w('c0', 'pl', 'Origin');
  g.n('cyl', 'solid.cylinder', 4, 2.3, { consts: { Height: 300, Segments: 96 }, label: 'Hole' }); g.w('pl', 'cyl', 'Plane').w('r', 'cyl', 'Radius');
  g.n('cut', 'solid.difference', 5, 0, { label: 'Plate minus hole' }); g.w('box', 'cut', 'A').w('cyl', 'cut', 'B'); scaled(g, 'body', 'cut', 6, 0, 'Body in model units');
  g.n('mesh', 'fe.solid.mesh', 7, 0, { consts: { ID: 'plate' } }); g.w('body', 'mesh', 'Mesh');
  g.n('e0', 'vec.point', 4, 5.6, { label: 'Middle of the left end' }); g.w('cy', 'e0', 'Y').w('cz', 'e0', 'Z'); g.n('e1', 'vec.point', 4, 7.2, { label: 'Middle of the right end' }); g.w('L', 'e1', 'X').w('cy', 'e1', 'Y').w('cz', 'e1', 'Z'); scaled(g, 'p0', 'e0', 6, 5.6, 'Left end'); scaled(g, 'p1', 'e1', 6, 7.2, 'Right end');
  g.n('f0', 'fe.solid.pick', 8, 5, { label: 'Left end face' }); g.w('mesh', 'f0', 'Elements').w('p0', 'f0', 'Point'); g.n('f1', 'fe.solid.pick', 8, 7.6, { label: 'Right end face' }); g.w('mesh', 'f1', 'Elements').w('p1', 'f1', 'Point');
  g.n('hold', 'fe.solid.hold', 9, 5); g.w('f0', 'hold', 'Faces'); g.n('F', 'vec.vector', 7, 9.6, { label: 'Force' }); g.w('N', 'F', 'X'); g.n('load', 'fe.solid.force', 9, 7.6); g.w('f1', 'load', 'Faces').w('F', 'load', 'Force');
  g.n('model', 'fe.assemble', 10, 2); g.w('mesh', 'model', 'Elements').w('hold', 'model', 'Supports').w('load', 'model', 'Loads'); g.n('static', 'fe.static', 11, 2); g.w('model', 'static', 'Model');
  g.n('view', 'fe.view', 12, 0, { state: { contour: 's1', reactions: false, supports: false, loads: false } }); g.w('static', 'view', 'Result');
  g.n('res', 'fe.res.solid', 12, 1.3, { consts: { Quantity: 's1' }, label: 'Principal stress 1' }); g.w('static', 'res', 'Result'); g.n('ps', 'param.panel', 13, 1.3, { label: 'Largest stress [MPa]', w: 190, h: 46 }); g.w('res', 'ps', 'Data', 'Max');
  g.n('nom', 'math.expr', 12, 4.2, { state: { expr: '1000*N/(W*t)' }, label: 'Stress away from the hole' }); g.w('N', 'nom', 'N').w('W', 'nom', 'W').w('t', 'nom', 't'); g.n('kt', 'math.div', 13, 3, { label: 'Stress concentration' }); g.w('res', 'kt', 'A', 'Max').w('nom', 'kt', 'B'); g.n('pk', 'param.panel', 14, 3, { label: 'Times the stress of the plate', w: 190, h: 46 }); g.w('kt', 'pk', 'Data');
  g.n('sum', 'fe.res.solidcheck', 12, 6); g.w('static', 'sum', 'Result'); g.n('pt', 'param.panel', 13, 6, { label: 'Summary', w: 420, h: 260 }); g.w('sum', 'pt', 'Data');
  g.group('Body', ['L', 'W', 't', 'd', 'k', 'r', 'cx', 'cy', 'cz', 'box', 'c0', 'pl', 'cyl', 'cut', 'body', 'mesh'], BLUE); g.group('Support and load', ['N', 'e0', 'e1', 'p0', 'p1', 'f0', 'f1', 'hold', 'F', 'load'], RED); g.group('Results', ['model', 'static', 'view', 'res', 'ps', 'nom', 'kt', 'pk', 'sum', 'pt'], PURPLE);
  // Heywood's formula for a plate of finite width: K = (2 + (1 − d/W)³) / (1 − d/W) on the full section = 3.14 for d/W = 0.2.
  onlyResult(g); return { project: g.p, expected: [g.exp('Stress concentration (2 + (1 − d/W)³)/(1 − d/W)', 'kt', 0, 'first', (2 + 0.8 ** 3) / 0.8, 0.045, '')] };
}

function bracket(): Built {
  const g = new GB('Bracket with two bolt holes', 'A steel angle held at its holes, with a force on its shelf. The inner corner is sharp: the summary says what that means for the stress there.');
  g.slider('B', 'Width [mm]', 0, 0, 150, 60, 400, 5); g.slider('H', 'Height [mm]', 0, 1.1, 160, 60, 400, 5); g.slider('S', 'Shelf [mm]', 0, 2.2, 120, 40, 400, 5); g.slider('t', 'Thickness [mm]', 0, 3.3, 20, 8, 50, 1); g.slider('d', 'Hole diameter [mm]', 0, 4.4, 22, 8, 60, 1); g.slider('P', 'Force [kN]', 0, 5.5, 20, 0, 300, 1);
  factor(g, 1, 7); g.n('b1', 'solid.box', 2, 0, { label: 'Back plate' }); g.w('t', 'b1', 'X').w('B', 'b1', 'Y').w('H', 'b1', 'Z'); g.n('b2', 'solid.box', 2, 1.6, { label: 'Shelf' }); g.w('S', 'b2', 'X').w('B', 'b2', 'Y').w('t', 'b2', 'Z'); g.n('uni', 'solid.union', 3, 0, { label: 'Angle' }); g.w('b1', 'uni', 'A').w('b2', 'uni', 'B');
  g.n('y', 'math.expr', 1, 0, { state: { expr: 'B/4' }, label: 'Hole 1, Y' }); g.w('B', 'y', 'B'); g.n('y2', 'math.expr', 1, 1.3, { state: { expr: '3*B/4' }, label: 'Hole 2, Y' }); g.w('B', 'y2', 'B'); g.n('z', 'math.expr', 1, 2.6, { state: { expr: '0.7*H' }, label: 'Holes, Z' }); g.w('H', 'z', 'H'); half(g, 'r', 'd', 1, 4.4, 'Radius');
  g.n('h1', 'vec.point', 2, 3.4, { consts: { X: -50 }, label: 'Hole 1' }); g.w('y', 'h1', 'Y').w('z', 'h1', 'Z'); g.n('h2', 'vec.point', 2, 5, { consts: { X: -50 }, label: 'Hole 2' }); g.w('y2', 'h2', 'Y').w('z', 'h2', 'Z'); g.n('pl', 'plane.normal', 3, 3.4, { consts: { Normal: '1, 0, 0' }, label: 'Planes of the holes' }); g.w('h1', 'pl', 'Origin'); g.n('pl2', 'plane.normal', 3, 5, { consts: { Normal: '1, 0, 0' }, label: 'Plane of hole 2' }); g.w('h2', 'pl2', 'Origin');
  g.n('c1', 'solid.cylinder', 4, 3.4, { consts: { Height: 200, Segments: 72 }, label: 'Bolt hole 1' }); g.w('pl', 'c1', 'Plane').w('r', 'c1', 'Radius'); g.n('c2', 'solid.cylinder', 4, 5.4, { consts: { Height: 200, Segments: 72 }, label: 'Bolt hole 2' }); g.w('pl2', 'c2', 'Plane').w('r', 'c2', 'Radius');
  g.n('d1', 'solid.difference', 5, 0, { label: 'Minus hole 1' }); g.w('uni', 'd1', 'A').w('c1', 'd1', 'B'); g.n('d2', 'solid.difference', 5, 1.6, { label: 'Minus hole 2' }); g.w('d1', 'd2', 'A').w('c2', 'd2', 'B'); scaled(g, 'body', 'd2', 6, 0, 'Body in model units');
  g.n('mesh', 'fe.solid.mesh', 7, 0, { consts: { ID: 'bracket', Through: 2 } }); g.w('body', 'mesh', 'Mesh'); scaled(g, 'q1', 'h1', 6, 4, 'Hole 1'); scaled(g, 'q2', 'h2', 6, 6, 'Hole 2');
  g.n('f1', 'fe.solid.pick', 8, 4, { label: 'Inside of hole 1' }); g.w('mesh', 'f1', 'Elements'); g.n('f2', 'fe.solid.pick', 8, 6.6, { label: 'Inside of hole 2' }); g.w('mesh', 'f2', 'Elements');
  // A point in the middle of a hole: its wall is the nearest face.
  g.n('m1', 'math.expr', 4, 7.6, { state: { expr: 't/2' }, label: 'Middle of the plate' }); g.w('t', 'm1', 't'); g.n('i1', 'vec.point', 5, 5.6, { label: 'In hole 1' }); g.w('m1', 'i1', 'X').w('y', 'i1', 'Y').w('z', 'i1', 'Z'); g.n('i2', 'vec.point', 5, 7.2, { label: 'In hole 2' }); g.w('m1', 'i2', 'X').w('y2', 'i2', 'Y').w('z', 'i2', 'Z');
  for (const [a, b] of [['i1', 'q1'], ['i2', 'q2']]) { const n = g.p.graph.nodes.find(x => x.id === g.ids[b])!; g.p.graph.wires = g.p.graph.wires.filter(w => !(w.to === n.id && w.inp === 0)); g.w(a, b, 'Geometry'); } g.w('q1', 'f1', 'Point').w('q2', 'f2', 'Point');
  g.n('hold', 'fe.solid.hold', 9, 4, { label: 'Held at the bolts' }); g.w('f1', 'hold', 'Faces').w('f2', 'hold', 'Faces');
  g.n('ft', 'fe.solid.pick', 8, 9.2, { label: 'Top of the shelf' }); g.w('mesh', 'ft', 'Elements'); g.n('xs', 'math.expr', 4, 9, { state: { expr: '0.9*S' }, label: 'On the shelf, X' }); g.w('S', 'xs', 'S'); half(g, 'ym', 'B', 4, 10.2, 'On the shelf, Y'); g.n('is', 'vec.point', 5, 9.2, { label: 'On the shelf' }); g.w('xs', 'is', 'X').w('ym', 'is', 'Y').w('t', 'is', 'Z'); scaled(g, 'qs', 'is', 6, 9.2, 'Point on the shelf'); g.w('qs', 'ft', 'Point');
  g.n('neg', 'math.neg', 7, 9.2); g.w('P', 'neg', 'X'); g.n('F', 'vec.vector', 7, 10.4, { label: 'Force' }); g.w('neg', 'F', 'Z'); g.n('load', 'fe.solid.force', 9, 9.2); g.w('ft', 'load', 'Faces').w('F', 'load', 'Force');
  g.n('model', 'fe.assemble', 10, 2); g.w('mesh', 'model', 'Elements').w('hold', 'model', 'Supports').w('load', 'model', 'Loads'); g.n('static', 'fe.static', 11, 2); g.w('model', 'static', 'Model');
  g.n('view', 'fe.view', 12, 0, { state: { contour: 'vonMises', reactions: false, supports: false, loads: false } }); g.w('static', 'view', 'Result'); g.n('sum', 'fe.res.solidcheck', 12, 1.6); g.w('static', 'sum', 'Result'); g.n('pt', 'param.panel', 13, 1.6, { label: 'Summary', w: 420, h: 260 }); g.w('sum', 'pt', 'Data');
  g.n('react', 'fe.res.react', 12, 5.4); g.w('static', 'react', 'Result'); g.n('pr', 'param.panel', 13, 6.6, { label: 'Sum of the reactions [kN]', w: 220, h: 46 }); g.w('react', 'pr', 'Data', 'Sum');
  g.group('Body', ['B', 'H', 'S', 't', 'd', 'k', 'b1', 'b2', 'uni', 'y', 'y2', 'z', 'r', 'h1', 'h2', 'pl', 'pl2', 'c1', 'c2', 'd1', 'd2', 'body', 'mesh'], BLUE); g.group('Support and load', ['P', 'm1', 'i1', 'i2', 'q1', 'q2', 'f1', 'f2', 'hold', 'xs', 'ym', 'is', 'qs', 'ft', 'neg', 'F', 'load'], RED); g.group('Results', ['model', 'static', 'view', 'sum', 'pt', 'react', 'pr'], PURPLE);
  const V = (150 * 160 * 20 + 150 * 100 * 20 - 2 * Math.PI * 121 * 20) * 1e-9;
  onlyResult(g); return { project: g.p, expected: [g.exp('Volume: two plates less two holes', 'mesh', 3, 'first', V, 1e-3, 'm³'), g.exp('Sum of the reactions = the force', 'react', 3, 'first', 20, 1e-6, 'kN', 'z')] };
}

function thickPipe(): Built {
  const g = new GB('Thick pipe under pressure', 'A quarter of the pipe with planes of symmetry. The ring stress across the wall is compared with Lamé\'s solution.');
  g.slider('a', 'Inner radius [mm]', 0, 0, 50, 10, 300, 1); g.slider('b', 'Outer radius [mm]', 0, 1.1, 80, 20, 400, 1); g.slider('L', 'Length [mm]', 0, 2.2, 60, 10, 400, 5); g.slider('p', 'Pressure [MPa]', 0, 3.3, 50, 0, 400, 1);
  factor(g, 1, 5.6); g.n('w', 'math.sub', 1, 0, { label: 'Wall' }); g.w('b', 'w', 'A').w('a', 'w', 'B'); g.n('m', 'math.expr', 1, 1.2, { state: { expr: '(a + b)/2' }, label: 'Middle of the wall' }); g.w('a', 'm', 'a').w('b', 'm', 'b'); half(g, 'zm', 'L', 1, 2.8, 'Middle, Z');
  g.n('c', 'vec.point', 2, 1, { label: 'Middle of the profile' }); g.w('m', 'c', 'X').w('zm', 'c', 'Z'); g.n('pl', 'plane.normal', 3, 1, { consts: { Normal: '0, -1, 0' }, label: 'Plane of the profile' }); g.w('c', 'pl', 'Origin'); g.n('rec', 'crv.rectangle', 4, 0, { label: 'Wall, cut along the axis' }); g.w('pl', 'rec', 'Plane').w('w', 'rec', 'X Size').w('L', 'rec', 'Y Size');
  g.n('rev', 'solid.revolve', 5, 0, { consts: { Angle: Math.PI / 2 }, label: 'Quarter turn' }); g.w('rec', 'rev', 'Profile'); scaled(g, 'body', 'rev', 6, 0, 'Body in model units'); g.n('mesh', 'fe.solid.mesh', 7, 0, { consts: { ID: 'pipe', Through: 3 } }); g.w('body', 'mesh', 'Mesh');
  g.n('s1', 'plane.normal', 7, 5, { consts: { Origin: '0, 0, 0', Normal: '1, 0, 0' }, label: 'Plane X = 0' }); g.n('s2', 'plane.normal', 7, 6.2, { consts: { Origin: '0, 0, 0', Normal: '0, 1, 0' }, label: 'Plane Y = 0' }); g.n('s3', 'plane.normal', 7, 7.4, { consts: { Origin: '0, 0, 0', Normal: '0, 0, 1' }, label: 'Plane Z = 0' });
  ['s1', 's2', 's3'].forEach((s, i) => { g.n(`f${i}`, 'fe.solid.pick', 8, 4 + 2.6 * i, { label: `Cut face ${i + 1}` }); g.w('mesh', `f${i}`, 'Elements').w(s, `f${i}`, 'Plane'); }); g.n('hold', 'fe.solid.hold', 9, 5, { consts: { Conditions: 'normal' }, label: 'Symmetry' }); for (const i of [0, 1, 2]) g.w(`f${i}`, 'hold', 'Faces');
  g.n('ax', 'vec.point', 5, 3.6, { label: 'On the axis' }); g.w('zm', 'ax', 'Z'); g.n('in', 'math.expr', 4, 4.8, { state: { expr: '0.7*a' }, label: 'Near the inner face' }); g.w('a', 'in', 'a'); g.w('in', 'ax', 'X').w('in', 'ax', 'Y'); scaled(g, 'qa', 'ax', 6, 3.6, 'Point inside'); g.n('fi', 'fe.solid.pick', 8, 1.4, { label: 'Inner face' }); g.w('mesh', 'fi', 'Elements').w('qa', 'fi', 'Point');
  g.n('pk', 'math.expr', 8, 0, { state: { expr: 'p*1000' }, label: 'Pressure in the unit of loads' }); g.w('p', 'pk', 'p'); g.n('load', 'fe.solid.press', 9, 1.4); g.w('fi', 'load', 'Faces').w('pk', 'load', 'Pressure');
  g.n('model', 'fe.assemble', 10, 2); g.w('mesh', 'model', 'Elements').w('hold', 'model', 'Supports').w('load', 'model', 'Loads'); g.n('static', 'fe.static', 11, 2); g.w('model', 'static', 'Model'); g.n('view', 'fe.view', 12, 0, { state: { contour: 'vonMises', reactions: false, supports: false, loads: false } }); g.w('static', 'view', 'Result');
  g.n('A', 'vec.point', 9, 8, { label: 'Inside' }); g.w('a', 'A', 'X').w('zm', 'A', 'Z'); g.n('B', 'vec.point', 9, 9.6, { label: 'Outside' }); g.w('b', 'B', 'X').w('zm', 'B', 'Z'); scaled(g, 'qA', 'A', 10, 8, 'From'); scaled(g, 'qB', 'B', 10, 10, 'To');
  g.n('line', 'fe.res.solidline', 12, 2, { consts: { Quantity: 'syy', Count: 21 }, label: 'Ring stress across the wall' }); g.w('static', 'line', 'Result').w('qA', 'line', 'From').w('qB', 'line', 'To'); g.n('plot', 'disp.plot', 13, 1.4, { label: 'Ring stress over the wall' }); g.w('line', 'plot', 'X', 'Distance').w('line', 'plot', 'Y', 'Values');
  g.n('ref', 'math.expr', 12, 6, { state: { expr: 'p*(b^2 + a^2)/(b^2 - a^2)' }, label: 'Lamé: ring stress inside' }); g.w('p', 'ref', 'p').w('a', 'ref', 'a').w('b', 'ref', 'b'); g.n('mx', 'math.bounds', 13, 5.4, { label: 'Ring stress from the elements' }); g.w('line', 'mx', 'Numbers', 'Values'); g.n('p1', 'param.panel', 14, 5.4, { label: 'Elements [MPa]', w: 170, h: 46 }); g.w('mx', 'p1', 'Data', 'Max'); g.n('p2', 'param.panel', 14, 6.8, { label: 'Lamé [MPa]', w: 170, h: 46 }); g.w('ref', 'p2', 'Data');
  g.group('Body', ['a', 'b', 'L', 'k', 'w', 'm', 'zm', 'c', 'pl', 'rec', 'rev', 'body', 'mesh'], BLUE); g.group('Symmetry and pressure', ['p', 's1', 's2', 's3', 'f0', 'f1', 'f2', 'hold', 'in', 'ax', 'qa', 'fi', 'pk', 'load'], RED); g.group('Results', ['model', 'static', 'view', 'A', 'B', 'qA', 'qB', 'line', 'plot', 'ref', 'mx', 'p1', 'p2'], PURPLE);
  onlyResult(g); return { project: g.p, expected: [g.exp('Ring stress inside p (b² + a²)/(b² − a²)', 'mx', 2, 'first', 50 * (80 ** 2 + 50 ** 2) / (80 ** 2 - 50 ** 2), 0.02, 'MPa')] };
}

function beamOpening(): Built {
  const g = new GB('Beam with a web opening in solids', 'Half of a simply supported beam with a round hole in its web, cut at midspan. Shear makes the web bend around the hole, which beam theory does not show.');
  g.slider('L', 'Span [mm]', 0, 0, 2400, 1000, 8000, 100); g.slider('x', 'Hole from the support [mm]', 0, 1.1, 500, 200, 3000, 50); g.slider('d', 'Hole diameter [mm]', 0, 2.2, 160, 40, 500, 10); g.slider('q', 'Load on the beam [kN]', 0, 3.3, 200, 0, 2000, 10);
  factor(g, 1, 6.6); half(g, 'Lh', 'L', 1, 0, 'Half the span'); half(g, 'r', 'd', 1, 2.2, 'Radius'); g.n('sec', 'fe.sec.i', 1, 3.4, { consts: { Depth: 300, Width: 150, Web: 12, Flange: 16 } });
  g.n('e', 'vec.point', 2, 0, { label: 'Midspan' }); g.w('Lh', 'e', 'X'); scaled(g, 'em', 'e', 3, 0, 'Midspan in model units'); g.n('ln', 'crv.line', 4, 0, { consts: { A: '0, 0, 0' }, label: 'Axis' }); g.w('em', 'ln', 'B'); g.n('mem', 'solid.member', 5, 0); g.w('sec', 'mem', 'Section').w('ln', 'mem', 'Line');
  g.n('hc', 'vec.point', 2, 2, { consts: { Y: 100 }, label: 'Center of the hole' }); g.w('x', 'hc', 'X'); g.n('pl', 'plane.normal', 3, 2, { consts: { Normal: '0, -1, 0' }, label: 'Plane of the web' }); g.w('hc', 'pl', 'Origin'); g.n('cyl', 'solid.cylinder', 4, 2, { consts: { Height: 200, Segments: 96 }, label: 'Hole' }); g.w('pl', 'cyl', 'Plane').w('r', 'cyl', 'Radius'); scaled(g, 'hole', 'cyl', 5, 2, 'Hole in model units');
  g.n('cut', 'solid.difference', 6, 0, { label: 'Beam minus hole' }); g.w('mem', 'cut', 'A').w('hole', 'cut', 'B'); g.n('mesh', 'fe.solid.mesh', 7, 0, { consts: { ID: 'beam', Through: 1, Size: 0.05 } }); g.w('cut', 'mesh', 'Mesh');
  g.n('s0', 'plane.normal', 7, 5, { consts: { Origin: '0, 0, 0', Normal: '1, 0, 0' }, label: 'Plane of the end' }); g.n('s1', 'plane.normal', 7, 6.2, { consts: { Normal: '1, 0, 0' }, label: 'Plane of midspan' }); g.w('em', 's1', 'Origin');
  g.n('f0', 'fe.solid.pick', 8, 5, { label: 'End face' }); g.w('mesh', 'f0', 'Elements').w('s0', 'f0', 'Plane'); g.n('f1', 'fe.solid.pick', 8, 7.6, { label: 'Midspan face' }); g.w('mesh', 'f1', 'Elements').w('s1', 'f1', 'Plane');
  g.n('h0', 'fe.solid.hold', 9, 5, { consts: { Conditions: 'uy uz' }, label: 'End plate on a bearing' }); g.w('f0', 'h0', 'Faces'); g.n('h1', 'fe.solid.hold', 9, 7, { consts: { Conditions: 'normal' }, label: 'Symmetry at midspan' }); g.w('f1', 'h1', 'Faces');
  g.n('ft', 'fe.solid.pick', 8, 1.6, { label: 'Top of the flange' }); g.w('mesh', 'ft', 'Elements');
  // A point high above the beam: the nearest face is the top of the flange.
  g.n('bp', 'vec.point', 5, 5, { consts: { Z: 1000 }, label: 'Above the beam' }); g.w('x', 'bp', 'X'); scaled(g, 'bm', 'bp', 6, 5, 'Point above the beam'); g.w('bm', 'ft', 'Point');
  g.n('F0', 'math.expr', 7, 10.4, { state: { expr: '-q/2' }, label: 'Half the load' }); g.w('q', 'F0', 'q'); g.n('F', 'vec.vector', 8, 0, { label: 'Force' }); g.w('F0', 'F', 'Z'); g.n('load', 'fe.solid.force', 9, 1.6); g.w('ft', 'load', 'Faces').w('F', 'load', 'Force');
  g.n('model', 'fe.assemble', 10, 2); g.w('mesh', 'model', 'Elements').w('h0', 'model', 'Supports').w('h1', 'model', 'Supports').w('load', 'model', 'Loads'); g.n('static', 'fe.static', 11, 2); g.w('model', 'static', 'Model'); g.n('view', 'fe.view', 12, 0, { state: { contour: 'vonMises', reactions: false, supports: false, loads: false } }); g.w('static', 'view', 'Result');
  g.n('sum', 'fe.res.solidcheck', 12, 1.4); g.w('static', 'sum', 'Result'); g.n('pt', 'param.panel', 13, 1.4, { label: 'Summary', w: 420, h: 260 }); g.w('sum', 'pt', 'Data'); g.n('react', 'fe.res.react', 12, 5.4); g.w('static', 'react', 'Result'); g.n('pr', 'param.panel', 13, 6.6, { label: 'Reaction of one end [kN]', w: 220, h: 46 }); g.w('react', 'pr', 'Data', 'Sum'); g.n('pd', 'param.panel', 13, 8, { label: 'Largest displacement [mm]', w: 220, h: 46 }); g.w('static', 'pd', 'Data', 'Max Displacement');
  g.group('Body', ['L', 'x', 'd', 'k', 'Lh', 'r', 'sec', 'e', 'em', 'ln', 'mem', 'hc', 'pl', 'cyl', 'hole', 'cut', 'mesh'], BLUE); g.group('Support and load', ['q', 's0', 's1', 'f0', 'f1', 'h0', 'h1', 'bp', 'bm', 'ft', 'F0', 'F', 'load'], RED); g.group('Results', ['model', 'static', 'view', 'sum', 'pt', 'react', 'pr', 'pd'], PURPLE);
  const A = 2 * 150 * 16 + 268 * 12; onlyResult(g); return { project: g.p, expected: [g.exp('Volume of half the beam less the hole', 'mesh', 3, 'first', (A * 1200 - Math.PI * 80 ** 2 * 12) * 1e-9, 1e-3, 'm³'), g.exp('Reaction of one end = half the load', 'react', 3, 'first', 100, 1e-6, 'kN', 'z')] };
}

export const SOLID_TEMPLATES: Template[] = [
  { id: 'solid-plate-hole', title: 'Plate with a hole in tension', group: 'Complete models', summary: 'Solid body from shapes, meshed by itself, with the stress at the hole.', build: plateHole },
  { id: 'solid-bracket', title: 'Bracket with two bolt holes', group: 'Complete models', summary: 'Solid steel angle held at its holes, with a force on the shelf.', build: bracket, remarks: /^The largest stress/ },
  { id: 'solid-pipe', title: 'Thick pipe under pressure', group: 'Complete models', summary: 'Quarter model with symmetry; stress across the wall against Lamé.', build: thickPipe },
  { id: 'solid-beam-opening', title: 'Beam with a web opening in solids', group: 'Complete models', summary: 'Half a beam cut from an I section, with a round hole in the web.', build: beamOpening },
];
