/** STL, OBJ and 3DM: surfaces, with their lines and points if the file has any. */
import * as cv from '../../geom/curve';
import { isV3 } from '../../geom/vec';
import { isMesh } from '../../geom/mesh';
import { Lost, read3dm, readOBJ, readSTL } from '../formats';
import { count, ImportError, RawModel } from './types';

/** Unit systems of 3DM files. */
const UNIT3DM: Record<number, [number, string]> = { 2: [0.001, 'mm'], 3: [0.01, 'cm'], 4: [1, 'm'], 5: [1000, 'km'], 7: [0.0254e-3, 'mil'], 8: [0.0254, 'in'], 9: [0.3048, 'ft'], 10: [1609.344, 'mi'], 14: [0.1, 'dm'], 19: [0.9144, 'yd'] };
export async function readBodies(name: string, buf: ArrayBuffer, format: 'STL' | 'OBJ' | '3DM'): Promise<RawModel> {
  const raw: RawModel = { format, name, unit: { f: 0.001, label: 'mm', known: false }, groups: [], members: [], arcs: [], shells: [], bodies: [], points: [], supports: [], loads: [], facts: [], assumed: [], skipped: [], warnings: [] };
  let items: any[], lost: Lost[];
  if (format === '3DM') { const r = await read3dm(buf, true), u = UNIT3DM[r.unit]; items = r.items; lost = r.lost; if (u) raw.unit = { f: u[0], label: u[1], known: true }; if (r.hidden) raw.warnings.push(`${count(r.hidden, 'object')} of the file ${r.hidden === 1 ? 'is' : 'are'} hidden there, and ${r.hidden === 1 ? 'comes' : 'come'} in all the same.`); }
  else if (format === 'STL') { const r = readSTL(buf); items = [r.mesh]; lost = r.lost; raw.warnings.push(...r.warnings); }
  else ({ items, lost } = readOBJ(new TextDecoder().decode(buf)));
  raw.skipped = lost; let lines = 0, bent = 0; const PIECES = 24, g = () => { if (!raw.groups.length) { raw.groups.push({ label: 'Lines', role: 'member', as: 'beam' }); raw.assumed.push('Lines have no sections: an I-section and steel S355 stand in for them. Change them on the canvas.'); } return 0; };
  for (const o of items) {
    if (isMesh(o)) { if (o.f.some(f => f.some(i => !(i >= 0 && i < o.v.length / 3)))) throw new ImportError('This file has faces that name points which are not there: it is damaged.'); if (!o.v.every(Number.isFinite)) throw new ImportError('This file has points that are not numbers: it is damaged.'); raw.bodies.push(o); }
    else if (isV3(o)) raw.points.push(o);
    else if (cv.isCurve(o)) { lines++; for (const s of cv.explodeCurve(o)) { if (s.k === 'line') raw.members.push({ a: s.a, b: s.b, g: g() }); else { bent++; const p = Array.from({ length: PIECES + 1 }, (_, i) => cv.curvePoint(s, i / PIECES)); for (let i = 0; i < PIECES; i++) raw.members.push({ a: p[i], b: p[i + 1], g: g() }); } } }
  }
  if (raw.bodies.length && !raw.bodies.some(b => b.f.length)) throw new ImportError('There are no faces in this file.');
  if (lines) raw.facts.push(count(lines, 'line or curve', 'lines or curves')); if (bent) raw.assumed.push(`${count(bent, 'curve')} in ${PIECES} straight pieces each.`);
  return raw;
}
