/**
 * DXF as a structural model: lines, polylines, arcs and 3D faces with their layers, units and blocks. Written from the
 * published DXF reference (group codes; the arbitrary axis algorithm for entities drawn in a plane of their own).
 */
import { V3, v, add, sub, mul, cross, dot, len, unit, Xform, xMul, xPoint, xVector, xTranslate, xIdentity } from '../../geom/vec';
import { nurbsDomain, nurbsPoint } from '../../geom/curve';
import { findShape } from '../../design/shapes';
import { clean, count, countOf, ImportError, LIMITS, RawGroup, RawModel, SkipList } from './types';

/** $INSUNITS: meters per drawing unit. */
const INSUNITS: Record<number, [number, string]> = { 1: [0.0254, 'in'], 2: [0.3048, 'ft'], 3: [1609.344, 'mi'], 4: [1e-3, 'mm'], 5: [1e-2, 'cm'], 6: [1, 'm'], 7: [1e3, 'km'], 8: [0.0254e-6, 'microinch'], 9: [0.0254e-3, 'mil'], 10: [0.9144, 'yd'], 13: [1e-6, 'µm'], 14: [0.1, 'dm'], 15: [10, 'dam'], 16: [100, 'hm'], 21: [1200 / 3937, 'US survey ft'] };
interface Ent { type: string; layer: string; c: number[]; s: string[]; verts?: Ent[] }
/** `file`: the other drawing that an external reference stands for. */
interface Block { base: V3; ents: Ent[]; file?: string }

/** First value of a group code as a number: the default when the code is missing, NaN when its text is not a number. What is built from a NaN is left out and reported (read.ts). */
const num = (e: Ent, code: number, def = 0): number => { const i = e.c.indexOf(code); return i < 0 ? def : e.s[i] === '' ? NaN : Number(e.s[i]); };
const has = (e: Ent, code: number): boolean => e.c.includes(code);
/** A point of an entity. x and y have to be there; z is 0 in a plane drawing. */
const pt = (e: Ent, k: number): V3 => v(num(e, 10 + k, NaN), num(e, 20 + k, NaN), num(e, 30 + k));
const many = (e: Ent, code: number): number[] => { const o: number[] = []; for (let i = 0; i < e.c.length; i++) if (e.c[i] === code) o.push(Number(e.s[i])); return o; };

/** Axes of the plane an entity is drawn in, from its extrusion direction (arbitrary axis algorithm). */
function ocs(e: Ent): Xform {
  const n = has(e, 210) || has(e, 220) || has(e, 230) ? unit(v(num(e, 210), num(e, 220), num(e, 230, 1))) : v(0, 0, 1);
  if (Math.abs(n.x) < 1e-12 && Math.abs(n.y) < 1e-12 && n.z > 0) return xIdentity();
  const x = unit(Math.abs(n.x) < 1 / 64 && Math.abs(n.y) < 1 / 64 ? cross(v(0, 1, 0), n) : cross(v(0, 0, 1), n)), y = unit(cross(n, x));
  return [x.x, y.x, n.x, 0, x.y, y.y, n.y, 0, x.z, y.z, n.z, 0, 0, 0, 0, 1];
}

function decode(buf: ArrayBuffer): string {
  const head = new TextDecoder('latin1').decode(buf.slice(0, 64));
  if (/^AC10\d\d/.test(head)) throw new ImportError('This is a DWG drawing, not DXF. DWG is a closed format that Nodal cannot read: save the drawing as DXF in your CAD program.');
  if (head.startsWith('AutoCAD Binary DXF')) throw new ImportError('This is a binary DXF file. Save it as an ordinary (ASCII) DXF file.');
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1252').decode(buf); }
}

export function readDXF(name: string, buf: ArrayBuffer): RawModel {
  const text = decode(buf);
  const skip = new SkipList(), blocks = new Map<string, Block>(), layers = new Map<string, { off: string }>(), top: Ent[] = [];
  let texts = 0, insunits = 0, measurement = -1, entities = 0;

  // ---- reading the pairs of group code and value, entity by entity
  let at = 0;
  const line = (): string | null => { if (at >= text.length) return null; let e = text.indexOf('\n', at); if (e < 0) e = text.length; const s = text.slice(at, e > at && text[e - 1] === '\r' ? e - 1 : e); at = e + 1; return s; };
  let code = -1, val = '', eof = false, done = false, cut = '';
  const next = (): boolean => { for (;;) { const a = line(); if (a === null) return false; const b = line(); if (b === null) return false; code = parseInt(a, 10); if (Number.isNaN(code)) throw new ImportError('This file is not a readable DXF file: a group code is missing. It may be damaged or cut short.'); val = b.trim(); if (code !== 999) return true; } };
  let more = next();
  /** The file ends inside of an entity. Only a line that is there from end to end can still be used. */
  let half: Ent | null = null; const whole = (e: Ent): boolean => e.type === 'LINE' && [10, 20, 11, 21].every(c => e.c.includes(c)) && e.c.includes(30) === e.c.includes(31) && /\n$/.test(text), broken = (e: Ent): void => { half = e; };
  const entity = (): Ent => {
    const e: Ent = { type: val.toUpperCase(), layer: '0', c: [], s: [] };
    while ((more = next()) && code !== 0) { if (code === 8) e.layer = val; else { e.c.push(code); e.s.push(val); } }
    if (!more) broken(e);
    if (++entities > LIMITS.entities) throw new ImportError(`This drawing has more than ${count(LIMITS.entities, 'object')}. Keep only the layers of the structure and try again.`);
    return e;
  };
  /** Entities until the word that ends the section or block. */
  const list = (end: string, out: Ent[]): void => {
    while (more && !(code === 0 && val === end)) {
      const e = entity();
      if (e.type === 'POLYLINE') { e.verts = []; while (more && code === 0 && val === 'VERTEX') e.verts.push(entity()); if (more && code === 0 && val === 'SEQEND') entity(); }
      else if (e.type === 'INSERT' && num(e, 66) === 1) { while (more && code === 0 && val === 'ATTRIB') { entity(); texts++; } if (more && code === 0 && val === 'SEQEND') entity(); }
      if (!more && !(half === e && whole(e))) { cut = e.type; break; }
      out.push(e);
    }
  };
  const is = (c: number, t?: string): boolean => code === c && (t === undefined || val === t), value = (): string => val;
  let seen = false;
  while (more) {
    if (!is(0, 'SECTION')) { if (is(0, 'EOF')) { eof = true; break; } more = next(); continue; }
    more = next(); const sec: string = value(); more = next(); seen = true;
    if (sec === 'HEADER') {
      let key = '';
      while (more && !is(0, 'ENDSEC')) { if (is(9)) key = value(); else if (key === '$INSUNITS' && is(70)) insunits = parseInt(value(), 10); else if (key === '$MEASUREMENT' && is(70)) measurement = parseInt(value(), 10); more = next(); }
    } else if (sec === 'TABLES') {
      while (more && !is(0, 'ENDSEC')) {
        if (is(0, 'LAYER')) { const e = entity(), i = e.c.indexOf(2); if (i >= 0) layers.set(e.s[i].toUpperCase(), { off: (num(e, 70) & 1) ? 'the layer is frozen in the drawing' : num(e, 62, 7) < 0 ? 'the layer is switched off in the drawing' : '' }); }
        else more = next();
      }
    } else if (sec === 'BLOCKS') {
      while (more && !is(0, 'ENDSEC')) {
        if (is(0, 'BLOCK')) { const head = entity(), i = head.c.indexOf(2), xr = num(head, 70) & (4 | 8), b: Block = { base: v(num(head, 10), num(head, 20), num(head, 30)), ents: [], ...(xr ? { file: clean(head.s[head.c.indexOf(1)] ?? '', 60) || clean(head.s[i] ?? '') || 'another drawing' } : {}) }; list('ENDBLK', b.ents); blocks.set((i >= 0 ? head.s[i] : '').toUpperCase(), b); if (more) entity(); }
        else more = next();
      }
    } else if (sec === 'ENTITIES') { list('ENDSEC', top); done = more; }
    else while (more && !is(0, 'ENDSEC')) more = next();
  }
  if (!seen) throw new ImportError('This file is not a readable DXF file: it has no sections. It may be damaged, or a file of another kind with this name.');

  const CUT = eof ? '' : done ? 'The end of this file is missing (EOF). The section with the drawing is complete, so its objects are all there; the file was still cut short, and it is safer to export it again.' : `This file was cut short: it ends in the middle of its data.${cut ? ` The last object (${cut.toLowerCase()}) is incomplete and is left out.` : ''} Objects after that place are missing. Export the drawing again.`;
  // ---- geometry, one group per layer
  const raw: RawModel = { format: 'DXF', name, unit: { f: 1, label: 'unknown', known: false }, groups: [], members: [], arcs: [], shells: [], bodies: [], points: [], supports: [], loads: [], facts: [], assumed: [], skipped: [], warnings: [] };
  const u = INSUNITS[insunits];
  raw.unit = u ? { f: u[0], label: u[1], known: true } : { f: measurement === 0 ? 0.0254 : 0.001, label: measurement === 0 ? 'in' : 'mm', known: false };
  if (CUT) raw.warnings.push(CUT);
  const index = new Map<string, number>(), faces = new Map<number, { v: number[]; f: number[][] }>(), used = new Map<string, number>();
  const group = (layer: string, as: 'beam' | 'shell'): number => {
    const key = layer.toUpperCase() + '|' + as, old = index.get(key); if (old !== undefined) return old;
    const off = layers.get(layer.toUpperCase())?.off, shape = as === 'beam' ? findShape(layer) : undefined;
    const g: RawGroup = { label: clean(layer) || '0', role: as === 'beam' ? 'member' : 'plate', as: off ? 'out' : as, ...(off ? { off } : {}), ...(shape ? { section: { kind: 'aisc', name: shape.name }, sectionName: shape.name } : {}) };
    raw.groups.push(g); index.set(key, raw.groups.length - 1); return raw.groups.length - 1;
  };
  let made = 0;
  const grow = () => { if (++made > LIMITS.entities) throw new ImportError(`With its blocks inserted, this drawing has more than ${count(LIMITS.entities, 'object')}. Keep only the layers of the structure and try again.`); };
  const seg = (a: V3, b: V3, layer: string) => { grow(); raw.members.push({ a, b, g: group(layer, 'beam') }); };
  /** An arc in the plane of x and y about c, from angle a0 on. */
  const arc = (m: Xform, c: V3, x: V3, y: V3, a0: number, sweep: number, layer: string, ends?: [V3, V3]) => {
    grow(); const C = xPoint(m, c), X0 = xVector(m, x), Y0 = xVector(m, y), X = add(mul(X0, Math.cos(a0)), mul(Y0, Math.sin(a0))), Y = add(mul(X0, -Math.sin(a0)), mul(Y0, Math.cos(a0)));
    if (!(len(X) > 0) || !(sweep > 0)) { skip.add('arc', Number.isNaN(len(X)) || Number.isNaN(sweep) ? 'a number of it cannot be read' : 'it has no size'); return; }
    raw.arcs.push({ c: C, x: X, y: Y, sweep, p0: ends ? xPoint(m, ends[0]) : add(C, X), p1: ends ? xPoint(m, ends[1]) : Math.abs(sweep - 2 * Math.PI) < 1e-9 ? add(C, X) : add(C, add(mul(X, Math.cos(sweep)), mul(Y, Math.sin(sweep)))), g: group(layer, 'beam') });
  };
  /** The vertices of a flat polyline with their bulges (the tangent of a quarter of the angle of the arc that follows). */
  const bulged = (m: Xform, p: V3[], bulge: number[], closed: boolean, layer: string) => {
    for (let i = 0; i + (closed ? 0 : 1) < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length], k = bulge[i] ?? 0, d = sub(b, a), L = len(d); if (L === 0) continue; if (!Number.isFinite(k) && Number.isFinite(L)) { skip.add('arc', 'a number of it cannot be read'); continue; }
      if (Math.abs(k) < 1e-9) { seg(xPoint(m, a), xPoint(m, b), layer); continue; }
      const th = 4 * Math.atan(k), left = v(-d.y / L, d.x / L, 0), c = add(mul(add(a, b), 0.5), mul(left, (L / 2) / Math.tan(th / 2))), x = sub(a, c), y = mul(v(-x.y, x.x, 0), Math.sign(k));
      arc(m, c, x, y, 0, Math.abs(th), layer, [a, b]);
    }
  };
  const face = (p: V3[], layer: string) => { grow(); const g = group(layer, 'shell'); let m = faces.get(g); if (!m) faces.set(g, m = { v: [], f: [] }); const o = m.v.length / 3; for (const q of p) m.v.push(q.x, q.y, q.z); m.f.push(p.map((_, i) => o + i)); };

  let thick = 0, fits = 0, short = 0; /** `frozen`: the block stands on this frozen layer, where nothing of it is seen. */
  const draw = (ents: Ent[], M: Xform, inherit: string | null, depth: number, path: string[], frozen = ''): void => {
    for (const e of ents) {
      if (num(e, 67) === 1) { skip.add('object', 'it is on a layout (paper space), not in the model'); continue; }
      if (num(e, 60) === 1) { skip.add('object', 'it is hidden in the drawing'); continue; }
      const layer = frozen || (e.layer === '0' && inherit !== null ? inherit : e.layer), O = () => xMul(M, ocs(e));
      if (num(e, 39) && /^(LINE|LWPOLYLINE|POLYLINE|ARC|CIRCLE|POINT)$/.test(e.type)) thick++;
      switch (e.type) {
        case 'LINE': if ([10, 20, 11, 21].some(c => !has(e, c))) { skip.add('line', 'one of its ends is not in the file'); break; } seg(xPoint(M, pt(e, 0)), xPoint(M, pt(e, 1)), layer); break;
        case 'LWPOLYLINE': {
          const p: V3[] = [], b: number[] = [], z = num(e, 38);
          e.c.forEach((c, i) => { const x = Number(e.s[i]); if (c === 10) { p.push(v(x, NaN, z)); b.push(0); } else if (c === 20 && p.length) p[p.length - 1].y = x; else if (c === 42 && p.length) b[b.length - 1] = x; });
          if (p.length < 2) { skip.add('polyline', 'it has fewer than two points'); break; } if (has(e, 90) && num(e, 90) !== p.length) short++;
          bulged(O(), p, b, (num(e, 70) & 1) === 1, layer); break;
        }
        case 'POLYLINE': {
          const fl = num(e, 70), vs = e.verts ?? [];
          if (fl & 64) {
            const p = vs.filter(q => num(q, 70) & 64).map(q => xPoint(M, pt(q, 0)));
            for (const q of vs) if ((num(q, 70) & 128) && !(num(q, 70) & 64)) { const ix = [71, 72, 73, 74].map(c => Math.abs(num(q, c))).filter(i => i !== 0); if (ix.length >= 3 && ix.every(i => i <= p.length)) face(ix.map(i => p[i - 1]), layer); else skip.add('3D face', ix.length < 3 ? 'it has fewer than three corners' : 'it names a point that is not there'); }
          } else if (fl & 16) {
            const p = vs.filter(q => !(num(q, 70) & 16)).map(q => xPoint(M, pt(q, 0))), m = num(e, 71), n = num(e, 72), cm = fl & 1 ? 0 : 1, cn = fl & 32 ? 0 : 1;
            if (m * n !== p.length) { skip.add('polygon mesh', 'its points do not match its size'); break; }
            for (let i = 0; i < m - cm; i++) for (let j = 0; j < n - cn; j++) face([[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([a, b]) => p[(a % m) * n + (b % n)]), layer);
          } else if (fl & 8) {
            const p = vs.filter(q => !(num(q, 70) & 16)).map(q => xPoint(M, pt(q, 0))); if (p.length < 2) skip.add('polyline', 'it has fewer than two points'); for (let i = 0; i + (fl & 1 ? 0 : 1) < p.length; i++) { const b = p[(i + 1) % p.length]; if (len(sub(b, p[i])) !== 0) seg(p[i], b, layer); }
          } else { const q = vs.filter(x => !(num(x, 70) & 16)), z = num(e, 30); if (q.length < 2) { skip.add('polyline', 'it has fewer than two points'); break; } bulged(O(), q.map(x => v(num(x, 10, NaN), num(x, 20, NaN), z)), q.map(x => num(x, 42)), (fl & 1) === 1, layer); }
          break;
        }
        case 'ARC': { const a0 = num(e, 50) * Math.PI / 180; let s = num(e, 51) * Math.PI / 180 - a0; s -= 2 * Math.PI * Math.floor(s / (2 * Math.PI)); if (s < 1e-12) s = 2 * Math.PI; const r = num(e, 40, NaN); arc(O(), pt(e, 0), v(r), v(0, r), a0, s, layer); break; }
        case 'CIRCLE': { const r = num(e, 40, NaN); arc(O(), pt(e, 0), v(r), v(0, r), 0, 2 * Math.PI, layer); break; }
        case 'ELLIPSE': {
          const n = has(e, 230) || has(e, 210) || has(e, 220) ? unit(v(num(e, 210), num(e, 220), num(e, 230, 1))) : v(0, 0, 1), x = pt(e, 1), y = mul(cross(n, x), num(e, 40, 1)), a0 = num(e, 41), a1 = num(e, 42, 2 * Math.PI); let s = a1 - a0; while (s <= 1e-12) s += 2 * Math.PI;
          arc(M, pt(e, 0), x, y, a0, Math.min(s, 2 * Math.PI), layer); break;
        }
        case 'SPLINE': {
          const x = many(e, 10), y = many(e, 20), z = many(e, 30), cps = x.map((q, i) => v(q, y[i] ?? NaN, z[i] ?? 0)), deg = num(e, 71, 3), k = many(e, 40), w = many(e, 41), fx = many(e, 11), fy = many(e, 21), fz = many(e, 31);
          let p: V3[] = [];
          if (cps.length > deg && k.length !== cps.length + deg + 1) { skip.add('spline', 'its knots do not belong to its points'); break; }
          if (cps.length > deg) { const c = { k: 'nurbs' as const, deg, cps, w: w.length === cps.length ? w : cps.map(() => 1), knots: k }, [t0, t1] = nurbsDomain(c), n = Math.min(400, 24 * (cps.length - deg)); p = Array.from({ length: n + 1 }, (_, i) => nurbsPoint(c, t0 + (t1 - t0) * i / n)); }
          else if (fx.length > 1) {
            // The curve itself is not in the file, only points on it: what the drawing program makes of them is its own affair.
            p = fx.map((q, i) => v(q, fy[i] ?? NaN, fz[i] ?? 0)); for (let i = 0; i + 1 < p.length; i++) if (len(sub(p[i + 1], p[i])) !== 0) seg(xPoint(M, p[i]), xPoint(M, p[i + 1]), layer); fits++; break;
          }
          if (p.length < 2) { skip.add('spline', 'it has too few points'); break; }
          // Straight pieces that turn by at most 15 degrees in all; the ends stay where they are.
          let last = p[0], turn = 0; for (let i = 1; i < p.length; i++) { const d0 = sub(p[i], p[i - 1]), d1 = i + 1 < p.length ? sub(p[i + 1], p[i]) : null; if (d1) turn += Math.acos(Math.max(-1, Math.min(1, dot(unit(d0), unit(d1))))); if (!d1 || turn > 15 * Math.PI / 180) { if (len(sub(p[i], last)) > 0) seg(xPoint(M, last), xPoint(M, p[i]), layer); last = p[i]; turn = 0; } }
          used.set('spline', (used.get('spline') ?? 0) + 1); break;
        }
        case '3DFACE': { const p = [0, 1, 2, 3].map(k => xPoint(M, has(e, 10 + k) ? pt(e, k) : pt(e, 2))), q = p.filter((a, i) => p.findIndex(b => len(sub(a, b)) === 0) === i); if (q.length >= 3) face(q, layer); else skip.add('3D face', p.some(a => Number.isNaN(len(a))) ? 'a number of it cannot be read' : 'it has no area'); break; }
        case 'POINT': grow(); raw.points.push(xPoint(M, pt(e, 0))); break;
        case 'INSERT': {
          const i = e.c.indexOf(2), nm = i >= 0 ? e.s[i].toUpperCase() : '', b = blocks.get(nm);
          if (!b) { skip.add('block', 'its definition is not in the file'); break; }
          if (b.file !== undefined) { skip.add('external reference', `“${b.file}” is another file, and nothing of it is in this drawing. Bind or insert it in the program the drawing comes from`); break; }
          if (!b.ents.length) { skip.add('block', 'its definition is empty'); break; }
          if (depth >= 16 || path.includes(nm)) { skip.add('block', 'it contains itself'); break; }
          const sx = num(e, 41, 1), sy = num(e, 42, 1), sz = num(e, 43, 1), r = num(e, 50) * Math.PI / 180, co = Math.cos(r), si = Math.sin(r), cols = Math.max(1, num(e, 70, 1)), rows = Math.max(1, num(e, 71, 1)), dx = num(e, 44), dy = num(e, 45);
          if (!sx || !sy || !sz) { skip.add('block', 'its scale is zero or cannot be read'); break; }
          const ice = frozen || (/frozen/.test(layers.get(layer.toUpperCase())?.off ?? '') ? layer : '');
          const own: string = layer, place = xMul(O(), xTranslate(pt(e, 0))), rot: Xform = [co, -si, 0, 0, si, co, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], S: Xform = [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, sz, 0, 0, 0, 0, 1], base = xTranslate(mul(b.base, -1));
          for (let c = 0; c < cols; c++) for (let w = 0; w < rows; w++) draw(b.ents, xMul(place, xMul(rot, xMul(xTranslate(v(c * dx, w * dy)), xMul(S, base)))), own, depth + 1, [...path, nm], ice);
          if (!ice) used.set('block', (used.get('block') ?? 0) + 1); break;
        }
        case 'TEXT': case 'MTEXT': case 'ATTDEF': case 'ATTRIB': skip.add('text', 'text is not part of a model'); break;
        case 'DIMENSION': case 'LEADER': case 'MULTILEADER': case 'TOLERANCE': skip.add('dimension or leader', 'annotation is not part of a model'); break;
        case 'HATCH': case 'SOLID': case 'TRACE': case 'WIPEOUT': case 'IMAGE': skip.add('hatch, fill or image', 'it is not part of a model'); break;
        case '3DSOLID': case 'BODY': case 'REGION': case 'SURFACE': case 'EXTRUDEDSURFACE': case 'LOFTEDSURFACE': case 'REVOLVEDSURFACE': case 'SWEPTSURFACE': skip.add(e.type === '3DSOLID' ? '3D solid' : e.type.toLowerCase(), 'solids inside a DXF file are stored in a closed format: export them as STL'); break;
        default: if (!/^(VIEWPORT|SEQEND|ENDBLK)$/.test(e.type)) skip.add(e.type.toLowerCase(), 'Nodal does not read this kind of object');
      }
    }
  };
  draw(top, xIdentity(), null, 0, []); if (texts) skip.add('text', 'text is not part of a model', texts);
  for (const [g, m] of faces) raw.shells.push({ mesh: { k: 'mesh', v: m.v, f: m.f }, g });
  raw.skipped = skip.list();
  if (!raw.members.length && !raw.arcs.length && !raw.shells.length && !raw.points.length) throw new ImportError((top.length ? `There are no lines, polylines, arcs or 3D faces in this drawing. It holds: ${raw.skipped.slice(0, 4).map(s => `${countOf(s)}${/reference|block/.test(s.what) ? ` (${s.why})` : ''}`).join(', ')}.` : 'This drawing is empty.') + (CUT && !done ? ' ' + CUT : ''));

  const names = [...new Set(raw.groups.map(g => g.label))];
  raw.facts.push(`${count(names.length, 'layer')} with geometry${names.length ? ': ' + names.slice(0, 12).join(', ') + (names.length > 12 ? ' …' : '') : ''}`);
  if (used.get('block')) raw.facts.push(`${count(used.get('block')!, 'inserted block')} taken apart`);
  if (fits) raw.warnings.push(`${count(fits, 'spline')} of the file ${fits === 1 ? 'is' : 'are'} given only by points on ${fits === 1 ? 'it' : 'them'}: straight members join these points, and the curve between them is not in the file.`);
  if (short) raw.warnings.push(`${count(short, 'polyline')} ${short === 1 ? 'has' : 'have'} another number of points than the file announces: the file is probably damaged. Compare ${short === 1 ? 'it' : 'them'} with the drawing.`);
  if (used.get('spline')) raw.assumed.push(`${count(used.get('spline')!, 'spline')} in straight pieces that turn by at most 15°.`);
  if (thick) raw.assumed.push(`The thickness of ${count(thick, 'object')} (lines drawn as upright faces) is ignored: only the line is used.`);
  if (raw.groups.some(g => g.as === 'beam' && !g.section)) raw.assumed.push('A drawing has no sections: every layer gets its own section and steel S355 to start with. Change them on the canvas.');
  if (raw.groups.some(g => g.section)) raw.assumed.push('Layers named like an AISC shape get that shape.');
  if (raw.shells.length) raw.assumed.push('3D faces become shells 200 mm (8 in) thick of concrete. Change the thickness and the material on the canvas.');
  return raw;
}
