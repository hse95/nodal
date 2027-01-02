/** Writes the body of a benchmark out as components: its surface, Mesh Solid, and Pick Solid Faces with what acts there. */
import type { GB } from '../examples';
import type { unitSystem } from '../fe/units';
import type { Material } from '../fe/model';
import type { BodySpec } from './builders-solids-mesh';

interface Tools { place: (type: string, col: number, init?: Record<string, unknown>) => string; panel: (label: string, lines: string[], col: number) => string; level: (...cols: number[]) => void; matKey: (m: Material) => string }
export function writeBody(b: BodySpec, g: GB, u: ReturnType<typeof unitSystem>, { place, panel, level, matKey }: Tools): { mesh: string; shape: string[]; on: string[]; supports: string[]; loads: string[] } {
  level(0, 1, 3);
  const m = b.shape, V = Array.from({ length: m.v.length / 3 }, (_, i) => `${m.v[3 * i]}, ${m.v[3 * i + 1]}, ${m.v[3 * i + 2]}`), verts = panel(`Corners of the surface (${V.length})`, V, 0), faces = panel(`Faces (${m.f.length})`, m.f.map(f => f.join(';')), 0), surface = place('mesh.construct', 1, { label: 'Surface of the body', preview: false });
  g.w(verts, surface, 'Vertices').w(faces, surface, 'Faces');
  const mesh = place('fe.solid.mesh', 3, { consts: { Size: b.size / u.len.f, 'Curve Size': (b.curved ?? 0) / u.len.f, Through: b.through ?? 2, ID: 'V' } }); g.w(surface, mesh, 'Mesh').w(matKey(b.mat), mesh, 'Material');
  const on: string[] = [], supports: string[] = [], loads: string[] = [], p3 = (p: number[], f: number) => ({ x: p[0] / f, y: p[1] / f, z: p[2] / f });
  for (const a of b.acts) {
    level(4, 5, 6);
    const pick = place('fe.solid.pick', 5, { label: `Pick: ${a.name}`, preview: false, consts: { Point: p3(a.at, u.len.f) } }); g.w(mesh, pick, 'Elements');
    const k = a.hold ? place('fe.solid.hold', 6, { consts: { Conditions: a.hold } }) : a.pressure !== undefined ? place('fe.solid.press', 6, { consts: { Pressure: a.pressure / u.pressure.f } }) : a.join ? place('fe.solid.join', 6, { consts: { Point: p3(a.join.p, u.len.f), Type: a.join.type, Name: a.name } }) : place('fe.solid.force', 6, { consts: { Force: p3(a.force!.f, u.force.f), Moment: p3(a.force!.m, u.moment.f) } });
    g.w(pick, k, 'Faces'); on.push(pick, k); (a.hold || a.join ? supports : loads).push(k);
  }
  return { mesh, shape: [verts, faces, surface], on, supports, loads };
}
