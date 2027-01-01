/** Opens a file by its kind: what every way into the import (window, drop, assistant, worker, tests) calls. */
import { readDXF } from './dxf';
import { readIFC } from './ifc';
import { readBodies } from './bodies';
import { readTables } from './tables';
import { formatOf, refusal } from './kinds';
import { ImportError, RawModel } from './types';

export async function readModel(name: string, buf: ArrayBuffer): Promise<RawModel> {
  const no = refusal(name, buf.byteLength); if (no) throw new ImportError(no);
  const f = formatOf(name)!; let raw: RawModel;
  try { raw = f === 'DXF' ? readDXF(name, buf) : f === 'IFC' ? readIFC(name, buf) : f === 'CSV' ? readTables(name, buf) : await readBodies(name, buf, f); }
  catch (e) { if (e instanceof ImportError) throw e; const m = (e as Error)?.message ?? ''; throw new ImportError(/^(No |The 3DM|There )/.test(m) ? m : `This ${f} file could not be read: it may be damaged, or not be a ${f} file. (${m.slice(0, 120) || 'unknown error'})`); }
  const bad = (p: { x: number; y: number; z: number }) => !(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z));
  const n = raw.members.length; raw.members = raw.members.filter(m => !bad(m.a) && !bad(m.b)); if (raw.members.length < n) raw.skipped.push({ what: 'member', count: n - raw.members.length, why: 'a coordinate is not a number' });
  return raw;
}
