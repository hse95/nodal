/** From the mesher to the parts of a model, and the job that runs in the solver worker. */
import type { Material, SolidPart } from './model';
import type { SolidMesh } from './tet/mesher';
import { v, V3 } from '../geom/vec';
import { SOLID_NAMES } from './solid';

/** Solid elements of a mesh whose coordinates are in meters. Elements share their point objects. */
export function solidsFromMesh(m: SolidMesh, mat: Material, id = 'V', scale = 1): SolidPart[] {
  const pts: V3[] = []; for (let i = 0; i < m.X.length; i += 3) pts.push(v(m.X[i] * scale, m.X[i + 1] * scale, m.X[i + 2] * scale));
  const out: SolidPart[] = [], n = m.order, summary = `${SOLID_NAMES[n][0].toUpperCase()}${SOLID_NAMES[n].slice(1)} "${id}", ${mat.name}`;
  for (let e = 0; e < m.E.length; e += n) { const p: V3[] = []; for (let i = 0; i < n; i++) p.push(pts[m.E[e + i]]); out.push({ k: 'element', kind: 'solid', id, pts: p, mat, near: m.spacing * scale, summary }); }
  return out;
}
