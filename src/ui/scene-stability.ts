/**
 * Draws buckled members and sections (src/stability/shape.ts) with their true cross-section, and the members of a whole model in a mode with warping
 * and twist. The surface is colored by how far each point moves; thin lines show where the member was.
 */
import * as THREE from 'three';
import { V3, v, add, mul, sub, unit, cross, len } from '../geom/vec';
import { SweptPart, BuckledShape, Mark, twistParts } from '../stability/shape';
import type { FEResult } from '../fe/system';
import type { UnitSystem } from '../fe/units';
import { rampColor } from '../components/geometry';
import { Batch } from './scene';
import type { SceneBuilder, ViewOptions } from './scene';

/** What is used of the scene builder; some of it is private there. */
interface Scene { group: THREE.Group; info: string[]; animated: boolean; size: number; morphs: { array: Float32Array; touch: () => void; base: Float32Array; delta: Float32Array }[]; pickables: THREE.Object3D[]; track(p: V3): void; annotate(fn: () => void): void; lines(s: number[], color: number, opacity?: number): THREE.LineSegments; fat(s: number[], o: object): THREE.Object3D; label(p: V3, text: string, cls?: string, size?: number, pri?: number, off?: V3): void; legend: unknown }
const STEEL = new THREE.Color(0xb9c4d3), WARM = new THREE.Color(0xc7bfb0);

/** One surface for all parts, with smooth shading along the member and sharp corners across it. */
function surface(S: Scene, parts: SweptPart[], most: number, f: number, dark: boolean, o: { hi?: number; still?: boolean; ghost?: boolean; nodeId?: string }): void {
  const pos: number[] = [], base: number[] = [], delta: number[] = [], col: number[] = [], idx: number[] = [], owner: number[] = [], edge: number[] = [], edgeD: number[] = [], ghost: number[] = [], c = new THREE.Color(), hot = new THREE.Color();
  for (const p of parts) {
    const n = p.loops.reduce((a, b) => a + b, 0), P = (i: number, k: number) => 3 * (i * n + k), body = p.kind === 'steel' ? STEEL : WARM;
    const vert = (q: number): number => {
      const m = Math.hypot(p.move[q], p.move[q + 1], p.move[q + 2]), t = most > 0 ? Math.min(1, m / most) : 0;
      if (o.hi !== undefined) c.set(o.hi); else { hot.set(rampColor(t)); c.copy(body).lerp(hot, Math.min(1, 0.25 + 1.1 * t)); } col.push(c.r, c.g, c.b);
      for (let d = 0; d < 3; d++) { base.push(p.base[q + d] * f); delta.push(p.move[q + d] * f); pos.push((p.base[q + d] + p.move[q + d]) * f); } return pos.length / 3 - 1;
    };
    let from = 0;
    for (const size of p.loops) {
      for (let k = 0; k < size; k++) {
        const a = from + k, b = from + (k + 1) % size, A: number[] = [], B: number[] = []; for (let i = 0; i < p.stations; i++) { A.push(vert(P(i, a))); B.push(vert(P(i, b))); }
        for (let i = 0; i + 1 < p.stations; i++) { idx.push(A[i], B[i], B[i + 1], A[i], B[i + 1], A[i + 1]); owner.push(p.pick ?? -1, p.pick ?? -1); }
        if (p.sharp[a]) { for (let i = 0; i + 1 < p.stations; i++) for (const q of [P(i, a), P(i + 1, a)]) for (let d = 0; d < 3; d++) { edge.push((p.base[q + d] + p.move[q + d]) * f); edgeD.push(p.move[q + d] * f); } const q0 = P(0, a), q1 = P(p.stations - 1, a); if (o.ghost) ghost.push(p.base[q0] * f, p.base[q0 + 1] * f, p.base[q0 + 2] * f, p.base[q1] * f, p.base[q1 + 1] * f, p.base[q1 + 2] * f); }
        for (const i of [0, p.stations - 1]) { for (const q of [P(i, a), P(i, b)]) for (let d = 0; d < 3; d++) { edge.push((p.base[q + d] + p.move[q + d]) * f); edgeD.push(p.move[q + d] * f); if (o.ghost) ghost.push(p.base[q + d] * f); } }
      }
      from += size;
    }
    if (p.caps) { const flat = (r: number[][]) => r.map(q => new THREE.Vector2(q[0], q[1])), tri = THREE.ShapeUtils.triangulateShape(flat(p.flat[0]), p.flat.slice(1).map(flat)); for (const i of [0, p.stations - 1]) { const id = Array.from({ length: n }, (_, k) => vert(P(i, k))); for (const t of tri) { if (i) idx.push(id[t[0]], id[t[2]], id[t[1]]); else idx.push(id[t[0]], id[t[1]], id[t[2]]); owner.push(p.pick ?? -1); } } }
  }
  if (!pos.length) return;
  for (let i = 0; i < pos.length; i += 3) S.track(v(pos[i], pos[i + 1], pos[i + 2]));
  const g = new THREE.BufferGeometry(), at = new THREE.Float32BufferAttribute(pos, 3); g.setAttribute('position', at); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.48, metalness: 0.18 })); mesh.castShadow = true; mesh.userData.shaded = true; mesh.userData.solid = true; mesh.frustumCulled = false;
  if (o.nodeId !== undefined && parts.some(p => p.pick !== undefined)) { mesh.userData.pick = { kind: 'beam', tri: owner, nodeId: o.nodeId }; S.pickables.push(mesh); }
  S.group.add(mesh); S.morphs.push({ array: at.array as Float32Array, touch: () => { at.needsUpdate = true; }, base: Float32Array.from(base), delta: Float32Array.from(delta) });
  const ea = new THREE.Float32BufferAttribute(edge, 3), eg = new THREE.BufferGeometry(); eg.setAttribute('position', ea); const line = new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color: dark ? 0x0d1116 : 0x2b3440, transparent: true, opacity: 0.5 })); line.frustumCulled = false; S.group.add(line);
  S.morphs.push({ array: ea.array as Float32Array, touch: () => { ea.needsUpdate = true; }, base: Float32Array.from(edge, (x, i) => x - edgeD[i]), delta: Float32Array.from(edgeD) });
  if (ghost.length) S.lines(ghost, dark ? 0x8d98a8 : 0x7c8794, 0.55);
}
const COLORS = { support: 0x2a9d8f, brace: 0x3b6fd4, load: 0xd9730d };
/** Supports, braces and load arrows; what moves with the member moves in the animation too. */
function marks(S: Scene, list: Mark[], f: number): void {
  const still = new Batch(), live = new Batch(), move: number[] = [], side = (n: V3) => unit(cross(n, Math.abs(n.z) < 0.9 ? v(0, 0, 1) : v(1, 0, 0))), put = (b: Batch, run: () => void, d?: (p: V3) => V3) => { const s = b.pos.length; run(); if (b === live) for (let i = s; i < b.pos.length; i += 3) { const q = d!(v(b.pos[i], b.pos[i + 1], b.pos[i + 2])); move.push(q.x, q.y, q.z); } };
  for (const m of list) {
    if (m.t === 'box') { still.color(COLORS[m.role]).box(mul(m.c, f), mul(m.x, f), mul(m.y, f), mul(m.z, f)); S.track(mul(m.c, f)); continue; }
    if (m.t === 'rod') {
      const a = mul(m.a, f), b = mul(m.b, f), d = sub(b, a), L = len(d), t = unit(d), n = side(t), n2 = cross(t, n); S.track(b);
      if (!m.spring) { put(still, () => still.color(COLORS.brace).cylinder(a, b, mul(n, m.r * f), mul(n2, m.r * f), 12)); continue; }
      // An elastic brace is drawn as a coil that follows the member.
      const pts = Array.from({ length: 73 }, (_, i) => { const s = i / 72, r = s < 0.12 || s > 0.88 ? 0 : 2.1 * m.r * f, w = 2 * Math.PI * 6 * s; return add(add(a, mul(d, s)), add(mul(n, r * Math.cos(w)), mul(n2, r * Math.sin(w)))); });
      for (let i = 0; i + 1 < pts.length; i++) { const e = unit(sub(pts[i + 1], pts[i])), q = side(e), q2 = cross(e, q); put(live, () => live.color(COLORS.brace).cylinder(pts[i], pts[i + 1], mul(q, m.r * f * 0.45), mul(q2, m.r * f * 0.45), 6), p => mul(m.da ?? v(), f * (1 - Math.min(1, Math.max(0, ((p.x - a.x) * t.x + (p.y - a.y) * t.y + (p.z - a.z) * t.z) / L))))); }
      continue;
    }
    const a = mul(m.a, f), b = mul(m.b, f), d = sub(b, a), L = len(d); if (!(L > 0)) continue; const t = unit(d), n = side(t), n2 = cross(t, n), h = 0.27 * L, r = 0.022 * L, mid = add(b, mul(t, -h)), by = mul(m.move, f); S.track(a);
    put(live, () => live.color(COLORS.load).cylinder(a, mid, mul(n, r), mul(n2, r), 8), () => by); put(live, () => live.color(COLORS.load).cone(b, mid, mul(n, 0.3 * h), mul(n2, 0.3 * h), 16), () => by);
  }
  if (!still.empty) { const o = still.build({ roughness: 0.8, metalness: 0 }); o.userData.shaded = true; S.group.add(o); }
  if (!live.empty) { const o = live.build({ roughness: 0.6, metalness: 0 }); o.userData.shaded = true; o.castShadow = false; o.frustumCulled = false; S.group.add(o); const at = o.geometry.getAttribute('position') as THREE.BufferAttribute, base = Float32Array.from(live.pos), delta = Float32Array.from(move), arr = at.array as Float32Array; for (let i = 0; i < arr.length; i++) arr[i] = base[i] + delta[i]; S.morphs.push({ array: arr, touch: () => { at.needsUpdate = true; }, base, delta }); }
}
export function drawBuckled(scene: SceneBuilder, g: BuckledShape, u: UnitSystem, dark: boolean, hi: boolean): void {
  void hi; const S = scene as unknown as Scene, f = 1 / u.len.f; surface(S, g.parts, g.most, f, dark, { ghost: true }); if (g.around?.length) { const a = g.around.flatMap(p => [p.x * f, p.y * f, p.z * f]); S.fat(a, { color: dark ? 0xaab4c2 : 0x5b6675, width: 2.2 }); } S.annotate(() => marks(S, g.marks, f)); S.info.push(g.title); if (g.animate) S.animated = true;
}
/** All frame members of a model in a mode with warping and twist. Returns after drawing them; supports and shells are drawn by the caller. */
export function drawTwist(scene: SceneBuilder, r: FEResult, mode: number, o: ViewOptions, u: UnitSystem, dark: boolean, nodeId: string): void {
  const S = scene as unknown as Scene, f = 1 / u.len.f, t = twistParts(r.model, r.twist!, mode, o.deformed ? (o.scale > 0 ? o.scale : 0.045 * S.size * u.len.f) : 0); surface(S, t.parts, t.most, f, dark, { ghost: o.undeformed, nodeId }); S.animated = !!o.animate && t.most > 0;
}
