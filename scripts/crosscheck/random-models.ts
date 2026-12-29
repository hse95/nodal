/**
 * Seeded generator of random structures for the comparison with OpenSees. The same seed always gives the same model.
 * The geometry, sections, member axes, releases, offsets, supports, loads and combinations are all drawn at random, so
 * that combinations of features meet that nobody would think of testing by hand.
 */
import { V3, v, add, sub, mul, cross, unit, len, Plane } from '../../src/geom/vec';
import { material, secRect, secRectHollow, secCircle, secTube, secI, secChannel, secAngle, secGeneric, buildModel, Material, Section, ElementPart, SupportPart, DiaphragmPart, LoadPart, FEModel, BeamPart, LinkLaw } from '../../src/fe/model';
import { beam, support, pointLoad, lineLoad, gravityLoad, tempLoad, combo, spring, link, pointMass, massSource, diaphragm } from '../../src/fe/parts';

export const KINDS = ['plane frame', 'space frame', 'building', 'truss', 'mixed', 'one-way bars', 'mechanism'] as const;
export type Kind = typeof KINDS[number];
export interface RandomModel { seed: number; kind: Kind; model: FEModel; consistent: boolean;
  /** False when a release frees a direction that carries lumped mass: Nodal condenses that mass, OpenSees keeps it as a node (see the fragment). */
  sameMass: boolean; features: string[] }

export function rng(seed: number): () => number {        // mulberry32
  let a = (seed * 2654435761) >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function randomModel(seed: number, only?: Kind): RandomModel {
  const r = rng(seed), chance = (p: number) => r() < p, between = (a: number, b: number) => a + (b - a) * r(), int = (a: number, b: number) => Math.floor(between(a, b + 1)), pick = <T>(a: readonly T[]): T => a[Math.floor(r() * a.length)];
  const sg = (x: number) => between(-x, x), vec = (x: number) => v(sg(x), sg(x), sg(x));
  const kind = only ?? KINDS[[0, 0, 1, 1, 1, 2, 2, 2, 3, 4, 4, 4, 5, 6][seed % 14]];
  const features = new Set<string>([kind]), has = (f: string) => { features.add(f); };
  const mats: Material[] = Array.from({ length: int(1, 3) }, (_, i) => material(`M${i}`, between(10e9, 210e9), between(0.1, 0.35), between(400, 8000), 300e6, between(5e-6, 2.5e-5), chance(0.2) ? between(5e9, 80e9) : undefined));
  const section = (): Section => {
    const h = between(0.15, 0.6), b = between(0.1, 0.35), t = between(0.006, 0.02);
    switch (int(0, 8)) {
      case 0: return secRect(b, h); case 1: return secRectHollow(b, h, t); case 2: return secCircle(b); case 3: return secTube(b, t);
      case 4: return secI(h, b, t, t * 1.4); case 5: return secChannel(h, b, t, t * 1.2); case 6: return secAngle(b, b * 0.7, t);
      case 7: { const s = secRect(b, h); return { ...s, name: 'no shear area y', Asy: 0 }; }
      default: { const A = between(0.005, 0.05), i = between(0.03, 0.15); return secGeneric('G', A, A * i * i, A * i * i * between(0.05, 1), A * i * i * between(0.01, 1.4), A * between(0.2, 0.9), A * between(0.2, 0.9)); }
    }
  };
  const secs = Array.from({ length: int(1, 4) }, section), barSec = () => (chance(0.5) ? secCircle(between(0.015, 0.08)) : secTube(between(0.05, 0.15), 0.005));
  const els: ElementPart[] = [], sups: (SupportPart | DiaphragmPart)[] = [], loads: LoadPart[] = [];
  const allowRelease = kind !== 'truss' && chance(0.5), allowOffset = chance(0.3), allowAngle = chance(0.6), allowShear = chance(0.6), allowRef = chance(0.2);
  const releases = (): boolean[] => {
    const f = new Array<boolean>(12).fill(false), s = chance(0.7) ? 0 : 6;
    const set = pick([[4], [5], [4, 5], [4, 5], [3], [3, 4, 5], [2], [1], [0], [0, 4, 5]]);
    for (const d of set) f[s + d] = true;
    if (chance(0.35)) { const o = 6 - s; for (const d of pick([[4], [5], [4, 5]])) f[o + d] = true; }
    return f;
  };
  let count = 0;
  const frame = (a: V3, b: V3, plain = false): BeamPart => {
    const o: Parameters<typeof beam>[4] = { id: `E${++count}` };
    if (allowShear && chance(0.7)) { o.shear = true; has('shear deformation'); }
    if (allowAngle && chance(0.6)) { o.angle = pick([Math.PI / 2, Math.PI, sg(3), sg(3)]); has('rotated section'); }
    if (allowRef && chance(0.5)) { o.ref = vec(1); has('reference vector'); }
    if (!plain && allowRelease && chance(0.3)) { o.rel = releases(); has(o.rel.some((x, i) => x && i % 6 < 3) ? 'released translation' : 'released rotation'); }
    if (!plain && allowOffset && chance(0.4)) { if (chance(0.7)) o.offA = vec(0.25); if (chance(0.6)) o.offB = vec(0.25); if (o.offA || o.offB) has('rigid offset'); }
    const e = beam(a, b, pick(mats), pick(secs), o); els.push(e); return e;
  };
  const bar = (a: V3, b: V3, type: 'truss' | 'cable' | 'tension' | 'compression' = 'truss', pre = 0, l0 = 1) => {
    const o: Parameters<typeof beam>[4] = { id: `T${++count}`, type, pre, l0 };
    if (kind === 'mixed' && allowOffset && chance(0.3)) { o.offA = vec(0.2); has('rigid offset on a bar'); }
    els.push(beam(a, b, pick(mats), barSec(), o)); has(type === 'truss' ? 'truss bars' : `${type} bars`);
  };
  const plane = (): Plane => { const x = unit(vec(1)), t = unit(vec(1)); let z = cross(x, t); if (len(z) < 0.2) z = cross(x, Math.abs(x.z) < 0.8 ? v(0, 0, 1) : v(1, 0, 0)); z = unit(z); return { k: "plane", o: v(), x, y: cross(z, x), z }; };
  const holdAt = (p: V3, fix: string, onFloor = false) => {
    const o: Parameters<typeof support>[2] = {};
    if (!onFloor && chance(0.25)) { o.axes = plane(); has('rotated support'); }
    if (!onFloor && chance(0.2)) { o.disp = [sg(0.01), sg(0.01), sg(0.01), sg(0.003), sg(0.003), sg(0.003)]; has('support movement'); }
    if (chance(0.25)) { o.spring = [0, 1, 2, 3, 4, 5].map(d => (chance(0.6) ? (d < 3 ? 10 ** between(5, 8) : 10 ** between(5, 7.5)) : 0)); has('spring support'); }
    sups.push(support(p, fix, o));
  };
  const nodes: V3[] = [];

  if (kind === 'plane frame') {
    // Bays and stories in a vertical plane that is turned about Z, with skewed joints and some sloping beams.
    const bays = int(1, 3), stories = int(1, 3), th = chance(0.4) ? 0 : sg(3), jit = chance(0.5) ? 0 : 0.6, dir = v(Math.cos(th), Math.sin(th), 0);
    const P = Array.from({ length: stories + 1 }, (_, s) => Array.from({ length: bays + 1 }, (_, b) => add(mul(dir, 5 * b + (s ? sg(jit) : 0)), v(0, 0, 3.5 * s + (s ? sg(jit) : 0)))));
    for (let s = 1; s <= stories; s++) for (let b = 0; b <= bays; b++) { frame(P[s - 1][b], P[s][b], b === 0); if (b) frame(P[s][b - 1], P[s][b]); }
    P[0].forEach((p, i) => holdAt(p, i ? pick(['fixed', 'ux uy uz', 'ux uy uz rx ry']) : 'fixed'));
    nodes.push(...P.slice(1).flat());
  } else if (kind === 'space frame' || kind === 'mixed' || kind === 'one-way bars' || kind === 'mechanism') {
    const n = int(4, 9), P = Array.from({ length: n }, () => v(between(0, 10), between(0, 8), between(0, 6))), used = new Set<string>();
    const join = (i: number, j: number, f: (a: V3, b: V3) => void) => { const k = i < j ? `${i}_${j}` : `${j}_${i}`; if (i === j || used.has(k) || len(sub(P[i], P[j])) < 1) return; used.add(k); f(P[i], P[j]); };
    if (chance(0.3)) P[1] = add(P[0], v(0, 0, between(2, 4)));                    // an exactly vertical member
    if (chance(0.3)) P[2] = add(P[1], v(between(2, 4), 0, 0));                    // and one along X
    for (let i = 1; i < n; i++) { let j = i === 1 ? 0 : i === 2 ? 1 : Math.floor(r() * i); if (len(sub(P[i], P[j])) < 1) { P[i] = add(P[i], v(2, 1, 1)); j = i - 1; } join(i, j, (a, b) => frame(a, b, chance(0.6))); }
    for (let k = 0; k < n; k++) join(int(0, n - 1), int(0, n - 1), (a, b) => (kind !== 'space frame' && chance(0.5) ? bar(a, b) : frame(a, b)));
    holdAt(P[0], 'fixed');
    for (let i = 1; i < n; i++) if (chance(0.25)) holdAt(P[i], pick(['ux uy uz', 'uz', 'uz rx', 'ux ry', 'fixed']));
    if (kind === 'mixed') {
      for (let k = int(1, 3); k > 0; k--) {
        const i = int(1, n - 1), a = P[i];
        if (chance(0.5)) { const j = int(0, n - 1); if (j !== i && len(sub(P[i], P[j])) > 0.1) { els.push(spring(a, P[j], [0, 1, 2, 3, 4, 5].map(d => (chance(0.6) ? 10 ** (d < 3 ? between(4, 8) : between(4, 7)) : 0)), { local: chance(0.5), id: `S${k}` })); has('two-node spring'); } }
        else {
          const b = add(a, vec(chance(0.5) ? 0.5 : 2)), law = (d: number): LinkLaw | null => { const q = 10 ** (d < 3 ? between(5, 8) : between(5, 7)); return pick<LinkLaw>([{ t: 'linear', k: q, c: 0 }, { t: 'bilinear', k: q, fy: 1e5, r: 0.1 }, { t: 'boucwen', k: q, fy: 1e5, r: 0.1, exp: 2 }]); };
          els.push(link(a, b, [0, 1, 2, 3, 4, 5].map(law), { id: `L${k}`, ref: chance(0.5) ? vec(1) : null, angle: chance(0.5) ? sg(3) : 0 })); has('link');
          if (chance(0.5)) holdAt(b, 'fixed'); else nodes.push(b);
        }
      }
    }
    if (kind === 'one-way bars') {
      for (let k = int(1, 4); k > 0; k--) { const i = int(1, n - 1), q = add(P[i], v(sg(4), sg(4), between(2, 5))); const t = pick(['cable', 'tension', 'compression', 'cable'] as const); bar(P[i], q, t, t === 'cable' && chance(0.6) ? between(1e3, 5e4) : 0, t === 'cable' && chance(0.3) ? between(0.9995, 1) : 1); sups.push(support(q, 'ux uy uz')); }
    }
    if (kind === 'mechanism') {
      const way = int(0, 2);
      if (way === 0) { const q = add(P[1], v(3, 1, 0.5)); els.push(beam(P[1], q, mats[0], secs[0], { id: 'X', rel: [false, false, false, false, true, false, false, false, false, false, false, false] })); nodes.push(q); }      // hinge with nothing beyond
      else if (way === 1) { const q = add(P[1], v(2, 1, 2)); els.push(beam(P[0], q, mats[0], secCircle(0.05), { id: 'X', type: 'truss' }), beam(P[1], q, mats[0], secCircle(0.05), { id: 'Y', type: 'truss' })); nodes.push(q); }     // two bars cannot hold a point in space
      else { sups.length = 0; sups.push(support(P[0], pick(['ux uy uz', 'ux uy uz rx', 'ux uy rx ry rz', 'uy uz rx ry rz']))); }
    }
    nodes.push(...P.slice(1));
  } else if (kind === 'building') {
    const nx = int(1, 2), ny = int(1, 2), stories = int(1, 3), skew = chance(0.4) ? sg(0.5) : 0, H = between(3, 4.5), X = Array.from({ length: nx + 1 }, (_, i) => 5.5 * i + (i ? sg(1) : 0)), Y = Array.from({ length: ny + 1 }, (_, i) => 4.5 * i + (i ? sg(1) : 0));
    const at = (i: number, j: number, s: number) => v(X[i] + skew * Y[j], Y[j], H * s);
    for (let s = 1; s <= stories; s++) for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) {
      frame(at(i, j, s - 1), at(i, j, s), true);
      if (i) frame(at(i - 1, j, s), at(i, j, s)); if (j) frame(at(i, j - 1, s), at(i, j, s));
    }
    if (chance(0.5)) { const s = int(1, stories); bar(at(0, 0, s - 1), at(1, 0, s)); if (chance(0.5)) bar(at(1, 0, s - 1), at(0, 0, s)); }
    for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) holdAt(at(i, j, 0), chance(0.7) ? 'fixed' : 'ux uy uz');
    for (let s = 1; s <= stories; s++) {
      if (chance(0.8)) {
        sups.push(diaphragm(H * s, { name: `Floor ${s}` })); has('rigid diaphragm');
        if (chance(0.15)) { holdAt(at(0, 0, s), pick(['ux', 'uy', 'ux uy', 'ux uy uz rx ry rz']), true); has('support on a floor'); if (chance(0.4)) holdAt(at(nx, ny, s), pick(['ux', 'uy', 'ux uy']), true); }
      }
      for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) nodes.push(at(i, j, s));
    }
  } else {                                                  // truss tower on a triangular or square base
    const k = int(3, 4), levels = int(1, 4), P: V3[][] = Array.from({ length: levels + 1 }, (_, l) => Array.from({ length: k }, (_, c) => { const R = 2.5 - 0.35 * l; return v(R * Math.cos(2 * Math.PI * c / k + 0.3) + (l ? sg(0.2) : 0), R * Math.sin(2 * Math.PI * c / k + 0.3) + (l ? sg(0.2) : 0), 3 * l + (l ? sg(0.2) : 0)); }));
    for (let l = 1; l <= levels; l++) { for (let c = 0; c < k; c++) { bar(P[l - 1][c], P[l][c]); bar(P[l - 1][c], P[l][(c + 1) % k]); if (chance(0.4)) bar(P[l - 1][(c + 1) % k], P[l][c]); bar(P[l][c], P[l][(c + 1) % k]); } if (k === 4) bar(P[l][0], P[l][2]); }
    P[0].forEach(p => holdAt(p, 'ux uy uz'));
    nodes.push(...P.slice(1).flat());
  }

  // ---- loads: every case gets some of each kind ----
  const beams = els.filter((e): e is BeamPart => e.kind === 'beam'), ids = () => { const n = int(1, Math.min(4, beams.length)); return Array.from({ length: n }, () => pick(beams).id); };
  const cases = Array.from({ length: int(1, 4) }, (_, i) => ['D', 'L', 'W', 'T'][i]), oneWay = kind === 'one-way bars', isTruss = kind === 'truss';
  // Nodes that only bars meet take no moments.
  const rigid = (p: V3) => beams.some(b => b.type === 'beam' && !b.rel.some(x => x) && (len(sub(b.a, p)) < 1e-6 || len(sub(b.b, p)) < 1e-6));
  for (const lc of cases) {
    for (let k = int(1, 4); k > 0; k--) { const p = pick(nodes); loads.push(pointLoad(p, vec(5e4), !isTruss && chance(0.5) && rigid(p) ? vec(2e4) : v(), lc)); }
    if (chance(0.4)) { loads.push(gravityLoad(chance(0.7) ? v(0, 0, -1) : vec(1), lc)); has('self-weight'); }
    if (chance(0.7)) {
      const w = vec(8e3), vary = chance(0.5) && !oneWay, sys = pick(['global', 'local', 'projected'] as const);
      loads.push(lineLoad(w, vary ? vec(8e3) : w, { ids: ids(), sys, lc })); has(vary ? 'varying line load' : 'uniform line load'); if (sys !== 'global') has(`${sys} line load`);
    }
    if (chance(0.3)) { loads.push(tempLoad(sg(40), chance(0.5) ? sg(60) : 0, chance(0.5) ? sg(60) : 0, ids(), lc)); has('temperature'); }
  }
  for (let k = int(0, 2); k > 0; k--) { loads.push(combo(`C${k}`, Object.fromEntries(cases.filter(() => chance(0.8)).map(c => [c, chance(0.2) ? -between(0.5, 1) : between(0.5, 1.6)])))); has('combination'); }
  // ---- masses ----
  for (let k = int(0, 2); k > 0; k--) { const p = pick(nodes); els.push(pointMass(p, between(50, 5000), !isTruss && rigid(p) && chance(0.4) ? [between(1, 500), between(1, 500), between(1, 500)] : [0, 0, 0])); has('point mass'); }
  if (kind === 'building' ? chance(0.6) : chance(0.15)) { loads.push(massSource({ [cases[0]]: 1, ...(cases[1] && chance(0.5) ? { [cases[1]]: 0.3 } : {}) }, chance(0.8))); has('mass source'); }
  // Nodal condenses the consistent mass of members with releases; OpenSees keeps the released end as a node with mass.
  const released = beams.some(b => b.rel.some(x => x)), consistent = !released && chance(0.6);
  const sameMass = !beams.some(b => b.rel.some((x, i) => x && i % 6 < 4));
  has(consistent ? 'consistent mass' : 'lumped mass');
  return { seed, kind, model: buildModel(els, sups, loads, 1e-6), consistent, sameMass, features: [...features] };
}
