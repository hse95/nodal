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

/** What a file really is, from its first bytes: a format of the import, the name of another kind, or null when that is not clear. */
export function sniff(buf: ArrayBuffer): { format?: Format; kind: string } | null {
  const b = new Uint8Array(buf, 0, Math.min(buf.byteLength, 4096)), t = new TextDecoder('latin1').decode(b), is = (...x: number[]) => x.every((q, i) => b[i] === q);
  if (is(0x89, 0x50, 0x4e, 0x47)) return { kind: 'a PNG picture' }; if (is(0xff, 0xd8, 0xff)) return { kind: 'a JPEG picture' }; if (t.startsWith('GIF8')) return { kind: 'a GIF picture' }; if (t.startsWith('RIFF') && t.slice(8, 12) === 'WEBP') return { kind: 'a WebP picture' };
  if (t.slice(0, 1100).includes('%PDF-')) return { kind: 'a PDF' }; if (/^AC10\d\d/.test(t)) return { kind: 'a DWG drawing' }; if (is(0x50, 0x4b, 3, 4)) return { kind: 'a ZIP file' };
  if (/^(\uFEFF|ï»¿)?\s*(\/\*[\s\S]*?\*\/\s*)?ISO-10303-21\s*;/.test(t)) { const q = /FILE_SCHEMA\s*\(\s*\(\s*'([^']*)/i.exec(t)?.[1]; return q && !/^IFC/i.test(q) ? { kind: 'a STEP file' } : { format: 'IFC', kind: 'an IFC file' }; }
  if (t.startsWith('3D Geometry File Format')) return { format: '3DM', kind: 'a 3DM file' };
  if (/^(\uFEFF|ï»¿)?(\s*999\r?\n[^\n]*\n)*\s*0\s*\r?\n\s*SECTION\b/.test(t) || t.startsWith('AutoCAD Binary DXF')) return { format: 'DXF', kind: 'a DXF drawing' };
  if (/^\s*solid\b/i.test(t) && /\b(facet|endsolid)\b/i.test(t)) return { format: 'STL', kind: 'an STL file' };
  if (buf.byteLength > 84) { const n = new DataView(buf).getUint32(80, true); if (n > 0 && buf.byteLength === 84 + 50 * n) return { format: 'STL', kind: 'an STL file' }; }
  if (/^\s*<(!doctype html|html)\b/i.test(t)) return { kind: 'a web page' };
  if (/^(v|vn|vt) +[-+.\d]+ +[-+.\d]+/m.test(t) && /^(f|l) +-?\d+/m.test(new TextDecoder('latin1').decode(new Uint8Array(buf, Math.max(0, buf.byteLength - 4096))))) return { format: 'OBJ', kind: 'an OBJ file' };
  return null;
}
