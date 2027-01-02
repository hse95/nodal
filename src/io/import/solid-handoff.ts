/**
 * The hand-over of a closed surface to the component that fills it with solid elements. That component is built on its own;
 * everything the import knows about it is here. When it is not in this version of Nodal, the surface still comes onto the
 * canvas, and the message says so.
 */
import { portsOf, registry } from '../../core/graph';
import type { NodeData, ProjectFile } from '../../core/types';

export const SOLID_MESH = { type: 'fe.solid.mesh', input: 'Mesh' };
export const hasSolidMesher = (): boolean => !!registry.get(SOLID_MESH.type);
/** Index of the input that takes the surface, and of the output with the elements; -1 when there is none. */
export function solidPorts(n: NodeData, p: ProjectFile): { mesh: number; elements: number } {
  const q = portsOf(n, p), i = q.inputs.findIndex(x => x.name.toLowerCase() === SOLID_MESH.input.toLowerCase());
  return { mesh: i >= 0 ? i : q.inputs.findIndex(x => x.type === 'mesh' || x.type === 'brep' || x.type === 'geometry'), elements: q.outputs.findIndex(x => x.type === 'element') };
}
export const NO_MESHER = 'This version of Nodal has no component that fills a surface with solid elements. The surface is on the canvas in the right size, ready for it.';
