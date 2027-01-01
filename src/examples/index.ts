/**
 * Example gallery. Every example is built in code as an ordinary project
 * (the same data a saved .nodal file contains), with a short explanation and
 * the key results a user should see. tests/examples.test.ts opens and runs
 * every one of them and checks those results.
 */
import { makeNode, emptyProject, registry, newId } from '../core/graph';
import { tidy } from '../ui/untangle';
import type { NodeData, ProjectFile } from '../core/types';
import { BENCHMARKS } from '../verify/load';
import { outlineProperties } from '../fe/outline';
import { findPrecast } from '../design/precast';

export interface Expected { label: string; node: string; out: number; pick: 'first' | 'max' | 'min' | 'absmax' | 'count'; comp?: 'x' | 'y' | 'z'; value: number; tol: number; unit: string }
export interface Example { id: string; title: string; group: string; summary: string; description: string; benchmark?: string; build: () => { project: ProjectFile; expected: Expected[] } }

/** Small builder for laying out example graphs on a column/row grid. */
export class GB {
  p: ProjectFile;
  ids: Record<string, string> = {};
  constructor(name: string, description: string, units: 'SI' | 'US' = 'SI') { this.p = emptyProject(name); this.p.description = description; this.p.units = units; }
  n(key: string, type: string, col: number, row: number, init: Partial<NodeData> = {}): string {
    const def = registry.get(type);
    if (!def) throw new Error(`Example uses unknown component ${type}`);
    const node = makeNode(type, 40 + col * 205, 40 + row * 66, { ...init, id: 'ex_' + key } as any);
    if (init.state) node.state = { ...JSON.parse(JSON.stringify(def.state ?? {})), ...init.state };
    this.p.graph.nodes.push(node); this.ids[key] = node.id;
    return key;
  }
  slider(key: string, label: string, col: number, row: number, value: number, min: number, max: number, step = 0.1, integer = false): string { return this.n(key, 'param.slider', col, row, { label, state: { value, min, max, step, integer } }); }
  /** Wire output `out` of `from` to input `inp` (name or index) of `to`. */
  w(from: string, to: string, inp: string | number = 0, out: string | number = 0): this {
    const a = this.p.graph.nodes.find(n => n.id === this.ids[from])!, b = this.p.graph.nodes.find(n => n.id === this.ids[to])!;
    const da = registry.get(a.type)!, db = registry.get(b.type)!;
    const outs = da.ports ? da.ports(a, this.p).outputs : da.outputs, ins = db.ports ? db.ports(b, this.p).inputs : db.inputs;
    const oi = typeof out === 'number' ? out : outs.findIndex(p => p.name === out), ii = typeof inp === 'number' ? inp : ins.findIndex(p => p.name === inp);
    if (oi < 0 || ii < 0 || oi >= outs.length || ii >= ins.length) throw new Error(`Example wiring error: ${from}.${out} -> ${to}.${inp}`);
    this.p.graph.wires.push({ id: newId('w'), from: a.id, out: oi, to: b.id, inp: ii });
    return this;
  }
  group(label: string, keys: string[], color: string): void { this.p.graph.groups.push({ id: newId('g'), label, color, nodes: keys.map(k => this.ids[k]) }); }
  note(col: number, row: number, text: string, w = 300, h = 90): void { const n = makeNode('param.note', 40 + col * 205, 40 + row * 66, { w, h }); n.state = { text }; this.p.graph.nodes.push(n); }
  exp(label: string, node: string, out: number, pick: Expected['pick'], value: number, tol: number, unit: string, comp?: 'x' | 'y' | 'z'): Expected { return { label, node: this.ids[node], out, pick, value, tol, unit, comp }; }
}
export const BLUE = '#4f8ef7', GREEN = '#3fae6b', RED = '#d4504c', PURPLE = '#9b7fd1', ORANGE = '#e0703a';

function quickFrame() {
  const g = new GB('Quick start: a small steel building', 'Two bays, three stories, floor loads and wind. Drag the sliders: the building, its moments and its sway change with them. Switch on the preview of "Sway" (and off that of "Moments") to see the first mode move.');
  g.slider('ns', 'Stories', 0, 0, 3, 1, 8, 1, true); g.slider('h', 'Story height [m]', 0, 1.2, 3.5, 2.5, 5, 0.1); g.slider('q', 'Floor load [kN/m]', 0, 6.2, 20, 0, 60, 1); g.slider('w', 'Wind on columns [kN/m]', 0, 7.7, 2, 0, 8, 0.5);
  g.n('grid', 'fe.gen.frame', 1, 0, { consts: { 'Bays X': 2, 'Bays Y': 1, 'Bay X': 6, 'Bay Y': 5 } }); g.w('ns', 'grid', 'Stories').w('h', 'grid', 'Height');
  g.n('sc', 'fe.sec.rhs', 1, 3.1, { consts: { Width: 300, Depth: 300, Thickness: 12 }, label: 'Column section' }); g.n('sb', 'fe.sec.i', 1, 4.6, { consts: { Depth: 360, Width: 170, Web: 8, Flange: 12.7 }, label: 'Beam section' });
  g.n('col', 'fe.beam', 2, 0, { consts: { ID: 'column' }, label: 'Columns' }); g.w('grid', 'col', 'Curve', 'Columns').w('sc', 'col', 'Section');
  g.n('beam', 'fe.beam', 2, 2.8, { consts: { ID: 'beam' }, label: 'Beams' }); g.w('grid', 'beam', 'Curve', 'Beams X').w('grid', 'beam', 'Curve', 'Beams Y').w('sb', 'beam', 'Section');
  g.n('sup', 'fe.support', 3, 0, { consts: { Conditions: 'fixed' }, label: 'Column bases' }); g.w('grid', 'sup', 'Point', 'Bases');
  g.n('neg', 'math.neg', 1, 6.2); g.w('q', 'neg', 'X'); g.n('vq', 'vec.vector', 2, 6.2); g.w('neg', 'vq', 'Z'); g.n('lq', 'fe.load.line', 3, 4.6, { consts: { IDs: 'beam', Case: 'Floors and wind' }, label: 'Floor load' }); g.w('vq', 'lq', 'Load');
  g.n('vw', 'vec.vector', 2, 7.7); g.w('w', 'vw', 'X'); g.n('lw', 'fe.load.line', 3, 6.7, { consts: { IDs: 'column', Case: 'Floors and wind' }, label: 'Wind' }); g.w('vw', 'lw', 'Load');
  g.n('model', 'fe.assemble', 4, 1.6); g.w('col', 'model', 'Elements').w('beam', 'model', 'Elements').w('sup', 'model', 'Supports').w('lq', 'model', 'Loads').w('lw', 'model', 'Loads');
  g.n('static', 'fe.static', 5, 0.4); g.w('model', 'static', 'Model'); g.n('view', 'fe.view', 6, 0, { state: { diagram: 'My', values: false, reactions: false }, label: 'Moments' }); g.w('static', 'view', 'Result');
  g.n('react', 'fe.res.react', 6, 1.4); g.w('static', 'react', 'Result'); g.n('xyz', 'vec.devector', 7, 1.4, { label: 'Sum of the reactions' }); g.w('react', 'xyz', 'Vector', 'Sum'); g.n('sum', 'param.panel', 8, 1.4, { label: 'Vertical [kN]', w: 130, h: 46 }); g.w('xyz', 'sum', 'Data', 'Z');
  g.n('mass', 'fe.masssource', 3, 8.8, { consts: { Cases: ['Floors and wind'], Factors: [1] }, label: 'Mass: elements and floor load' }); g.w('mass', 'model', 'Loads');
  g.n('modal', 'fe.modal', 5, 4.4, { consts: { Modes: 3 } }); g.w('model', 'modal', 'Model'); g.n('sway', 'fe.view', 6, 4.4, { state: { animate: true, loads: false, undeformed: true }, label: 'Sway', preview: false }); g.w('modal', 'sway', 'Result');
  g.group('Building', ['ns', 'h', 'grid', 'sc', 'sb', 'col', 'beam'], GREEN); g.group('Supports and loads', ['q', 'w', 'neg', 'vq', 'vw', 'sup', 'lq', 'lw', 'mass'], RED); g.group('Analysis and results', ['model', 'static', 'view', 'react', 'xyz', 'sum', 'modal', 'sway'], PURPLE);
  // Three floors with 2 × 12 + 3 × 5 m of beams each, and six columns of 10.5 m in the wind.
  return { project: g.p, expected: [g.exp('Vertical reactions = floor load × length of the beams', 'react', 3, 'first', 20 * 3 * 39, 1e-9, 'kN', 'z'), g.exp('Horizontal reactions = −wind × length of the columns', 'react', 3, 'first', -2 * 6 * 10.5, 1e-9, 'kN', 'x')] };
}
function quickTruss() {
  const g = new GB('Quick start: a simple truss', 'Three bars, two supports and one load. Drag the sliders and watch the forces change.');
  g.slider('span', 'Span [m]', 0, 0, 6, 2, 12); g.slider('height', 'Height [m]', 0, 1, 3, 1, 6); g.slider('load', 'Load [kN]', 0, 6.5, 10, 0, 100, 1);
  g.n('half', 'math.div', 1, 0.5, { consts: { B: 2 } }).toString(); g.w('span', 'half', 'A');
  g.n('A', 'vec.point', 1, 2, { label: 'Left support' }); g.n('B', 'vec.point', 1, 3.6, { label: 'Right support' }); g.n('C', 'vec.point', 2, 0.5, { label: 'Apex' });
  g.w('span', 'B', 'X').w('half', 'C', 'X').w('height', 'C', 'Z');
  g.n('l1', 'crv.line', 3, 0); g.n('l2', 'crv.line', 3, 1.3); g.n('l3', 'crv.line', 3, 2.6);
  g.w('A', 'l1', 'A').w('C', 'l1', 'B').w('C', 'l2', 'A').w('B', 'l2', 'B').w('A', 'l3', 'A').w('B', 'l3', 'B');
  g.n('sec', 'fe.sec.tube', 3, 4, { consts: { Diameter: 114.3, Thickness: 5 } });
  g.n('truss', 'fe.truss', 4, 1); for (const l of ['l1', 'l2', 'l3']) g.w(l, 'truss', 'Curve'); g.w('sec', 'truss', 'Section');
  g.n('sA', 'fe.support', 4, 3.2, { consts: { Conditions: 'ux uy uz' }, label: 'Pin' }); g.n('sB', 'fe.support', 4, 4.7, { consts: { Conditions: 'uy uz' }, label: 'Roller' }); g.n('sC', 'fe.support', 4, 6.2, { consts: { Conditions: 'uy' }, label: 'Keep in plane' });
  g.w('A', 'sA', 'Point').w('B', 'sB', 'Point').w('C', 'sC', 'Point');
  g.n('neg', 'math.neg', 1, 6.5); g.w('load', 'neg', 'X'); g.n('F', 'vec.vector', 2, 6.5); g.w('neg', 'F', 'Z');
  g.n('pl', 'fe.load.point', 4, 7.7); g.w('C', 'pl', 'Point').w('F', 'pl', 'Force');
  g.n('model', 'fe.assemble', 5, 3); g.w('truss', 'model', 'Elements'); for (const s of ['sA', 'sB', 'sC']) g.w(s, 'model', 'Supports'); g.w('pl', 'model', 'Loads');
  g.n('static', 'fe.static', 6, 3); g.w('model', 'static', 'Model');
  g.n('view', 'fe.view', 7, 2, { state: { diagram: 'N', sections: true } }); g.w('static', 'view', 'Result');
  g.n('axial', 'fe.res.axial', 7, 4); g.w('static', 'axial', 'Result');
  g.n('panel', 'param.panel', 8, 4, { label: 'Bar forces [kN]', w: 190, h: 90 }); g.w('axial', 'panel', 'Data');
  g.group('Geometry', ['span', 'height', 'half', 'A', 'B', 'C', 'l1', 'l2', 'l3'], GREEN); g.group('Structure', ['sec', 'truss', 'sA', 'sB', 'sC', 'pl', 'model', 'static'], RED); g.group('Results', ['view', 'axial', 'panel'], PURPLE);
  return { project: g.p, expected: [g.exp('Rafter force −P/(2 sin α)', 'axial', 0, 'min', -10 / (2 * Math.sin(Math.atan(3 / 3))), 1e-9, 'kN'), g.exp('Tie force P·L/(4h)', 'axial', 0, 'max', 10 * 6 / (4 * 3), 1e-9, 'kN')] };
}

/** Planar truss in the X-Z plane from sliders; shared by the bridge and the sizing example. */
export function trussBridge(g: GB, span: number, depth: number, panels: number, groupIds: boolean) {
  g.slider('span', 'Span [m]', 0, 0, span, 8, 60, 1); g.slider('depth', 'Depth [m]', 0, 1, depth, 1, 8); g.slider('panels', 'Panels', 0, 2, panels, 2, 20, 1, true); g.slider('load', 'Load per node [kN]', 0, 9, 50, 0, 300, 5);
  g.n('end', 'vec.point', 1, 0); g.w('span', 'end', 'X');
  g.n('base', 'crv.line', 2, 0, { consts: { A: '0, 0, 0' } }); g.w('end', 'base', 'B');
  g.n('div', 'crv.divide', 3, 0); g.w('base', 'div', 'Curve').w('panels', 'div', 'Count');
  g.n('up', 'vec.unitz', 1, 1.3); g.w('depth', 'up', 'Factor');
  g.n('top', 'xform.move', 4, 1.2, { label: 'Top chord nodes' }); g.w('div', 'top', 'Geometry', 'Points').w('up', 'top', 'Motion');
  g.n('botPl', 'crv.polyline', 5, 0); g.w('div', 'botPl', 'Vertices', 'Points'); g.n('botSeg', 'crv.explode', 6, 0, { label: 'Bottom chord' }); g.w('botPl', 'botSeg', 'Curve');
  g.n('topPl', 'crv.polyline', 5, 1.3); g.w('top', 'topPl', 'Vertices'); g.n('topSeg', 'crv.explode', 6, 1.3, { label: 'Top chord' }); g.w('topPl', 'topSeg', 'Curve');
  g.n('vert', 'crv.line', 5, 2.8, { label: 'Verticals' }); g.w('div', 'vert', 'A', 'Points').w('top', 'vert', 'B');
  g.n('shift', 'list.shift', 5, 4.3, { consts: { Wrap: false } }); g.w('top', 'shift', 'List');
  g.n('diag', 'crv.line', 6, 4, { label: 'Diagonals', matching: 'shortest' }); g.w('div', 'diag', 'A', 'Points').w('shift', 'diag', 'B');
  g.n('sec', 'fe.sec.tube', 6, 6, { consts: { Diameter: 219.1, Thickness: 8 } });
  const kinds: [string, string, string][] = [['tb', 'botSeg', 'bottom'], ['tt', 'topSeg', 'top'], ['tv', 'vert', 'vertical'], ['td', 'diag', 'diagonal']];
  kinds.forEach(([key, src, id], i) => { g.n(key, 'fe.truss', 7, i * 1.6, { consts: { ID: groupIds ? id : 'T' }, label: `Truss: ${id}` }); g.w(src, key, 'Curve', src.endsWith('Seg') ? 'Segments' : 0); g.w('sec', key, 'Section'); });
  g.n('first', 'list.item', 4, 5.5, { consts: { Index: 0 } }); g.n('last', 'list.item', 4, 6.8, { consts: { Index: -1 } }); g.w('div', 'first', 'List', 'Points').w('div', 'last', 'List', 'Points');
  g.n('sA', 'fe.support', 5, 6, { consts: { Conditions: 'ux uy uz' }, label: 'Pin' }); g.n('sB', 'fe.support', 5, 7.4, { consts: { Conditions: 'uy uz' }, label: 'Roller' }); g.w('first', 'sA', 'Point').w('last', 'sB', 'Point');
  g.n('sY', 'fe.support', 5, 8.8, { consts: { Conditions: 'uy' }, label: 'Keep in plane' }); g.w('div', 'sY', 'Point', 'Points').w('top', 'sY', 'Point');
  g.n('neg', 'math.neg', 1, 9); g.w('load', 'neg', 'X'); g.n('F', 'vec.vector', 2, 9); g.w('neg', 'F', 'Z');
  g.n('pl', 'fe.load.point', 5, 10.3); g.w('div', 'pl', 'Point', 'Points').w('F', 'pl', 'Force');
  g.n('model', 'fe.assemble', 8, 3); for (const [key] of kinds) g.w(key, 'model', 'Elements'); for (const s of ['sA', 'sB', 'sY']) g.w(s, 'model', 'Supports'); g.w('pl', 'model', 'Loads');
  g.group('Parameters', ['span', 'depth', 'panels', 'load'], BLUE); g.group('Geometry', ['end', 'base', 'div', 'up', 'top', 'botPl', 'botSeg', 'topPl', 'topSeg', 'vert', 'shift', 'diag'], GREEN);
}
function bridge() {
  const g = new GB('Parametric truss bridge', 'A planar truss whose span, depth and number of panels are sliders. The panels on the right show the steel weight and the midspan deflection, which move in opposite directions as the depth changes.');
  trussBridge(g, 24, 3, 8, false);
  g.n('static', 'fe.static', 9, 3); g.w('model', 'static', 'Model');
  g.n('view', 'fe.view', 10, 1.5, { state: { diagram: 'N', values: false } }); g.w('static', 'view', 'Result');
  g.n('half', 'math.div', 9, 6, { consts: { B: 2 } }); g.w('span', 'half', 'A'); g.n('mid', 'vec.point', 10, 6); g.w('half', 'mid', 'X');
  g.n('dmid', 'fe.res.at', 11, 5); g.w('static', 'dmid', 'Result').w('mid', 'dmid', 'Point');
  g.n('pm', 'param.panel', 10, 3.5, { label: 'Steel weight [kg]', w: 170, h: 46 }); g.w('model', 'pm', 'Data', 'Mass');
  g.n('pd', 'param.panel', 12, 5, { label: 'Midspan deflection [mm]', w: 190, h: 46 }); g.w('dmid', 'pd', 'Data', 'Magnitude');
  g.group('Results', ['static', 'view', 'half', 'mid', 'dmid', 'pm', 'pd'], PURPLE);
  return { project: g.p, expected: [g.exp('Steel weight', 'model', 2, 'first', 4537.22, 1e-3, 'kg'), g.exp('Midspan deflection', 'dmid', 2, 'first', 18.9646, 1e-3, 'mm')] };
}
function sizing() {
  const g = new GB('Section sizing of a truss', 'Each member group (top chord, bottom chord, verticals, diagonals) gets the lightest tube from a list that keeps the simplified stress utilization below the target. This is a sizing aid based on stress only; it does not check member buckling.');
  trussBridge(g, 24, 3, 8, true);
  g.n('dia', 'math.series', 7, 7.2, { consts: { Start: 60, Step: 20, Count: 12 }, label: 'Tube diameters [mm]' });
  g.n('cand', 'fe.sec.tube', 8, 7.2, { consts: { Thickness: 6 }, label: 'Candidate tubes' }); g.w('dia', 'cand', 'Diameter');
  g.n('size', 'fe.sizing', 9, 3, { consts: { Target: 0.9 } }); g.w('model', 'size', 'Model').w('cand', 'size', 'Sections');
  g.n('view', 'fe.view', 10, 1.5, { state: { utilization: true, values: false, reactions: false } }); g.w('size', 'view', 'Result', 'Result');
  g.n('pm', 'param.panel', 10, 3.6, { label: 'Sized weight [kg]', w: 170, h: 46 }); g.w('size', 'pm', 'Data', 'Mass');
  g.n('pl2', 'param.panel', 10, 5, { label: 'Sizing log', w: 330, h: 110 }); g.w('size', 'pl2', 'Data', 'Log');
  g.group('Sizing', ['dia', 'cand', 'size', 'view', 'pm', 'pl2'], PURPLE);
  return { project: g.p, expected: [g.exp('Sized weight', 'size', 2, 'first', 1012.53, 1e-3, 'kg'), g.exp('Largest utilization is below the target', 'size', 3, 'first', 0.80779, 5e-3, '')] };
}
function portal() {
  const g = new GB('Portal frame building with load combinations', 'Pitched portal frames repeated along a building and tied by eaves and ridge beams. Dead load, roof load and wind are separate load cases; two factored combinations are built from them. Pick the combination and the diagram in the Result View inspector.');
  g.slider('span', 'Span [m]', 0, 0, 12, 6, 30, 0.5); g.slider('eave', 'Eave height [m]', 0, 1, 5, 3, 10); g.slider('rise', 'Ridge rise [m]', 0, 2, 2, 0, 5); g.slider('bays', 'Frames', 0, 3, 4, 2, 12, 1, true); g.slider('spacing', 'Frame spacing [m]', 0, 4, 6, 3, 9, 0.5);
  g.n('half', 'math.div', 1, 0, { consts: { B: 2 } }); g.w('span', 'half', 'A'); g.n('top', 'math.add', 1, 1.6); g.w('eave', 'top', 'A').w('rise', 'top', 'B');
  g.n('b2', 'vec.point', 2, 0, { label: 'Base right' }); g.w('span', 'b2', 'X');
  g.n('e1', 'vec.point', 2, 1.4, { label: 'Eave left' }); g.w('eave', 'e1', 'Z'); g.n('e2', 'vec.point', 2, 2.8, { label: 'Eave right' }); g.w('span', 'e2', 'X').w('eave', 'e2', 'Z');
  g.n('ap', 'vec.point', 2, 4.2, { label: 'Ridge' }); g.w('half', 'ap', 'X').w('top', 'ap', 'Z');
  g.n('c1', 'crv.line', 3, 0, { consts: { A: '0, 0, 0' }, label: 'Column' }); g.w('e1', 'c1', 'B'); g.n('c2', 'crv.line', 3, 1.3, { label: 'Column' }); g.w('b2', 'c2', 'A').w('e2', 'c2', 'B');
  g.n('r1', 'crv.line', 3, 2.6, { label: 'Rafter' }); g.w('e1', 'r1', 'A').w('ap', 'r1', 'B'); g.n('r2', 'crv.line', 3, 3.9, { label: 'Rafter' }); g.w('ap', 'r2', 'A').w('e2', 'r2', 'B');
  g.n('dir', 'vec.unity', 3, 5.6); g.w('spacing', 'dir', 'Factor');
  g.n('arrC', 'xform.arraylinear', 4, 0.4, { label: 'Columns along the building' }); g.w('c1', 'arrC', 'Geometry').w('c2', 'arrC', 'Geometry').w('dir', 'arrC', 'Direction').w('bays', 'arrC', 'Count');
  g.n('arrR', 'xform.arraylinear', 4, 2.8, { label: 'Rafters along the building' }); g.w('r1', 'arrR', 'Geometry').w('r2', 'arrR', 'Geometry').w('dir', 'arrR', 'Direction').w('bays', 'arrR', 'Count');
  g.n('nb', 'math.sub', 3, 7, { consts: { B: 1 } }); g.w('bays', 'nb', 'A');
  g.n('tie', 'crv.linesdl', 4, 5.4, { label: 'Eaves and ridge beams' }); g.w('e1', 'tie', 'Start').w('e2', 'tie', 'Start').w('ap', 'tie', 'Start').w('dir', 'tie', 'Direction').w('spacing', 'tie', 'Length');
  g.n('arrT', 'xform.arraylinear', 5, 5.4); g.w('tie', 'arrT', 'Geometry').w('dir', 'arrT', 'Direction').w('nb', 'arrT', 'Count');
  g.n('secC', 'fe.sec.i', 5, 0, { consts: { Depth: 400, Width: 180, Web: 8.6, Flange: 13.5 }, label: 'Frame section' }); g.n('secT', 'fe.sec.rhs', 5, 7.2, { consts: { Width: 120, Depth: 120, Thickness: 6 }, label: 'Tie section' });
  g.n('bc', 'fe.beam', 6, 0, { consts: { ID: 'col', Size: 1.25 }, label: 'Beam: columns' }); g.w('arrC', 'bc', 'Curve').w('secC', 'bc', 'Section');
  g.n('br', 'fe.beam', 6, 2.6, { consts: { ID: 'raf', Size: 1.6 }, label: 'Beam: rafters' }); g.w('arrR', 'br', 'Curve').w('secC', 'br', 'Section');
  g.n('bt', 'fe.beam', 6, 5.2, { consts: { ID: 'tie' }, label: 'Beam: ties' }); g.w('arrT', 'bt', 'Curve').w('secT', 'bt', 'Section');
  g.n('ends', 'crv.ends', 5, 1.9); g.w('arrC', 'ends', 'Curve'); g.n('sup', 'fe.support', 6, 8, { consts: { Conditions: 'fixed' } }); g.w('ends', 'sup', 'Point', 'Start');
  g.n('dl', 'fe.load.gravity', 7, 6.6, { consts: { Case: 'DL' }, label: 'Dead: self-weight' });
  g.n('rl', 'fe.load.line', 7, 7.9, { consts: { Load: '0, 0, -6', IDs: 'raf', System: 2, Case: 'RL' }, label: 'Roof load on plan' });
  g.n('wl', 'fe.load.line', 7, 9.6, { consts: { Load: '3, 0, 0', IDs: 'col', Case: 'WL' }, label: 'Wind on columns' });
  g.n('k1', 'fe.load.combo', 7, 11.3, { consts: { Name: '1.2DL+1.6RL', Cases: ['DL', 'RL'], Factors: [1.2, 1.6] } }); g.n('k2', 'fe.load.combo', 7, 12.8, { consts: { Name: '1.2DL+RL+WL', Cases: ['DL', 'RL', 'WL'], Factors: [1.2, 1, 1] } });
  g.n('model', 'fe.assemble', 8, 3); for (const k of ['bc', 'br', 'bt']) g.w(k, 'model', 'Elements'); g.w('sup', 'model', 'Supports'); for (const k of ['dl', 'rl', 'wl', 'k1', 'k2']) g.w(k, 'model', 'Loads');
  g.n('static', 'fe.static', 9, 3); g.w('model', 'static', 'Model');
  g.n('view', 'fe.view', 10, 2, { state: { caseIndex: 3, diagram: 'My', values: false, loads: false } }); g.w('static', 'view', 'Result');
  g.n('util', 'fe.res.util', 10, 4); g.w('static', 'util', 'Result'); g.n('pu', 'param.panel', 11, 4, { label: 'Largest utilization (simplified)', w: 210, h: 46 }); g.w('util', 'pu', 'Data', 'Max');
  g.n('pd', 'param.panel', 10, 5.6, { label: 'Largest displacement [mm]', w: 210, h: 46 }); g.w('static', 'pd', 'Data', 'Max Displacement');
  g.group('Parameters', ['span', 'eave', 'rise', 'bays', 'spacing'], BLUE); g.group('Loads and combinations', ['dl', 'rl', 'wl', 'k1', 'k2'], ORANGE); g.group('Results', ['static', 'view', 'util', 'pu', 'pd'], PURPLE);
  return { project: g.p, expected: [g.exp('Largest displacement over all cases', 'static', 1, 'first', 12.7439, 2e-3, 'mm'), g.exp('Largest utilization (simplified stress check)', 'util', 1, 'first', 0.255828, 2e-3, '')] };
}
function spaceTruss() {
  const g = new GB('Space truss roof on a grid', 'A double-layer "square on offset square" space truss. A short Script component writes the bars from the grid size; the rest is ordinary components. The roof stands on its four corners.');
  g.slider('n', 'Bays each way', 0, 0, 6, 2, 12, 1, true); g.slider('a', 'Module [m]', 0, 1, 3, 1, 6, 0.5); g.slider('d', 'Depth [m]', 0, 2, 2, 0.5, 5); g.slider('load', 'Load per top node [kN]', 0, 6, 15, 0, 100, 1);
  g.n('script', 'script.js', 1, 0.5, { label: 'Grid generator', state: { inputs: 'n, a, d', outputs: 'bottom, top, web, topNodes, corners', code: `// Square-on-offset-square double-layer grid.\nconst N = n[0], A = a[0], D = d[0];\nconst B = (i, j) => pt(i * A, j * A, 0), T = (i, j) => pt((i + 0.5) * A, (j + 0.5) * A, D);\nbottom = []; top = []; web = []; topNodes = [];\nfor (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {\n  if (i < N) bottom.push(line(B(i, j), B(i + 1, j)));\n  if (j < N) bottom.push(line(B(i, j), B(i, j + 1)));\n}\nfor (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {\n  topNodes.push(T(i, j));\n  if (i < N - 1) top.push(line(T(i, j), T(i + 1, j)));\n  if (j < N - 1) top.push(line(T(i, j), T(i, j + 1)));\n  for (const [di, dj] of [[0, 0], [1, 0], [1, 1], [0, 1]]) web.push(line(T(i, j), B(i + di, j + dj)));\n}\ncorners = [B(0, 0), B(N, 0), B(N, N), B(0, N)];` } });
  g.w('n', 'script', 0).w('a', 'script', 1).w('d', 'script', 2);
  g.n('sec', 'fe.sec.tube', 2, 4, { consts: { Diameter: 88.9, Thickness: 4 } });
  g.n('truss', 'fe.truss', 3, 0.5); for (const o of [0, 1, 2]) g.w('script', 'truss', 'Curve', o); g.w('sec', 'truss', 'Section');
  g.n('sup', 'fe.support', 3, 3, { consts: { Conditions: 'pinned' } }); g.w('script', 'sup', 'Point', 4);
  g.n('neg', 'math.neg', 1, 6); g.w('load', 'neg', 'X'); g.n('F', 'vec.vector', 2, 6); g.w('neg', 'F', 'Z');
  g.n('pl', 'fe.load.point', 3, 5); g.w('script', 'pl', 'Point', 3).w('F', 'pl', 'Force');
  g.n('model', 'fe.assemble', 4, 2); g.w('truss', 'model', 'Elements').w('sup', 'model', 'Supports').w('pl', 'model', 'Loads');
  g.n('static', 'fe.static', 5, 2); g.w('model', 'static', 'Model');
  g.n('view', 'fe.view', 6, 1, { state: { diagram: 'none', utilization: true, values: false, sections: false } }); g.w('static', 'view', 'Result');
  g.n('axial', 'fe.res.axial', 6, 3); g.w('static', 'axial', 'Result'); g.n('bnd', 'math.bounds', 7, 3); g.w('axial', 'bnd', 'Numbers');
  g.n('pmin', 'param.panel', 8, 2.6, { label: 'Largest compression [kN]', w: 190, h: 46 }); g.w('bnd', 'pmin', 'Data', 'Min'); g.n('pmax', 'param.panel', 8, 4, { label: 'Largest tension [kN]', w: 190, h: 46 }); g.w('bnd', 'pmax', 'Data', 'Max');
  g.n('pd', 'param.panel', 6, 5, { label: 'Largest displacement [mm]', w: 190, h: 46 }); g.w('static', 'pd', 'Data', 'Max Displacement');
  return { project: g.p, expected: [g.exp('Largest displacement', 'static', 1, 'first', 28.6877, 2e-3, 'mm'), g.exp('Largest compression', 'bnd', 1, 'first', -196.795, 2e-3, 'kN')] };
}
function gridshell() {
  const g = new GB('Gridshell form-found with dynamic relaxation', 'A flat grid of slightly slack lines is loaded upward and relaxed: the hanging-chain principle turned upside down gives a compression-friendly shell shape. The found shape is then analyzed as a frame of steel tubes under its own weight and a downward load.');
  g.slider('L', 'Plan size [m]', 0, 0, 16, 6, 40, 1); g.slider('n', 'Grid cells', 0, 1, 10, 4, 24, 1, true); g.slider('slack', 'Slack factor', 0, 2, 1.08, 1.0, 1.3, 0.01); g.slider('q', 'Node load [kN]', 0, 7, 3, 0, 20, 0.5);
  g.n('srf', 'srf.plane', 1, 0); g.w('L', 'srf', 'X Size').w('L', 'srf', 'Y Size');
  g.n('mesh', 'mesh.surface', 2, 0, { preview: false }); g.w('srf', 'mesh', 'Surface').w('n', 'mesh', 'U Count').w('n', 'mesh', 'V Count');
  g.n('edges', 'mesh.edges', 3, 0, { preview: false }); g.w('mesh', 'edges', 'Mesh');
  g.n('naked', 'mesh.naked', 3, 1.3, { preview: false }); g.w('mesh', 'naked', 'Mesh'); g.n('anch', 'crv.ends', 4, 1.3, { label: 'Boundary anchors' }); g.w('naked', 'anch', 'Curve');
  g.n('dr', 'ff.dr', 5, 0, { consts: { Load: '0, 0, 1', Stiffness: 20000 }, label: 'Dynamic Relaxation (load upward)' }); g.w('edges', 'dr', 'Lines').w('anch', 'dr', 'Anchors', 'Start').w('slack', 'dr', 'Rest Factor');
  g.n('sec', 'fe.sec.tube', 5, 4.6, { consts: { Diameter: 139.7, Thickness: 5 } });
  g.n('beam', 'fe.beam', 6, 0.5); g.w('dr', 'beam', 'Curve', 'Lines').w('sec', 'beam', 'Section');
  g.n('sup', 'fe.support', 6, 3.5, { consts: { Conditions: 'pinned' } }); g.w('anch', 'sup', 'Point', 'Start');
  g.n('sw', 'fe.load.gravity', 6, 5); g.n('neg', 'math.neg', 1, 7); g.w('q', 'neg', 'X'); g.n('F', 'vec.vector', 2, 7); g.w('neg', 'F', 'Z');
  g.n('pl', 'fe.load.point', 6, 6.3); g.w('dr', 'pl', 'Point', 'Points').w('F', 'pl', 'Force');
  g.n('model', 'fe.assemble', 7, 2); g.w('beam', 'model', 'Elements').w('sup', 'model', 'Supports').w('sw', 'model', 'Loads').w('pl', 'model', 'Loads');
  g.n('static', 'fe.static', 8, 2); g.w('model', 'static', 'Model');
  g.n('view', 'fe.view', 9, 1, { state: { diagram: 'N', values: false, loads: false, sections: false } }); g.w('static', 'view', 'Result');
  g.n('bb', 'disp.bbox', 6, 8.2, { preview: false }); g.w('dr', 'bb', 'Geometry', 'Points'); g.n('rise', 'vec.devector', 7, 8.2); g.w('bb', 'rise', 'Vector', 'Size');
  g.n('pr', 'param.panel', 8, 8.6, { label: 'Rise of the shell [m]', w: 180, h: 46 }); g.w('rise', 'pr', 'Data', 'Z'); g.n('pd', 'param.panel', 9, 3.6, { label: 'Largest displacement [mm]', w: 190, h: 46 }); g.w('static', 'pd', 'Data', 'Max Displacement');
  g.group('Form-finding', ['srf', 'mesh', 'edges', 'naked', 'anch', 'dr'], ORANGE); g.group('Analysis of the found shape', ['sec', 'beam', 'sup', 'sw', 'pl', 'model', 'static', 'view', 'pd'], RED);
  return { project: g.p, expected: [g.exp('Rise of the found shape', 'rise', 2, 'first', 2.73946, 5e-3, 'm'), g.exp('Largest displacement', 'static', 1, 'first', 0.990678, 1e-2, 'mm')] };
}
function cableNet() {
  const g = new GB('Cable net form-finding', 'A saddle-shaped cable net found with the force density method. The boundary follows a hyperbolic paraboloid (two corners raised); inside, every cable gets the same force density, so the net settles into an equilibrium shape in one linear solve.');
  g.slider('L', 'Plan size [m]', 0, 0, 12, 4, 30, 1); g.slider('h', 'Corner height [m]', 0, 1, 4, 0, 10, 0.5); g.slider('n', 'Cables each way', 0, 2, 12, 4, 30, 1, true); g.slider('q', 'Force density [kN/m]', 0, 3, 5, 0.5, 50, 0.5); g.slider('w', 'Load per node [kN]', 0, 4, 0.5, 0, 5, 0.1);
  g.n('pB', 'vec.point', 1, 0); g.w('L', 'pB', 'X').w('h', 'pB', 'Z'); g.n('pC', 'vec.point', 1, 1.4); g.w('L', 'pC', 'X').w('L', 'pC', 'Y'); g.n('pD', 'vec.point', 1, 2.8); g.w('L', 'pD', 'Y').w('h', 'pD', 'Z');
  g.n('srf', 'srf.4pt', 2, 0.5, { consts: { A: '0, 0, 0' }, preview: false }); g.w('pB', 'srf', 'B').w('pC', 'srf', 'C').w('pD', 'srf', 'D');
  g.n('mesh', 'mesh.surface', 3, 0.5, { preview: false }); g.w('srf', 'mesh', 'Surface').w('n', 'mesh', 'U Count').w('n', 'mesh', 'V Count');
  g.n('edges', 'mesh.edges', 4, 0, { preview: false }); g.w('mesh', 'edges', 'Mesh'); g.n('naked', 'mesh.naked', 4, 1.3); g.w('mesh', 'naked', 'Mesh'); g.n('anch', 'crv.ends', 5, 1.3, { preview: false }); g.w('naked', 'anch', 'Curve');
  g.n('neg', 'math.neg', 1, 4.4); g.w('w', 'neg', 'X'); g.n('F', 'vec.vector', 2, 4.4); g.w('neg', 'F', 'Z');
  g.n('fdm', 'ff.fdm', 6, 0.5); g.w('edges', 'fdm', 'Lines').w('anch', 'fdm', 'Anchors', 'Start').w('q', 'fdm', 'Density').w('F', 'fdm', 'Load');
  g.n('bnd', 'math.bounds', 7, 2.4); g.w('fdm', 'bnd', 'Numbers', 'Forces');
  g.n('p1', 'param.panel', 8, 2, { label: 'Smallest cable force [kN]', w: 190, h: 46 }); g.w('bnd', 'p1', 'Data', 'Min'); g.n('p2', 'param.panel', 8, 3.4, { label: 'Largest cable force [kN]', w: 190, h: 46 }); g.w('bnd', 'p2', 'Data', 'Max');
  g.group('Boundary', ['pB', 'pC', 'pD', 'srf', 'mesh', 'edges', 'naked', 'anch'], GREEN);
  return { project: g.p, expected: [g.exp('Largest cable force', 'bnd', 2, 'first', 5.49487, 2e-3, 'kN'), g.exp('Smallest cable force (all cables stay in tension)', 'bnd', 1, 'first', 5.0001, 2e-3, 'kN')] };
}
function hypar() {
  const g = new GB('Hypar shell roof', 'A hyperbolic paraboloid concrete shell made from four corner points, two of them raised. It is meshed with quadrilateral shell elements, supported along its edges, and loaded by its own weight and a snow-type load on plan. The view shows the von Mises stress on the top surface.');
  g.slider('L', 'Plan size [m]', 0, 0, 10, 4, 30, 1); g.slider('h', 'Corner rise [m]', 0, 1, 3, 0, 8, 0.25); g.slider('t', 'Thickness [mm]', 0, 2, 80, 40, 300, 5); g.slider('size', 'Element size [m]', 0, 3, 0.625, 0.25, 2, 0.125); g.slider('snow', 'Load on plan [kPa]', 0, 4, 1.5, 0, 10, 0.25);
  g.n('pB', 'vec.point', 1, 0); g.w('L', 'pB', 'X').w('h', 'pB', 'Z'); g.n('pC', 'vec.point', 1, 1.4); g.w('L', 'pC', 'X').w('L', 'pC', 'Y'); g.n('pD', 'vec.point', 1, 2.8); g.w('L', 'pD', 'Y').w('h', 'pD', 'Z');
  g.n('srf', 'srf.4pt', 2, 0.5, { consts: { A: '0, 0, 0' }, preview: false }); g.w('pB', 'srf', 'B').w('pC', 'srf', 'C').w('pD', 'srf', 'D');
  g.n('shell', 'fe.shell', 3, 0.5, { preview: false }); g.w('srf', 'shell', 'Geometry').w('t', 'shell', 'Thickness').w('size', 'shell', 'Size');
  g.n('naked', 'mesh.naked', 4, 2, { preview: false }); g.w('shell', 'naked', 'Mesh', 'Mesh'); g.n('ends', 'crv.ends', 5, 2, { preview: false }); g.w('naked', 'ends', 'Curve');
  g.n('sup', 'fe.support', 6, 2, { consts: { Conditions: 'pinned' } }); g.w('ends', 'sup', 'Point', 'Start');
  g.n('sw', 'fe.load.gravity', 5, 3.6); g.n('al', 'fe.load.area', 5, 4.9, { consts: { Projected: true }, label: 'Snow-type load' }); g.w('snow', 'al', 'Pressure');
  g.n('model', 'fe.assemble', 7, 1); g.w('shell', 'model', 'Elements').w('sup', 'model', 'Supports').w('sw', 'model', 'Loads').w('al', 'model', 'Loads');
  g.n('static', 'fe.static', 8, 1); g.w('model', 'static', 'Model');
  g.n('view', 'fe.view', 9, 0.4, { state: { contour: 'vonMises', loads: false, reactions: false, values: false } }); g.w('static', 'view', 'Result');
  g.n('sr', 'fe.res.shell', 9, 2.4); g.w('static', 'sr', 'Result');
  g.n('p1', 'param.panel', 10, 2.4, { label: 'Largest von Mises stress, top [MPa]', w: 230, h: 46 }); g.w('sr', 'p1', 'Data', 'Max'); g.n('pd', 'param.panel', 10, 3.8, { label: 'Largest displacement [mm]', w: 230, h: 46 }); g.w('static', 'pd', 'Data', 'Max Displacement');
  return { project: g.p, expected: [g.exp('Largest displacement', 'static', 1, 'first', 0.339791, 1e-2, 'mm'), g.exp('Largest von Mises stress on the top surface', 'sr', 2, 'first', 0.667961, 1e-2, 'MPa')] };
}
function tower() {
  const g = new GB('Tower with lateral loads and modal analysis', 'A tapered four-legged steel frame tower with ring beams at every level. One branch of the graph applies wind-type lateral loads and solves the statics; the other finds the natural frequencies. Select the Modal view and turn on Animate to see a mode shape move.');
  g.slider('H', 'Height [m]', 0, 0, 30, 10, 80, 1); g.slider('B', 'Base half-width [m]', 0, 1, 4, 1, 10, 0.25); g.slider('b', 'Top half-width [m]', 0, 2, 1.5, 0.5, 6, 0.25); g.slider('n', 'Levels', 0, 3, 8, 3, 20, 1, true); g.slider('wind', 'Wind load per node [kN]', 0, 8, 1, 0, 40, 0.5);
  g.n('topO', 'vec.point', 1, 1); g.w('H', 'topO', 'Z'); g.n('topPl', 'plane.xy', 2, 1); g.w('topO', 'topPl', 'Origin');
  g.n('base', 'crv.polygon', 3, 0, { consts: { Segments: 4 }, preview: false }); g.w('B', 'base', 'Radius'); g.n('top', 'crv.polygon', 3, 1.5, { consts: { Segments: 4 }, preview: false }); g.w('topPl', 'top', 'Plane').w('b', 'top', 'Radius');
  g.n('bp', 'crv.cps', 4, 0, { preview: false }); g.w('base', 'bp', 'Curve'); g.n('tp', 'crv.cps', 4, 1.5, { preview: false }); g.w('top', 'tp', 'Curve');
  g.n('legs', 'crv.line', 5, 0.6, { label: 'Legs' }); g.w('bp', 'legs', 'A').w('tp', 'legs', 'B');
  g.n('div', 'crv.divide', 6, 0.6, { preview: false }); g.w('legs', 'div', 'Curve').w('n', 'div', 'Count');
  g.n('flip', 'tree.flip', 7, 0.6, { label: 'Points by level' }); g.w('div', 'flip', 'Tree', 'Points');
  g.n('rings', 'crv.polyline', 8, 0.6, { consts: { Closed: true }, label: 'Ring beams' }); g.w('flip', 'rings', 'Vertices');
  g.n('len', 'crv.length', 6, 2.4); g.w('legs', 'len', 'Curve'); g.n('hsize', 'math.div', 7, 2.4); g.w('len', 'hsize', 'A').w('n', 'hsize', 'B');
  g.n('secL', 'fe.sec.tube', 7, 4, { consts: { Diameter: 273, Thickness: 10 }, label: 'Leg section' }); g.n('secR', 'fe.sec.tube', 8, 4, { consts: { Diameter: 139.7, Thickness: 6.3 }, label: 'Ring section' });
  g.n('bl', 'fe.beam', 9, 0, { consts: { ID: 'leg' }, label: 'Beam: legs' }); g.w('legs', 'bl', 'Curve').w('secL', 'bl', 'Section').w('hsize', 'bl', 'Size');
  g.n('brg', 'fe.beam', 9, 2.4, { consts: { ID: 'ring' }, label: 'Beam: rings' }); g.w('rings', 'brg', 'Curve').w('secR', 'brg', 'Section');
  g.n('sup', 'fe.support', 9, 4.8, { consts: { Conditions: 'fixed' } }); g.w('bp', 'sup', 'Point');
  g.n('F', 'vec.vector', 8, 7.6); g.w('wind', 'F', 'X'); g.n('pl', 'fe.load.point', 9, 6.2, { consts: { Case: 'Wind' } }); g.w('flip', 'pl', 'Point').w('F', 'pl', 'Force');
  g.n('sw', 'fe.load.gravity', 9, 8, { consts: { Case: 'Dead' } });
  g.n('model', 'fe.assemble', 10, 2); g.w('bl', 'model', 'Elements').w('brg', 'model', 'Elements').w('sup', 'model', 'Supports').w('pl', 'model', 'Loads').w('sw', 'model', 'Loads');
  g.n('static', 'fe.static', 11, 1); g.w('model', 'static', 'Model'); g.n('modal', 'fe.modal', 11, 4.4, { consts: { Modes: 6 } }); g.w('model', 'modal', 'Model');
  g.n('vs', 'fe.view', 12, 0.4, { state: { caseIndex: 0, values: false }, label: 'Static view' }); g.w('static', 'vs', 'Result');
  g.n('vm', 'fe.view', 12, 4.4, { state: { mode: 0, loads: false, reactions: false }, label: 'Modal view', preview: false }); g.w('modal', 'vm', 'Result');
  g.n('f1', 'list.item', 12, 6, { consts: { Index: 0 } }); g.w('modal', 'f1', 'List', 'Frequencies'); g.n('pf', 'param.panel', 13, 6, { label: 'First frequency [Hz]', w: 180, h: 46 }); g.w('f1', 'pf', 'Data');
  g.n('dtop', 'fe.res.at', 12, 2); g.w('static', 'dtop', 'Result').w('topO', 'dtop', 'Point'); g.n('pd', 'param.panel', 13, 2, { label: 'Sway at the top under wind [mm]', w: 220, h: 46 }); g.w('dtop', 'pd', 'Data', 'Magnitude');
  g.group('Geometry', ['topO', 'topPl', 'base', 'top', 'bp', 'tp', 'legs', 'div', 'flip', 'rings', 'len', 'hsize'], GREEN); g.group('Statics', ['static', 'vs', 'dtop', 'pd'], PURPLE); g.group('Dynamics', ['modal', 'vm', 'f1', 'pf'], ORANGE);
  return { project: g.p, expected: [g.exp('First natural frequency', 'f1', 0, 'first', 1.09845, 2e-3, 'Hz'), g.exp('Sway at the top under wind', 'dtop', 2, 'first', 76.1927, 2e-3, 'mm')] };
}
function evolve() {
  const g = new GB('Evolutionary optimization of a beam', 'A simply supported concrete beam under a line load. The optimizer changes the width and depth sliders to minimize the weight, with a penalty whenever the midspan deflection exceeds span/250. Select the Evolutionary Optimizer component and press Run. By hand: the width goes to its lower limit (100 mm) and the depth to about 495 mm, the smallest that satisfies the limit.');
  g.slider('b', 'Width [mm]', 0, 0, 300, 100, 400, 5); g.slider('h', 'Depth [mm]', 0, 1, 600, 200, 800, 5); g.slider('span', 'Span [m]', 0, 2.4, 8, 3, 15, 0.5); g.slider('w', 'Load [kN/m]', 0, 3.8, 20, 0, 80, 1);
  g.n('end', 'vec.point', 1, 2.4); g.w('span', 'end', 'X'); g.n('axis', 'crv.line', 2, 2.4, { consts: { A: '0, 0, 0' } }); g.w('end', 'axis', 'B');
  g.n('sec', 'fe.sec.rect', 2, 0.3); g.w('b', 'sec', 'Width').w('h', 'sec', 'Depth'); g.n('mat', 'fe.material', 2, 1.4, { state: { index: 3 } });
  g.n('beam', 'fe.beam', 3, 1, { consts: { Size: 1 } }); g.w('axis', 'beam', 'Curve').w('sec', 'beam', 'Section').w('mat', 'beam', 'Material');
  g.n('sA', 'fe.support', 3, 3.6, { consts: { Point: '0, 0, 0', Conditions: 'ux uy uz rx' } }); g.n('sB', 'fe.support', 3, 5, { consts: { Conditions: 'uy uz' } }); g.w('end', 'sB', 'Point');
  g.n('neg', 'math.neg', 1, 3.8); g.w('w', 'neg', 'X'); g.n('F', 'vec.vector', 2, 3.8); g.w('neg', 'F', 'Z'); g.n('ll', 'fe.load.line', 3, 6.4); g.w('F', 'll', 'Load');
  g.n('model', 'fe.assemble', 4, 2.5); g.w('beam', 'model', 'Elements').w('sA', 'model', 'Supports').w('sB', 'model', 'Supports').w('ll', 'model', 'Loads');
  g.n('static', 'fe.static', 5, 2.5); g.w('model', 'static', 'Model'); g.n('view', 'fe.view', 6, 1, { state: { diagram: 'My' } }); g.w('static', 'view', 'Result');
  g.n('lim', 'math.expr', 5, 5, { state: { expr: 'L * 1000 / 250' }, label: 'Deflection limit [mm]' }); g.w('span', 'lim', 'L');
  g.n('fit', 'math.expr', 6, 3.6, { state: { expr: 'm + 2000 * max(0, d - lim)' }, label: 'Weight + penalty' }); g.w('model', 'fit', 'm', 'Mass').w('static', 'fit', 'd', 'Max Displacement').w('lim', 'fit', 'lim');
  g.n('opt', 'opt.evolve', 7, 3.6); g.w('fit', 'opt', 'Fitness');
  g.p.graph.nodes.find(n => n.id === g.ids.opt)!.state.genes = [g.ids.b, g.ids.h];
  g.n('pm', 'param.panel', 5, 0.6, { label: 'Weight [kg]', w: 150, h: 46 }); g.w('model', 'pm', 'Data', 'Mass'); g.n('pd', 'param.panel', 6, 5.4, { label: 'Deflection [mm]', w: 150, h: 46 }); g.w('static', 'pd', 'Data', 'Max Displacement');
  return { project: g.p, expected: [g.exp('Starting weight b·h·L·ρ', 'model', 2, 'first', 0.3 * 0.6 * 8 * 2500, 1e-9, 'kg'), g.exp('Starting deflection 5wL⁴/384EI', 'static', 1, 'first', 5 * 20000 * 8 ** 4 / (384 * 33e9 * 0.3 * 0.6 ** 3 / 12) * 1000, 1e-6, 'mm')] };
}
function pushoverFrame() {
  const g = new GB('Pushover of a two-storey steel frame', 'A two-storey, one-bay steel frame with plastic hinges at every element end. The gravity loads (self-weight and 25 kN/m on the beams) are applied first; then a triangular lateral pattern (mass × height) is increased until a mechanism forms, with P-Δ. Move the step slider in the results bar to see the hinges form in order, or press Animate. Nonlinear static analysis for teaching and early design, not an ASCE 41 evaluation.');
  const L = 6, h = 3.5;
  const line = (key: string, a: string, b: string, row: number, label: string) => g.n(key, 'crv.line', 0, row, { consts: { A: a, B: b }, label });
  line('c1', '0, 0, 0', `0, 0, ${h}`, 0, 'Column, ground floor'); line('c2', `${L}, 0, 0`, `${L}, 0, ${h}`, 1.3, 'Column, ground floor');
  line('c3', `0, 0, ${h}`, `0, 0, ${2 * h}`, 2.6, 'Column, first floor'); line('c4', `${L}, 0, ${h}`, `${L}, 0, ${2 * h}`, 3.9, 'Column, first floor');
  line('b1', `0, 0, ${h}`, `${L}, 0, ${h}`, 5.2, 'Beam, first floor'); line('b2', `0, 0, ${2 * h}`, `${L}, 0, ${2 * h}`, 6.5, 'Beam, roof');
  g.n('sc', 'fe.sec.i', 1, 0, { consts: { Depth: 300, Width: 300, Web: 11, Flange: 19 }, label: 'Column section' });
  g.n('sb', 'fe.sec.i', 1, 5, { consts: { Depth: 360, Width: 170, Web: 8, Flange: 12.7 }, label: 'Beam section' });
  g.n('ec', 'fe.beam', 2, 1, { consts: { ID: 'col', Size: 0.875 }, label: 'Beam: columns' }); g.w('c1', 'ec', 'Curve').w('c2', 'ec', 'Curve').w('c3', 'ec', 'Curve').w('c4', 'ec', 'Curve').w('sc', 'ec', 'Section');
  g.n('eb', 'fe.beam', 2, 5.4, { consts: { ID: 'beam', Size: 0.75 }, label: 'Beam: beams' }); g.w('b1', 'eb', 'Curve').w('b2', 'eb', 'Curve').w('sb', 'eb', 'Section');
  g.n('hc', 'fe.hinge', 3, 1, { label: 'Plastic Hinges: columns (P-M)', consts: { Interaction: 1 } }); g.w('ec', 'hc', 'Elements');
  g.n('hb', 'fe.hinge', 3, 5.4, { label: 'Plastic Hinges: beams' }); g.w('eb', 'hb', 'Elements');
  g.n('ms', 'fe.mass', 3, 8.4, { consts: { Mass: 20000 }, label: 'Floor masses (20 t per joint)' });
  g.n('mp', 'param.panel', 2, 8.4, { label: 'Joints', state: { text: `0, 0, ${h}\n${L}, 0, ${h}\n0, 0, ${2 * h}\n${L}, 0, ${2 * h}` }, w: 150, h: 90 }); g.w('mp', 'ms', 'Point');
  g.n('sup', 'fe.support', 3, 10.5, { consts: { Conditions: 'fixed' } }); g.n('bp', 'param.panel', 2, 10.5, { label: 'Bases', state: { text: `0, 0, 0\n${L}, 0, 0` }, w: 150, h: 60 }); g.w('bp', 'sup', 'Point');
  g.n('sw', 'fe.load.gravity', 3, 12, { consts: { Case: 'DL' }, label: 'Self-weight' });
  g.n('ll', 'fe.load.line', 3, 13.3, { consts: { Load: '0, 0, -25', IDs: 'beam', Case: 'DL' }, label: 'Floor load on the beams' });
  g.n('model', 'fe.assemble', 4, 4); g.w('hc', 'model', 'Elements').w('hb', 'model', 'Elements').w('ms', 'model', 'Elements').w('sup', 'model', 'Supports').w('sw', 'model', 'Loads').w('ll', 'model', 'Loads');
  g.n('push', 'fe.pushover', 5, 4, { consts: { Gravity: 'DL', Pattern: 'triangular', Direction: 'x', Control: `0, 0, ${2 * h}`, Target: 400, 'Min Stiffness': -0.5, 'P-Delta': true } }); g.w('model', 'push', 'Model');
  g.n('view', 'fe.view', 6, 1.5, { state: { diagram: 'My', values: false, loads: false, caseIndex: 99 } }); g.w('push', 'view', 'Result');
  g.n('cap', 'fe.capacity', 6, 4); g.w('push', 'cap', 'Result');
  g.n('tab', 'param.panel', 7, 4, { label: 'Capacity curve', w: 560, h: 260 }); g.w('cap', 'tab', 'Data', 'Table');
  g.group('Geometry', ['c1', 'c2', 'c3', 'c4', 'b1', 'b2'], GREEN); g.group('Pushover', ['push', 'view', 'cap', 'tab'], PURPLE);
  return { project: g.p, expected: [g.exp('Peak base shear', 'cap', 4, 'first', 450.06, 0.005, 'kN'), g.exp('Largest value of the Base Shear list', 'push', 1, 'max', 450.06, 0.005, 'kN'), g.exp('Number of steps', 'push', 1, 'count', 9, 0, '')] };
}
function seismicFrame() {
  const g = new GB('Seismic response of a three-storey frame', 'A three-storey steel frame with floor masses. Response Spectrum combines its modes (CQC) for the ASCE 7-16 two-period spectrum with SDS = 1.0 g and SD1 = 0.6 g; Time History runs it through two cycles of a 1 Hz ground acceleration of 0.1 g and then free vibration, with 5 % damping. Move the Frame slider in the results bar, or press Animate. Not a code-compliant seismic design check.');
  const L = 6, h = 3.5, joints: string[] = [];
  for (let i = 0; i < 3; i++) {
    const z0 = i * h, z1 = (i + 1) * h;
    g.n(`cl${i}`, 'crv.line', 0, i * 2.6, { consts: { A: `0, 0, ${z0}`, B: `0, 0, ${z1}` }, label: `Column, storey ${i + 1}` });
    g.n(`cr${i}`, 'crv.line', 0, i * 2.6 + 1.3, { consts: { A: `${L}, 0, ${z0}`, B: `${L}, 0, ${z1}` }, label: `Column, storey ${i + 1}` });
    g.n(`bm${i}`, 'crv.line', 0, 8 + i * 1.3, { consts: { A: `0, 0, ${z1}`, B: `${L}, 0, ${z1}` }, label: `Beam, floor ${i + 1}` });
    joints.push(`0, 0, ${z1}`, `${L}, 0, ${z1}`);
  }
  g.n('sc', 'fe.sec.i', 1, 0, { consts: { Depth: 300, Width: 300, Web: 11, Flange: 19 }, label: 'Column section' });
  g.n('sb', 'fe.sec.i', 1, 8, { consts: { Depth: 360, Width: 170, Web: 8, Flange: 12.7 }, label: 'Beam section' });
  g.n('ec', 'fe.beam', 2, 1, { consts: { ID: 'col', Size: 1.75 }, label: 'Beam: columns' }); for (let i = 0; i < 3; i++) g.w(`cl${i}`, 'ec', 'Curve').w(`cr${i}`, 'ec', 'Curve'); g.w('sc', 'ec', 'Section');
  g.n('eb', 'fe.beam', 2, 8, { consts: { ID: 'beam', Size: 1.5 }, label: 'Beam: beams' }); for (let i = 0; i < 3; i++) g.w(`bm${i}`, 'eb', 'Curve'); g.w('sb', 'eb', 'Section');
  g.n('jp', 'param.panel', 1, 12, { label: 'Floor joints', state: { text: joints.join('\n') }, w: 150, h: 120 });
  g.n('ms', 'fe.mass', 2, 12, { consts: { Mass: 15000 }, label: 'Floor masses (15 t per joint)' }); g.w('jp', 'ms', 'Point');
  g.n('bp', 'param.panel', 1, 15, { label: 'Bases', state: { text: `0, 0, 0\n${L}, 0, 0` }, w: 150, h: 60 }); g.n('sup', 'fe.support', 2, 15, { consts: { Conditions: 'fixed' } }); g.w('bp', 'sup', 'Point');
  g.n('model', 'fe.assemble', 3, 6); g.w('ec', 'model', 'Elements').w('eb', 'model', 'Elements').w('ms', 'model', 'Elements').w('sup', 'model', 'Supports');
  g.n('rsa', 'fe.spectrum', 4, 0, { consts: { SDS: 1, SD1: 0.6, TL: 8, Direction: 'x', Modes: 6 }, preview: false }); g.w('model', 'rsa', 'Model');
  g.n('rtab', 'param.panel', 5, 0, { label: 'Modal participation', w: 600, h: 190 }); g.w('rsa', 'rtab', 'Data', 'Table');
  const rec: string[] = []; for (let i = 0; i <= 40; i++) { const t = i * 0.05; rec.push(`${+t.toFixed(2)}, ${+(0.1 * Math.sin(2 * Math.PI * t)).toFixed(6)}`); }
  rec.push('2.05, 0', '6, 0');
  g.n('rp', 'param.panel', 3, 9, { label: 'Ground acceleration [s, g]', state: { text: rec.join('\n') }, w: 170, h: 120 });
  g.n('tha', 'fe.history', 4, 6, { consts: { Input: 'ground', Direction: 'x', 'Time Step': 0.005, Damping: 0.05, Monitor: `0, 0, ${3 * h}`, 'Monitor Direction': 'ux' } }); g.w('model', 'tha', 'Model').w('rp', 'tha', 'Record');
  g.n('plot', 'disp.plot', 5, 6, { label: 'Roof displacement [mm] against time [s]' }); g.w('tha', 'plot', 'X', 'Time').w('tha', 'plot', 'Y', 'Displacement');
  g.n('view', 'fe.view', 5, 10, { state: { diagram: 'My', values: false, animate: false } }); g.w('tha', 'view', 'Result');
  g.group('Response spectrum', ['rsa', 'rtab'], PURPLE); g.group('Time history', ['rp', 'tha', 'plot', 'view'], BLUE);
  return { project: g.p, expected: [g.exp('Spectrum base shear (CQC)', 'rsa', 1, 'first', 508.47, 0.005, 'kN'), g.exp('Peak roof displacement', 'tha', 4, 'first', 121.83, 0.005, 'mm')] };
}
function steelFrame() {
  const g = new GB('Steel frame: all members checked at once', 'A two-storey steel moment frame with dead, live and wind load. Notional Loads adds the lateral loads for initial imperfections, Direct Analysis makes the second-order analysis with reduced stiffness of AISC 360 Chapter C, and Steel Design checks every member at every station in every combination by AISC 360-22. The colors show the ratio of demand to strength. Type candidate shapes such as W12x40, W14x53 into the Shapes input of Steel Design to let it choose. File → Calculation report prints the table of all members and the governing one of each kind step by step.');
  g.slider('D', 'Dead load on beams [kN/m]', 0, 0, 18, 0, 60, 1); g.slider('Q', 'Live load on beams [kN/m]', 0, 1.2, 14, 0, 60, 1); g.slider('W', 'Wind on columns [kN/m]', 0, 2.4, 5, 0, 20, 0.5);
  g.n('grid', 'fe.gen.frame', 1, 4, { consts: { 'Bays X': 2, 'Bays Y': 1, Stories: 2, 'Bay X': 8, 'Bay Y': 6, Height: 4 } });
  g.n('mat', 'fe.material', 2, 1.4, { state: { index: 2 } }); g.n('sC', 'fe.sec.aisc', 2, 2.7, { consts: { Name: 'W12x45' }, label: 'Column shape' }); g.n('sX', 'fe.sec.aisc', 2, 4.9, { consts: { Name: 'W16x36' }, label: 'Main beam shape' }); g.n('sY', 'fe.sec.aisc', 2, 7.1, { consts: { Name: 'W14x30' }, label: 'Tie beam shape' });
  g.n('col', 'fe.beam', 3, 0, { consts: { ID: 'column', Size: 1 }, label: 'Columns' }); g.w('grid', 'col', 'Curve', 'Columns').w('sC', 'col', 'Section').w('mat', 'col', 'Material');
  g.n('bx', 'fe.beam', 3, 3.6, { consts: { ID: 'beam', Size: 2 }, label: 'Main beams' }); g.w('grid', 'bx', 'Curve', 'Beams X').w('sX', 'bx', 'Section').w('mat', 'bx', 'Material');
  g.n('by', 'fe.beam', 3, 7.2, { consts: { ID: 'tie', Size: 2 }, label: 'Tie beams' }); g.w('grid', 'by', 'Curve', 'Beams Y').w('sY', 'by', 'Section').w('mat', 'by', 'Material');
  g.n('sup', 'fe.support', 3, 10.8, { consts: { Conditions: 'fixed' } }); g.w('grid', 'sup', 'Point', 'Bases');
  for (const [k, row] of [['D', 12.4], ['Q', 14]] as [string, number][]) { g.n('n' + k, 'math.neg', 1, row); g.w(k, 'n' + k, 'X'); g.n('v' + k, 'vec.vector', 2, row); g.w('n' + k, 'v' + k, 'Z'); }
  g.n('vW', 'vec.vector', 2, 15.6); g.w('W', 'vW', 'X');
  g.n('sw', 'fe.load.gravity', 3, 12.2, { consts: { Case: 'D' } }); g.n('lD', 'fe.load.line', 3, 13.6, { consts: { Case: 'D', IDs: 'beam' }, label: 'Dead load' }); g.w('vD', 'lD', 'Load'); g.n('lQ', 'fe.load.line', 3, 15.6, { consts: { Case: 'L', IDs: 'beam' }, label: 'Live load' }); g.w('vQ', 'lQ', 'Load'); g.n('lW', 'fe.load.line', 3, 17.6, { consts: { Case: 'W', IDs: 'column' }, label: 'Wind' }); g.w('vW', 'lW', 'Load');
  g.n('combos', 'fe.load.asce7', 3, 19.6, { consts: { D: 'D', L: 'L', W: 'W' } });
  g.n('notional', 'fe.load.notional', 4, 13); for (const k of ['sw', 'lD', 'lQ', 'lW', 'combos']) g.w(k, 'notional', 'Loads');
  g.n('model', 'fe.assemble', 5, 4); for (const k of ['col', 'bx', 'by']) g.w(k, 'model', 'Elements'); g.w('sup', 'model', 'Supports').w('notional', 'model', 'Loads');
  g.n('dam', 'fe.direct', 6, 4, { preview: false }); g.w('model', 'dam', 'Model');
  g.n('set', 'fe.design.member', 6, 7, { consts: { IDs: 'beam', Braces: [0.25, 0.5, 0.75] }, label: 'Beams braced at quarter points' });
  g.n('design', 'fe.design.steel', 7, 4); g.w('dam', 'design', 'Result').w('set', 'design', 'Settings');
  g.n('view', 'fe.view', 8, 0, { state: { utilization: true, diagram: 'none', values: false, loads: false, reactions: false, caseIndex: 4 } }); g.w('design', 'view', 'Result', 'Result');
  g.n('tab', 'param.panel', 8, 2, { label: 'All members', w: 760, h: 420 }); g.w('design', 'tab', 'Data', 'Table'); g.n('dcr', 'param.panel', 8, 9, { label: 'Largest ratio', w: 170, h: 46 }); g.w('design', 'dcr', 'Data', 'Ratio');
  g.group('Frame', ['grid', 'mat', 'sC', 'sX', 'sY', 'col', 'bx', 'by', 'sup'], BLUE); g.group('Loads', ['D', 'Q', 'W', 'nD', 'nQ', 'vD', 'vQ', 'vW', 'sw', 'lD', 'lQ', 'lW', 'combos', 'notional'], ORANGE); g.group('Analysis and design', ['model', 'dam', 'set', 'design', 'view', 'tab', 'dcr'], PURPLE);
  return { project: g.p, expected: [g.exp('Largest demand over capacity', 'design', 0, 'first', 0.87335, 0.002, ''), g.exp('Members checked', 'design', 3, 'count', 26, 0, ''), g.exp('Every member passes', 'design', 1, 'first', 1, 0, '')] };
}
function damperFrame() {
  const g = new GB('Steel frame with and without viscous dampers', 'The same two-storey steel frame twice: once bare, once with a nonlinear viscous damper in each storey. Both go through the same synthetic ground motion in a nonlinear time history analysis, in which the steel can yield (fiber sections). The dampers cut the roof displacement and take over the energy that the bare frame has to dissipate by yielding. Drag the sliders for the damping coefficient and the peak ground acceleration. For teaching; not a code evaluation.');
  const L = 6, h = 3.5, P = (x: number, k: number) => `${x}, 0, ${k * h}`, list = (key: string, label: string, col: number, row: number, pts: string[]) => g.n(key, 'param.panel', col, row, { label, state: { text: pts.join('\n') }, w: 150, h: 40 + 15 * pts.length });
  g.slider('C', 'Damper coefficient C [kN at 1 m/s]', 0, 0, 250, 0, 1000, 10); g.slider('pga', 'Peak ground acceleration [g]', 0, 1.2, 0.4, 0.1, 1.2, 0.05);
  list('ca', 'Columns: lower ends', 0, 3, [P(0, 0), P(0, 1), P(L, 0), P(L, 1)]); list('cb', 'Columns: upper ends', 0, 5, [P(0, 1), P(0, 2), P(L, 1), P(L, 2)]); list('ba', 'Beams: left ends', 0, 7, [P(0, 1), P(0, 2)]); list('bb', 'Beams: right ends', 0, 9, [P(L, 1), P(L, 2)]); list('da', 'Dampers: lower ends', 0, 11, [P(0, 0), P(0, 1)]); list('db', 'Dampers: upper ends', 0, 13, [P(L, 1), P(L, 2)]);
  g.n('cl', 'crv.line', 1, 3, { label: 'Columns' }); g.w('ca', 'cl', 'A').w('cb', 'cl', 'B'); g.n('bl', 'crv.line', 1, 7, { label: 'Beams' }); g.w('ba', 'bl', 'A').w('bb', 'bl', 'B'); g.n('dl', 'crv.line', 1, 11, { label: 'Dampers' }); g.w('da', 'dl', 'A').w('db', 'dl', 'B');
  g.n('sc', 'fe.sec.i', 1, 5, { consts: { Depth: 260, Width: 260, Web: 10, Flange: 17.5 }, label: 'Column section' }); g.n('sb', 'fe.sec.i', 1, 9, { consts: { Depth: 300, Width: 150, Web: 7.1, Flange: 10.7 }, label: 'Beam section' });
  g.n('ec', 'fe.beam', 2, 3, { consts: { ID: 'col' }, label: 'Beam: columns' }); g.w('cl', 'ec', 'Curve').w('sc', 'ec', 'Section'); g.n('eb', 'fe.beam', 2, 7, { consts: { ID: 'beam' }, label: 'Beam: beams' }); g.w('bl', 'eb', 'Curve').w('sb', 'eb', 'Section');
  g.n('fib', 'fe.fiber.steel', 3, 4, { consts: { Hardening: 0.01, Law: 0, Cells: 6 } }); g.w('ec', 'fib', 'Elements').w('eb', 'fib', 'Elements');
  g.n('dmp', 'fe.link.damper', 2, 11, { consts: { Exponent: 0.5, Spring: 50000 } }); g.w('dl', 'dmp', 'Curve').w('C', 'dmp', 'C');
  g.n('ms', 'fe.mass', 2, 14, { consts: { Mass: 18000 }, label: 'Floor masses (18 t per joint)' }); g.w('cb', 'ms', 'Point');
  g.n('base', 'fe.support', 2, 16, { consts: { Conditions: 'fixed' }, label: 'Bases' });
  g.n('bases', 'param.panel', 1, 15, { label: 'Bases', state: { text: `${P(0, 0)}\n${P(L, 0)}` }, w: 150, h: 60 }); g.w('bases', 'base', 'Point');
  g.n('plane', 'fe.support', 3, 14, { consts: { Conditions: 'uy rx rz' }, label: 'Keep in plane' }); g.w('cb', 'plane', 'Point');
  g.n('dead', 'fe.load.line', 3, 8, { consts: { Load: '0, 0, -58.8', IDs: 'beam', Case: 'D' }, label: 'Weight on the beams' });
  g.n('m1', 'fe.assemble', 4, 2, { label: 'Bare frame' }); g.n('m2', 'fe.assemble', 4, 6, { label: 'Frame with dampers' });
  for (const m of ['m1', 'm2']) g.w('fib', m, 'Elements').w('ms', m, 'Elements').w('base', m, 'Supports').w('plane', m, 'Supports').w('dead', m, 'Loads'); g.w('dmp', 'm2', 'Elements');
  g.n('gm', 'fe.nlmotion', 4, 10, { consts: { Duration: 12, Seed: 3 } }); g.w('pga', 'gm', 'PGA');
  const consts = { Gravity: 'D', Damping: 0.02, Monitor: P(0, 2) };
  g.n('h1', 'fe.nlhistory', 5, 0, { consts, label: 'Bare frame', preview: false }); g.n('h2', 'fe.nlhistory', 5, 7, { consts, label: 'With dampers' }); g.w('m1', 'h1', 'Model').w('m2', 'h2', 'Model').w('gm', 'h1', 'Ground X').w('gm', 'h2', 'Ground X');
  g.n('p1', 'disp.plot', 6, 0, { label: 'Bare frame: roof displacement [mm]' }); g.w('h1', 'p1', 'X', 'Time').w('h1', 'p1', 'Y', 'Displacement'); g.n('p2', 'disp.plot', 6, 3.5, { label: 'With dampers: roof displacement [mm]' }); g.w('h2', 'p2', 'X', 'Time').w('h2', 'p2', 'Y', 'Displacement');
  g.n('loop', 'fe.nlplot', 6, 7, { label: 'Damper force against deformation' }); g.w('h2', 'loop', 'Result'); g.n('sec', 'fe.nlplot', 6, 11, { consts: { What: 'section' }, label: 'Bare frame: moment against curvature' }); g.w('h1', 'sec', 'Result');
  g.n('view', 'fe.view', 7, 0, { state: { diagram: 'none', values: false } }); g.w('h2', 'view', 'Result');
  g.group('Frame', ['ca', 'cb', 'ba', 'bb', 'cl', 'bl', 'sc', 'sb', 'ec', 'eb', 'fib'], GREEN); g.group('Dampers', ['C', 'da', 'db', 'dl', 'dmp'], ORANGE); g.group('Analyses and results', ['m1', 'm2', 'gm', 'h1', 'h2', 'p1', 'p2', 'loop', 'sec', 'view'], PURPLE);
  return { project: g.p, expected: [g.exp('Peak roof displacement, bare frame', 'h1', 3, 'absmax', 118.615, 0.002, 'mm'), g.exp('Peak roof displacement with dampers', 'h2', 3, 'absmax', 42.721, 0.002, 'mm')] };
}
function influenceBeam() {
  const g = new GB('Influence lines of a two-span bridge girder', 'A load of 1 kN moves along a two-span girder. The two Influence Line components show how the moment at a section and the reaction of the middle support change with the position of the load, on the component; the moment is also drawn on the girder in the 3D view. Drag the section slider: near the middle support the line turns mostly negative. Multiply an ordinate by the weight of an axle, or an area by a uniform load, to get the effect of that load. File → Calculation report prints both lines.');
  g.slider('L', 'Span [m]', 0, 0, 20, 8, 40, 1); g.slider('x', 'Section, as a share of the first span', 0, 1.2, 0.4, 0, 1, 0.05);
  g.n('two', 'math.mul', 1, 0, { consts: { B: 2 } }); g.w('L', 'two', 'A'); g.n('xs', 'math.mul', 1, 1.4); g.w('L', 'xs', 'A').w('x', 'xs', 'B');
  g.n('B', 'vec.point', 2, 0, { label: 'Middle support' }); g.w('L', 'B', 'X'); g.n('C', 'vec.point', 2, 1.6, { label: 'Right support' }); g.w('two', 'C', 'X'); g.n('S', 'vec.point', 2, 3.2, { label: 'Section' }); g.w('xs', 'S', 'X');
  g.n('axis', 'crv.line', 3, 0, { consts: { A: '0, 0, 0' } }); g.w('C', 'axis', 'B'); g.n('sec', 'fe.sec.aisc', 3, 1.4, { consts: { Name: 'W36x150' } });
  g.n('girder', 'fe.beam', 4, 0, { consts: { ID: 'girder', Size: 1 } }); g.w('axis', 'girder', 'Curve').w('sec', 'girder', 'Section');
  g.n('sA', 'fe.support', 4, 3.4, { consts: { Point: '0, 0, 0', Conditions: 'ux uy uz rx' }, label: 'Pin' }); g.n('sB', 'fe.support', 4, 4.8, { consts: { Conditions: 'uy uz' }, label: 'Rollers' }); g.w('B', 'sB', 'Point').w('C', 'sB', 'Point');
  g.n('sw', 'fe.load.gravity', 4, 6.2, { consts: { Case: 'DL' } });
  g.n('model', 'fe.assemble', 5, 2); g.w('girder', 'model', 'Elements').w('sA', 'model', 'Supports').w('sB', 'model', 'Supports').w('sw', 'model', 'Loads');
  g.n('ilM', 'fe.influence', 6, 0, { consts: { Response: 'moment' }, label: 'Moment at the section' }); g.w('model', 'ilM', 'Model').w('S', 'ilM', 'Point');
  g.n('ilR', 'fe.influence', 6, 6, { consts: { Response: 'reaction' }, label: 'Middle reaction', preview: false }); g.w('model', 'ilR', 'Model').w('B', 'ilR', 'Point');
  g.n('pm', 'param.panel', 7, 0, { label: 'Largest ordinate [m]', w: 170, h: 46 }); g.w('ilM', 'pm', 'Data', 'Max'); g.n('tab', 'param.panel', 7, 1.4, { label: 'Moment influence line', w: 260, h: 240 }); g.w('ilM', 'tab', 'Data', 'Table');
  g.group('Girder', ['L', 'two', 'B', 'C', 'axis', 'sec', 'girder', 'sA', 'sB', 'sw', 'model'], BLUE); g.group('Influence lines', ['ilM', 'ilR', 'pm', 'tab'], PURPLE);
  // Two equal spans, load at the section x = 0.4 L: M = x(L − x)/L + (x/L) M_B with M_B = −x(L² − x²)/(4L²). The middle reaction is 1 with the load over it.
  const L = 20, x = 8;
  return { project: g.p, expected: [g.exp('Moment ordinate at the section', 'ilM', 3, 'first', x * (L - x) / L - x / L * x * (L * L - x * x) / (4 * L * L), 1e-6, 'm'), g.exp('Middle reaction, load over the support', 'ilR', 3, 'first', 1, 1e-6, '')] };
}
function hl93Girder() {
  const g = new GB('Three-span bridge girder under HL-93', 'The AASHTO LRFD design live load crosses a girder with three spans. Moving Load Envelope finds the largest and smallest moment at every section with the exact position of the truck or tandem, in both directions of travel, with the variable rear axle spacing, the lane load placed only where it adds to the effect, and two trucks for the moment over the piers. The envelope is drawn on the component and on the girder. The Model output carries the two governing positions as load cases, which are analyzed and shown here. Drag Truck position to drive the design truck over the bridge. The values are for one lane; set Distribution on the envelope components for one girder.', 'US');
  g.slider('L1', 'Side spans [ft]', 0, 0, 100, 40, 200, 5); g.slider('L2', 'Main span [ft]', 0, 1.2, 140, 50, 300, 5); g.slider('pos', 'Truck position [ft]', 0, 2.4, 184, 0, 368, 1);
  g.n('x2', 'math.add', 1, 0); g.w('L1', 'x2', 'A').w('L2', 'x2', 'B'); g.n('x3', 'math.add', 1, 1.4); g.w('x2', 'x3', 'A').w('L1', 'x3', 'B');
  g.n('B', 'vec.point', 2, 0, { label: 'Pier 1' }); g.w('L1', 'B', 'X'); g.n('C', 'vec.point', 2, 1.6, { label: 'Pier 2' }); g.w('x2', 'C', 'X'); g.n('D', 'vec.point', 2, 3.2, { label: 'Right abutment' }); g.w('x3', 'D', 'X');
  g.n('s1', 'crv.line', 3, 0, { consts: { A: '0, 0, 0' }, label: 'Span 1' }); g.w('B', 's1', 'B'); g.n('s2', 'crv.line', 3, 1.3, { label: 'Span 2' }); g.w('B', 's2', 'A').w('C', 's2', 'B'); g.n('s3', 'crv.line', 3, 2.6, { label: 'Span 3' }); g.w('C', 's3', 'A').w('D', 's3', 'B');
  g.n('sec', 'fe.sec.i', 3, 4, { consts: { Depth: 66, Width: 20, Web: 0.625, Flange: 1.75 }, label: 'Plate girder' });
  g.n('girder', 'fe.beam', 4, 0, { consts: { ID: 'girder' } }); g.w('s1', 'girder', 'Curve').w('s2', 'girder', 'Curve').w('s3', 'girder', 'Curve').w('sec', 'girder', 'Section');
  g.n('sA', 'fe.support', 4, 3.4, { consts: { Point: '0, 0, 0', Conditions: 'ux uy uz rx' }, label: 'Pin' }); g.n('sB', 'fe.support', 4, 4.8, { consts: { Conditions: 'uy uz' }, label: 'Rollers' }); g.w('B', 'sB', 'Point').w('C', 'sB', 'Point').w('D', 'sB', 'Point');
  g.n('model', 'fe.assemble', 5, 2); g.w('girder', 'model', 'Elements').w('sA', 'model', 'Supports').w('sB', 'model', 'Supports');
  g.n('hl93', 'fe.vehicle', 5, 5, { consts: { Type: 'HL-93' }, label: 'HL-93' }); g.n('truck', 'fe.vehicle', 5, 8.6, { consts: { Type: 'HL-93 truck' }, label: 'Design truck' });
  g.n('envM', 'fe.moving', 6, 0, { consts: { Response: 'moment' }, label: 'Moment envelope' }); g.w('model', 'envM', 'Model').w('hl93', 'envM', 'Vehicles');
  g.n('envR', 'fe.moving', 6, 7, { consts: { Response: 'reaction' }, label: 'Reaction envelope', preview: false }); g.w('model', 'envR', 'Model').w('hl93', 'envR', 'Vehicles');
  g.n('static', 'fe.static', 7, 0, { label: 'Governing positions', preview: false }); g.w('envM', 'static', 'Model', 'Model'); g.n('gov', 'param.panel', 7, 1.6, { label: 'Governing positions', w: 330, h: 150 }); g.w('envM', 'gov', 'Data', 'Governing'); g.n('tab', 'param.panel', 7, 4.4, { label: 'Moment envelope', w: 520, h: 260 }); g.w('envM', 'tab', 'Data', 'Table');
  g.n('step', 'fe.moving.step', 6, 14, { label: 'Truck on the bridge' }); g.w('model', 'step', 'Model').w('truck', 'step', 'Vehicle').w('pos', 'step', 'Position'); g.n('static2', 'fe.static', 7, 14); g.w('step', 'static2', 'Model'); g.n('view', 'fe.view', 8, 14, { state: { diagram: 'My' }, preview: false }); g.w('static2', 'view', 'Result');
  g.group('Girder', ['L1', 'L2', 'x2', 'x3', 'B', 'C', 'D', 's1', 's2', 's3', 'sec', 'girder', 'sA', 'sB', 'model'], BLUE); g.group('Envelopes', ['hl93', 'envM', 'envR', 'static', 'gov', 'tab'], PURPLE); g.group('One position', ['pos', 'truck', 'step', 'static2', 'view'], ORANGE);
  // Reference values of benchmark B91 (search on influence ordinates from the three-moment equation).
  return { project: g.p, expected: [g.exp('Pier moment, two trucks with lane load', 'envM', 5, 'first', -2768.415, 1e-5, 'kip·ft'), g.exp('Pier reaction', 'envR', 3, 'first', 224.5908, 1e-5, 'kip')] };
}
function steelBeam() {
  const g = new GB('Steel beam: from loads to a calculation report', 'A simply supported W18x50 beam with dead and live load. ASCE 7 Combinations factors the load cases, Force Envelope finds the largest moment and shear, and AISC 360 Check compares them with the strength of the beam, braced at its third points. Open File → Calculation report (PDF) to print the model, the loads, the results and every step of the check.');
  g.slider('L', 'Span [m]', 0, 0, 9, 4, 15, 0.5); g.slider('D', 'Dead load [kN/m]', 0, 1.2, 12, 0, 50, 1); g.slider('Q', 'Live load [kN/m]', 0, 2.4, 16, 0, 80, 1);
  g.n('end', 'vec.point', 1, 0); g.w('L', 'end', 'X'); g.n('axis', 'crv.line', 2, 0, { consts: { A: '0, 0, 0' } }); g.w('end', 'axis', 'B'); g.n('sec', 'fe.sec.aisc', 2, 1.4, { consts: { Name: 'W18x50' } }); g.n('mat', 'fe.material', 2, 2.8, { state: { index: 2 } });
  g.n('beam', 'fe.beam', 3, 0, { consts: { ID: 'beam', Size: 1.5 } }); g.w('axis', 'beam', 'Curve').w('sec', 'beam', 'Section').w('mat', 'beam', 'Material');
  g.n('sA', 'fe.support', 3, 3.6, { consts: { Point: '0, 0, 0', Conditions: 'ux uy uz rx' }, label: 'Pin' }); g.n('sB', 'fe.support', 3, 5, { consts: { Conditions: 'uy uz' }, label: 'Roller' }); g.w('end', 'sB', 'Point');
  g.n('nD', 'math.neg', 1, 1.6); g.w('D', 'nD', 'X'); g.n('nQ', 'math.neg', 1, 2.8); g.w('Q', 'nQ', 'X'); g.n('vD', 'vec.vector', 2, 4.2); g.w('nD', 'vD', 'Z'); g.n('vQ', 'vec.vector', 2, 5.6); g.w('nQ', 'vQ', 'Z');
  g.n('sw', 'fe.load.gravity', 3, 6.4, { consts: { Case: 'D' } }); g.n('lD', 'fe.load.line', 3, 7.7, { consts: { Case: 'D' }, label: 'Dead load' }); g.w('vD', 'lD', 'Load'); g.n('lQ', 'fe.load.line', 3, 9.6, { consts: { Case: 'L' }, label: 'Live load' }); g.w('vQ', 'lQ', 'Load');
  g.n('combos', 'fe.load.asce7', 3, 11.5, { consts: { D: 'D', L: 'L' } });
  g.n('model', 'fe.assemble', 4, 2); g.w('beam', 'model', 'Elements').w('sA', 'model', 'Supports').w('sB', 'model', 'Supports'); for (const k of ['sw', 'lD', 'lQ', 'combos']) g.w(k, 'model', 'Loads');
  g.n('static', 'fe.static', 5, 2); g.w('model', 'static', 'Model'); g.n('view', 'fe.view', 6, 0, { state: { diagram: 'My', caseIndex: 3 } }); g.w('static', 'view', 'Result');
  g.n('envM', 'fe.res.envelope', 6, 1.6, { consts: { Force: 'My' }, label: 'Moment envelope' }); g.w('static', 'envM', 'Result'); g.n('envV', 'fe.res.envelope', 6, 4.4, { consts: { Force: 'Vz' }, label: 'Shear envelope' }); g.w('static', 'envV', 'Result');
  g.n('Lb', 'math.div', 6, 7.2, { consts: { B: 3 }, label: 'Unbraced length' }); g.w('L', 'Lb', 'A');
  g.n('check', 'fe.check.aisc', 7, 2); g.w('sec', 'check', 'Section').w('Lb', 'check', 'Lb').w('envM', 'check', 'Mx', 'Highest').w('envV', 'check', 'V', 'Highest');
  g.n('panel', 'param.panel', 8, 2, { label: 'Code check', w: 430, h: 250 }); g.w('check', 'panel', 'Data', 'Report');
  g.group('Beam and loads', ['L', 'D', 'Q', 'end', 'axis', 'sec', 'mat', 'beam', 'sA', 'sB', 'sw', 'lD', 'lQ', 'combos', 'model'], BLUE); g.group('Results and check', ['static', 'view', 'envM', 'envV', 'Lb', 'check', 'panel'], PURPLE);
  // 1.2 D + 1.6 L with the self-weight of the tabulated area at 7850 kg/m³ (material A992).
  const w = 1.2 * (12 + 14.7 * 0.0254 ** 2 * 7850 * 9.80665 / 1000) + 1.6 * 16;
  return { project: g.p, expected: [g.exp('Factored moment wL²/8', 'envM', 3, 'first', w * 81 / 8, 1e-6, 'kN·m'), g.exp('Factored shear wL/2', 'envV', 3, 'first', w * 4.5, 1e-6, 'kN')] };
}
function fiveStory() {
  const g = new GB('Five-story building: seismic forces, spectrum and story drift', 'A steel moment frame building with rigid floors. The dead load becomes mass through Mass Source. ASCE 7 Seismic Load reads the weights of the floors from the model and puts the equivalent lateral forces, with 5 % accidental torsion, on the rigid floors; Add Loads gives them back to the model. The same model goes through a Response Spectrum analysis. Story Results compares the design drifts of both with the allowable 2 % of the story height. Open File → Calculation report (PDF) to print the seismic load calculation.');
  g.slider('ns', 'Stories', 0, 0, 5, 2, 10, 1, true); g.slider('h', 'Story height [m]', 0, 1.2, 4, 3, 5, 0.1); g.slider('q', 'Dead load on beams [kN/m]', 0, 2.4, 30, 5, 60, 1); g.slider('sds', 'SDS [g]', 0, 3.6, 1, 0.2, 2, 0.05); g.slider('sd1', 'SD1 [g]', 0, 4.8, 0.6, 0.1, 1.5, 0.05);
  g.n('grid', 'fe.gen.frame', 1, 0, { consts: { 'Bays X': 3, 'Bays Y': 2, 'Bay X': 7.5, 'Bay Y': 7 } }); g.w('ns', 'grid', 'Stories').w('h', 'grid', 'Height');
  g.n('sc', 'fe.sec.rhs', 1, 3.4, { consts: { Width: 450, Depth: 450, Thickness: 22 }, label: 'Columns: box 450 x 22' }); g.n('sb', 'fe.sec.aisc', 1, 5, { consts: { Name: 'W24x76' }, label: 'Beams: W24x76' });
  g.n('col', 'fe.beam', 2, 0, { consts: { ID: 'column' }, label: 'Columns' }); g.w('grid', 'col', 'Curve', 'Columns').w('sc', 'col', 'Section');
  g.n('bx', 'fe.beam', 2, 2.8, { consts: { ID: 'beam' }, label: 'Beams' }); g.w('grid', 'bx', 'Curve', 'Beams X').w('grid', 'bx', 'Curve', 'Beams Y').w('sb', 'bx', 'Section');
  g.n('sup', 'fe.support', 2, 5.6, { consts: { Conditions: 'fixed' } }); g.w('grid', 'sup', 'Point', 'Bases');
  g.n('lev', 'math.series', 1, 6.6, { label: 'Floor levels' }); g.w('h', 'lev', 'Start').w('h', 'lev', 'Step').w('ns', 'lev', 'Count');
  g.n('dia', 'fe.diaphragm', 2, 7, { consts: { Name: 'Floor' } }); g.w('lev', 'dia', 'Levels');
  g.n('neg', 'math.neg', 1, 8.6); g.w('q', 'neg', 'X'); g.n('vD', 'vec.vector', 1, 9.8); g.w('neg', 'vD', 'Z');
  g.n('sw', 'fe.load.gravity', 2, 8.8, { consts: { Case: 'SW' } }); g.n('lD', 'fe.load.line', 2, 10, { consts: { IDs: ['beam'], Case: 'D' }, label: 'Dead load' }); g.w('vD', 'lD', 'Load');
  g.n('ms', 'fe.masssource', 2, 12, { consts: { Cases: ['D'], Factors: [1] }, label: 'Mass: elements + D' });
  g.n('model', 'fe.assemble', 3, 3); g.w('col', 'model', 'Elements').w('bx', 'model', 'Elements').w('sup', 'model', 'Supports').w('dia', 'model', 'Supports').w('sw', 'model', 'Loads').w('lD', 'model', 'Loads').w('ms', 'model', 'Loads');
  g.n('elf', 'fe.load.seismic', 4, 0, { consts: { R: 8, Ie: 1, System: 0, Direction: 'x', Eccentricity: 0.05, Case: 'Ex', 'Computed Period': true } }); g.w('model', 'elf', 'Model').w('sds', 'elf', 'SDS').w('sd1', 'elf', 'SD1');
  g.n('grav', 'fe.load.combo', 4, 7.5, { consts: { Name: 'D total', Cases: ['SW', 'D'], Factors: [1, 1] } }); g.n('both', 'fe.load.combo', 4, 9.4, { consts: { Name: '1.2D + Ex', Cases: ['SW', 'D', 'Ex'], Factors: [1.2, 1.2, 1] } }); g.n('add', 'fe.addloads', 5, 3); g.w('model', 'add', 'Model').w('elf', 'add', 'Loads').w('grav', 'add', 'Loads').w('both', 'add', 'Loads');
  g.n('static', 'fe.static', 6, 3); g.w('add', 'static', 'Model');
  g.n('rsa', 'fe.spectrum', 5, 9, { consts: { TL: 8, Direction: 'x', Modes: 12, Scale: 0.125 }, label: 'Response Spectrum, scaled by Ie/R', preview: false }); g.w('model', 'rsa', 'Model').w('sds', 'rsa', 'SDS').w('sd1', 'rsa', 'SD1');
  g.n('st1', 'fe.story', 7, 2, { consts: { Case: 'Ex', Cd: 5.5, Allowable: 0.02, Gravity: 'D total' }, label: 'Story drift: equivalent lateral force' }); g.w('static', 'st1', 'Result');
  g.n('st2', 'fe.story', 7, 10, { consts: { Cd: 5.5, Allowable: 0.02 }, label: 'Story drift: response spectrum' }); g.w('rsa', 'st2', 'Result');
  g.n('view', 'fe.view', 7, 0, { state: { diagram: 'My', caseIndex: 2, values: false } }); g.w('static', 'view', 'Result');
  g.n('pe', 'param.panel', 5, 0, { label: 'Equivalent lateral force', w: 520, h: 210 }); g.w('elf', 'pe', 'Data', 'Table'); g.n('p1', 'param.panel', 8, 2, { label: 'Stories, equivalent lateral force', w: 640, h: 230 }); g.w('st1', 'p1', 'Data', 'Table'); g.n('p2', 'param.panel', 8, 10, { label: 'Stories, response spectrum', w: 640, h: 230 }); g.w('st2', 'p2', 'Data', 'Table');
  g.group('Building', ['ns', 'h', 'grid', 'sc', 'sb', 'col', 'bx', 'sup', 'lev', 'dia'], GREEN); g.group('Loads and mass', ['q', 'neg', 'vD', 'sw', 'lD', 'ms', 'sds', 'sd1'], RED); g.group('Model and analyses', ['model', 'elf', 'pe', 'grav', 'both', 'add', 'static', 'rsa'], BLUE); g.group('Story results', ['view', 'st1', 'p1', 'st2', 'p2'], PURPLE);
  // Weight of the floors: dead load on 5 x (3 x 7.5 x 3 + 4 x 14) m of beams, their steel, and the columns down to half of the first story.
  const Lb = 5 * (3 * 22.5 + 4 * 14), beams = Lb * (30 + 22.4 * 0.0254 ** 2 * 7850 * 9.80665 / 1000), columns = 12 * 18 * (0.45 ** 2 - 0.406 ** 2) * 7850 * 9.80665 / 1000, W = beams + columns, T = 1.4 * 0.028 * (20 / 0.3048) ** 0.8;
  return { project: g.p, expected: [g.exp('Base shear Cs W with T = Cu Ta', 'elf', 1, 'first', W * 0.6 / (T * 8), 1e-6, 'kN'), g.exp('Story shear of the first story equals the base shear', 'st1', 4, 'max', W * 0.6 / (T * 8), 1e-6, 'kN'), g.exp('Largest design drift ratio, equivalent lateral force', 'st1', 0, 'max', 0.0131844, 1e-3, ''), g.exp('Largest design drift ratio, response spectrum', 'st2', 0, 'max', 0.0101546, 1e-3, '')] };
}
function corbelSolid() {
  const g = new GB('Concrete corbel in solid elements', 'A column with a haunched corbel, modeled with hexahedra. The corbel is a block between eight corner points whose lower edge rises toward its tip; its divisions match those of the column, so the nodes of the two blocks coincide. A bearing pressure acts on the top of the corbel. The colors show the largest principal stress: tension runs along the top of the corbel into the column, and the haunch is in compression. Drag the slider to change the depth at the tip. The concrete is linear elastic and uncracked, and the stress in the sharp corners grows as the mesh is refined: use such a model to see how forces flow, not to read a peak stress.');
  g.slider('d', 'Depth at the tip [m]', 0, 0, 0.2, 0.1, 0.4, 0.05); g.slider('p', 'Bearing pressure [kN/m²]', 0, 5.6, 1250, 0, 3000, 50);
  g.n('mat', 'fe.material', 2, 0, { state: { index: 3 } });
  g.n('col', 'fe.solid.box', 3, 0, { consts: { Corner: '0, 0, 0', Size: '0.4, 0.4, 1.6', Nx: 4, Ny: 4, Nz: 16, ID: 'column' }, label: 'Column' }); g.w('mat', 'col', 'Material');
  g.n('low', 'math.expr', 1, 0, { state: { expr: '1 - d' }, label: 'Level of the lower edge at the tip' }); g.w('d', 'low', 'd');
  g.n('c0', 'param.panel', 1, 1.6, { label: 'Corners at the column, below', state: { text: '0.4, 0, 0.6' }, w: 150, h: 46 });
  g.n('t1', 'vec.point', 2, 1.6, { consts: { X: 0.8, Y: 0 }, label: 'Tip, below' }); g.w('low', 't1', 'Z'); g.n('t2', 'vec.point', 2, 3.2, { consts: { X: 0.8, Y: 0.4 }, label: 'Tip, below' }); g.w('low', 't2', 'Z');
  g.n('rest', 'param.panel', 1, 3.2, { label: 'Other corners', state: { text: '0.4, 0.4, 0.6\n0.4, 0, 1\n0.8, 0, 1\n0.8, 0.4, 1\n0.4, 0.4, 1' }, w: 150, h: 110 });
  g.n('cor', 'fe.solid.box', 3, 4, { consts: { Nx: 4, Ny: 4, Nz: 4, ID: 'corbel' }, label: 'Corbel' }); g.w('c0', 'cor', 'Corners').w('t1', 'cor', 'Corners').w('t2', 'cor', 'Corners').w('rest', 'cor', 'Corners').w('mat', 'cor', 'Material');
  g.n('f0', 'fe.solid.face', 4, 0, { consts: { Point: '0.2, 0.2, 0' }, label: 'Foot of the column' }); g.w('col', 'f0', 'Elements'); g.n('f1', 'fe.solid.face', 4, 1.6, { consts: { Point: '0.2, 0.2, 1.6' }, label: 'Top of the column' }); g.w('col', 'f1', 'Elements');
  g.n('sup', 'fe.support', 5, 0, { consts: { Conditions: 'ux uy uz' } }); g.w('f0', 'sup', 'Point').w('f1', 'sup', 'Point');
  g.n('load', 'fe.solid.load', 4, 5, { consts: { Point: '0.6, 0.2, 1', Case: 'Bearing' }, label: 'Bearing pressure' }); g.w('p', 'load', 'Pressure');
  g.n('model', 'fe.assemble', 6, 2); g.w('col', 'model', 'Elements').w('cor', 'model', 'Elements').w('sup', 'model', 'Supports').w('load', 'model', 'Loads');
  g.n('static', 'fe.static', 7, 2); g.w('model', 'static', 'Model'); g.n('view', 'fe.view', 8, 0, { state: { contour: 's1', reactions: false, supports: false, values: false } }); g.w('static', 'view', 'Result');
  g.n('react', 'fe.res.react', 8, 1.6); g.w('static', 'react', 'Result'); g.n('res', 'fe.res.solid', 8, 5, { consts: { Quantity: 's1' }, label: 'Principal stress 1' }); g.w('static', 'res', 'Result');
  g.n('ps', 'param.panel', 9, 5, { label: 'Largest tension [MPa]', w: 180, h: 46 }); g.w('res', 'ps', 'Data', 'Max'); g.n('pr', 'param.panel', 9, 1.6, { label: 'Sum of the reactions [kN]', w: 220, h: 46 }); g.w('react', 'pr', 'Data', 'Sum');
  g.group('Solid elements', ['d', 'low', 'c0', 't1', 't2', 'rest', 'mat', 'col', 'cor'], BLUE); g.group('Supports and load', ['f0', 'f1', 'sup', 'p', 'load'], RED); g.group('Results', ['static', 'view', 'react', 'res', 'ps', 'pr'], PURPLE);
  return { project: g.p, expected: [g.exp('Sum of the vertical reactions = 1250 × 0.4 × 0.4', 'react', 3, 'first', 200, 1e-6, 'kN', 'z'), g.exp('Mass of the column and the corbel', 'model', 2, 'first', 2500 * 0.4 * (0.4 * 1.6 + 0.4 * 0.3), 1e-6, 'kg'), g.exp('Largest principal stress of this mesh', 'res', 4, 'first', 3.953, 0.005, 'MPa')] };
}
function stagedGirder() {
  const g = new GB('Bridge girder built in stages, with creep', 'Two precast girders of 25 m stand on their bearings as simple beams and carry their own weight. After 40 days a joint is cast over the pier, which makes them continuous, and 20 days later the deck and the finishes follow. The concrete creeps and shrinks by ACI 209R-92. The girders creep under a load they carried as simple beams, so a moment builds up over the pier although no load is added. Move the Stage slider in the results bar, or press Animate. The plot shows the deflection of the first span through time. Prestress, which works against this moment in real girders, is not included.');
  g.n('girders', 'param.panel', 0, 0, { label: 'Girder ends', state: { text: '0, 0, 0\n26, 0, 0' }, w: 150, h: 60 }); g.n('ends', 'param.panel', 0, 1.6, { label: 'Other ends', state: { text: '25, 0, 0\n51, 0, 0' }, w: 150, h: 60 });
  g.n('l1', 'crv.line', 1, 0, { label: 'Girders' }); g.w('girders', 'l1', 'A').w('ends', 'l1', 'B'); g.n('l2', 'crv.line', 1, 1.6, { consts: { A: '25, 0, 0', B: '26, 0, 0' }, label: 'Joint over the pier' });
  g.n('sec', 'fe.sec.i', 1, 3.2, { consts: { Depth: 1500, Width: 600, Web: 200, Flange: 250 }, label: 'Girder section' }); g.n('mat', 'fe.material', 0, 5, { state: { index: 3 } }); g.n('creep', 'fe.creep.aci209', 1, 5.2, { consts: { Humidity: 70 } }); g.w('mat', 'creep', 'Material');
  g.n('b1', 'fe.beam', 2, 0, { consts: { ID: 'girder', Size: 2.5 }, label: 'Beam: girders' }); g.w('l1', 'b1', 'Curve').w('sec', 'b1', 'Section').w('creep', 'b1', 'Material'); g.n('b2', 'fe.beam', 2, 3.4, { consts: { ID: 'joint' }, label: 'Beam: joint' }); g.w('l2', 'b2', 'Curve').w('sec', 'b2', 'Section').w('creep', 'b2', 'Material');
  g.n('pin', 'fe.support', 2, 6.8, { consts: { Point: '0, 0, 0', Conditions: 'ux uy uz rx' }, label: 'Pin' }); g.n('rp', 'param.panel', 1, 9.4, { label: 'Other bearings', state: { text: '25, 0, 0\n26, 0, 0\n51, 0, 0' }, w: 150, h: 60 }); g.n('rol', 'fe.support', 2, 8.2, { consts: { Conditions: 'uy uz rx' }, label: 'Rollers' }); g.w('rp', 'rol', 'Point');
  g.n('fix2', 'fe.support', 2, 9.6, { consts: { Point: '28.5, 0, 0', Conditions: 'ux' }, label: 'Temporary tie of girder 2, along the bridge' });
  g.n('sw', 'fe.load.gravity', 2, 11, { consts: { Case: 'DL' }, label: 'Self-weight' }); g.n('deck', 'fe.load.line', 2, 12.2, { consts: { Load: '0, 0, -10', Case: 'SDL' }, label: 'Deck and finishes' });
  g.n('model', 'fe.assemble', 3, 3); g.w('b1', 'model', 'Elements').w('b2', 'model', 'Elements').w('pin', 'model', 'Supports').w('rol', 'model', 'Supports').w('fix2', 'model', 'Supports').w('sw', 'model', 'Loads').w('deck', 'model', 'Loads');
  g.n('s1', 'fe.stage', 3, 5.4, { consts: { Name: 'Girders', Days: 40, Add: 'girder', Loads: 'DL', Age: 28 }, label: 'Stage 1: girders on their bearings' }); g.n('s2', 'fe.stage', 3, 8.8, { consts: { Name: 'Joint', Days: 20, Add: 'joint', Age: 3, 'Supports Off': '28.5, 0, 0' }, label: 'Stage 2: joint over the pier' }); g.n('s3', 'fe.stage', 3, 12.2, { consts: { Name: 'Deck', Days: 3650, Loads: 'SDL' }, label: 'Stage 3: deck, then ten years' });
  g.n('run', 'fe.staged', 4, 3, { consts: { Monitor: '12.5, 0, 0', Snapshots: 3 } }); g.w('model', 'run', 'Model').w('s1', 'run', 'Stages').w('s2', 'run', 'Stages').w('s3', 'run', 'Stages');
  g.n('view', 'fe.view', 5, 0, { state: { diagram: 'My', caseIndex: 99, loads: false } }); g.w('run', 'view', 'Result');
  g.n('plot', 'disp.plot', 5, 3, { label: 'Deflection of span 1 [mm] against time [days]' }); g.w('run', 'plot', 'X', 'Days').w('run', 'plot', 'Y', 'Displacement');
  g.n('tab', 'fe.res.table', 5, 8, { consts: { Table: 21 }, label: 'Stages' }); g.w('run', 'tab', 'Result'); g.n('pt', 'param.panel', 6, 8, { label: 'Stages', w: 520, h: 230 }); g.w('tab', 'pt', 'Data');
  g.n('m0', 'fe.res.forces', 5, 11, { consts: { Case: '1 Girders, start (day 0)' }, label: 'Forces at the start' }); g.w('run', 'm0', 'Result'); g.n('m1', 'fe.res.forces', 5, 14, { consts: { Case: '3 Deck, end (day 3710)' }, label: 'Forces after ten years' }); g.w('run', 'm1', 'Result');
  g.n('low', 'math.bounds', 6, 14, { label: 'Smallest and largest moment' }); g.w('m1', 'low', 0, 'My');
  g.group('Girders', ['girders', 'ends', 'l1', 'l2', 'sec', 'mat', 'creep', 'b1', 'b2'], BLUE); g.group('Supports and loads', ['pin', 'rp', 'rol', 'fix2', 'sw', 'deck'], RED); g.group('Construction', ['s1', 's2', 's3', 'run'], ORANGE); g.group('Results', ['view', 'plot', 'tab', 'pt', 'm0', 'm1', 'low'], PURPLE);
  const w = 0.5 * 2500 * 9.80665 / 1000;
  return { project: g.p, expected: [g.exp('Moment at midspan of a girder at the start, wL²/8', 'm0', 4, 'max', w * 625 / 8, 1e-6, 'kN·m'), g.exp('Moment over the pier after ten years', 'm1', 4, 'min', -1011.02, 0.005, 'kN·m')] };
}
function doubleTee() {
  const g = new GB('Prestressed double tee', 'A standard precast floor member, 10 ft wide and 24 in deep (10DT24), on a span of 60 ft. Straight strands with 300 kip after losses run 4 in above the bottom of the stems. The model shows the member in its true shape, the strand as an orange line, and the concrete stresses under service load. Change the span, the live load or the strand height, or choose another shape by name. At the ends the full strand force acts in this model; in a real member it builds up over the transfer length.', 'US');
  g.slider('L', 'Span [ft]', 0, 0, 60, 30, 80, 1); g.slider('q', 'Live load [kip/ft]', 0, 1.4, 0.5, 0, 1.5, 0.05); g.slider('ys', 'Strand height [in]', 0, 2.8, 4, 2, 14, 0.5);
  g.n('sec', 'fe.sec.precast', 0, 4.4, { consts: { Name: '10DT24' }, label: 'Double tee' }); g.n('mat', 'fe.material.custom', 0, 6.4, { consts: { Name: 'Concrete 5 ksi', E: 4287, Nu: 0.2, Density: 150, Strength: 5, Alpha: 6e-6 }, label: 'Concrete, 5 ksi' });
  g.n('end', 'vec.point', 1, 0, { label: 'Other end' }); g.w('L', 'end', 'X'); g.n('axis', 'crv.line', 2, 0, { consts: { A: '0, 0, 0' }, label: 'Axis' }); g.w('end', 'axis', 'B');
  g.n('neg', 'math.neg', 1, 2.6); g.w('q', 'neg'); g.n('vec', 'vec.vector', 2, 2.2, { label: 'Load vector' }); g.w('neg', 'vec', 'Z'); g.n('ecc', 'math.sub', 1, 4.4, { label: 'Eccentricity' }); g.w('sec', 'ecc', 0, 'Bottom').w('ys', 'ecc', 1);
  g.n('beam', 'fe.beam', 3, 0, { consts: { ID: 'dt' } }); g.w('axis', 'beam', 'Curve').w('sec', 'beam', 'Section').w('mat', 'beam', 'Material');
  g.n('e2', 'list.repeat', 2, 5.2, { consts: { Length: 2 }, label: 'Same at both ends' }); g.w('ecc', 'e2', 0);
  g.n('td', 'fe.tendon', 4, 0, { consts: { Shape: 'straight', Force: 300, Area: 1.836, Friction: 0, Wobble: 0 }, label: 'Strands' }); g.w('beam', 'td', 'Elements').w('e2', 'td', 'Eccentricity');
  g.n('pin', 'fe.support', 3, 4, { consts: { Point: '0, 0, 0', Conditions: 'ux uy uz rx' }, label: 'Pin' }); g.n('rol', 'fe.support', 3, 5.4, { consts: { Conditions: 'uy uz rx' }, label: 'Roller' }); g.w('end', 'rol', 'Point');
  g.n('sw', 'fe.load.gravity', 3, 6.8, { consts: { Case: 'D' }, label: 'Self-weight' }); g.n('ll', 'fe.load.line', 3, 8, { consts: { Case: 'L' }, label: 'Live load' }); g.w('vec', 'll', 'Load'); g.n('svc', 'fe.load.combo', 3, 10.4, { consts: { Name: 'Service', Cases: ['D', 'L', 'PT'], Factors: [1, 1, 1] }, label: 'Service load' });
  g.n('model', 'fe.assemble', 5, 0); g.w('td', 'model', 'Elements', 'Elements').w('pin', 'model', 'Supports').w('rol', 'model', 'Supports').w('td', 'model', 'Loads', 'Loads').w('sw', 'model', 'Loads').w('ll', 'model', 'Loads').w('svc', 'model', 'Loads');
  g.n('run', 'fe.static', 6, 0); g.w('model', 'run', 'Model'); g.n('view', 'fe.view', 7, 0, { state: { caseIndex: 3, diagram: 'none', loads: true } }); g.w('run', 'view', 'Result');
  g.n('fib', 'fe.res.fiber', 7, 3.4, { consts: { Case: 'Service' }, label: 'Concrete stresses' }); g.w('run', 'fib', 'Result'); g.n('hi', 'param.panel', 8, 3.4, { label: 'Largest tension [ksi]', w: 170, h: 60 }); g.w('fib', 'hi', 0, 'Highest'); g.n('lo', 'param.panel', 8, 5, { label: 'Largest compression [ksi]', w: 170, h: 60 }); g.w('fib', 'lo', 0, 'Lowest');
  g.group('Double tee', ['L', 'q', 'ys', 'sec', 'mat', 'end', 'axis', 'neg', 'vec', 'ecc', 'e2'], BLUE); g.group('Strands, supports and loads', ['beam', 'td', 'pin', 'rol', 'sw', 'll', 'svc'], RED); g.group('Analysis and results', ['model', 'run', 'view', 'fib', 'hi', 'lo'], PURPLE);
  const s = outlineProperties(findPrecast('10DT24')!.outline), yb = -Math.min(...s.outer.map(q => q[1])), yt = 24 - yb, P = 300, e = yb - 4;
  return { project: g.p, expected: [g.exp('Largest tension, at the top of the ends: P e yt / I − P / A', 'fib', 3, 'first', P * e * yt / s.Iy - P / s.A, 1e-6, 'ksi'), g.exp('Largest compression, at the bottom of the ends', 'fib', 4, 'first', -P * e * yb / s.Iy - P / s.A, 1e-6, 'ksi')] };
}
function benchmarkExample(id: string) {
  const def = BENCHMARKS.find(b => b.id === id)!, index = BENCHMARKS.indexOf(def);
  const g = new GB(`${def.id} ${def.title}`, `${def.description}\n\nReference: ${def.source}`);
  g.n('bm', 'fe.benchmark', 0, 0, { state: { index } });
  const shell = def.group === 'Shells' || def.group === 'Solid elements', modes = def.builder === 'vibration' || def.builder === 'solidModes' || def.builder === 'solidColumn' || (def.builder === 'column' && !def.params.second);
  g.n('view', 'fe.view', 1.3, 0, { state: { contour: shell ? 'disp' : 'none', diagram: shell || modes || def.builder === 'cable' ? 'none' : def.builder === 'triangleTruss' || def.builder === 'tenBarTruss' ? 'N' : 'My', values: !shell, loads: !shell, animate: modes } }); g.w('bm', 'view', 'Result', 'Result');
  g.n('panel', 'param.panel', 0, 2, { label: 'Computed vs reference', w: 520, h: 100 + 36 * def.checks.length }); g.w('bm', 'panel', 'Data', 'Table');
  return { project: g.p, expected: [g.exp('All checks of this benchmark pass', 'bm', 3, 'first', 1, 0, '')] };
}

function compareFrames() {
  const g = new GB('Which frame is lightest?', 'The same four-story steel building three times: a moment frame, one with X-braces and one with chevron braces in the first bay. All share the bay width, the column shape and the beam shape. Compare Designs tries every combination, checks the wind drift of every story and the AISC 360-22 strength of every member, and shows the lightest building that passes at each bay width. Open it, press Run, and click a dot: the model becomes that design.');
  const list = (key: string, label: string, col: number, row: number, names: string[], index: number) => g.n(key, 'param.valuelist', col, row, { label, state: { items: names.map(n => ({ name: n, value: n })), index }, w: 190 });
  g.slider('b', 'Bay width [m]', 0, 0, 8, 4, 14, 0.5); list('sc', 'Column shape', 0, 1.4, ['W10x33', 'W12x53', 'W12x79', 'W14x109', 'W14x159'], 2); list('sb', 'Beam shape', 0, 2.8, ['W12x26', 'W16x36', 'W18x50', 'W21x68', 'W24x94'], 2);
  g.slider('W', 'Wind on columns [kN/m]', 0, 4.4, 4, 0, 20, 0.5); g.slider('D', 'Dead load on beams [kN/m]', 0, 5.6, 16, 0, 60, 1); g.slider('Q', 'Live load on beams [kN/m]', 0, 6.8, 12, 0, 60, 1);
  const ns = 4, H = 3.8;
  g.n('grid', 'fe.gen.frame', 1, 0, { consts: { 'Bays X': 2, 'Bays Y': 1, Stories: ns, 'Bay Y': 6, Height: H } }); g.w('b', 'grid', 'Bay X');
  g.n('mat', 'fe.material', 1, 3, { state: { index: 2 } }); g.n('SC', 'fe.sec.aisc', 1, 4.6, { label: 'Column section' }); g.w('sc', 'SC', 'Name'); g.n('SB', 'fe.sec.aisc', 1, 6.4, { label: 'Beam section' }); g.w('sb', 'SB', 'Name'); g.n('ST', 'fe.sec.aisc', 1, 8.2, { consts: { Name: 'W14x30' }, label: 'Tie beam section' }); g.n('SD', 'fe.sec.aisc', 1, 10, { consts: { Name: 'HSS5x5x5/16' }, label: 'Brace section' });
  g.n('col', 'fe.beam', 2, 0, { consts: { ID: 'column', Size: 1.9 }, label: 'Columns' }); g.w('grid', 'col', 'Curve', 'Columns').w('SC', 'col', 'Section').w('mat', 'col', 'Material');
  g.n('half', 'math.div', 1, 11.8, { consts: { B: 2 }, label: 'Half a bay' }); g.w('b', 'half', 'A');
  g.n('bx', 'fe.beam', 2, 3.6, { consts: { ID: 'beam' }, label: 'Main beams' }); g.w('grid', 'bx', 'Curve', 'Beams X').w('SB', 'bx', 'Section').w('mat', 'bx', 'Material').w('half', 'bx', 'Size');
  g.n('by', 'fe.beam', 2, 7.2, { consts: { ID: 'tie', Size: 3 }, label: 'Tie beams' }); g.w('grid', 'by', 'Curve', 'Beams Y').w('ST', 'by', 'Section').w('mat', 'by', 'Material');
  g.n('sup', 'fe.support', 2, 10.8, { consts: { Conditions: 'fixed' }, label: 'Bases' }); g.w('grid', 'sup', 'Point', 'Bases');
  // Braces: from the foot of each story to its top, in both frames.
  const lines = [0, 6].flatMap(y => Array.from({ length: ns }, (_, k) => [y, k * H] as const)), text = (z: number) => lines.map(([, z0]) => String(Number((z0 + z).toFixed(2)))).join('\n');
  g.n('py', 'param.panel', 2, 12.6, { label: 'Y of the braces', state: { text: lines.map(([y]) => y).join('\n') }, w: 120, h: 150 }); g.n('z0', 'param.panel', 2, 15.2, { label: 'Z of the feet', state: { text: text(0) }, w: 120, h: 150 }); g.n('z1', 'param.panel', 2, 17.8, { label: 'Z of the tops', state: { text: text(H) }, w: 120, h: 150 });
  const pt = (key: string, row: number, x: string | null, z: string, label: string) => { g.n(key, 'vec.point', 3, row, { label, consts: x ? {} : { X: 0 } }); if (x) g.w(x, key, 'X'); g.w('py', key, 'Y').w(z, key, 'Z'); };
  pt('A0', 11, null, 'z0', 'Left foot'); pt('B0', 12.8, 'b', 'z0', 'Right foot'); pt('A1', 14.6, null, 'z1', 'Left top'); pt('B1', 16.4, 'b', 'z1', 'Right top'); pt('M1', 18.2, 'half', 'z1', 'Middle of the beam');
  const brace = (key: string, row: number, label: string, ends: [string, string][]) => { ends.forEach(([a, b], i) => { g.n(key + i, 'crv.line', 4, row + 1.4 * i); g.w(a, key + i, 'A').w(b, key + i, 'B'); }); g.n(key, 'fe.truss', 5, row, { consts: { ID: 'brace' }, label }); ends.forEach((_, i) => g.w(key + i, key, 'Curve')); g.w('SD', key, 'Section').w('mat', key, 'Material'); };
  brace('X', 11, 'X-braces', [['A0', 'B1'], ['B0', 'A1']]); brace('V', 14.6, 'Chevron braces', [['A0', 'M1'], ['B0', 'M1']]);
  // Loads and combinations.
  for (const [k, row] of [['D', 0], ['Q', 1.6]] as [string, number][]) { g.n('n' + k, 'math.neg', 3, row); g.w(k, 'n' + k, 'X'); g.n('v' + k, 'vec.vector', 4, row); g.w('n' + k, 'v' + k, 'Z'); }
  g.n('vW', 'vec.vector', 4, 3.2); g.w('W', 'vW', 'X');
  g.n('sw', 'fe.load.gravity', 5, 0, { consts: { Case: 'D' } }); g.n('lD', 'fe.load.line', 5, 1.4, { consts: { Case: 'D', IDs: 'beam' }, label: 'Dead load' }); g.w('vD', 'lD', 'Load'); g.n('lQ', 'fe.load.line', 5, 3.4, { consts: { Case: 'L', IDs: 'beam' }, label: 'Live load' }); g.w('vQ', 'lQ', 'Load'); g.n('lW', 'fe.load.line', 5, 5.4, { consts: { Case: 'W', IDs: 'column' }, label: 'Wind' }); g.w('vW', 'lW', 'Load');
  g.n('combos', 'fe.load.asce7', 5, 7.4, { consts: { D: 'D', L: 'L', W: 'W' } }); g.n('notional', 'fe.load.notional', 6, 2); for (const k of ['sw', 'lD', 'lQ', 'lW', 'combos']) g.w(k, 'notional', 'Loads');
  g.n('set', 'fe.design.member', 6, 5, { consts: { IDs: 'beam', Braces: [0.25, 0.5, 0.75] }, label: 'Beams braced at quarter points' });
  g.n('area', 'math.mul', 1, 13.6, { consts: { B: 2 * 6 * ns }, label: 'Floor area [m²]' }); g.w('b', 'area', 'A');
  const systems = ['Moment frame', 'X-braced', 'Chevron-braced'];
  g.n('cmp', 'opt.compare', 11, 3, { label: 'Compare Designs', state: { vary: ['b', 'sc', 'sb'].map((k, i) => ({ id: 'ex_' + k, values: i ? '' : '6 to 12 step 2' })), systems, goal: 0, maximize: false,
    measures: [{ name: 'Steel', unit: 'kg/m²', limit: '' }, { name: 'Wind drift', limit: 'max', value: 0.0025 }, { name: 'Strength ratio', limit: 'max', value: 1 }], rows: [], ran: [], key: '' } });
  systems.forEach((name, i) => {
    const r = 6.2 * i, k = String(i);
    g.n('model' + k, 'fe.assemble', 7, r, { label: `${name}: model` }); for (const e of ['col', 'bx', 'by', ...(i ? [i === 1 ? 'X' : 'V'] : [])]) g.w(e, 'model' + k, 'Elements'); g.w('sup', 'model' + k, 'Supports').w('notional', 'model' + k, 'Loads');
    g.n('st' + k, 'fe.static', 8, r, { label: `${name}: wind`, preview: false }); g.w('model' + k, 'st' + k, 'Model'); g.n('story' + k, 'fe.story', 9, r, { consts: { Direction: 'x', Case: 'W' }, label: `${name}: drift` }); g.w('st' + k, 'story' + k, 'Result');
    g.n('dam' + k, 'fe.direct', 8, r + 2.6, { label: `${name}: direct analysis`, preview: false }); g.w('model' + k, 'dam' + k, 'Model'); g.n('des' + k, 'fe.design.steel', 9, r + 3.6, { label: `${name}: AISC 360 check` }); g.w('dam' + k, 'des' + k, 'Result').w('set', 'des' + k, 'Settings');
    g.n('view' + k, 'fe.view', 10, r + 3.6, { state: { utilization: true, diagram: 'none', values: false, loads: false, reactions: false, caseIndex: 4 }, label: `${name}: view`, preview: i === 0 }); g.w('des' + k, 'view' + k, 'Result', 'Result');
    g.n('per' + k, 'math.div', 9, r + 1.8, { label: `${name}: steel per floor area` }); g.w('model' + k, 'per' + k, 'A', 'Mass').w('area', 'per' + k, 'B');
    g.w('per' + k, 'cmp', 3 * i).w('story' + k, 'cmp', 3 * i + 1, 'Drift Ratio').w('des' + k, 'cmp', 3 * i + 2, 'Ratio');
  });
  g.group('Inputs', ['b', 'sc', 'sb', 'W', 'D', 'Q'], GREEN); g.group('Frame and braces', ['grid', 'mat', 'SC', 'SB', 'ST', 'SD', 'col', 'half', 'bx', 'by', 'sup', 'area', 'py', 'z0', 'z1', 'A0', 'B0', 'A1', 'B1', 'M1', 'X0', 'X1', 'X', 'V0', 'V1', 'V'], BLUE); g.group('Loads', ['nD', 'nQ', 'vD', 'vQ', 'vW', 'sw', 'lD', 'lQ', 'lW', 'combos', 'notional', 'set'], ORANGE);
  g.group('Three systems, analyzed and checked', [0, 1, 2].flatMap(i => ['model', 'st', 'story', 'per', 'dam', 'des', 'view'].map(k => k + i)), PURPLE);
  return { project: g.p, expected: [g.exp('Steel of the moment frame per floor area', 'per0', 0, 'first', 61.1, 0.002, 'kg/m²'), g.exp('Largest drift ratio of the moment frame', 'story0', 0, 'max', 0.00278, 0.005, ''), g.exp('Strength ratio of the moment frame', 'des0', 0, 'first', 0.557, 0.002, '')] };
}
const LIST: Example[] = [
  { id: 'quick-frame', title: 'Quick start: a small steel building', group: 'Start here', summary: 'Sliders, floor loads and wind, moments and sway.', description: 'Expected for the defaults: the vertical reactions add up to 2,340 kN (20 kN/m on 117 m of beams) and the horizontal ones to −126 kN (2 kN/m on 63 m of columns). The first mode sways sideways; add stories and its period grows.', build: quickFrame },
  { id: 'quick-truss', title: 'A simple truss', group: 'Start here', summary: 'Three bars, two supports, one load.', description: 'The smallest complete workflow: points → lines → truss elements → supports and a load → model → analysis → results. Expected: rafters −7.07 kN, tie +5.00 kN for the default sliders.', benchmark: 'B10', build: quickTruss },
  { id: 'truss-bridge', title: 'Parametric truss bridge', group: 'Parametric structures', summary: 'Depth and panel sliders with a live weight and deflection readout.', description: 'Expected for the defaults (24 m span, 3 m deep, 8 panels, 50 kN per bottom node): steel weight about 4,537 kg and midspan deflection about 19.0 mm. Increase the depth and the deflection drops while the weight rises.', build: bridge },
  { id: 'portal-building', title: 'Portal frame building with load combinations', group: 'Parametric structures', summary: 'Five frames, three load cases, two combinations.', description: 'Expected for the defaults: largest displacement about 12.7 mm (in the 1.2DL+1.6RL combination) and a largest simplified utilization of about 0.26.', benchmark: 'B13', build: portal },
  { id: 'space-truss', title: 'Space truss roof on a grid', group: 'Parametric structures', summary: 'Double-layer grid generated by a script component.', description: 'Expected for the defaults (6 × 6 bays of 3 m, 2 m deep, 15 kN on each of the 36 top nodes): largest displacement about 28.7 mm and largest bar compression about 197 kN.', build: spaceTruss },
  { id: 'gridshell', title: 'Gridshell form-found by dynamic relaxation', group: 'Form-finding', summary: 'Hanging-chain shape, then a frame analysis of it.', description: 'Expected for the defaults: the relaxed grid rises about 2.74 m over a 16 m square plan, and the largest displacement of the tube gridshell under self-weight plus 3 kN per node is about 1.0 mm.', build: gridshell },
  { id: 'cable-net', title: 'Cable net form-finding', group: 'Form-finding', summary: 'Saddle net by the force density method.', description: 'Expected for the defaults: all cables in tension, with forces between about 5.00 and 5.49 kN.', build: cableNet },
  { id: 'hypar-shell', title: 'Hypar shell roof', group: 'Shells', summary: 'Hyperbolic paraboloid concrete shell with stress contours.', description: 'Expected for the defaults (10 m plan, 3 m corner rise, 80 mm thick, self-weight plus 1.5 kPa on plan): largest displacement about 0.34 mm and largest top-surface von Mises stress about 0.67 MPa. The low values show how efficiently the doubly curved shell carries load by membrane action.', benchmark: 'B22', build: hypar },
  { id: 'pushover-frame', title: 'Pushover of a two-storey steel frame', group: 'Parametric structures', summary: 'Plastic hinges, gravity first, triangular pattern with P-Δ, capacity curve.', description: 'Expected for the defaults: six hinges form, the first in the first-floor beam at a base shear of about 291 kN; the base shear peaks at about 450 kN at a roof displacement of about 152 mm, and with P-Δ it falls slowly after that (about 440 kN at 400 mm).', build: pushoverFrame },
  { id: 'seismic-frame', title: 'Seismic response of a three-storey frame', group: 'Parametric structures', summary: 'Response spectrum (CQC) and a ground-motion time history.', description: 'Expected for the defaults: the two lowest modes (about 4.1 s) sway out of the plane and carry no mass in x; the first mode in x has T = 0.92 s and 83 % of the mass, and with the second mode in x (0.26 s) 96 %. The CQC base shear is about 508 kN. The time history peaks at a roof displacement of about 122 mm at t = 1.92 s.', build: seismicFrame },
  { id: 'five-story', title: 'Five-story building: seismic forces and story drift', group: 'Parametric structures', summary: 'Rigid floors, mass source, ASCE 7 forces, spectrum and drift check.', description: 'Expected for the defaults: the floors weigh 19,840 kN; with the period limit Cu Ta = 1.11 s the base shear is 1,336 kN. The largest design drift is 1.32 % of the story height with the equivalent lateral forces and accidental torsion, and 1.02 % in the response spectrum analysis, both in the second story and below the allowable 2 %. The stability coefficient stays below 0.03, so P-Δ effects need not be considered.', build: fiveStory },
  { id: 'damper-frame', title: 'Steel frame with and without viscous dampers', group: 'Parametric structures', summary: 'Nonlinear time history with yielding steel and nonlinear dampers.', description: 'Expected for the defaults (0.4 g, C = 250 kN at 1 m/s): the roof of the bare frame moves up to 119 mm and its steel yields; with the dampers the roof moves up to 43 mm. The dampers dissipate about 23 kJ and the members 4 kJ, against 40 kJ in the members of the bare frame. OpenSees gives the same peaks to 0.03 %.', benchmark: 'B65', build: damperFrame },
  { id: 'steel-beam', title: 'Steel beam with code check and report', group: 'Parametric structures', summary: 'ASCE 7 combinations, AISC 360 check and a PDF report.', description: 'Expected for the defaults: the governing combination is 1.2D + 1.6L, with a factored moment of 414 kN m and a shear of 184 kN. The largest ratio of the check is 0.94. Raise the live load to 18 kN/m to see the beam fail.', build: steelBeam },
  { id: 'corbel-solid', title: 'Concrete corbel in solid elements', group: 'Shells and solids', summary: 'Hexahedra, a face load and principal stresses.', description: 'Expected for the defaults (200 kN on the corbel, 320 hexahedra): the reactions add up to 200 kN, and the largest principal stress of this mesh is about 3.95 MPa, in the corner where the top of the corbel meets the column. That corner is a singular point: a finer mesh gives a larger value there.', build: corbelSolid },
  { id: 'double-tee', title: 'Prestressed double tee', group: 'Parametric structures', summary: 'A standard precast floor member in its true shape, with strands and concrete stresses.', description: 'Expected for the defaults: 0.477 ksi of tension at the top of the ends and 3.94 ksi of compression at the bottom there. Choose another shape by its name, for example 10DT32, AASHTO IV or BT-72.', build: doubleTee },
  { id: 'staged-girder', title: 'Bridge girder built in stages, with creep', group: 'Parametric structures', summary: 'Two spans made continuous; the moment over the pier grows with time.', description: 'Expected for the defaults: 958 kN m at midspan of each girder when it stands on its bearings (wL²/8) and no moment over the pier when the joint is cast. The deck brings about −740 kN m there, and creep of the girders takes it to about −1,011 kN m after ten years.', build: stagedGirder },
  { id: 'steel-frame', title: 'Steel frame with all members checked', group: 'Parametric structures', summary: 'Direct analysis method and AISC 360-22 checks of every member, colored by ratio.', description: 'Expected for the defaults: all 26 members pass. The largest ratio is 0.87, in the main beams of the first floor (combined forces, 1.2D + 1.6L with notional loads); the columns reach 0.62. Set the live load to 20 kN/m to see the beams fail.', build: steelFrame },
  { id: 'influence', title: 'Influence lines of a two-span girder', group: 'Parametric structures', summary: 'Moment and reaction for a moving load of 1.', description: 'Expected for the defaults (two spans of 20 m, section at 8 m): the largest moment ordinate is 4.128 m with the load at the section, and the reaction of the middle support is 1 with the load over it.', build: influenceBeam },
  { id: 'hl93-girder', title: 'Three-span bridge girder under HL-93', group: 'Parametric structures', summary: 'Moving load envelope with exact truck positions, and a truck to drive.', description: 'Expected for the defaults (100, 140 and 100 ft, one lane, 33 % dynamic allowance): −2,768 kip ft over the piers from two trucks with lane load, about 2,730 kip ft in the main span, and a pier reaction of 224.6 kip.', build: hl93Girder },
  { id: 'tower', title: 'Tower with lateral loads and modal analysis', group: 'Parametric structures', summary: 'Static sway and natural frequencies of a tapered frame tower.', description: 'Expected for the defaults (30 m high): first natural frequency about 1.10 Hz and a sway of about 76 mm at the top under 1 kN per node. The tower has no diagonal bracing, so it is a flexible frame.', benchmark: 'B18', build: tower },
  { id: 'sizing', title: 'Cross-section sizing of a truss', group: 'Optimization', summary: 'Lightest tubes per member group under a stress target.', description: 'Expected for the defaults: the sized truss weighs about 1,013 kg with a largest utilization of about 0.81 (target 0.9), compared with about 4,537 kg for a uniform 219 × 8 tube.', build: sizing },
  { id: 'compare-frames', title: 'Which frame is lightest? 300 designs compared', group: 'Optimization', summary: 'Three systems, four bay widths, 25 pairs of shapes, checked for drift and strength.', description: 'Expected for the defaults (300 designs, drift at most 1/400, strength ratio at most 1): 148 designs pass. The lightest is the chevron-braced frame with 6 m bays, W10x33 columns and W12x26 beams, 46.9 kg of steel per square meter of floor. At 12 m the moment frame is the lightest (58.0 kg/m²). It is a study of one simple building: connections, foundations and seismic loads are not in it.', build: compareFrames },
  { id: 'evolve-beam', title: 'Evolutionary optimization of a beam', group: 'Optimization', summary: 'Minimum weight under a deflection limit.', description: 'Starting point: 300 × 600 mm, 3,600 kg, 5.99 mm deflection (limit 32 mm). After running the optimizer the width should reach 100 mm and the depth about 495 mm, giving about 990 kg.', benchmark: 'B03', build: evolve },
  ...BENCHMARKS.map(b => ({ id: 'bench-' + b.id.toLowerCase(), title: `${b.id} ${b.title}`, group: `Verification: ${b.group}`, summary: b.checks.length + ' checks against ' + (b.source.split(/[;(]/)[0].trim().slice(0, 70)), description: b.description, benchmark: b.id, build: () => benchmarkExample(b.id) })),
];
/** The examples, each spread out so that no component overlaps another in any display mode. */
export const EXAMPLES: Example[] = LIST.map(e => ({ ...e, build: () => { const r = e.build(); tidy(r.project); return r; } }));
