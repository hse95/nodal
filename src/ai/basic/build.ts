/**
 * The basic mode of the AI Assistant: from a filled form to a Nodal graph, without any model. Where a template
 * fits exactly, the template is used (it comes with sliders); otherwise a plain graph is drawn here from the
 * same components a user would place. What cannot be built is listed in `notBuilt`, or refused, never guessed.
 *
 * Coordinates: the structure lies in the x–z plane, z up, y = 0 (as in every template and example).
 */
import type { ProjectFile } from '../../core/types';
import { TEMPLATES } from '../../templates';
import { GB, BLUE, GREEN, RED, PURPLE, ORANGE } from '../../examples';
import { makeNode, registry, newId } from '../../core/graph';
import { tidy } from '../../ui/untangle';
import type { StructureForm, PointLoad } from './form';

export type Built = { project: ProjectFile; template: string; notBuilt: string[]; /** ids of the sliders whose value comes from the form */ given: string[] } | { error: string };
/** The sliders that carry a number of the form, for each project built here. */
const GIVEN = new WeakMap<ProjectFile, string[]>();

function template(id: string): ProjectFile { return TEMPLATES.find(t => t.id === id)!.build().project; }
function set(p: ProjectFile, label: string, value: number): void {
  const n = p.graph.nodes.find(q => q.type === 'param.slider' && q.label === label);
  if (!n) throw new Error(`The template has no slider "${label}".`);
  GIVEN.set(p, [...(GIVEN.get(p) ?? []), n.id]); n.state.value = value; n.state.min = Math.min(n.state.min, value); n.state.max = Math.max(n.state.max, value);
}
const pos = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0;
const r = (x: number) => Math.round(x * 1e6) / 1e6;
const pt = (x: number, z: number) => `${r(x)}, 0, ${r(z)}`;
const panelH = (lines: number) => Math.min(220, 26 + 16 * lines);

/** Results every generated model shows: moment diagram, largest moments, largest displacement and the reactions check. */
function results(g: GB, col: number): string[] {
  g.n('static', 'fe.static', col, 1.5); g.w('model', 'static', 'Model');
  g.n('view', 'fe.view', col + 1, 0, { state: { diagram: 'My' } }); g.w('static', 'view', 'Result');
  g.n('env', 'fe.res.envelope', col + 1, 1.6, { consts: { Force: 'My' } }); g.w('static', 'env', 'Result');
  g.n('pmax', 'param.panel', col + 2, 1.2, { label: 'Largest moment [kN m]', w: 190, h: 46 }); g.w('env', 'pmax', 'Data', 'Highest');
  g.n('pmin', 'param.panel', col + 2, 2.4, { label: 'Smallest moment [kN m]', w: 190, h: 46 }); g.w('env', 'pmin', 'Data', 'Lowest');
  g.n('pd', 'param.panel', col + 2, 3.6, { label: 'Largest displacement [mm]', w: 190, h: 46 }); g.w('static', 'pd', 'Data', 'Max Displacement');
  g.n('react', 'fe.res.react', col + 1, 3.2); g.w('static', 'react', 'Result');
  g.n('psum', 'param.panel', col + 2, 4.8, { label: 'Sum of reactions [kN]', w: 190, h: 46 }); g.w('react', 'psum', 'Data', 'Sum');
  return ['static', 'view', 'env', 'pmax', 'pmin', 'pd', 'react', 'psum'];
}

/** A beam on two supports or a cantilever, with any uniform load and point loads. The axis is split at every point load. */
function beam(f: StructureForm, notBuilt: string[]): ProjectFile {
  const L = f.length_m, cantilever = f.kind === 'cantilever';
  const down = (f.point_loads ?? []).filter(p => p.direction === 'down' && p.value_kN !== 0);   // a negative value acts upward
  if ((f.point_loads ?? []).some(p => p.direction === 'sideways')) notBuilt.push('sideways loads on a beam');
  const at = (p: PointLoad) => Math.min(L, Math.max(0, p.position_m));
  const cuts = [...new Set([0, ...down.map(at), L].map(r))].sort((a, b) => a - b);
  const title = cantilever ? `Cantilever, ${r(L)} m` : `Beam, ${r(L)} m`;
  const g = new GB(title, 'Built by the AI Assistant (basic mode) from the form it filled. Check the numbers, then change them here like in any other model.');
  g.n('pa', 'param.panel', 0, 0, { label: 'Segment starts', state: { text: cuts.slice(0, -1).map(x => pt(x, 0)).join('\n') }, w: 150, h: panelH(cuts.length - 1) });
  g.n('pb', 'param.panel', 0, 2, { label: 'Segment ends', state: { text: cuts.slice(1).map(x => pt(x, 0)).join('\n') }, w: 150, h: panelH(cuts.length - 1) });
  g.n('axis', 'crv.line', 1, 0.5, { label: 'Beam axis' }); g.w('pa', 'axis', 'A').w('pb', 'axis', 'B');
  g.n('mat', 'fe.material', 1, 2.2);
  g.n('sec', 'fe.sec.i', 1, 3.4);
  g.n('el', 'fe.beam', 2, 0.5, { consts: { Size: r(L / 20), ID: 'beam' } }); g.w('axis', 'el', 'Curve').w('sec', 'el', 'Section').w('mat', 'el', 'Material');
  const keys = ['pa', 'pb', 'axis', 'mat', 'sec', 'el'], sup: string[] = [], loads: string[] = [];
  const support = (key: string, x: number, cond: string, label: string) => { g.n(key, 'fe.support', 2, 2 + sup.length * 1.3, { consts: { Point: pt(x, 0), Conditions: cond }, label }); sup.push(key); };
  // In-plane conditions for a beam along x in the x–z plane: a pin leaves the rotation ry free; ux/uy/rx keep it stable out of plane.
  switch (cantilever ? 'fixed_free' : f.supports) {
    case 'fixed_free': support('s0', 0, 'fixed', 'Fixed end'); break;
    case 'fixed_fixed': support('s0', 0, 'fixed', 'Fixed end'); support('s1', L, 'fixed', 'Fixed end'); break;
    case 'pinned_pinned': support('s0', 0, 'ux uy uz rx', 'Pin'); support('s1', L, 'ux uy uz', 'Pin'); break;
    case 'fixed_pinned': support('s0', 0, 'fixed', 'Fixed end'); support('s1', L, 'uy uz', 'Pin'); break;   // a propped cantilever
    case 'pinned_fixed': support('s0', 0, 'uy uz', 'Pin'); support('s1', L, 'fixed', 'Fixed end'); break;
    default:
      if (f.supports !== 'pin_roller') notBuilt.push(`supports "${f.supports}" (built as pin and roller)`);
      support('s0', 0, 'ux uy uz rx', 'Pin'); support('s1', L, 'uy uz', 'Roller');
  }
  if (f.uniform_load_kN_per_m > 0) { g.n('lw', 'fe.load.line', 3, 3, { consts: { Load: `0, 0, ${-r(f.uniform_load_kN_per_m)}` }, label: `Uniform load ${r(f.uniform_load_kN_per_m)} kN/m` }); loads.push('lw'); }
  down.forEach((p, i) => { const k = `lp${i}`; g.n(k, 'fe.load.point', 3, 4.3 + i * 1.3, { consts: { Point: pt(at(p), 0), Force: `0, 0, ${-r(p.value_kN)}` }, label: `${r(Math.abs(p.value_kN))} kN ${p.value_kN < 0 ? 'up ' : ''}at ${r(at(p))} m` }); loads.push(k); });
  g.n('model', 'fe.assemble', 4, 1.5); g.w('el', 'model', 'Elements'); for (const k of sup) g.w(k, 'model', 'Supports'); for (const k of loads) g.w(k, 'model', 'Loads');
  const res = results(g, 5);
  g.group('Geometry and elements', keys, GREEN); g.group('Supports and loads', [...sup, ...loads], RED); g.group('Analysis and results', ['model', ...res], PURPLE);
  return g.p;
}

/** A plane frame: bays × stories, equal bay widths and story heights, a uniform load on every beam and sideways loads at floor levels. */
function frame(f: StructureForm, notBuilt: string[]): ProjectFile {
  const nb = Math.round(f.bays), ns = Math.round(f.stories), W = f.bay_width_m, H = f.story_height_m;
  const cA: string[] = [], cB: string[] = [], bA: string[] = [], bB: string[] = [], bases: string[] = [];
  for (let j = 0; j <= nb; j++) { bases.push(pt(j * W, 0)); for (let k = 0; k < ns; k++) { cA.push(pt(j * W, k * H)); cB.push(pt(j * W, (k + 1) * H)); } }
  for (let k = 1; k <= ns; k++) for (let j = 0; j < nb; j++) { bA.push(pt(j * W, k * H)); bB.push(pt((j + 1) * W, k * H)); }
  const g = new GB(`Frame, ${nb} bay${nb === 1 ? '' : 's'} and ${ns} stor${ns === 1 ? 'y' : 'ies'}`, 'Built by the AI Assistant (basic mode) from the form it filled. Check the numbers, then change them here like in any other model.');
  g.n('ca', 'param.panel', 0, 0, { label: 'Column bottoms', state: { text: cA.join('\n') }, w: 150, h: panelH(cA.length) });
  g.n('cb', 'param.panel', 0, 3.6, { label: 'Column tops', state: { text: cB.join('\n') }, w: 150, h: panelH(cB.length) });
  g.n('ba', 'param.panel', 0, 7.2, { label: 'Beam starts', state: { text: bA.join('\n') }, w: 150, h: panelH(bA.length) });
  g.n('bb', 'param.panel', 0, 10.8, { label: 'Beam ends', state: { text: bB.join('\n') }, w: 150, h: panelH(bB.length) });
  g.n('cols', 'crv.line', 1, 1.5, { label: 'Columns' }); g.w('ca', 'cols', 'A').w('cb', 'cols', 'B');
  g.n('beams', 'crv.line', 1, 8.5, { label: 'Beams' }); g.w('ba', 'beams', 'A').w('bb', 'beams', 'B');
  g.n('mat', 'fe.material', 1, 5);
  g.n('sc', 'fe.sec.i', 2, 0, { consts: { Depth: 300, Width: 300, Web: 11, Flange: 19 }, label: 'Column section' });
  g.n('sb', 'fe.sec.i', 2, 7.4, { consts: { Depth: 360, Width: 170, Web: 8, Flange: 12.7 }, label: 'Beam section' });
  g.n('ec', 'fe.beam', 3, 1.5, { consts: { ID: 'col', Size: r(H / 4) }, label: 'Beam: columns' }); g.w('cols', 'ec', 'Curve').w('sc', 'ec', 'Section').w('mat', 'ec', 'Material');
  g.n('eb', 'fe.beam', 3, 8.5, { consts: { ID: 'beam', Size: r(W / 6) }, label: 'Beam: beams' }); g.w('beams', 'eb', 'Curve').w('sb', 'eb', 'Section').w('mat', 'eb', 'Material');
  const pinned = f.supports === 'pinned_bases';
  if (!pinned && f.supports !== 'fixed_bases') notBuilt.push(`supports "${f.supports}" (built as fixed bases)`);
  g.n('bp', 'param.panel', 2, 12.5, { label: 'Bases', state: { text: bases.join('\n') }, w: 150, h: panelH(bases.length) });
  g.n('sup', 'fe.support', 3, 12.5, { consts: { Conditions: pinned ? 'ux uy uz rx rz' : 'fixed' }, label: pinned ? 'Pinned bases' : 'Fixed bases' }); g.w('bp', 'sup', 'Point');
  const loads: string[] = [];
  if (f.uniform_load_kN_per_m > 0) { g.n('lw', 'fe.load.line', 4, 9, { consts: { Load: `0, 0, ${-r(f.uniform_load_kN_per_m)}`, IDs: 'beam' }, label: `${r(f.uniform_load_kN_per_m)} kN/m on every beam` }); loads.push('lw'); }
  const side = (f.point_loads ?? []).filter(p => p.direction === 'sideways' && p.value_kN !== 0);
  if ((f.point_loads ?? []).some(p => p.direction === 'down')) notBuilt.push('downward point loads on a frame');
  side.forEach((p, i) => {
    // A sideways load acts at a floor: the nearest floor level above the base.
    const k = Math.min(ns, Math.max(1, Math.round(p.position_m / H))), z = k * H;
    if (Math.abs(z - p.position_m) > 0.02 * H) notBuilt.push(`the ${r(p.value_kN)} kN sideways load at ${r(p.position_m)} m, placed at the nearest floor (${r(z)} m)`);
    const key = `ls${i}`; g.n(key, 'fe.load.point', 4, 11 + i * 1.3, { consts: { Point: pt(0, z), Force: `${r(p.value_kN)}, 0, 0` }, label: `${r(p.value_kN)} kN sideways at ${r(z)} m` }); loads.push(key);
  });
  g.n('model', 'fe.assemble', 5, 5); g.w('ec', 'model', 'Elements').w('eb', 'model', 'Elements').w('sup', 'model', 'Supports'); for (const k of loads) g.w(k, 'model', 'Loads');
  const res = results(g, 6);
  g.group('Geometry', ['ca', 'cb', 'ba', 'bb', 'cols', 'beams'], GREEN); g.group('Sections and elements', ['mat', 'sc', 'sb', 'ec', 'eb'], ORANGE);
  g.group('Supports and loads', ['bp', 'sup', ...loads], RED); g.group('Analysis and results', ['model', ...res], PURPLE);
  return g.p;
}

const PRESET: Record<StructureForm['material'], string | null> = { steel: null, unspecified: null, concrete: 'Concrete C30/37', timber: 'Timber GL24h' };
/** Use the material of the form: set every Material component to it, or add one wired to every beam (steel is the default). */
function useMaterial(p: ProjectFile, material: StructureForm['material']): void {
  const name = PRESET[material]; if (!name) return;
  const def = registry.get('fe.material')!, items = (def.state?.items ?? []) as { name: string; value: string }[], index = Math.max(0, items.findIndex(i => i.value === name));
  let mats = p.graph.nodes.filter(n => n.type === 'fe.material');
  if (!mats.length) {
    const beams = p.graph.nodes.filter(n => n.type === 'fe.beam'); if (!beams.length) return;
    const m = makeNode('fe.material', Math.min(...beams.map(b => b.x)) - 230, Math.max(...beams.map(b => b.y)) + 90, {} as any);
    p.graph.nodes.push(m); mats = [m];
    for (const b of beams) {
      const ins = registry.get('fe.beam')!.inputs, ii = ins.findIndex(x => x.name === 'Material');
      p.graph.wires = p.graph.wires.filter(w => !(w.to === b.id && w.inp === ii));
      p.graph.wires.push({ id: newId('w'), from: m.id, out: 0, to: b.id, inp: ii });
    }
  }
  for (const m of mats) m.state = { ...JSON.parse(JSON.stringify(def.state ?? {})), ...m.state, index };
}

export function buildFromForm(f: StructureForm): Built {
  const notBuilt: string[] = [], loads = Array.isArray(f.point_loads) ? f.point_loads : [];
  const done = (project: ProjectFile, template: string): Built => { useMaterial(project, f.material); tidy(project); return { project, template, notBuilt, given: GIVEN.get(project) ?? [] }; };
  switch (f.kind) {
    case 'simple_beam': case 'cantilever': {
      if (!pos(f.length_m)) return { error: `The ${f.kind === 'cantilever' ? 'cantilever' : 'beam'} has no length.` };
      // The templates (with sliders) when they fit exactly; the general builder otherwise.
      if (f.kind === 'simple_beam' && !loads.length && f.supports === 'pin_roller') {
        const p = template('beam-simple'); set(p, 'Span [m]', f.length_m); set(p, 'Load [kN/m]', Math.max(0, f.uniform_load_kN_per_m)); return done(p, 'beam-simple');
      }
      const tip = loads.filter(l => l.direction === 'down' && Math.abs(l.position_m - f.length_m) <= 0.02 * f.length_m);
      if (f.kind === 'cantilever' && !(f.uniform_load_kN_per_m > 0) && tip.length === loads.length && tip.length <= 1) {
        const p = template('beam-cantilever'); set(p, 'Length [m]', f.length_m); set(p, 'Tip load [kN]', tip.reduce((s, l) => s + l.value_kN, 0)); return done(p, 'beam-cantilever');
      }
      return done(beam(f, notBuilt), f.kind);
    }
    case 'continuous_beam': {
      if (!(f.spans >= 2) || !pos(f.span_m)) return { error: 'A continuous beam needs at least two spans and a span length.' };
      const p = template('beam-continuous'); set(p, 'Spans', Math.round(f.spans)); set(p, 'Span [m]', f.span_m); set(p, 'Load [kN/m]', Math.max(0, f.uniform_load_kN_per_m));
      if (loads.length) notBuilt.push('point loads on a continuous beam');
      return done(p, 'beam-continuous');
    }
    case 'truss': {
      if (!pos(f.length_m)) return { error: 'The truss has no span.' };
      const p = template('truss-plane'); set(p, 'Span [m]', f.length_m); set(p, 'Depth [m]', pos(f.depth_m) ? f.depth_m : f.length_m / 8);
      if (f.panels >= 2) set(p, 'Panels', Math.round(f.panels));
      if (f.truss_type !== 'none') notBuilt.push(`the ${f.truss_type} pattern (the template has one pattern of verticals and diagonals)`);
      if (loads.length || f.uniform_load_kN_per_m > 0) notBuilt.push('the loads you gave (the template loads every bottom node; change "Load per node" on the canvas)');
      return done(p, 'truss-plane');
    }
    case 'frame': {
      if (!(f.bays >= 1) || !(f.stories >= 1)) return { error: 'The frame needs at least one bay and one story.' };
      if (f.bays > 10 || f.stories > 20) return { error: 'The basic mode builds frames of up to 10 bays and 20 stories.' };
      if (!pos(f.bay_width_m) || !pos(f.story_height_m)) return { error: 'The frame has no bay width or story height.' };
      return done(frame(f, notBuilt), 'frame');
    }
    default: return { error: 'This request is outside what the basic mode can build: 2D beams, cantilevers, continuous beams, trusses and plane frames. Use Claude for anything else.' };
  }
}
