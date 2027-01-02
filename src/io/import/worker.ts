/** Reads a file and applies the choices away from the page, so that a large file never holds it up. */
import { convert } from './convert';
import { readModel } from './read';
import { Format, ImportError, ImportOptions, RawModel } from './types';

let raw: RawModel | null = null;
/** What the window needs to know before the first conversion; the members themselves stay here. */
const summary = (r: RawModel) => ({ format: r.format, unit: r.unit, label: r.label, other: r.other?.label, lines: r.members.length + r.arcs.length, shells: r.shells.length, bodies: r.bodies.length, points: r.points.length, arcs: r.arcs.length, supports: r.supports.length });
self.onmessage = async (ev: MessageEvent<{ id: number; name?: string; buf?: ArrayBuffer; as?: Format; options?: ImportOptions }>) => {
  const { id, name, buf, as, options } = ev.data;
  try {
    if (buf) { raw = await readModel(name!, buf, as); self.postMessage({ id, ok: true, raw: summary(raw) }); }
    else { if (!raw) throw new Error('No file is open'); self.postMessage({ id, ok: true, out: convert(raw, options!) }); }
  } catch (e) { self.postMessage({ id, ok: false, error: (e as Error).message || 'This file could not be read.', readAs: e instanceof ImportError ? e.readAs : undefined }); }
};
