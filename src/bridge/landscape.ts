/**
 * The bridge in its surroundings: ground, creek, road, trees, the slab in its true shape with the cracks that the
 * analysis finds, and a truck that crosses it. A simple picture, drawn from the same numbers as the rating; nothing in
 * it goes back into the rating. Lengths in meters; x along the road, y across it, z up; the road is at z = 0.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { AXLES, type Response } from './response';

const FT = 0.3048, IN = 0.0254;
/** Numbers that look random but are the same for the same bridge. */
const sequence = (seed: string) => { let h = 2166136261; for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; }; };
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** What the scene draws of a bridge: a slab, or a deck on girders with their outline [in], bottom at 0. */
export interface Body { width: number; roadway: number; girders?: { outline: number[][]; count: number; spacing: number; deck: number; steel: boolean } }
export interface Look { exaggerate: number; stress: boolean; dark: boolean }
export interface TruckState { /** front axle [ft] from the first abutment */ s: number; /** weight as a multiple of HS20 */ k: number; dir: 1 | -1 }
export interface Frame { deflection: number; use: number; cracked: number; newCracks: number; yielded: boolean }

export class BridgeScene {
  readonly renderer: THREE.WebGLRenderer; readonly scene = new THREE.Scene(); readonly camera = new THREE.PerspectiveCamera(38, 1, 0.5, 2500); readonly controls: OrbitControls;
  private world = new THREE.Group(); private slab!: THREE.Mesh; private base!: Float32Array; private girder: THREE.InstancedMesh | null = null; private gbase!: Float32Array; private ring = 0; private cracks: { line: THREE.LineSegments; i: number; bottom: boolean; on: boolean; base: Float32Array }[] = [];
  private truck = new THREE.Group(); private ride: THREE.Object3D[] = []; private res!: Response; private sun!: THREE.DirectionalLight; private ground!: THREE.Mesh; private aerial: THREE.Texture | null = null; private L = 20; private W = 9; private H = 4;
  private seed = '';
  look: Look = { exaggerate: 150, stress: false, dark: false };
  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio)); this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFSoftShadowMap; this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.05;
    host.appendChild(this.renderer.domElement); this.camera.up.set(0, 0, 1); this.controls = new OrbitControls(this.camera, this.renderer.domElement); this.controls.enableDamping = true; this.controls.maxPolarAngle = 1.62; this.controls.minDistance = 4; this.controls.maxDistance = 260;
    this.scene.add(this.world); this.resize();
  }
  resize(): void { const w = Math.max(1, this.host.clientWidth), h = Math.max(1, this.host.clientHeight); this.renderer.setSize(w, h); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }
  dispose(): void { this.clear(); this.controls.dispose(); this.renderer.dispose(); this.renderer.domElement.remove(); }
  private clear(): void { this.world.traverse(o => { const m = o as THREE.Mesh; m.geometry?.dispose(); for (const q of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) q.dispose(); }); this.world.clear(); this.cracks = []; this.ride = []; this.truck = new THREE.Group(); }

  /** Height of the ground [m]. */
  private height(x: number, y: number, wave: (x: number, y: number) => number): number {
    const half = this.L / 2, natural = -1.1 + wave(x, y), bend = 9 * Math.sin(y / 46 + 0.7) * smooth(this.W / 2 + 6, 70, Math.abs(y)), d = Math.abs(x - bend), bank = half + 0.6;
    const creek = -this.H + (this.H - 1.1) * smooth(bank * 0.16, bank, d), road = smooth(this.W / 2 + 7.5, this.W / 2 + 1.6, Math.abs(y)) * smooth(half - 0.2, half + 0.4, Math.abs(x));
    const land = d < bank ? Math.min(natural, creek) : natural; return land * (1 - road) - 0.06 * road;
  }
  build(b: Body, res: Response, seed: string): void {
    const from = this.truck.parent ? this.camera.position.clone() : null, kept = this.controls.target.clone(), same = this.seed === seed; this.seed = seed; this.clear(); this.res = res; this.L = res.length * FT; this.W = b.width * FT; const rnd = sequence(seed), L = this.L, W = this.W, half = L / 2, Dmax = Math.max(...res.depth) * IN; this.H = Math.max(3.4, Dmax + 2.1 + 0.05 * L);
    // Deflections are drawn larger, by a round number that makes an HS20 truck bend the longest span by about a hundredth of its length.
    { let w = 0; for (let t = 0; t <= res.length + 28; t += 4) w = Math.max(w, ...res.at(AXLES.map(a => ({ s: t - a.at, P: a.P }))).w); const want = 0.018 * Math.max(...res.ends.slice(1).map((e, i) => e - res.ends[i])) * 12 / Math.max(w, 1e-6); this.look.exaggerate = [150, 100, 75, 50, 40, 30, 20, 10].find(x => x <= want) ?? 5; }
    const dark = this.look.dark, sky = new THREE.Color(dark ? 0x1b2530 : 0xcfe0ee); this.scene.background = sky; this.scene.fog = new THREE.Fog(sky, 170, 420);
    this.world.add(new THREE.HemisphereLight(dark ? 0x9fb6d0 : 0xe8f2ff, 0x6a6a4c, dark ? 0.9 : 1.35)); this.sun = new THREE.DirectionalLight(dark ? 0xffe2b8 : 0xfff2dc, dark ? 1.6 : 2.6); this.sun.position.set(-38, -62, 58); this.sun.castShadow = true; this.sun.shadow.mapSize.set(2048, 2048); const c = this.sun.shadow.camera, q = Math.max(40, L * 0.9); c.left = c.bottom = -q; c.right = c.top = q; c.near = 5; c.far = 220; this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.05; this.world.add(this.sun, this.sun.target);
    // ---- ground
    const p1 = rnd() * 9, p2 = rnd() * 9, wave = (x: number, y: number) => 0.55 * Math.sin(x / 31 + p1) * Math.cos(y / 27 + p2) + 0.22 * Math.sin(x / 9 + p2) * Math.sin(y / 11 + p1) + 0.012 * Math.max(0, Math.hypot(x, y) - 90), N = 220, size = 420;
    const g = new THREE.PlaneGeometry(size, size, N, N), pos = g.attributes.position as THREE.BufferAttribute, col = new Float32Array(pos.count * 3), A = new THREE.Color(), grass = new THREE.Color(0x8a9a5b), dry = new THREE.Color(0xb3a66d), mud = new THREE.Color(0x85745a), deep = new THREE.Color(0x66794a);
    // Finer near the bridge, where the banks are.
    for (let i = 0; i < pos.count; i++) { const f = (t: number) => { const u = t / (size / 2); return Math.sign(u) * (0.28 * Math.abs(u) + 0.72 * Math.abs(u) ** 2.6) * size / 2; }, x = f(pos.getX(i)), y = f(pos.getY(i)), z = this.height(x, y, wave); pos.setXYZ(i, x, y, z); const m = 0.5 + 0.5 * Math.sin(x / 17 + y / 23 + p1) * Math.cos(y / 13 - x / 29); A.copy(grass).lerp(dry, 0.55 * m).lerp(deep, 0.35 * smooth(-1.2, -2.6, z)).lerp(mud, smooth(-this.H + 1.3, -this.H + 0.45, z)); A.toArray(col, 3 * i); }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.computeVertexNormals(); const uv = g.attributes.uv as THREE.BufferAttribute; for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / size + 0.5, pos.getY(i) / size + 0.5);
    this.ground = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 })); this.ground.receiveShadow = true; this.world.add(this.ground); if (this.aerial) this.setAerial(this.aerial);
    const water = new THREE.Mesh(new THREE.PlaneGeometry(L * 1.05 + 20, size), new THREE.MeshStandardMaterial({ color: dark ? 0x35566a : 0x5f8fa3, roughness: 0.12, metalness: 0.25, transparent: true, opacity: 0.88 })); water.position.z = -this.H + 0.62; this.world.add(water);
    // ---- road
    const asphalt = new THREE.MeshStandardMaterial({ color: 0x5d6064, roughness: 0.95 }), stripe = new THREE.MeshStandardMaterial({ color: 0xe5b93c, roughness: 0.8 }), road = b.roadway * FT;
    for (const s of [-1, 1]) { const len = size / 2 - half, r = new THREE.Mesh(new THREE.BoxGeometry(len, Math.min(road, 8.5), 0.12), asphalt); r.position.set(s * (half + len / 2), 0, -0.045); r.receiveShadow = true; this.world.add(r); }
    for (let x = -size / 2; x < size / 2; x += 9) { const m = new THREE.Mesh(new THREE.BoxGeometry(3, 0.13, 0.02), stripe); m.position.set(x, 0, Math.abs(x) < half + 1.5 ? 0.012 : 0.022); if (Math.abs(x) > half + 1.6) this.world.add(m); }
    // ---- slab: its side view, drawn out over the width
    const n = res.x.length, xs = res.x.map(t => t * FT - half), V: number[] = [], I: number[] = [], C: number[] = [], G = b.girders, ring = (k: number) => { const x = xs[k], h = (G ? G.deck : res.depth[k]) * IN; for (const [y, z] of [[-W / 2, 0], [W / 2, 0], [W / 2, -h], [-W / 2, -h]]) { V.push(x, y, z); C.push(1, 1, 1); } };
    // Four faces with their own corners, so the edges stay sharp.
    for (let f = 0; f < 4; f++) { const s = V.length / 3; for (let k = 0; k < n; k++) { ring(k); const at = V.length - 12, a = V.slice(at + 3 * f, at + 3 * f + 3), e = V.slice(at + 3 * ((f + 1) % 4), at + 3 * ((f + 1) % 4) + 3); V.length = at; V.push(...a, ...e); C.length = V.length; C.fill(1, at); } for (let k = 0; k + 1 < n; k++) { const q = s + 2 * k; I.push(q, q + 2, q + 1, q + 1, q + 2, q + 3); } }
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(V, 3)); sg.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); sg.setIndex(I); sg.computeVertexNormals(); this.base = Float32Array.from(V);
    this.slab = new THREE.Mesh(sg, new THREE.MeshStandardMaterial({ color: 0xc9c3b6, vertexColors: true, roughness: 0.92, side: THREE.DoubleSide })); this.slab.castShadow = this.slab.receiveShadow = true; this.world.add(this.slab);
    this.girder = null; if (G) this.makeGirders(G, xs, res.depth[0] * IN);
    const concrete = new THREE.MeshStandardMaterial({ color: 0xd4cfc3, roughness: 0.9 }), pale = new THREE.MeshStandardMaterial({ color: 0xbdb6a7, roughness: 0.95 });
    for (const s of [-1, 1]) {
      for (let k = 0; k + 1 < n; k++) { const l = xs[k + 1] - xs[k], m = new THREE.Mesh(new THREE.BoxGeometry(l + 0.004, 0.28, 0.7), concrete); m.position.set((xs[k] + xs[k + 1]) / 2, s * (W / 2 - 0.15), 0.35); m.castShadow = m.receiveShadow = true; m.userData.k = k; m.userData.z = 0.35; this.ride.push(m); this.world.add(m); }
      const ab = new THREE.Mesh(new THREE.BoxGeometry(0.9, W + 1, this.H - 0.5), pale); ab.position.set(s * (half + 0.45), 0, -(this.H - 0.5) / 2 - 0.05); ab.receiveShadow = true; this.world.add(ab);
      for (const t of [-1, 1]) { const wing = new THREE.Mesh(new THREE.BoxGeometry(5, 0.35, this.H * 0.55), pale); wing.position.set(s * (half + 2.9), t * (W / 2 + 0.6), -this.H * 0.28 - 0.1); wing.rotation.z = s * t * 0.45; this.world.add(wing); }
    }
    res.ends.slice(1, -1).forEach(p => {
      const k = res.x.findIndex(t => Math.abs(t - p) < 1e-6), h = res.depth[k] * IN, px = p * FT - half, add = (g: THREE.BufferGeometry, x: number, y: number, z: number) => { const m = new THREE.Mesh(g, pale); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; this.world.add(m); return m; }, tall = this.H - h + 1;
      if (!G) { add(new THREE.BoxGeometry(0.76, W - 0.3, tall), px, 0, -h - tall / 2); return; }
      add(new THREE.BoxGeometry(1.1, W - 1, 0.95), px, 0, -h - 0.5); const n = Math.max(2, Math.round(W / 4.2)); for (let i = 0; i < n; i++) add(new THREE.CylinderGeometry(0.42, 0.42, tall, 20), px, ((i + 0.5) / n - 0.5) * (W - 1.4), -h - 0.9 - tall / 2).rotation.x = Math.PI / 2;
    });
    this.makeCracks(b, rnd); this.makeTruck(); this.makeTrees(rnd, wave); if (same && from) { this.camera.position.copy(from); this.controls.target.copy(kept); } else this.view('side'); this.pose({ s: -40, k: 1, dir: 1 });
  }
  /** All girders are one shape, drawn once for each place. It bends with the deck. */
  private makeGirders(G: NonNullable<Body['girders']>, xs: number[], H: number): void {
    const o = G.outline.map(p => [p[0] * IN, p[1] * IN - H]), n = xs.length, V: number[] = [], I: number[] = []; this.ring = o.length;
    o.forEach((a, j) => { const c = o[(j + 1) % o.length], s = V.length / 3; for (const x of xs) V.push(x, a[0], a[1], x, c[0], c[1]); for (let k = 0; k + 1 < n; k++) { const q = s + 2 * k; I.push(q, q + 2, q + 1, q + 1, q + 2, q + 3); } });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(V, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(V.length).fill(1), 3)); g.setIndex(I); g.computeVertexNormals(); this.gbase = Float32Array.from(V);
    const m = this.girder = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ color: G.steel ? 0x8a5a44 : 0xcdc7ba, vertexColors: true, roughness: G.steel ? 0.6 : 0.92, metalness: G.steel ? 0.25 : 0, side: THREE.DoubleSide }), G.count), t = new THREE.Matrix4(); for (let i = 0; i < G.count; i++) m.setMatrixAt(i, t.makeTranslation(0, (i - (G.count - 1) / 2) * G.spacing * FT, 0)); m.castShadow = m.receiveShadow = true; this.world.add(m);
  }
  /** One crack every half meter on both faces, hidden until the moment there passes the cracking moment. */
  private makeCracks(b: Body, rnd: () => number): void {
    const G = b.girders, side = (z: number, h: number): number => { if (!G) return this.W / 2 + 0.012; let w = 0; const q = (z + h) / IN; G.outline.forEach((a, j) => { const c = G.outline[(j + 1) % G.outline.length], lo = Math.min(a[1], c[1]), hi = Math.max(a[1], c[1]); if (q >= lo - 1e-6 && q <= hi + 1e-6) w = Math.max(w, hi > lo ? a[0] + (c[0] - a[0]) * (q - a[1]) / (c[1] - a[1]) : Math.max(a[0], c[0])); }); return ((G.count - 1) / 2 * G.spacing) * FT + w * IN + 0.012; };
    const { x, depth } = this.res, mat = new THREE.LineBasicMaterial({ color: 0x1c1712 }), half = this.L / 2; let last = -9;
    x.forEach((t, i) => {
      if (i === 0 || i === x.length - 1 || t * FT - last < 0.45) return; last = t * FT; const h = depth[i] * IN;
      for (const bottom of [true, false]) { const P: number[] = []; for (const s of [-1, 1]) { let px = t * FT - half, pz = bottom ? -h : 0; const steps = 5, tall = h * (0.5 + 0.18 * rnd()); for (let k = 0; k < steps; k++) { const nx = px + (rnd() - 0.5) * 0.09, nz = pz + (bottom ? 1 : -1) * tall / steps, y = s * side(pz, h), y2 = s * side(nz, h); for (const o of [0, 0.008]) P.push(px + o, y, pz, nx + o, y2, nz); px = nx; pz = nz; } }
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); const line = new THREE.LineSegments(g, mat); line.visible = false; this.world.add(line); this.cracks.push({ line, i, bottom, on: false, base: Float32Array.from(P) }); }
    });
  }
  private makeTruck(): void {
    const body = new THREE.MeshStandardMaterial({ color: 0x1f56c8, roughness: 0.35, metalness: 0.2 }), box = new THREE.MeshStandardMaterial({ color: 0xf2f3f4, roughness: 0.6 }), rubber = new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.9 }), glass = new THREE.MeshStandardMaterial({ color: 0x22313d, roughness: 0.1, metalness: 0.5 });
    const add = (m: THREE.Material, w: number, d: number, h: number, x: number, z: number) => { const q = new THREE.Mesh(new THREE.BoxGeometry(w, d, h), m); q.position.set(x, 0, z); q.castShadow = true; this.truck.add(q); };
    const a = AXLES.map(q => -q.at * FT); add(body, 2.1, 2.3, 2.1, 0.1, 1.75); add(body, 1.0, 2.1, 1.1, 1.5, 1.2); add(glass, 0.06, 1.9, 0.75, 1.16, 2.25); add(rubber, 5.6, 0.9, 0.3, -2, 0.75); add(box, 8.3, 2.5, 2.75, a[2] + 2.75, 2.55); add(rubber, 7.6, 0.9, 0.25, a[2] + 2.9, 1.05);
    const wheel = new THREE.CylinderGeometry(0.5, 0.5, 0.34, 20); for (const x of a) for (const s of [-1, 1]) { const q = new THREE.Mesh(wheel, rubber); q.position.set(x, s * 1.03, 0.5); q.castShadow = true; this.truck.add(q); }
    this.world.add(this.truck);
  }
  private makeTrees(rnd: () => number, wave: (x: number, y: number) => number): void {
    const count = 150, trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.16, 0.26, 2.2, 6), new THREE.MeshStandardMaterial({ color: 0x6b543c, roughness: 1 }), count), crown = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1.9, 1), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true }), count), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2), c = new THREE.Color(); let k = 0;
    for (let tries = 0; k < count && tries < 4000; tries++) { const near = rnd() < 0.72, y = (rnd() - 0.5) * 300, bend = 9 * Math.sin(y / 46 + 0.7) * smooth(this.W / 2 + 6, 70, Math.abs(y)), x = near ? bend + (rnd() < 0.5 ? -1 : 1) * (this.L / 2 + 2 + rnd() * 9) : (rnd() - 0.5) * 320; if (Math.abs(y) < this.W / 2 + 11 || (y < 0 && y > -62 && Math.abs(x) < this.L / 2 + 26)) continue; const z = this.height(x, y, wave), s = 0.75 + rnd() * 0.95; if (z < -this.H + 1.2) continue;
      m.compose(new THREE.Vector3(x, y, z + 1.0 * s), up, new THREE.Vector3(s, s, s)); trunk.setMatrixAt(k, m); q.setFromEuler(new THREE.Euler(rnd() * 3, rnd() * 3, rnd() * 3)); m.compose(new THREE.Vector3(x, y, z + 3.3 * s), q, new THREE.Vector3(s, s, s * (1 + 0.25 * rnd()))); crown.setMatrixAt(k, m); crown.setColorAt(k, c.setHSL(0.22 + 0.06 * rnd(), 0.28 + 0.12 * rnd(), 0.27 + 0.1 * rnd())); k++; }
    trunk.count = crown.count = k; trunk.castShadow = crown.castShadow = true; this.world.add(trunk, crown);
  }
  /** An aerial photo laid over the ground; the picture covers 420 m, north up, with the road along x after `turn`. */
  setAerial(t: THREE.Texture | null): void { this.aerial = t; if (!this.ground) return; const m = this.ground.material as THREE.MeshStandardMaterial; m.map = t; m.vertexColors = !t; m.needsUpdate = true; }
  view(name: 'side' | 'road' | 'under' | 'top'): void {
    const d = Math.max(this.L, 14), t = new THREE.Vector3(0, 0, name === 'under' ? -0.9 * this.res.depth[0] * IN : -0.6), p = name === 'side' ? new THREE.Vector3(-0.5 * d, -1.35 * d - 9, (this.girder ? 0.13 : 0.24) * d + 2) : name === 'road' ? new THREE.Vector3(-this.L / 2 - 17, -1.2, 5) : name === 'under' ? new THREE.Vector3(-this.L * 0.2, -this.W / 2 - 5 - 0.12 * d, -this.H + 1.5) : new THREE.Vector3(-0.1, -1, 1.9 * d + 12);
    if (this.camera.aspect < 0.9 && name === 'side') p.multiplyScalar(1.75); this.camera.position.copy(p); this.controls.target.copy(t); this.controls.update();
  }
  /** Places the truck and shows what the bridge does under it. */
  pose(t: TruckState): Frame {
    const r = this.res, n = r.x.length, half = this.L / 2, e = this.look.exaggerate, axles = AXLES.map(a => ({ s: t.dir > 0 ? t.s - a.at : r.length - (t.s - a.at), P: a.P * t.k })), { M, w } = r.at(axles), dz = (k: number) => -w[k] * IN * e;
    const pos = this.slab.geometry.attributes.position as THREE.BufferAttribute, col = this.slab.geometry.attributes.color as THREE.BufferAttribute, arr = pos.array as Float32Array, tint = new THREE.Color(); let use = 0, cracked = 0, fresh = 0;
    for (let f = 0; f < 4; f++) for (let k = 0; k < n; k++) { const tot = r.dead[k] + M[k], u = tot >= 0 ? tot / r.strengthBottom[k] : tot / r.strengthTop[k]; if (Number.isFinite(u)) use = Math.max(use, u); for (const c of [0, 1]) { const i = 2 * (f * n + k) + c; arr[3 * i + 2] = this.base[3 * i + 2] + dz(k); if (this.look.stress) { const q = Math.min(1, Math.max(0, Number.isFinite(u) ? u : 0)); tint.setHSL(0.36 * (1 - q), 0.75, 0.56); } else tint.setRGB(1, 1, 1); col.setXYZ(i, tint.r, tint.g, tint.b); } }
    pos.needsUpdate = col.needsUpdate = true; this.slab.geometry.computeVertexNormals();
    if (this.girder) {
      const g = this.girder.geometry, p = g.attributes.position as THREE.BufferAttribute, c = g.attributes.color as THREE.BufferAttribute, q = p.array as Float32Array, d = c.array as Float32Array;
      for (let f = 0; f < this.ring; f++) for (let k = 0; k < n; k++) for (const e2 of [0, 1]) { const i = 3 * (2 * (f * n + k) + e2), j = 3 * 2 * k; q[i + 2] = this.gbase[i + 2] + dz(k); d[i] = (col.array as Float32Array)[j]; d[i + 1] = (col.array as Float32Array)[j + 1]; d[i + 2] = (col.array as Float32Array)[j + 2]; }
      p.needsUpdate = c.needsUpdate = true;
    }
    for (const m of this.ride) m.position.z = m.userData.z + (dz(m.userData.k) + dz(m.userData.k + 1)) / 2;
    for (const c of this.cracks) { const tot = r.dead[c.i] + M[c.i], open = c.bottom ? tot > r.crackBottom[c.i] : tot < r.crackTop[c.i]; if (open && !c.on) { c.on = true; fresh++; } c.line.visible = c.on; if (c.on) { cracked++; const a = c.line.geometry.attributes.position as THREE.BufferAttribute, q = a.array as Float32Array; for (let i = 2; i < q.length; i += 3) q[i] = c.base[i] + dz(c.i); a.needsUpdate = true; } }
    const at = (s: number) => { if (s <= 0 || s >= r.length) return 0; let i = 0; while (i < n - 2 && r.x[i + 1] < s) i++; const q = (s - r.x[i]) / (r.x[i + 1] - r.x[i]); return (1 - q) * dz(i) + q * dz(i + 1); }, zf = at(axles[0].s), zr = at(axles[2].s), span = 28 * FT;
    this.truck.position.set(axles[0].s * FT - half, -t.dir * Math.min(1.9, this.W / 4.2), zf + 0.02); this.truck.rotation.set(0, 0, 0); this.truck.rotateZ(t.dir > 0 ? 0 : Math.PI); this.truck.rotateY(-Math.atan2(zf - zr, span)); const s = 0.92 + 0.08 * Math.min(2, t.k); this.truck.scale.setScalar(s);
    return { deflection: Math.max(0, ...w), use, cracked, newCracks: fresh, yielded: use >= 1 };
  }
  heal(): void { for (const c of this.cracks) { c.on = false; c.line.visible = false; } }
  render(): void { this.controls.update(); this.renderer.render(this.scene, this.camera); }
  /** A picture in a wide format, whatever the shape of the window. */
  picture(): string { const ratio = this.renderer.getPixelRatio(); this.renderer.setPixelRatio(1); this.renderer.setSize(1600, 800, false); this.camera.aspect = 2; this.camera.updateProjectionMatrix(); this.render(); const url = this.renderer.domElement.toDataURL('image/jpeg', 0.9); this.renderer.setPixelRatio(ratio); this.resize(); this.render(); return url; }
}
