/** The picture in the import window: members as lines, shells and surfaces as faces. Drag to turn, scroll or pinch to zoom. */
import { createEffect, JSX, onCleanup, onMount, createSignal, Show } from 'solid-js';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import * as cv from '../geom/curve';
import { isV3 } from '../geom/vec';
import type { Mesh } from '../geom/mesh';
import { ui } from './store';
import type { Converted } from '../io/import/types';

/** One color for each group, the same in the picture and in the list. */
export const GROUP_COLORS = ['#2f6fd6', '#d4504c', '#1f9d6b', '#b9770e', '#8a5cc2', '#0e8fa3', '#c2417f', '#6b7a2a'];
export const colorOf = (i: number): string => GROUP_COLORS[i % GROUP_COLORS.length];

export default function ImportPreview(p: { model: Converted | null; busy: boolean }): JSX.Element {
  let box!: HTMLDivElement; const [failed, setFailed] = createSignal(false);
  onMount(() => {
    let r: THREE.WebGLRenderer; try { r = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch { setFailed(true); return; }
    r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1)); box.append(r.domElement);
    const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(32, 1, 0.01, 1e6), ctl = new OrbitControls(cam, r.domElement), group = new THREE.Group(), light = new THREE.DirectionalLight(0xffffff, 1.6), mats: LineMaterial[] = []; cam.up.set(0, 0, 1);
    scene.add(group, new THREE.HemisphereLight(0xffffff, 0x8890a0, 1.7), cam); cam.add(light); light.position.set(0.4, 0.6, 1);
    let queued = false, first = true, last = ''; const draw = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; r.render(scene, cam); }); };
    const fit = (m: Converted) => { const a = m.stats.min, b = m.stats.max, c = new THREE.Vector3((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2), R = Math.max(1e-6, Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / 2), flat = m.flat && b.z - a.z < 1e-6 * R, d = R / Math.sin(Math.min(cam.fov, cam.fov * cam.aspect) * Math.PI / 360) * 1.05; ctl.target.copy(c); cam.near = d / 200; cam.far = d * 20; cam.position.copy(c).add(new THREE.Vector3(...(flat ? [0, -0.001, 1] : b.y - a.y < 1e-6 * R ? [0.25, -1, 0.15] : [0.55, -0.95, 0.55])).normalize().multiplyScalar(d)); cam.updateProjectionMatrix(); ctl.update(); };
    const clear = () => { for (const o of [...group.children]) { group.remove(o); (o as THREE.Mesh).geometry?.dispose(); const t = (o as THREE.Mesh).material as THREE.Material | undefined; t?.dispose(); } mats.length = 0; };
    const faces = (m: Mesh, color: string, soft: boolean) => {
      const n = m.f.reduce((s, f) => s + f.length - 2, 0), pos = new Float32Array(9 * n); let k = 0; for (const f of m.f) for (let i = 1; i + 1 < f.length; i++) for (const j of [f[0], f[i], f[i + 1]]) { pos[k++] = m.v[3 * j]; pos[k++] = m.v[3 * j + 1]; pos[k++] = m.v[3 * j + 2]; }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.computeVertexNormals(); group.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, flatShading: true, roughness: 0.85, transparent: soft, opacity: soft ? 0.55 : 1, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })));
      if (m.f.length < 20000) { const e = new THREE.EdgesGeometry(g, 20); group.add(new THREE.LineSegments(e, new THREE.LineBasicMaterial({ color: ui.theme === 'dark' ? 0xcfd6e0 : 0x39424e, transparent: true, opacity: 0.45 }))); }
    };
    const lines = (pos: number[], color: string) => { if (!pos.length) return; const g = new LineSegmentsGeometry(); g.setPositions(pos); const t = new LineMaterial({ color: new THREE.Color(color).getHex(), linewidth: 2.4 }); t.resolution.set(box.clientWidth, box.clientHeight); mats.push(t); group.add(new LineSegments2(g, t)); };
    createEffect(() => {
      const m = p.model; void ui.theme; clear(); if (m) {
        m.groups.forEach((g, i) => { lines(g.members.flatMap(q => [q.a.x, q.a.y, q.a.z, q.b.x, q.b.y, q.b.z]), colorOf(i)); if (g.mesh?.f.length) faces(g.mesh, colorOf(i), true); });
        m.bodies.forEach((b, i) => faces(b, m.bodies.length > 1 ? colorOf(i) : '#7d8fa8', false));
        const seg: number[] = []; for (const o of m.loose) { if (isV3(o)) continue; if (o.k === 'mesh') { faces(o, '#7d8fa8', true); continue; } const q = cv.curveToPoints(o, 1); for (let i = 0; i + 1 < q.length; i++) seg.push(q[i].x, q[i].y, q[i].z, q[i + 1].x, q[i + 1].y, q[i + 1].z); } lines(seg, colorOf(0));
        const dots = (pts: { x: number; y: number; z: number }[], color: string, size: number) => { if (!pts.length) return; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts.flatMap(q => [q.x, q.y, q.z]), 3)); group.add(new THREE.Points(g, new THREE.PointsMaterial({ color, size: size * r.getPixelRatio(), sizeAttenuation: false }))); };
        const ends = m.groups.flatMap(g => g.members.flatMap(q => [q.a, q.b])); if (ends.length < 8000) dots(ends, ui.theme === 'dark' ? '#e6e9ee' : '#1c222b', ends.length > 300 ? 3 : 4.5); dots(m.points, colorOf(1), 5); dots(m.supports.map(s => s.p), '#1f9d6b', 11);
        // The view stays when a choice changes details, and starts again when the model takes another size or turn.
        const size = [m.stats.min, m.stats.max].flatMap(q => [q.x, q.y, q.z]).map(x => x.toPrecision(3)).join(); if (first || size !== last) fit(m); first = false; last = size;
      }
      draw();
    });
    const resize = () => { const w = box.clientWidth, h = box.clientHeight; if (!w || !h) return; r.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); for (const t of mats) t.resolution.set(w, h); if (p.model && first !== true && !moved) fit(p.model); draw(); };
    let moved = false; ctl.addEventListener('start', () => { moved = true; }); ctl.addEventListener('change', draw); const ro = new ResizeObserver(resize); ro.observe(box); resize();
    onCleanup(() => { ro.disconnect(); ctl.dispose(); clear(); r.dispose(); r.forceContextLoss(); });
  });
  return <div class="imp-view" ref={box} classList={{ busy: p.busy }} aria-label="Preview of the model"><Show when={failed()}><p class="muted">This browser cannot show the 3D preview. The counts beside it are complete.</p></Show></div>;
}
