/** Opens a file by its kind: what every way into the import (window, drop, assistant, worker, tests) calls. */
import { readDXF } from './dxf';
import { readIFC } from './ifc';
import { readBodies } from './bodies';
import { readTables } from './tables';
import { Format, ImportError, LIMITS, RawModel } from './types';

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
export async function readModel(name: string, buf: ArrayBuffer): Promise<RawModel> {
  const no = refusal(name, buf.byteLength); if (no) throw new ImportError(no);
  const f = formatOf(name)!; let raw: RawModel;
  try { raw = f === 'DXF' ? readDXF(name, buf) : f === 'IFC' ? readIFC(name, buf) : f === 'CSV' ? readTables(name, buf) : await readBodies(name, buf, f); }
  catch (e) { if (e instanceof ImportError) throw e; const m = (e as Error)?.message ?? ''; throw new ImportError(/^(No |The 3DM|There )/.test(m) ? m : `This ${f} file could not be read: it may be damaged, or not be a ${f} file. (${m.slice(0, 120) || 'unknown error'})`); }
  const bad = (p: { x: number; y: number; z: number }) => !(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z));
  const n = raw.members.length; raw.members = raw.members.filter(m => !bad(m.a) && !bad(m.b)); if (raw.members.length < n) raw.skipped.push({ what: 'member', count: n - raw.members.length, why: 'a coordinate is not a number' });
  return raw;
}
