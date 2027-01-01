/**
 * Loads added to a model that is already assembled. Lateral loads by a code need the masses and floors of the model, so
 * they can only be made after it. The nodes, elements and supports stay as they are; load cases, combinations and mass
 * sources are appended in the same way as in buildModel.
 */
import { FEModel, FELoad, LoadPart, nodeCount } from './model';
import { ModelError } from './system';
import { growFace, outerFacesOf } from './solid';
import { pickFaces, spread } from './faces';

/**
 * A generated lateral load pattern carries a description (`pattern`). Two different ones in one load case would add up
 * without notice (for example eccentricity +5 % and −5 %), so that is an error.
 */
export function checkPatterns(loads: LoadPart[]): void {
  const seen = new Map<string, string>();
  for (const l of loads) {
    if (l.kind !== 'point' || !l.pattern) continue;
    const have = seen.get(l.lc);
    if (have !== undefined && have !== l.pattern) throw new ModelError(`Load case "${l.lc}" would hold two different lateral load patterns: ${have}, and ${l.pattern}. Give each one its own Case name.`);
    seen.set(l.lc, l.pattern);
  }
}

export function addLoads(m: FEModel, parts: LoadPart[], tol = 1e-3): FEModel {
  checkPatterns(parts);
  const warnings = [...m.warnings], loads: FELoad[] = [...m.loads], nn = nodeCount(m);
  // The placeholder case of a model without loads is not kept.
  const cases = m.loads.length ? [...m.cases] : [], at = (name: string) => { let i = cases.indexOf(name); if (i < 0) { i = cases.length; cases.push(name); } return i; };
  const match = (ids: string[] | null, id: string) => !ids?.length || ids.includes(id), arr = (p: { x: number; y: number; z: number }) => [p.x, p.y, p.z];
  const nearest = (p: { x: number; y: number; z: number }): [number, number] => { let b = -1, bd = Infinity; for (let i = 0; i < nn; i++) { const d = Math.hypot(m.nodes[3 * i] - p.x, m.nodes[3 * i + 1] - p.y, m.nodes[3 * i + 2] - p.z); if (d < bd) { bd = d; b = i; } } return [b, bd]; };
  for (const l of parts) {
    if (l.kind === 'combo' || l.kind === 'mass') continue;
    const lc = at(l.lc || 'LC1');
    if (l.kind === 'point') {
      const [node, d] = nearest(l.p);
      if (d > tol && !l.snap) { warnings.push(`A point load at (${arr(l.p).map(x => +x.toFixed(3)).join(', ')}) does not touch any node and was ignored.`); continue; }
      loads.push({ lc, t: 'node', node, f: [...arr(l.f), ...arr(l.m)] });
    } else if (l.kind === 'gravity') loads.push({ lc, t: 'gravity', dir: arr(l.dir) });
    else if (l.kind === 'face') {
      const hit = l.rule ? pickFaces(m.nodes, outerFacesOf(m), l.rule, m.solids) : growFace(m.nodes, outerFacesOf(m), arr(l.p), l.angle);
      for (const f of hit) loads.push({ lc, t: 'face', el: f.el, face: f.face, p: l.q, dir: l.dir ? arr(l.dir) : null, projected: l.projected });
      if (!hit.length) warnings.push('A solid face load found no solid elements to act on.');
    } else if (l.kind === 'resultant') {
      const hit = pickFaces(m.nodes, outerFacesOf(m), l.rule, m.solids);
      if (hit.length) for (const q of spread(m.nodes, hit, arr(l.f), arr(l.m), l.at ? arr(l.at) : null)) loads.push({ lc, t: 'node', node: q.node, f: [...q.f, 0, 0, 0] });
      else warnings.push('A force on faces of a solid found no face to act on.');
    } else if (l.kind === 'line' && l.at) throw new ModelError('Connect the loads of a Tendon to the Loads input of Assemble Model, not to Add Loads: they belong to the elements that the Tendon component puts out.');
    else {
      let n = 0;
      if (l.kind === 'temp' && l.dT) (m.solids ?? []).forEach((s, el) => { if (match(l.ids, s.id)) { n++; loads.push({ lc, t: 'solidTemp', el, dT: l.dT }); } });
      if (l.kind === 'pressure') m.shells.forEach((s, el) => { if (match(l.ids, s.id)) { n++; loads.push({ lc, t: 'pressure', el, p: l.p, dir: l.dir ? arr(l.dir) : null, projected: l.projected }); } });
      else m.beams.forEach((b, el) => { if (match(l.ids, b.id)) { n++; loads.push(l.kind === 'line' ? { lc, t: 'line', el, w1: arr(l.w1), w2: arr(l.w2), sys: l.sys } : { lc, t: 'temp', el, dT: l.dT, gy: l.gy, gz: l.gz }); } });
      if (!n) warnings.push(l.kind === 'pressure' ? 'An area load found no shell elements to act on.' : `A ${l.kind === 'line' ? 'line' : 'temperature'} load found no elements to act on${l.ids?.length ? ` (IDs ${l.ids.join(', ')})` : ''}.`);
    }
  }
  if (!cases.length) cases.push(...m.cases);
  const named = (f: Record<string, number>, what: string) => { for (const k of Object.keys(f)) if (!cases.includes(k)) warnings.push(`${what} refers to load case "${k}", which has no loads.`); return cases.map(c => f[c] ?? 0); };
  const old = (f: number[]) => cases.map(c => { const i = m.cases.indexOf(c); return i < 0 ? 0 : f[i] ?? 0; });
  const combos = m.combos.map(c => ({ name: c.name, factors: old(c.factors) }));
  let massSource = m.massSource ? { ...m.massSource, factors: old(m.massSource.factors) } : undefined;
  for (const l of parts) {
    if (l.kind === 'combo') {
      if (combos.some(c => c.name === l.lc)) throw new ModelError(`The model already has a combination named "${l.lc}".`);
      combos.push({ name: l.lc, factors: named(l.factors, `Combination "${l.lc}"`) });
    } else if (l.kind === 'mass') {
      const f = named(l.factors, 'The mass source');
      massSource = massSource ? { factors: massSource.factors.map((x, i) => x + f[i]), self: massSource.self && l.self, ...(massSource.shift ?? l.shift ? { shift: massSource.shift ?? l.shift } : {}) } : { factors: f, self: l.self, ...(l.shift ? { shift: l.shift } : {}) };
    }
  }
  return { ...m, loads, cases, combos, ...(massSource ? { massSource } : {}), warnings, summary: m.summary.replace(/, \d+ load cases?.*$/, '') + `, ${cases.length} load case${cases.length === 1 ? '' : 's'}${combos.length ? `, ${combos.length} combination${combos.length === 1 ? '' : 's'}` : ''}` };
}
