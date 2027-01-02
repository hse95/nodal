/** Opens a file by its kind: what every way into the import (window, drop, assistant, worker, tests) calls. */
import { readDXF } from './dxf';
import { readIFC } from './ifc';
import { readBodies } from './bodies';
import { readTables } from './tables';
import { extOf, formatOf, refusal, sniff } from './kinds';
import { countOf, Format, ImportError, RawModel } from './types';

/** `as`: read it as this kind, whatever its name says. Without it, a file whose content is of another kind than its ending is refused with the real kind. */
export async function readModel(name: string, buf: ArrayBuffer, as?: Format): Promise<RawModel> {
  const no = refusal(name, buf.byteLength); if (no) throw new ImportError(no);
  const f = as ?? formatOf(name)!, real = as ? null : sniff(buf); let raw: RawModel;
  // A DWG, a zipped IFC and a spreadsheet have words of their own in the readers.
  if (real && real.format !== f && !(f === 'DXF' && /DWG/.test(real.kind)) && !(/ZIP/.test(real.kind) && (f === 'IFC' || f === 'CSV'))) throw new ImportError(`This is ${real.kind}, not ${/^[AIO]/.test(f) ? 'an' : 'a'} ${f} file, although its name ends in .${extOf(name)}. ${real.format ? `Rename it, or let the import window read it as ${real.format}.` : 'Nodal cannot import it.'}`, real.format);
  try { raw = f === 'DXF' ? readDXF(name, buf) : f === 'IFC' ? readIFC(name, buf) : f === 'CSV' ? readTables(name, buf) : await readBodies(name, buf, f); }
  catch (e) { if (e instanceof ImportError) throw e; const m = (e as Error)?.message ?? ''; throw new ImportError(/^(No |The 3DM|There )/.test(m) ? m : `This ${f} file could not be read: it may be damaged, or not be a ${f} file. (${m.slice(0, 120) || 'unknown error'})`); }
  const all = [raw, ...(raw.ask?.choices.map(c => c.model) ?? [])]; for (const r of new Set(all.flatMap(q => [q, ...(q.other ? [q.other.model] : [])]))) clear(r);
  if (as && as !== formatOf(name)) for (const r of new Set(all)) r.facts.unshift(`Read as ${as}, although its ending is .${extOf(name)}`);
  if (all.every(r => !r.members.length && !r.arcs.length && !r.shells.length && !r.bodies.length && !r.points.length)) throw new ImportError(`Nothing in this file can be used: ${raw.skipped.slice(0, 4).map(q => `${countOf(q)} (${q.why})`).join('; ')}.`);
  return raw;
}

/** Takes out everything with a number that is not finite, and says so: the analyses refuse such numbers, and the file is where they come from. */
function clear(raw: RawModel): void {
  const ok = (...p: { x: number; y: number; z: number }[]) => p.every(q => Number.isFinite(q.x) && Number.isFinite(q.y) && Number.isFinite(q.z)), why = 'a coordinate or value of it is not a number';
  const keep = <T,>(l: T[], what: string, good: (x: T) => boolean): T[] => { const k = l.filter(good); if (k.length < l.length) raw.skipped.push({ what, count: l.length - k.length, why }); return k; };
  raw.members = keep(raw.members, 'member', m => ok(m.a, m.b)); let turned = 0; for (const m of raw.members) if (m.up && !ok(m.up)) { delete m.up; turned++; } if (turned) raw.skipped.push({ what: 'direction', count: turned, why: 'a number of it cannot be read, so the section of this member stands in its usual position' });
  raw.arcs = keep(raw.arcs, 'arc', a => ok(a.c, a.x, a.y, a.p0, a.p1) && Number.isFinite(a.sweep)); raw.points = keep(raw.points, 'point', p => ok(p)); raw.supports = keep(raw.supports, 'support', s => ok(s.p));
  raw.loads = keep(raw.loads, 'load', l => (l.kind === 'point' ? ok(l.p, l.f, l.m) : ok(l.kind === 'line' ? l.q : l.g)));
  let faces = 0;
  for (const s of raw.shells) {
    const m = s.mesh; if (m.v.every(Number.isFinite)) continue; const at = (i: number) => m.v.slice(3 * i, 3 * i + 3), good = m.f.filter(f => f.every(i => at(i).every(Number.isFinite))); faces += m.f.length - good.length;
    // Without the spoiled points, which would spoil the size of the model too.
    const to = new Map<number, number>(), vs: number[] = []; m.f = good.map(f => f.map(i => { let j = to.get(i); if (j === undefined) { j = vs.length / 3; to.set(i, j); vs.push(...at(i)); } return j; })); m.v = vs;
  }
  raw.shells = raw.shells.filter(s => s.mesh.f.length); if (faces) raw.skipped.push({ what: 'shell face', count: faces, why });
}
