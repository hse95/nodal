/**
 * The truck made heavier until the bridge can take no more: a nonlinear analysis with Nodal's solver. The bridge is a line
 * of force-based fiber elements. Concrete cracks, softens and crushes, steel yields and hardens; strands start with their
 * prestress, and a girder that carried its deck before the deck was hard keeps those stresses.
 *
 * It answers another question than the rating: not "what may cross every day", but "how much is left above it". Nominal
 * strengths, no load factors. The dead load stays; the HS20 truck with its impact and its share of a lane grows at the place
 * where it is worst. A plain calculation: the same bridge gives the same curve.
 */
import { v } from '../geom/vec';
import { buildModel, material, nodeXYZ, secGeneric, type FiberSection, type SupportPart, type UniaxialMaterial } from '../fe/model';
import { beam, lineLoad, pointLoad, support } from '../fe/parts';
import { solveNLStatic } from '../fe/nonlinear';
import { outlineFibers } from '../fe/fiber';
import { UniaxialPoint } from '../fe/uniaxial';
import { secOutline } from '../fe/outline';
import { solveStatic } from '../fe/analysis';
import { memberForces } from '../fe/post';
import { Ec, line, sectionsOf, type GirderBridge, type Plates } from './girder';
import { AXLES, girderResponse, slabResponse, type Response } from './response';
import { slabStrip, type SlabBridge } from './slab';

const FT = 0.3048, IN = 0.0254, KIP = 4448.2216152605, KSI = KIP / IN ** 2;
export interface PushEvent { what: 'crack' | 'yield' | 'crush' | 'peak'; k: number; deflection: number; where: number }
export interface Push {
  /** Front axle [ft] and direction of the truck, station where it is worst [ft]. */
  s: number; dir: 1 | -1; at: number;
  /** Multiple of the HS20 truck and deflection under the live load at `at` [in]. */
  k: number[]; w: number[]; events: PushEvent[]; /** largest multiple reached before the concrete crushes or the load falls */ limit: number; /** the same from the strength of one section, (Mn − D)/L, without load moving to other sections */ section: number;
  steps: number; fibers: number; stop: string; tons: number;
}
/** One layer: height [in] above the bottom, area [in²], law, and whether it belongs to the girder that stood alone. */
interface Layer { z: number; A: number; y: number; m: UniaxialMaterial; first: boolean; role: 'concrete' | 'steel' }

const concrete = (fc: number, tension = true): UniaxialMaterial => { const E = Ec(fc) * KSI, f = fc * KSI, ft = 4 * Math.sqrt(1000 * fc) / 1000 * KSI; return { t: 'concrete', fc: f, ec0: 2 * f / E, fcu: 0.2 * f, ecu: Math.max(0.006, 4 * f / E), ...(tension ? { ft, et: 0.001 } : {}) }; };
/** A little hardening keeps the analysis going after yield; the real one is larger. */
const steel = (fy: number, b = 0.002): UniaxialMaterial => ({ t: 'bilinear', E: 29000 * KSI, fy: fy * KSI, b });
const block = (z0: number, z1: number, width: number, n: number, m: UniaxialMaterial, first: boolean): Layer[] => Array.from({ length: n }, (_, i) => ({ z: z0 + (i + 0.5) * (z1 - z0) / n, A: width * (z1 - z0) / n, y: width / 2, m, first, role: 'concrete' as const }));
const shape = (o: number[][], n: number, m: UniaxialMaterial, role: Layer['role'], yb: number): Layer[] => {
  // Fibers at about the same height become one: only bending in the plane of the girder counts here.
  const f = outlineFibers(secOutline('girder', o.map(p => p.map(q => q * IN))), n).map(q => ({ z: q[1] / IN + yb, A: q[2] / IN ** 2 })).sort((p, q) => p.z - q.z), out: Layer[] = [], gap = 0.35 * (f[f.length - 1].z - f[0].z) / n;
  for (const q of f) { const l = out[out.length - 1]; if (l && q.z - l.y < gap) { l.z = (l.z * l.A + q.z * q.A) / (l.A + q.A); l.A += q.A; } else out.push({ z: q.z, A: q.A, y: q.z, m, first: true, role }); } return out;
};
const plates = (p: Plates): number[][] => { const h = p.tb + p.D + p.tt, w = p.tw / 2; return [[p.bb / 2, 0], [p.bb / 2, p.tb], [w, p.tb], [w, h - p.tt], [p.bt / 2, h - p.tt], [p.bt / 2, h], [-p.bt / 2, h], [-p.bt / 2, h - p.tt], [-w, h - p.tt], [-w, p.tb], [-p.bb / 2, p.tb], [-p.bb / 2, 0]]; };

/** Strain ε0 + κ z (z in inches, κ per inch) at which the layers carry no axial force and the moment M [kip·in], about the height z0. */
function settle(L: Layer[], M: number, z0: number): [number, number] {
  let e = 0, k = 0;
  for (let it = 0; it < 60; it++) {
    let N = 0, m = 0, a = 0, b = 0, c = 0;
    for (const q of L) { const p = new UniaxialPoint({ ...q.m, pre: undefined } as UniaxialMaterial), x = q.z - z0, s = p.trial((q.m.pre ?? 0) + e + k * x) / KSI * q.A, t = p.tangent / KSI * q.A; N += s; m += s * x; a += t; b += t * x; c += t * x * x; }
    // Positive M puts the bottom in tension: strain falls with z.
    const r0 = -N, r1 = -M - m, det = a * c - b * b, de = (r0 * c - r1 * b) / det, dk = (a * r1 - b * r0) / det; e += de; k += dk; if (Math.abs(de) + Math.abs(dk) * 50 < 1e-13) break;
  }
  return [e, k];
}
/** The fiber section of an element in which the girder alone carries M1 [kip·in]; the height z0 [in] is the axis of the element. */
function section(name: string, L: Layer[], M1: number, z0: number): FiberSection {
  const old = L.filter(q => q.first), fresh = L.filter(q => !q.first), pre = (q: Layer, [e, k]: [number, number]): Layer => ({ ...q, m: { ...q.m, pre: (q.m.pre ?? 0) + e + k * (q.z - z0) } as UniaxialMaterial });
  let all = L; if (M1 || old.some(q => q.m.pre)) { const a = settle(old, M1, z0), now = old.map(q => pre(q, a)); all = [...now, ...fresh]; const b = settle(all, 0, z0); all = all.map(q => pre(q, b)); }
  // All fibers lie in the plane of bending; two hair-thin elastic ones beside it keep the section stable sideways.
  const mats: UniaxialMaterial[] = [...all.map(q => q.m), { t: 'elastic', E: 29000 * KSI }], fibers = [...all.map((q, i) => [0, (q.z - z0) * IN, q.A * IN ** 2, i]), ...[-1, 1].map(s => [s * 10 * IN, 0, 1e-3 * IN ** 2, all.length])]; return { name, fibers, mats, nip: 3 };
}

/** What goes into the solver, for a comparison with another program. */
export interface PushModel { x: number[]; supports: number[]; dead: number[]; axles: { x: number; P: number }[]; at: number; sections: FiberSection[] }
/** Front axle, direction and multiple at which the weakest section first reaches its strength. */
export function worstTruck(r: Response): { s: number; dir: 1 | -1; k: number; at: number } {
  let best = { s: 0, dir: 1 as 1 | -1, k: Infinity, at: 0 };
  for (const dir of [1, -1] as const) for (let s = 0; s <= r.length + 28; s += 1) { const { M } = r.at(AXLES.map(a => ({ s: dir > 0 ? s - a.at : r.length - (s - a.at), P: a.P }))); r.x.forEach((x, i) => { const k = M[i] > 1e-6 ? (r.strengthBottom[i] - r.dead[i]) / M[i] : M[i] < -1e-6 ? (r.strengthTop[i] - r.dead[i]) / M[i] : Infinity; if (k > 0 && k < best.k - 1e-9) best = { s, dir, k, at: x }; }); }
  return best;
}

export function pushTruck(b: SlabBridge | GirderBridge, parts = 16, watch?: (m: PushModel) => void): Push {
  const girder = 'kind' in b, r = girder ? girderResponse(b) : slabResponse(b), t = worstTruck(r), ends = r.ends, total = r.length, n = b.spans.length;
  // ---- stations: even parts of each span, the axles, the worst section
  const axles = AXLES.map(a => ({ x: t.dir > 0 ? t.s - a.at : total - (t.s - a.at), P: a.P })).filter(a => a.x > 0 && a.x < total), set = new Set<number>(), put = (x: number) => set.add(Math.round(x * 1e4) / 1e4); b.spans.forEach((s, i) => { for (let k = 0; k <= parts; k++) put(ends[i] + s * k / parts); });
  let xs = [...set].sort((p, q) => p - q); const snap = (x: number) => { let k = 0; xs.forEach((q, i) => { if (Math.abs(q - x) < Math.abs(xs[k] - x)) k = i; }); if (ends.some(e => Math.abs(e - xs[k]) < 1e-3) || Math.abs(xs[k] - x) > 0.3 * Math.min(...b.spans) / parts) xs.push(x); else xs[k] = x; xs.sort((p, q) => p - q); }; for (const a of axles) snap(a.x); xs = xs.filter((x, i) => i === 0 || x - xs[i - 1] > 1e-6);
  const spanOf = (x: number) => { let i = 0; while (i < n - 1 && x > ends[i + 1]) i++; return i; }, pierOf = (x: number) => { let k = -1, d = Infinity; ends.slice(1, -1).forEach((e, i) => { const q = Math.abs(x - e) / b.spans[x < e ? i : i + 1]; if (q < d) { d = q; k = i; } }); return { k, d }; };
  // ---- a section for every element
  let z0: number, sectionAt: (x: number) => FiberSection, dead: (x: number) => number; const cache = new Map<string, FiberSection>(), once = (key: string, make: () => FiberSection) => { let q = cache.get(key); if (!q) cache.set(key, q = make()); return q; };
  if (!girder) {
    const st = slabStrip(b), c = concrete(b.fc), s = steel(b.fy); z0 = b.depth / 2; dead = x => (b.wc * st.depthAt(x) / 12 + b.dc + b.dw) / 1000;
    sectionAt = x => { const h = Math.round(st.depthAt(x) * 100) / 100, i = spanOf(x), p = pierOf(x), B = b.bottom[i], D = b.haunch?.depth ?? b.depth, T = p.k >= 0 ? b.top[p.k] : null, top = T ? T.As * (p.d < 0.3 ? 1 : 0.25) : 0.1, dt = T ? T.d + h - D : h - 2.5; return once(`${h}|${i}|${p.k}|${top}`, () => section(`slab ${h}`, [...block(b.depth - h, b.depth, 12, 20, c, true), { z: b.depth - h + (b.depth - B.d), A: B.As, y: 3, m: s, first: true, role: 'steel' }, { z: b.depth - h + dt, A: top, y: 3, m: s, first: true, role: 'steel' }], 0, z0)); };
  } else {
    const q = sectionsOf(b), P = b.prestressed, T = b.steel, B = b.tbeam, deck = concrete(b.deck.fc), bare = q.bare, w1 = P ? null : (() => { const l = line(b.spans, x => q.E * (q.near(x) ? q.neg.I : q.bare.I), q.cuts, parts), c = solveStatic(l.model).cases[0]; return (x: number) => { const e = Math.max(0, l.x.findIndex(y => y >= x) - 1); return memberForces(l.model, c, e, (x - l.x[e]) * FT)[4] / (KIP * FT); }; })();
    const M1 = (x: number) => { const i = spanOf(x), a = x - ends[i]; return 12 * b.dc1 * (w1 ? w1(x) : a * (b.spans[i] - a) / 2); }; z0 = q.comp.y; dead = () => b.dc1 + b.dc2 + b.dw;
    sectionAt = x => {
      const i = spanOf(x), p = pierOf(x), a = (x - ends[i]) / b.spans[i], top = bare.h + b.deck.haunch, name = `girder ${x.toFixed(2)}`;
      if (P) { const ecc = P.eEnd + (P.e - P.eEnd) * Math.min(1, Math.min(a, 1 - a) / 0.4), pe = P.Aps * P.fpe, back = pe * (1 / P.A + ecc * ecc / P.I) / Ec(P.fc), L = [
        // Above the centroid the concrete takes no tension: before the deck was cast the top came close to it, and that state has to be passed through.
        ...shape(girderOutline(P), 24, concrete(P.fc), 'concrete', P.yb).map(f => (f.z > P.yb ? { ...f, m: concrete(P.fc, false) } : f)), { z: P.yb - ecc, A: P.Aps, y: 2, m: { t: 'menegotto', E: 28500 * KSI, fy: 0.9 * P.fpu * KSI, b: 0.01, R0: 12, cR1: 0, cR2: 0.15, pre: P.fpe / 28500 + back } as UniaxialMaterial, first: true, role: 'steel' as const }, ...block(top, top + b.deck.t, q.eff, 8, concrete(b.deck.fc, false), false)]; if (P.top) L.push({ z: P.top.d, A: P.top.As * (p.d < 0.25 ? 1 : 0.2), y: 20, m: steel(P.top.fy), first: false, role: 'steel' }); return section(name, L, M1(x), z0); }
      if (T) { const heavy = q.near(x) && T.negative, pl = heavy ? T.negative! : T.positive, base = heavy ? q.neg : q.bare, L: Layer[] = shape(plates(pl), 20, steel(T.Fy), 'steel', base.y); if (T.composite) L.push(...block(base.h + b.deck.haunch, base.h + b.deck.haunch + b.deck.t, q.eff, 8, deck, false)); return section(name, L, T.composite ? M1(x) : 0, z0); }
      const t = b.deck.t, h = B!.h, L: Layer[] = [...block(0, h - t, B!.bw, 16, concrete(B!.fc), true), ...block(h - t, h, q.eff, 8, concrete(B!.fc), true), { z: h - B!.d, A: B!.As, y: 3, m: steel(B!.fy), first: true, role: 'steel' }, { z: B!.top ? B!.top.d : h - 2.5, A: B!.top ? B!.top.As * (p.d < 0.3 ? 1 : 0.25) : 0.4, y: 10, m: steel(B!.fy), first: true, role: 'steel' }]; return once(`${i}|${p.k}|${p.d < 0.3}`, () => section(name, L, 0, z0));
    };
  }
  // ---- model
  const mat = material('E', 2e11, 0.3, 0, 1e9, 0), sec = secGeneric('line', 1, 1e-3, 1e-3, 1e-3), els = xs.slice(1).map((x, i) => ({ ...beam(v(xs[i] * FT, 0, 0), v(x * FT, 0, 0), mat, sec, { id: `n${i}`, shear: false }), fiber: sectionAt((xs[i] + x) / 2) }));
  const sups: SupportPart[] = ends.map((p, i) => support(v(p * FT, 0, 0), i ? 'uy uz rx' : 'ux uy uz rx')), iAt = r.x.reduce((k, x, i) => (Math.abs(x - t.at) < Math.abs(r.x[k] - t.at) ? i : k), 0), per = share(b, spanOf(t.at));
  const loads = [...xs.slice(1).map((x, i) => lineLoad(v(0, 0, -dead((xs[i] + x) / 2) * KIP / FT), undefined, { lc: 'D', ids: [`n${i}`] })), ...axles.map(a => pointLoad(v(a.x * FT, 0, 0), v(0, 0, -a.P * per * KIP), v(), 'truck'))], model = buildModel(els, sups, loads, 1e-5);
  // The displacement that is driven: under the heavy axle in the span that bends most.
  const u = r.at(axles.map(a => ({ s: a.x, P: a.P }))).w, far = axles.reduce((a, q) => { const w = (x: number) => u[r.x.reduce((k, y, i) => (Math.abs(y - x) < Math.abs(r.x[k] - x) ? i : k), 0)]; return w(q.x) > w(a.x) ? q : a; }), node = Array.from({ length: model.nodes.length / 3 }, (_, k) => k).find(k => Math.abs(nodeXYZ(model, k).x - far.x * FT) < 1e-4)!, span = b.spans[spanOf(far.x)], goal = span * FT / 50;
  watch?.({ x: xs, supports: ends, dead: xs.slice(1).map((x, i) => dead((xs[i] + x) / 2)), axles: axles.map(a => ({ x: a.x, P: a.P * per })), at: far.x, sections: els.map(e => e.fiber) });
  const res = solveNLStatic(model, { nl: { geometry: 'linear', gravity: 'D', gravitySteps: 4, pattern: 'truck', control: 'displacement', direction: '-z', node, protocol: [goal], step: goal / 60, drop: 0.8, sections: 9999, frames: 2, tol: 1e-5 } } as never), nl = res.nl!, k = nl.t, w = nl.disp!.map(q => q / IN);
  // ---- what happens when: strains of every section at every step
  const events: PushEvent[] = [], seen = new Set<string>(); let limit = 0, end = k.length;
  for (let j = 0; j < k.length; j++) {
    for (const h of nl.sections) { const f = els[h.e].fiber, x = xs[h.e] + (xs[h.e + 1] - xs[h.e]) * h.x; f.mats.forEach((m, i) => { const z = f.fibers[i][1], e = h.e0[j] + z * h.ky[j] + (m.pre ?? 0), what = m.t === 'concrete' ? (m.ft && e > m.ft * m.ec0 / (2 * m.fc) ? 'crack' : e < -0.0033 ? 'crush' : null) : m.t === 'bilinear' || m.t === 'menegotto' ? (Math.abs(e) > m.fy / m.E ? 'yield' : null) : null; if (what && !seen.has(what)) { seen.add(what); events.push({ what, k: k[j], deflection: w[j], where: x }); if (what === 'crush') end = Math.min(end, j); } }); }
  }
  let top = 0; for (let j = 0; j < Math.min(k.length, end + 1); j++) if (k[j] > limit) { limit = k[j]; top = j; } events.push({ what: 'peak', k: limit, deflection: w[top], where: far.x }); void iAt;
  return { s: t.s, dir: t.dir, at: t.at, k, w, events, limit, section: t.k, steps: k.length - 1, fibers: nl.fibers, stop: nl.stop, tons: 36 * limit };
}
/** Share of the truck on the strip or the girder, with impact (Standard Specifications). */
function share(b: SlabBridge | GirderBridge, i: number): number { const S = b.spans[i], I = Math.min(0.3, 50 / (S + 125)); return 'kind' in b ? (1 + I) * b.spacing / (b.tbeam ? 12 : 11) : (1 + I) / (2 * Math.min(7, 4 + 0.06 * S)); }
/** An I-shape with the area, height and centroid of the girder; the real outline when it is a standard one. */
function girderOutline(P: NonNullable<GirderBridge['prestressed']>): number[][] {
  if (P.outline) return P.outline; const tf = 0.1 * P.h, w = P.bw / 2, bb = Math.max(P.bw, (P.A - P.bf * tf - P.bw * (P.h - tf - 0.14 * P.h)) / (0.14 * P.h)) / 2; return [[bb, 0], [bb, 0.14 * P.h], [w, 0.14 * P.h], [w, P.h - tf], [P.bf / 2, P.h - tf], [P.bf / 2, P.h], [-P.bf / 2, P.h], [-P.bf / 2, P.h - tf], [-w, P.h - tf], [-w, 0.14 * P.h], [-bb, 0.14 * P.h], [-bb, 0]];
}
