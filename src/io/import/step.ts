/**
 * A reader for the exchange structure of ISO 10303-21 (STEP files), as far as IFC files use it: the header and the
 * instances `#12=IFCBEAM('…',$,(#3,#4),.BEAM.,IFCLABEL('x'));`. Instances are found in one pass and their attributes are
 * taken apart only when they are asked for, so that a large file with few structural parts is quick to read.
 */
import { ImportError } from './types';

export interface Ref { r: number }
export interface Typed { t: string; v: Arg[] }
export interface Enum { e: string }
/** $ and * are null. */
export type Arg = number | string | null | Ref | Enum | Typed | Arg[];
export const isRef = (a: Arg | undefined): a is Ref => !!a && typeof a === 'object' && !Array.isArray(a) && 'r' in a;
export const isTyped = (a: Arg | undefined): a is Typed => !!a && typeof a === 'object' && !Array.isArray(a) && 't' in a;
export const isEnum = (a: Arg | undefined): a is Enum => !!a && typeof a === 'object' && !Array.isArray(a) && 'e' in a;
/** The value inside a typed one such as IFCLENGTHMEASURE(3.). */
export const plain = (a: Arg | undefined): Arg => (isTyped(a) ? plain(a.v[0]) : a ?? null);

/** The encodings of text: '' for an apostrophe, \X2\00E4\X0\, \X4\…, \X\E4, \S\d, \\ . */
export function stepText(s: string): string {
  return s.replace(/''/g, "'").replace(/\\X2\\([0-9A-Fa-f]*)\\X0\\/g, (_, h: string) => (h.match(/.{4}/g) ?? []).map(x => String.fromCharCode(parseInt(x, 16))).join(''))
    .replace(/\\X4\\([0-9A-Fa-f]*)\\X0\\/g, (_, h: string) => (h.match(/.{8}/g) ?? []).map(x => { const c = parseInt(x, 16); return c <= 0x10ffff ? String.fromCodePoint(c) : '?'; }).join(''))
    .replace(/\\X\\([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))).replace(/\\S\\(.)/g, (_, c: string) => String.fromCharCode(c.charCodeAt(0) + 128)).replace(/\\P[A-I]\\/g, '').replace(/\\\\/g, '\\');
}

export class StepFile {
  readonly schema: string;
  private where = new Map<number, [type: string, from: number, to: number]>();
  private cache = new Map<number, Arg[]>();
  private types = new Map<string, number[]>();
  constructor(private text: string, max = Infinity) {
    if (!/^\uFEFF?\s*(\/\*[\s\S]*?\*\/\s*)?ISO-10303-21\s*;/.test(text.slice(0, 4000))) throw new ImportError('This is not an IFC file in the usual text form (STEP). IFC in XML or in a zip cannot be read: save it as .ifc.');
    const data = text.search(/\bDATA\s*(\([^;]*\))?\s*;/); if (data < 0) throw new ImportError('This IFC file has no data section. It may be damaged or cut short.');
    this.schema = (/FILE_SCHEMA\s*\(\s*\(\s*'([^']*)'/i.exec(text.slice(0, data))?.[1] ?? '').toUpperCase();
    const n = text.length; let i = text.indexOf(';', data) + 1, ended = false;
    /** Past a string or a comment that starts at i. */
    const past = (k: number): number => { if (text.charCodeAt(k) === 39) { let e = k + 1; for (;;) { e = text.indexOf("'", e); if (e < 0) return n; if (text.charCodeAt(e + 1) === 39) e += 2; else return e + 1; } } const e = text.indexOf('*/', k + 2); return e < 0 ? n : e + 2; };
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c === 35) {                                                                                       // #
        let e = i + 1; while (e < n) { const d = text.charCodeAt(e); if (d < 48 || d > 57) break; e++; }
        const id = Number(text.slice(i + 1, e)); while (e < n && text.charCodeAt(e) !== 61) e++; e++;
        while (e < n && text.charCodeAt(e) <= 32) e++;
        const t0 = e; while (e < n && text.charCodeAt(e) !== 40) e++;
        const type = text.slice(t0, e).trim().toUpperCase(), from = e + 1; let last = e;
        while (e < n) { const d = text.charCodeAt(e); if (d === 39 || (d === 47 && text.charCodeAt(e + 1) === 42)) { e = past(e); continue; } if (d === 41) last = e; if (d === 59) break; e++; }
        if (e >= n) { i = n; break; }
        if (type) { this.where.set(id, [type, from, last]); const l = this.types.get(type); if (l) l.push(id); else this.types.set(type, [id]); if (this.where.size > max) throw new ImportError(`This IFC file has more than ${max.toLocaleString('en-US')} records, which is more than Nodal takes on. Export only the structural parts.`); }
        i = e + 1;
      } else if (c === 47 && text.charCodeAt(i + 1) === 42) i = past(i);
      else if (c === 69 && text.startsWith('ENDSEC', i)) { ended = true; break; }
      else i++;
    }
    if (!this.where.size) throw new ImportError('This IFC file has no records.');
    if (!ended) throw new ImportError('This IFC file ends in the middle of its data: it is damaged or was cut short.');
  }
  get size(): number { return this.where.size; }
  type(id: number): string { return this.where.get(id)?.[0] ?? ''; }
  all(...types: string[]): number[] { return types.flatMap(t => this.types.get(t) ?? []).sort((a, b) => a - b); }
  typeCounts(): [string, number][] { return [...this.types].map(([t, l]) => [t, l.length]); }
  args(id: number): Arg[] {
    const old = this.cache.get(id); if (old) return old;
    const w = this.where.get(id); if (!w) return [];
    const a = this.parse(w[1], w[2]); this.cache.set(id, a); return a;
  }
  private parse(from: number, to: number): Arg[] {
    const s = this.text; let i = from;
    const list = (): Arg[] => {
      const out: Arg[] = [];
      for (;;) {
        while (i < to && (s.charCodeAt(i) <= 32 || s.charCodeAt(i) === 44)) i++;
        if (i >= to) return out;
        const c = s[i];
        if (c === ')') { i++; return out; }
        if (c === '(') { i++; out.push(list()); continue; }
        if (c === '$' || c === '*') { i++; out.push(null); continue; }
        if (c === '#') { let e = i + 1; while (e < to && s.charCodeAt(e) >= 48 && s.charCodeAt(e) <= 57) e++; out.push({ r: Number(s.slice(i + 1, e)) }); i = e; continue; }
        if (c === "'") { let e = i + 1; for (;;) { e = s.indexOf("'", e); if (e < 0) { e = to; break; } if (s[e + 1] === "'") e += 2; else break; } out.push(stepText(s.slice(i + 1, e))); i = e + 1; continue; }
        if (c === '"') { const e = s.indexOf('"', i + 1); out.push(s.slice(i + 1, e)); i = e < 0 ? to : e + 1; continue; }
        if (c === '/' && s[i + 1] === '*') { const e = s.indexOf('*/', i); i = e < 0 ? to : e + 2; continue; }
        if (c === '.' && /[A-Za-z_]/.test(s[i + 1] ?? '')) { const e = s.indexOf('.', i + 1); out.push({ e: s.slice(i + 1, e).toUpperCase() }); i = e + 1; continue; }
        if (/[A-Za-z_]/.test(c)) { let e = i; while (e < to && /[\w]/.test(s[e])) e++; const t = s.slice(i, e).toUpperCase(); while (e < to && s.charCodeAt(e) <= 32) e++; if (s[e] === '(') { i = e + 1; out.push({ t, v: list() }); } else { i = e; out.push(NaN); } continue; }      // a bare word is what some programs write for a number that failed (nan, inf)
        let e = i; while (e < to && !/[,()\s]/.test(s[e])) e++;
        const x = Number(s.slice(i, e)); out.push(Number.isFinite(x) ? x : NaN); i = Math.max(e, i + 1);
      }
    };
    return list();
  }
}
