/** Which files the import takes, and what to say about the others. Apart from the readers, so that the page can ask without loading them. */
import { Format, LIMITS } from './types';

export const IMPORT_TYPES = '.ifc,.dxf,.stl,.obj,.3dm,.csv,.txt';
const EXT: Record<string, Format> = { ifc: 'IFC', dxf: 'DXF', stl: 'STL', obj: 'OBJ', '3dm': '3DM', csv: 'CSV', txt: 'CSV', tsv: 'CSV' };
export const extOf = (name: string): string => (name.includes('.') ? name.toLowerCase().split('.').pop()! : '');
export const formatOf = (name: string): Format | null => EXT[extOf(name)] ?? null;
/** What to say about a file that cannot be read, from its name and size; empty when it can be tried. */
export function refusal(name: string, size: number, phone = false): string {
  const e = extOf(name), max = phone ? LIMITS.bytesPhone : LIMITS.bytes;
  if (e === 'dwg') return 'DWG is a closed format that Nodal cannot read. Save the drawing as DXF in your CAD program.';
  if (/^(step|stp|iges|igs)$/.test(e)) return 'STEP and IGES files hold curved solids that need a CAD kernel, which Nodal does not have. Export the model as STL, IFC or DXF.';
  if (/^(xlsx|xls|ods)$/.test(e)) return 'Save the sheet as CSV and import that file.';
  if (/^(ifczip|ifcxml)$/.test(e)) return 'Nodal reads IFC as a plain .ifc file. Unzip the file, or export it as .ifc.';
  if (/^(rvt|rfa|skp|blend|max|fbx|3ds|dgn|nwd|sldprt|sldasm|ipt|f3d)$/.test(e)) return `Nodal cannot read .${e} files. Export the model from its program as IFC, DXF or STL.`;
  if (!formatOf(name)) return `Nodal does not import files of this kind${e ? ` (.${e})` : ''}. It reads IFC, DXF, STL, OBJ, 3DM and CSV.`;
  if (size === 0) return 'This file is empty.';
  if (size > max) return `This file is ${Math.round(size / 1e6)} MB. Nodal reads files of up to ${max / 1e6} MB${phone ? ' on a phone' : ''}: export only the structural parts, or a coarser surface.`;
  return '';
}
